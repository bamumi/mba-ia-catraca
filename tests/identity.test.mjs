import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {
  DEMO_ACCOUNTS, canManageEvent, createIdentityService, createSqliteIdentityStore, hashPassword,
  normalizeEmail, verifyPassword,
} from '../src/identity.mjs';

function withMemory(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return { db, service: createIdentityService(createSqliteIdentityStore(db)) };
}

test('F01-C1: cadastro normaliza, protege papel e rejeita duplicidade', t => {
  const { service } = withMemory(t);
  const account = service.registerParticipant({
    name: '  Joana  ', email: '  Joana@Example.test ', password: 'demo-joana',
    role: 'organizer', id: 'injected',
  });
  assert.equal(account.name, 'Joana');
  assert.equal(account.email, 'joana@example.test');
  assert.equal(account.role, 'participant');
  assert.notEqual(account.id, 'injected');
  assert.deepEqual(Object.keys(account).sort(), ['email', 'id', 'name', 'role']);
  assert.throws(() => service.registerParticipant({
    name: 'Outra', email: 'JOANA@example.test', password: 'demo-joana',
  }), { code: 'email_taken' });
  assert.throws(() => service.registerParticipant({
    name: 'Outro', email: DEMO_ACCOUNTS[0].email, password: 'demo-joana',
  }), { code: 'email_taken' });
  for (const invalid of [null, 'bad', 't@x..test', 't@-example.test', '.t@example.test', 't..p@example.test', 't t@example.test']) {
    assert.equal(normalizeEmail(invalid), null);
    assert.throws(() => service.registerParticipant({ name: 'T', email: invalid, password: 'demo-pass' }),
      { code: 'invalid_registration' });
  }
  assert.throws(() => service.registerParticipant({ name: ' ', email: 'p@example.test', password: 'demo-pass' }),
    { code: 'invalid_registration' });
});

test('F01-C2: scrypt salta hashes e login não devolve segredos', t => {
  const { db, service } = withMemory(t);
  const password = 'evidencia-demo-123';
  const first = hashPassword(password);
  const second = hashPassword(password);
  assert.notEqual(first, second);
  assert.match(first, /^scrypt-v1\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
  assert.equal(verifyPassword(password, first), true);
  assert.equal(verifyPassword('errada', second), false);
  assert.equal(verifyPassword(password, first + '\n'), false);
  assert.equal(verifyPassword(password, 'scrypt-v1$zzz$aaa'), false);
  const account = service.registerParticipant({ name: 'Pessoa', email: 'p@example.test', password });
  assert.notEqual(db.prepare('SELECT password_hash FROM accounts').get().password_hash, password);
  assert.equal(service.login({ email: 'outro@example.test', password }), null);
  assert.equal(service.login({ email: account.email, password: 'errada' }), null);
  const session = service.login({ email: ' P@EXAMPLE.test ', password });
  assert.deepEqual(session.account, account);
  assert.deepEqual(Object.keys(session).sort(), ['account', 'expiresAt', 'token']);
});

test('F01-C3: seed repetível com três papéis esperados e sem sobrescrever', t => {
  const { db, service } = withMemory(t);
  const first = service.seedDemoAccounts();
  const hashes = db.prepare('SELECT id,password_hash FROM accounts ORDER BY id').all();
  assert.deepEqual(service.seedDemoAccounts(), first);
  assert.deepEqual(db.prepare('SELECT id,password_hash FROM accounts ORDER BY id').all(), hashes);
  assert.deepEqual(first.map(a => a.role), ['organizer', 'organizer', 'participant']);
  assert.equal(new Set(first.map(a => a.id)).size, 3);
  for (const demo of DEMO_ACCOUNTS) assert.equal(service.login(demo).account.id, demo.id);
});

test('F01-C3: seed detecta colisão de papel/identidade sem tomar a conta', t => {
  const { db, service } = withMemory(t);
  const bad = DEMO_ACCOUNTS[0];
  const hash = hashPassword('local');
  db.prepare('INSERT INTO accounts VALUES (?, ?, ?, ?, ?)').run('preexistente', 'Outra pessoa', bad.email, hash, 'participant');
  assert.throws(() => service.seedDemoAccounts(), { code: 'seed_conflict' });
  assert.equal(db.prepare('SELECT password_hash FROM accounts').get().password_hash, hash);
  assert.equal(db.prepare('SELECT role FROM accounts').get().role, 'participant');
});

test('F01-C4: sessões usam digest, persistem, expiram e logout não revoga outras', t => {
  const dir = mkdtempSync(join(tmpdir(), 'catraca-identity-'));
  let db = new DatabaseSync(join(dir, 'demo.sqlite'));
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  let timestamp = 100;
  const config = { now: () => timestamp, ttlMs: 20 };
  let service = createIdentityService(createSqliteIdentityStore(db), config);
  const input = { name: 'Demo', email: 'd@example.test', password: 'demo' };
  const account = service.registerParticipant(input);
  const first = service.login(input);
  const second = service.login(input);
  assert.notEqual(first.token, second.token);
  assert.match(first.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(first.expiresAt, 120);
  const digests = db.prepare('SELECT token_digest FROM sessions').all().map(row => row.token_digest);
  assert.equal(digests.includes(first.token), false);
  assert.equal(digests.includes(createHash('sha256').update(first.token).digest('hex')), true);
  assert.deepEqual(service.resolveSession(first.token), account);
  assert.equal(service.resolveSession(first.token + '\n'), null);
  db.close();
  db = new DatabaseSync(join(dir, 'demo.sqlite'));
  service = createIdentityService(createSqliteIdentityStore(db), config);
  assert.deepEqual(service.resolveSession(first.token), account);
  assert.deepEqual(service.resolveSession(second.token), account);
  service.logout(first.token);
  service.logout(first.token);
  service.logout('garbage');
  assert.equal(service.resolveSession(first.token), null);
  timestamp = 119;
  assert.deepEqual(service.resolveSession(second.token), account);
  timestamp = 120;
  assert.equal(service.resolveSession(second.token), null);
  const third = service.login(input);
  assert.equal(db.prepare('SELECT count(*) AS n FROM sessions').get().n, 1);
  assert.deepEqual(service.resolveSession(third.token), account);
});

test('F01-C5: gestão só para organizador titular', () => {
  const [a, b, p] = DEMO_ACCOUNTS;
  assert.equal(canManageEvent(a, a.id), true);
  assert.equal(canManageEvent(b, a.id), false);
  assert.equal(canManageEvent(p, p.id), false);
  assert.equal(canManageEvent(null, a.id), false);
  assert.equal(canManageEvent({ role: 'organizer' }, undefined), false);
});
