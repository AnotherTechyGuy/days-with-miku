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
  await reopen();
  await until(idle, '重复问候未回到闲坐');
  assert.deepEqual((await history())['daily-again'],welcome);
  assert.ok(!(await read('window.samples')).some(t => Math.abs(t-1.1675)<.001 || Math.abs(t-.99)<.001));
  const {x,y} = await read('mikuCheck.head()');
  for (const type of ['mouseMove','mouseDown','mouseUp']) page.sendInputEvent({
    type, x:Math.round(x), y:Math.round(y), button:'left', clickCount:1,
  });
  await until(async () => (await history())['touch-head'], '摸头没有触发对应反馈');
  await capture('voice-head');
  await wait(6500);
  const phase = await read(`(async()=>{
    const {state}=await miku.pomodoro.command('status');
    return (await miku.pomodoro.command('start',{settings:{...state.settings, sound:true}})).state.phase;
  })()`);
  await until(async () => (await history())['focus-start'], '首次专注没有触发语音');
  await capture('voice-focus');
  await read("miku.pomodoro.command('end',{phaseId:"+JSON.stringify(phase.id)+"})");
  await wait(600);
  assert.ok(!(await history())['focus-complete']);
  console.log('Voice cues verified', await history());
}
