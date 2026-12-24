// AMap expects GCJ-02 longitude,latitude. Browser and Android supply WGS84.
function check(value, message) { if (!value) throw new Error(message); }
function valid(lng, lat) {
  return Number.isFinite(lng) && Math.abs(lng) <= 180 && Number.isFinite(lat) && Math.abs(lat) <= 90;
}
function parse(value) {
  if (typeof value !== 'string' || !/^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(value)) return null;
  const [lng, lat] = value.split(',').map(Number);
  return valid(lng, lat) ? { lng, lat } : null;
}
function clean(v, n) { return typeof v === 'string' ? v.trim().slice(0, n) : ''; }
function positive(v) {
  const n = typeof v === 'number' ? v : Number(clean(v, 16));
  return Number.isFinite(n) && n > 0 ? n : null;
}
function metres(a, b) {
  const r = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * r / 2) ** 2 +
    Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(h, 1)));
}

export async function nearby({ lng, lat, key, radius, budget = null, keyword = '', gcj = false }, get) {
  check(valid(lng, lat) && [500, 1000, 3000, 5000].includes(radius), '请确认定位和范围。');
  check(budget === null || (Number.isFinite(budget) && budget > 0 && budget <= 100000), '人均预算无效。');
  check(typeof keyword === 'string' && keyword.length <= 40, '关键词过长。');
  check(typeof key === 'string' && /^[a-zA-Z0-9_-]{16,128}$/.test(key), '请填写高德 Web 服务 Key。');
  async function call(path, params) {
    let data;
    try { data = await get('https://restapi.amap.com' + path, { key, ...params }); }
    catch { throw new Error('高德连接失败，请检查网络和服务域名。'); }
    check(data?.status === '1', '高德请求失败，请检查 Web 服务 Key、接口权限和额度。');
    return data;
  }
  let location = lng.toFixed(6) + ',' + lat.toFixed(6);
  if (!gcj) {
    const res = await call('/v3/assistant/coordinate/convert', { locations: location, coordsys: 'gps' });
    const converted = parse(res.locations);
    check(converted, '坐标转换失败。');
    location = converted.lng.toFixed(6) + ',' + converted.lat.toFixed(6);
  }
  const center = parse(location);
  const res = await call('/v5/place/around', {
    location, types: '050000', radius, page_size: 25, show_fields: 'business', sortrule: 'weight',
    ...(keyword.trim() ? { keywords: keyword.trim() } : {})
  });
  check(Array.isArray(res.pois), '地图数据无效。');
  const seen = new Set(), places = [];
  for (const p of res.pois.slice(0, 25)) {
    const pt = parse(p?.location), name = clean(p?.name, 70);
    if (!pt || !name || (p.typecode && !String(p.typecode).startsWith('05'))) continue;
    const id = clean(p.id, 80) || name + p.location, distance = metres(center, pt);
    const cost = positive(p.business?.cost), rating = positive(p.business?.rating);
    if (seen.has(id) || distance > radius || (budget !== null && (!cost || cost > budget))) continue;
    seen.add(id);
    places.push({ ...pt, name, distance: Math.round(distance), cost, rating: rating && rating <= 5 ? rating : null,
      address: clean(p.address, 140), type: clean(p.type, 100).split(';').pop() });
  }
  const score = p => (p.rating || 3.5) - 1.5 * p.distance / radius;
  return places.sort((a, b) => score(b) - score(a) || a.distance - b.distance).slice(0, 12);
}
