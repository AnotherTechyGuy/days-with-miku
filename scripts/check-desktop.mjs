// Launch the production Electron entry with a fresh local profile and no model calls.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { app } from 'electron';
import { request } from '../dist/client.js';

const profile = mkdtempSync(join(tmpdir(), 'miku-desktop-check-'));
app.setPath('userData', profile);
app.commandLine.appendSwitch('enable-unsafe-swiftshader');
process.env.MIKU_HOME = join(profile, 'state');

const deadline = Date.now() + 90000;
const timeout = setTimeout(() => { console.error('Desktop startup timed out'); app.exit(1); }, 100000);
app.once('browser-window-created', async (_event, window) => {
  let code = 1;
  try {
    await new Promise(resolve => window.webContents.once('did-finish-load', resolve));
    const page = window.webContents;
    while (!await page.executeJavaScript("document.querySelector('#loading').hidden && !!document.querySelector('[data-open=tasks]')")) {
      if (Date.now() > deadline) throw Error('Room or task controls did not load');
      await wait(200);
    }
    const ready = await page.executeJavaScript("window.miku.request('/health')");
    assert.equal(ready.status, 'ready');
    await page.executeJavaScript("document.querySelector('[data-open=tasks]').click()");
    assert.match(await page.executeJavaScript("document.querySelector('#ws').textContent"), /还没有交给她的事/);
    console.log('Desktop ready: room, preload, local backend and empty task list');
    code = 0;
  } catch (error) { console.error(error); }
  finally {
    await request(process.env.MIKU_HOME, '/shutdown', {}).catch(() => {});
    clearTimeout(timeout);
    app.exit(code);
  }
});
await import('../desktop/main.js');
