import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { stripTerminalSequences, visibleWidth, type Terminal } from '@earendil-works/pi-tui';
import { loadConfig } from '../src/config.js';
import { startServer } from '../src/server.js';
import { openTerminal } from '../src/terminal/index.js';
import { ControlledFactory, legacyWorkspace, temporary, until } from './helpers.js';
import { WorkspaceManager } from '../src/workspace/index.js';

// Real Pi rendering/input components on a virtual terminal. No real model or OS IME.
class TestTerminal implements Terminal {
  columns = 100;
  rows = 36;
  kittyProtocolActive = false;
  stopped = false;
  private input?: (data: string) => void;
  private resized?: () => void;
  start(input: (data: string) => void, resize: () => void) { this.input = input; this.resized = resize; }
  stop() { this.stopped = true; }
  async drainInput() {}
  write(_data: string) {}
  moveBy(_lines: number) {}
  hideCursor() {}
  showCursor() {}
  clearLine() {}
  clearFromCursor() {}
  clearScreen() {}
  setTitle(_title: string) {}
  setProgress(_active: boolean) {}
  setProgramStatus(_status: Parameters<Terminal['setProgramStatus']>[0]) {}
  key(data: string) { this.input?.(data); }
  paste(text: string) { this.key(`\x1b[200~${text}\x1b[201~`); }
  send(text: string) { this.paste(text); this.key('\r'); }
  resize(columns: number, rows: number) { this.columns = columns; this.rows = rows; this.resized?.(); }
}

type App = Awaited<ReturnType<typeof openTerminal>>;
function screen(app: App): string {
  app.view.tui.renderNow(true);
  const lines = app.view.tui.getScreenLines();
  assert.equal(lines.length, app.view.tui.terminal.rows);
  for (const line of lines) assert.ok(visibleWidth(line) <= app.view.tui.terminal.columns, `overflow: ${line}`);
  return lines.map(stripTerminalSequences).join('\n');
}

test('/model searches Pi-style choices, saves only the selected session and does not submit a prompt', async () => {
  const tmp = temporary(), factory = new ControlledFactory();
  const choices = [{ provider: 'fixture', id: 'alpha', name: 'Alpha' }, { provider: 'fixture', id: 'beta', name: 'Beta' }];
  const getModels = async () => ({ models: choices, defaultModel: choices[0] });
  Object.assign(factory, { getModels });
  const config = loadConfig(tmp.dir('state')), terminal = new TestTerminal();
  const backend = await startServer(config, factory);
  const worker = backend.work.delegate('后台工作', 'continue', tmp.dir('project'));
  let app: App | undefined;
  try {
    app = await openTerminal({ dataDir: config.dataDir, terminal });
    await until(() => app!.state.connected && factory.pending.has(worker.sessionId));
    terminal.send('/model');
    await until(() => screen(app!).includes('选择模型'));
    assert.match(screen(app), /fixture\/alpha/);
    terminal.paste('not-found');
    assert.doesNotMatch(screen(app), /fixture\/beta/);
    terminal.key('\x1b');
    assert.equal(backend.work.getSession(backend.work.companionId).model, undefined);
    terminal.send('/model be');
    await until(() => screen(app!).includes('fixture/beta'));
    terminal.key('\r');
    await until(() => app!.state.session.model?.id === 'beta');
    assert.equal(backend.work.getSession(worker.sessionId).model, undefined);
    assert.equal(backend.work.taskResult(worker.id).run.status, 'running');
    assert.equal(factory.inputs.some(item => item.text.startsWith('/model')), false);
    terminal.send('/model');
    await until(() => screen(app!).includes('已选：fixture/beta'));
    terminal.key('\x1b');
    Object.assign(factory, { getModels: async () => ({ models: [] }) });
    terminal.send('/model');
    await until(() => screen(app!).includes('暂无可用模型'));
    assert.equal(backend.work.getSession(backend.work.companionId).model?.id, 'beta');
  } finally { await app?.close(); await backend.close(); tmp.cleanup(); }
});

