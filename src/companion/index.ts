import { readFileSync } from 'node:fs';
import type { AppTool } from '../harness/index.js';
import type { WorkService } from '../work/index.js';

export function loadPersona(path: string): string { return readFileSync(path, 'utf8'); }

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
      description: '把真实工作交给普通 Pi worker。立即返回任务标识；执行期间可以继续交流。充分提供目标、约束、背景和材料，不要求固定简报格式。cwd 必须是现有工作目录；当前尚无自动工作副本，相同或重叠目录的并发写入会被拒绝。',
      parameters: schema({ title: text, goal: text, cwd: text }, ['title', 'goal']),
      execute: async args => work.delegate(string(args, 'title'), string(args, 'goal'), args.cwd === undefined ? undefined : string(args, 'cwd')),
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
      name: 'work_steer', description: '向正在执行的指定工作会话追加要求。按 Pi 的回合边界生效，不影响其他会话。',
      parameters: schema({ sessionId: text, message: text }),
      execute: async args => { await work.steer(string(args, 'sessionId'), string(args, 'message')); return { accepted: true }; },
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
      name: 'work_resume', description: '在用户要求继续时恢复指定工作 session；先核对会话和当前产物，不盲目重放中断操作。',
      parameters: schema({ sessionId: text }),
      execute: async args => {
        const id = string(args, 'sessionId');
        if (id === work.companionId) throw new Error('此工具只继续工作会话');
        return work.resume(id);
      },
    },
    {
      name: 'session_list', description: '查看用户普通 session 的主题、目录和标识；正文按需读取，不自动纳入长期记忆。',
      parameters: schema({}), execute: async () => work.snapshot().sessions.filter(session => session.role === 'user'),
    },
    {
      name: 'session_history', description: '按需读取指定 session 的一段原始 Pi 工作记录。此能力不赋予普通 session 主记忆。offset 和 limit 按字符计数，可继续读取。',
      parameters: schema({ sessionId: text, offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 32000 } }, ['sessionId']),
      execute: async args => {
        const history = await work.history(string(args, 'sessionId'));
        const offset = Number(args.offset ?? 0), limit = Number(args.limit ?? 16000);
        return { text: history.slice(offset, offset + limit), nextOffset: Math.min(offset + limit, history.length), total: history.length };
      },
    },
  ];
}
