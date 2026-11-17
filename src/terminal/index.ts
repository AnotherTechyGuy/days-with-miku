import { CombinedAutocompleteProvider, ProcessTerminal, matchesKey, type Terminal } from '@earendil-works/pi-tui';
import { resolve } from 'node:path';
import { events, installSource, request, sessionPresence } from '../client.js';
import type { AttentionState, MessageReceipt, ResourceInfo, RevisionDiff, SessionModels, SessionRecord, Snapshot, TaskRecord, WorkspaceState } from '../protocol.js';
import { runLabel, TerminalState } from './state.js';
import { TerminalView } from './view.js';
import { showSchedules } from './schedules.js';

const commands = [
  { name: 'tasks', description: 'Worker 列表与新建' }, { name: 'sessions', description: '切换工作会话' },
  { name: 'new', description: '新建普通 session' }, { name: 'worker', description: '手动创建 Worker' },
  { name: 'main', description: '回到主 Agent' }, { name: 'use', description: '进入指定 session' },
  { name: 'stop', description: '停止当前或指定 session' }, { name: 'steer', description: '立即引导或空闲时开始' }, { name: 'queue', description: '查看待发送消息；带文本时排到下一轮' },
  { name: 'resume', description: '核对记录后继续' }, { name: 'result', description: '查看 Worker 结果' },
  { name: 'help', description: '使用说明' }, { name: 'quit', description: '离开前台，后台继续' },
  { name: 'deliveries', description: '查看历史副本资料' }, { name: 'checkpoint', description: '手动保存历史副本' },
  { name: 'resources', description: '共享扩展列表与配置路径' },
  { name: 'model', description: '搜索并切换当前会话的模型' },
  { name: 'schedules', description: '定时创建 Worker 的安排列表' },
  { name: 'attention', description: '普通 session 的低频关注设置' },
  { name: 'reload', description: '重新加载当前会话的 Pi 资源和工具连接' },
  { name: 'install', description: '安装 Pi package 或本地资源路径' }, { name: 'uninstall', description: '移除共享 Pi package' },
];
function receiptText(receipt: MessageReceipt): string {
  return { started: '输入已接收，沿用当前会话开始执行。', steering: '追加要求已接收，将在回合边界生效。', queued: '消息已保存，轮到此会话且有执行空位时处理。' }[receipt.delivery];
}

const help = `直接输入与当前会话交流。空闲且有容量时立即处理；否则默认排队，主对话不占 Worker 名额。

- Enter 发送；Ctrl+J 换行（支持的终端也可用 Shift+Enter）；支持多行粘贴。
- F2 或 /tasks：Worker 列表、新建、进入、追加要求、停止和继续。
- F3 或 /sessions：会话列表；/new [名称] 新建普通 session。
- F4 或 /main：返回主 Agent；每个会话保留自己的未发送草稿。
- F5：任务结果；/deliveries：旧版本留下的副本资料。新工作直接修改项目文件。
- /checkpoint：仅用于手动保存已有历史副本；普通任务不生成文件快照。
- /worker [名称]：手动创建后台 Worker，填写目标与工作目录。
- /stop [sessionId]：仅停止当前或指定会话；/resume [sessionId]：核对现状后继续。
- F6 或 /queue：查看待发送消息，可将一条立即引导或取消。
- /queue 要求：与普通发送相同。/steer 要求：按 Pi 回合边界引导当前执行，空闲时立即开始。
- /result taskId：查看返回结果。停止会取消尚未执行的排队消息。
- /resources 查看共享扩展目录与包；/install 来源、/uninstall 来源复用 Pi 安装管理。
- /model [搜索词]：选择当前会话的模型；沿用 Pi 模型目录与已有凭据，从下一轮执行生效。
- /schedules：创建、修改、暂停或删除定时安排，进入最近一次 Worker；也可直接让主 Agent 安排。
- /attention：开关普通 session 的低频关注，或排除当前普通 session。自己的 Worker 仍正常回报。
- /reload：重新加载当前会话的 Pi 资源和工具连接，保留工作记录；执行中输入时默认排队。
- /skill:名称、提示模板和扩展命令交给 Pi。Pi 原生弹窗、快捷键与自定义 UI 暂不兼容。
- PgUp / PgDn 滚动对话；Ctrl+End 回到末尾；选择列表用 ↑↓、Enter、Esc。
- /quit：只关闭前台。Ctrl+C 有草稿时先清空，空输入时离开；弹窗内先关闭弹窗。

界面展示已登记的输入、追加要求与最终返回；执行中的文本为实时预览。完整工具记录仍保存在 Pi 会话文件，可用 CLI history 命令读取。

“已返回”不等于已经验证成功。工作会话直接修改指定项目目录；多个会话可以共享文件，各自保留工作记录。F5 查看任务结果。/deliveries 仅访问旧版本留下的副本资料，历史文件撤回不撤销部署、网络操作或会话历史。`;

