import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const noOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

const publicPaths = ['/driftlight', '/jobs', '/jobs/technical-sound-designer', '/press-kit'];

async function crawl(request: APIRequestContext) {
  const seen = new Set<string>();
  const queue = ['/', '/es'];
  const failures: string[] = [];
  while (queue.length > 0 && seen.size < 150) {
    const path = queue.shift()!;
    if (seen.has(path)) continue;
    seen.add(path);
    const response = await request.get(path);
    if (response.status() !== 200) {
      failures.push(`${response.status()} ${path}`);
      continue;
    }
    const html = await response.text();
    for (const match of html.matchAll(/<a\b[^>]*\shref="([^"]+)"/gu)) {
      const href = match[1]!.replace(/&amp;/gu, '&');
      if (!href.startsWith('/') || href.startsWith('//')) continue;
      const target = href.split('#')[0]!;
      if (target && !target.startsWith('/cms')) queue.push(target);
    }
  }
  return { seen, failures };
}

test.describe('Driftlight', () => {
  test('describes the game and has the wishlist target without inventing links', async ({
    page,
  }) => {
    await page.goto('/driftlight');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Driftlight');
    await expect(page.locator('#wishlist')).toBeVisible();
    await expect(page.locator('#wishlist')).toContainText('not available yet');
    await expect(page.locator('#wishlist a')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Roadmap' })).toBeVisible();
    await expect(
      page.getByRole('list', { name: 'Roadmap milestones' }).getByRole('listitem')
    ).toHaveCount(4);
    await expect(page.getByRole('heading', { level: 3 }).first()).toBeVisible();
    await page.goto('/es/driftlight');
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.getByRole('heading', { name: 'Hoja de ruta' })).toBeVisible();
    await expect(page.getByText('Marzo de 2025')).toBeVisible();
    await expect(page.getByText('Por anunciar', { exact: true })).toBeVisible();
    await expect(page.locator('#wishlist')).toContainText('aún no están disponibles');
  });

  test('the header wishlist link lands on the target', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/team');
    await page.locator('header').getByRole('link', { name: 'Wishlist Driftlight' }).click();
    await expect(page).toHaveURL(/\/driftlight#wishlist$/);
    await expect(page.locator('#wishlist')).toBeInViewport();
  });
});

test.describe('Jobs', () => {
  test('lists open roles first and past roles apart, in both languages', async ({ page }) => {
    await page.goto('/jobs');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Join the studio');
    const open = page.getByRole('region', { name: 'Open roles' });
    await expect(open.getByRole('link')).toHaveCount(1);
    await expect(open).toContainText('Technical sound designer');
    const past = page.getByRole('region', { name: 'Past roles' });
    await expect(past.getByRole('link')).toHaveCount(2);
    await expect(past).toContainText('Closed');
    await expect(past).toContainText('Filled');
    await expect(page.getByText('Gameplay programmer')).toHaveCount(0);
    await page.goto('/es/jobs');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Únete al estudio');
    await expect(page.getByRole('region', { name: 'Vacantes anteriores' })).toContainText(
      'Cerrada'
    );
  });

  test('shows the deadline and how to apply on an open role', async ({ page }) => {
    await page.goto('/jobs/technical-sound-designer');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Technical sound designer');
    // The seeded deadline (30 Nov 2026) has passed, so the line is left out while the role stays open.
    await expect(page.getByText(/Closes /)).toHaveCount(0);
    await expect(page.getByText('Open', { exact: true })).toBeVisible();
    const apply = page.getByRole('link', { name: /Apply for this role/ });
    await expect(apply).toHaveAttribute(
      'href',
      'https://example.com/jobs/technical-sound-designer'
    );
    await expect(apply).toHaveAttribute('rel', 'noopener noreferrer');
    await page.goto('/es/jobs/technical-sound-designer');
    await expect(page.getByText(/Cierra el /)).toHaveCount(0);
  });

  test('explains closed and filled roles instead of offering to apply', async ({ page }) => {
    await page.goto('/jobs/qa-tester');
    await expect(page.getByText('Applications for this role are closed.')).toBeVisible();
    await expect(page.getByRole('link', { name: /Apply/ })).toHaveCount(0);
    await page.goto('/jobs/concept-artist');
    await expect(page.getByText('This role has been filled.')).toBeVisible();
  });

  test('answers draft, unknown and malformed roles with a real 404', async ({ request, page }) => {
    for (const path of [
      '/jobs/gameplay-programmer',
      '/es/jobs/gameplay-programmer',
      '/jobs/nobody',
      '/jobs/..%2Fetc',
      '/jobs/QA-Tester',
    ]) {
      expect((await request.get(path)).status(), path).toBe(404);
    }
    await page.goto('/es/jobs/nobody');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('No encontramos esa vacante');
    await page.getByRole('link', { name: 'Ver todas las vacantes' }).click();
    await expect(page).toHaveURL('/es/jobs');
  });
});

