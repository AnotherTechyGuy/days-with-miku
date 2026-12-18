import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { VoiceDirector, chooseTake, reportVoice } from '../web/director/voices.js';

const pack = JSON.parse(readFileSync(new URL('../scene/voice/manifest.json', import.meta.url), 'utf8'));
const events = new Map(pack.events.map((e: {key:string}) => [e.key, e]));
const sec = 1000, min = 60*sec;
type History = Record<string, {at:number, streak:number, id:string}>;
function room(random = () => 0, history:History = {}) {
  const log:string[] = [], offsets:number[] = [];
  const player = {
    events, active:false, ready:true,
    play(id:string, late:number, heard:()=>void) {
      if (!this.ready) return false;
      log.push(id); offsets.push(late); heard(); return true;
    },
    stop(){ this.active = false; },
  };
  const d = new VoiceDirector(player, {random, history});
  function step(action:string, frame:number, now:number, extra = {}, commands = {}) {
    d.step({now, hour:12, audible:true, ...extra}, {action,frame}, commands);
  }
  return {d, log, player, history, step, offsets};
}

test('a long sequence never triples a variant, even across restarts, skipped attempts or a broken RNG', () => {
  for (const pick of [0, .1, .3, .9]) {
    let history:History = {};
    const log:string[] = [];
    for (let n=0;n<40;n++) {
      const r = room(() => pick, history);
      r.step('seated-greeting', 35, n*31*min);
      assert.equal(r.log.length, 1);
      log.push(...r.log);
      const persisted = JSON.stringify(history);
      r.step('seated-idle', 405, n*31*min+500);
      r.step('seated-greeting', 35, n*31*min+1000);
      assert.equal(JSON.stringify(history), persisted);
      history = JSON.parse(persisted);
    }
    assert.ok(log.includes('05A') && log.includes('05B'));
    for (let i=2;i<log.length;i++) assert.ok(log[i-2]!==log[i] || log[i-1]!==log[i]);
  }
});

test('global gap, per-event recovery, independent variants and shared life cooldown', () => {
  const h = { 'work-accept':{id:'26A',streak:1,at:0} };
  const accept = events.get('work-accept');
  const never = () => assert.fail('should not draw');
  assert.equal(chooseTake(accept,h,59*sec,never),undefined);
  assert.equal(chooseTake(events.get('work-success'),h,5*sec,never),undefined);
  assert.equal(chooseTake(accept,h,2*min,()=>.51),undefined);
  assert.equal(chooseTake(accept,h,2*min,()=>.49).id,'26B');
  assert.equal(chooseTake(accept,h,3*min,()=>.01).id,'26A');
  assert.equal(chooseTake(events.get('life-play'),{'life-music':h['work-accept']},14*min,never),undefined);
});

test('sample once per action entry, respect the selected cue and discard missed or interrupted cues', () => {
  let calls=0;
  const r=room(()=>{calls++;return .97});
  for(let frame=1;frame<=300;frame+=3)r.step('startup-greeting',frame,(frame-1)*1000/30);
  assert.deepEqual(r.log,['02B']); assert.equal(calls,1);
  assert.deepEqual(r.offsets,[1]);
  for(let frame=1;frame<=260;frame++)r.step('handheld-pickup',frame,60_000+frame*33);
  assert.equal(calls,2);
  const s=room();
  s.step('seated-greeting',2,0);
  s.step('seated-idle',300,70);
  s.step('seated-greeting',110,200);
  s.step('seated-idle',320,500);
  s.step('startup-greeting',235,1000,{introduction:true});
  assert.deepEqual(s.log,[]);
  s.player.ready=false;
  s.step('seated-greeting',33,2000);
  s.player.ready=true;
  s.step('seated-greeting',34,2100);
  assert.deepEqual(s.history,{});
  s.step('seated-idle',300,2400);
  s.step('seated-greeting',33,2500,{}, {greet:true});
  assert.deepEqual(s.log,['06A']);
});

