import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sceneAssets } from './scene-assets.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const mounts = [
  ['/assets/', await sceneAssets()],
  ['/three/', 'node_modules/three/build'],
  ['/addons/', 'node_modules/three/examples/jsm'],
  // Use the same relative voice URLs here and in the miku://app desktop shell.
  ['/scene/voice/', 'scene/voice'],
  ['/web/ui/', 'web/ui', 'voice-pack.js'],
  ['/web/media/voice/ja/', 'web/media/voice/ja'],
  ['/', 'scene'],
];
const types = { '.js': 'text/javascript', '.html': 'text/html; charset=utf-8',
  '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.glb': 'model/gltf-binary',
  '.webp':'image/webp', '.wav':'audio/wav' };
const port = Number(process.env.MIKU_SCENE_PORT || 4317);

createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://127.0.0.1');
    const path = decodeURIComponent(url.pathname);
    const [prefix, dir] = mounts.find(([start, , file]) => file ? path === start + file : path.startsWith(start));
    const base = resolve(root, dir);
    const file = resolve(base, path.slice(prefix.length) || 'index.html');
    if (!file.startsWith(base + sep) || !['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(403).end(); return;
    }
    const info = await stat(file);
    if (!info.isFile() || !types[extname(file)]) { response.writeHead(404).end(); return; }
    const headers = { 'Content-Type': types[extname(file)], 'Content-Length': info.size,
      'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' };
    response.writeHead(200, headers);
    if (request.method === 'HEAD') response.end();
    else createReadStream(file).on('error', () => response.destroy()).pipe(response);
  } catch { response.writeHead(404).end(); }
}).listen(port, '127.0.0.1', () => console.log('Days with Miku  http://127.0.0.1:' + port));

