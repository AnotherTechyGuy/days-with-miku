// Windows shell. Owns the window, starts or joins the user's backend, and relays the
// product protocol to the page. The page never sees the backend token.
import { app, BrowserWindow, dialog, ipcMain, net, protocol, session, shell } from 'electron';
import { spawn } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { loadConfig } from '../dist/config.js';
import { closePreview, openPreview, resultOpenPath, servePreview } from './preview.js';
import { events, request } from '../dist/client.js';

const root = fileURLToPath(new URL('../', import.meta.url));
// Own name, so preferences live in their own user-data folder.
app.setName('Days with Miku');
const config = loadConfig();
const prefsPath = () => join(app.getPath('userData'), 'desktop.json');
const audio = new Set(['.mp3', '.ogg', '.flac', '.wav', '.m4a', '.aac', '.opus']);

function prefs() {
  try { return JSON.parse(readFileSync(prefsPath(), 'utf8')); } catch { return {}; }
}
function savePrefs(value) {
  const next = { ...prefs(), ...value };
  writeFileSync(prefsPath(), JSON.stringify(next, null, 2));
  return next;
}
const bundledMusic = join(root, 'music');
const musicFolder = () => prefs().musicFolder || bundledMusic;

// The backend outlives the window. Join a running one, otherwise start it detached.
async function ensureBackend() {
  try { await request(config.dataDir, '/health'); return; } catch { /* start below */ }
  const log = openSync(resolve(config.dataDir, 'server.log'), 'a');
  const child = spawn(process.execPath, [join(root, 'dist/server.js')], {
    detached: true, windowsHide: true, stdio: ['ignore', log, log],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', MIKU_HOME: config.dataDir },
  });
  closeSync(log);
  child.unref();
  for (let i = 0; i < 150; i++) {
    await wait(100);
    try { await request(config.dataDir, '/health'); return; } catch { /* not ready */ }
  }
  throw new Error('后台没有启动，请查看 ' + resolve(config.dataDir, 'server.log'));
}

// miku://app/<mount>/<path>: the page, the scene engine, the locked scene bundle, Three.js and music.
function mounts() {
  const lock = JSON.parse(readFileSync(join(root, 'scene-assets.lock.json'), 'utf8'));
  return {
    web: join(root, 'web'), scene: join(root, 'scene'), assets: join(root, 'scene-assets', lock.bundle),
    three: join(root, 'node_modules/three/build'), addons: join(root, 'node_modules/three/examples/jsm'),
    pdfjs: join(root, 'node_modules/pdfjs-dist'), syntax: join(root,'node_modules/@highlightjs/cdn-assets/es'),
    videojs: join(root, 'node_modules/@videojs/cdn'), csv: join(root, 'node_modules/papaparse'),
    fonts: join(root, 'node_modules/@fontsource/noto-sans-sc'),
  };
}
protocol.registerSchemesAsPrivileged([{ scheme: 'miku', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }]);

function serve() {
  const base = mounts();
  // Only the desktop document can use the ordinary copy-to-clipboard permission.
  session.defaultSession.setPermissionCheckHandler((_contents, permission, origin) =>
    permission === 'clipboard-sanitized-write' && origin === 'miku://app');
  session.defaultSession.setPermissionRequestHandler((_contents, permission, answer, details) =>
    answer(permission === 'clipboard-sanitized-write' && details.isMainFrame && details.requestingUrl === 'miku://app/web/index.html'));
  protocol.handle('miku', async requestInfo => {
    const url = new URL(requestInfo.url);
    if (url.hostname !== 'app') return servePreview(requestInfo);
    const [mount, ...rest] = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    const dir = url.pathname === '/dist/preview.js' ? join(root, 'dist') :
      mount === 'music' ? musicFolder() : Object.hasOwn(base, mount) && base[mount];
    if (!dir) return new Response('not found', { status: 404 });
    const file = resolve(dir, rest.join('/') || 'index.html');
    if (!file.startsWith(resolve(dir) + sep)) return new Response('forbidden', { status: 403 });
    if (mount === 'music' && !audio.has(extname(file).toLowerCase())) return new Response('forbidden', { status: 403 });
    const response = await net.fetch(pathToFileURL(file).href, { headers: requestInfo.headers });
    const headers = new Headers(response.headers);
    headers.set('Content-Security-Policy', "frame-ancestors 'none'");
    headers.set('Cross-Origin-Resource-Policy', 'same-origin');
    return new Response(response.body, { status: response.status, headers });
  });
}