test('daily slots, foreground, quiet activity and per-game touch restrictions', () => {
  for (const [hour,id] of [[4,'04A'],[5,'01A'],[11,'02A'],[17,'03A'],[23,'04A']] as const) {
    const r=room(); r.step('startup-greeting',230,0,{hour});assert.deepEqual(r.log,[id]);
  }
  const r=room();
  r.step('handheld-pickup',1,0,{audible:false});
  r.step('handheld-pickup',243,8000);
  r.step('headphone-listen',78,9000,{musicPlaying:false});
  r.step('recline-and-yawn',145,13000,{pomodoro:true});
  r.step('handheld-dock',122,18000);
  r.step('fall-asleep',26,20000,{hour:12});
  assert.deepEqual(r.log,[]);
  r.step('handheld-play',5,24000);
  r.d.touch('handheld-play',25000); r.d.touch('handheld-play',150000);
  r.step('handheld-dock',123,180000,{}, {herPlay:true});
  r.step('wake-up',217,181000);
  assert.deepEqual(r.log,['10A','15A']);
});

test('the second deliberate touch gets a different event; click bursts never queue sounds', () => {
  const r=room();
  for(const ms of [0,8000,16000,23000])r.d.touch('seated-idle',ms);
  r.d.touch('seated-idle',34000,true);
  assert.deepEqual(r.log,['07A','08A','09A']);
  r.player.active=true;
  assert.equal(r.d.offer('work-accept',60000),false);
  r.player.active=false;
  r.step('typing',310,61000);
  assert.equal(r.log.length,3);
});

test('a resumed curtain is a return, not a relaunch; a skipped intro has no cooldown', () => {
  const restored=room();
  restored.step('seated-greeting',31,0,{opening:false});
  assert.deepEqual(restored.log,['06A']);
  const first=room();
  first.d.remember('daily-intro','startup',0);
  first.step('seated-greeting',32,min,{opening:true});
  assert.deepEqual(first.log,[]);
  const reopened=room();
  reopened.step('seated-greeting',32,min,{opening:true});
  assert.deepEqual(reopened.log,['05A']);
});

test('every shipped situation has a reachable event, including live work, timer and touch edges', () => {
  const triggered = new Set<string>();
  for (const item of pack.events) {
    const number = item.id;
    const {d,log,step}=room(number===19 ? ()=>.8 : ()=>0);
    const facts = {opening:number!==6, musicPlaying:true, hour:({1:8,2:12,3:18} as Record<number,number>)[number] ?? 23};
    if (number>=7 && number<=10) {
      if (number===8) d.touch('seated-idle',0);
      d.touch(item.baseAction,10_000,number===9);
    } else if (number>=17 && number<=25) {
      const settings={sound:true,rounds:3};
      const work={id:'round',kind:'work',round:number===22?3:2};
      if (number===17) d.timer('start',{...work,round:1},settings,40000);
      else if (number===23 || number===24) {
        d.timer('pause',{...work,paused:true},settings,1000);
        if (number===24) d.timer('resume',work,settings,40000);
      } else d.timer('tick',number===25?null:number===20?{kind:'longRest'}:number<=19?{kind:'rest'}:work,settings,40000);
    } else if (number>=26) {
      const task={sessionId:'s',runId:'r'};
      const run={id:'r',source:number===26?'delegation':'user',stopRequested:number===32,files:['x'],
        status:number===32?'stopped':number===31?'failed':number===30?'returned':'running'};
      const state={tasks:new Map([['task',task]]), runs:new Map([['r',run]]), interactions:new Map()};
      if (number===28 || number===29) {
        state.interactions.set('q',true);
        d.work({type:'interaction',sessionId:'s',interaction:{id:'q',kind:number===28?'confirm':'input'}},undefined,state,40000);
      } else if (number===30 || number===31) {
        d.offer(reportVoice({source:'notification',reportedRuns:{task:'r'}},state),40000);
      } else d.work({type:'run',task,run},number===32?'running':'queued',state,40000);
    }
    step(item.baseAction,item.takes[0].referenceStartFrame,40000,facts,{herPlay:true});
    assert.ok(item.takes.some((t:{id:string})=>t.id===log.at(-1)),item.key);
    triggered.add(item.key);
  }
  assert.equal(triggered.size,32);
});

