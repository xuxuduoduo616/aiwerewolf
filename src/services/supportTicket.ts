/** Sends Help tickets to the support-ticket function. */
import { requestWithSessionToken } from './sessionToken';

export const TICKET_CATEGORIES = [
  { id: 'game-flow', label: 'Game flow, phase progression, or rules error' },
  { id: 'ai-behaviour', label: 'AI player speech or behaviour seems wrong' },
  { id: 'role-action', label: 'Role ability, voting, or night-action problem' },
  { id: 'account', label: 'Account, login, profile, or daily check-in problem' },
  { id: 'mail-quota', label: 'Mail, quota, or local-model fallback problem' },
  { id: 'performance', label: 'Loading, freezing, connection, or performance problem' },
  { id: 'display-audio', label: 'Visual, audio, or interface display problem' },
  { id: 'ai-output', label: 'Inappropriate, confusing, or repetitive AI output' },
  { id: 'suggestion', label: 'Feature suggestion' },
  { id: 'other', label: 'Other' },
] as const;

export type TicketCategory = typeof TICKET_CATEGORIES[number]['id'];

export interface TicketScreenshot {
  type: string;
  dataBase64: string;
}

export interface TicketInput {
  category: TicketCategory;
  title: string;
  description: string;
  steps?: string;
  expected?: string;
  actual?: string;
  when?: string;
  email?: string;
  screenshot?: TicketScreenshot;
  context?: { account: 'guest' | 'account'; language: 'en' | 'zh'; page: string; userAgent: string };
}

export type TicketResult =
  | { ok: true; reference: string; receivedAt: string }
  | { ok: false; message: string; field?: string };

export const TICKET_LIMITS = { titleMin: 4, title: 120, descriptionMin: 10, description: 4000, detail: 2000, when: 200 } as const;
export const SCREENSHOT_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
/** The server refuses more than 2 MB. Larger pictures are scaled down here first. */
const SCREENSHOT_SENT_BYTES = 2 * 1024 * 1024;
const SCREENSHOT_FILE_BYTES = 20 * 1024 * 1024;
const SCREENSHOT_MAX_SIDES = [3200, 2400, 1600];
export const TICKET_EMAIL = 'xuxuduoduo616@gmail.com';
/** Same period as RETENTION_DAYS in netlify/functions/_shared/tickets.cjs. */
export const TICKET_RETENTION_DAYS = 90;

const ENDPOINT = '/.netlify/functions/support-ticket';
const TIMEOUT_MS = 30_000;
const KEPT = 'Your report is still in the form.';

const failureMessage = (status: number, code: unknown): string => {
  if (code === 'INBOX_FULL') return `The ticket inbox has reached its limit for today. Please try again tomorrow, or write to ${TICKET_EMAIL}. ${KEPT}`;
  if (status === 429) return `Several tickets came from your connection in the past hour. Please try again later. ${KEPT}`;
  if (status === 413) return `The report is too large to send. Try a smaller screenshot. ${KEPT}`;
  if (code === 'INVALID_FIELD') return `One of the fields could not be accepted. Check it and send again. ${KEPT}`;
  if (status === 404) return `The ticket service is not available on this version of the site. ${KEPT}`;
  return `The ticket service could not save your report. Please try again in a few minutes. ${KEPT}`;
};

export const submitTicket = async (ticket: TicketInput): Promise<TicketResult> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('Ticket request timed out', 'TimeoutError')), TIMEOUT_MS);
  try {
    const response = await requestWithSessionToken(token => fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Session-Token': token } : {}) },
      body: JSON.stringify(ticket),
      signal: controller.signal,
    }), controller.signal);
    // Local previews answer unknown paths with HTML, which is not a saved ticket.
    const body = await response.json().catch(() => null) as {
      reference?: unknown; receivedAt?: unknown; code?: unknown; field?: unknown;
    } | null;
    if (response.status === 201 && typeof body?.reference === 'string' && typeof body.receivedAt === 'string') {
      return { ok: true, reference: body.reference, receivedAt: body.receivedAt };
    }
    return {
      ok: false,
      message: failureMessage(response.status, body?.code),
      ...(typeof body?.field === 'string' ? { field: body.field.split('.')[0] } : {}),
    };
  } catch {
    return {
      ok: false,
      message: controller.signal.aborted
        ? `The ticket service took too long to answer, so we cannot confirm that it was saved. ${KEPT}`
        : `Could not reach the ticket service. Check your connection and try again. ${KEPT}`,
    };
  } finally {
    clearTimeout(timer);
  }
};

const EXTENSION_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };

/**
 * Redraws the picture as a JPEG. That removes hidden data such as a photo's
 * location, proves the file really is an image, and keeps it under the limit.
 */
export const readScreenshot = async (file: File): Promise<TicketScreenshot> => {
  const type = file.type || EXTENSION_TYPES[file.name.split('.').pop()?.toLowerCase() ?? ''] || '';
  if (!(SCREENSHOT_TYPES as readonly string[]).includes(type)) throw new Error('Use a PNG, JPEG, or WebP image.');
  if (file.size > SCREENSHOT_FILE_BYTES) throw new Error('The image is over 20 MB. Crop it or save a smaller copy.');
  const image = await createImageBitmap(file).catch(() => { throw new Error('The image could not be read. Try another file.'); });
  try {
    for (const side of SCREENSHOT_MAX_SIDES) {
      const scale = Math.min(1, side / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext('2d');
      if (!context) break;
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
      const dataBase64 = dataUrl.startsWith('data:image/jpeg;base64,') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : '';
      if (dataBase64 && dataBase64.length * 0.75 <= SCREENSHOT_SENT_BYTES) return { type: 'image/jpeg', dataBase64 };
    }
  } finally {
    image.close();
  }
  throw new Error('The image could not be prepared. Crop it or try another file.');
};
