// Keep the hint attached to the object, not to each pointer move.
function hint(el) {
  let over = false, timer, x, y, chatOpen, changed = 0;
  function hide() {
    clearTimeout(timer);
    el.classList.remove('on');
    over = false;
    x = y = undefined;
  }
  return {
    hide,
    update(anchor, text) {
      if (!!anchor !== over) {
        over = !!anchor;
        clearTimeout(timer);
        if (!over) timer = setTimeout(hide, 120);
        else if (!el.classList.contains('on')) timer = setTimeout(() => el.classList.add('on'), 300);
      }
      if (!anchor) return;
      const now = performance.now();
      if (text && text !== el.textContent && (x == null || now - changed > 1500)) {
        el.textContent = text;
        changed = now;
        x = undefined;
      }
      if (chatOpen === anchor.chatOpen && Math.abs(x - anchor.x) < 4 && Math.abs(y - anchor.y) < 4) return;
      ({ x, y, chatOpen } = anchor);
      const margin = 8;
      if (text) {
        // Keep the dots anchored as the text changes. Only wrap when the chat
        // and the close-up leave too little space for a single line.
        const edge = chatOpen ? document.getElementById('chat').getBoundingClientRect().right : 0;
        el.style.maxWidth = Math.floor(x - edge - margin) + 'px';
        el.style.right = Math.round(innerWidth - x) + 'px';
      } else {
        const w = el.offsetWidth;
        el.style.left = Math.round(Math.max(margin, Math.min(x - w / 2, innerWidth - w - margin))) + 'px';
      }
      const h = el.offsetHeight;
      const top = text ? y - h / 2 : y - h * 1.44;
      el.style.top = Math.round(Math.max(margin, Math.min(top, innerHeight - h - margin))) + 'px';
    },
  };
}

// A single short-lived screen-space burst anchored to the projected head.
function sparkle(stage, action) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const burst = document.createElement('div');
  burst.className = 'touch-sparkle';
  burst.setAttribute('aria-hidden', 'true');
  const phone = action === 'phone-reading', gaming = action === 'handheld-play', typing = action === 'typing';
  const colors = typing ? ['#98fff1','#fffbea'] : phone ? ['#88fff1','#ffda78','#fffbea'] : ['#ffda78','#fff6d9','#9dfbee'];
  const spread = gaming ? .52 : typing ? .18 : .31;
  const jitter = () => (Math.random() - .5) * .12;
  const stars = [[-.74,-.84,.30],[.74,-.82,.22],[-.35,-1.08,.14],[.44,-1.13,.11],[-.99,-.55,.09],[.97,-.53,.13]];
  if (typing) stars.length = 4;
  const count = stars.length;
  stars.push([-.56,-.98,.042],[.85,-.67,.053],[.17,-1.14,.035]);
  for (const [i,[x,y,size]] of stars.entries()) {
    const dot = i >= count;
    const star = document.createElement('span');
    star.style.cssText = 'left:'+ (x+jitter()) +'em;top:'+ (y+jitter()) +'em;width:'+size+'em;color:'+colors[i%colors.length];
    if (dot) star.className = 'spark-dot';
    else star.innerHTML = '<svg viewBox="-20 -24 40 48"><path fill="currentColor" stroke="#fff9df" stroke-width="1.5" d="M0-22Q2-3 18 0Q2 3 0 22Q-2 3-18 0Q-2-3 0-22"/><path fill="white" d="M0-12L3-2L9 0L2 3L0 12L-2 2L-9 0L-2-2Z"/></svg>';
    burst.append(star);
    const drift = 'translate('+(x*spread+jitter())+'em,'+((typing ? -.18 : gaming ? -.35 : -.28)+jitter())+'em)';
    const twist = Math.round((Math.random() - .5) * 70);
    star.animate([
      {transform:'scale(0) rotate(-35deg)',opacity:0},
      {transform:'scale(1.18) rotate(8deg)',opacity:1,offset:.23},
      {transform:'translateY(-.08em) scale(.89)',opacity:1,offset:.42},
      {transform:drift+' scale(0) rotate('+twist+'deg)',opacity:0},
    ], { duration: (typing ? 570 : 700) + Math.random()*70, delay: (phone ? i%2*85 + Math.floor(i/2)*15 : i*16) + Math.random()*30, fill:'both', easing:'ease-out' });
  }
  document.body.append(burst);
  const start = performance.now();
  function follow(now) {
    const head = stage.head();
    if (!head || now - start > 950 || document.hidden || !stage.state().camera.arrived) return burst.remove();
    const scale = Math.min(head.r, innerHeight * .24);
    burst.style.fontSize = scale + 'px';
    burst.style.transform = 'translate('+head.x+'px,'+Math.max(scale*1.36,head.y-head.r*.27)+'px)';
    requestAnimationFrame(follow);
  }
  follow(start);
}

