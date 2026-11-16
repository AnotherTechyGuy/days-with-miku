import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { WorkService } from '../src/work/index.js';
import { companionTools } from '../src/companion/index.js';
import { WorkStore } from '../src/work/store.js';
import { ControlledFactory, temporary, until } from './helpers.js';

test('two workers do not block conversation; steering and stopping are session-specific', async () => {
  const tmp = temporary(), factory = new ControlledFactory();
  const work = new WorkService({ dataDir: tmp.dir('state'), workspace: tmp.dir('project'), companionPrompt: 'main identity', factory, notifyCompanion: false });
  work.setCompanionTools(companionTools(work));
  try {
    const first = work.delegate('first', 'long first', tmp.dir('first'));
    const second = work.delegate('second', 'long second', tmp.dir('second'));
    const chat = work.submit(work.companionId, 'Can we keep talking?');
    await until(() => factory.pending.size === 3);
    factory.finish(work.companionId, 'Yes, both workers are still running.');
    await work.wait(work.companionId);
    assert.equal(work.getRun(chat.id).status, 'returned');
    assert.equal(work.taskResult(first.id).run.status, 'running');
    assert.equal(work.taskResult(second.id).run.status, 'running');
    await work.send(first.sessionId, 'preserve the public API', 'steer');
    assert.deepEqual(factory.steering, [{ id: first.sessionId, text: 'preserve the public API' }]);
    await work.stop(first.sessionId);
    assert.equal(work.taskResult(first.id).run.status, 'stopped');
    assert.equal(work.taskResult(second.id).run.status, 'running');
    factory.finish(second.sessionId); await work.wait(second.sessionId);
    assert.equal(work.taskResult(second.id).run.status, 'returned');
    const child = factory.opened.find(value => value.id === second.sessionId)!;
    const main = factory.opened.find(value => value.id === work.companionId)!;
    assert.match(child.appendPrompt!, /其他会话/);
    assert.ok(!child.appendPrompt?.includes('main identity'));
    assert.deepEqual(child.tools, []);
    assert.ok(main.appendPrompt?.includes('main identity'));
    assert.ok(main.tools?.some(tool => tool.name === 'work_delegate'));
  } finally { await work.close(); tmp.cleanup(); }
});

test('workers and user sessions share actual files, including overlapping directories, without copies or checkpoints', async () => {
  const tmp = temporary(), factory = new ControlledFactory();
  const project = tmp.dir('project'), state = tmp.dir('state');
  const work = new WorkService({ dataDir: state, workspace: project, companionPrompt: '', factory, notifyCompanion: false });
  try {
    const a = work.delegate('one', 'work');
    const b = work.delegate('two', 'work');
    const user = work.createSession('user', 'direct');
    const nested = work.createSession('user', 'nested', tmp.dir('project/nested'));
    await work.send(user.id, 'work'); await work.send(nested.id, 'work');
    await until(() => factory.pending.size === 4);
    for (const id of [a.sessionId, b.sessionId, user.id]) {
      assert.equal(work.getSession(id).cwd, project);
      assert.equal(work.getSession(id).workspaceId, undefined);
      assert.equal(factory.opened.find(o => o.id === id)?.cwd, project);
    }
    writeFileSync(join(project, 'shared.txt'), 'visible immediately');
    assert.equal(readFileSync(join(work.getSession(b.sessionId).cwd, 'shared.txt'), 'utf8'), 'visible immediately');
    assert.throws(() => work.submit(user.id, 'second concurrent execution'), /正在运行/);
    for (const id of [a.sessionId, b.sessionId, user.id, nested.id]) { factory.finish(id); await work.wait(id); }
    assert.ok(!('files' in work.snapshot()));
    const db = new DatabaseSync(join(state, 'work.sqlite'), { readOnly: true });
    try { assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(row => row.name), ['runs', 'sessions', 'tasks']); }
    finally { db.close(); }
    assert.equal(existsSync(join(state, 'workspaces')), false);
    assert.equal(existsSync(join(state, 'file-versions')), false);
    assert.equal(work.taskResult(a.id).run.revisionId, undefined);
  } finally { await work.close(); tmp.cleanup(); }
});

