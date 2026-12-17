// Current skills and the review changes behind them have separate identities.
import { escapeHtml as esc, markdown } from './markdown.js';
import { header, icon, rerender } from './panel.js';
import { linesOf, lineHtml } from './result-tabs.js';

const date = iso => { const d = new Date(iso); return d.toDateString() === new Date().toDateString() ? '今天' : `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')}`; };
const groups = [['pending', '等你确认'], ['unfinished', '没做完']];
const statusLabel = { applied:'已应用', reverted:'已撤销', rejected:'先不用', pending:'待确认', applying:'启用中', reverting:'恢复中' };
const used = skill => !skill.usedAt ? '还没用过' : date(skill.usedAt) === '今天' ? '今天用过' : date(skill.usedAt) + ' 用过';
const historyRow = c => `<button class="skill-change" data-skill="${esc(c.id)}"><span>${esc(c.rationale || c.reason || c.title || c.name)}</span><small>${date(c.createdAt)} · ${statusLabel[c.status] || ''}</small></button>`;
const groupOf = status => status === 'applying' || status === 'reverting' ? 'unfinished' : status;
const live = event => event.type === 'skills' || event.type === 'snapshot';
const firstLine = text => String(text || '').split(/\r?\n/).find(Boolean) || '';
// A candidate names one skill, or several joined by ", ".
const namesOf = candidate => String(candidate.name || '').split(', ').filter(Boolean);

// One line about her latest review, so a review that found nothing or failed is not silent.
function reviewLine(review) {
  if (!review) return '';
  const title = `「${review.title || '一项任务'}」`;
  const text = review.status === 'queued' || review.status === 'running' || review.status === 'steered' ? `她正在复盘${title}…`
    : review.status === 'returned' ? `最近一次复盘${title}：${firstLine(review.result) || '没有需要改的做法'}`
    : `最近一次复盘${title}没有完成${review.error ? '：' + firstLine(review.error) : ''}`;
  return `<p class="from review-line" title="${esc([review.result, review.error].filter(Boolean).join('\n'))}">${esc(text)}</p>`;
}

