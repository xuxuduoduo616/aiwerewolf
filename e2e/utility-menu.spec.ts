import { expect, test, type Page } from '@playwright/test';
import { enterGuestLobby } from './helpers/game';

// The isolated harness port: Functions and the account service are mocked here.
test.use({ baseURL: 'http://127.0.0.1:5176' });

const USER = { id: '11111111-1111-4111-8111-111111111111', email: 'player@example.com' };
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const TICKET_PATH = '**/.netlify/functions/support-ticket';

const open = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('navigation', { name: 'Utility menu destinations' }).getByRole('button', { name }).click();
};

const token = () => {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: USER.id, exp: Math.floor(Date.now() / 1000) + 3600 })}.c2ln`;
};

const signIn = async (page: Page) => {
  const accessToken = token();
  await page.route('http://account.test/**', route => {
    const { pathname } = new URL(route.request().url());
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (pathname === '/auth/v1/user') return route.fulfill({ json: { ...USER, aud: 'authenticated' }, headers });
    if (pathname === '/rest/v1/profiles') return route.fulfill({
      headers, json: { id: USER.id, email: USER.email, username: 'old_player', display_name: 'Old Player', created_at: '2026-07-20T12:00:00Z' },
    });
    return route.fulfill({ json: [], headers });
  });
  await page.addInitScript(([user, access]) => {
    localStorage.setItem('werewolf_auth', JSON.stringify({
      version: 2, accessToken: access, refreshToken: 'refresh', userId: user.id, email: user.email,
      username: 'old_player', nickname: 'Old Player', expiresAt: Date.now() + 86_400_000,
    }));
  }, [USER, accessToken] as const);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Start Game', exact: true })).toBeVisible();
};

const fillTicket = async (page: Page) => {
  await page.getByLabel('Category').selectOption('role-action');
  await page.getByLabel('Title').fill('Witch antidote button did nothing');
  await page.getByLabel('What is the problem?').fill('I pressed Save on night 2 and the player still died.');
};

test('display settings apply at once, work independently, and persist', async ({ page }) => {
  await enterGuestLobby(page);
  const root = page.locator('html');
  // Night is the default. The top-right switch and Settings control the same thing.
  await expect(root).toHaveAttribute('data-village-time', 'night');
  await page.getByRole('button', { name: 'Switch to day', exact: true }).click();
  await expect(root).toHaveAttribute('data-village-time', 'day');
  await page.getByRole('button', { name: 'Switch to night', exact: true }).click();
  await open(page, 'Settings');
  await expect(root).toHaveAttribute('data-village-time', 'night');

  const slider = page.getByRole('slider', { name: 'Brightness' });
  await slider.fill('80');
  await expect(page.locator('.display-brightness')).toBeAttached();
  await expect(root).toHaveAttribute('data-village-time', 'night');

  await page.getByRole('radio', { name: /Village Day/ }).check();
  await expect(root).toHaveAttribute('data-village-time', 'day');
  await expect(slider).toHaveValue('80');

  await page.reload();
  await expect(root).toHaveAttribute('data-village-time', 'day');
  await expect(page.locator('.display-brightness')).toBeAttached();
});

test('a guest sees Mail locked behind sign-in and User Center leads to sign-in', async ({ page }) => {
  await enterGuestLobby(page);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const rows = page.getByRole('navigation', { name: 'Utility menu destinations' });
  const mail = rows.getByRole('button', { name: 'Mail' });
  await expect(mail).toBeDisabled();
  await expect(mail).toHaveAccessibleDescription('Sign in to receive letters');
  await rows.getByRole('button', { name: 'User Center' }).click();
  await expect(page.getByRole('button', { name: 'Play as Guest' })).toBeVisible();
});

test('a failed ticket keeps the text, and a retry shows the reference', async ({ page }) => {
  let body: Record<string, unknown> | null = null;
  let attempts = 0;
  await page.route(TICKET_PATH, route => {
    attempts += 1;
    body = route.request().postDataJSON();
    return attempts === 1
      ? route.fulfill({ status: 503, json: { code: 'TICKET_STORE_UNAVAILABLE' } })
      : route.fulfill({ status: 201, json: { reference: 'AW-20261212-ABCDEF', status: 'received', receivedAt: '2026-12-12T12:00:00Z' } });
  });
  await enterGuestLobby(page);
  await open(page, 'Help');
  const send = page.getByRole('button', { name: 'Send ticket' });
  await send.click();
  await expect(page.getByText('Choose a category.', { exact: true })).toBeVisible();
  expect(attempts).toBe(0);

  await fillTicket(page);
  // Reading the Q&A first must not lose the draft.
  await page.getByRole('button', { name: 'The About Q&A' }).click();
  await page.getByText('Can AI players see hidden roles?').click();
  await page.getByRole('button', { name: 'Return to utility menu' }).click();
  await page.getByRole('button', { name: 'Help', exact: true }).click();
  await expect(page.getByLabel('Title')).toHaveValue('Witch antidote button did nothing');

  await page.getByLabel(/^Screenshot/).setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') });
  await expect(page.getByText('shot.png')).toBeVisible();
  await send.click();
  await expect(page.getByRole('alert')).toContainText('could not save your report');
  await expect(page.getByLabel('What is the problem?')).toHaveValue(/player still died/);
  await send.click();
  await expect(page.getByText('AW-20261212-ABCDEF')).toBeVisible();
  expect(body).toMatchObject({ category: 'role-action', screenshot: { type: 'image/jpeg' }, context: { account: 'guest' } });
});

test('an existing account has a dated welcome mail and one quota notice per day', async ({ page }) => {
  await page.route('**/.netlify/functions/provider-adapter', route => route.fulfill({
    json: {
      text: '{"en":"ok"}', model_used: 'doubao-seed-1.6-flash', fallback_used: true, fallback_reason: 'soft-tier',
      quota: { kind: 'network_daily', resets_at: '2026-12-13T00:00:00.000Z' },
    },
  }));
  await signIn(page);
  await page.evaluate(async () => {
    const path = '/src/ai/geminiAdapter.ts';
    const { generateWithGemini } = await import(/* @vite-ignore */ path);
    for (let request = 0; request < 3; request += 1) await generateWithGemini({ systemPrompt: 's', userPrompt: 'u' });
  });
  await open(page, 'Mail 2 unread');
  await expect(page.locator('.mail-list > li')).toHaveCount(2);
  await page.getByRole('button', { name: /Your network’s standard AI quota is used up/ }).click();
  await expect(page.getByText(/not a limit on your account/)).toBeVisible();
  await page.getByRole('button', { name: /Welcome to the village/ }).click();
  await expect(page.getByText('You joined AI Werewolf on July 20, 2026.')).toBeVisible();

  await page.reload();
  await open(page, 'Mail');
  await expect(page.getByText('All mail read.')).toBeVisible();
  await page.getByRole('button', { name: /Welcome to the village/ }).click();
  await page.getByRole('button', { name: 'Open Daily Check-In' }).click();
  await expect(page.getByRole('heading', { name: 'Daily Check-In' })).toBeVisible();
});

test('mail read on one device is read on the next one', async ({ browser }) => {
  const { mergeMailboxes, EMPTY_MAILBOX } = await import('../src/mail/mailbox');
  let account = EMPTY_MAILBOX;
  const device = async () => {
    const page = await (await browser.newContext()).newPage();
    await page.route('**/.netlify/functions/mailbox', route => {
      account = mergeMailboxes(account, route.request().postDataJSON());
      return route.fulfill({ json: account });
    });
    await signIn(page);
    return page;
  };
  const laptop = await device();
  await open(laptop, 'Mail 1 unread');
  await laptop.getByRole('button', { name: /Welcome to the village/ }).click();
  await expect(laptop.getByText('All mail read.')).toBeVisible();
  await expect.poll(() => account.readIds).toEqual(['welcome']);

  const phone = await device();
  await open(phone, 'Mail');
  await expect(phone.getByText('All mail read.')).toBeVisible();
  await expect(phone.getByText(/the same on every device/)).toBeVisible();
});

test('User Center opens Profile and Help knows the account email', async ({ page }) => {
  await signIn(page);
  await open(page, 'Help');
  await expect(page.getByLabel(/Contact email/)).toHaveValue(USER.email);
  await page.getByRole('button', { name: 'Return to utility menu' }).click();
  await page.getByRole('button', { name: 'User Center' }).click();
  // User Center lands in Your Lodging → Wardrobe, not in a utility page.
  await expect(page.getByRole('heading', { name: 'Your Lodging', level: 1 })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Wardrobe' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.wol-profile-view')).toBeVisible();
  await expect(page.locator('.vm-page')).toHaveCount(0);
});
