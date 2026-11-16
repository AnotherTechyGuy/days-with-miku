import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  createAgentSession, createExtensionRuntime, ModelRuntime, SessionManager, SettingsManager,
  type ResourceLoader, type ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import type { TSchema } from 'typebox';
import type { AppConfig } from '../config.js';
import { readApiKey } from '../config.js';
import type { ExecutionFactory, ExecutionSession } from './index.js';

export class PiFactory implements ExecutionFactory {
  private runtime?: Promise<ModelRuntime>;

  constructor(private readonly config: AppConfig) {}

  private getRuntime(): Promise<ModelRuntime> {
    if (!this.config.model.provider || !this.config.model.model) {
      throw new Error('尚未配置模型。请填写 .miku/config.json 中的 model.provider 和 model.model，并配置本机密钥。');
    }
    this.runtime ??= this.createRuntime().catch(error => { this.runtime = undefined; throw error; });
    return this.runtime;
  }

  private async createRuntime(): Promise<ModelRuntime> {
    const { config } = this;
    const dir = resolve(config.dataDir, 'pi');
    mkdirSync(dir, { recursive: true });
    const runtime = await ModelRuntime.create({
      authPath: resolve(dir, 'auth.json'), modelsPath: resolve(dir, 'models.json'),
      modelsStorePath: resolve(dir, 'model-catalog.json'), allowModelNetwork: false, refreshOnCreate: false,
    });
    const key = readApiKey(config);
    if (config.model.baseUrl) {
      const url = new URL(config.model.baseUrl);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('模型 baseUrl 必须为不含凭据的 HTTP(S) 地址');
      runtime.registerProvider(config.model.provider, {
        baseUrl: config.model.baseUrl,
        api: config.model.api ?? 'openai-completions',
        authHeader: true,
        models: [{
          id: config.model.model, name: config.model.model, reasoning: false, input: ['text'],
          contextWindow: config.model.contextWindow ?? 32768, maxTokens: config.model.maxTokens ?? 4096,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        }],
      });
    }
    if (key) await runtime.setRuntimeApiKey(config.model.provider, key);
    if (!runtime.getModel(config.model.provider, config.model.model)) {
      throw new Error('找不到所配置模型。请核对 provider/model；自定义服务还需填写 baseUrl、api 与模型限制。');
    }
    if (!(await runtime.checkAuth(config.model.provider))) {
      throw new Error('模型凭据尚未配置。请在本机设置所选环境变量或 .miku/api-key，配置后重试。');
    }
    return runtime;
  }

  async open(options: Parameters<ExecutionFactory['open']>[0]): Promise<ExecutionSession> {
    const runtime = await this.getRuntime();
    const agentDir = resolve(this.config.dataDir, 'pi');
    const sessionDir = resolve(this.config.dataDir, 'sessions', options.id);
    mkdirSync(sessionDir, { recursive: true });
    if (options.ref && !existsSync(options.ref)) throw new Error('原 Pi 会话文件不存在，不能静默创建新会话冒充恢复');
    const manager = options.ref ? SessionManager.open(options.ref, sessionDir, options.cwd) : SessionManager.create(options.cwd, sessionDir);
    const projectInstructions = resolve(options.cwd, 'AGENTS.md');
    const resources: ResourceLoader = {
      getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }),
      getSkills: () => ({ skills: [], diagnostics: [] }),
      getPrompts: () => ({ prompts: [], diagnostics: [] }),
      getThemes: () => ({ themes: [], diagnostics: [] }),
      getAgentsFiles: () => ({ agentsFiles: existsSync(projectInstructions)
        ? [{ path: projectInstructions, content: readFileSync(projectInstructions, 'utf8') }] : [] }),
      getSystemPrompt: () => undefined,
      getSystemPromptSource: () => undefined,
      getAppendSystemPrompt: () => options.appendPrompt ? [options.appendPrompt] : [],
      getAppendSystemPromptSources: () => [],
      extendResources: () => {}, reload: async () => {},
    };
    const customTools: ToolDefinition[] = (options.tools ?? []).map(tool => ({
      name: tool.name, label: tool.name, description: tool.description,
      promptSnippet: tool.description, parameters: tool.parameters as TSchema,
      execute: async (_id, args) => {
        const result = await tool.execute(args as Record<string, unknown>);
        return { content: [{ type: 'text', text: JSON.stringify(result) }], details: {} };
      },
    }));
    const { session } = await createAgentSession({
      cwd: options.cwd, agentDir, modelRuntime: runtime,
      model: runtime.getModel(this.config.model.provider, this.config.model.model)!,
      sessionManager: manager, resourceLoader: resources,
      settingsManager: SettingsManager.inMemory({ retry: { enabled: true, maxRetries: 2 }, compaction: { enabled: true } }),
      tools: ['read', 'write', 'edit', 'grep', 'find', 'ls', process.platform === 'win32' ? 'powershell' : 'bash', ...customTools.map(tool => tool.name)],
      customTools,
    });
    const ref = manager.getSessionFile();
    if (!ref) { session.dispose(); throw new Error('Pi 未提供持久会话路径'); }
    const unsubscribe = session.subscribe(event => {
      if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') {
        options.onEvent({ type: 'text', text: event.assistantMessageEvent.delta });
      } else if (event.type === 'tool_execution_start' || event.type === 'tool_execution_end') {
        options.onEvent({ type: event.type === 'tool_execution_start' ? 'tool-start' : 'tool-end', name: event.toolName });
      }
    });
    let running = false;
    return {
      ref,
      run: async text => {
        running = true;
        try {
          const before = session.messages.length;
          await session.prompt(text);
          const last = session.messages.slice(before).filter(message => message.role === 'assistant').at(-1);
          if (last?.stopReason === 'error' || last?.stopReason === 'aborted') throw new Error(last.errorMessage ?? `模型运行 ${last.stopReason}`);
          if (!last) throw new Error('模型运行没有产生新的 assistant 结果');
          return { text: session.getLastAssistantText() ?? '' };
        } finally { running = false; }
      },
      steer: async text => {
        if (!running) return false;
        const disposition = await session.steer(text);
        // Input preprocessing may finish after prompt(). A message still in Pi's
        // queue at that point was not consumed; work persists it for the next turn.
        return disposition === 'handled' || running || !session.getSteeringMessages().includes(text);
      },
      abort: () => session.abort(),
      dispose: () => { unsubscribe(); session.dispose(); },
    };
  }

  readHistory(ref: string): Promise<string> { return readFile(ref, 'utf8'); }
}
