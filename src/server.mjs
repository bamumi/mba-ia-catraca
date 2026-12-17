import { createHash, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createSqliteIdentityStore, createIdentityService, IdentityError } from './identity.mjs';
import { createEventsService, EventError } from './events.mjs';
import { createTicketsService, TicketError } from './tickets.mjs';
import { createOperationsService, OperationError } from './operations.mjs';
import { authPage, catalog, layout, organizerEvent, organizerList, participantTickets } from './web.mjs';

const SESSION = 'catraca_session';
const MAX_BODY = 16384;
const cookie = (value, age) => `${SESSION}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}`;
const digest = value => createHash('sha256').update(value).digest();
const paths = {
  partnerPurchase: /^\/api\/partner\/events\/([^/]+)\/purchases$/,
  partnerTicket: /^\/api\/partner\/tickets\/([^/]+)$/,
  webPurchase: /^\/events\/([^/]+)\/purchase$/,
  manage: /^\/organizer\/events\/([^/]+)(?:\/(edit|publish|cancel|check-in))?$/,
};
class BadInput extends Error {}
const statusCode = { invalid_request: 422, event_not_available: 404, sold_out: 409 };
const webErr = {
  invalid_event: 'Informe dados válidos. A data deve estar no futuro.',
  invalid_registration: 'Informe nome, e-mail e senha válidos.',
  email_taken: 'Este e-mail não está disponível.',
  capacity_below_occupancy: 'A lotação não pode ser menor que o número de vagas ocupadas.',
  invalid_transition: 'Esta operação não está disponível no estado atual.',
  event_not_available: 'Evento indisponível.',
  event_not_found: 'Evento não encontrado.',
  invalid_request: 'Informe um cartão de teste válido.',
  sold_out: 'Ingressos esgotados',
  forbidden: 'Acesso não permitido.',
};
function respond(res, code, type, body, headers = {}) {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store',
    'x-content-type-options': 'nosniff', 'content-security-policy':
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'", ...headers });
  res.end(body);
}
const json = (res, code, value) => respond(res, code, 'application/json; charset=utf-8', JSON.stringify(value));
const html = (res, code, title, account, content = '', message) =>
  respond(res, code, 'text/html; charset=utf-8', layout(title, account, content, message));
const redirect = (res, location, headers) =>
  respond(res, 303, 'text/plain; charset=utf-8', '', { location, ...headers });
function sessionToken(req) {
  const value = String(req.headers.cookie ?? '').split(';').find(part => part.trimStart().startsWith(SESSION + '='));
  return value?.trim().slice(SESSION.length + 1);
}
async function readBody(req, type) {
  if (String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase() !== type) throw new BadInput();
  const chunks = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.byteLength;
    if (length > MAX_BODY) { req.resume(); throw new BadInput(); }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}
async function readJSON(req) {
  const raw = await readBody(req, 'application/json');
  let body;
  try { body = JSON.parse(raw); } catch { throw new BadInput(); }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new BadInput();
  return body;
}
const form = async req => new URLSearchParams(await readBody(req, 'application/x-www-form-urlencoded'));
function eventFields(fields) {
  const price = fields.get('price') ?? '';
  const cap = fields.get('capacity') ?? '';
  const match = /^(\d{1,13})(?:[.,](\d{1,2}))?$/.exec(price);
  const cents = match && match[0] === price ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : NaN;
  return { name: fields.get('name'), startsAt: fields.get('startsAt'), location: fields.get('location'),
    capacity: /^\d+$/.test(cap) && cap.trim() === cap ? Number(cap) : NaN, priceCents: cents };
}
const urlForEvent = id => '/organizer/events/' + encodeURIComponent(id);
function routePath(req) {
  if (typeof req.url !== 'string' || !req.url.startsWith('/') || req.url.startsWith('//')) throw new BadInput();
  const url = new URL(req.url, 'http://catraca.local');
  return url.pathname;
}

