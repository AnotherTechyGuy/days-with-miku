import { mergeText } from './git.js';
import { sameFile, Snapshots, type FileVersion, type Manifest, changedPaths } from './snapshots.js';
import type { FileChange } from './store.js';

export function textContent(bytes: Buffer): string | undefined {
  if (bytes.includes(0) || bytes.length > 2 * 1024 * 1024) return undefined;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return undefined; }
}

async function merge(files: Snapshots, before: FileVersion | undefined, after: FileVersion | undefined, current: FileVersion | undefined): Promise<FileVersion | undefined> {
  if (!before || !after || !current) throw new Error('新增／删除与当前文件发生冲突');
  const bytes = await Promise.all([before, after, current].map(file => files.content(file)));
  if (bytes.some(value => textContent(value) === undefined)) throw new Error('二进制或大文本文件发生冲突');
  if (current.executable !== before.executable && after.executable !== before.executable && current.executable !== after.executable) throw new Error('文件权限发生冲突');
  const result = await mergeText(files.blob(current), files.blob(before), files.blob(after));
  if (!result) throw new Error('文本合并冲突，或 Git 不可用');
  return files.save(result, after.executable === before.executable ? current.executable : after.executable);
}

export async function planChanges(files: Snapshots, root: string, changes: FileChange[]): Promise<FileChange[]> {
  const result: FileChange[] = [], conflicts: string[] = [];
  for (const change of changes) {
    try {
      const current = await files.read(root, change.path);
      if (sameFile(current, change.after)) continue;
      const after = sameFile(current, change.before) ? change.after : await merge(files, change.before, change.after, current);
      result.push({ path: change.path, before: current, after });
    } catch (error) { conflicts.push(`${change.path}：${error instanceof Error ? error.message : String(error)}`); }
  }
  if (conflicts.length) throw new Error(`文件冲突；尚未应用任何修改。\n${conflicts.join('\n')}`);
  return result;
}

export function differences(before: Manifest, after: Manifest): FileChange[] {
  return changedPaths(before, after).map(path => ({ path, before: before[path], after: after[path] }));
}
