import { expect, test } from '@playwright/test';

import { d1 } from './d1';

test.describe.configure({ mode: 'serial' });

const fact = 'Tend a floating lighthouse';

test('starts with the auth secret, so the sign-in page works', async ({ request }) => {
  const response = await request.get('/es/cms/login');
  expect(response.status()).toBe(200);
  expect(await response.text()).toContain('name="csrf"');
});

test.describe('press kit with a stored embargo that is not a date', () => {
  test.afterEach(() => d1('DELETE FROM press_kit;'));

  for (const stored of ["'soon'", "X'00'", '1.5', '1e999']) {
    test(`withholds the kit for ${stored} on both URLs and the sitemap`, async ({ request }) => {
      d1(
        `INSERT OR REPLACE INTO press_kit (id, embargo_until, status) VALUES (1, ${stored}, 'idle');`
      );
      for (const path of ['/press-kit', '/es/press-kit']) {
        const response = await request.get(path);
        expect(response.status(), path).toBe(200);
        expect(response.headers()['cache-control']).toBe('no-store');
        const html = await response.text();
        expect(html).toContain('press@lumen.example');
        expect(html).toMatch(/<meta name="robots" content="noindex/);
        expect(html).not.toContain('rel="canonical"');
        expect(html).not.toContain('rel="alternate"');
        expect(html).not.toContain('property="og:');
        // No facts in the HTML and none in the serialized props of the copy islands.
        expect(html).not.toContain(fact);
        expect(html).not.toContain('Cuida un faro flotante');
        expect(html).not.toContain('copy-status-short');
      }
      const sitemapResponse = await request.get('/sitemap.xml');
      expect(sitemapResponse.status()).toBe(200);
      expect(sitemapResponse.headers()['content-type']).toContain('application/xml');
      const sitemap = await sitemapResponse.text();
      expect(sitemap).toContain('<urlset');
      expect(sitemap).toContain('/team');
      expect(sitemap).not.toContain('/press-kit');
    });
  }

  test('releases the kit again for a valid past integer', async ({ request }) => {
    d1(
      "INSERT OR REPLACE INTO press_kit (id, embargo_until, status) VALUES (1, 1700000000000, 'idle');"
    );
    const response = await request.get('/press-kit');
    expect(response.headers()['cache-control']).toBe('no-store');
    expect(await response.text()).toContain(fact);
    expect(await (await request.get('/sitemap.xml')).text()).toContain('/es/press-kit');
  });
});

test.describe('hidden Spanish text', () => {
  const ids = "'technical-sound-designer','driftlight','kai-moreno'";

  test.beforeAll(() => {
    d1(
      `UPDATE settings SET stale_policy = 'hide'; UPDATE published_snapshot SET version = version + 1 WHERE entity_id IN (${ids}) AND locale = 'en';`
    );
  });

  test.afterAll(() => {
    d1(
      `UPDATE settings SET stale_policy = 'keep'; UPDATE published_snapshot SET version = version - 1 WHERE entity_id IN (${ids}) AND locale = 'en';`
    );
  });

  test('keeps the wishlist, header, menu, footer and language picker on a working path', async ({
    page,
    browser,
  }) => {
    const response = await page.goto('/es/driftlight');
    expect(response?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Aún no disponible en español'
    );
    await expect(page.locator('link[rel="canonical"], link[rel="alternate"]')).toHaveCount(0);
    const english = page.getByRole('link', { name: 'Ver la versión en inglés' });
    await expect(english).toHaveAttribute('href', '/driftlight#wishlist');
    await page.getByRole('link', { name: 'Añadir Driftlight a deseados' }).first().click();
    await expect(page).toHaveURL(/\/es\/driftlight#wishlist$/);
    await expect(page.locator('#wishlist')).toBeVisible();
    // Footer without JavaScript.
    const plain = await browser.newContext({ javaScriptEnabled: false });
    const bare = await plain.newPage();
    await bare.goto('/es/press-kit');
    await expect(bare.getByRole('heading', { level: 1 })).toHaveText(
      'Aún no disponible en español'
    );
    await bare
      .getByRole('navigation', { name: 'Pie de página' })
      .getByRole('link', { name: 'Driftlight' })
      .click();
    await expect(bare).toHaveURL(/\/es\/driftlight$/);
    await plain.close();
    // Language picker from the English page.
    await page.goto('/driftlight');
    await page.getByRole('combobox', { name: 'Language: EN' }).click();
    await page.getByRole('option', { name: 'Español' }).click();
    await expect(page).toHaveURL(/\/es\/driftlight/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Aún no disponible en español'
    );
    // Mobile menu.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/es');
    await page
      .getByRole('button', { name: /menú|menu/i })
      .first()
      .click();
    await page.getByRole('link', { name: 'Prensa' }).first().click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Aún no disponible en español'
    );
  });

  test('keeps the 404 on hidden details, with the message only when English is public', async ({
    request,
  }) => {
    for (const path of ['/es/jobs/technical-sound-designer', '/es/team/kai-moreno']) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(404);
      const html = await response.text();
      expect(html).toContain('Aún no disponible en español');
      expect(html).toContain(`href="${path.replace('/es', '')}"`);
      expect(html).not.toContain('rel="canonical"');
    }
    for (const path of [
      '/es/jobs/gameplay-programmer',
      '/es/jobs/nobody',
      '/es/team/nobody',
      '/es/jobs/bad_slug',
    ]) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(404);
      expect(await response.text(), path).not.toContain('Ver la versión en inglés');
    }
    const sitemap = await (await request.get('/sitemap.xml')).text();
    expect(sitemap).not.toContain('/es/driftlight');
    expect(sitemap).toContain('/driftlight');
  });
});

