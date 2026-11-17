import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { temporary } from './helpers.js';

test('module checks allow Pi presentation while rejecting execution SDK and backend leakage into clients', () => {
  const tmp = temporary();
  try {
    const cases = [
      ['terminal/index.ts', "import { Editor } from '@earendil-works/pi-tui'; import type { Snapshot } from '../protocol.js';", true],
      ['harness/index.ts', "import { createAgentSession } from '@earendil-works/pi-coding-agent';", true],
      ['terminal/index.ts', "import { InteractiveMode } from '@earendil-works/pi-coding-agent';", false],
      ['work/index.ts', "import { Editor } from '@earendil-works/pi-tui';", false],
      ['terminal/index.ts', "import { Editor } from '@earendil-works/pi-tui/dist/components/editor.js';", false],
      ['terminal/index.ts', "import { WorkService } from '../work/index.js';", false],
      ['terminal/index.ts', "import type { WorkSnapshot } from '../work/types.js';", false],
      ['terminal/index.ts', "import { DatabaseSync } from 'node:sqlite';", false],
      ['work/index.ts', "import { openTerminal } from '../terminal/index.js';", false],
      ['protocol.ts', "export { WorkService } from './work/index.js';", false],
      ['preview.ts', "import { WorkService } from './work/index.js';", false],
      ['terminal/index.ts', "import { updateRunPreview } from '../preview.js';", true],
    ] as const;
    for (const [index, [path, content, allowed]] of cases.entries()) {
      const root = tmp.dir(`case-${index}`), target = join(root, path);
      mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, content);
      const result = spawnSync(process.execPath, [resolve('scripts/check-boundaries.mjs'), root], { encoding: 'utf8', windowsHide: true });
      assert.equal(result.status, allowed ? 0 : 1, `${path}: ${content}\n${result.stderr}`);
    }
  } finally { tmp.cleanup(); }
});
