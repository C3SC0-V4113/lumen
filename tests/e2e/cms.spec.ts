import { randomInt } from 'node:crypto';

import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type BrowserContext,
  type Page,
} from '@playwright/test';

import { cspViolations, listenForCspViolations } from './setup/csp';

const origin = 'http://127.0.0.1:4174';
const password = process.env.E2E_PASSWORD ?? '';

test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({
    'cf-connecting-ip': `10.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}`,
  });
});

async function submit(page: Page, name: string, lang: 'en' | 'es' = 'en') {
  const [email, secret, button] =
    lang === 'en'
      ? ['Email', 'Password', 'Sign in']
      : ['Correo electrónico', 'Contraseña', 'Iniciar sesión'];
  await page.getByLabel(email, { exact: true }).fill(`${name}@e2e.test`);
  await page.getByLabel(secret, { exact: true }).fill(password);
  await page.getByRole('button', { name: button, exact: true }).click();
}

async function signIn(page: Page, name: string) {
  await page.goto('/cms/login');
  await submit(page, name);
  await expect(page).toHaveURL('/cms');
}

/** What the browser is left with when the session cookie reaches its end. */
const endSession = (context: BrowserContext) => context.clearCookies({ name: 'lumen.session' });

/** Safari reaches buttons with Option+Tab unless the person changes a setting. */
const tabKeys = { chromium: 'Tab', firefox: 'Tab', webkit: 'Alt+Tab' };

const ready = (page: Page) => expect(page.locator('astro-island[ssr]')).toHaveCount(0);

