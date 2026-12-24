// Optional bridge for the existing static web build. No provider credentials go in the link.
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

export function addLauncher(html, target) {
  const url = new URL(target);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.origin !== target || !(url.protocol === 'https:' || (local && url.protocol === 'http:')))
    throw new Error('Expected the exact HTTPS service origin or a local HTTP origin.');
  const start = '<!-- whattoeat-personal-ai -->';
  const end = '<!-- /whattoeat-personal-ai -->';
  const link = start + '\n<a href="' + url.origin + '/ai/" rel="noreferrer noopener" target="_blank" ' +
    'style="position:fixed;right:16px;bottom:calc(82px + env(safe-area-inset-bottom));' +
    'z-index:900;padding:11px 17px;border-radius:24px;background:#ad391e;' +
    'color:white;font:600 15px system-ui;text-decoration:none;box-shadow:0 4px 18px #0002">' +
    '我的 AI ↗</a>\n' + end;
  const a = html.indexOf(start), b = html.indexOf(end);
  if (a >= 0 || b >= 0) {
    if (a < 0 || b < a || html.lastIndexOf(start) !== a || html.lastIndexOf(end) !== b)
      throw new Error('Ambiguous launcher markers. The file has not been changed.');
    return html.slice(0, a) + link + html.slice(b + end.length);
  }
  const pos = html.toLowerCase().lastIndexOf('</body>');
  if (pos < 0) throw new Error('Missing closing body tag. The file has not been changed.');
  return html.slice(0, pos) + link + '\n' + html.slice(pos);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = resolve(process.argv[2] || 'index.html');
  const origin = process.argv[3] || process.env.WTE_ORIGIN || 'http://127.0.0.1:' + (process.env.PORT || 8789);
  const before = await readFile(path, 'utf8');
  if (before.includes('\uFFFD')) throw new Error('Expected a UTF-8 document.');
  const after = addLauncher(before, origin);
  if (after !== before) await writeFile(path, after, 'utf8');
  console.log('AI launcher: ' + path + ' -> ' + origin + '/ai/');
}
