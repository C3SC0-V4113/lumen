import { randomInt } from 'node:crypto';

import { expect, test, type APIResponse, type BrowserContext, type Page } from '@playwright/test';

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

const ready = (page: Page) => expect(page.locator('astro-island[ssr]')).toHaveCount(0);

async function everything(response: APIResponse) {
  const headers = { ...response.headers() };
  delete headers.date;
  return { status: response.status(), headers, body: await response.text() };
}

test('a refused CMS address answers exactly like one that does not exist', async ({ request }) => {
  // The second address has the same length and shape, and nothing behind it.
  const pairs = [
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
  ];
  const sameAddress = (text: string) => text.replace(/xms|%(?:25)?78ms|apx/gi, 'X');
  const hidden = (text: string) => text.replace(/cms|%(?:25)?63ms|api/gi, 'X');
  for (const method of ['GET', 'HEAD', 'POST', 'DELETE']) {
    for (const [refused, unknown] of pairs) {
      const options = { method, headers: { origin } };
      const actual = await everything(await request.fetch(refused, options));
      const expected = await everything(await request.fetch(unknown, options));
      expect(actual.status, `${method} ${refused}`).toBe(404);
      expect(actual.headers, `${method} ${refused}`).toEqual(expected.headers);
      expect(hidden(actual.body), refused).toBe(hidden(sameAddress(expected.body)));
      expect(actual.headers['cache-control']).toBe('no-store');
      expect(actual.headers['x-robots-tag']).toBe('noindex, nofollow');
    }
  }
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
      await page.goto('/es/cms?from=mail&n=2');
      await expect(page).toHaveURL(
        `/es/cms/login?next=${encodeURIComponent('/es/cms?from=mail&n=2')}`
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
});

test('the mobile menu works with the keyboard and returns the focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await signIn(page, 'admin');
  await page.goto('/es/cms');
  await ready(page);
  const trigger = page.getByRole('button', { name: 'Abrir menú' });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('dialog', { name: 'Menú del estudio' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Resumen' })).toHaveAttribute('aria-current', 'page');
  await expect(menu.getByRole('button', { name: /Tema/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();

  await page.keyboard.press('Enter');
  await menu.getByRole('button', { name: 'Cerrar menú' }).click();
  await expect(menu).toBeHidden();
});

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

  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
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
  await signIn(page, 'admin');
  await page.setViewportSize({ width: 320, height: 700 });
  for (const path of ['/cms', '/es/cms']) {
    await page.goto(path);
    await ready(page);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow, path).toBe(0);
  }
  await page.getByRole('button', { name: /^Cuenta/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Cerrar sesión' })).toBeInViewport();
  expect(violations).toEqual([]);
});
