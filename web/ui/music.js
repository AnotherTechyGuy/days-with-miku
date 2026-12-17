// Music: the user's folder through the desktop, one audio element, the top-right row.
// Song choice happens on the CRT; this module only reports state to whoever draws it, and
// tells the backend what is playing so she knows (memory only there).
import { icon } from './panel.js';

export function trackFrom(file) {
  const name = file.replace(/\.[^.]+$/, '');
  const cut = name.indexOf(' - ');
  if (cut <= 0) return { file, artist: '', title: name };
  const artist = name.slice(0, cut).trim(), title = name.slice(cut + 3).trim();
  // Keep the real filename for playback. Hide the album credit repeated in the title.
  const short = /(?:^|,)STUDY WITH MIKU$/.test(artist) ? title.replace(/ - STUDY WITH MIKU ver\. -$/, '') : title;
  return { file, artist, title: short || title || name };
}

export function createMusic({ desktop, api, onChange, onVolume, sounds, blockSwitch }) {
  const row = document.getElementById('music');
  const audio = new Audio();
  let volume = .5, playlists = [], muteAway = false;
  const output = sounds.output, context = output.context;
  const ducking = context.createGain();
  ducking.connect(output);
  function chime(kind) {
    const gain = ducking.gain, now = context.currentTime;
    gain.cancelAndHoldAtTime(now);
    gain.linearRampToValueAtTime(.25, now + .12);
    gain.setValueAtTime(.25, now + .8);
    gain.linearRampToValueAtTime(1, now + 1.45);
    sounds.chime(kind);
  }
  desktop.pomodoro.onChime(chime);
  const playingPreviews = new Set();
  const applyVolume = () => { audio.volume = volume * (playingPreviews.size ? .15 : 1); };
  let tracks = [], index = -1, folder = '', playableFolder = '', unavailable = false;
  let wantsPlayback = true, request = 0, initialized;
  const listeners = new Set();
  const state = () => ({ tracks, playlists, index, playing: !audio.paused, progress: audio.duration ? audio.currentTime / audio.duration : 0, folder, unavailable });
  let reported = '';
  function report() {
    const track = tracks[index];
    const body = track ? { file: track.file, title: track.title, artist: track.artist || undefined, playing: !audio.paused }
      : { file: '', title: '', playing: false };
    const key = JSON.stringify(body);
    if (key === reported) return;
    reported = key;
    api('/listening', body).catch(() => { reported = ''; });
  }

  // Keep the controls mounted across song changes so focus and release motion survive.
  row.innerHTML = `<span class="tt"><b></b><span></span></span>
    <span class="ctl">
      <button data-m="prev" aria-label="上一首">${icon('prev')}</button>
      <button class="pp" data-m="pp">${icon('play')}</button>
      <button data-m="next" aria-label="下一首">${icon('next')}</button>
    </span>
    <span class="bar"><i></i></span>`;
  const title = row.querySelector('.tt b'), artist = row.querySelector('.tt span');
  const toggleButton = row.querySelector('.pp'), bar = row.querySelector('.bar i');
  function render() {
    const track = tracks[index];
    row.hidden = !track;
    if (!track) return;
    title.textContent = title.title = track.title;
    artist.textContent = artist.title = track.artist;
    artist.hidden = !track.artist;
    toggleButton.setAttribute('aria-label', audio.paused ? '播放' : '暂停');
    toggleButton.querySelector('use').setAttribute('href', audio.paused ? '#play' : '#pause');
    bar.style.width = (state().progress * 100).toFixed(2) + '%';
  }
  function update() {
    render(); onChange(state()); report();
  }
  function select(i) {
    index = i;
    const track = tracks[index];
    if (track) {
      audio.src = '/music/' + encodeURIComponent(track.file);
      void desktop.prefs.set({ track: track.file });
      if (wantsPlayback) return audio.play().catch(() => {});
    } else {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
  }
  function play(i) {
    if (!tracks.length) return;
    wantsPlayback = true;
    const playing = select((i + tracks.length) % tracks.length);
    update();
    return playing;
  }
  function toggle() {
    if (index < 0) return;
    wantsPlayback = audio.paused;
    if (wantsPlayback) void audio.play().catch(() => {}); else audio.pause();
  }
  async function reload() {
    const ticket = ++request;
    initialized ??= desktop.prefs.get().then(prefs => {
      volume = prefs.volume ?? .5;
      muteAway = !!prefs.muteAway;
      sounds.autoMute(muteAway);
      onVolume();
      applyVolume();
      return prefs.track;
    });
    const [listing, remembered] = await Promise.all([desktop.music.list(), initialized]);
    if (ticket !== request) return;
    const previous = tracks, previousIndex = index, sameFolder = playableFolder === listing.folder;
    const nextFiles = listing.files;
    const playlistChanged = nextFiles && (!sameFolder || nextFiles.length !== previous.length || nextFiles.some((file, i) => file !== previous[i].file));
    if (folder === listing.folder && unavailable === !!listing.unavailable && !playlistChanged &&
        JSON.stringify(playlists) === JSON.stringify(listing.playlists)) return;
    playlists = listing.playlists;
    folder = listing.folder;
    unavailable = !!listing.unavailable;
    if (unavailable && !sameFolder) {
      tracks = [];
      select(-1);
    }
    if (playlistChanged) {
      playableFolder = folder;
      tracks = nextFiles.map(trackFrom);
      const names = new Map(nextFiles.map((file, i) => [file, i]));
      const current = previous[previousIndex]?.file;
      const surviving = sameFolder ? names.get(current) : undefined;
      if (surviving !== undefined) index = surviving;
      else if (!tracks.length) select(-1);
      else {
        const successors = sameFolder && current ? [...previous.slice(previousIndex + 1), ...previous.slice(0, previousIndex)] : [];
        const next = successors.map(track => names.get(track.file)).find(i => i !== undefined);
        select(next ?? (!current ? names.get(remembered) : undefined) ?? 0);
      }
    }
    update();
    for (const listener of listeners) listener(state());
  }
  desktop.music.onChanged(() => void reload().catch(() => {}));
  row.addEventListener('click', event => {
    const m = event.target.closest('[data-m]')?.dataset.m;
    if ((m === 'next' || m === 'prev') && blockSwitch()) return;
    if (m === 'pp') toggle();
    if (m === 'next') void play(index + 1);
    if (m === 'prev') void play(audio.currentTime > 3 ? index : index - 1);
  });
  audio.addEventListener('ended', () => void play(index + 1));
  audio.addEventListener('play', update);
  audio.addEventListener('pause', update);
  let tick = 0;
  // Loudness for the desk speaker in the room: an analyser on the same element. Once connected, the
  // element plays through this graph, so it is made on the first play (the window allows autoplay).
  let analyser, bins, peak = .05, bassAverage = 0, lastBeat = 0;
  audio.addEventListener('play', () => {
    if (!analyser) {
      try {
        analyser = context.createAnalyser();
        analyser.fftSize = 1024; analyser.smoothingTimeConstant = .5;
        context.createMediaElementSource(audio).connect(analyser);
        analyser.connect(ducking);
        bins = new Uint8Array(analyser.frequencyBinCount);
        audio.addEventListener('play', () => void context.resume());
      } catch { analyser = null; }
    }
  }, { once: true });
  /** The speaker and CRT share one sample. The frequency bins are reused on the next tick. */
  function level() {
    if (!analyser || audio.paused) return { loud: 0, beat: 0 };
    analyser.getByteFrequencyData(bins);
    const mean = (from, to) => { let sum = 0; for (let i = from; i < to; i++) sum += bins[i]; return sum / (to - from) / 255; };
    const all = mean(1, 200), bass = mean(1, 8);
    peak = Math.max(all, peak * .998, .05);
    let beat = 0;
    const now = performance.now();
    if (bassAverage && bass > bassAverage * 1.25 && bass > .2 && now - lastBeat > 180) {
      beat = Math.min(1, (bass / bassAverage - 1) * 2.5); lastBeat = now;
    }
    bassAverage = bassAverage ? bassAverage * .88 + bass * .12 : bass;
    return { loud: Math.min(1, all / peak), beat, bins, elapsed: audio.currentTime };
  }
  audio.addEventListener('timeupdate', () => {
    bar.style.width = (state().progress * 100).toFixed(2) + '%';
    if (Date.now() - tick > 2000) { tick = Date.now(); onChange(state()); }
  });
  return {
    reload, play, toggle, state, level, chime,
    muteAway: () => muteAway,
    setMuteAway(value) { muteAway = value; sounds.autoMute(value); void desktop.prefs.set({ muteAway: value }); },
    switchPlaylist(step) {
      const i = playlists.findIndex(p => p.folder === folder);
      const next = playlists[(i + step + playlists.length) % playlists.length];
      if (next) return desktop.music.edit('select', next.folder);
    },
    subscribe(listener) { listeners.add(listener); listener(state()); return () => listeners.delete(listener); },
    reconnect() { reported = ''; report(); },
    volume: () => volume,
    duck(playing, source = 'panel') {
      if (playing) playingPreviews.add(source); else playingPreviews.delete(source);
      applyVolume();
    },
    setVolume(value) { volume = value; applyVolume(); onVolume?.(); void desktop.prefs.set({ volume: value }); },
  };
}
