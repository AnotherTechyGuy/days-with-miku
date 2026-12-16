import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { games } from '../web/games/index.js';
import { arcadeSync } from '../web/app/arcade.js';
import { Arcade } from '../src/arcade.js';
import type { PendingItem } from '../src/companion/index.js';
import { temporary } from './helpers.js';

const none = () => ({ down: new Set<string>(), pressed: new Set<string>() });
const press = (...codes: string[]) => ({ down: new Set(codes), pressed: new Set(codes) });
const seeded = (seed = 7) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

test('the CRT games match the arcade ids and each one ends', () => {
  assert.deepEqual(games.map(g => g.id), ['leek-loop', 'beat-wing', 'echo-rush']);
  for (const def of games) {
    const reported: number[] = [];
    const game = def.create(seeded(), {onScore: (value: number) => reported.push(value)});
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
    game.dispose();
    assert.deepEqual(reported, [game.score], 'each natural ending reports exactly once, including zero');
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

test('beat-wing accelerates with actual flight time, excluding the title, ready and pause', () => {
  const wing = games[1]!.create(seeded(1));
  wing.update(0, press('Enter'));
  for (let i = 0; i < 600; i++) wing.update(1 / 60, none());
  assert.equal(wing.snapshot().flightTime, 0);
  assert.equal(wing.snapshot().speed, 56);
  for (let i = 0; i < 720; i++) {
    const s = wing.snapshot();
    const next = s.gates.find((gate: {x: number}) => gate.x > 62);
    const flap = !i || (s.player.y > next.center + 6 && s.player.vy > 0);
    wing.update(1 / 60, flap ? press('Space') : none());
  }
  const flying = wing.snapshot();
  assert.equal(flying.mode, 'running');
  assert.equal(flying.level, 3);
  assert.ok(Math.abs(flying.speed - 82.5) < .01);
  wing.update(0, press('KeyP'));
  for (let i = 0; i < 120; i++) wing.update(1 / 60, none());
  assert.equal(wing.snapshot().flightTime, flying.flightTime);
  wing.dispose();
});

test('echo-rush carries its score across the boss and settles once into the persistent arcade', () => {
  const tmp = temporary();
  const events: PendingItem[] = [];
  const backend = () => new Arcade(tmp.root, event => events.push(event));
  let arcade = backend();
  const def = games[2]!;
  const onScore = (score: number, floor: number) => arcade.play({ game: def.id, score, floor });
  const echo = def.create(seeded(3), {onScore, bestScore: 30, herScore: 390});
  const prefer = ['多重和声','高音爆发','加快节拍','穿透音阶','电音连锁','护盾','活力应援','环绕唱片','低音震荡'];
  try {
    assert.equal(echo.snapshot().best, 30);
    assert.equal(echo.snapshot().rival, 390);
    echo.update(0, press('Enter'));
    const goals = new Map<number,number|null>();
    let bossScore = 0, boosted = false;
    for (let frame = 0; frame < 60 * 140 && !echo.done; frame++) {
      const s = echo.snapshot(false);
      if (s.floor === 2 && s.mode === 'run') break;
      if (s.floor === 1) goals.set(s.wave, s.goal);
      if (s.wave === 4 && !bossScore) bossScore = s.score;
      if (s.encoreLeft > 0) boosted = true;
      let input = none();
      if (s.mode === 'pick' && frame % 16 === 0) {
        const names: string[] = s.choices.map((choice: {name: string}) => choice.name);
        const pick = prefer.find(name => names.includes(name)) ?? names[0]!;
        input = press('Digit' + (names.indexOf(pick) + 1));
      }
      echo.update(1 / 60, input);
    }
    assert.deepEqual([...goals.values()], [45,105,220,null]);
    assert.equal(boosted, true);
    assert.equal(echo.snapshot().floor, 2);
    assert.ok(echo.score >= bossScore + 1500);
    assert.equal(arcade.board().games[2]!.you.length, 0, 'no intermediate high scores');
    echo.update(0, press('KeyP'));
    const score = echo.score;
    assert.equal(echo.click(227,125), 'Enter');
    assert.equal(echo.click(101,125), 'KeyP');
    echo.update(0, press('Enter'));
    assert.equal(echo.mode(), 'ending');
    assert.equal(arcade.board().games[2]!.you[0]!.score, score, 'record before the animation ends');
    echo.update(0, press('Enter'));
    for (let i = 0; i < 60; i++) echo.update(1 / 60, none());
    assert.equal(echo.done, true);
    assert.equal(events.length, 1);
    assert.ok(events[0]?.kind === 'arcade' && events[0].game === def.id && events[0].who === 'user');
    const abandoned = def.create(seeded(), {onScore});
    abandoned.update(0, press('Enter'));
    abandoned.update(0, press('KeyP'));
    abandoned.dispose();
    arcade.close();
    arcade = backend();
    assert.deepEqual(arcade.board().games[2]!.you.map(entry => [entry.score, entry.floor]), [[score, 2]]);
  } finally {
    echo.dispose(); arcade.close(); tmp.cleanup();
  }
});

test('old score rows migrate in place; duplicate round IDs cannot alter the recorded result', () => {
  const tmp = temporary();
  const db = new DatabaseSync(join(tmp.root, 'arcade.sqlite'));
  db.exec(`CREATE TABLE scores(id INTEGER PRIMARY KEY,game TEXT NOT NULL,who TEXT NOT NULL,score INTEGER NOT NULL,at TEXT NOT NULL);
    INSERT INTO scores VALUES(1,'echo-rush','user',610,'2026-12-01T01:00:00.000Z')`);
  db.close();
  const arcade = new Arcade(tmp.root, () => {}, () => 1000, seeded());
  try {
    const round = {game:'echo-rush', roundId:'echo-1', score:620, floor:1};
    const first = arcade.play(round);
    assert.deepEqual(arcade.play(round),first);
    assert.deepEqual(first.board.games[2]!.you.map(row=>[row.score,row.floor]), [[620,1],[610,undefined]]);
    for (const override of [{score:300},{game:'beat-wing',floor:undefined},{floor:2},{herPlay:true}]) {
      assert.throws(()=>arcade.play({...round,...override}), /同一对局/);
    }
    for (const floor of [0,1.5,'1']) assert.throws(()=>arcade.play({...round,floor}), /层数/);
    assert.throws(()=>arcade.play({game:'leek-loop',score:10,roundId:''}), /对局编号/);
    const id = {herPlay:true,roundId:'handheld-1'};
    assert.deepEqual(arcade.play(id),arcade.play(id));
  } finally {arcade.close();tmp.cleanup();}
});

test('lost desktop acknowledgements retry in order after reconnect without rerolling Miku', async () => {
  const tmp = temporary();
  const arcade = new Arcade(tmp.root, () => {}, () => 1000, seeded());
  const local = new Map<string,string>();
  const storage: Storage = {
    get length() { return local.size; },
    clear: () => local.clear(),
    key: index => [...local.keys()][index] ?? null,
    setItem: (key: string, value: string) => local.set(key, value),
    removeItem: (key: string) => local.delete(key),
    getItem: (key: string) => local.get(key) ?? null,
  };
  const ids: string[] = [];
  const warnings: string[] = [];
  let online = false;
  function desktop() {
    return arcadeSync({
      storage, companionId:'test', receive:()=>{}, warn:(warning: string)=>warnings.push(warning),
      async api(path: string, body?: {roundId:string}) {
        assert.equal(path,'/arcade');
        if (!body) return arcade.board();
        ids.push(body.roundId);
        const result = arcade.play(body);
        if (!online) throw Error('response dropped after commit');
        return result;
      },
    });
  }
  try {
    const client = desktop();
    await client.submit({herPlay:true});
    await client.submit({game:'leek-loop',score:130});
    assert.equal(local.size,1);
    assert.equal(warnings.length,1);
    const before=arcade.board().games[0]!.her;
    online=true;
    await desktop().refresh();
    assert.equal(local.size,0);
    assert.deepEqual(arcade.board().games[0]!.her,before);
    assert.equal(before.length,1);
    assert.deepEqual(arcade.board().games[0]!.you.map(item=>item.score),[130]);
    assert.equal(new Set(ids).size,2);
    assert.equal(ids[0],ids[2]);
  } finally {arcade.close();tmp.cleanup();}
});
