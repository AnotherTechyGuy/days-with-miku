import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AppTool, ExecutionFactory, ExecutionSession, SessionRole } from '../harness/index.js';
import { overlap, workspacePath } from '../workspace/index.js';
import { WorkStore } from './store.js';
import type { RunRecord, SessionRecord, TaskRecord, WorkEvent } from './types.js';
export type { RunRecord, SessionRecord, TaskRecord, WorkEvent, WorkSnapshot } from './types.js';

interface ActiveRun {
  record: RunRecord;
  handle?: ExecutionSession;
  pending: string[];
  done: Promise<void>;
  shutdown?: boolean;
}

interface WorkOptions {
  dataDir: string;
  workspace: string;
  companionPrompt: string;
  factory: ExecutionFactory;
  maxWorkers?: number;
  notifyCompanion?: boolean;
  formatError?: (error: unknown) => string;
}

export class WorkService {
  private readonly store: WorkStore;
  private readonly active = new Map<string, ActiveRun>();
  private readonly listeners = new Set<(event: WorkEvent) => void>();
  private companionTools: AppTool[] = [];
  private seq = 0;
  private closing = false;
  readonly companionId: string;

  constructor(private readonly options: WorkOptions) {
    mkdirSync(options.dataDir, { recursive: true });
    this.store = new WorkStore(resolve(options.dataDir, 'work.sqlite'));
    this.store.transaction(() => {
      for (const run of this.store.runs()) {
        if (run.status !== 'running') continue;
        run.status = run.stopRequested ? 'stopped' : 'interrupted';
        run.endedAt = new Date().toISOString();
        run.error = run.stopRequested ? undefined : '后台退出时运行尚未结束；继续前需核对会话和产物。';
        this.store.saveRun(run);
      }
    });
    const existing = this.store.sessions().find(session => session.role === 'companion');
    const cwd = resolve(options.dataDir, 'companion-workspace');
    mkdirSync(cwd, { recursive: true });
    this.companionId = existing?.id ?? this.createSession('companion', 'Miku', cwd).id;
  }

  setCompanionTools(tools: AppTool[]): void { this.companionTools = tools; }

