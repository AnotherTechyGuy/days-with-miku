import { icon } from './panel.js';
import { helpIcon } from './tooltips.js';

let nextDirectoryId = 0;

export const modelDirectoryFields = `<div class="fld model-directory">
  <div class="fld-head"><div class="help-label"><label>模型目录</label>${helpIcon('模型目录说明', '获取目录只会读取服务商列出的模型。实际调用权限需要发送测试请求验证。')}</div>
    <div class="settings-actions"><button class="b2" type="button" data-directory-fetch>${icon('refresh')}获取可用模型</button>
    <button class="b2 setting-expand" type="button" data-directory-toggle aria-expanded="false"><span>选择模型</span>${icon('back')}</button></div>
  </div>
  <div class="model-ids" data-directory-summary></div>
  <div data-directory-fields hidden>
    <div class="row">
      <input data-model aria-label="搜索或输入模型 ID" placeholder="搜索模型，或输入完整模型 ID" autocomplete="off" spellcheck="false">
      <button class="b2 setting-icon" type="button" data-directory-clear aria-label="清除模型搜索">${icon('x')}</button>
      <button class="b2 setting-icon" type="button" data-add-model aria-label="手动添加模型">${icon('plus')}</button>
    </div>
    <div class="model-directory-toolbar">
      <small data-directory-count></small>
      <button class="b2 setting-icon" type="button" data-directory-copy aria-label="复制模型 ID">${icon('copy')}</button>
      <label><input type="checkbox" data-directory-selected>仅看已选</label>
    </div>
    <div class="model-directory-list" role="listbox" aria-label="模型候选" tabindex="0"></div>
  </div>
  <small data-directory-status role="status"></small>
  <small data-model-impact role="status"></small>
</div>`;

