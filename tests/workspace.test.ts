import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, unlinkSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { WorkspaceManager } from '../src/workspace/index.js';
import { Snapshots } from '../src/workspace/snapshots.js';
import { WorkService } from '../src/work/index.js';
import { ControlledFactory, legacyWorkspace, temporary, until } from './helpers.js';

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { windowsHide: true, encoding: 'utf8' });
const read = (root: string, path: string) => readFileSync(join(root, path), 'utf8');
const write = (root: string, path: string, text: string | Buffer) => writeFileSync(join(root, path), text);
const lines = Array.from({ length: 24 }, (_, index) => `line ${index}\n`).join('');

test('legacy checkpoint/apply preserves the source Git index, unrelated files and baseline files later ignored', async () => {
  const tmp = temporary(), source = tmp.dir('project');
  git(source, 'init'); git(source, 'config', 'user.name', 'Test'); git(source, 'config', 'user.email', 'test@example.invalid');
  git(source, 'config', 'core.autocrlf', 'false');
  write(source, 'tracked.txt', 'committed\n'); write(source, 'deleted.txt', 'delete me\n');
  write(source, '.gitignore', '.miku/\nignored.txt\n');
  git(source, 'add', '.'); git(source, 'commit', '-m', 'fixture');
  write(source, 'tracked.txt', 'staged\n'); git(source, 'add', 'tracked.txt'); write(source, 'tracked.txt', 'dirty current\n');
  unlinkSync(join(source, 'deleted.txt'));
  write(source, 'new.txt', 'untracked\n'); write(source, 'ignored.txt', 'ignored\n'); write(source, '.env', 'test placeholder\n');
  const head = git(source, 'rev-parse', 'HEAD'), index = git(source, 'diff', '--cached'), status = git(source, 'status', '--porcelain');
  const manager = new WorkspaceManager(tmp.dir('project/.miku'));
  try {
    const copy = await legacyWorkspace(tmp.dir('project/.miku'), source, 'change');
    assert.equal(read(copy.cwd, 'tracked.txt'), 'dirty current\n');
    assert.equal(read(copy.cwd, 'new.txt'), 'untracked\n');
    assert.equal(existsSync(join(copy.cwd, 'deleted.txt')), false);
    assert.equal(existsSync(join(copy.cwd, '.env')), false);
    assert.equal(existsSync(join(copy.cwd, 'ignored.txt')), false);
    write(copy.cwd, 'tracked.txt', 'candidate\n');
    const revision = await manager.checkpoint(copy.id);
    assert.equal(revision.changedFiles, 1);
    assert.equal(read(source, 'tracked.txt'), 'dirty current\n');
    assert.equal(git(source, 'rev-parse', 'HEAD'), head);
    assert.equal(git(source, 'diff', '--cached'), index);
    assert.equal(git(source, 'status', '--porcelain'), status);
    const operation = await manager.apply(revision.id);
    assert.equal(read(source, 'tracked.txt'), 'candidate\n');
    await manager.undo(operation.id);
    assert.equal(read(source, 'tracked.txt'), 'dirty current\n');
    assert.equal(git(source, 'diff', '--cached'), index);
    // Adding an ignore rule must not manufacture a deletion of a baseline file.
    write(copy.cwd, '.gitignore', read(copy.cwd, '.gitignore') + 'new.txt\n');
    const ignoredLater = await manager.checkpoint(copy.id);
    assert.ok(!(await manager.diff(ignoredLater.id)).files.some(file => file.path === 'new.txt'));
    await manager.apply(ignoredLater.id);
    assert.equal(read(source, 'new.txt'), 'untracked\n');

  } finally { await manager.close(); tmp.cleanup(); }
});

test('separate copies merge independent edits; undo/redo preserve later user and other-delivery edits, conflicts write nothing', async () => {
  const tmp = temporary(), source = tmp.dir('project'), manager = new WorkspaceManager(tmp.dir('state'));
  write(source, 'file.txt', lines);
  try {
    const a = await legacyWorkspace(tmp.dir('state'), source, 'a'), b = await legacyWorkspace(tmp.dir('state'), source, 'b');
    write(a.cwd, 'file.txt', lines.replace('line 2\n', 'A\n'));
    write(b.cwd, 'file.txt', lines.replace('line 12\n', 'B\n'));
    const ar = await manager.checkpoint(a.id), br = await manager.checkpoint(b.id);
    const [ao, bo] = await Promise.all([manager.apply(ar.id), manager.apply(br.id)]);
    assert.equal(read(source, 'file.txt'), lines.replace('line 2\n', 'A\n').replace('line 12\n', 'B\n'));
    assert.equal((await manager.apply(ar.id)).id, ao.id); // Idempotent, no repeated write.
    write(source, 'file.txt', read(source, 'file.txt').replace('line 22\n', 'USER\n'));
    const undo = await manager.undo(ao.id);
    assert.equal(read(source, 'file.txt'), lines.replace('line 12\n', 'B\n').replace('line 22\n', 'USER\n'));
    await manager.undo(undo.id); // Undo an undo.
    assert.match(read(source, 'file.txt'), /A\n/);
    assert.match(read(source, 'file.txt'), /USER\n/);
    write(source, 'file.txt', read(source, 'file.txt').replace('B\n', 'USER AT B\n'));
    await assert.rejects(manager.undo(bo.id), /冲突/);
    assert.match(read(source, 'file.txt'), /USER AT B/);
    write(b.cwd, 'added.txt', 'must not leak on conflict');
    write(b.cwd, 'file.txt', read(b.cwd, 'file.txt').replace('B\n', 'B revised\n'));
    const conflict = await manager.checkpoint(b.id);
    await assert.rejects(manager.apply(conflict.id), /冲突/);
    assert.equal(existsSync(join(source, 'added.txt')), false);
  } finally { await manager.close(); tmp.cleanup(); }
});

