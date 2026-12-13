'use strict';

// Runs once a day (schedule in netlify.toml) and deletes tickets and
// screenshots past the retention period that Help states to players.

const { deleteExpiredTickets } = require('./_shared/tickets.cjs');

const DEADLINE_MS = 25_000;

exports.default = async () => {
  const deleted = await deleteExpiredTickets({ deadlineMs: Date.now() + DEADLINE_MS });
  console.log(JSON.stringify({ event: 'ticket_cleanup', deleted }));
  return new Response(null, { status: 204 });
};
