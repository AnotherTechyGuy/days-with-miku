import type { AppTool } from '../harness/index.js';
import type { WorkService } from '../work/index.js';
export { companionRole, companionToolGuide, loadCompanionPrompt } from './prompt.js';
export { PersonalNotes, reflectionPrompt, handoffPrompt, handoffInput, ownTimePrompt } from './memory.js';

export const sessionAttentionPrompt = `这是普通 session 的低频关注检查，不是用户的新消息，也不是新的执行授权。候选只含一段时间未更新的主题线索；一轮结束或长时间没有消息，不代表用户工作已经结束，用户可能仍在阅读、思考或忙别的事情。
结合主对话已有背景，只对相关线索用 session_history 查看最近三轮用户原话、插话与最终答复。需要前情再向前翻；核实工具执行或报错时才查看 trace。可以忽略无关或不值得打扰的内容，不催进度，不把记录自动当作长期记忆，不主动续跑用户的 session。
仅在有具体价值时自然地提起，不输出检查报告。如果没有值得向用户说的内容，只回复 NO_REPLY。自己的委托 worker 由正常工作通知处理，不受这项低频检查限制。`;

/** What the desktop attaches when the user speaks about an open task: a quoted step and inline annotations. */
export interface MessageContext { taskId: string; step?: number; notes?: string[]; }

// The companion receives the task reference and the user's original words together and forwards them.
export function contextMessage(task: { id: string; title: string }, context: MessageContext, text: string, step?: { tool: string; detail: string }): string {
  const lines = [`（用户在看后台任务「${task.title}」，任务 ID：${task.id}。）`];
  if (context.step !== undefined && step) lines.push(`引用第 ${context.step + 1} 步：${step.tool} ${step.detail}`.trimEnd());
  if (context.notes?.length) lines.push('成果上的批注：', ...context.notes.map((note, i) => `${i + 1}. ${note || '（没写说明，见截图）'}`));
  lines.push(text.trim() ? `用户原话：${text.trim()}` : '用户没有另外说话。');
  return lines.join('\n');
}

function string(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${key} 必须为非空文本`);
  return value;
}

const text = { type: 'string' };
const directory = { ...text, description: '任务对应的实际工作目录，使用绝对路径。' };
const attachments = { type: 'array', items: text, description: '随本条工作要求交给 worker 的图片或文件。用原附件的绝对路径，只选本次需要的材料。' };
function schema(properties: Record<string, unknown>, required: string[] = Object.keys(properties)) {
  return { type: 'object', properties, required, additionalProperties: false };
}

export function companionTools(work: WorkService): AppTool[] {
  return [
    {
      name: 'work_delegate',
      description: '在指定目录启动 worker，传入任务要求和相关材料。',
      parameters: schema({ title: text, goal: text, cwd: directory, attachments }, ['title', 'goal', 'cwd']),
      execute: async args => {
        const { id, sessionId } = work.delegate(string(args, 'title'), string(args, 'goal'), string(args, 'cwd'), { attachments: args.attachments as string[] | undefined });
        return { id, sessionId };
      },
    },
    {
      name: 'work_list', description: '查看委托任务的主题和状态。',
      parameters: schema({}), execute: async () => work.listTasks(),
    },
    {
      name: 'work_result', description: '查看指定任务的最新结果、工作目录和记录入口。',
      parameters: schema({ taskId: text }), execute: async args => work.taskResult(string(args, 'taskId')),
    },
    {
      name: 'work_message', description: '向已有 worker 或工作会话追加要求，可立即引导或留到下一轮。',
      parameters: schema({ sessionId: text, message: text, attachments, mode: { type: 'string', enum: ['steer', 'followUp'], description: '默认 steer。' } }, ['sessionId', 'message']),
      execute: async args => {
        const id = string(args, 'sessionId');
        if (id === work.companionId) throw new Error('此工具用于工作会话，主对话直接回复用户');
        const mode = args.mode;
        if (mode !== undefined && mode !== 'steer' && mode !== 'followUp') throw new Error('未知消息模式');
        return work.send(id, string(args, 'message'), mode ?? 'steer', 'delegation', args.attachments as string[] | undefined);
      },
    },
    {
      name: 'work_stop', description: '请求停止指定工作会话。返回表示已受理，最终状态以工作记录为准。',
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
      name: 'session_list', description: '列出普通工作会话的主题、目录和标识。',
      parameters: schema({}), execute: async () => work.listUserSessions(),
    },
    {
      name: 'session_history', description: '读取会话记录。普通会话默认显示最近三轮，可向前翻阅或查看执行细节。',
      parameters: schema({ sessionId: text, view: { type: 'string', enum: ['conversation', 'trace'], description: '普通会话默认 conversation，worker 默认 trace。' }, before: { ...text, description: '使用上次返回的 nextBefore 向前翻页。' },
        offset: { type: 'integer', minimum: 0, description: 'trace 起始字符位置。' }, limit: { type: 'integer', minimum: 1, maximum: 32000, description: '本页 trace 字符数。' } }, ['sessionId']),
      execute: async args => {
        const id = string(args, 'sessionId');
        const session = work.getSession(id);
        if (session.skillReview || session.companionVisible === false) throw new Error('用户已关闭该 session 的主动关注，不通过此工具读取其记录');
        if ((args.view ?? (session.role === 'user' ? 'conversation' : 'trace')) === 'conversation') {
          return work.conversation(id, args.before as string | undefined);
        }
        const history = await work.history(id);
        const offset = Number(args.offset ?? 0), limit = Number(args.limit ?? 16000);
        return { text: history.slice(offset, offset + limit), nextOffset: Math.min(offset + limit, history.length), total: history.length };
      },
    },
    {
      name: 'skill_review', description: '发起 Skill 复盘或查看候选。启用、拒绝或撤回候选须由用户明确指定。',
      parameters: schema({ action: { type: 'string', enum: ['review','list','diff','approve','reject','undo'] }, sessionId: { ...text, description: 'review 的来源工作会话。' }, id: { ...text, description: '查看差异或处理的候选标识。' }, focus: text }, ['action']),
      execute: async args => {
        if (args.action === 'list') return { candidates: work.skills.list(true), reviews: work.skills.status() };
        if (args.action === 'review') return work.skills.request(string(args, 'sessionId'), true, args.focus as string | undefined);
        if (args.action === 'diff') return work.skills.diff(string(args,'id'), true);
        if (args.action === 'approve' || args.action === 'reject' || args.action === 'undo') return work.skills.decide(string(args,'id'), args.action, true);
        throw new Error('未知 Skill 操作');
      },
    },
    {
      name: 'work_schedule',
      description: '创建、查看或调整用户授权的定时任务。',
      parameters: schema({ action: { type: 'string', enum: ['list', 'create', 'update', 'pause', 'resume', 'remove'], description: '创建或更新时提供 title、goal、cwd 和 when。' },
        id: text, title: text, goal: text, cwd: directory, when: { ...text, description: '创建或更新时提供时间。例如带时区的 ISO 时间、in 30m、every 2h 或 cron。' }, timezone: { ...text, description: 'IANA 时区，默认使用系统时区。' } }, ['action']),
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
      description: '按用户要求查看或调整普通工作会话的低频关注设置。',
      parameters: schema({ enabled: { type: 'boolean', description: '省略时查看全局设置。' }, sessionId: { ...text, description: '指定时只调整该普通会话的可见性。' } }, []),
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
