import { readFile, readdir, writeFile, mkdir, unlink, lstat, realpath } from 'node:fs/promises';
import { resolve, dirname, join, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { patchAndroid, patchWeChat, wechatModule, extraEndpoints } from './patches.mjs';

const args = process.argv.slice(2);
const paths = args.filter(arg => !arg.startsWith('--'));
if (paths.length > 1 || args.some(arg => arg.startsWith('--') && arg !== '--check' && !arg.startsWith('--base=')))
  throw Error('Usage: node install.mjs [project-root] [--check] [--base=https://example.org/v1]');
const root = await realpath(resolve(paths[0] || '.'));
const bases = extraEndpoints(args.filter(x => x.startsWith('--base=')).map(x => x.slice(7)));
const folder = dirname(fileURLToPath(import.meta.url));
const template = file => readFile(join(folder, file), 'utf8');
const android = 'android/app/src/main';
const wx = 'wechat/miniprogram';
const planned = [];
const original = new Map();

async function local(file) {
  const full = resolve(root, file);
  const rel = relative(root, full);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw Error('Outside the selected project.');
  let current = root;
  for (const part of rel.split(sep)) {
    current = join(current, part);
    try {
      if ((await lstat(current)).isSymbolicLink()) throw Error('Refusing linked project path: ' + file);
    } catch (e) { if (e.code === 'ENOENT') break; throw e; }
  }
  return full;
}

async function existing(file, optional = false) {
  const path = await local(file);
  try {
    const source = await readFile(path, 'utf8');
    if (source.includes('\uFFFD')) throw Error('Expected UTF-8: ' + file);
    return source;
  } catch (e) {
    if (optional && e.code === 'ENOENT') return null;
    throw e;
  }
}

async function plan(file, after, before = null) {
  const path = await local(file);
  const found = await existing(file, true);
  if (found === after) return;
  if (before !== found) throw Error('File conflict, no changes applied: ' + file);
  planned.push({ file, path, before, after });
  if (before !== null) original.set(file, before);
}

async function findActivity(dir, name) {
  const hits = [];
  let entries;
  try { entries = await readdir(await local(dir), { withFileTypes: true }); }
  catch (e) { if (e.code === 'ENOENT') return hits; throw e; }
  for (const entry of entries) {
    const file = dir + '/' + entry.name;
    if (entry.isDirectory()) hits.push(...await findActivity(file, name));
    if (entry.isFile() && (entry.name === name + '.java' || entry.name === name + '.kt')) hits.push(file);
  }
  return hits;
}

// Preflight both platforms before touching any existing code.
const mf = android + '/AndroidManifest.xml';
const manifest = await existing(mf);
const launch = (manifest.match(/<activity\b(?!-)(?![^>]*\/\s*>)[^>]*>[\s\S]*?<\/activity>/g) || [])
  .find(block => block.includes('android.intent.action.MAIN'));
const activityName = launch?.match(/android:name\s*=\s*["']([^"']+)["']/)?.[1]?.split('.').pop() || 'MainActivity';
const matches = (await Promise.all(['java', 'kotlin'].map(d => findActivity(android + '/' + d, activityName)))).flat();
if (matches.length !== 1) throw Error('Could not uniquely resolve Android launcher ' + activityName);
const entry = matches[0];
const source = await existing(entry);
const changed = patchAndroid(manifest, source, entry.endsWith('.kt'));
const appFile = wx + '/app.json';
const homeFile = wx + '/pages/home/index.wxml';
const app = await existing(appFile), home = await existing(homeFile);
const patched = patchWeChat(app, home);

for (const file of ['PersonalAi.java', 'PersonalAiActivity.java']) {
  const content = (await template('android/' + file)).replace(' /* EXTRA_BASES */',
    bases.map(base => ', ' + JSON.stringify(base)).join(''));
  await plan(android + '/java/app/whattoeat/personalai/' + file, content);
}
const page = wx + '/pages/personal-ai/';
for (const file of ['index.js', 'index.wxml', 'index.wxss', 'index.json', 'client.js'])
  await plan(page + file, await template('wechat/' + file));
for (const file of ['sha256.js', 'LICENSE.txt'])
  await plan(page + 'vendor/' + file, await template('vendor/' + file));
await plan(page + 'service.js', wechatModule(await template('../service.mjs')));
await plan(page + 'endpoints.js', 'module.exports = ' + JSON.stringify(bases) + '\n');
await plan(mf, changed.manifest, manifest);
await plan(entry, changed.source, source);
await plan(appFile, patched.app, app);
await plan(homeFile, patched.home, home);

for (const item of planned) console.log((item.before === null ? 'Add ' : 'Update ') + item.file);
if (!planned.length) console.log('Both integrations are already installed.');
else if (args.includes('--check')) console.log('Preflight passed. No files changed.');
else {
  // Save the originals beside the project sources, outside both build roots.
  const ignore = '.whattoeat-ai-backup/.gitignore';
  if (await existing(ignore, true) === null) {
    const target = await local(ignore);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, '*\n', { flag: 'wx' });
  }
  const backup = '.whattoeat-ai-backup/' + Date.now();
  for (const [file, content] of original) {
    const path = await local(backup + '/' + file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content, { flag: 'wx' });
  }
  const applied = [];
  try {
    for (const item of planned) {
      if (await existing(item.file, true) !== item.before) throw Error('File changed: ' + item.file);
      await mkdir(dirname(item.path), { recursive: true });
      await writeFile(item.path, item.after, { flag: item.before === null ? 'wx' : 'w' });
      applied.push(item);
    }
    for (const item of applied) {
      if (await existing(item.file) !== item.after) throw Error('Verification failed: ' + item.file);
    }
  } catch (err) {
    for (const item of applied.reverse()) {
      if (await existing(item.file, true) !== item.after) continue;
      if (item.before === null) await unlink(item.path);
      else await writeFile(item.path, item.before);
    }
    throw err;
  }
  console.log('Android and WeChat source updated. Backups: ' + backup);
}
