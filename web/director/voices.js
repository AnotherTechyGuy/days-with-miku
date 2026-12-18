import { roomDay } from './director.js';

const workGap = 5 * 60_000;
const gestures = {
  'recline-and-yawn': 'life-yawn', 'headphone-listen': 'life-music', 'chin-rest': 'life-chin',
};
const handheld = new Set(['life-play', 'life-dock']);

// Pick the recording separately from deciding whether this opportunity speaks.
export function chooseTake(event, history, random = Math.random) {
  const [a,b] = event.takes;
  const last = history[event.key];
  if (!last) return random() < .5 ? a : b;
  const repeat = last.streak < 2 && random() < .25;
  return (last.id === a.id) === repeat ? a : b;
}

function onEntry(action, facts, out) {
  if (action === 'startup-greeting') {
    if (facts.introduction) return;
    const h = facts.hour;
    return h < 5 || h >= 23 ? 'daily-night' : h < 11 ? 'daily-morning' : h < 17 ? 'daily-noon' : 'daily-evening';
  }
  if (action === 'seated-greeting') return out.greet || !facts.opening ? 'daily-return' : 'daily-again';
  if (action === 'handheld-pickup') return 'life-play';
  if (action === 'handheld-dock' && out.herPlay) return 'life-dock';
  if (action === 'wake-up' && out.naturalWake) return 'life-wake';
  return gestures[action];
}

// A live event can coincide with either side of its normal transition.
// These are compatible poses only. Never command a different action.
const alternatives = {
  'work-accept': ['phone-reading','phone-putdown','idle-to-typing','phone-to-typing'],
  'work-continue': ['phone-reading','phone-putdown','idle-to-typing','phone-to-typing'],
  'work-success': ['typing','seated-idle','typing-to-idle'],
  'focus-start': ['typing'], 'focus-next': ['typing'], 'focus-last': ['idle-to-typing'],
  'focus-done': ['seated-idle'], 'focus-rest': ['typing-to-idle'],
  'focus-long': ['typing-to-idle'], 'focus-complete': ['seated-idle'],
  'focus-resume': ['idle-to-typing'], 'focus-pause': ['typing-to-idle'],
};

function userTask(task, state) {
  if (!task || task.scheduleId || (task.parentSessionId && task.parentSessionId !== state.companionId)) return false;
  const session = state.sessions.get(task.sessionId);
  return !session?.scheduledWorker && !session?.skillReview && !session?.ownTime;
}

function liveTasks(state) {
  const live = [];
  for (const task of state.tasks.values()) {
    const run = state.runs.get(task.runId);
    if (userTask(task, state) && (run?.status === 'running' || run?.status === 'queued')) live.push(run);
  }
  return live;
}

export class VoiceDirector {
  constructor(player, { history = {}, save = () => {}, random = Math.random } = {}) {
    this.player = player;
    this.history = history;
    this.save = save;
    this.random = random;
    this.lastHead = -Infinity;
    this.typing = {};
    this.lastEnd = -Infinity;
    const now = Date.now();
    // Keep the small per-line history, never a log of event or task IDs.
    for (const [key, item] of Object.entries(history)) {
      const takes = player.events.get(key)?.takes;
      if (!Number.isFinite(item?.at) || !(takes?.some(t => t.id === item.id) || key === 'daily-intro')) {
        delete history[key];
      } else {
        // Migrate the previous per-situation record without its old shared cooldown.
        if (!item.day && (key.startsWith('daily-') || handheld.has(key))) {
          item.day = roomDay(item.at);
          if (handheld.has(key)) item.skip = true;
        }
        if (Number.isFinite(item.end) && item.at <= now && item.end - item.at <= 5000)
          this.lastEnd = Math.max(this.lastEnd, item.end);
      }
    }
  }

  stop(hiddenAction) {
    if (hiddenAction && hiddenAction !== 'seated-greeting') this.action = hiddenAction;
    this.cue = this.starting = this.pause = null;
    this.player.stop();
  }

  cancel(kind) {
    if (this.cue?.event.key.startsWith(kind)) this.cue = null;
    if (this.starting?.event.key.startsWith(kind)) {
      this.player.cancelBeforeStart();
      this.starting = null;
    }
  }

  disconnected() {
    this.cancel('focus-');
    this.cancel('work-');
    this.pause = this.phase = this.batch = null;
  }

