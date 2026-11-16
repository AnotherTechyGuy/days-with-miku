import assert from 'node:assert/strict';
import test from 'node:test';
import { loadConfig } from '../src/config.js';
import { startServer } from '../src/server.js';
import { events, request } from '../src/client.js';
import type { MessageReceipt, RunRecord, SessionRecord } from '../src/work/index.js';
import { ControlledFactory, temporary, until } from './helpers.js';

test('local API requires authentication; disconnecting a frontend does not cancel its work', async () => {
  const tmp = temporary(), factory = new ControlledFactory();
  const config = { ...loadConfig(tmp.dir('state')), workspace: tmp.dir('project') };
  const app = await startServer(config, factory);
  const abort = new AbortController();
  let snapshots = 0;
  const stream = events(config.dataDir, event => { if (event.type === 'snapshot') { assert.ok(!('files' in event)); snapshots++; } }, abort.signal);
  try {
    const url = `http://127.0.0.1:${app.connection.port}`;
    assert.equal((await fetch(url + '/snapshot')).status, 401);
    assert.equal((await fetch(url + '/snapshot', { headers: { Authorization: `Bearer ${app.connection.token}`, Origin: 'https://example.com' } })).status, 403);
    await until(() => snapshots === 1);
    const session = await request<SessionRecord>(config.dataDir, '/sessions', { title: 'direct', cwd: config.workspace });
    const run = await request<MessageReceipt>(config.dataDir, '/messages', { sessionId: session.id, text: 'work' });
    await until(() => factory.pending.has(session.id));
    abort.abort(); await stream;
    assert.equal(app.work.getRun(run.runId).status, 'running');
    factory.finish(session.id, 'actual work result'); await app.work.wait(session.id);
    const retrieved = await request<RunRecord>(config.dataDir, `/runs/${run.runId}`);
    assert.equal(retrieved.status, 'returned');
    assert.equal(retrieved.result, 'actual work result');
    const continued = await request<MessageReceipt>(config.dataDir, '/messages', { sessionId: session.id, text: 'continue after return', mode: 'steer' });
    assert.equal(continued.delivery, 'started');
    const queued = await request<MessageReceipt>(config.dataDir, '/messages', { sessionId: session.id, text: 'next', mode: 'followUp' });
    assert.equal(queued.delivery, 'queued');
    const promotion = await request<MessageReceipt>(config.dataDir, '/messages', { sessionId: session.id, text: 'steer me' });
    assert.equal(promotion.delivery, 'queued');
    await request(config.dataDir, '/messages', { sessionId: session.id, queuedRunId: promotion.runId, mode: 'steer' });
    assert.equal(app.work.getRun(promotion.runId).status, 'steered');
    const cancelled = await request<MessageReceipt>(config.dataDir, '/messages', { sessionId: session.id, text: 'cancel me' });
    await request(config.dataDir, `/sessions/${session.id}/queue/${cancelled.runId}/cancel`, {});
    assert.equal(app.work.getRun(cancelled.runId).status, 'stopped');
    await assert.rejects(request(config.dataDir, '/messages', { sessionId: session.id, text: 'invalid', mode: 'unknown' }), /mode/);
    assert.equal(app.work.getSession(session.id).cwd, config.workspace);
    await app.work.stop(session.id);
    assert.equal(app.work.getRun(queued.runId).status, 'stopped');
    await assert.rejects(startServer(config, factory), /已有后台进程/);
  } finally { abort.abort(); await stream; await app.close(); tmp.cleanup(); }
});
