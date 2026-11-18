import assert from 'node:assert/strict';
import { fork, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { answer, fixture, type Packet } from './model-fixture.js';
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { PiFactory, type HarnessEvent } from '../src/harness/index.js';
import { WorkService } from '../src/work/index.js';
import { startServer } from '../src/server.js';
import { request } from '../src/client.js';
import type { MessageReceipt, SessionRecord } from '../src/protocol.js';
import { until } from './helpers.js';

// Same installed version, real CLI process vs our real SDK process. Scripted local
// responses control failure timing and tool choices; this is not a model-quality score.
class NativeCli {
  child: ChildProcessWithoutNullStreams;
  events: Packet[] = [];
  private pending = new Map<string, { resolve(value: any): void; reject(error: Error): void }>();
  private sequence = 0;
  private stderr = '';
  private exited: Promise<void>;
  constructor(cwd: string, dataDir: string, args: string[] = []) {
    this.child = spawn(process.execPath, [fileURLToPath(new URL('../node_modules/@earendil-works/pi-coding-agent/dist/cli.js', import.meta.url)),
      '--mode', 'rpc', '--offline', '--provider', 'fixture', '--model', 'fixture', '--session-dir', join(dataDir, 'cli-history'), ...args],
    { cwd, windowsHide: true, env: { ...process.env, PI_CODING_AGENT_DIR: join(dataDir, 'pi') }, stdio: ['pipe', 'pipe', 'pipe'] });
    let buffer = '';
    this.child.stdout.on('data', bytes => {
      buffer += bytes.toString(); let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
        if (!line.trim()) continue;
        let event: Packet; try { event = JSON.parse(line); } catch { continue; }
        if (event.type === 'response') {
          const handler = this.pending.get(event.id); this.pending.delete(event.id);
          if (event.success) handler?.resolve(event.data); else handler?.reject(new Error(event.error));
        } else this.events.push(event);
      }
    });
    this.child.stderr.on('data', bytes => { this.stderr += bytes.toString(); });
    this.exited = new Promise(resolve => this.child.once('exit', code => {
      for (const pending of this.pending.values()) pending.reject(new Error(`CLI exited ${code}: ${this.stderr}`));
      this.pending.clear(); resolve();
    }));
  }
  request(type: string, data: Packet = {}): Promise<any> {
    const id = String(++this.sequence);
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.child.stdin.write(JSON.stringify({ id, type, ...data }) + '\n'); });
  }
  async run(message: string, images?: Packet[]) {
    const start = this.events.length;
    await this.request('prompt', { message, images });
    await until(() => this.events.slice(start).some(event => event.type === 'agent_settled'), 45000);
    const events = this.events.slice(start);
    const last = events.findLast(event => event.type === 'message_end' && event.message.role === 'assistant')?.message;
    return { text: last?.content.filter((part: Packet) => part.type === 'text').map((part: Packet) => part.text).join('\n'), last, events };
  }
  async close() {
    if (this.child.exitCode !== null) return;
    this.child.kill('SIGTERM');
    const force = setTimeout(() => this.child.kill('SIGKILL'), 1000);
    try { await this.exited; } finally { clearTimeout(force); }
  }
}

