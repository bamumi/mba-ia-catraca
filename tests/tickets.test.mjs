import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { once } from 'node:events';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { test } from 'node:test';
import { createEventsService } from '../src/events.mjs';
import { createIdentityService, createSqliteIdentityStore } from '../src/identity.mjs';
import { createTicketsService } from '../src/tickets.mjs';

const APPROVE = '4000000000000001';
const DECLINE = '4000000000000002';
const SLOW_APPROVE = '4000000000000003';
const PARTNER = 'buyer@example.test';
const START = Date.parse('2030-01-01T12:00:00Z');

function fixture(path = ':memory:') {
  const db = new DatabaseSync(path, { timeout: 6_000 });
  const identity = createIdentityService(createSqliteIdentityStore(db));
  const [owner, otherOwner, participant] = identity.seedDemoAccounts();
  let now = START;
  const clock = () => now;
  const events = createEventsService(db, { clock, occupied: id => tickets.occupied(id) });
  const tickets = createTicketsService(db, { clock, chooseDelay: min => min });
  function makeEvent(capacity, published = true) {
    const event = events.create(owner, {
      name: 'Catraca Fest', startsAt: '2030-06-01T18:00:00Z',
      location: 'Auditório', capacity, priceCents: 10_000,
    });
    return published ? events.publish(owner, event.id) : event;
  }
  return { db, identity, owner, otherOwner, participant, events, tickets, makeEvent,
    advance(ms) { now += ms; } };
}

