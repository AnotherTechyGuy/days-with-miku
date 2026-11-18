import type { RunPreview, WorkEvent, WorkSnapshot } from './work/index.js';
import type { ModelCatalog, ModelSelection } from './harness/index.js';
export type { ModelSelection, ModelOption } from './harness/index.js';
export type { Interaction, InteractionAnswer, SessionDetails, LoginProvider, LoginState } from './harness/index.js';
export type SessionModels = ModelCatalog & { selected?: ModelSelection };
export type { MessageMode, MessageReceipt, RunPreview, RunRecord, RunStatus, SessionRecord, TaskRecord } from './work/index.js';
export type { AttentionState, ScheduleInput, ScheduleRecord } from './work/index.js';
export type { WorkspaceState, WorkspaceRecord, RevisionInfo, RevisionDiff, OperationInfo } from './workspace/index.js';
export type { ResourceInfo } from './harness/index.js';

// Local transport connection data. It never contains a model API key.
export interface ConnectionInfo { port: number; token: string; pid: number; }

export interface Snapshot extends WorkSnapshot {
  companionId: string;
  seq: number;
  previews: RunPreview[];
  interactions?: { sessionId: string; request: import('./harness/index.js').Interaction }[];
  storageError?: string;
}

export type ServerEvent = ({ type: 'snapshot' } & Snapshot) | WorkEvent;
