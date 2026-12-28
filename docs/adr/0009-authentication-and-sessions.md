# 0009. Keep authentication and sessions in D1

- Status: Accepted
- Date: 2026-12-27

## Context

The CMS needs accounts, sessions and one-time links on `workers.dev`, with no email and no zone-level
protection (ADR 0001). The original plan stored sessions in KV. KV is eventually consistent: a
change can take 60 seconds or more to reach other locations, and it has no atomic operations. A
revoked session, a spent link or an attempt counter kept there could be used again elsewhere.

## Decision

**D1 is the only authority; KV holds nothing for authentication.** This changes the plan. Without the
D1 Sessions API every query goes to the primary database, so each request sees the latest write.
Better Auth reads the session and its user from D1 on every request, with its cookie cache off. If
read replication is ever adopted, auth queries must keep reading from the primary.

**Sessions** last 8 hours and are extended when used after the first hour. Each stores the user's
`credential_version`, read before the password is checked. A reset or a change of `active` raises the
version, so a session is valid only while both match. That also covers a sign-in already under way
when the reset commits, which deleting rows alone would miss. Role, `active` and the version are read
together on every request. `setUserActive` is the only supported way to change `active`.

**Better Auth's HTTP handler is not mounted.** Astro Actions call its server API directly, so none of
its endpoints is reachable and there is no allowlist to maintain. Sign-up is disabled, and a session
can be created only by the sign-in service.

**One-time links** (`invitation`, `password_reset`) carry 256 random bits, and only a SHA-256 hash that
includes the purpose is stored. Invitations last 72 hours and resets 1 hour. Using one is a single
D1 batch, which is a transaction: the first statement claims the row and the rest act only for that
claim. A new link revokes the previous pending one. A link stops working when the admin who created
it loses the role or is deactivated, because that person may still know the URL. Opening a link
never spends it, so link previews are harmless.

**Forms** carry an HMAC-signed double-submit token bound to the form (`sign-in`, `invitation`,
`password-reset`). `security.checkOrigin` stays on, and every auth action also requires an exact
`Origin`. CMS responses use `Referrer-Policy: same-origin`, because links carry tokens in the URL;
`no-referrer` would make browsers send `Origin: null` with form posts.

**Attempt limits** use one D1 upsert with `RETURNING` per counter, reserved before any password work, in
fixed 15-minute windows:

| Counter                      | Maximum |
| ---------------------------- | ------- |
| Network (IPv4, or IPv6 /64)  | 30      |
| Account and network          | 8       |
| Account, from any network    | 40      |
| Trusted device               | 10      |
| Network, on invitation/reset | 20      |

Successes are refunded. A browser that has signed in, or used a link, gets a signed cookie that moves
its attempts from the account counters to its own. It grants no access. Without it, anybody could keep
an owner locked out by failing on purpose; with it, known browsers are unaffected and an admin's
reset link always restores access. Keys are HMACs, so no address or email is stored, and each
attempt removes up to 50 expired rows.

**Cookies** are `HttpOnly`, `Secure`, `SameSite=Lax` and `__Host-` prefixed. Local HTTP cannot rely on
`Secure`, so on loopback, the only place HTTP is served, they drop the attribute and the prefix.

**A missing or short `BETTER_AUTH_SECRET` disables authentication only.** The auth pages answer 503,
`/cms` answers 404, and the public site is unaffected.

## Consequences

- Revocation, role changes and limits apply to the next request, at the cost of D1 reads per CMS
  request and a few D1 writes per sign-in.
- Rotating the secret signs everybody out and forgets trusted devices. Passwords and pending links
  keep working.
- Session tokens are stored as Better Auth writes them, but the cookie also needs a signature made
  with the secret, so a copy of the database is not enough to use a session.
- Astro refuses a cross-origin form post before any middleware runs. That bare 403 has no body to
  protect, and it carries none of our security headers.
- Invitation and reset tokens travel in the query string, so any request log would record usable
  links. `wrangler.jsonc` does not enable observability, so this repository's configuration persists no
  request logs. Before turning on Workers Logs, Logpush or any other request logging, redact these
  URLs or move the token to the fragment.
- An admin sees the links they create. A reset signs the person out everywhere, and creation and use
  are both in `audit_log`.
- Turnstile is not included: it needs widget keys for the `workers.dev` hostnames.