if (!isMainThread && workerData?.f04) {
  const { path, barrier } = workerData;
  const signal = new Int32Array(barrier);
  const db = new DatabaseSync(path, { timeout: 6_000 });
  const svc = createTicketsService(db, { clock: () => START, chooseDelay: min => min });
  parentPort.on('message', ({ round, eventId }) => {
    parentPort.postMessage({ ready: true });
    while (Atomics.load(signal, 0) < round) Atomics.wait(signal, 0, round - 1);
    try {
      parentPort.postMessage({ result: 'accepted', ticket: svc.purchasePartner(eventId, { buyerEmail: PARTNER, cardNumber: SLOW_APPROVE }) });
    } catch (error) {
      parentPort.postMessage({ result: error.code ?? String(error) });
    }
  });
} else {
  test('F04-A1: ticket is pending, unique and isolated by account rather than email', t => {
    const f = fixture(); t.after(() => f.db.close());
    const e = f.makeEvent(3);
    const own = f.tickets.purchaseParticipant(f.participant, e.id, { cardNumber: APPROVE });
    const partner = f.tickets.purchasePartner(e.id, { buyerEmail: f.participant.email, cardNumber: APPROVE });
    assert.notEqual(own.code, partner.code);
    assert.equal(f.tickets.occupied(e.id), 2);
    assert.deepEqual(f.tickets.getPartner(own.ticketId), { ...own, eventId: e.id, checkedIn: false });
    assert.deepEqual(f.tickets.listParticipant(f.participant), [{ ...own, eventId: e.id, eventName: e.name, checkedIn: false }]);
    assert.throws(() => f.tickets.listParticipant(f.owner), { code: 'forbidden' });
    assert.equal(f.tickets.getPartner('absent'), null);
    const stored = f.db.prepare('SELECT * FROM tickets WHERE id=?').get(partner.ticketId);
    assert.equal(stored.participant_id, null);
    assert.equal(stored.payment_due_at, START + 2000);
    assert.equal(stored.payment_decision, 'approved');
    assert.ok(!JSON.stringify(stored).includes(APPROVE));
  });

  test('F04-A3: decline releases capacity only when due, approval settles once, price is captured', t => {
    const f = fixture(); t.after(() => f.db.close());
    const e = f.makeEvent(1);
    const buy = cardNumber => f.tickets.purchasePartner(e.id, { buyerEmail: PARTNER, cardNumber });
    const rejected = buy(DECLINE);
    assert.throws(() => buy(APPROVE), { code: 'sold_out' });
    assert.throws(() => f.events.edit(f.owner, e.id, { capacity: 0 }), { code: 'invalid_event' });
    f.advance(1999);
    assert.equal(f.tickets.settleDue(), 0);
    assert.equal(f.tickets.getPartner(rejected.ticketId).status, 'pending');
    f.advance(1);
    assert.equal(f.tickets.settleDue(), 1);
    assert.equal(f.tickets.settleDue(), 0);
    assert.equal(f.tickets.getPartner(rejected.ticketId).status, 'declined');
    assert.equal(f.events.getPublic(e.id).availableSeats, 1);
    f.events.edit(f.owner, e.id, { priceCents: 15_000, capacity: 2 });
    const confirmed = buy(APPROVE);
    const slow = buy(SLOW_APPROVE);
    assert.throws(() => f.events.edit(f.owner, e.id, { capacity: 1 }), { code: 'capacity_below_occupancy' });
    f.advance(2_000);
    assert.equal(f.tickets.settleDue(), 1);
    assert.equal(f.tickets.getPartner(confirmed.ticketId).status, 'confirmed');
    assert.equal(f.tickets.getPartner(slow.ticketId).status, 'pending');
    assert.equal(f.tickets.occupied(e.id), 2);
    const price = id => f.db.prepare('SELECT price_cents FROM tickets WHERE id=?').get(id).price_cents;
    assert.equal(price(rejected.ticketId), 10_000);
    assert.equal(price(confirmed.ticketId), 15_000);
  });

  test('F04-A3: validation precedes availability; unavailable event has no purchases', t => {
    const f = fixture(); t.after(() => f.db.close());
    const event = f.makeEvent(1, false);
    assert.throws(() => f.tickets.purchasePartner('absent', { buyerEmail: PARTNER, cardNumber: '123' }), { code: 'invalid_request' });
    assert.throws(() => f.tickets.purchasePartner('absent', { buyerEmail: 'not-mail', cardNumber: APPROVE }), { code: 'invalid_request' });
    assert.throws(() => f.tickets.purchasePartner(event.id, { buyerEmail: PARTNER, cardNumber: APPROVE }), { code: 'event_not_available' });
    f.events.publish(f.owner, event.id);
    const ticket = f.tickets.purchasePartner(event.id, { buyerEmail: PARTNER, cardNumber: SLOW_APPROVE });
    // Model the terminal status expected from F05; that operation is tested separately.
    f.db.exec("UPDATE events SET status='cancelled'; UPDATE tickets SET status='cancelled'");
    f.advance(45_000);
    assert.equal(f.tickets.settleDue(), 0);
    assert.equal(f.tickets.getPartner(ticket.ticketId).status, 'cancelled');
    assert.throws(() => f.tickets.purchasePartner(event.id, { buyerEmail: PARTNER, cardNumber: APPROVE }), { code: 'event_not_available' });
  });

  test('worker resumes already-due tickets from durable database on startup', t => {
    const dir = mkdtempSync(join(tmpdir(), 'catraca-f04-restart-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, 'tickets.sqlite');
    const f = fixture(path);
    const event = f.makeEvent(1);
    const ticket = f.tickets.purchasePartner(event.id, { buyerEmail: PARTNER, cardNumber: APPROVE });
    f.db.close();
    const reopened = new DatabaseSync(path); t.after(() => reopened.close());
    const tickets = createTicketsService(reopened, { clock: () => START + 2_000 });
    const stop = tickets.startWorker();
    t.after(stop);
    assert.equal(tickets.getPartner(ticket.ticketId).status, 'confirmed');
    assert.equal(tickets.settleDue(), 0);
  });

  test('F04-A2: two rounds, 30 concurrent SQLite connections for 5 seats', { timeout: 20_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'catraca-f04-race-'));
    const path = join(dir, 'tickets.sqlite');
    const f = fixture(path);
    const events = [f.makeEvent(5), f.makeEvent(5)];
    const barrier = new SharedArrayBuffer(4);
    const signal = new Int32Array(barrier);
    const threads = [];
    try {
      for (let i = 0; i < 30; i++) {
        threads.push(new Worker(new URL(import.meta.url), { workerData: { f04: true, path, barrier } }));
      }
      for (const [index, event] of events.entries()) {
        const round = index + 1;
        const readiness = threads.map(worker => once(worker, 'message'));
        threads.forEach(worker => worker.postMessage({ round, eventId: event.id }));
        assert.ok((await Promise.all(readiness)).every(([m]) => m.ready));
        const responses = threads.map(worker => once(worker, 'message'));
        Atomics.store(signal, 0, round);
        Atomics.notify(signal, 0);
        const results = (await Promise.all(responses)).map(([message]) => message);
        const accepted = results.filter(({ result }) => result === 'accepted');
        assert.equal(accepted.length, 5, JSON.stringify(results));
        assert.equal(results.filter(({ result }) => result === 'sold_out').length, 25);
        assert.equal(new Set(accepted.map(({ ticket }) => ticket.code)).size, 5);
        assert.equal(f.tickets.occupied(event.id), 5);
        assert.equal(f.events.getPublic(event.id).availableSeats, 0);
      }
    } finally {
      Atomics.store(signal, 0, 3);
      Atomics.notify(signal, 0);
      await Promise.all(threads.map(worker => worker.terminate()));
      f.db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
