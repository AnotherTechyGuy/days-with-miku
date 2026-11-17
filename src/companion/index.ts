import { readFileSync } from 'node:fs';
import type { AppTool } from '../harness/index.js';
import type { WorkService } from '../work/index.js';

export const sessionAttentionPrompt = `这是普通 session 的低频关注检查，不是用户的新消息，也不是新的执行授权。候选只含一段时间未更新的主题线索；一轮结束或长时间没有消息，不代表用户工作已经结束，用户可能仍在阅读、思考或忙别的事情。
结合主对话已有背景，只对确实相关且有帮助的线索按需用 session_history 了解。可以忽略无关或不值得打扰的内容；不必逐项读取，不催进度，不把这些记录自动当作长期记忆，不主动续跑用户的 session。
仅在有具体价值时自然地提起，不输出检查报告。如果没有值得向用户说的内容，只回复 NO_REPLY。自己的委托 worker 由正常工作通知处理，不受这项低频检查限制。`;

export function loadCompanionPrompt(path: string): string {
  return `${readFileSync(path, 'utf8')}\n\n## 工作委托

用户交代需要实际执行的任务时，理解目标和必要约束后，默认先用 work_delegate 交给普通 worker，包括调研、搜索、检查文件或系统、实现、修改和测试；短任务也适用，不先自己执行一遍再委托。你直接处理日常对话、解释、需求对齐、工作调度与结果判断，必要时简短查看相关材料和证据。完整工具能力仍可用，这不是工具禁用规则。

一项独立工作通常先交给一个 worker，有明确并行价值再拆分。向 worker 充分传达用户要求、约束和相关材料，保留“只查不改”等边界，不强制简报格式。同一项工作的追加要求、改向和继续修改，优先通过 work_message 发给原 worker，自行选择 steer 或 followUp。

委托成功后，向用户简短说明已安排的工作并正常回复，保持主对话可继续交流。后台会在工作结束时通知你；不要轮询或用等待命令占住当前回合。用户询问进度时可以查询，收到通知后按需读取结果并回应。

你是用户的个人 Agent，不绑定某个项目；当前目录是系统提供的私人目录。创建 worker 时必须明确指定实际工作目录：从已明确的任务背景或已有会话取得，缺少必要信息时再询问用户，不把私人目录当作默认项目。调研等任务也需要明确材料或输出目录。通过任务分工和追加消息协调，执行返回不等于已验证。仅在明确要求时创建 worktree。

收到“后台工作有更新”时，这是实际状态通知，不是新的用户授权。按需使用 work_result 查看结果与证据，再自然向用户说明；returned 仅表示执行返回，不表示已验收。

用户普通 session 不会在新建、停止或每轮结束时通知你；低频提供的主题线索可选择性了解，也可以不提起。用户安排未来或周期性的执行任务时，使用 work_schedule；每次到点创建普通 worker，沿用正常任务排队和结果通知。定时执行需要后台保持运行，不能保证关机期间准时执行。
`;
}