test('completed workers coalesce into one idle-time notice without dumping their logs', async () => {
  const tmp = temporary(), factory = new ControlledFactory();
  const work = new WorkService({ dataDir: tmp.dir('state'), workspace: tmp.dir('project'), companionPrompt: '', factory });
  try {
    const first = work.delegate('first', 'do first', tmp.dir('first'));
    const second = work.delegate('second', 'do second', tmp.dir('second'));
    work.submit(work.companionId, 'ongoing conversation');
    await until(() => factory.pending.size === 3);
    factory.finish(first.sessionId, 'PRIVATE_DETAILED_WORKER_OUTPUT');
    factory.finish(second.sessionId, 'another detail');
    await work.wait(first.sessionId); await work.wait(second.sessionId);
    assert.equal(factory.inputs.filter(input => input.text.startsWith('后台工作有更新')).length, 0);
    factory.finish(work.companionId); await work.wait(work.companionId);
    await until(() => work.snapshot().tasks.every(task => !task.noticePending));
    const notices = factory.inputs.filter(input => input.text.startsWith('后台工作有更新'));
    assert.equal(notices.length, 1);
    assert.ok(!notices[0]!.text.includes('PRIVATE_DETAILED_WORKER_OUTPUT'));
    assert.ok(notices[0]!.text.includes(first.id) && notices[0]!.text.includes(second.id));
    assert.equal(work.taskResult(first.id).run.result, 'PRIVATE_DETAILED_WORKER_OUTPUT');
  } finally { await work.close(); tmp.cleanup(); }
});

test('backend shutdown records interruption, retains stopped state and requires explicit continuation', async () => {
  const tmp = temporary(), factory = new ControlledFactory();
  const options = { dataDir: tmp.dir('state'), workspace: tmp.dir('project'), companionPrompt: '', factory, notifyCompanion: false };
  let work = new WorkService(options);
  try {
    const stopped = work.delegate('stopped', 'original', tmp.dir('first'));
    const interrupted = work.delegate('interrupted', 'original', tmp.dir('second'));
    await until(() => factory.pending.size === 2);
    await work.stop(stopped.sessionId);
    const mainId = work.companionId;
    const oldRef = work.getSession(interrupted.sessionId).ref;
    await work.close();
    const count = factory.inputs.length;
    work = new WorkService(options);
    assert.equal(work.companionId, mainId);
    assert.equal(work.taskResult(stopped.id).run.status, 'stopped');
    assert.equal(work.taskResult(interrupted.id).run.status, 'interrupted');
    assert.equal(factory.inputs.length, count);
    const resumed = await work.resume(interrupted.sessionId);
    await until(() => factory.pending.has(interrupted.sessionId));
    assert.equal(factory.opened.at(-1)!.ref, oldRef);
    assert.match(factory.inputs.at(-1)!.text, /核对原会话/);
    factory.finish(interrupted.sessionId); await work.wait(interrupted.sessionId);
    assert.equal(work.getRun(resumed.runId).status, 'returned');
  } finally { await work.close(); tmp.cleanup(); }
});

test('execution errors remain failures and do not create duplicate terminal events', async () => {
  const tmp = temporary(), factory = new ControlledFactory();
  const work = new WorkService({ dataDir: tmp.dir('state'), workspace: tmp.dir('project'), companionPrompt: '', factory, notifyCompanion: false });
  let terminal = 0;
  work.subscribe(event => { if (event.type === 'run' && event.runId && work.getRun(event.runId).status !== 'running') terminal++; });
  try {
    const task = work.delegate('failure', 'work');
    await until(() => factory.pending.has(task.sessionId));
    factory.pending.get(task.sessionId)!.reject(new Error('provider failed'));
    await work.wait(task.sessionId);
    assert.equal(work.taskResult(task.id).run.status, 'failed');
    assert.match(work.taskResult(task.id).run.error!, /provider failed/);
    await work.stop(task.sessionId);
    assert.equal(terminal, 1);
    assert.equal(work.snapshot().tasks.length, 1);
  } finally { await work.close(); tmp.cleanup(); }
});

