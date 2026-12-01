// The CRT's radio screen, drawn live: the station card with the current song, or the song list
// in the CRT close-up. Clicks on the curved glass map through its UV to a list row.
import * as T from 'three';

const W = 768, H = 576, S = 2;            // drawn at twice the 384 × 288 station artwork
const ink = '#a8bdb6', dim = '#6f8a8a', frame = '#46616a', accent = '#c98a6a', bg = '#18212b', select = '#2b3d44';
const font = (px, weight = 400) => `${weight} ${px * S}px "Cascadia Mono",Consolas,"Noto Sans SC","Microsoft YaHei",monospace`;
const ROWS = 6, rowTop = 58, rowHeight = 30;

export function createCrtScreen(stage) {
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d');
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  const original = stage.crt.material.uniforms.signal.value;
  const art = original.image;
  stage.crt.material.uniforms.signal.value = texture;
  let state = { mode: 'now', tracks: [], index: -1, playing: false, progress: 0, folder: '' }, hover = -1, scroll = 0;

  function fit(text, max) {
    if (g.measureText(text).width <= max) return text;
    while (text && g.measureText(text + '…').width > max) text = text.slice(0, -1);
    return text + '…';
  }
  function wrap(text, max, lines) {
    const out = []; let line = '';
    for (const ch of text) {
      if (g.measureText(line + ch).width > max) { out.push(line); line = ch.trimStart(); if (out.length === lines) break; }
      else line += ch;
    }
    if (out.length < lines && line) out.push(line);
    if (out.length === lines && out.join('').length < text.length) out[lines - 1] = fit(out[lines - 1] + '…', max);
    return out;
  }
  function chrome(title) {
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    g.strokeStyle = frame; g.lineWidth = S;
    g.beginPath(); g.roundRect(13 * S, 13 * S, 358 * S, 262 * S, 8 * S); g.stroke();
    g.fillStyle = ink; g.font = font(13, 700); g.textBaseline = 'alphabetic';
    g.fillText('MOONGATE  /  FM', 27 * S, 34 * S);
    if (title) { g.fillStyle = accent; g.font = font(11, 700); g.fillText(title, 290 * S, 34 * S); }
    g.fillStyle = frame; g.fillRect(26 * S, 49 * S, 328 * S, S);
  }
  function now() {
    chrome();
    if (art) g.drawImage(art, 26, 67, 117, 117, 26 * S, 67 * S, 117 * S, 117 * S);
    const track = state.tracks[state.index];
    g.fillStyle = ink; g.font = font(19, 700);
    const lines = track ? wrap(track.title, 196 * S, 2) : ['NO', 'SIGNAL'];
    lines.forEach((line, i) => g.fillText(line, 160 * S, (96 + i * 30) * S));
    g.fillStyle = dim; g.font = font(11);
    if (track) g.fillText(fit(track.artist || '', 196 * S), 160 * S, 162 * S);
    // Tuning dial doubles as progress.
    g.fillStyle = frame; g.fillRect(30 * S, 211 * S, 326 * S, S);
    for (let i = 0; i <= 36; i++) { const x = (27 + i * 9) * S; g.fillRect(x, (i % 5 ? 218 : 216) * S, S, (i % 5 ? 6 : 10) * S); }
    const x = (30 + 326 * Math.min(1, state.progress || 0)) * S;
    g.fillStyle = accent; g.beginPath(); g.moveTo(x - 4 * S, 202 * S); g.lineTo(x + 4 * S, 202 * S); g.lineTo(x, 210 * S); g.fill();
    g.fillStyle = dim; g.font = font(11);
    g.fillText('LATE SHIFT', 27 * S, 253 * S);
    g.fillText(track ? (state.playing ? 'STEREO' : 'PAUSED') : 'EMPTY', 280 * S, 253 * S);
  }
  function list() {
    chrome('PLAYLIST');
    const tracks = state.tracks;
    scroll = Math.max(0, Math.min(scroll, Math.max(0, tracks.length - ROWS)));
    g.font = font(12);
    for (let r = 0; r < ROWS; r++) {
      const i = scroll + r, track = tracks[i];
      if (!track) break;
      const y = (rowTop + r * rowHeight) * S;
      if (i === state.index || i === hover) { g.fillStyle = i === state.index ? select : '#212e36'; g.fillRect(26 * S, y, 328 * S, (rowHeight - 4) * S); }
      g.fillStyle = i === state.index ? '#dfeae6' : ink;
      if (i === state.index) { g.fillStyle = accent; g.fillText('▶', 31 * S, y + 18 * S); g.fillStyle = '#dfeae6'; }
      g.fillText(fit(track.title, 260 * S), 48 * S, y + 18 * S);
      g.fillStyle = dim; g.fillText(String(i + 1).padStart(3, '0'), 320 * S, y + 18 * S);
    }
    if (!tracks.length) { g.fillStyle = dim; g.fillText('音乐文件夹里还没有歌', 48 * S, (rowTop + 18) * S); }
    g.fillStyle = frame; g.fillRect(26 * S, 240 * S, 328 * S, S);
    g.fillStyle = dim; g.font = font(11);
    g.fillText(fit(state.folder.split(/[\\/]/).filter(Boolean).pop() || '', 200 * S), 27 * S, 258 * S);
    g.fillText(tracks.length > ROWS ? `${scroll + 1}-${Math.min(tracks.length, scroll + ROWS)} / ${tracks.length}` : `${tracks.length} 首`, 270 * S, 258 * S);
  }
  function draw() { (state.mode === 'list' ? list : now)(); texture.needsUpdate = true; stage.redraw(); }

  const ray = new T.Raycaster(), pointer = new T.Vector2();
  function row(clientX, clientY) {
    const r = stage.renderer.domElement.getBoundingClientRect();
    pointer.set((clientX - r.left) / r.width * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(pointer, stage.camera);
    const hit = ray.intersectObject(stage.crt)[0];
    if (!hit?.uv) return null;
    const y = (1 - hit.uv.y) * 288;
    const index = Math.floor((y - rowTop) / rowHeight);
    return index >= 0 && index < ROWS && scroll + index < state.tracks.length ? scroll + index : -1;
  }
  return {
    update(next) {
      const previous = state;
      state = { ...state, ...next };
      if (state.mode === 'list' && state.index >= 0 &&
          (previous.mode !== state.mode || previous.index !== state.index || previous.tracks !== state.tracks)) {
        scroll = Math.min(Math.max(scroll, state.index - ROWS + 1), state.index);
      }
      draw();
    },
    /** Row index under the pointer: a track, -1 for the glass, null off the screen. */
    hit: row,
    hover(index) { if (index !== hover) { hover = index ?? -1; if (state.mode === 'list') draw(); } },
    scroll(delta) { scroll += delta; if (state.mode === 'list') draw(); },
    dispose() { stage.crt.material.uniforms.signal.value = original; texture.dispose(); },
  };
}
