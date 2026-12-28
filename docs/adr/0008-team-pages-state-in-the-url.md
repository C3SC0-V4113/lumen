# 0008. Team pages render filters from the URL and gate people by the published list

- Status: Accepted
- Date: 2026-12-27

## Context

The Team directory needs discipline filters and name search that work without JavaScript, can be
shared, and never expose people who are not published (ADR 0006).

## Decision

- Filter and search state is `?discipline=<value>&q=<text>`. Zod parses it; unknown or oversized
  values fall back to everyone. The server renders the filtered result. Filters are plain links and
  the search is a GET form, so no island is needed. The canonical URL is the unfiltered page.
- Search ignores case and accents. Discipline counts follow the search text.
- The English (source) `team_list` snapshot decides who is public, in both languages, for the
  directory, neighbours, profiles and Home. The localized list may only change the order. The rule
  lives in `listPublishedTeam`, so no caller can skip it. A person is then read through the stale
  policy; a person page needs a readable member snapshot for the locale. Slugs are validated before
  any read; unknown, malformed and removed slugs answer a real 404 with `noindex`, with no canonical
  or hreflang.
- The English job snapshot decides which roles are open, in every language (`listPublishedJobs`).
  Translations only supply text.
- Hreflang on a profile lists only the languages in which that profile is public.
- Featured and social links, and links in a person's bio, are shown only when they are http or
  https. Featured and social links open in a new tab and set `rel="noopener noreferrer"`. Empty or
  rejected bio links render as text. `mailto:` links stored in snapshots are not rendered there.
- Person structured data is a `application/ld+json` data block. Data blocks are not executed, so the
  CSP (ADR 0004) is unchanged. `<` is escaped in the serialised JSON.
- Fallback and stale notices are computed from the entries actually on the page. Fallback text on a
  Spanish page carries `lang="en"`.

## Consequences

- Every filter change is a navigation and the results region is not a live update. The results
  region is focusable (`tabindex=-1`) and named with the count, so landing on `#team-results`
  announces it; the count stays a `role="status"` region.
- Portraits show initials until media serving exists (ADR 0007).
