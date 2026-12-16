const controls = '#music, .rail, #chat-open, .focus-strip';
const blockers = 'dialog[open], :popover-open, .cm.open, #focus-panel:not([hidden]), .focus-error:not([hidden]), #tour-hint:not([hidden]), #chat-peek:not([hidden]) .sys';

export function focusIdle(store) {
  const body = document.body, pointers = new Set();
  let active = false, timer, composing = false, enabled = false;
  function eligible() {
    return active && !document.hidden && body.dataset.shot === 'main' && !store.state.interactions.size &&
      !body.matches('.away,.panel-open,.opening,.ui-hidden,.offline,.chat-full') &&
      !document.querySelector('#chat:not(.closed), ' + blockers);
  }
  function held() {
    return composing || pointers.size ||
      document.querySelector(controls.split(', ').map(target => target + ':hover').join(',')) ||
      document.activeElement?.matches(':focus-visible') && document.activeElement.closest(controls);
  }
  function reveal() {
    clearTimeout(timer);
    body.removeAttribute('data-focus-idle');
    if (enabled && !held()) timer = setTimeout(() => {
      if (eligible() && !held()) body.dataset.focusIdle = '';
    }, 5000);
  }
  function sync() {
    const next = !!eligible();
    if (enabled !== next) { enabled = next; reveal(); }
  }
  const observer = new MutationObserver(sync);
  for (const [selector, attrs] of [
    ['body', ['class', 'data-shot']], ['#chat', ['class']], ['#comp', ['class']], ['#chat-peek', ['hidden']], ['#tour-hint', ['hidden']],
    ['#pomodoro', ['hidden']], ['#tour', ['open']], ['#connection', ['open']], ['#curtain', ['open']],
  ]) {
    const element = document.querySelector(selector);
    observer.observe(element, { attributes: true, attributeFilter: attrs, subtree: ['#pomodoro', '#comp'].includes(selector),
      childList: selector === '#chat-peek' });
  }
  store.subscribe(sync);
  for (const type of ['pointermove', 'pointerdown', 'pointerup', 'pointercancel', 'pointerout', 'wheel', 'keydown', 'keyup', 'focusin', 'focusout', 'compositionstart', 'compositionend', 'toggle']) {
    document.addEventListener(type, event => {
      if (type === 'pointerdown') pointers.add(event.pointerId);
      if (type === 'pointerup' || type === 'pointercancel' || type === 'pointerout' && !event.relatedTarget) pointers.delete(event.pointerId);
      if (type === 'compositionstart' || type === 'compositionend') composing = type === 'compositionstart';
      if (enabled || active) {
        if (type === 'focusout') queueMicrotask(reveal);
        else { sync(); reveal(); }
      }
    }, { capture: true, passive: true });
  }
  const reset = () => { pointers.clear(); composing = false; sync(); reveal(); };
  window.addEventListener('blur', reset);
  window.addEventListener('focus', reset);
  document.addEventListener('visibilitychange', reset);
  return working => {
    if (active === working) return;
    active = working;
    body.toggleAttribute('data-focus-work', working);
    sync();
  };
}