test('add/delete/rename/binary versions apply and undo without touching excluded or unrelated files', async () => {
  const tmp = temporary(), source = tmp.dir('project'), manager = new WorkspaceManager(tmp.dir('state'));
  write(source, 'old.txt', 'rename'); write(source, 'delete.txt', 'delete');
  write(source, 'image.bin', Buffer.from([0, 1, 2])); write(source, '.env', 'private fixture');
  try {
    const copy = await legacyWorkspace(tmp.dir('state'), source, 'files');
    write(copy.cwd, 'renamed.txt', read(copy.cwd, 'old.txt')); unlinkSync(join(copy.cwd, 'old.txt')); unlinkSync(join(copy.cwd, 'delete.txt'));
    write(copy.cwd, 'new.txt', 'new'); write(copy.cwd, 'image.bin', Buffer.from([0, 2, 3]));
    const revision = await manager.checkpoint(copy.id);
    write(source, 'unrelated.txt', 'later user file');
    const operation = await manager.apply(revision.id);
    assert.equal(existsSync(join(source, 'old.txt')), false);
    assert.equal(existsSync(join(source, 'delete.txt')), false);
    assert.equal(read(source, 'renamed.txt'), 'rename');
    assert.deepEqual(readFileSync(join(source, 'image.bin')), Buffer.from([0, 2, 3]));
    await manager.undo(operation.id);
    assert.equal(read(source, 'old.txt'), 'rename'); assert.equal(read(source, 'delete.txt'), 'delete');
    assert.equal(existsSync(join(source, 'renamed.txt')), false); assert.equal(existsSync(join(source, 'new.txt')), false);
    assert.deepEqual(readFileSync(join(source, 'image.bin')), Buffer.from([0, 1, 2]));
    assert.equal(read(source, '.env'), 'private fixture'); assert.equal(read(source, 'unrelated.txt'), 'later user file');
  } finally { await manager.close(); tmp.cleanup(); }
});

test('partially written apply is journaled; restart never replays it; explicit recovery protects external edits and can finish or roll back', async () => {
  const tmp = temporary(), source = tmp.dir('project'), data = tmp.dir('state');
  let manager = new WorkspaceManager(data);
  const originalWrite = Snapshots.prototype.write;
  write(source, 'a.txt', 'before a'); write(source, 'b.txt', 'before b');
  try {
    const copy = await legacyWorkspace(tmp.dir('state'), source, 'interruption');
    write(copy.cwd, 'a.txt', 'after a'); write(copy.cwd, 'b.txt', 'after b');
    const revision = await manager.checkpoint(copy.id);
    let fault = true;
    Snapshots.prototype.write = async function (...args) {
      await originalWrite.apply(this, args);
      if (args[0] === source && fault) { fault = false; throw new Error('injected I/O interruption after first write'); }
    };
    await assert.rejects(manager.apply(revision.id), /尚未完成/);
    Snapshots.prototype.write = originalWrite;
    const operation = manager.snapshot().operations[0]!;
    assert.equal(operation.status, 'needs-attention');
    assert.equal(read(source, 'a.txt'), 'after a'); assert.equal(read(source, 'b.txt'), 'before b');
    await manager.close(); manager = new WorkspaceManager(data);
    assert.equal(read(source, 'b.txt'), 'before b'); // No automatic replay.
    await assert.rejects(manager.apply(revision.id), /待核对/);
    write(source, 'b.txt', 'external edit');
    await assert.rejects(manager.recover(operation.id, 'rollback'), /恢复冲突/);
    assert.equal(read(source, 'a.txt'), 'after a'); // Preflight checks all files.
    write(source, 'b.txt', 'before b');
    await manager.recover(operation.id, 'rollback');
    assert.equal(read(source, 'a.txt'), 'before a');
    assert.equal(manager.get(copy.id).appliedRevisionId, undefined);
    // A second interruption is recovered in the other direction.
    fault = true;
    Snapshots.prototype.write = async function (...args) {
      await originalWrite.apply(this, args);
      if (args[0] === source && fault) { fault = false; throw new Error('injected I/O interruption'); }
    };
    await assert.rejects(manager.apply(revision.id)); Snapshots.prototype.write = originalWrite;
    const second = manager.snapshot().operations.at(-1)!;
    await manager.close(); manager = new WorkspaceManager(data);
    await manager.recover(second.id, 'finish');
    assert.equal(read(source, 'a.txt'), 'after a'); assert.equal(read(source, 'b.txt'), 'after b');
    assert.equal(manager.get(copy.id).appliedRevisionId, revision.id);
  } finally { Snapshots.prototype.write = originalWrite; await manager.close(); tmp.cleanup(); }
});

