import type { HarnessEvent, ModelSelection, SessionRole } from '../harness/index.js';
export type { RunPreview } from '../preview.js';

export interface SessionRecord {
  id: string;
  role: SessionRole;
  title: string;
  cwd: string;
  ref?: string;
  /** Selected model for the next execution; active execution handles are unchanged. */
  model?: ModelSelection;
  workspaceId?: string;
  createdAt: string;
  updatedAt?: string;
  attentionSeenAt?: string;
  companionVisible?: boolean;
}

export type RunStatus = 'queued' | 'steered' | 'running' | 'returned' | 'failed' | 'stopped' | 'interrupted';

export type MessageMode = 'steer' | 'followUp';
export interface MessageReceipt { runId: string; delivery: 'started' | 'steering' | 'queued'; }

export interface RunRecord {
  id: string;
  sessionId: string;
  input: string;
  source: 'user' | 'delegation' | 'notification' | 'resume' | 'review';
  status: RunStatus;
  startedAt: string;
  endedAt?: string;
  result?: string;
  error?: string;
  directives: string[];
  stopRequested?: boolean;
  revisionId?: string;
  deliveryError?: string;
  notices?: { text: string; level: 'info' | 'warning' | 'error' }[];
}

export interface TaskRecord {
  id: string;
  sessionId: string;
  parentSessionId: string;
  title: string;
  goal: string;
  runId: string;
  noticePending: boolean;
}

export interface WorkSnapshot {
  sessions: SessionRecord[];
  runs: RunRecord[];
  tasks: TaskRecord[];
}

export interface ScheduleInput {
  title: string;
  goal: string;
  cwd: string;
  /** ISO timestamp with offset, "in 30m", "every 2h", or a cron expression. */
  when: string;
  timezone?: string;
}

export interface ScheduleRecord extends ScheduleInput {
  id: string;
  timezone: string;
  enabled: boolean;
  nextRunAt?: number;
  lastTaskId?: string;
  lastError?: string;
}

export interface AttentionState { id: 'ordinary-sessions'; enabled: boolean; nextCheckAt: number; }

export interface WorkEvent {
  seq: number;
  type: 'session' | 'run' | 'task' | HarnessEvent['type'];
  sessionId: string;
  runId?: string;
  text?: string;
  name?: string;
  isError?: boolean;
  level?: 'info' | 'warning' | 'error';
  session?: SessionRecord;
  run?: RunRecord;
  task?: TaskRecord;
}
