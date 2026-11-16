import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { loadConfig } from '../src/config.js';
import { PiFactory } from '../src/harness/index.js';
import { companionTools } from '../src/companion/index.js';
import { WorkService } from '../src/work/index.js';
import { temporary, until } from './helpers.js';

interface WireMessage { role: string; content?: unknown; }
interface WireRequest { messages: WireMessage[]; tools?: { function: { name: string } }[]; }

// Deterministic local protocol fixture, not an LLM or a task-quality benchmark.
test('real Pi delegates, runs its write tool, isolates resources and restores its own transcript', { timeout: 30000 }, async () => {
  const tmp = temporary();
  const workspace = tmp.dir('project');
  const requests: WireRequest[] = [];
  let releaseWorker!: () => void;
  const gate = new Promise<void>(resolve => { releaseWorker = resolve; });
  let workerWaiting = false;
  let blocking = false;
  let releaseBlocked!: () => void;
  const blocked = new Promise<void>(resolve => { releaseBlocked = resolve; });
  let call = 0;
  function reply(response: ServerResponse, value: string | { name: string; args: unknown }) {
    if (response.destroyed) return;
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const chunk = (delta: unknown, reason: string | null) => response.write(`data: ${JSON.stringify({
      id: `chatcmpl-${++call}`, object: 'chat.completion.chunk', created: 1, model: 'protocol-fixture',
      choices: [{ index: 0, delta, finish_reason: reason }],
    })}\n\n`);
    if (typeof value === 'string') { chunk({ role: 'assistant', content: value }, null); chunk({}, 'stop'); }
    else {
      chunk({ role: 'assistant', tool_calls: [{ index: 0, id: `call-${call}`, type: 'function', function: { name: value.name, arguments: JSON.stringify(value.args) } }] }, null);
      chunk({}, 'tool_calls');
    }
    response.end('data: [DONE]\n\n');
  }
  const modelServer = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const input = JSON.parse(Buffer.concat(chunks).toString('utf8')) as WireRequest;
      requests.push(input);
      const userIndex = input.messages.findLastIndex(message => message.role === 'user');
      const message = JSON.stringify(input.messages[userIndex]?.content);
      const toolAnswered = input.messages.slice(userIndex + 1).some(value => value.role === 'tool');
      if (message.includes('DELEGATE_FIXTURE')) {
        reply(response, toolAnswered ? 'Delegated; conversation is available.' : { name: 'work_delegate', args: { title: 'fixture task', goal: 'WRITE_FIXTURE', cwd: workspace } });
      } else if (message.includes('WRITE_FIXTURE')) {
        if (!toolAnswered) { workerWaiting = true; await gate; }
        reply(response, toolAnswered ? 'Wrote result.txt through the real Pi tool.' : { name: 'write', args: { path: 'result.txt', content: 'real Pi tool execution\n' } });
      } else if (message.includes('BLOCK_FIXTURE')) {
        blocking = true; await blocked; reply(response, 'Should have been cancelled.');
      } else reply(response, 'Protocol fixture response.');
    })().catch(error => { response.writeHead(500); response.end(JSON.stringify({ error: { message: String(error) } })); });
  });
  await new Promise<void>(resolve => modelServer.listen(0, '127.0.0.1', resolve));
  const address = modelServer.address();
  assert.ok(address && typeof address !== 'string');
  const config = { ...loadConfig(tmp.dir('state')), workspace,
    model: { provider: 'miku-protocol-fixture', model: 'protocol-fixture', apiKeyFile: 'api-key', baseUrl: `http://127.0.0.1:${address.port}/v1`, api: 'openai-completions' as const } };
  writeFileSync(join(config.dataDir, 'api-key'), 'local-test-key-not-a-secret');
  const factory = new PiFactory(config);
  let work = new WorkService({ dataDir: config.dataDir, workspace, companionPrompt: 'MAIN_ONLY_PERSONA_MARKER', factory });
  work.setCompanionTools(companionTools(work));
  try {
    const main = work.submit(work.companionId, 'DELEGATE_FIXTURE');
    await until(() => workerWaiting || work.getRun(main.id).status === 'failed', 15000);
    await work.wait(work.companionId);
    assert.equal(work.getRun(main.id).status, 'returned', work.getRun(main.id).error);
    assert.ok(workerWaiting);
    const task = work.snapshot().tasks[0]!;
    assert.ok(task);
    assert.equal(work.taskResult(task.id).run.status, 'running');
    const mainRequest = requests.find(input => input.tools?.some(tool => tool.function.name === 'work_delegate'))!;
    const workerRequest = requests.find(input => JSON.stringify(input.messages).includes('WRITE_FIXTURE') && !input.tools?.some(tool => tool.function.name === 'work_delegate'))!;
    assert.ok(mainRequest && workerRequest);
    assert.ok(JSON.stringify(mainRequest.messages).includes('MAIN_ONLY_PERSONA_MARKER'));
    assert.ok(!JSON.stringify(workerRequest.messages).includes('MAIN_ONLY_PERSONA_MARKER'));
    assert.ok(!workerRequest.tools?.some(tool => /work_delegate|memory/.test(tool.function.name)));
    await work.send(task.sessionId, 'STEERING_REQUIREMENT: keep the written file intact', 'steer');
    const followUp = await work.send(task.sessionId, 'FOLLOW_UP_FIXTURE: inspect the result after finishing', 'followUp');
    assert.equal(work.getRun(followUp.runId).status, 'queued');
    releaseWorker();
    await work.wait(task.sessionId);
    assert.equal(work.taskResult(task.id).run.status, 'returned', work.taskResult(task.id).run.error);
    assert.equal(readFileSync(join(work.getSession(task.sessionId).cwd, 'result.txt'), 'utf8'), 'real Pi tool execution\n');
    assert.equal(existsSync(join(workspace, 'result.txt')), true);
    assert.equal(work.getSession(task.sessionId).cwd, workspace);
    assert.ok(!('files' in work.snapshot()));
    assert.equal(readFileSync(join(workspace, 'result.txt'), 'utf8'), 'real Pi tool execution\n');
    await until(() => work.snapshot().tasks.every(item => !item.noticePending), 15000);
    const ref = work.getSession(task.sessionId).ref;
    assert.ok(ref);
    assert.match(await work.history(task.sessionId), /WRITE_FIXTURE/);
    assert.match(await work.history(task.sessionId), /STEERING_REQUIREMENT/);
    assert.match(await work.history(task.sessionId), /FOLLOW_UP_FIXTURE/);
    const followUpRequest = requests.find(input => JSON.stringify(input.messages.at(-1)).includes('FOLLOW_UP_FIXTURE'))!;
    assert.ok(followUpRequest);
    assert.match(JSON.stringify(followUpRequest.messages), /real Pi tool execution/);
    const user = work.createSession('user', 'cancellation', tmp.dir('independent'));
    const cancelled = work.submit(user.id, 'BLOCK_FIXTURE');
    await until(() => blocking, 10000);
    await work.stop(user.id);
    assert.equal(work.getRun(cancelled.id).status, 'stopped');
    await work.close();
    work = new WorkService({ dataDir: config.dataDir, workspace, companionPrompt: 'MAIN_ONLY_PERSONA_MARKER', factory, notifyCompanion: false });
    assert.equal(work.getRun(cancelled.id).status, 'stopped');
    const resumed = work.submit(task.sessionId, 'CHECK_HISTORY');
    await work.wait(task.sessionId);
    assert.equal(work.getRun(resumed.id).status, 'returned', work.getRun(resumed.id).error);
    assert.equal(work.getSession(task.sessionId).ref, ref);
    const restored = requests.at(-1)!;
    assert.ok(JSON.stringify(restored.messages).includes('WRITE_FIXTURE'));
    assert.ok(JSON.stringify(restored.messages).includes('result.txt'));
  } finally {
    releaseWorker(); releaseBlocked(); await work.close();
    modelServer.closeAllConnections();
    await new Promise<void>(resolve => modelServer.close(() => resolve()));
    tmp.cleanup();
  }
});
