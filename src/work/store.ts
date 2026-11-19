import { DatabaseSync } from 'node:sqlite';
import type { AttentionState, RunRecord, ScheduleRecord, SessionRecord, TaskRecord, WorkSnapshot } from './types.js';

// One local writer. Pi owns transcripts; these tables only hold product metadata.
export class WorkStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;');
    for (const table of ['sessions', 'runs', 'tasks', 'schedules', 'attention']) {
      this.db.exec(`CREATE TABLE IF NOT EXISTS ${table} (id TEXT PRIMARY KEY, body TEXT NOT NULL)`);
    }
    this.db.exec("CREATE INDEX IF NOT EXISTS runs_by_session ON runs(json_extract(body,'$.sessionId')); CREATE INDEX IF NOT EXISTS reviews_by_source ON sessions(json_extract(body,'$.skillReview.sourceId'))");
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

  private save(table: 'sessions' | 'runs' | 'tasks' | 'schedules' | 'attention', value: { id: string }): void {
    this.db.prepare(`INSERT INTO ${table} (id,body) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body`)
      .run(value.id, JSON.stringify(value));
  }

  private list<T>(table: 'sessions' | 'runs' | 'tasks' | 'schedules' | 'attention'): T[] {
    return this.db.prepare(`SELECT body FROM ${table} ORDER BY rowid`).all().map(row => JSON.parse(String(row.body)) as T);
  }

  private record<T>(table: 'sessions' | 'runs', id: string): T {
    const row = this.db.prepare(`SELECT body FROM ${table} WHERE id=?`).get(id);
    if (!row) throw new Error(table === 'sessions' ? '找不到 session' : '找不到运行');
    return JSON.parse(String(row.body)) as T;
  }
  session(id: string) { return this.record<SessionRecord>('sessions', id); }
  run(id: string) { return this.record<RunRecord>('runs', id); }

  saveSession(value: SessionRecord): void { this.save('sessions', value); }
  saveRun(value: RunRecord): void { this.save('runs', value); }
  recentRuns(sessionId: string, limit: number) {
    return this.db.prepare("SELECT body FROM runs WHERE json_extract(body,'$.sessionId')=? AND json_extract(body,'$.status')='returned' ORDER BY rowid DESC LIMIT ?")
      .all(sessionId,limit).reverse().map(row=>JSON.parse(String(row.body)) as RunRecord);
  }
  newUserTurns(sessionId: string, through?: string) {
    return this.db.prepare(`SELECT body FROM runs WHERE json_extract(body,'$.sessionId')=? AND json_extract(body,'$.source')='user'
      AND json_extract(body,'$.status')='returned' AND rowid>coalesce((SELECT rowid FROM runs WHERE id=?),0)
      ORDER BY rowid DESC LIMIT 10`).all(sessionId,through ?? '').reverse().map(row=>JSON.parse(String(row.body)) as RunRecord);
  }
  runningUser(sessionId: string) {
    const row = this.db.prepare("SELECT body FROM runs WHERE json_extract(body,'$.sessionId')=? AND json_extract(body,'$.status')='running' AND json_extract(body,'$.source')='user' ORDER BY rowid DESC LIMIT 1").get(sessionId);
    return row && JSON.parse(String(row.body)) as RunRecord;
  }
  lastRun(sessionId: string) {
    const row = this.db.prepare("SELECT body FROM runs WHERE json_extract(body,'$.sessionId')=? ORDER BY rowid DESC LIMIT 1").get(sessionId);
    return row && JSON.parse(String(row.body)) as RunRecord;
  }
  saveTask(value: TaskRecord): void { this.save('tasks', value); }
  sessions(): SessionRecord[] { return this.list('sessions'); }
  runs(): RunRecord[] { return this.list('runs'); }
  reviewRecords(sourceId: string) {
    const sessions = this.db.prepare("SELECT body FROM sessions WHERE json_extract(body,'$.skillReview.sourceId')=? ORDER BY rowid")
      .all(sourceId).map(row => JSON.parse(String(row.body)) as SessionRecord);
    const runs = this.db.prepare(`SELECT body FROM runs WHERE json_extract(body,'$.sessionId')=? OR json_extract(body,'$.sessionId') IN
      (SELECT id FROM sessions WHERE json_extract(body,'$.skillReview.sourceId')=?) ORDER BY rowid`)
      .all(sourceId, sourceId).map(row => JSON.parse(String(row.body)) as RunRecord);
    return { sessions, runs };
  }
  conversationRuns(sessionId: string, before?: string): RunRecord[] {
    // Row IDs survive run updates. New messages don't shift an older page.
    return this.db.prepare(`SELECT body FROM runs WHERE json_extract(body, '$.sessionId') = ?
      AND json_extract(body, '$.startedAt') <> '' AND json_extract(body, '$.status') <> 'steered'
      AND (? IS NULL OR rowid < (SELECT rowid FROM runs WHERE id = ? AND json_extract(body, '$.sessionId') = ?))
      ORDER BY rowid DESC LIMIT 4`).all(sessionId, before ?? null, before ?? null, sessionId)
      .map(row => JSON.parse(String(row.body)) as RunRecord);
  }
  findConversation(sessionId: string, query: string, date: string) {
    if (date && !/^\d{4}(-\d{2}(-\d{2})?)?$/.test(date)) throw new Error('日期可以填年、年月或年月日');
    const rows = this.db.prepare(`SELECT body FROM runs WHERE json_extract(body,'$.sessionId')=?
      AND json_extract(body,'$.status')='returned' AND strftime('%Y-%m-%d',json_extract(body,'$.startedAt'),'localtime') LIKE ?
      AND (json_extract(body,'$.source')='user' OR coalesce(json_extract(body,'$.result'),'')<>'')
      AND (instr(lower(CASE WHEN json_extract(body,'$.source')='user' THEN json_extract(body,'$.input') ELSE '' END),lower(?))>0
      OR instr(lower(json_extract(body,'$.directives')),lower(?))>0 OR instr(lower(json_extract(body,'$.earlierReplies')),lower(?))>0
      OR instr(lower(json_extract(body,'$.result')),lower(?))>0) ORDER BY rowid DESC LIMIT 3`).all(sessionId,date+'%',query,query,query,query);
    return rows.map(row=>{
      const r = JSON.parse(String(row.body)) as RunRecord;
      return { date:r.startedAt, user:r.source === 'user' ? r.input : undefined, interruptions:r.directives, earlier:r.earlierReplies, reply:r.result };
    });
  }
  tasks(): TaskRecord[] { return this.list('tasks'); }
  schedules(): ScheduleRecord[] { return this.list('schedules'); }
  saveSchedule(value: ScheduleRecord): void { this.save('schedules', value); }
  deleteSchedule(id: string): void { this.db.prepare('DELETE FROM schedules WHERE id=?').run(id); }
  attention(): AttentionState | undefined { return this.list<AttentionState>('attention')[0]; }
  saveAttention(value: AttentionState): void { this.save('attention', value); }
  snapshot(): WorkSnapshot { return { sessions: this.sessions(), runs: this.runs(), tasks: this.tasks() }; }
  close(): void { this.db.close(); }
}
