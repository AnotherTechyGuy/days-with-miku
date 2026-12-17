import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

// Windows process trees lose orphaned grandchildren after their shell exits.
// Keep the job handle outside Pi so a forced Pi exit can still be checked.
export class ShellJob {
  private readonly helper;
  private readonly replies;
  private pending = Promise.resolve(true);

  constructor(pid: number) {
    const script = fileURLToPath(new URL('../../scripts/shell-job.py', import.meta.url));
    const helper = this.helper = spawn(process.env.MIKU_PYTHON || 'python', ['-I', '-B', '-S', script, String(pid)],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const lines = createInterface({ input: helper.stdout });
    const finish = () => lines.close();
    // A failed spawn can close stdout without emitting end.
    helper.on('error', finish);
    helper.stdin.on('error', finish);
    helper.stdout.on('close', finish);
    this.replies = lines[Symbol.asyncIterator]();
  }

  send(action: 'begin' | 'stop') {
    return this.pending = this.pending.then(async ok => {
      if (!ok || !this.helper.stdin.writable) return false;
      this.helper.stdin.write(action + '\n');
      return (await this.replies.next()).value === 'ok';
    }).catch(() => false);
  }

  close() { this.helper.stdin.end(); }
}
