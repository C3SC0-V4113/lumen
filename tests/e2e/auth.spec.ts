import { randomInt } from 'node:crypto';

import {
  expect,
  test,
  type APIRequestContext,
  type BrowserContext,
  type Page,
} from '@playwright/test';

const origin = 'http://127.0.0.1:4174';
const password = process.env.E2E_PASSWORD ?? '';
const nextPassword = `${password}-next`;

const copy = {
  en: {
    prefix: '',
    signIn: 'Sign in to the studio',
    email: 'Email',
    password: 'Password',
    submit: 'Sign in',
    wrong: 'The email or password is not correct.',
    signedIn: 'You are signed in',
    signOut: 'Sign out',
  },
  es: {
    prefix: '/es',
    signIn: 'Entra al estudio',
    email: 'Correo electrónico',
    password: 'Contraseña',
    submit: 'Iniciar sesión',
    wrong: 'El correo o la contraseña no son correctos.',
    signedIn: 'Has iniciado sesión',
    signOut: 'Cerrar sesión',
  },
} as const;

// Every test gets its own client address, so the attempt limits of one never reach another.
test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({ 'cf-connecting-ip': randomAddress() });
});

function randomAddress() {
  return `10.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}`;
}

async function sessionCookie(context: BrowserContext) {
  const cookie = (await context.cookies()).find(({ name }) => name === 'lumen.session');
  if (!cookie) throw new Error('There is no session cookie');
  return cookie;
}

function uniqueEmail() {
  return `person-${Date.now()}-${randomInt(1e6)}@e2e.test`;
}

async function signIn(page: Page, email: string, value: string, lang: 'en' | 'es' = 'en') {
  const text = copy[lang];
  await page.goto(`${text.prefix}/cms/login`);
  await submitSignIn(page, email, value, lang);
}

async function submitSignIn(page: Page, email: string, value: string, lang: 'en' | 'es' = 'en') {
  const text = copy[lang];
  await page.getByLabel(text.email, { exact: true }).fill(email);
  await page.getByLabel(text.password, { exact: true }).fill(value);
  await page.getByRole('button', { name: text.submit, exact: true }).click();
}

async function invite(request: APIRequestContext, email: string) {
  const response = await request.post('/_actions/auth.createInvitation', {
    headers: { origin },
    data: { email, name: 'Invited Person', role: 'editor' },
  });
  expect(response.status()).toBe(200);
  return linkFrom(await response.text());
}