async function everything(response: APIResponse) {
  const headers = { ...response.headers() };
  delete headers.date;
  return {
    status: response.status(),
    statusText: response.statusText(),
    headers,
    // Astro hashes the props of an island, which it also prints. The site menu gets the address.
    body: (await response.text()).replace(/(<astro-island uid=")\w+/g, '$1'),
  };
}

/** The second address has the same length and shape, and nothing behind it. */
const refusedPairs = [
  ['/cms', '/xms'],
  ['/cms/', '/xms/'],
  ['/CMS', '/XMS'],
  ['/%63ms', '/%78ms'],
  ['/%2563ms', '/%2578ms'],
  ['/cms/team', '/xms/team'],
  ['/cms?tab=1', '/xms?tab=1'],
  ['/cms/login/x', '/xms/login/x'],
  ['/es/cms', '/es/xms'],
  ['/es/cms/', '/es/xms/'],
  ['/es/cms/team', '/es/xms/team'],
  ['/api/cms', '/apx/cms'],
  ['/es/api/cms', '/es/apx/cms'],
];

/** Asks for every pair. Returns both answers, without the address, to compare them whole. */
async function askBoth(
  request: APIRequestContext,
  methods: string[],
  pairs: string[][] = refusedPairs
) {
  const withoutAddress = (text: string) =>
    text.replace(/[cx]ms|%(?:25)?(?:63|78)ms|api|apx/gi, 'X');
  const ask = async (method: string, path: string) => {
    const answer = await everything(await request.fetch(path, { method, headers: { origin } }));
    return { method, path: withoutAddress(path), ...answer, body: withoutAddress(answer.body) };
  };
  const refused = [];
  const unknown = [];
  for (const method of methods)
    for (const [first, second] of pairs) {
      refused.push(await ask(method, first));
      unknown.push(await ask(method, second));
    }
  // Anything but a 404 that is not stored, not indexed and sets no cookie.
  const exposed = refused.filter(
    ({ status, headers }) =>
      status !== 404 ||
      headers['cache-control'] !== 'no-store' ||
      headers['x-robots-tag'] !== 'noindex, nofollow' ||
      'set-cookie' in headers
  );
  return { refused, unknown, exposed };
}

test('a refused CMS address answers exactly like one that does not exist', async ({ request }) => {
  const strangers = await askBoth(request, ['GET', 'HEAD', 'POST', 'DELETE']);
  expect(strangers.refused).toEqual(strangers.unknown);
  expect(strangers.exposed).toEqual([]);
});

test("that answer is the site's 404 page in the language of the address", async ({ request }) => {
  for (const [path, lang, title, home] of [
    ['/cms', 'en', 'Page not found', '/'],
    ['/es/cms', 'es', 'Página no encontrada', '/es'],
    ['/api/cms', 'en', 'Page not found', '/'],
    ['/es/api/cms', 'es', 'Página no encontrada', '/es'],
  ]) {
    const html = await (await request.get(path)).text();
    expect(html, path).toContain(`<html lang="${lang}" data-surface="site"`);
    expect(html, path).toContain(`<title>${title}</title>`);
    expect(html, path).toMatch(new RegExp(`<a [^>]*href="${home}"`));
    expect(html, path).not.toMatch(/rel="(?:canonical|alternate)"|href="[^"]*cms/);
  }
});

test('so does an ended session, to anybody who signed out or asks for an API route', async ({
  page,
  context,
}) => {
  await signIn(page, 'editor');
  const cookies = await context.cookies();
  await endSession(context);
  // This browser may learn that the CMS exists, but its pages are the only thing it is told about.
  const returning = await askBoth(page.request, ['GET'], [['/api/cms', '/apx/cms']]);
  expect(returning.refused).toEqual(returning.unknown);
  expect(returning.exposed).toEqual([]);

  // The same session cookie after signing out names a session that no longer exists.
  await context.addCookies(cookies);
  await page.goto('/cms');
  await page.getByRole('button', { name: 'Account: E2E editor' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL('/cms/login');
  await context.addCookies(cookies.filter(({ name }) => name !== 'lumen.returning'));
  const ended = await askBoth(page.request, ['GET', 'POST']);
  expect(ended.refused).toEqual(ended.unknown);
  expect(ended.exposed).toEqual([]);
});

test('a refused action answers exactly like one that does not exist', async ({ request }) => {
  const post = async (path: string) =>
    everything(await request.post(path, { headers: { origin }, data: {} }));
  const real = await post('/_actions/auth.createInvitation');
  const unknown = await post('/_actions/auth.createInvitatiox');
  expect(real.status).toBe(404);
  expect(real.headers).toEqual(unknown.headers);
  expect(real.body.replaceAll('Invitation', 'X')).toBe(unknown.body.replaceAll('Invitatiox', 'X'));

  for (const page of ['/', '/cms/login', '/nothing']) {
    const form = async (name: string) =>
      everything(await request.post(`${page}?_action=${name}`, { headers: { origin }, form: {} }));
    const refused = await form('auth.createPasswordReset');
    expect(refused.status, page).toBe(404);
    expect(refused, page).toEqual(await form('auth.doesNotExist'));
  }
});

for (const role of ['admin', 'editor', 'translator', 'contributor'] as const) {
  const content = ['Pages', 'Team', 'Games', 'Jobs', 'Press kit'];
  const unavailable = {
    admin: [...content, 'Media library', 'People and roles', 'Settings'],
    editor: [...content, 'Media library'],
    translator: content,
    contributor: ['My profile'],
  }[role];
  const subtitle =
    role === 'contributor' ? 'Where your own profile stands.' : /^What is on the site/;

  test(`${role} gets in and sees only their sections`, async ({ page }) => {
    await signIn(page, role);
    for (const path of ['/cms', '/cms/', '/es/cms', '/%63ms']) {
      const response = await page.request.get(path);
      expect(response.status(), path).toBe(200);
      expect(response.headers()['cache-control'], path).toBe('no-store');
      expect(response.headers()['x-robots-tag'], path).toBe('noindex, nofollow');
    }
    for (const path of ['/CMS', '/cms/team', '/cms/nothing', '/api/cms'])
      expect((await page.request.get(path)).status(), path).toBe(404);

    await expect(page.locator('h1 + p')).toHaveText(subtitle);
    const menu = page.getByRole('navigation', { name: 'Content', exact: true });
    await expect(menu.getByRole('link')).toHaveText(['Overview']);
    await expect(menu.getByRole('link')).toHaveAttribute('aria-current', 'page');
    // Sections that do not exist yet are listed, but nobody can follow them to a 404.
    const listed = page.getByRole('button', { name: /not available yet$/ });
    await expect(listed).toHaveCount(unavailable.length);
    for (const [index, label] of unavailable.entries()) {
      await expect(listed.nth(index)).toContainText(label);
      await expect(listed.nth(index)).toBeDisabled();
    }
  });
}

test('someone deactivated while signed in is a stranger on the next request', async ({
  page,
  browser,
}, info) => {
  await signIn(page, `leaver-${info.project.name}`);
  const admin = await browser.newContext({
    extraHTTPHeaders: { 'cf-connecting-ip': `10.77.${randomInt(256)}.${randomInt(256)}` },
  });
  const adminPage = await admin.newPage();
  await signIn(adminPage, 'admin');
  // See setup/accounts.ts: this is what deactivates a leaver.
  const response = await adminPage.request.post('/_actions/auth.createPasswordReset', {
    headers: { origin },
    data: { userId: `e2e-leaver-${info.project.name}` },
  });
  expect(response.status()).toBe(200);
  await admin.close();

  expect((await page.goto('/cms'))?.status()).toBe(404);
  // Its browser still has the session cookie and the returning one.
  const deactivated = await askBoth(page.request, ['GET', 'POST']);
  expect(deactivated.refused).toEqual(deactivated.unknown);
  expect(deactivated.exposed).toEqual([]);
  const action = await page.request.post('/_actions/auth.createInvitation', {
    headers: { origin },
    data: {},
  });
  expect(action.status()).toBe(404);
});

for (const javaScriptEnabled of [true, false]) {
  test.describe(`an ended session, script ${javaScriptEnabled ? 'on' : 'off'}`, () => {
    test.use({ javaScriptEnabled });

    test('leads back to the same page after signing in', async ({ page, context }) => {
      await signIn(page, 'editor');
      await endSession(context);
      await page.goto('/es/cms/?from=mail&n=2');
      await expect(page).toHaveURL(
        `/es/cms/login?ended=1&next=${encodeURIComponent('/es/cms?from=mail&n=2')}`
      );
      await expect(page.getByRole('status')).toContainText('Tu sesión terminó');

      // A refusal in between must not lose the way back.
      await page.getByLabel('Correo electrónico', { exact: true }).fill('editor@e2e.test');
      await page.getByLabel('Contraseña', { exact: true }).fill('not the password');
      await page.getByRole('button', { name: 'Iniciar sesión', exact: true }).click();
      await expect(page.getByRole('alert')).toContainText('no son correctos');
      await submit(page, 'editor', 'es');
      await expect(page).toHaveURL('/es/cms?from=mail&n=2');
    });

    test('is explained even when there is no page to return to, and only then', async ({
      page,
      context,
    }) => {
      for (const query of ['ended=0', 'ended=', 'next=%2Fcms']) {
        await page.goto(`/cms/login?${query}`);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expect(page.getByRole('status')).toHaveCount(0);
      }
      await submit(page, 'editor');
      await expect(page).toHaveURL('/cms');
      await endSession(context);
      await page.goto('/cms/a%2Fb');
      await expect(page).toHaveURL('/cms/login?ended=1');
      await expect(page.getByRole('status')).toHaveText('Your session ended');
    });

    test('never leads to another site', async ({ page }) => {
      for (const next of ['https://evil.example/cms', '//evil.example/cms', '/\\evil.example']) {
        await page.goto(`/cms/login?next=${encodeURIComponent(next)}`);
        await expect(page.getByRole('status')).toHaveCount(0);
        expect(await page.locator('form').innerHTML()).not.toContain('evil');
      }
      await submit(page, 'editor');
      await expect(page).toHaveURL('/cms');
    });
  });
}

test('an ended session tells actions so, and a forged return address is ignored', async ({
  page,
  context,
}) => {
  await signIn(page, 'admin');
  await endSession(context);
  const action = await page.request.post('/_actions/auth.createInvitation', {
    headers: { origin },
    data: {},
  });
  expect(action.status()).toBe(401);
  expect(await action.json()).toMatchObject({ code: 'UNAUTHORIZED' });

  const html = await (await page.request.get('/cms/login')).text();
  const csrf = /name="csrf"[^>]*value="([^"]+)"/.exec(html)?.[1] ?? '';
  const result = await page.request.post('/_actions/auth.signIn', {
    headers: { origin },
    multipart: { email: 'admin@e2e.test', password, csrf, next: 'https://evil.example/cms' },
  });
  expect(result.status()).toBe(200);
  expect(await result.text()).not.toContain('evil');
});

test('signing out in a second tab ends at the sign-in page, and then the CMS is hidden', async ({
  page,
  context,
}) => {
  await signIn(page, 'editor');
  const second = await context.newPage();
  await second.goto('/cms');
  await ready(second);
  for (const tab of [page, second]) {
    await tab.getByRole('button', { name: 'Account: E2E editor' }).click();
    await tab.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(tab).toHaveURL('/cms/login');
  }
  expect((await page.goto('/cms'))?.status()).toBe(404);
});

test('a collapsed sidebar arrives collapsed', async ({ page }) => {
  await signIn(page, 'editor');
  await ready(page);
  const sidebar = page.locator('[data-slot=sidebar]');
  await expect(sidebar).toHaveAttribute('data-state', 'expanded');
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(sidebar).toHaveAttribute('data-state', 'collapsed');
  // Only what can be used is left: an icon alone cannot say that it is unavailable.
  await expect(sidebar.getByRole('listitem')).toHaveCount(1);

  // The server already renders it that way, so nothing moves when the script loads.
  expect(await (await page.request.get('/cms')).text()).toContain('data-state="collapsed"');
  await page.reload();
  await expect(sidebar).toHaveAttribute('data-state', 'collapsed');
  const overview = sidebar.getByRole('link', { name: 'Overview' });
  await expect(overview).toHaveAttribute('aria-current', 'page');
  await ready(page);
  await overview.focus();
  await expect(page.locator('[data-slot=tooltip-content]')).toHaveText('Overview');
  await page.getByRole('button', { name: 'Expand sidebar' }).click();
  await expect(sidebar).toHaveAttribute('data-state', 'expanded');
  await expect(sidebar.getByRole('button', { name: /not available yet$/ })).toHaveCount(6);
});

test('the mobile menu takes the focus and gives it back', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await signIn(page, 'admin');
  await page.goto('/es/cms');
  await ready(page);
  const trigger = page.getByRole('button', { name: 'Abrir menú' });
  const menu = page.getByRole('dialog', { name: 'Menú del estudio' });
  const open = {
    keyboard: async () => {
      await trigger.focus();
      await page.keyboard.press('Enter');
    },
    pointer: () => trigger.click(),
  };
  const close = {
    escape: () => page.keyboard.press('Escape'),
    button: () => menu.getByRole('button', { name: 'Cerrar menú' }).click(),
  };
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  for (const opening of [open.keyboard, open.pointer])
    for (const closing of [close.escape, close.button]) {
      // Somewhere else, so only opening the menu can have moved it to the button.
      await page.locator('#main-content').focus();
      await opening();
      await expect(menu).toBeVisible();
      await expect(page.locator('[data-slot=sidebar-trigger]')).toHaveAttribute(
        'aria-expanded',
        'true'
      );
      await expect(menu.locator(':focus')).toHaveCount(1);
      await closing();
      await expect(menu).toBeHidden();
      await expect(trigger).toBeFocused();
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    }
  await open.keyboard();
  await expect(menu.getByRole('link', { name: 'Resumen' })).toHaveAttribute('aria-current', 'page');
  await expect(menu.getByRole('button', { name: /Tema/ })).toBeVisible();
  await expect(menu.getByRole('button', { name: /todavía no disponible$/ })).toHaveCount(8);
});

