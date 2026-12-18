// A director tick may cross a cue, but never represents another chance to speak.
const minute = 60_000;
export const voiceRules = {
  gap: 6_000,
  daily: { quiet: 30 * minute, recovery: 0, chance: 1, shared: true },
  life:  { quiet: 15 * minute, recovery: 5 * minute, chance: .2, shared: true },
  touch: { quiet: 30_000, recovery: minute, chance: 1 },
  focus: { quiet: minute, recovery: minute, chance: 1 },
  work:  { quiet: minute, recovery: 2 * minute, chance: 1 },
};

// Only successful audio starts enter this bounded, per-situation history.
export function chooseTake(event, history, now, random = Math.random) {
  const group = event.key.split('-')[0], rule = voiceRules[group];
  let elapsed = Infinity;
  for (const [key, entry] of Object.entries(history)) {
    if (!Number.isFinite(entry?.at) || entry.at > now) continue;
    const age = now - entry.at;
    if (age < voiceRules.gap) return;
    if (key === event.key || (rule.shared && key.startsWith(group + '-'))) elapsed = Math.min(elapsed, age);
  }
  if (elapsed < rule.quiet) return;
  const chance = rule.chance * (rule.recovery ? Math.min(1, (elapsed - rule.quiet) / rule.recovery) : 1);
  if (chance < 1 && random() >= chance) return;
  const last = history[event.key];
  const [a,b] = event.takes;
  if (!last) return random() < .5 ? a : b;
  const repeat = last.streak < 2 && random() < .25;
  return (last.id === a.id) === repeat ? a : b;
}

const everyday = {
  'recline-and-yawn': 'life-yawn', 'fall-asleep': 'life-sleep', 'wake-up': 'life-wake',
  'handheld-pickup': 'life-play', 'handheld-dock': 'life-dock', 'headphone-listen': 'life-music',
};

// Only eligible events compete. Keep a single cue, with the first event
// winning ties. Direct touch takes precedence over routine task updates.
const urgent = new Set(['work-check', 'work-stuck', 'work-failed']);
const timerPriority = 4;
function priority(key) {
  if (urgent.has(key)) return 8;
  if (key === 'focus-complete') return 7;
  if (key === 'focus-long') return 6;
  if (key === 'focus-rest' || key === 'focus-done') return 5;
  if (key.startsWith('focus-')) return timerPriority;
  if (key.startsWith('touch-')) return 3;
  if (key.startsWith('work-')) return 2;
  if (key.startsWith('daily-')) return 1;
  return 0;
}

// Check again at the authored frame. The room can change substantially
// between picking up the handheld and the line eight seconds later.
function quietRoom(key, facts) {
  if (facts.workers || facts.pomodoro || facts.focusing || facts.inputBusy ||
      facts.companionRunning || facts.revealing || facts.returnToRoom) return false;
  if (key === 'life-yawn' || key === 'life-music') {
    return facts.ownTime && (key !== 'life-music' || facts.musicPlaying);
  }
  if (facts.ownTime) return false;
  return key !== 'life-sleep' || facts.hour < 6 || facts.hour >= 19;
}

function allowed(event, facts, scene) {
  const key = event.key;
  if (key.startsWith('life-')) return scene.action === event.baseAction && !scene.pending && quietRoom(key, facts);
  if (key.startsWith('work-') && facts.focusing) return key === 'work-check' || key === 'work-stuck';
  return true;
}

function onEntry(scene, facts, out) {
  if (scene.action === 'startup-greeting') {
    if (facts.introduction) return;
    const h = facts.hour;
    return h < 5 || h >= 23 ? 'daily-night' : h < 11 ? 'daily-morning' : h < 17 ? 'daily-noon' : 'daily-evening';
  }
  // The return command can run behind the curtain, before the first visible tick.
  if (scene.action === 'seated-greeting') return out.greet || facts.opening === false ? 'daily-return' : 'daily-again';
  const key = everyday[scene.action];
  if (!key || scene.pending || !quietRoom(key, facts)) return;
  if (key === 'life-dock' && !out.herPlay) return;
  if (key === 'life-wake' && !out.naturalWake) return;
  return key;
}

