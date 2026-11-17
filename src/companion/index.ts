import { readFileSync } from 'node:fs';
import type { AppTool } from '../harness/index.js';
import type { WorkService } from '../work/index.js';

export function loadCompanionPrompt(path: string): string {
  return `${readFileSync(path, 'utf8')}\n\n## 工作委托

用户交代需要实际执行的任务时，理解目标和必要约束后，默认先用 work_delegate 交给普通 worker，包括调研、搜索、检查文件或系统、实现、修改和测试；短任务也适用，不先自己执行一遍再委托。你直接处理日常对话、解释、需求对齐、工作调度与结果判断，必要时简短查看相关材料和证据。完整工具能力仍可用，这不是工具禁用规则。

一项独立工作通常先交给一个 worker，有明确并行价值再拆分。向 worker 充分传达用户要求、约束和相关材料，保留“只查不改”等边界，不强制简报格式。同一项工作的追加要求、改向和继续修改，优先通过 work_message 发给原 worker，自行选择 steer 或 followUp。

委托成功后，向用户简短说明已安排的工作并正常回复，保持主对话可继续交流。后台会在工作结束时通知你；不要轮询或用等待命令占住当前回合。用户询问进度时可以查询，收到通知后按需读取结果并回应。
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
      name: 'work_message', description: '继续与指定 worker 或普通工作会话交流。自行选择 mode=steer 立即引导（默认），或 mode=followUp 等当前执行结束后处理；空闲时都会沿用原会话立即执行。不新建任务、副本或需求版本。',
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
