// Windows shell. Owns the window, starts or joins the user's backend, and relays the
// product protocol to the page. The page never sees the backend token.
import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } from 'electron';
import { spawn } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { loadConfig } from '../dist/config.js';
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
const musicFolder = () => prefs().musicFolder || app.getPath('music');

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
    fonts: join(root, 'node_modules/@fontsource/noto-sans-sc'),
  };
}
protocol.registerSchemesAsPrivileged([{ scheme: 'miku', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }]);

function serve() {
  const base = mounts();
  protocol.handle('miku', requestInfo => {
    const url = new URL(requestInfo.url);
    const [mount, ...rest] = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if (mount === 'local') {
      // A reported result file, or a file next to it that the page references.
      const file = resolve(rest.join('/'));
      const allowed = [...previewable].some(path => file === path || file.startsWith(dirname(path) + sep));
      return allowed ? net.fetch(pathToFileURL(file).toString()) : new Response('forbidden', { status: 403 });
    }
    const dir = mount === 'music' ? musicFolder() : base[mount];
    if (!dir) return new Response('not found', { status: 404 });
    const file = resolve(dir, rest.join('/') || 'index.html');
    if (!file.startsWith(resolve(dir) + sep)) return new Response('forbidden', { status: 403 });
    if (mount === 'music' && !audio.has(extname(file).toLowerCase())) return new Response('forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString(), { headers: requestInfo.headers });
  });
}

function relay(window) {
  const abort = new AbortController();
  void events(config.dataDir, event => { if (!window.isDestroyed()) window.webContents.send('api:event', event); },
    abort.signal, connected => { if (!window.isDestroyed()) window.webContents.send('api:connection', connected); });
  window.on('closed', () => abort.abort());
}

ipcMain.handle('api:request', async (_event, path, body) => {
  if (typeof path !== 'string' || !path.startsWith('/')) throw new Error('无效的请求路径');
  return request(config.dataDir, path, body, 60000);
});
ipcMain.handle('music:list', async () => {
  const folder = musicFolder();
  try {
    const names = (await readdir(folder, { withFileTypes: true }))
      .filter(entry => entry.isFile() && audio.has(extname(entry.name).toLowerCase())).map(entry => entry.name).sort();
    return { folder, files: names };
  } catch { return { folder, files: [] }; }
});
ipcMain.handle('music:choose', async event => {
  const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { properties: ['openDirectory'], defaultPath: musicFolder() });
  if (!result.canceled && result.filePaths[0]) savePrefs({ musicFolder: result.filePaths[0] });
  return musicFolder();
});
ipcMain.handle('files:pick', async event => {
  const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { properties: ['openFile', 'multiSelections'] });
  return result.canceled ? [] : result.filePaths;
});
ipcMain.handle('files:capture', async (event, rect) => {
  const image = await event.sender.capturePage(rect);
  const file = join(app.getPath('temp'), `miku-annotation-${Date.now()}.png`);
  writeFileSync(file, image.toPNG());
  return file;
});
// Result previews: the page may load only files a finished task reported writing.
const previewable = new Set();
ipcMain.handle('preview:allow', async (_event, paths) => {
  for (const path of Array.isArray(paths) ? paths : []) if (typeof path === 'string') previewable.add(resolve(path));
});
ipcMain.handle('shell:open', async (_event, target) => {
  if (typeof target !== 'string') return;
  if (/^https?:\/\//.test(target)) return shell.openExternal(target);
  if (existsSync(target)) return shell.openPath(target);
  throw new Error('找不到 ' + target);
});
ipcMain.handle('shell:show', async (_event, target) => { if (typeof target === 'string' && existsSync(target)) shell.showItemInFolder(target); });
// A saved model connection applies when the backend starts again.
ipcMain.handle('backend:restart', async () => {
  await request(config.dataDir, '/shutdown', {}).catch(() => {});
  for (let i = 0; i < 100; i++) {
    await wait(100);
    try { await request(config.dataDir, '/health', undefined, 500); } catch { break; }
  }
  await ensureBackend();
});
ipcMain.handle('app:info', async () => ({ dataDir: config.dataDir, version: app.getVersion() }));
ipcMain.handle('prefs:get', async () => prefs());
ipcMain.handle('prefs:set', async (_event, value) => savePrefs(value && typeof value === 'object' ? value : {}));

async function open() {
  const window = new BrowserWindow({
    width: 1600, height: 900, minWidth: 960, minHeight: 540, backgroundColor: '#0d1220', title: 'Days with Miku',
    autoHideMenuBar: true, show: false,
    webPreferences: { preload: join(root, 'desktop/preload.cjs'), contextIsolation: true, sandbox: true, backgroundThrottling: true, autoplayPolicy: 'no-user-gesture-required' },
  });
  window.once('ready-to-show', () => window.show());
  relay(window);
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
