import { withImmediateTransaction } from './events.mjs';
import { canManageEvent } from './identity.mjs';

export class OperationError extends Error {
  constructor(code) {
    super(code);
    this.name = 'OperationError';
    this.code = code;
  }
}

export function createOperationsService(db) {
  const owned = db.prepare('SELECT status FROM events WHERE id = ? AND owner_id = ?');
  const ticket = db.prepare('SELECT id,event_id,status,checked_in FROM tickets WHERE code = ?');
  const admit = db.prepare('UPDATE tickets SET checked_in = 1 WHERE id = ? AND checked_in = 0');
  const cancelEvent = db.prepare("UPDATE events SET status = 'cancelled' WHERE id = ?");
  const refundTickets = db.prepare("UPDATE tickets SET status = 'refunded' WHERE event_id = ? AND status = 'confirmed'");
  const cancelTickets = db.prepare("UPDATE tickets SET status = 'cancelled' WHERE event_id = ? AND status = 'pending'");
  const totals = db.prepare(`
    SELECT
      COUNT(CASE WHEN t.status = 'confirmed' THEN 1 END) AS confirmed,
      COUNT(CASE WHEN t.status = 'pending' THEN 1 END) AS pending,
      COUNT(CASE WHEN t.status = 'confirmed' AND t.checked_in = 1 THEN 1 END) AS checkedIn,
      CASE WHEN e.status = 'cancelled' THEN 0 ELSE e.capacity -
        COUNT(CASE WHEN t.status IN ('pending','confirmed') THEN 1 END) END AS availableSeats,
      COALESCE(SUM(CASE WHEN t.status = 'confirmed' THEN t.price_cents END),0) AS revenueCents,
      COUNT(CASE WHEN t.status = 'refunded' THEN 1 END) AS refunded
    FROM events e LEFT JOIN tickets t ON t.event_id = e.id
    WHERE e.id = ? AND e.owner_id = ?
    GROUP BY e.id
  `);

  function ownerArgs(account, eventId) {
    if (!canManageEvent(account, account?.id)) throw new OperationError('forbidden');
    if (typeof eventId !== 'string') throw new OperationError('event_not_found');
    return [eventId, account.id];
  }

  function getOwnedEvent(account, eventId) {
    const event = owned.get(...ownerArgs(account, eventId));
    if (!event) throw new OperationError('event_not_found');
    return event;
  }

  return Object.freeze({
    checkIn(account, eventId, code) {
      return withImmediateTransaction(db, () => {
        const event = getOwnedEvent(account, eventId);
        const found = typeof code === 'string' ? ticket.get(code.trim()) : null;
        if (!found || found.event_id !== eventId) return { message: 'Ingresso inválido para este evento' };
        if (event.status === 'cancelled') return { message: 'Evento cancelado' };
        if (found.status !== 'confirmed') return { message: 'Ingresso não confirmado' };
        if (found.checked_in || admit.run(found.id).changes !== 1) return { message: 'Ingresso já utilizado' };
        return { message: 'Entrada liberada' };
      });
    },

    cancel(account, eventId) {
      return withImmediateTransaction(db, () => {
        const event = getOwnedEvent(account, eventId);
        if (event.status !== 'published') throw new OperationError('invalid_transition');
        cancelEvent.run(eventId);
        const refunded = refundTickets.run(eventId).changes;
        const cancelled = cancelTickets.run(eventId).changes;
        return { eventId, status: 'cancelled', refunded, cancelled };
      });
    },

    dashboard(account, eventId) {
      const row = totals.get(...ownerArgs(account, eventId));
      if (!row) throw new OperationError('event_not_found');
      return { ...row };
    },
  });
}
