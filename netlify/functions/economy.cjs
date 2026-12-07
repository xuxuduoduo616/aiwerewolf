/**
 * Authenticated economy boundary.
 *
 * The bearer token is verified before a request-scoped Supabase client invokes
 * an allow-listed RPC.  User identity, time, catalog, prices, rewards and
 * balances are never accepted from the browser.
 */

const { getHeader: readHeader, resolveAllowedOrigin } = require('./_shared/guardStore.cjs');
const { createDeadline, methodHeaders, waitWithin } = require('./_shared/http.cjs');

const MAX_BODY_BYTES = 8 * 1024;
const MAX_LEDGER_LIMIT = 100;
const DEFAULT_LEDGER_LIMIT = 25;
const REQUEST_TIMEOUT_MS = 23_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/;
const SKIN_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

const ACTIONS = Object.freeze({
  claim_check_in: {
    rpc: 'economy_claim_check_in',
    fields: ['action', 'idempotencyKey'],
    params: (body) => ({ p_idempotency_key: body.idempotencyKey }),
  },
  finish_onboarding: {
    rpc: 'economy_finish_onboarding',
    fields: ['action', 'idempotencyKey'],
    params: (body) => ({ p_idempotency_key: body.idempotencyKey }),
  },
  claim_gameplay_reward: {
    rpc: 'economy_claim_gameplay_reward',
    fields: ['action', 'gameRecordId', 'idempotencyKey'],
    params: (body) => ({
      p_idempotency_key: body.idempotencyKey,
      p_game_record_id: body.gameRecordId,
    }),
  },
  unlock_skin: {
    rpc: 'economy_unlock_skin',
    fields: ['action', 'idempotencyKey', 'skinId'],
    params: (body) => ({
      p_idempotency_key: body.idempotencyKey,
      p_skin_id: body.skinId,
    }),
  },
  equip_skin: {
    rpc: 'economy_equip_skin',
    fields: ['action', 'idempotencyKey', 'skinId'],
    params: (body) => ({
      p_idempotency_key: body.idempotencyKey,
      p_skin_id: body.skinId,
    }),
  },
  unequip_skin: {
    rpc: 'economy_unequip_skin',
    fields: ['action', 'idempotencyKey'],
    params: (body) => ({ p_idempotency_key: body.idempotencyKey }),
  },
});

const getHeader = (headers, name) => readHeader(headers, name).trim();

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

