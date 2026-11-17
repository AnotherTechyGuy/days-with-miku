import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  createAgentSession, createCodemodeExtension, createMcpExtension, createToolSearchExtension,
  DefaultPackageManager, DefaultResourceLoader, loadProjectContextFiles, ModelRuntime, SessionManager, SettingsManager, type ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import type { TSchema } from 'typebox';
import type { AppConfig } from '../config.js';
import { readApiKey, redactError } from '../config.js';
import type { ExecutionFactory, ExecutionSession, ModelCatalog, ModelSelection } from './index.js';
import { configurePiDirectory } from './resources.js';
import { configureModel } from './models.js';

type OpenOptions = Parameters<ExecutionFactory['open']>[0];
const fileContent = (path: string) => existsSync(path) ? readFileSync(path, 'utf8') : '';

export class PiFactory implements ExecutionFactory {
  private runtime?: Promise<ModelRuntime>;
  private modelsConfig?: string;
  private readonly sessions = new Map<string, {
    stamp: string; handle: ExecutionSession;
    activate(options: OpenOptions, model: NonNullable<ReturnType<ModelRuntime['getModel']>>): Promise<void>;
  }>();

  constructor(private readonly config: AppConfig) { configurePiDirectory(config.dataDir); }

  private getRuntime(): Promise<ModelRuntime> {
    const modelsConfig = fileContent(resolve(this.config.dataDir, 'pi', 'models.json'));
    if (modelsConfig !== this.modelsConfig) { this.modelsConfig = modelsConfig; this.runtime = undefined; }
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
    configureModel(runtime, config.model);
    if (key) await runtime.setRuntimeApiKey(config.model.provider, key);
    return runtime;
  }

  private defaultModel(): ModelSelection | undefined {
    if (this.config.model.provider && this.config.model.model) return { provider: this.config.model.provider, id: this.config.model.model };
    const settings = SettingsManager.create(resolve(this.config.dataDir, 'companion-workspace'), resolve(this.config.dataDir, 'pi'), { projectTrusted: false });
    const provider = settings.getDefaultProvider();
    const id = settings.getDefaultModel();
    return provider && id ? { provider, id } : undefined;
  }

  async getModels(): Promise<ModelCatalog> {
    const runtime = await this.getRuntime();
    const models = await runtime.getAvailable();
    // Only presentation data crosses the execution boundary, never SDK objects or credentials.
    return { models: models.map(({ provider, id, name }) => ({ provider, id, name })), defaultModel: this.defaultModel() };
  }