export function skillsPanel({ api, store }) {
  return {
    render(el, params, nav) {
      let closed = false, saving = false, loadId = 0, approval, archiveOpen = false;
      el.innerHTML = header({ title: '做法' }) + `<div class="wb"><div data-review></div>
        <div class="skill-settings" hidden><label><span>她整理的做法先给我确认</span><input type="checkbox" role="switch" class="toggle"></label>
        <div class="bad" role="status"></div></div>
        <div data-skill-list><div class="empty">正在读取…</div></div><div data-archived></div></div>`;
      const archivedList = el.querySelector('[data-archived]');
      const review = el.querySelector('[data-review]'), list = el.querySelector('[data-skill-list]');
      const settings = el.querySelector('.skill-settings'), checkbox = settings.querySelector('input');
      const errorLine = settings.querySelector('.bad');
      function showApproval(value) {
        approval = checkbox.checked = value;
        settings.hidden = false;
      }
      async function load() {
        const id = ++loadId;
        try {
          const { candidates, reviews = [], writeApproval, skills = [] } = await api('/skills');
          if (closed || id !== loadId) return;
          const archived = skills.filter(s => s.archivedAt);
          const active = skills.filter(s => !s.archivedAt);
          const changes = candidates.filter(c => !groups.some(([key]) => key === groupOf(c.status)));
          const pending = groups.map(([key,label]) => {
            const rows = candidates.filter(c => groupOf(c.status) === key);
            return rows.length ? `<div class="gh"><span>${label}</span><span>${rows.length}</span></div>` +
              rows.map(c => `<button class="li" data-skill="${esc(c.id)}"><span class="si wait"></span>
                <div><div class="nm">${esc(c.title || c.name)}</div><div class="mt">${esc(c.rationale || c.reason)}</div></div>
                <span class="rt">${date(c.createdAt)}</span></button>`).join('') : '';
          }).join('');
          const body = pending + `<div class="gh"><span>在用的</span><span>${active.length}</span></div>` +
            active.map(s => `<button class="li done" data-method="${esc(s.name)}">
              <span class="si">${icon('book')}</span><div><div class="nm">${esc(s.title || s.name)}</div>
              <div class="mt">${esc(s.description || '')}</div></div><span class="rt">${used(s)}</span></button>`).join('') +
            (active.length || pending ? '' : '<div class="empty">她还没有整理出新的做法</div>') +
            (changes.length || reviews.length ? `<details class="skill-history" ${params.history ? 'open' : ''}>
              <summary>修改记录 <small>${changes.length}</small></summary>${reviewLine(reviews[0])}
              ${changes.map(historyRow).join('')}</details>` : '');
          rerender(el, () => {
            review.innerHTML = reviews[0]?.status === 'running' ? reviewLine(reviews[0]) : '';
            if (!saving) showApproval(writeApproval);
            list.innerHTML = body;
            const history = list.querySelector('details');
            if (history) history.ontoggle = () => { params.history = history.open; };
            archivedList.innerHTML = archived.length ? `<button class="gh fold" data-fold aria-expanded="${archiveOpen}" aria-controls="skill-archive"><span>${icon('back')}已归档</span><span>${archived.length}</span></button>
              <div id="skill-archive" ${archiveOpen ? '' : 'hidden'}>${archived.map(skill => `<div class="li done arch"><span class="si">${icon('book')}</span>
                <div><div class="nm">${esc(skill.title || skill.name)}</div><div class="mt">${esc(skill.description || '')}</div></div>
                <span class="rt"><button class="b2" data-restore="${esc(skill.name)}" title="${esc(`${date(skill.archivedAt)} 归档${skill.usedAt ? '，' + date(skill.usedAt) + ' 最后用过' : ''}`)}">恢复</button></span></div>`).join('')}
                <p class="bad" data-archive-error role="status"></p></div>` : '';
          });
        } catch (error) { if (!closed && id === loadId) list.innerHTML = `<div class="empty">${esc(error.message)}</div>`; }
      }
      checkbox.onchange = async () => {
        const previous = approval;
        saving = checkbox.disabled = true;
        errorLine.textContent = '';
        try {
          const { writeApproval } = await api('/skills/settings', { writeApproval: checkbox.checked });
          if (closed) return;
          showApproval(writeApproval);
          void load();
        } catch (error) {
          if (closed) return;
          showApproval(previous);
          errorLine.textContent = error.message;
        } finally { saving = checkbox.disabled = false; }
      };
      async function restore(button) {
        const error = archivedList.querySelector('[data-archive-error]');
        button.disabled = true; error.textContent = '';
        try {
          await api(`/skills/library/${encodeURIComponent(button.dataset.restore)}/restore`, {});
          if (!closed) void load();
        } catch (failure) {
          if (closed) return;
          button.disabled = false; error.textContent = failure.message;
        }
      }
      el.onclick = event => {
        const method = event.target.closest('[data-method]');
        if (method) return nav.open('skill', { name: method.dataset.method });
        const fold = event.target.closest('[data-fold]');
        if (fold) {
          archiveOpen = !archiveOpen;
          fold.setAttribute('aria-expanded', String(archiveOpen));
          archivedList.querySelector('#skill-archive').hidden = !archiveOpen;
          return;
        }
        const restoring = event.target.closest('[data-restore]');
        if (restoring) return void restore(restoring);
        const row = event.target.closest('[data-skill]'); if (row) nav.open('skill', { id: row.dataset.skill });
      };
      const unsubscribe = store.subscribe((_state, events = []) => { if (events.some(live)) void load(); });
      void load();
      return () => { closed = true; unsubscribe(); el.onclick = null; };
    },
  };
}

// A unified diff with full context becomes each file in full, changed lines marked.
function parseDiff(diff) {
  const files = [];
  let file, oldFile = '', inHunk = false, oldLine = 0, newLine = 0;
  for (const line of linesOf(diff)) {
    if (line.startsWith('Index:') || /^={3,}$/.test(line)) { inHunk = false; continue; }
    if (!inHunk && line.startsWith('--- ')) { oldFile = line.slice(4).split('\t')[0]; continue; }
    if (!inHunk && line.startsWith('+++ ')) {
      const name = line.slice(4).split('\t')[0];
      file = { name: name === '/dev/null' ? oldFile : name, gone: name === '/dev/null', added: oldFile === '/dev/null', lines: [] };
      files.push(file);
      continue;
    }
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) { inHunk = true; oldLine = +hunk[1]; newLine = +hunk[2]; continue; }
    if (!inHunk || !file || line.startsWith('\\')) continue;
    if (line.startsWith('+')) file.lines.push(['ad', '+ ' + line.slice(1), newLine++]);
    else if (line.startsWith('-')) file.lines.push(['rm', '− ' + line.slice(1), oldLine++]);
    else { file.lines.push(['ct', '  ' + line.slice(1), newLine++]); oldLine++; }
  }
  return files;
}
// Candidates only change files under pi/skills; show the part after it, keep the full path as a tooltip.
const shortPath = name => name.replace(/^.*?[\\/]pi[\\/](?:miku-)?skills[\\/]/i, '');
const fileLabel = ({ name, gone, added }) => shortPath(name) + (added ? ' · 新文件' : gone ? ' · 删除' : '');
function filesHtml(files) {
  return files.map(file => `<div class="sk-file"><strong title="${esc(file.name)}"><bdi>${esc(fileLabel(file))}</bdi></strong>
    <pre class="wrap">${file.lines.map(lineHtml).join('')}</pre></div>`).join('');
}

