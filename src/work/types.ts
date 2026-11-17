import type { ModelSelection, SessionRole } from '../harness/index.js';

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
}

export type RunStatus = 'queued' | 'steered' | 'running' | 'returned' | 'failed' | 'stopped' | 'interrupted';

export type MessageMode = 'steer' | 'followUp';
export interface MessageReceipt { runId: string; delivery: 'started' | 'steering' | 'queued'; }

export interface RunRecord {
  id: string;
  sessionId: string;
  input: string;
  source: 'user' | 'delegation' | 'notification' | 'resume';
  status: RunStatus;
  startedAt: string;
  endedAt?: string;
  result?: string;
  error?: string;
  directives: string[];
  stopRequested?: boolean;
  revisionId?: string;
  deliveryError?: string;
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

// Transient display data. Pi owns the durable execution history.
export interface RunPreview {
  runId: string;
  text: string;
  tool?: string;
  truncated?: boolean;
}

export interface WorkEvent {
  seq: number;
  type: 'session' | 'run' | 'task' | 'text' | 'tool-start' | 'tool-end';
  sessionId: string;
  runId?: string;
  text?: string;
  name?: string;
  session?: SessionRecord;
  run?: RunRecord;
  task?: TaskRecord;
}