const response = (statusCode, code, origin, extraHeaders = {}) => ({
  statusCode,
  headers: {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...(origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
    ...extraHeaders,
  },
  body: JSON.stringify({ code }),
});

const success = (data, origin) => ({
  statusCode: 200,
  headers: {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': origin,
    Vary: 'Origin',
  },
  body: JSON.stringify({ data }),
});

const readConfig = () => {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
  const rawOrigins = process.env.ALLOWED_ORIGIN || '';
  const allowedOrigins = rawOrigins.split(',').map((value) => value.trim()).filter(Boolean);

  if (anonKey.length < 16 || allowedOrigins.length === 0) {
    return null;
  }

  try {
    const parsedSupabaseUrl = new URL(supabaseUrl);
    const localSupabase = ['localhost', '127.0.0.1', '[::1]'].includes(parsedSupabaseUrl.hostname);
    if (parsedSupabaseUrl.origin !== supabaseUrl
      || (parsedSupabaseUrl.protocol !== 'https:' && !localSupabase)) {
      throw new Error('invalid Supabase URL');
    }
    const normalizedOrigins = allowedOrigins.map((value) => {
      const parsed = new URL(value);
      const localOrigin = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
      if (parsed.origin !== value || (parsed.protocol !== 'https:' && !localOrigin)) {
        throw new Error('invalid origin');
      }
      return parsed.origin;
    });
    return { supabaseUrl: parsedSupabaseUrl.origin, anonKey, allowedOrigins: normalizedOrigins };
  } catch {
    return null;
  }
};

const parseBearer = (headers) => {
  const authorization = getHeader(headers, 'authorization');
  const match = /^Bearer ([^\s]{16,4096})$/.exec(authorization);
  return match ? match[1] : null;
};

const requestOrigin = (event, method, allowedOrigins) => {
  const headers = event.headers;
  const origin = getHeader(headers, 'origin');
  if (method !== 'GET') return origin ? resolveAllowedOrigin(headers, [], { allowedOrigins }) : null;

  const host = getHeader(headers, 'host').toLowerCase();
  let targetOrigin;
  try {
    if (event.rawUrl != null) {
      const target = new URL(event.rawUrl);
      if (host && target.host !== host) return null;
      targetOrigin = target.origin;
    } else if (host) {
      const candidates = allowedOrigins.filter(candidate => new URL(candidate).host === host);
      if (candidates.length !== 1) return null;
      [targetOrigin] = candidates;
    } else {
      targetOrigin = origin;
    }
  } catch {
    return null;
  }
  if (!targetOrigin || !allowedOrigins.includes(targetOrigin)) return null;
  const referer = getHeader(headers, 'referer');
  try {
    if (referer && new URL(referer).origin !== targetOrigin) return null;
  } catch {
    return null;
  }
  return resolveAllowedOrigin(headers, [], { allowedOrigins, targetOrigin, requireSameOrigin: true });
};

const parseLedgerQuery = (event) => {
  const query = event.queryStringParameters == null ? {} : event.queryStringParameters;
  if (!isRecord(query)) return null;
  const allowed = new Set(['ledgerLimit', 'ledgerCursor']);
  if (Object.keys(query).some((key) => !allowed.has(key))) return null;

  const rawLimit = query.ledgerLimit;
  const ledgerLimit = rawLimit == null || rawLimit === ''
    ? DEFAULT_LEDGER_LIMIT
    : (/^[1-9][0-9]{0,2}$/.test(String(rawLimit)) ? Number(rawLimit) : NaN);
  if (!Number.isSafeInteger(ledgerLimit) || ledgerLimit < 1 || ledgerLimit > MAX_LEDGER_LIMIT) {
    return null;
  }

  const ledgerCursor = query.ledgerCursor == null || query.ledgerCursor === ''
    ? null
    : String(query.ledgerCursor);
  if (ledgerCursor !== null && !UUID_PATTERN.test(ledgerCursor)) return null;
  return { p_ledger_limit: ledgerLimit, p_ledger_cursor: ledgerCursor };
};

const parsePostBody = (event) => {
  if (event.isBase64Encoded === true || typeof event.body !== 'string') {
    return { error: 'INVALID_REQUEST' };
  }

  const contentLength = getHeader(event.headers, 'content-length');
  if (contentLength && (!/^[0-9]+$/.test(contentLength) || Number(contentLength) > MAX_BODY_BYTES)) {
    return { error: 'BODY_TOO_LARGE' };
  }
  if (Buffer.byteLength(event.body, 'utf8') > MAX_BODY_BYTES) {
    return { error: 'BODY_TOO_LARGE' };
  }

  let body;
  try {
    body = JSON.parse(event.body);
  } catch {
    return { error: 'INVALID_JSON' };
  }
  if (!isRecord(body)) return { error: 'INVALID_REQUEST' };

  const action = typeof body.action === 'string' ? body.action : '';
  if (!Object.hasOwn(ACTIONS, action)) return { error: 'UNKNOWN_ACTION' };
  const contract = ACTIONS[action];
  const actualFields = Object.keys(body).sort();
  const expectedFields = [...contract.fields].sort();
  if (actualFields.length !== expectedFields.length
    || actualFields.some((field, index) => field !== expectedFields[index])) {
    return { error: 'INVALID_REQUEST' };
  }
  if (typeof body.idempotencyKey !== 'string'
    || !IDEMPOTENCY_KEY_PATTERN.test(body.idempotencyKey)) {
    return { error: 'INVALID_IDEMPOTENCY_KEY' };
  }
  if (action === 'claim_gameplay_reward'
    && (typeof body.gameRecordId !== 'string' || !UUID_PATTERN.test(body.gameRecordId))) {
    return { error: 'INVALID_GAME_RECORD_ID' };
  }
  if ((action === 'unlock_skin' || action === 'equip_skin')
    && (typeof body.skinId !== 'string' || !SKIN_ID_PATTERN.test(body.skinId))) {
    return { error: 'INVALID_SKIN_ID' };
  }

  return { body, contract };
};

const mapRpcError = (error, origin, action = '') => {
  const safeMessage = error && typeof error.message === 'string' ? error.message : '';
  const errorCode = error && typeof error.code === 'string' ? error.code : '';
  if (
    action === 'unequip_skin'
    && (errorCode === 'PGRST202' || errorCode === '42883' || safeMessage.includes('economy_unequip_skin'))
  ) {
    return response(409, 'UNEQUIP_UNAVAILABLE', origin);
  }
  const known = [
    ['ECONOMY_UNAUTHORIZED', 401, 'UNAUTHORIZED'],
    ['ECONOMY_IDEMPOTENCY_CONFLICT', 409, 'IDEMPOTENCY_CONFLICT'],
    ['ECONOMY_REWARD_UNAVAILABLE', 409, 'GAMEPLAY_REWARD_UNAVAILABLE'],
    ['ECONOMY_ALREADY_CLAIMED', 409, 'ALREADY_CLAIMED'],
    ['ECONOMY_DAILY_LIMIT', 409, 'DAILY_LIMIT_REACHED'],
    ['ECONOMY_INSUFFICIENT_BALANCE', 409, 'INSUFFICIENT_BALANCE'],
    ['ECONOMY_ALREADY_OWNED', 409, 'ALREADY_OWNED'],
    ['ECONOMY_NOT_OWNED', 409, 'NOT_OWNED'],
    ['ECONOMY_NOT_FOUND', 404, 'NOT_FOUND'],
    ['ECONOMY_INVALID_STATE', 409, 'INVALID_STATE'],
  ];
  const matched = known.find(([prefix]) => safeMessage.startsWith(prefix));
  return matched
    ? response(matched[1], matched[2], origin)
    : response(502, 'ECONOMY_UPSTREAM_ERROR', origin);
};

const createUserClient = (config, token, deadlineSignal) => {
  const { createClient } = require('@supabase/supabase-js');
  return createClient(config.supabaseUrl, config.anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: {
      headers: { Authorization: `Bearer ${token}` },
      fetch: (input, options) => fetch(input, {
        ...options,
        signal: options?.signal ? AbortSignal.any([options.signal, deadlineSignal]) : deadlineSignal,
      }),
    },
  });
};

