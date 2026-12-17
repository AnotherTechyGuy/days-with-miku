import { icon } from './panel.js';

export function feedback(target, text, tone = '') {
  target.classList.toggle('bad', tone === 'bad');
  target.classList.toggle('ok', tone === 'ok');
  const message = String(text).replace(/Error invoking remote method '[^']+': (?:Error: )?/g, '');
  const [summary, ...lines] = message.split('\n');
  const long = summary.length > 180;
  target.textContent = tone !== 'bad' ? message : long ? summary.slice(0, 180) + '…' : summary;
  if (tone === 'bad' && (long || lines.length)) {
    const details = document.createElement('details');
    details.innerHTML = `<summary class="b2 setting-expand">错误详情${icon('back')}</summary><pre></pre>`;
    details.querySelector('pre').textContent = long ? message : lines.join('\n');
    target.append(details);
  }
  if (tone === 'bad' && target.isConnected) target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
