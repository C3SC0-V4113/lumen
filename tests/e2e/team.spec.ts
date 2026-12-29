import { expect, test, type Page } from '@playwright/test';

import { waitForPreferencesHydration } from './setup/hydration';

const noOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test.describe('team directory', () => {
  test('lists everyone, filters by discipline and searches names in the URL', async ({ page }) => {
    await page.goto('/team');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'The people keeping the lights on'
    );
    await expect(page.locator('#team-results li a')).toHaveCount(23);
    await expect(page.locator('#team-results [role="status"]')).toHaveText('23 people');

    const group = page.getByRole('group', { name: 'Filter by discipline' });
    await group.getByRole('link', { name: /^Art\s*6$/ }).click();
    await expect(page).toHaveURL(/\/team\?discipline=art#team-results$/);
    await expect(page.locator('#team-results li a')).toHaveCount(6);
    await expect(page.locator('#team-results [role="status"]')).toHaveText('6 of 23 people');
    await expect(group.getByRole('link', { name: /^Art/ })).toHaveAttribute('aria-current', 'true');

    await page.getByLabel('Search by name').fill('MAR');
    await page.getByRole('button', { name: 'Search' }).click();
    await expect(page).toHaveURL(/discipline=art&q=MAR/);
    await expect(page.getByLabel('Search by name')).toHaveValue('MAR');
    await expect(page.locator('#team-results li a')).toHaveCount(1);
    await expect(page.locator('#team-results li a')).toContainText('Mar Ortega');
  });

  test('ignores accents and case, falls back for unknown values and keeps the canonical clean', async ({
    page,
  }) => {
    await page.goto('/team?q=TOMAS&discipline=wizardry');
    await expect(page.locator('#team-results li a')).toHaveCount(1);
    await expect(page.locator('#team-results li a')).toContainText('Tomás Vidal');
    const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
    expect(canonical).toMatch(/\/team$/);
    expect(await page.locator('link[rel="alternate"][hreflang="es"]').getAttribute('href')).toMatch(
      /\/es\/team$/
    );
  });

  test('shows an empty state with a way to clear the filters', async ({ page }) => {
    await page.goto('/team?q=zzzz');
    await expect(page.getByText('No one matches that search')).toBeVisible();
    await expect(page.locator('#team-results [role="status"]')).toHaveText('No one matches');
    await page.getByRole('link', { name: 'Clear filters' }).click();
    await expect(page.locator('#team-results li a')).toHaveCount(23);
  });

  test('works without JavaScript through plain links and a GET form', async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    try {
      const page = await context.newPage();
      await page.goto('/team');
      await page.getByRole('link', { name: /^Sound\s*3$/ }).click();
      await expect(page.locator('#team-results li a')).toHaveCount(3);
      await page.getByLabel('Search by name').fill('pau');
      await page.getByLabel('Search by name').press('Enter');
      await expect(page).toHaveURL(/discipline=sound&q=pau/);
      await expect(page.locator('#team-results li a')).toHaveCount(1);
      await page.locator('#team-results li a').click();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Pau Serra');
    } finally {
      await context.close();
    }
  });

  test('is operable with the keyboard', async ({ page }) => {
    await page.goto('/team');
    const code = page.getByRole('link', { name: /^Code\s*5$/ });
    await code.focus();
    await expect(code).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/discipline=code/);
    await expect(page.locator('#team-results li a')).toHaveCount(5);
    await page.getByLabel('Search by name').focus();
    await page.keyboard.type('lena');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Search' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#team-results li a')).toHaveCount(1);
  });

  test('shows the open role call to action from the published jobs', async ({ page }) => {
    await page.goto('/team');
    const section = page.getByRole('region', { name: 'There is room on the boat' });
    await expect(section).toContainText('Technical sound designer');
    await expect(section.getByRole('link', { name: 'See the open role' })).toHaveAttribute(
      'href',
      '/jobs'
    );
    await expect(page.getByRole('heading', { name: 'How we work' })).toBeVisible();
  });

  test('serves Spanish with fallback and stale notices only where content needs them', async ({
    page,
  }) => {
    await page.goto('/es/team');
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Las personas que mantienen la luz encendida'
    );
    await expect(page.locator('#team-results li a')).toHaveCount(23);
    await expect(page.getByText('Parte del contenido se muestra en inglés')).toBeVisible();
    await expect(
      page.getByText('Parte del contenido traducido podría estar desactualizado')
    ).toBeVisible();
    await expect(page.locator('a[href="/es/team/pau-serra"] span[lang="en"]')).toHaveText(
      'Foley artist'
    );
    await expect(page.locator('a[href="/es/team/mar-ortega"] span[lang]')).toHaveCount(0);

    await page.goto('/es/team?q=mar');
    await expect(page.getByText('Parte del contenido se muestra en inglés')).toHaveCount(0);
    await expect(page.getByText('Parte del contenido traducido')).toHaveCount(0);
    await expect(page.locator('#team-results [role="status"]')).toHaveText('3 de 23 personas');
  });

  test('does not overflow at 320px in either language', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    for (const path of [
      '/team',
      '/es/team',
      '/es/team?q=zzz',
      '/team/kai-moreno',
      '/es/team/kai-moreno',
    ]) {
      await page.goto(path);
      expect(await noOverflow(page), path).toBe(true);
    }
  });
});