test('stopping before the first prompt does not persist a nonexistent conversation reference', async () => {
  const tmp = temporary(), factory = new ControlledFactory();
  const work = new WorkService({ dataDir: tmp.dir('state'), workspace: tmp.dir('project'), companionPrompt: '', factory, notifyCompanion: false });
  try {
    const task = work.delegate('stop immediately', 'original');
    await work.stop(task.sessionId);
    assert.equal(work.taskResult(task.id).run.status, 'stopped');
    assert.equal(work.getSession(task.sessionId).ref, undefined);
    assert.equal(factory.inputs.length, 0);
    await work.resume(task.sessionId);
    await until(() => factory.pending.has(task.sessionId));
    factory.finish(task.sessionId); await work.wait(task.sessionId);
    assert.equal(work.taskResult(task.id).run.status, 'returned');
  } finally { await work.close(); tmp.cleanup(); }
});

test('a failed initial steering delivery aborts the already-started execution before releasing it', async () => {
  const tmp = temporary(), factory = new ControlledFactory();
  const originalOpen = factory.open.bind(factory);
  factory.open = async options => ({ ...await originalOpen(options), steer: async () => { throw new Error('steering failed'); } });
  const work = new WorkService({ dataDir: tmp.dir('state'), workspace: tmp.dir('project'), companionPrompt: '', factory, notifyCompanion: false });
  try {
    const task = work.delegate('queued steering', 'work');
    await work.send(task.sessionId, 'new requirement before initialization', 'steer');
    await work.wait(task.sessionId);
    assert.equal(work.taskResult(task.id).run.status, 'failed');
    assert.match(work.taskResult(task.id).run.error!, /steering failed/);
    assert.equal(factory.pending.size, 0);
  } finally { await work.close(); tmp.cleanup(); }
});

test('steering keeps arrival order across session initialization', async () => {
  const tmp = temporary(), factory = new ControlledFactory();
  const originalOpen = factory.open.bind(factory);
  let ready: (() => void) | undefined;
  factory.open = options => new Promise((resolve, reject) => {
    void originalOpen(options).then(handle => { ready = () => resolve(handle); }, reject);
  });
  const work = new WorkService({ dataDir: tmp.dir('state'), workspace: tmp.dir('project'), companionPrompt: '', factory, notifyCompanion: false });
  try {
    const task = work.delegate('initialization', 'work');
    await until(() => Boolean(ready));
    await work.send(task.sessionId, 'first update', 'steer');
    ready!();
    await work.send(task.sessionId, 'second update', 'steer');
    await until(() => factory.steering.length === 2);
    assert.deepEqual(factory.steering.map(item => item.text), ['first update', 'second update']);
    await work.send(task.sessionId, 'third update', 'steer');
    assert.equal(factory.steering.at(-1)!.text, 'third update');
    factory.finish(task.sessionId); await work.wait(task.sessionId);
  } finally { ready?.(); await work.close(); tmp.cleanup(); }
});

test('one message entry steers, queues FIFO, and continues completed workers in the same Pi history', async () => {
  const tmp = temporary(), factory = new ControlledFactory();
  const work = new WorkService({ dataDir: tmp.dir('state'), workspace: tmp.dir('project'), companionPrompt: '', factory, notifyCompanion: false });
  try {
    const task = work.delegate('work', 'first');
    await until(() => factory.pending.has(task.sessionId));
    const ref = work.getSession(task.sessionId).ref;
    const update = await work.send(task.sessionId, 'keep existing changes', 'steer');
    assert.equal(update.delivery, 'steering');
    assert.equal(update.runId, task.runId);
    const a = await work.send(task.sessionId, 'second', 'followUp');
    const b = await work.send(task.sessionId, 'third', 'followUp');
    assert.equal(work.getRun(a.runId).status, 'queued');
    assert.equal(factory.inputs.length, 1);
    const disk = new WorkStore(join(tmp.dir('state'), 'work.sqlite'));
    assert.equal(disk.runs().find(r => r.id === b.runId)?.input, 'third'); disk.close();
    factory.finish(task.sessionId);
    await until(() => factory.inputs.length === 2);
    assert.equal(factory.inputs[1]!.text, 'second');
    assert.equal(work.getRun(b.runId).status, 'queued');
    factory.finish(task.sessionId);
    await until(() => factory.inputs.length === 3);
    assert.equal(factory.inputs[2]!.text, 'third');
    factory.finish(task.sessionId); await work.wait(task.sessionId);
    const tool = companionTools(work).find(tool => tool.name === 'work_message')!;
    await tool.execute({ sessionId: task.sessionId, message: 'fourth: adjust the result' });
    await until(() => factory.inputs.length === 4);
    assert.equal(factory.inputs[3]!.text, 'fourth: adjust the result');
    assert.equal(factory.opened.at(-1)!.ref, ref);
    assert.equal(work.snapshot().tasks.length, 1);
    await tool.execute({ sessionId: task.sessionId, message: 'main chooses immediate steering' });
    assert.equal(factory.steering.at(-1)!.text, 'main chooses immediate steering');
    await tool.execute({ sessionId: task.sessionId, message: 'main chooses next turn', mode: 'followUp' });
    assert.equal(factory.steering.at(-1)!.text, 'main chooses immediate steering');
    factory.finish(task.sessionId);
    await until(() => factory.inputs.length === 5);
    assert.equal(factory.inputs[4]!.text, 'main chooses next turn');
    factory.finish(task.sessionId); await work.wait(task.sessionId);
    assert.equal(work.taskResult(task.id).run.result, 'controlled result');
  } finally { await work.close(); tmp.cleanup(); }
});

