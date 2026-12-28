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
- A person page is public only while the published `team_list` snapshot includes the member and the
  member has a readable snapshot for the locale under the stale policy. Slugs are validated before
  any read; unknown, malformed and unlisted slugs answer a real 404 with `noindex`.
- Team links are shown only when they are http or https, open in a new tab and set
  `rel="noopener noreferrer"`. `mailto:` links stored in snapshots are not rendered there.
- Person structured data is a `application/ld+json` data block. Data blocks are not executed, so the
  CSP (ADR 0004) is unchanged. `<` is escaped in the serialised JSON.
- Fallback and stale notices are computed from the entries actually on the page. Fallback text on a
  Spanish page carries `lang="en"`.

## Consequences

- Every filter change is a navigation and the results region is not a live update; the count is a
  `role="status"` region present on each load.
- Portraits show initials until media serving exists (ADR 0007).
