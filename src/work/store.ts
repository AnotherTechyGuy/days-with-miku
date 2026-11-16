import { DatabaseSync } from 'node:sqlite';
import type { RunRecord, SessionRecord, TaskRecord, WorkSnapshot } from './types.js';

// One local writer. Pi owns transcripts; these tables only hold product metadata.
export class WorkStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;');
    for (const table of ['sessions', 'runs', 'tasks']) {
      this.db.exec(`CREATE TABLE IF NOT EXISTS ${table} (id TEXT PRIMARY KEY, body TEXT NOT NULL)`);
    }
  }

  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private save(table: 'sessions' | 'runs' | 'tasks', value: { id: string }): void {
    this.db.prepare(`INSERT INTO ${table} (id,body) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body`)
      .run(value.id, JSON.stringify(value));
  }

  private list<T>(table: 'sessions' | 'runs' | 'tasks'): T[] {
    return this.db.prepare(`SELECT body FROM ${table} ORDER BY rowid`).all().map(row => JSON.parse(String(row.body)) as T);
  }

  saveSession(value: SessionRecord): void { this.save('sessions', value); }
  saveRun(value: RunRecord): void { this.save('runs', value); }
  saveTask(value: TaskRecord): void { this.save('tasks', value); }
  sessions(): SessionRecord[] { return this.list('sessions'); }
  runs(): RunRecord[] { return this.list('runs'); }
  tasks(): TaskRecord[] { return this.list('tasks'); }
  snapshot(): WorkSnapshot { return { sessions: this.sessions(), runs: this.runs(), tasks: this.tasks() }; }
  close(): void { this.db.close(); }
}
