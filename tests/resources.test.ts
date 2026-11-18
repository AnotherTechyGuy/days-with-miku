import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { loadConfig } from '../src/config.js';
import { PiFactory, PiResources } from '../src/harness/index.js';
import { WorkService } from '../src/work/index.js';
import { request } from '../src/client.js';
import { startServer } from '../src/server.js';
import type { ResourceInfo } from '../src/protocol.js';
import { ControlledFactory, temporary } from './helpers.js';

test('resource installation uses the backend and persists one shared Pi package registration', async () => {
  const tmp = temporary();
  const config = { ...loadConfig(tmp.dir('state')), workspace: tmp.dir('project') };
  const source = tmp.dir('package with spaces');
  writeFileSync(join(source, 'package.json'), JSON.stringify({ name: 'local-resource-fixture', version: '1.0.0', pi: { skills: ['./skills'] } }));
  mkdirSync(join(source, 'skills'));
  const app = await startServer(config, new ControlledFactory());
  try {
    const installed = await request<ResourceInfo>(config.dataDir, '/resources', { action: 'install', source });
    assert.equal(installed.directory, join(config.dataDir, 'pi'));
    assert.equal(installed.packages.length, 1);
    assert.equal(installed.packages[0]!.installed, true);
    assert.equal(resolve(installed.directory, installed.packages[0]!.source), source);
    await request(config.dataDir, '/resources', { action: 'install', source });
    assert.equal((await request<ResourceInfo>(config.dataDir, '/resources')).packages.length, 1);
    assert.equal(new PiResources(config).list().packages.length, 1);
    await request(config.dataDir, '/resources', { action: 'remove', source: installed.packages[0]!.source });
    assert.equal((await request<ResourceInfo>(config.dataDir, '/resources')).packages.length, 0);
    assert.equal(readFileSync(join(source, 'package.json'), 'utf8').includes('local-resource-fixture'), true);
  } finally { await app.close(); tmp.cleanup(); }
});