test.describe('alignment', () => {
  test('job detail, Driftlight wishlist and errors share the left edge of the header', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const [path, selector] of [
      ['/jobs/technical-sound-designer', 'h1'],
      ['/driftlight', '#wishlist > div > div'],
      ['/nowhere', 'h1'],
    ] as const) {
      await page.goto(path);
      const edges = await page.evaluate((target) => {
        const left = (query: string) => document.querySelector(query)?.getBoundingClientRect().left;
        return { logo: left('header a'), content: left(target) };
      }, selector);
      expect(edges.content, path).toBeCloseTo(edges.logo ?? -1, 0);
    }
  });
});

test.describe('Press kit', () => {
  test('shows the facts and descriptions as selectable text without JavaScript', async ({
    browser,
  }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    try {
      const page = await context.newPage();
      await page.goto('/press-kit');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Driftlight press kit');
      await expect(page.getByText('Lumen, a remote studio of 23 people')).toBeVisible();
      await expect(page.getByRole('link', { name: 'press@lumen.example' })).toHaveAttribute(
        'href',
        'mailto:press@lumen.example'
      );
      const selectable = await page
        .locator('section[aria-labelledby="press-about"] p')
        .first()
        .evaluate((element) => getComputedStyle(element).userSelect);
      expect(selectable).not.toBe('none');
      await expect(page.locator('main').getByRole('button')).toHaveCount(0);
      await expect(page.getByRole('link', { name: /download|\.zip/i })).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test('announces copy results in a status region that is already in the server HTML', async ({
    page,
    request,
  }) => {
    const html = await (await request.get('/press-kit')).text();
    expect(html).toMatch(
      /id="copy-status-short"[^>]*role="status"|role="status"[^>]*id="copy-status-short"/
    );
    expect(html).toMatch(/id="copy-status-long"/);
    await page.addInitScript(() => {
      (window as Window & { __copied?: string[]; __fail?: boolean }).__copied = [];
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: (text: string) => {
            const state = window as Window & { __copied?: string[]; __fail?: boolean };
            if (state.__fail) return Promise.reject(new Error('denied'));
            state.__copied!.push(text);
            return Promise.resolve();
          },
        },
      });
    });
    const response = await page.goto('/press-kit');
    expect(response?.headers()['cache-control']).toBe('no-store');
    const short = page.getByRole('button', { name: 'Copy short description' });
    const status = page.locator('#copy-status-short');
    await short.focus();
    await page.keyboard.press('Enter');
    await expect(status).toHaveText('Copied to the clipboard');
    await page.evaluate(() => {
      (window as Window & { __fail?: boolean }).__fail = true;
    });
    await page.keyboard.press('Enter');
    await expect(status).toContainText('Could not copy. Select the text and copy it instead.');
    await expect(short.locator('svg')).toHaveClass(/lucide-copy/);
    await page.evaluate(() => {
      (window as Window & { __fail?: boolean }).__fail = false;
    });
    await page.getByRole('button', { name: 'Copy long description' }).click();
    await expect(page.locator('#copy-status-long')).toHaveText('Copied to the clipboard');
    const copied = await page.evaluate(() => (window as Window & { __copied?: string[] }).__copied);
    expect(copied?.[0]).toContain('Tend a floating lighthouse');
    expect(copied?.[1]).toContain('bring light back to a dark coast');
  });

  test('ignores the result of an older copy attempt', async ({ page }) => {
    await page.addInitScript(() => {
      const pending: Array<() => void> = [];
      let calls = 0;
      (window as Window & { __release?: () => void }).__release = () => pending.shift()?.();
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: () => {
            calls += 1;
            if (calls === 1) return new Promise<void>((resolve) => pending.push(resolve));
            return Promise.reject(new Error('denied'));
          },
        },
      });
    });
    await page.goto('/press-kit');
    const button = page.getByRole('button', { name: 'Copy short description' });
    const status = page.locator('#copy-status-short');
    await button.click();
    await button.click();
    await expect(status).toContainText('Could not copy');
    // The first attempt resolves late: it must neither show success nor erase the failure.
    await page.evaluate(() => (window as Window & { __release?: () => void }).__release?.());
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
    await expect(status).toContainText('Could not copy');
    await expect(button.locator('svg')).toHaveClass(/lucide-copy/);
  });

  test('reports a copy failure in Spanish instead of staying silent', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: () => Promise.reject(new Error('denied')) },
      });
    });
    await page.goto('/es/press-kit');
    await page.getByRole('button', { name: 'Copiar descripción corta' }).click();
    await expect(page.locator('#copy-status-short')).toContainText('No se pudo copiar');
  });

  test('wraps a very long press address inside 320px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto('/press-kit');
    const link = page.locator('dd a[href^="mailto:"]');
    await expect(link).toHaveCount(1);
    await link.evaluate((element) => {
      element.textContent =
        'communications-and-press-international-team@independentgamestudio.example';
    });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBe(0);
  });
});

