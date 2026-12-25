'use strict';

// Supabase settings and access-token checks for every function that acts for a
// signed-in player. The account service verifies the token; a user id is never
// taken from the browser's own claim.

const { getHeader } = require('./guardStore.cjs');
const { isSecureOrigin, waitWithin } = require('./http.cjs');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MIN_KEY_LENGTH = 16;

const isUuid = value => typeof value === 'string' && UUID_PATTERN.test(value);

/** The project's origin and public key, or null when either is missing or unsafe to send a token to. */
const supabaseConfig = (env = process.env) => {
  const url = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const anonKey = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '';
  return isSecureOrigin(url) && anonKey.length >= MIN_KEY_LENGTH ? { url, anonKey } : null;
};

const bearerToken = headers => /^Bearer ([^\s]{16,4096})$/.exec(getHeader(headers, 'authorization').trim())?.[1] ?? null;

const statusForUpstream = (upstream) => {
  if (upstream === 408 || upstream === 504) return 504;
  if (upstream === 429 || upstream === 503) return 503;
  return upstream >= 500 ? 502 : 401;
};

/**
 * Resolves with `{ status: 200, user }`, or with `user: null` and the status to
 * answer with: 401 for a token that is not valid, 503 when the account service
 * is busy, 504 when time ran out, 502 for any other failure. Never rejects.
 */
const verifySupabaseToken = async ({ config, token, signal }) => {
  const refused = status => ({ status, user: null });
  try {
    const response = await waitWithin(fetch(`${config.url}/auth/v1/user`, {
      headers: { apikey: config.anonKey, Authorization: `Bearer ${token}` }, redirect: 'error', signal,
    }), signal);
    if (!response.ok) return refused(statusForUpstream(response.status));
    const user = await waitWithin(response.json(), signal);
    if (!isUuid(user?.id)) return refused(401);
    return { status: 200, user: { id: user.id.toLowerCase(), isAnonymous: user.is_anonymous === true } };
  } catch {
    return refused(signal.aborted ? 504 : 502);
  }
};

module.exports = { isUuid, supabaseConfig, bearerToken, verifySupabaseToken };
