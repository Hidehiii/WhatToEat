import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createService } from './service.mjs';

const base = 'https://example.test/v1';
const config = { base, model: 'demo-v1', key: 'test-only-a' };
const meal = { choices: ['饺子', '云吞面'], preference: '清淡', recent: '饺子' };
const answer = content => ({ choices: [{ message: { content } }] });

function fixture() {
  let t = 0, sequence = 0;
  const calls = [];
  const f = { calls, advance: seconds => { t += seconds * 1000; } };
  f.ai = createService({
    origin: 'https://food.test', extraBases: [base], now: () => t,
    random: () => 'test' + ++sequence, sha256: s => 'digest-' + s,
    post: async (url, body, key) => {
      calls.push({ url, body, key });
      if (f.respond) return f.respond(url, body, key);
      if (url.endsWith('/auth/keys')) return { key: 'personal-token' };
      return answer(body.messages.length === 1 ? 'OK' : '{"id":2,"reason":"清淡，换换口味"}');
    }
  });
  return f;
}
function params(start) {
  return Object.fromEntries(start.url.split('?')[1].split('&').map(pair =>
    pair.split('=').map(decodeURIComponent)));
}

test('disconnected sessions do not invoke a model', async () => {
  const { ai, calls } = fixture();
  for (const id of [undefined, 'unknown']) {
    await assert.rejects(ai.recommend(id, meal), { status: 401 });
  }
  assert.equal(calls.length, 0);
});

