import type { RunRecord, SessionRecord } from './types.js';

export const attentionInterval = 24 * 60 * 60 * 1000;

// Only metadata is inspected here. A run ending does not mean the user is done.
export function sessionActivity(session: SessionRecord, runs: RunRecord[]): string {
  return runs.filter(run => run.sessionId === session.id).reduce((latest, run) =>
    [latest, run.startedAt, run.endedAt ?? ''].sort().at(-1)!, session.updatedAt ?? session.createdAt);
}

export function attentionCandidates(sessions: SessionRecord[], runs: RunRecord[], now: number) {
  return sessions.filter(session => session.role === 'user' && session.companionVisible !== false)
    .filter(session => !runs.some(run => run.sessionId === session.id && ['running', 'queued'].includes(run.status)))
    .map(session => ({ id: session.id, title: session.title, cwd: session.cwd,
      updatedAt: sessionActivity(session, runs), status: runs.findLast(run => run.sessionId === session.id)?.status ?? 'idle' }))
    .filter(session => Date.parse(session.updatedAt) <= now - attentionInterval
      && session.updatedAt > (sessions.find(item => item.id === session.id)?.attentionSeenAt ?? ''))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5);
}
