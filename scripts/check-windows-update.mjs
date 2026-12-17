import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app } from 'electron';
import updater from 'electron-updater';
import { releaseUpdates } from '../desktop/updates.js';

const profile = mkdtempSync(join(tmpdir(), 'miku-update-'));
app.setPath('userData', profile);
process.env.LOCALAPPDATA = profile;
app.whenReady().then(async () => {
  const version = '99.0.0', name = 'Days-with-Miku-Setup-' + version + '-x64.exe';
  const bytes = Buffer.from('local update fixture, not executable');
  const sha512 = createHash('sha512').update(bytes).digest('base64');
  const server = createServer((request, response) => {
    if (request.url.startsWith('/latest.yml')) response.end(JSON.stringify({ version, path: name, sha512,
      files: [{ url: name, sha512, size: bytes.length }] }));
    else if (request.url === '/' + name) response.writeHead(200, { 'Content-Length': bytes.length }).end(bytes);
    else response.writeHead(404).end();
  });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const client = new updater.NsisUpdater();
    client.forceDevUpdateConfig = true;
    client.disableDifferentialDownload = true;
    const config = join(profile, 'dev-app-update.yml');
    writeFileSync(config, 'provider: generic\nurl: http://127.0.0.1:' + server.address().port + '/\nupdaterCacheDirName: cache\n');
    client.updateConfigPath = config;
    const updates = releaseUpdates(client, () => ({}), () => {}, () => {});
    assert.equal((await updates.action('check')).phase, 'available');
    assert.equal((await updates.action('download')).phase, 'ready');
    await assert.rejects(updates.install(async () => { throw Error('busy'); }), /busy/);
    assert.equal(updates.get().phase, 'ready');
    console.log('NSIS 更新器通过：本地清单、手动下载、校验、忙时拒绝安装。');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  } finally { server.close(); }
});
