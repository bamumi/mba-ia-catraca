import { randomUUID } from 'node:crypto';
import { canManageEvent } from './identity.mjs';

export class EventError extends Error {
  constructor(code) {
    super(code);
    this.name = 'EventError';
    this.code = code;
  }
}

export function initializeEventsSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY NOT NULL,
      owner_id TEXT NOT NULL REFERENCES accounts(id),
      name TEXT NOT NULL,
      starts_at TEXT NOT NULL,
      location TEXT NOT NULL,
      capacity INTEGER NOT NULL CHECK (capacity >= 1),
      price_cents INTEGER NOT NULL CHECK (price_cents >= 1),
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','cancelled'))
    ) STRICT;
    CREATE INDEX IF NOT EXISTS events_owner_idx ON events(owner_id, starts_at, id);
    CREATE INDEX IF NOT EXISTS events_public_idx ON events(status, starts_at, id);
  `);
}

export function withImmediateTransaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

const datePattern = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.[0-9]{1,3})?)?(?:Z|[+-][0-9]{2}:[0-9]{2})?$/;
function normalizeStart(value, now) {
  const match = typeof value === 'string' ? datePattern.exec(value) : null;
  if (!match || match[0] !== value) return null;
  const [, year, month, day, hour, min, sec] = match.map((x, i) => i === 0 ? x : Number(x));
  const parsed = Date.parse(/(?:Z|[+-][0-9]{2}:[0-9]{2})$/.test(value) ? value : value + 'Z');
  const leap = year % 400 === 0 || (year % 4 === 0 && year % 100 !== 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > days[month - 1] ||
      hour > 23 || min > 59 || (sec || 0) > 59 || !Number.isFinite(parsed) || parsed <= now) return null;
  const canonical = new Date(parsed).toISOString();
  return canonical.length === 24 ? canonical : null;
}

function validFields(input, now) {
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  const location = typeof input?.location === 'string' ? input.location.trim() : '';
  const startsAt = normalizeStart(input?.startsAt, now);
  const { capacity, priceCents } = input ?? {};
  if (!name || !location || !startsAt ||
      !Number.isSafeInteger(capacity) || capacity < 1 ||
      !Number.isSafeInteger(priceCents) || priceCents < 1) throw new EventError('invalid_event');
  return { name, startsAt, location, capacity, priceCents };
}

const ownedEvent = row => ({
  id: row.id, ownerId: row.owner_id, name: row.name, startsAt: row.starts_at,
  location: row.location, capacity: row.capacity, priceCents: row.price_cents, status: row.status,
});

export function createEventsService(db, { clock = Date.now, occupied = () => 0 } = {}) {
  initializeEventsSchema(db);
  const find = db.prepare('SELECT * FROM events WHERE id = ?');
  const ownerList = db.prepare('SELECT * FROM events WHERE owner_id = ? ORDER BY starts_at, id');
  const publicList = db.prepare("SELECT * FROM events WHERE status = 'published' ORDER BY starts_at, id");
  const insert = db.prepare(`
    INSERT INTO events (id, owner_id, name, starts_at, location, capacity, price_cents)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const update = db.prepare(`
    UPDATE events SET name = ?, starts_at = ?, location = ?, capacity = ?, price_cents = ? WHERE id = ?
  `);
  const publish = db.prepare("UPDATE events SET status = 'published' WHERE id = ?");
  function onlyOrganizer(account) {
    if (!canManageEvent(account, account?.id)) throw new EventError('forbidden');
  }
  function findOwned(account, id) {
    onlyOrganizer(account);
    const row = typeof id === 'string' ? find.get(id) : null;
    if (!row || !canManageEvent(account, row.owner_id)) throw new EventError('event_not_found');
    return row;
  }
  function publicEvent(row) {
    const { id, name, starts_at: startsAt, location, capacity, price_cents: priceCents } = row;
    return { id, name, startsAt, location, capacity, priceCents, availableSeats: capacity - occupied(id) };
  }
  return Object.freeze({
    create(account, input) {
      onlyOrganizer(account);
      const { name, startsAt, location, capacity, priceCents } = validFields(input, clock());
      const id = randomUUID();
      insert.run(id, account.id, name, startsAt, location, capacity, priceCents);
      return ownedEvent(find.get(id));
    },
    edit(account, id, patch) {
      return withImmediateTransaction(db, () => {
        const row = findOwned(account, id);
        if (row.status === 'cancelled') throw new EventError('event_not_available');
        const { name, startsAt, location, capacity, priceCents } = validFields({
          ...ownedEvent(row), ...patch,
        }, clock());
        if (capacity < occupied(id)) throw new EventError('capacity_below_occupancy');
        update.run(name, startsAt, location, capacity, priceCents, id);
        return ownedEvent(find.get(id));
      });
    },
    publish(account, id) {
      return withImmediateTransaction(db, () => {
        const row = findOwned(account, id);
        if (row.status !== 'draft') throw new EventError('invalid_transition');
        publish.run(id);
        return ownedEvent(find.get(id));
      });
    },
    getOwned: (account, id) => ownedEvent(findOwned(account, id)),
    listOwned(account) {
      onlyOrganizer(account);
      return ownerList.all(account.id).map(ownedEvent);
    },
    listPublic: () => publicList.all().map(publicEvent),
    getPublic(id) {
      const row = typeof id === 'string' ? find.get(id) : null;
      return row?.status === 'published' ? publicEvent(row) : null;
    },
  });
}
