import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import type { AppTool, ExecutionFactory, ExecutionSession, HarnessEvent, ModelSelection, SessionRole } from '../harness/index.js';
import { updateRunPreview } from '../preview.js';
import { workspacePath, WorkspaceManager } from '../workspace/index.js';
import { WorkStore } from './store.js';
import { nextSchedule, prepareSchedule } from './schedules.js';
import { attentionCandidates, attentionInterval, sessionActivity } from './attention.js';
import type { MessageMode, MessageReceipt, RunPreview, RunRecord, ScheduleInput, ScheduleRecord, SessionRecord, TaskRecord, WorkEvent } from './types.js';
export type { MessageMode, MessageReceipt, RunPreview, RunRecord, RunStatus, SessionRecord, TaskRecord, WorkEvent, WorkSnapshot } from './types.js';
export type { AttentionState, ScheduleInput, ScheduleRecord } from './types.js';

interface ActiveRun {
  abort: AbortController;
  record: RunRecord;
  handle?: ExecutionSession;
  pending: { text: string; queuedId?: string }[];
  done: Promise<void>;
  deliveries: Promise<unknown>;
  accepting: boolean;
  shutdown?: boolean;
  preview: RunPreview;
}

interface WorkOptions {
  dataDir: string;
  companionPrompt: string;
  factory: ExecutionFactory;
  maxWorkers?: number;
  notifyCompanion?: boolean;
  formatError?: (error: unknown) => string;
  attentionPrompt?: string;
  now?: () => number;
}

export class WorkService {
  private readonly store: WorkStore;
  private files?: WorkspaceManager;
  private readonly fileJobs = new Set<Promise<unknown>>();
  private readonly active = new Map<string, ActiveRun>();
  private readonly listeners = new Set<(event: WorkEvent) => void>();
  private companionTools: AppTool[] = [];
  private seq = 0;
  private closing = false;
  private pumping = false;
  private timer?: ReturnType<typeof setInterval>;
  private readonly viewers = new Map<string, { sessionId: string; expiresAt: number }>();
  readonly companionId: string;

  constructor(private readonly options: WorkOptions) {
    mkdirSync(options.dataDir, { recursive: true });
    this.store = new WorkStore(resolve(options.dataDir, 'work.sqlite'));
    this.store.transaction(() => {
      const interrupted = new Set<string>();
      for (const run of this.store.runs()) {
        if (run.status !== 'running' && run.status !== 'queued') continue;
        run.status = run.stopRequested ? 'stopped' : 'interrupted';
        run.endedAt = this.timestamp();
        run.error = run.stopRequested ? undefined : '后台退出时运行尚未结束；继续前需核对会话和产物。';
        this.store.saveRun(run);
        if (run.status === 'interrupted') interrupted.add(run.sessionId);
      }
      this.pauseInterruptedSchedules(interrupted);
    });
    const existing = this.store.sessions().find(session => session.role === 'companion');
    const cwd = resolve(options.dataDir, 'companion-workspace');
    mkdirSync(cwd, { recursive: true });
    this.companionId = existing?.id ?? this.createSession('companion', 'Miku', cwd).id;
    if (!this.store.attention()) this.store.saveAttention({ id: 'ordinary-sessions', enabled: true, nextCheckAt: this.now() + attentionInterval });
  }

  private now(): number { return this.options.now?.() ?? Date.now(); }
  private timestamp(): string { return new Date(this.now()).toISOString(); }

  setCompanionTools(tools: AppTool[]): void { this.companionTools = tools; }