test.describe('team member page', () => {
  test('renders the profile with credits, links and neighbours', async ({ page }) => {
    const violations: string[] = [];
    page.on('console', (message) => {
      if (/content security policy/i.test(message.text())) violations.push(message.text());
    });
    await page.goto('/team/kai-moreno');
    await expect(page).toHaveTitle('Kai Moreno — Lumen team');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kai Moreno');
    await expect(page.getByText('DESIGN · SAN SALVADOR', { exact: false })).toBeVisible();
    await expect(page.getByText('Narrative designer')).toBeVisible();
    await expect(
      page.getByText('Before Lumen, Kai wrote quests for tabletop campaigns')
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'In Driftlight' })).toBeVisible();
    await expect(page.getByText('Lead writer')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Find Kai on' })).toBeVisible();

    const external = page.locator('main a[target="_blank"]');
    await expect(external).toHaveCount(5);
    for (const link of await external.all()) {
      await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      expect(await link.getAttribute('href')).toMatch(/^https?:\/\//);
      await expect(link).toContainText('(opens in a new tab)');
    }
    await expect(
      page.getByRole('link', { name: /Writing towns that remember wrong/ })
    ).toBeVisible();

    await expect(page.getByRole('link', { name: 'Previous: Teo Lindqvist' })).toHaveAttribute(
      'href',
      '/team/teo-lindqvist'
    );
    await expect(page.getByRole('link', { name: 'Next: Ines Achebe' })).toHaveAttribute(
      'href',
      '/team/ines-achebe'
    );

    const jsonLd = await page.locator('script[type="application/ld+json"]').textContent();
    const data = JSON.parse(jsonLd ?? '{}');
    expect(data).toMatchObject({ '@type': 'Person', name: 'Kai Moreno' });
    expect(violations).toEqual([]);
  });

  test('marks the Team nav link as the current section on nested pages', async ({ page }) => {
    await page.goto('/team/kai-moreno');
    const main = page.getByRole('navigation', { name: 'Main' });
    await expect(main.getByRole('link', { name: 'Team' })).toHaveAttribute('aria-current', 'true');
    await page.goto('/team');
    await expect(main.getByRole('link', { name: 'Team' })).toHaveAttribute('aria-current', 'page');
    await page.goto('/es/team/kai-moreno');
    await expect(
      page.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: 'Equipo' })
    ).toHaveAttribute('aria-current', 'true');
  });

  test('omits empty sections and has no previous or next at the ends', async ({ page }) => {
    await page.goto('/team/mar-ortega');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mar Ortega');
    await expect(page.getByRole('heading', { name: 'Featured' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /^Find / })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /^In / })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'About' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /^Previous:/ })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Next: Teo Lindqvist' })).toBeVisible();
    await page.goto('/team/rafa-duarte');
    await expect(page.getByRole('link', { name: /^Next:/ })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Previous: Malik Grant' })).toBeVisible();
  });

  test('serves the Spanish profile with the right language attributes', async ({ page }) => {
    await page.goto('/es/team/kai-moreno');
    await expect(page).toHaveTitle('Kai Moreno — Equipo de Lumen');
    await expect(page.getByRole('heading', { name: 'Encuentra a Kai en' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'En Driftlight' })).toBeVisible();
    await expect(
      page.getByText('Parte del contenido traducido podría estar desactualizado')
    ).toBeVisible();
    await page.goto('/es/team/pau-serra');
    await expect(page.getByText('Parte del contenido se muestra en inglés')).toBeVisible();
    await expect(page.locator('header + * p[lang="en"], main p[lang="en"]').first()).toHaveText(
      'Foley artist'
    );
  });

  test('answers unknown, malformed and unpublished slugs with a real 404', async ({
    request,
    page,
  }) => {
    for (const path of [
      '/team/nobody',
      '/es/team/nobody',
      '/team/Kai-Moreno',
      '/team/..%2Fetc',
      '/team/kai_moreno',
    ]) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(404);
    }
    await page.goto('/es/team/nobody');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'No encontramos a esa persona'
    );
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await page.getByRole('link', { name: 'Ver a todo el equipo' }).click();
    await expect(page).toHaveURL('/es/team');
  });
});