test.describe('a real failure', () => {
  test.beforeAll(() => d1('ALTER TABLE published_snapshot RENAME TO published_snapshot_off;'));

  test.afterAll(() => d1('ALTER TABLE published_snapshot_off RENAME TO published_snapshot;'));

  test('answers a Spanish 500 through the real rewrite, with hardened headers', async ({
    request,
  }) => {
    const spanish = await request.get('/es/jobs');
    expect(spanish.status()).toBe(500);
    const html = await spanish.text();
    expect(html).toContain('<html lang="es"');
    expect(html).toContain('Algo salió mal');
    expect(html).not.toContain('rel="canonical"');
    expect(spanish.headers()['x-robots-tag']).toBe('noindex, nofollow');
    expect(spanish.headers()['x-frame-options']).toBe('DENY');
    const english = await request.get('/jobs');
    expect(english.status()).toBe(500);
    expect(await english.text()).toContain('Something went wrong');
  });

  test('fails the sitemap instead of serving XML, and keeps robots.txt independent', async ({
    request,
  }) => {
    const sitemap = await request.get('/sitemap.xml');
    expect(sitemap.status()).toBe(500);
    expect(sitemap.headers()['content-type']).not.toContain('xml');
    expect((await request.get('/robots.txt')).status()).toBe(200);
  });
});

test.describe('a guard that cannot read the accounts', () => {
  test.afterAll(() => d1('ALTER TABLE user_off RENAME TO user;'));

  test('answers a 500 in the language of the address, and only to somebody it knows', async ({
    page,
    request,
  }) => {
    await page.goto('/es/cms/login');
    await page.getByLabel('Correo electrónico', { exact: true }).fill('editor@e2e.test');
    await page.getByLabel('Contraseña', { exact: true }).fill(process.env.E2E_PASSWORD ?? '');
    await page.getByRole('button', { name: 'Iniciar sesión', exact: true }).click();
    await expect(page).toHaveURL('/es/cms');

    d1('ALTER TABLE user RENAME TO user_off;');
    for (const [path, lang, title] of [
      ['/es/cms', 'es', 'Algo salió mal'],
      ['/cms', 'en', 'Something went wrong'],
    ]) {
      const response = await page.request.get(path);
      expect(response.status(), path).toBe(500);
      const html = await response.text();
      expect(html).toContain(`<html lang="${lang}"`);
      expect(html).toContain(title);
      expect(html).not.toContain('rel="canonical"');
      expect(response.headers()).toMatchObject({
        'cache-control': 'no-store',
        'x-robots-tag': 'noindex, nofollow',
        'referrer-policy': 'same-origin',
        'x-frame-options': 'DENY',
      });
      expect((await request.get(path)).status(), path).toBe(404);
    }
    for (const path of ['/', '/es', '/team', '/sitemap.xml', '/robots.txt'])
      expect((await page.request.get(path)).status(), path).toBe(200);
  });
});
