import { randomUUID } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { net } from 'electron';

const openViews = new Map();
const editor = new URL('./preview-annotation.js', import.meta.url);
const types = new Set('.html .htm .css .js .mjs .json .png .jpg .jpeg .gif .webp .svg .ico .woff .woff2 .ttf .avif'.split(' '));
const policy = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors miku://app";
const inside = (base, file) => { const part = relative(base, file); return part !== '..' && !part.startsWith('..' + sep) && !isAbsolute(part); };

export async function openPreview(owner, request, taskId, selected) {
  const route = '/tasks/' + encodeURIComponent(taskId);
  const [{ session }, { changes }] = await Promise.all([request(route), request(route + '/steps')]);
  if (!changes.some(change => change.path === selected)) throw Error('该文件不在任务成果中');
  const entry = resolve(session.cwd, selected);
  const root = inside(session.cwd, entry) ? session.cwd : dirname(entry);
  const actualRoot = await realpath(root);
  const files = new Map();
  let entryPath;
  for (const change of changes) {
    const file = resolve(session.cwd, change.path);
    if (!inside(root, file) || !types.has(extname(file).toLowerCase())) continue;
    const path = '/' + relative(root, file).split(sep).map(encodeURIComponent).join('/');
    files.set(path, resolve(actualRoot, relative(root, file)));
    if (file === entry) entryPath = path;
  }
  if (!entryPath || relative(files.get(entryPath), await realpath(entry))) throw Error('成果路径不可预览');
  const host = 'result-' + randomUUID();
  openViews.set(host, { owner, files });
  return 'miku://' + host + entryPath;
}

export function closePreview(target) {
  if (typeof target === 'string') openViews.delete(new URL(target).hostname);
  else for (const [host, view] of openViews) if (view.owner === target) openViews.delete(host);
}

export async function servePreview(url) {
  const view = openViews.get(url.hostname);
  if (!view) return new Response('预览已关闭', { status: 404 });
  try {
    if (url.pathname === '/.miku-annotation.js') return new Response(await readFile(editor), { headers: { 'Content-Type': 'text/javascript' } });
    const file = view.files.get(url.pathname);
    if (!file) return new Response('此文件不在任务成果中', { status: 403 });
    const actual = await realpath(file);
    if (relative(file, actual)) return new Response('路径越界', { status: 403 });
    if (/\.html?$/i.test(file)) {
      const html = await readFile(actual, 'utf8');
      const head = html.match(/^(\s*<!doctype[^>]*>)/i)?.[0] ?? '';
      return new Response(head + '<script src="/.miku-annotation.js"></script>' + html.slice(head.length), {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': policy, 'Cache-Control': 'no-store' },
      });
    }
    const result = await net.fetch(pathToFileURL(actual).href);
    const headers = new Headers(result.headers);
    headers.set('Content-Security-Policy', policy);
    headers.set('Cache-Control', 'no-store');
    return new Response(result.body, { headers });
  } catch { return new Response('无法读取成果文件', { status: 404 }); }
}