export function roomPointer({ stage, crt, director, chat, herNow, openCrt, blocksCrt, select, focusing, onTouch }) {
  const room = document.getElementById('stage');
  const radio = hint(document.getElementById('hint')), status = hint(document.getElementById('her-now'));
  let point, down;
  function clear(immediate = true) {
    point = down = null;
    room.style.cursor = '';
    if (immediate) { radio.hide(); status.hide(); }
    else { radio.update(); status.update(); }
    stage.crtFeedback(false);
    crt.hover(null);
  }
  function pick() {
    if (!point) return;
    const { clientX:x, clientY:y } = point;
    const scene = stage.state(), { target, arrived } = scene.camera;
    if (!arrived || document.body.matches('.opening,.ui-hidden,.away,.panel-open,[data-intro]')) return clear();
    if (target === 'crt') {
      const hit = crt.hit(x, y);
      crt.hover(hit);
      room.style.cursor = hit && !hit.glass ? 'pointer' : '';
      return hit;
    }
    if (target !== 'main' && target !== 'phone') return clear();
    const head = stage.head();
    const overHead = head && (Math.hypot(x - head.x, y - head.y) <= head.r ||
      (scene.action === 'seated-idle' && stage.cheekAt(x,y)));
    // The case stays put for the entire main shot, even during a press.
    const overCrt = !overHead && target === 'main' && !blocksCrt() && (point.radio ??= !!crt.hit(x, y, true));
    const kind = overHead ? 'head' : overCrt ? 'radio' : null;
    if (down && down.kind !== kind) down = null;
    stage.crtFeedback(overCrt, overCrt && !!down);
    room.style.cursor = overCrt || (overHead && director.canTouch(scene, Date.now())) ? 'pointer' : '';
    return kind;
  }
  // Recheck even for a still pointer as she moves, finishes work or comes out of cooldown.
  function update() {
    if (!point) return;
    if (stage.state().camera.target === 'crt') return;
    const kind = pick();
    const box = kind === 'radio' && !down && !focusing() && stage.crtRect();
    radio.update(box && { x:box.left + box.width / 2, y:box.top });
    const text = kind === 'head' && herNow();
    const head = text && stage.head();
    status.update(head && { x:head.x - head.r * 1.3, y:head.y - head.r * .58, chatOpen:chat.expanded() }, text);
  }
  function locate(event) {
    point = {clientX:event.clientX, clientY:event.clientY};
  }
  room.addEventListener('pointermove', event => {
    if (!event.isPrimary) return;
    locate(event);
    pick();
  });
  room.addEventListener('pointerdown', event => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (document.querySelector('dialog[open], :popover-open, .focus-panel:not([hidden])')) return clear();
    locate(event);
    const kind = pick();
    if (kind === 'head' && director.canTouch(stage.state(), Date.now())) event.preventDefault(); // don't steal the draft's focus
    else {
      if (chat.expanded()) chat.collapse(true);
      if (kind === 'head') return;
    }
    if (!kind || !event.isPrimary || kind.glass) return;
    down = { kind, id:event.pointerId };
    if (kind === 'radio') { radio.hide(); stage.crtFeedback(true, true); }
  });
  room.addEventListener('pointerup', event => {
    if (!down || down.id !== event.pointerId || event.button !== 0) return;
    locate(event);
    const kind = pick();
    if (!down) return;
    const pressed = down.kind;
    down = null;
    if (kind === 'radio') { stage.crtFeedback(false, false, true); openCrt(); }
    else if (kind === 'head') {
      const action = stage.state().action;
      const cheek = action === 'seated-idle' && stage.cheekAt(event.clientX, event.clientY);
      if (director.touch(stage, Date.now(), cheek)) {
        onTouch(action, cheek);
        sparkle(stage, action);
      }
      else if (chat.expanded()) chat.collapse(true);
      update();
    }
    else if (kind && typeof pressed === 'object' && kind.tab === pressed.tab &&
      kind.playlist === pressed.playlist && kind.track === pressed.track && kind.game === pressed.game && kind.key === pressed.key &&
      kind.action === pressed.action && kind.scroll === pressed.scroll && !kind.glass) select(kind);
  });
  room.addEventListener('pointerleave', () => clear(false));
  room.addEventListener('pointercancel', clear);
  window.addEventListener('blur', clear);
  window.addEventListener('resize', clear);
  return { clear, update };
}
