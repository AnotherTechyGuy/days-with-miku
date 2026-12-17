import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { defaultDataDir, loadConfig, registerDataDir } from '../src/config.js';
import { transferData } from '../src/data-transfer.js';
import { request } from '../src/client.js';
import { startServer } from '../src/server.js';
import { WorkStore } from '../src/work/store.js';
import { releaseUpdates } from '../desktop/updates.js';
import { ControlledFactory, temporary, until } from './helpers.js';

test('maintenance refuses outstanding work and incorrect owners, then releases the lock when idle', async () => {
  const tmp = temporary(), dir = tmp.dir('state'), factory = new ControlledFactory();
  const service = await startServer(loadConfig(dir), factory);
  const stop = (pid = process.pid) => request(dir, '/maintenance', { pid });
  try {
    const health = await request<{ protocol: number; pid: number; version: string }>(dir, '/health');
    assert.equal(health.protocol, 1);
    assert.equal(health.pid, process.pid);
    assert.match(health.version, /^\d+\.\d+\.\d+$/);
    await assert.rejects(stop(-1), /后台已变化/);
    const session = service.work.createSession('user', 'test', tmp.dir('work'));
    await service.work.send(session.id, 'first');
    await service.work.send(session.id, 'second');
    await until(() => factory.pending.has(session.id));
    await assert.rejects(stop(), /暂缓/);
    factory.finish(session.id);
    await until(() => factory.inputs.length >= 2);
    await assert.rejects(stop(), /暂缓/);
    factory.finish(session.id);
    await service.work.wait(session.id);
    assert.deepEqual(await stop(), { accepted: true });
    await until(() => !existsSync(join(dir, 'server.lock')));
    assert.equal(existsSync(join(dir, 'server.json')), false);
  } finally { await service.close(); tmp.cleanup(); }
});

test('desktop exit asks before interrupting work and closes both active and queued runs on confirmation', async () => {
  const tmp = temporary(), dir = tmp.dir('state'), factory = new ControlledFactory();
  const service = await startServer(loadConfig(dir), factory);
  const exit = (confirmed = false) => request(dir, '/maintenance', {
    pid: process.pid, action: 'desktop-exit', owner: 'desktop', confirmed,
  });
  try {
    const session = service.work.createSession('user', 'test', tmp.dir('work'));
    await service.work.send(session.id, 'first');
    await service.work.send(session.id, 'second');
    await until(() => factory.pending.has(session.id));
    assert.deepEqual(await exit(), { accepted: false, busy: true });
    assert.ok(factory.pending.has(session.id));
    assert.deepEqual(await exit(true), { accepted: true });
    await until(() => !existsSync(join(dir, 'server.lock')));
    assert.equal(factory.pending.size, 0);
    assert.equal(factory.inputs.length, 1);
    const db = new WorkStore(join(dir, 'work.sqlite'));
    try { assert.equal(db.unfinished().length, 0); } finally { db.close(); }
  } finally { await service.close(); tmp.cleanup(); }
});

