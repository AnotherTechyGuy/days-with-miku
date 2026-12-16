// Settings: models, tools and extensions, Miku (her time and profile), me (avatar and what she
// remembers about you), general (music, data, about).
import { escapeHtml as esc, markdown } from './markdown.js';
import { turnPage } from './motion.js';
import { header, icon } from './panel.js';
import { connectionForm } from './connections.js';
import { mountResources } from './resources.js';
import { replayResultTour } from './result-tour.js';
import { clearAvatar, hasAvatar, setAvatar } from './avatar.js';
import { activityCalendar } from './activity.js';
import { helpIcon } from './tooltips.js';

const pages = [['model', '模型'], ['ext', '工具与扩展'], ['miku', 'Miku'], ['me', '我'], ['general', '通用']];
// The remembered lines are the file's list items; the rest of the file (its title) is kept as is.
const item = /^\s*[-*]\s+(.*\S)\s*$/;
const remembered = text => text.split(/\r?\n/).map((line, at) => ({ at, text: item.exec(line)?.[1] })).filter(line => line.text);

export function settingsPanel({ api, desktop, music, models, store, focus, showTour }) {
  return {
    render(el, params, nav) {
      let page = pages.some(([key]) => key === params.page) ? params.page : 'model';
      el.innerHTML = header({ title: '设置', settings: true }) + `<div class="set"><nav>${pages.map(([k, n]) => `<button data-page="${k}">${n}</button>`).join('')}</nav><div class="pg"></div></div>`;
      const pg = el.querySelector('.pg');
      let view, persona, aboutYou = '';
      const show = async next => {
        view?.abort(); view = new AbortController();
        const { signal } = view;
        const direction = Math.sign(pages.findIndex(([key]) => key === next) - pages.findIndex(([key]) => key === page));
        page = params.page = next;
        el.querySelectorAll('nav button').forEach(b => b.setAttribute('aria-current', b.dataset.page === page ? 'page' : 'false'));
        pg.innerHTML = '<p class="from">正在读取…</p>';
        try {
          await views[page](signal);
          if (!signal.aborted) turnPage(pg, direction);
        } catch (error) { if (!signal.aborted) pg.innerHTML = `<p class="bad">${esc(error.message)}</p>`; }
      };
      // A long text edited in place: the box fills the page, save and cancel stay at the bottom.
      const editor = (text, save) => {
        view?.abort();
        view = new AbortController();
        pg.innerHTML = `<div class="long-edit"><textarea data-long>${esc(text)}</textarea>
          <div class="long-acts"><button class="b1" data-long-save>保存</button><button class="b2" data-long-cancel>取消</button><span data-note class="bad"></span></div></div>`;
        pg.querySelector('[data-long]').focus();
        pg.dataset.editing = save;
      };
      const views = {
        async model(signal) {
          const mount = document.createElement('div');
          pg.replaceChildren(mount);
          await connectionForm(mount, { api, desktop, models, edit: params.edit, signal });
          if (!signal.aborted) params.edit = undefined;
        },
        ext(signal) { mountResources(pg, { api, desktop, store, nav, signal }); },
        async miku(signal) {
          const [own, profile] = await Promise.all([api('/own-time'), api('/persona')]);
          if (signal.aborted) return;
          persona = profile;
          const levels = [['off', '关'], ['low', '少'], ['normal', '正常']];
          // A restarted window can still be connected to the previous backend.
          const { dailyLimits = { normal: 3, low: 2 }, focusMinutes = 5 } = own;
          pg.innerHTML = `<div class="fld"><div class="help-label"><label>她自己的时间</label>${helpIcon('她自己的时间说明',
            `她会用你的模型上网逛逛、写点东西。每天从本地 05:00 起计，正常最多 ${dailyLimits.normal} 次，少最多 ${dailyLimits.low} 次。每组番茄钟累计专注满 ${focusMinutes} 分钟后也可能开始，计入当天次数。`)}</div>
            <div class="seg" role="radiogroup" aria-label="她自己的时间">${levels.map(([value, name]) =>
              `<button role="radio" aria-checked="${own.level === value}" data-own-time="${value}">${name}</button>`).join('')}</div>
            <small>使用你的模型，可能产生费用。</small><small data-note class="bad" role="status"></small></div>
            <div class="fld"><div class="fld-head"><label>她的档案</label>
              ${persona.custom ? `<button class="b2 setting-icon" data-reset-persona aria-label="恢复默认档案">${icon('undo')}</button>` : ''}<button class="b2 setting-icon" data-edit-persona aria-label="编辑她的档案">${icon('edit')}</button></div>
              <article class="doc md profile">${markdown(persona.text)}</article>
              ${persona.active ? '' : '<small>改动在下次启动后台时生效。</small>'}</div>`;
        },
        async me(signal) {
          const loaded = await api('/about-you');
          if (signal.aborted) return;
          aboutYou = loaded.text;
          const lines = remembered(aboutYou);
          pg.innerHTML = `<div class="fld"><label>我的头像</label>
            <div class="avatar-row"><button class="avatar-pick" data-pick-avatar aria-label="更换头像"><span class="av you"></span><span class="avatar-tip">更换</span></button>
            ${hasAvatar() ? `<button class="b2 setting-icon" data-clear-avatar aria-label="恢复默认头像">${icon('undo')}</button>` : ''}</div>
            <input type="file" accept="image/*" data-avatar-file hidden><p class="bad" data-note></p></div>
            <div class="activity-calendar"></div>
            <div class="fld"><div class="fld-head"><label>她记得的关于你</label>${aboutYou.trim() ? `<button class="b2 setting-icon" data-edit-about aria-label="编辑全部记忆">${icon('edit')}</button>` : ''}</div>
              ${lines.length ? `<ul class="memory-list">${lines.map(line => `<li><span>${esc(line.text)}</span><button class="b2 danger setting-icon" data-forget="${line.at}" aria-label="删除该条记忆">${icon('trash')}</button></li>`).join('')}</ul>`
                : '<p class="from">她还没记下什么。聊得多了，她会记下关于你的事，这里都看得到。</p>'}</div>`;
          activityCalendar(pg.querySelector('.activity-calendar'), { api, focus, signal });
        },
        async general(signal) {
          const info = await desktop.app.info();
          if (signal.aborted) return;
          const volume = Math.round(music.volume() * 100);
          pg.innerHTML = `<label class="rng"><span>音乐</span><input type="range" min="0" max="100" value="${volume}" style="--progress:${volume}%" data-volume><span>${volume}</span></label>
            <div class="fld"><div class="help-label"><label for="settings-music-folder">音乐文件夹</label>${helpIcon('音乐文件夹说明')}</div>
              <div class="row settings-path"><input id="settings-music-folder" readonly><button class="b2 setting-icon" data-folder aria-label="更换音乐文件夹">${icon('folder')}</button></div>
              <small data-music-error class="warn" role="status" hidden></small></div>
            <div class="fld"><div class="help-label"><label for="settings-data-folder">数据位置</label>${helpIcon('数据位置说明', '对话、记忆、月笔记和任务记录都存放在这里。')}</div>
              <div class="row settings-path"><input id="settings-data-folder" readonly value="${esc(info.dataDir)}"><button class="b2 setting-icon" data-open-data aria-label="打开数据文件夹">${icon('folder')}</button></div></div>
            <div class="settings-actions"><button class="b2" data-tour>${icon('book')}重新参观房间</button>
            <button class="b2" data-result-tour>${icon('book')}重新查看成果引导</button></div>
            <small role="status" data-tour-status hidden>下次打开任务成果时，会再带你看一遍。</small>
            <div class="about"><b>Days with Miku</b><span>${esc(info.version)}</span>
              <div class="sw"><div><b>源代码</b><span>github.com/freezinlove/days-with-miku</span></div><button class="b2 setting-icon" data-url="https://github.com/freezinlove/days-with-miku" aria-label="在浏览器中打开 GitHub 仓库">${icon('ext')}</button></div></div>`;
          pg.dataset.dir = info.dataDir;
          const path = pg.querySelector('#settings-music-folder'), help = pg.querySelector('[aria-label="音乐文件夹说明"]');
          const error = pg.querySelector('[data-music-error]');
          const unsubscribe = music.subscribe(({ tracks, folder, unavailable }) => {
            path.value = folder;
            help.dataset.help = `当前歌单共有 ${tracks.length} 首歌曲。CRT 上的歌单来自音乐文件夹。`;
            error.hidden = !unavailable;
            error.textContent = unavailable ? '暂时无法读取音乐文件夹，已保留原歌单。恢复访问后会自动更新，也可以更换文件夹。' : '';
          });
          signal.addEventListener('abort', unsubscribe, { once: true });
        },
      };
      el.onclick = async event => {
        const t = event.target.closest('button'); if (!t || t.disabled || t.hasAttribute('data-help')) return;
        if (t.hasAttribute('data-tour')) return showTour();
        if (t.hasAttribute('data-result-tour')) {
          replayResultTour();
          pg.querySelector('[data-tour-status]').hidden = false;
          return;
        }
        if (t.dataset.page) return show(t.dataset.page);
        // A reply that arrives after the user moved to another page must not pull them back.
        const at = view, current = () => view === at && !at.signal.aborted;
        const note = text => { const n = pg.querySelector('[data-note]'); if (n) n.textContent = text; };
        try {
          if (t.dataset.ownTime) {
            const levels = pg.querySelectorAll('[data-own-time]');
            levels.forEach(b => { b.disabled = true; });
            try {
              await api('/own-time', { level: t.dataset.ownTime });
              if (current()) levels.forEach(b => b.setAttribute('aria-checked', String(b === t)));
              return;
            } finally { levels.forEach(b => { b.disabled = false; }); }
          }
          if (t.hasAttribute('data-edit-persona')) return editor(persona.text, 'persona');
          if (t.hasAttribute('data-edit-about')) return editor(aboutYou, 'about');
          if (t.hasAttribute('data-long-cancel')) return show(page);
          if (t.hasAttribute('data-long-save') && pg.dataset.editing === 'persona') {
            const draft = pg.querySelector('[data-long]'), text = draft.value;
            t.disabled = true;
            try { await api('/persona', { text }); }
            finally { t.disabled = false; }
            if (current()) {
              persona.text = text;
              if (draft.value === text) return show(page);
              note('已保存提交的内容。草稿还有修改，可以继续保存。');
            }
            return;
          }
          if (t.hasAttribute('data-reset-persona')) {
            t.disabled = true;
            try { await api('/persona', { reset: true }); return current() && show('miku'); }
            finally { t.disabled = false; }
          }
          if (t.dataset.forget !== undefined || t.hasAttribute('data-long-save')) {
            const draft = pg.querySelector('[data-long]');
            const expected = aboutYou;
            const text = draft ? draft.value : expected.split(/(?<=\n)/).filter((_, i) => i !== Number(t.dataset.forget)).join('');
            t.disabled = true;
            try {
              await api('/about-you', { text, expected });
            } catch (error) {
              const latest = await api('/about-you').catch(() => null);
              if (!current()) return;
              if (!latest || latest.text === expected) { t.disabled = false; throw error; }
              if (!draft) {
                await show('me');
                if (page === 'me') note('手记有更新，未删除。请在最新内容里重新选择。');
                return;
              }
              aboutYou = latest.text;
              if (!pg.querySelector('[data-latest]')) draft.insertAdjacentHTML('beforebegin',
                '<label>最新内容（只读）</label><textarea data-latest readonly></textarea><label>你的草稿</label>');
              pg.querySelector('[data-latest]').value = aboutYou;
              note('手记有更新。已保留草稿，请核对并修改后再保存。');
              draft.addEventListener('input', () => { t.disabled = false; }, { once: true });
              draft.focus();
              return;
            }
            if (!current()) return;
            if (draft && draft.value !== text) { aboutYou = text; t.disabled = false; return; }
            return show('me');
          }
          if (t.hasAttribute('data-folder')) {
            t.disabled = true;
            try { return await desktop.music.choose(); }
            finally { t.disabled = false; }
          }
          if (t.hasAttribute('data-pick-avatar')) return pg.querySelector('[data-avatar-file]').click();
          if (t.hasAttribute('data-clear-avatar')) { clearAvatar(); return show('me'); }
          if (t.hasAttribute('data-open-data')) return await desktop.shell.open(pg.dataset.dir);
          if (t.dataset.url) return await desktop.shell.open(t.dataset.url);
        } catch (error) {
          if (!current()) return;
          note(error.message); if (!pg.querySelector('[data-note]')) pg.insertAdjacentHTML('beforeend', `<p class="bad">${esc(error.message)}</p>`);
        }
      };
      el.onchange = event => {
        if (event.target.matches('[data-avatar-file]')) {
          const file = event.target.files?.[0];
          if (file) void setAvatar(file).then(() => show('me'), error => { pg.querySelector('[data-note]').textContent = '这张图片读不了：' + error.message; });
        }
      };
      el.oninput = event => {
        if (event.target.matches('[data-volume]')) {
          const value = +event.target.value / 100;
          event.target.style.setProperty('--progress', event.target.value + '%');
          event.target.nextElementSibling.textContent = event.target.value;
          music.setVolume(value);
        }
      };

      // What she remembers can change while the page is open; an open editor is left alone.
      const unsubscribe = store.subscribe((_state, events = []) => {
        if (page === 'me' && !pg.querySelector('[data-long]') && events.some(event => event.type === 'about-you')) void show('me');
      });
      void show(page);
      return () => { view?.abort(); unsubscribe(); el.onclick = el.oninput = el.onchange = null; };
    },
  };
}