// Accept the current pose if the event has no dedicated transition (e.g. a
// worker asks for approval while she is still typing). Never force a camera or pose.
const alternatives = {
  'work-check': ['typing','phone-reading','seated-idle'],
  'work-stuck': ['typing','phone-reading','seated-idle'],
  'work-accept': ['phone-putdown'], 'work-continue': ['phone-putdown'],
  'work-cancel': ['seated-idle'], 'work-failed': ['typing','seated-idle'],
  'work-success': ['typing','seated-idle'],
  'focus-start': ['typing'], 'focus-next': ['typing'], 'focus-last': ['idle-to-typing'],
  'focus-done': ['seated-idle'], 'focus-rest': ['typing-to-idle'],
  'focus-long': ['typing-to-idle'], 'focus-complete': ['seated-idle'],
  'focus-resume': ['idle-to-typing'], 'focus-pause': ['typing-to-idle'],
};

function userTask(task, state) {
  if (!task || task.scheduleId || (task.parentSessionId && task.parentSessionId !== state.companionId)) return false;
  const session = state.sessions?.get(task.sessionId);
  return !session?.scheduledWorker && !session?.skillReview && !session?.ownTime;
}

function currentWorker(task, id, state) {
  const current = task?.id ? state.tasks.get(task.id) : task;
  if (!userTask(current, state) || current.runId !== id) return;
  const worker = state.runs.get(id);
  if (!worker || worker.source === 'review' || worker.source === 'notification' ||
      (worker.sessionId && worker.sessionId !== current.sessionId)) return;
  return worker;
}

function outcome(taskId, runId, state) {
  const worker = currentWorker(state.tasks.get(taskId), runId, state);
  if (!worker || worker.stopRequested) return;
  if (worker.status === 'failed') return 'work-failed';
  if (worker.status === 'returned' && (worker.changedFiles || worker.files?.length || worker.writtenFiles?.length))
    return 'work-success';
}

export function reportVoice(run, state, reports = Object.entries(run?.reportedRuns ?? {})) {
  if (run?.source !== 'notification' || (run.status && run.status !== 'returned')) return;
  const results = reports.map(([taskId, runId]) => outcome(taskId, runId, state));
  if (results.includes('work-failed')) return 'work-failed';
  if (!results.includes('work-success') || state.interactions.size) return;
  for (const task of state.tasks.values()) {
    const status = state.runs.get(task.runId)?.status;
    if (userTask(task, state) && (status === 'running' || status === 'queued')) return;
  }
  return 'work-success';
}

export class VoiceDirector {
  constructor(player, { history = {}, save = () => {}, random = Math.random } = {}) {
    this.player = player;
    this.history = history;
    this.save = save;
    this.random = random;
    this.lastHead = -Infinity;
    this.headCount = 0;
    this.lastPause = null;
    this.handled = new Set();
  }

  stop(hiddenAction) {
    // A nap or handheld animation may already be underway when the renderer
    // catches up. Preserve the separate welcome-on-return entry.
    if (everyday[hiddenAction]) this.action = hiddenAction;
    this.cue = null;
    this.starting = null;
    this.player.stop();
    this.lastPause = null;
    this.displays = null;
  }

  // Consume an event before the probability draw, even if it stays silent.
  // This is independent of the A/B history, which tracks audible lines only.
  claim(kind, id) {
    const token = kind + ':' + id;
    if (this.handled.has(token)) return false;
    this.handled.add(token);
    return true;
  }

  // Only a fresh live record can authorize its first presentation. History,
  // snapshots and a later repaint of the same bubble have no callback.
  whenDisplayed(record, show) {
    this.displays ??= new WeakMap();
    this.displays.set(record, show);
  }

  takeDisplay(record) {
    const show = this.displays?.get(record);
    if (show) this.displays.delete(record);
    return show;
  }

  remember(key, id, now) {
    const old = this.history[key];
    this.history[key] = {at:now, id, streak:old?.id === id ? 2 : 1};
    this.save(this.history);
  }

