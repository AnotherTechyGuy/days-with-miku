import { DatabaseSync } from 'node:sqlite';
import type { FileVersion, Manifest } from './snapshots.js';

export interface WorkspaceRecord {
  id: string; title: string; source: string; cwd: string;
  status: 'new' | 'preparing' | 'ready' | 'interrupted' | 'failed';
  kind: 'copy' | 'git'; createdAt: string; baselineId?: string; head?: string; error?: string;
  appliedRevisionId?: string; lastOperationId?: string;
}
export interface Revision {
  id: string; workspaceId: string; createdAt: string; sourceRunId?: string; baseId?: string; files: Manifest;
}
export interface FileChange { path: string; before?: FileVersion; after?: FileVersion; }
export interface FileOperation {
  id: string; workspaceId: string; kind: 'apply' | 'undo'; status: 'pending' | 'complete' | 'needs-attention' | 'rolled-back';
  createdAt: string; changes: FileChange[]; previousRevisionId?: string; nextRevisionId?: string; reverses?: string; error?: string;
}
export type RevisionInfo = Omit<Revision, 'files'> & { changedFiles: number };
export type OperationInfo = Omit<FileOperation, 'changes'> & { paths: string[] };
export interface WorkspaceState { workspaces: WorkspaceRecord[]; revisions: RevisionInfo[]; operations: OperationInfo[]; }

// Same local database, own tables; no reads or writes of work's task/session tables.
export class WorkspaceStore {
  private readonly db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;');
    for (const table of ['workspaces', 'file_revisions', 'file_operations']) this.db.exec(`CREATE TABLE IF NOT EXISTS ${table} (id TEXT PRIMARY KEY, body TEXT NOT NULL)`);
  }
  private list<T>(table: string): T[] { return this.db.prepare(`SELECT body FROM ${table} ORDER BY rowid`).all().map(row => JSON.parse(String(row.body)) as T); }
  private save(table: string, item: { id: string }) { this.db.prepare(`INSERT INTO ${table}(id,body) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body`).run(item.id, JSON.stringify(item)); }
  workspaces() { return this.list<WorkspaceRecord>('workspaces'); }
  revisions() { return this.list<Revision>('file_revisions'); }
  operations() { return this.list<FileOperation>('file_operations'); }
  saveWorkspace(item: WorkspaceRecord) { this.save('workspaces', item); }
  saveRevision(item: Revision) { this.save('file_revisions', item); }
  saveOperation(item: FileOperation) { this.save('file_operations', item); }
  finish(workspace: WorkspaceRecord, operation: FileOperation) {
    this.db.exec('BEGIN IMMEDIATE');
    try { this.saveWorkspace(workspace); this.saveOperation(operation); this.db.exec('COMMIT'); }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  close() { this.db.close(); }
}
