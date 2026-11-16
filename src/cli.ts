import { spawn } from 'node:child_process';
import { closeSync, existsSync, openSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface, clearLine, cursorTo } from 'node:readline';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { loadConfig, readApiKey, redactError } from './config.js';
import { events, request } from './client.js';
import type { RunRecord, WorkSnapshot } from './work/index.js';

const config = loadConfig();
const [command = 'help', ...args] = process.argv.slice(2);
type Snapshot = WorkSnapshot & { companionId: string };

async function start(): Promise<void> {
  try { await request(config.dataDir, '/health'); console.log('后台已在运行。'); return; } catch { /* Try starting. */ }
  const log = resolve(config.dataDir, 'server.log');
  const fd = openSync(log, 'a');
  const child = spawn(process.execPath, [fileURLToPath(new URL('./server.js', import.meta.url))], {
    detached: true, windowsHide: true, stdio: ['ignore', fd, fd],
    env: { ...process.env, MIKU_HOME: config.dataDir },
  });
  closeSync(fd);
  let error: Error | undefined;
  child.once('error', value => { error = value; });
  child.unref();
  for (let i = 0; i < 100; i++) {
    if (error) throw error;
    await setTimeout(100);
    try { await request(config.dataDir, '/health'); console.log('后台已启动。运行 npm run cli -- chat 开始交流；退出聊天不会停止后台。'); return; } catch { /* Wait for readiness. */ }
  }
  throw new Error(`后台未就绪，请检查 ${log}`);
}

async function chat(id?: string): Promise<void> {
  const snapshot = await request<Snapshot>(config.dataDir, '/snapshot');
  let selected = id ?? snapshot.companionId;
  if (!snapshot.sessions.some(session => session.id === selected)) throw new Error('session 不存在');
  const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: '> ' });
  const abort = new AbortController();
  const seen = new Set<string>();
  const print = (value: string) => {
    if (process.stdout.isTTY) { clearLine(process.stdout, 0); cursorTo(process.stdout, 0); }
    console.log(value);
    rl.prompt(true);
  };
  const stream = events(config.dataDir, event => {
    if (event.type !== 'run' || typeof event.runId !== 'string') return;
    const runId = event.runId;
    void request<RunRecord>(config.dataDir, `/runs/${runId}`).then(run => {
      if (run.status === 'running' || seen.has(run.id)) return;
      seen.add(run.id);
      if (run.sessionId === selected) print(`\n${run.result ?? ''}${run.error ? `\n${run.error}` : ''}\n[${run.status}]`);
      else print(`\n[其他会话 ${run.sessionId}：${run.status}]`);
    }).catch(() => {});
  }, abort.signal);
  console.log('已连接。/help 查看命令，/quit 仅离开前台。回复在回合结束时显示。');
  rl.prompt();
  try {
    for await (const line of rl) {
      const value = line.trim();
      try {
        if (value === '/quit') break;
        if (value === '/help') console.log('/sessions  /tasks  /new 名称  /use ID  /main  /stop [ID]  /steer 新要求  /resume [ID]  /result 任务ID  /quit');
        else if (value === '/sessions' || value === '/tasks') {
          const state = await request<Snapshot>(config.dataDir, '/snapshot');
          console.log(JSON.stringify(value === '/sessions' ? state.sessions : state.tasks.map(task => ({ ...task, status: state.runs.find(run => run.id === task.runId)?.status })), null, 2));
        } else if (value.startsWith('/new ')) {
          const session = await request<{ id: string }>(config.dataDir, '/sessions', { title: value.slice(5), cwd: config.workspace });
          selected = session.id; console.log(`已进入 ${selected}`);
        } else if (value.startsWith('/use ')) {
          const target = value.slice(5).trim();
          const state = await request<Snapshot>(config.dataDir, '/snapshot');
          if (!state.sessions.some(session => session.id === target)) throw new Error('session 不存在');
          selected = target; console.log(`已进入 ${selected}`);
        } else if (value === '/main') selected = snapshot.companionId;
        else if (value === '/stop' || value.startsWith('/stop ')) console.log(await request(config.dataDir, `/sessions/${value.slice(5).trim() || selected}/stop`, {}));
        else if (value.startsWith('/steer ')) console.log(await request(config.dataDir, '/messages', { sessionId: selected, text: value.slice(7), mode: 'steer' }));
        else if (value === '/resume' || value.startsWith('/resume ')) console.log(await request(config.dataDir, `/sessions/${value.slice(7).trim() || selected}/resume`, {}));
        else if (value.startsWith('/result ')) console.log(JSON.stringify(await request(config.dataDir, `/tasks/${value.slice(8).trim()}`), null, 2));
        else if (value.startsWith('/')) throw new Error('未知命令；/help 查看可用命令');
        else if (value) {
          const run = await request<RunRecord>(config.dataDir, '/messages', { sessionId: selected, text: value });
          console.log(`[已接收 ${run.id}]`);
        }
      } catch (error) { console.error(redactError(error, config)); }
      rl.prompt();
    }
  } finally { rl.close(); abort.abort(); await stream; }
}

