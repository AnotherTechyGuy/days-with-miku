// Days with Miku desktop prototype. One conversation with her; tasks, results, ways of working,
// music and settings open as one paper surface. Shots: live main shot, phone close-up, CRT and board.
import {startScene} from './scene.js';
import * as D from './data.js';

const $ = sel => document.querySelector(sel);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const esc = t => String(t).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const icon = (id, cls = 'i') => `<svg class="${cls}"><use href="#${id}"/></svg>`;
const body = document.body;

/* ================= state ================= */
const st = {
  shot:'main', panel:null, ctx:null, uiHidden:false, chatExpanded:false,
  tasks:D.initialTasks(), older:false, skills:structuredClone(D.skills),
  notes:{}, music:{list:0, idx:0, t:61, playing:true},
  model:{configured:true, provider:'anthropic', key:'sk-ant-••••••••••••3f2a', url:'', name:'claude-sonnet-5-5', tested:'ok'},
  ext:[{name:'pi-web-search', what:'网页搜索与打开', on:true}, {name:'pi-browser', what:'浏览器预览与截图', on:true}, {name:'pi-figma', what:'读取设计稿', on:false}],
  persona:D.persona, vol:{music:60, ambient:35, cue:50},
  typing:false, lastInput:Date.now(), firstRun:false,
};
const task = id => st.tasks.find(t => t.id === id) || D.olderTasks.find(t => t.id === id);
const acts = new Map(); let actSeq = 0;
const act = fn => { const id = 'a' + (++actSeq); acts.set(id, fn); return id; };

/* ================= scene and shots ================= */
const stage = $('#stage');
const V = Object.fromEntries(['pickup','read','reply','putdown','crt','board'].map(k => [k, $('#v-' + k)]));
const has = {};
let live = {resize(){}, setActive(){}};

function layoutStage() {
  // Cover the window with a 16:9 frame, like the real scene.
  const w = Math.max(innerWidth, innerHeight * 16 / 9), h = w * 9 / 16;
  stage.style.width = w + 'px'; stage.style.height = h + 'px';
  live.resize(w, h);
}
addEventListener('resize', layoutStage);

async function loadClip(key, url) {
  try {
    const r = await fetch(url);
    if (!r.ok) return false;
    V[key].src = URL.createObjectURL(await r.blob());
    await new Promise((ok, no) => { V[key].onloadeddata = ok; V[key].onerror = no; });
    return true;
  } catch { return false; }
}
const ended = el => new Promise(r => el.addEventListener('ended', r, {once:true}));
function showClip(key, cut = false) {
  for (const [k, el] of Object.entries(V)) {
    el.classList.toggle('cut', cut);
    el.classList.toggle('on', k === key);
  }
  if (key) setTimeout(() => { if (st.shot !== 'main') live.setActive(false); }, 360);
  else live.setActive(true);
}
function setShot(shot) {
  st.shot = shot; body.dataset.shot = shot;
  $('#crt-screen').classList.toggle('on', shot === 'crt');
  $('#crt-screen').hidden = shot !== 'crt';
  $('#back-scene').hidden = !['crt','board','crtIn','boardIn'].includes(shot);
  updateChatMode();
}

let toPhone = null;
function goPhone() {
  if (st.shot === 'phone') return Promise.resolve();
  if (st.shot === 'toPhone') return toPhone;
  if (['crt','board','crtIn','boardIn'].includes(st.shot)) leaveCloseup(true);
  if (!has.phone) { setShot('phone'); return Promise.resolve(); }
  setShot('toPhone');
  live.setActive(true);
  V.pickup.currentTime = 0; V.pickup.play();
  showClip('pickup');
  toPhone = ended(V.pickup).then(() => {
    // Pickup ends on frame 150, which is local frame 38 of the reading loop.
    V.read.currentTime = V.reply.currentTime = 37 / 30;
    V.read.play(); V.reply.play();
    showClip(st.typing ? 'reply' : 'read', true);
    setShot('phone');
  });
  return toPhone;
}
async function goMain() {
  if (st.shot === 'toPhone') await toPhone;
  if (st.shot !== 'phone') return;
  if (!has.phone) { setShot('main'); return; }
  setShot('toMain');
  V.putdown.currentTime = 0; V.putdown.play();
  showClip('putdown');
  await ended(V.putdown);
  if (st.shot !== 'toMain') return;
  V.read.pause(); V.reply.pause();
  setShot('main');
  showClip(null);
}
function setReplying(on) {
  st.typing = on;
  if (st.shot === 'phone' && has.phone) {
    if (Math.abs(V.read.currentTime - V.reply.currentTime) > .04) V.reply.currentTime = V.read.currentTime;
    showClip(on ? 'reply' : 'read');
  }
}
async function goCloseup(kind) {
  if (st.shot === 'phone' || st.shot === 'toPhone') await goMain();
  if (st.shot !== 'main') return;
  closePanel();
  if (!has[kind]) return;
  setShot(kind + 'In');
  live.setActive(true);
  V[kind].currentTime = 0; V[kind].play();
  showClip(kind);
  await ended(V[kind]);
  if (st.shot === kind + 'In') { setShot(kind); if (kind === 'crt') renderCrt(); }
}
function leaveCloseup(cut = false) {
  if (!['crt','board','crtIn','boardIn'].includes(st.shot)) return;
  V.crt.pause(); V.board.pause();
  setShot('main');
  showClip(null, cut);
}

/* idle: put the phone down after a quiet while */
let idleTimer;
function bumpIdle(ms = 30000) {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { if (st.shot === 'phone' && !st.typing && !$('#input').value) goMain(); }, ms);
}

/* ================= chat ================= */
const stream = $('#stream');
function updateChatMode() {
  const full = ['toPhone','phone'].includes(st.shot) || !!st.panel || st.chatExpanded;
  $('#chat').classList.toggle('short', !full);
  body.classList.toggle('chat-full', full);
  $('#chat').hidden = ['crt','board','crtIn','boardIn'].includes(st.shot);
  $('#rail-top').hidden = $('#chat').hidden;
  if (full) stream.scrollTop = stream.scrollHeight;
}
function markLast() {
  stream.querySelectorAll('.last').forEach(el => el.classList.remove('last'));
  const items = [...stream.children].filter(el => el.matches('.m.her, .sys'));
  items.at(-1)?.classList.add('last');
}
function scrollDown() { stream.scrollTo({top:stream.scrollHeight, behavior:'smooth'}); }
// Stay pinned to the newest message while the column resizes (panel opens, text rewraps).
let pinned = true;
stream.addEventListener('scroll', () => { pinned = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 40; });
new ResizeObserver(() => { if (pinned) stream.scrollTop = stream.scrollHeight; }).observe(stream);

