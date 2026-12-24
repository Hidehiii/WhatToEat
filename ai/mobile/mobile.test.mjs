import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { patchAndroid, patchWeChat, wechatModule, extraEndpoints } from './patches.mjs';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('keeps existing Android components and inserts one Java or Kotlin launcher', () => {
  const manifest = '<manifest><application><activity android:name=".MainActivity"/></application></manifest>';
  for (const kotlin of [true, false]) {
    const source = '  super.onCreate(state)' + (kotlin ? '' : ';') + '\n  setContentView(home)';
    const next = patchAndroid(manifest, source, kotlin);
    const again = patchAndroid(next.manifest, next.source, kotlin);
    assert.equal(again.manifest, next.manifest);
    assert.ok(next.manifest.includes('ACCESS_COARSE_LOCATION'));
    assert.ok(next.manifest.includes('ACCESS_FINE_LOCATION'));
    assert.ok(!next.manifest.includes('ACCESS_BACKGROUND_LOCATION'));
    assert.ok(next.manifest.includes('.NearbyActivity'));
    assert.equal(again.source, next.source);
    assert.ok(next.manifest.includes('android:exported="false"'));
    assert.ok(next.manifest.includes('.MainActivity'));
    assert.ok(next.source.includes('PersonalAiActivity.attach(this)'));
    assert.ok(next.source.includes('setContentView(home)'));
  }
  assert.throws(() => patchAndroid(manifest, '// no activity'));
});

test('keeps the original Mini Program first page and avoids repeated navigation entries', () => {
  const next = patchWeChat('{"pages":["pages/home/index"],"window":{"title":"test"}}', '<view/>');
  const again = patchWeChat(next.app, next.home);
  assert.equal(again.home, next.home);
  assert.equal(again.app, next.app);
  assert.ok(JSON.parse(next.app).permission['scope.userLocation'].desc);
  assert.ok(JSON.parse(next.app).requiredPrivateInfos.includes('getLocation'));
  assert.equal(JSON.parse(next.app).pages[0], 'pages/home/index');
  assert.equal(JSON.parse(next.app).window.title, 'test');
  assert.equal(JSON.parse(next.app).pages[1], 'pages/personal-ai/index');
  assert.throws(() => patchWeChat('{}', ''));
  assert.throws(() => extraEndpoints(['http://example.com']));
  assert.throws(() => extraEndpoints(['https://demo:password@example.test/v1']));
});

test('WeChat connects directly, exchanges a single-use code and never sends raw order metadata', async () => {
  let page, clipboard, draw = 0;
  const calls = [];
  const wx = {
    getRandomValues({ length, success }) {
      success({ randomValues: Uint8Array.from({ length }, () => ++draw & 255).buffer });
    },
    arrayBufferToBase64: array => Buffer.from(array).toString('base64'),
    setClipboardData: ({ data }) => { clipboard = data; },
    getStorageSync: () => [{ dish: '面', phone: 'private-phone', orderId: 'private-id' }],
    request(req) {
      calls.push(req);
      req.success({ statusCode: 200, data: req.url.endsWith('/auth/keys') ? { key: 'test-token' } :
        { choices: [{ message: { content: '{"id":2,"reason":"清淡"}' } }] } });
    }
  };
  const modules = { './endpoints': [] };
  function load(code) {
    const module = { exports: {} };
    Function('module', 'exports', 'require', 'wx', 'Page', 'setTimeout', 'clearTimeout', 'globalThis', code)(
      module, module.exports, name => modules[name], wx, p => { page = p; }, () => 1, () => {}, {});
    return module.exports;
  }
  modules['./places'] = load((await read('../places.mjs')).replace(/^export /gm, '') + '\nmodule.exports={ nearby };');
  modules['./service'] = load(wechatModule(await read('../service.mjs')));
  modules['./vendor/sha256'] = load(await read('vendor/sha256.js'));
  modules['./client'] = load(await read('wechat/client.js'));
  load(await read('wechat/index.js'));
  page.setData = patch => Object.assign(page.data, patch);
  page.alive = true;
  await page.reload();
  await page.authorize();
  assert.ok(clipboard.startsWith('https://openrouter.ai/auth?'));
  assert.ok(!clipboard.includes('callback_url'));
  assert.ok(!clipboard.includes('code_verifier'));
  await page.connect({ detail: { value: { code: 'user-code' } } });
  const verifier = calls[0].data.code_verifier;
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  assert.ok(clipboard.includes('code_challenge=' + challenge));
  assert.equal(page.data.connection.model, 'openrouter/free');
  assert.ok(!JSON.stringify(page.data).includes('test-token'));
  page.example();
  page.useHistory();
  await page.recommend();
  assert.equal(page.data.answer.dish, '牛肉面 22 元');
  assert.equal(calls[1].header.Authorization, 'Bearer test-token');
  assert.ok(!JSON.stringify(calls[1].data).includes('private-'));
  await page.disconnect();
  await page.recommend();
  assert.equal(calls.length, 2);
  page.switchMode({ currentTarget: { dataset: { mode: 'custom' } } });
  page.choose({ detail: { value: '1' } });
  page.setData({ model: 'custom-model' });
  await page.connect({ detail: { value: { key: 'mock-key' } } });
  assert.equal(calls[2].url, 'https://api.deepseek.com/chat/completions');
  assert.equal(calls[2].header.Authorization, 'Bearer mock-key');
  assert.ok(!JSON.stringify(page.data).includes('mock-key'));
  page.example();
  await page.recommend();
  assert.equal(calls[3].header.Authorization, 'Bearer mock-key');
  const search = { detail: { value: { key: 'mock-credential-only', budget: '30', keyword: '' } } };
  wx.getLocation = options => options.fail();
  await page.search(search);
  assert.equal(calls.length, 4);
  assert.ok(page.data.mapError);
  wx.getLocation = options => {
    assert.equal(options.type, 'gcj02');
    options.success({ longitude: 113.75, latitude: 23 });
  };
  wx.request = req => {
    calls.push(req);
    if (req.method === 'GET') req.success({ data: { status: '1', pois: [
      { name: 'A', location: '113.75,23.001', business: { cost: 22 } },
      { name: 'B', location: '113.75,23.002', business: { cost: 30 } }
    ] } });
    else req.success({ statusCode: 200, data: { choices: [{ message: { content: '{"ids":[2,1]}' } }] } });
  };
  await page.search(search);
  assert.equal(page.data.results[0].name, 'A');
  assert.ok(!JSON.stringify(page.data).includes('mock-credential-only'));
  await page.rerank();
  assert.equal(page.data.results[0].name, 'B');
  let target;
  wx.openLocation = p => { target = p; };
  page.navigate({ currentTarget: { dataset: { index: 0 } } });
  assert.equal(target.latitude, 23.002);
  await page.disconnect();
  assert.equal(page.data.connection, null);
});
