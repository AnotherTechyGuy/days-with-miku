import { createHash } from 'node:crypto';
import { open, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import type { Usage } from '@earendil-works/pi-ai';
import type { FileEntry } from '@earendil-works/pi-coding-agent';
import type { ModelUsage } from './index.js';

export function knownTokens(usage?: Usage) {
  const total = usage?.totalTokens;
  const parts = usage && [usage.input, usage.output, usage.cacheRead, usage.cacheWrite];
  // Pi normalizes these into exclusive buckets. Zero-filled usage can also
  // represent a response whose provider supplied no token accounting.
  const sum = total == null && parts?.every(n => Number.isSafeInteger(n) && n >= 0)
    ? parts.reduce((a, b) => a + b, 0) : total;
  return typeof sum === 'number' && Number.isSafeInteger(sum) && sum > 0 ? sum : undefined;
}

async function* children(dir: string) {
  try { yield* await readdir(dir, { withFileTypes: true }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

function entryUsage(entry: FileEntry) {
  if (entry.type === 'message' && (entry.message?.role === 'assistant' || entry.message?.role === 'toolResult')) return entry.message.usage;
  if (entry.type === 'usage' || entry.type === 'compaction' || entry.type === 'branch_summary') return entry.usage;
}

// Only app-owned native sessions with original entries have dependable
// completion times and IDs. Routed review branches may regenerate both.
export async function backfillUsage(dir: string, before: number, emit: (batch: readonly ModelUsage[]) => void, signal: AbortSignal) {
  let batch: ModelUsage[] = [];
  for await (const folder of children(dir)) {
    if (!folder.isDirectory()) continue;
    const path = join(dir, folder.name);
    for await (const item of children(path)) {
      signal.throwIfAborted();
      if (!item.isFile() || !item.name.endsWith('.jsonl')) continue;
      const file = await open(join(path, item.name), 'r');
      try {
        let header = true;
        for await (const line of file.readLines()) {
          signal.throwIfAborted();
          let entry: FileEntry;
          try { entry = JSON.parse(line); }
          catch { if (header) break; else continue; }
          if (header) {
            if (entry?.type !== 'session' || entry.parentSession || (entry.version ?? 0) < 2) break;
            header = false;
            continue;
          }
          if (!entry || entry.type === 'session' || typeof entry.id !== 'string' || typeof entry.timestamp !== 'string') continue;
          const completedAt = Date.parse(entry.timestamp);
          if (!Number.isFinite(completedAt) || completedAt >= before) continue;
          const tokens = knownTokens(entryUsage(entry));
          if (tokens === undefined) continue;
          const id = createHash('sha256').update(entry.type + '\0' + entry.id + '\0' + entry.timestamp).digest('hex');
          batch.push({ id, completedAt, tokens });
          if (batch.length === 256) {
            emit(batch);
            batch = [];
            await setImmediate();
          }
        }
      } finally { await file.close(); }
    }
  }
  signal.throwIfAborted();
  if (batch.length) emit(batch);
}