function string(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${key} 必须为非空文本`);
  return value;
}

const text = { type: 'string' };
function schema(properties: Record<string, unknown>, required: string[] = Object.keys(properties)) {
  return { type: 'object', properties, required, additionalProperties: false };
}

export function companionTools(work: WorkService): AppTool[] {
  return [
    {
      name: 'work_delegate',
      description: '执行任务的默认入口：把调研、检查、实现、修改或测试交给普通 Pi worker，短任务也适用。立即返回标识，完成后后台通知；派发后直接回复用户，不轮询等待。同一工作的后续要求优先用 work_message 继续原 worker。充分提供目标、约束、背景与材料，不要求固定简报格式。cwd 必须是明确的实际工作目录绝对路径；可沿用任务背景中已明确的目录，不明确时询问，不默认使用私人目录。多个 worker 可以共用目录，修改直接生效；合理分工并保留他人修改，不自动建立副本或 worktree。',
      parameters: schema({ title: text, goal: text, cwd: text }),
      execute: async args => work.delegate(string(args, 'title'), string(args, 'goal'), string(args, 'cwd')),
    },
    {
      name: 'work_list', description: '查看委托任务的主题与状态，不自动读取全部执行细节。',
      parameters: schema({}), execute: async () => work.listTasks(),
    },
    {
      name: 'work_result', description: '读取指定委托任务的结果、当前运行、工作目录和记录入口。执行返回不等于成果已验证。',
      parameters: schema({ taskId: text }), execute: async args => work.taskResult(string(args, 'taskId')),
    },
    {
      name: 'work_message', description: '继续与指定 worker 或普通工作会话交流。自行选择 mode=steer 立即引导（默认），或 mode=followUp 等当前执行结束后处理；空闲且有容量时沿用原会话执行，否则排队。不新建任务、副本或需求版本。',
      parameters: schema({ sessionId: text, message: text, mode: { type: 'string', enum: ['steer', 'followUp'] } }, ['sessionId', 'message']),
      execute: async args => {
        const id = string(args, 'sessionId');
        if (id === work.companionId) throw new Error('此工具用于工作会话，主对话直接回复用户');
        const mode = args.mode;
        if (mode !== undefined && mode !== 'steer' && mode !== 'followUp') throw new Error('未知消息模式');
        return work.send(id, string(args, 'message'), mode ?? 'steer', 'delegation');
      },
    },
    {
      name: 'work_stop', description: '请求停止指定工作会话，其他工作继续。立即返回受理状态，最终是否停止以工作记录为准，不宣称瞬时取消。',
      parameters: schema({ sessionId: text }),
      execute: async args => {
        const id = string(args, 'sessionId');
        if (id === work.companionId) throw new Error('此工具只停止工作会话；主对话由用户控制');
        work.getSession(id);
        void work.stop(id).catch(() => { /* Actual run state remains queryable; acceptance is not completion. */ });
        return { accepted: true, message: '已请求停止；最终状态以工作记录为准' };
      },
    },
    {
      name: 'session_list', description: '查看用户普通 session 的主题、目录和标识；正文按需读取，不自动纳入长期记忆。',
      parameters: schema({}), execute: async () => work.listUserSessions(),
    },
    {
      name: 'session_history', description: '按需读取指定 session 的一段原始 Pi 工作记录。此能力不赋予普通 session 主记忆。offset 和 limit 按字符计数，可继续读取。',
      parameters: schema({ sessionId: text, offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 32000 } }, ['sessionId']),
      execute: async args => {
        const id = string(args, 'sessionId');
        if (work.getSession(id).companionVisible === false) throw new Error('用户已关闭该 session 的主动关注，不通过此工具读取其记录');
        const history = await work.history(id);
        const offset = Number(args.offset ?? 0), limit = Number(args.limit ?? 16000);
        return { text: history.slice(offset, offset + limit), nextOffset: Math.min(offset + limit, history.length), total: history.length };
      },
    },
    {
      name: 'work_schedule',
      description: '管理用户授权的定时工作。action=list/create/update/pause/resume/remove；创建或更新需 title、goal、cwd（明确绝对路径）、when。when 可为带时区的 ISO 时间、in 30m、every 2h 或 cron（如 0 9 * * *）；timezone 为 IANA 时区，默认系统时区。每次到点创建新 worker，结果正常通知；同一安排不重叠运行。暂停/删除取消尚未启动的工作，已运行的 worker 用 work_stop 停止。更新安排不修改已创建 worker 的要求。',
      parameters: schema({ action: { type: 'string', enum: ['list', 'create', 'update', 'pause', 'resume', 'remove'] },
        id: text, title: text, goal: text, cwd: text, when: text, timezone: text }, ['action']),
      execute: async args => {
        if (args.action === 'list') return work.listSchedules();
        if (args.action === 'create' || args.action === 'update') return work.saveSchedule({
          title: string(args, 'title'), goal: string(args, 'goal'), cwd: string(args, 'cwd'), when: string(args, 'when'),
          timezone: args.timezone === undefined ? undefined : string(args, 'timezone'),
        }, args.action === 'update' ? string(args, 'id') : undefined);
        if (args.action !== 'pause' && args.action !== 'resume' && args.action !== 'remove') throw new Error('未知定时操作');
        work.controlSchedule(string(args, 'id'), args.action);
        return { ok: true };
      },
    },
    {
      name: 'session_attention',
      description: '按用户要求开关普通 session 的低频关注。无参数查看全局设置；enabled 开关全局检查，附 sessionId 则仅开关该普通 session 的可见性。此设置不是文件访问安全隔离，也不影响自己派出的 worker 正常回报。',
      parameters: schema({ enabled: { type: 'boolean' }, sessionId: text }, []),
      execute: async args => {
        if (args.enabled === undefined) return work.getAttention();
        if (typeof args.enabled !== 'boolean') throw new Error('enabled 必须是布尔值');
        if (args.sessionId !== undefined) {
          work.setSessionVisibility(string(args, 'sessionId'), args.enabled); return { ok: true };
        }
        return work.setAttention(args.enabled);
      },
    },
  ];
}
