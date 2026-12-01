// Ways of working (Skill improvements): list first, then one change with her reason and the new lines.
import { escapeHtml as esc } from './markdown.js';
import { header, icon } from './panel.js';

const date = iso => { const d = new Date(iso); return d.toDateString() === new Date().toDateString() ? '今天' : `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')}`; };
const groups = [['pending', '等你确认'], ['applied', '已启用'], ['rejected', '没用的'], ['reverted', '已恢复原样']];

export function skillsPanel({ api, onChanged }) {
  return {
    render(el, _params, nav) {
      el.innerHTML = header({ title: '做法' }) + '<div class="wb"><div class="empty">正在读取…</div></div>';
      api('/skills').then(({ candidates }) => {
        const row = c => `<button class="li ${c.status === 'pending' ? '' : 'done'}" data-skill="${esc(c.id)}">${c.status === 'pending' ? '<span class="si wait"></span>' : `<span class="si">${icon('book')}</span>`}<div><div class="nm">${esc(c.name)}</div><div class="mt">${esc(c.reason)}</div></div><span class="rt">${date(c.createdAt)}</span></button>`;
        const body = groups.map(([status, label]) => {
          const list = candidates.filter(c => c.status === status);
          return list.length ? `<div class="gh"><span>${label}</span></div>${list.map(row).join('')}` : '';
        }).join('');
        el.querySelector('.wb').innerHTML = body || '<div class="empty">她还没有整理出新的做法</div>';
      }, error => { el.querySelector('.wb').innerHTML = `<div class="empty">${esc(error.message)}</div>`; });
      el.onclick = event => { const row = event.target.closest('[data-skill]'); if (row) nav.open('skill', { id: row.dataset.skill }); };
      return () => { el.onclick = null; };
    },
  };
}

// Display each file and its changes from the candidate's unified diff.
function changeHtml(diff) {
  const lines = [];
  let inHunk = false, oldFile = '';
  for (const line of diff.split('\n')) {
    if (line.startsWith('Index:') || /^={3,}$/.test(line)) { inHunk = false; continue; }
    if (!inHunk && line.startsWith('--- ')) { oldFile = line.slice(4).split('\t')[0]; continue; }
    if (!inHunk && line.startsWith('+++ ')) {
      const file = line.slice(4).split('\t')[0];
      lines.push('<strong>' + esc(file === '/dev/null' ? oldFile : file) + '</strong>');
      continue;
    }
    if (line.startsWith('@@')) { inHunk = true; continue; }
    if (!inHunk) continue;
    if (line.startsWith('+')) lines.push('<span class="nw"><em>新增</em>' + esc(line.slice(1)) + '</span>');
    else if (line.startsWith('-')) lines.push('<span class="removed"><em>删除</em>' + esc(line.slice(1)) + '</span>');
    else if (line.startsWith(' ')) lines.push('<span>' + esc(line.slice(1)) + '</span>');
  }
  return lines.join('');
}

export function skillPanel({ api, onChanged }) {
  return {
    child: true,
    render(el, { id }, nav) {
      el.innerHTML = header({ title: '做法', back: true }) + '<div class="wb"><div class="empty">正在读取…</div></div>';
      api(`/skills/${encodeURIComponent(id)}/diff`).then(c => {
        const foot = c.status === 'pending' ? '<button class="b1" data-do="approve">用这个</button><button class="b2" data-do="reject">先不用</button>'
          : c.status === 'applied' ? '<button class="b2" data-do="undo">恢复原来的</button>' : '';
        el.innerHTML = header({ title: c.name, back: true }) + `<div class="wb"><div class="pad" style="display:flex;flex-direction:column;gap:.5rem">
          <p class="note-her">${esc(c.reason)}</p>
          ${c.conflicts?.length ? '<p class="from">文件在这之后被改过，确认前请先看看当前内容。</p>' : ''}
          <div class="sk">${changeHtml(c.diff || '')}</div></div></div>${foot ? `<div class="wf">${foot}</div>` : ''}`;
      }, error => { el.querySelector('.wb').innerHTML = `<div class="empty">${esc(error.message)}</div>`; });
      el.onclick = async event => {
        const action = event.target.closest('[data-do]')?.dataset.do;
        if (!action) return;
        event.target.disabled = true;
        try { await api(`/skills/${encodeURIComponent(id)}/${action}`, {}); onChanged(); nav.back(); }
        catch (error) { event.target.disabled = false; el.querySelector('.note-her')?.insertAdjacentHTML('afterend', `<p class="bad">${esc(error.message)}</p>`); }
      };
      return () => { el.onclick = null; };
    },
  };
}