const footFor = {
  pending: ['<button class="b1" data-do="approve">用这个</button><button class="b2" data-do="reject">先不用</button>', '选择先不用会保留修改记录，不改文件。'],
  applying: ['<button class="b1" data-do="approve">继续启用</button>', '上次启用没有做完，继续会把剩下的文件改好。'],
  reverting: ['<button class="b1" data-do="undo">继续恢复</button>', '上次恢复没有做完，继续会把剩下的文件改回去。'],
};

function currentSkill(el, skill, candidates, nav, api, onChanged, onOpenTask) {
  const { name, title, description, text, files, managed, pinned } = skill;
  const path = '/skills/library/' + encodeURIComponent(name);
  const changes = candidates.filter(c => namesOf(c).includes(name) && ['applied','rejected','reverted'].includes(c.status));
  const source = changes.find(c => c.status === 'applied' && c.sources?.length)?.sources[0];
  const group = (dir, label) => {
    const names = files.filter(file => file.startsWith(dir + '/'));
    if (!names.length) return '';
    return `<details class="skill-group"><summary>${label} <small>${names.length}</small></summary>` +
      names.map(file => `<details class="skill-support" data-file="${esc(file)}"><summary>${esc(file.slice(dir.length+1))}</summary><div></div></details>`).join('') + '</details>';
  };
  const body = title ? text.replace(/^#\s+[^\n]+\n?/, '') : text;
  const remove = managed ? `<button class="ib" data-archive-method aria-label="移至归档">${icon('trash')}</button>` : '';
  el.innerHTML = header({title:title || name, sub:title ? esc(name) : '', back:true, right:remove}) +
    `<div class="wb"><div class="pad skill-detail method">
      <p class="note-her">${esc(description || '')}</p>
      <article class="doc md res-body">${markdown(body)}</article>
      ${group('references','参考资料')}${group('scripts','脚本')}${group('templates','模板')}
      ${changes.length ? `<details class="skill-group"><summary>修改记录 <small>${changes.length}</small></summary>${changes.map(historyRow).join('')}</details>` : ''}
      ${managed ? `<label class="skill-pin"><input type="checkbox" data-pin="${esc(name)}" ${pinned?'checked':''}>固定，不自动归档</label>` : ''}
      <div class="from">${source ? `来自 <button class="link" data-source-task="${esc(source.sessionId)}">${esc(source.title || '一项任务')}</button> · ` : ''}${used(skill)}</div>
      <div class="bad" role="alert" data-method-error></div>
    </div></div>`;
  const error = el.querySelector('[data-method-error]');
  for (const item of el.querySelectorAll('.skill-support')) item.ontoggle = async () => {
    const target = item.querySelector('div');
    if (!item.open || target.childNodes.length) return;
    target.textContent = '正在读取…';
    try {
      const file = item.dataset.file;
      const content = await api(path + '/document?file=' + encodeURIComponent(file));
      target.innerHTML = /\.md$/i.test(file) ? `<article class="doc md">${markdown(content.text)}</article>` : `<pre>${esc(content.text)}</pre>`;
    } catch (e) { target.textContent = e.message; }
  };
  el.onchange = async event => {
    const input = event.target.closest('[data-pin]');
    if (!input) return;
    input.disabled = true;
    try { await api(path + '/pin', {pinned:input.checked}); }
    catch (e) { input.checked = !input.checked; error.textContent = e.message; }
    finally { input.disabled = false; }
  };
  el.onclick = async event => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.dataset.skill) return nav.open('skill', { id:target.dataset.skill });
    if (target.dataset.sourceTask) return onOpenTask(target.dataset.sourceTask);
    if (!target.hasAttribute('data-archive-method') || !window.confirm('移除这项做法及其配套文件？之后可以从「已归档」恢复。')) return;
    target.disabled = true;
    try {
      await api(path + '/archive', {});
      if (target.isConnected) { onChanged(); nav.back(); }
    } catch (e) { target.disabled = false; error.textContent = e.message; }
  };
}

