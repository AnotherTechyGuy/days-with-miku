import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

const interval = 6 * 60 * 60 * 1000;

export function releaseUpdates(updater, prefs, savePrefs, changed, lifecycle = updater) {
  let state = { phase: 'idle' }, download, busy = false;
  const publish = next => { state = next; changed(state); return state; };
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.disableWebInstaller = true;
  updater.allowPrerelease = false;
  updater.allowDowngrade = false;
  updater.logger = null;
  updater.on('error', () => publish({ phase: 'error' }));
  updater.on('download-progress', ({ percent }) => {
    if (state.phase === 'downloading') publish({ ...state, percent: Math.round(percent) });
  });
  async function check(manual) {
    if (busy || download || !manual && (prefs().remindAfter > Date.now() || state.phase === 'available')) return state;
    busy = true;
    publish({ phase: 'checking' });
    try {
      const result = await updater.checkForUpdates();
      if (!result) throw Error('无法检查更新');
      if (!result.isUpdateAvailable) return publish({ phase: 'current' });
      const { version, files } = result.updateInfo;
      if (!/^\d+\.\d+\.\d+$/.test(version) || files?.length !== 1 ||
          files[0].url !== 'Days-with-Miku-Setup-' + version + '-x64.exe' || !files[0].sha512) throw Error('无效的更新清单');
      if (!manual && prefs().skippedVersion === version) return publish({ phase: 'idle' });
      return publish({ phase: 'available', version });
    } catch { return publish({ phase: 'error' }); }
    finally { busy = false; }
  }
  updater.on('update-downloaded', event => {
    if (state.phase === 'downloading' && event.version === state.version) {
      download = { file: event.downloadedFile, hash: event.files[0].sha512 };
    }
  });
  return {
    get: () => state,
    start() {
      setTimeout(() => void check(false), 30000).unref();
      setInterval(() => void check(false), interval).unref();
    },
    async action(action) {
      if (action === 'check') return check(true);
      if (busy || state.phase !== 'available') return state;
      const { version } = state;
      if (action === 'skip' || action === 'later') {
        savePrefs(action === 'skip' ? { skippedVersion: version } : { remindAfter: Date.now() + interval });
        return publish({ phase: 'idle' });
      }
      if (action !== 'download') throw Error('无效的更新操作');
      busy = true;
      publish({ phase: 'downloading', version, percent: 0 });
      try {
        await updater.downloadUpdate();
        if (!download) throw Error('下载未完成');
        return publish({ phase: 'ready', version });
      } catch {
        download = undefined;
        return publish({ phase: 'error' });
      } finally { busy = false; }
    },
    async install(stop, prepareExit = () => {}) {
      if (busy || state.phase !== 'ready' || !download) throw Error('请先下载更新。');
      busy = true;
      try {
        const hash = createHash('sha512');
        try {
          for await (const chunk of createReadStream(download.file)) hash.update(chunk);
          if (hash.digest('base64') !== download.hash) throw Error();
        } catch {
          download = undefined;
          publish({ phase: 'error' });
          throw Error('安装包校验失败，请重新检查更新。');
        }
        await stop();
        // electron-updater reports failures by event and returns void even on
        // failure. Arm the exit only when Electron starts its update quit.
        await new Promise((resolve, reject) => {
          function cleanup() {
            clearTimeout(timer);
            lifecycle.off('before-quit-for-update', quitting);
            updater.off('error', failed);
          }
          function quitting() {
            cleanup();
            prepareExit();
            resolve();
          }
          function failed() {
            cleanup();
            download = undefined;
            publish({ phase: 'error' });
            reject(Error('未能启动安装程序，请重新检查更新。'));
          }
          const timer = setTimeout(failed, 15000);
          lifecycle.once('before-quit-for-update', quitting);
          updater.once('error', failed);
          try { updater.quitAndInstall(false, true); } catch { failed(); }
        });
      } finally { busy = false; }
    },
  };
}