test('PKCE exchange rotates the session and defaults to a personal free model', async () => {
  const { ai, calls } = fixture();
  const pending = ai.begin();
  const p = params(pending);
  assert.ok(pending.url.startsWith('https://openrouter.ai/auth?'));
  assert.equal(p.code_challenge_method, 'S256');
  assert.equal(p.callback_url, 'https://food.test/ai/callback');
  const auth = { code: 'once', state: p.state };
  const connected = await ai.finish(pending.id, auth);
  assert.equal('digest-' + calls[0].body.code_verifier, p.code_challenge);
  assert.equal(calls[0].url, 'https://openrouter.ai/api/v1/auth/keys');
  assert.equal(calls[0].key, undefined);
  assert.equal(ai.status(pending.id).connection, null);
  await assert.rejects(ai.finish(pending.id, auth), { status: 400 });
  assert.equal(calls.length, 1);
  assert.equal(ai.status(connected).connection.model, 'openrouter/free');
  assert.ok(!JSON.stringify(ai.status(connected)).includes('personal-token'));
  const result = await ai.recommend(connected, meal);
  assert.equal(calls[1].key, 'personal-token');
  assert.equal(calls[1].url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(result.dish, '云吞面');
});

test('state mismatch, missing code and expired authorization do not reach the provider', async () => {
  const { ai, calls, advance } = fixture();
  const a = ai.begin(), b = ai.begin();
  const state = params(a).state;
  await assert.rejects(ai.finish(b.id, { code: 'a', state }), { status: 400 });
  await assert.rejects(ai.finish(a.id, { state }), { status: 400 });
  advance(601);
  await assert.rejects(ai.finish(a.id, { code: 'a', state }), { status: 400 });
  assert.equal(calls.length, 0);
});

test('custom test uses the specific endpoint and key, with isolated sessions', async () => {
  const { ai, calls } = fixture();
  const a = await ai.connect(null, config);
  const b = await ai.connect(null, { ...config, key: 'test-only-b' });
  assert.ok(!JSON.stringify(ai.status(a)).includes(config.key));
  await ai.recommend(a, { ...meal, key: 'override', base: 'https://untrusted.test', address: 'private', orderId: '42' });
  await ai.recommend(b, meal);
  assert.equal(calls[0].body.messages.length, 1);
  assert.equal(calls[2].key, config.key);
  assert.equal(calls[2].url, base + '/chat/completions');
  assert.equal(calls[3].key, 'test-only-b');
  assert.ok(!JSON.stringify(calls[2]).includes('private'));
  assert.ok(!JSON.stringify(calls[2]).includes('orderId'));
  assert.equal(JSON.parse(calls[2].body.messages[1].content).recent, meal.recent);
});

test('unapproved destinations, invalid models and missing credentials fail closed', async () => {
  const { ai, calls } = fixture();
  for (const change of [{ key: '' }, { key: 'abc\r\nx' }, { model: 'a b' },
    { base: base + '.evil' }, { base: 'http://localhost' }]) {
    await assert.rejects(ai.connect(null, { ...config, ...change }), { status: 400 });
  }
  assert.equal(calls.length, 0);
});

test('no credential is activated when the custom connection test fails', async () => {
  const f = fixture();
  f.respond = () => answer('');
  await assert.rejects(f.ai.connect(null, config), { status: 502 });
  assert.equal(f.ai.status(null).connection, null);
  assert.equal(f.calls.length, 1);
});

test('malformed answers and invented candidates fail without retry or fallback', async () => {
  const f = fixture();
  const id = await f.ai.connect(null, config);
  for (const bad of ['oops', '{}', '{"id":3,"reason":"无效"}', '{"id":1,"reason":""}']) {
    f.respond = () => answer(bad);
    await assert.rejects(f.ai.recommend(id, meal), { status: 502 });
  }
  assert.equal(f.calls.length, 5);
});

test('invalid choices fail before any billable recommendation', async () => {
  const { ai, calls } = fixture();
  const id = await ai.connect(null, config);
  for (const choices of [[], ['a'], ['a', ' a'], ['a', 1], ['a', 'b'.repeat(71)]]) {
    await assert.rejects(ai.recommend(id, { choices }), { status: 400 });
  }
  assert.equal(calls.length, 1);
});

test('credential expiry and disconnect clear access', async () => {
  const { ai, advance, calls } = fixture();
  const a = await ai.connect(null, config);
  ai.disconnect(a);
  const b = await ai.connect(null, config);
  advance(3601);
  ai.prune();
  for (const id of [a, b]) {
    assert.equal(ai.status(id).connection, null);
    await assert.rejects(ai.recommend(id, meal), { status: 401 });
  }
  assert.equal(calls.length, 2);
});

test('concurrent clicks are rejected and disconnect discards an outstanding response', async () => {
  const f = fixture();
  const id = await f.ai.connect(null, config);
  let finish;
  f.respond = () => new Promise(resolve => { finish = resolve; });
  const first = f.ai.recommend(id, meal);
  await assert.rejects(f.ai.recommend(id, meal), { status: 409 });
  f.ai.disconnect(id);
  finish(answer('{"id":1,"reason":"test"}'));
  await assert.rejects(first, { status: 401 });
  assert.equal(f.calls.length, 2);
});

test('AI receives only the restaurant shortlist and preferences, never raw locations or map secrets', async () => {
  const f = fixture();
  const id = await f.ai.connect(null, config);
  const restaurants = ['A', 'B', 'C', 'D'].map(name => ({ name, distance: 103, rating: 4, cost: 22,
    address: 'sensitive', lat: 23.019, lng: 113.72, key: 'map-secret' }));
  const data = { restaurants, preference: '鱼', recent: '鸡饭' };
  f.respond = () => answer('{"ids":[3,2,4]}');
  const ranked = await f.ai.recommend(id, data);
  assert.equal(ranked.ids.join(','), '3,2,4');
  const prompt = f.calls[1].body.messages[1].content;
  assert.ok(prompt.includes('鸡饭'));
  for (const secret of ['sensitive', '23.019', '113.72', 'map-secret']) assert.ok(!prompt.includes(secret));
  for (const ids of [[1, 1, 2], [1, 2, 5], [1, 2], ['1', 2, 3]]) {
    f.respond = () => answer(JSON.stringify({ ids }));
    await assert.rejects(f.ai.recommend(id, data), { status: 502 });
  }
});
