import { icon } from './panel.js';
import { helpIcon } from './tooltips.js';
import { feedback } from './settings-feedback.js';

let nextDirectoryId = 0;

export const modelDirectoryFields = `<div class="fld model-directory">
  <div class="fld-head"><div class="help-label"><label>模型目录</label>${helpIcon('模型目录说明', '新增指本次发现的模型，不代表刚发布。没有发布时间时，可以选「末尾优先」从接口返回的最后一项看起。实际调用权限需要发送测试请求验证。')}</div>
    <div class="settings-actions"><button class="b2" type="button" data-directory-fetch>${icon('refresh')}获取可用模型</button>
    <button class="b2 setting-expand" type="button" data-directory-toggle aria-expanded="false"><span>选择模型</span>${icon('back')}</button></div>
  </div>
  <div class="model-directory-result"><div data-directory-status role="status"></div>
    <select data-directory-order aria-label="模型目录排序" hidden>
      <option value="new">新增优先</option><option value="first">接口原序</option><option value="last">末尾优先</option>
    </select>
  </div>
  <div class="model-ids" data-directory-summary></div>
  <div data-directory-fields hidden>
    <div class="row">
      <input data-model aria-label="搜索或输入模型 ID" placeholder="搜索模型，或输入完整模型 ID" autocomplete="off" spellcheck="false">
      <button class="ib" type="button" data-directory-clear aria-label="清除模型搜索">${icon('x')}</button>
      <button class="ib" type="button" data-add-model aria-label="手动添加模型">${icon('plus')}</button>
    </div>
    <small hidden data-directory-required class="bad" role="status"></small>
    <div class="model-directory-toolbar">
      <small data-directory-count></small>
      <button class="ib" type="button" data-directory-copy aria-label="复制模型 ID">${icon('copy')}</button>
      <label hidden><input type="checkbox" data-directory-new>仅看新增</label>
      <label><input type="checkbox" data-directory-selected>仅看已选</label>
    </div>
    <div class="model-directory-list" role="listbox" aria-label="模型候选" tabindex="0"></div>
    <small data-directory-empty></small>
  </div>
  <small data-model-impact role="status"></small>
</div>`;