const mapAuthError = (error, origin, signal) => {
  const status = Number(error?.status);
  if (signal.aborted || status === 408 || status === 504) return response(504, 'ECONOMY_TIMEOUT', origin);
  if (status === 429 || status === 503) return response(503, 'ECONOMY_UPSTREAM_ERROR', origin);
  if (status === 0 || status >= 500 || error?.name === 'AuthRetryableFetchError' || error?.name === 'AuthUnknownError') {
    return response(502, 'ECONOMY_UPSTREAM_ERROR', origin);
  }
  return response(401, 'UNAUTHORIZED', origin);
};

exports.handler = async function handler(event = {}) {
  // Configuration is the first gate and is evaluated before auth or request data.
  const config = readConfig();
  if (!config) return response(503, 'ECONOMY_NOT_CONFIGURED', '');

  const method = String(event.httpMethod || '').toUpperCase();
  const origin = requestOrigin(event, method, config.allowedOrigins);
  if (!origin) return response(403, 'ORIGIN_NOT_ALLOWED', '');

  if (method === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Max-Age': '600',
        Vary: 'Origin',
        'X-Content-Type-Options': 'nosniff',
      },
      body: '',
    };
  }
  if (method !== 'GET' && method !== 'POST') {
    return response(405, 'METHOD_NOT_ALLOWED', origin, methodHeaders('GET', 'POST', 'OPTIONS'));
  }
  if (method === 'POST') {
    const contentType = getHeader(event.headers, 'content-type').toLowerCase();
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/.test(contentType)) {
      return response(415, 'UNSUPPORTED_MEDIA_TYPE', origin);
    }
  }

  const token = parseBearer(event.headers);
  if (!token) return response(401, 'UNAUTHORIZED', origin);

  const deadline = createDeadline(REQUEST_TIMEOUT_MS);
  const { signal } = deadline;
  try {
    const client = createUserClient(config, token, signal);
    const authResult = await waitWithin(client.auth.getUser(token), signal);
    if (authResult?.error) return mapAuthError(authResult.error, origin, signal);
    const user = authResult && authResult.data && authResult.data.user;
    if (!user || typeof user.id !== 'string' || !UUID_PATTERN.test(user.id)) {
      return response(401, 'UNAUTHORIZED', origin);
    }

    let rpcName;
    let params;
    let action = '';
    if (method === 'GET') {
      if (event.body != null && event.body !== '') return response(400, 'INVALID_REQUEST', origin);
      params = parseLedgerQuery(event);
      if (!params) return response(400, 'INVALID_PAGINATION', origin);
      rpcName = 'economy_get_state';
    } else {
      const parsed = parsePostBody(event);
      if (parsed.error) {
        const statusCode = parsed.error === 'BODY_TOO_LARGE' ? 413 : 400;
        return response(statusCode, parsed.error, origin);
      }
      rpcName = parsed.contract.rpc;
      params = parsed.contract.params(parsed.body);
      action = parsed.body.action;
    }

    signal.throwIfAborted();
    const result = await waitWithin(client.rpc(rpcName, params), signal);
    if (result.error) {
      if (result.status === 503) return response(503, 'ECONOMY_UPSTREAM_ERROR', origin);
      if (result.status === 504) return response(504, 'ECONOMY_TIMEOUT', origin);
      return mapRpcError(result.error, origin, action);
    }
    if (!isRecord(result.data)) return response(502, 'ECONOMY_UPSTREAM_ERROR', origin);
    return success(result.data, origin);
  } catch {
    if (signal.aborted) return response(504, 'ECONOMY_TIMEOUT', origin);
    return response(502, 'ECONOMY_UPSTREAM_ERROR', origin);
  } finally {
    deadline.dispose();
  }
};
