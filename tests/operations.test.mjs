import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createEventsService, initializeEventsSchema } from '../src/events.mjs';
import { createSqliteIdentityStore, createIdentityService } from '../src/identity.mjs';
import { createOperationsService } from '../src/operations.mjs';
import { createTicketsService } from '../src/tickets.mjs';

const start = Date.parse('2030-01-01T00:00:00Z');
const now = () => '2030-02-01T12:00:00Z';
const fast = '4000000000000001';
const slow = '4000000000000003';
const decline = '4000000000000002';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const [owner, other, participant] = createIdentityService(createSqliteIdentityStore(db)).seedDemoAccounts();
  initializeEventsSchema(db);
  let at = start;
  const tickets = createTicketsService(db, { clock: () => at, chooseDelay: min => min });
  const events = createEventsService(db, { clock: () => at, occupied: tickets.occupied });
  const ops = createOperationsService(db);
  const advance = (ms) => { at += ms; return tickets.settleDue(); };
  const create = (account = owner) => events.create(account, {name: 'Encontro', location: 'Local', startsAt: now(), priceCents: 10_000, capacity: 2});
  const published = (account = owner) => events.publish(account, create(account).id);
  const buy = (id, cardNumber = fast) => tickets.purchasePartner(id, {buyerEmail: 'parceiro@example.test', cardNumber});
  return {db, owner, other, participant, tickets, events, ops, advance, create, published, buy};
}

test('F05-A1: frases exatas e precedência de R10; check-in único', t => {
  const {owner, other, tickets, ops, advance, published, buy} = fixture(t);
  const first = published();
  const second = published(other);
  const good = buy(first.id);
  const pending = buy(first.id, slow);
  const foreign = buy(second.id);
  const check = code => ops.checkIn(owner, first.id, code).message;
  assert.equal(check('sem-codigo'), 'Ingresso inválido para este evento');
  assert.equal(check(foreign.code), 'Ingresso inválido para este evento');
  assert.equal(check(pending.code), 'Ingresso não confirmado');
  assert.equal(advance(2_000), 2);
  assert.equal(check(good.code), 'Entrada liberada');
  assert.deepEqual(tickets.getPartner(good.ticketId), {ticketId: good.ticketId, eventId: first.id, code: good.code, status: 'confirmed', checkedIn: true});
  assert.equal(check(good.code), 'Ingresso já utilizado');
  ops.cancel(owner, first.id);
  assert.equal(check(good.code), 'Evento cancelado');
  assert.equal(check(pending.code), 'Evento cancelado');
  assert.equal(check(foreign.code), 'Ingresso inválido para este evento');
  assert.equal(check(null), 'Ingresso inválido para este evento');
});

test('F05-A2: cancelar é terminal; trabalho pendente tardio não reativa ingresso', t => {
  const {owner, tickets, events, ops, advance, create, published, buy} = fixture(t);
  const draft = create();
  assert.throws(() => ops.cancel(owner, draft.id), {code:'invalid_transition'});
  const event = published();
  const paid = buy(event.id, fast);
  const pending = buy(event.id, slow);
  assert.equal(advance(2_000), 1);
  assert.equal(tickets.getPartner(paid.ticketId).status, 'confirmed');
  assert.equal(tickets.getPartner(pending.ticketId).status, 'pending');
  assert.deepEqual(ops.cancel(owner, event.id), {eventId:event.id,status:'cancelled',refunded:1,cancelled:1});
  assert.equal(tickets.getPartner(paid.ticketId).status, 'refunded');
  assert.equal(tickets.getPartner(pending.ticketId).status, 'cancelled');
  assert.equal(advance(40_000), 0);
  assert.equal(tickets.getPartner(pending.ticketId).status, 'cancelled');
  assert.equal(events.getPublic(event.id), null);
  assert.throws(() => buy(event.id), {code:'event_not_available'});
  assert.throws(() => events.edit(owner, event.id, {priceCents: 99}), {code:'event_not_available'});
  assert.throws(() => events.publish(owner, event.id), {code:'invalid_transition'});
  assert.throws(() => ops.cancel(owner, event.id), {code:'invalid_transition'});
  assert.deepEqual(ops.dashboard(owner,event.id), {confirmed:0,pending:0,checkedIn:0,availableSeats:0,revenueCents:0,refunded:1});
});

test('F05-A2: erro durante estorno faz rollback do evento e das transições', t => {
  const {db, owner, tickets, events, ops, advance, published, buy} = fixture(t);
  const event = published();
  const paid = buy(event.id, fast);
  const pending = buy(event.id, slow);
  advance(2_000);
  db.exec(`CREATE TRIGGER fail_cancellation BEFORE UPDATE OF status ON tickets
    WHEN new.status = 'cancelled' BEGIN SELECT raise(ABORT, 'Simulated cancellation failure'); END`);
  assert.throws(() => ops.cancel(owner, event.id), /Simulated cancellation failure/);
  assert.equal(events.getOwned(owner,event.id).status, 'published');
  assert.equal(tickets.getPartner(paid.ticketId).status, 'confirmed');
  assert.equal(tickets.getPartner(pending.ticketId).status, 'pending');
});

test('F05-A3: painel soma ambos os canais e usa preço pago, não o atual', t => {
  const {owner, participant, tickets, events, ops, advance, published, buy} = fixture(t);
  const event = published();
  const stats = () => ops.dashboard(owner, event.id);
  const first = tickets.purchaseParticipant(participant,event.id,{cardNumber:fast});
  const refused = buy(event.id,decline);
  assert.deepEqual(stats(), {confirmed:0,pending:2,checkedIn:0,availableSeats:0,revenueCents:0,refunded:0});
  advance(2_000);
  assert.equal(tickets.getPartner(refused.ticketId).status, 'declined');
  buy(event.id);
  advance(2_000);
  events.edit(owner,event.id,{capacity:3,priceCents:15_000});
  buy(event.id);
  advance(2_000);
  ops.checkIn(owner,event.id,first.code);
  assert.deepEqual(stats(), {confirmed:3,pending:0,checkedIn:1,availableSeats:0,revenueCents:35_000,refunded:0});
  assert.equal(ops.cancel(owner,event.id).refunded,3);
  assert.equal(tickets.getPartner(refused.ticketId).status, 'declined');
  assert.equal(tickets.getPartner(first.ticketId).checkedIn, true);
  assert.deepEqual(stats(), {confirmed:0,pending:0,checkedIn:0,availableSeats:0,revenueCents:0,refunded:3});
});

test('F05/X05: nenhum dado ou ação é liberado para terceiro ou papel impróprio', t => {
  const {owner, other, participant, tickets, events, ops, published, buy} = fixture(t);
  const event = published();
  const purchased = buy(event.id);
  for (const [account, code] of [[other,'event_not_found'],[participant,'forbidden'],[null,'forbidden']]) {
    assert.throws(() => ops.dashboard(account,event.id), {code});
    assert.throws(() => ops.checkIn(account,event.id,purchased.code), {code});
    assert.throws(() => ops.cancel(account,event.id), {code});
  }
  assert.equal(events.getOwned(owner,event.id).status,'published');
  assert.equal(tickets.getPartner(purchased.ticketId).checkedIn,false);
});