test.describe('fix round 1', () => {
  test('moves focus to a named results region after a filter navigation', async ({ page }) => {
    await page.goto('/team');
    const art = page.getByRole('group', { name: 'Filter by discipline' }).getByRole('link', {
      name: /^Art\s*6$/,
    });
    await art.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/discipline=art#team-results$/);
    const results = page.locator('#team-results');
    await expect(results).toBeFocused();
    await expect(page.getByRole('region', { name: /6 of 23 people/ })).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.locator('#team-results li a').first()).toBeFocused();
  });

  test('moves focus to the named results region after a search too', async ({ page }) => {
    await page.goto('/team');
    await page.getByLabel('Search by name').fill('mar');
    await page.getByLabel('Search by name').press('Enter');
    await expect(page).toHaveURL(/q=mar#team-results$/);
    await expect(page.locator('#team-results')).toBeFocused();
    await expect(page.getByRole('region', { name: /3 of 23 people/ })).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.locator('#team-results li a').first()).toBeFocused();
  });

  test('keeps a long badge fully readable at 320px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto('/team/kai-moreno');
    const badge = page.locator('[data-slot="badge"]');
    await badge.evaluate((node) => {
      node.textContent = 'Equipo fundador · Narrativa y diseño desde 2024 y mucho más';
    });
    const fit = await badge.evaluate((node) => {
      const box = node.getBoundingClientRect();
      const portrait = node.closest('.relative')?.getBoundingClientRect();
      return {
        noClip: node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight,
        inside: !!portrait && box.left >= portrait.left && box.right <= portrait.right,
        lines: Math.round(box.height / 20),
      };
    });
    expect(fit.noClip).toBe(true);
    expect(fit.inside).toBe(true);
    expect(fit.lines).toBeGreaterThan(1);
  });

  test('keeps the language hint outside the label on a fallback member', async ({ page }) => {
    await page.goto('/es/team/pau-serra');
    const link = page.getByRole('link', { name: /Foley reel/ });
    await expect(link).toBeVisible();
    await expect(link.locator('span[lang="en"]')).toHaveText('Foley reel');
    const hint = link.getByText('(se abre en una pestaña nueva)');
    expect(await hint.evaluate((node) => node.closest('[lang]')?.tagName)).toBe('HTML');
  });

  test('gives breadcrumb and pagination their own names', async ({ page }) => {
    await page.goto('/team/kai-moreno');
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toHaveCount(1);
    await expect(
      page.getByRole('navigation', { name: 'Previous and next team member' })
    ).toHaveCount(1);
    await page.goto('/es/team/kai-moreno');
    await expect(page.getByRole('navigation', { name: 'Ruta de navegación' })).toHaveCount(1);
  });

  test('shows neighbour names at 320px and keeps long labels inside the viewport', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto('/es/team/kai-moreno');
    const previous = page.getByRole('link', { name: 'Anterior: Teo Lindqvist' });
    await expect(previous.getByText('Teo Lindqvist')).toBeVisible();
    const long = 'Perfil profesional de narrativa y diseño de videojuegos '.repeat(2).trim();
    await page.evaluate((label) => {
      for (const node of document.querySelectorAll<HTMLElement>(
        'main ul[role="list"].flex-wrap a span[lang], main ul[role="list"] a span.wrap-anywhere'
      )) {
        node.textContent = label;
      }
      for (const node of document.querySelectorAll<HTMLElement>('main li > span.font-heading')) {
        node.textContent = label;
      }
      for (const node of document.querySelectorAll<HTMLElement>(
        'nav[aria-label] a[rel] span.wrap-anywhere'
      )) {
        node.textContent = label;
      }
    }, long);
    expect(await noOverflow(page)).toBe(true);
    const sizes = await page
      .locator('main a[target="_blank"] svg')
      .evaluateAll((icons) => icons.map((icon) => Math.round(icon.getBoundingClientRect().width)));
    expect(sizes.length).toBeGreaterThan(0);
    expect(new Set(sizes)).toEqual(new Set([16]));
  });

  test('renders only http(s) links in the bio and keeps language on published text only', async ({
    page,
  }) => {
    await page.goto('/es/team/kai-moreno');
    const hrefs = await page
      .locator('main a[href]')
      .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
    for (const href of hrefs.filter((value) => !value.startsWith('/'))) {
      expect(href).toMatch(/^https?:\/\//);
    }
    const badge = page.getByText('Equipo fundador · 2024');
    await expect(badge).toBeVisible();
    expect(await badge.getAttribute('lang')).toBeNull();
    for (const hint of await page.getByText('(se abre en una pestaña nueva)').all()) {
      expect(await hint.evaluate((node) => node.closest('[lang]')?.tagName)).toBe('HTML');
    }
  });

  test('gives the badge a fill that differs from the portrait behind it', async ({ page }) => {
    for (const theme of ['light', 'dark']) {
      await page.goto('/team/kai-moreno');
      await page.evaluate(
        (value) => document.documentElement.classList.toggle('dark', value === 'dark'),
        theme
      );
      const [badge, avatar] = await Promise.all([
        page
          .locator('[data-slot="badge"]')
          .evaluate((node) => getComputedStyle(node).backgroundColor),
        page
          .locator('[data-slot="avatar-fallback"]')
          .evaluate((node) => getComputedStyle(node).backgroundColor),
      ]);
      expect(badge, theme).not.toBe(avatar);
    }
  });

  test('keeps hreflang and canonical honest on profiles and errors', async ({ page }) => {
    await page.goto('/team/kai-moreno');
    await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(3);
    await page.goto('/team/nobody');
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
    await expect(page.locator('link[rel="alternate"]')).toHaveCount(0);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      'content',
      /perfil|profile|team page/i
    );
    await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(0);
  });

  test('keeps the filter and search when the language changes', async ({ page }) => {
    await page.goto('/team?discipline=art&q=MAR#team-results');
    await waitForPreferencesHydration(page);
    await page.getByRole('combobox', { name: 'Language: EN' }).click();
    await page.getByRole('option', { name: 'Español' }).click();
    await expect(page).toHaveURL(/\/es\/team\?discipline=art&q=MAR#team-results$/);
    await expect(page.locator('#team-results li a')).toHaveCount(1);
  });
});

test('links Home team cards to each person', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Mar Ortega/ }).click();
  await expect(page).toHaveURL('/team/mar-ortega');
});
