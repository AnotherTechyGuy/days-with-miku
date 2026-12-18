import { randomUUID } from 'node:crypto';
import { Notification, powerMonitor } from 'electron';

const notice = {
  work: '新一轮专注开始', rest: '短休息开始', longRest: '长休息开始',
};
const controls = new Set(['start', 'settings', 'pause', 'resume', 'skip', 'end']);

// One clock for the window's lifetime, independent of renderer throttling and reloads.
export function desktopPomodoro(request, showWindow) {
  let paused = false;
  const owner = randomUUID();
  let window, state, timer, suspendedAt, checking = false, error, tail = Promise.resolve();
  const publish = change => {
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send('pomodoro:state', change);
  };

  function send(action, values = {}, at = Date.now()) {
    const job = tail.then(async () => {
      let result = await request('/pomodoro', { ...values, action, owner, at });
      if (!result.attached && action !== 'detach') {
        if (result.owned) throw Error('番茄钟已在另一个桌面窗口打开');
        result = await request('/pomodoro', { action: 'attach', owner });
        if (controls.has(action)) {
          // A restarted backend has already paused the last confirmed phase.
          result = await request('/pomodoro', { ...values, action, owner, at });
        }
      }
      const next = result.state;
      const changed = error || JSON.stringify(next) !== JSON.stringify(state);
      state = next; error = undefined;
      // A fresh phase can also be a skip, restore or suspend. Only live changes
      // carry their cause, so a status snapshot cannot replay the transition.
      if (changed) publish({ state, action: result.cause ?? (action === 'settings' ? 'settings' : 'sync'),
        opening: result.opening, transitioned: !!result.transitioned, completed: result.completed });
      if (result.transitioned && action !== 'suspend' && action !== 'detach' && !suspendedAt) {
        if (state.settings.sound && window && !window.isDestroyed())
          window.webContents.send('pomodoro:chime', state.phase?.kind ?? 'complete');
        if (window && !window.isDestroyed() && (window.isMinimized() || !window.isVisible()) && state.settings.notifications && Notification.isSupported()) {
          const reminder = new Notification({ title: '番茄钟', body: notice[state.phase?.kind] ?? '本组专注已完成', silent: true });
          reminder.on('click', showWindow);
          reminder.show();
        }
      }
      return { state };
    });
    tail = job.catch(problem => {
      if (paused) return;
      error = problem.message.includes('npm run cli') ? '番茄钟正在重新连接后台…' : problem.message;
      publish({ state, error });
    });
    return job;
  }

  powerMonitor.on('suspend', () => {
    if (!window || paused) return;
    suspendedAt = Date.now();
    void send('suspend', {}, suspendedAt).catch(() => {});
  });
  powerMonitor.on('resume', () => {
    if (suspendedAt === undefined) return;
    // Reapply the same pause if the request could not finish before system sleep.
    void send('suspend', {}, suspendedAt).catch(() => {}).finally(() => { suspendedAt = undefined; });
  });

  return {
    bind(next) {
      window = next;
      void send('attach').catch(() => {});
      timer = setInterval(() => {
        if (paused || suspendedAt !== undefined || checking) return;
        checking = true;
        void send('tick').catch(() => {}).finally(() => { checking = false; });
      }, 1000);
    },
    pausePolling() { paused = true; return tail; },
    resumePolling() { paused = false; void send('attach').catch(() => {}); },
    exitState() { return { owner, at: suspendedAt ?? Date.now() }; },
    close() {
      clearInterval(timer);
      window = undefined;
      suspendedAt = undefined;
    },
    async command(action, values) {
      if (action === 'status') { await tail; return { state, error }; }
      if (paused) throw Error('正在维护数据，请稍后再试。');
      if (!controls.has(action)) throw Error('无效的番茄钟控制');
      if (suspendedAt !== undefined) throw Error('等待系统恢复');
      return send(action, values);
    },
  };
}
