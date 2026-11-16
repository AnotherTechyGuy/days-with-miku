import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { changedPaths, sameFile, Snapshots } from './snapshots.js';
import { differences, planChanges, textContent } from './changes.js';
import { WorkspaceStore, type FileChange, type FileOperation, type Revision, type RevisionInfo, type WorkspaceRecord, type WorkspaceState } from './store.js';
export type { WorkspaceRecord, WorkspaceState, RevisionInfo, OperationInfo } from './store.js';

export interface RevisionDiff {
  revision: RevisionInfo;
  files: { path: string; kind: 'added' | 'deleted' | 'modified'; before?: string; after?: string; binary: boolean; truncated: boolean }[];
}

export function workspacePath(path: string): string {
  const actual = realpathSync(resolve(path));
  if (!statSync(actual).isDirectory()) throw new Error('工作路径必须是目录');
  return actual;
}

// Compare paths for explicit legacy file operations, not agent execution locks.
function overlap(a: string, b: string): boolean {
  const normalize = (s: string) => process.platform === 'win32' ? s.toLowerCase() : s;
  const inside = (parent: string, child: string) => {
    const rel = relative(normalize(parent), normalize(child));
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
  };
  return inside(a, b) || inside(b, a);
}

// Owns file facts only. Work owns who is executing and why; neither UI nor Pi
// participates in Git, snapshots, conflict checking or recovery.
export class WorkspaceManager {
  private readonly store: WorkspaceStore;
  private readonly files: Snapshots;
  private readonly held = new Set<string>();
  private readonly waiters = new Set<() => void>();
  private readonly jobs = new Set<Promise<unknown>>();
  private closing = false;

  constructor(private readonly dataDir: string) {
    this.store = new WorkspaceStore(resolve(dataDir, 'work.sqlite'));
    this.files = new Snapshots(dataDir);
    for (const workspace of this.store.workspaces()) {
      if (workspace.status === 'preparing') this.store.saveWorkspace({ ...workspace, status: 'interrupted', error: '副本准备被中断；继续时核对已有文件。' });
    }
    for (const operation of this.store.operations()) {
      if (operation.status === 'pending') this.store.saveOperation({ ...operation, status: 'needs-attention', error: '文件操作被中断；请明确选择完成或回退本次操作。' });
    }
  }

