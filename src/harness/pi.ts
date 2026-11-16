import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  createAgentSession, createCodemodeExtension, createMcpExtension, createToolSearchExtension,
  DefaultPackageManager, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager, type ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import type { TSchema } from 'typebox';
import type { AppConfig } from '../config.js';
import { readApiKey, redactError } from '../config.js';
import type { ExecutionFactory, ExecutionSession } from './index.js';
import { configurePiDirectory } from './resources.js';

export class PiFactory implements ExecutionFactory {
  private runtime?: Promise<ModelRuntime>;

  constructor(private readonly config: AppConfig) { configurePiDirectory(config.dataDir); }

  private getRuntime(): Promise<ModelRuntime> {
    if (!this.config.model.provider || !this.config.model.model) {
      throw new Error(`尚未配置模型。请填写 ${resolve(this.config.dataDir, 'config.json')} 中的 model.provider 和 model.model，并配置本机密钥。`);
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
      throw new Error('模型凭据尚未配置。请设置配置中选定的环境变量或数据目录下的密钥文件，配置后重试。');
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
    const settings = SettingsManager.create(options.cwd, agentDir, { projectTrusted: false });
    // Native discovery also includes ~/.agents/skills independently of agentDir.
    // Reuse Pi's resolver, but pass only shared or explicitly configured skills
    // to the loader. Do not bring the host's unrelated agent skills into prompts.
    const paths = await new DefaultPackageManager({ cwd: options.cwd, agentDir, settingsManager: settings }).resolve();
    const skillPaths = paths.skills.filter(item => item.enabled && (item.metadata.source !== 'auto'
      || item.metadata.origin === 'package' || resolve(item.metadata.baseDir ?? agentDir) === agentDir)).map(item => item.path);
    const resources = new DefaultResourceLoader({
      cwd: options.cwd, agentDir, settingsManager: settings, noThemes: true, noContextFiles: true,
      noSkills: true, additionalSkillPaths: skillPaths,
      extensionFactories: [createCodemodeExtension(), createToolSearchExtension(), createMcpExtension()],
      agentsFilesOverride: () => ({ agentsFiles: existsSync(projectInstructions)
        ? [{ path: projectInstructions, content: readFileSync(projectInstructions, 'utf8') }] : [] }),
      systemPromptOverride: () => undefined,
      appendSystemPromptOverride: () => options.appendPrompt ? [options.appendPrompt] : [],
    });
    await resources.reload();
    if (settings.drainErrors().length) throw new Error('Pi 资源配置无法读取，请检查共享目录的 settings.json。');
    const resourceErrors = resources.getExtensions().errors;
    if (resourceErrors.length) throw new Error(`Pi 扩展加载失败：${resourceErrors.map(item => item.path).join(', ')}。请检查对应扩展。`);
    settings.applyOverrides({ retry: { enabled: true, maxRetries: 2 }, compaction: { enabled: true } });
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
      settingsManager: settings,
      // Modifiers keep extension and dynamic MCP tools available.
      tools: ['+grep', '+find', '+ls', ...(process.platform === 'win32' ? ['-bash', '+powershell'] : []), ...customTools.map(tool => `+${tool.name}`)],
      customTools,
    });
    const dispose = async () => {
      try { await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' }); }
      finally { session.dispose(); }
    };
    const notices: string[] = [];
    try {
      await session.bindExtensions({ mode: 'print', onError: error => { notices.push(`扩展错误：${redactError(error.error, this.config)}`); } });
    } catch (error) { await dispose(); throw error; }
    const ref = manager.getSessionFile();
    if (!ref) { await dispose(); throw new Error('Pi 未提供持久会话路径'); }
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
          const output = last ? session.getLastAssistantText() ?? '' : session.messages.slice(before)
            .filter(message => message.role === 'custom').map(message => typeof message.content === 'string'
              ? message.content : message.content.filter(item => item.type === 'text').map(item => item.text).join('\n')).join('\n');
          return { text: [output || '本轮未产生模型回复。扩展可能已处理输入；当前终端不提供 Pi 原生交互组件。', ...notices.splice(0)].join('\n') };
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
      dispose: async () => { unsubscribe(); await dispose(); },
    };
  }

  readHistory(ref: string): Promise<string> { return readFile(ref, 'utf8'); }
}