  remember(key, id, now, end) {
    const last = this.history[key];
    const item = {at:now, end, id, streak:last?.id === id ? 2 : 1};
    if (key.startsWith('daily-') || handheld.has(key)) item.day = roomDay(now);
    if (handheld.has(key)) item.skip = true;
    if (key.startsWith('focus-')) {
      item.group = this.group;
      item.round = this.phase?.round;
    }
    this.history[key] = item;
    this.lastEnd = end;
    this.save(this.history);
  }

  free(key, now) {
    const gap = key === 'touch-gaming' ? 2000 : 3000;
    return !this.player.active && now - this.lastEnd >= gap;
  }

  // Only a cue tied to the current action can span ticks. Busy arrivals
  // are discarded at the source, including during the silent lead-in.
  offer(key, now, valid = () => true) {
    const event = this.player.events.get(key);
    if (!event || this.cue || !this.free(key, now) || !valid()) return false;
    const last = this.history[key];
    if (key.startsWith('daily-') && last?.day === roomDay(now)) return false;
    if (key.startsWith('work-')) {
      const keys = key === 'work-success' ? [key] : ['work-accept','work-continue'];
      if (keys.some(k => this.history[k]?.at <= now && now - this.history[k].at < workGap)) return false;
    }
    this.cue = {event, take:chooseTake(event, this.history, this.random), valid};
    return true;
  }

  // First in each typing stretch / handheld day, then miss once and draw
  // 1 in 4 until the next hit. Mean repeat distance = 1 + 4 opportunities.
  occasional(key, now) {
    const daily = handheld.has(key);
    const last = daily ? this.history[key] : this.typing[key];
    if (!last || (daily && last.day !== roomDay(now))) return true;
    if (!last.skip) return this.random() < .25;
    last.skip = false;
    if (daily) this.save(this.history);
    return false;
  }

  play(now, late = 0) {
    const cue = this.cue;
    this.cue = null;
    const {event, take} = cue;
    const key = event.key;
    const gesture = gestures[event.baseAction] === key;
    if (!this.free(key, now) || ((gesture || handheld.has(key)) && !this.occasional(key, now))) return false;
    this.starting = cue;
    const started = this.player.play(take.id, late, duration => {
      this.starting = null;
      if (gesture) this.typing[key] = {skip:true};
      this.remember(key, take.id, now, now + duration);
    }, end => {
      this.lastEnd = this.history[key].end = end;
      this.save(this.history);
    });
    if (!started) this.starting = null;
    return started;
  }

  touch(action, now) {
    let key = 'touch-gaming';
    if (action !== 'handheld-play') {
      const gap = now - this.lastHead;
      this.lastHead = now;
      if (gap >= 8000) {
        this.headCount = 1;
        key = 'touch-head';
      } else {
        if (this.headCount >= 3) return false;
        this.headCount = gap > 4500 ? 1 : this.headCount + 1;
        if (this.headCount !== 3) return false;
        key = 'touch-again';
      }
    }
    return this.offer(key, now) && this.play(now);
  }

  // Only the first running worker and final delivery of the current batch
  // can speak. A command receipt or a repeated summary is not a new batch.
  work(event, previous, state, now, eligible) {
    const {task, run} = event;
    if (!run || previous === run.status) return;
    if (run.source === 'notification') {
      if (run.status !== 'returned' || !this.batch?.closed || !this.batch.lastId) return;
      const reports = Object.entries(run.reportedRuns ?? {});
      // An earlier worker's delayed report can arrive after the last worker finishes.
      if (!reports.some(([,id]) => id === this.batch.lastId)) return;
      const batch = this.batch;
      this.batch = null;
      if (!eligible || batch.failed || !batch.delivered) return;
      const valid = () => !state.interactions.size && !liveTasks(state).length &&
        reports.every(([taskId,id]) => state.tasks.get(taskId)?.runId === id &&
          state.runs.get(id)?.status === 'returned' && !state.runs.get(id).stopRequested);
      this.offer('work-success', now, valid);
      return;
    }
    if (!userTask(task, state) || task.runId !== run.id || run.sessionId !== task.sessionId ||
        !['delegation','user','resume'].includes(run.source)) return;
    if (run.status === 'running' && !run.stopRequested && (previous == null || previous === 'queued')) {
      const first = !this.batch || this.batch.closed;
      if (first) this.batch = {delivered:false, failed:false, closed:false};
      if (!first || !eligible || liveTasks(state).some(r => r.id !== run.id && r.status === 'running')) return;
      this.offer(run.source === 'delegation' ? 'work-accept' : 'work-continue', now, () => {
        const current = state.runs.get(run.id);
        return state.tasks.get(task.id)?.runId === run.id && current?.status === 'running' && !current.stopRequested;
      });
    } else if (this.batch && !this.batch.closed && run.status !== 'queued' && run.status !== 'running') {
      if (previous === 'running') {
        this.batch.lastId = run.id;
        if (run.status !== 'returned' || run.stopRequested) this.batch.failed = true;
        else if (run.changedFiles || run.files?.length || run.writtenFiles?.length) this.batch.delivered = true;
      }
      this.batch.closed = !liveTasks(state).length;
    }
  }