/** Action results are serialized with devalue; the link is the only URL inside. */
function linkFrom(body: string) {
  const link = /http[^"\\]+token=[\w-]+/.exec(body)?.[0];
  if (!link) throw new Error('The action did not return a link');
  return new URL(link);
}

for (const lang of ['en', 'es'] as const) {
  const text = copy[lang];

  test(`signs in and out in ${lang}`, async ({ page, context }) => {
    await page.goto(`${text.prefix}/cms/login`);
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    await expect(page.getByRole('heading', { level: 1, name: text.signIn })).toBeVisible();

    await submitSignIn(page, 'editor@e2e.test', 'not the password', lang);
    await expect(page.getByRole('alert')).toContainText(text.wrong);

    await submitSignIn(page, 'editor@e2e.test', password, lang);
    await expect(page).toHaveURL(`${text.prefix}/cms`);
    await expect(page.getByRole('heading', { level: 1, name: text.signedIn })).toBeVisible();

    const session = await sessionCookie(context);
    // Local HTTP cannot use Secure or the __Host- prefix; integration tests cover the HTTPS form.
    expect(session).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(session.expires).toBeGreaterThan(Date.now() / 1000 + 7 * 60 * 60);

    await page.goto(`${text.prefix}/cms/login`);
    await expect(page).toHaveURL(`${text.prefix}/cms`);
    await page.getByRole('button', { name: text.signOut }).click();
    await expect(page).toHaveURL(`${text.prefix}/cms/login`);

    // The old cookie is worthless even if someone kept a copy.
    await context.addCookies([session]);
    expect((await page.goto(`${text.prefix}/cms`))?.status()).toBe(404);
  });
}

test('answers the same for an unknown address and a wrong password', async ({ page }) => {
  await signIn(page, 'admin@e2e.test', 'not the password');
  const known = await page.getByRole('alert').textContent();
  await signIn(page, 'nobody@e2e.test', 'not the password');
  await expect(page.getByRole('alert')).toHaveText(known ?? '');
});

test('works with the keyboard and moves focus to the first invalid field', async ({
  page,
  browserName,
}) => {
  await page.goto('/cms/login');
  const email = page.getByLabel('Email', { exact: true });
  // The island is ready once it stops being server-rendered markup.
  await expect(page.locator('astro-island[ssr]')).toHaveCount(0);
  await email.focus();
  await page.keyboard.press('Enter');
  await expect(email).toBeFocused();
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(email).toHaveAccessibleDescription('Enter a valid email address.');

  await page.keyboard.type('editor@e2e.test');
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Password', { exact: true })).toBeFocused();
  await page.keyboard.type(password);
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/cms');
});

test('accepts an invitation once', async ({ page, browser }) => {
  await signIn(page, 'admin@e2e.test', password);
  await expect(page).toHaveURL('/cms');
  const email = uniqueEmail();
  const link = await invite(page.request, email);

  const context = await browser.newContext({
    extraHTTPHeaders: { 'cf-connecting-ip': randomAddress() },
  });
  const guest = await context.newPage();
  await guest.goto(link.href);
  await expect(guest.getByRole('heading', { name: 'Join the studio' })).toBeVisible();
  await expect(guest.getByLabel('Email', { exact: true })).toHaveValue(email);

  await guest.getByLabel('New password').fill('too short');
  await guest.getByRole('button', { name: 'Create account' }).click();
  await expect(guest.getByLabel('New password')).toHaveAccessibleDescription(
    /Use at least 12 characters/
  );
  await guest.getByLabel('New password').fill(nextPassword);
  await guest.getByLabel('Repeat the password').fill(nextPassword);
  await guest.getByRole('button', { name: 'Create account' }).click();
  await expect(guest).toHaveURL('/cms/login');
  await expect(guest.getByText('Password saved. You can sign in now.')).toBeVisible();
  await submitSignIn(guest, email, nextPassword);
  await expect(guest).toHaveURL('/cms');

  // Not an admin, so it cannot create links of its own.
  const refused = await guest.request.post('/_actions/auth.createInvitation', {
    headers: { origin },
    data: { email: uniqueEmail(), name: 'Nobody', role: 'admin' },
  });
  expect(refused.status()).toBe(403);

  const reused = await guest.goto(`/es/cms/invite${link.search}`);
  expect(reused?.status()).toBe(410);
  await expect(guest.getByRole('heading', { name: 'Este enlace no funciona' })).toBeVisible();
  const wrongPurpose = await guest.goto(`/cms/reset${link.search}`);
  expect(wrongPurpose?.status()).toBe(410);
  await context.close();
});

test('resetting a password signs the person out everywhere', async ({
  page,
  browser,
}, testInfo) => {
  const id = `e2e-reset-${testInfo.project.name}`;
  const email = `reset-${testInfo.project.name}@e2e.test`;
  await signIn(page, 'admin@e2e.test', password);
  await expect(page).toHaveURL('/cms');

  const context = await browser.newContext({
    extraHTTPHeaders: { 'cf-connecting-ip': randomAddress() },
  });
  const person = await context.newPage();
  const choosePassword = async (target: Page, value: string) => {
    const response = await page.request.post('/_actions/auth.createPasswordReset', {
      headers: { origin },
      data: { userId: id, locale: 'es' },
    });
    expect(response.status()).toBe(200);
    const link = linkFrom(await response.text());
    expect(link.pathname).toBe('/es/cms/reset');
    await target.goto(link.href);
    await expect(target.getByRole('heading', { name: 'Elige una contraseña nueva' })).toBeVisible();
    await target.getByLabel('Contraseña nueva').fill(value);
    await target.getByLabel('Repite la contraseña').fill(value);
    await target.getByRole('button', { name: 'Guardar contraseña' }).click();
    await expect(target).toHaveURL('/es/cms/login');
  };

  await choosePassword(person, password);
  await submitSignIn(person, email, password, 'es');
  await expect(person).toHaveURL('/es/cms');

  const elsewhere = await browser.newContext({
    extraHTTPHeaders: { 'cf-connecting-ip': randomAddress() },
  });
  const otherDevice = await elsewhere.newPage();
  await choosePassword(otherDevice, nextPassword);

  expect((await person.goto('/es/cms'))?.status()).toBe(404);
  await signIn(person, email, password, 'es');
  await expect(person.getByRole('alert')).toContainText('no son correctos');
  await submitSignIn(person, email, nextPassword, 'es');
  await expect(person).toHaveURL('/es/cms');
  await context.close();
  await elsewhere.close();
});

test('refuses requests without a valid form token or from another origin', async ({ request }) => {
  const page = await request.get('/cms/login');
  const token = /name="csrf"[^>]*value="([^"]+)"/.exec(await page.text())?.[1] ?? '';
  expect(token).not.toBe('');
  const form = { email: 'editor@e2e.test', password, csrf: token };
  const post = (headers: Record<string, string>, multipart: Record<string, string>) =>
    request.post('/_actions/auth.signIn', { headers, multipart });

  const badToken = [
    await post({ origin }, { ...form, csrf: 'made-up' }),
    await post({ origin }, { ...form, csrf: token.replace(/.$/, 'A').replace(/^./, 'A') }),
  ];
  // Astro refuses these before any middleware runs, so its bare 403 carries no other headers.
  const badOrigin = [
    await post({ origin: 'https://evil.example' }, form),
    await post({}, form),
    await request.post('/cms/login?_action=auth.signIn', {
      headers: { origin: 'https://evil.example' },
      form,
    }),
  ];
  // Astro lets JSON through because browsers preflight it; the action checks the origin itself.
  const badJsonOrigin = await request.post('/_actions/auth.createPasswordReset', {
    headers: { origin: 'https://evil.example' },
    data: { userId: 'e2e-editor' },
  });
  for (const response of [...badToken, ...badOrigin, badJsonOrigin]) {
    expect(response.status()).toBe(403);
    expect(response.headers()['set-cookie'] ?? '').not.toContain('lumen.session');
  }
  for (const response of [...badToken, badJsonOrigin]) {
    expect(response.headers()['cache-control']).toBe('no-store');
    expect(response.headers()['x-frame-options']).toBe('DENY');
  }
  expect((await post({ origin }, form)).status()).toBe(200);
});

