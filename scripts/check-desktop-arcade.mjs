import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { request } from '../dist/client.js';

// An isolated profile, no model. Exercise actual renderer input and the persistent score API.
export async function checkArcade(window, saveShot) {
  const page = window.webContents;
  const read = code => page.executeJavaScript(code);
  // The game state can change one frame before the CRT texture is presented.
  async function capture(name) {
    await read('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))');
    await saveShot(name);
  }
  const board = async () => (await request(process.env.MIKU_HOME, '/arcade')).games;
  const state = () => read('mikuCheck.gameState()');
  const key = keyCode => {
    for (const type of ['keyDown', 'keyUp']) page.sendInputEvent({ type, keyCode });
  };
  async function clickScreen(field, value) {
    // Locate a point on the curved display in CSS pixels, then send native input in DIP.
    const point = await read(`(() => {
      for (let y = 10; y < innerHeight; y += 10) {
        for (let x = 10; x < innerWidth; x += 10) {
          if (mikuCheck.crtHit(x, y)?.[${JSON.stringify(field)}] === ${JSON.stringify(value)}) return { x, y };
        }
      }
    })()`);
    assert.ok(point, 'CRT target ' + value);
    const zoom = page.getZoomFactor();
    const pos = { x: Math.round(point.x * zoom), y: Math.round(point.y * zoom) };
    page.sendInputEvent({type:'mouseMove', ...pos});
    for (const type of ['mouseDown','mouseUp']) page.sendInputEvent({ type, ...pos, button:'left', clickCount:1 });
  }
  async function until(predicate, label, ms = 20000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await predicate()) return;
      await wait(50);
    }
    throw Error(label + ' ' + JSON.stringify(await state()).slice(0, 350));
  }
  const mode = expected => until(async () => (await state())?.mode === expected, expected);
  const ids = ['leek-loop', 'beat-wing', 'echo-rush'];
  assert.deepEqual((await board()).map(g => g.id), ids);
  await read("mikuCheck.openCrt('games')");
  await until(() => read('mikuCheck.shot()==="crt" && mikuCheck.scene().camera.arrived'), 'CRT 近景');
  await wait(350);
  await capture('games');
  for (const [i, id] of ids.entries()) {
    if (i === 2) {
      window.setContentSize(960, 640);
      page.setZoomFactor(1.25);
      await wait(500);
    }
    await clickScreen('game', i);
    await mode('home');
    assert.equal((await state()).id, id);
    await wait(380);
    await capture(id + '-title');
    if (i === 0) key('Enter'); else await clickScreen('key', 'Enter');
    const running = i === 2 ? 'run' : 'ready';
    await mode(running);
    key('P');
    await mode('paused');
    await capture(id + '-pause');
    key('P');
    await mode(running);
    if (i === 2) {
      assert.equal((await state()).floor, 1);
      assert.equal((await state()).goal, 45);
      page.sendInputEvent({ type: 'keyDown', keyCode: 'Right' });
      await until(async () => (await state()).player.x > 170, '横向移动');
      page.sendInputEvent({ type: 'keyUp', keyCode: 'Right' });
      await capture(id + '-play');
      await until(async () => (await state())?.mode === 'pick', '升级', 75000);
      await wait(450);
      await capture(id + '-pick');
      await clickScreen('key', 'Digit1');
      await mode('run');
      assert.equal(Object.values((await state()).perks).reduce((a,b) => a+b, 0), 1);
      key('P');
      await mode('paused');
      const earned = (await state()).score;
      assert.ok(earned > 0);
      await capture('echo-rush-settle');
      await clickScreen('key', 'Enter');
      await until(() => read('!mikuCheck.playing()'), '主动结算');
      await until(async () => (await board())[i].you[0]?.score === earned, '成绩入榜');
      assert.equal((await board())[i].you[0].floor, 1, '结算保存实际层数');
      await capture('echo-rush-result');
      await wait(3600);
      await clickScreen('game', i);
      await mode('home');
      assert.equal((await state()).best, earned);
      key('Enter');
      await mode('run');
      key('Escape');
      await until(() => read('!mikuCheck.playing()'), '中途退出');
      assert.deepEqual((await board())[i].you.map(row => row.score), [earned], '结算一次，放弃不计分');
    } else {
      if (i === 1) await clickScreen('key', 'Space');
      await mode('running');
      await wait(220);
      await capture(id + '-play');
      await until(() => read('!mikuCheck.playing()'), '自然结束');
      await until(async () => (await board())[i].you.length === 1, '结算写入');
      await capture(id + '-result');
      if (i === 0) assert.ok((await board())[i].you[0].score >= 10);
      await wait(3600);
      assert.equal((await board())[i].you.length, 1);
    }
    console.log(id, '通过');
  }
  await capture('games-narrow');
  await read('mikuCheck.leaveCrt()');
}