test('Pi TUI keeps Chinese drafts while workers stream; lists, steering and stop target the selected worker', { timeout: 20000 }, async () => {
  const tmp = temporary(), factory = new ControlledFactory();
  const config = { ...loadConfig(tmp.dir('state')), workspace: tmp.dir('project') };
  const backend = await startServer(config, factory);
  const a = backend.work.delegate('检查界面', 'inspect', tmp.dir('worker-a'));
  const b = backend.work.delegate('完善文档', 'docs', tmp.dir('worker-b'));
  const user = backend.work.createSession('user', '独立 session', tmp.dir('user'));
  const terminal = new TestTerminal();
  let app: App | undefined;
  try {
    await until(() => factory.pending.has(a.sessionId) && factory.pending.has(b.sessionId));
    app = await openTerminal({ dataDir: config.dataDir, terminal });
    await until(() => app!.state.connected);
    assert.equal(app.state.session.role, 'companion');
    assert.doesNotMatch(screen(app), /companion-workspace/);
    assert.match(screen(app), /检查界面/);
    terminal.paste('你好，Miku\n这是尚未发送的中文草稿');
    const aEvents = factory.opened.find(opened => opened.id === a.sessionId)!;
    aEvents.onEvent({ type: 'tool-start', name: 'read' });
    aEvents.onEvent({ type: 'text', text: '正在检查界面。' });
    await until(() => app!.state.preview(a.runId)?.text === '正在检查界面。');
    assert.equal(app.view.editor.getExpandedText(), '你好，Miku\n这是尚未发送的中文草稿');
    assert.match(screen(app), /read/);

    terminal.key('\x1bOR'); // F3 sessions: new, main, worker A, worker B, user.
    for (let i = 0; i < 4; i++) terminal.key('\x1b[B');
    terminal.key('\r');
    assert.equal(app.state.selected, user.id);
    assert.equal(app.view.editor.getText(), '');
    terminal.paste('独立草稿'); terminal.key('\x1bOS'); // F4 main.
    assert.equal(app.state.selected, backend.work.companionId);
    assert.match(app.view.editor.getExpandedText(), /尚未发送/);

    terminal.key('\x1bOQ'); // F2 worker list.
    assert.match(screen(app), /后台 Workers/);
    assert.match(screen(app), /检查界面/);
    terminal.key('\x1b');
    terminal.key('\x03'); // Clear the draft, without stopping workers.
    terminal.send(`/use ${a.sessionId}`);
    await until(() => app!.state.selected === a.sessionId);
    assert.match(screen(app), /正在检查界面/);
    terminal.send('请保留现有功能');
    await until(() => app!.state.queued().length === 1);
    assert.equal(factory.steering.length, 0);
    terminal.key('\x1b[17~'); // F6 queue, choose message then promote it.
    assert.match(screen(app), /待发送消息/);
    terminal.key('\r'); terminal.key('\r');
    await until(() => factory.steering.some(item => item.id === a.sessionId && item.text === '请保留现有功能'));
    await until(() => app!.state.notice.includes('追加要求已接收'));
    terminal.send('/stop');
    await until(() => app!.state.latest(a.sessionId)?.status === 'stopped');
    await until(() => app!.state.notice.includes('已请求停止'));
    assert.equal(backend.work.taskResult(b.id).run.status, 'running');
    assert.equal(backend.work.getRun(a.runId).status, 'stopped');

    terminal.key('\x1bOS');
    terminal.send('主对话仍然可用');
    await until(() => factory.pending.has(backend.work.companionId));
    factory.opened.findLast(opened => opened.id === backend.work.companionId)!.onEvent({ type: 'text', text: '**可以继续交流。**' });
    await until(() => screen(app!).includes('可以继续交流'));
    factory.finish(backend.work.companionId, '可以继续交流。');
    await until(() => app!.state.latest()?.status === 'returned');
    assert.match(screen(app), /待核验/);
    assert.equal((screen(app).match(/可以继续交流/g) ?? []).length, 1);

    terminal.resize(46, 18);
    assert.match(screen(app), /Enter/);
    terminal.key('\x1bOQ');
    assert.match(screen(app), /完善文档/);
    terminal.key('\x1b');
    terminal.resize(80, 24);
    app.view.editor.setText(Array.from({ length: 30 }, (_, i) => `第 ${i + 1} 行中文与很长的文件路径 X:/very/long/project/path/file.ts`).join('\n'));
    assert.match(screen(app), /第 30 行/);
    app.view.editor.setText('');
    await app.close();
    assert.equal(terminal.stopped, true);
    assert.equal(backend.work.taskResult(b.id).run.status, 'running');

    const second = new TestTerminal();
    app = await openTerminal({ dataDir: config.dataDir, terminal: second, sessionId: a.sessionId });
    await until(() => app!.state.connected);
    assert.match(screen(app), /请保留现有功能/);
    assert.match(screen(app), /已停止/);
  } finally { await app?.close(); await backend.close(); tmp.cleanup(); }
});

