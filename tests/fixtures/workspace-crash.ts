import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { WorkspaceManager } from '../../src/workspace/index.js';
import { legacyWorkspace } from '../helpers.js';
import { Snapshots } from '../../src/workspace/snapshots.js';

// Dedicated child process: die between a durable journal and its final metadata.
const [source, data] = process.argv.slice(2) as [string, string];
const manager = new WorkspaceManager(data);
const workspace = await legacyWorkspace(data, source, 'process crash');
writeFileSync(join(workspace.cwd, 'a.txt'), 'after a');
writeFileSync(join(workspace.cwd, 'b.txt'), 'after b');
const revision = await manager.checkpoint(workspace.id);
const write = Snapshots.prototype.write;
Snapshots.prototype.write = async function (...args) {
  await write.apply(this, args);
  if (args[0] === source) process.exit(73);
};
await manager.apply(revision.id);
process.exit(74); // Unexpected: the test must observe the deliberate crash.
