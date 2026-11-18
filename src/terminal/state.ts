import type { RunPreview, RunRecord, ServerEvent, Snapshot } from '../protocol.js';
import { updateRunPreview } from '../preview.js';

export function runLabel(run?: RunRecord): string {
  if (!run) return '尚未运行';
  if (run.status === 'running' && run.stopRequested) return '正在停止';
  return { queued: '等待执行', steered: '已转为引导', running: '运行中', returned: '已返回 · 待核验', failed: '失败', stopped: '已停止', interrupted: '已中断' }[run.status];
}

// A disposable projection of server facts, plus local drafts. No scheduling or persistence here.
export class TerminalState {
  selected: string;
  connected = false;
  notice = '';
  readonly drafts = new Map<string, string>();
  readonly attachments = new Map<string, string[]>();

  constructor(public snapshot: Snapshot, selected?: string) {
    this.selected = selected ?? snapshot.companionId;
    if (!snapshot.sessions.some(session => session.id === this.selected)) throw new Error('session 不存在');
  }

  receive(event: ServerEvent): void {
    if (event.type === 'snapshot') {
      // A fresh stream can belong to a restarted backend with a new sequence.
      this.snapshot = event;
      if (!event.sessions.some(session => session.id === this.selected)) this.selected = event.companionId;
      return;
    }
    if (event.seq <= this.snapshot.seq) return;
    this.snapshot.seq = event.seq;
    const upsert = <T extends { id: string }>(list: T[], item?: T) => {
      if (!item) return;
      const index = list.findIndex(value => value.id === item.id);
      if (index < 0) list.push(item); else list[index] = item;
    };
    upsert(this.snapshot.sessions, event.session);
    upsert(this.snapshot.runs, event.run);
    upsert(this.snapshot.tasks, event.task);
    if (event.storageError) this.snapshot.storageError = event.storageError;
    if (event.type === 'interaction' && event.interaction) {
      this.snapshot.interactions ??= [];
      this.snapshot.interactions.push({ sessionId: event.sessionId, request: event.interaction });
    }
    if (event.type === 'interaction-end') this.snapshot.interactions = this.snapshot.interactions?.filter(item => item.request.id !== event.id);
    if (event.run && event.run.status !== 'running') {
      this.snapshot.previews = this.snapshot.previews.filter(preview => preview.runId !== event.run!.id);
      this.snapshot.interactions = this.snapshot.interactions?.filter(item => item.sessionId !== event.sessionId);
    }
    if (event.runId) {
      const index = this.snapshot.previews.findIndex(preview => preview.runId === event.runId);
      const preview = updateRunPreview(this.snapshot.previews[index], event);
      if (preview) {
        if (index < 0) this.snapshot.previews.push(preview); else this.snapshot.previews[index] = preview;
      }
    }
  }

  get session() { return this.snapshot.sessions.find(session => session.id === this.selected)!; }
  latest(sessionId = this.selected) { return this.snapshot.runs.findLast(run => run.sessionId === sessionId && run.status === 'running')
    ?? this.snapshot.runs.find(run => run.sessionId === sessionId && run.status === 'queued')
    ?? this.snapshot.runs.findLast(run => run.sessionId === sessionId && Boolean(run.startedAt))
    ?? this.snapshot.runs.findLast(run => run.sessionId === sessionId && run.status !== 'steered'); }
  queued(sessionId = this.selected) { return this.snapshot.runs.filter(run => run.sessionId === sessionId && run.status === 'queued'); }
  preview(runId: string): RunPreview | undefined { return this.snapshot.previews.find(preview => preview.runId === runId); }
  get tasks() {
    return [...this.snapshot.tasks].sort((a, b) => {
      const ar = this.latest(a.sessionId), br = this.latest(b.sessionId);
      return Number(br?.status === 'running') - Number(ar?.status === 'running') || (br?.startedAt ?? '').localeCompare(ar?.startedAt ?? '');
    });
  }
}
