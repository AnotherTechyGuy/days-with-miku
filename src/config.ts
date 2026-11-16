import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface ModelConfig {
  provider: string;
  model: string;
  apiKeyEnv?: string;
  apiKeyFile?: string;
  baseUrl?: string;
  api?: 'openai-completions' | 'openai-responses' | 'anthropic-messages' | 'google-generative-ai';
  contextWindow?: number;
  maxTokens?: number;
}

export interface AppConfig {
  dataDir: string;
  workspace: string;
  personaPath: string;
  model: ModelConfig;
  maxWorkers: number;
}

export function loadConfig(dataDir = process.env.MIKU_HOME ?? resolve('.miku')): AppConfig {
  dataDir = resolve(dataDir);
  mkdirSync(dataDir, { recursive: true });
  const path = resolve(dataDir, 'config.json');
  const input = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('config.json 必须是对象');
  const model = input.model ?? {};
  if (typeof model !== 'object' || Array.isArray(model)) throw new Error('model 必须是对象');
  for (const key of ['workspace', 'personaPath']) {
    if (input[key] !== undefined && typeof input[key] !== 'string') throw new Error(`${key} 必须是字符串`);
  }
  for (const key of ['provider', 'model', 'apiKeyEnv', 'apiKeyFile', 'baseUrl', 'api']) {
    if (model[key] !== undefined && typeof model[key] !== 'string') throw new Error(`model.${key} 必须是字符串`);
  }
  if (model.api && !['openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai'].includes(model.api)) throw new Error('不支持该 model.api 协议');
  const maxWorkers = input.maxWorkers ?? 4;
  if (!Number.isInteger(maxWorkers) || maxWorkers < 1 || maxWorkers > 32) throw new Error('maxWorkers 必须为 1—32 的整数');
  for (const key of ['contextWindow', 'maxTokens']) {
    if (model[key] !== undefined && (!Number.isInteger(model[key]) || model[key] < 1)) throw new Error(`model.${key} 必须是正整数`);
  }
  return {
    dataDir,
    workspace: resolve(input.workspace ?? process.cwd()),
    personaPath: resolve(input.personaPath ?? fileURLToPath(new URL('../personas/miku.md', import.meta.url))),
    model: { provider: '', model: '', ...model },
    maxWorkers,
  };
}

export function readApiKey(config: AppConfig): string | undefined {
  if (config.model.apiKeyEnv && process.env[config.model.apiKeyEnv]) return process.env[config.model.apiKeyEnv];
  if (config.model.apiKeyFile) {
    const path = resolve(config.dataDir, config.model.apiKeyFile);
    if (existsSync(path)) return readFileSync(path, 'utf8').trim() || undefined;
  }
  return undefined;
}

export function redactError(error: unknown, config: AppConfig): string {
  let text = error instanceof Error ? error.message : String(error);
  let key: string | undefined;
  try { key = readApiKey(config); } catch { /* A missing/unreadable credential must not mask the original error. */ }
  if (key) text = text.split(key).join('[redacted]');
  return text.replace(/(Bearer\s+)\S+/gi, '$1[redacted]');
}