test('stop and backend restart preserve queued text without automatically executing it', async () => {
  const tmp = temporary(), factory = new ControlledFactory();
  const options = { dataDir: tmp.dir('state'), workspace: tmp.dir('project'), companionPrompt: '', factory, notifyCompanion: false };
  let work = new WorkService(options);
  try {
    const session = work.createSession('user', 'work');
    await work.send(session.id, 'first');
    const queued = await work.send(session.id, 'do not run after stop', 'followUp');
    await work.stop(session.id);
    assert.equal(work.getRun(queued.runId).status, 'stopped');
    assert.ok(!factory.inputs.some(item => item.text === 'do not run after stop'));
    await work.resume(session.id);
    await until(() => factory.pending.has(session.id));
    assert.match(factory.inputs.at(-1)!.text, /first/);
    assert.ok(!factory.inputs.at(-1)!.text.includes('do not run after stop'));
    factory.finish(session.id); await work.wait(session.id);
    await work.send(session.id, 'explicit new work');
    await until(() => factory.pending.has(session.id));
    const pending = await work.send(session.id, 'preserve across restart', 'followUp');
    await work.close();
    // Simulate a process exit before the shutdown reconciliation reached this row.
    const disk = new WorkStore(join(options.dataDir, 'work.sqlite'));
    const saved = disk.runs().find(run => run.id === pending.runId)!;
    disk.saveRun({ ...saved, status: 'queued', endedAt: undefined }); disk.close();
    const count = factory.inputs.length;
    work = new WorkService(options);
    assert.equal(work.getRun(pending.runId).status, 'interrupted');
    assert.equal(work.getRun(pending.runId).input, 'preserve across restart');
    assert.equal(factory.inputs.length, count);
    await work.send(session.id, 'continue with this corrected requirement');
    await until(() => factory.pending.has(session.id));
    factory.finish(session.id); await work.wait(session.id);
    assert.ok(!factory.inputs.some(item => item.text === 'preserve across restart'));
  } finally { await work.close(); tmp.cleanup(); }
});

test('input arriving at the end of execution starts a subsequent turn instead of being lost', async () => {
  const tmp = temporary(), factory = new ControlledFactory();
  let release!: () => void, delivering = false;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const original = factory.open.bind(factory);
  factory.open = async options => ({ ...await original(options), steer: async () => { delivering = true; await gate; return false; } });
  const work = new WorkService({ dataDir: tmp.dir('state'), workspace: tmp.dir('project'), companionPrompt: '', factory, notifyCompanion: false });
  try {
    const session = work.createSession('user', 'race');
    await work.send(session.id, 'first');
    await until(() => factory.pending.has(session.id));
    const receipt = work.send(session.id, 'late requirement', 'steer');
    await until(() => delivering);
    factory.finish(session.id); release();
    assert.equal((await receipt).delivery, 'queued');
    await until(() => factory.inputs.length === 2);
    assert.equal(factory.inputs[1]!.text, 'late requirement');
    factory.finish(session.id); await work.wait(session.id);
    assert.equal(work.snapshot().runs[0]!.directives.length, 0);
  } finally { release(); await work.close(); tmp.cleanup(); }
});

