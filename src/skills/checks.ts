import { spawn } from 'node:child_process';
import { extname } from 'node:path';
import type { SkillChange } from './candidates.js';

// Parse proposed scripts as input, never execute their contents before approval.
export async function checkScripts(changes: SkillChange[], requireValidSyntax = false): Promise<string[]> {
  const reports: string[] = [];
  for (const file of changes) {
    if (file.after === null || !/[\\/]scripts[\\/]/.test(file.path)) continue;
    const ext = extname(file.path).toLowerCase();
    let command: string, args: string[];
    if (['.js','.mjs','.cjs'].includes(ext)) {
      command = process.execPath; args = [...(ext === '.js' ? [] : ['--input-type=' + (ext === '.mjs' ? 'module' : 'commonjs')]), '--check', '-'];
    } else if (ext === '.py') {
      command = process.env.MIKU_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
      args = ['-I','-S','-c','import ast, sys; ast.parse(sys.stdin.buffer.read().decode("utf-8-sig"))'];
    } else if (ext === '.ps1') {
      command = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
      args = ['-NoProfile','-NonInteractive','-Command', '[Console]::InputEncoding=[Text.UTF8Encoding]::new($false); $errors=$null; [void][Management.Automation.Language.Parser]::ParseInput([Console]::In.ReadToEnd(),[ref]$null,[ref]$errors); if($errors.Count){[Console]::Error.WriteLine($errors[0].Message);exit 1}'];
    } else {
      reports.push(file.path + ' · 未进行语法或行为检查'); continue;
    }
    const result = await new Promise<string>(resolve => {
      const child = spawn(command, args, { stdio: ['pipe','ignore','pipe'], windowsHide: true });
      let diagnostic = '';
      child.stderr.on('data', data => { diagnostic += String(data); });
      child.on('error', error => resolve('语法检查无法启动：' + error.message));
      child.on('close', code => resolve(code === 0 ? '语法通过，行为未运行' : '语法检查失败：' + diagnostic.trim()));
      child.stdin.on('error', () => {});
      child.stdin.end(file.after);
    });
    if (requireValidSyntax && result.startsWith('语法检查失败')) throw new Error(file.path + ' · ' + result);
    reports.push(file.path + ' · ' + result);
  }
  return reports;
}
