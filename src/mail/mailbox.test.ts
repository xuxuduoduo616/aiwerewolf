import { describe, expect, it, vi } from 'vitest';
import { EMPTY_MAILBOX, addUsageNotice, buildInbox, formatMailTime, loadMailbox, markMailRead, mergeMailboxes, saveMailbox } from './mailbox';
import { parseQuotaField, reportUsageSignal, subscribeToUsageSignals, type UsageSignalKind } from './usageSignal';

const now = new Date('2026-12-12T15:00:00.000Z');
const resetsAt = '2026-12-13T00:00:00.000Z';
const storage = () => {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
};

describe('mailbox', () => {
  it('gives an existing account a welcome mail dated at registration', () => {
    const [welcome] = buildInbox(EMPTY_MAILBOX, '2026-07-20T09:00:00.000Z');
    expect(welcome).toMatchObject({ id: 'welcome', receivedAt: '2026-07-20T09:00:00.000Z', read: false });
    expect(welcome.paragraphs.join(' ')).toContain('July 20, 2026');
    expect(buildInbox(EMPTY_MAILBOX, '')).toEqual([]);
  });

  it('sends one quota mail a day, however many requests hit the limit', () => {
    let state = addUsageNotice(EMPTY_MAILBOX, { kind: 'network_daily', resetsAt }, now);
    expect(addUsageNotice(state, { kind: 'network_daily', resetsAt }, new Date('2026-12-12T20:00:00Z'))).toBe(state);
    expect(addUsageNotice(state, { kind: 'site_daily', resetsAt }, now)).toBe(state);
    state = addUsageNotice(state, { kind: 'network_daily', resetsAt: '2026-12-14T00:00:00.000Z' }, new Date('2026-12-13T09:00:00Z'));
    expect(state.notices).toHaveLength(2);
  });

  it('sends a second mail only when the fallback itself changes', () => {
    const backup = addUsageNotice(EMPTY_MAILBOX, { kind: 'site_daily', resetsAt }, now);
    const exhausted = addUsageNotice(backup, { kind: 'site_daily_exhausted', resetsAt }, now);
    expect(exhausted.notices.map(notice => notice.id)).toEqual(['built-in:2026-12-12', 'backup:2026-12-12']);
  });

  const mailFor = (kind: UsageSignalKind, at = now, resets: string | null = kind === 'rate_limited' ? null : resetsAt) =>
    buildInbox(addUsageNotice(EMPTY_MAILBOX, { kind, resetsAt: resets }, now), '', at)[0];

  it('says whose quota it is, and that it is not the account’s', () => {
    for (const kind of ['network_daily', 'site_daily', 'site_daily_exhausted', 'rate_limited'] as const) {
      const { subject, paragraphs } = mailFor(kind);
      const text = [subject, ...paragraphs].join(' ');
      expect(text).toMatch(/not (a limit on|affect) your account/);
      expect(text).not.toMatch(/your quota|unusual|abuse|suspicious|excessive|farming|at risk|tomorrow/i);
    }
    expect(mailFor('network_daily').paragraphs[0]).toMatch(/Everyone on the same connection/);
    for (const kind of ['site_daily', 'site_daily_exhausted'] as const) expect(mailFor(kind).paragraphs[0]).toMatch(/whole site shares/);
  });

  it('gives the reset time on the player’s clock, even if the server sent none', () => {
    const local = formatMailTime(resetsAt);
    expect(mailFor('network_daily').paragraphs[1]).toBe(`The quota resets on ${local}, your local time.`);
    expect(mailFor('network_daily', now, null).paragraphs[1]).toContain(local);
    const later = mailFor('network_daily', new Date('2026-12-14T00:00:00Z')).paragraphs;
    expect(later).toHaveLength(2);
    expect(later[1]).toContain('no longer applies');
  });

  it('merges two devices into one inbox, in either order', () => {
    const laptop = markMailRead(addUsageNotice(EMPTY_MAILBOX, { kind: 'network_daily', resetsAt }, now), 'welcome');
    const phone = markMailRead(addUsageNotice(EMPTY_MAILBOX, { kind: 'site_daily', resetsAt }, new Date('2026-12-12T20:00:00Z')), 'backup:2026-12-12');
    const merged = mergeMailboxes(laptop, phone);
    expect(merged).toEqual(mergeMailboxes(phone, laptop));
    expect(merged.notices).toEqual(laptop.notices);
    expect(merged.readIds).toEqual(['backup:2026-12-12', 'welcome']);
  });

  it('keeps read marks per account and survives damaged storage', () => {
    const store = storage();
    saveMailbox(store, 'a', markMailRead(EMPTY_MAILBOX, 'welcome'));
    expect(buildInbox(loadMailbox(store, 'a'), now.toISOString())[0].read).toBe(true);
    expect(buildInbox(loadMailbox(store, 'b'), now.toISOString())[0].read).toBe(false);
    store.setItem('aiwerewolf:mail:v1:a', '{"notices":[{"id":1}],"readIds":"x"}');
    expect(loadMailbox(store, 'a')).toEqual(EMPTY_MAILBOX);
    store.setItem('aiwerewolf:mail:v1:a', 'null');
    expect(loadMailbox(store, 'a')).toEqual(EMPTY_MAILBOX);
  });
});

describe('usage signals', () => {
  it('accepts only known daily limits from the server', () => {
    expect(parseQuotaField({ kind: 'network_daily', resets_at: resetsAt })).toEqual({ kind: 'network_daily', resetsAt });
    expect(parseQuotaField({ kind: 'site_daily', resets_at: 'soon' })).toEqual({ kind: 'site_daily', resetsAt: null });
    expect(parseQuotaField({ kind: 'rate_limited' })).toBeNull();
    expect(parseQuotaField(undefined)).toBeNull();
  });

  it('never lets a listener error reach the match', () => {
    const seen = vi.fn();
    const stop = [subscribeToUsageSignals(() => { throw new Error('storage'); }), subscribeToUsageSignals(seen)];
    expect(() => reportUsageSignal({ kind: 'rate_limited', resetsAt: null })).not.toThrow();
    expect(seen).toHaveBeenCalledOnce();
    stop.forEach(unsubscribe => unsubscribe());
  });
});
