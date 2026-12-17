import { icon } from './panel.js';
import { helpIcon, positionPaperTip } from './tooltips.js';

export function localDay(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-');
}

export function atMidnight(callback) {
  let today = localDay(), timer;
  function check() {
    clearTimeout(timer);
    const now = new Date(), next = localDay(now);
    if (next !== today) { today = next; callback(); }
    timer = setTimeout(check, new Date(now).setHours(24, 0, 0, 10) - +now);
  }
  check();
  window.addEventListener('focus', check);
  document.addEventListener('visibilitychange', check);
  return () => {
    clearTimeout(timer);
    window.removeEventListener('focus', check);
    document.removeEventListener('visibilitychange', check);
  };
}

export function focusDuration(ms, precise = false) {
  const minutes = Math.floor(ms / 60000);
  const hours = Math.floor(minutes / 60);
  const seconds = precise ? (ms % 60000) / 1000 : Math.floor(ms / 1000);
  if (!minutes) return seconds + ' 秒';
  return [hours && hours + ' 小时', minutes % 60 && minutes % 60 + ' 分钟',
    precise && seconds && seconds + ' 秒'].filter(Boolean).join(' ');
}

const numbers = new Intl.NumberFormat('zh-CN');
const usage = tokens => numbers.format(tokens) + ' Token';
const dateLabel = key => Number(key.slice(5, 7)) + ' 月 ' + Number(key.slice(8)) + ' 日';
const metrics = {
  focus: { name: '专注时间', icon: 'timer', value: 'focusMs', since: 'focusSince', format: focusDuration },
  token: { name: 'Token 用量', icon: 'box', value: 'tokens', since: 'tokenSince', format: usage },
  both: { name: '同时显示', icon: 'grid' },
};
const views = [['day', '日', '每天'], ['week', '周', '每周'], ['total', '累计', '累计总量']];

export function activityWeeks(data, metric, mode) {
  const config = metrics[metric];
  const first = String(data.year).padStart(4, '0') + '-01-01';
  const day = new Date(first + 'T12:00:00');
  const offset = (day.getDay() + 6) % 7;
  const entries = Array(offset).fill(null);
  while (day.getFullYear() === data.year) {
    const key = localDay(day), row = data.days[key];
    const future = key > data.today, incomplete = metric === 'token' && !!row?.incomplete;
    const value = future ? undefined : row?.[config.value] ?? (key >= data[config.since] && !incomplete ? 0 : undefined);
    entries.push({ key, value, future, incomplete });
    day.setDate(day.getDate() + 1);
  }
  let total = 0, cumulativePartial = false, hasCoverage = false;
  const weeks = [];
  for (let i = 0; i < entries.length; i += 7) {
    const days = entries.slice(i, i + 7), inYear = days.filter(Boolean), elapsed = inYear.filter(d => !d.future);
    const values = elapsed.filter(d => d.value !== undefined);
    const sum = values.reduce((sum, d) => sum + d.value, 0);
    const partial = elapsed.some(d => d.incomplete || d.value === undefined);
    total += sum;
    hasCoverage ||= values.length > 0;
    cumulativePartial ||= partial;
    weeks.push({ days, from: inYear[0].key, to: (elapsed.at(-1) ?? inYear.at(-1)).key,
      current: elapsed.at(-1)?.key === data.today, future: !elapsed.length,
      incomplete: mode === 'total' ? cumulativePartial : partial,
      value: elapsed.length && (mode === 'total' ? hasCoverage : values.length) ? (mode === 'total' ? total : sum) : undefined });
  }
  const positive = entries.filter(d => d?.value > 0).map(d => d.value).sort((a, b) => a - b);
  const thresholds = [.25, .5, .75].map(fraction => positive[Math.floor((positive.length - 1) * fraction)]);
  const max = Math.max(0, ...weeks.map(w => w.value ?? 0));
  return { weeks, total, thresholds, max, hasCoverage, partial: cumulativePartial };
}

function summary(key, { total, hasCoverage, partial }, description) {
  const { name, format } = metrics[key];
  const value = hasCoverage ? format(total).replace(/([\d,]+) (\S+)/g, (_, number, unit) =>
    `<span class="activity-quantity"><strong>${number}</strong> <span>${unit}</span></span>`) : '暂无记录';
  return `${description ? `<span class="activity-summary-name">${name}</span>` : ''}<span class="activity-total">${value}</span>
    ${hasCoverage && partial ? '<span>仅含已记录数据</span>' : ''}
    ${description ? helpIcon(name + '统计说明', description) : ''}`;
}

