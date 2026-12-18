import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import electron from 'electron';

const args = process.argv.slice(2);
const option = (name, fallback) => args.find(arg => arg.startsWith(name + '='))?.slice(name.length + 1) ?? fallback;
const rounds = Number(option('--rounds', args.includes('--visual') ? '1' : '3'));
if (!Number.isInteger(rounds) || rounds < 1) throw Error('Expected a positive --rounds value');
const output = resolve(option('--output', 'docs/acceptance/performance/' + new Date().toISOString().replaceAll(':', '-')));
mkdirSync(output, { recursive: true });
for (let round = 1; round <= rounds; round++) {
  console.log(`Scene performance round ${round}/${rounds}: ${output}`);
  const result = spawnSync(electron, ['scripts/check-desktop.mjs', '--perf', ...args.filter(arg => !arg.startsWith('--output=') && !arg.startsWith('--rounds='))], {
    stdio: 'inherit', env: { ...process.env, MIKU_PERF_OUTPUT: join(output, `round-${round}`) },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
