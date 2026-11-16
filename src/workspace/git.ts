import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
const exec = promisify(execFile);

export async function git(cwd: string, args: string[]): Promise<string> {
  try {
    const result = await exec('git', ['-C', cwd, ...args], { windowsHide: true, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    return result.stdout;
  } catch (error) {
    // Git diagnostics can contain remote credentials. Keep them out of the public error.
    throw new Error(`Git ${args[0]} 未完成，请核对 Git 可用性、工作目录和仓库状态。`, { cause: error });
  }
}

export async function gitRoot(cwd: string): Promise<string | undefined> {
  try { return resolve((await git(cwd, ['rev-parse', '--show-toplevel'])).trim()); } catch { return undefined; }
}

export async function mergeText(current: string, base: string, other: string): Promise<Buffer | undefined> {
  try {
    const result = await exec('git', ['merge-file', '--stdout', '--', current, base, other], { windowsHide: true, encoding: 'buffer', maxBuffer: 8 * 1024 * 1024 });
    return result.stdout;
  } catch { return undefined; } // Conflict or missing Git: never pick a side silently.
}
