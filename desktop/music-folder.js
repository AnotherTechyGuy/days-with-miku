import { watch } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, extname, join, relative } from 'node:path';

const audio = new Set(['.mp3', '.ogg', '.flac', '.wav', '.m4a', '.aac', '.opus']);
export const isMusicFile = name => audio.has(extname(name).toLowerCase());

export function musicDirectory(bundled, changed) {
  let folder, watcher, parent, timer, pending;
  const isBundled = path => relative(bundled, path) === '';
  function stopWatchingFolder() {
    watcher?.close();
    watcher = undefined;
  }
  function stop() {
    clearTimeout(timer);
    stopWatchingFolder();
    parent?.close();
    parent = undefined;
    pending = undefined;
    folder = undefined;
  }
  function notify(delay) {
    clearTimeout(timer);
    timer = setTimeout(() => { pending = undefined; changed(); }, delay);
    timer.unref();
  }
  function select(path) {
    if (path === folder) return;
    stop();
    folder = path;
  }
  function observe(path) {
    // A watch on the folder's contents may follow the old directory after a rename.
    // The parent watch only observes the selected directory's own entry.
    if (!parent && dirname(path) !== path) {
      try {
        const active = watch(dirname(path), { persistent: false }, (event, name) => {
          if (parent !== active || event !== 'rename' || name && name !== basename(path)) return;
          stopWatchingFolder();
          notify(400);
        });
        parent = active;
        active.on('error', () => {
          if (parent !== active) return;
          active.close();
          parent = undefined;
        });
      } catch { /* The drive or parent can be temporarily unavailable. */ }
    }
    if (watcher) return;
    try {
      const active = watch(path, { persistent: false }, (_event, name) => {
        if (watcher === active && (!name || name === basename(path) || isMusicFile(name) || isBundled(path) && name.toLowerCase() === 'playlist.m3u8')) notify(400);
      });
      watcher = active;
      active.on('error', () => {
        if (watcher !== active) return;
        stopWatchingFolder();
        notify(400);
      });
    } catch { /* A failed watch can recover when the directory is readable again. */ }
  }
  async function scan(path) {
    try {
      const files = (await readdir(path, { withFileTypes: true }))
        .filter(entry => entry.isFile() && isMusicFile(entry.name)).map(entry => entry.name).sort();
      if (!isBundled(path)) return { folder: path, files };
      const playlist = await readFile(join(path, 'playlist.m3u8'), 'utf8').catch(error => {
        if (error.code === 'ENOENT') return '';
        throw error;
      });
      const remaining = new Set(files);
      const ordered = playlist.split(/\r?\n/).filter(name => remaining.delete(name));
      return { folder: path, files: [...ordered, ...remaining] };
    } catch { return { folder: path, unavailable: true }; }
  }
  function list(path) {
    select(path);
    if (!pending) {
      observe(path);
      const reading = scan(path).then(result => {
        if (pending === reading) {
          pending = undefined;
          if (result.unavailable) stopWatchingFolder();
          if (!watcher) notify(5000);
        }
        return result;
      });
      pending = reading;
    }
    return pending;
  }
  return { list, select, stop, recover() { if (!watcher && !pending) changed(); } };
}
