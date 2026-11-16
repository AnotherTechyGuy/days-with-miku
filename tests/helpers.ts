import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout } from 'node:timers/promises';
import type { ExecutionFactory, ExecutionSession, RunResult } from '../src/harness/index.js';

export function temporary() {
  const parent = realpathSync(tmpdir());
  const root = mkdtempSync(join(parent, 'miku-test-'));
  const dir = (name: string) => { const path = join(root, name); mkdirSync(path, { recursive: true }); return path; };
  return { root, dir, cleanup: () => {
    assert.equal(dirname(realpathSync(root)), parent);
    assert.ok(basename(root).startsWith('miku-test-'));
    rmSync(root, { recursive: true, force: true });
  } };
}

export async function until(predicate: () => boolean, timeout = 5000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('等待检查条件超时');
    await setTimeout(5);
  }
}

export class ControlledFactory implements ExecutionFactory {
  readonly opened: Parameters<ExecutionFactory['open']>[0][] = [];
  readonly inputs: { id: string; text: string }[] = [];
  readonly steering: { id: string; text: string }[] = [];
  readonly pending = new Map<string, { resolve: (value: RunResult) => void; reject: (error: Error) => void }>();

  async open(options: Parameters<ExecutionFactory['open']>[0]): Promise<ExecutionSession> {
    this.opened.push(options);
    return {
      ref: options.ref ?? `controlled:${options.id}`,
      toolNames: (options.tools ?? []).map(tool => tool.name),
      run: text => {
        this.inputs.push({ id: options.id, text });
        if (text.startsWith('后台工作有更新：')) return Promise.resolve({ text: '收到更新' });
        return new Promise<RunResult>((resolve, reject) => this.pending.set(options.id, { resolve, reject }));
      },
      steer: async text => { this.steering.push({ id: options.id, text }); },
      abort: async () => { this.pending.get(options.id)?.reject(new Error('aborted')); this.pending.delete(options.id); },
      dispose: () => {},
    };
  }

  finish(id: string, text = 'controlled result'): void {
    assert.ok(this.pending.has(id));
    this.pending.get(id)!.resolve({ text }); this.pending.delete(id);
  }

  async readHistory(ref: string): Promise<string> { return `controlled history ${ref}`; }
}