test('only the highest eligible cue survives, regardless of arrival order', () => {
  const keys = ['life-yawn','work-accept','touch-head','focus-rest','focus-long','focus-complete','work-check'];
  for (const order of [keys, [...keys].reverse()]) {
    const r = room();
    for (const key of order) r.d.offer(key,0);
    assert.equal(r.d.blocksChime(0),true);
    assert.equal(r.d.touch('seated-idle',0),false);
    r.d.step({now:100,audible:true},{action:'typing',frame:10,touching:true},{});
    r.step('seated-idle',1,9000);
    assert.deepEqual(r.log,['28A']);
  }
  const r = room();
  r.d.offer('focus-rest',0);
  r.d.offer('focus-long',0);
  r.d.offer('focus-done',0);
  r.d.offer('work-stuck',0,()=>false);
  r.step('seated-idle',1,0);
  assert.deepEqual(r.log,['20A']);
});

test('a higher priority cue may replace silent pre-roll only, without recording the discarded take', () => {
  for (const pending of [true,false]) {
    const {d, player, history} = room();
    Object.assign(player, {
      play() { player.active = true; return true; },
      cancelBeforeStart() { if (pending) player.stop(); return pending; },
    });
    assert.ok(d.touch('seated-idle',0));
    assert.equal(d.offer('work-failed',10),pending);
    assert.equal(player.active,!pending);
    assert.deepEqual(history,{});
  }
});

test('timer edges select one cue, skip and sleep do not celebrate, pause waits and resume requires 30 seconds', () => {
  const settings={sound:true,rounds:3};
  const r=room(), work={id:'x',kind:'work',round:1};
  r.d.timer('start',work,settings,0);r.step('idle-to-typing',1,0);
  r.d.timer('pause',{...work,paused:true},settings,8000);
  r.step('seated-idle',210,9999);assert.deepEqual(r.log,['17A']);
  r.step('seated-idle',213,10000);
  r.d.timer('resume',work,settings,38000);r.step('typing',210,38000);
  r.d.timer('skip',null,settings,48000);r.step('typing-to-idle',1,48000);
  r.d.timer('tick',null,settings,60000);r.step('typing-to-idle',1,60000);
  r.d.timer('tick',{kind:'rest'},settings,70000);r.step('seated-idle',120,70000);
  r.d.timer('tick',{...work,round:3},settings,80000);r.step('idle-to-typing',1,80000);
  r.d.timer('tick',null,{...settings,sound:false},200000);r.step('typing-to-idle',1,200000);
  assert.deepEqual(r.log,['17A','23A','24A','25A','18A','22A']);
});

test('start only a running user task, never replay a stale interaction or an obsolete result', () => {
  const r=room();
  const task={id:'t',runId:'r',sessionId:'w'};
  const run={id:'r',source:'delegation',status:'queued',files:[] as string[]};
  const state={tasks:new Map([['t',task]]),runs:new Map([['r',run]]),interactions:new Map()};
  const change={type:'run',task,run};
  r.d.work(change,undefined,state,0);r.step('typing',2,0);
  run.status='running';r.d.work(change,'queued',state,100);
  r.step('phone-reading',2,200);r.step('phone-putdown',1,900);
  r.d.work(change,'running',state,200000);r.step('typing',10,200000);
  const ask={type:'interaction',sessionId:'w',interaction:{id:'question',kind:'input'}};
  r.d.work(ask,undefined,state,210000);r.step('typing',215,210000);
  state.interactions.set('question',true);
  r.d.work(ask,undefined,state,230000);r.step('typing',221,230000);
  assert.deepEqual(r.log,['26A','29A']);
  const notice={source:'notification',reportedRuns:{t:'r'}};
  state.interactions.clear();run.status='returned';
  assert.equal(reportVoice(notice,state),undefined);
  run.files.push('report.md');assert.equal(reportVoice(notice,state),'work-success');
  run.status='failed';assert.equal(reportVoice(notice,state),'work-failed');
  task.runId='new';assert.equal(reportVoice(notice,state),undefined);
});