  get(id: string): WorkspaceRecord {
    const value = this.store.workspaces().find(item => item.id === id);
    if (!value) throw new Error('找不到工作副本');
    return value;
  }
  private revision(id: string): Revision {
    const value = this.store.revisions().find(item => item.id === id);
    if (!value) throw new Error('找不到文件版本');
    return value;
  }
  private operation(id: string): FileOperation {
    const value = this.store.operations().find(item => item.id === id);
    if (!value) throw new Error('找不到文件操作');
    return value;
  }
  private info(revision: Revision): RevisionInfo {
    const { files, ...info } = revision;
    return { ...info, changedFiles: changedPaths(revision.baseId ? this.revision(revision.baseId).files : {}, files).length };
  }
  snapshot(): WorkspaceState {
    const workspaces = this.store.workspaces();
    return {
      workspaces,
      revisions: this.store.revisions().filter(item => workspaces.some(workspace => workspace.id === item.workspaceId && workspace.baselineId !== item.id)).map(item => this.info(item)),
      operations: this.store.operations().map(({ changes, ...item }) => ({ ...item, paths: changes.map(change => change.path) })),
    };
  }
  // Serialize explicit legacy file operations against one another.
  conflicts(a: string, b: string): boolean {
    const owned = (path: string) => { const rel = relative(this.dataDir, path); return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)); };
    // Managed copies/state are excluded from the source's snapshot scope.
    return owned(a) === owned(b) && overlap(a, b);
  }
  async acquire(root: string): Promise<() => void> {
    while ([...this.held].some(path => this.conflicts(path, root))) {
      await new Promise<void>(done => {
        const wake = () => { this.waiters.delete(wake); done(); };
        this.waiters.add(wake);
      });
    }
    this.held.add(root);
    let released = false;
    return () => { if (released) return; released = true; this.held.delete(root); for (const wake of [...this.waiters]) wake(); };
  }
  private assertSettled(root: string): void {
    if (this.store.operations().some(item => ['pending', 'needs-attention'].includes(item.status) && this.conflicts(this.get(item.workspaceId).source, root))) {
      throw new Error('此目录有待核对的文件操作；请先完成或回退该操作');
    }
  }
  private track<T>(action: () => Promise<T>): Promise<T> {
    if (this.closing) return Promise.reject(new Error('后台正在关闭'));
    const promise = action();
    this.jobs.add(promise);
    void promise.finally(() => this.jobs.delete(promise)).catch(() => {});
    return promise;
  }

  // Work checks active sessions before explicitly checkpointing a legacy copy.
  async checkpoint(id: string): Promise<RevisionInfo> {
    const workspace = this.get(id);
    if (workspace.status !== 'ready' || !workspace.baselineId) throw new Error('副本尚未准备好');
    const previous = this.store.revisions().filter(item => item.workspaceId === id && item.id !== workspace.baselineId).at(-1);
    const knownPaths = [...Object.keys(this.revision(workspace.baselineId).files), ...Object.keys(previous?.files ?? {})];
    const files = await this.files.capture(workspace.cwd, knownPaths);
    if (previous && changedPaths(previous.files, files).length === 0) return this.info(previous);
    const revision: Revision = { id: randomUUID(), workspaceId: id, createdAt: new Date().toISOString(), baseId: workspace.baselineId, files };
    this.store.saveRevision(revision);
    return this.info(revision);
  }

  async diff(id: string): Promise<RevisionDiff> {
    const revision = this.revision(id);
    const before = revision.baseId ? this.revision(revision.baseId).files : {};
    const files: RevisionDiff['files'] = [];
    let remaining = 256000;
    for (const path of changedPaths(before, revision.files)) {
      const old = before[path], current = revision.files[path];
      const a = old ? textContent(await this.files.content(old)) : '';
      const b = current ? textContent(await this.files.content(current)) : '';
      const limit = Math.min(16000, remaining);
      files.push({ path, kind: !old ? 'added' : !current ? 'deleted' : 'modified', before: a?.slice(0, limit), after: b?.slice(0, limit), binary: a === undefined || b === undefined, truncated: (a?.length ?? 0) > limit || (b?.length ?? 0) > limit });
      remaining = Math.max(0, remaining - Math.min(a?.length ?? 0, limit) - Math.min(b?.length ?? 0, limit));
    }
    return { revision: this.info(revision), files };
  }

  apply(id: string): Promise<FileOperation> {
    return this.track(async () => {
      const revision = this.revision(id);
      const initial = this.get(revision.workspaceId);
      const release = await this.acquire(initial.source);
      try {
        const workspace = this.get(initial.id);
        this.assertSettled(workspace.source);
        if (workspace.appliedRevisionId === id && workspace.lastOperationId) return this.operation(workspace.lastOperationId);
        const base = this.revision(workspace.appliedRevisionId ?? workspace.baselineId!);
        const changes = await planChanges(this.files, workspace.source, differences(base.files, revision.files));
        return await this.commit(workspace, { id: randomUUID(), workspaceId: workspace.id, kind: 'apply', status: 'pending', createdAt: new Date().toISOString(), changes, previousRevisionId: workspace.appliedRevisionId, nextRevisionId: id });
      } finally { release(); }
    });
  }
  undo(id: string): Promise<FileOperation> {
    return this.track(async () => {
      const original = this.operation(id), initial = this.get(original.workspaceId);
      const release = await this.acquire(initial.source);
      try {
        const workspace = this.get(initial.id);
        this.assertSettled(workspace.source);
        if (original.status !== 'complete' || workspace.lastOperationId !== id) throw new Error('只能撤回这项交付最近一次已完成的文件操作');
        const changes = await planChanges(this.files, workspace.source, original.changes.map(item => ({ path: item.path, before: item.after, after: item.before })));
        return await this.commit(workspace, { id: randomUUID(), workspaceId: workspace.id, kind: 'undo', status: 'pending', createdAt: new Date().toISOString(), changes, previousRevisionId: workspace.appliedRevisionId, nextRevisionId: original.previousRevisionId, reverses: id });
      } finally { release(); }
    });
  }
  private async commit(workspace: WorkspaceRecord, operation: FileOperation): Promise<FileOperation> {
    this.store.saveOperation(operation);
    try {
      for (const change of operation.changes) await this.files.write(workspace.source, change.path, change.before, change.after);
      this.finish(workspace, operation);
      return operation;
    } catch (error) {
      operation.status = 'needs-attention'; operation.error = error instanceof Error ? error.message : String(error);
      this.store.saveOperation(operation);
      throw new Error(`文件操作 ${operation.id} 尚未完成；请核对后选择完成或回退。${operation.error}`);
    }
  }
  private finish(workspace: WorkspaceRecord, operation: FileOperation) {
    operation.status = 'complete'; operation.error = undefined;
    workspace.appliedRevisionId = operation.nextRevisionId;
    workspace.lastOperationId = operation.id;
    this.store.finish(workspace, operation);
  }
  recover(id: string, action: 'finish' | 'rollback'): Promise<FileOperation> {
    return this.track(async () => {
      const initial = this.operation(id), workspace = this.get(initial.workspaceId);
      const release = await this.acquire(workspace.source);
      try {
        const operation = this.operation(id);
        if (!['pending', 'needs-attention'].includes(operation.status)) throw new Error('该文件操作不需要恢复');
        const changes: FileChange[] = [];
        for (const change of operation.changes) {
          const current = await this.files.read(workspace.source, change.path);
          if (!sameFile(current, change.before) && !sameFile(current, change.after)) throw new Error(`恢复冲突，尚未写入；请先核对外部修改：${change.path}`);
          const desired = action === 'finish' ? change.after : change.before;
          if (!sameFile(current, desired)) changes.push({ path: change.path, before: current, after: desired });
        }
        // Keep the original journal until all writes and metadata have completed.
        for (const change of changes) await this.files.write(workspace.source, change.path, change.before, change.after);
        if (action === 'finish') this.finish(this.get(workspace.id), operation);
        else { operation.status = 'rolled-back'; operation.error = undefined; this.store.saveOperation(operation); }
        return operation;
      } finally { release(); }
    });
  }
  async close() { this.closing = true; await Promise.allSettled([...this.jobs]); this.store.close(); }
}
