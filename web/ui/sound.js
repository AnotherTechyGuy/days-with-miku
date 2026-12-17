// Decode bundled samples once. Nothing is scheduled while waiting for a file.
const ui = { click: .37, open: 1, close: .44, on: .45, off: 2, send: 1.7, receive: .50 };
const voice = { startup: .6, welcome: .6 * .81 };

export function createSounds({ volume, startupVoice }) {
  const ctx = new AudioContext();
  const master = ctx.createGain();
  // The room, music and games share a fade. Timer alerts bypass automatic muting.
  const output = ctx.createGain();
  output.connect(ctx.destination);
  master.connect(output);
  let manualMute = false, autoMute = false, background = false, timer;
  function fade() {
    clearTimeout(timer);
    const silent = manualMute || autoMute && background;
    const apply = () => {
      const now = ctx.currentTime;
      output.gain.cancelAndHoldAtTime(now);
      output.gain.linearRampToValueAtTime(silent ? 0 : 1, now + (silent ? .45 : .65));
    };
    if (silent && !manualMute) timer = setTimeout(apply, 150);
    else apply();
  }
  function chime(kind) {
    if (manualMute) return;
    const notes = kind === 'complete' ? ['on', 'receive', 'on'] :
      kind === 'work' ? ['receive', 'on'] : ['on', 'receive'];
    void ctx.resume();
    const level = ctx.createGain();
    level.gain.value = 1.55;
    level.connect(ctx.destination);
    notes.forEach((key, i) => {
      const sample = samples.get(key);
      if (!sample) return;
      const source = ctx.createBufferSource();
      source.buffer = sample.buffer;
      source.playbackRate.value = kind === 'work' ? .85 + .2*i : kind === 'complete' ? .8 + .15*i : 1 - .22*i;
      source.connect(level);
      source.start(ctx.currentTime + .12 + i * .23);
    });
  }
  const samples = new Map();
  for (const [group, levels] of [['ui', ui], ['voice', voice]]) {
    for (const [name, gain] of Object.entries(levels)) {
      if (group === 'voice' && name !== startupVoice) continue;
      const url = new URL('../media/' + group + '/' + name + '.wav', import.meta.url);
      void fetch(url).then(r => {
        if (!r.ok) throw Error(String(r.status));
        return r.arrayBuffer();
      }).then(data => ctx.decodeAudioData(data)).then(buffer => {
        const level = ctx.createGain();
        level.gain.value = gain;
        level.connect(master);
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
    syncVolume, output, chime,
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
