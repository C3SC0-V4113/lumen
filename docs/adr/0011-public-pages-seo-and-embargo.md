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
  robots meta tag, and their `robots.txt` allows crawling and lists no sitemap: a crawler that may
  not fetch a page can never read its `noindex`, and a blocked URL can still be indexed without
  content. Production `robots.txt` allows everything and points to `sitemap.xml`. It does not name
  `/cms`: the CMS answers 404 without a session, so listing it would reveal it, and CMS responses
  send `X-Robots-Tag: noindex`, which a crawler can only see if it may fetch them. If staging must
  not be discoverable at all, it needs authentication, not `robots.txt`.
- An unreadable `embargo_until` on an existing `press_kit` row (an invalid date) means embargoed:
  the localized safe page without a date, `no-store`, `noindex`, out of the sitemap, and one log
  line that never contains the stored value. A missing row or a `NULL` value means no embargo.
- Press kit responses are always `no-store`; `sitemap.xml` is `no-cache` (revalidated on every use),
  so editing an embargo takes effect on the next request. The sitemap reads the embargo once.
- When a page is public in English but its Spanish text is hidden (stale policy `hide`), the
  navigation does not query availability. The Spanish route answers a short localized page that says
  so and links to the English version: `noindex`, no canonical or hreflang. Section pages
  (Driftlight, Press kit) answer 200; detail pages (job, person) keep the 404. Content that is not
  public in English gets the ordinary 404.
- The snapshot key (the entity id) is the only identity of a job, person or game in links, joins,
  sitemap and alternates. A `slug` inside a localized payload is ignored.
- The studio size in the fact sheet is the published English roster, in both languages.
- `sitemap.xml` is built from published snapshots only. Each URL lists alternates only for the
  languages that serve it. All XML values are escaped.
- 404 and 500 pages use the public layout, set their status in the page, emit no canonical or
  hreflang, and are `noindex`. They render from dictionaries only, so the 500 page does not depend on
  D1. The language comes from the request URL; for a 500 the middleware records it in
  `locals.errorLocale` before the rewrite, so a failure under `/es` answers in Spanish with status 500.
  Verified with a forced failing route (not kept in the build).
- Driftlight features reuse the visible `grid` section of published Home content because the game
  snapshot has no feature list. There are no store or demo URLs in the content, so the wishlist
  section says they are not available yet instead of linking anywhere.
- Apply targets for a role are `http(s)` links or a plain `mailto:` address, validated; query
  parameters on `mailto:` are dropped. There is no application form.

## Consequences

- A role's deadline is a calendar day in UTC. The "Closes" line is shown through the end of that day
  and left out afterwards (list cards and detail page); status, not the clock, decides whether a
  role is open.
- Job detail, Driftlight and the press kit pass `alternates` to the layout: a language is advertised
  only if its page answers 200 under the current stale policy, so hreflang agrees with the sitemap.
  Error pages pass `noindex`, which drops canonical, hreflang and og:url in one prop.
- Whether open roles exist comes from `listSourceOpenJobs`. Under `hide` an open role whose Spanish
  text is hidden does not make `/es/jobs` claim there are none: the page says there are open roles
  and links to the English list.
- Embargoed press kits need a database read per request; the page is not cacheable.
