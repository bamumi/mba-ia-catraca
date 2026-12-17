import { randomBytes, randomUUID } from 'node:crypto';
import { withImmediateTransaction } from './events.mjs';
import { isValidCardNumber, schedulePayment } from './gateway.mjs';
import { normalizeEmail } from './identity.mjs';

export class TicketError extends Error {
  constructor(code) {
    super(code);
    this.name = 'TicketError';
    this.code = code;
  }
}

export function initializeTicketsSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tickets (
      id TEXT PRIMARY KEY NOT NULL,
      event_id TEXT NOT NULL REFERENCES events(id),
      participant_id TEXT REFERENCES accounts(id),
      buyer_email TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      price_cents INTEGER NOT NULL CHECK (price_cents >= 1),
      status TEXT NOT NULL CHECK (status IN ('pending','confirmed','declined','cancelled','refunded')),
      checked_in INTEGER NOT NULL DEFAULT 0 CHECK (checked_in IN (0,1)),
      payment_due_at INTEGER NOT NULL,
      payment_decision TEXT NOT NULL CHECK (payment_decision IN ('approved','declined'))
    ) STRICT;
    CREATE INDEX IF NOT EXISTS tickets_event_status_idx ON tickets(event_id, status);
    CREATE INDEX IF NOT EXISTS tickets_due_idx ON tickets(payment_due_at) WHERE status = 'pending';
    CREATE INDEX IF NOT EXISTS tickets_participant_idx ON tickets(participant_id, id);
  `);
}

export function createTicketsService(db, { clock = Date.now, chooseDelay } = {}) {
  initializeTicketsSchema(db);
  const findEvent = db.prepare('SELECT id, status, capacity, price_cents FROM events WHERE id = ?');
  const countOccupied = db.prepare("SELECT count(*) AS count FROM tickets WHERE event_id = ? AND status IN ('pending','confirmed')");
  const codeExists = db.prepare('SELECT 1 FROM tickets WHERE code = ?');
  const insert = db.prepare(`
    INSERT INTO tickets (id, event_id, participant_id, buyer_email, code, price_cents, status, payment_due_at, payment_decision)
    VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
  `);
  const partnerTicket = db.prepare('SELECT id, code, event_id, status, checked_in FROM tickets WHERE id = ?');
  const participantTickets = db.prepare(`
    SELECT t.id, t.code, t.event_id, t.status, t.checked_in, e.name
    FROM tickets t JOIN events e ON t.event_id = e.id
    WHERE t.participant_id = ? ORDER BY e.starts_at, e.id, t.id
  `);
  const nextDue = db.prepare(`
    SELECT 1 FROM tickets WHERE status = 'pending' AND payment_due_at <= ?
      AND EXISTS (SELECT 1 FROM events WHERE id = tickets.event_id AND status = 'published') LIMIT 1
  `);
  const settle = db.prepare(`
    UPDATE tickets
    SET status = CASE payment_decision WHEN 'approved' THEN 'confirmed' ELSE 'declined' END
    WHERE status = 'pending' AND payment_due_at <= ?
      AND EXISTS (SELECT 1 FROM events WHERE id = tickets.event_id AND status = 'published')
  `);

  const occupied = eventId => countOccupied.get(eventId).count;
  const ticketView = row => ({
    ticketId: row.id, code: row.code, eventId: row.event_id,
    status: row.status, checkedIn: row.checked_in === 1,
  });

  function buy(eventId, participantId, buyerEmail, cardNumber) {
    if (!buyerEmail || !isValidCardNumber(cardNumber)) throw new TicketError('invalid_request');
    return withImmediateTransaction(db, () => {
      const event = typeof eventId === 'string' ? findEvent.get(eventId) : null;
      if (event?.status !== 'published') throw new TicketError('event_not_available');
      if (occupied(eventId) >= event.capacity) throw new TicketError('sold_out');
      const { decision, dueAt } = schedulePayment(cardNumber, { now: clock, chooseDelay });
      let code;
      do { code = randomBytes(6).toString('base64url'); } while (codeExists.get(code));
      const ticketId = randomUUID();
      insert.run(ticketId, eventId, participantId, buyerEmail, code, event.price_cents, dueAt, decision);
      return { ticketId, code, status: 'pending' };
    });
  }

  function requireParticipant(account) {
    if (account?.role !== 'participant' || typeof account.id !== 'string' || !account.id) {
      throw new TicketError('forbidden');
    }
  }

  function settleDue() {
    const now = clock();
    if (!nextDue.get(now)) return 0;
    return settle.run(now).changes;
  }

  return Object.freeze({
    occupied,
    purchasePartner(eventId, input) {
      return buy(eventId, null, normalizeEmail(input?.buyerEmail), input?.cardNumber);
    },
    purchaseParticipant(account, eventId, input) {
      requireParticipant(account);
      return buy(eventId, account.id, normalizeEmail(account.email), input?.cardNumber);
    },
    getPartner(ticketId) {
      const row = typeof ticketId === 'string' ? partnerTicket.get(ticketId) : null;
      return row ? ticketView(row) : null;
    },
    listParticipant(account) {
      requireParticipant(account);
      return participantTickets.all(account.id).map(row => ({ ...ticketView(row), eventName: row.name }));
    },
    settleDue,
    startWorker({ intervalMs = 25, onError = console.error } = {}) {
      if (!Number.isSafeInteger(intervalMs) || intervalMs <= 0) throw new TypeError('Invalid worker interval');
      function tick() {
        try { settleDue(); }
        catch (error) { onError(error); }
      }
      tick();
      const timer = setInterval(tick, intervalMs);
      timer.unref();
      return () => clearInterval(timer);
    },
  });
}
