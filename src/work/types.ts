import type { SessionRole } from '../harness/index.js';

export interface SessionRecord {
  id: string;
  role: SessionRole;
  title: string;
  cwd: string;
  ref?: string;
  createdAt: string;
}

export type RunStatus = 'running' | 'returned' | 'failed' | 'stopped' | 'interrupted';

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

export interface WorkEvent {
  seq: number;
  type: 'session' | 'run' | 'task' | 'text' | 'tool-start' | 'tool-end';
  sessionId: string;
  runId?: string;
  text?: string;
  name?: string;
}
