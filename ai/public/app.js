'use strict';
const $ = id => document.getElementById(id);
const value = id => $(id).value.trim();

function notice(message) {
  $('notice').textContent = message;
  if (message) $('notice').scrollIntoView({ block: 'nearest' });
}

async function api(route, data) {
  const response = await fetch('./api/' + route, data ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data), redirect: 'error'
  } : { cache: 'no-store' });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error || '请求失败。');
    error.status = response.status;
    throw error;
  }
  return result;
}

function tab(custom) {
  $('custom').setAttribute('aria-pressed', String(custom));
  $('oauth').setAttribute('aria-pressed', String(!custom));
  $('developer').hidden = !custom;
  $('authorize').hidden = custom;
  if (!custom) $('key').value = '';
  notice('');
}

$('custom').onclick = () => tab(true);
$('oauth').onclick = () => tab(false);
$('base').onchange = () => {
  $('key').value = '';
  $('model').value = '';
};
$('sample').onclick = () => {
  if (value('choices') && !window.confirm('用示例菜单替换当前候选菜品？')) return;
  $('choices').value = '白切鸡饭 24 元\n牛肉面 22 元\n番茄鸡蛋饭 18 元';
  $('answer').hidden = true;
};
$('meal').oninput = () => { $('answer').hidden = true; };

async function refresh() {
  $('retry').hidden = true;
  try {
    const { bases, connection } = await api('status');
    $('base').replaceChildren(...bases.map(base => new Option(base, base)));
    $('setup').hidden = !!connection;
    $('picker').hidden = !connection;
    $('status').textContent = connection ? '个人账号已连接' : '未连接';
    $('status').classList.toggle('on', !!connection);
    $('answer').hidden = true;
    $('account').textContent = connection?.model || '';
    $('endpoint').textContent = connection?.base || '';
    $('revoke').hidden = connection?.mode !== 'oauth';
    $('key').value = '';
  } catch {
    $('setup').hidden = $('picker').hidden = true;
    $('status').textContent = '服务不可用';
    $('retry').hidden = false;
    notice('无法连接服务，请确认已启动吃什么 AI 服务器。');
  }
}
$('retry').onclick = () => { notice(''); refresh(); };

let busy = false;
async function run(message, task) {
  if (busy) return;
  busy = true;
  const controls = [...document.querySelectorAll('button,input,select,textarea')];
  controls.forEach(el => el.disabled = true);
  notice(message);
  try {
    await task();
  } catch (error) {
    if (error.status === 401) await refresh();
    notice(error.status ? error.message : '连接失败，请检查网络后重试。');
  } finally {
    controls.forEach(el => el.disabled = false);
    busy = false;
  }
}

$('authorize').onsubmit = event => {
  event.preventDefault();
  run('正在前往 OpenRouter…', async () => {
    const result = await api('start', { model: value('routerModel') || 'openrouter/free' });
    location.assign(result.url);
  });
};
$('developer').onsubmit = event => {
  event.preventDefault();
  run('正在测试个人密钥和模型…', async () => {
    const request = { base: value('base'), model: value('model'), key: value('key') };
    $('key').value = '';
    await api('connect', request);
    notice('模型测试通过，个人密钥已连接。');
    await refresh();
  });
};
$('disconnect').onclick = () => run('正在断开…', async () => {
  await api('disconnect', {});
  $('meal').reset();
  $('dish').textContent = $('reason').textContent = '';
  notice('已断开连接，服务器已清除本次凭证。');
  await refresh();
});
$('meal').onsubmit = event => {
  event.preventDefault();
  $('answer').hidden = true;
  run('正在从候选菜品中选择…', async () => {
    const result = await api('recommend', {
      choices: value('choices').split(/\r?\n/).map(s => s.trim()).filter(Boolean),
      preference: value('preference'), recent: value('recent')
    });
    $('dish').textContent = result.dish;
    $('reason').textContent = result.reason;
    $('answer').hidden = false;
    notice('');
    $('answer').focus();
  });
};

const outcome = location.hash;
if (outcome === '#failed' || outcome === '#connected') {
  history.replaceState(null, '', location.pathname);
  notice(outcome === '#failed' ? '授权已取消或失效，请重新连接。' : '授权成功，已连接 OpenRouter。');
}
window.addEventListener('pageshow', event => {
  if (event.persisted) { notice(''); refresh(); }
});
refresh();
