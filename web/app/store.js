// Frontend copy of backend facts: one snapshot, then events. Display-only derivations live here.
// Facts always come from the backend; nothing here is persisted.

const live = new Set(['queued', 'steered', 'running']);

export function createStore() {
  const state = {
    connected: false, companionId: '', storageError: '',
    sessions: new Map(), runs: new Map(), tasks: new Map(), previews: new Map(), interactions: new Map(),
    // Live tool steps per worker session, appended from events since the page opened.
    tools: new Map(),
  };
  const listeners = new Set();
  let queued = false;
  const notify = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; for (const fn of listeners) fn(state); });
  };

  function snapshot(s) {
    state.companionId = s.companionId; state.storageError = s.storageError || '';
    state.sessions = new Map(s.sessions.map(x => [x.id, x]));
    state.runs = new Map(s.runs.map(x => [x.id, x]));
    state.tasks = new Map(s.tasks.map(x => [x.id, x]));
    state.previews = new Map((s.previews || []).map(x => [x.runId, x]));
    state.interactions = new Map((s.interactions || []).map(x => [x.request.id, x]));
  }

  function preview(e) {
    const current = state.previews.get(e.runId) || { runId: e.runId, text: '' };
    const next = { ...current };
    if (e.type === 'next-reply') { next.text = ''; delete next.after; }
    else if (e.type === 'text') { if (e.after !== undefined) next.after = e.after; next.text += e.text || ''; }
    else if (e.type === 'status') next.activity = e.text;
    else if (e.type === 'tool-start') { next.tool = e.name; next.toolDetail = e.detail; }
    else if (e.type === 'tool-end' && next.tool === e.name) next.tool = undefined;
    state.previews.set(e.runId, next);
  }

  function apply(e) {
    if (e.type === 'snapshot') { snapshot(e); return notify(); }
    if (e.session) state.sessions.set(e.session.id, e.session);
    if (e.run) {
      state.runs.set(e.run.id, e.run);
      if (!live.has(e.run.status)) state.previews.delete(e.run.id);
    }
    if (e.task) state.tasks.set(e.task.id, e.task);
    if (['text', 'next-reply', 'tool-start', 'tool-end', 'status'].includes(e.type) && e.runId) preview(e);
    if (e.type === 'tool-start' || e.type === 'tool-end') {
      const list = state.tools.get(e.sessionId) || [];
      if (e.type === 'tool-start') list.push({ tool: e.name, detail: e.detail || '', running: true });
      else {
        const step = list.findLast(item => item.tool === e.name && item.running);
        if (step) { step.running = false; step.isError = !!e.isError; if (e.text) step.output = e.text.slice(0, 2000); }
      }
      state.tools.set(e.sessionId, list);
    }
    if (e.type === 'interaction') state.interactions.set(e.interaction.id, { sessionId: e.sessionId, request: e.interaction });
    if (e.type === 'interaction-end') state.interactions.delete(e.id);
    notify();
  }

  const runOf = id => state.runs.get(id);
  const view = {
    state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    apply,
    setConnected(value) { state.connected = value; notify(); },
    companionRuns() {
      return [...state.runs.values()].filter(run => run.sessionId === state.companionId)
        .sort((a, b) => a.startedAt < b.startedAt ? -1 : 1);
    },
    /** Delegated work, newest first, with its latest run. */
    tasks() {
      return [...state.tasks.values()].map(task => ({ ...task, run: runOf(task.runId) }))
        .filter(task => task.run).sort((a, b) => a.run.startedAt < b.run.startedAt ? 1 : -1);
    },
    task(id) { const task = state.tasks.get(id); return task && { ...task, run: runOf(task.runId) }; },
    activeWorkers() { return view.tasks().filter(task => live.has(task.run.status)).length; },
    companionRun() { return view.companionRuns().findLast(run => live.has(run.status)); },
    preview(runId) { return state.previews.get(runId); },
    isLive: run => live.has(run.status),
  };
  return view;
}