test('stopping during a late steering delivery cannot start a hidden follow-up', async () => {
  const tmp = temporary(), factory = new ControlledFactory();
  let release!: () => void, delivering = false;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const original = factory.open.bind(factory);
  factory.open = async options => ({ ...await original(options), steer: async () => { delivering = true; await gate; return false; } });
  const work = new WorkService({ dataDir: tmp.dir('state'), workspace: tmp.dir('project'), companionPrompt: '', factory, notifyCompanion: false });
  try {
    const session = work.createSession('user', 'stop race');
    await work.send(session.id, 'first');
    await until(() => factory.pending.has(session.id));
    const delivery = assert.rejects(work.send(session.id, 'late message', 'steer'), /停止/);
    await until(() => delivering);
    const stopped = work.stop(session.id);
    release(); await delivery; await stopped;
    assert.equal(factory.inputs.length, 1);
    assert.equal(work.snapshot().runs.filter(run => run.status === 'queued').length, 0);
    assert.equal(work.snapshot().runs[0]!.status, 'stopped');
  } finally { release(); await work.close(); tmp.cleanup(); }
});

test('user input queues by default; promoting or cancelling a queued message cannot execute it twice', async () => {
  const tmp = temporary(), factory = new ControlledFactory();
  const work = new WorkService({ dataDir: tmp.dir('state'), workspace: tmp.dir('project'), companionPrompt: '', factory, notifyCompanion: false });
  try {
    const session = work.createSession('user', 'queue');
    const first = await work.send(session.id, 'first');
    await until(() => factory.pending.has(session.id));
    const second = await work.send(session.id, 'change now');
    const third = await work.send(session.id, 'cancel this');
    const fourth = await work.send(session.id, 'next turn');
    assert.equal(second.delivery, 'queued');
    assert.equal(factory.steering.length, 0);
    const other = work.createSession('user', 'other');
    await assert.rejects(work.send(other.id, { queuedRunId: second.runId }, 'steer'), /当前会话/);
    assert.throws(() => work.cancelQueued(other.id, third.runId), /此会话/);
    await Promise.all([work.send(session.id, { queuedRunId: second.runId }, 'steer'), work.send(session.id, { queuedRunId: second.runId }, 'steer')]);
    assert.deepEqual(factory.steering, [{ id: session.id, text: 'change now' }]);
    assert.equal(work.getRun(second.runId).status, 'steered');
    assert.deepEqual(work.getRun(first.runId).directives, ['change now']);
    work.cancelQueued(session.id, third.runId);
    await assert.rejects(work.send(session.id, { queuedRunId: third.runId }, 'steer'), /已停止/);
    factory.finish(session.id);
    await until(() => factory.inputs.length === 2);
    // A late click after FIFO has already started this message is also safe.
    await work.send(session.id, { queuedRunId: fourth.runId }, 'steer');
    factory.finish(session.id); await work.wait(session.id);
    assert.deepEqual(factory.inputs.map(item => item.text), ['first', 'next turn']);
    assert.equal(factory.steering.length, 1);
  } finally { await work.close(); tmp.cleanup(); }
});

test('a promoted message falling past the execution boundary keeps its original queued identity', async () => {
  const tmp = temporary(), factory = new ControlledFactory();
  let release!: () => void, delivering = false;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const original = factory.open.bind(factory);
  factory.open = async options => ({ ...await original(options), steer: async () => { delivering = true; await gate; return false; } });
  const work = new WorkService({ dataDir: tmp.dir('state'), workspace: tmp.dir('project'), companionPrompt: '', factory, notifyCompanion: false });
  try {
    const session = work.createSession('user', 'race');
    await work.send(session.id, 'first');
    await until(() => factory.pending.has(session.id));
    const queued = await work.send(session.id, 'late update');
    const promotion = work.send(session.id, { queuedRunId: queued.runId }, 'steer');
    await until(() => delivering);
    factory.finish(session.id); release();
    assert.deepEqual(await promotion, { runId: queued.runId, delivery: 'queued' });
    await until(() => factory.inputs.length === 2);
    factory.finish(session.id); await work.wait(session.id);
    assert.equal(work.snapshot().runs.length, 2);
    assert.equal(work.getRun(queued.runId).status, 'returned');
    assert.equal(work.snapshot().runs[0]!.directives.length, 0);
  } finally { release(); await work.close(); tmp.cleanup(); }
});
