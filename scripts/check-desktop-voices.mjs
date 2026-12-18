import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';

// Run in check-desktop's disposable profile. Drive the actual renderer and IPC,
// without invoking the voice player or changing the random number generator.
export async function checkVoices(window, capture) {
  const page = window.webContents;
  const read = js => page.executeJavaScript(js);
  const history = () => read("JSON.parse(localStorage.getItem('miku-voice-history-v1') || '{}')");
  async function until(check, message) {
    for (let n=0; n<180; n++) {
      if (await check()) return;
      await wait(100);
    }
    throw Error(message + ' ' + JSON.stringify(await history()) + ' ' + await read('JSON.stringify(mikuCheck.scene())'));
  }
  const idle = () => read("!document.body.matches('.opening,.away,[data-intro]') && mikuCheck.scene()?.action === 'seated-idle' && mikuCheck.scene().ready");
  async function reopen() {
    const ready = new Promise(resolve => page.once('did-finish-load', resolve));
    window.reload();
    await ready;
    await read(`window.samples = [];
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function(...args) {
        window.samples.push(this.buffer.duration);
        return start.apply(this,args);
      }; void 0`);
  }
  window.show();
  window.focus();
  await reopen();
  await until(async () => (await history())['daily-again'], '坐姿问候没有发声');
  const welcome = (await history())['daily-again'];
  assert.ok(['05A','05B'].includes(welcome.id));
  assert.ok((await read('window.samples')).some(t => Math.abs(t-(welcome.id==='05A'?1.1675:.99))<.001));
  await capture('voice-welcome');
  await until(idle, '问候未回到闲坐');
  const finished = (await history())['daily-again'];
  assert.ok(finished.end > finished.at);
  await reopen();
  await until(idle, '重复问候未回到闲坐');
  assert.ok((await history())['daily-again'].at > finished.at);
  assert.ok((await read('window.samples')).some(t => Math.abs(t-1.1675)<.001 || Math.abs(t-.99)<.001));
  async function touch() {
    const {x,y} = await read("mikuCheck.head()");
    for (const type of ['mouseMove','mouseDown','mouseUp']) page.sendInputEvent({
      type, x:Math.round(x), y:Math.round(y), button:'left', clickCount:1,
    });
    await until(() => read('mikuCheck.scene().touching'), '轻触没有进入原动作');
  }
  // Exercise the production audio-state listener independently of room visibility.
  page.send('app:audio',{muteAway:true,background:true});
  await until(() => read('mikuCheck.audioGain() === 0'), '应用没有静音');
  await touch();
  await until(async () => (await history())['touch-head'], '静音时没有推进轻触语音');
  const head = (await history())['touch-head'];
  assert.ok((await read('window.samples')).some(t => Math.abs(t-(head.id === '07A' ? .3575 : .7475))<.001));
  assert.ok((await read('window.samples')).some(t => Math.abs(t-.085)<.001), '轻触缺少 Switch 反馈');
  await until(() => read('mikuCheck.musicGain() < .25'), '人声未压低音乐');
  await capture('voice-head');
  await wait(2250);
  assert.ok(await read('Math.abs(mikuCheck.musicGain() - .45) < .001'));
  await touch();
  await wait(2350);
  const secondTouch = (await history())['touch-again'];
  await touch();
  await until(async () => (await history())['touch-again'], '连续第三次没有触发 08');
  if (secondTouch) assert.deepEqual((await history())['touch-again'], secondTouch);
  page.send('app:audio',{muteAway:true,background:false});
  await until(() => read('mikuCheck.audioGain() > .99'), '应用没有解除静音');
  await wait(3900);
  const phase = await read(`(async()=>{
    const {state}=await miku.pomodoro.command('status');
    return (await miku.pomodoro.command('start',{settings:{...state.settings, sound:true}})).state.phase;
  })()`);
  await until(async () => (await history())['focus-start'], '首次专注没有触发语音');
  await capture('voice-focus');
  // Natural chime delivery is independent of an active focus line.
  const before = await read('window.samples.length');
  page.send('pomodoro:chime','rest');
  await until(() => read('window.samples.length > ' + before), '专注语音期间原提示音被拦截');
  await until(() => read("mikuCheck.scene().action === 'typing' && mikuCheck.scene().ready"), '未进入打字');
  await wait(4800);
  await touch();
  await wait(500);
  await until(async () => (await history())['touch-head'].at > head.at, '专注期间轻触应有回应');
  await wait(2500);
  for (const [op,key] of [['pause','focus-pause'],['resume','focus-resume']]) {
    await read("miku.pomodoro.command("+JSON.stringify(op)+",{phaseId:"+JSON.stringify(phase.id)+"})");
    await until(async () => (await history())[key], '未响应 '+op);
    await wait(2900);
    if (op==='pause') {
      page.send('room:visibility',{mode:'background',long:false,awayMs:0});
      await wait(300);
      page.send('room:visibility',{mode:'visible',long:false,awayMs:300});
      await wait(400);
    }
  }
  await read("miku.pomodoro.command('end',{phaseId:"+JSON.stringify(phase.id)+"})");
  await wait(600);
  await until(async () => (await history())['focus-done'], '提前结束应播放 18');
  assert.ok(!(await history())['focus-complete']);
  await until(idle, '计时结束后未回到闲坐');
  // Simulated awayMs does not advance the real Web Audio cooldown.
  await wait(3000);
  const visibility = (mode, awayMs) => page.send('room:visibility', {mode, long:true, awayMs});
  async function returnToRoom() {
    visibility('paused',60_000);
    await until(() => read("document.getElementById('curtain').open"), '未隐藏房间');
    visibility('visible',15*60_000);
    await until(() => read("mikuCheck.scene().action === 'seated-greeting'"), '未执行坐姿归来问候');
    await until(idle, '归来问候未回到闲坐');
  }
  await returnToRoom();
  const returned = (await history())['daily-return'];
  assert.ok(['06A','06B'].includes(returned?.id), '同日重开不能消耗归来问候次数');
  await returnToRoom();
  const again = (await history())['daily-return'];
  assert.ok(again.at > returned.at && again.id !== returned.id);
  await read('window.samples=[];mikuCheck.openCrt()');
  await until(() => read('window.samples.some(t=>Math.abs(t-.132)<.001)'), 'CRT 缺少 Switch 反馈');
  assert.equal(await read('window.samples.filter(t=>Math.abs(t-.132)<.001).length'),1);
  console.log('Voice cues verified', await history());
}
