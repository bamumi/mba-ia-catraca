import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';

export class IdentityError extends Error {
  constructor(code) {
    super(code);
    this.name = 'IdentityError';
    this.code = code;
  }
}

export const DEMO_ACCOUNTS = Object.freeze([
  Object.freeze({ id: 'demo-organizer-a', name: 'Organizador A', email: 'organizador.a@example.test', password: 'Catraca-demo-A!', role: 'organizer' }),
  Object.freeze({ id: 'demo-organizer-b', name: 'Organizador B', email: 'organizador.b@example.test', password: 'Catraca-demo-B!', role: 'organizer' }),
  Object.freeze({ id: 'demo-participant', name: 'Participante Demo', email: 'participante@example.test', password: 'Catraca-demo-P!', role: 'participant' }),
]);

const demoEmails = new Set(DEMO_ACCOUNTS.map(({ email }) => email));
const HASH_SIZE = 32;
const HASH_VERSION = 'scrypt-v1';
const HASH_OPTIONS = Object.freeze({ N: 16_384, r: 8, p: 1 });
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const PASSWORD_RE = /^scrypt-v1\$([a-f0-9]{32})\$([a-f0-9]{64})$/;

export function normalizeEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i.test(email)) return null;
  const [local, domain] = email.split('@');
  if (local.length > 64 || local.startsWith('.') || local.endsWith('.') || local.includes('..') ||
      domain.split('.').some(label => label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) return null;
  return email;
}

function validPassword(password) {
  return typeof password === 'string' && password.length > 0 && password.length <= 256;
}

export function hashPassword(password) {
  if (!validPassword(password)) throw new IdentityError('invalid_password');
  const salt = randomBytes(16);
  const digest = scryptSync(password, salt, HASH_SIZE, HASH_OPTIONS);
  return `${HASH_VERSION}$${salt.toString('hex')}$${digest.toString('hex')}`;
}

export function verifyPassword(password, encoded) {
  if (!validPassword(password) || typeof encoded !== 'string') return false;
  const parsed = PASSWORD_RE.exec(encoded);
  if (!parsed || parsed[0].length !== encoded.length) return false;
  const candidate = scryptSync(password, Buffer.from(parsed[1], 'hex'), HASH_SIZE, HASH_OPTIONS);
  return timingSafeEqual(candidate, Buffer.from(parsed[2], 'hex'));
}

// The fallback burns the same scrypt work for an unknown email. Its result is
// never used to authenticate an absent account.
const dummyHash = `${HASH_VERSION}$${'0'.repeat(32)}$${'0'.repeat(64)}`;
const digestToken = token => createHash('sha256').update(token).digest('hex');
const isToken = token => typeof token === 'string' && token.length === 43 && TOKEN_RE.test(token);
const publicAccount = ({ id, name, email, role }) => ({ id, name, email, role });

export function canManageEvent(account, ownerId) {
  return typeof ownerId === 'string' && ownerId.length > 0 &&
    account?.role === 'organizer' && account.id === ownerId;
}

export function createSqliteIdentityStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('organizer', 'participant'))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sessions (
      token_digest TEXT PRIMARY KEY NOT NULL,
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS identity_sessions_expiry_idx ON sessions(expires_at);
  `);
  const insert = db.prepare(`
    INSERT INTO accounts (id,name,email,password_hash,role)
    VALUES (?,?,?,?,?) ON CONFLICT(email) DO NOTHING
  `);
  const find = db.prepare(
    'SELECT id,name,email,password_hash AS passwordHash,role FROM accounts WHERE email = ?');
  const insertSession = db.prepare('INSERT INTO sessions (token_digest,account_id,expires_at) VALUES (?,?,?)');
  const getSession = db.prepare(`
    SELECT a.id,a.name,a.email,a.role
    FROM sessions s JOIN accounts a ON a.id=s.account_id
    WHERE s.token_digest=? AND s.expires_at>?
  `);
  const deleteSession = db.prepare('DELETE FROM sessions WHERE token_digest=?');
  const purgeExpired = db.prepare('DELETE FROM sessions WHERE expires_at<=?');
  return Object.freeze({
    findAccountByEmail: email => find.get(email) ?? null,
    insertAccount: ({ id, name, email, passwordHash, role }) =>
      insert.run(id, name, email, passwordHash, role).changes === 1,
    insertSession: ({ digest, accountId, expiresAt }) => {
      insertSession.run(digest, accountId, expiresAt);
    },
    resolveSession: (digest, now) => getSession.get(digest, now) ?? null,
    deleteSession: digest => { deleteSession.run(digest); },
    purgeExpired: now => { purgeExpired.run(now); },
  });
}

export function createIdentityService(store, { now = Date.now, ttlMs = 28_800_000 } = {}) {
  if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0) throw new TypeError('ttlMs must be a positive integer');
  return Object.freeze({
    registerParticipant(input) {
      const name = typeof input?.name === 'string' ? input.name.trim() : '';
      const email = normalizeEmail(input?.email);
      if (!email || !name || name.length > 120 || !validPassword(input?.password)) {
        throw new IdentityError('invalid_registration');
      }
      if (demoEmails.has(email)) throw new IdentityError('email_taken');
      const account = { id: randomUUID(), name, email, role: 'participant', passwordHash: hashPassword(input.password) };
      if (!store.insertAccount(account)) throw new IdentityError('email_taken');
      return publicAccount(account);
    },
    login(input) {
      const email = normalizeEmail(input?.email);
      if (!email || !validPassword(input?.password)) return null;
      const account = store.findAccountByEmail(email);
      const valid = verifyPassword(input.password, account?.passwordHash ?? dummyHash);
      if (!account || !valid) return null;
      const token = randomBytes(32).toString('base64url');
      const issuedAt = now();
      const expiresAt = issuedAt + ttlMs;
      store.purgeExpired(issuedAt);
      store.insertSession({ digest: digestToken(token), accountId: account.id, expiresAt });
      return { account: publicAccount(account), token, expiresAt };
    },
    resolveSession(token) {
      if (!isToken(token)) return null;
      const account = store.resolveSession(digestToken(token), now());
      return account ? publicAccount(account) : null;
    },
    logout(token) {
      if (isToken(token)) store.deleteSession(digestToken(token));
    },
    seedDemoAccounts() {
      return DEMO_ACCOUNTS.map(({ password, ...demo }) => {
        let existing = store.findAccountByEmail(demo.email);
        if (!existing) {
          store.insertAccount({ ...demo, passwordHash: hashPassword(password) });
          existing = store.findAccountByEmail(demo.email);
        }
        if (existing?.id !== demo.id || existing.role !== demo.role) throw new IdentityError('seed_conflict');
        return publicAccount(existing);
      });
    },
  });
}
