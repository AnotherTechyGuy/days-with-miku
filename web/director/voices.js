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

function onEntry(scene, facts, out) {
  if (scene.action === 'startup-greeting') {
    if (facts.introduction) return;
    const h = facts.hour;
    return h < 5 || h >= 23 ? 'daily-night' : h < 11 ? 'daily-morning' : h < 17 ? 'daily-noon' : 'daily-evening';
  }
  // The return command can run behind the curtain, before the first visible tick.
  if (scene.action === 'seated-greeting') return out.greet || facts.opening === false ? 'daily-return' : 'daily-again';
  if (facts.workers || facts.pomodoro || scene.pending) return;
  const key = everyday[scene.action];
  if (key === 'life-sleep' && facts.hour >= 6 && facts.hour < 19) return;
  if (key === 'life-dock' && !out.herPlay) return;
  if (key === 'life-music' && !facts.musicPlaying) return;
  if (key === 'life-wake' && (facts.companionRunning || facts.ownTime)) return;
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

export function reportVoice(run, state) {
  if (run?.source !== 'notification' || !run.reportedRuns) return;
  let delivered = false;
  for (const [taskId, runId] of Object.entries(run.reportedRuns)) {
    const task = state.tasks.get(taskId), worker = state.runs.get(runId);
    if (!worker || task?.runId !== runId || task.scheduleId) continue;
    if (worker.status === 'failed') return 'work-failed';
    if (worker.status === 'returned' && (worker.changedFiles || worker.files?.length || worker.writtenFiles?.length)) delivered = true;
  }
  if (delivered && !state.interactions.size) return 'work-success';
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
  }

  stop() {
    this.cue = null;
    this.player.stop();
    this.lastPause = null;
  }

  remember(key, id, now) {
    const old = this.history[key];
    this.history[key] = {at:now, id, streak:old?.id === id ? 2 : 1};
    this.save(this.history);
  }

  cancelFocus() {
    if (this.cue?.event.key.startsWith('focus-')) this.cue = null;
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
      if (!task || task.scheduleId) return;
      const key = kind === 'input' || kind === 'editor' ? 'work-stuck' : 'work-check';
      this.offer(key, now, () => state.interactions.has(id));
      return;
    }
    const {task, run} = event;
    if (event.type !== 'run' || !task || task.scheduleId || run?.id !== task.runId || previous === run.status) return;
    if (run.status === 'running') {
      const key = run.source === 'delegation' ? 'work-accept' : 'work-continue';
      this.offer(key, now, () => state.runs.get(run.id)?.status === 'running');
    } else if (run.status === 'stopped' && previous === 'running' && run.stopRequested) {
      this.offer('work-cancel', now);
    }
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
    if (this.player.active && !this.player.cancelBeforeStart?.(take.id)) return false;
    const wait = event.sync === 'action' ? take.referenceStartFrame * 1000 / 30 : 0;
    this.cue = {event, take, valid, priority:rank, expires: now + wait + (key.startsWith('work-') ? 8000 : 4500)};
    return true;
  }

  play(now, late = 0) {
    const {event, take} = this.cue;
    this.cue = null;
    const started = this.player.play(take.id, late, () => this.remember(event.key, take.id, now));
    if (started) this.playingKey = event.key;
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

  timer(action, phase, settings, now) {
    if (action !== 'tick' || !settings.sound) this.cancelFocus();
    const paused = this.lastPause;
    this.lastPause = null;
    if (!settings.sound) return false;
    if (action === 'pause' && phase?.kind === 'work' && phase.paused) {
      this.lastPause = {id:phase.id, at:now, notified:false};
      return false;
    }
    let key;
    if (action === 'resume' && paused && paused.id === phase?.id && now-paused.at >= 30_000) key = 'focus-resume';
    if (action === 'start' && phase?.kind === 'work') key = 'focus-start';
    if (action === 'tick') {
      if (!phase) key = 'focus-complete';
      else if (phase.kind === 'rest') key = this.random() < .5 ? 'focus-done' : 'focus-rest';
      else if (phase.kind === 'longRest') key = 'focus-long';
      else if (phase.kind === 'work') key = phase.round === settings.rounds ? 'focus-last' : 'focus-next';
    }
    return !!key && this.offer(key, now);
  }

  step(facts, scene, out) {
    const {now} = facts;
    const entered = scene.action !== this.action;
    this.action = scene.action;
    if (entered && scene.action === 'handheld-play') this.gamingTouch = false;
    if (!facts.audible) { this.stop(); return; }
    if (this.lastPause && !this.lastPause.notified && now - this.lastPause.at >= 2000) {
      this.lastPause.notified = true;
      this.offer('focus-pause', now);
    }
    if (entered) {
      const key = onEntry(scene, facts, out);
      if (key) this.offer(key, now);
    }
    const cue = this.currentCue(now);
    if (!cue) return;
    const {event, take} = cue, key = event.key;
    if (scene.pending || (scene.touching && cue.priority < timerPriority) ||
        (key.startsWith('life-') && (facts.workers || facts.pomodoro || (key === 'life-music' && !facts.musicPlaying)))) {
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