test('same-scene CLI parity: native defaults and configured retries, HTTP stream idle failure', { timeout: 90000 }, async () => {
  for (const settings of [{}, { retry: { maxRetries: 1, baseDelayMs: 5 } }, { retry: { enabled: false } }, { retry: { maxRetries: 1, baseDelayMs: 5 }, httpIdleTimeoutMs: 1000 }]) {
    const stall = 'httpIdleTimeoutMs' in settings;
    const f = await fixture(settings, (_input, response) => {
      if (stall) { response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.write('data: {"id":"fixture","choices":[{"index":0,"delta":{"role":"assistant","content":"partial"},"finish_reason":null}]}\n\n'); }
      else { response.writeHead(429, { 'Content-Type': 'application/json' }); response.end(JSON.stringify({ error: { message: 'rate limit fixture' } })); }
    });
    const factory = new PiFactory(f.config), events: HarnessEvent[] = [];
    const cli = new NativeCli(f.cwd, f.config.dataDir);
    try {
      const session = await factory.open({ id: 'sdk', cwd: f.cwd, onEvent: event => events.push(event) });
      const sdkStart = f.requests.length;
      await assert.rejects(session.run('SAME_FAILURE'));
      const sdkCount = f.requests.length - sdkStart;
      const cliStart = f.requests.length;
      const native = await cli.run('SAME_FAILURE');
      assert.equal(native.last.stopReason, 'error');
      const cliCount = f.requests.length - cliStart;
      assert.equal(sdkCount, cliCount, JSON.stringify(settings));
      assert.equal(sdkCount, settings.retry?.enabled === false ? 1 : (settings.retry?.maxRetries ?? 3) + 1);
      assert.equal(events.filter(event => event.type === 'status' && event.text.includes('重试')).length, native.events.filter(event => event.type === 'auto_retry_start').length);
      if (!Object.keys(settings).length) {
        assert.equal(native.events.find(event => event.type === 'auto_retry_start')?.delayMs, 2000);
        assert.ok(events.some(event => event.type === 'status' && event.text.includes('等待 2 秒')));
      }
    } finally { await factory.close(); await cli.close(); await f.close(); }
  }
});

