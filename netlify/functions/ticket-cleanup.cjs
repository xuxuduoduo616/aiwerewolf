'use strict';

// Runs once a day (schedule in netlify.toml) and deletes tickets and
// screenshots past the retention period that Help states to players.

const { createDeadline } = require('./_shared/http.cjs');
const { TicketCleanupError, deleteExpiredTickets } = require('./_shared/tickets.cjs');

// Scheduled functions stop at 30 seconds.
const TIMEOUT_MS = 25_000;

// Counts and an enum code only: never a reference, a key or an error message.
const log = (write, outcome, fields) => write(JSON.stringify({ event: 'ticket_cleanup', outcome, ...fields }));

exports.default = async (req) => {
  const deadline = createDeadline(TIMEOUT_MS, req?.signal);
  try {
    const deleted = await deleteExpiredTickets({ deadlineMs: deadline.deadlineMs, signal: deadline.signal });
    log(console.log, 'complete', { deleted, failed: 0 });
    return new Response(null, { status: 204 });
  } catch (error) {
    // The next run starts again from what is left.
    const { deleted, failed, code } = error instanceof TicketCleanupError ? error : { deleted: 0, failed: 0, code: 'unexpected' };
    log(console.warn, 'incomplete', { deleted, failed, code });
    return new Response(null, { status: 500 });
  } finally {
    deadline.dispose();
  }
};
