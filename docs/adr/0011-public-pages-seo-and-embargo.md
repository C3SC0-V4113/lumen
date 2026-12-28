# 0011. Public pages: embargo at read time, indexing rules and error pages

- Status: Accepted
- Date: 2026-12-28

## Context

Driftlight, Jobs and Press kit complete the public site, and search engines, staging and the press
embargo each need a rule that is enforced on the server.

## Decision

- What is public and its status (open, closed, filled) come from the English source snapshot in
  every language. A localized snapshot only supplies text, so a stale translation cannot keep a closed
  role open. Draft roles are never published; a `draft` status in a snapshot is still treated as 404.
- The press kit has no snapshot type. Its embargo is read from the single `press_kit` row on every
  request. Before `embargo_until` only the date and the press contact are returned, so facts and
  descriptions never reach the page; the response is `no-store` and `noindex`, and the sitemap omits
  the page. Facts and descriptions come from the published game, the press email from settings and
  the team size from the published team list. Logos, screenshots and the zip are left out until media
  serving and the build job exist (ADR 0007, phase 13); no dead download is shown.
- Only `SITE_ENV=production` is indexable. Other environments send `X-Robots-Tag` (middleware) and a
  robots meta tag, and `robots.txt` disallows everything. Production `robots.txt` allows everything and points to
  `sitemap.xml`. It does not name `/cms`: the CMS answers 404 without a session, so listing it would
  reveal it, and CMS responses send `X-Robots-Tag: noindex`, which a crawler can only see if it may
  fetch them.
- `sitemap.xml` is built from published snapshots only. Each URL lists alternates only for the
  languages that serve it. All XML values are escaped.
- 404 and 500 pages use the public layout, set their status in the page, emit no canonical or
  hreflang, and are `noindex`. They render from dictionaries only, so the 500 page does not depend on
  D1. The language comes from the request URL.
- Driftlight features reuse the visible `grid` section of published Home content because the game
  snapshot has no feature list. There are no store or demo URLs in the content, so the wishlist
  section says they are not available yet instead of linking anywhere.
- Apply targets for a role are `http(s)` links or a plain `mailto:` address, validated; query
  parameters on `mailto:` are dropped. There is no application form.

## Consequences

- A role's deadline text is shown from the source snapshot even when the date has passed; status, not
  the clock, decides whether a role is open.
- Embargoed press kits need a database read per request; the page is not cacheable.
