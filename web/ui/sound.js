// Decode bundled samples once. Nothing is scheduled while waiting for a file.
const ui = { click: .37, open: 1, close: .44, on: .45, off: 2, send: 1.7, receive: .50 };
const alerts = { SeDeviceFound_Dtt: 4.75, SeDialogOpen_Accent: 2.8 };
const voice = { startup: .6, welcome: .6 * .81 };

export function createSounds({ volume, startupVoice }) {
  const ctx = new AudioContext();
  const master = ctx.createGain();
  // The room, music and games share a fade. Timer alerts bypass automatic muting.
  const output = ctx.createGain();
  output.connect(ctx.destination);
  master.connect(output);
  const voiceOutput = ctx.createGain();
  voiceOutput.gain.value = .6;
  voiceOutput.connect(master);
  let manualMute = false, autoMute = false, background = false, timer;
  let fadingTo;
  function fade() {
    const silent = manualMute || autoMute && background;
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
    if (silent && !manualMute) timer = setTimeout(apply, 150);
    else apply();
  }
  function chime(kind) {
    const sample = samples.get(kind === 'work' ? 'SeDialogOpen_Accent' : 'SeDeviceFound_Dtt');
    if (manualMute || !sample) return false;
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
    syncVolume, output, chime, voiceOutput,
    canSpeak: () => !speaking && !hidden() && !manualMute && !(autoMute && background) && volume() > 0,
    audioState(state) { manualMute = state.muted; background = state.background; fade(); },
    autoMute(value) { autoMute = value; fade(); },
    play(name) {
      const sample = samples.get(name);
      if (!sample || hidden() || !volume()) return;
      const isVoice = Object.hasOwn(voice, name);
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
        source.onended = () => { speaking = undefined; };
      }
      source.start();
      return true;
    },
  };
}
