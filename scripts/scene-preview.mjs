import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sceneAssets } from './scene-assets.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const mounts = [
  ['/performance/', 'scene-assets/rehearsal'],
  ['/assets/', await sceneAssets()],
  ['/three/', 'node_modules/three/build'],
  ['/addons/', 'node_modules/three/examples/jsm'],
  ['/', 'scene'],
];
const types = { '.js': 'text/javascript', '.html': 'text/html; charset=utf-8',
  '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.glb': 'model/gltf-binary',
  '.webp':'image/webp', '.mp4': 'video/mp4' };
const port = Number(process.env.MIKU_SCENE_PORT || 4317);

createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://127.0.0.1');
    const path = ['/previews/night-circuit.mp4', '/previews/fufu-idle.glb'].includes(url.pathname)
      ? url.pathname.replace('/previews/', '/assets/') : decodeURIComponent(url.pathname);
    const [prefix, dir] = mounts.find(([start]) => path.startsWith(start));
    const base = resolve(root, dir);
    const file = resolve(base, path.slice(prefix.length) || 'index.html');
    if (!file.startsWith(base + sep) || !['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(403).end(); return;
    }
    const info = await stat(file);
    if (!info.isFile() || !types[extname(file)]) { response.writeHead(404).end(); return; }
    const headers = { 'Content-Type': types[extname(file)], 'Content-Length': info.size,
      'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' };
    let range;
    if (extname(file) === '.mp4') {
      headers['Accept-Ranges'] = 'bytes';
      const match = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? '');
      if (request.method === 'GET' && match && (match[1] || match[2])) {
        const start = match[1] ? Number(match[1]) : Math.max(0, info.size - Number(match[2]));
        const end = match[1] && match[2] ? Math.min(Number(match[2]), info.size-1) : info.size-1;
        if (start > end) {
          response.writeHead(416, {'Content-Range': 'bytes */'+info.size}).end();
          return;
        }
        range = {start,end};
        headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`;
        headers['Content-Length'] = end-start+1;
      }
    }
    response.writeHead(range ? 206 : 200, headers);
    if (request.method === 'HEAD') response.end();
    else createReadStream(file, range).on('error', () => response.destroy()).pipe(response);
  } catch { response.writeHead(404).end(); }
}).listen(port, '127.0.0.1', () => console.log('Days with Miku  http://127.0.0.1:' + port));