export function activityCalendar(root, { api, focus, signal }) {
  let year = new Date().getFullYear(), metric = 'focus', mode = 'day', data, ticket = 0, interval;
  const selections = new Map();
  root.innerHTML = `<div class="activity-controls">
    <div class="help-label activity-heading"><button type="button" class="b2 activity-metric" popovertarget="activity-metrics" aria-haspopup="menu" aria-expanded="false">
      ${icon('timer')}<span>专注时间</span>${icon('back')}
    </button>${helpIcon('专注时间统计说明')}</div>
    <div id="activity-metrics" class="menu activity-metric-menu" popover role="menu" aria-label="统计指标">
      ${Object.entries(metrics).map(([key, item]) => `<button type="button" data-metric="${key}" role="menuitemradio" aria-checked="false" tabindex="-1">
        ${icon(item.icon)}<span>${item.name}</span>${icon('check')}
      </button>`).join('')}
    </div>
    <div class="seg activity-modes" role="group" aria-label="统计视图">
      ${views.map(([key, label, name]) => `<button type="button" data-view="${key}" aria-pressed="false" aria-label="${name}" title="${name}">${label}</button>`).join('')}
    </div>
  </div>
  <div class="activity-overview">
    <div class="activity-summary"></div>
    <div class="activity-year">
      <button class="ib" type="button" data-year="-1" aria-label="上一年">${icon('back')}</button><span></span>
      <button class="ib" type="button" data-year="1" aria-label="下一年">${icon('back')}</button>
    </div>
  </div>
  <p class="from activity-status" role="status"></p>
  <div class="activity-charts"></div>
  <div class="activity-footer" hidden>
    <div class="activity-legend" aria-label="活动色阶，从少到多">少 ${[0, 1, 2, 3, 4].map(level => `<i data-level="${level}"></i>`).join('')} 多</div>
  </div>
  <div class="activity-tooltip" popover="manual" role="tooltip"></div>`;
  const $ = selector => root.querySelector(selector);
  const status = $('.activity-status'), charts = $('.activity-charts'), tip = $('.activity-tooltip');
  const overview = $('.activity-summary'), trigger = $('.activity-metric'), menu = $('.activity-metric-menu');
  const metricHelp = $('.activity-heading [data-help]');
  const metricDescription = key => key === 'focus'
    ? `专注记录自 ${data.focusSince} 起。统计番茄钟内实际经过的专注时间，暂停与休息时间不计入。`
    : `Token 记录自 ${data.tokenSince} 起。历史数据仅包含可核实的用量。实际费用以服务商账单为准。`;
  const items = [...menu.querySelectorAll('[data-metric]')];
  let tipAnchor;
  const hideTip = () => { tipAnchor = undefined; tip.hidePopover(); };
  function positionTip() {
    if (!tipAnchor?.isConnected) return;
    const box = tipAnchor.getBoundingClientRect();
    const chart = tipAnchor.closest('.activity-grid-scroll').getBoundingClientRect();
    const panel = root.closest('.pg').getBoundingClientRect();
    if (box.right <= chart.left || box.left >= chart.right || box.top >= panel.bottom || box.bottom <= panel.top) return hideTip();
    positionPaperTip(tip, box);
  }
  root.closest('.pg').addEventListener('scroll', positionTip, { passive: true, signal });
  window.addEventListener('resize', positionTip, { signal });
  root.addEventListener('pointerleave', hideTip);
  root.addEventListener('focusout', event => { if (!root.contains(event.relatedTarget)) hideTip(); });
  menu.addEventListener('toggle', () => {
    const open = menu.matches(':popover-open');
    trigger.setAttribute('aria-expanded', String(open));
    if (open) {
      hideTip();
      items.find(button => button.dataset.metric === metric).focus({ preventScroll: true });
    }
  });
  trigger.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    menu.showPopover({ source: trigger });
  });
  menu.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      menu.hidePopover();
      trigger.focus({ preventScroll: true });
      return;
    }
    const index = items.indexOf(document.activeElement);
    if (index >= 0 && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      items[index].click();
      return;
    }
    const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!move && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + move + items.length) % items.length;
    items[next].focus({ preventScroll: true });
  });
  menu.addEventListener('focusout', event => {
    if (event.relatedTarget !== trigger && !menu.contains(event.relatedTarget)) menu.hidePopover();
  });
  function chart(key, plot, showSummary) {
    const { name, format } = metrics[key];
    const { weeks, thresholds, max } = plot;
    const section = document.createElement('section');
    section.className = 'activity-chart ' + key;
    section.innerHTML = `${showSummary ? `<div class="activity-summary">${summary(key, plot, metricDescription(key))}</div>` : ''}
      <div class="activity-grid-scroll"><div class="activity-grid" tabindex="0" role="group" aria-label="${name}，使用方向键查看详情"></div></div>`;
    const grid = section.querySelector('.activity-grid');
    const viewport = section.querySelector('.activity-grid-scroll');
    viewport.addEventListener('scroll', () => {
      for (const other of charts.querySelectorAll('.activity-grid-scroll')) {
        if (other.scrollLeft !== viewport.scrollLeft) other.scrollLeft = viewport.scrollLeft;
      }
      positionTip();
    }, { passive: true });
    viewport.addEventListener('pointerleave', hideTip);
    const columns = weeks.length;
    grid.style.setProperty('--weeks', columns);
    const points = new Map();
    const description = d => d.future ? '未来日期' : d.value === undefined ? '未记录'
      : key === 'focus' ? (d.value ? '专注 ' : '') + focusDuration(d.value, true) : format(d.value);
    const showPoint = point => {
      const [cell, label] = point;
      tip.textContent = label;
      grid.setAttribute('aria-label', name + '，' + label);
      tipAnchor = cell;
      tip.showPopover();
      positionTip();
    };
    let selected = selections.get(key) ?? [];
    const select = (x, y, reveal = false) => {
      const point = points.get(x * 7 + y);
      if (!point) return;
      grid.querySelector('.current')?.classList.remove('current');
      selected = [x, y];
      selections.set(key, selected);
      point[0].classList.add('current');
      if (reveal) point[0].scrollIntoView({ block: 'nearest', inline: 'nearest' });
      showPoint(point);
    };
    weeks.forEach((w, x) => {
      const month = w.days.find(d => d?.key.endsWith('-01'));
      if (month) {
        const title = document.createElement('span');
        const n = Number(month.key.slice(5, 7));
        title.className = 'activity-month' + (n % 2 === 0 && n !== 12 ? ' even' : '');
        title.textContent = n + '月';
        title.style.gridColumn = x + 1;
        grid.append(title);
      }
      const height = w.value > 0 ? Math.max(1, Math.ceil(7 * w.value / max)) : 0;
      for (let y = 0; y < 7; y++) {
        const d = w.days[y], value = mode === 'day' ? d?.value : w.value;
        const cell = document.createElement('span');
        cell.className = 'activity-cell';
        cell.style.gridArea = `${y + 1} / ${x + 1}`;
        grid.append(cell);
        if (mode === 'day' && !d || (mode === 'day' ? d.future : w.future)) {
          cell.dataset.level = 'blank';
          if (mode === 'day' && !d) continue;
        } else if (value === undefined) cell.dataset.level = 'missing';
        else if (mode === 'day') cell.dataset.level = value > 0 ? 1 + thresholds.filter(t => value > t).length : 0;
        else cell.dataset.level = y >= 7 - height ? Math.ceil(4 * value / max) : 0;
        const dates = mode === 'day' ? dateLabel(d.key) : mode === 'total' ? '截至 ' + dateLabel(w.to) + (w.current ? '（今天）' : '')
          : dateLabel(w.from) + '–' + dateLabel(w.to) + (w.current ? '（截至今天）' : '');
        const row = mode === 'day' ? d : w;
        const label = dates + ' · ' + (mode === 'total' && value !== undefined ? '累计' : '') + description(row)
          + (row.incomplete && value !== undefined ? key === 'focus' ? '（部分日期未记录）' : '（部分用量未记录）' : '');
        points.set(x * 7 + y, [cell, label]);
        cell.onpointerenter = () => showPoint([cell, label]);
        cell.onclick = () => select(x, y);
      }
    });
    if (selected.length) points.get(selected[0] * 7 + selected[1])?.[0].classList.add('current');
    grid.onfocus = () => {
      if (selected.length) return select(...selected);
      const today = weeks.findIndex(w => w.current);
      const x = today < 0 ? columns - 1 : today;
      select(x, mode === 'day' ? Math.max(0, weeks[x].days.findLastIndex(d => d && !d.future)) : 6, true);
    };
    grid.onkeydown = event => {
      if (event.key === 'Escape' && tip.matches(':popover-open')) { event.stopPropagation(); hideTip(); return; }
      const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (!move || !selected.length) return;
      event.preventDefault();
      const [x, y] = selected;
      const step = mode === 'day' && move[1] ? move[1] : 7 * move[0];
      let next = x * 7 + y + step;
      while (step && next >= 0 && next < columns * 7 && !points.has(next)) next += step;
      if (step && next >= 0 && next < columns * 7) select(Math.floor(next / 7), next % 7, true);
    };
    return section;
  }
  function draw(resetScroll = false) {
    hideTip();
    $('.activity-year span').textContent = year + ' 年';
    $('[data-year="1"]').disabled = year >= new Date().getFullYear();
    $('[data-year="-1"]').disabled = year <= 1;
    trigger.querySelector('span').textContent = metrics[metric].name;
    trigger.querySelector('use').setAttribute('href', '#' + metrics[metric].icon);
    for (const button of items) button.setAttribute('aria-checked', String(metric === button.dataset.metric));
    for (const button of root.querySelectorAll('[data-view]'))
      button.setAttribute('aria-pressed', String(mode === button.dataset.view));
    const footer = $('.activity-footer');
    const ready = data?.year === year;
    footer.hidden = !ready;
    metricHelp.hidden = !ready || metric === 'both';
    if (!ready) {
      overview.replaceChildren();
      charts.replaceChildren();
      return;
    }
    const mainMetric = metric === 'both' ? 'focus' : metric;
    const plot = activityWeeks(data, mainMetric, mode);
    overview.innerHTML = summary(mainMetric, plot, metric === 'both' ? metricDescription('focus') : '');
    if (!metricHelp.hidden) {
      metricHelp.setAttribute('aria-label', metrics[metric].name + '统计说明');
      metricHelp.dataset.help = metricDescription(metric);
    }
    const position = charts.querySelector('.activity-grid-scroll')?.scrollLeft ?? 0;
    const chartFocused = charts.querySelector('.activity-grid:focus')?.closest('.activity-chart').classList;
    const sections = [chart(mainMetric, plot, false)];
    if (metric === 'both') sections.push(chart('token', activityWeeks(data, 'token', mode), true));
    charts.replaceChildren(...sections);
    const viewports = charts.querySelectorAll('.activity-grid-scroll');
    if (resetScroll) {
      const latest = Object.keys(data.days).sort().at(-1) ?? data.today;
      const { weeks } = plot;
      const index = weeks.findIndex(w => w.days.some(d => d?.key === latest));
      for (const view of viewports) view.scrollLeft = index < 0 ? view.scrollWidth
        : view.scrollWidth * (index + 1) / weeks.length - view.clientWidth / 2;
    } else for (const view of viewports) view.scrollLeft = position;
    if (chartFocused) charts.querySelector(chartFocused.contains('token') ? '.token .activity-grid' : '.focus .activity-grid')?.focus({ preventScroll: true });
  }
  async function load(resetScroll = false) {
    const id = ++ticket, selectedYear = year;
    if (!data || data.year !== year) { status.classList.remove('bad'); status.textContent = '正在读取活动记录…'; }
    try {
      const result = await api('/activity?year=' + selectedYear);
      if (signal.aborted || id !== ticket) return;
      status.textContent = '';
      status.classList.remove('bad');
      data = result;
      draw(resetScroll);
    } catch (error) {
      if (signal.aborted || id !== ticket) return;
      status.classList.add('bad');
      status.textContent = error.message?.includes('接口不存在')
        ? '当前后台不支持活动统计。请等任务结束后重启后台。' : '活动记录暂时无法读取。';
    }
  }
  root.onclick = event => {
    const button = event.target.closest('button');
    if (button?.dataset.year) { selections.clear(); year += Number(button.dataset.year); draw(); void load(true); return; }
    if (button?.dataset.metric) {
      metric = button.dataset.metric;
      menu.hidePopover();
      trigger.focus({ preventScroll: true });
      draw();
    } else if (button?.dataset.view && mode !== button.dataset.view) {
      selections.clear();
      mode = button.dataset.view;
      draw();
    }
  };
  const refreshTimer = () => {
    clearInterval(interval);
    if (!document.hidden && focus.active()) interval = setInterval(() => void load(), 60000);
  };
  const visibility = () => { refreshTimer(); if (!document.hidden) void load(); };
  document.addEventListener('visibilitychange', visibility);
  const off = focus.subscribe(() => { refreshTimer(); void load(); });
  const offMidnight = atMidnight(() => void load());
  signal.addEventListener('abort', () => {
    clearInterval(interval); off(); offMidnight();
    document.removeEventListener('visibilitychange', visibility);
  }, { once: true });
  draw();
  refreshTimer();
  void load(true);
}
