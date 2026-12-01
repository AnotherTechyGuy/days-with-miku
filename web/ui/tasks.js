// Tasks: the list, a running task's steps with stop, and a finished task's result with annotations.
// Input about a task always goes through the chat composer as context.
import { escapeHtml as esc, markdown } from './markdown.js';
import { header, icon } from './panel.js';

const live = new Set(['queued', 'running']);
const verbs = { read: '读取', write: '写入', edit: '修改', bash: '运行', powershell: '运行', grep: '搜索', find: '查找', ls: '列出' };
const stepIcon = { read: 'file', write: 'edit', edit: 'edit', bash: 'term', powershell: 'term', grep: 'search', find: 'search', ls: 'folder' };
const clock = iso => new Date(iso).toTimeString().slice(0, 5);
const today = iso => new Date(iso).toDateString() === new Date().toDateString();
const base = path => String(path).split(/[\\/]/).filter(Boolean).pop() || path;
const extOf = path => (/\.([a-z0-9]+)$/i.exec(path)?.[1] || '').toLowerCase();
const isPage = path => ['html', 'htm'].includes(extOf(path));
const isImage = path => ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(extOf(path));
const isDoc = path => ['md', 'markdown', 'txt'].includes(extOf(path));
const absolute = (cwd, path) => /^([a-z]:[\\/]|\/)/i.test(path) ? path : `${cwd.replace(/[\\/]$/, '')}\\${path}`;


export function rowHtml(task, preview) {
  const status = task.run.status, running = live.has(status);
  const si = running ? '<span class="si"><span class="spin"></span></span>'
    : status === 'returned' ? `<span class="si">${icon('check')}</span>` : `<span class="si stopped">${icon('stop')}</span>`;
  const detail = running ? (status === 'queued' ? '排队中' : preview?.tool ? `${verbs[preview.tool] || preview.tool} ${preview.toolDetail || ''}` : '在想')
    : status === 'returned' ? '完成' : status === 'failed' ? '没有完成' : status === 'stopped' ? '停下了' : '中断了';
  let time = '';
  const minutes = Math.floor((Date.now() - Date.parse(task.run.startedAt)) / 60e3);
  const end = task.run.endedAt || task.run.startedAt;
  if (status === 'running' && Number.isFinite(minutes)) time = minutes > 0 ? minutes + ' 分钟' : '刚刚';
  if (!running && Number.isFinite(Date.parse(end))) time = clock(end);
  return `<button class="li ${running ? '' : 'done'}" data-task="${esc(task.id)}">${si}<div><div class="nm">${esc(task.title)}</div><div class="mt">${esc(detail.trim())}</div></div><span class="rt">${esc(time)}</span></button>`;
}

export function tasksPanel({ store }) {
  let older = false;
  return {
    render(el, _params, nav) {
      const draw = () => {
        const tasks = store.tasks();
        const active = tasks.filter(t => live.has(t.run.status));
        const queued = active.filter(t => t.run.status === 'queued').length;
        const running = active.length - queued;
        const done = tasks.filter(t => !live.has(t.run.status) && today(t.run.endedAt || t.run.startedAt));
        const earlier = tasks.filter(t => !live.has(t.run.status) && !today(t.run.endedAt || t.run.startedAt));
        const sub = [running && `${running} 件在做`, queued && `${queued} 件排队`, done.length && `今天结束 ${done.length} 件`].filter(Boolean).join(' · ') || '手上没事';
        const rows = list => list.map(t => rowHtml(t, store.preview(t.runId))).join('');
        el.innerHTML = header({ title: '任务', sub }) + `<div class="wb">
          ${active.length ? `<div class="gh"><span>手上的事</span></div>${rows(active)}` : ''}
          ${done.length ? `<div class="gh"><span>今天结束</span></div>${rows(done)}` : ''}
          ${older && earlier.length ? `<div class="gh"><span>更早</span></div>${rows(earlier)}` : ''}
          ${!tasks.length ? '<div class="empty">还没有交给她的事</div>' : ''}
          ${earlier.length ? `<button class="more" data-older><span>${older ? '收起更早的任务' : '更早的任务'}</span><span>${older ? '‹' : '›'}</span></button>` : ''}</div>`;
      };
      draw();
      el.onclick = event => {
        const row = event.target.closest('[data-task]');
        if (row) nav.open('task', { id: row.dataset.task });
        if (event.target.closest('[data-older]')) { older = !older; draw(); }
      };
      const stop = store.subscribe(draw);
      const timer = setInterval(draw, 30_000);
      return () => { stop(); clearInterval(timer); el.onclick = null; };
    },
  };
}

