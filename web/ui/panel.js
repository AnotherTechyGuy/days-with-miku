// One paper surface on the right. Panels register as {render(el, params, nav)}; the shell
// keeps the history for "back", re-renders live panels and reports open/close.
import { escapeHtml as esc } from './markdown.js';

export const icon = id => `<svg class="i"><use href="#${id}"/></svg>`;

export function header({ title, back, sub, right = '', spin }) {
  return `<div class="wh">${back ? `<button class="bk" data-nav="back" title="返回">${icon('back')}</button>` : ''}
    <div class="tb"><b>${esc(title)}${spin ? '<span class="spin"></span>' : ''}</b>${sub ? `<span>${sub}</span>` : ''}</div>
    <div class="ibs">${right}<button class="ib" data-nav="close" title="关闭">${icon('x')}</button></div></div>`;
}

export function createPanel({ panels, onChange }) {
  const ws = document.getElementById('ws');
  let stack = [], cleanup = null;
  const current = () => stack.at(-1);
  function show(swap) {
    cleanup?.(); cleanup = null;
    const top = current();
    if (!top) { ws.hidden = true; ws.innerHTML = ''; onChange(null); return; }
    ws.hidden = false;
    ws.classList.toggle('swap', swap);
    cleanup = panels[top.kind].render(ws, top.params || {}, nav) || null;
    onChange(top);
  }
  const nav = {
    open(kind, params, { replace = false } = {}) {
      const swap = stack.length > 0;
      if (replace || (stack.length && !panels[kind].child)) stack = [];
      stack.push({ kind, params }); show(swap);
    },
    back() { stack.pop(); show(true); },
    close() { stack = []; show(false); },
    refresh() { if (current()) show(true); },
    current,
  };
  ws.addEventListener('click', event => {
    const target = event.target.closest('[data-nav]');
    if (!target) return;
    if (target.dataset.nav === 'back') stack.length > 1 ? nav.back() : nav.close();
    else nav.close();
  });
  return nav;
}