test('Pi TUI creates a worker through its list and resynchronizes on backend restart without replaying input', { timeout: 20000 }, async () => {
  const tmp = temporary(), factory = new ControlledFactory();
  const config = { ...loadConfig(tmp.dir('state')), workspace: tmp.dir('project') };
  let backend = await startServer(config, factory);
  const terminal = new TestTerminal();
  let app: App | undefined;
  try {
    app = await openTerminal({ dataDir: config.dataDir, terminal });
    await until(() => app!.state.connected);
    terminal.key('\x1bOQ'); terminal.key('\r');
    await until(() => screen(app!).includes('Worker 名称'));
    terminal.send('手工 Worker');
    await until(() => screen(app!).includes('工作目标与必要背景'));
    terminal.send('检查项目\n保持已有修改');
    await until(() => screen(app!).includes('实际工作目录（直接修改'));
    assert.doesNotMatch(screen(app), /companion-workspace/);
    terminal.send(config.workspace); // An explicit project, never the main agent's private directory.
    await until(() => app!.state.tasks.length === 1);
    const task = app.state.tasks[0]!;
    await until(() => factory.pending.has(task.sessionId));
    assert.equal(backend.work.taskResult(task.id).task.goal, '检查项目\n保持已有修改');
    assert.match(factory.opened.find(item => item.id === task.sessionId)?.appendPrompt ?? '', /其他会话/);

    // Invalid source paths preserve the long goal and do not create an orphan worker.
    terminal.key('\x1bOQ'); terminal.key('\r');
    await until(() => screen(app!).includes('Worker 名称'));
    terminal.send('目录错误后重试');
    await until(() => screen(app!).includes('工作目标与必要背景'));
    terminal.send('不要丢失这份目标\n以及这些细节');
    await until(() => screen(app!).includes('实际工作目录（直接修改'));
    terminal.key('\x15');
    terminal.send(config.workspace + '/does-not-exist');
    await until(() => app!.state.notice.includes('ENOENT'));
    assert.equal(backend.work.snapshot().tasks.length, 1);
    terminal.key('\x1bOQ'); terminal.key('\r');
    await until(() => screen(app!).includes('Worker 名称'));
    assert.match(screen(app), /目录错误后重试/);
    terminal.key('\r');
    await until(() => screen(app!).includes('工作目标与必要背景'));
    assert.match(screen(app), /不要丢失这份目标/);
    terminal.key('\r');
    await until(() => screen(app!).includes('实际工作目录（直接修改'));
    terminal.key('\x15'); // Ctrl+U clears the default directory.
    terminal.send(tmp.dir('independent-worker'));
    await until(() => app!.state.tasks.length === 2);
    assert.equal(backend.work.snapshot().tasks[1]?.goal, '不要丢失这份目标\n以及这些细节');

    factory.opened.find(item => item.id === task.sessionId)!.onEvent({ type: 'text', text: '已有实时输出' });
    await until(() => app!.state.preview(task.runId)?.text === '已有实时输出');
    await app.close();
    app = await openTerminal({ dataDir: config.dataDir, terminal: new TestTerminal(), sessionId: task.sessionId });
    await until(() => app!.state.connected);
    assert.match(screen(app), /已有实时输出/);

    await backend.close();
    await until(() => !app!.state.connected);
    const input = app.view.tui.terminal as TestTerminal;
    input.send('断线时的输入不自动重发');
    await until(() => app!.view.editor.getExpandedText() === '断线时的输入不自动重发');
    backend = await startServer(config, factory);
    await until(() => app!.state.connected);
    assert.equal(app.state.latest(task.sessionId)?.status, 'interrupted');
    assert.equal(factory.inputs.filter(item => item.text.includes('断线时')).length, 0);
    assert.equal(app.view.editor.getExpandedText(), '断线时的输入不自动重发');
    assert.match(screen(app), /已中断/);
  } finally { await app?.close(); await backend.close(); tmp.cleanup(); }
});