  cancelFocus() {
    if (this.cue?.event.key.startsWith('focus-')) this.cue = null;
  }

  leavePhase() {
    this.lastPause = null;
    this.cancelFocus();
    if (this.starting?.event.key.startsWith('focus-')) this.cancelLead();
  }

  cancelLead() {
    this.player.cancelBeforeStart?.();
    this.starting = null;
  }

  disconnected() {
    this.leavePhase();
    this.displays = null;
    if (this.cue?.event.key.startsWith('work-')) this.cue = null;
    if (this.starting?.event.key.startsWith('work-')) this.cancelLead();
  }

  get touching() {
    return this.player.active && this.playingKey?.startsWith('touch-');
  }

  currentCue(now) {
    if (this.cue && (now > this.cue.expires || !this.cue.valid())) this.cue = null;
    return this.cue;
  }

  blocksChime(now) {
    return this.player.active || this.currentCue(now)?.priority >= timerPriority;
  }

  work(event, previous, state, now) {
    if (event.type === 'interaction') {
      const {id, kind} = event.interaction;
      const task = [...state.tasks.values()].find(t => t.sessionId === event.sessionId);
      if (!userTask(task, state)) return;
      const runId = event.runId ?? task.runId;
      const valid = () => {
        const worker = currentWorker(task, runId, state);
        return state.interactions.has(id) && worker?.status === 'running' && !worker.stopRequested;
      };
      if (!valid() || !this.claim('ask', id)) return;
      const key = kind === 'input' || kind === 'editor' ? 'work-stuck' : 'work-check';
      this.offer(key, now, valid);
      return;
    }
    const {task, run} = event;
    if (event.type !== 'run' || !userTask(task, state) || run?.id !== task.runId || previous === run.status ||
        !['delegation','user','resume'].includes(run.source)) return;
    const current = () => currentWorker(task, run.id, state);
    if (run.status === 'running' && !run.stopRequested && (previous == null || previous === 'queued')) {
      if (!this.claim('start', run.id)) return;
      const key = run.source === 'delegation' ? 'work-accept' : 'work-continue';
      this.offer(key, now, () => {
        const worker = current();
        return worker?.status === 'running' && !worker.stopRequested;
      });
    } else if (run.status === 'stopped' && previous === 'running' && run.stopRequested) {
      if (this.claim('end', run.id)) this.offer('work-cancel', now, () => current()?.status === 'stopped');
    }
  }

  report(run, state, now) {
    // One visible report may cover several workers. A later summary that
    // repeats one of them must not turn it into another announcement.
    const fresh = Object.entries(run.reportedRuns ?? {}).filter(([taskId, id]) =>
      outcome(taskId, id, state) && this.claim('end', id));
    const key = reportVoice(run, state, fresh);
    if (key) this.offer(key, now, () => state.runs.get(run.id) === run && reportVoice(run, state, fresh) === key);
  }

  // At most one short-lived cue for the current event. Missing a cue never
  // results in an audio callback from a late download or a later loop.
  offer(key, now, valid = () => true) {
    const event = this.player.events.get(key);
    if (!event || !valid()) return false;
    const rank = priority(key);
    if (this.currentCue(now)?.priority >= rank) return false;
    if (this.player.active && (!this.playingKey || priority(this.playingKey) >= rank)) return false;
    const take = chooseTake(event, this.history, now, this.random);
    if (!take) return false;
    // A touch starts its expression immediately. A higher cue can still win
    // during the silent lead-in, but never cut a word or replay the loser.
    if (this.player.active) {
      if (!this.player.cancelBeforeStart?.(take.id)) return false;
      this.starting = null;
    }
    const wait = event.sync === 'action' ? take.referenceStartFrame * 1000 / 30 : 0;
    this.cue = {event, take, valid, priority:rank, expires: now + wait + (key.startsWith('work-') ? 8000 : 4500)};
    return true;
  }

