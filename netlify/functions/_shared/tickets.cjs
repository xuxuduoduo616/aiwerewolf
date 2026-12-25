'use strict';

// Shared by the public ticket form, the owner's inbox, and the daily cleanup.
//
// Each ticket is one small record; its screenshot is a second record, so the
// inbox can list tickets without downloading every image. Both keys contain
// the reference, and the reference contains the UTC day, so a record's age is
// known from its key.

const { GuardStoreError, checkRateLimit, listPrivateKeyPages, deletePrivateRecord } = require('./guardStore.cjs');

const TICKET_STORE = 'aiwerewolf-tickets';
const TICKET_PREFIX = 'ticket:';
const SCREENSHOT_PREFIX = 'screenshot:';
/** Stated to players in HelpPanel. Change both together. */
const RETENTION_DAYS = 90;
const REFERENCE_PATTERN = /^AW-\d{8}-[A-HJKMNP-Z2-9]{6}$/;
const DAY_MS = 86_400_000;
const DELETE_BATCH = 20;
const ALERTS_PER_DAY = 30;
const ALERT_TIMEOUT_MS = 5_000;

const CATEGORY_LABELS = {
  'game-flow': 'Game flow or rules',
  'ai-behaviour': 'AI speech or behaviour',
  'role-action': 'Role, vote, or night action',
  account: 'Account',
  'mail-quota': 'Mail, quota, or fallback',
  performance: 'Loading or performance',
  'display-audio': 'Display or audio',
  'ai-output': 'AI output quality',
  suggestion: 'Suggestion',
  other: 'Other',
};

const ticketKey = reference => TICKET_PREFIX + reference;
const screenshotKey = reference => SCREENSHOT_PREFIX + reference;

const isExpired = (reference, now = Date.now()) => {
  const day = /^AW-(\d{4})(\d{2})(\d{2})-/.exec(reference);
  return Boolean(day) && Date.parse(`${day[1]}-${day[2]}-${day[3]}T00:00:00Z`) + (RETENTION_DAYS + 1) * DAY_MS <= now;
};

const deleteTicket = async (reference, access = {}) => {
  // Image first: if the second step fails, the ticket is still listed and can be deleted again.
  await deletePrivateRecord({ ...access, storeName: TICKET_STORE, key: screenshotKey(reference) });
  await deletePrivateRecord({ ...access, storeName: TICKET_STORE, key: ticketKey(reference) });
};

/** Some expired records are still there. `code` is an enum, so it is safe to log. */
class TicketCleanupError extends Error {
  constructor(code, deleted, failed) {
    super(`ticket cleanup incomplete (${code})`);
    this.name = 'TicketCleanupError';
    this.code = code;
    this.deleted = deleted;
    this.failed = failed;
  }
}

/**
 * Deletes every record past the retention period and resolves with the number
 * deleted. One record that cannot be deleted does not stop the rest; the
 * rejection comes at the end, with the first reason.
 */
const deleteExpiredTickets = async (access = {}, now = Date.now()) => {
  let deleted = 0;
  let failed = 0;
  let code = null;
  const note = (error, otherwise) => { code ??= error instanceof GuardStoreError ? error.code : otherwise; };
  const sweep = async (prefix) => {
    try {
      for await (const keys of listPrivateKeyPages({ ...access, storeName: TICKET_STORE, prefix })) {
        const expired = keys.filter(key => isExpired(key.slice(prefix.length), now));
        for (let start = 0; start < expired.length; start += DELETE_BATCH) {
          const outcomes = await Promise.allSettled(expired.slice(start, start + DELETE_BATCH).map(key =>
            deletePrivateRecord({ ...access, storeName: TICKET_STORE, key })));
          for (const { status, reason } of outcomes) {
            if (status === 'fulfilled') deleted += 1;
            else { failed += 1; note(reason, 'blobs-delete-error'); }
          }
          if (outcomes.some(({ reason }) => reason?.code === 'guard-deadline')) return;
        }
      }
    } catch (error) {
      note(error, 'blobs-list-error');
    }
  };
  await Promise.all([TICKET_PREFIX, SCREENSHOT_PREFIX].map(sweep));
  if (code) throw new TicketCleanupError(code, deleted, failed);
  return deleted;
};

const alertConfig = () => {
  const read = name => String(process.env[name] || '').trim();
  const config = { apiKey: read('RESEND_API_KEY'), to: read('TICKET_ALERT_TO'), from: read('TICKET_ALERT_FROM') };
  return config.apiKey && config.to && config.from ? config : null;
};

const sendAlertEmail = async ({ subject, text, idempotencyKey }) => {
  const config = alertConfig();
  if (!config) return false;
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: JSON.stringify({ from: config.from, to: [config.to], subject, text }),
    signal: AbortSignal.timeout(ALERT_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`alert email refused (${response.status})`);
  return true;
};

/**
 * Tells the owner that a ticket arrived. The email holds no player text or
 * address: those stay in the ticket store, where retention and deletion apply.
 * Never throws, because the ticket is already saved.
 */
const alertOwner = async (ticket, siteOrigin) => {
  try {
    if (!alertConfig()) return;
    // A flood of tickets must not become a flood of email.
    const daily = await checkRateLimit({
      scope: 'ticket-alert', identifier: 'site', limit: ALERTS_PER_DAY, windowMs: DAY_MS, onStoreError: 'fail-closed',
    });
    if (!daily.allowed) return;
    await sendAlertEmail({
      subject: `New ticket: ${CATEGORY_LABELS[ticket.category]} (${ticket.reference})`,
      text: [
        `Category: ${CATEGORY_LABELS[ticket.category]}`,
        `Screenshot: ${ticket.hasScreenshot ? 'yes' : 'no'}`,
        `Reply requested: ${ticket.email ? 'yes' : 'no'}`,
        '',
        `Read it: ${siteOrigin}/#/tickets/${ticket.reference}`,
        ...(daily.remaining === 0 ? ['', `This is the last alert for the next 24 hours (limit ${ALERTS_PER_DAY}). Check the inbox for more.`] : []),
      ].join('\n'),
      idempotencyKey: ticket.reference,
    });
  } catch (error) {
    console.warn(JSON.stringify({ event: 'ticket_alert_failed', message: String(error?.message || error).slice(0, 120) }));
  }
};

module.exports = {
  TICKET_STORE, TICKET_PREFIX, RETENTION_DAYS, REFERENCE_PATTERN, CATEGORY_LABELS,
  ticketKey, screenshotKey, isExpired, deleteTicket, TicketCleanupError, deleteExpiredTickets, alertConfig, sendAlertEmail, alertOwner,
};