export function modelDirectory(form, { api, draft, initial = [], presets = [], single, open, onChange }) {
  const $ = selector => form.querySelector(selector);
  const toggle = $('[data-directory-toggle]'), fields = $('[data-directory-fields]');
  const directoryId = 'model-directory-' + ++nextDirectoryId;
  fields.id = directoryId;
  toggle.setAttribute('aria-controls', directoryId);
  const input = $('[data-model]'), selected = new Set(initial);
  const list = $('.model-directory-list'), count = $('[data-directory-count]');
  const fetchButton = $('[data-directory-fetch]'), status = $('[data-directory-status]'), copy = $('[data-directory-copy]');
  const summary = $('[data-directory-summary]');
  const known = new Map(presets.map(m => [m.id, m]));
  const manual = new Set();
  const capabilities = new Map();
  let remote = new Map(), refreshed = false, visible = [], active, sequence = 0, composing = false;
  list.setAttribute('aria-multiselectable', String(!single));

  function expand(value) {
    fields.hidden = !value;
    toggle.setAttribute('aria-expanded', String(value));
    toggle.querySelector('span').textContent = value ? '收起目录' : '选择模型';
    summary.hidden = value;
  }
  function setActive(id, scroll = false) {
    active = id;
    const previous = list.querySelector('.active');
    previous?.classList.remove('active');
    const index = visible.findIndex(model => model.id === id);
    const row = list.children[index];
    copy.disabled = !row;
    if (!row) { list.removeAttribute('aria-activedescendant'); return; }
    list.setAttribute('aria-activedescendant', row.id);
    row.classList.add('active');
    if (scroll) list.scrollTop = Math.max(Math.min(list.scrollTop, row.offsetTop), row.offsetTop + row.offsetHeight - list.clientHeight, 0);
  }
  function draw() {
    const needle = input.value.trim().toLowerCase(), only = $('[data-directory-selected]').checked;
    const ids = new Set([...known.keys(), ...remote.keys(), ...selected, ...manual]);
    visible = [...ids].filter(id => (!only || selected.has(id)) &&
      (id.toLowerCase().includes(needle) || known.get(id)?.name?.toLowerCase().includes(needle)))
      .map(id => ({ id, ...remote.get(id) }));
    count.textContent = `已选 ${selected.size} 项 · 找到 ${visible.length} 项`;
    summary.replaceChildren(...[...selected].map(id => {
      const chip = document.createElement('span');
      chip.className = 'model-id'; chip.title = chip.textContent = id;
      const remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'b2 setting-icon'; remove.innerHTML = icon('x');
      remove.setAttribute('aria-label', '移除已选模型 ' + id);
      remove.onclick = () => { choose(id); toggle.focus({ preventScroll: true }); };
      chip.append(remove);
      return chip;
    }));
    const scroll = list.scrollTop;
    list.replaceChildren(...visible.map(({ id, incompatible }, index) => {
      const row = document.createElement('div');
      row.className = 'model-directory-row'; row.id = directoryId + '-option-' + index;
      row.setAttribute('role', 'option'); row.setAttribute('aria-selected', String(selected.has(id)));
      if (incompatible && !selected.has(id)) row.setAttribute('aria-disabled', 'true');
      const check = document.createElement('span'); check.className = 'model-directory-check'; check.innerHTML = icon('check');
      const name = document.createElement('span'); name.className = 'model-directory-id'; name.title = name.textContent = id;
      const source = document.createElement('small');
      source.textContent = incompatible ?? (refreshed && selected.has(id) && !remote.has(id) ? '本次未返回'
        : remote.has(id) ? '服务返回' : known.has(id) ? 'Pi 预设' : manual.has(id) ? '手动添加 · 待验证' : '已保存');
      row.title = id + ' · ' + source.textContent;
      row.append(check, name, source);
      row.onclick = () => { list.focus({ preventScroll: true }); choose(id); };
      return row;
    }));
    list.scrollTop = scroll;
    setActive(visible.some(m => m.id === active) ? active : visible[0]?.id);
  }
  function change() { draw(); onChange([...selected]); }
  function choose(id) {
    if (!id) return;
    if (selected.has(id)) selected.delete(id);
    else {
      if (remote.get(id)?.incompatible) { status.textContent = remote.get(id).incompatible; return; }
      if (single) selected.clear();
      selected.add(id);
    }
    active = id;
    change();
  }
  function add() {
    if (!input.value.trim() || composing) return;
    const ids = single ? [input.value.trim()] : input.value.trim().split(/[\s,，]+/).filter(Boolean);
    const blocked = ids.find(id => remote.get(id)?.incompatible);
    if (blocked) { status.textContent = blocked + ' · ' + remote.get(blocked).incompatible; return; }
    if (single) selected.clear();
    for (const id of ids) {
      if (!known.has(id) && !remote.has(id)) manual.add(id);
      selected.add(id);
    }
    input.value = '';
    active = ids[0];
    change();
  }
  toggle.onclick = () => {
    expand(fields.hidden);
    if (!fields.hidden) input.focus();
  };
  $('[data-directory-clear]').onclick = () => { input.value = ''; draw(); input.focus(); };
  $('[data-directory-selected]').onchange = draw;
  $('[data-add-model]').onclick = () => { add(); input.focus(); };
  input.oninput = draw;
  input.oncompositionstart = () => { composing = true; };
  input.oncompositionend = () => { composing = false; draw(); };
  input.onkeydown = event => {
    if (event.isComposing || composing || event.keyCode === 229) return;
    if (event.key === 'Enter') { event.preventDefault(); add(); }
    if (event.key === 'ArrowDown' && visible.length) { event.preventDefault(); list.focus(); setActive(active, true); }
  };
  async function copyActive() {
    if (!active) return;
    try { await navigator.clipboard.writeText(active); status.textContent = '已复制模型 ID。'; }
    catch { status.textContent = '无法复制。可在模型行中选中文本后复制。'; }
  }
  copy.onclick = copyActive;
  list.onkeydown = event => {
    const index = visible.findIndex(model => model.id === active);
    switch (event.key) {
      case 'ArrowUp': case 'ArrowDown': case 'Home': case 'End': {
        event.preventDefault();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? visible.length - 1
          : Math.max(0, Math.min(visible.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
        setActive(visible[next]?.id, true);
        break;
      }
      case ' ': case 'Enter': event.preventDefault(); choose(active); break;
      case 'c': if (event.ctrlKey && !getSelection()?.toString()) { event.preventDefault(); void copyActive(); } break;
    }
  };
  $('.model-directory').onkeydown = event => {
    if (event.key !== 'Escape' || fields.hidden || event.isComposing || composing) return;
    event.preventDefault(); event.stopPropagation();
    expand(false); toggle.focus();
  };
  const draftChanged = event => {
    if (!event.target.matches('[data-endpoint], [data-protocol], [data-secret]')) return;
    sequence++;
    fetchButton.disabled = false;
    remote = new Map();
    capabilities.clear();
    refreshed = false;
    status.textContent = '';
    draw();
  };
  form.addEventListener('input', draftChanged);
  form.addEventListener('change', draftChanged);
  fetchButton.onclick = async () => {
    const request = ++sequence, submitted = draft();
    const current = () => request === sequence && form.isConnected;
    expand(true);
    fetchButton.disabled = true;
    status.textContent = '正在获取模型目录…';
    try {
      const result = await api('/connections/discover', { ...submitted, includeMetadata: true });
      if (!current()) return;
      if (result.unavailable) { status.textContent = result.unavailable; return; }
      const metadata = new Map(result.models?.map(model => [model.id, model]));
      for (const [id, model] of metadata) capabilities.set(id, model);
      remote = new Map(result.ids.map(id => [id, metadata.get(id) ?? { id }]));
      refreshed = true;
      draw();
      status.textContent = result.ids.length ? '服务返回 ' + result.ids.length + ' 项。'
        : '服务返回空目录。可重试或手动添加模型。';
    } catch (error) {
      if (current()) status.textContent = error.message;
    } finally {
      if (current()) fetchButton.disabled = false;
    }
  };
  expand(open);
  change();
  return {
    ids: () => [...selected],
    catalog: () => [...selected].flatMap(id => capabilities.has(id) ? [capabilities.get(id)] : []),
    add,
  };
}
