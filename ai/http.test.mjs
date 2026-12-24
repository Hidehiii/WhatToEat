import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { request } from 'node:http';
import { buildServer } from './server.mjs';
import { addLauncher } from './link.mjs';

test('launcher keeps the existing page and updates the destination without duplicates', () => {
  const html = '<html><body>吃什么</body></html>';
  const first = addLauncher(html, 'http://127.0.0.1:8789');
  assert.equal(first, addLauncher(first, 'http://127.0.0.1:8789'));
  const next = addLauncher(first, 'https://example.test');
  assert.ok(next.includes('https://example.test/ai/'));
  assert.ok(next.includes('吃什么'));
  assert.ok(!next.includes('127.0.0.1'));
  assert.throws(() => addLauncher(html, 'http://example.test'));
  assert.throws(() => addLauncher('no body', 'https://example.test'));
});

test('HTTP authorization, cookie controls and API boundary', async t => {
  const origin = 'https://food.test';
  const calls = [];
  const mapCalls = [];
  const server = buildServer(origin, [], async (url, data, key) => {
    calls.push({ url, data, key });
    if (url.endsWith('/auth/keys')) return { key: 'mock-credential' };
    return { choices: [{ message: { content: '{"id":1,"reason":"符合预算"}' } }] };
  }, 'test-map-server-key', async (url, params) => {
    mapCalls.push({ url, params });
    if (url.endsWith('/convert')) return { status: '1', locations: '113.750000,23.000000' };
    return { status: '1', pois: [{ name: '粤菜馆', location: '113.75,23.001' }] };
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  function call(path, body, cookie = '', from = origin) {
    return new Promise((resolve, reject) => {
      const req = request({
        hostname: '127.0.0.1', port: server.address().port, path,
        method: body ? 'POST' : 'GET',
        headers: { Host: 'food.test', Origin: from, Cookie: cookie, 'Content-Type': 'application/json' }
      }, res => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', s => { text += s; });
        res.on('end', () => resolve({
          status: res.statusCode, text, location: res.headers.location,
          cookie: res.headers['set-cookie']?.[0]?.split(';')[0],
          rawCookie: res.headers['set-cookie']?.[0]
        }));
      });
      req.on('error', reject);
      req.end(body ? JSON.stringify(body) : undefined);
    });
  }

  assert.equal((await call('/ai/')).status, 200);
  const query = { radius: 1000, lng: 113.75, lat: 23, gcj: true, key: 'ignored-browser-key' };
  assert.equal((await call('/ai/api/nearby', query, '', 'https://other.test')).status, 403);
  assert.equal(mapCalls.length, 0);
  const local = await call('/ai/api/nearby', query);
  assert.equal(JSON.parse(local.text).places[0].distance, 111);
  assert.equal(mapCalls.length, 2);
  assert.equal(mapCalls[0].params.key, 'test-map-server-key');
  assert.ok(!local.text.includes('test-map-server-key'));
  assert.equal(calls.length, 0);
  assert.equal((await call('/ai/server.mjs')).status, 404);
  assert.equal((await call('/ai/api/start', {}, '', 'https://other.test')).status, 403);
  assert.equal((await call('/ai/api/recommend', {})).status, 401);
  const start = await call('/ai/api/start', {});
  assert.ok(start.rawCookie.includes('HttpOnly; SameSite=Lax; Max-Age=600; Secure'));
  const params = new URL(JSON.parse(start.text).url).searchParams;
  assert.equal(params.get('callback_url'), origin + '/ai/callback');
  const cb = '/ai/callback?code=abc&state=' + params.get('state');
  const auth = await call(cb, null, start.cookie);
  assert.equal(auth.location, '/ai/#connected');
  assert.equal(createHash('sha256').update(calls[0].data.code_verifier).digest('base64url'),
    params.get('code_challenge'));
  assert.equal((await call(cb, null, start.cookie)).location, '/ai/#failed');
  const status = await call('/ai/api/status', null, auth.cookie);
  assert.ok(!status.text.includes('mock-credential'));
  assert.equal(JSON.parse(status.text).connection.mode, 'oauth');
  const meal = { choices: ['鸡饭', '面'] };
  const pick = await call('/ai/api/recommend', meal, auth.cookie);
  assert.equal(JSON.parse(pick.text).dish, '鸡饭');
  assert.equal(calls[1].key, 'mock-credential');
  await call('/ai/api/disconnect', {}, auth.cookie);
  assert.equal((await call('/ai/api/recommend', meal, auth.cookie)).status, 401);
  assert.equal(calls.length, 2);
  const custom = await call('/ai/api/connect', { base: 'https://api.deepseek.com', model: 'test', key: 'user-2' });
  assert.equal(custom.status, 200);
  assert.equal(calls[2].key, 'user-2');
  assert.equal((await call('/ai/api/recommend', meal, custom.cookie)).status, 200);
  assert.equal(calls[3].key, 'user-2');
});