test.describe('without script', () => {
  test.use({ javaScriptEnabled: false });

  test('a narrow screen has the menu, the language and signing out', async ({
    page,
    browserName,
  }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await signIn(page, 'admin');
    await page.goto('/cms/');
    const menu = page.getByRole('navigation', { name: 'Studio menu' });
    await expect(menu.getByRole('link')).toHaveText(['Overview', 'Español']);
    await expect(menu.getByRole('link', { name: 'Overview' })).toHaveAttribute(
      'aria-current',
      'page'
    );
    // Nothing is offered that needs script.
    await expect(page.getByRole('button')).toHaveText(['Sign out']);
    await expect(page.getByRole('combobox')).toHaveCount(0);

    for (const name of ['Skip to content', 'Sign out', 'Overview', 'Español']) {
      await page.keyboard.press(tabKeys[browserName]);
      await expect(page.locator(':focus')).toHaveText(name);
    }
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/es\/cms\/?$/);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBe(0);
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL('/es/cms/login');
  });

  test('a wide screen keeps its sidebar and adds the language', async ({ page }) => {
    await signIn(page, 'editor');
    const menu = (name: string) => page.getByRole('navigation', { name, exact: true });
    await expect(menu('Content').getByRole('link')).toHaveText(['Overview']);
    await expect(menu('Studio menu').getByRole('link')).toHaveText(['Español']);
    await expect(page.getByRole('combobox')).toHaveCount(0);
  });
});