  // Consume only actual transitions. The original chime has its own listener.
  timer({state, action, transitioned}, now, visible) {
    if (!state) return;
    const {phase, group, settings} = state;
    const previous = this.phase;
    this.phase = phase;
    this.group = group?.startedAt;
    if (phase?.kind === 'work' && !phase.paused && (!previous || previous.paused || previous.id !== phase.id)) {
      if (this.cue && !this.cue.event.key.startsWith('focus-')) this.cue = null;
      if (this.starting && !this.starting.event.key.startsWith('focus-')) this.cancel(this.starting.event.key);
    }
    if (action === 'settings' && !settings.sound) {
      this.pause = null;
      this.cancel('focus-');
    }
    if (phase?.id === previous?.id && phase?.paused === previous?.paused) return;
    const paused = this.pause;
    this.pause = null;
    this.cancel('focus-');
    if (!settings.sound || !visible) return;
    const sameGroup = key => this.group != null && this.history[key]?.group === this.group;
    if (action === 'pause' && phase?.kind === 'work' && phase.paused && previous?.id === phase.id) {
      this.pause = {at:now, id:phase.id, checked:sameGroup('focus-pause')};
      return;
    }
    if (phase?.paused) return;
    if (action === 'resume') {
      if (paused && phase?.id === paused.id && now - paused.at >= 30_000 && !sameGroup('focus-resume'))
        this.offer('focus-resume', now);
      return;
    }
    if (action === 'start' && phase?.round === 1 && phase.kind === 'work') {
      this.offer('focus-start', now);
      return;
    }
    if (action !== 'tick' || !transitioned || !previous || previous.paused) return;
    if (!phase) {
      if (previous.kind === 'work' && previous.round === settings.rounds) this.offer('focus-complete', now);
    } else if (phase.kind === 'longRest') this.offer('focus-long', now);
    else if (phase.kind === 'rest') {
      if (this.random() < .70) this.offer(this.random() < .5 ? 'focus-done' : 'focus-rest', now);
    } else if (phase.kind === 'work' && phase.round > 1) {
      if (phase.round === settings.rounds) this.offer('focus-last', now);
      else if (!(sameGroup('focus-next') && this.history['focus-next'].round === phase.round - 1) &&
               this.random() < .30) this.offer('focus-next', now);
    }
  }

  step(facts, scene, out) {
    const {now} = facts;
    const entered = this.action !== scene.action;
    this.action = scene.action;
    if (entered && scene.action !== 'typing' && !gestures[scene.action]) this.typing = {};
    if (!facts.visible) { this.stop(); return; }

    const allowed = ({event, valid}) => {
      if (facts.focusing && !event.key.startsWith('focus-')) return false;
      if (event.key === 'life-music' && !facts.musicPlaying) return false;
      if (event.key.startsWith('life-') && (scene.pending || scene.action !== event.baseAction)) return false;
      return valid();
    };
    if (this.starting && !allowed(this.starting)) this.cancel(this.starting.event.key);
    if (this.cue && !allowed(this.cue)) this.cue = null;
    if (this.pause && !this.pause.checked && now - this.pause.at >= 2000) {
      this.pause.checked = true;
      this.offer('focus-pause', now);
    }
    if (entered && !scene.pending && !facts.focusing) {
      const key = onEntry(scene.action, facts, out);
      if (key && (key !== 'life-music' || facts.musicPlaying)) this.offer(key, now);
    }
    if (!this.cue) return;
    const {event, take} = this.cue;
    if (scene.pending || scene.touching) { this.cue = null; return; }
    if (scene.action !== event.baseAction) {
      if (alternatives[event.key]?.includes(scene.action)) this.play(now);
      else this.cue = null;
      return;
    }
    const late = event.sync === 'action' ? scene.frame - take.referenceStartFrame : 0;
    if (late < 0) return;
    if (late > 5) this.cue = null;
    else this.play(now, late);
  }
}
