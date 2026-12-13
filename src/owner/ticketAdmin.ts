/** Client for the owner's ticket inbox. The session lives in an HttpOnly cookie. */

export type TicketStatus = 'received' | 'read' | 'resolved';

export interface TicketSummary {
  reference: string;
  receivedAt: string;
  status: TicketStatus;
  category: string;
  title: string;
  wantsReply: boolean;
  hasScreenshot: boolean;
}

export interface TicketPage {
  tickets: TicketSummary[];
  total: number;
  next: string | null;
  retentionDays: number;
  emailAlerts: boolean;
}

export interface TicketDetail extends Omit<TicketSummary, 'wantsReply'> {
  description: string;
  steps?: string;
  expected?: string;
  actual?: string;
  when?: string;
  email?: string;
  context?: { account?: string; language?: string; page?: string; userAgent?: string };
  screenshot?: { type: string; dataBase64: string };
}

const ENDPOINT = '/.netlify/functions/ticket-admin';
const TIMEOUT_MS = 30_000;

export class TicketAdminError extends Error {
  constructor(readonly code: string) {
    super(MESSAGES[code] ?? 'The ticket service did not answer as expected. Try again in a minute.');
  }
}

const MESSAGES: Record<string, string> = {
  UNAUTHORIZED: 'Your session ended. Sign in again.',
  WRONG_SECRET: 'That is not the value of ADMIN_TELEMETRY_SECRET.',
  RATE_LIMITED: 'Too many sign-in attempts. Try again in an hour.',
  TICKET_ADMIN_NOT_CONFIGURED: 'ADMIN_TELEMETRY_SECRET is not set on this site, or is shorter than 16 characters.',
  NOT_FOUND: 'This ticket no longer exists.',
  ALERTS_NOT_CONFIGURED: 'Email alerts are not set up.',
  ALERT_FAILED: 'Resend refused the email. Check RESEND_API_KEY, TICKET_ALERT_FROM, and TICKET_ALERT_TO, then the function log.',
  OFFLINE: 'The ticket service could not be reached. Check your connection.',
};

const request = async <T,>(query: string, body?: object): Promise<T> => {
  let response: Response;
  try {
    response = await fetch(ENDPOINT + query, {
      ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
      credentials: 'same-origin',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new TicketAdminError('OFFLINE');
  }
  // A site without the function answers with its HTML page.
  const data = await response.json().catch(() => null) as ({ code?: string } & T) | null;
  if (!response.ok || !data) throw new TicketAdminError(data?.code ?? 'UNKNOWN');
  return data;
};

export const listTickets = (before?: string | null) => request<TicketPage>(before ? `?before=${before}` : '');
export const readTicket = (reference: string) => request<TicketDetail>(`?reference=${encodeURIComponent(reference)}`);
export const signIn = (secret: string) => request<unknown>('', { action: 'sign-in', secret });
export const signOut = () => request<unknown>('', { action: 'sign-out' });
export const setTicketStatus = (reference: string, status: TicketStatus) => request<unknown>('', { action: 'set-status', reference, status });
export const deleteTicket = (reference: string) => request<unknown>('', { action: 'delete', reference });
export const sendTestAlert = () => request<unknown>('', { action: 'test-alert' });
