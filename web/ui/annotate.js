// Annotate a finished result in place: select an element, draw, or change text; each mark gets a
// numbered inline note. The notes and one snapshot travel with the next message as context.
import { escapeHtml as esc } from './markdown.js';
import { icon } from './panel.js';

export function createAnnotator({ chat, desktop }) {
  return function annotate(canvas, task) {
    const frame = canvas.querySelector('iframe'), rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const notes = [];
    let tool = 'select', editor = null, hl = null;
    canvas.insertAdjacentHTML('beforeend', `<svg class="ink"></svg><div class="tools">
      ${frame ? `<button class="t on" data-tool="select" data-tip="选择元素">${icon('cursor')}</button>` : ''}
      <button class="t ${frame ? '' : 'on'}" data-tool="pen" data-tip="画笔">${icon('pen')}</button>
      ${frame ? `<button class="t" data-tool="type" data-tip="改文字">${icon('type')}</button>` : ''}
      <span class="sep"></span><button class="t" data-tool="undo" data-tip="撤销">${icon('undo')}</button><span class="n"></span></div>`);
    if (!frame) tool = 'pen';
    canvas.classList.add('mode-' + tool);
    const ink = canvas.querySelector('.ink');
    const offset = () => { const c = canvas.getBoundingClientRect(), f = frame?.getBoundingClientRect() ?? c; return { x: f.left - c.left, y: f.top - c.top }; };

    async function sync() {
      canvas.querySelector('.n').textContent = `${notes.length} 条批注`;
      const ctx = chat.context()?.taskId === task.id ? chat.context() : { taskId: task.id };
      if (!notes.length) { chat.setContext({ ...ctx, notes: undefined, shots: undefined }); return; }
      const texts = notes.map(n => (n.sel ? `[${n.sel}] ` : '') + (n.text || ''));
      chat.setContext({ ...ctx, notes: texts });
      // One snapshot with the numbered marks, attached to the message.
      const r = canvas.getBoundingClientRect();
      const shot = await desktop.files.capture({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }).catch(() => null);
      if (shot && chat.context()?.taskId === task.id) chat.setContext({ ...chat.context(), shots: [shot] });
    }
    function draw() {
      canvas.querySelectorAll('.mark,.pin,.cm.saved').forEach(e => e.remove());
      ink.innerHTML = '';
      [...notes, ...(editor?.fresh ? [editor.note] : [])].forEach((n, i) => {
        if (n.path) ink.insertAdjacentHTML('beforeend', `<path d="${n.path}" fill="none" stroke="#e0a14a" stroke-width="2.5" stroke-linecap="round"/>`);
        else canvas.insertAdjacentHTML('beforeend', `<div class="mark" style="left:${n.r.x - 3}px;top:${n.r.y - 3}px;width:${n.r.w + 6}px;height:${n.r.h + 6}px"></div>`);
        const px = Math.min(n.r.x + n.r.w + 4, canvas.clientWidth - 26), py = Math.max(n.r.y - 10, 4);
        canvas.insertAdjacentHTML('beforeend', `<span class="pin" style="left:${px}px;top:${py}px">${i + 1}</span>`);
        if (n !== editor?.note) canvas.insertAdjacentHTML('beforeend', `<div class="cm saved" data-note="${i}" style="left:${Math.max(4, Math.min(px + 1.9 * rem, canvas.clientWidth - 14 * rem))}px;top:${py - 2}px"><i>${i + 1}</i><span>${esc(n.text || '（没写说明）')}</span></div>`);
      });
    }
    function openEditor(note, fresh) {
      editor?.el.remove();
      const el = document.createElement('div');
      el.className = 'cm open';
      const right = note.r.x + note.r.w + 2.4 * rem, fits = right + 18.5 * rem < canvas.clientWidth;
      el.style.left = Math.max(6, fits ? right : Math.min(note.r.x, canvas.clientWidth - 19 * rem)) + 'px';
      el.style.top = Math.max(6, Math.min(fits ? note.r.y : note.r.y + note.r.h + .8 * rem, canvas.clientHeight - 11 * rem)) + 'px';
      el.innerHTML = `<textarea placeholder="这里怎么改？也可以不写">${esc(note.text || '')}</textarea><div class="ft">${fresh ? '' : '<button class="del">删除</button>'}<button class="cancel">取消</button><button class="add">${fresh ? '添加' : '保存'}</button></div>`;
      canvas.append(el);
      editor = { el, note, fresh };
      const ta = el.querySelector('textarea'); ta.focus();
      const close = () => { el.remove(); editor = null; draw(); };
      const save = () => { note.text = ta.value.trim(); if (fresh) notes.push(note); close(); void sync(); };
      el.querySelector('.add').onclick = save;
      el.querySelector('.cancel').onclick = close;
      el.querySelector('.del')?.addEventListener('click', () => { notes.splice(notes.indexOf(note), 1); close(); void sync(); });
      ta.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save(); if (e.key === 'Escape') { e.stopPropagation(); close(); } });
      draw();
    }
    function setTool(next) {
      if (next === 'undo') {
        const n = notes.pop();
        if (n?.restore) n.restore();
        editor?.el.remove(); editor = null; draw(); void sync(); return;
      }
      canvas.classList.remove('mode-' + tool); tool = next; canvas.classList.add('mode-' + tool);
      canvas.querySelectorAll('.tools [data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === tool));
      hl?.remove(); hl = null;
    }
    canvas.querySelector('.tools').addEventListener('click', e => { const b = e.target.closest('[data-tool]'); if (b) setTool(b.dataset.tool); });
    canvas.addEventListener('click', e => { const s = e.target.closest('.cm.saved'); if (s) openEditor(notes[+s.dataset.note], false); });

    // Elements inside the result page (same origin through the desktop protocol).
    const selector = el => {
      const name = el.tagName.toLowerCase();
      return el.id ? `${name}#${el.id}` : el.classList.length ? `${name}.${[...el.classList].slice(0, 2).join('.')}` : name;
    };
    const rectOf = el => { const r = el.getBoundingClientRect(), o = offset(); return { x: r.left + o.x, y: r.top + o.y, w: r.width, h: r.height }; };
    frame?.addEventListener('load', () => {
      const doc = frame.contentDocument;
      if (!doc) return;
      doc.addEventListener('mousemove', e => {
        if (tool !== 'select' || e.target === doc.documentElement || e.target === doc.body) { hl?.remove(); hl = null; return; }
        const r = rectOf(e.target);
        if (!hl) { hl = document.createElement('div'); hl.className = 'hl'; canvas.append(hl); }
        Object.assign(hl.style, { left: r.x - 3 + 'px', top: r.y - 3 + 'px', width: r.w + 6 + 'px', height: r.h + 6 + 'px' });
        hl.innerHTML = `<em>${esc(selector(e.target))}</em>`;
      });
      doc.addEventListener('click', e => {
        if (tool === 'select') {
          e.preventDefault(); e.stopPropagation();
          hl?.remove(); hl = null;
          openEditor({ sel: selector(e.target), r: rectOf(e.target), text: '' }, true);
        } else if (tool === 'type') {
          const el = e.target; if (el.isContentEditable) return;
          e.preventDefault();
          const from = el.textContent;
          el.contentEditable = 'true'; el.focus();
          el.addEventListener('blur', () => {
            el.contentEditable = 'false';
            const to = el.textContent.trim();
            if (to && to !== from) { notes.push({ sel: selector(el), r: rectOf(el), text: `把「${from.trim().slice(0, 40)}」改成「${to}」`, restore: () => { el.textContent = from; } }); draw(); void sync(); }
            else el.textContent = from;
          }, { once: true });
        }
      }, true);
    });

    // Pen: freehand on the overlay; the note box opens where the stroke ends.
    let pts = null, path = null;
    ink.addEventListener('pointerdown', e => {
      if (tool !== 'pen') return;
      ink.setPointerCapture(e.pointerId);
      const c = canvas.getBoundingClientRect();
      pts = [[e.clientX - c.left, e.clientY - c.top]];
      path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('fill', 'none'); path.setAttribute('stroke', '#e0a14a'); path.setAttribute('stroke-width', '2.5'); path.setAttribute('stroke-linecap', 'round');
      ink.append(path);
    });
    ink.addEventListener('pointermove', e => {
      if (!pts) return;
      const c = canvas.getBoundingClientRect();
      pts.push([e.clientX - c.left, e.clientY - c.top]);
      path.setAttribute('d', 'M' + pts.map(p => p.join(' ')).join('L'));
    });
    ink.addEventListener('pointerup', () => {
      if (!pts) return;
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
      const r = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
      const d = path.getAttribute('d'); pts = null;
      if (r.w + r.h < 8) { path.remove(); return; }
      openEditor({ path: d, r, text: '' }, true);
    });
    draw(); void sync();
  };
}