/** The parts of the sidebar that would change their size or place gradually. */
const movingParts = (page: Page) =>
  page.locator('[data-slot^=sidebar]').evaluateAll((elements) =>
    elements
      .filter((element) => {
        const { transitionProperty, transitionDuration } = getComputedStyle(element);
        const moves = /all|width|height|margin|padding|left|transform|translate/;
        return moves.test(transitionProperty) && /[1-9]/.test(transitionDuration);
      })
      .map((element) => element.getAttribute('data-slot'))
  );

for (const { reducedMotion, wide, narrow } of [
  { reducedMotion: 'reduce', wide: [], narrow: [] },
  {
    // The registry's own transitions, so the case above cannot pass by finding nothing.
    reducedMotion: 'no-preference',
    wide: ['sidebar-container', 'sidebar-gap', 'sidebar-group-label', 'sidebar-menu-button'],
    narrow: ['sidebar', 'sidebar-group-label', 'sidebar-menu-button'],
  },
] as const) {
  test(`the sidebar and its sheet respect the motion preference ${reducedMotion}`, async ({
    page,
  }) => {
    const parts = async () => [...new Set(await movingParts(page))].toSorted();
    await page.emulateMedia({ reducedMotion });
    await signIn(page, 'admin');
    await ready(page);
    expect(await parts()).toEqual(wide);
    await page.setViewportSize({ width: 390, height: 800 });
    await page.getByRole('button', { name: 'Open menu' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(await parts()).toEqual(narrow);
  });
}

test('language and theme are kept, and the skip link reaches the content', async ({
  page,
  browserName,
}) => {
  await signIn(page, 'editor');
  await ready(page);
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  await page.getByRole('button', { name: 'Dark theme' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.getByRole('combobox', { name: /Language/ }).click();
  await page.getByRole('option', { name: 'Español' }).click();
  await expect(page).toHaveURL('/es/cms');
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.getByRole('heading', { level: 1, name: 'Resumen' })).toBeVisible();

  await page.keyboard.press(tabKeys[browserName]);
  const skip = page.getByRole('link', { name: 'Saltar al contenido' });
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main-content')).toBeFocused();
});

test('the shell breaks no content security rule and fits a 320px screen', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (message) => {
    if (/content security policy|hydrat/i.test(message.text())) violations.push(message.text());
  });
  await listenForCspViolations(page);
  await signIn(page, 'admin');
  await page.setViewportSize({ width: 320, height: 700 });
  for (const path of ['/cms', '/es/cms']) {
    await page.goto(path);
    await ready(page);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow, path).toBe(0);
    expect(await cspViolations(page), path).toEqual([]);
  }
  await page.getByRole('button', { name: 'Abrir menú' }).click();
  const menu = page.getByRole('dialog', { name: 'Menú del estudio' });
  await menu.getByRole('combobox', { name: /Idioma/ }).click();
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toBeHidden();
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('combobox', { name: /Idioma/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await page.getByRole('button', { name: /^Cuenta/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Cerrar sesión' })).toBeInViewport();
  expect(await cspViolations(page)).toEqual([]);
  expect(violations).toEqual([]);
});
