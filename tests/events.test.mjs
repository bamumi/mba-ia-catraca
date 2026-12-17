import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createSqliteIdentityStore, createIdentityService } from '../src/identity.mjs';
import { createEventsService, EventError } from '../src/events.mjs';

function setup(t, withOccupied) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const [a, b, person] = createIdentityService(createSqliteIdentityStore(db)).seedDemoAccounts();
  const events = createEventsService(db, { clock: () => Date.parse('2027-01-01T00:00:00Z'), occupied: withOccupied?.(db) });
  const input = { name: 'Jazz', startsAt: '2027-02-01T21:00:00-03:00', location: 'Porão', capacity: 5, priceCents: 10000 };
  return { db, a, b, person, events, input };
}
const fails = (fn, code) => assert.throws(fn, err => err instanceof EventError && err.code === code);

test('F03-A1: required fields and future date validated on create and edit', t => {
  const { a, events, input } = setup(t);
  fails(() => events.create(a), 'invalid_event');
  for (const patch of [
    {name:'  '}, {location:''}, {startsAt:'2026-12-31T21:00:00-03:00'},
    {startsAt:'2027-02-29T10:00Z'}, {startsAt:'2027-02-01T24:00Z'}, {startsAt:'2027-05'},
    {capacity:0}, {capacity:1.5}, {capacity:'1'}, {priceCents:0}, {priceCents:1.1},
  ]) fails(() => events.create(a, {...input,...patch}), 'invalid_event');
  const draft = events.create(a, input);
  assert.equal(draft.startsAt, '2027-02-02T00:00:00.000Z');
  fails(() => events.edit(a,draft.id,{startsAt:'2026-12-31T23:59:00Z'}), 'invalid_event');
  assert.equal(events.edit(a,draft.id,{startsAt:'2027-02-03T14:30'}).startsAt, '2027-02-03T14:30:00.000Z');
});

test('F03-A2: drafts hidden and public views strip owner data', t => {
  const { a, events, input } = setup(t);
  const e = events.create(a,{...input,ownerId:'not-this-owner',status:'published'});
  assert.equal(e.status,'draft'); assert.equal(e.ownerId,a.id);
  assert.deepEqual(events.listPublic(),[]);
  assert.equal(events.getPublic(e.id),null);
  assert.equal(events.publish(a,e.id).status,'published');
  assert.deepEqual(events.getPublic(e.id),{id:e.id,name:e.name,startsAt:e.startsAt,location:e.location,capacity:5,priceCents:10000,availableSeats:5});
  fails(() => events.publish(a,e.id),'invalid_transition');
});

test('F03-A2/X01: participant and guest rejected; another organizer gets not found', t => {
  const { a, b, person, events, input } = setup(t);
  const e = events.create(a,input);
  assert.equal(events.listOwned(a).length,1);
  assert.deepEqual(events.listOwned(b),[]);
  for (const id of [e.id, 'missing']) {
    fails(() => events.getOwned(b,id),'event_not_found');
    fails(() => events.edit(b,id,{name:'No'}),'event_not_found');
    fails(() => events.publish(b,id),'event_not_found');
  }
  for (const account of [person,null]) {
    fails(() => events.getOwned(account,e.id),'forbidden');
    fails(() => events.create(account,input),'forbidden');
    fails(() => events.listOwned(account),'forbidden');
  }
});

test('F03-A3: edit uses transactional occupancy and rolls back failed edits', t => {
  let occupied = 2;
  let observedTransaction = false;
  const { a, events, input } = setup(t, db => () => {
    observedTransaction = db.isTransaction;
    return occupied;
  });
  const e = events.create(a,input);
  events.publish(a,e.id);
  fails(() => events.edit(a,e.id,{capacity:1,priceCents:15000}),'capacity_below_occupancy');
  assert.equal(observedTransaction,true);
  assert.equal(events.getOwned(a,e.id).priceCents,10000);
  const edited = events.edit(a,e.id,{capacity:3,priceCents:15000});
  assert.equal(edited.priceCents,15000);
  assert.equal(events.getPublic(e.id).availableSeats,1);
  occupied = 3;
  assert.equal(events.getPublic(e.id).availableSeats,0);
});

test('cancelled events remain visible to owner but terminal and hidden to public', t => {
  const { a, db, events, input } = setup(t);
  const e = events.create(a,input);
  events.publish(a,e.id);
  db.prepare("UPDATE events SET status = 'cancelled' WHERE id = ?").run(e.id);
  assert.equal(events.getPublic(e.id),null);
  assert.deepEqual(events.listPublic(),[]);
  assert.equal(events.getOwned(a,e.id).status,'cancelled');
  fails(() => events.edit(a,e.id,{name:'Try'}),'event_not_available');
  fails(() => events.publish(a,e.id),'invalid_transition');
});