  play(now, late = 0) {
    const {event, take} = this.cue;
    this.starting = this.cue;
    this.cue = null;
    const started = this.player.play(take.id, late, () => {
      this.starting = null;
      this.remember(event.key, take.id, now);
    });
    if (started) this.playingKey = event.key;
    else this.starting = null;
    return started;
  }

  touch(action, now, cheek = false) {
    let key;
    if (cheek) key = 'touch-cheek';
    else if (action === 'handheld-play') {
      if (this.gamingTouch) return false;
      this.gamingTouch = true;
      key = 'touch-gaming';
    } else {
      if (now - this.lastHead > 20_000) this.headCount = 0;
      this.lastHead = now;
      this.headCount++;
      if (this.headCount > 2) return false;
      key = this.headCount === 1 ? 'touch-head' : 'touch-again';
    }
    return this.offer(key, now) && this.play(now);
  }

  timer(action, phase, settings, now, previous) {
    // Pause/resume share the work phase ID. They are separate from its
    // entry and from the final boundary, where there is no next phase.
    const paused = this.lastPause;
    if (action === 'settings' && settings.sound) return false;
    if (action === 'pause' && settings.sound && phase?.kind === 'work' && phase.paused) {
      if (paused?.id === phase.id || previous?.paused || (previous && previous.id !== phase.id)) return false;
      this.leavePhase();
      this.lastPause = {id:phase.id, at:now, notified:false};
      return false;
    }
    if (action === 'resume') {
      if (!paused || paused.id !== phase?.id || phase.paused || phase.kind !== 'work') return false;
      this.leavePhase();
      return settings.sound && now - paused.at >= 30_000 && this.claim('resume', phase.id) &&
        this.offer('focus-resume', now);
    }
    if ((action === 'start' || action === 'tick') && phase && !this.claim('phase', phase.id)) return false;
    this.leavePhase();
    if (!settings.sound || phase?.paused) return false;
    if (action === 'start') return phase?.kind === 'work' && phase.round === 1 && this.offer('focus-start', now);
    if (action !== 'tick') return false;
    if (!phase) {
      if (!previous || previous.kind !== 'work' || previous.round !== settings.rounds || previous.paused ||
          !this.claim('complete', previous.id)) return false;
      return this.offer('focus-complete', now);
    }
    if (phase.kind === 'longRest') return this.offer('focus-long', now);
    if (phase.kind === 'rest') return this.offer(this.random() < .5 ? 'focus-done' : 'focus-rest', now);
    if (phase.kind !== 'work' || phase.round <= 1) return false;
    return this.offer(phase.round === settings.rounds ? 'focus-last' : 'focus-next', now);
  }

  step(facts, scene, out) {
    const {now} = facts;
    const entered = scene.action !== this.action;
    this.action = scene.action;
    if (entered && scene.action === 'handheld-play') this.gamingTouch = false;
    if (!facts.audible) { this.stop(); return; }
    // The user can answer a card or interrupt an action in the few frames
    // between the first expression and the first audio sample.
    const lead = this.starting;
    if (lead && (!lead.valid() || !allowed(lead.event, facts, scene))) this.cancelLead();
    if (this.lastPause && !this.lastPause.notified && now - this.lastPause.at >= 2000) {
      const paused = this.lastPause;
      paused.notified = true;
      if (this.claim('pause', paused.id)) this.offer('focus-pause', now, () => this.lastPause === paused);
    }
    if (entered) {
      const key = onEntry(scene, facts, out);
      if (key) this.offer(key, now);
    }
    const cue = this.currentCue(now);
    if (!cue) return;
    const {event, take} = cue, key = event.key;
    if (scene.pending || (scene.touching && cue.priority < timerPriority) || !allowed(event, facts, scene)) {
      this.cue = null;
      return;
    }
    if (scene.action !== event.baseAction) {
      if (cue.entered) this.cue = null;
      else if (alternatives[key]?.includes(scene.action)) this.play(now);
      return;
    }
    cue.entered = true;
    const late = event.sync === 'action' ? scene.frame - take.referenceStartFrame : 0;
    if (late < 0) return;
    if (late > 5) this.cue = null;
    else this.play(now, late);
  }
}