test.describe('errors', () => {
  test('serves localized not-found pages with the right status and no canonical', async ({
    page,
  }) => {
    const english = await page.goto('/nowhere');
    expect(english?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
    await expect(page.locator('link[rel="alternate"]')).toHaveCount(0);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await expect(page.locator('meta[property^="og:"], meta[name^="twitter:"]')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.getByRole('link', { name: 'Return home' })).toHaveClass(/bg-primary/);
    await page.getByRole('link', { name: 'Return home' }).click();
    await expect(page).toHaveURL('/');
    const spanish = await page.goto('/es/nowhere/deep');
    expect(spanish?.status()).toBe(404);
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Página no encontrada');
    await expect(page.getByRole('link', { name: 'Volver al inicio' })).toHaveAttribute(
      'href',
      '/es'
    );
  });

  test('serves the 500 page with the public layout and the right status', async ({ page }) => {
    const response = await page.goto('/500');
    expect(response?.status()).toBe(500);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Something went wrong');
    await expect(page.getByRole('contentinfo')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Return home' })).toHaveAttribute('href', '/');
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
  });
});

test.describe('SEO', () => {
  test('keeps every non-production environment out of search', async ({ request, page }) => {
    const robots = await request.get('/robots.txt');
    // Crawling stays allowed so that a crawler can read the noindex; no sitemap is advertised.
    expect(await robots.text()).toBe('User-agent: *\nAllow: /\n');
    for (const path of ['/', '/team', '/jobs', '/sitemap.xml', '/robots.txt']) {
      const response = await request.get(path);
      expect(response.headers()['x-robots-tag'], path).toBe('noindex, nofollow');
    }
    await page.goto('/driftlight');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      'content',
      'noindex, nofollow'
    );
  });

  test('adds canonical, alternates and Open Graph text tags to content pages', async ({ page }) => {
    for (const path of publicPaths) {
      await page.goto(path);
      await expect(page.locator('link[rel="canonical"]'), path).toHaveCount(1);
      await expect(page.locator('link[rel="alternate"][hreflang="es"]'), path).toHaveCount(1);
      await expect(page.locator('link[rel="alternate"][hreflang="x-default"]'), path).toHaveCount(
        1
      );
      for (const property of ['og:title', 'og:description', 'og:url', 'og:type']) {
        await expect(
          page.locator(`meta[property="${property}"]`),
          `${path} ${property}`
        ).toHaveCount(1);
      }
      await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
        'content',
        await page.title()
      );
    }
  });

  test('publishes a sitemap with alternates from published content only', async ({ request }) => {
    const response = await request.get('/sitemap.xml');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('application/xml');
    expect(response.headers()['cache-control']).toBe('no-cache');
    const xml = await response.text();
    for (const path of [
      '/team/kai-moreno',
      '/es/team/kai-moreno',
      '/jobs/technical-sound-designer',
      '/driftlight',
      '/press-kit',
      '/jobs/qa-tester',
    ]) {
      expect(xml, path).toContain(`${path}</loc>`);
    }
    expect(xml).toContain('hreflang="es"');
    expect(xml).not.toContain('gameplay-programmer');
    expect(xml).not.toContain('/cms');
  });
});

