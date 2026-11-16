import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

export function workspacePath(path: string): string {
  const actual = realpathSync(resolve(path));
  if (!statSync(actual).isDirectory()) throw new Error('工作路径必须是目录');
  return actual;
}

// This guards cooperative directory ownership, not filesystem permissions.
export function overlap(a: string, b: string): boolean {
  const normalize = (s: string) => process.platform === 'win32' ? s.toLowerCase() : s;
  const inside = (parent: string, child: string) => {
    const rel = relative(normalize(parent), normalize(child));
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
  };
  return inside(a, b) || inside(b, a);
}