interface TerminalOptions {
  dataDir: string;
  sessionId?: string;
  terminal?: Terminal;
  formatError?: (error: unknown) => string;
}

export async function openTerminal(options: TerminalOptions) {
  const initial = await request<Snapshot>(options.dataDir, '/snapshot');
  if (!Array.isArray(initial.previews)) throw new Error('后台版本较旧；请在工作结束后重新构建并重启后台，再打开 TUI。');
  const state = new TerminalState(initial, options.sessionId);
  const view = new TerminalView(options.terminal ?? new ProcessTerminal());
  const abort = new AbortController();
  const presence = sessionPresence(options.dataDir);
  let disposed = false, sending = false, creating = false;
  const creationDrafts = { worker: { title: '', goal: '', cwd: '' }, user: { title: '', goal: '', cwd: '' } };
  let finish!: () => void;
  const closed = new Promise<void>(resolve => { finish = resolve; });
  const render = () => { if (!disposed) view.update(state); };
  const message = (text: string) => { state.notice = text; render(); };
  const report = (error: unknown) => {
    const text = options.formatError?.(error) ?? (error instanceof Error ? error.message : String(error));
    message(text);
    if (text.includes('\n') || text.length > 120) view.show('操作未完成', text);
  };
  const connected = () => { if (!state.connected) throw new Error('后台尚未连接，输入已保留；连接恢复后再发送。'); };
  const invoke = (action: () => void | Promise<void>) => { void Promise.resolve().then(action).catch(report); };

  async function attention() {
    connected();
    const settings = await request<AttentionState>(options.dataDir, '/attention');
    const session = state.session;
    view.pick('普通 session · 低频选择性关注', () => [
      { value: 'global', label: settings.enabled ? '关闭全局低频检查' : '开启全局低频检查', description: '默认每天检查，未活动至少一天才提供线索；可保持沉默' },
      ...(session.role === 'user' ? [{ value: 'session', label: session.companionVisible === false ? '允许关注当前 session' : '不关注当前 session', description: '从主题线索与主 Agent 的会话读取工具中排除；不是文件隔离' }] : []),
    ], action => invoke(async () => {
      await request(options.dataDir, action === 'global' ? '/attention' : `/sessions/${session.id}/attention`,
        { enabled: action === 'global' ? !settings.enabled : session.companionVisible === false });
      message('关注设置已更新，自己的 Worker 仍正常回报。');
    }));
  }

  async function models(query: string) {
    connected();
    const id = state.selected, title = state.session.title;
    const catalog = await request<SessionModels>(options.dataDir, `/sessions/${encodeURIComponent(id)}/models`);
    if (disposed || state.selected !== id) return;
    if (!catalog.models.length) {
      view.show('暂无可用模型', 'Pi 没有找到具备凭据的模型。请先在 Miku 共享 Pi 目录完成服务商登录，或配置已有本机密钥；自定义接口使用 pi/models.json。配置方法见 README 的“配置模型”。/model 负责选择模型，不会把命令发给模型。');
      return;
    }
    view.models(`${title} · 选择模型`, catalog, model => invoke(async () => {
      connected();
      await request<SessionRecord>(options.dataDir, `/sessions/${encodeURIComponent(id)}/model`, { provider: model.provider, id: model.id });
      message(`「${title}」已选择 ${model.provider}/${model.id}，下一轮执行生效；其他会话不变。`);
    }), query);
  }

  async function resources(action?: 'install' | 'remove', source?: string) {
    connected();
    if (action) message('正在修改共享资源；可继续交流。安装状态不明确时先查看 /resources，不自动重试。');
    const info = await request<ResourceInfo>(options.dataDir, '/resources', action ? { action, source: action === 'install' && source ? installSource(source) : source } : undefined, action ? 300000 : 15000);
    if (disposed) return;
    if (action) { message('共享资源已更新，后续执行加载最新配置；/resources 查看。'); return; }
    view.show('Pi 共享资源', `目录：${info.directory}\n\nMCP 配置：${info.mcpConfig}\n\n${info.packages.map(item => `- ${item.source} · ${item.installed ? '已安装' : '路径不存在'}`).join('\n') || '暂无已登记的包。也可将 SKILL.md 放入 skills/名称/，将 Pi 扩展放入 extensions/。'}\n\n安装一份，所有会话按需加载；新一轮执行读取最新配置。请在使用相关扩展的工作结束后再移除它。`);
  }

  function select(id: string) {
    if (!state.snapshot.sessions.some(session => session.id === id)) throw new Error('session 不存在');
    state.drafts.set(state.selected, view.editor.getExpandedText());
    state.selected = id;
    presence.update(id);
    view.editor.setText(state.drafts.get(id) ?? '');
    view.editor.setAutocompleteProvider(new CombinedAutocompleteProvider(commands, state.session.cwd));
    state.notice = ''; render();
  }

  async function control(kind: 'stop' | 'resume', id: string) {
    connected();
    await request(options.dataDir, `/sessions/${encodeURIComponent(id)}/${kind}`, {});
    message(kind === 'stop' ? '已请求停止该会话，最终状态以后台记录为准。' : '已请求核对现状后继续。');
  }

  async function steer(id: string, mode: 'steer' | 'followUp' = 'followUp') {
    const text = await view.prompt(mode === 'followUp' ? '当前执行结束后处理的要求' : '追加要求或继续修改（所选 Worker）');
    if (!text || disposed) return;
    connected();
    const receipt = await request<MessageReceipt>(options.dataDir, '/messages', { sessionId: id, text, mode });
    message(receiptText(receipt));
  }

  function result(taskId: string) {
    const task = state.snapshot.tasks.find(task => task.id === taskId);
    if (!task) throw new Error('找不到任务');
    const run = state.latest(task.sessionId);
    view.show(task.title, `${runLabel(run)}\n\n${run?.result ?? state.preview(run?.id ?? '')?.text ?? '暂无返回内容'}${run?.error ? `\n\n${run.error}` : ''}${run?.deliveryError ? `\n\n文件版本未保存：${run.deliveryError}` : ''}${run?.revisionId ? '\n\n文件版本已保存，可用 /deliveries 查看历史版本。' : ''}`);
  }

  function taskActions(taskId: string) {
    const task = state.snapshot.tasks.find(task => task.id === taskId)!;
    view.pick(task.title, () => {
      const run = state.latest(task.sessionId);
      return [
        { value: 'open', label: '进入工作会话', description: '查看记录并继续交流' },
        { value: 'message', label: '发送消息／继续修改', description: '忙时排队，空闲时直接执行' },
        { value: 'result', label: '查看当前返回', description: runLabel(run) },
        ...(run?.status === 'running' || run?.status === 'queued' ? [
          ...(run.status === 'running' ? [{ value: 'steer', label: '立即引导', description: '按回合边界插入当前执行' }] : []),
          { value: 'queue', label: '查看待发送消息', description: '选择一条引导或取消' },
          { value: 'stop', label: '停止这项工作', description: '不撤回已有文件修改' },
        ] : [{ value: 'resume', label: '核对现状后继续', description: '显式开始新一轮' }]),
      ];
    }, action => invoke(async () => {
      if (action === 'open') select(task.sessionId);
      else if (action === 'result') result(taskId);
      else if (action === 'message' || action === 'steer') await steer(task.sessionId, action === 'steer' ? 'steer' : 'followUp');
      else if (action === 'queue') queuedMessages(task.sessionId);
      else if (action === 'stop' || action === 'resume') await control(action, task.sessionId);
    }));
  }

  function queuedMessages(sessionId = state.selected) {
    if (!state.queued(sessionId).length) { message('此会话没有待发送消息。'); return; }
    view.pick('待发送消息', () => state.queued(sessionId).map((run, index) => ({ value: run.id,
      label: `${index + 1}. ${run.input.replace(/\s+/g, ' ')}`, description: '等待会话与执行空位，可引导当前执行或取消' })), runId => {
      const run = state.snapshot.runs.find(item => item.id === runId);
      if (!run) return;
      view.pick(run.input, () => [
        { value: 'steer', label: '立即引导', description: '交给当前执行；若尚未开始，仍需等待执行空位' },
        { value: 'cancel', label: '取消这条消息', description: '保留记录，不停止正在执行的工作' },
      ], action => invoke(async () => {
        connected();
        if (action === 'steer') {
          const receipt = await request<MessageReceipt>(options.dataDir, '/messages', { sessionId, queuedRunId: runId, mode: 'steer' });
          message(receiptText(receipt));
        } else {
          await request(options.dataDir, `/sessions/${sessionId}/queue/${runId}/cancel`, {});
          message('已取消这条待发送消息。');
        }
      }));
    });
  }

  function tasks() {
    view.pick('后台 Workers', () => [
      { value: '+', label: '+ 新建 Worker', description: '填写目标与工作目录' },
      ...state.tasks.map(task => ({ value: task.id, label: task.title, description: runLabel(state.latest(task.sessionId)) })),
    ], value => { if (value === '+') invoke(() => create('worker')); else taskActions(value); });
  }

  function sessions() {
    view.pick('会话', () => [
      { value: '+', label: '+ 新建普通工作 session', description: '无主身份与全局长期记忆' },
      ...state.snapshot.sessions.map(session => ({ value: session.id, label: `${session.id === state.selected ? '● ' : ''}${session.title}`,
        description: `${session.role === 'companion' ? '主 Agent' : session.role === 'worker' ? 'Worker' : '工作 session'} · ${runLabel(state.latest(session.id))}` })),
    ], value => { if (value === '+') invoke(() => create('user')); else select(value); });
  }

  async function fileAction(path: string, input: Record<string, unknown>, notice: string) {
    connected(); message('正在处理文件，请等待后台确认。');
    await request(options.dataDir, path, input);
    message(notice);
  }
  function revisions(files: WorkspaceState, id: string) {
    const workspace = files.workspaces.find(item => item.id === id)!;
    view.pick(`${workspace.title} · 文件版本`, () => [
      { value: 'info', label: '查看副本与原项目路径', description: `${workspace.status} · 可在副本目录体验成果` },
      { value: 'continue', label: '继续修改', description: '进入已有会话，保留普通 Pi 工作记录' },
      { value: 'share', label: '在同一副本新开会话', description: '共享文件，保持会话记录独立；不再独占目录' },
      ...files.operations.filter(item => item.workspaceId === id && ['pending', 'needs-attention'].includes(item.status)).map(item => ({ value: `recover:${item.id}`, label: '核对中断的文件操作', description: item.error ?? item.status })),
      ...(files.workspaces.find(item => item.id === id)?.lastOperationId ? [{ value: 'undo', label: '撤回最近一次文件操作', description: '保留后续修改；冲突时停止。撤回一次撤回即重做' }] : []),
      ...files.revisions.filter(item => item.workspaceId === id).reverse().map(item => ({ value: item.id, label: `${item.createdAt.slice(0, 19).replace('T', ' ')} · ${item.changedFiles} 个文件`, description: item.id === files.workspaces.find(value => value.id === id)?.appliedRevisionId ? '当前已应用版本' : '候选版本 · 未验收' })),
    ], value => invoke(async () => {
      if (value === 'info') view.show(workspace.title, `原项目：${workspace.source}\n\n工作副本：${workspace.cwd}\n\n类型：${workspace.kind} · 状态：${workspace.status}\n\n${workspace.error ?? ''}\n\n副本不包含依赖缓存、构建产物与常见密钥文件；Git 项目也排除被忽略的未跟踪文件。文件版本不包含外部服务的操作。`);
      else if (value === 'continue') {
        const session = state.snapshot.sessions.findLast(item => item.workspaceId === id);
        if (session) select(session.id); else await create('user', workspace.title, id);
      } else if (value === 'share') await create('user', undefined, id);
      else if (value === 'undo') {
        const operation = files.workspaces.find(item => item.id === id)!.lastOperationId!;
        await fileAction(`/operations/${operation}/undo`, {}, '文件操作已撤回，会话记录保留。');
      } else if (value.startsWith('recover:')) {
        const operation = value.slice(8);
        view.pick('核对中断操作', () => [
          { value: 'finish', label: '完成本次文件操作', description: '仅补齐仍为操作前状态的文件；外部修改冲突时停止' },
          { value: 'rollback', label: '回退本次文件操作', description: '恢复操作前文件；不会重放 Agent 任务' },
        ], action => invoke(() => fileAction(`/operations/${operation}/recover`, { action }, '文件操作已核对完成。')));
      } else revisionActions(files, value);
    }));
  }
  function revisionActions(files: WorkspaceState, id: string) {
    const revision = files.revisions.find(item => item.id === id)!;
    view.pick(`文件版本 · ${revision.changedFiles} 个文件`, () => [
      { value: 'diff', label: '查看文件变化', description: '相对创建副本时的原项目；应用时另行核对当前状态' },
      { value: 'apply', label: '应用到原项目', description: '检查冲突后写入；不表示已经验证或部署' },
    ], action => invoke(async () => {
      if (action === 'apply') await fileAction(`/revisions/${id}/apply`, {}, '文件版本已应用，可在 /deliveries 撤回本次历史操作。');
      else {
        const diff = await request<RevisionDiff>(options.dataDir, `/revisions/${id}/diff`);
        const content = diff.files.map(file => `### ${file.path} · ${file.kind}\n\n${file.binary ? '二进制或大文本文件；请在副本目录检查。' : `原内容：\n\n~~~~\n${file.before ?? ''}\n~~~~\n\n候选内容：\n\n~~~~\n${file.after ?? ''}\n~~~~`}${file.truncated ? '\n\n显示已截断；保存的文件版本完整。' : ''}`).join('\n\n');
        view.show('文件变化（非验收结果）', content || '没有受管文件变化。');
      }
    }));
  }
  async function deliveries() {
    connected();
    const files = await request<WorkspaceState>(options.dataDir, '/deliveries');
    if (disposed) return;
    view.pick('历史副本资料', () => files.workspaces.length ? [...files.workspaces].reverse().map(item => ({ value: item.id, label: item.title,
      description: `${item.status} · ${files.revisions.filter(value => value.workspaceId === item.id).length} 个版本${item.appliedRevisionId ? ' · 有已应用版本' : ''}` }))
      : [{ value: '', label: '暂无历史副本', description: '新任务直接修改项目文件，结果请按 F5 查看' }], id => { if (id) revisions(files, id); });
  }

  async function create(role: 'worker' | 'user', initialTitle?: string, workspaceId?: string) {
    if (creating) return;
    creating = true;
    try {
      const draft = creationDrafts[role];
      const title = initialTitle || await view.prompt(role === 'worker' ? 'Worker 名称' : '工作 session 名称', draft.title, text => { draft.title = text; });
      if (!title || disposed) return;
      draft.title = title;
      const goal = role === 'worker' ? await view.prompt('工作目标与必要背景（支持多行，不限制交接格式）', draft.goal, text => { draft.goal = text; }) : undefined;
      if (role === 'worker' && !goal || disposed) return;
      draft.goal = goal ?? '';
      const input = workspaceId ? undefined : await view.prompt('实际工作目录（直接修改文件，必填）', draft.cwd, text => { draft.cwd = text; });
      if ((!workspaceId && !input?.trim()) || disposed) return;
      const cwd = input ? resolve(input) : undefined;
      if (cwd) draft.cwd = cwd;
      connected();
      if (role === 'worker') {
        await request<TaskRecord>(options.dataDir, '/tasks', { title, goal, cwd, workspaceId });
        message(`Worker「${title}」已创建，可在 F2 列表中查看。`);
      } else {
        const session = await request<SessionRecord>(options.dataDir, '/sessions', { title, cwd, workspaceId });
        // HTTP acknowledgement may precede SSE delivery; this is the same server record.
        if (!state.snapshot.sessions.some(item => item.id === session.id)) state.snapshot.sessions.push(session);
        select(session.id);
      }
      creationDrafts[role] = { title: '', goal: '', cwd: '' };
    } finally { creating = false; }
  }

  async function submit(value: string) {
    if (!value.trim() || disposed) return;
    const id = state.selected;
    view.editor.addToHistory(value);
    if (sending) { state.drafts.set(id, value); view.editor.setText(value); message('上一条请求尚在确认，请稍候。'); return; }
    sending = true;
    try {
      const match = value.match(/^(\/\S+)(?:\s+([\s\S]*))?$/);
      const command = match?.[1], arg = match?.[2]?.trim() ?? '';
      if (command === '/quit') { void close(); return; }
      else if (command === '/help') view.show('使用说明', help);
      else if (command === '/tasks') tasks();
      else if (command === '/sessions') sessions();
      else if (command === '/deliveries') await deliveries();
      else if (command === '/checkpoint') await fileAction(`/sessions/${id}/checkpoint`, {}, '历史副本已保存，可用 /deliveries 查看。');
      else if (command === '/main') select(state.snapshot.companionId);
      else if (command === '/use') select(arg);
      else if (command === '/new') await create('user', arg);
      else if (command === '/worker') await create('worker', arg);
      else if (command === '/stop' || command === '/resume') await control(command.slice(1) as 'stop' | 'resume', arg || id);
      else if (command === '/result') result(arg);
      else if (command === '/queue' && !arg) queuedMessages();
      else if (command === '/resources') await resources();
      else if (command === '/model') await models(arg);
      else if (command === '/schedules') { connected(); await showSchedules(options.dataDir, view, select, report, message); }
      else if (command === '/attention') await attention();
      else if (command === '/install' || command === '/uninstall') invoke(() => resources(command === '/install' ? 'install' : 'remove', arg));
      else {
        connected();
        const text = command === '/steer' || command === '/queue' ? arg : value;
        const mode = command === '/steer' ? 'steer' : 'followUp';
        message('正在发送，请等待后台确认；期间可继续编辑下一条输入。');
        const receipt = await request<MessageReceipt>(options.dataDir, '/messages', { sessionId: id, text, mode });
        message(receiptText(receipt));
      }
    } catch (error) {
      // Do not retry mutations: a lost acknowledgement can hide an accepted request.
      if (state.selected === id && !view.editor.getText()) view.editor.setText(value);
      else if (state.selected !== id && !state.drafts.get(id)) state.drafts.set(id, value);
      report(error);
    } finally { sending = false; render(); }
  }

  view.editor.onSubmit = value => { void submit(value); };
  view.editor.onChange = () => { state.drafts.set(state.selected, view.editor.getExpandedText()); };
  view.editor.setAutocompleteProvider(new CombinedAutocompleteProvider(commands, state.session.cwd));
  view.tui.addInputListener(data => {
    if (matchesKey(data, 'ctrl+c')) {
      if (view.hasModal) view.closeModal();
      else if (view.editor.getText()) { view.editor.setText(''); message('已清空输入；再次 Ctrl+C 离开前台。'); }
      else void close();
    } else if (matchesKey(data, 'f1')) view.show('使用说明', help);
    else if (matchesKey(data, 'f2')) tasks();
    else if (matchesKey(data, 'f3')) sessions();
    else if (matchesKey(data, 'f4')) { view.closeModal(); select(state.snapshot.companionId); }
    else if (matchesKey(data, 'f5')) view.pick('任务结果', () => state.tasks.map(task => ({ value: task.id, label: task.title, description: runLabel(state.latest(task.sessionId)) })), result);
    else if (matchesKey(data, 'f6')) queuedMessages();
    else return undefined;
    view.tui.requestRender(); return { consume: true };
  });

  const stream = events(options.dataDir, event => {
    if (disposed) return;
    const previous = state.selected;
    state.receive(event);
    if (previous !== state.selected) {
      presence.update(state.selected);
      state.drafts.set(previous, view.editor.getExpandedText());
      view.editor.setText(state.drafts.get(state.selected) ?? '');
      view.editor.setAutocompleteProvider(new CombinedAutocompleteProvider(commands, state.session.cwd));
    }
    render();
  }, abort.signal, value => { state.connected = value; if (value) presence.update(state.selected); render(); });

  async function close(): Promise<void> {
    if (disposed) return closed;
    disposed = true;
    abort.abort(); view.closeModal();
    const released = presence.close();
    // Drain late key releases before returning terminal ownership to the shell.
    await view.tui.terminal.drainInput();
    view.tui.stop();
    process.off('SIGINT', onSignal); process.off('SIGTERM', onSignal);
    await stream; await released; finish();
  }
  const onSignal = () => { void close(); };
  process.on('SIGINT', onSignal); process.on('SIGTERM', onSignal);
  render();
  try { view.tui.start(); } catch (error) { await close(); throw error; }
  return { closed, close, state, view };
}
