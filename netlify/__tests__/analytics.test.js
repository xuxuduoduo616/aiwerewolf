import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const analyticsFn = require('../functions/analytics.cjs');
const supabaseAdmin = require('../functions/supabase-admin.cjs');
const guardStore = require('../functions/_shared/guardStore.cjs');

const ORIGIN = 'https://ai-werewolf.net';
const ADMIN_SECRET = 'test-analytics-admin-secret-12345';
const PLAYER_A = '11111111-1111-4111-8111-111111111111';
const PLAYER_B = '22222222-2222-4222-8222-222222222222';
const USER_B = '33333333-3333-4333-8333-333333333333';
const MATCH_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MATCH_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const MATCH_3 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

describe('analytics function', () => {
  beforeEach(() => {
    guardStore.resetGuardMemory();
    guardStore.setBlobsStoreForTest(null);
    guardStore.setGuardMemoryStoreForTest(true);
    vi.stubEnv('ALLOWED_ORIGIN', ORIGIN);
    vi.stubEnv('ADMIN_TELEMETRY_SECRET', ADMIN_SECRET);
  });

  afterEach(() => {
    guardStore.setGuardMemoryStoreForTest(false);
    guardStore.setBlobsStoreForTest(null);
    guardStore.resetGuardMemory();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('sanitizes allowlisted payloads, hashes IP without storing raw IP, and rejects PII', () => {
    const clean = analyticsFn.sanitizeAnalyticsPayload(
      JSON.stringify({
        event: 'match_finished',
        playerKey: PLAYER_A,
        matchId: MATCH_1,
        isGuest: true,
        boardId: '9-standard',
        difficulty: 'normal',
        language: 'en',
        winner: 'VILLAGERS',
        humanRole: 'Seer',
        humanResult: 'WIN',
        rounds: 3,
        durationMs: 120000,
        speechSendCount: 2,
        speechPassCount: 1,
        witchPassCount: 0,
        deviceType: 'mobile',
        osFamily: 'ios',
        browserFamily: 'safari',
        screenBucket: 'small',
        referrerHost: 'https://google.com/ignored',
      }),
      {
        geo: { country: { code: 'jp' }, subdivision: { code: '13' } },
        headers: { 'x-nf-client-connection-ip': '203.0.113.42' },
      },
    );
    expect(clean).toMatchObject({
      event: 'match_finished',
      playerKey: PLAYER_A,
      matchId: MATCH_1,
      countryCode: 'JP',
      regionCode: '13',
      referrerHost: 'direct',
      speechPassCount: 1,
    });
    expect(clean.ipHash).toMatch(/^[0-9a-f]{12}$/);
    expect(JSON.stringify(clean)).not.toContain('203.0.113.42');

    expect(analyticsFn.sanitizeAnalyticsPayload(JSON.stringify({
      event: 'visit',
      playerKey: PLAYER_A,
      email: 'leak@example.com',
    }))).toBeNull();

    expect(analyticsFn.sanitizeAnalyticsPayload(JSON.stringify({
      event: 'visit',
      playerKey: PLAYER_A,
      ip: '1.2.3.4',
    }))).toBeNull();

    expect(analyticsFn.sanitizeAnalyticsPayload(JSON.stringify({
      event: 'visit',
      playerKey: PLAYER_A,
      authUserId: USER_B,
    }))).toBeNull();
  });

  it('rejects disallowed origins and returns 202 when Supabase service_role is unconfigured', async () => {
    const bad = await analyticsFn.handleEvent({
      httpMethod: 'POST',
      headers: { origin: 'https://evil.example' },
      body: JSON.stringify({ event: 'visit', playerKey: PLAYER_A }),
    });
    expect(bad.statusCode).toBe(403);

    vi.spyOn(supabaseAdmin, 'getAdminClient').mockReturnValue(null);
    const res = await analyticsFn.handleEvent({
      httpMethod: 'POST',
      headers: { origin: ORIGIN },
      body: JSON.stringify({ event: 'visit', playerKey: PLAYER_A, deviceType: 'desktop' }),
    });
    expect(res.statusCode).toBe(202);
    expect(JSON.parse(res.body).code).toBe('ANALYTICS_DB_NOT_CONFIGURED');
  });

  it('writes sanitized events through the service_role RPC when configured', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { ok: true }, error: null });
    vi.spyOn(supabaseAdmin, 'getAdminClient').mockReturnValue({ rpc });

    const res = await analyticsFn.handleEvent({
      httpMethod: 'POST',
      headers: { origin: ORIGIN, 'x-country': 'CN', 'x-nf-client-connection-ip': '198.51.100.9' },
      body: JSON.stringify({ event: 'guest_entered', playerKey: PLAYER_A, isGuest: true, deviceType: 'mobile' }),
    });
    expect(res.statusCode).toBe(204);
    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith('record_analytics_event', {
      p_payload: expect.objectContaining({
        event: 'guest_entered',
        playerKey: PLAYER_A,
        countryCode: 'CN',
        deviceType: 'mobile',
        isGuest: true,
        ipHash: expect.stringMatching(/^[0-9a-f]{12}$/),
      }),
    });
  });

  it('computes KPIs, median duration, role win rates, account join, and safe CSV export', async () => {
    const fakeTables = {
      analytics_players: [
        { player_key: PLAYER_A, is_guest: true, auth_user_id: null, ip_hash: 'aaaa1111bbbb', first_seen_at: '2026-12-20T10:00:00Z', last_seen_at: '2026-12-22T10:00:00Z', visit_count: 3, last_country: 'CN', last_device_type: 'mobile', last_os_family: 'ios', last_browser_family: 'safari', last_screen_bucket: 'small', last_referrer_host: 'direct', matches_started: 3, matches_finished: 3, matches_abandoned: 0, is_excluded: false, exclude_reason: null, owner_note: null },
        { player_key: PLAYER_B, is_guest: false, auth_user_id: USER_B, ip_hash: 'cccc2222dddd', first_seen_at: '2026-12-21T10:00:00Z', last_seen_at: '2026-12-21T12:00:00Z', visit_count: 1, last_country: 'US', last_device_type: 'desktop', last_os_family: 'macos', last_browser_family: 'chrome', last_screen_bucket: 'large', last_referrer_host: 'direct', matches_started: 0, matches_finished: 0, matches_abandoned: 0, is_excluded: true, exclude_reason: 'owner', owner_note: '=CMD()' },
      ],
      analytics_matches: [
        { match_id: MATCH_1, player_key: PLAYER_A, is_guest: true, auth_user_id: null, ip_hash: 'aaaa1111bbbb', board_id: '9-standard', difficulty: 'normal', language: 'en', status: 'finished', started_at: '2026-12-20T10:05:00Z', finished_at: '2026-12-20T10:15:00Z', abandoned_at: null, last_phase: 'GAME_OVER', abandon_phase: null, abandon_reason: null, was_hidden_before_finish: true, winner: 'VILLAGERS', human_role: 'Seer', human_result: 'WIN', rounds: 3, duration_ms: 400000, speech_send_count: 2, speech_pass_count: 1, witch_pass_count: 0, voice_input_count: 0, replay_opened_count: 1, share_card_count: 0, device_type: 'mobile', os_family: 'ios', browser_family: 'safari', country_code: 'CN', is_excluded: false },
        { match_id: MATCH_2, player_key: PLAYER_A, is_guest: true, auth_user_id: null, ip_hash: 'aaaa1111bbbb', board_id: '9-standard', difficulty: 'normal', language: 'en', status: 'finished', started_at: '2026-12-21T10:05:00Z', finished_at: '2026-12-21T10:15:00Z', abandoned_at: null, last_phase: 'GAME_OVER', abandon_phase: null, abandon_reason: null, was_hidden_before_finish: false, winner: 'WEREWOLVES', human_role: 'Villager', human_result: 'LOSE', rounds: 4, duration_ms: 600000, speech_send_count: 3, speech_pass_count: 0, witch_pass_count: 0, voice_input_count: 0, replay_opened_count: 0, share_card_count: 0, device_type: 'mobile', os_family: 'ios', browser_family: 'safari', country_code: 'CN', is_excluded: false },
        { match_id: MATCH_3, player_key: PLAYER_A, is_guest: true, auth_user_id: null, ip_hash: 'aaaa1111bbbb', board_id: '12-standard', difficulty: 'hard', language: 'en', status: 'finished', started_at: '2026-12-22T10:05:00Z', finished_at: '2026-12-22T10:15:00Z', abandoned_at: null, last_phase: 'GAME_OVER', abandon_phase: null, abandon_reason: null, was_hidden_before_finish: false, winner: 'VILLAGERS', human_role: 'Witch', human_result: 'WIN', rounds: 3, duration_ms: 1800000, speech_send_count: 2, speech_pass_count: 2, witch_pass_count: 1, voice_input_count: 0, replay_opened_count: 0, share_card_count: 0, device_type: 'mobile', os_family: 'ios', browser_family: 'safari', country_code: 'CN', is_excluded: false },
      ],
      analytics_events: [
        { id: 1, player_key: PLAYER_A, match_id: null, event_type: 'visit', phase: null, reason: null, device_type: 'mobile', country_code: 'CN', ip_hash: 'aaaa1111bbbb', is_guest: true, is_excluded: false, occurred_at: '2026-12-20T10:00:00Z' },
      ],
      game_records: [],
      profiles: [
        { id: USER_B, username: 'frank', display_name: 'Frank', email: 'frank@example.com', created_at: '2026-12-01T00:00:00Z' },
      ],
    };
    const makeChain = (rows) => {
      const chain = {
        select: () => chain,
        order: () => chain,
        limit: () => Promise.resolve({ data: rows, error: null }),
      };
      return chain;
    };
    vi.spyOn(supabaseAdmin, 'getAdminClient').mockReturnValue({
      from: (table) => makeChain(fakeTables[table] || []),
    });

    const unauth = await analyticsFn.handleEvent({ httpMethod: 'GET', headers: {} });
    expect(unauth.statusCode).toBe(401);

    const ok = await analyticsFn.handleEvent({
      httpMethod: 'GET',
      headers: { authorization: `Bearer ${ADMIN_SECRET}` },
    });
    expect(ok.statusCode).toBe(200);
    const body = JSON.parse(ok.body);
    expect(body.summary.all.uniquePlayers).toBe(2);
    expect(body.summary.all.uniqueNetworks).toBe(2);
    expect(body.summary.realOnly.uniquePlayers).toBe(1);
    expect(body.summary.realOnly.uniqueNetworks).toBe(1);
    expect(body.summary.realOnly.medianDurationMs).toBe(600000);
    expect(body.summary.realOnly.winRate).toBe(66.7);
    expect(body.summary.realOnly.roleWinRates).toHaveLength(3);
    expect(body.players.find(p => p.player_key === PLAYER_B).account_email).toBe('frank@example.com');

    const csv = await analyticsFn.handleEvent({
      httpMethod: 'GET',
      headers: { authorization: `Bearer ${ADMIN_SECRET}` },
      queryStringParameters: { format: 'csv', scope: 'players', includeExcluded: '1' },
    });
    expect(csv.statusCode).toBe(200);
    expect(csv.body).toContain('frank@example.com');
    expect(csv.body).toContain(`"'=CMD()"`);
  });
});