try {
  switch (command) {
    case 'init': {
      const path = resolve(config.dataDir, 'config.json');
      if (existsSync(path)) { console.log(`配置已存在：${path}`); break; }
      writeFileSync(path, JSON.stringify({ workspace: config.workspace, maxWorkers: 4, model: { provider: '', model: '', apiKeyEnv: 'MIKU_API_KEY', apiKeyFile: 'api-key' } }, null, 2), { flag: 'wx', mode: 0o600 });
      console.log(`已创建 ${path}。填写模型；密钥存入 MIKU_API_KEY 或同目录 api-key 文件，勿提交 Git。`); break;
    }
    case 'doctor':
      console.log(JSON.stringify({ node: process.version, dataDir: config.dataDir, workspace: config.workspace, personaExists: existsSync(config.personaPath), provider: config.model.provider || '(未配置)', model: config.model.model || '(未配置)', projectKeyPresent: Boolean(readApiKey(config)) }, null, 2)); break;
    case 'start': await start(); break;
    case 'shutdown': console.log(await request(config.dataDir, '/shutdown', {})); break;
    case 'status': console.log(JSON.stringify(await request(config.dataDir, '/snapshot'), null, 2)); break;
    case 'chat': await chat(args[0]); break;
    case 'send': {
      const state = await request<Snapshot>(config.dataDir, '/snapshot');
      console.log(await request(config.dataDir, '/messages', { sessionId: state.companionId, text: args.join(' ') })); break;
    }
    case 'session': console.log(await request(config.dataDir, '/sessions', { title: args[0] ?? '工作 session', cwd: args[1] ?? config.workspace })); break;
    case 'message': console.log(await request(config.dataDir, '/messages', { sessionId: args[0], text: args.slice(1).join(' ') })); break;
    case 'steer': console.log(await request(config.dataDir, '/messages', { sessionId: args[0], text: args.slice(1).join(' '), mode: 'steer' })); break;
    case 'stop': console.log(await request(config.dataDir, `/sessions/${args[0]}/stop`, {})); break;
    case 'resume': console.log(await request(config.dataDir, `/sessions/${args[0]}/resume`, {})); break;
    case 'run': console.log(JSON.stringify(await request(config.dataDir, `/runs/${args[0]}`), null, 2)); break;
    case 'task': console.log(JSON.stringify(await request(config.dataDir, `/tasks/${args[0]}`), null, 2)); break;
    case 'history': console.log(JSON.stringify(await request(config.dataDir, `/sessions/${args[0]}/history?offset=${Number(args[1] ?? 0)}`), null, 2)); break;
    default:
      console.log('Days with Miku\n先 npm run build，然后 npm run cli -- <命令>\ninit | doctor | start | chat [sessionId] | status | shutdown\nsend <主对话输入> | session <名称> [目录] | message <sessionId> <输入>\nsteer <sessionId> <要求> | stop <sessionId> | resume <sessionId>\nrun <runId> | task <taskId> | history <sessionId> [offset]');
  }
} catch (error) { console.error(redactError(error, config)); process.exitCode = 1; }
