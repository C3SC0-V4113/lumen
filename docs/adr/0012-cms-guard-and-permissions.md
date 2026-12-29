# 0012. CMS guard, permissions and shell

- Status: Accepted
- Date: 2026-12-28

## Context

Every CMS screen, action and API route needs the same three answers: is somebody signed in, may they do
this, and what does everybody else see. Repeating them in each page invites forgetting one. Strangers
should not learn which CMS addresses exist, but a person whose session ended needs a way back.

## Decision

**The middleware closes everything by default.** `needsSession` (`features/auth/server/access.ts`)
requires a session for the CMS, `/api/*`, `/es/api/*` and every action, except the pages and actions it
lists. Pages are matched by the route that Astro will render, not by the URL. The URL is also checked
in its most lenient reading (decoded repeatedly, any case, repeated slashes), so an odd spelling can
only close something. A public site action, such as a newsletter form, must be added to
`publicActions`.

**Only what reaches the middleware is guarded.** Cloudflare serves static files and redirects without
running it. So nothing private may be prerendered, live in `public/` or be a static redirect; a test
(`tests/unit/private-output.test.ts`) fails when something is. Astro also answers a malformed address
(400) and a form post from another origin (403) before any middleware. Those two answers carry no
`no-store` or `noindex`. They hold a fixed text at most, the same whether or not the address exists.

**A refusal is the site's own 404.** The guard returns an empty 404 and Astro renders its normal 404
route for the original URL. Status, body and headers are those of an address that does not exist. For
that, every 404 of the site carries the private headers (`no-store`, `noindex`, `same-origin`
referrer); on the CMS alone they would give it away. Response time is not equalized.

**An ended session is told apart by a signed cookie.** The browser deletes the session cookie when it
expires, so an ended session looks like none. Signing in also sets `returning`: the user id and an
expiry, signed, HttpOnly, 90 days, removed on sign-out. It grants nothing. With it, and only while that
account is active, a CMS page redirects to `/cms/login?ended=1&next=…` and an action answers 401. Everybody
else, a deactivated person included, gets the 404. The trusted-device cookie does not serve for this:
it cannot be checked without knowing the account, and it survives signing out.

The user id in it is readable by whoever has the browser: it is signed, not encrypted. It is a random id,
not a name or an address. The cookie is not tied to the session or to the password, so it stays valid
after a password reset, a role change, or a deactivation followed by a reactivation. That is intended:
in all three cases the person may sign in again, and the cookie only decides whether they are told so.

**`safeReturnPath` decides where `next` may go.** It accepts only plain `/cms` paths of this site, in
the language of the form, and never the public auth pages. A final slash is dropped and the query is
kept. It runs when the page is rendered and again in the sign-in action. Anything else is ignored and
leads to `/cms`.

**One matrix, `can(person, permission, resource?)`** (`features/auth/shared/permissions.ts`), refuses
every pair it does not list:

| Permission                     | Admin | Editor | Translator   | Contributor |
| ------------------------------ | ----- | ------ | ------------ | ----------- |
| `cms.access`                   | yes   | yes    | yes          | yes         |
| `content.view`                 | yes   | yes    | yes          | no          |
| `content.edit`                 | yes   | yes    | Spanish only | no          |
| `content.publish`              | yes   | yes    | no           | no          |
| `content.publishWithoutReview` | yes   | no     | no           | no          |
| `profile.edit`                 | yes   | yes    | Spanish only | own only    |
| `profile.approve`              | yes   | yes    | no           | no          |
| `media.manage`                 | yes   | yes    | no           | no          |
| `people.manage`                | yes   | no     | no           | no          |
| `settings.manage`              | yes   | no     | no           | no          |

It takes the person, not only the role, because a role cannot say which profile is somebody's own. The
types require the resource where the answer depends on it.

**Every protected action is made with `defineCmsAction`**, which checks the permission before the handler
runs. A test walks all registered actions and fails for one that is neither made that way nor public.
The write checks again: `claimWithPermission` turns the same matrix into a condition of the
transaction (ADR 0009), because access can be lost between the check and the write.

**The shell is one island around server-rendered pages.** `layouts/cms.astro` renders shadcn's `Sidebar`
and passes the page as children, which are not hydrated. The server reads the `sidebar_state` cookie, so
a collapsed sidebar does not jump. The menu is built on the server for the role. Sections that do not
exist yet are listed as unavailable, never as links, and are left out of the collapsed sidebar. The
server reads only the counts that the role will see. Without script, a plain menu and a language link
replace the controls that cannot work.

## Consequences

- A new CMS page needs no access code. A new section needs its path in `features/cms/shared/navigation.ts`,
  and its page must check the permission it needs: the guard only proves that somebody is signed in.
- `settings.approvers` can limit approval to admins. Nothing approves yet; the action that does must
  apply it on top of `profile.approve` and `content.publish`.
- Nothing stops the last admin from being deactivated or demoted. No screen offers it; the People
  screen (phase 10) must prevent it inside the write.
- During a D1 outage a person with a `returning` cookie gets the 500 page, because the site cannot tell
  whether the account is active. Strangers still get the 404.
- `SidebarProvider` renders its widths in a `style` attribute. Its hash is in the CSP, so changing those
  widths requires a new hash.