test('TUI queues next-turn input, continues a returned worker and shows direct results through F5', { timeout: 20000 }, async () => {
  const tmp = temporary(), factory = new ControlledFactory();
  const config = { ...loadConfig(tmp.dir('state')), workspace: tmp.dir('project') };
  const backend = await startServer(config, factory), terminal = new TestTerminal();
  let app: App | undefined;
  try {
    const task = backend.work.delegate('直接工作', '修改文档', config.workspace);
    await until(() => factory.pending.has(task.sessionId));
    app = await openTerminal({ dataDir: config.dataDir, terminal, sessionId: task.sessionId });
    await until(() => app!.state.connected);
    terminal.send('/queue 完成后再检查');
    await until(() => app!.state.snapshot.runs.some(run => run.status === 'queued'));
    assert.equal(app.state.latest()?.id, task.runId);
    assert.match(screen(app), /等待下一轮/);
    assert.equal(factory.inputs.filter(item => item.text === '完成后再检查').length, 0);
    terminal.send('取消这一条');
    await until(() => app!.state.queued().length === 2);
    terminal.key('\x1b[17~'); // F6, second queued message, cancel.
    terminal.key('\x1b[B'); terminal.key('\r');
    terminal.key('\x1b[B'); terminal.key('\r');
    await until(() => app!.state.queued().length === 1);
    assert.match(app.state.notice, /已取消/);
    factory.finish(task.sessionId, '第一次结果');
    await until(() => factory.inputs.some(item => item.text === '完成后再检查'));
    factory.finish(task.sessionId, '检查结束');
    await until(() => app!.state.latest()?.status === 'returned');
    assert.equal(app.state.latest()?.result, '检查结束');
    assert.equal(factory.inputs.filter(item => item.text === '取消这一条').length, 0);
    terminal.send('再调整一下内容');
    await until(() => factory.inputs.some(item => item.text === '再调整一下内容'));
    writeFileSync(join(config.workspace, 'note.md'), '直接生效');
    factory.finish(task.sessionId, '已经修改 note.md');
    await until(() => app!.state.latest()?.result === '已经修改 note.md');
    await until(() => app!.state.notice.includes('输入已接收'));
    terminal.key('\x1b[15~');
    assert.match(screen(app), /任务结果/);
    terminal.key('\r');
    assert.match(screen(app), /已经修改 note.md/);
    assert.equal(readFileSync(join(config.workspace, 'note.md'), 'utf8'), '直接生效');
    assert.ok(!('files' in app.state.snapshot));
    terminal.key('\x1b');
    terminal.send('/deliveries');
    await until(() => screen(app!).includes('暂无历史副本'));
    assert.match(screen(app), /新任务直接修改项目文件/);
  } finally { await app?.close(); await backend.close(); tmp.cleanup(); }
});

test('TUI loads legacy records separately and preserves apply/undo without putting files into conversation snapshots', async () => {
  const tmp = temporary(), factory = new ControlledFactory();
  const config = { ...loadConfig(tmp.dir('state')), workspace: tmp.dir('project') };
  writeFileSync(join(config.workspace, 'note.txt'), 'original');
  const copy = await legacyWorkspace(config.dataDir, config.workspace, '历史改动');
  writeFileSync(join(copy.cwd, 'note.txt'), 'old candidate');
  const legacy = new WorkspaceManager(config.dataDir);
  try { await legacy.checkpoint(copy.id); } finally { await legacy.close(); }
  const backend = await startServer(config, factory), terminal = new TestTerminal();
  let app: App | undefined;
  try {
    app = await openTerminal({ dataDir: config.dataDir, terminal });
    await until(() => app!.state.connected);
    assert.ok(!('files' in app.state.snapshot));
    terminal.send('/deliveries');
    await until(() => screen(app!).includes('历史改动'));
    terminal.key('\r');
    for (let i = 0; i < 3; i++) terminal.key('\x1b[B'); // info, continue, share, revision
    terminal.key('\r');
    await until(() => screen(app!).includes('应用到原项目'));
    terminal.key('\x1b[B'); terminal.key('\r');
    await until(() => app!.state.notice.includes('文件版本已应用'));
    assert.equal(readFileSync(join(config.workspace, 'note.txt'), 'utf8'), 'old candidate');
    terminal.send('/deliveries');
    await until(() => screen(app!).includes('有已应用版本'));
    terminal.key('\r');
    for (let i = 0; i < 3; i++) terminal.key('\x1b[B'); // info, continue, share, undo
    terminal.key('\r');
    await until(() => app!.state.notice.includes('文件操作已撤回'));
    assert.equal(readFileSync(join(config.workspace, 'note.txt'), 'utf8'), 'original');
    assert.ok(!('files' in app.state.snapshot));
  } finally { await app?.close(); await backend.close(); tmp.cleanup(); }
});
