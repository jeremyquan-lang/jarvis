import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.mjs';

function call(path, init = {}, env = {}) {
  return worker.fetch(new Request(`https://jarvis.example${path}`, init), env);
}

function chatInit(body, password, ip = '203.0.113.5') {
  const headers = { 'Content-Type': 'application/json', 'cf-connecting-ip': ip };
  if (password) headers['x-jarvis-password'] = password;
  return { method: 'POST', headers, body: JSON.stringify(body) };
}

async function streamEvents(response) {
  const text = await response.text();
  return text
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => JSON.parse(line.slice(6)));
}

test('worker status reports AI, model and lock state', async () => {
  let response = await call('/api/status');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ai: false, model: '', locked: false });

  response = await call('/api/status', {}, { BASETEN_API_KEY: 'test-key', BASETEN_MODEL: 'test-model', APP_PASSWORD: 'pw' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ai: true, model: 'test-model', locked: true });
});

test('worker protects the API with the access password', async () => {
  const env = { APP_PASSWORD: 'pw', BASETEN_API_KEY: 'test-key' };
  const body = { messages: [{ role: 'user', content: 'hello' }] };

  let response = await call('/api/chat', chatInit(body), env);
  assert.equal(response.status, 401);
  assert.match((await response.json()).error, /password required/i);

  response = await call('/api/chat', chatInit(body, 'wrong'), env);
  assert.equal(response.status, 401);

  response = await call('/api/weather?q=Paris', { headers: { 'x-jarvis-password': 'wrong' } }, env);
  assert.equal(response.status, 401);

  response = await call('/api/chat', chatInit(body, 'pw'), { APP_PASSWORD: 'pw' });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  await response.text();
});

test('worker streams a local reply when no AI key is set', async () => {
  const response = await call(
    '/api/chat',
    chatInit({ messages: [{ role: 'user', content: 'hello' }] }),
  );
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  const events = await streamEvents(response);
  assert.equal(events[0].type, 'meta');
  assert.equal(events[0].mode, 'local');
  const text = events.filter((event) => event.type === 'delta').map((event) => event.value).join('');
  assert.ok(text.length > 0);
  assert.equal(events[events.length - 1].type, 'done');
});

test('worker rejects bad chat bodies and unknown API routes', async () => {
  let response = await call('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"messages":[]}' });
  assert.equal(response.status, 400);

  response = await call('/api/chat');
  assert.equal(response.status, 404);

  response = await call('/api/unknown');
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: 'Not found.' });
});

test('worker serves assets and sends page routes back to index.html', async () => {
  const seen = [];
  const env = {
    ASSETS: {
      async fetch(request) {
        const pathname = new URL(request.url).pathname;
        seen.push(pathname);
        if (pathname === '/' || pathname === '/index.html') return new Response('<html>Jarvis</html>', { status: 200 });
        if (pathname === '/app.js') return new Response('console.log(1)', { status: 200 });
        return new Response('missing', { status: 404 });
      },
    },
  };

  let response = await call('/app.js', {}, env);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'console.log(1)');

  response = await call('/settings', {}, env);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '<html>Jarvis</html>');
  assert.deepEqual(seen.slice(-2), ['/settings', '/']);

  response = await call('/missing.js', {}, env);
  assert.equal(response.status, 404);
});