export function modelDirectory(form, { api, draft, initial = [], presets = [], single, open, onChange, signal, canDiscover = true, canAddModel = true }) {
  const $ = selector => form.querySelector(selector);
  const toggle = $('[data-directory-toggle]'), fields = $('[data-directory-fields]');
  const directoryId = 'model-directory-' + ++nextDirectoryId;
  fields.id = directoryId;
  toggle.setAttribute('aria-controls', directoryId);
  const input = $('[data-model]'), selected = new Set(initial);
  const required = $('[data-directory-required]');
  required.id = directoryId + '-required';
  const list = $('.model-directory-list'), count = $('[data-directory-count]');
  const fetchButton = $('[data-directory-fetch]'), status = $('[data-directory-status]'), copy = $('[data-directory-copy]');
  const summary = $('[data-directory-summary]'), order = $('[data-directory-order]');
  const only = $('[data-directory-selected]'), fresh = $('[data-directory-new]');
  const report = (text, tone) => feedback(status, text, tone);
  fetchButton.hidden = !canDiscover;
  $('[data-add-model]').hidden = !canAddModel;
  if (!canAddModel) input.placeholder = '搜索预设模型';
  if (!canDiscover) report(canAddModel ? '此服务商不提供目录查询，可选择预设或手动添加模型 ID。' : '此服务商仅支持选择预设模型。');
  const known = new Map(presets.map(m => [m.id, m]));
  const manual = new Set(), baseline = new Set([...known.keys(), ...initial]);
  let added = new Set(), sorted = [];
  let remote = new Map(), refreshed = false, visible = [], active, sequence = 0, composing = false;
  list.setAttribute('aria-multiselectable', String(!single));

  function expand(value) {
    fields.hidden = !value;
    toggle.setAttribute('aria-expanded', String(value));
    toggle.querySelector('span').textContent = value ? '收起目录' : '选择模型';
    summary.hidden = value;
    order.hidden = !value || remote.size < 2;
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
  function sortDirectory() {
    sorted = [...remote.keys()];
    if (order.value === 'last') sorted.reverse();
    if (order.value === 'new') {
      const rank = id => remote.get(id).incompatible ? 2 : added.has(id) ? 0 : 1;
      sorted.sort((left, right) => rank(left) - rank(right) ||
        (remote.get(right).created ?? 0) - (remote.get(left).created ?? 0));
    }
    draw(true);
  }
  order.onchange = sortDirectory;
  function draw(reset = false) {
    const needle = input.value.trim().toLowerCase();
    const ids = new Set([...sorted, ...known.keys(), ...selected, ...manual]);
    visible = [...ids].filter(id => (!only.checked || selected.has(id)) && (!fresh.checked || added.has(id)) &&
      [id, known.get(id)?.name, remote.get(id)?.name].some(text => text?.toLowerCase().includes(needle)))
      .map(id => remote.get(id) ?? { id });
    count.textContent = `已选 ${selected.size} 项 · 找到 ${visible.length} 项`;
    $('[data-directory-empty]').textContent = visible.length ? '' : only.checked ? '没有符合条件的已选模型。'
      : needle ? '没有匹配的模型。' + (canAddModel ? '确认是完整 ID 后可点加号添加。' : '')
      : canDiscover ? '获取目录，或输入完整模型 ID 后点加号。' : '没有可选的模型。';
    summary.replaceChildren(...[...selected].map(id => {
      const chip = document.createElement('span');
      const name = document.createElement('span');
      chip.className = 'model-id'; chip.title = name.textContent = id;
      const remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'ib'; remove.innerHTML = icon('x');
      remove.setAttribute('aria-label', '移除已选模型 ' + id);
      remove.onclick = () => { choose(id); toggle.focus({ preventScroll: true }); };
      chip.append(name, remove);
      return chip;
    }));
    const scroll = reset ? 0 : list.scrollTop;
    list.replaceChildren(...visible.map(({ id, incompatible }, index) => {
      const row = document.createElement('div');
      row.className = 'model-directory-row'; row.id = directoryId + '-option-' + index;
      row.setAttribute('role', 'option'); row.setAttribute('aria-selected', String(selected.has(id)));
      if (incompatible && !selected.has(id)) row.setAttribute('aria-disabled', 'true');
      const check = document.createElement('span'); check.className = 'model-directory-check'; check.innerHTML = icon('check');
      const name = document.createElement('span'); name.className = 'model-directory-id'; name.title = name.textContent = id;
      const source = document.createElement('small');
      source.textContent = incompatible ?? (refreshed && selected.has(id) && !remote.has(id) ? '本次未返回'
        : added.has(id) ? '新增' : remote.has(id) ? '服务返回' : known.has(id) ? 'Pi 预设' : manual.has(id) ? '手动添加 · 待验证' : '已保存');
      if (added.has(id)) source.className = 'new-model';
      row.title = [id, remote.get(id)?.name, source.textContent].filter(Boolean).join(' · ');
      row.append(check, name, source);
      row.onclick = () => { list.focus({ preventScroll: true }); choose(id); };
      return row;
    }));
    list.scrollTop = scroll;
    setActive(!reset && visible.some(m => m.id === active) ? active : visible[0]?.id);
  }
  function change() {
    if (selected.size && !required.hidden) {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
      required.hidden = true;
      required.textContent = '';
    }
    draw();
    onChange([...selected]);
  }
  function choose(id) {
    if (!id) return;
    if (selected.has(id)) selected.delete(id);
    else {
      if (remote.get(id)?.incompatible) return report(remote.get(id).incompatible, 'bad');
      if (single) selected.clear();
      selected.add(id);
    }
    active = id;
    change();
  }
  function add() {
    if (!canAddModel || !input.value.trim() || composing) return;
    const ids = single ? [input.value.trim()] : input.value.trim().split(/[\s,，]+/).filter(Boolean);
    const blocked = ids.find(id => remote.get(id)?.incompatible);
    if (blocked) return report(blocked + ' · ' + remote.get(blocked).incompatible, 'bad');
    if (!ids.length) return;
    if (single) selected.clear();
    for (const id of ids) {
      if (!known.has(id) && !remote.has(id)) manual.add(id);
      selected.add(id);
    }
    input.value = '';
    fresh.checked = false;
    active = ids[0];
    change();
    setActive(active, true);
  }
  toggle.onclick = () => {
    expand(fields.hidden);
    if (!fields.hidden) input.focus();
  };
  $('[data-directory-clear]').onclick = () => { input.value = ''; draw(true); input.focus(); };
  only.onchange = () => { fresh.checked = false; draw(true); };
  fresh.onchange = () => { only.checked = false; draw(true); };
  $('[data-add-model]').onclick = () => { add(); input.focus(); };
  input.oninput = () => draw(true);
  input.oncompositionstart = () => { composing = true; };
  input.oncompositionend = () => { composing = false; draw(); };
  input.onkeydown = event => {
    if (event.isComposing || composing || event.keyCode === 229) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      const value = input.value.trim();
      if (!value) return;
      if (!canAddModel) choose(active);
      else if (visible.length && !known.has(value) && !remote.has(value) && !selected.has(value)) {
        list.focus();
        setActive(active, true);
      } else add();
    }
    if (event.key === 'ArrowDown' && visible.length) { event.preventDefault(); list.focus(); setActive(active, true); }
  };
  async function copyActive() {
    if (!active) return;
    try { await navigator.clipboard.writeText(active); report('已复制模型 ID。', 'ok'); }
    catch { report('无法复制。可在模型行中选中文本后复制。', 'bad'); }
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
    if (event.key !== 'Escape' || fields.hidden || event.isComposing || composing || order.matches(':open')) return;
    event.preventDefault(); event.stopPropagation();
    expand(false); toggle.focus();
  };
  const draftChanged = event => {
    if (!canDiscover || !event.target.matches('[data-endpoint], [data-protocol], [data-secret]')) return;
    sequence++;
    fetchButton.disabled = false;
    remote = new Map();
    sorted = [];
    order.hidden = true;
    order.value = 'new';
    added.clear();
    fresh.checked = false;
    fresh.parentElement.hidden = true;
    refreshed = false;
    report('');
    draw(true);
  };
  form.addEventListener('input', draftChanged);
  form.addEventListener('change', draftChanged);
  fetchButton.onclick = async () => {
    const request = ++sequence, submitted = draft();
    const current = () => request === sequence && !signal.aborted && form.parentElement;
    expand(true);
    fetchButton.disabled = true;
    report('正在获取模型目录…');
    const retained = () => refreshed ? ' 仍显示上次获取的目录。' : '';
    try {
      const result = await api('/connections/discover', { ...submitted, includeMetadata: true });
      if (!current()) return;
      if (result.unavailable) return report(result.unavailable + retained());
      const metadata = new Map(result.models?.map(model => [model.id, model]));
      added = new Set(result.ids.filter(id => !baseline.has(id) && !remote.has(id) && !manual.has(id) && !metadata.get(id)?.incompatible));
      remote = new Map(result.ids.map(id => [id, metadata.get(id) ?? { id }]));
      refreshed = true;
      order.hidden = fields.hidden || remote.size < 2;
      fresh.parentElement.hidden = !added.size;
      fresh.checked = only.checked = false;
      sortDirectory();
      report(result.ids.length ? `服务返回 ${remote.size} 项，新增 ${added.size} 项。` + (input.value.trim() ? ' 已按搜索词筛选。' : '')
        : '服务返回空目录。可重试或手动添加模型。');
    } catch (error) {
      if (current()) report('目录获取失败：' + retained() + error.message, 'bad');
    } finally {
      if (current()) fetchButton.disabled = false;
    }
  };
  expand(open);
  change();
  return {
    ids: () => [...selected],
    // Omission lets the backend discover limits for a manually entered relay ID.
    catalog: () => refreshed ? [...selected].map(id => remote.get(id)).filter(Boolean) : undefined,
    requireSelection() {
      expand(true);
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', required.id);
      required.hidden = false;
      required.textContent = canAddModel ? '请至少选择一个模型，或输入完整模型 ID 后点加号添加。' : '请至少选择一个模型。';
      required.scrollIntoView({ block: 'center', inline: 'nearest' });
      input.focus({ preventScroll: true });
    },
  };
}
