import assert from 'node:assert/strict';
import test from 'node:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Activity } from '../src/activity.js';
import { Pomodoro } from '../src/pomodoro.js';
import type { ActivityYear, DiaryPage } from '../src/protocol.js';
import { backfillUsage } from '../src/harness/usage.js';
import { activityWeeks } from '../web/ui/activity.js';
import { temporary } from './helpers.js';

const minute = 60_000;
const emptyDiary = (date: string, diary: DiaryPage['diary'] = 'user'): DiaryPage => ({ date, diary, text: '', comments: [] });

test('focus coverage and diary share settled time across a Sunday midnight, including after restart', () => {
  const tmp = temporary(), dir = tmp.dir('state');
  let at = +new Date(2026, 11, 13, 23, 50);
  let timer = new Pomodoro(dir, () => at, Infinity), activity = new Activity(dir, timer, () => at);
  const send = (action: string) => timer.command({ owner: 'desktop', action, phaseId: timer.snapshot().phase?.id, settings: { work: 45 } });
  try {
    send('attach'); send('start');
    at += 5 * minute; send('tick');
    assert.equal(activity.diary(emptyDiary('2026-12-13')).focusMs, undefined);
    at += 20 * minute; send('end');
    const year = activity.year(2026);
    assert.equal(year.days[year.today]?.focusMs, timer.snapshot().todayMs);
    assert.deepEqual(year.days, { '2026-12-13': { focusMs: 10 * minute }, '2026-12-14': { focusMs: 15 * minute } });
    const { weeks, total } = activityWeeks(year, 'focus', 'week');
    assert.deepEqual(weeks.filter(w => w.value > 0).map(w => w.value), [10 * minute, 15 * minute]);
    assert.equal(total, 25 * minute);
    assert.equal(activity.diary(emptyDiary('2026-12-13')).focusMs, 10 * minute);
    assert.equal(activity.diary(emptyDiary('2026-12-13', 'miku')).focusMs, undefined);
    assert.equal(activity.diary(emptyDiary('2026-12-12')).focusMs, undefined);
    activity.close(); timer.close();
    at += 2 * 24 * 60 * minute;
    timer = new Pomodoro(dir, () => at); activity = new Activity(dir, timer, () => at);
    assert.equal(activity.diary(emptyDiary('2026-12-14')).focusMs, 15 * minute);
    assert.equal(activity.diary(emptyDiary('2026-12-15')).focusMs, 0);
  } finally { activity.close(); timer.close(); tmp.cleanup(); }
});

test('model usage is idempotent across replay and restart, with missing usage distinct from zero', () => {
  const tmp = temporary(), dir = tmp.dir('state'), at = +new Date(2026, 11, 15, 23, 59);
  const timer = new Pomodoro(dir, () => at), second = { id: 'second', tokens: 80, completedAt: at };
  let activity = new Activity(dir, timer, () => at);
  try {
    activity.record({ id: 'first', tokens: 120, completedAt: at });
    activity.record(second);
    activity.record(second);
    assert.deepEqual(activity.year(2026).days['2026-12-15'], { tokens: 200 });
    activity.close();
    activity = new Activity(dir, timer, () => at + minute);
    activity.record(second);
    activity.record({ id: 'unreported', completedAt: at + minute });
    const year = activity.year(2026);
    assert.equal(year.tokenSince, '2026-12-15');
    assert.deepEqual(year.days, { '2026-12-15': { tokens: 200 }, '2026-12-16': { incomplete: true } });
    const plot = activityWeeks(year, 'token', 'day');
    assert.equal(plot.total, 200);
    assert.equal(plot.partial, true);
    assert.equal(plot.hasCoverage, true);
    const unknown = activityWeeks({ ...year, tokenSince: year.today, days: { [year.today]: { incomplete: true } } }, 'token', 'total');
    assert.equal(unknown.hasCoverage, false);
    assert.equal(unknown.weeks.find(w => w.current)?.value, undefined);
  } finally { activity.close(); timer.close(); tmp.cleanup(); }
});

