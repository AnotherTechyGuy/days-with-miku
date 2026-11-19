import type { RunPreview, WorkEvent, WorkSnapshot } from './work/index.js';
import type { ModelCatalog, ModelSelection } from './harness/index.js';
export type { ModelSelection, ModelOption } from './harness/index.js';
export type { Interaction, InteractionAnswer, SessionDetails, LoginProvider, LoginState } from './harness/index.js';
export type SessionModels = ModelCatalog & { selected?: ModelSelection };
export type { MessageMode, MessageReceipt, RunPreview, RunRecord, RunStatus, SessionRecord, TaskRecord } from './work/index.js';
export type { AttentionState, ScheduleInput, ScheduleRecord } from './work/index.js';
export type { WorkspaceState, WorkspaceRecord, RevisionInfo, RevisionDiff, OperationInfo } from './workspace/index.js';
export type { ResourceInfo } from './harness/index.js';

export type { CandidateList, CandidateDetails } from './skills/index.js';
export interface SkillReviewSummary { id: string; sourceId: string; title: string; status?: string; result?: string; error?: string; notices?: import('./work/index.js').RunRecord['notices']; usage?: import('./work/index.js').RunRecord['reviewUsage']; }
export interface SkillsOverview { candidates: import('./skills/index.js').CandidateList; reviews: SkillReviewSummary[]; }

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
