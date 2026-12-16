import { escapeHtml as esc } from './markdown.js';
import { icon } from './panel.js';

export const helpIcon = (label, text = '') =>
  `<button class="ib field-help" type="button" aria-label="${esc(label)}" data-help="${esc(text)}">${icon('info')}</button>`;

export function positionPaperTip(tip, box) {
  const { width, height } = tip.getBoundingClientRect();
  const gap = parseFloat(getComputedStyle(tip).paddingTop);
  const below = box.bottom + gap;
  const top = below + height <= innerHeight - gap ? below : box.top - height - gap;
  tip.style.left = Math.max(gap, Math.min(box.left, innerWidth - width - gap)) + 'px';
  tip.style.top = Math.max(gap, Math.min(top, innerHeight - height - gap)) + 'px';
}

// Delegated labels and descriptions also work for controls rendered after navigation.
export function installTooltips() {
  const tip = document.createElement('div');
  tip.className = 'control-tip';
  tip.setAttribute('aria-hidden','true'); // The control already has an accessible name.
  const help = document.createElement('div');
  help.className = 'field-help-tip';
  help.id = 'settings-help-tip';
  help.setAttribute('popover', 'manual');
  help.setAttribute('role', 'tooltip');
  const tokens = getComputedStyle(document.documentElement);
  const delay = name => parseFloat(tokens.getPropertyValue(name));
  let current, timer, exit, pinned, last = -Infinity;
  const visible = el => el?.isConnected && !el.closest('[inert]') && el.checkVisibility() && !el.matches(':disabled,[hidden]');
  const observer = new ResizeObserver(() => { if (!visible(current)) hide(); });
  const changes = new MutationObserver(() => {
    if (!visible(current)) hide();
    else if (help.matches(':popover-open') && current.dataset.help !== help.textContent) showHelp(current);
  });
  function hide() {
    if (!current) return;
    clearTimeout(timer);
    clearTimeout(exit);
    if (tip.isConnected) last = performance.now();
    tip.remove();
    if (help.matches(':popover-open')) help.hidePopover();
    if (current.getAttribute('aria-describedby') === help.id) current.removeAttribute('aria-describedby');
    observer.disconnect();
    changes.disconnect();
    current = null;
    pinned = false;
  }
  function showHelp(el) {
    if (!visible(el) || !el.dataset.help || document.querySelector('#tour[open]')) return hide();
    help.textContent = el.dataset.help;
    if (!help.matches(':popover-open')) {
      (el.closest('dialog,:popover-open') || document.body).append(help);
      help.showPopover();
      el.setAttribute('aria-describedby', help.id);
    }
    positionPaperTip(help, el.getBoundingClientRect());
    observer.observe(el);
  }
  function show(el) {
    if (el.hasAttribute('data-help')) return showHelp(el);
    if (!visible(el) || document.querySelector('#tour[open]')) return hide();
    tip.textContent = el.dataset.tip || el.ariaLabel;
    (el.closest('dialog,:popover-open') || document.body).append(tip);
    const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    const gap = parseFloat(getComputedStyle(tip).marginTop);
    let x = r.left + (r.width-w)/2, y = r.top - h - gap;
    if (el.matches('.rb')) {
      x = r.left - w - 2*gap;
      y = r.top + (r.height-h)/2;
    } else if (y < gap || el.closest('.result-bar,.file-actions,.wh,#connection header,.pdf-controls')) {
      y = r.bottom + gap;
    }
    tip.style.left = Math.max(0,Math.min(x-gap,innerWidth-w-2*gap)) + 'px';
    tip.style.top = Math.max(0,Math.min(y-gap,innerHeight-h-2*gap)) + 'px';
    observer.observe(el);
  }
  function start(el) {
    hide();
    current = el;
    changes.observe(document.body, { childList: true, subtree: true, attributes: true,
      attributeFilter: ['data-help', 'disabled', 'hidden', 'inert', 'open'] });
  }
  function enter(event) {
    if (current?.contains(event.target) || help.contains(event.target)) {
      clearTimeout(exit);
      if (event.type === 'focusin' && current?.matches('[data-help]:focus-visible')) { clearTimeout(timer); showHelp(current); }
      return;
    }
    const el = event.target.closest('button[aria-label],summary[aria-label]');
    if (!visible(el) || el.closest('#tour') || el.hasAttribute('title') || !el.matches('.chat-open,.changes-tab,:has(>svg.i)')) return;
    const keyboard = event.type === 'focusin';
    if (keyboard && !el.matches(':focus-visible')) return;
    start(el);
    if (keyboard) return show(el);
    const recent = performance.now()-last < delay('--tip-delay');
    timer = setTimeout(() => show(el), delay(recent ? '--tip-next' : '--tip-delay'));
  }
  function leave(event) {
    if (!current || !(current.contains(event.target) || help.contains(event.target))) return;
    if (current.contains(event.relatedTarget) || help.contains(event.relatedTarget)) return;
    if (event.type === 'focusout') return hide();
    if (pinned || current.matches('[data-help]:focus-visible')) return;
    if (help.matches(':popover-open')) exit = setTimeout(hide, delay('--duration-normal'));
    else hide();
  }
  document.addEventListener('pointerover',enter);
  document.addEventListener('pointerout',leave);
  document.addEventListener('focusin',enter);
  document.addEventListener('focusout',leave);
  document.addEventListener('click', event => {
    const anchor = event.target.closest('[data-help]');
    if (visible(anchor)) {
      if (current === anchor && pinned) return hide();
      if (current !== anchor) start(anchor);
      clearTimeout(timer);
      pinned = true;
      showHelp(anchor);
    } else if (!help.contains(event.target)) hide();
  }, true);
  document.addEventListener('pointerdown', event => {
    if (!event.target.closest('[data-help]') && !help.contains(event.target)) hide();
  }, true);
  document.addEventListener('keydown', event => {
    if (!current) return;
    if (event.key === 'Escape' && current.hasAttribute('data-help')) {
      if (help.matches(':popover-open')) { event.preventDefault(); event.stopPropagation(); }
      hide();
    } else if (!current.hasAttribute('data-help')) hide();
  }, true);
  document.addEventListener('scroll', event => { if (event.target !== help) hide(); }, true);
  document.addEventListener('toggle', event => { if (event.target !== help && !visible(current)) hide(); }, true);
  window.addEventListener('blur',hide);
  window.addEventListener('resize',hide);
}