function relay(window, abort) {
  void events(config.dataDir, event => { if (!window.isDestroyed()) window.webContents.send('api:event', event); },
    abort.signal, connected => { if (!window.isDestroyed()) window.webContents.send('api:connection', connected); });

}

function handle(channel, action) {
  ipcMain.handle(channel, (event, ...args) => {
    if (event.senderFrame !== event.sender.mainFrame || event.senderFrame?.url !== 'miku://app/web/index.html') throw Error('请求来源无效');
    return action(event, ...args);
  });
}

handle('api:request', async (_event, path, body) => {
  if (typeof path !== 'string' || !path.startsWith('/')) throw new Error('无效的请求路径');
  return request(config.dataDir, path, body, 60000);
});
handle('music:list', async () => {
  const folder = musicFolder();
  try {
    const names = (await readdir(folder, { withFileTypes: true }))
      .filter(entry => entry.isFile() && audio.has(extname(entry.name).toLowerCase())).map(entry => entry.name).sort();
    if (relative(bundledMusic, folder) === '') {
      const playlist = await readFile(join(bundledMusic, 'playlist.m3u8'), 'utf8').catch(() => '');
      const remaining = new Set(names);
      const ordered = playlist.split(/\r?\n/).filter(name => remaining.delete(name));
      return { folder, files: [...ordered, ...remaining] };
    }
    return { folder, files: names };
  } catch { return { folder, files: [] }; }
});
handle('music:choose', async event => {
  const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { properties: ['openDirectory'], defaultPath: musicFolder() });
  if (!result.canceled && result.filePaths[0]) savePrefs({ musicFolder: result.filePaths[0] });
  return musicFolder();
});
handle('files:pick', async event => {
  const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { properties: ['openFile', 'multiSelections'] });
  return result.canceled ? [] : result.filePaths;
});
handle('files:capture', async (event, rect) => {
  const image = await event.sender.capturePage(rect);
  const file = join(app.getPath('temp'), `miku-annotation-${Date.now()}.png`);
  writeFileSync(file, image.toPNG());
  return file;
});
handle('preview:open', (event, taskId, selected, runId) => openPreview(event.sender.id, path => request(config.dataDir, path), taskId, selected, runId));
handle('preview:open-path', async (_event, taskId, file, runId, folder) => {
  const target = await resultOpenPath(path => request(config.dataDir,path),taskId,file,runId);
  if (folder) return shell.showItemInFolder(target);
  const error = await shell.openPath(target);
  if (error) throw Error(error);
});
handle('preview:close', (_event, url) => closePreview(url));
handle('shell:open', async (_event, target) => {
  if (typeof target !== 'string') return;
  if (/^https?:\/\//.test(target)) return shell.openExternal(target);
  if (existsSync(target)) return shell.openPath(target);
  throw new Error('找不到 ' + target);
});
handle('shell:show', async (_event, target) => { if (typeof target === 'string' && existsSync(target)) shell.showItemInFolder(target); });
handle('app:info', async () => ({ dataDir: config.dataDir, version: app.getVersion() }));
handle('prefs:get', async () => prefs());
handle('prefs:set', async (_event, value) => savePrefs(value && typeof value === 'object' ? value : {}));

async function open() {
  const window = new BrowserWindow({
    width: 1600, height: 900, minWidth: 960, minHeight: 540, backgroundColor: '#0d1220', title: 'Days with Miku',
    autoHideMenuBar: true, show: false,
    webPreferences: { preload: join(root, 'desktop/preload.cjs'), contextIsolation: true, sandbox: true, backgroundThrottling: true, autoplayPolicy: 'no-user-gesture-required' },
  });
  window.once('ready-to-show', () => window.show());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-frame-navigate', event => {
    const url = new URL(event.url);
    const allowed = event.isMainFrame ? url.href === 'miku://app/web/index.html' :
      url.protocol === 'miku:' && url.hostname.startsWith('result-');
    if (!allowed) event.preventDefault();
  });
  const owner = window.webContents.id;
  let stream;
  const release = () => { stream?.abort(); closePreview(owner); };
  window.webContents.on('did-finish-load', () => {
    release(); stream = new AbortController(); relay(window, stream);
  });
  window.on('closed', release);
  await window.loadURL('miku://app/web/index.html');
}

app.whenReady().then(async () => {
  serve();
  try { await ensureBackend(); }
  catch (error) { dialog.showErrorBox('Days with Miku', String(error.message ?? error)); }
  await open();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) void open(); });
});
// Closing the window leaves the backend and its workers running.
app.on('window-all-closed', () => app.quit());
