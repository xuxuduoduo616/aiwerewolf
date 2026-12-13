import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const guardStore = require('../functions/_shared/guardStore.cjs');
const ticketFn = require('../functions/support-ticket.cjs');
const adminFn = require('../functions/ticket-admin.cjs');
const ticketStore = require('../functions/_shared/tickets.cjs');
const { isValidImage } = require('../functions/_shared/imageCheck.cjs');

const ORIGIN = 'https://ai-werewolf.net';
const ADMIN_SECRET = 'test-admin-telemetry-secret-key';
const IP = '198.51.100.40';
// Real 1x1 images.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const WEBP = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64');
const hugePng = Buffer.from(PNG); hugePng.writeUInt32BE(100_000, 16);
const REFERENCE = /^AW-\d{8}-[A-HJKMNP-Z2-9]{6}$/;

const valid = {
  category: 'game-flow',
  title: '  Vote never ends  ',
  description: 'The countdown reached zero and the vote stayed open.',
};
const json = response => JSON.parse(response.body);

describe('support tickets', () => {
  let records;
  let failTickets;
  let failDeletes;
  let collisions;
  let token;

  const post = (body, overrides = {}) => ticketFn.handleEvent({
    httpMethod: 'POST',
    headers: { origin: ORIGIN, 'x-nf-client-connection-ip': IP, 'x-session-token': token },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    ...overrides,
  });
  const admin = (body, { cookie = '', origin = ORIGIN } = {}) => adminFn.handleEvent({
    httpMethod: 'POST', headers: { origin, cookie, 'x-nf-client-connection-ip': IP }, body: JSON.stringify(body),
  });
  const get = (query, cookie) => adminFn.handleEvent({ httpMethod: 'GET', headers: { cookie }, queryStringParameters: query });
  const ownerCookie = async () => (await admin({ action: 'sign-in', secret: ADMIN_SECRET })).headers['Set-Cookie'].split(';')[0];
  const tickets = () => [...records].filter(([key]) => key.startsWith('ticket:')).map(([, entry]) => entry.data);

  beforeEach(() => {
    vi.stubEnv('ALLOWED_ORIGIN', ORIGIN);
    vi.stubEnv('SESSION_TOKEN_SECRET', 'test-session-secret-at-least-16-chars');
    vi.stubEnv('ADMIN_TELEMETRY_SECRET', ADMIN_SECRET);
    guardStore.resetGuardMemory();
    records = new Map();
    failTickets = false;
    failDeletes = false;
    collisions = 0;
    let version = 0;
    token = guardStore.issueSessionToken().token;
    guardStore.setBlobsStoreForTest({
      getWithMetadata: async key => records.get(key) ?? null,
      set: async (key, raw, options = {}) => {
        if (key.startsWith('ticket:')) {
          if (failTickets) throw new Error('store offline');
          if (collisions > 0) { collisions -= 1; return { modified: false }; }
        }
        const current = records.get(key);
        if (options.onlyIfNew && current) return { modified: false };
        if (options.onlyIfMatch && current?.etag !== options.onlyIfMatch) return { modified: false };
        version += 1;
        records.set(key, { data: JSON.parse(raw), etag: `"v${version}"` });
        return { modified: true };
      },
      delete: async key => { if (failDeletes) throw new Error('store offline'); records.delete(key); },
      list: async ({ prefix }) => ({ blobs: [...records.keys()].filter(key => key.startsWith(prefix)).map(key => ({ key })) }),
    });
  });
  afterEach(() => {
    guardStore.setBlobsStoreForTest(null);
    guardStore.resetGuardMemory();
    vi.unstubAllEnvs();
  });

  it('stores a trimmed ticket and returns its reference', async () => {
    const response = await post({
      ...valid,
      steps: '', email: 'player@example.com',
      screenshot: { type: 'image/png', dataBase64: PNG.toString('base64') },
      context: { account: 'guest', language: 'en', page: 'help', userAgent: 'test' },
    });
    expect(response.statusCode).toBe(201);
    const body = json(response);
    expect(body).toEqual({ reference: expect.stringMatching(REFERENCE), status: 'received', receivedAt: expect.any(String) });
    expect(tickets()).toHaveLength(1);
    expect(tickets()[0]).toMatchObject({ ...body, title: 'Vote never ends', email: 'player@example.com' });
    expect(tickets()[0]).not.toHaveProperty('steps');
    expect(tickets()[0]).not.toHaveProperty('screenshot');
    expect(tickets()[0].hasScreenshot).toBe(true);
    expect(records.get(`screenshot:${body.reference}`).data.type).toBe('image/png');
    expect(JSON.stringify([...records])).not.toContain(IP);
  });

  it('works through the deployed Request entry point', async () => {
    const response = await ticketFn.default(new Request(`${ORIGIN}/.netlify/functions/support-ticket`, {
      method: 'POST', headers: { origin: ORIGIN, 'x-session-token': token }, body: JSON.stringify(valid),
    }), { ip: IP });
    expect(response.status).toBe(201);
    expect((await response.json()).reference).toMatch(REFERENCE);
  });

  it.each([
    ['category', { category: 'refund' }],
    ['title', { title: 'abc' }],
    ['title', { title: 'x'.repeat(121) }],
    ['description', { description: 'too short' }],
    ['description', { description: 'x'.repeat(4001) }],
    ['steps', { steps: 'x'.repeat(2001) }],
    ['expected', { expected: 5 }],
    ['when', { when: 'x'.repeat(201) }],
    ['email', { email: 'not-an-email' }],
    ['isAdmin', { isAdmin: true }],
    ['context.account', { context: { account: 'owner' } }],
    ['context.ip', { context: { ip: 'x' } }],
    ['screenshot.type', { screenshot: { type: 'image/svg+xml', dataBase64: 'AAAA' } }],
    ['screenshot.dataBase64', { screenshot: { type: 'image/png', dataBase64: '<svg>' } }],
    ['screenshot.name', { screenshot: { name: 'x.png', type: 'image/png', dataBase64: PNG.toString('base64') } }],
    ['screenshot.dataBase64', { screenshot: { type: 'image/png', dataBase64: PNG.subarray(0, 40).toString('base64') } }],
    ['screenshot.dataBase64', { screenshot: { type: 'image/png', dataBase64: hugePng.toString('base64') } }],
    ['screenshot.dataBase64', { screenshot: { type: 'image/jpeg', dataBase64: PNG.toString('base64') } }],
    ['screenshot.dataBase64', {
      screenshot: { type: 'image/png', dataBase64: Buffer.concat([PNG.subarray(0, 33), Buffer.alloc(2 * 1024 * 1024), PNG.subarray(33)]).toString('base64') },
    }],
  ])('rejects an invalid %s', async (field, change) => {
    const response = await post({ ...valid, ...change });
    expect(response.statusCode).toBe(400);
    expect(json(response)).toEqual({ code: 'INVALID_FIELD', field });
    expect(tickets()).toHaveLength(0);
  });

  it('rejects malformed and oversized bodies', async () => {
    expect(json(await post('{'))).toEqual({ code: 'INVALID_JSON' });
    const large = await post('x'.repeat(3 * 1024 * 1024 + 1));
    expect([large.statusCode, json(large).code]).toEqual([413, 'BODY_TOO_LARGE']);
  });

  it('requires the site origin and a session token', async () => {
    expect((await post(valid, { headers: { origin: 'https://evil.example', 'x-session-token': token } })).statusCode).toBe(403);
    const missing = await post(valid, { headers: { origin: ORIGIN } });
    expect([missing.statusCode, json(missing).code]).toEqual([401, 'SESSION_TOKEN_REQUIRED']);
    vi.stubEnv('SESSION_TOKEN_SECRET', '');
    vi.stubEnv('CONTEXT', 'production');
    const unconfigured = await post(valid);
    expect([unconfigured.statusCode, json(unconfigured).code]).toEqual([503, 'SESSION_NOT_CONFIGURED']);
    expect(tickets()).toHaveLength(0);
  });

  it('allows five tickets an hour without charging for validation errors', async () => {
    expect((await post({ ...valid, title: '' })).statusCode).toBe(400);
    for (let count = 0; count < 5; count += 1) expect((await post(valid)).statusCode).toBe(201);
    const limited = await post(valid);
    expect([limited.statusCode, json(limited).code]).toEqual([429, 'RATE_LIMITED']);
    expect(Number(limited.headers['Retry-After'])).toBeGreaterThan(3500);
    expect(tickets()).toHaveLength(5);
  });

  it('retries a reference collision and gives up without claiming success', async () => {
    collisions = 2;
    expect((await post(valid)).statusCode).toBe(201);
    collisions = 99;
    const response = await post(valid);
    expect([response.statusCode, json(response).code]).toEqual([503, 'TICKET_STORE_UNAVAILABLE']);
  });

  it('never reports success when the ticket store or the rate-limit store fails', async () => {
    failTickets = true;
    const failed = await post(valid);
    expect([failed.statusCode, json(failed)]).toEqual([503, { code: 'TICKET_STORE_UNAVAILABLE' }]);
    guardStore.setBlobsStoreForTest(null);
    const noGuard = await post(valid);
    expect([noGuard.statusCode, json(noGuard).code]).toEqual([503, 'GUARD_STORE_UNAVAILABLE']);
    guardStore.setGuardMemoryStoreForTest(true);
    try {
      const noStore = await post(valid);
      expect([noStore.statusCode, json(noStore).code]).toEqual([503, 'TICKET_STORE_UNAVAILABLE']);
    } finally {
      guardStore.setGuardMemoryStoreForTest(false);
    }
  });

  it('accepts complete images only', () => {
    expect(isValidImage('image/png', PNG)).toBe(true);
    expect(isValidImage('image/webp', WEBP)).toBe(true);
    expect(isValidImage('image/webp', WEBP.subarray(0, 36))).toBe(false);
    expect(isValidImage('image/svg+xml', PNG)).toBe(false);
  });

  it('stops accepting tickets at the site-wide daily limit', async () => {
    for (let count = 0; count < 200; count += 1) {
      await guardStore.checkRateLimit({ scope: 'support-ticket-site', identifier: 'site', limit: 200, windowMs: 86_400_000 });
    }
    const response = await post(valid);
    expect([response.statusCode, json(response).code]).toEqual([429, 'INBOX_FULL']);
    expect(tickets()).toHaveLength(0);
  });

  describe('owner inbox', () => {
    it('needs the secret once, then a signed cookie', async () => {
      const { reference } = json(await post(valid));
      expect((await get({}, '')).statusCode).toBe(401);
      expect((await admin({ action: 'sign-in', secret: 'wrong' })).statusCode).toBe(401);
      expect((await admin({ action: 'sign-in', secret: ADMIN_SECRET }, { origin: 'https://evil.example' })).statusCode).toBe(403);
      const signedIn = await admin({ action: 'sign-in', secret: ADMIN_SECRET });
      expect(signedIn.headers['Set-Cookie']).toMatch(/HttpOnly; Secure; SameSite=Strict/);
      expect(JSON.stringify(signedIn)).not.toContain(ADMIN_SECRET);
      const cookie = signedIn.headers['Set-Cookie'].split(';')[0];
      expect(json(await get({}, cookie))).toMatchObject({ total: 1, next: null, emailAlerts: false, tickets: [{ reference, title: 'Vote never ends', status: 'received' }] });
      expect((await get({}, cookie.replace(/=\d{10}/, '=9999999999'))).statusCode).toBe(401);
      vi.stubEnv('ADMIN_TELEMETRY_SECRET', 'a-rotated-admin-secret-value');
      expect((await get({}, cookie)).statusCode).toBe(401);
      vi.stubEnv('ADMIN_TELEMETRY_SECRET', '');
      expect((await get({}, cookie)).statusCode).toBe(503);
    });

    it('limits sign-in attempts', async () => {
      for (let count = 0; count < 10; count += 1) await admin({ action: 'sign-in', secret: 'wrong' });
      expect((await admin({ action: 'sign-in', secret: ADMIN_SECRET })).statusCode).toBe(429);
    });

    it('opens, resolves and deletes a ticket with its screenshot', async () => {
      const { reference } = json(await post({ ...valid, screenshot: { type: 'image/png', dataBase64: PNG.toString('base64') } }));
      const cookie = await ownerCookie();
      expect(json(await get({ reference }, cookie))).toMatchObject({ description: valid.description, screenshot: { type: 'image/png' } });
      expect((await get({ reference: 'ticket:other' }, cookie)).statusCode).toBe(400);
      expect((await admin({ action: 'set-status', reference, status: 'resolved' })).statusCode).toBe(401);
      await admin({ action: 'set-status', reference, status: 'resolved' }, { cookie });
      expect(json(await get({}, cookie)).tickets[0].status).toBe('resolved');
      expect((await admin({ action: 'set-status', reference, status: 'open' }, { cookie })).statusCode).toBe(400);
      expect((await admin({ action: 'delete', reference }, { cookie })).statusCode).toBe(200);
      expect([...records.keys()].some(key => key.includes(reference))).toBe(false);
      expect((await get({ reference }, cookie)).statusCode).toBe(404);
      expect((await admin({ action: 'set-status', reference, status: 'read' }, { cookie })).statusCode).toBe(404);
    });

    it('still lists current tickets when expired ones cannot be deleted', async () => {
      const { reference } = json(await post(valid));
      records.set('ticket:AW-20200101-ABCDEF', { data: { reference: 'AW-20200101-ABCDEF' } });
      failDeletes = true;
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const listed = json(await get({}, await ownerCookie()));
      warn.mockRestore();
      expect(listed.tickets.map(item => item.reference)).toEqual([reference]);
    });

    it('ends the session after 30 days', async () => {
      const cookie = await ownerCookie();
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 30 * 86_400_000 - 60_000 });
      try {
        expect((await get({}, cookie)).statusCode).toBe(200);
        vi.setSystemTime(Date.now() + 120_000);
        expect((await get({}, cookie)).statusCode).toBe(401);
      } finally { vi.useRealTimers(); }
    });

    it('pages through many tickets without skipping any', async () => {
      const day = new Date().toISOString().slice(0, 10).replaceAll('-', '');
      const suffix = index => [...String(index).padStart(6, '0')].map(digit => 'ABCDEFGHJK'[digit]).join('');
      for (let index = 0; index < 60; index += 1) {
        const reference = `AW-${day}-${suffix(index)}`;
        records.set(`ticket:${reference}`, { data: { reference, receivedAt: new Date().toISOString(), status: 'received', category: 'other', title: 'T' } });
      }
      const cookie = await ownerCookie();
      const first = json(await get({}, cookie));
      const second = json(await get({ before: first.next }, cookie));
      expect([first.tickets.length, second.tickets.length, second.next]).toEqual([50, 10, null]);
      expect(new Set([...first.tickets, ...second.tickets].map(item => item.reference)).size).toBe(60);
    });
  });

  it('deletes tickets and screenshots after the retention period', async () => {
    const key = (prefix, daysAgo) => `${prefix}:AW-${new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10).replaceAll('-', '')}-ABCDEF`;
    for (const entry of [key('ticket', 92), key('screenshot', 92), key('ticket', 89), key('screenshot', 89)]) records.set(entry, { data: {} });
    expect(await ticketStore.deleteExpiredTickets()).toBe(2);
    expect([...records.keys()]).toEqual([key('ticket', 89), key('screenshot', 89)]);
  });

  it('emails the owner without player text, and still saves the ticket when email fails', async () => {
    vi.stubEnv('RESEND_API_KEY', 'test-key');
    vi.stubEnv('TICKET_ALERT_TO', 'owner@example.com');
    vi.stubEnv('TICKET_ALERT_FROM', 'tickets@example.com');
    const send = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', send);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const { reference } = json(await post({ ...valid, email: 'player@example.com' }));
      expect(send).toHaveBeenCalledTimes(1);
      const sent = send.mock.calls[0][1].body;
      expect(sent).toContain(`${ORIGIN}/#/tickets/${reference}`);
      expect(sent).not.toMatch(/Vote never ends|countdown|player@example/);
      send.mockRejectedValueOnce(new Error('network'));
      expect((await post(valid)).statusCode).toBe(201);
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });
});