// A scripted model drives the real SDK and a real stdio MCP child. This verifies
// integration and lifecycle, not real-model task quality or arbitrary plugins.
test('two real Pi workers share skills, extension code and MCP config while keeping runtime state separate', { timeout: 30000 }, async () => {
  const tmp = temporary(), workspace = tmp.dir('project'), source = tmp.dir('resources');
  const config = { ...loadConfig(tmp.dir('state')), workspace,
    model: { provider: 'resource-fixture', model: 'fixture', apiKeyFile: 'api-key', baseUrl: '', api: 'openai-completions' as const,
      input: ['text' as const], reasoning: false, contextWindow: 32768, maxTokens: 4096 } };
  writeFileSync(join(config.dataDir, 'api-key'), 'fixture-key');
  writeFileSync(join(source, 'package.json'), JSON.stringify({ name: 'resource-fixture', version: '1.0.0', pi: { extensions: ['./extension.mjs'], skills: ['./skills'] } }));
  mkdirSync(join(source, 'skills', 'fixture'), { recursive: true });
  writeFileSync(join(source, 'skills', 'fixture', 'SKILL.md'), '---\nname: fixture\ndescription: Test shared resource loading\n---\nSKILL_BODY_MARKER\n');
  const shutdownLog = join(tmp.root, 'shutdown.txt');
  writeFileSync(join(source, 'extension.mjs'), `import { appendFileSync } from 'node:fs';
export default function(pi) {
  let calls = 0;
  pi.registerTool({ name: 'fixture_extension', label: 'Fixture', description: 'Test extension tool',
    parameters: { type: 'object', properties: {} },
    execute: async () => ({ content: [{ type: 'text', text: 'EXTENSION_CALL_' + (++calls) }], details: {} }) });
  pi.registerCommand('fixture-status', { description: 'Test command', handler: async () => {
    pi.sendMessage({ customType: 'fixture', content: 'EXTENSION_COMMAND_OK', display: true });
  }});
  pi.on('session_shutdown', () => appendFileSync(${JSON.stringify(shutdownLog)}, 'closed\\n'));
}`);
  const pidLog = join(tmp.root, 'mcp-pids.txt'), mcpScript = join(source, 'mcp.cjs');
  writeFileSync(mcpScript, `const { createInterface } = require('node:readline'); let calls = 0;
require('node:fs').appendFileSync(${JSON.stringify(pidLog)}, process.pid + '\\n');
createInterface({ input: process.stdin }).on('line', line => {
  const m = JSON.parse(line); if (m.id === undefined) return;
  let result = {};
  if (m.method === 'initialize') result = { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } };
  if (m.method === 'tools/list') result = { tools: [{ name: 'echo', description: 'Test MCP tool', inputSchema: { type: 'object', properties: {} } }] };
  if (m.method === 'tools/call') result = { content: [{ type: 'text', text: 'MCP_TOOL_OK_' + (++calls) }] };
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\\n');
});`);
  const resources = new PiResources(config);
  await resources.change('install', source);
  const settingsPath = join(resources.directory, 'settings.json');
  writeFileSync(settingsPath, JSON.stringify({ ...JSON.parse(readFileSync(settingsPath, 'utf8')), defaultProjectTrust: 'never' }));
  writeFileSync(resources.list().mcpConfig, JSON.stringify({ mcpServers: { fixture: { command: process.execPath, args: [mcpScript], exposure: 'direct' } } }));
  // Project code isn't implicitly trusted; explicit shared installation is sufficient.
  mkdirSync(join(workspace, '.pi', 'extensions'), { recursive: true });
  writeFileSync(join(workspace, '.pi', 'extensions', 'untrusted.mjs'), "throw new Error('UNTRUSTED_PROJECT_EXTENSION');");
  type WireRequest = { messages: { role: string; content?: unknown }[]; tools?: { function: { name: string } }[] };
  const requests: WireRequest[] = [];
  let sequence = 0;
  function reply(response: ServerResponse, value: string | { name: string }) {
    const id = ++sequence;
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const tool = typeof value !== 'string';
    const delta = tool ? { role: 'assistant', tool_calls: [{ index: 0, id: `call-${id}`, type: 'function', function: { name: value.name, arguments: '{}' } }] } : { role: 'assistant', content: value };
    for (const [item, finish_reason] of [[delta, null], [{}, tool ? 'tool_calls' : 'stop']]) response.write(`data: ${JSON.stringify({ id: `chatcmpl-${id}`, object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta: item, finish_reason }] })}\n\n`);
    response.end('data: [DONE]\n\n');
  }
  const model = createServer((incoming, response) => { void (async () => {
    const chunks: Buffer[] = []; for await (const chunk of incoming) chunks.push(chunk);
    const input = JSON.parse(Buffer.concat(chunks).toString('utf8')) as WireRequest;
    requests.push(input);
    const turn = input.messages.slice(input.messages.findLastIndex(item => item.role === 'user'));
    const content = JSON.stringify(turn);
    if (!content.includes('USE_RESOURCES')) reply(response, 'Fixture response');
    else if (!content.includes('EXTENSION_CALL_')) reply(response, { name: 'fixture_extension' });
    else if (!content.includes('MCP_TOOL_OK')) reply(response, { name: 'mcp__fixture__echo' });
    else reply(response, 'Resources used');
  })().catch(error => { response.writeHead(500); response.end(String(error)); }); });
  await new Promise<void>(resolve => model.listen(0, '127.0.0.1', resolve));
  const address = model.address(); assert.ok(address && typeof address !== 'string');
  config.model.baseUrl = `http://127.0.0.1:${address.port}/v1`;
  writeFileSync(join(resources.directory, 'models.json'), JSON.stringify({ providers: { 'resource-fixture': {
    baseUrl: config.model.baseUrl, api: 'openai-completions', models: [{ id: 'other' }],
  } } }));
  const factory = new PiFactory(config);
  const work = new WorkService({ dataDir: config.dataDir, companionPrompt: 'MAIN_ONLY', factory, notifyCompanion: false });
  try {
    const tasks = [work.delegate('one', 'USE_RESOURCES', workspace), work.delegate('two', 'USE_RESOURCES', workspace)];
    await Promise.all(tasks.map(item => work.wait(item.sessionId)));
    for (const task of tasks) {
      const run = work.taskResult(task.id).run;
      assert.equal(run.status, 'returned', run.error);
      assert.match(await work.history(task.sessionId), /EXTENSION_CALL_1/);
      assert.doesNotMatch(await work.history(task.sessionId), /EXTENSION_CALL_2|MAIN_ONLY/);
      assert.match(await work.history(task.sessionId), /MCP_TOOL_OK/);
    }
    assert.ok(requests.every(item => !item.tools?.some(tool => tool.function.name === 'work_delegate')));
    assert.match(JSON.stringify(requests[0]), /Test shared resource loading/);
    assert.equal(JSON.stringify(requests[0]!.messages[0]).match(/Test shared resource loading/g)?.length, 1, 'shared resource is discovered once by Pi');
    assert.doesNotMatch(JSON.stringify(requests[0]), /SKILL_BODY_MARKER/);
    await work.selectModel(tasks[0]!.sessionId, { provider: 'resource-fixture', id: 'other' });
    await work.send(tasks[0]!.sessionId, 'USE_RESOURCES_AGAIN'); await work.wait(tasks[0]!.sessionId);
    assert.match(await work.history(tasks[0]!.sessionId), /EXTENSION_CALL_2/);
    assert.match(await work.history(tasks[0]!.sessionId), /MCP_TOOL_OK_2/);
    assert.equal(readFileSync(pidLog, 'utf8').trim().split('\n').length, 2, 'two workers retain their own MCP processes across turns');
    assert.equal(existsSync(shutdownLog), false, 'finishing a turn must not shut down extensions');
    await work.send(tasks[0]!.sessionId, '/skill:fixture'); await work.wait(tasks[0]!.sessionId);
    assert.match(JSON.stringify(requests.at(-1)), /SKILL_BODY_MARKER/);
    const command = await work.send(tasks[0]!.sessionId, '/fixture-status'); await work.wait(tasks[0]!.sessionId);
    assert.match(work.getRun(command.runId).result!, /EXTENSION_COMMAND_OK/);
    const freshSkill = tmp.dir('state/pi/skills/fresh');
    writeFileSync(join(freshSkill, 'SKILL.md'), '---\nname: fresh\ndescription: Newly added skill\n---\nFRESH_SKILL_BODY\n');
    const reloaded = await work.send(tasks[0]!.sessionId, '/reload'); await work.wait(tasks[0]!.sessionId);
    assert.equal(work.getRun(reloaded.runId).status, 'returned', work.getRun(reloaded.runId).error);
    await work.send(tasks[0]!.sessionId, '/skill:fresh'); await work.wait(tasks[0]!.sessionId);
    assert.match(JSON.stringify(requests.at(-1)), /FRESH_SKILL_BODY/);
    assert.equal(resources.list().packages.length, 1);
    await resources.change('remove', source);
    const afterRemove = await work.send(tasks[0]!.sessionId, 'AFTER_REMOVE'); await work.wait(tasks[0]!.sessionId);
    assert.equal(work.getRun(afterRemove.runId).status, 'returned', work.getRun(afterRemove.runId).error);
    assert.ok(!requests.at(-1)!.tools?.some(tool => tool.function.name === 'fixture_extension'));
    assert.doesNotMatch(JSON.stringify(requests.at(-1)!.messages[0]), /Test shared resource loading/);
    await work.close();
    assert.equal(readFileSync(shutdownLog, 'utf8').trim().split('\n').length, 3);
    for (const pid of readFileSync(pidLog, 'utf8').trim().split('\n').map(Number)) {
      assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, `MCP child ${pid} should close with its session`);
    }
  } finally {
    await work.close(); model.closeAllConnections(); await new Promise<void>(resolve => model.close(() => resolve())); tmp.cleanup();
  }
});
