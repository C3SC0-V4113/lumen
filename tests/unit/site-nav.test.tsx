import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { SiteNav } from '@/components/common/site-nav';

function current(pathname: string, lang: 'en' | 'es' = 'es') {
  const { unmount } = render(<SiteNav lang={lang} pathname={pathname} />);
  const nav = within(screen.getByRole('navigation'));
  const values = Object.fromEntries(
    nav.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('aria-current')])
  );
  unmount();
  return values;
}

describe('SiteNav aria-current', () => {
  it('marks the exact page with "page"', () => {
    expect(current('/es/team')).toEqual({
      Driftlight: null,
      Equipo: 'page',
      Prensa: null,
    });
  });

  it('marks a nested route with "true"', () => {
    expect(current('/es/team/ada')).toMatchObject({ Equipo: 'true' });
  });

  it('marks nothing on the home page', () => {
    expect(Object.values(current('/es'))).toEqual([null, null, null]);
  });
});