test('legacy copies and file operations survive upgrade while new work uses the original directory', async () => {
  const tmp = temporary(), source = tmp.dir('project'), factory = new ControlledFactory();
  const options = { dataDir: tmp.dir('project/.miku'), workspace: source, factory, companionPrompt: '', notifyCompanion: false };
  write(source, 'file.txt', 'base');
  const legacy = new WorkspaceManager(options.dataDir);
  const copy = await legacyWorkspace(options.dataDir, source, 'old work');
  write(copy.cwd, 'file.txt', 'old candidate');
  const revision = await legacy.checkpoint(copy.id);
  await legacy.close();
  let work = new WorkService(options);
  try {
    const operation = await work.applyRevision(revision.id);
    const shared = work.createSession('user', 'existing history', undefined, { workspaceId: copy.id });
    const direct = work.delegate('new work', 'work');
    await work.send(shared.id, 'continue');
    await until(() => factory.pending.size === 2);
    assert.equal(work.getSession(direct.sessionId).cwd, source);
    assert.equal(work.getSession(shared.id).cwd, copy.cwd);
    write(copy.cwd, 'file.txt', 'later manual work');
    factory.finish(shared.id); await work.wait(shared.id);
    assert.equal(work.listWorkspaces().revisions.length, 1);
    assert.equal(read(source, 'file.txt'), 'old candidate');
    await work.close(); work = new WorkService(options);
    assert.equal(work.listWorkspaces().operations.find(item => item.id === operation.id)?.status, 'complete');
    assert.equal(read(copy.cwd, 'file.txt'), 'later manual work');
    await work.undoOperation(operation.id);
    assert.equal(read(source, 'file.txt'), 'base');
    assert.equal(work.getSession(shared.id).cwd, copy.cwd);
  } finally { await work.close(); tmp.cleanup(); }
});

test('legacy checkpoints and applies reject directory junctions', async () => {
  const tmp = temporary(), source = tmp.dir('project'), data = tmp.dir('state');
  const manager = new WorkspaceManager(data);
  write(source, 'a.txt', 'a'); write(source, 'b.txt', 'b');
  try {
    const workspace = await legacyWorkspace(data, source);
    const outside = tmp.dir('outside'); write(outside, 'guard.txt', 'untouched');
    symlinkSync(outside, join(workspace.cwd, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(manager.checkpoint(workspace.id), /链接|联接/);
    assert.equal(read(outside, 'guard.txt'), 'untouched');
    // Also block a junction substituted in the source between checkpoint and apply.
    unlinkSync(join(workspace.cwd, 'link'));
    const nested = join(workspace.cwd, 'folder');
    const { mkdirSync } = await import('node:fs'); mkdirSync(nested);
    write(nested, 'guard.txt', 'candidate');
    const revision = await manager.checkpoint(workspace.id);
    symlinkSync(outside, join(source, 'folder'), process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(manager.apply(revision.id), /链接|联接/);
    assert.equal(read(outside, 'guard.txt'), 'untouched');
  } finally { await manager.close(); tmp.cleanup(); }
});

test('actual child-process exit leaves a durable pending journal that restart reconciles without replay', async () => {
  const tmp = temporary(), source = tmp.dir('project'), data = tmp.dir('state');
  write(source, 'a.txt', 'before a'); write(source, 'b.txt', 'before b');
  let manager: WorkspaceManager | undefined;
  try {
    await assert.rejects(promisify(execFile)(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('./fixtures/workspace-crash.ts', import.meta.url)), source, data], { windowsHide: true }), error => (error as { code?: number }).code === 73);
    assert.equal(read(source, 'a.txt'), 'after a'); assert.equal(read(source, 'b.txt'), 'before b');
    manager = new WorkspaceManager(data);
    const operation = manager.snapshot().operations[0]!;
    assert.equal(operation.status, 'needs-attention');
    assert.equal(read(source, 'b.txt'), 'before b');
    await manager.recover(operation.id, 'finish');
    assert.equal(read(source, 'b.txt'), 'after b');
    await manager.undo(operation.id);
    assert.equal(read(source, 'a.txt'), 'before a'); assert.equal(read(source, 'b.txt'), 'before b');
  } finally { await manager?.close(); tmp.cleanup(); }
});
