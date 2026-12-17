// Verificação HTTP local da fase 311. Use apenas o ambiente de demonstração.
// Exemplo: node scripts/verify-flow.mjs http://127.0.0.1:3000
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const origin = new URL(process.argv[2] ?? 'http://127.0.0.1:3000');
assert(['http:', 'https:'].includes(origin.protocol) &&
  ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname) &&
  !origin.username && !origin.password && origin.pathname === '/' &&
  !origin.search && !origin.hash, 'Use somente a origem local do Catraca');
const key = 'catraca-demo-partner-key';
const stamp = randomUUID().slice(0, 8);
const email = (kind) => `gate-${stamp}-${kind}@example.test`;
const fastApprove = '4000000000000001';
const fastDecline = '4000000000000002';
const slowApprove = '4000000000000003';
const slowDecline = '4000000000000004';
const future = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 16);
const own = (id) => `/organizer/events/${encodeURIComponent(id)}`;
const apiPurchase = (id) => `/api/partner/events/${encodeURIComponent(id)}/purchases`;
const apiTicket = (id) => `/api/partner/tickets/${encodeURIComponent(id)}`;

async function request(path, { cookie, form, json, partnerKey, method, rawJson } = {}) {
  const url = new URL(path, origin);
  assert.equal(url.origin, origin.origin, 'A verificação não segue para outro servidor');
  const headers = {};
  let body;
  if (cookie) headers.cookie = cookie;
  if (partnerKey !== undefined) headers['X-Api-Key'] = partnerKey;
  if (form) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(form);
  } else if (json !== undefined || rawJson !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = rawJson ?? JSON.stringify(json);
  }
  const response = await fetch(url, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers,
    body,
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  });
  const text = await response.text();
  return { response, status: response.status, text, json() {
    assert.match(response.headers.get('content-type') ?? '', /^application\/json\b/i, `Content-Type de ${path}`);
    return JSON.parse(text);
  } };
}
const api = (path, options = {}) => request(path, { ...options, partnerKey: key });
function status(result, expected, name) {
  assert.equal(result.status, expected, name);
  return result;
}
function error(result, expected, code) {
  assert.deepEqual(status(result, expected, code).json(), { error: code }, code);
}
function redirected(result, name) {
  assert([302, 303].includes(result.status), `${name}: esperava redirect, veio ${result.status}`);
  const loc = result.response.headers.get('location');
  assert(loc, `${name}: redirect sem Location`);
  const url = new URL(loc, origin);
  assert.equal(url.origin, origin.origin, `${name}: redirect não local`);
  return url;
}
function session(result, name) {
  redirected(result, name);
  const cookies = result.response.headers.getSetCookie();
  const cookie = cookies.find((value) => /;\s*HttpOnly\b/i.test(value));
  assert(cookie && /;\s*SameSite=(Strict|Lax)\b/i.test(cookie), `${name}: cookie HttpOnly/SameSite ausente`);
  return cookie.split(';')[0];
}
async function page(path, cookie) {
  return status(await request(path, { cookie }), 200, `GET ${path}`).text;
}
async function formPage(path, cookie, form) {
  const result = await request(path, { cookie, form });
  if ([302, 303].includes(result.status)) return page(redirected(result, path).href, cookie);
  assert(result.status >= 200 && result.status < 500, `POST ${path}: ${result.status}`);
  return result.text;
}
async function login(emailValue, password) {
  return session(await request('/login', { form: { email: emailValue, password } }), 'login');
}
async function events() {
  const data = status(await api('/api/partner/events'), 200, 'eventos parceiros').json();
  assert(Array.isArray(data));
  return data;
}
async function listing(id) {
  return (await events()).find((event) => event.id === id);
}
function fields(label, capacity, price, startsAt = future) {
  return { name: `Catraca ${stamp} ${label}`, startsAt, location: 'Auditório de demonstração', capacity, price };
}
async function create(cookie, event) {
  const url = redirected(await request('/organizer/events', { cookie, form: event }), 'criar rascunho');
  const match = /^\/organizer\/events\/([^/]+)$/.exec(url.pathname);
  assert(match, 'Criação não direcionou ao evento');
  return decodeURIComponent(match[1]);
}
async function publish(cookie, id, event, availableSeats, priceCents) {
  redirected(await request(`${own(id)}/publish`, { cookie, form: {} }), 'publicar');
  const entry = await listing(id);
  assert(entry, 'Evento publicado ausente na API');
  assert.deepEqual(Object.keys(entry).sort(), ['availableSeats', 'id', 'name', 'priceCents', 'startsAt'].sort());
  assert.equal(entry.name, event.name);
  assert.equal(entry.availableSeats, availableSeats);
  assert.equal(entry.priceCents, priceCents);
  assert(Number.isFinite(Date.parse(entry.startsAt)));
}
async function purchase(eventId, cardNumber, buyerEmail) {
  return api(apiPurchase(eventId), { json: { buyerEmail, cardNumber } });
}
function pending(result) {
  const t = status(result, 202, 'compra parceira').json();
  assert.deepEqual(Object.keys(t).sort(), ['ticketId', 'code', 'status'].sort());
  assert.equal(t.status, 'pending');
  assert.equal(typeof t.ticketId, 'string');
  assert.equal(typeof t.code, 'string');
  assert(t.ticketId && t.code);
  return t;
}
async function ticket(t, eventId) {
  const value = status(await api(apiTicket(t.ticketId)), 200, 'consulta parceiro').json();
  assert.deepEqual(Object.keys(value).sort(), ['ticketId', 'code', 'eventId', 'status', 'checkedIn'].sort());
  assert.equal(value.ticketId, t.ticketId);
  assert.equal(value.code, t.code);
  assert.equal(value.eventId, eventId);
  assert.equal(typeof value.checkedIn, 'boolean');
  return value;
}
async function eventually(deadline, title, read, passes) {
  let last;
  do {
    last = await read();
    if (Date.now() <= deadline && passes(last)) return last;
    if (Date.now() >= deadline) break;
    await sleep(100);
  } while (true);
  assert.fail(`${title}: não atingido no prazo (último: ${JSON.stringify(last)})`);
}
function absent(html, phrase, name) { assert(!html.includes(phrase), name); }
function present(html, phrase, name) { assert(html.includes(phrase), name); }
function attribute(html, name) {
  return [...html.matchAll(new RegExp(`\\b${name}=["']([^"']+)["']`, 'g'))].map((m) => m[1]);
}
function numericStat(html, keyName) {
  for (const [tag] of html.matchAll(/<[^>]+\bdata-stat=(["'])[^"']+\1[^>]*>/g)) {
    if (attribute(tag, 'data-stat')[0] !== keyName) continue;
    const value = attribute(tag, 'data-value')[0];
    assert(value && /^\d+$/.test(value), `data-value numérico ausente no indicador ${keyName}`);
    return Number(value);
  }
  assert.fail(`Indicador data-stat="${keyName}" ausente`);
}
function dashboard(html, expected) {
  for (const [name, value] of Object.entries(expected)) assert.equal(numericStat(html, name), value, `painel ${name}`);
}
const checks = [];
function passed(label) {
  checks.push(label);
  console.log(`OK ${String(checks.length).padStart(2, '0')} — ${label}`);
}

async function main() {
  status(await request('/health'), 200, 'health');
  const a = await login('organizador.a@example.test', 'Catraca-demo-A!');
  const b = await login('organizador.b@example.test', 'Catraca-demo-B!');
  const seedP = await login('participante@example.test', 'Catraca-demo-P!');
  const buyer = email('participante');
  const participant = session(await request('/signup', { form: { name: 'Catraca Avaliação', email: buyer, password: 'Catraca-gate-123!' } }), 'cadastro');
  passed('Ambiente, seed, login e cadastro de participante');

  const e1 = fields('E1', 2, '100.00');
  const e1Id = await create(a, e1);
  absent(await page('/'), e1.name, 'Rascunho vazou na vitrine');
  assert.equal(await listing(e1Id), undefined, 'Rascunho vazou na API');
  const tooOld = fields('passado', 2, '100.00', new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 16));
  const pastCreate = await request('/organizer/events', { cookie: a, form: tooOld });
  assert(![302, 303].includes(pastCreate.status) ||
    !/^\/organizer\/events\/[^/]+$/.test(redirected(pastCreate, 'criação inválida').pathname), 'Criação no passado resultou em página de evento');
  absent(await page('/organizer/events', a), tooOld.name, 'Evento no passado apareceu na lista');
  error(await purchase(e1Id, fastApprove, buyer), 404, 'event_not_available');
  await publish(a, e1Id, e1, 2, 10000);
  present(await page('/'), e1.name, 'Publicado ausente da vitrine');
  passed('Rascunho invisível, data inválida rejeitada e publicação refletida nos dois canais');

  const boughtAt = Date.now();
  const webPurchase = await request(`/events/${encodeURIComponent(e1Id)}/purchase`, { cookie: participant, form: { cardNumber: fastApprove } });
  assert(webPurchase.status < 400, `compra web retornou ${webPurchase.status}`);
  assert(Date.now() - boughtAt < 1900, 'Compra web não respondeu antes da menor janela do gateway');
  const immediately = await page('/my-tickets', participant);
  present(immediately, e1.name, 'Meus ingressos não apresenta o evento');
  present(immediately.toLowerCase(), 'pendente', 'Meus ingressos não apresenta status pendente');
  const [c1] = attribute(immediately, 'data-ticket-code');
  assert(c1, 'Código do ingresso não encontrado em data-ticket-code');
  await eventually(boughtAt + 5600, 'Compra web confirmada', () => page('/my-tickets', participant),
    (html) => /confirmad[oa]/i.test(html));

  const t2At = Date.now();
  const t2 = pending(await purchase(e1Id, slowDecline, buyer));
  assert.equal((await listing(e1Id)).availableSeats, 0);
  assert.equal((await ticket(t2, e1Id)).status, 'pending');
  error(await purchase(e1Id, fastApprove, email('esgotado')), 409, 'sold_out');
  present(await page('/', participant), 'Ingressos esgotados', 'A vitrine não mostrou a mensagem exata de esgotado');
  absent(await page('/my-tickets', participant), t2.code, 'Compra parceira vinculou-se ao usuário pelo e-mail');
  absent(await page('/my-tickets', seedP), c1, 'Outro participante conseguiu ver o ingresso');
  passed('Os canais compartilham lotação; pendentes reservam vaga; ingressos respeitam o titular');

  const e2 = fields('E2', 1, '20.00');
  const e2Id = await create(b, e2);
  await publish(b, e2Id, e2, 1, 2000);
  const tOther = pending(await purchase(e2Id, fastApprove, email('e2')));
  absent(await page('/organizer/events', b), e1.name, 'Lista de B vazou o evento de A');
  for (const cookie of [b, participant, undefined]) {
    const forbidden = await request(own(e1Id), { cookie });
    assert([302, 303, 401, 403, 404].includes(forbidden.status), `Proteção da URL direta: ${forbidden.status}`);
    absent(forbidden.text, e1.name, 'URL direta vazou nome do evento');
    absent(forbidden.text, 'data-stat=', 'URL direta vazou painel');
  }
  const cannotOperate = await request(`${own(e1Id)}/cancel`, { cookie: b, form: {} });
  assert(cannotOperate.status < 500);
  assert(await listing(e1Id), 'Organizador B conseguiu cancelar evento de A');
  passed('O organizador B e outros papéis não veem nem operam evento de A');

  // Inicie o pagamento lento de E3 antes da espera de E1 para aproveitar o intervalo.
  const e3 = fields('E3', 5, '50.00');
  const e3Id = await create(a, e3);
  await publish(a, e3Id, e3, 5, 5000);
  const t5At = Date.now();
  const t5 = pending(await purchase(e3Id, slowApprove, email('e3-pendente')));
  const t6At = Date.now();
  const t6 = pending(await purchase(e3Id, fastApprove, email('e3-confirmado')));
  await eventually(t6At + 5600, 'Confirmação rápida E3', () => ticket(t6, e3Id), (t) => t.status === 'confirmed');
  assert.equal((await ticket(t5, e3Id)).status, 'pending');
  const cancelAt = Date.now();
  redirected(await request(`${own(e3Id)}/cancel`, { cookie: a, form: {} }), 'cancelar E3');
  assert.equal(await listing(e3Id), undefined);
  absent(await page('/'), e3.name, 'Evento cancelado visível na vitrine');
  error(await purchase(e3Id, fastApprove, email('cancelado')), 404, 'event_not_available');
  await eventually(cancelAt + 10_000, 'Cancelamento e estorno', async () =>
    [(await ticket(t5, e3Id)).status, (await ticket(t6, e3Id)).status],
  (states) => states[0] === 'cancelled' && states[1] === 'refunded');
  const editCancelled = await request(`${own(e3Id)}/edit`, { cookie: a, form: { ...e3, name: `${e3.name} editado` } });
  assert(editCancelled.status < 500);
  await request(`${own(e3Id)}/publish`, { cookie: a, form: {} });
  assert.equal(await listing(e3Id), undefined, 'Evento cancelado foi republicado');
  const e3Html = await page(own(e3Id), a);
  absent(e3Html, `${e3.name} editado`, 'Evento cancelado permitiu edição');
  const cancelledMessage = e3Html.includes('Evento cancelado') ? e3Html :
    await formPage(`${own(e3Id)}/check-in`, a, { code: t6.code });
  present(cancelledMessage, 'Evento cancelado', 'Mensagem de check-in cancelado');
  dashboard(e3Html, { confirmed: 0, pending: 0, checkedIn: 0, availableSeats: 0, revenueCents: 0, refunded: 1 });
  passed('Cancelar despublica, bloqueia operações, estorna e cancela tickets em até 10 s');

  const raceEvents = await Promise.all(['E4', 'E5'].map(async (label) => {
    const f = fields(label, 5, '10.00');
    const id = await create(a, f);
    await publish(a, id, f, 5, 1000);
    return { label, id };
  }));
  for (const { label, id } of raceEvents) {
    const start = Date.now();
    const responses = await Promise.all(Array.from({ length: 30 }, (_, i) =>
      purchase(id, fastApprove, email(`${label}-${i}`))));
    const accepted = responses.filter((r) => r.status === 202).map(pending);
    const rejected = responses.filter((r) => r.status === 409);
    assert.equal(accepted.length, 5, `${label}: compras aceitas`);
    assert.equal(rejected.length, 25, `${label}: esgotados`);
    rejected.forEach((r) => error(r, 409, 'sold_out'));
    assert.equal(new Set(accepted.map((t) => t.code)).size, 5);
    await eventually(start + 10_000, `${label}: painel pós-gateway`,
      async () => {
        const html = await page(own(id), a);
        return [numericStat(html, 'confirmed'), numericStat(html, 'availableSeats')];
      }, (x) => x[0] === 5 && x[1] === 0);
    console.log(`EVIDÊNCIA ${label}: 5 HTTP 202, 25 HTTP 409, 5 confirmados, 0 disponíveis`);
  }
  passed('Concorrência real em duas rodadas, 30 compras para 5 vagas');

  await eventually(t2At + 45_000, 'Recusa lenta em E1', () => ticket(t2, e1Id), (t) => t.status === 'declined');
  assert.equal((await listing(e1Id)).availableSeats, 1);
  const t3At = Date.now();
  const t3 = pending(await purchase(e1Id, fastApprove, email('e1-100')));
  await eventually(t3At + 5600, 'Segunda confirmação de E1', () => ticket(t3, e1Id), (t) => t.status === 'confirmed');
  const below = await request(`${own(e1Id)}/edit`, { cookie: a, form: { ...e1, capacity: 1, price: '90.00' } });
  assert(below.status < 500);
  assert.equal((await listing(e1Id)).priceCents, 10000, 'Edição abaixo da ocupação alterou preço');
  await request(`${own(e1Id)}/edit`, { cookie: a, form: { ...e1, startsAt: tooOld.startsAt, price: '90.00' } });
  assert.equal((await listing(e1Id)).priceCents, 10000, 'Data passada foi aceita na edição');
  assert.equal((await listing(e1Id)).availableSeats, 0);
  redirected(await request(`${own(e1Id)}/edit`, { cookie: a, form: { ...e1, capacity: 3, price: '150.00' } }), 'aumentar capacidade e preço');
  assert.equal((await listing(e1Id)).availableSeats, 1);
  assert.equal((await listing(e1Id)).priceCents, 15000);
  const t4At = Date.now();
  const t4 = pending(await purchase(e1Id, fastApprove, email('e1-150')));
  await eventually(t4At + 5600, 'Terceira confirmação de E1', () => ticket(t4, e1Id), (t) => t.status === 'confirmed');
  dashboard(await page(own(e1Id), a), { confirmed: 3, pending: 0, checkedIn: 0, availableSeats: 0, revenueCents: 35000, refunded: 0 });
  passed('Recusa libera vaga e o painel conserva preços históricos: R$ 350,00');

  for (const [code, phrase] of [
    [c1, 'Entrada liberada'],
    [c1, 'Ingresso já utilizado'],
    [t2.code, 'Ingresso não confirmado'],
    ['ZZZZZZZZ', 'Ingresso inválido para este evento'],
    [tOther.code, 'Ingresso inválido para este evento'],
  ]) present(await formPage(`${own(e1Id)}/check-in`, a, { code }), phrase, `Check-in: ${phrase}`);
  dashboard(await page(own(e1Id), a), { confirmed: 3, pending: 0, checkedIn: 1, availableSeats: 0, revenueCents: 35000, refunded: 0 });
  passed('Sequência de check-in, checagem de ingresso de outro evento e painel');

  const remaining = t5At + 45_000 - Date.now();
  if (remaining > 0) await sleep(remaining);
  assert.equal((await ticket(t5, e3Id)).status, 'cancelled');
  assert.equal((await ticket(t6, e3Id)).status, 'refunded');
  passed('Resposta tardia do gateway não reativa ingressos');

  for (const [path, opts] of [
    ['/api/partner/events', {}],
    [apiPurchase(e1Id), { rawJson: '{' }],
    [apiTicket(t3.ticketId), {}],
  ]) for (const partnerKey of [undefined, 'chave-incorreta']) {
    error(await request(path, { ...opts, partnerKey, cookie: a }), 401, 'unauthorized');
  }
  for (const json of [{}, { buyerEmail: 'inválido', cardNumber: fastApprove },
    { buyerEmail: buyer, cardNumber: '123' }, { buyerEmail: buyer, cardNumber: 4000000000000001 }]) {
    error(await api(apiPurchase('-evento-ausente-'), { json }), 422, 'invalid_request');
  }
  error(await api(apiPurchase(e1Id), { rawJson: '{' }), 422, 'invalid_request');
  error(await purchase('-evento-ausente-', slowDecline, buyer), 404, 'event_not_available');
  error(await api(apiTicket('-ticket-ausente-')), 404, 'ticket_not_found');
  passed('Contrato de erros e precedência da API parceira');

  const invalidated = await request('/logout', { cookie: a, form: {} });
  assert(invalidated.status < 400, `Logout retornou ${invalidated.status}`);
  const loggedOut = await request(own(e1Id), { cookie: a });
  assert([302, 303, 401, 403, 404].includes(loggedOut.status));
  absent(loggedOut.text, e1.name, 'Sessão anterior ainda válida após logout');
  passed('Logout invalida sessão no servidor');
  console.log(`PASSOU: ${checks.length} grupos HTTP; dados de demonstração marcados com ${stamp}.`);
}

await main().catch((error) => {
  console.error(`Falha após ${checks.length} grupos: ${error.message}`);
  process.exitCode = 1;
});