export function taskPanel({ store, api, desktop, chat, annotate }) {
  return {
    child: true,
    render(el, { id }, nav) {
      let steps = { steps: [], changes: [] }, loaded = false, mode = null, selectedPath, expanded = false, closed = false, request = 0;
      let detachAnnotation, displayedRun;
      const fetchSteps = async () => {
        const current = ++request;
        try {
          const value = await api(`/tasks/${encodeURIComponent(id)}/steps`);
          if (closed || current !== request) return;
          steps = value; loaded = true; draw();
        } catch (error) {
          if (!closed && current === request) chat.system(error.message);
        }
      };
      const quoted = () => { const c = chat.context(); return c?.taskId === id ? c.step : undefined; };
      function stepRow(step, i, now) {
        const verb = verbs[step.tool] || step.tool;
        return `<div class="st ${now ? 'now' : ''} ${quoted() === i ? 'quoted' : ''}"><span class="k">${now ? '<span class="spin"></span>' : icon(stepIcon[step.tool] || 'term')}</span>
          <span class="lb"><b>${esc(verb)}</b> <span>${esc(step.detail)}</span>${step.isError ? ' · 出错' : ''}</span>
          ${now ? '' : `<button class="q" data-quote="${i}">${icon('quote')}引用</button>`}
          ${step.output && (step.isError || step.tool === 'bash' || step.tool === 'powershell') ? `<div class="out">${esc(step.output.split('\n').slice(-6).join('\n'))}</div>` : ''}</div>`;
      }
      function draw() {
        const task = store.task(id);
        if (!task) { el.innerHTML = header({ title: '任务', back: true }) + '<div class="wb"><div class="empty">找不到这件任务</div></div>'; return; }
        const status = task.run.status, running = live.has(status);
        const session = store.state.sessions.get(task.sessionId);
        if (running) {
          detachAnnotation?.(); detachAnnotation = null;
          const preview = store.preview(task.runId);
          const now = preview?.tool ? stepRow({ tool: preview.tool, detail: preview.toolDetail || '' }, steps.steps.length, true) : '';
          const scroller = el.querySelector('.wb'), atEnd = !scroller || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40;
          el.innerHTML = header({ title: task.title, back: true, spin: true, right: `<button class="ib txt stop" data-stop>${icon('stop')}停下</button>` })
            + `<div class="wb"><div class="steps">${steps.steps.map((s, i) => stepRow(s, i)).join('')}${now}${status === 'queued' ? '<p class="stopped-note">排队中，前面的工作做完就开始。</p>' : ''}</div></div>`;
          const wb = el.querySelector('.wb'); if (atEnd) wb.scrollTop = wb.scrollHeight;
          mode = 'running'; return;
        }
        if (mode === 'result' && displayedRun === task.runId && el.querySelector('[data-result]')) return;
        displayedRun = task.runId;
        mode = 'result';
        detachAnnotation?.(); detachAnnotation = null;
        const openers = `<button class="ib" data-file-open="folder" data-tip="打开文件夹">${icon('folder')}</button>`;
        if (!loaded) { el.innerHTML = header({ title: task.title, back: true, right: openers }) + '<div class="wb"><div class="empty">正在读取成果…</div></div>'; return; }
        const files = steps.changes.map(change => ({ ...change, abs: absolute(session?.cwd || '', change.path) }));
        const lead = files.find(f => f.path === selectedPath) || files.find(f => isPage(f.path)) || files.find(f => isImage(f.path)) || files.find(f => isDoc(f.path) && f.kind === 'write') || files[0];
        selectedPath = lead?.path;
        const picker = files.length > 1 ? '<select data-result-file aria-label="选择成果文件">' + files.map(f =>
          '<option value="' + esc(f.path) + '"' + (f === lead ? ' selected' : '') + '>' + esc(f.path) + '</option>').join('') + '</select>' : '';
        const right = (lead ? `<button class="ib" data-file-open="lead" data-tip="用系统程序打开">${icon('ext')}</button>` : '') + openers;
        let body = '';
        if (lead && (isPage(lead.path) || isImage(lead.path))) body = `<div class="canvas" data-result>${isPage(lead.path)
          ? `<iframe class="page-frame" title="网页成果" sandbox="allow-scripts allow-same-origin"></iframe>` : `<img class="page-img" alt="">`}</div>`;
        else if (lead && isDoc(lead.path) && lead.kind === 'write') body = `<div class="wb" data-result><div class="doc">${markdown(lead.content || '')}</div></div>`;
        else body = `<div class="wb" data-result>${task.run.result ? `<div class="doc">${markdown(task.run.result)}</div>` : ''}${lead ? diffHtml(lead) : ''}${status !== 'returned' ? `<p class="stopped-note">${esc(task.run.error || '这件事停在了这里。要接着做，跟她说一声。')}</p>` : ''}</div>`;
        el.innerHTML = header({ title: task.title, back: true, right }) + picker + body;
        const canvas = el.querySelector('.canvas');
        if (canvas) {
          const detach = annotate(canvas, task, lead.path);
          const media = canvas.querySelector('iframe, img');
          let previewUrl;
          detachAnnotation = () => { detach(); if (previewUrl) void desktop.preview.close(previewUrl); };
          desktop.preview.open(task.id, lead.path).then(url => {
            if (closed || !canvas.isConnected) return desktop.preview.close(url);
            previewUrl = url; media.src = url;
          }).catch(error => { if (canvas.isConnected) chat.system(error.message); });
        }
        el.lead = lead; el.cwd = session?.cwd;
      }
      function diffHtml(file) {
        const split = text => text ? text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n') : [];
        let lines, summary, more = '';
        if (file.kind === 'write') {
          const all = split(file.content);
          const visible = expanded ? all : all.slice(0, 400);
          lines = visible.map(line => ['ct', line]);
          summary = '写入 ' + all.length + ' 行';
          if (visible.length < all.length) {
            summary += ' · 已显示 ' + visible.length + ' 行';
            more = '<button class="more" data-expand>展开剩余 ' + (all.length - visible.length) + ' 行</button>';
          }
        } else {
          lines = file.edits.flatMap(e => [...split(e.oldText).map(l => ['rm', '− ' + l]), ...split(e.newText).map(l => ['ad', '+ ' + l])]);
          summary = '+' + lines.filter(l => l[0] === 'ad').length + ' −' + lines.filter(l => l[0] === 'rm').length;
        }
        return '<div class="files"><div class="fd"><div class="fh">' + icon('file') + esc(file.path) + '<em>' + summary +
          '</em></div><pre>' + lines.map(([c, l]) => '<span class="' + c + '">' + esc(l) + '</span>').join('') + '</pre>' + more + '</div></div>';
      }
      el.onchange = event => {
        if (!event.target.matches('[data-result-file]')) return;
        selectedPath = event.target.value; expanded = false;
        chat.setContext({ ...chat.context(), taskId: id, annotation: undefined, quote: undefined });
        mode = null; draw();
      };
      el.onclick = async event => {
        if (event.target.closest('[data-expand]')) { expanded = true; mode = null; draw(); return; }
        const quote = event.target.closest('[data-quote]');
        if (quote) { chat.setContext({ ...(chat.context()?.taskId === id ? chat.context() : {}), taskId: id, step: +quote.dataset.quote }); chat.focus(); mode = null; draw(); return; }
        if (event.target.closest('[data-stop]')) {
          const task = store.task(id);
          await api(`/sessions/${encodeURIComponent(task.sessionId)}/stop`, {}).catch(error => chat.system(error.message));
          return;
        }
        const open = event.target.closest('[data-file-open]')?.dataset.fileOpen;
        if (open === 'folder' && el.cwd) desktop.shell.open(el.cwd);
        if (open === 'lead' && el.lead) desktop.shell.open(el.lead.abs);
      };
      // Selecting text in a written result quotes it into the composer.
      el.onmouseup = () => setTimeout(() => {
        const text = getSelection().toString().trim();
        el.querySelector('.pop')?.remove();
        if (!text || !el.contains(getSelection().anchorNode) || !getSelection().anchorNode.parentElement?.closest('.doc, pre, .out')) return;
        const r = getSelection().getRangeAt(0).getBoundingClientRect(), w = el.getBoundingClientRect();
        const pop = document.createElement('div');
        pop.className = 'pop'; pop.style.left = Math.max(8, r.left - w.left) + 'px'; pop.style.top = (r.top - w.top - 40) + 'px';
        pop.innerHTML = '<button>问 Miku</button>';
        pop.onmousedown = e => e.preventDefault();
        pop.onclick = () => { pop.remove(); getSelection().removeAllRanges(); chat.setContext({ taskId: id, quote: text }); chat.focus(); };
        el.append(pop);
      }, 0);
      chat.viewTask(id);
      if (!chat.context() || chat.context().taskId !== id) chat.setContext({ taskId: id });
      draw();
      fetchSteps();
      const stop = store.subscribe((_state, events) => {
        const task = store.task(id);
        const changed = events.some(e => e.type === 'snapshot' || (e.sessionId === task?.sessionId && e.type === 'tool-end'));
        const finished = task && !live.has(task.run.status);
        const ended = finished && (mode === 'running' || displayedRun !== task.runId);
        if (ended) { mode = null; loaded = false; draw(); }
        if (ended || changed) void fetchSteps();
        if (task && (!finished || mode === 'running')) draw();
      });
      return () => { closed = true; detachAnnotation?.(); chat.viewTask(null); stop(); el.onclick = el.onmouseup = el.onchange = null; if (chat.context()?.taskId === id && !chat.context().annotation?.notes.length) chat.setContext(null); };
    },
  };
}
