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
    signedIn: 'Overview',
    signOut: 'Sign out',
    emailError: 'Enter a valid email address.',
    passwordError: 'Enter your password.',
    account: 'Account',
    failed: 'You are still signed in. Try again in a moment.',
  },
  es: {
    prefix: '/es',
    signIn: 'Entra al estudio',
    email: 'Correo electrónico',
    password: 'Contraseña',
    submit: 'Iniciar sesión',
    wrong: 'El correo o la contraseña no son correctos.',
    signedIn: 'Resumen',
    signOut: 'Cerrar sesión',
    emailError: 'Escribe un correo electrónico válido.',
    passwordError: 'Escribe tu contraseña.',
    account: 'Cuenta',
    failed: 'Tu sesión sigue abierta. Inténtalo de nuevo en un momento.',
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

/** Safari reaches buttons with Option+Tab unless the person changes a setting. */
const tabKeys = { chromium: 'Tab', firefox: 'Tab', webkit: 'Alt+Tab' };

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

async function signOut(page: Page, lang: 'en' | 'es' = 'en') {
  const text = copy[lang];
  await page.getByRole('button', { name: text.account }).click();
  await page.getByRole('menuitem', { name: text.signOut }).click();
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
    await signOut(page, lang);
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

for (const lang of ['en', 'es'] as const) {
  const text = copy[lang];

  test(`moves focus from the button to what needs fixing in ${lang}`, async ({
    page,
    browserName,
  }) => {
    await page.goto(`${text.prefix}/cms/login`);
    const email = page.getByLabel(text.email, { exact: true });
    const secret = page.getByLabel(text.password, { exact: true });
    const button = page.getByRole('button', { name: text.submit, exact: true });
    const tab = tabKeys[browserName];
    // The island is ready once it stops being server-rendered markup.
    await expect(page.locator('astro-island[ssr]')).toHaveCount(0);

    await button.focus();
    await page.keyboard.press('Enter');
    await expect(email).toBeFocused();
    await expect(email).toHaveAttribute('aria-invalid', 'true');
    await expect(email).toHaveAccessibleDescription(text.emailError);

    await page.keyboard.type('editor@e2e.test');
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(secret).toBeFocused();
    await expect(secret).toHaveAccessibleDescription(text.passwordError);

    // Refused by the server: the button was disabled meanwhile, which drops the focus.
    await page.keyboard.type('not the password');
    await page.keyboard.press(tab);
    await expect(button).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alert')).toContainText(text.wrong);
    await expect(secret).toBeFocused();
    await expect(secret).toHaveAccessibleDescription(new RegExp(text.wrong));

    await secret.fill(password);
    await page.keyboard.press(tab);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${text.prefix}/cms`);
  });

  test(`shows errors and signs in without JavaScript in ${lang}`, async ({ browser }) => {
    const context = await browser.newContext({
      javaScriptEnabled: false,
      extraHTTPHeaders: { 'cf-connecting-ip': randomAddress() },
    });
    const page = await context.newPage();
    const email = page.getByLabel(text.email, { exact: true });
    const secret = page.getByLabel(text.password, { exact: true });

    await signIn(page, 'not an address', '', lang);
    await expect(email).toHaveAttribute('aria-invalid', 'true');
    await expect(email).toHaveAccessibleDescription(text.emailError);
    await expect(email).toHaveValue('not an address');
    await expect(email).toBeFocused();
    await expect(secret).toHaveAttribute('aria-invalid', 'true');
    await expect(secret).toHaveAccessibleDescription(new RegExp(text.passwordError));

    await submitSignIn(page, 'editor@e2e.test', 'not the password', lang);
    // By its text: until the browser navigates, the previous page's field errors are alerts too.
    await expect(page.getByRole('alert').filter({ hasText: text.wrong })).toBeVisible();
    await expect(email).toHaveValue('editor@e2e.test');
    await expect(secret).toHaveValue('');
    await expect(secret).toBeFocused();
    await expect(secret).toHaveAccessibleDescription(new RegExp(text.wrong));
    expect(await page.content()).not.toContain('not the password');
    expect(page.url()).not.toContain('password');

    await submitSignIn(page, 'editor@e2e.test', password, lang);
    await expect(page).toHaveURL(`${text.prefix}/cms`);
    await context.close();
  });

  test(`says so when the session could not be ended in ${lang}`, async ({ page, context }) => {
    // Deleting this account's sessions always fails; see setup/accounts.ts.
    await signIn(page, 'stuck@e2e.test', password, lang);
    await expect(page).toHaveURL(`${text.prefix}/cms`);
    await signOut(page, lang);
    await expect(page.getByRole('alert')).toContainText(text.failed);
    expect((await sessionCookie(context)).value).not.toBe('');
    expect((await page.goto(`${text.prefix}/cms`))?.status()).toBe(200);
  });
}

test('uses an invitation and a reset link without JavaScript', async ({ page, browser }, info) => {
  await signIn(page, 'admin@e2e.test', password);
  await expect(page).toHaveURL('/cms');
  const email = uniqueEmail();
  const invitation = await invite(page.request, email);
  const created = await page.request.post('/_actions/auth.createPasswordReset', {
    headers: { origin },
    data: { userId: `e2e-plain-${info.project.name}`, locale: 'es' },
  });
  const reset = linkFrom(await created.text());

  const context = await browser.newContext({
    javaScriptEnabled: false,
    extraHTTPHeaders: { 'cf-connecting-ip': randomAddress() },
  });
  const guest = await context.newPage();
  await guest.goto(invitation.href);
  const chosen = guest.getByLabel('New password');
  const repeated = guest.getByLabel('Repeat the password');
  const create = guest.getByRole('button', { name: 'Create account' });
  await chosen.fill('too short');
  await repeated.fill('too short');
  await create.click();
  await expect(chosen).toHaveAttribute('aria-invalid', 'true');
  await expect(chosen).toHaveAccessibleDescription(/Use at least 12 characters\./);
  await expect(chosen).toBeFocused();
  await expect(chosen).toHaveValue('');
  await expect(guest.getByLabel('Email', { exact: true })).toHaveValue(email);

  await chosen.fill(nextPassword);
  await repeated.fill(`${nextPassword}-other`);
  await create.click();
  await expect(repeated).toHaveAccessibleDescription('The two passwords do not match.');
  await expect(repeated).toBeFocused();
  await expect(chosen).not.toHaveAttribute('aria-invalid');
  await chosen.fill(nextPassword);
  await repeated.fill(nextPassword);
  await create.click();
  await expect(guest).toHaveURL('/cms/login');
  await submitSignIn(guest, email, nextPassword);
  await expect(guest).toHaveURL('/cms');
  await guest.getByRole('button', { name: 'Sign out' }).click();
  // Leaving before the answer can cancel the request, and the next page would find a session.
  await expect(guest).toHaveURL('/cms/login');

  await guest.goto(reset.href);
  const save = guest.getByRole('button', { name: 'Guardar contraseña' });
  await save.click();
  await expect(guest.getByLabel('Contraseña nueva')).toHaveAccessibleDescription(
    /Usa al menos 12 caracteres\./
  );
  await expect(guest.getByLabel('Contraseña nueva')).toBeFocused();
  await guest.getByLabel('Contraseña nueva').fill(nextPassword);
  await guest.getByLabel('Repite la contraseña').fill(nextPassword);
  await save.click();
  await expect(guest).toHaveURL('/es/cms/login');
  await submitSignIn(guest, `plain-${info.project.name}@e2e.test`, nextPassword, 'es');
  await expect(guest).toHaveURL('/es/cms');
  await context.close();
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

  // Their session is gone, but this browser may sign in again.
  await person.goto('/es/cms');
  await expect(person).toHaveURL('/es/cms/login?ended=1&next=%2Fes%2Fcms');
  await signIn(person, email, password, 'es');
  await expect(person.getByRole('alert')).toContainText('no son correctos');
  await submitSignIn(person, email, nextPassword, 'es');
  await expect(person).toHaveURL('/es/cms');
  await context.close();
  await elsewhere.close();
});

test('refuses requests without a valid form token or from another origin', async ({
  page: admin,
  request,
}) => {
  const page = await request.get('/cms/login');
  const token = /name="csrf"[^>]*value="([^"]+)"/.exec(await page.text())?.[1] ?? '';
  expect(token).not.toBe('');
  const form = { email: 'editor@e2e.test', password, csrf: token };
  const post = (headers: Record<string, string>, multipart: Record<string, string>) =>
    request.post('/_actions/auth.signIn', { headers, multipart });

  // Always a different character: writing a fixed one leaves some tokens as they were, and valid.
  const altered = token.replace(/^./, (first) => (first === 'A' ? 'B' : 'A'));
  const badToken = [
    await post({ origin }, { ...form, csrf: 'made-up' }),
    await post({ origin }, { ...form, csrf: altered }),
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
  await signIn(admin, 'admin@e2e.test', password);
  await expect(admin).toHaveURL('/cms');
  const badJsonOrigin = await admin.request.post('/_actions/auth.createPasswordReset', {
    headers: { origin: 'https://evil.example' },
    data: { userId: 'e2e-editor' },
  });
  const refusals = [...badToken, ...badOrigin, badJsonOrigin];
  expect(refusals.map((response) => response.status())).toEqual(refusals.map(() => 403));
  for (const response of refusals) {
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

test('a reset returns known browsers to the shared limits and trusts only the new one', async ({
  playwright,
}, info) => {
  const email = `device-${info.project.name}@e2e.test`;
  // Everybody is on one network, so its counters are shared.
  const network = { extraHTTPHeaders: { origin, 'cf-connecting-ip': randomAddress() } };
  const newBrowser = () => playwright.request.newContext({ baseURL: origin, ...network });
  const post = async (
    request: APIRequestContext,
    page: string,
    action: string,
    fields: Record<string, string>
  ) => {
    const html = await (await request.get(page)).text();
    const csrf = /name="csrf"[^>]*value="([^"]+)"/.exec(html)?.[1] ?? '';
    return request.post(`/_actions/auth.${action}`, { multipart: { ...fields, csrf } });
  };
  const signInStatus = async (request: APIRequestContext, value: string) => {
    const response = await post(request, '/cms/login', 'signIn', { email, password: value });
    return response.status();
  };
  const signOut = (request: APIRequestContext) =>
    request.post('/_actions/auth.signOut', { multipart: { locale: 'en' } });
  const deviceId = async (request: APIRequestContext) => {
    const { cookies } = await request.storageState();
    return cookies.find(({ name }) => name === 'lumen.device')?.value.split('.')[0];
  };

  const old = await newBrowser();
  expect(await signInStatus(old, password)).toBe(200);
  const firstId = await deviceId(old);
  expect(firstId).toBeTruthy();
  await signOut(old);
  expect(await signInStatus(old, password)).toBe(200);
  // The same browser keeps its counter instead of getting a new one each time.
  expect(await deviceId(old)).toBe(firstId);
  await signOut(old);

  const admin = await newBrowser();
  const adminSignIn = await post(admin, '/cms/login', 'signIn', {
    email: 'admin@e2e.test',
    password,
  });
  expect(adminSignIn.status()).toBe(200);
  const created = await admin.post('/_actions/auth.createPasswordReset', {
    data: { userId: `e2e-device-${info.project.name}` },
  });
  const link = linkFrom(await created.text());
  const recovered = await newBrowser();
  const reset = await post(recovered, `/cms/reset${link.search}`, 'resetPassword', {
    token: link.searchParams.get('token') ?? '',
    password: nextPassword,
    confirmPassword: nextPassword,
  });
  expect(reset.status()).toBe(200);

  // The old cookie falls back to eight attempts per account and network, not ten of its own.
  for (let attempt = 0; attempt < 8; attempt += 1)
    expect(await signInStatus(old, 'wrong')).toBe(401);
  expect(await signInStatus(old, nextPassword)).toBe(429);

  // The browser that used the link is unaffected, and has ten attempts.
  expect(await signInStatus(recovered, nextPassword)).toBe(200);
  await signOut(recovered);
  for (let attempt = 0; attempt < 10; attempt += 1)
    expect(await signInStatus(recovered, 'wrong')).toBe(401);
  expect(await signInStatus(recovered, nextPassword)).toBe(429);
  await Promise.all([old.dispose(), admin.dispose(), recovered.dispose()]);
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
    '/cms/api/auth/get-session': 404,
  };
  for (const [path, status] of Object.entries(expectations)) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(status);
    const headers = response.headers();
    expect(headers['x-robots-tag'], path).toBe('noindex, nofollow');
    expect(headers['x-frame-options'], path).toBe('DENY');
    expect(headers['cache-control'], path).toBe('no-store');
  }
});

test('has no way to sign up', async ({ request }) => {
  const email = uniqueEmail();
  for (const path of ['/api/auth/sign-up/email', '/cms/api/auth/sign-up/email']) {
    const response = await request.post(path, {
      headers: { origin },
      data: { email, password, name: 'Uninvited' },
    });
    expect(response.status(), path).toBe(404);
    expect(response.headers()['set-cookie'], path).toBeUndefined();
  }
  const page = await request.get('/cms/login');
  const csrf = /name="csrf"[^>]*value="([^"]+)"/.exec(await page.text())?.[1] ?? '';
  const signedIn = await request.post('/_actions/auth.signIn', {
    headers: { origin },
    multipart: { email, password, csrf },
  });
  expect(signedIn.status()).toBe(401);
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