test('historical backfill uses the persisted completion date and skips copies and post-upgrade responses', async () => {
  const tmp = temporary(), dir = tmp.dir('state'), sessions = tmp.dir('state/sessions');
  const folder = tmp.dir('state/sessions/original'), fork = tmp.dir('state/sessions/fork');
  const at = +new Date(2026, 11, 15, 0, 1), previousDay = new Date(2026, 11, 14, 23, 59).toISOString();
  const timer = new Pomodoro(dir, () => at), activity = new Activity(dir, timer, () => at);
  const header = { type: 'session', version: 3, id: 'original', timestamp: previousDay };
  const assistant = { type: 'message', id: 'assistant-entry', timestamp: previousDay, message: {
    role: 'assistant', timestamp: Date.parse(previousDay) - minute, usage: { totalTokens: 120, input: 100, output: 20, cacheRead: 50, cacheWrite: 5 },
  } };
  const cached = { type: 'usage', kind: 'cache_warm', id: 'warm-entry', timestamp: previousDay,
    usage: { input: 40, output: 1, cacheRead: 30, cacheWrite: 9, cacheWrite1h: 5 } };
  const json = (...entries: object[]) => entries.map(entry => JSON.stringify(entry)).join('\n') + '\n';
  const tool = { ...assistant, id: 'tool-entry', message: { role: 'toolResult', usage: { totalTokens: 40 } } };
  writeFileSync(join(folder, 'original.jsonl'), json(header, assistant, cached, tool,
    { ...assistant, id: 'live-response', timestamp: new Date(at).toISOString() }));
  writeFileSync(join(fork, 'fork.jsonl'), json({ ...header, id: 'fork', parentSession: 'original.jsonl' },
    { ...assistant, id: 'regenerated-entry' }));
  try {
    const before = activity.historyBefore();
    assert.equal(before, at);
    const scan = () => backfillUsage(sessions, before!, batch => activity.recordBatch(batch), new AbortController().signal);
    await scan(); await scan();
    assert.deepEqual(activity.year(2026).days, { '2026-12-14': { tokens: 240, incomplete: true } });
    activity.finishHistory();
    assert.equal(activity.historyBefore(), undefined);
  } finally { activity.close(); timer.close(); tmp.cleanup(); }
});

test('calendar uses Monday columns, including leap day, partial weeks and column 54', () => {
  const year: ActivityYear = { year: 2012, today: '2013-01-01', focusSince: '2012-01-01', tokenSince: '2012-11-01',
    days: { '2012-02-29': { focusMs: 200 }, '2012-12-31': { focusMs: 9000, tokens: 1000 } } };
  const daily = activityWeeks(year, 'focus', 'day');
  assert.equal(daily.weeks.length, 54);
  assert.equal(daily.weeks[0]?.days[6]?.key, '2012-01-01');
  assert.equal(daily.weeks.slice().flatMap(w => w.days).findIndex(d => d?.key === '2012-02-29') % 7, 2);
  assert.deepEqual(daily.weeks[53]?.days.map(d => d.key), ['2012-12-31']);
  const cumulative = activityWeeks(year, 'focus', 'total');
  assert.equal(cumulative.weeks[9]?.value, 200);
  assert.equal(cumulative.weeks[20]?.value, 200);
  assert.equal(cumulative.weeks[53]?.value, 9200);
  const partial = activityWeeks({ ...year, today: '2012-02-29', days: {} }, 'focus', 'week');
  assert.equal(partial.total, 0);
  assert.equal(partial.weeks.find(w => w.current)?.to, '2012-02-29');
  assert.equal(partial.weeks[53]?.future, true);
  assert.equal(activityWeeks(year, 'token', 'day').weeks[0]?.days[6]?.value, undefined);
  const zero = { ...year, today: '2012-02-29', tokenSince: '2012-02-29', days: {} };
  for (const mode of ['day', 'week', 'total']) {
    const { weeks, total } = activityWeeks(zero, 'token', mode);
    const days = new Map(weeks.flatMap(w => w.days).filter(day => day !== null).map(day => [day.key, day]));
    assert.equal(total, 0);
    assert.equal(days.get('2012-02-28')?.value, undefined);
    assert.equal(days.get('2012-02-29')?.value, 0);
    assert.equal(days.get('2012-03-01')?.future, true);
  }
});