test('same-scene CLI parity: tools, thinking, text/image attachments and explicit confirmation', { timeout: 30000 }, async () => {
  const f = await fixture({ defaultTools: ['read', 'write', 'edit', 'powershell', 'find'] }, (input, response) => {
    const turn = input.messages.slice(input.messages.findLastIndex((message: Packet) => message.role === 'user'));
    answer(response, turn.some((message: Packet) => message.role === 'tool') ? 'FILE_WRITTEN' : { name: 'write', args: { path: 'result.txt', content: 'NATIVE_TOOL_RESULT' } });
  });
  writeFileSync(join(f.tmp.dir('state/pi/extensions'), 'confirm.ts'), `export default pi => {
    pi.registerCommand('confirm-fixture', {description:'fixture', handler: async (_,ctx) => {ctx.ui.notify((await ctx.ui.confirm('Confirm fixture','Continue?')) ? 'ACCEPTED' : 'DECLINED');}});
  };`);
  const textFile = join(f.cwd, 'attached.txt'), imageFile = join(f.cwd, 'attached.png');
  writeFileSync(textFile, 'ATTACHED_TEXT');
  writeFileSync(imageFile, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'));
  const events: HarnessEvent[] = [], factory = new PiFactory(f.config), cli = new NativeCli(f.cwd, f.config.dataDir);
  try {
    const sdk = await factory.open({ id: 'sdk', cwd: f.cwd, thinking: 'high', onEvent: event => events.push(event) });
    const sdkResult = await sdk.run('ATTACHMENTS', [textFile, imageFile]);
    const sdkWire = f.requests[0]!;
    assert.equal(readFileSync(join(f.cwd, 'result.txt'), 'utf8'), 'NATIVE_TOOL_RESULT');
    await cli.request('set_thinking_level', { level: 'high' });
    // File processing itself is the installed CLI's implementation, also used by our seam.
    const nativeFiles = await import('../node_modules/@earendil-works/pi-coding-agent/dist/cli/file-processor.js');
    const files = await nativeFiles.processFileArguments([textFile, imageFile]);
    const start = f.requests.length;
    const cliResult = await cli.run(files.text + 'ATTACHMENTS', files.images);
    assert.equal(sdkResult.text, cliResult.text);
    const cliWire = f.requests[start]!;
    assert.deepEqual(sdkWire.tools, cliWire.tools);
    assert.deepEqual(sdkWire.messages.find((message: Packet) => message.role === 'user'), cliWire.messages.find((message: Packet) => message.role === 'user'));
    assert.equal(sdkWire.reasoning_effort, cliWire.reasoning_effort);
    assert.deepEqual((await sdk.inspect!()).thinkingLevels, (await cli.request('get_available_thinking_levels')).levels);
    const pending = sdk.run('/confirm-fixture');
    await until(() => events.some(event => event.type === 'interaction'));
    const dialog = events.find(event => event.type === 'interaction'); assert.ok(dialog?.type === 'interaction');
    sdk.answer!(dialog.interaction.id, false); await pending;
    const cliStart = cli.events.length;
    const command = cli.request('prompt', { message: '/confirm-fixture' });
    await until(() => cli.events.slice(cliStart).some(event => event.type === 'extension_ui_request' && event.method === 'confirm'));
    const nativeDialog = cli.events.slice(cliStart).find(event => event.type === 'extension_ui_request' && event.method === 'confirm')!;
    cli.child.stdin.write(JSON.stringify({ type: 'extension_ui_response', id: nativeDialog.id, confirmed: false }) + '\n');
    await command;
    assert.ok(events.some(event => event.type === 'notice' && event.text === 'DECLINED'));
    assert.ok(cli.events.slice(cliStart).some(event => event.type === 'extension_ui_request' && event.method === 'notify' && event.message === 'DECLINED'));
  } finally { await factory.close(); await cli.close(); await f.close(); }
});

test('same-scene CLI parity: automatic compaction still returns the actual final assistant reply; manual compaction and branch continue', { timeout: 30000 }, async () => {
  const f = await fixture({ compaction: { reserveTokens: 1024, keepRecentTokens: 128 } });
  writeFileSync(join(f.tmp.dir('state/pi/extensions'), 'compact.ts'), `export default pi => pi.on('session_before_compact', event => ({ compaction: {
    summary: 'NATIVE_COMPACTION_SUMMARY', firstKeptEntryId: event.preparation.firstKeptEntryId, tokensBefore: event.preparation.tokensBefore } }));`);
  const seed = (directory: string) => {
    const manager = SessionManager.create(f.cwd, directory);
    for (let index = 0; index < 8; index++) {
      manager.appendMessage({ role: 'user', content: 'LONG_HISTORY_' + index + ' '.repeat(1000), timestamp: 1 });
      manager.appendMessage({ role: 'assistant', content: [{ type: 'text', text: 'PREVIOUS_REPLY_' + index }], api: 'openai-completions', provider: 'fixture', model: 'fixture',
        usage: { input: 65000, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 65001, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: 'stop', timestamp: 2 });
    }
    return manager.getSessionFile()!;
  };
  const ref = seed(f.tmp.dir('sdk-seed')), cliRef = seed(f.tmp.dir('cli-seed'));
  const factory = new PiFactory(f.config), events: HarnessEvent[] = [], cli = new NativeCli(f.cwd, f.config.dataDir, ['--session', cliRef]);
  try {
    const sdk = await factory.open({ id: 'sdk', cwd: f.cwd, ref, onEvent: event => events.push(event) });
    const result = await sdk.run('AFTER_COMPACTION');
    const native = await cli.run('AFTER_COMPACTION');
    assert.equal(result.text, 'FINAL_FIXTURE'); assert.equal(result.text, native.text);
    assert.ok(events.some(event => event.type === 'status' && event.text.includes('整理上下文')));
    assert.ok(native.events.some(event => event.type === 'compaction_end'));
    assert.match(readFileSync(ref, 'utf8'), /NATIVE_COMPACTION_SUMMARY/);
    assert.doesNotMatch(readFileSync(ref, 'utf8'), /此输入已由扩展处理/);
    await sdk.run('NEXT'); await cli.run('NEXT');
    assert.equal(await sdk.compact!(), (await cli.request('compact')).summary);
    const details = await sdk.inspect!();
    const entry = details.entries.findLast(entry => entry.role === 'assistant')!;
    const branch = await sdk.fork!(entry.id);
    assert.notEqual(branch.ref, ref); assert.ok(existsSync(branch.ref));
    const child = await factory.open({ id: 'branch', cwd: f.cwd, ref: branch.ref, onEvent() {} });
    assert.equal((await child.run('BRANCHED')).text, 'FINAL_FIXTURE');
    assert.doesNotMatch(readFileSync(ref, 'utf8'), /BRANCHED/);
  } finally { await factory.close(); await cli.close(); await f.close(); }
});

test('process isolation: runtime survives turns, crash and blocking extension stay local, repeated stop permits continuation', { timeout: 30000 }, async () => {
  const f = await fixture();
  const pidFile = join(f.tmp.root, 'pids.txt');
  writeFileSync(join(f.tmp.dir('state/pi/extensions'), 'process.ts'), `import {appendFileSync} from 'node:fs'; export default pi => {
    pi.registerCommand('pid', {description:'pid',handler:(_,ctx)=>ctx.ui.notify('PID='+process.pid)});
    pi.registerCommand('crash', {description:'crash',handler:()=>process.exit(17)});
    pi.registerCommand('hold', {description:'hold',handler:(_,ctx)=>{ctx.ui.notify('HOLDING'); return new Promise(()=>{});}});
    pi.registerCommand('block', {description:'block',handler:()=>{appendFileSync(${JSON.stringify(pidFile)}, String(process.pid)+'\\n'); while(true){} }});
  };`);
  const factory = new PiFactory(f.config), work = new WorkService({ dataDir: f.config.dataDir, companionPrompt: 'MAIN', factory, notifyCompanion: false });
  try {
    const one = work.createSession('user', 'one', f.cwd), two = work.createSession('user', 'two', f.cwd);
    const first = await work.send(one.id, '/pid'); await work.wait(one.id);
    const again = await work.send(one.id, '/pid'); await work.wait(one.id);
    const other = await work.send(two.id, '/pid'); await work.wait(two.id);
    const pid = (id: string) => work.getRun(id).notices?.find(item => item.text.startsWith('PID='))?.text;
    assert.equal(pid(first.runId), pid(again.runId)); assert.notEqual(pid(first.runId), pid(other.runId));
    const ref = work.getSession(one.id).ref;
    const blocked = await work.send(one.id, '/block'); await until(() => existsSync(pidFile));
    await work.send(two.id, 'OTHER_SESSION'); await work.wait(two.id);
    const stopped = work.stop(one.id).catch(() => {});
    await new Promise(resolve => setTimeout(resolve, 50));
    await work.stop(one.id); await stopped;
    assert.equal(work.getRun(blocked.runId).status, 'stopped');
    assert.throws(() => process.kill(Number(readFileSync(pidFile, 'utf8').trim()), 0));
    await work.send(one.id, 'AFTER_STOP'); await work.wait(one.id);
    assert.equal(work.getSession(one.id).ref, ref);
    const held = await work.send(one.id, '/hold');
    await until(() => Boolean(work.getRun(held.runId).notices?.some(item => item.text === 'HOLDING')));
    const soft = work.stop(one.id).catch(() => {});
    await new Promise(resolve => setTimeout(resolve, 50));
    await work.stop(one.id); await soft;
    assert.equal(work.getRun(held.runId).status, 'stopped');
    const crash = await work.send(one.id, '/crash'); await work.wait(one.id);
    assert.equal(work.getRun(crash.runId).status, 'failed');
    const after = await work.send(one.id, 'AFTER_CRASH'); await work.wait(one.id);
    assert.equal(work.getRun(after.runId).result, 'FINAL_FIXTURE');
  } finally { await work.close(); await f.close(); }
});

test('Pi API-key login is global and existing session processes observe login/logout without losing history', { timeout: 30000 }, async () => {
  const f = await fixture();
  const models = JSON.parse(readFileSync(join(f.pi, 'models.json'), 'utf8'));
  const provider = models.providers.fixture; delete provider.apiKey;
  writeFileSync(join(f.pi, 'models.json'), JSON.stringify({ providers: { deepseek: provider } }));
  f.config.model = { provider: 'deepseek', model: 'fixture' };
  const factory = new PiFactory(f.config);
  try {
    assert.ok((await factory.getLoginProviders()).some(provider => provider.id === 'deepseek' && provider.methods.includes('api_key')));
    const sdk = await factory.open({ id: 'before-login', cwd: f.cwd, onEvent() {} });
    let asked = false;
    await factory.login('deepseek', 'api_key', { signal: new AbortController().signal, notify() {}, ask: async question => {
      asked = true; assert.equal(question.secret, true); return 'FIXTURE_NATIVE_LOGIN_KEY';
    } });
    assert.equal(asked, true);
    assert.match(readFileSync(join(f.pi, 'auth.json'), 'utf8'), /FIXTURE_NATIVE_LOGIN_KEY/);
    assert.equal((await sdk.run('AFTER_GLOBAL_LOGIN')).text, 'FINAL_FIXTURE');
    const worker = await factory.open({ id: 'worker', cwd: f.cwd, onEvent() {} });
    assert.equal((await worker.run('SHARED_LOGIN')).text, 'FINAL_FIXTURE');
    await factory.logout('deepseek');
    assert.doesNotMatch(readFileSync(join(f.pi, 'auth.json'), 'utf8'), /FIXTURE_NATIVE_LOGIN_KEY/);
    await assert.rejects(sdk.run('AFTER_GLOBAL_LOGOUT'), /API key|auth|credential|login/i);
    assert.match(await factory.readHistory(sdk.ref), /AFTER_GLOBAL_LOGIN/);
  } finally { await factory.close(); await f.close(); }
});

test('project trust, project settings, native extension diagnostics and invalid attachments remain recoverable', { timeout: 30000 }, async () => {
  const f = await fixture();
  const project = f.tmp.dir('project/.pi');
  writeFileSync(join(project, 'settings.json'), JSON.stringify({ defaultTools: ['read'], defaultThinkingLevel: 'low', compaction: { enabled: false } }));
  writeFileSync(join(project, 'APPEND_SYSTEM.md'), 'PROJECT_APPEND_SETTING');
  const extensionPath = join(f.tmp.dir('project/.pi/extensions'), 'broken.ts');
  writeFileSync(extensionPath, 'throw new Error("BROKEN_EXTENSION_DIAGNOSTIC");');
  const factory = new PiFactory(f.config);
  const work = new WorkService({ dataDir: f.config.dataDir, companionPrompt: 'main', factory, notifyCompanion: false });
  const unsubscribe = work.subscribe(event => {
    if (event.type === 'interaction' && event.interaction?.title.includes('Trust project folder?')) {
      const option = event.interaction.options?.find(option => option.label === 'Trust');
      work.answer(event.sessionId, event.interaction.id, option?.value);
    }
  });
  try {
    const user = work.createSession('user', 'project settings', f.cwd);
    const run = await work.send(user.id, 'TRUSTED_PROJECT'); await work.wait(user.id);
    assert.equal(work.getRun(run.runId).status, 'failed');
    assert.match(JSON.stringify(work.getRun(run.runId).notices), /BROKEN_EXTENSION_DIAGNOSTIC/);
    const brokenCli = new NativeCli(f.cwd, f.config.dataDir);
    try { await assert.rejects(brokenCli.run('TRUSTED_PROJECT'), /BROKEN_EXTENSION_DIAGNOSTIC/); }
    finally { await brokenCli.close(); }
    writeFileSync(extensionPath, 'export default () => {};');
    const repaired = await work.send(user.id, 'TRUSTED_PROJECT'); await work.wait(user.id);
    assert.equal(work.getRun(repaired.runId).status, 'returned', work.getRun(repaired.runId).error);
    assert.match(JSON.stringify(f.requests.at(-1)), /PROJECT_APPEND_SETTING/);
    assert.equal(f.requests.at(-1)!.tools.some((tool: Packet) => tool.function.name === 'write'), false);
    const sdkWire = f.requests.at(-1)!;
    const cli = new NativeCli(f.cwd, f.config.dataDir);
    try {
      await cli.run('TRUSTED_PROJECT');
      assert.deepEqual(sdkWire.tools, f.requests.at(-1)!.tools);
      assert.equal(sdkWire.reasoning_effort, f.requests.at(-1)!.reasoning_effort);
    } finally { await cli.close(); }
    const fresh = work.createSession('user', 'bad attachment', f.cwd);
    const bad = await work.send(fresh.id, 'MISSING_ATTACHMENT', 'followUp', 'user', [join(f.cwd, 'absent.txt')]); await work.wait(fresh.id);
    assert.equal(work.getRun(bad.runId).status, 'failed');
    const next = await work.send(fresh.id, 'AFTER_BAD_ATTACHMENT'); await work.wait(fresh.id);
    assert.equal(work.getRun(next.runId).result, 'FINAL_FIXTURE');
  } finally { unsubscribe(); await work.close(); await f.close(); }
});

test('actual backend termination closes an in-flight Pi child; restart preserves history and never auto-replays queued messages', { timeout: 30000 }, async () => {
  const f = await fixture({}, (input, response) => {
    const last = JSON.stringify(input.messages.findLast((message: Packet) => message.role === 'user'));
    if (last.includes('WAIT_FOR_SHUTDOWN')) {
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.write('data: {"id":"fixture","choices":[{"index":0,"delta":{"role":"assistant","content":"partial"},"finish_reason":null}]}\n\n');
    } else answer(response, 'RESUMED_WITH_HISTORY');
  });
  const pidFile = join(f.tmp.root, 'child-pid.txt');
  writeFileSync(join(f.tmp.dir('state/pi/extensions'), 'pid.ts'), `import {writeFileSync} from 'node:fs'; export default pi => pi.on('session_start',()=>writeFileSync(${JSON.stringify(pidFile)},String(process.pid)));`);
  const boot = join(f.tmp.root, 'backend.mjs');
  writeFileSync(boot, `import {startServer} from ${JSON.stringify(new URL('../src/server.ts', import.meta.url).href)};
    const app = await startServer(JSON.parse(process.env.MIKU_TEST_CONFIG)); process.send({ready:true});`);
  const child = fork(boot, [], { cwd: f.cwd, windowsHide: true, execArgv: ['--import', import.meta.resolve('tsx')],
    env: { ...process.env, MIKU_TEST_CONFIG: JSON.stringify(f.config) }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  child.stdout?.resume(); child.stderr?.resume();
  const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
  let ready = false; child.on('message', () => { ready = true; });
  let restarted: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    await until(() => ready, 15000);
    const user = await request<SessionRecord>(f.config.dataDir, '/sessions', { title: 'shutdown fixture', cwd: f.cwd });
    const running = await request<MessageReceipt>(f.config.dataDir, '/messages', { sessionId: user.id, text: 'WAIT_FOR_SHUTDOWN' });
    const queued = await request<MessageReceipt>(f.config.dataDir, '/messages', { sessionId: user.id, text: 'MUST_NOT_AUTOPLAY' });
    await until(() => f.requests.length === 1 && existsSync(pidFile), 15000);
    const pid = Number(readFileSync(pidFile, 'utf8'));
    child.kill('SIGKILL'); await exited;
    await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, 5000);
    restarted = await startServer(f.config);
    assert.equal(restarted.work.getRun(running.runId).status, 'interrupted');
    assert.equal(restarted.work.getRun(queued.runId).status, 'interrupted');
    const ref = restarted.work.getSession(user.id).ref;
    assert.ok(ref); assert.match(readFileSync(ref, 'utf8'), /WAIT_FOR_SHUTDOWN/);
    await new Promise(resolve => setTimeout(resolve, 100)); assert.equal(f.requests.length, 1);
    const continued = await restarted.work.send(user.id, 'CONTINUE_AFTER_RESTART'); await restarted.work.wait(user.id);
    assert.equal(restarted.work.getRun(continued.runId).result, 'RESUMED_WITH_HISTORY');
    assert.equal(restarted.work.getSession(user.id).ref, ref);
    assert.match(JSON.stringify(f.requests.at(-1)), /WAIT_FOR_SHUTDOWN/);
    assert.doesNotMatch(JSON.stringify(f.requests.at(-1)), /MUST_NOT_AUTOPLAY/);
  } finally {
    if (child.exitCode === null) child.kill('SIGKILL');
    await exited; await restarted?.close(); await f.close();
  }
});