export function skillPanel({ api, store, onChanged, onOpenTask }) {
  return {
    child: true,
    render(el, { id, name }, nav) {
      if (name) {
        let closed = false;
        el.innerHTML = header({title:'做法',back:true}) + '<div class="wb"><div class="empty">正在读取…</div></div>';
        Promise.all([api('/skills/library/' + encodeURIComponent(name) + '/document'), api('/skills')])
          .then(([skill, overview]) => { if (!closed) currentSkill(el, skill, overview.candidates, nav, api, onChanged, onOpenTask); })
          .catch(e => { if (!closed) el.querySelector('.wb').textContent = e.message; });
        return () => { closed = true; el.onclick = el.onchange = null; };
      }
      let closed = false, busy = false;
      el.innerHTML = header({ title: '做法', back: true }) + '<div class="wb"><div class="empty">正在读取…</div></div>';
      async function load() {
        try {
          const c = await api(`/skills/${encodeURIComponent(id)}/diff`);
          if (closed || busy) return;
          const files = parseDiff(c.diff || '');
          // A new way of working reads as the document it is; only changes to existing ones show a diff.
          const created = files.every(file => file.added) && files.some(file => file.added && /(^|[\\/])SKILL\.md$/i.test(file.name));
          const main = created ? files.find(file => /(^|[\\/])SKILL\.md$/i.test(file.name)) : undefined;
          const doc = main && markdown(main.lines.map(line => line[1].slice(2)).join('\n').replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '').trim());
          const [buttons, explain] = footFor[c.status] || [];
          // Undoing a new skill deletes it. For an edit, undo restores the previous files.
          const label = created ? '撤销创建' : '撤销这次改动';
          const right = c.status === 'applied' ? `<button class="ib${created ? ' danger' : ''}" data-do="undo"
            ${created ? `data-confirm="删除做法「${esc(c.title || c.name)}」？"` : ''} aria-label="${label}">${icon('undo')}</button>` : '';
          const sources = (c.sources || []).map(s => `<button class="link" data-source-task="${esc(s.sessionId)}">「${esc(s.title || '一项任务')}」</button>`).join('、');
          rerender(el, () => { el.innerHTML = header({ title: c.title || c.name, back: true, right, sub: c.title && c.title !== c.name ? esc(c.name) : '' }) + `
            ${right ? '<div class="pad bad" data-note role="alert" hidden></div>' : ''}
            <div class="wb"><div class="pad skill-detail">
            ${created ? `<p class="from">新建的做法${sources ? ' · 来自 ' + sources : ''}</p>` : ''}
            ${c.summary && c.summary !== (c.rationale || c.reason) ? `<p class="note-her">${esc(c.summary)}</p>` : ''}
            <div class="why"><small>她的理由</small><p class="note-her">${esc(c.rationale || c.reason)}</p></div>
            ${sources && !created ? `<p class="from">来自 ${sources}</p>` : ''}
            ${files.length > 1 ? `<p class="from">改动 ${files.length} 个文件：${esc(files.map(fileLabel).join('、'))}</p>` : ''}
            ${c.checks?.length ? `<div class="checks"><small>检查</small>${c.checks.map(text => `<p class="from">${esc(shortPath(text))}</p>`).join('')}</div>` : ''}
            ${c.conflicts?.length ? `<p class="bad">文件在这之后被改过。下面先是当前内容与候选依据的差别，确认前请先看看。</p>${filesHtml(parseDiff(c.conflicts.join('\n')))}` : ''}
            ${doc ? `<article class="doc md res-body">${doc}</article>${filesHtml(files.filter(file => file !== main))}` : filesHtml(files)}
            </div></div>${buttons ? `<div class="wf">${buttons}<small data-note role="status">${esc(explain)}</small></div>` : ''}`; });
        } catch (error) { if (!closed) el.querySelector('.wb').innerHTML = `<div class="empty">${esc(error.message)}</div>`; }
      }
      el.onclick = async event => {
        const source = event.target.closest('[data-source-task]');
        if (source) return onOpenTask(source.dataset.sourceTask);
        const button = event.target.closest('[data-do]');
        const action = button?.dataset.do;
        if (!action || busy) return;
        if (button.dataset.confirm && !window.confirm(button.dataset.confirm)) return;
        busy = true;
        el.querySelectorAll('[data-do]').forEach(button => { button.disabled = true; });
        try {
          await api(`/skills/${encodeURIComponent(id)}/${action}`, {});
          if (closed) return;
          onChanged(); nav.back();
        } catch (error) {
          if (closed) return;
          busy = false;
          el.querySelectorAll('[data-do]').forEach(button => { button.disabled = false; });
          const note = el.querySelector('[data-note]');
          note.textContent = error.message; note.classList.add('bad'); note.hidden = false;
        }
      };
      const unsubscribe = store.subscribe((_state, events = []) => { if (events.some(live)) void load(); });
      void load();
      return () => { closed = true; unsubscribe(); el.onclick = null; el.onchange = null; };
    },
  };
}
