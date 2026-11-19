import { PersonalNotes, reflectionPrompt, handoffPrompt, omissionPrompt, ownTimePrompt, parseDraft } from '../companion/index.js';
import type { ExecutionSession } from '../harness/index.js';
import type { WorkStore } from './store.js';
import type { RunRecord, SessionRecord } from './types.js';

type Progress = NonNullable<SessionRecord['memoryProgress']>;
const minute = 60_000;

export class WorkMemory {
  readonly notes: PersonalNotes;
  private nextCheck = 0;
  private pending?: AbortController;
  private handle?: ExecutionSession;
  private job?: Promise<void>;
  constructor(dir: string, private store: WorkStore, private id: string, private options: {
    now(): number; busy(): boolean; persona: string; open(): Promise<ExecutionSession>; activity(input: string): void; warn(error: unknown): void;
  }) { this.notes = new PersonalNotes(dir); }

  private save(patch: Partial<Progress>) {
    const session = this.store.session(this.id);
    this.store.saveSession({ ...session, memoryProgress: { ...session.memoryProgress, ...patch } });
  }
  private checkpoint() {
    const current = this.store.runningUser(this.id) ?? this.store.newUserTurns(this.id).at(-1);
    this.save({ through:current?.id });
  }
  write(args: Record<string,unknown>) {
    const draft = parseDraft(JSON.stringify(args));
    if (!Object.keys(draft).length) throw new Error('这次想留下哪句话？');
    const base = this.notes.snapshot(new Date(this.options.now()));
    if (!this.notes.commit(base,draft)) throw new Error('笔记刚刚变过，请重读');
    this.checkpoint();
    return { saved:true };
  }
  revise(args: Record<string,unknown>) {
    if (args.page !== undefined) this.notes.revise(String(args.page),String(args.original ?? ''),String(args.replacement ?? ''));
    else if (!args.forget) throw new Error('需要选择要改的页或说明要忘记什么');
    this.checkpoint();
    if (typeof args.forget === 'string' && args.forget.trim()) {
      const old = this.store.session(this.id).memoryProgress?.forget;
      this.save({ forget:[old,args.forget].filter(Boolean).join('\n') });
    }
    return { saved:true };
  }
  interrupt() {
    this.pending?.abort();
    this.handle?.cancelMaintenance?.();
  }
  async close() { this.interrupt(); await this.job; }
  tick() {
    const now = this.options.now();
    if (this.pending || now < this.nextCheck) return;
    this.nextCheck = now + minute;
    if (this.options.busy()) return;
    const session = this.store.session(this.id);
    if (!session.ref) return;
    const progress = session.memoryProgress ?? {};
    const last = this.store.lastRun(this.id);
    if (last?.status !== 'returned') return;
    const idle = now - Date.parse(last.endedAt ?? last.startedAt);
    if (!progress.forget && idle < minute) return;
    const turns = this.store.newUserTurns(this.id, progress.through);
    const review = turns.length === 10;
    const tidy = !!progress.forget || (idle >= 30*minute && progress.compactedThrough !== last.id);
    const lastUser = this.store.newUserTurns(this.id).at(-1);
    const ownTime = lastUser && idle >= 30*minute && (progress.ownTimeAt === undefined ||
      (now - progress.ownTimeAt >= 24*60*minute && Date.parse(lastUser.endedAt!) > progress.ownTimeAt));
    if (!review && !tidy && !ownTime) return;
    const controller = new AbortController();
    this.pending = controller;
    const ready = () => !controller.signal.aborted && !this.options.busy();
    this.job = (async () => {
      const handle = await this.options.open();
      if (!ready()) return;
      this.handle = handle;
      if (progress.forget && handle.tidy) {
        const done = await handle.tidy(handoffPrompt + '\n' + omissionPrompt,progress.forget);
        if (done && ready()) this.save({ forget:undefined, compactedThrough:last.id });
        return;
      }
      if (review && handle.reflect) {
        const base = this.notes.snapshot(new Date(now));
        const turn = (r: RunRecord) => ({
          from: r.source, said: r.input.slice(-2400), interruptions: r.directives.slice(-3).map(s => s.slice(-1000)),
          earlierReplies: r.earlierReplies?.slice(-3).map(p => p.text.slice(-1000)), reply: r.result?.slice(-2400),
        });
        const recent = this.store.recentRuns(this.id, 16);
        const material = { persona: this.options.persona, self: base.self, previousNotes: base.notes.split(/^---\s*$/m).slice(-2).join('\n').slice(-4000),
          conversation: turns.map(turn), activity: recent.filter(r => r.source !== 'user' && r.startedAt >= turns[0]!.startedAt && r.result).slice(-3).map(turn) };
        const draft = parseDraft(await handle.reflect(reflectionPrompt,JSON.stringify(material)));
        if (!ready() || !this.notes.commit(base,draft)) return;
        this.save({through:turns.at(-1)!.id});
      }
      if (tidy && handle.tidy && ready()) {
        await handle.tidy(handoffPrompt);
        if (ready()) this.save({compactedThrough:last.id});
      }
      if (ownTime && ready()) {
        this.save({ownTimeAt:now});
        this.options.activity(ownTimePrompt);
      }
    })().catch(error => {
      if (!controller.signal.aborted) { this.nextCheck = this.options.now() + 5*minute; this.options.warn(error); }
    }).finally(() => { this.pending = undefined; this.handle = undefined; });
  }
}
