import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, readdir, realpath, rename, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { git, gitRoot } from './git.js';

export interface FileVersion { hash: string; executable: boolean; }
export type Manifest = Record<string, FileVersion>;
export const sameFile = (a?: FileVersion, b?: FileVersion) => a?.hash === b?.hash && Boolean(a?.executable) === Boolean(b?.executable);
const ignoredDirs = new Set(['.git', '.miku', 'node_modules', '.venv', 'venv', '__pycache__', '.next', 'dist', 'build', 'coverage']);
const maxFile = 32 * 1024 * 1024, maxTotal = 256 * 1024 * 1024, maxFiles = 10000;

export function covered(path: string): boolean {
  const parts = path.replaceAll('\\', '/').split('/');
  return !parts.some(part => ignoredDirs.has(part.toLowerCase()) || /^\.env(?:\.|$)|^(?:api-key|credentials(?:\.json)?|auth\.json)$|\.(?:pem|key|p12|pfx)$|\.miku-[a-f0-9-]+\.tmp$/i.test(part));
}

export function validPath(path: string): void {
  if (!path || isAbsolute(path) || path.includes('\\') || path.includes(':') || path.includes('\0') || !covered(path)
    || path.split('/').some(part => !part || part === '.' || part === '..' || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part))) {
    throw new Error(`不支持的受管路径：${path}`);
  }
}

export class Snapshots {
  readonly blobs: string;
  constructor(readonly dataDir: string) { this.blobs = resolve(dataDir, 'file-versions'); }
  blob(file: FileVersion) {
    if (!/^[a-f0-9]{64}$/.test(file.hash)) throw new Error('文件版本校验值无效');
    return resolve(this.blobs, file.hash);
  }
  async save(content: Buffer, executable = false): Promise<FileVersion> {
    const file = { hash: createHash('sha256').update(content).digest('hex'), executable };
    await mkdir(this.blobs, { recursive: true });
    const target = this.blob(file);
    try { await lstat(target); return file; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    // Publish only a complete blob; parallel checkpoints may store identical bytes.
    const temporary = `${target}.${randomUUID()}.tmp`;
    try {
      const handle = await open(temporary, 'wx', 0o600);
      try { await handle.writeFile(content); await handle.sync(); } finally { await handle.close(); }
      await rename(temporary, target);
    } finally { await unlink(temporary).catch(() => {}); }
    return file;
  }
  async content(file: FileVersion): Promise<Buffer> {
    const bytes = await readFile(this.blob(file));
    if (createHash('sha256').update(bytes).digest('hex') !== file.hash) throw new Error('文件版本损坏，不能应用或撤回');
    return bytes;
  }

  async path(root: string, name: string): Promise<string> {
    validPath(name);
    const normalize = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path;
    if (normalize(resolve(await realpath(root))) !== normalize(resolve(root))) throw new Error('工作区根目录发生变化，请重新核对');
    let current = root;
    const parts = name.split('/');
    for (const [index, part] of parts.entries()) {
      current = resolve(current, part);
      try {
        const stat = await lstat(current);
        if (stat.isSymbolicLink()) throw new Error(`受管范围暂不支持符号链接／目录联接：${name}`);
        if (index < parts.length - 1 && !stat.isDirectory()) throw new Error(`父路径不是目录：${name}`);
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    return current;
  }

  async read(root: string, name: string): Promise<FileVersion | undefined> {
    const path = await this.path(root, name);
    try {
      const before = await lstat(path);
      if (!before.isFile()) throw new Error(`受管路径不是普通文件：${name}`);
      if (before.size > maxFile) throw new Error(`文件超过 32 MiB 覆盖上限：${name}`);
      const bytes = await readFile(path);
      const after = await lstat(path);
      if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ino !== after.ino) throw new Error(`文件在读取期间发生变化：${name}`);
      return this.save(bytes, process.platform !== 'win32' && Boolean(after.mode & 0o111));
    } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  }

  async capture(root: string, knownPaths: string[] = []): Promise<Manifest> {
    const excludeData = !this.insideData(root);
    let names: string[];
    const repository = await gitRoot(root);
    if (repository && (excludeData || repository === root)) {
      names = [...new Set((await git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.'])).split('\0').filter(Boolean))];
    } else {
      names = [];
      const walk = async (dir: string, prefix = '') => {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          const name = prefix + entry.name;
          if (!covered(name) || (excludeData && this.insideData(resolve(root, name)))) continue;
          if (entry.isDirectory()) await walk(resolve(dir, entry.name), name + '/');
          else names.push(name);
          if (names.length > maxFiles) throw new Error('受管文件超过 10000 个，请缩小工作目录');
        }
      };
      await walk(root);
    }
    // Changing .gitignore must not turn a still-existing baseline file into a deletion.
    names = [...new Set([...names, ...knownPaths])];
    const result: Manifest = Object.create(null), caseNames = new Set<string>();
    let total = 0;
    for (const name of names.sort()) {
      if (!covered(name) || (excludeData && this.insideData(resolve(root, name)))) continue;
      validPath(name);
      const key = process.platform === 'win32' ? name.toLowerCase() : name;
      if (caseNames.has(key)) throw new Error(`路径大小写冲突：${name}`);
      caseNames.add(key);
      const file = await this.read(root, name);
      if (file) {
        result[name] = file;
        total += (await lstat(this.blob(file))).size;
        if (total > maxTotal || caseNames.size > maxFiles) throw new Error('受管快照超过 256 MiB 或 10000 文件上限，请缩小工作目录');
      }
    }
    return result;
  }
  private insideData(path: string) {
    const rel = relative(this.dataDir, path);
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
  }

  async write(root: string, name: string, expected: FileVersion | undefined, desired: FileVersion | undefined): Promise<void> {
    if (!sameFile(await this.read(root, name), expected)) throw new Error(`写入前发现外部修改，已停止：${name}`);
    const path = await this.path(root, name);
    if (!desired) { if (expected) await unlink(path); return; }
    const bytes = await this.content(desired);
    await mkdir(dirname(path), { recursive: true });
    await this.path(root, name);
    const temporary = `${path}.miku-${randomUUID()}.tmp`;
    const handle = await open(temporary, 'wx', desired.executable ? 0o755 : 0o644);
    try {
      try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
      if (!sameFile(await this.read(root, name), expected)) throw new Error(`替换前发现外部修改，已停止：${name}`);
      await rename(temporary, path);
    } finally { await unlink(temporary).catch(() => {}); }
  }
}

export function changedPaths(before: Manifest, after: Manifest): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(path => !sameFile(before[path], after[path])).sort();
}
