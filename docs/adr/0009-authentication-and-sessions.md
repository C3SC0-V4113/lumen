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
`credential_version`, read before the password is checked. A reset or a change of `active` or `role`
raises the version, so a session is valid only while both match. That also covers a sign-in already
under way when the reset commits, which deleting rows alone would miss. Role, `active` and the version
are read together on every request. `setUserActive` and `setUserRole` are the only supported ways to
change those columns.

**Signing out** deletes the session row and audits it in one transaction, and only then clears the
cookie. Better Auth's own sign-out hides a failed delete, so it is not used.

**Changes are authorized inside the write.** The check at the start of an action only chooses the
right error: the session can be revoked before the action writes. `claimWithPermission` therefore
makes the first statement of the batch an audit row that is written only if the session is live, its
version is current, its user is active and holds the permission (ADR 0012), and the target is
eligible. Every later statement requires that row. Later CMS features must use it too, and must not
check access again after changing it.

**Better Auth's HTTP handler is not mounted.** Astro Actions call its server API directly, so none of
its endpoints is reachable and there is no allowlist to maintain. Sign-up is disabled, and a session
can be created only by the sign-in service.

**One-time links** (`invitation`, `password_reset`) carry 256 random bits, and only a SHA-256 hash that
includes the purpose is stored. Invitations last 72 hours and resets 1 hour. Using one is a single
D1 batch, which is a transaction: the first statement claims the row and the rest act only for that
claim. A new link revokes the previous pending one. Each link stores its creator's
`credential_version`, and a reset also stores its target's. When that version changes the link is dead
for good, because a removed admin may still know the URL: promoting or reactivating somebody later
revives nothing. Opening a link never spends it, so link previews are harmless.

**Forms** carry an HMAC-signed double-submit token bound to the form (`sign-in`, `invitation`,
`password-reset`). `security.checkOrigin` stays on, and every auth action also requires an exact
`Origin`. CMS responses use `Referrer-Policy: same-origin`, because links carry tokens in the URL;
`no-referrer` would make browsers send `Origin: null` with form posts.

**Attempt limits** use one D1 upsert with `RETURNING` per counter, reserved before any password work, in
fixed 15-minute windows:

| Counter                                | Maximum |
| -------------------------------------- | ------- |
| Network (IPv4, or IPv6 /64)            | 30      |
| Account and network                    | 8       |
| Account, from any network              | 40      |
| Trusted device, instead of those three | 10      |
| Network, on unusable links             | 20      |
| Usable link, instead of its network    | 10      |

Successful sign-ins are refunded, within the window that counted them. A browser that has signed in, or
used a link, gets a signed cookie that moves its attempts to its own counter. It grants no access.
The cookie is bound to the user and to the credential version that the password or link proved, so a
reset, a deactivation or a role change returns old browsers to the shared counters. Signing in again
keeps the same counter.
Without that cookie, anybody could keep an owner locked out by failing on purpose, from anywhere or from the
same office; with it, known browsers are unaffected and an admin's reset link always restores access.

The network comes only from `cf-connecting-ip`, which Cloudflare sets. Headers a client can write, such
as `x-forwarded-for`, are never used. Requests without it share one counter, apart from every real
network. Keys are HMACs, so no address or email is stored. A full counter is not written again until
its window ends, and every attempt, refused or not, removes up to 50 expired rows.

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
  links. So would the `Referer` of same-origin requests made from those pages, such as their scripts,
  styles and form posts: `Referrer-Policy: same-origin` sends the full URL there. `wrangler.jsonc`
  does not enable observability, so this repository's configuration persists no request logs. Before
  turning on Workers Logs, Logpush or any other request logging, redact these URLs in both the
  request line and the `Referer` header, or move the token to the fragment.
- An admin sees the links they create. A reset signs the person out everywhere, and creation and use
  are both in `audit_log`.
- Changing somebody's role signs them out.
- An unknown address and a wrong password run the same hashing and the same queries. Better Auth's
  `joins` option is on for that; it needs the Drizzle relations in `src/db/schema.ts`.
- Nothing removes old `audit_log` rows yet. Limits bound the growth per network, not in total.
- Turnstile is not included: it needs widget keys for the `workers.dev` hostnames.