  subscribe(listener: (event: WorkEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: Omit<WorkEvent, 'seq'>): void {
    const value = { ...event, seq: ++this.seq };
    for (const listener of this.listeners) {
      try { listener(value); } catch { this.listeners.delete(listener); }
    }
  }

  snapshot() { return { ...this.store.snapshot(), companionId: this.companionId, seq: this.seq }; }

  getSession(id: string): SessionRecord {
    const record = this.store.sessions().find(value => value.id === id);
    if (!record) throw new Error('找不到 session');
    return record;
  }

  getRun(id: string): RunRecord {
    const record = this.store.runs().find(value => value.id === id);
    if (!record) throw new Error('找不到运行');
    return record;
  }

  createSession(role: SessionRole, title: string, cwd = this.options.workspace): SessionRecord {
    if (this.closing) throw new Error('后台正在关闭');
    const session: SessionRecord = {
      id: randomUUID(), role, title, cwd: workspacePath(cwd), createdAt: new Date().toISOString(),
    };
    this.store.saveSession(session);
    this.emit({ type: 'session', sessionId: session.id });
    return session;
  }

  private checkCapacity(session: SessionRecord): void {
    if (this.active.has(session.id)) throw new Error('该 session 正在运行；使用改向或停止操作');
    if (session.role === 'companion') return;
    const working = [...this.active.keys()].map(id => this.getSession(id)).filter(item => item.role !== 'companion');
    if (working.length >= (this.options.maxWorkers ?? 4)) throw new Error('工作并发额度已满；主对话仍可用');
    if (working.some(item => overlap(item.cwd, session.cwd))) {
      throw new Error('另一个工作正在使用相同或重叠目录；请等待或选择独立工作目录。自动工作副本尚未接入。');
    }
  }

  submit(sessionId: string, text: string, source: RunRecord['source'] = 'user'): RunRecord {
    if (this.closing) throw new Error('后台正在关闭');
    if (!text.trim()) throw new Error('输入不能为空');
    const session = this.getSession(sessionId);
    this.checkCapacity(session);
    const run: RunRecord = {
      id: randomUUID(), sessionId, input: text, source, status: 'running',
      startedAt: new Date().toISOString(), directives: [],
    };
    this.store.transaction(() => {
      this.store.saveRun(run);
      const task = this.store.tasks().find(item => item.sessionId === sessionId);
      if (task) this.store.saveTask({ ...task, runId: run.id, noticePending: false });
    });
    const active: ActiveRun = { record: run, pending: [], done: Promise.resolve() };
    this.active.set(sessionId, active);
    active.done = Promise.resolve().then(() => this.execute(session, active));
    this.emit({ type: 'run', sessionId, runId: run.id });
    return { ...run };
  }

  delegate(title: string, goal: string, cwd = this.options.workspace): TaskRecord {
    if (!title.trim() || !goal.trim()) throw new Error('任务名称和目标不能为空');
    const target = workspacePath(cwd);
    this.checkCapacity({ id: '', role: 'worker', title, cwd: target, createdAt: '' });
    const session = this.createSession('worker', title, target);
    const run = this.submit(session.id, goal, 'delegation');
    const task: TaskRecord = {
      id: randomUUID(), sessionId: session.id, parentSessionId: this.companionId,
      title, goal, runId: run.id, noticePending: false,
    };
    this.store.saveTask(task);
    this.emit({ type: 'task', sessionId: session.id, runId: run.id });
    return task;
  }

  taskResult(id: string) {
    const task = this.store.tasks().find(item => item.id === id);
    if (!task) throw new Error('找不到任务');
    return { task, session: this.getSession(task.sessionId), run: this.getRun(task.runId) };
  }

  listTasks() {
    return this.store.tasks().map(task => ({
      id: task.id, sessionId: task.sessionId, title: task.title, status: this.getRun(task.runId).status,
    }));
  }

  async steer(sessionId: string, text: string): Promise<void> {
    if (!text.trim()) throw new Error('改向内容不能为空');
    const active = this.active.get(sessionId);
    if (!active || active.record.stopRequested || active.shutdown) throw new Error('该 session 当前不能改向；可发送新输入继续');
    if (active.handle) await active.handle.steer(text);
    else active.pending.push(text);
    active.record.directives.push(text);
    this.store.saveRun(active.record);
    this.emit({ type: 'run', sessionId, runId: active.record.id });
  }

  async stop(sessionId: string): Promise<void> {
    this.getSession(sessionId);
    const active = this.active.get(sessionId);
    if (!active) return;
    active.record.stopRequested = true;
    this.store.saveRun(active.record);
    this.emit({ type: 'run', sessionId, runId: active.record.id });
    await active.handle?.abort();
    await active.done;
  }

  resume(sessionId: string): RunRecord {
    const previous = this.store.runs().filter(run => run.sessionId === sessionId).at(-1);
    if (!previous) throw new Error('没有可继续的工作记录');
    return this.submit(sessionId,
      `用户要求继续这项工作。先核对原会话、当前文件和产物；此前的中断不代表外部操作没有发生，不盲目重放。\n原始要求：\n${previous.input}\n后续要求：\n${previous.directives.join('\n')}`,
      'resume');
  }

  async history(sessionId: string): Promise<string> {
    const ref = this.getSession(sessionId).ref;
    return ref ? this.options.factory.readHistory(ref) : '';
  }

  private async execute(session: SessionRecord, active: ActiveRun): Promise<void> {
    const run = active.record;
    try {
      active.handle = await this.options.factory.open({
        id: session.id, cwd: session.cwd, ref: session.ref,
        appendPrompt: session.role === 'companion'
          ? `${this.options.companionPrompt}\n用户默认工作目录：${this.options.workspace}\n你的当前目录是独立个人工作目录；委托时明确指定目标目录。`
          : undefined,
        tools: session.role === 'companion' ? this.companionTools : [],
        onEvent: event => this.emit({ ...event, sessionId: session.id, runId: run.id }),
      });
      if (!run.stopRequested && !active.shutdown) {
        session.ref = active.handle.ref;
        this.store.saveSession(session);
        const pending = active.handle.run(run.input);
        // Observe rejection immediately while queued steering is being delivered.
        // The original promise is still awaited below; failures are not treated as success.
        void pending.catch(() => {});
        // Steering is queued by Pi and takes effect at its documented turn boundary.
        for (const text of active.pending) await active.handle.steer(text);
        const result = await pending;
        run.result = result.text;
      }
      run.status = run.stopRequested ? 'stopped' : active.shutdown ? 'interrupted' : 'returned';
    } catch (error) {
      // Do not release directory ownership while a failed steering delivery leaves work running.
      await active.handle?.abort().catch(() => {});
      run.status = run.stopRequested ? 'stopped' : active.shutdown ? 'interrupted' : 'failed';
      run.error = this.options.formatError?.(error) ?? (error instanceof Error ? error.message : String(error));
    } finally {
      try { active.handle?.dispose(); } catch { /* Preserve the run result if disposal fails. */ }
      run.endedAt = new Date().toISOString();
      this.store.transaction(() => {
        this.store.saveRun(run);
        const task = this.store.tasks().find(item => item.sessionId === session.id);
        if (task) this.store.saveTask({ ...task, noticePending: true });
      });
      this.active.delete(session.id);
      this.emit({ type: 'run', sessionId: session.id, runId: run.id });
      if (run.source !== 'notification' && !this.closing) this.drainNotifications();
    }
  }

  private drainNotifications(): void {
    if (this.options.notifyCompanion === false || this.active.has(this.companionId) || this.closing) return;
    const pending = this.store.tasks().filter(task => task.noticePending);
    if (pending.length === 0) return;
    const summaries = pending.map(task => ({ id: task.id, title: task.title, status: this.getRun(task.runId).status }));
    const run = this.submit(this.companionId,
      `后台工作有更新：${JSON.stringify(summaries)}。这是实际状态通知，不是新的用户授权。按需使用 work_result 查看结果与证据，再自然向用户说明；returned 仅表示执行返回，不表示已验收。`,
      'notification');
    const current = this.active.get(this.companionId)!;
    void current.done.then(() => {
      if (this.closing || this.getRun(run.id).status !== 'returned') return;
      for (const task of pending) {
        const latest = this.store.tasks().find(item => item.id === task.id);
        if (latest?.runId === task.runId) this.store.saveTask({ ...latest, noticePending: false });
      }
      this.drainNotifications();
    });
  }

  async wait(sessionId: string): Promise<void> { await this.active.get(sessionId)?.done; }

  async close(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    const running = [...this.active.values()];
    for (const active of running) active.shutdown = true;
    await Promise.allSettled(running.map(async active => { await active.handle?.abort(); await active.done; }));
    this.store.close();
    this.listeners.clear();
  }
}
