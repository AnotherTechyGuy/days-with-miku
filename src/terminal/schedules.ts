import { resolve } from 'node:path';
import { request } from '../client.js';
import type { ScheduleRecord, TaskRecord } from '../protocol.js';
import type { TerminalView } from './view.js';

// Presentation only: time parsing, persistence and execution stay in work.
export async function showSchedules(dataDir: string, view: TerminalView, select: (id: string) => void,
  report: (error: unknown) => void, message: (text: string) => void): Promise<void> {
  const jobs = await request<ScheduleRecord[]>(dataDir, '/schedules');
  const invoke = (action: () => Promise<void>) => { void action().catch(report); };
  const refresh = () => showSchedules(dataDir, view, select, report, message);
  async function edit(job?: ScheduleRecord) {
    const title = await view.prompt('定时工作名称', job?.title);
    if (!title) return;
    const goal = await view.prompt('每次执行的目标与必要背景', job?.goal);
    if (!goal) return;
    const cwd = await view.prompt('实际工作目录（必填）', job?.cwd);
    if (!cwd?.trim()) return;
    const when = await view.prompt('时间：in 30m / every 2h / 0 9 * * * / 带时区 ISO 时间', job?.when);
    if (!when) return;
    const timezone = await view.prompt('时区（例如 Asia/Shanghai）', job?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
    if (!timezone) return;
    await request(dataDir, job ? `/schedules/${job.id}` : '/schedules', { title, goal, cwd: resolve(cwd), when, timezone });
    message('定时安排已保存；到点创建 Worker，后台需保持运行。');
    await refresh();
  }
  view.pick('定时工作 · 后台运行时生效', () => [
    { value: '+', label: '+ 新建定时工作', description: '一次性、固定间隔或 cron' },
    ...jobs.map(job => ({ value: job.id, label: job.title,
      description: `${job.enabled ? `下次 ${new Date(job.nextRunAt!).toLocaleString()}` : '已暂停／到期'} · ${job.when} · ${job.timezone}${job.lastError ? ` · ${job.lastError}` : ''}` })),
  ], id => {
    if (id === '+') { invoke(() => edit()); return; }
    const job = jobs.find(item => item.id === id)!;
    view.pick(job.title, () => [
      { value: 'details', label: '查看要求与目录', description: '更新不改变已经创建的 Worker' },
      { value: 'edit', label: '修改安排', description: job.enabled ? '保存后继续启用' : '保存后仍暂停，可手动恢复' },
      { value: job.enabled ? 'pause' : 'resume', label: job.enabled ? '暂停安排' : '恢复安排', description: '暂停会取消尚未启动的工作；运行中的 Worker 单独停止' },
      ...(job.lastTaskId ? [{ value: 'open', label: '进入最近一次 Worker', description: '查看结果，或在同一会话继续修改' }] : []),
      { value: 'remove', label: '删除安排', description: '取消尚未启动的工作，保留已有工作记录' },
    ], action => invoke(async () => {
      if (action === 'details') { view.show(job.title, `${job.goal}\n\n目录：${job.cwd}\n\n时间：${job.when} · ${job.timezone}`); return; }
      if (action === 'edit') { await edit(job); return; }
      if (action === 'open') {
        const { task } = await request<{ task: TaskRecord }>(dataDir, `/tasks/${job.lastTaskId}`);
        select(task.sessionId); return;
      }
      await request(dataDir, `/schedules/${job.id}/${action}`, {});
      await refresh();
    }));
  });
}
