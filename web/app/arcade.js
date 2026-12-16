// Only unacknowledged rounds live here. Both players use the same ordered
// delivery path. The server checks the round ID before scoring a retry.
export function arcadeSync({ api, companionId, receive, warn, storage = localStorage }) {
  const key = 'arcade-pending:' + companionId;
  let pending = [];
  try {
    const saved = JSON.parse(storage.getItem(key) || '[]');
    if (Array.isArray(saved)) pending = saved.filter(item => typeof item?.roundId === 'string');
  } catch { warn('未能读取待同步的游戏成绩。'); }

  function save() {
    try {
      if (pending.length) storage.setItem(key, JSON.stringify(pending));
      else storage.removeItem(key);
    } catch { warn('未能保存同步进度，关闭窗口前请确认游戏成绩已入榜。'); }
  }

  let revision = 0, sending = false, warned = false;
  async function flush() {
    if (sending) return;
    sending = true;
    try {
      while (pending.length) {
        const round = pending[0];
        let result;
        try { result = await api('/arcade', round); }
        catch {
          if (!warned) warn('游戏成绩暂未同步，重连或打开游戏列表时会重试。');
          warned = true;
          return;
        }
        pending.shift();
        save();
        warned = false;
        receive(result.board);
      }
    } finally { sending = false; }
  }
  function submit(round) {
    revision++;
    pending.push({ ...round, roundId: crypto.randomUUID() });
    save();
    return flush();
  }
  async function refresh() {
    if (pending.length) return flush();
    const request = ++revision;
    const board = await api('/arcade').catch(() => null);
    if (board && revision === request) receive(board);
  }
  return { submit, refresh };
}
