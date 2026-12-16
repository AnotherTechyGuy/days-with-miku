// The desktop draws the controls and status into the CRT texture. Coordinates match
// the original 328 x 212 artwork. Text is rendered at the texture's native resolution.
const ink = '#151237', mint = '#76ffe2', pink = '#ff94bc', gold = '#ffe796', white = '#fff7e8';
const score = n => String(n).padStart(4, '0');

export function clickKey(id, mode, x, y) {
  if (mode === 'home' && x >= 26 && x <= 143 && y >= 154 && y <= 186) return 'Enter';
  if (mode === 'pick' && y >= 65 && y <= 155 && x >= 16 && x < 312) {
    const column = Math.floor((x - 16) / 100);
    if ((x - 16) % 100 < 96) return 'Digit' + (column + 1);
  }
  if (mode === 'paused') return 'KeyP';
  if (id === 'beat-wing' && (mode === 'running' || mode === 'ready')) return 'Space';
}

export function drawOverlay(g, name, help, s, item) {
  function rect(x, y, w, h, color, r = 0) {
    g.fillStyle = color;
    g.beginPath(); g.roundRect(x, y, w, h, r); g.fill();
  }
  function text(str, x, y, size = 11, color = white, align = 'center', max = 320) {
    g.fillStyle = color;
    g.font = '700 ' + size + 'px "Noto Sans SC","Microsoft YaHei",sans-serif';
    g.textBaseline = 'middle'; g.textAlign = align;
    g.fillText(str, x, y, max);
  }
  const snake = s.id === 'leek-loop', flight = s.id === 'beat-wing';
  const status = s.notice || (s.score > s.rival ? '领先她 ' + (s.score - s.rival) + ' 分' : '她的纪录  ' + score(s.rival));
  if (s.mode === 'home' || s.mode === 'finish') {
    const start = s.mode === 'home';
    if (start) {
      text(name, 84, 135, 12, white);
      // Mirror the original standalone pages' stepped yellow play button.
      rect(31, 156, 107, 3, '#fff9b0');
      rect(28, 159, 113, 18, '#ffdc59');
      rect(28, 177, 113, 3, '#ffb436');
      rect(31, 180, 107, 4, '#d96142');
      text('▶  开始游戏', 84, 168, 13, '#281947');
    } else {
      text(s.score > s.best ? '新纪录！' : '本局得分', 84, 101, 11, gold);
      text(score(s.score), 84, 125, 23, mint);
      text('正在返回排行榜', 84, 170, 11);
    }
    rect(0, 190, 328, 22, ink);
    text(start ? '空格 / Enter 开始' : '你的最高分  ' + score(Math.max(s.best, s.score)), 10, 201, 10, mint, 'left');
    text(start ? help : '她的最高分  ' + score(s.rival), 318, 201, 10, white, 'right');
    return;
  }
  text('得分  ' + score(s.score), 9, 13, 12, gold, 'left');
  text(snake ? s.remaining : flight ? '通过  ' + s.passed : s.hp + ' / ' + s.maxHp + ' HP', 164, 13, 12, snake && s.remaining <= '00:10' ? pink : white);
  text(snake || flight ? '最高  ' + score(Math.max(s.best,s.score)) :
    (s.wave === 4 ? '首领战' : '第 ' + s.wave + ' 波') + '  ' + s.remaining, 319, 13, 11, mint, 'right');
  text('LV.' + String(s.level).padStart(2,'0'), 9, 201, 10, mint, 'left');
  if (snake || flight) {
    const bonus = snake ? (s.power ? '双倍  ' + s.power.toFixed(1) + 's' : '大葱 × ' + s.leeks) :
      (s.shield ? '护盾  ' : '') + (s.boost ? '助力 ' + s.boost.toFixed(1) + 's' : '音符 × ' + s.notes);
    text(bonus, 50, 201, 10, gold, 'left', 82);
    text(s.mode === 'ready' && flight ? '轻点 / 空格喷气起飞' : status, 319, 201, 10, white, 'right', 180);
  } else {
    rect(49, 199, 93, 5, '#443872', 2);
    rect(49, 199, Math.min(1, s.xp) * 93, 5, mint, 2);
    text('清除 ' + s.kills, 191, 201, 10);
    text('安可 ' + s.energy + '%', 318, 201, 10, gold, 'right');
    if (s.notice && s.mode === 'run') {
      rect(90, 38, 148, 18, '#151237df', 4);
      text(s.notice, 164, 47, 10, gold, 'center', 142);
    }
  }
  if (s.mode === 'paused' || s.mode === 'pick') {
    rect(0, 0, 328, 212, '#0b092ac9');
    if (s.mode === 'paused') {
      text('已暂停', 164, 76, 19, mint);
      text(help, 164, 104);
      text('P 继续游戏      Esc 退出', 164, 132, 11, gold);
      if (s.loadout?.length) text(s.loadout.join(' · '), 164, 159, 10, white, 'center', 300);
      return;
    }
    text('升级！选择一项强化', 164, 44, 15, mint);
    for (const [i,c] of s.choices.entries()) {
      const x = 16 + i * 100;
      rect(x, 65, 96, 90, c.tint, 5);
      rect(x+1, 66, 94, 88, '#231b50', 4);
      text(String(i+1), x+11, 78, 13, c.tint);
      text(c.rank + '/' + c.max, x+83, 78, 9);
      item(g, c.iconId, x+(c.iconId === 'heart' ? 43 : 40), 72);
      text(c.name, x+48, 100, 12, c.tint);
      text(c.descA, x+48, 121, 10);
      text(c.descB, x+48, 136, 10);
    }
    text('按 1、2、3 或点击卡片', 164, 176, 11, gold);
  }
}