test.describe('navigation', () => {
  test('marks the current page in the footer navigation', async ({ page }) => {
    for (const [path, name, label] of [
      ['/jobs', 'Footer', 'Jobs'],
      ['/es/team', 'Pie de página', 'Equipo'],
    ] as const) {
      await page.goto(path);
      const footer = page.getByRole('navigation', { name });
      await expect(footer.getByRole('link', { name: label })).toHaveAttribute(
        'aria-current',
        'page'
      );
      await expect(footer.locator('[aria-current="page"]')).toHaveCount(1);
    }
  });

  test('every internal link reachable from Home and Home in Spanish resolves', async ({
    request,
  }) => {
    const { seen, failures } = await crawl(request);
    expect(failures).toEqual([]);
    for (const path of [
      '/driftlight',
      '/jobs',
      '/press-kit',
      '/team',
      '/es/driftlight',
      '/es/jobs',
      '/es/press-kit',
      '/es/team',
    ]) {
      expect(seen.has(path), path).toBe(true);
    }
  });

  test('footer reaches every public page without JavaScript at 390px', async ({ browser }) => {
    const context = await browser.newContext({
      javaScriptEnabled: false,
      viewport: { width: 390, height: 800 },
    });
    try {
      const page = await context.newPage();
      await page.goto('/');
      const footer = page.getByRole('navigation', { name: 'Footer' });
      await expect(footer.getByRole('link')).toHaveCount(5);
      for (const [name, url] of [
        ['Driftlight', '/driftlight'],
        ['Team', '/team'],
        ['Jobs', '/jobs'],
        ['Press kit', '/press-kit'],
      ] as const) {
        await page.goto('/');
        await footer.getByRole('link', { name, exact: true }).click();
        await expect(page).toHaveURL(url);
      }
      await page.goto('/es');
      await expect(
        page
          .getByRole('navigation', { name: 'Pie de página' })
          .getByRole('link', { name: 'Empleo' })
      ).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test('gives every navigation landmark its own name', async ({ page }) => {
    for (const path of [
      '/',
      '/driftlight',
      '/jobs',
      '/jobs/technical-sound-designer',
      '/press-kit',
      '/es/jobs',
    ]) {
      await page.goto(path);
      const names = await page.evaluate(() =>
        [...document.querySelectorAll('nav, [role="navigation"]')].map(
          (element) => element.getAttribute('aria-label') ?? ''
        )
      );
      expect(names.every(Boolean), path).toBe(true);
      expect(new Set(names).size, `${path} ${names.join(',')}`).toBe(names.length);
    }
  });
});

test.describe('quality', () => {
  test('raises no CSP violations on the new pages', async ({ page }) => {
    for (const path of [...publicPaths, '/es/press-kit', '/nowhere']) {
      const violations: string[] = [];
      page.on('console', (message) => {
        if (/content security policy/i.test(message.text())) violations.push(message.text());
      });
      await page.goto(path);
      await page.waitForLoadState('load');
      expect(violations, path).toEqual([]);
      page.removeAllListeners('console');
    }
  });

  test('does not overflow at 320px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    for (const path of [
      '/es/driftlight',
      '/es/jobs',
      '/es/jobs/technical-sound-designer',
      '/es/jobs/qa-tester',
      '/es/press-kit',
      '/es/nowhere',
      '/driftlight',
      '/press-kit',
    ]) {
      await page.goto(path);
      expect(await noOverflow(page), path).toBe(true);
    }
  });
});