export function createCatraca({ dbPath = './var/catraca.sqlite', partnerKey = 'catraca-demo-partner-key' } = {}) {
  if (dbPath !== ':memory:') mkdirSync(dirname(resolve(dbPath)), { recursive: true });
  const db = new DatabaseSync(dbPath, { timeout: 5000 });
  const expectedKey = digest(partnerKey);
  try {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    const identity = createIdentityService(createSqliteIdentityStore(db));
    identity.seedDemoAccounts();
    let tickets;
    const events = createEventsService(db, { occupied: id => tickets.occupied(id) });
    tickets = createTicketsService(db);
    const operations = createOperationsService(db);
    const stopWorker = tickets.startWorker({ onError: () => console.error('Falha no processamento local do gateway.') });
    const server = createServer(async (req, res) => {
      let isPartner = false;
      let account = null;
      try {
        const path = routePath(req);
        isPartner = path.startsWith('/api/partner/');
        const method = req.method;
        if (isPartner) {
          const suppliedKey = req.headers['x-api-key'];
          if (typeof suppliedKey !== 'string' || !timingSafeEqual(digest(suppliedKey), expectedKey)) {
            return json(res, 401, { error: 'unauthorized' });
          }
          if (method === 'GET' && path === '/api/partner/events') {
            return json(res, 200, events.listPublic().map(({ id, name, startsAt, priceCents, availableSeats }) =>
              ({ id, name, startsAt, priceCents, availableSeats })));
          }
          const purchase = paths.partnerPurchase.exec(path);
          if (method === 'POST' && purchase) {
            const body = await readJSON(req);
            return json(res, 202, tickets.purchasePartner(purchase[1], body));
          }
          const ticket = paths.partnerTicket.exec(path);
          if (method === 'GET' && ticket) {
            const result = tickets.getPartner(ticket[1]);
            return result ? json(res, 200, result) : json(res, 404, { error: 'ticket_not_found' });
          }
          return json(res, 404, { error: 'not_found' });
        }
        if (method === 'GET' && path === '/health') return json(res, 200, { status: 'ok' });
        const token = sessionToken(req);
        account = identity.resolveSession(token);
        if (path === '/signup' || path === '/login') {
          const signup = path === '/signup';
          const title = signup ? 'Criar conta' : 'Entrar';
          if (method === 'GET') return html(res, 200, title, account, authPage(signup));
          if (method === 'POST') {
            const data = Object.fromEntries(await form(req));
            try {
              if (signup) identity.registerParticipant(data);
              const session = identity.login(data);
              if (!session) return html(res, 401, title, account, authPage(signup), 'E-mail ou senha inválidos.');
              if (token) identity.logout(token);
              return redirect(res, session.account.role === 'organizer' ? '/organizer/events' : '/',
                { 'set-cookie': cookie(session.token, Math.floor((session.expiresAt - Date.now()) / 1000)) });
            } catch (err) {
              if (!(err instanceof IdentityError)) throw err;
              return html(res, 422, title, account, authPage(signup), webErr[err.code]);
            }
          }
        }
        if (method === 'POST' && path === '/logout') {
          identity.logout(token);
          return redirect(res, '/', { 'set-cookie': cookie('', 0) });
        }
        if (method === 'GET' && path === '/') return html(res, 200, 'Vitrine de eventos', account, catalog(events.listPublic(), account));
        const webPurchase = paths.webPurchase.exec(path);
        if (method === 'POST' && webPurchase) {
          const fields = await form(req);
          try {
            tickets.purchaseParticipant(account, webPurchase[1], { cardNumber: fields.get('cardNumber') });
            return redirect(res, '/my-tickets');
          } catch (err) {
            if (!(err instanceof TicketError) || err.code === 'forbidden') throw err;
            return html(res, statusCode[err.code] ?? 422, 'Vitrine de eventos', account, catalog(events.listPublic(), account), webErr[err.code]);
          }
        }
        if (method === 'GET' && path === '/my-tickets') {
          return html(res, 200, 'Meus ingressos', account, participantTickets(tickets.listParticipant(account)));
        }
        if (path === '/organizer/events') {
          if (method === 'GET') return html(res, 200, 'Meus eventos', account, organizerList(events.listOwned(account)));
          if (method === 'POST') {
            if (account?.role !== 'organizer') throw new EventError('forbidden');
            const fields = await form(req);
            try { return redirect(res, urlForEvent(events.create(account, eventFields(fields)).id)); }
            catch (err) {
              if (!(err instanceof EventError) || err.code !== 'invalid_event') throw err;
              return html(res, 422, 'Meus eventos', account, organizerList(events.listOwned(account)), webErr.invalid_event);
            }
          }
        }
        const manage = paths.manage.exec(path);
        if (manage) {
          const [, id, op] = manage;
          function managementPage(code, message) {
            const event = events.getOwned(account, id);
            return html(res, code, event.name, account, organizerEvent(event, operations.dashboard(account, id)), message);
          }
          events.getOwned(account, id);
          if (method === 'GET' && !op) return managementPage(200);
          if (method === 'POST' && op) {
            try {
              if (op === 'edit') events.edit(account, id, eventFields(await form(req)));
              if (op === 'publish') events.publish(account, id);
              if (op === 'cancel') operations.cancel(account, id);
              if (op === 'check-in') {
                const fields = await form(req);
                return managementPage(200, operations.checkIn(account, id, fields.get('code')).message);
              }
              return redirect(res, urlForEvent(id));
            } catch (err) {
              if (!(err instanceof EventError || err instanceof OperationError) || !webErr[err.code]) throw err;
              return managementPage(err.code === 'invalid_event' ? 422 : 409, webErr[err.code]);
            }
          }
        }
        return html(res, 404, 'Página não encontrada', account);
      } catch (err) {
        if (res.headersSent || res.destroyed) return;
        req.resume();
        if (isPartner) {
          if (err instanceof BadInput) return json(res, 422, { error: 'invalid_request' });
          if (err instanceof TicketError && statusCode[err.code]) return json(res, statusCode[err.code], { error: err.code });
        }
        if (err instanceof BadInput) return html(res, 422, 'Dados inválidos', account);
        if ((err instanceof EventError || err instanceof OperationError || err instanceof TicketError) &&
          (err.code === 'forbidden' || err.code === 'event_not_found')) {
          return html(res, err.code === 'forbidden' ? 403 : 404, webErr[err.code], account);
        }
        console.error('Falha interna ao atender uma requisição.');
        return isPartner ? json(res, 500, { error: 'internal_error' }) : html(res, 500, 'Falha interna', account);
      }
    });
    let closed = false;
    server.once('close', () => {
      if (closed) return;
      closed = true;
      stopWorker();
      db.close();
    });
    return server;
  } catch (err) {
    db.close();
    throw err;
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT ?? 3000);
  const server = createCatraca({ dbPath: process.env.CATRACA_DB, partnerKey: process.env.CATRACA_PARTNER_KEY });
  server.listen(port, host, () => console.log(`Catraca ouvindo em ${host}:${server.address().port}`));
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => {
    server.close();
    server.closeIdleConnections();
    const timer = setTimeout(() => server.closeAllConnections(), 5000);
    timer.unref();
  });
}
