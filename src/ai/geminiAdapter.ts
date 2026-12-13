/** Browser adapter: one request for a specific model route. */
import { DEFAULT_EXPRESSION_MODEL, type AIExpressionModelId } from './modelCatalog';
import { recordProviderOutcome } from '../services/matchTelemetry';
import { requestWithSessionToken, waitForRequest } from '../services/sessionToken';
import type { Difficulty } from '../types';
import { resolveRequestRoute, validateDialogueSource, type DialogueSource } from './modelRouting';
import { parseProviderJsonObject } from '../../shared/providerJson.mjs';
import { parseQuotaField, reportUsageSignal } from '../mail/usageSignal';

export { fetchAvailableExpressionModels } from './providerCapabilities';

export interface SpeechRequest {
  systemPrompt: string;
  userPrompt: string;
  signal?: AbortSignal;
  difficulty?: Difficulty;
  onSource?: (source: DialogueSource) => void;
  timeoutMs?: number;
}

const PROVIDER_ADAPTER_ENDPOINT = '/.netlify/functions/provider-adapter';
const FETCH_TIMEOUT_MS = 25_000;
const SESSION_ALLOWANCE_MS = 4_000;

const isLocalVite = () => typeof window !== 'undefined'
  && new Set(['5173', '4173', '4174', '4175']).has(window.location.port);
const requestSignal = (external?: AbortSignal, timeoutMs = FETCH_TIMEOUT_MS) => {
  const controller = new AbortController();
  const cancel = () => controller.abort(external?.reason);
  if (external?.aborted) cancel();
  else external?.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(() => controller.abort(new DOMException('Provider timed out', 'TimeoutError')), timeoutMs);
  return { signal: controller.signal, cleanup: () => { clearTimeout(timeout); external?.removeEventListener('abort', cancel); } };
};
const isTimeoutError = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false;
  const name = (error as { name?: unknown }).name;
  return name === 'TimeoutError' || name === 'AbortError';
};

interface ProviderResponseBody {
  text?: unknown;
  cost_estimate?: unknown;
  model_used?: unknown;
  fallback_used?: unknown;
  fallback_reason?: unknown;
  quota?: unknown;
}

export const generateWithGemini = async (
  req: SpeechRequest,
  expressionModel: AIExpressionModelId = DEFAULT_EXPRESSION_MODEL,
): Promise<string> => {
  if (isLocalVite() || req.signal?.aborted) return '';
  const difficulty = req.difficulty ?? 'normal';
  const route = resolveRequestRoute(expressionModel, difficulty);
  const request = requestSignal(req.signal, Math.min(req.timeoutMs ?? Infinity, FETCH_TIMEOUT_MS + SESSION_ALLOWANCE_MS));
  let transport: ReturnType<typeof requestSignal> | undefined;
  try {
    const requestBody = JSON.stringify({
      model: route,
      prompt: `${req.systemPrompt}\n\n---\n${req.userPrompt}`,
      responseMimeType: 'application/json',
      ...(req.difficulty !== undefined ? { difficulty: req.difficulty } : {}),
    });
    const res = await requestWithSessionToken((token) => {
      // Start the transport clock when there is a paid request to send.
      transport ??= requestSignal(request.signal);
      const signal = transport.signal;
      signal.throwIfAborted();
      return waitForRequest(fetch(PROVIDER_ADAPTER_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Session-Token': token } : {}) },
        body: requestBody,
        signal,
      }), signal);
    }, request.signal);
    const signal = transport?.signal ?? request.signal;
    signal.throwIfAborted();
    if (!res.ok) {
      if (res.status === 429) reportUsageSignal({ kind: 'rate_limited', resetsAt: null });
      recordProviderOutcome('provider_failed');
      return '';
    }
    let body: ProviderResponseBody | null;
    try {
      body = await waitForRequest(res.json(), signal) as ProviderResponseBody | null;
    } catch {
      signal.throwIfAborted();
      recordProviderOutcome('provider_unparsable');
      return '';
    }
    const text = typeof body?.text === 'string' ? body.text : null;
    signal.throwIfAborted();
    const quota = parseQuotaField(body?.quota);
    if (quota) reportUsageSignal(quota);
    if (text === null) {
      recordProviderOutcome('provider_unparsable');
      return '';
    }
    req.onSource?.(validateDialogueSource(route, body?.model_used, body?.fallback_used, body?.fallback_reason, difficulty));
    if (!text) {
      recordProviderOutcome('provider_failed', { costUSD: typeof body?.cost_estimate === 'number' ? body.cost_estimate : 0 });
      return '';
    }
    recordProviderOutcome('provider_success', {
      costUSD: typeof body?.cost_estimate === 'number' ? body.cost_estimate : 0,
    });
    return text;
  } catch (error) {
    if (req.signal?.aborted) return '';
    recordProviderOutcome(isTimeoutError(error) ? 'provider_timeout' : 'provider_failed');
    return '';
  } finally {
    transport?.cleanup();
    request.cleanup();
  }
};

export const extractJson = <T,>(
  raw: string,
  predicate?: (candidate: Record<string, unknown>) => boolean,
): T | null => {
  try {
    const candidate = parseProviderJsonObject(raw);
    return !predicate || predicate(candidate) ? candidate as T : null;
  } catch {
    return null;
  }
};

const hasSpeechField = (candidate: Record<string, unknown>): boolean =>
  (typeof candidate.en === 'string' && candidate.en.trim().length > 0)
  || (typeof candidate.zh === 'string' && candidate.zh.trim().length > 0);

const hasMessagesArray = (candidate: Record<string, unknown>): boolean =>
  Array.isArray(candidate.messages);

export const generateSpeechWithLLM = async (
  systemPrompt: string,
  contextPrompt: string,
  expressionModel: AIExpressionModelId = DEFAULT_EXPRESSION_MODEL,
  difficulty?: Difficulty,
  signal?: AbortSignal,
  onSource?: (source: DialogueSource) => void,
  timeoutMs?: number,
): Promise<{ zh: string; en: string } | null> => {
  const parsed = extractJson<{ zh?: unknown; en?: unknown }>(
    await generateWithGemini({ systemPrompt, userPrompt: contextPrompt, difficulty, signal, onSource, timeoutMs }, expressionModel),
    hasSpeechField,
  );
  const zh = typeof parsed?.zh === 'string' ? parsed.zh.trim() : '';
  const en = typeof parsed?.en === 'string' ? parsed.en.trim() : '';
  return zh || en ? { zh, en } : null;
};

/** Night chat has its own schema; it is not a bilingual daytime speech. */
export const generateWolfChatWithLLM = async (
  systemPrompt: string,
  contextPrompt: string,
  expressionModel: AIExpressionModelId = DEFAULT_EXPRESSION_MODEL,
  signal?: AbortSignal,
  difficulty?: Difficulty,
  onSource?: (source: DialogueSource) => void,
  timeoutMs?: number,
): Promise<unknown[]> => {
  const parsed = extractJson<{ messages?: unknown }>(
    await generateWithGemini({ systemPrompt, userPrompt: contextPrompt, signal, difficulty, onSource, timeoutMs }, expressionModel),
    hasMessagesArray,
  );
  return Array.isArray(parsed?.messages) ? parsed.messages : [];
};
