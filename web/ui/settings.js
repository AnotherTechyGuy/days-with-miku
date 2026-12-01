// Settings: model connection, extensions, persona, sound and music folder, data, about.
import { escapeHtml as esc } from './markdown.js';
import { header } from './panel.js';

const pages = [['model', '模型'], ['ext', '扩展'], ['persona', '人格'], ['sound', '声音'], ['data', '数据'], ['about', '关于']];

export function settingsPanel({ api, desktop, music, onModelReady }) {
  return {
    render(el, params) {
      let page = params.page || 'model';
      el.innerHTML = header({ title: '设置' }) + `<div class="set"><nav>${pages.map(([k, n]) => `<button data-page="${k}">${n}</button>`).join('')}</nav><div class="pg"></div></div>`;
      const pg = el.querySelector('.pg');
      const show = async next => {
        page = next;
        el.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.page === page));
        pg.innerHTML = '<p class="from">正在读取…</p>';
        try { await views[page](); } catch (error) { pg.innerHTML = `<p class="bad">${esc(error.message)}</p>`; }
      };
      const views = {
        async model() {
          const { current, pending, presets } = await api('/model-config');
          pg.innerHTML = `
            <div class="fld"><label>服务商</label><select data-kind>
              <option value="openai-compatible">OpenAI 兼容</option><option value="anthropic-compatible">Anthropic 兼容</option>
              ${presets.length ? `<optgroup label="Pi 内置">${presets.map(p => `<option value="preset:${esc(p.id)}">${esc(p.name)}</option>`).join('')}</optgroup>` : ''}
            </select></div>
            <div class="fld" data-url-row><label>接口地址</label><input data-url placeholder="https://…/v1" value="${esc(current.baseUrl || '')}"></div>
            <div class="fld"><label>模型</label><select data-model-pick hidden></select><input data-model-name value="${esc(current.model || '')}" placeholder="填写模型名，例如 claude-sonnet-5-5"></div>
            <div class="fld"><label>API Key</label><input data-key type="password" placeholder="${current.hasKey ? '已保存，留空则不改' : '粘贴你的 API Key'}"><small>只保存在本机数据目录</small></div>
            <div class="row" style="display:flex;gap:1.2rem;align-items:center"><button class="b1" data-save-model>保存</button><span data-note></span></div>
            ${pending ? '<p class="from" data-pending>已保存，当前工作结束后自动切换。</p>' : ''}`;
          const kind = pg.querySelector('[data-kind]');
          kind.value = current.kind === 'preset' ? (current.provider ? 'preset:' + current.provider : 'openai-compatible') : current.kind;
          const pick = pg.querySelector('[data-model-pick]'), name = pg.querySelector('[data-model-name]');
          // A Pi provider lists its known models; "other" or a compatible endpoint takes a typed name.
          const sync = () => {
            const preset = kind.value.startsWith('preset:') ? presets.find(p => 'preset:' + p.id === kind.value) : null;
            pg.querySelector('[data-url-row]').hidden = !!preset;
            pick.hidden = !preset;
            if (preset) {
              pick.innerHTML = preset.models.map(m => `<option value="${esc(m.id)}">${esc(m.name || m.id)}</option>`).join('') + '<option value="">其他（手动填写）</option>';
              pick.value = preset.models.some(m => m.id === name.value) ? name.value : preset.models[0]?.id ?? '';
            }
            name.hidden = !!preset && pick.value !== '';
            if (preset && pick.value) name.value = pick.value;
          };
          pick.onchange = () => { name.hidden = pick.value !== ''; if (pick.value) name.value = pick.value; else { name.value = ''; name.focus(); } };
          kind.onchange = sync; sync();
        },
        async ext() {
          const resources = await api('/resources');
          const rows = resources.packages.map(r => `<div class="sw"><div><b>${esc(r.source)}</b><span>${r.installed ? '已安装' : '未安装完成'}</span></div><button class="b2 danger" data-remove="${esc(r.source)}">移除</button></div>`).join('');
          pg.innerHTML = `${rows || '<p class="from">还没有安装扩展</p>'}
            <div class="fld"><label>安装扩展</label><div class="row"><input data-source placeholder="npm 包名或 Git 地址"><button class="b1" data-install>安装</button></div><small data-note></small></div>`;
        },
        async persona() {
          const persona = await api('/persona');
          pg.innerHTML = `<div class="fld"><label>她的档案</label><textarea data-persona>${esc(persona.text)}</textarea>
            <small>${persona.active ? '' : '改动在下次启动后台时生效。'}${persona.custom ? '这是改过的版本。' : '这是默认档案。'}</small></div>
            <div class="row" style="display:flex;gap:1.2rem"><button class="b1" data-save-persona>保存</button>${persona.custom ? '<button class="b2" data-reset-persona>恢复默认</button>' : ''}<span data-note class="ok"></span></div>`;
        },
        async sound() {
          const prefs = await desktop.prefs.get();
          const listing = await desktop.music.list();
          pg.innerHTML = `<label class="rng"><span style="text-align:left;color:inherit">音乐</span><input type="range" min="0" max="100" value="${Math.round((prefs.volume ?? .6) * 100)}" data-volume><span>${Math.round((prefs.volume ?? .6) * 100)}</span></label>
            <div class="fld"><label>音乐文件夹</label><div class="row"><input readonly value="${esc(listing.folder)}"><button class="b2" data-folder>更换…</button></div><small>${listing.files.length} 首。CRT 上的歌单来自这里</small></div>`;
        },
        async data() {
          const info = await desktop.app.info();
          pg.innerHTML = `<div class="fld"><label>数据位置</label><div class="row"><input readonly value="${esc(info.dataDir)}"><button class="b2" data-open-data>打开文件夹</button></div><small>对话、记忆、月笔记和任务记录都在这里</small></div>`;
          pg.dataset.dir = info.dataDir;
        },
        async about() {
          const info = await desktop.app.info();
          pg.innerHTML = `<p class="note-her" style="font-size:1.4rem">Days with Miku</p><p class="from">${esc(info.version)} · 开源，在本机运行，接你自己的模型服务</p>
            <div class="sw"><div><b>源代码</b><span>github.com/freezinlove/days-with-miku</span></div><button class="b2" data-url="https://github.com/freezinlove/days-with-miku">打开</button></div>`;
        },
      };
      el.onclick = async event => {
        const t = event.target.closest('button'); if (!t) return;
        const note = text => { const n = pg.querySelector('[data-note]'); if (n) n.textContent = text; };
        try {
          if (t.dataset.page) return show(t.dataset.page);
          if (t.hasAttribute('data-save-model')) {
            const value = pg.querySelector('[data-kind]').value;
            const body = value.startsWith('preset:') ? { kind: 'preset', provider: value.slice(7) } : { kind: value, baseUrl: pg.querySelector('[data-url]').value.trim() };
            body.model = pg.querySelector('[data-model-name]').value.trim();
            const key = pg.querySelector('[data-key]').value.trim();
            if (key) body.apiKey = key;
            note('正在保存…');
            t.disabled = true;
            try {
              const saved = await api('/model-config', body);
              if (page !== 'model' || !t.isConnected) return;
              pg.querySelector('[data-key]').value = '';
              pg.querySelector('[data-key]').placeholder = saved.current.hasKey ? '已保存，留空则不改' : '粘贴你的 API Key';
              pg.querySelector('[data-pending]')?.remove();
              note(saved.pending ? '已保存，当前工作结束后自动切换。' : '设置已生效。');
              if (!saved.pending) onModelReady();
            } finally { t.disabled = false; }
            return;
          }
          if (t.hasAttribute('data-install')) {
            note('正在安装…');
            await api('/resources', { action: 'install', source: pg.querySelector('[data-source]').value.trim() });
            return show('ext');
          }
          if (t.dataset.remove) { await api('/resources', { action: 'remove', source: t.dataset.remove }); return show('ext'); }
          if (t.hasAttribute('data-save-persona')) { await api('/persona', { text: pg.querySelector('[data-persona]').value }); return show('persona'); }
          if (t.hasAttribute('data-reset-persona')) { await api('/persona', { reset: true }); return show('persona'); }
          if (t.hasAttribute('data-folder')) { await desktop.music.choose(); await music.reload(); return show('sound'); }
          if (t.hasAttribute('data-open-data')) return desktop.shell.open(pg.dataset.dir);
          if (t.dataset.url) return desktop.shell.open(t.dataset.url);
        } catch (error) { note(error.message); if (!pg.querySelector('[data-note]')) pg.insertAdjacentHTML('beforeend', `<p class="bad">${esc(error.message)}</p>`); }
      };
      el.oninput = event => {
        if (event.target.matches('[data-volume]')) {
          const value = +event.target.value / 100;
          event.target.nextElementSibling.textContent = event.target.value;
          music.setVolume(value);
        }
      };
      const unsubscribe = desktop.onEvent(event => {
        if (event.type !== 'model-config' || page !== 'model') return;
        pg.querySelector('[data-pending]')?.remove();
        const note = pg.querySelector('[data-note]');
        if (note) note.textContent = '设置已生效。';
      });
      void show(page);
      return () => { unsubscribe(); el.onclick = el.oninput = null; };
    },
  };
}