function partHtml(p, msg) {
  if (p.t === 'say') return `<div class="sec say">${p.html ?? esc(p.text)}</div>`;
  if (p.t === 'att') return `<div class="sec att">
      ${p.thumb ? `<div class="thumb ${p.thumbGrid ? 'grid3' : ''}" data-act="${p.acts[0].id}">${p.thumb}</div>` : ''}
      <div class="ah">${p.thumb ? '' : icon(p.icon || 'file')}<b>${esc(p.title)}</b>${p.meta ? `<em>${esc(p.meta)}</em>` : ''}</div>
      ${p.bullets ? `<ul>${p.bullets.map(b => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}
      <div class="acts">${p.acts.map(a => `<button class="${a.quiet ? 'q' : ''}" data-act="${a.id}">${esc(a.label)}</button>`).join('')}</div></div>`;
  if (p.t === 'choices') return p.items.map(c => `<button class="choice" data-act="${c.id}">${esc(c.label)}</button>`).join('');
  return '';
}
function addMsg(msg) {
  const el = document.createElement('div');
  if (msg.from === 'sys') { el.className = 'sys'; el.innerHTML = msg.html; }
  else if (msg.from === 'me') {
    el.className = 'm me';
    el.innerHTML = `<div class="av you">我</div><div class="bub">${msg.ref ? `<span class="rf">${msg.ref}</span>` : ''}${esc(msg.text)}</div>`;
  } else {
    el.className = 'm her';
    for (const p of msg.parts) for (const a of [...(p.acts || []), ...(p.items || [])]) a.id = act(a.fn);
    el.innerHTML = `<div class="av"></div><div class="bub">${msg.parts.map(p => partHtml(p, msg)).join('')}</div>`;
  }
  stream.querySelector('.typing')?.remove();
  stream.append(el);
  markLast(); scrollDown();
  return el;
}
function showTyping(on) {
  stream.querySelector('.typing')?.remove();
  if (on) {
    const el = document.createElement('div');
    el.className = 'm her typing';
    el.innerHTML = '<div class="av"></div><div class="bub"><div class="dots"><i></i><i></i><i></i></div></div>';
    stream.append(el); markLast(); scrollDown();
  }
}
stream.addEventListener('click', e => {
  const a = e.target.closest('[data-act]');
  if (a && acts.has(a.dataset.act)) {
    const choice = a.closest('.choice');
    if (choice) {
      const bub = choice.closest('.bub');
      if (bub.classList.contains('answered')) return;
      bub.classList.add('answered'); choice.classList.add('picked');
    }
    acts.get(a.dataset.act)(a);
    return;
  }
  if ($('#chat').classList.contains('short') && e.target.closest('.last')) { st.chatExpanded = true; updateChatMode(); }
});
$('#chat').addEventListener('wheel', e => {
  if (e.deltaY < 0 && $('#chat').classList.contains('short')) { st.chatExpanded = true; updateChatMode(); }
});
let collapseTimer;
$('#chat').addEventListener('mouseleave', () => {
  if (!st.chatExpanded) return;
  collapseTimer = setTimeout(() => { st.chatExpanded = false; updateChatMode(); }, 900);
});
$('#chat').addEventListener('mouseenter', () => clearTimeout(collapseTimer));

/* She speaks: pick up the phone if needed, type, send. */
let speaking = Promise.resolve();
function her(parts, {wait} = {}) {
  speaking = speaking.then(async () => {
    const phone = goPhone();
    if (wait) await phone;
    await sleep(500);
    showTyping(true); setReplying(true);
    const text = parts.filter(p => p.t === 'say').map(p => p.text || '').join('');
    await sleep(Math.min(2600, 700 + text.length * 45));
    setReplying(false);
    addMsg({from:'her', parts});
    bumpIdle();
  });
  return speaking;
}
const say = text => ({t:'say', text});
function sys(html) { addMsg({from:'sys', html}); }

/* ================= composer ================= */
const input = $('#input');
function autosize() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, innerHeight * .2) + 'px'; }
input.addEventListener('input', () => { autosize(); bumpIdle(); });
input.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
});
$('#send').onclick = send;
$('#attach').onclick = () => $('#filepick').click();
$('#filepick').onchange = e => {
  const files = [...e.target.files].map(f => f.name);
  if (files.length) setCtx({kind:'files', files});
  e.target.value = '';
};
// Hold to talk: the transcription lands in the input, nothing is sent on its own.
let listening = false;
$('#mic').addEventListener('pointerdown', () => {
  listening = true; $('#mic').classList.add('on'); $('#comp').classList.add('listening');
  input.dataset.ph = input.placeholder; input.placeholder = '正在听…松开结束';
});
const stopListening = () => {
  if (!listening) return;
  listening = false; $('#mic').classList.remove('on'); $('#comp').classList.remove('listening');
  input.placeholder = input.dataset.ph;
  input.value += (input.value ? ' ' : '') + '今天还有什么要我做的吗';
  autosize(); input.focus();
};
$('#mic').addEventListener('pointerup', stopListening);
$('#mic').addEventListener('pointerleave', stopListening);

function ctxLabel(c) {
  if (!c) return '';
  if (c.kind === 'task') {
    const t = task(c.id); let s = `关于 <b>${esc(t.name)}</b>`;
    if (c.step != null) s += ` · 第 ${c.step + 1} 步`;
    const n = (st.notes[c.id] || []).length;
    if (n) s += ` · ${n} 条批注`;
    if (c.pick) s += ` · ${esc(c.pick)}`;
    return s;
  }
  if (c.kind === 'quote') return `引用 <b>${esc(c.text.slice(0, 22))}${c.text.length > 22 ? '…' : ''}</b>`;
  if (c.kind === 'work') return `关于 <b>${esc(D.works[c.id].title)}</b>`;
  if (c.kind === 'skill') return `关于做法 <b>${esc(st.skills.find(s => s.id === c.id).name)}</b>`;
  if (c.kind === 'files') return `附件 <b>${esc(c.files.join('、'))}</b>`;
  return '';
}
function setCtx(c) { st.ctx = c; renderCtx(); }
function renderCtx() {
  const el = $('#ctx');
  el.hidden = !st.ctx;
  if (!st.ctx) return;
  const ic = st.ctx.kind === 'files' ? 'file' : st.ctx.kind === 'quote' ? 'quote' : st.ctx.kind === 'work' ? 'image' : st.ctx.kind === 'skill' ? 'book' : 'list';
  el.innerHTML = `${icon(ic)}<span class="tx">${ctxLabel(st.ctx)}</span><button class="x" title="不带这件事">${icon('x')}</button>`;
  el.querySelector('.x').onclick = () => setCtx(null);
  const n = st.ctx.kind === 'task' ? (st.notes[st.ctx.id] || []).length : 0;
  input.placeholder = n ? '再补一句（可以不写）' : '和 Miku 说点什么';
}

function send() {
  if (st.firstRun && !st.model.configured) return;
  const text = input.value.trim();
  const c = st.ctx;
  const notes = c?.kind === 'task' ? (st.notes[c.id] || []) : [];
  if (!text && !notes.length) return;
  addMsg({from:'me', text:text || (notes.length ? '看一下这几处' : ''), ref:c ? ctxLabel(c) : ''});
  input.value = ''; autosize();
  st.lastInput = Date.now(); st.chatExpanded = false;
  respond(text, c, notes);
  if (c?.kind === 'task' && notes.length) st.notes[c.id] = [];
  // The open task, work or skill stays as context; a quoted step, quote or attachment is used once.
  const open = st.panel;
  if (open?.kind === 'task') setCtx({kind:'task', id:open.id});
  else if (open?.kind === 'work' || open?.kind === 'skill') setCtx({kind:open.kind, id:open.id});
  else setCtx(null);
  if (open?.kind === 'task') renderPanel(true);
}

/* ================= her replies (scripted) ================= */
const workRe = /(帮我|帮忙|麻烦|请你|你去|给我|做一个|做个|写一个|写个|写篇|改一下|改成|改改|修一下|修复|查一下|查查|调研|整理|总结|生成|翻译|加个|加一个|实现|做一下)/;
function respond(text, c, notes) {
  if (c?.kind === 'task') {
    const t = task(c.id);
    if (t.status === 'wait' && t.id === 'blog') return pickDraft(c.pick || text);
    if (notes.length) {
      her([say(`收到，这 ${notes.length} 处我交给原来那边改。`)]);
      followUp(t, `按 ${notes.length} 条批注修改`, notes.map(n => n.text).filter(Boolean));
      return leaveAfterAccept();
    }
    if (c.step != null) {
      her([say('好，我跟它说。')]);
      followUp(t, text);
      return leaveAfterAccept();
    }
    if (t.status === 'run') { her([say('好，我转给它。')]); followUp(t, text); return leaveAfterAccept(); }
    her([say('好，我让它接着改。')]); followUp(t, text); return leaveAfterAccept();
  }
  if (c?.kind === 'quote') return her([say('这段是说：不选月份时还按原来的方式导出全部，旧的用法不受影响。要改的话告诉我想怎么改。')]);
  if (c?.kind === 'work') return her([say(D.works[c.id].note.length > 30 ? '嗯，那张我挺喜欢的。下次画好了再给你看。' : '嗯。')]);
  if (c?.kind === 'skill') return her([say('好，我按你说的把这条做法再改一下，改好放回“做法”里等你确认。')]);
  if (c?.kind === 'files') return her([say(`收到 ${c.files.length} 个文件。要我拿它们做什么？`)]);
  if (workRe.test(text)) return newTask(text);
  if (/^(你好|嗨|hi|hello|在吗|在不在|晚上好|早|早上好|下午好)/i.test(text)) {
    const r = st.tasks.find(t => t.status === 'run');
    return her([say(r ? `在呢。${r.name}还在做，我听着。` : '在呢。')]);
  }
  if (/(在干嘛|在做什么|忙什么|干嘛呢|在忙)/.test(text)) {
    const r = st.tasks.find(t => t.status === 'run');
    return her([say(r ? `在盯${r.name}，它在${r.steps.at(-1).v}。你呢？` : '没什么事，在听歌。')]);
  }
  if (/(累|困|烦|难受|好难|不想)/.test(text)) return her([say('那先歇会儿。歌给你调轻一点？'),
    {t:'choices', items:[{label:'好', fn:() => { st.vol.music = 35; userSays('好'); her([say('调轻了。')]); }}, {label:'不用', fn:() => { userSays('不用'); her([say('好。')]); }}]}]);
  if (/(谢谢|辛苦|thx|thanks)/i.test(text)) return her([say('不客气。')]);
  if (/(歌|音乐|在听)/.test(text)) return her([say(`现在放的是《${track().title}》。想换的话点右上角的歌名，在 CRT 上挑。`)]);
  if (/(画|作品|板子|便签)/.test(text)) return her([say('画好的都贴在左边那块板子上了。'), {t:'att', title:'她的作品', icon:'image', acts:[{label:'去看看 ›', fn:() => goCloseup('board')}]}]);
  const pool = ['嗯嗯。', '我在听。', '这样啊。然后呢？', '好，我记下了。'];
  return her([say(pool[Math.floor(Math.random() * pool.length)])]);
}
function userSays(text) { addMsg({from:'me', text}); }
function leaveAfterAccept() { speaking.then(() => sleep(2200)).then(() => { if (st.shot === 'phone' && !input.value) goMain(); }); }

function newTask(text) {
  const plan = /方案/.test(text);
  const name = text.replace(/^(你|能不能|可以|帮我|帮忙|麻烦你?|请你|给我)+/, '').replace(/[，。！？,.!?].*$/, '').slice(0, 12) || '新任务';
  const research = /(查|调研|整理|总结|写)/.test(text);
  const kind = plan || research ? 'doc' : 'diff';
  const t = {id:'t' + Date.now(), name, proj:'days-with-miku', status:'run', kind, started:Date.now(), words:text,
    steps:[], queue: kind === 'doc'
      ? [{ic:'search', v:'搜索', o:name}, {ic:'globe', v:'打开', o:'2 个网页'}, {ic:'file', v:'读取', o:'相关资料'}, {ic:'edit', v:'写入', o:'notes.md'}]
      : [{ic:'file', v:'读取', o:'src/app.ts 等 3 个文件'}, {ic:'edit', v:'修改', o:'src/app.ts', out:[['ad','+ const items = load().filter(Boolean)']]}, {ic:'edit', v:'修改', o:'test/app.test.ts'}, {ic:'term', v:'运行', o:'npm test', tail:'9 项通过'}],
    doc: plan ? 'plan' : null, finish: plan ? '方案写好了。' : '弄好了。'};
  st.tasks.unshift(t);
  her([say(plan ? '好，我先写个方案给你看。' : '好，我去弄。弄完叫你。')]);
  leaveAfterAccept();
  renderRail(); if (st.panel?.kind === 'tasks') renderPanel();
  runTask(t);
}
function followUp(t, text, extra = []) {
  t.status = 'run'; t.started = t.started || Date.now();
  t.steps = t.steps || [];
  t.steps.push({me:true, text, extra});
  const fix = [{ic:'edit', v:'修改', o:'按你说的改'}, {ic:'term', v:'运行', o:'npm test', tail:'通过'}];
  t.queue = t.running ? [fix[0], ...(t.queue || [])] : fix;
  if (!t.running) t.finish = '按你说的改好了。';
  renderRail(); if (st.panel) renderPanel();
  if (!t.running) runTask(t);
}
async function runTask(t) {
  t.running = true;
  while (t.queue?.length && t.status === 'run') {
    const due = Date.now() + (t.pace || 4200) + Math.random() * 2500;
    while (Date.now() < due && !t.hurry) await sleep(200);
    if (t.hurry) await sleep(250);
    if (t.status !== 'run') break;
    t.steps.push(t.queue.shift());
    if (st.panel?.kind === 'task' && st.panel.id === t.id) renderPanel(true);
    renderRail(); refreshList();
  }
  t.running = false;
  if (t.status === 'run') complete(t);
}
function complete(t) {
  t.status = 'done'; t.hurry = false; t.time = clock(); t.detail = t.kind === 'doc' ? '一篇文档' : t.kind === 'page' ? '网页 · 测试通过' : '改了 2 个文件 · 测试通过';
  renderRail(); if (st.panel?.kind === 'tasks' || (st.panel?.kind === 'task' && st.panel.id === t.id)) renderPanel();
  const open = () => openPanel({kind:'task', id:t.id});
  if (t.doc === 'plan') {
    her([say(t.finish + '我倾向第二种，默认还是导全部。'), {t:'att', title:D.docs.plan.title, meta:'3 个文件受影响', bullets:['方案一：导出前弹窗选月份','方案二：列表页加月份筛选，导出跟随'],
      acts:[{label:'打开 ›', fn:open}, {label:'就按方案二做', fn:() => { userSays('就按方案二做'); her([say('好，我去弄。弄完叫你。')]); leaveAfterAccept(); }}]}], {wait:true});
    return;
  }
  her([say(t.finish), {t:'att', title:t.name, meta:t.detail, thumb:t.kind === 'page' ? D.reportThumb : null, icon:t.kind === 'doc' ? 'file' : 'code',
    acts:[{label:'看成果 ›', fn:open}, ...(t.kind === 'page' ? [{label:'在浏览器中打开', quiet:true, fn:() => toast('原型里不打开外部程序')}] : [])]}], {wait:true});
}
function pickDraft(pick) {
  const t = task('blog');
  const n = /一|1/.test(pick) ? '第一张' : /二|2/.test(pick) ? '第二张' : /三|3/.test(pick) ? '第三张' : null;
  if (!n) { her([say('好，那我让它再出三张不一样的。')]); t.status = 'run'; t.queue = [{ic:'image', v:'生成', o:'3 张新配图'}]; t.steps = [{ic:'image', v:'生成', o:'3 张配图'}]; t.finish = '新的三张好了，你再挑挑？'; t.started = Date.now(); renderRail(); runTask(t); return leaveAfterAccept(); }
  her([say(`好，就用${n}。我让它换上去。`)]);
  t.status = 'run'; t.picked = n; t.started = Date.now();
  t.steps = [{ic:'image', v:'生成', o:'3 张配图'}, {me:true, text:`用${n}`}];
  t.queue = [{ic:'edit', v:'修改', o:'posts/2026-11.md'}, {ic:'term', v:'运行', o:'npm run build', tail:'通过'}];
  t.finish = `配图换好了，用的${n}。`; t.kind = 'images';
  renderRail(); if (st.panel) renderPanel();
  runTask(t); leaveAfterAccept();
}
const clock = () => new Date().toTimeString().slice(0, 5);

/* ================= right rail, music ================= */
function renderRail() {
  const waits = st.tasks.filter(t => t.status === 'wait').length;
  const pending = st.skills.some(s => s.status === 'pending');
  const on = k => st.panel && (k === 'tasks' ? ['tasks','task','doc'].includes(st.panel.kind) && !st.panel.fromChat : ['skills','skill'].includes(st.panel.kind));
  $('#rail-top').innerHTML = `
    <button class="rb ${on('tasks') ? 'on' : ''}" data-open="tasks">${icon('list')}${waits ? `<span class="bd">${waits}</span>` : ''}<span class="tip">任务</span></button>
    <button class="rb ${on('skills') ? 'on' : ''}" data-open="skills">${icon('book')}${pending ? '<span class="dot"></span>' : ''}<span class="tip">做法</span></button>`;
  $('#rail-low').innerHTML = `
    <button class="rb dim" data-open="hide">${icon('eye')}<span class="tip">只看她</span></button>
    <button class="rb dim ${st.panel?.kind === 'settings' ? 'on' : ''}" data-open="settings">${icon('gear')}<span class="tip">设置</span></button>`;
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-open]');
  if (!b) return;
  const k = b.dataset.open;
  if (k === 'hide') return hideUi(true);
  const same = st.panel && (k === 'tasks' ? ['tasks','task'].includes(st.panel.kind) : k === 'skills' ? ['skills','skill'].includes(st.panel.kind) : st.panel.kind === k);
  same ? closePanel() : openPanel({kind:k});
});
function refreshList() { if (st.panel?.kind === 'tasks') renderPanel(true); }

const track = () => D.playlists[st.music.list].tracks[st.music.idx];
function renderMusic() {
  const t = track();
  $('#music').innerHTML = `<span class="tt" data-crt title="在 CRT 上选歌"><b>${esc(t.title)}</b><span>${esc(t.artist)}</span></span>
    <span class="ctl"><button data-m="prev" title="上一首">${icon('prev')}</button><button class="pp" data-m="pp" title="${st.music.playing ? '暂停' : '播放'}">${icon(st.music.playing ? 'pause' : 'play', '')}</button><button data-m="next" title="下一首">${icon('next')}</button></span>
    <span class="bar"><i style="width:${(st.music.t / t.len * 100).toFixed(2)}%"></i></span>`;
}
$('#music').addEventListener('click', e => {
  if (e.target.closest('[data-crt]')) return st.shot === 'crt' ? leaveCloseup() : goCloseup('crt');
  const m = e.target.closest('[data-m]')?.dataset.m;
  if (m === 'pp') st.music.playing = !st.music.playing;
  if (m === 'next' || m === 'prev') skip(m === 'next' ? 1 : -1);
  renderMusic(); renderCrt();
});
function skip(d) {
  const n = D.playlists[st.music.list].tracks.length;
  st.music.idx = (st.music.idx + d + n) % n; st.music.t = 0; st.music.playing = true;
}
setInterval(() => {
  if (!st.music.playing) return;
  st.music.t += 1;
  if (st.music.t >= track().len) skip(1);
  const bar = $('#music .bar i');
  if (bar) bar.style.width = (st.music.t / track().len * 100).toFixed(2) + '%';
  if (st.music.t === 0) renderMusic();
}, 1000);

let crtList = null;
function renderCrt() {
  if (st.shot !== 'crt') return;
  const li = crtList ?? st.music.list, pl = D.playlists[li];
  $('#crt-screen').innerHTML = `
    <div class="hd"><button data-pl="-1">◀</button><span>${esc(pl.name)}</span><b>PLAYLIST</b><button data-pl="1">▶</button></div>
    <div class="rows">${pl.tracks.map((t, i) => `<div class="r ${li === st.music.list && i === st.music.idx ? 'now' : ''}" data-tr="${i}"><span>${li === st.music.list && i === st.music.idx ? '▶' : ''}</span><span>${esc(t.title)}</span><span>${t.no}</span></div>`).join('')}</div>
    <div class="ft"><span>${esc(pl.foot)}</span><span>${st.music.playing ? 'STEREO' : 'PAUSED'}</span></div>`;
}
$('#crt-screen').addEventListener('click', e => {
  const pl = e.target.closest('[data-pl]');
  if (pl) { crtList = ((crtList ?? st.music.list) + +pl.dataset.pl + D.playlists.length) % D.playlists.length; return renderCrt(); }
  const r = e.target.closest('[data-tr]');
  if (r) { st.music.list = crtList ?? st.music.list; st.music.idx = +r.dataset.tr; st.music.t = 0; st.music.playing = true; renderMusic(); renderCrt(); }
});
$('#back-scene').onclick = () => leaveCloseup();

/* ================= scene hotspots ================= */
const hint = $('#hint');
function showHint(e, html, cls = '') { hint.innerHTML = html; hint.className = 'hint ' + cls; hint.hidden = false; hint.style.left = e.clientX + 'px'; hint.style.top = e.clientY + 'px'; }
for (const el of document.querySelectorAll('.hot')) {
  el.addEventListener('mousemove', e => {
    if (el.id === 'hot-her') {
      const r = st.tasks.find(t => t.status === 'run');
      const now = r ? r.steps.filter(s => !s.me).at(-1) : null;
      showHint(e, r ? `<span class="spin"></span>${esc(now ? now.v + ' ' + now.o.split(' ')[0] : '开始') } · ${esc(r.name)}` : '在听歌', 'her');
    } else if (el.dataset.label) showHint(e, esc(el.dataset.label));
    else if (el.dataset.work) showHint(e, esc(D.works[el.dataset.work].title));
  });
  el.addEventListener('mouseleave', () => { hint.hidden = true; });
}
$('#hot-her').onclick = () => input.focus();
$('#hot-crt').onclick = () => { hint.hidden = true; goCloseup('crt'); };
$('#hot-board').onclick = () => { hint.hidden = true; goCloseup('board'); };
for (const el of document.querySelectorAll('.hot.piece')) el.onclick = () => {
  hint.hidden = true;
  const id = el.dataset.work;
  leaveCloseup();
  openPanel({kind:'work', id});
};

/* ================= panels ================= */
const ws = $('#ws');
function openPanel(p) {
  if (['crt','board','crtIn','boardIn'].includes(st.shot)) leaveCloseup();
  const was = !!st.panel;
  st.panel = p;
  body.classList.add('panel-open');
  // The open task, document or work becomes the composer context.
  if (p.kind === 'task') { const t = task(p.id); setCtx(t.status === 'wait' ? {kind:'task', id:t.id} : {kind:'task', id:t.id}); }
  else if (p.kind === 'work') setCtx({kind:'work', id:p.id});
  else if (p.kind === 'skill') setCtx({kind:'skill', id:p.id});
  else if (st.ctx && st.ctx.kind !== 'files') setCtx(null);
  ws.classList.toggle('swap', was);
  renderPanel();
  renderRail(); updateChatMode();
}
function closePanel() {
  if (!st.panel) return;
  st.panel = null; ws.hidden = true; ws.innerHTML = '';
  body.classList.remove('panel-open');
  if (st.ctx && st.ctx.kind !== 'files') setCtx(null);
  renderRail(); updateChatMode();
}
function back() {
  const k = st.panel.kind;
  if (k === 'task' || (k === 'doc' && !st.panel.fromChat)) openPanel({kind:'tasks'});
  else if (k === 'skill') openPanel({kind:'skills'});
  else closePanel();
}
function header({title, backBtn, sub, right = '', spin}) {
  return `<div class="wh">${backBtn ? `<button class="bk" data-w="back" title="返回">${icon('back')}</button>` : ''}
    <div class="tb"><b>${esc(title)}${spin ? '<span class="spin"></span>' : ''}</b>${sub ? `<span>${sub}</span>` : ''}</div>
    <div class="ibs">${right}<button class="ib" data-w="close" title="关闭">${icon('x')}</button></div></div>`;
}
const openers = `<button class="ib" data-w="ext-folder" data-tip="打开文件夹">${icon('folder')}</button><button class="ib" data-w="ext-editor" data-tip="在编辑器中打开">${icon('code')}</button><button class="ib" data-w="ext-browser" data-tip="在浏览器中打开">${icon('ext')}</button>`;

function renderPanel(keepScroll = false) {
  const p = st.panel; if (!p) return;
  const prev = ws.querySelector('.wb')?.scrollTop;
  ws.hidden = false;
  if (p.kind === 'tasks') ws.innerHTML = tasksHtml();
  else if (p.kind === 'task') ws.innerHTML = taskHtml(task(p.id));
  else if (p.kind === 'doc') ws.innerHTML = docHtml(p);
  else if (p.kind === 'skills') ws.innerHTML = skillsHtml();
  else if (p.kind === 'skill') ws.innerHTML = skillHtml(st.skills.find(s => s.id === p.id));
  else if (p.kind === 'settings') ws.innerHTML = settingsHtml();
  else if (p.kind === 'work') ws.innerHTML = workHtml(D.works[p.id]);
  const wb = ws.querySelector('.wb');
  if (wb && keepScroll && prev != null) {
    const steps = ws.querySelector('.steps');
    wb.scrollTop = steps ? wb.scrollHeight : prev;
  }
  if (p.kind === 'task' && task(p.id).status === 'done' && task(p.id).kind === 'page') mountAnnotator(task(p.id));
  if (p.kind === 'settings') mountSettings();
}

/* --- task list --- */
function rowHtml(t) {
  const si = t.status === 'wait' ? '<span class="si wait"></span>' : t.status === 'run' ? '<span class="si"><span class="spin"></span></span>'
    : t.status === 'stopped' ? `<span class="si stopped">${icon('stop')}</span>` : `<span class="si">${icon('check')}</span>`;
  const now = t.status === 'run' ? t.steps.filter(s => !s.me).at(-1) : null;
  const detail = t.status === 'run' ? (now ? `${now.v} ${now.o}` : '刚开始') : t.detail;
  const time = t.status === 'run' ? `${Math.max(1, Math.round((Date.now() - t.started) / 60e3))} 分钟` : t.time;
  return `<button class="li ${t.status === 'done' || t.status === 'stopped' ? 'done' : ''}" data-task="${t.id}">${si}<div><div class="nm">${esc(t.name)}</div><div class="mt">${esc(detail)} · ${esc(t.proj)}</div></div><span class="rt">${esc(time)}</span></button>`;
}
function tasksHtml() {
  const g = s => st.tasks.filter(t => s.includes(t.status));
  const wait = g(['wait']), run = g(['run']), done = g(['done','stopped']);
  const sub = [wait.length && `${wait.length} 件等你`, run.length && `${run.length} 件在做`, done.length && `今天完成 ${done.length} 件`].filter(Boolean).join(' · ');
  return header({title:'任务', sub:sub || '手上没事'}) + `<div class="wb">
    ${wait.length ? `<div class="gh"><span>等你</span></div>${wait.map(rowHtml).join('')}` : ''}
    ${run.length ? `<div class="gh"><span>在做</span></div>${run.map(rowHtml).join('')}` : ''}
    ${done.length ? `<div class="gh"><span>今天完成</span></div>${done.map(rowHtml).join('')}` : ''}
    ${st.older ? `<div class="gh"><span>更早</span></div>${D.olderTasks.map(rowHtml).join('')}` : ''}
    <button class="more" data-w="older"><span>${st.older ? '收起更早的任务' : '更早的任务'}</span><span>${st.older ? '‹' : '›'}</span></button></div>`;
}

/* --- one task --- */
function stepHtml(s, i, t) {
  if (s.me) return `<div class="st me"><span class="k">${icon('quote')}</span><span class="lb">你：${esc(s.text)}${s.extra?.length ? `<br><span>${s.extra.map(esc).join(' / ')}</span>` : ''}</span></div>`;
  const quoted = st.ctx?.kind === 'task' && st.ctx.id === t.id && st.ctx.step === i;
  const now = t.status === 'run' && i === t.steps.length - 1;
  return `<div class="st ${now ? 'now' : ''} ${quoted ? 'quoted' : ''}"><span class="k">${now ? '<span class="spin"></span>' : icon(s.ic)}</span>
    <span class="lb"><b>${esc(s.v)}</b> <span>${esc(s.o)}</span>${s.tail ? ` · ${esc(s.tail)}` : ''}</span>
    <button class="q" data-quote="${i}">${icon('quote')}引用</button>
    ${s.out ? `<div class="out">${s.out.map(([c, l]) => `<span class="${c}">${esc(l)}</span>`).join('\n')}</div>` : ''}</div>`;
}
function taskHtml(t) {
  if (t.status === 'run') return header({title:t.name, backBtn:true, spin:true, right:`<button class="ib txt stop" data-w="stop">${icon('stop')}停下</button>`})
    + `<div class="wb"><div class="steps">${t.steps.map((s, i) => stepHtml(s, i, t)).join('')}</div></div>`;
  if (t.status === 'stopped') return header({title:t.name, backBtn:true})
    + `<div class="wb"><div class="steps">${(t.steps || []).map((s, i) => stepHtml(s, i, t)).join('')}</div><p class="stopped-note">停在这一步。要接着做，跟她说一声。</p></div>`;
  if (t.status === 'wait') return header({title:t.name, backBtn:true})
    + `<div class="wb"><div class="gallery">${D.drafts.map((svg, i) => `<figure data-pick="${['第一张','第二张','第三张'][i]}">${svg}<figcaption>${['第一张','第二张','第三张'][i]}</figcaption></figure>`).join('')}</div></div>`;
  // Done: only the result itself.
  const right = openers;
  if (t.kind === 'page') return header({title:t.name, backBtn:true, right}) + `<div class="wb" style="overflow:hidden">${pageHtml()}</div>`;
  if (t.kind === 'diff') {
    const files = D.diffs[t.id] || D.diffs.generic;
    return header({title:t.name, backBtn:true, right}) + `<div class="wb"><div class="files">${files.map(f => `<div class="fd"><div class="fh">${icon('file')}${esc(f.file)}<em><span class="a">+${f.add}</span> <span class="r">−${f.rm}</span></em></div><pre>${f.lines.map(([c, l]) => `<span class="${c}">${esc(l)}</span>`).join('')}</pre></div>`).join('')}</div></div>`;
  }
  if (t.kind === 'images') return header({title:t.name, backBtn:true, right})
    + `<div class="wb"><div class="gallery" style="grid-template-columns:1fr"><figure>${D.drafts[{第一张:0,第二张:1,第三张:2}[t.picked] ?? 1]}</figure></div></div>`;
  const doc = t.doc ? D.docs[t.doc] : D.genericDoc(t.name);
  return header({title:t.name, backBtn:true, right}) + `<div class="wb"><div class="doc">${doc.html}</div></div>`;
}
function docHtml(p) {
  const d = D.docs[p.id];
  return header({title:d.title, backBtn:!p.fromChat, right:`<button class="ib" data-w="copy" data-tip="复制">${icon('copy')}</button><button class="ib" data-w="ext-editor" data-tip="在编辑器中打开">${icon('code')}</button>`})
    + `<div class="wb"><div class="doc">${d.html}</div></div>`;
}
function workHtml(w) {
  return header({title:w.title, right:`<button class="ib" data-w="ext-folder" data-tip="打开文件夹">${icon('folder')}</button>`})
    + `<div class="wb"><div class="work">${w.svg}<p class="note-her">${esc(w.note)}</p><span class="from">${esc(w.date)} · 贴在板子上</span></div></div>`;
}

/* --- result page with annotation --- */
function pageHtml() {
  return `<div class="canvas mode-select" id="canvas">
    <div class="page">
      <div><div class="h" data-sel="h1.title" data-text>十一月 · 导出报表</div><div class="sb" data-sel="p.summary" data-text>共 1,284 行 · 月份：十一月</div></div>
      <div class="tb"><span class="sel" data-sel="select.month">月份：2026-11 ▾</span><span class="btn" data-sel="button.export" data-text>导出 CSV</span></div>
      <div class="grid">${[['新增',312],['完成',207],['退回',18],['待审',41]].map(([k, v], i) => `<div class="c" data-sel=".stat:nth-child(${i + 1})"><span data-text>${k}</span><b>${v}</b></div>`).join('')}</div>
      <div class="rows" data-sel="table.rows">${[['11-28','订单退回','已处理'],['11-27','新增客户','待审'],['11-27','合同续签','完成'],['11-26','发票更正','完成'],['11-25','新增客户','完成']].map(r => `<div>${r.map(c => `<span>${c}</span>`).join('')}</div>`).join('')}</div>
    </div>
    <svg class="ink" id="ink"></svg>
    <div class="tools">
      <button class="t on" data-tool="select" data-tip="选择元素">${icon('cursor')}</button>
      <button class="t" data-tool="pen" data-tip="画笔">${icon('pen')}</button>
      <button class="t" data-tool="type" data-tip="改文字">${icon('type')}</button>
      <span class="sep"></span><button class="t" data-tool="undo" data-tip="撤销">${icon('undo')}</button>
      <span class="n" id="ncount"></span></div>
  </div>`;
}
function mountAnnotator(t) {
  const cv = $('#canvas'), ink = $('#ink');
  const notes = st.notes[t.id] ||= [];
  let tool = 'select', hl = null, editor = null;
  const rel = r => { const c = cv.getBoundingClientRect(); return {x:r.left - c.left, y:r.top - c.top, w:r.width, h:r.height}; };
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  function count() { $('#ncount').textContent = notes.length ? `${notes.length} 条批注` : '0 条批注'; renderCtx(); }
  function draw() {
    cv.querySelectorAll('.mark,.pin,.cm.saved').forEach(e => e.remove());
    ink.innerHTML = '';
    // A note being written is drawn too, so the element stays marked while typing.
    [...notes, ...(editor?.isNew ? [editor.note] : [])].forEach((n, i) => {
      if (n.kind === 'ink') ink.insertAdjacentHTML('beforeend', `<path d="${n.d}" fill="none" stroke="#e0a14a" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`);
      else if (n.kind === 'el') cv.insertAdjacentHTML('beforeend', `<div class="mark" style="left:${n.r.x - 3}px;top:${n.r.y - 3}px;width:${n.r.w + 6}px;height:${n.r.h + 6}px"></div>`);
      const px = Math.min(n.r.x + n.r.w + 4, cv.clientWidth - 26), py = Math.max(n.r.y - 10, 4);
      cv.insertAdjacentHTML('beforeend', `<span class="pin" style="left:${px}px;top:${py}px">${i + 1}</span>`);
      if (n !== editor?.note) {
        const left = Math.min(px + 1.9 * rem, cv.clientWidth - 14 * rem);
        cv.insertAdjacentHTML('beforeend', `<div class="cm saved" data-note="${i}" style="left:${Math.max(4, left)}px;top:${py - 2}px"><i>${i + 1}</i><span>${esc(n.text || (n.kind === 'text' ? '' : '（没写说明）'))}</span></div>`);
      }
    });
    count();
  }
  function openEditor(note, isNew) {
    closeEditor(false);
    const el = document.createElement('div');
    el.className = 'cm open';
    // Beside the mark when there is room, otherwise just below it.
    const right = note.r.x + note.r.w + 2.4 * rem;
    const fits = right + 18.5 * rem < cv.clientWidth;
    const x = fits ? right : Math.min(note.r.x, cv.clientWidth - 19 * rem);
    const y = Math.min(fits ? note.r.y : note.r.y + note.r.h + .8 * rem, cv.clientHeight - 11 * rem);
    el.style.left = Math.max(6, x) + 'px'; el.style.top = Math.max(6, y) + 'px';
    el.innerHTML = `<textarea placeholder="这里怎么改？也可以不写">${esc(note.text || '')}</textarea><div class="ft">${isNew ? '' : '<button class="del">删除</button>'}<button class="cancel">取消</button><button class="add">${isNew ? '添加' : '保存'}</button></div>`;
    cv.append(el);
    editor = {el, note, isNew};
    const ta = el.querySelector('textarea'); ta.focus();
    const save = () => { note.text = ta.value.trim(); if (isNew) notes.push(note); closeEditor(true); };
    el.querySelector('.add').onclick = save;
    el.querySelector('.cancel').onclick = () => closeEditor(true);
    el.querySelector('.del')?.addEventListener('click', () => { notes.splice(notes.indexOf(note), 1); closeEditor(true); });
    ta.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save(); if (e.key === 'Escape') { e.stopPropagation(); closeEditor(true); } });
    draw();
  }
  function closeEditor(redraw) { editor?.el.remove(); editor = null; if (redraw) draw(); }
  function setTool(k) {
    if (k === 'undo') {
      const n = notes.pop();
      if (n?.kind === 'text') { n.el.textContent = n.from; n.el.classList.remove('edited'); }
      closeEditor(true); return;
    }
    tool = k;
    cv.className = 'canvas mode-' + k;
    cv.querySelectorAll('.tools .t[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === k));
    hl?.remove(); hl = null;
  }
  cv.querySelector('.tools').addEventListener('click', e => { const b = e.target.closest('[data-tool]'); if (b) setTool(b.dataset.tool); });
  const page = cv.querySelector('.page');
  page.addEventListener('mousemove', e => {
    if (tool !== 'select') return;
    const el = e.target.closest('[data-sel]');
    if (!el) { hl?.remove(); hl = null; return; }
    const r = rel(el.getBoundingClientRect());
    if (!hl) { hl = document.createElement('div'); hl.className = 'hl'; cv.append(hl); }
    Object.assign(hl.style, {left:r.x - 3 + 'px', top:r.y - 3 + 'px', width:r.w + 6 + 'px', height:r.h + 6 + 'px'});
    hl.innerHTML = `<em>${esc(el.dataset.sel)}</em>`;
  });
  page.addEventListener('mouseleave', () => { hl?.remove(); hl = null; });
  page.addEventListener('click', e => {
    if (tool === 'select') {
      const el = e.target.closest('[data-sel]'); if (!el) return;
      hl?.remove(); hl = null;
      openEditor({kind:'el', sel:el.dataset.sel, r:rel(el.getBoundingClientRect()), text:''}, true);
    } else if (tool === 'type') {
      const el = e.target.closest('[data-text]'); if (!el || el.isContentEditable) return;
      const from = el.textContent;
      el.contentEditable = 'true'; el.focus();
      document.getSelection().selectAllChildren(el);
      el.addEventListener('blur', () => {
        el.contentEditable = 'false';
        const to = el.textContent.trim();
        if (to && to !== from) { el.classList.add('edited'); notes.push({kind:'text', el, from, r:rel(el.getBoundingClientRect()), text:`改成「${to}」`}); draw(); }
        else el.textContent = from;
      }, {once:true});
      el.addEventListener('keydown', k => { if (k.key === 'Enter') { k.preventDefault(); el.blur(); } }, {once:false});
    }
  });
  // Pen: freehand on the overlay; the comment box opens where the stroke ends.
  let pts = null, path = null;
  ink.addEventListener('pointerdown', e => {
    if (tool !== 'pen') return;
    ink.setPointerCapture(e.pointerId);
    const c = cv.getBoundingClientRect();
    pts = [[e.clientX - c.left, e.clientY - c.top]];
    path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('fill', 'none'); path.setAttribute('stroke', '#e0a14a'); path.setAttribute('stroke-width', '2.5'); path.setAttribute('stroke-linecap', 'round');
    ink.append(path);
  });
  ink.addEventListener('pointermove', e => {
    if (!pts) return;
    const c = cv.getBoundingClientRect();
    pts.push([e.clientX - c.left, e.clientY - c.top]);
    path.setAttribute('d', 'M' + pts.map(p => p.join(' ')).join('L'));
  });
  ink.addEventListener('pointerup', () => {
    if (!pts) return;
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const r = {x:Math.min(...xs), y:Math.min(...ys), w:Math.max(...xs) - Math.min(...xs), h:Math.max(...ys) - Math.min(...ys)};
    const d = path.getAttribute('d'); pts = null;
    if (r.w + r.h < 8) { path.remove(); return; }
    openEditor({kind:'ink', d, r, text:''}, true);
  });
  cv.addEventListener('click', e => {
    const s = e.target.closest('.cm.saved');
    if (s) openEditor(notes[+s.dataset.note], false);
  });
  draw();
}

/* --- skills --- */
function skillsHtml() {
  const pend = st.skills.filter(s => s.status === 'pending'), on = st.skills.filter(s => s.status === 'on'), off = st.skills.filter(s => s.status === 'off');
  const row = s => `<button class="li ${s.status !== 'pending' ? 'done' : ''}" data-skill="${s.id}">${s.status === 'pending' ? '<span class="si wait"></span>' : `<span class="si">${icon('book')}</span>`}<div><div class="nm">${esc(s.name)}</div><div class="mt">${esc(s.what)}</div></div><span class="rt">${esc(s.date)}</span></button>`;
  return header({title:'做法'}) + `<div class="wb">
    ${pend.length ? `<div class="gh"><span>等你确认</span></div>${pend.map(row).join('')}` : ''}
    <div class="gh"><span>已启用</span></div>${on.map(row).join('') || '<div class="empty">还没有</div>'}
    ${off.length ? `<div class="gh"><span>没用的</span></div>${off.map(row).join('')}` : ''}</div>`;
}
function skillHtml(s) {
  const from = task(s.from);
  const foot = s.status === 'pending' ? `<button class="b1" data-w="skill-on">用这个</button><button class="b2" data-w="skill-off">先不用</button>`
    : s.status === 'on' ? `<button class="b2" data-w="skill-revert">恢复原来的</button>` : `<button class="b1" data-w="skill-on">用这个</button>`;
  return header({title:s.name, backBtn:true}) + `<div class="wb"><div class="pad" style="display:flex;flex-direction:column;gap:.5rem">
    <p class="note-her">${esc(s.why)}</p>
    ${from ? `<p class="from"><button data-task="${from.id}">来自 ${esc(from.name)} ›</button></p>` : ''}
    <div class="sk"><b>${esc(s.title)}</b>${s.lines.map(([c, l]) => `<span class="${c}">${c === 'nw' ? '<em>新增</em>' : ''}${esc(l)}</span>`).join('')}</div></div></div>
    <div class="wf">${foot}</div>`;
}

/* --- settings --- */
let setPage = 'model';
function settingsHtml() {
  const pages = [['model','模型'],['ext','扩展'],['persona','人格'],['sound','声音'],['data','数据'],['about','关于']];
  return header({title:'设置'}) + `<div class="set"><nav>${pages.map(([k, n]) => `<button class="${k === setPage ? 'on' : ''}" data-page="${k}">${n}</button>`).join('')}</nav><div class="pg">${pageBody()}</div></div>`;
}
function pageBody() {
  const m = st.model;
  if (setPage === 'model') return `
    <div class="fld"><label>服务商</label><select id="f-prov">${[['anthropic','Anthropic'],['openai','OpenAI'],['openrouter','OpenRouter'],['deepseek','DeepSeek'],['custom','自定义（OpenAI 兼容）']].map(([v, n]) => `<option value="${v}" ${m.provider === v ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
    <div class="fld"><label>模型</label><input id="f-name" value="${esc(m.name)}"></div>
    <div class="fld"><label>API Key</label><div class="row"><input id="f-key" type="password" value="${esc(m.key)}" placeholder="粘贴你的 API Key"></div><small>保存在本机 Pi 的凭据里，和命令行共用</small></div>
    <div class="fld" ${m.provider === 'custom' ? '' : 'hidden'} id="f-url-row"><label>接口地址</label><input id="f-url" value="${esc(m.url)}" placeholder="https://…/v1"></div>
    <div class="fld"><div class="row"><button class="b1" id="f-test">测试连接</button><span id="f-res">${m.tested === 'ok' ? '<span class="ok">已连通</span>' : ''}</span></div></div>`;
  if (setPage === 'ext') return st.ext.map((x, i) => `<div class="sw"><div><b>${esc(x.name)}</b><span>${esc(x.what)}</span></div><button class="tog ${x.on ? 'on' : ''}" data-ext="${i}" aria-label="启用"></button></div>`).join('')
    + `<div class="fld"><label>安装扩展</label><div class="row"><input placeholder="npm 包名或 Git 地址"><button class="b1" data-w="ext-install">安装</button></div></div>`;
  if (setPage === 'persona') return `<div class="fld"><label>她的档案（我.md）</label><textarea id="f-persona">${esc(st.persona)}</textarea></div><div class="row" style="display:flex;gap:1.2rem"><button class="b1" data-w="persona-save">保存</button><button class="b2" data-w="persona-reset">恢复默认</button></div>`;
  if (setPage === 'sound') return [['music','音乐'],['ambient','环境声'],['cue','提示音']].map(([k, n]) => `<label class="rng"><span style="text-align:left;color:inherit">${n}</span><input type="range" min="0" max="100" value="${st.vol[k]}" data-vol="${k}"><span>${st.vol[k]}</span></label>`).join('');
  if (setPage === 'data') return `<div class="fld"><label>数据位置</label><div class="row"><input readonly value="C:\\Users\\你\\AppData\\Local\\days-with-miku"><button class="b2" data-w="ext-folder">打开文件夹</button></div><small>记忆、月笔记、任务记录都在这里</small></div>
    <div class="sw"><div><b>导出</b><span>打包成一个 zip，换电脑时用</span></div><button class="b2" data-w="export">导出…</button></div>
    <div class="sw"><div><b>清除</b><span>删掉所有对话、记忆和任务记录，不能恢复</span></div><button class="b2 danger" data-w="wipe">清除…</button></div>`;
  return `<p class="note-her" style="font-size:1.4rem">Days with Miku</p><p class="from">0.2 原型 · 开源，在本机运行，接你自己的模型服务</p>
    <div class="sw"><div><b>源代码</b><span>github.com/freezinlove/days-with-miku</span></div><button class="b2" data-w="ext-browser">打开</button></div>
    <div class="sw"><div><b>素材许可</b><span>Fufu 模型 revsworks · CC BY 4.0 等</span></div><button class="b2" data-w="licenses">查看</button></div>`;
}
function mountSettings() {
  ws.querySelector('nav').onclick = e => { const b = e.target.closest('[data-page]'); if (b) { setPage = b.dataset.page; renderPanel(); } };
  const prov = $('#f-prov');
  if (prov) {
    prov.onchange = () => { st.model.provider = prov.value; $('#f-url-row').hidden = prov.value !== 'custom'; };
    $('#f-test').onclick = async () => {
      st.model.key = $('#f-key').value.trim(); st.model.name = $('#f-name').value.trim(); st.model.url = $('#f-url').value.trim();
      $('#f-res').innerHTML = '<span class="spin"></span>';
      await sleep(1100);
      if (!st.model.key) { $('#f-res').innerHTML = '<span class="bad">缺少 API Key</span>'; return; }
      st.model.tested = 'ok';
      $('#f-res').innerHTML = '<span class="ok">已连通 · 回复用时 0.8 秒</span>';
      if (!st.model.configured) { st.model.configured = true; setTimeout(finishFirstRun, 900); }
    };
  }
  ws.querySelectorAll('[data-ext]').forEach(b => b.onclick = () => { const x = st.ext[+b.dataset.ext]; x.on = !x.on; b.classList.toggle('on', x.on); });
  ws.querySelectorAll('[data-vol]').forEach(r => r.oninput = () => { st.vol[r.dataset.vol] = +r.value; r.nextElementSibling.textContent = r.value; });
}

/* --- panel actions --- */
ws.addEventListener('click', e => {
  const w = e.target.closest('[data-w]')?.dataset.w;
  const p = st.panel;
  if (w === 'close') return closePanel();
  if (w === 'back') return back();
  if (w === 'older') { st.older = !st.older; return renderPanel(); }
  if (w === 'stop') { const t = task(p.id); t.status = 'stopped'; t.detail = '停下了'; t.time = clock(); t.queue = []; renderRail(); return renderPanel(); }
  if (w?.startsWith('ext-') || w === 'export' || w === 'licenses' || w === 'copy') return toast(w === 'copy' ? '已复制' : '原型里不打开外部程序');
  if (w === 'wipe') return toast('原型里不会真的清除');
  if (w === 'ext-install') return toast('原型里不安装');
  if (w === 'persona-save') { st.persona = $('#f-persona').value; return toast('已保存，下一句话开始生效'); }
  if (w === 'persona-reset') { st.persona = D.persona; return renderPanel(); }
  if (w === 'skill-on' || w === 'skill-off' || w === 'skill-revert') {
    const s = st.skills.find(s => s.id === p.id);
    s.status = w === 'skill-on' ? 'on' : 'off';
    if (w === 'skill-revert') s.lines = s.lines.map(([c, l]) => ['', l]).filter((_, i, a) => true);
    renderRail(); return openPanel({kind:'skills'});
  }
  const tr = e.target.closest('[data-task]');
  if (tr) return openPanel({kind:'task', id:tr.dataset.task});
  const sk = e.target.closest('[data-skill]');
  if (sk) return openPanel({kind:'skill', id:sk.dataset.skill});
  const q = e.target.closest('[data-quote]');
  if (q) { setCtx({kind:'task', id:p.id, step:+q.dataset.quote}); renderPanel(true); input.focus(); return; }
  const pick = e.target.closest('[data-pick]');
  if (pick) { setCtx({kind:'task', id:p.id, pick:pick.dataset.pick}); ws.querySelectorAll('[data-pick]').forEach(f => f.style.opacity = f === pick ? 1 : .45); input.focus(); }
});

/* Select text in a document: ask her about it or have it changed. */
let pop;
ws.addEventListener('mouseup', () => setTimeout(() => {
  pop?.remove(); pop = null;
  const sel = getSelection(); const text = sel.toString().trim();
  if (!text || !sel.rangeCount || !ws.contains(sel.anchorNode) || !sel.anchorNode.parentElement.closest('.doc, .out, pre')) return;
  const r = sel.getRangeAt(0).getBoundingClientRect(), w = ws.getBoundingClientRect();
  pop = document.createElement('div');
  pop.className = 'pop';
  pop.style.left = Math.max(8, r.left - w.left) + 'px'; pop.style.top = (r.top - w.top - 40) + 'px';
  pop.innerHTML = '<button data-pq="ask">问 Miku</button><button data-pq="edit">改这段</button>';
  ws.append(pop);
  pop.onmousedown = e => e.preventDefault();
  pop.onclick = e => {
    const k = e.target.dataset.pq; if (!k) return;
    pop.remove(); pop = null; getSelection().removeAllRanges();
    if (k === 'ask') { setCtx({kind:'quote', text}); input.focus(); }
    else { addMsg({from:'me', text:'改这段', ref:`引用 <b>${esc(text.slice(0, 22))}${text.length > 22 ? '…' : ''}</b>`}); her([say('好，我改完放回原处，改了哪里会标出来。')]); }
  };
}, 0));

function toast(text) {
  const el = document.createElement('div');
  el.className = 'hint'; el.textContent = text;
  const b = ws.hidden ? $('#chat').getBoundingClientRect() : ws.getBoundingClientRect();
  Object.assign(el.style, {left:(b.left + b.width / 2) + 'px', top:(b.bottom - 10) + 'px'});
  document.body.append(el);
  setTimeout(() => el.remove(), 1600);
}

/* ================= hide UI, keys ================= */
function hideUi(on) {
  st.uiHidden = on; body.classList.toggle('ui-hidden', on);
  hint.hidden = true;
}
document.addEventListener('pointerdown', e => { if (st.uiHidden && !e.target.closest('#proto')) { e.preventDefault(); hideUi(false); } }, true);
document.addEventListener('keydown', e => {
  if (e.key === '`') { e.preventDefault(); $('#proto').hidden = !$('#proto').hidden; return; }
  if (e.key !== 'Escape') return;
  if (st.uiHidden) return hideUi(false);
  if (pop) { pop.remove(); pop = null; return; }
  if (document.querySelector('.cm.open')) return document.querySelector('.cm.open .cancel').click();
  if (st.panel) return st.panel.kind === 'task' || st.panel.kind === 'skill' ? back() : closePanel();
  if (['crt','board','crtIn','boardIn'].includes(st.shot)) return leaveCloseup();
  if (st.chatExpanded) { st.chatExpanded = false; updateChatMode(); }
});

/* ================= proactive and first run ================= */
let outreachDone = false;
setInterval(() => {
  if (outreachDone || Date.now() - st.lastInput < 150e3 || st.shot !== 'main') return;
  outreachDone = true; outreach();
}, 5000);
function outreach() {
  her([say('我把昨晚画的那张贴到板子上了。想着下次和你一起玩那台掌机。'), {t:'att', title:'co-op / pocket arcade', icon:'image', acts:[{label:'去看看 ›', fn:() => goCloseup('board')}]}], {wait:true});
}
function firstRun() {
  st.firstRun = true; st.model.configured = false; st.model.key = ''; st.model.tested = null;
  stream.innerHTML = ''; setCtx(null);
  st.tasks = []; st.skills = st.skills.filter(s => s.status !== 'pending'); renderRail();
  $('#comp').classList.add('disabled'); input.disabled = true; input.placeholder = '先在设置里接上模型';
  setPage = 'model'; openPanel({kind:'settings'});
}
function finishFirstRun() {
  st.firstRun = false; $('#comp').classList.remove('disabled'); input.disabled = false; input.placeholder = '和 Miku 说点什么';
  closePanel();
  her([say('接上了。我是 Miku，以后就在这儿。有事直接跟我说，我去弄；没事也可以聊。')], {wait:true});
}

const proto = $('#proto');
proto.innerHTML = `<b>原型</b><button data-p="msg">她主动来信</button><button data-p="done">完成报表任务</button><button data-p="wait">来一件等你决定的</button><button data-p="first">首次使用</button><button data-p="reset">重新开始</button><span id="perf"></span><span>按 \` 收起</span>`;
setInterval(() => {
  if (proto.hidden || !live.stats) return;
  $('#perf').textContent = st.shot === 'main' || st.shot.endsWith('In') ? `${live.stats.fps} fps · ${live.stats.pixels}` : '片段播放中';
}, 1000);
proto.onclick = e => {
  const k = e.target.dataset.p;
  if (k === 'msg') outreach();
  if (k === 'done') { const t = task('report'); if (t.status === 'run') t.hurry = true; }
  if (k === 'wait') {
    const t = {id:'w' + Date.now(), name:'周末出行', proj:'个人', status:'wait', detail:'两个时间都行，等你选', time:'刚刚', kind:'doc'};
    st.tasks.unshift(t); renderRail(); refreshList();
    her([say('周末出行查好了。周六下午和周日上午都有票，你选一个？'), {t:'choices', items:[
      {label:'周六下午', fn:() => { userSays('周六下午'); t.status = 'run'; t.started = Date.now(); t.steps = []; t.queue = [{ic:'globe', v:'预订', o:'周六 14:20'}]; t.finish = '订好了，周六 14:20。'; renderRail(); runTask(t); her([say('好，我让它订周六下午的。')]); leaveAfterAccept(); }},
      {label:'周日上午', fn:() => { userSays('周日上午'); t.status = 'run'; t.started = Date.now(); t.steps = []; t.queue = [{ic:'globe', v:'预订', o:'周日 09:10'}]; t.finish = '订好了，周日 09:10。'; renderRail(); runTask(t); her([say('好，我让它订周日上午的。')]); leaveAfterAccept(); }},
      {label:'都不去了', fn:() => { userSays('都不去了'); t.status = 'stopped'; t.detail = '不去了'; t.time = clock(); renderRail(); her([say('好，那就在家。')]); }}]}], {wait:true});
  }
  if (k === 'first') firstRun();
  if (k === 'reset') location.reload();
};

/* ================= seed conversation ================= */
function seed() {
  const deps = task('deps');
  addMsg({from:'her', parts:[say('晚上好。依赖我下午先升了，测试都过了。'), {t:'att', title:'升级依赖', meta:'3 个文件 · 测试通过', icon:'code', acts:[{label:'看改动 ›', fn:() => openPanel({kind:'task', id:'deps'})}]}]});
  addMsg({from:'me', text:'报表导出想加个按月筛选，你先出个方案我看看'});
  const planMsg = addMsg({from:'her', parts:[say('写好了。我倾向第二种，默认还是导全部。'), {t:'att', title:D.docs.plan.title, meta:'3 个文件受影响', bullets:['方案一：导出前弹窗选月份','方案二：列表页加月份筛选，导出跟随'],
    acts:[{label:'打开 ›', fn:() => openPanel({kind:'doc', id:'plan', fromChat:true})}, {label:'就按方案二做', fn:() => {}}]}]});
  addMsg({from:'me', text:'就按方案二做'});
  addMsg({from:'her', parts:[say('好，我去弄。弄完叫你。')]});
  addMsg({from:'her', parts:[say('对了，博客配图做了三张，你挑一张？'), {t:'att', title:'博客配图', thumbGrid:true, thumb:D.drafts.join(''), acts:[{label:'看大图 ›', fn:() => openPanel({kind:'task', id:'blog'})}]},
    {t:'choices', items:['第一张','第二张','第三张','都不要'].map(label => ({label, fn:() => { userSays(label); pickDraft(label); }}))}]});
  void deps; void planMsg;
}

/* ================= start ================= */
async function start() {
  setShot('main');
  renderMusic(); renderRail(); seed(); updateChatMode();
  const clips = Promise.all([
    loadClip('crt', 'media/crt-closeup.mp4').then(ok => has.crt = ok),
    loadClip('board', 'media/achievements-closeup.mp4').then(ok => has.board = ok),
    Promise.all(['pickup','read','reply','putdown'].map(k => loadClip(k, `media/phone-${k}.mp4`))).then(r => has.phone = r.every(Boolean)),
  ]);
  try {
    live = await startScene($('#live'));
    layoutStage();
  } catch (error) {
    console.error(error);
    $('#loading span').textContent = '场景载入失败：' + error.message;
    layoutStage();
    return;
  }
  await clips;
  $('#loading').classList.add('gone');
  // The report task keeps working in the background.
  runTask(task('report'));
}
layoutStage();
start();
