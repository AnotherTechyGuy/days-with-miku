import assert from 'node:assert/strict';
import test from 'node:test';
import { loadConfig } from '../src/config.js';
import { startServer } from '../src/server.js';
import { events, request } from '../src/client.js';
import type { RunRecord, SessionRecord } from '../src/work/index.js';
import { ControlledFactory, temporary, until } from './helpers.js';

test('local API requires authentication; disconnecting a frontend does not cancel its work', async () => {
  const tmp = temporary(), factory = new ControlledFactory();
  const config = { ...loadConfig(tmp.dir('state')), workspace: tmp.dir('project') };
  const app = await startServer(config, factory);
  const abort = new AbortController();
  let snapshots = 0;
  const stream = events(config.dataDir, event => { if (event.type === 'snapshot') snapshots++; }, abort.signal);
  try {
    const url = `http://127.0.0.1:${app.connection.port}`;
    assert.equal((await fetch(url + '/snapshot')).status, 401);
    assert.equal((await fetch(url + '/snapshot', { headers: { Authorization: `Bearer ${app.connection.token}`, Origin: 'https://example.com' } })).status, 403);
    await until(() => snapshots === 1);
    const session = await request<SessionRecord>(config.dataDir, '/sessions', { title: 'direct', cwd: config.workspace });
    const run = await request<RunRecord>(config.dataDir, '/messages', { sessionId: session.id, text: 'work' });
    await until(() => factory.pending.has(session.id));
    abort.abort(); await stream;
    assert.equal(app.work.getRun(run.id).status, 'running');
    factory.finish(session.id, 'actual work result'); await app.work.wait(session.id);
    const retrieved = await request<RunRecord>(config.dataDir, `/runs/${run.id}`);
    assert.equal(retrieved.status, 'returned');
    assert.equal(retrieved.result, 'actual work result');
    await assert.rejects(startServer(config, factory), /已有后台进程/);
  } finally { abort.abort(); await stream; await app.close(); tmp.cleanup(); }
});