test('stops repeated failures from one address, without blocking other addresses', async ({
  page,
  browser,
}) => {
  const email = uniqueEmail();
  await page.goto('/cms/login');
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await submitSignIn(page, email, `wrong password ${attempt}`);
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled();
    await expect(page.getByRole('alert')).toContainText('not correct');
  }
  await submitSignIn(page, email, 'wrong password again');
  await expect(page.getByRole('alert')).toContainText('Too many attempts');

  const context = await browser.newContext({
    extraHTTPHeaders: { 'cf-connecting-ip': randomAddress() },
  });
  const other = await context.newPage();
  await signIn(other, email, 'wrong password');
  await expect(other.getByRole('alert')).toContainText('not correct');
  await context.close();
});

test('hides the CMS and the auth library, and protects every response', async ({ request }) => {
  const expectations = {
    '/cms': 404,
    '/es/cms': 404,
    '/cms/login': 200,
    '/es/cms/login': 200,
    '/cms/invite': 410,
    '/es/cms/reset?token=made-up': 410,
    '/api/auth/get-session': 404,
    '/api/auth/sign-up/email': 404,
    '/cms/api/auth/get-session': 404,
  };
  for (const [path, status] of Object.entries(expectations)) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(status);
    const headers = response.headers();
    expect(headers['x-robots-tag'], path).toBe('noindex, nofollow');
    expect(headers['x-frame-options'], path).toBe('DENY');
    expect(headers['cache-control'], path).toBe(path.startsWith('/api/') ? undefined : 'no-store');
  }
});

test('signs in without JavaScript and never puts the password in the URL', async ({ browser }) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    extraHTTPHeaders: { 'cf-connecting-ip': randomAddress() },
  });
  const page = await context.newPage();
  await signIn(page, 'editor@e2e.test', 'not the password');
  await expect(page.getByRole('alert')).toContainText('not correct');
  expect(page.url()).not.toContain('password');
  await submitSignIn(page, 'editor@e2e.test', password);
  await expect(page).toHaveURL('/cms');
  await context.close();
});

test('the auth pages break no content security rule and fit a 320px screen', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (message) => {
    if (/content security policy/i.test(message.text())) violations.push(message.text());
  });
  await page.setViewportSize({ width: 320, height: 700 });
  for (const path of ['/cms/login', '/es/cms/login', '/es/cms/invite?token=made-up']) {
    await page.goto(path);
    await expect(page.locator('astro-island[ssr]')).toHaveCount(0);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow, path).toBe(0);
  }
  await page.goto('/es/cms/login');
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await expect(page.getByText('Escribe tu contraseña.')).toBeVisible();
  expect(violations).toEqual([]);
});
