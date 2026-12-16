// Settings → 模型: her model, the model for new work, and the services they come from.
import { modelLimit } from '../../dist/model-limits.js';
import { escapeHtml as esc } from './markdown.js';
import { icon } from './panel.js';
import { thinkingLabels } from './models.js';
import { modelDirectory, modelDirectoryFields } from './model-directory.js';
import { helpIcon } from './tooltips.js';

// Shown first when adding a service; every other built-in service sits under "更多".
const common = ['anthropic', 'openai', 'google', 'deepseek', 'moonshotai-cn', 'zai', 'openrouter', 'minimax-cn'];
const compatible = { 'openai-completions': 'OpenAI 兼容', 'anthropic-messages': 'Anthropic 兼容' };
const option = (value, label, selected = false) => `<option value="${esc(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`;
const same = (a, b) => !!a && !!b && a.provider === b.provider && a.id === b.id;

export function connectModel(dialog, options) {
  const pg = dialog.querySelector('.pg'), controller = new AbortController();
  dialog.querySelector('[data-close]').onclick = () => { controller.abort(); dialog.close(); };
  dialog.oncancel = () => controller.abort();
  dialog.onclose = () => {
    if (dialog.open) return;
    controller.abort();
    pg.replaceChildren();
    if (options.models.ready()) document.getElementById('input').focus();
  };
  pg.textContent = '正在读取服务商…';
  dialog.showModal();
  void connectionForm(pg, { ...options, signal: controller.signal, dialog })
    .catch(error => { if (!controller.signal.aborted) pg.textContent = error.message; });
}

