import { afterEach, describe, expect, it, vi } from 'vitest';
import { submitTicket, type TicketInput } from './supportTicket';

const ticket: TicketInput = { category: 'other', title: 'A title', description: 'Enough detail here' };
const answer = (status: number, body: string) => vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })));
afterEach(() => vi.unstubAllGlobals());

describe('submitTicket', () => {
  it('reports success only with a reference from the server', async () => {
    answer(201, JSON.stringify({ reference: 'AW-20261212-ABCDEF', status: 'received', receivedAt: '2026-12-12T00:00:00Z' }));
    expect(await submitTicket(ticket)).toMatchObject({ ok: true, reference: 'AW-20261212-ABCDEF' });
    answer(200, '<!doctype html>');
    expect(await submitTicket(ticket)).toMatchObject({ ok: false });
    answer(201, '{}');
    expect(await submitTicket(ticket)).toMatchObject({ ok: false });
  });
  it.each([[429, '{}', /past hour/], [413, '{}', /smaller screenshot/], [503, '{}', /could not save/], [404, '', /not available/]])(
    'explains a %s and says the text is kept', async (status, body, message) => {
      answer(status, body);
      const result = await submitTicket(ticket);
      expect(result.ok).toBe(false);
      if (!result.ok) { expect(result.message).toMatch(message); expect(result.message).toContain('still in the form'); }
    });
  it('points at the rejected field', async () => {
    answer(400, JSON.stringify({ code: 'INVALID_FIELD', field: 'screenshot.dataBase64' }));
    expect(await submitTicket(ticket)).toMatchObject({ ok: false, field: 'screenshot' });
  });
  it('explains a lost connection', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    expect(await submitTicket(ticket)).toMatchObject({ ok: false, message: expect.stringContaining('Check your connection') });
  });
});
