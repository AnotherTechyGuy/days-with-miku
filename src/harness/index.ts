export type SessionRole = 'companion' | 'worker' | 'user';

export interface ModelSelection { provider: string; id: string; }
export interface ModelOption extends ModelSelection { name: string; }
export interface ModelCatalog { models: ModelOption[]; defaultModel?: ModelSelection; }

export interface AppTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute(args: Record<string, unknown>): Promise<unknown>;
}

export type HarnessEvent =
  | { type: 'text'; text: string }
  | { type: 'tool-start' | 'tool-end'; name: string };

export interface RunResult {
  text: string;
}

export interface ExecutionSession {
  readonly ref: string;
  run(text: string): Promise<RunResult>;
  /** False means execution has already ended; the caller can start a subsequent turn. */
  steer(text: string): Promise<boolean>;
  abort(): Promise<void>;
  dispose(): void | Promise<void>;
}

export interface ExecutionFactory {
  getModels?(): Promise<ModelCatalog>;
  open(options: {
    id: string;
    cwd: string;
    ref?: string;
    model?: ModelSelection;
    appendPrompt?: string;
    tools?: AppTool[];
    onEvent(event: HarnessEvent): void;
  }): Promise<ExecutionSession>;
  readHistory(ref: string): Promise<string>;
}

export { PiFactory } from './pi.js';
export { PiResources, type ResourceInfo } from './resources.js';