export async function connectionForm(pg, { api, desktop, models, edit, signal, dialog }) {
  let providers = await api('/desktop-providers');
  if (signal.aborted) return;
  if (!providers.supportsModelDirectory) {
    pg.textContent = '当前后台不支持新版模型设置。请等任务结束后重启后台，再打开模型设置。';
    return;
  }
  await models.refresh();
  if (signal.aborted) return;
  let cleanup = [];
  const back = dialog?.querySelector('[data-back]');
  const title = dialog?.querySelector('#connection-title');
  const heading = title?.textContent;
  if (dialog) back.onclick = () => home();
  signal.addEventListener('abort', () => {
    for (const fn of cleanup) fn();
    if (dialog) {
      title.textContent = heading;
      back.hidden = true;
      back.disabled = false;
      back.onclick = null;
    }
  }, { once: true });
  const replace = (html, name) => {
    for (const fn of cleanup) fn();
    cleanup = [];
    pg.innerHTML = html;
    if (dialog) {
      title.textContent = name || heading;
      back.hidden = !name;
      pg.scrollTop = 0;
    }
  };
  const $ = s => pg.querySelector(s);
  const reload = async () => { [providers] = await Promise.all([api('/desktop-providers'), models.refresh()]); };
  const pinned = '已创建的工作（包括排队中和之后续做的工作）仍会使用原来的模型。';
  function impact(provider, keep = []) {
    const { companion, worker } = models.get();
    const removed = model => model && model.provider === provider && !keep.includes(model.id);
    const slots = [];
    if (removed(companion.model)) slots.push('Miku 用的模型');
    if (removed(worker.model ?? companion.model)) slots.push(worker.model ? '工作用的模型' : '工作用的模型（跟随 Miku）');
    return slots.length ? slots.join('、') + '需重新选择。' : '';
  }

  // ---- home: two model slots and the service list ----
  function home(message = '') {
    if (dialog) return chooser();
    const list = [...providers.relays, ...providers.native.filter(p => p.configured)];
    replace(`<div class="model-settings">
      <div class="model-slots">
        <div class="slot" data-role="companion"><span class="slot-label">Miku 用的模型</span><div class="slot-row" data-slot></div></div>
        <div class="slot" data-role="worker"><div class="help-label"><span class="slot-label">工作用的模型</span>${helpIcon('工作模型说明', '此设置只影响之后新开始的工作。')}</div><div class="slot-row" data-slot></div></div>
        <small data-slot-note role="status"></small>
      </div>
      <div class="provider-head"><b>服务商</b></div>
      <div class="provider-list">${list.length ? list.map((p, index) => `<div class="provider-row">
        <div class="provider-description"><b>${esc(p.name)}</b><div data-provider-status aria-live="polite"></div></div>
        <div class="provider-actions">
          <button type="button" class="b2" data-provider-check popovertarget="provider-check-${index}" aria-label="检测 ${esc(p.name)}">检测</button>
          <button type="button" class="ib" data-provider-edit="${esc(p.id)}" aria-label="编辑服务商 ${esc(p.name)}">${icon('edit')}</button>
          <button type="button" class="ib danger" data-provider-delete="${esc(p.id)}" aria-label="删除服务商 ${esc(p.name)}">${icon('trash')}</button>
        </div>
        <div class="provider-check" id="provider-check-${index}" popover aria-label="检测 ${esc(p.name)}"></div>
      </div>`).join('')
        : '<p class="from">还没有服务商。添加一个，填上 API Key 就能用。</p>'}</div>
      <div><button class="b1" data-add-provider>${icon('plus')}添加服务商</button></div>
      <p class="from" data-provider-note role="status">${esc(message)}</p></div>`);
    const renderSlots = () => {
      for (const slot of pg.querySelectorAll('.slot')) renderSlot(slot.querySelector('[data-slot]'), slot.dataset.role);
    };
    renderSlots();
    cleanup.push(models.subscribe(renderSlots));
    const outside = event => {
      for (const combo of pg.querySelectorAll('.combo[open]')) if (!combo.contains(event.target)) combo.open = false;
    };
    document.addEventListener('pointerdown', outside);
    cleanup.push(() => document.removeEventListener('pointerdown', outside));
    pg.querySelectorAll('.provider-row').forEach((row, index) => providerActions(row, list[index]));
    $('[data-add-provider]').onclick = chooser;
  }

  function credentialsLabel(p) {
    return p.sharedAuth === 'oauth' && !p.hasKey ? '已登录' : p.hasKey || p.authenticated ? '已配置' : '待配置';
  }

  function networkLabel(result) {
    if (!result) return '尚未检测';
    if (result.state === 'unavailable') return '地址无法确定';
    if (result.state === 'unreachable') return '无法连接';
    return (result.state === 'slow' ? '响应较慢' : '地址可达') + ' · ' + result.ms + ' ms · HTTP ' + result.httpStatus;
  }

  function checkModel(p) {
    const choices = p.models.map(m => typeof m === 'string' ? m : m.id);
    const { companion, worker } = models.get();
    const selected = [companion.model, worker.model].filter(m => m?.provider === p.id).map(m => m.id);
    const available = choices.find(id => models.find({ provider: p.id, id })?.available);
    return [choices, [...selected, p.tested, available, choices[0]].find(id => choices.includes(id))];
  }

  function providerActions(row, p) {
    const find = s => row.querySelector(s);
    const panel = find('.provider-check'), trigger = find('[data-provider-check]');
    const editButton = find('[data-provider-edit]'), del = find('[data-provider-delete]');
    const status = find('[data-provider-status]');
    let pending = '', chosen;
    const current = () => row.isConnected && !signal.aborted;
    const position = () => {
      if (!panel.matches(':popover-open')) return;
      const anchor = trigger.getBoundingClientRect();
      const gap = parseFloat(getComputedStyle(panel).paddingTop) / 2;
      const { width, height } = panel.getBoundingClientRect();
      const below = anchor.bottom + gap, above = anchor.top - height - gap;
      const top = below + height <= innerHeight - gap ? below : above;
      panel.style.left = Math.max(gap, Math.min(anchor.right - width, innerWidth - width - gap)) + 'px';
      panel.style.top = Math.max(gap, Math.min(top, innerHeight - height - gap)) + 'px';
    };
    const size = new ResizeObserver(position);
    const stopPositioning = () => {
      size.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
    cleanup.push(stopPositioning);
    const renderStatus = () => {
      const { network, modelCheck, tested } = p;
      const model = modelCheck ? (modelCheck.ok ? '测试通过' : '测试失败') + ' · ' + modelCheck.id
        : tested ? '测试通过 · ' + tested : '';
      const tone = modelCheck ? modelCheck.ok ? 'ready' : 'failed'
        : network ? { reachable: 'ready', slow: 'slow', unreachable: 'failed' }[network.state] ?? '' : tested ? 'ready' : '';
      const text = pending === 'network' || pending === 'model' ? '检测中…'
        : [credentialsLabel(p), networkLabel(network), model].filter(Boolean).join(' · ');
      status.innerHTML = `<span><i class="provider-dot ${pending === 'network' || pending === 'model' ? 'loading' : tone}"></i>${esc(text)}</span>`;
    };
    const busyRow = kind => {
      pending = kind;
      editButton.disabled = del.disabled = !!kind;
      renderStatus();
    };
    const networkResult = () => {
      const result = p.network;
      if (!result) return '';
      if (result.state === 'unreachable' || result.state === 'unavailable') return `<p>${esc(result.message)}</p>${details(result)}`;
      return `<p>${esc(networkLabel(result))}<br>尚未验证 API Key 和模型权限</p>`;
    };
    const failure = result => `<p class="bad">${result.httpStatus ? 'HTTP ' + result.httpStatus + ' · ' : ''}${esc(result.message)}</p>${details(result)}`;
    const details = result => result.detail
      ? `<details><summary class="b2 setting-expand">错误详情${icon('back')}</summary><pre>${esc(result.detail)}</pre><button type="button" class="ib" data-copy aria-label="复制检测错误">${icon('copy')}</button> <small data-copy-status role="status"></small></details>` : '';
    const modelResult = () => {
      const result = p.modelCheck;
      if (!result) return p.tested ? `<p>上次测试通过 · ${esc(p.tested)}</p>` : '';
      return `<p class="provider-result ${result.ok ? 'ok' : 'bad'}">${icon(result.ok ? 'check' : 'x')}${result.ok ? '模型调用正常' : '模型调用失败'}</p>
        <p>${esc(result.id)} · ${result.ms} ms · ${esc(new Date(result.at).toLocaleTimeString('zh-CN'))}</p>
        ${result.ok ? '' : failure(result) + `<button type="button" class="ib" data-fix aria-label="编辑服务商配置">${icon('edit')}</button>`}`;
    };
    const drawResults = () => {
      for (const [name, markup] of [['network', networkResult()], ['model', modelResult()]]) {
        const output = find('[data-' + name + '-result]');
        output.innerHTML = markup;
        const copy = output.querySelector('[data-copy]');
        if (copy) copy.onclick = async () => {
          const status = copy.parentElement.querySelector('[data-copy-status]');
          try {
            const result = name === 'network' ? p.network : p.modelCheck;
            await navigator.clipboard.writeText([result.httpStatus ? 'HTTP ' + result.httpStatus : '', result.message, result.detail].filter(Boolean).join('\n'));
            status.textContent = '已复制';
          } catch { status.textContent = '复制失败'; }
        };
        const fix = output.querySelector('[data-fix]');
        if (fix) fix.onclick = () => { if (!pending) openProvider(p.id, p.modelCheck.id); };
      }
    };
    const choices = checkModel(p)[0];
    panel.innerHTML = `<b>检测服务</b>
      <div class="provider-check-line"><div class="help-label"><strong>网络连通性</strong>${helpIcon('网络连通性说明', '检查服务地址能否访问。模型和凭据的权限可通过下方的模型测试确认。')}</div>
        <button type="button" class="b2" data-network autofocus>检测</button></div>
      <div data-network-result aria-live="polite"></div>
      <div class="provider-check-line"><strong>模型可用性</strong></div>
      <label class="fld"><select aria-label="测试模型">${choices.map(id => option(id, id)).join('')}</select></label>
      <div class="provider-check-line"><small>发送一次测试请求，可能计费</small>
        <button type="button" class="b2" data-model>测试</button></div>
      <div data-model-result aria-live="polite"></div><small data-check-note role="status"></small>`;
    const select = panel.querySelector('select'), network = find('[data-network]'), test = find('[data-model]');
    const run = async kind => {
      if (pending || !select.value) return;
      busyRow(kind);
      const note = find('[data-check-note]');
      note.textContent = '检测中…';
      network.disabled = test.disabled = select.disabled = true;
      const fix = find('[data-fix]');
      if (fix) fix.disabled = true;
      try {
        const result = await api(kind === 'network' ? '/connections/check' : '/desktop-model/test', {
          provider: p.id, id: select.value, ...(kind === 'model' ? { detailed: true } : {}),
        });
        if (!current()) return;
        if (kind === 'network') p.network = result;
        else {
          p.modelCheck = result;
          if (result.ok) p.tested = result.id;
          else if (p.tested === result.id) delete p.tested;
        }
        note.textContent = '';
        drawResults();
        test.textContent = p.modelCheck?.ok === false ? '重新测试' : '测试';
      } catch (error) { if (current()) note.textContent = error.message; }
      finally {
        if (current()) {
          busyRow('');
          network.disabled = test.disabled = select.disabled = false;
          if (fix) fix.disabled = false;
          if (panel.matches(':popover-open') && document.activeElement === document.body) (kind === 'network' ? network : test).focus();
        }
      }
    };
    renderStatus();
    panel.addEventListener('beforetoggle', event => {
      if (event.newState !== 'open') return;
      if (!pending) select.value = chosen ?? checkModel(p)[1] ?? '';
      drawResults();
      test.disabled = !!pending || !choices.length;
      test.textContent = p.modelCheck?.ok === false ? '重新测试' : '测试';
    });
    panel.addEventListener('toggle', () => {
      if (!current() || !panel.matches(':popover-open')) return stopPositioning();
      position();
      size.observe(panel);
      window.addEventListener('resize', position);
      window.addEventListener('scroll', position, true);
    });
    select.onchange = () => { chosen = select.value; };
    network.onclick = () => void run('network');
    test.onclick = () => void run('model');
    editButton.onclick = () => { if (!pending) openProvider(p.id); };
    del.onclick = async () => {
      if (pending) return;
      busyRow('delete');
      try {
        const plan = await api('/connections/removal', { provider: p.id });
        if (!current() || !await confirmRemoval(row, plan)) return;
        const result = await api('/connections/delete', { provider: p.id, sharedAuth: plan.sharedAuth });
        if (!current()) return;
        await reload();
        if (current()) {
          home(result.external ? '已移除。外部凭据仍可用，可从「添加服务商」重新启用。' : '已删除 ' + p.name);
          const next = plan.slots[0];
          (next ? $(`[data-role="${next}"] summary`) : $('[data-add-provider]')).focus();
        }
      } catch (error) { if (current()) $('[data-provider-note]').textContent = error.message; }
      finally { if (current()) { busyRow(''); del.focus(); } }
    };
  }

  function confirmRemoval(row, plan) {
    const modal = document.createElement('dialog');
    modal.className = 'provider-removal';
    modal.setAttribute('aria-labelledby', 'provider-removal-title');
    const slots = plan.slots.map(role => role === 'companion' ? 'Miku 用的模型' : plan.follows ? '工作用的模型（跟随 Miku）' : '工作用的模型');
    const count = plan.active + plan.history;
    modal.innerHTML = `<form method="dialog">
      <h3 id="provider-removal-title"><span class="provider-removal-icon">${icon('trash')}</span>删除 ${esc(plan.name)}？</h3>
      <p>${plan.relay ? '将从模型设置移除此服务商。' : '将移除该服务商的本地配置和应用保存的凭据。'}之后仍可重新添加。</p>
      ${slots.length ? '<p>以下模型需重新选择：</p><ul>' + slots.map(slot => '<li>' + slot + '</li>').join('') + '</ul>' : ''}
      ${plan.sharedAuth ? '<p>将' + (plan.sharedAuth === 'oauth' ? '退出账号登录' : '清除该服务商的 Pi 共享密钥') + '，其他使用同一份 Pi 认证的会话也会失去此凭据。</p>' : ''}
      ${plan.external ? '<p>' + (plan.external === 'environment' ? '环境变量' : '外部配置文件') + '提供的凭据仍可用，重新添加时可继续使用。</p>' : ''}
      ${plan.relay ? count ? '<p>' + pinned + '</p>' : ''
        : (plan.active ? '<p class="bad">有 ' + plan.active + ' 个运行中或排队中的会话，请等待结束或停止后再删除。</p>' : '') +
          (plan.history ? '<p>有 ' + plan.history + ' 个已有工作会话使用该服务商。再次续做前需重新添加服务商及凭据，原模型归属会保留。</p>' : '')}
      <div class="connection-actions"><button class="b2" value="cancel" autofocus>取消</button>
        <button class="b2 danger provider-confirm-delete" value="delete" ${plan.active && !plan.relay ? 'disabled' : ''}>${icon('trash')}确认删除</button></div>
    </form>`;
    return new Promise(resolve => {
      const close = () => modal.close('cancel');
      modal.addEventListener('close', () => {
        signal.removeEventListener('abort', close);
        modal.remove();
        resolve(modal.returnValue === 'delete');
      }, { once: true });
      signal.addEventListener('abort', close, { once: true });
      row.append(modal);
      modal.showModal();
    });
  }

  // One model choice plus its thinking level. The worker slot can follow her model.
  function renderSlot(row, role) {
    const data = models.get(), slot = data[role] ?? {};
    const follows = role === 'worker' && !slot.model;
    const effective = follows ? data.companion.model : slot.model;
    const chosen = models.find(effective);
    const label = effective && !chosen ? '需重新选择 · ' + (follows ? '跟 Miku 一样' : effective.id)
      : follows ? '跟 Miku 一样' + (chosen ? ' · ' + chosen.id : '') : chosen?.id ?? '请选择模型';
    row.innerHTML = `<details class="combo"><summary>${esc(label)}</summary><div class="menu combo-pop">
      <input type="search" placeholder="搜索模型" aria-label="搜索模型"><div class="combo-list"></div></div></details>
      <div class="think" data-thinking hidden><span>思考</span><div class="seg" role="radiogroup" aria-label="思考强度"></div></div>`;
    const combo = row.querySelector('.combo'), search = row.querySelector('input'), list = row.querySelector('.combo-list');
    const note = text => { const n = $('[data-slot-note]'); if (n) n.textContent = text; };
    const pick = async (model, thinking) => {
      combo.open = false;
      try {
        const result = await models.choose(role, model, thinking);
        note(result.pending && role === 'companion' ? '她这一轮说完后换用' : '');
      } catch (error) { note(error.message); }
    };
    const draw = () => {
      const needle = search.value.trim().toLowerCase();
      const fragment = document.createDocumentFragment();
      if (role === 'worker' && !needle) fragment.append(item('跟 Miku 一样', follows, () => pick(undefined, slot.thinking)));
      for (const group of data.groups) {
        const shown = group.models.filter(m => [group.name, m.id, m.name].join(' ').toLowerCase().includes(needle));
        if (!shown.length) continue;
        const heading = document.createElement('small');
        heading.textContent = group.name;
        fragment.append(heading);
        for (const m of shown) {
          const button = item(m.id, !follows && same(m, slot.model), () => pick(m, slot.thinking), m.available ? '' : '需要 API Key');
          button.disabled = !m.available;
          fragment.append(button);
        }
      }
      if (!fragment.childNodes.length) fragment.append(needle ? '没有匹配的模型' : '先在下面添加服务商');
      list.replaceChildren(fragment);
    };
    search.oninput = draw;
    combo.ontoggle = () => { if (combo.open) { search.value = ''; draw(); search.focus(); } };
    combo.onkeydown = event => { if (event.key === 'Escape') { event.stopPropagation(); combo.open = false; combo.querySelector('summary').focus(); } };

    const levels = chosen?.levels ?? [];
    // Thinking is one row of the levels this model has; it is hidden when there is nothing to choose.
    const think = row.querySelector('[data-thinking]'), seg = think.querySelector('.seg');
    think.hidden = levels.length < 2;
    seg.innerHTML = levels.map(level => `<button type="button" role="radio" aria-checked="${level === slot.thinking}" data-level="${esc(level)}">${esc(thinkingLabels[level] ?? level)}</button>`).join('');
    seg.onclick = event => {
      const level = event.target.closest('[data-level]')?.dataset.level;
      if (level && level !== slot.thinking) pick(follows ? undefined : slot.model, level);
    };
  }

  function item(text, pressed, onClick, hint = '') {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.setAttribute('aria-pressed', String(pressed));
    if (hint) { const span = document.createElement('span'); span.textContent = hint; button.append(span); }
    button.onclick = onClick;
    return button;
  }

  // ---- adding a service ----
  const backButton = `<button type="button" class="ib" data-back aria-label="返回模型设置">${icon('back')}</button>`;
  const testAction = label => `<div class="connection-actions">
    <small>测试会发送一次请求，可能计费。</small><button type="submit" class="b1">${label}</button></div>`;

  function chooser() {
    const known = new Map(providers.native.map(p => [p.id, p]));
    const first = common.map(id => known.get(id)).filter(Boolean);
    const rest = providers.native.filter(p => !common.includes(p.id)).sort((a, b) => a.name.localeCompare(b.name));
    const card = (p, kind) => `<button type="button" data-${kind}="${esc(p.id)}"><strong>${esc(p.name)}</strong>${p.configured ? '<span>' + credentialsLabel(p) + '</span>' : p.removed && p.external ? '<span>外部凭据仍可用</span>' : ''}</button>`;
    const available = dialog ? models.get().groups.flatMap(g => g.models.filter(m => m.available).map(m => ({ provider: g.provider, id: m.id }))) : [];
    replace(`<div class="provider-chooser">
      ${dialog ? '' : backButton}
      ${available.length ? `<form class="connection-form"><div class="fld"><label>已有连接<select>${available.map((m,i) => option(i, m.provider+' / '+m.id)).join('')}</select></label></div>
        ${testAction('测试并使用')}<small data-note role="status"></small></form>` : ''}
      <div class="provider-choices">${first.map(p => card(p, 'native')).join('')}</div>
      ${rest.length ? `<details class="more-providers"><summary class="b2 setting-expand">更多服务商${icon('back')}</summary><div class="provider-choices">${rest.map(p => card(p, 'native')).join('')}</div></details>` : ''}
      <p class="from">中转站或自建服务</p>
      <div class="provider-choices">${Object.entries(compatible).map(([api, name]) => card({ id: api, name }, 'relay')).join('')}</div>
    </div>`);
    if (!dialog) $('[data-back]').onclick = () => home();
    if (available.length) $('form').onsubmit = event => {
      event.preventDefault();
      const {provider,id} = available[Number($('select').value)];
      const status = $('[data-note]'), note = text => { status.textContent = text; };
      void busy($('.provider-chooser'), note, () => saveAndTest(note, null, provider, id));
    };
    for (const button of pg.querySelectorAll('[data-native]')) button.onclick = () => nativeEditor(known.get(button.dataset.native));
    for (const button of pg.querySelectorAll('[data-relay]')) button.onclick = () => relayEditor({ api: button.dataset.relay });
  }

  function openProvider(id, model) {
    const relay = providers.relays.find(p => p.id === id);
    const native = providers.native.find(p => p.id === id);
    if (relay) relayEditor(relay, model); else if (native) nativeEditor(native, model);
  }

  // The server tests a draft before publishing it. Existing connections only need a test.
  async function saveAndTest(note, data, provider, id, draft) {
    if (dialog && !id) return note('请选择模型');
    note(id ? '正在测试连接…' : '正在保存…');
    let saved;
    try {
      if (data) {
        const path = id ? '/connections/test-and-save' : data.provider ? '/connections/preset' : '/connections';
        saved = await api(path, { ...data, testModel: id });
      }
      else await api('/desktop-model/test', { provider, id });
    } catch (error) {
      if (!signal.aborted) note((id ? '连接未完成：' : '保存未完成：') + error.message);
      return;
    }
    if (signal.aborted) return;
    const target = saved?.id ?? provider;
    if (draft && saved?.id) draft.id = saved.id;
    try {
      if (dialog) {
        await models.choose('companion', { provider: target, id });
        if (!signal.aborted) dialog.close();
        return;
      }
      await reload();
      if (signal.aborted) return;
      if (id && !models.get().companion.model) await models.choose('companion', { provider: target, id });
      if (!signal.aborted) home(id ? '已保存，连接测试通过 · ' + id : '已保存，未测试连接');
    } catch (error) {
      if (!signal.aborted) note((data ? '已保存，' : '') + '更新模型选择失败：' + error.message);
    }
  }

  function editor(name, fields) {
    replace(`<form class="connection-form">
      ${dialog ? '' : backButton + '<h3>' + esc(name) + '</h3>'}
      ${fields}
      ${dialog ? testAction('测试并保存') : '<div class="connection-actions"><button type="submit" class="b1">测试并保存</button><button type="submit" class="b2" data-save-only>仅保存</button><button type="button" class="b2" data-cancel>取消</button></div><small>测试会发送一次请求，可能计费。</small>'}
      <p data-note role="status"></p></form>`, name);
    if (dialog) ($('input') ?? $('[data-oauth],select'))?.focus({preventScroll:true});
    else $('[data-back]').onclick = $('[data-cancel]').onclick = () => home();
  }

  function nativeEditor(p, focusModel) {
    const key = p.methods.includes('api_key'), login = p.methods.includes('oauth');
    const current = models.get();
    const initial = p.selected ?? (p.configured ? [...new Set([
      ...[current.companion.model, current.worker.model].filter(m => m?.provider === p.id).map(m => m.id),
      p.tested, ...p.overrides.map(o => o.id),
    ].filter(id => id && p.models.some(m => m.id === id)))] : []);
    const keyId = dialog ? 'connect-key' : 'preset-key';
    const placeholder = p.hasKey ? '留空沿用已有密钥' : p.external ? '留空使用外部凭据'
      : p.sharedAuth === 'api_key' ? '留空使用 Pi 共享密钥' : '从服务商控制台复制 API Key';
    editor(p.name, `
      <div class="fld provider-auth">
        ${key ? `<label for="${keyId}">API Key</label>` : ''}
        ${login ? `<button type="button" class="b2" data-oauth>${icon('reply')}${key ? '或用账号登录' : '用账号登录'}</button>` : ''}
        ${key ? `<input id="${keyId}" data-secret type="password" autocomplete="off" placeholder="${placeholder}">` : ''}
        ${login ? '<div data-auth-flow></div>' : ''}
      </div>
      ${modelDirectoryFields}
      ${dialog ? '' : advanced(initial, focusModel, '', true)}`);
    const form = $('form'), note = text => { form.querySelector('[data-note]').textContent = text; };
    const overrides = dialog ? null : overrideEditor(form, p.overrides);
    if (focusModel && !dialog) form.querySelector('.advanced').open = true;
    const draft = () => ({ provider: p.id, apiKey: form.querySelector('[data-secret]')?.value.trim() ?? '' });
    const directory = modelDirectory(form, { api, draft, initial: dialog ? initial.slice(0, 1) : initial,
      presets: p.presets ?? p.models, single: !!dialog, open: !p.configured || !!dialog,
      onChange(ids) {
        const warning = !dialog && p.configured && impact(p.id, ids);
        $('[data-model-impact]').textContent = warning ? '保存后，' + warning + pinned : '';
        overrides?.setIds(ids);
      },
    });
    let flowId, left = false;
    const cancel = () => {
      if (flowId) void api('/auth/cancel', { flowId }).catch(() => {});
      flowId = undefined;
    };
    cleanup.push(() => { left = true; cancel(); });
    form.onsubmit = event => {
      event.preventDefault();
      void busy(form, note, async () => {
        const ids = directory.ids();
        if (!ids.length) return note('请至少选择一个模型');
        const body = { ...draft(), models: ids, catalog: directory.catalog(),
          ...(dialog ? { appendModels: true } : { overrides: overrides.read().filter(o => ids.includes(o.id)) }) };
        const [, preferred] = checkModel(p);
        const testId = ids.includes(preferred) ? preferred : ids[0];
        await saveAndTest(note, body, p.id,
          event.submitter?.hasAttribute('data-save-only') ? undefined : testId);
      });
    };
    const oauth = form.querySelector('[data-oauth]');
    // The login flow may ask questions inside this form, so the form stays interactive.
    if (oauth) oauth.onclick = async () => {
      oauth.disabled = true;
      try {
        const login = await api('/auth/login', { provider: p.id, method: 'oauth' });
        flowId = login.flowId;
        if (left) return cancel();
        const flow = form.querySelector('[data-auth-flow]');
        let previous = '';
        while (!left) {
          const state = await api('/auth'), signature = JSON.stringify(state);
          if (left || state.flowId !== flowId) return;
          if (signature !== previous) { previous = signature; renderAuth(flow, state, note); }
          if (state.status !== 'running') {
            flowId = undefined;
            note(state.error || '登录成功');
            await reload();
            break;
          }
          await new Promise(resolve => setTimeout(resolve, 450));
        }
      } catch (error) { cancel(); if (!left) note(error.message); }
      finally { oauth.disabled = false; }
    };
  }

  function renderAuth(flow, state, note) {
    flow.replaceChildren();
    for (const line of state.messages) {
      const message = document.createElement('p'); message.textContent = line; flow.append(message);
      const url = line.match(/https?:\/\/[^\s]+/)?.[0];
      if (url) { const b = document.createElement('button'); b.type = 'button'; b.className = 'b2'; b.innerHTML = icon('ext') + '打开登录网页'; b.onclick = () => void desktop.shell.open(url); flow.append(b); }
    }
    if (!state.request) return;
    const prompt = state.request, input = document.createElement(prompt.options ? 'select' : 'input');
    if (prompt.options) input.innerHTML = prompt.options.map(o => option(o.value, o.label)).join('');
    else { input.type = prompt.secret ? 'password' : 'text'; input.placeholder = prompt.title; }
    const send = document.createElement('button'); send.type = 'button'; send.className = 'b2'; send.textContent = '确认';
    send.onclick = () => void api('/auth/answer', { id: prompt.id, value: input.value }).catch(e => note(e.message));
    flow.append(input, send);
  }

  function relayEditor(p, focusModel) {
    const editing = Boolean(p.id), openai = p.api !== 'anthropic-messages';
    const ids = [...(p.models ?? [])];
    const format = openai ? `<div class="fld"><label>接口格式<select data-protocol>
      ${option('openai-completions', dialog ? 'Chat Completions' : 'Chat Completions（大多数服务）', p.api !== 'openai-responses')}${option('openai-responses', 'Responses', p.api === 'openai-responses')}</select></label></div>` : '';
    editor(editing ? p.name : compatible[p.api], `
      <div class="fld"><label>接口地址<input required data-endpoint value="${esc(p.baseUrl ?? '')}" placeholder="${openai ? 'https://…/v1' : 'https://…'}" spellcheck="false"></label></div>
      <div class="fld"><label>API Key<input data-secret type="password" autocomplete="off" placeholder="${p.hasKey ? '留空沿用已有密钥' : '粘贴服务商提供的密钥'}"></label></div>
      ${modelDirectoryFields}
      ${dialog ? format : `<div class="fld"><label>名称<input data-name value="${esc(p.name ?? '')}" placeholder="留空按地址自动命名"></label></div>
        ${advanced(ids, focusModel, format)}`}`);
    const form = $('form'), note = text => { form.querySelector('[data-note]').textContent = text; };
    const overrides = dialog ? null : overrideEditor(form, p.overrides);
    if (focusModel && !dialog) form.querySelector('.advanced').open = true;
    const protocol = () => openai ? form.querySelector('[data-protocol]').value : 'anthropic-messages';
    const draft = () => ({ id: p.id, api: protocol(), baseUrl: $('[data-endpoint]').value.trim(), apiKey: $('[data-secret]').value.trim() });

    const directory = modelDirectory(form, { api, draft, initial: dialog ? ids.slice(0, 1) : ids, single: !!dialog,
      open: !editing || !!dialog,
      onChange(ids) {
        const warning = editing && impact(p.id, ids);
        $('[data-model-impact]').textContent = warning ? '保存后，' + warning + pinned : '';
        overrides?.setIds(ids);
      },
    });

    form.onsubmit = event => {
      event.preventDefault();
      if (!directory.ids().length) directory.add();
      const ids = directory.ids();
      if (!ids.length) return note('请至少选择一个模型');
      void busy(form, note, () => saveAndTest(note, {
        ...draft(), name: $('[data-name]')?.value.trim(), models: ids, catalog: directory.catalog(), overrides: overrides?.read().filter(o => ids.includes(o.id)),
      }, p.id, event.submitter?.hasAttribute('data-save-only') ? undefined : ids[0], p));
    };
  }

  // ---- 高级: per-model corrections. Empty fields use the catalog, the service, then defaults. ----
  function advanced(ids, focusModel, extra = '', native = false) {
    const format = '支持整数及缩写，例如 128K、1M。';
    return `<details class="advanced"><summary class="b2 setting-expand">${icon('sliders')}高级${icon('back')}</summary>${extra}
      <div class="fld"><div class="help-label"><label for="settings-override-model">模型参数</label>${helpIcon('高级参数说明', '留空时沿用 Pi 模型配置与服务商可提供的信息。可分别为每个模型设定参数。')}</div>
        <select id="settings-override-model" data-override-model>${ids.map(id => option(id, id, id === focusModel)).join('')}</select></div>
      <div class="model-limit-fields">
        <div class="fld"><div class="help-label"><label for="settings-context">上下文窗口</label>${helpIcon('上下文窗口说明', '自动沿用已知的上下文容量，缺少该信息时为 272K。' + format)}</div><input id="settings-context" data-context placeholder="自动"></div>
        <div class="fld"><div class="help-label"><label for="settings-max-output">最大输出</label>${helpIcon('最大输出说明', '自动沿用已知的输出上限，缺少该信息时为 32K，并受上下文窗口限制。' + format)}</div><input id="settings-max-output" data-max placeholder="自动"></div>
        <div class="fld"><div class="help-label"><label for="settings-image-input">图片输入</label>${helpIcon('图片输入说明', `自动按模型已知能力判断，缺少该信息时${native ? '仅接受文本' : '允许图片输入'}。选择支持或不支持可覆盖自动配置。`)}</div><select id="settings-image-input" data-image>${option('', '自动')}${option('on', '支持')}${option('off', '不支持')}</select></div>
        <div class="fld"><div class="help-label"><label for="settings-reasoning">推理</label>${helpIcon('推理能力说明', '自动沿用模型的已知推理能力，缺少该信息时关闭。选择支持或不支持可覆盖自动配置。')}</div><select id="settings-reasoning" data-reason>${option('', '自动')}${option('on', '支持')}${option('off', '不支持')}</select></div>
      </div>
      <small data-limit-error class="bad" role="status"></small></details>`;
  }

  function overrideEditor(form, saved = []) {
    const values = new Map(saved.map(o => [o.id, { ...o }]));
    const select = form.querySelector('[data-override-model]');
    const field = s => form.querySelector(s);
    const flag = value => value === undefined ? '' : value ? 'on' : 'off';
    let current = select.value;
    const show = () => {
      const o = values.get(current) ?? {};
      field('[data-context]').value = o.contextWindow ?? '';
      field('[data-max]').value = o.maxTokens ?? '';
      field('[data-image]').value = o.input ? flag(o.input.includes('image')) : '';
      field('[data-reason]').value = flag(o.reasoning);
    };
    // Reads the visible fields into the current model's entry; throws a readable error on bad numbers.
    const store = () => {
      if (!current) return;
      const error = field('[data-limit-error]');
      error.textContent = '';
      try {
        const contextWindow = modelLimit(field('[data-context]').value), maxTokens = modelLimit(field('[data-max]').value);
        if (contextWindow && maxTokens && maxTokens > contextWindow) throw Error('最大输出不能超过上下文窗口');
        const image = field('[data-image]').value, reason = field('[data-reason]').value;
        const entry = { id: current, contextWindow, maxTokens,
          input: image ? (image === 'on' ? ['text', 'image'] : ['text']) : undefined,
          reasoning: reason ? reason === 'on' : undefined };
        if (Object.values(entry).filter(v => v !== undefined).length > 1) values.set(current, entry); else values.delete(current);
      } catch (problem) {
        error.textContent = current + '：' + problem.message;
        form.querySelector('.advanced').open = true;
        throw problem;
      }
    };
    select.onchange = () => {
      try { store(); } catch { select.value = current; return; }
      current = select.value; show();
    };
    show();
    return {
      read() { store(); return [...values.values()]; },
      setIds(ids) {
        select.innerHTML = ids.map(id => option(id, id, id === current)).join('');
        if (!ids.includes(current)) { current = ids[0]; show(); }
      },
    };
  }

  async function busy(form, note, fn) {
    if (form.inert) return;
    form.inert = true;
    if (back) back.disabled = true;
    try { await fn(); } catch (error) { note(error.message); }
    finally { form.inert = false; if (back && !signal.aborted) back.disabled = false; }
  }

  if (edit) openProvider(edit.provider, edit.id); else home();
}
