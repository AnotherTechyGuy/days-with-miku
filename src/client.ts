import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import type { ConnectionInfo, ServerEvent } from './protocol.js';

export function connection(dataDir: string): ConnectionInfo {
  try { return JSON.parse(readFileSync(resolve(dataDir, 'server.json'), 'utf8')); }
  catch { throw new Error('后台尚未启动；请先运行 npm run cli -- start'); }
}

// A local install path belongs to the invoking terminal, not the backend cwd.
// Sources copied from Pi's package list are passed unchanged when uninstalling.
export function installSource(source: string): string {
  return /^\.{1,2}([\\/]|$)/.test(source) ? resolve(source) : source;
}

export async function request<T = unknown>(dataDir: string, path: string, body?: unknown, timeoutMs = 15000): Promise<T> {
  const info = connection(dataDir);
  const response = await fetch(`http://127.0.0.1:${info.port}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${info.token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const result = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(result.error ?? `HTTP ${response.status}`);
  return result;
}

// Ephemeral viewing hint, shared by the TUI and plain chat. A closed client does
// not stop work. The backend lease also expires if this process disappears.
export function sessionPresence(dataDir: string) {
  const clientId = crypto.randomUUID();
  let selected: string | undefined, closed = false;
  let pending = Promise.resolve();
  const send = (sessionId?: string) => {
    pending = pending.then(() => request(dataDir, '/presence', { clientId, sessionId }, 3000)).then(() => {}, () => {});
  };
  const timer = setInterval(() => { if (selected) send(selected); }, 30000);
  timer.unref();
  return {
    update(sessionId: string) { if (!closed) { selected = sessionId; send(sessionId); } },
    async close() { if (closed) return; closed = true; clearInterval(timer); send(); await pending; },
  };
}

export async function events(dataDir: string, receive: (event: ServerEvent) => void, signal: AbortSignal,
  onConnection?: (connected: boolean) => void): Promise<void> {
  while (!signal.aborted) {
    try {
      const info = connection(dataDir);
      const response = await fetch(`http://127.0.0.1:${info.port}/events`, { headers: { Authorization: `Bearer ${info.token}` }, signal });
      if (!response.ok || !response.body) throw new Error('事件连接不可用');
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      try {
        while (!signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          let end: number;
          while ((end = buffer.indexOf('\n\n')) >= 0) {
            const message = buffer.slice(0, end); buffer = buffer.slice(end + 2);
            if (message.startsWith('data: ')) {
              const event = JSON.parse(message.slice(6)) as ServerEvent;
              receive(event);
              if (event.type === 'snapshot') onConnection?.(true);
            }
          }
        }
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    } catch { if (signal.aborted) break; }
    if (!signal.aborted) onConnection?.(false);
    await setTimeout(750, undefined, { signal }).catch(() => {});
  }
}