  async open(options: OpenOptions): Promise<ExecutionSession> {
    const runtime = await this.getRuntime();
    const selected = options.model ?? this.defaultModel();
    if (!selected) throw new Error('尚未选择模型。请在 TUI 使用 /model；模型列表使用已有的 Pi 登录或本机密钥配置。');
    const model = runtime.getModel(selected.provider, selected.id);
    if (!model) throw new Error('找不到所选模型，请使用 /model 重新选择；自定义服务需先配置 Pi models.json 或已有 model 配置。');
    if (!(await runtime.checkAuth(selected.provider))) throw new Error('所选模型缺少凭据，请先配置对应服务商的 Pi 登录或本机密钥。');
    const agentDir = resolve(this.config.dataDir, 'pi');
    const projectFiles = () => options.projectContext === false ? [] : loadProjectContextFiles({ cwd: options.cwd, agentDir })
      .filter(file => resolve(dirname(file.path)) !== agentDir);
    const stamp = JSON.stringify([options.cwd, options.appendPrompt, projectFiles(),
      ...['settings.json', 'mcp.json', 'models.json'].map(name => fileContent(resolve(agentDir, name)))]);
    const cached = this.sessions.get(options.id);
    if (cached?.stamp === stamp && (!options.ref || options.ref === cached.handle.ref)) {
      await cached.activate(options, model);
      return cached.handle;
    }
    if (cached) await cached.handle.dispose();
    const sessionDir = resolve(this.config.dataDir, 'sessions', options.id);
    mkdirSync(sessionDir, { recursive: true });
    if (options.ref && !existsSync(options.ref)) throw new Error('原 Pi 会话文件不存在，不能静默创建新会话冒充恢复');
    const manager = options.ref ? SessionManager.open(options.ref, sessionDir, options.cwd) : SessionManager.create(options.cwd, sessionDir);
    const settings = SettingsManager.create(options.cwd, agentDir, { projectTrusted: false });
    // Native discovery also includes ~/.agents/skills independently of agentDir.
    // Reuse Pi's resolver, but pass only shared or explicitly configured skills
    // to the loader. Do not bring the host's unrelated agent skills into prompts.
    const skillPaths: string[] = [];
    const resolveSkills = async () => {
      const paths = await new DefaultPackageManager({ cwd: options.cwd, agentDir, settingsManager: settings }).resolve();
      skillPaths.splice(0, skillPaths.length, ...paths.skills.filter(item => item.enabled && (item.metadata.source !== 'auto'
        || item.metadata.origin === 'package' || resolve(item.metadata.baseDir ?? agentDir) === agentDir)).map(item => item.path));
    };
    await resolveSkills();
    const resources = new DefaultResourceLoader({
      cwd: options.cwd, agentDir, settingsManager: settings, noThemes: true, noContextFiles: true,
      noSkills: true, additionalSkillPaths: skillPaths,
      extensionFactories: [createCodemodeExtension(), createToolSearchExtension(), createMcpExtension()],
      agentsFilesOverride: () => ({ agentsFiles: projectFiles() }),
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
      model,
      sessionManager: manager, resourceLoader: resources,
      settingsManager: settings,
      // Modifiers keep extension and dynamic MCP tools available.
      tools: ['+grep', '+find', '+ls', ...(process.platform === 'win32' ? ['-bash', '+powershell'] : []), ...customTools.map(tool => `+${tool.name}`)],
      customTools,
    });
    let current = options;
    const emit = (event: Parameters<OpenOptions['onEvent']>[0]) => current.onEvent(event);
    const notice = (text: string, level: 'info' | 'warning' | 'error' = 'info') =>
      emit({ type: 'notice', text: redactError(text, this.config), level });
    let disposed = false;
    const dispose = async () => {
      if (disposed) return;
      disposed = true;
      this.sessions.delete(options.id);
      try { await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' }); }
      finally { session.dispose(); }
    };
    const unsupported = async () => { throw new Error('此扩展需要 Pi 原生交互组件；当前入口未接入该组件，请使用 Pi CLI 完成该操作。'); };
    try {
      await session.bindExtensions({ mode: 'print',
        uiContext: { ...session.extensionRunner.getUIContext(), notify: notice,
          setStatus: (_key, text) => emit({ type: 'status', text: text ?? '' }),
          setWorkingMessage: text => emit({ type: 'status', text: text ?? '' }),
          select: unsupported, confirm: unsupported, input: unsupported, editor: unsupported, custom: unsupported,
        },
        onError: error => notice(`扩展错误：${error.error}`, 'error'),
      });
    } catch (error) { await dispose(); throw error; }
    const ref = manager.getSessionFile();
    if (!ref) { await dispose(); throw new Error('Pi 未提供持久会话路径'); }
    const toolText = (result: unknown) => {
      const content = (result as { content?: unknown } | null)?.content;
      if (!Array.isArray(content)) return '';
      return redactError(content.filter(item => item?.type === 'text' && typeof item.text === 'string')
        .map(item => item.text).join('\n'), this.config).slice(-12000);
    };
    const unsubscribe = session.subscribe(event => {
      if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') {
        emit({ type: 'text', text: event.assistantMessageEvent.delta });
      } else if (event.type === 'tool_execution_start' || event.type === 'tool_execution_end') {
        if (event.type === 'tool_execution_start') emit({ type: 'tool-start', name: event.toolName });
        else {
          const text = toolText(event.result);
          emit({ type: 'tool-end', name: event.toolName, text, isError: event.isError });
          if (event.isError) notice(`${event.toolName}：${text}`, 'error');
        }
      } else if (event.type === 'tool_execution_update') {
        emit({ type: 'tool-update', name: event.toolName, text: toolText(event.partialResult) });
      } else if (event.type === 'auto_retry_start') {
        emit({ type: 'status', text: `模型请求重试 ${event.attempt}/${event.maxAttempts}，等待 ${Math.ceil(event.delayMs / 1000)} 秒` });
        notice(event.errorMessage, 'warning');
      } else if (event.type === 'compaction_start') {
        emit({ type: 'status', text: '正在整理上下文' });
      } else if (event.type === 'auto_retry_end' || event.type === 'compaction_end') {
        emit({ type: 'status', text: '' });
        if (event.type === 'compaction_end' && event.errorMessage) notice(event.errorMessage, 'error');
      }
    });
    const recordCommand = (text: string, result: string) => {
      // Pi leaves command-only sessions in memory. Record actual input and a
      // custom (not assistant) receipt so work never points at a missing JSONL.
      const input = { role: 'user' as const, content: text, timestamp: Date.now() };
      const receipt = { role: 'custom' as const, customType: 'miku-command', content: result, display: false, timestamp: Date.now() };
      for (const message of [input, receipt]) manager.appendMessage(message);
      session.agent.state.messages = manager.buildSessionContext().messages;
    };
    let running = false;
    const handle: ExecutionSession = {
      ref,
      run: async text => {
        running = true;
        try {
          if (text.trim() === '/reload') {
            await settings.reload(); await resolveSkills(); await session.reload();
            const errors = resources.getExtensions().errors;
            if (errors.length) throw new Error(`Pi 扩展加载失败：${errors.map(item => item.path).join(', ')}`);
            recordCommand(text, 'Pi 资源已重新加载，原工作记录保留。');
            return { text: '已重新加载 Pi 资源；原工作记录保留，工具连接已重新建立。' };
          }
          const before = session.messages.length;
          await session.prompt(text);
          const last = session.messages.slice(before).filter(message => message.role === 'assistant').at(-1);
          if (last?.stopReason === 'error' || last?.stopReason === 'aborted') throw new Error(last.errorMessage ?? `模型运行 ${last.stopReason}`);
          const output = last ? session.getLastAssistantText() ?? '' : session.messages.slice(before)
            .filter(message => message.role === 'custom').map(message => typeof message.content === 'string'
              ? message.content : message.content.filter(item => item.type === 'text').map(item => item.text).join('\n')).join('\n');
          if (last && !output) notice('模型本轮未返回可显示文字，请查看工具结果与运行记录。', 'warning');
          // Text-only extension commands may report entirely through notifications.
          if (!session.messages.slice(before).some(message => message.role === 'user' || message.role === 'assistant')) {
            recordCommand(text, '此输入已由扩展处理，文字反馈见扩展通知。');
          }
          return { text: output };
        } catch (error) {
          if (!existsSync(ref)) recordCommand(text, '此输入未正常完成，具体错误见运行记录。');
          throw error;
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
    this.sessions.set(options.id, { stamp, handle, activate: async (next, nextModel) => {
      if (running) throw new Error('该 Pi 会话仍在运行');
      current = next;
      // work has already persisted any unconsumed steering as a subsequent message.
      session.clearQueue();
      if (session.model !== nextModel) await session.setModel(nextModel);
    } });
    return handle;
  }

  async close(): Promise<void> {
    const results = await Promise.allSettled([...this.sessions.values()].map(value => value.handle.dispose()));
    const failure = results.find(result => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
    await (await this.runtime)?.settleCredentialWrites();
  }

  readHistory(ref: string): Promise<string> { return readFile(ref, 'utf8'); }
}
