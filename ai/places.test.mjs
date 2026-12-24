import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nearby } from './places.mjs';

const fix = { lng: 113.75, lat: 23, radius: 500, keyword: '粤菜', key: 'mock-credential-only' };
function poi(id, offset, cost, rating = '4') {
  return { id, name: '餐厅' + id, type: '餐饮服务;中餐厅;粤菜', typecode: '050101',
    location: '113.75,' + (23 + offset), business: { cost, rating } };
}

test('converts GPS before searching and never mixes latitude and longitude', async () => {
  const calls = [];
  const results = await nearby(fix, async (url, query) => {
    calls.push({ url, query });
    return calls.length === 1 ? { status: '1', locations: '113.75,23.01' } :
      { status: '1', pois: [poi('a', .011, '21')] };
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].query.coordsys, 'gps');
  assert.equal(calls[0].query.locations, '113.750000,23.000000');
  assert.equal(calls[1].query.location, '113.750000,23.010000');
  assert.equal(calls[1].query.types, '050000');
  assert.equal(calls[1].query.keywords, '粤菜');
  assert.equal(calls[1].query.radius, 500);
  assert.equal(results[0].distance, 111);
  assert.equal(results[0].type, '粤菜');
  assert.ok(!JSON.stringify(results).includes(fix.key));
});

test('GCJ-02 is not converted twice; exclude duplicates, unknown and over-budget prices, wrong category and distant POIs', async () => {
  const result = await nearby({ ...fix, gcj: true, budget: 30 }, async (url, query) => {
    assert.equal(url, 'https://restapi.amap.com/v5/place/around');
    assert.equal(query.show_fields, 'business');
    return { status: '1', pois: [poi('a', .003, '30'), poi('a', .003, 30),
      poi('b', .0001, 32), poi('c', .001, []), poi('d', .01, 12), poi('e', .001, 19),
      { ...poi('f', .001, 1), typecode: '120000' }, { location: 'invalid' }, null] };
  });
  assert.equal(result.length, 2);
  assert.equal(result[0].name, '餐厅e');
  assert.equal(result[1].cost, 30);
});

test('all four radii and unknown prices without a budget', async () => {
  for (const radius of [500, 1000, 3000, 5000]) {
    const result = await nearby({ ...fix, gcj: true, radius }, async () =>
      ({ status: '1', pois: [poi('near', .0001, []), poi('far', .03, '18')] }));
    assert.equal(result.length, radius === 5000 ? 2 : 1);
    assert.equal(result[0].cost, null);
  }
});

test('invalid inputs and map errors do not trigger fallback searches or expose credentials', async () => {
  const calls = [];
  const request = async () => { calls.push(true); throw Error(fix.key); };
  for (const bad of [{ key: '' }, { lng: 200 }, { lat: 91 }, { radius: 900 }, { budget: -1 }])
    await assert.rejects(nearby({ ...fix, ...bad }, request));
  assert.equal(calls.length, 0);
  await assert.rejects(nearby(fix, request), /高德连接失败/);
  assert.equal(calls.length, 1);
  await assert.rejects(nearby(fix, async () => ({ status: '0' })), /接口权限/);
  await assert.rejects(nearby(fix, async () => ({ status: '1', locations: 'invalid' })), /坐标转换/);
});