  subscribe(listener: (event: WorkEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: Omit<WorkEvent, 'seq'>): void {
    // Durable changes are already saved. Include their public records so clients
    // need not race a separate HTTP lookup against later stream events.
    const value: WorkEvent = { ...event, seq: ++this.seq };
    if (event.type === 'session') value.session = this.getSession(event.sessionId);
    if ((event.type === 'run' || event.type === 'notice') && event.runId) value.run = this.getRun(event.runId);
    if (event.type === 'task' || event.type === 'run') value.task = this.store.tasks().find(task => task.sessionId === event.sessionId);
    for (const listener of this.listeners) {
      try { listener(value); } catch { this.listeners.delete(listener); }
    }
  }

  snapshot() {
    return { ...this.store.snapshot(), companionId: this.companionId, seq: this.seq,
      previews: [...this.active.values()].map(active => ({ ...active.preview })) };
  }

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

  async models(sessionId: string) {
    this.getSession(sessionId);
    if (!this.options.factory.getModels) throw new Error('当前执行器不提供模型选择');
    const catalog = await this.options.factory.getModels();
    return { ...catalog, selected: this.getSession(sessionId).model ?? catalog.defaultModel };
  }

  async selectModel(sessionId: string, model: ModelSelection): Promise<SessionRecord> {
    const catalog = await this.models(sessionId);
    if (!catalog.models.some(item => item.provider === model.provider && item.id === model.id)) throw new Error('模型不可用，请重新打开 /model 核对模型及凭据');
    if (this.closing) throw new Error('后台正在关闭');
    const session = { ...this.getSession(sessionId), model: { provider: model.provider, id: model.id } };
    this.store.saveSession(session);
    this.emit({ type: 'session', sessionId });
    return session;
  }

  createSession(role: SessionRole, title: string, cwd?: string, options: { workspaceId?: string } = {}): SessionRecord {
    const session = this.newSession(role, title, cwd, options);
    this.store.saveSession(session);
    this.emit({ type: 'session', sessionId: session.id });
    return session;
  }

  private newSession(role: SessionRole, title: string, cwd?: string, options: { workspaceId?: string } = {}): SessionRecord {
    if (this.closing) throw new Error('后台正在关闭');
    // workspaceId only reopens an existing legacy copy. New sessions use cwd directly.
    const workspace = options.workspaceId ? this.getFiles().get(options.workspaceId) : undefined;
    if (workspace && workspace.status !== 'ready') throw new Error('历史副本尚未准备完成；请先核对其已有文件，不自动重建');
    const directory = workspace?.cwd ?? cwd;
    if (!directory?.trim() || !isAbsolute(directory)) throw new Error('请明确指定工作目录的绝对路径');
    return {
      id: randomUUID(), role, title, cwd: workspacePath(directory), workspaceId: workspace?.id, createdAt: this.timestamp(),
    };
  }

  private hasCapacity(session: SessionRecord): boolean {
    if (this.active.has(session.id)) return false;
    if (session.role === 'companion') return true;
    const working = [...this.active.keys()].map(id => this.getSession(id)).filter(item => item.role !== 'companion');
    return working.length < (this.options.maxWorkers ?? 4);
  }

  private pumpQueue(): void {
    if (this.closing || this.pumping) return;
    this.pumping = true;
    try {
      for (const run of this.store.runs()) {
        if (run.status !== 'queued' || this.getRun(run.id).status !== 'queued') continue;
        const session = this.getSession(run.sessionId);
        if (this.hasCapacity(session)) this.startRun(session, run);
      }
    } finally { this.pumping = false; }
  }

  submit(sessionId: string, text: string, source: RunRecord['source'] = 'user'): RunRecord {
    if (this.closing) throw new Error('后台正在关闭');
    if (!text.trim()) throw new Error('输入不能为空');
    this.getSession(sessionId);
    if (this.active.has(sessionId)) throw new Error('该 session 正在运行；请使用统一消息入口');
    const receipt = this.queueMessage(sessionId, text, source);
    return this.getRun(receipt.runId);
  }

  private startRun(session: SessionRecord, run: RunRecord): void {
    run.status = 'running'; run.startedAt = this.timestamp();
    this.store.transaction(() => {
      this.store.saveRun(run);
      const task = this.store.tasks().find(item => item.sessionId === session.id);
      if (task) this.store.saveTask({ ...task, runId: run.id, noticePending: false });
    });
    const active: ActiveRun = { record: run, abort: new AbortController(), pending: [], done: Promise.resolve(),
      deliveries: Promise.resolve(), accepting: true, preview: { runId: run.id, text: '' } };
    const sessionId = session.id;
    this.active.set(sessionId, active);
    active.done = Promise.resolve().then(() => this.execute(session, active));
    this.emit({ type: 'run', sessionId, runId: run.id });
  }

  delegate(title: string, goal: string, cwd?: string, options: { workspaceId?: string } = {}): TaskRecord {
    return this.createWorker(title, goal, cwd, options);
  }

  private createWorker(title: string, goal: string, cwd?: string, options: { workspaceId?: string } = {}, schedule?: ScheduleRecord): TaskRecord {
    if (!title.trim() || !goal.trim()) throw new Error('任务名称和目标不能为空');
    const directory = options.workspaceId ? this.getFiles().get(options.workspaceId).cwd : cwd;
    if (!directory?.trim() || !isAbsolute(directory)) throw new Error('请明确指定工作目录的绝对路径');
    const session = this.newSession('worker', title, cwd, options);
    const run: RunRecord = { id: randomUUID(), sessionId: session.id, input: goal, source: 'delegation', status: 'queued', startedAt: '', directives: [] };
    const task: TaskRecord = {
      id: randomUUID(), sessionId: session.id, parentSessionId: this.companionId,
      title, goal, runId: run.id, noticePending: false,
    };
    this.store.transaction(() => {
      this.store.saveSession(session); this.store.saveRun(run); this.store.saveTask(task);
      if (schedule) this.store.saveSchedule({ ...schedule, lastTaskId: task.id, lastError: undefined });
    });
    this.emit({ type: 'session', sessionId: session.id });
    this.emit({ type: 'run', sessionId: session.id, runId: run.id });
    this.emit({ type: 'task', sessionId: session.id, runId: run.id });
    this.pumpQueue();
    return task;
  }

  taskResult(id: string) {
    const task = this.store.tasks().find(item => item.id === id);
    if (!task) throw new Error('找不到任务');
    const session = this.getSession(task.sessionId);
    return { task, session, run: this.getRun(task.runId), workspace: session.workspaceId ? this.getFiles().get(session.workspaceId) : undefined };
  }

  listTasks() {
    return this.store.tasks().map(task => ({
      id: task.id, sessionId: task.sessionId, title: task.title, status: this.getRun(task.runId).status,
    }));
  }

  async send(sessionId: string, input: string | { queuedRunId: string }, mode: MessageMode = 'followUp', source: RunRecord['source'] = 'user'): Promise<MessageReceipt> {
    if (this.closing) throw new Error('后台正在关闭');
    if (mode !== 'steer' && mode !== 'followUp') throw new Error('消息模式必须为 steer 或 followUp');
    const session = this.getSession(sessionId);
    const queued = typeof input === 'string' ? undefined : this.getRun(input.queuedRunId);
    if (queued && (queued.sessionId !== sessionId || mode !== 'steer')) throw new Error('只能引导当前会话的排队消息');
    const previousDelivery = () => {
      if (!queued) return;
      const current = this.getRun(queued.id);
      if (current.status === 'steered') return { runId: current.id, delivery: 'steering' as const };
      if (current.status === 'running' || current.status === 'returned') return { runId: current.id, delivery: 'started' as const };
      if (current.status !== 'queued') throw new Error('这条消息已停止或中断；请核对后重新发送');
    };
    const previous = previousDelivery();
    if (previous) return previous;
    const text = queued?.input ?? (input as string);
    if (!text.trim()) throw new Error('输入不能为空');
    const active = this.active.get(sessionId);
    if (!active) {
      if (!queued) return this.queueMessage(sessionId, text, source);
      this.pumpQueue();
      return { runId: queued.id, delivery: this.getRun(queued.id).status === 'queued' ? 'queued' : 'started' };
    }
    if (active.record.stopRequested) throw new Error('该会话正在停止；停止完成后可继续发送消息');
    const enqueue = () => this.queueMessage(sessionId, text, queued?.source ?? source, queued?.id);
    if (mode === 'followUp' || !active.accepting) return enqueue();
    // Serialize input delivery only, never other sessions or the shared directory.
    const delivery = active.deliveries.then(async (): Promise<MessageReceipt> => {
      if (this.closing) throw new Error('后台正在关闭');
      const previous = previousDelivery();
      if (previous) return previous;
      if (active.record.stopRequested) throw new Error('该会话正在停止；消息未发送');
      if (!active.accepting) return enqueue();
      const index = active.record.directives.length;
      active.record.directives.push(text);
      this.touchSession(sessionId);
      this.store.transaction(() => {
        this.store.saveRun(active.record);
        // Accepted into the active run, not a second executable turn. This also
        // makes repeated clicks safe; acceptance does not prove model consumption.
        if (queued) this.store.saveRun({ ...queued, status: 'steered', endedAt: new Date().toISOString() });
      });
      if (queued) this.emit({ type: 'run', sessionId, runId: queued.id });
      let removed = false;
      const removeDirective = () => {
        if (removed) return;
        removed = true;
        if (active.record.directives[index] === text) active.record.directives.splice(index, 1);
        this.store.saveRun(active.record);
      };
      try {
        // Keep startup messages ahead of later input until the initial buffer is drained.
        if (!active.handle || active.pending.length) active.pending.push({ text, queuedId: queued?.id });
        else if (!await active.handle.steer(text)) {
          removeDirective();
          if (active.record.stopRequested || active.shutdown || this.closing) throw new Error('执行已停止，消息未发送；可核对后重新发送');
          return enqueue();
        }
      } catch (error) {
        removeDirective();
        if (queued) {
          this.store.saveRun({ ...queued, status: active.record.stopRequested ? 'stopped' : 'interrupted',
            endedAt: new Date().toISOString(), error: '引导未确认送达；核对当前记录后再发送，不自动重试。' });
          this.emit({ type: 'run', sessionId, runId: queued.id });
        }
        throw error;
      }
      this.emit({ type: 'run', sessionId, runId: active.record.id });
      return { runId: active.record.id, delivery: 'steering' };
    });
    active.deliveries = delivery.catch(() => {});
    return delivery;
  }

  private queueMessage(sessionId: string, text: string, source: RunRecord['source'], existingId?: string): MessageReceipt {
    const run: RunRecord = existingId
      ? { ...this.getRun(existingId), status: 'queued', endedAt: undefined, error: undefined }
      : { id: randomUUID(), sessionId, input: text, source, status: 'queued', startedAt: '', directives: [] };
    this.store.saveRun(run);
    if (source !== 'notification' && source !== 'review') this.touchSession(sessionId);
    if (!this.active.has(sessionId)) {
      const task = this.store.tasks().find(item => item.sessionId === sessionId);
      const first = this.store.runs().find(item => item.sessionId === sessionId && item.status === 'queued');
      if (task && first) this.store.saveTask({ ...task, runId: first.id });
    }
    this.emit({ type: 'run', sessionId, runId: run.id });
    this.pumpQueue();
    return { runId: run.id, delivery: this.getRun(run.id).status === 'queued' ? 'queued' : 'started' };
  }

  cancelQueued(sessionId: string, runId: string): void {
    if (this.closing) throw new Error('后台正在关闭');
    const run = this.getRun(runId);
    if (run.sessionId !== sessionId) throw new Error('消息不属于此会话');
    if (run.status === 'stopped') return;
    if (run.status !== 'queued') throw new Error('消息已开始执行或引导，不能从等待列表取消');
    this.store.saveRun({ ...run, status: 'stopped', endedAt: new Date().toISOString(), error: '用户取消了这条排队消息。' });
    if (!this.active.has(sessionId)) {
      const next = this.store.runs().find(item => item.sessionId === sessionId && item.status === 'queued');
      const task = this.store.tasks().find(item => item.sessionId === sessionId);
      if (next && task) this.store.saveTask({ ...task, runId: next.id });
    }
    this.emit({ type: 'run', sessionId, runId });
    this.pumpQueue();
  }

  private endQueued(sessionId: string, status: 'stopped' | 'interrupted', reason: string): void {
    for (const run of this.store.runs().filter(item => item.sessionId === sessionId && item.status === 'queued')) {
      run.status = status; run.error = reason; run.endedAt = new Date().toISOString();
      this.store.saveRun(run);
      this.emit({ type: 'run', sessionId, runId: run.id });
    }
  }

  async stop(sessionId: string): Promise<void> {
    this.getSession(sessionId);
    this.endQueued(sessionId, 'stopped', '排队消息未执行；已随本次停止取消，可按需重新发送。');
    const active = this.active.get(sessionId);
    if (!active) return;
    active.record.stopRequested = true;
    this.store.saveRun(active.record);
    this.emit({ type: 'run', sessionId, runId: active.record.id });
    active.abort.abort();
    await active.handle?.abort();
    await active.done;
  }

  resume(sessionId: string): Promise<MessageReceipt> {
    // Cancelled/unstarted follow-ups require their own explicit resend. Repeated
    // resume clicks must not recursively embed the previous resume instruction.
    const inputs = this.store.runs().filter(run => run.sessionId === sessionId && (run.source === 'user' || run.source === 'delegation'));
    const previous = inputs.findLast(run => run.startedAt) ?? inputs[0];
    if (!previous) throw new Error('没有可继续的工作记录');
    return this.send(sessionId,
      `用户要求继续这项工作。先核对原会话、当前文件和产物；此前的中断不代表外部操作没有发生，不盲目重放。\n原始要求：\n${previous.input}\n后续要求：\n${previous.directives.join('\n')}`,
      'steer', 'resume');
  }

  async history(sessionId: string): Promise<string> {
    const ref = this.getSession(sessionId).ref;
    return ref ? this.options.factory.readHistory(ref) : '';
  }

  private executionEvent(sessionId: string, event: HarnessEvent): void {
    if (this.closing) return;
    const active = this.active.get(sessionId);
    // A persistent MCP connection can report a problem while the model is idle.
    const run = active?.record ?? (event.type === 'notice' ? this.store.runs().findLast(item => item.sessionId === sessionId) : undefined);
    if (!run) return;
    if (event.type === 'notice') {
      run.notices = [...(run.notices ?? []), { text: event.text.slice(-12000), level: event.level }].slice(-20);
      this.store.saveRun(run);
    } else if (active) {
      active.preview = updateRunPreview(active.preview, { ...event, runId: run.id }) ?? active.preview;
    }
    this.emit({ ...event, sessionId, runId: run.id });
  }

  private async execute(session: SessionRecord, active: ActiveRun): Promise<void> {
    const run = active.record;
    try {
      active.abort.signal.throwIfAborted();
      // Old sessions retain their actual cwd; never rebuild or relocate their files.
      workspacePath(session.cwd);
      const collaboration = '除非用户明确要求隔离，否则直接使用指定目录，不自行建立副本或 worktree。当前工作目录可能被其他会话同时使用。修改前核对相关文件，保留非本任务的已有修改；发现外部变化时重新读取并调整，无法协调时报告具体问题。不要覆盖或撤销他人的工作。';
      active.handle = await this.options.factory.open({
        id: session.id, cwd: session.cwd, ref: session.ref, model: session.model,
        projectContext: session.role !== 'companion',
        appendPrompt: session.role === 'companion'
          ? `${this.options.companionPrompt}\n${collaboration}`
          : collaboration,
        tools: session.role === 'companion' ? this.companionTools : [],
        onEvent: event => this.executionEvent(session.id, event),
      });
      if (!run.stopRequested && !active.shutdown) {
        session.ref = active.handle.ref;
        // Model selection may have changed while this execution was opening.
        this.store.saveSession({ ...this.getSession(session.id), ref: session.ref });
        this.emit({ type: 'session', sessionId: session.id });
        const pending = active.handle.run(run.input);
        // Observe rejection immediately while queued steering is being delivered.
        // The original promise is still awaited below; failures are not treated as success.
        void pending.catch(() => {});
        // Steering is queued by Pi and takes effect at its documented turn boundary.
        await active.deliveries;
        for (const { text, queuedId } of active.pending) {
          if (!await active.handle.steer(text)) {
            run.directives.splice(run.directives.indexOf(text), 1);
            this.store.saveRun(run);
            if (!run.stopRequested && !active.shutdown && !this.closing) this.queueMessage(session.id, text, run.source, queuedId);
            else if (queuedId) {
              this.store.saveRun({ ...this.getRun(queuedId), status: run.stopRequested ? 'stopped' : 'interrupted',
                endedAt: new Date().toISOString(), error: '执行已停止，引导未送达。' });
              this.emit({ type: 'run', sessionId: session.id, runId: queuedId });
            }
          }
        }
        active.pending.length = 0;
        const result = await pending;
        run.result = run.source === 'review' && result.text.trim() === 'NO_REPLY' ? '' : result.text;
      }
      run.status = run.stopRequested ? 'stopped' : active.shutdown ? 'interrupted' : 'returned';
    } catch (error) {
      await active.handle?.abort().catch(() => {});
      run.status = run.stopRequested ? 'stopped' : active.shutdown ? 'interrupted' : 'failed';
      run.error = this.options.formatError?.(error) ?? (error instanceof Error ? error.message : String(error));
    } finally {
      active.accepting = false;
      await active.deliveries;
      // The factory retains idle session runtimes and tool connections across turns.
      run.endedAt = this.timestamp();
      this.store.transaction(() => {
        this.store.saveRun(run);
        const task = this.store.tasks().find(item => item.sessionId === session.id);
        if (task) this.store.saveTask({ ...task, noticePending: true });
      });
      this.active.delete(session.id);
      this.emit({ type: 'run', sessionId: session.id, runId: run.id });
      if (this.closing || run.status === 'failed' || run.status === 'interrupted') {
        this.endQueued(session.id, 'interrupted', '前一轮未正常完成，排队消息未执行；核对记录后显式继续。');
      }
      this.pumpQueue();
      if (run.source !== 'notification' && !this.closing) this.drainNotifications();
    }
  }

  private drainNotifications(): void {
    if (this.options.notifyCompanion === false || this.active.has(this.companionId) || this.closing) return;
    const pending = this.store.tasks().filter(task => task.noticePending && !this.active.has(task.sessionId)
      && !this.store.runs().some(run => run.sessionId === task.sessionId && run.status === 'queued'));
    if (pending.length === 0) return;
    const summaries = pending.map(task => ({ id: task.id, title: task.title, status: this.getRun(task.runId).status }));
    const run = this.submit(this.companionId,
      `后台工作有更新：${JSON.stringify(summaries)}。`,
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

  async wait(sessionId: string): Promise<void> {
    while (this.active.has(sessionId)) await this.active.get(sessionId)!.done;
  }

  private touchSession(id: string): void {
    this.store.saveSession({ ...this.getSession(id), updatedAt: this.timestamp() });
    this.emit({ type: 'session', sessionId: id });
  }

  listUserSessions() {
    const runs = this.store.runs();
    return this.store.sessions().filter(session => session.role === 'user' && session.companionVisible !== false)
      .map(session => ({ id: session.id, title: session.title, cwd: session.cwd, updatedAt: sessionActivity(session, runs),
        status: runs.findLast(run => run.sessionId === session.id)?.status ?? 'idle' }));
  }

  setSessionVisibility(id: string, visible: boolean): void {
    const session = this.getSession(id);
    if (session.role !== 'user') throw new Error('仅普通用户 session 使用低频关注设置');
    this.store.saveSession({ ...session, companionVisible: visible });
    this.emit({ type: 'session', sessionId: id });
  }

  setViewing(clientId: string, sessionId?: string): void {
    if (!clientId.trim() || clientId.length > 200) throw new Error('无效的前台标识');
    const previous = this.viewers.get(clientId)?.sessionId;
    if (previous && previous !== sessionId && this.getSession(previous).role === 'user') this.touchSession(previous);
    if (!sessionId) { this.viewers.delete(clientId); return; }
    if (this.getSession(sessionId).role === 'user') this.touchSession(sessionId);
    this.viewers.set(clientId, { sessionId, expiresAt: this.now() + 90000 });
  }

  getAttention() { return this.store.attention()!; }
  setAttention(enabled: boolean) {
    const state = { ...this.getAttention(), enabled, nextCheckAt: this.now() + attentionInterval };
    this.store.saveAttention(state); return state;
  }

  listSchedules() { return this.store.schedules(); }

  saveSchedule(input: ScheduleInput, id?: string): ScheduleRecord {
    if (this.closing) throw new Error('后台正在关闭');
    const old = id ? this.getSchedule(id) : undefined;
    const prepared = prepareSchedule(input, this.now());
    const job = { ...old, ...prepared, id: old?.id ?? randomUUID(), enabled: old?.enabled ?? true, lastError: undefined };
    this.store.saveSchedule(job); return job;
  }

  private getSchedule(id: string): ScheduleRecord {
    const job = this.store.schedules().find(item => item.id === id);
    if (!job) throw new Error('找不到定时安排');
    return job;
  }

  private pauseInterruptedSchedules(sessionIds: Set<string>): void {
    for (const job of this.store.schedules()) {
      const task = this.store.tasks().find(item => item.id === job.lastTaskId);
      if (task && sessionIds.has(task.sessionId)) this.store.saveSchedule({ ...job, enabled: false,
        lastError: '上次定时工作已中断；核对现状后再恢复安排。' });
    }
  }

  controlSchedule(id: string, action: 'pause' | 'resume' | 'remove'): void {
    if (this.closing) throw new Error('后台正在关闭');
    const job = this.getSchedule(id);
    if (action === 'resume') {
      const nextRunAt = nextSchedule(job.when, job.timezone, this.now());
      if (nextRunAt === undefined) throw new Error('请先更新已经过去的一次性执行时间');
      this.store.saveSchedule({ ...job, enabled: true, nextRunAt, lastError: undefined });
      return;
    }
    if (action !== 'pause' && action !== 'remove') throw new Error('未知定时操作');
    if (action === 'remove') this.store.deleteSchedule(id);
    else this.store.saveSchedule({ ...job, enabled: false });
    const task = this.store.tasks().find(item => item.id === job.lastTaskId);
    if (task && !this.active.has(task.sessionId)) this.endQueued(task.sessionId, 'stopped', '定时安排已暂停或删除，未开始的工作取消。');
  }

  startBackground(): void {
    if (this.timer || this.closing) return;
    this.timer = setInterval(() => {
      try { this.backgroundTick(); }
      catch (error) { console.error(this.options.formatError?.(error) ?? '后台定时检查失败'); }
    }, 1000);
    this.timer.unref();
  }

  backgroundTick(): void {
    if (this.closing) return;
    const now = this.now();
    for (const job of this.store.schedules()) {
      if (!job.enabled || job.nextRunAt === undefined || job.nextRunAt > now) continue;
      const task = this.store.tasks().find(item => item.id === job.lastTaskId);
      // Includes queued work and follow-up turns in the same worker.
      if (task && (this.active.has(task.sessionId)
        || this.store.runs().some(run => run.sessionId === task.sessionId && run.status === 'queued'))) continue;
      try {
        const nextRunAt = nextSchedule(job.when, job.timezone, now);
        const advanced = { ...job, nextRunAt, enabled: nextRunAt !== undefined };
        this.createWorker(job.title, job.goal, job.cwd, {}, advanced);
      } catch (error) {
        this.store.saveSchedule({ ...job, enabled: false, lastError: this.options.formatError?.(error)
          ?? (error instanceof Error ? error.message : String(error)) });
      }
    }
    this.checkAttention(now);
  }

  private checkAttention(now: number): void {
    const state = this.getAttention();
    if (!this.options.attentionPrompt || !state.enabled || state.nextCheckAt > now) return;
    for (const [id, viewer] of this.viewers) if (viewer.expiresAt <= now) this.viewers.delete(id);
    if (this.active.has(this.companionId)
      || [...this.viewers.values()].some(viewer => this.getSession(viewer.sessionId).role === 'user')
      || this.store.runs().some(run => ['running', 'queued'].includes(run.status)
        && this.getSession(run.sessionId).role !== 'worker')) return;
    const candidates = attentionCandidates(this.store.sessions(), this.store.runs(), now);
    this.store.transaction(() => {
      this.store.saveAttention({ ...state, nextCheckAt: now + attentionInterval });
      for (const item of candidates) this.store.saveSession({ ...this.getSession(item.id), attentionSeenAt: item.updatedAt });
    });
    if (!candidates.length) return;
    this.submit(this.companionId, `${this.options.attentionPrompt}\n候选线索：${JSON.stringify(candidates)}`, 'review');
  }

  private getFiles(): WorkspaceManager { return this.files ??= new WorkspaceManager(this.options.dataDir); }
  listWorkspaces() { return this.getFiles().snapshot(); }
  private fileJob<T>(action: () => Promise<T>): Promise<T> {
    if (this.closing) return Promise.reject(new Error('后台正在关闭'));
    const promise = action(); this.fileJobs.add(promise);
    void promise.finally(() => this.fileJobs.delete(promise)).catch(() => {});
    return promise;
  }
  checkpoint(sessionId: string) {
    return this.fileJob(async () => {
      const session = this.getSession(sessionId);
      if (!session.workspaceId) throw new Error('此会话直接修改项目，不生成副本快照；checkpoint 仅用于保留的历史副本');
      const workspace = this.getFiles().get(session.workspaceId);
      if (workspace.status !== 'ready') throw new Error('历史副本未准备完成，不自动重建');
      if ([...this.active.keys()].some(id => this.getFiles().conflicts(this.getSession(id).cwd, workspace.cwd))) throw new Error('请等待使用此历史副本的会话结束后再手动保存');
      const release = await this.getFiles().acquire(workspace.cwd);
      try { return await this.getFiles().checkpoint(workspace.id); } finally { release(); }
    });
  }
  revisionDiff(id: string) { return this.fileJob(() => this.getFiles().diff(id)); }
  applyRevision(id: string) { return this.fileJob(() => this.getFiles().apply(id)); }
  undoOperation(id: string) { return this.fileJob(() => this.getFiles().undo(id)); }
  recoverOperation(id: string, action: 'finish' | 'rollback') { return this.fileJob(() => this.getFiles().recover(id, action)); }

  async close(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    clearInterval(this.timer);
    this.pauseInterruptedSchedules(new Set(this.store.runs().filter(run => ['running', 'queued'].includes(run.status) && !run.stopRequested).map(run => run.sessionId)));
    for (const session of this.store.sessions()) this.endQueued(session.id, 'interrupted', '后台关闭，排队消息保留但不自动执行。');
    const running = [...this.active.values()];
    for (const active of running) { active.shutdown = true; active.abort.abort(); }
    await Promise.allSettled(running.map(async active => { await active.handle?.abort(); await active.done; }));
    await Promise.allSettled([...this.fileJobs]);
    try { await this.options.factory.close(); }
    finally {
      await this.files?.close();
      this.store.close();
      this.listeners.clear();
    }
  }
}
