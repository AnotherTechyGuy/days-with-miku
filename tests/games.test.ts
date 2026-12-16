import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { games } from '../web/games/index.js';
import { Arcade } from '../src/arcade.js';
import type { PendingItem } from '../src/companion/index.js';
import { temporary } from './helpers.js';

const none = () => ({ down: new Set<string>(), pressed: new Set<string>() });
const press = (...codes: string[]) => ({ down: new Set(codes), pressed: new Set(codes) });
const seeded = (seed = 7) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

test('the CRT games match the arcade ids and each one ends', () => {
  assert.deepEqual(games.map(g => g.id), ['leek-loop', 'beat-wing', 'echo-rush']);
  for (const def of games) {
    const game = def.create(seeded());
    assert.equal(game.snapshot().mode, 'home');
    assert.equal(game.click(84, 170), 'Enter');
    game.update(1 / 60, press('Enter'));
    const mode = game.snapshot().mode;
    game.update(1 / 60, press('KeyP'));
    assert.equal(game.snapshot().mode, 'paused');
    const frozen = JSON.stringify(game.snapshot());
    for (let i = 0; i < 120; i++) game.update(1 / 60, none());
    assert.equal(JSON.stringify(game.snapshot()), frozen);
    game.update(1 / 60, press('KeyP'));
    assert.equal(game.snapshot().mode, mode);
    if (def.id === 'beat-wing') game.update(1 / 60, press('Space'));
    for (let i = 0; i < 60 * 200 && !game.done; i++) game.update(1 / 60, i % 15 ? none() : press('Digit1'));
    assert.equal(game.done, true, def.id);
    assert(Number.isInteger(game.score) && game.score >= 0, def.id);
  }
});

test('every leaderboard starts with a beatable score and crossing it creates one pending item', () => {
  const tmp = temporary();
  const items: Extract<PendingItem, { kind: 'arcade' }>[] = [];
  let draw = 0;
  const arcade = new Arcade(tmp.root, item => items.push(item), () => 1000, () => draw);
  const disk = new DatabaseSync(join(tmp.root, 'arcade.sqlite'), { readOnly: true });
  try {
    const board = arcade.board();
    assert.deepEqual(board.games.map(game => [game.id, game.her.map(score => score.score)]),
      [['leek-loop', [50]], ['beat-wing', [50]], ['echo-rush', [390]]]);
    assert.equal(disk.prepare('SELECT count(*) AS n FROM scores').get()?.n, 0, 'board reads never persist starter scores');
    for (const game of board.games) {
      const score = game.her[0]!.score;
      arcade.play({ game: game.id, score: score - 1 });
      arcade.play({ game: game.id, score });
      assert.equal(items.filter(item => item.game === game.id).length, 0);
      arcade.play({ game: game.id, score: score + 1 });
      arcade.play({ game: game.id, score: score + 2 });
      assert.deepEqual(items.filter(item => item.game === game.id).map(item =>
        [item.kind, item.who, item.score, item.beaten]),
        [['arcade', 'user', score + 1, { holder: 'her', score }]]);
    }
    for (const [i, game] of board.games.entries()) {
      draw = (i + 0.25) / board.games.length;
      const real = arcade.play({ herPlay: true });
      assert.equal(real.her?.game, game.id);
      assert.deepEqual(real.board.games[i]!.her.map(score => score.score), [real.her?.score]);
    }
    assert.equal(disk.prepare("SELECT count(*) AS n FROM scores WHERE who = 'her'").get()?.n, 3);
  } finally { disk.close(); arcade.close(); tmp.cleanup(); }
});

test('leek-loop eats the first leek, rejects reversal and can turn at the next cell', () => {
  const snake = games[0]!.create(seeded());
  snake.update(0, press('Enter'));
  for (let i = 0; i < 137; i++) snake.update(1 / 60, none());
  assert.equal(snake.score, 10);
  assert.equal(snake.snapshot().body.length, 4);
  snake.update(1 / 60, press('ArrowLeft'));
  snake.update(1 / 60, press('KeyW'));
  for (let i = 0; i < 14; i++) snake.update(1 / 60, none());
  assert.deepEqual(snake.snapshot().player, {x: 11, y: 4});
});

test('beat-wing waits for the first flap, then thrust counters gravity', () => {
  const wing = games[1]!.create(seeded());
  wing.update(0, press('Space'));
  for (let i = 0; i < 120; i++) wing.update(1 / 60, none());
  const y = wing.snapshot().player.y;
  assert.equal(wing.snapshot().mode, 'ready');
  assert.equal(wing.click(150, 80), 'Space');
  wing.update(1 / 60, press('KeyW'));
  assert.ok(wing.snapshot().player.y < y);
  for (let i = 0; i < 28; i++) wing.update(1 / 60, none());
  assert.ok(wing.snapshot().player.vy > 0);
  wing.update(1 / 60, press('ArrowUp'));
  assert.ok(wing.snapshot().player.vy < 0);
});

test('echo-rush offers upgrades and maps each card to a number key', () => {
  const echo = games[2]!.create(seeded());
  echo.update(0, press('Enter'));
  for (let i = 0; i < 60 * 45 && echo.snapshot().mode !== 'pick'; i++) echo.update(1 / 60, none());
  assert.equal(echo.snapshot().choices.length, 3);
  for (let i = 0; i < 16; i++) echo.update(1 / 60, none());
  for (let i = 0; i < 3; i++) assert.equal(echo.click(60 + 100*i, 110), 'Digit' + (i+1));
  echo.update(1 / 60, press('Digit2'));
  assert.equal(echo.snapshot().mode, 'run');
  assert.ok(Object.values(echo.snapshot().perks).includes(1));
});

test('replacing games preserves retired scores without exposing them on the new boards', () => {
  const tmp = temporary();
  const arcade = new Arcade(tmp.root, () => {});
  const disk = new DatabaseSync(join(tmp.root, 'arcade.sqlite'));
  try {
    for (const id of ['beat', 'solder', 'tape-run']) {
      disk.prepare("INSERT INTO scores(game, who, score, at) VALUES(?, 'user', 1234, ?)").run(id, new Date(0).toISOString());
      assert.throws(() => arcade.play({ game: id, score: 10 }), /小游戏/);
    }
    assert.deepEqual(arcade.board().games.map(g => g.you), [[], [], []]);
    assert.equal(disk.prepare('SELECT count(*) AS n FROM scores').get()?.n, 3);
  } finally { disk.close(); arcade.close(); tmp.cleanup(); }
});
