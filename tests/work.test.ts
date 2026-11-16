import assert from 'node:assert/strict';
import test from 'node:test';
import { WorkService } from '../src/work/index.js';
import { companionTools } from '../src/companion/index.js';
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
    await work.steer(first.sessionId, 'preserve the public API');
    assert.deepEqual(factory.steering, [{ id: first.sessionId, text: 'preserve the public API' }]);
    await work.stop(first.sessionId);
    assert.equal(work.taskResult(first.id).run.status, 'stopped');
    assert.equal(work.taskResult(second.id).run.status, 'running');
    factory.finish(second.sessionId); await work.wait(second.sessionId);
    assert.equal(work.taskResult(second.id).run.status, 'returned');
    const child = factory.opened.find(value => value.id === second.sessionId)!;
    const main = factory.opened.find(value => value.id === work.companionId)!;
    assert.equal(child.appendPrompt, undefined);
    assert.deepEqual(child.tools, []);
    assert.ok(main.appendPrompt?.includes('main identity'));
    assert.ok(main.tools?.some(tool => tool.name === 'work_delegate'));
  } finally { await work.close(); tmp.cleanup(); }
});

test('overlapping write directories are rejected while independent work can run', async () => {
  const tmp = temporary(), factory = new ControlledFactory();
  const work = new WorkService({ dataDir: tmp.dir('state'), workspace: tmp.dir('project'), companionPrompt: '', factory, notifyCompanion: false });
  try {
    const task = work.delegate('one', 'work', tmp.dir('project'));
    assert.throws(() => work.delegate('two', 'work', tmp.dir('project/nested')), /重叠目录/);
    const user = work.createSession('user', 'independent', tmp.dir('another'));
    work.submit(user.id, 'work directly');
    await until(() => factory.pending.size === 2);
    await work.stop(task.sessionId); await work.stop(user.id);
    const options = factory.opened.find(value => value.id === user.id)!;
    assert.equal(options.appendPrompt, undefined);
    assert.deepEqual(options.tools, []);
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
    const resumed = work.resume(interrupted.sessionId);
    await until(() => factory.pending.has(interrupted.sessionId));
    assert.equal(factory.opened.at(-1)!.ref, oldRef);
    assert.match(factory.inputs.at(-1)!.text, /核对原会话/);
    factory.finish(interrupted.sessionId); await work.wait(interrupted.sessionId);
    assert.equal(work.getRun(resumed.id).status, 'returned');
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
    work.resume(task.sessionId);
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
    await work.steer(task.sessionId, 'new requirement before initialization');
    await work.wait(task.sessionId);
    assert.equal(work.taskResult(task.id).run.status, 'failed');
    assert.match(work.taskResult(task.id).run.error!, /steering failed/);
    assert.equal(factory.pending.size, 0);
  } finally { await work.close(); tmp.cleanup(); }
});