test('offline move preserves identity, rebases owned paths only, keeps backup separate and refuses unsafe destinations', async () => {
  const tmp = temporary(), fixed = tmp.dir('profile'), external = tmp.dir('external');
  const source = tmp.dir('旧数据'), moved = join(tmp.root, '新目录'), copy = join(tmp.root, 'backup');
  registerDataDir(source, fixed);
  const app = await startServer(loadConfig(source), new ControlledFactory());
  const originalId = app.work.companionId;
  const session = app.work.createSession('user', source, external);
  try {
    await assert.rejects(transferData('move', source, moved, fixed), /占用/);
    await app.close();
    const ref = join(tmp.dir('旧数据/sessions'), 'old.jsonl');
    writeFileSync(ref, '{"message":"unchanged"}');
    const db = new WorkStore(join(source, 'work.sqlite'));
    db.saveSession({ ...session, ref });
    db.close();
    writeFileSync(join(source, 'server.json'), '{}');
    writeFileSync(join(source, 'config.json'), JSON.stringify({ model: { apiKeyFile: join(source, 'api-key') } }));
    await assert.rejects(transferData('move', source, join(source, 'recursive'), fixed), /重叠/);
    await assert.rejects(transferData('move', source, external, fixed), /存在/);
    await assert.rejects(transferData('locate', '', external, fixed), /缺少/);
    await transferData('backup', source, copy, fixed);
    assert.equal(defaultDataDir(fixed), source);
    assert.equal(existsSync(join(copy, 'server.json')), false);
    assert.equal(existsSync(join(copy, 'server.lock')), false);
    await transferData('move', source, moved, fixed);
    assert.equal(defaultDataDir(fixed), moved);
    assert.ok(existsSync(ref));
    assert.equal(loadConfig(moved).model.apiKeyFile, join(moved, 'api-key'));
    const next = new WorkStore(join(moved, 'work.sqlite'));
    try {
      assert.equal(next.session(originalId)?.cwd, join(moved, 'companion-workspace'));
      assert.equal(next.session(session.id)?.ref, join(moved, 'sessions', 'old.jsonl'));
      assert.equal(next.session(session.id)?.cwd, external);
      assert.equal(next.session(session.id)?.title, source);
    } finally { next.close(); }
    await transferData('locate', '', copy, fixed);
    assert.equal(defaultDataDir(fixed), copy);
    const renamed = join(tmp.root, '用户手动搬走的目录');
    renameSync(copy, renamed);
    assert.throws(() => defaultDataDir(fixed), /不可用/);
    await transferData('locate', '', renamed, fixed);
    const recovered = defaultDataDir(fixed);
    assert.notEqual(renamed, recovered);
    const restored = new WorkStore(join(recovered, 'work.sqlite'));
    try { assert.equal(restored.session(session.id)?.ref, join(recovered, 'sessions', 'old.jsonl')); }
    finally { restored.close(); }
    const bad = mkdtempSync(join(tmp.root, 'invalid-'));
    writeFileSync(join(bad, 'work.sqlite'), 'not a database');
    await assert.rejects(transferData('locate', '', bad, fixed));
    assert.equal(defaultDataDir(fixed), recovered);
    assert.ok(readFileSync(join(renamed, 'sessions/old.jsonl'), 'utf8').includes('unchanged'));
  } finally { await app.close(); tmp.cleanup(); }
});

test('release update is opt-in, checks cached bytes, and waits for a successful shutdown', async () => {
  const tmp = temporary(), installer = join(tmp.root, 'fixture.exe');
  const version = '0.2.0', sha512 = createHash('sha512').update('fixture').digest('base64');
  const info = { version, files: [{ url: 'Days-with-Miku-Setup-0.2.0-x64.exe', sha512 }] };
  const prefs = {}, events: string[] = [];
  const updater = Object.assign(new EventEmitter(), {
    autoDownload: true, autoInstallOnAppQuit: true,
    async checkForUpdates() { return { isUpdateAvailable: true, updateInfo: info }; },
    async downloadUpdate() {
      writeFileSync(installer, 'fixture');
      updater.emit('update-downloaded', { ...info, downloadedFile: installer });
    },
    quitAndInstall() { events.push('install'); updater.emit('before-quit-for-update'); },
  });
  const updates = releaseUpdates(updater, () => prefs, (value: object) => Object.assign(prefs, value), () => {});
  try {
    assert.equal(updater.autoInstallOnAppQuit, false);
    assert.equal(updater.autoDownload, false);
    await updates.action('check');
    await updates.action('skip');
    assert.deepEqual(prefs, { skippedVersion: version });
    await updates.action('check');
    await updates.action('download');
    await assert.rejects(updates.install(async () => { throw Error('busy'); }), /busy/);
    writeFileSync(installer, 'tampered');
    const stop = async () => { events.push('stop'); };
    await assert.rejects(updates.install(stop), /校验失败/);
    assert.equal(events.length, 0);
    await updates.action('check');
    await updates.action('download');
    const install = updater.quitAndInstall;
    updater.quitAndInstall = () => { setImmediate(() => updater.emit('error', Error('failed'))); };
    await assert.rejects(updates.install(stop, () => events.push('exit')), /安装程序/);
    assert.deepEqual(events, ['stop']);
    assert.equal(updates.get().phase, 'error');
    assert.equal(updater.listenerCount('before-quit-for-update'), 0);
    updater.quitAndInstall = install;
    await updates.action('check');
    await updates.action('download');
    await updates.install(stop, () => events.push('exit'));
    assert.deepEqual(events, ['stop', 'stop', 'install', 'exit']);
    info.files[0]!.url = 'https://invalid.example/other.exe';
    const other = releaseUpdates(updater, () => ({}), () => {}, () => {});
    assert.equal((await other.action('check')).phase, 'error');
  } finally { tmp.cleanup(); }
});
