// Decode bundled samples once. Nothing is scheduled while waiting for a file.
const ui = { click: .74, open: 1.4, close: .62, on: .63, off: 2.8, send: 2.4, receive: .70, touch: .68, crt: 1.15 };
const alerts = { SeDeviceFound_Dtt: 4.75, SeDialogOpen_Accent: 2.8 };
const voice = { startup: .94, welcome: .76 };

export function createSounds({ volume, startupVoice }) {
  const ctx = new AudioContext();
  const master = ctx.createGain();
  // The room, music and games share a fade. Timer alerts bypass automatic muting.
  const output = ctx.createGain();
  output.connect(ctx.destination);
  master.connect(output);
  const voiceOutput = ctx.createGain();
  voiceOutput.gain.value = .94;
  voiceOutput.connect(master);
  // Independent from chime ducking so simultaneous releases cannot cancel each other.
  const musicOutput = ctx.createGain();
  musicOutput.gain.value = .45;
  musicOutput.connect(output);
  function duckVoice(active) {
    const now = ctx.currentTime;
    musicOutput.gain.cancelAndHoldAtTime(now);
    musicOutput.gain.linearRampToValueAtTime(active ? .45 * .45 : .45, now + (active ? .1 : .6));
  }
  let timer, fadingTo;
  function audioState({ muteAway, background }) {
    const silent = muteAway && background;
    if (fadingTo === silent) return;
    fadingTo = silent;
    clearTimeout(timer);
    const apply = () => {
      const now = ctx.currentTime;
      output.gain.cancelAndHoldAtTime(now);
      // cancelAndHold may leave an old, already finished ramp as the last event.
      output.gain.setValueAtTime(output.gain.value, now);
      output.gain.linearRampToValueAtTime(silent ? 0 : 1, now + (silent ? .45 : .65));
    };
    if (silent) timer = setTimeout(apply, 150);
    else apply();
  }
  function chime(kind) {
    const sample = samples.get(kind === 'work' ? 'SeDialogOpen_Accent' : 'SeDeviceFound_Dtt');
    if (!sample) return false;
    void ctx.resume();
    const source = ctx.createBufferSource();
    source.buffer = sample.buffer;
    source.connect(sample.level);
    source.start(ctx.currentTime + .12);
    return true;
  }
  const samples = new Map();
  for (const [group, levels] of [['ui', ui], ['voice', voice], ['ui', alerts]]) {
    for (const [name, gain] of Object.entries(levels)) {
      if (group === 'voice' && name !== startupVoice) continue;
      const url = new URL('../media/' + group + '/' + name + '.wav', import.meta.url);
      void fetch(url).then(r => {
        if (!r.ok) throw Error(String(r.status));
        return r.arrayBuffer();
      }).then(data => ctx.decodeAudioData(data)).then(buffer => {
        const level = ctx.createGain();
        level.gain.value = gain;
        level.connect(levels === alerts ? ctx.destination : master);
        samples.set(name, { buffer, level });
      }).catch(error => console.warn('音频加载失败', name, error));
    }
  }

  // A message arriving just after a button click still needs its own cue.
  const last = { control: -Infinity, send: -Infinity, receive: -Infinity };
  let speaking;
  const hidden = () => document.hidden || document.body.classList.contains('away');
  function syncVolume() {
    master.gain.value = Math.min(1, volume() * 1.6);
  }
  document.addEventListener('visibilitychange', syncVolume);
  return {
    syncVolume, output, chime, voiceOutput, musicOutput, duckVoice,
    canSpeak: () => !speaking && !hidden(),
    audioState,
    play(name, onVoiceEnd) {
      const sample = samples.get(name);
      const isVoice = Object.hasOwn(voice, name);
      if (!sample || hidden() || (!isVoice && !volume())) return;
      if (isVoice) {
        if (speaking) return;
      } else {
        const now = performance.now();
        const key = name === 'send' || name === 'receive' ? name : 'control';
        if (now - last[key] < 40) return;
        last[key] = now;
      }
      syncVolume();
      if (ctx.state === 'suspended') void ctx.resume();
      const source = ctx.createBufferSource();
      source.buffer = sample.buffer;
      source.connect(sample.level);
      if (isVoice) {
        speaking = source;
        duckVoice(true);
        source.onended = () => { speaking = undefined; duckVoice(false); onVoiceEnd?.(Date.now()); };
      }
      source.start();
      return true;
    },
  };
}
