import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCatraca } from '../src/server.mjs';

test('F06: autenticação e precedência na API, HTML escapado, seed e sessão após restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'catraca-f06-'));
  const dbPath = join(dir, 'test.sqlite');
  const key = { 'X-Api-Key': 'catraca-demo-partner-key' };
  let server;
  let origin;
  async function start() {
    server = createCatraca({ dbPath });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
  }
  async function stop() {
    if (!server) return;
    const current = server;
    server = undefined;
    const closed = once(current, 'close');
    current.close();
    current.closeIdleConnections();
    await closed;
  }
  function request(path, { method = 'GET', body, headers = {} } = {}) {
    return fetch(origin + path, { redirect: 'manual', method, body, headers, signal: AbortSignal.timeout(5000) });
  }
  function post(path, fields, headers = {}) {
    return request(path, { method: 'POST', body: new URLSearchParams(fields), headers });
  }
  try {
    await start();
    assert.deepEqual(await (await request('/health')).json(), { status: 'ok' });
    const login = await post('/login', { email: 'organizador.a@example.test', password: 'Catraca-demo-A!' });
    assert.equal(login.status, 303);
    const session = login.headers.getSetCookie()[0];
    assert.match(session, /HttpOnly; SameSite=Lax/);
    const auth = { cookie: session.split(';')[0] };
    const name = '<Brinde & demonstração>';
    const create = await post('/organizer/events', {
      name, location: 'BH "local"', capacity: '1', price: '50.25',
      startsAt: new Date(Date.now() + 86_400_000).toISOString()
    }, auth);
    assert.equal(create.status, 303);
    const loc = create.headers.get('location');
    const management = await request(loc, { headers: auth });
    assert.equal(management.status, 200);
    const body = await management.text();
    assert.match(body, /&lt;Brinde &amp; demonstração&gt;/);
    assert.doesNotMatch(body, /<Brinde/);
    assert.match(body, /BH &quot;local&quot;/);
    const denied = await request(loc);
    assert.equal(denied.status, 403);
    assert.doesNotMatch(await denied.text(), /demonstração/);
    assert.equal((await post(loc + '/publish', {}, auth)).status, 303);
    const url = '/api/partner/events/missing/purchases';
    const malformed = { method: 'POST', body: '{', headers: { ...auth, 'content-type': 'application/json' } };
    const unauthorized = await request(url, malformed);
    assert.equal(unauthorized.status, 401);
    assert.deepEqual(await unauthorized.json(), { error: 'unauthorized' });
    const invalid = await request(url, { ...malformed, headers: { ...malformed.headers, ...key } });
    assert.equal(invalid.status, 422);
    assert.deepEqual(await invalid.json(), { error: 'invalid_request' });
    const listed = await (await request('/api/partner/events', { headers: key })).json();
    assert.equal(listed[0].name, name);
    assert.equal(listed[0].priceCents, 5025);
    await stop();
    await start();
    assert.equal((await request(loc, { headers: auth })).status, 200);
    assert.deepEqual(await (await request('/api/partner/events', { headers: key })).json(), listed);
    assert.equal((await post('/logout', {}, auth)).status, 303);
    assert.equal((await request(loc, { headers: auth })).status, 403);
  } finally {
    await stop();
    await rm(dir, { recursive: true, force: true });
  }
});
