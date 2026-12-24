import { nearby } from './places.mjs';
import { createServer } from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createService, Problem } from './service.mjs';

async function json(stream, max, status) {
  const parts = [];
  let length = 0;
  for await (const chunk of stream) {
    length += chunk.length;
    if (length > max) throw new Problem(status, '请求或响应过大。');
    parts.push(chunk);
  }
  try {
    const obj = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj;
  } catch { /* Never return provider responses or request details in errors. */ }
  throw new Problem(status, '数据格式不正确。');
}

async function post(url, body, key) {
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = 'Bearer ' + key;
  try {
    const response = await fetch(url, {
      method: 'POST', headers, body: JSON.stringify(body),
      redirect: 'error', signal: AbortSignal.timeout(35000)
    });
    if (!response.ok) {
      await response.body?.cancel();
      const messages = {
        400: '服务商拒绝了请求，请检查模型和参数。', 401: '密钥无效或已过期。',
        402: '个人账号余额不足，请更换模型或账号。', 403: '账号无权使用该服务。',
        404: '服务地址或模型不存在。', 429: '个人账号已达到服务商的调用限制。'
      };
      throw new Problem(502, messages[response.status] || '服务商暂时不可用。');
    }
    return await json(response.body, 128 * 1024, 502);
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem(502, '连接服务商失败或超时，请稍后重试。');
  }
}

function parseBase(value, allowLocal) {
  const url = new URL(value);
  const local = allowLocal && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (!(url.protocol === 'https:' || (local && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash) {
    throw new Error('Use a trusted HTTPS endpoint without credentials, query or fragment.');
  }
  return url.href.replace(/\/+$/, '');
}

const pages = new Map([
  ['/ai/', ['index.html', 'text/html']],
  ['/ai/app.js', ['app.js', 'text/javascript']],
  ['/ai/style.css', ['style.css', 'text/css']]
]);

async function mapGet(url, params) {
  const response = await fetch(url + '?' + new URLSearchParams(params), {
    redirect: 'error', signal: AbortSignal.timeout(12000), cache: 'no-store'
  });
  if (!response.ok) { await response.body?.cancel(); throw new Error(); }
  return json(response.body, 512 * 1024, 502);
}

export function buildServer(origin, bases = [], transport = post, mapKey = '', getMap = mapGet) {
  if (parseBase(origin, true) !== new URL(origin).origin || origin !== new URL(origin).origin)
    throw new Error('Set WTE_ORIGIN to the exact public origin without a trailing slash.');
  const secure = origin.startsWith('https:');
  const cookieName = secure ? '__Host-wteAI' : 'wteAI';
  const service = createService({
    origin, post: transport, extraBases: bases.map(base => parseBase(base, !secure)),
    random: () => randomBytes(32).toString('base64url'),
    sha256: text => createHash('sha256').update(text).digest('base64url')
  });
  const sweep = setInterval(service.prune, 60000);
  sweep.unref();
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    const send = (body, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };
    const redirect = location => {
      res.writeHead(303, { Location: location });
      res.end();
    };
    const session = (value, seconds = 3600) => res.setHeader('Set-Cookie',
      cookieName + '=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
      seconds + (secure ? '; Secure' : ''));
    try {
      if (req.headers.host !== new URL(origin).host) return send({ error: '域名不匹配。' }, 403);
      const url = new URL(req.url, origin);
      if (url.origin !== origin) return send({}, 400);
      const path = url.pathname;
      const cookie = (req.headers.cookie || '').split(/;\s*/).find(x => x.startsWith(cookieName + '='));
      const id = cookie?.split('=')[1];
      if (req.method === 'GET') {
        if (path === '/' || path === '/ai') return redirect('/ai/');
        if (pages.has(path)) {
          const [file, mime] = pages.get(path);
          const data = await readFile(new URL('./public/' + file, import.meta.url));
          res.writeHead(200, { 'Content-Type': mime + '; charset=utf-8' });
          return res.end(data);
        }
        if (path === '/ai/api/status') return send({ ...service.status(id), mapConfigured: !!mapKey });
        if (path === '/ai/callback') {
          try {
            session(await service.finish(id, Object.fromEntries(url.searchParams)));
            return redirect('/ai/#connected');
          } catch {
            return redirect('/ai/#failed');
          }
        }
        return send({}, 404);
      }
      if (req.method !== 'POST' || req.headers.origin !== origin ||
          req.headers['content-type']?.split(';')[0] !== 'application/json')
        return send({ error: '仅允许本站请求。' }, 403);
      const body = await json(req, 16384, 400);
      switch (path) {
        case '/ai/api/nearby': {
          try {
            const places = await nearby({ ...body, gcj: false, key: mapKey || body.key }, getMap);
            return send({ places });
          } catch (err) {
            return send({ error: err.message }, 400);
          }
        }
        case '/ai/api/start': {
          const next = service.begin(id, body);
          session(next.id, 600);
          return send({ url: next.url });
        }
        case '/ai/api/connect':
          session(await service.connect(id, body));
          return send({ ok: true });
        case '/ai/api/disconnect':
          service.disconnect(id);
          session('', 0);
          return send({ ok: true });
        case '/ai/api/recommend':
          return send(await service.recommend(id, body));
        default: return send({}, 404);
      }
    } catch (error) {
      if (error instanceof Problem) return send({ error: error.message }, error.status);
      send({ error: '请求失败，请稍后重试。' }, 500);
    }
  });
  server.on('close', () => clearInterval(sweep));
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 8789);
  const origin = process.env.WTE_ORIGIN || 'http://127.0.0.1:' + port;
  const bases = (process.env.WTE_AI_BASES || '').split(',').map(s => s.trim()).filter(Boolean);
  buildServer(origin, bases, post, process.env.WTE_AMAP_KEY || '').listen(port, '127.0.0.1', () => console.log(origin + '/ai/'));
}
