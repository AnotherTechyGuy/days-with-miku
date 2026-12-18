import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { VoiceDirector, chooseTake, reportVoice } from '../web/director/voices.js';
import { createVoicePack } from '../web/ui/voice-pack.js';

const pack = JSON.parse(readFileSync(new URL('../scene/voice/manifest.json', import.meta.url), 'utf8'));
const events = new Map(pack.events.map((e: {key:string}) => [e.key, e]));
const sec = 1000, min = 60*sec;
const settings={sound:true,rounds:3};
const first={id:'work-1',kind:'work',round:1,paused:false};
const last={...first,id:'work-3',round:3};
const rest={id:'rest-2',kind:'rest',round:2,paused:false};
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

test('room lines require their own activity and are lost if it is interrupted before the cue', () => {
  const invalid = [
    ['recline-and-yawn',145,{ownTime:true},{ownTime:false},{}],
    ['headphone-listen',78,{ownTime:true,musicPlaying:true},{ownTime:true,musicPlaying:false},{}],
    ['fall-asleep',25,{hour:23},{hour:6},{}],
    ['wake-up',205,{},{workers:1},{naturalWake:true}],
    ['handheld-pickup',243,{},{pomodoro:true,focusing:false},{}],
    ['handheld-dock',122,{},{companionRunning:true},{herPlay:true}],
  ] as const;
  for (const [action,frame,initial,interrupted,command] of invalid) {
    let draws=0;
    const r=room(()=>{draws++;return 0;});
    r.step(action,1,0,initial,command);
    assert.equal(draws,2,action);
    r.step(action,frame-1,(frame-2)*1000/30,interrupted);
    r.step(action,frame,(frame-1)*1000/30,initial,command);
    assert.equal(draws,2,action+' rolled twice');
    assert.deepEqual(r.log,[],action);
    assert.deepEqual(r.history,{});
  }
});

test('forced wake, interrupted play, offscreen actions and rest time do not draw a line', () => {
  const r=room(()=>assert.fail('unexpected random draw'));
  r.step('wake-up',205,0);
  r.step('handheld-dock',122,8000);
  r.step('recline-and-yawn',145,16000,{ownTime:false});
  r.step('headphone-listen',78,24000,{ownTime:false,musicPlaying:true});
  r.step('handheld-pickup',1,32000,{pomodoro:true,focusing:false});
  r.d.stop('fall-asleep');
  r.step('fall-asleep',25,40000,{hour:23});
  assert.deepEqual(r.log,[]);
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

test('all 32 situations reach both authored takes through their event and reference frame', () => {
  const triggered = new Set<string>();
  for (const item of pack.events) for (const take of item.takes) {
    const number = item.id;
    // Room life has a chance draw before A/B. Short rest first draws 18 or 19.
    const draws = number >= 11 && number <= 16 ? [.1] : number === 18 ? [.2] : number === 19 ? [.8] : [];
    const {d,log,step,history,offsets} = room(() => draws.shift() ?? (take.variant === 'A' ? .2 : .8));
    const facts = {opening:number!==6, ownTime:number===11 || number===16, musicPlaying:number===16,
      hour:({1:8,2:12,3:18} as Record<number,number>)[number] ?? 23};
    const now = 40_000;
    if (number>=7 && number<=10) {
      if (number===8) d.touch('seated-idle',now-10_000);
      d.touch(item.baseAction,now,number===9);
    } else if (number>=17 && number<=25) {
      const work={id:'work-2',kind:'work',round:2,paused:false};
      if (number===17) d.timer('start',first,settings,now);
      else if (number===23 || number===24) {
        const paused = {...work,paused:true};
        d.timer('pause',paused,settings,number===23 ? now-2000 : now-30_000,work);
        if (number===24) d.timer('resume',work,settings,now,paused);
      } else if (number===25) d.timer('tick',null,settings,now,last);
      else if (number===22) d.timer('tick',last,settings,now,rest);
      else if (number===21) d.timer('tick',work,settings,now,{...rest,id:'rest-1',round:1});
      else d.timer('tick',number===20 ? {...rest,kind:'longRest'} : rest,settings,now,work);
    } else if (number>=26) {
      const {task,worker,notice,ask,state}=assignment();
      if (number===28 || number===29) {
        ask.interaction.kind=number===28?'confirm':'input';
        state.interactions.set('q',ask);
        d.whenDisplayed(ask.interaction,()=>d.work(ask,undefined,state,now));
        d.takeDisplay(ask.interaction)();
      } else if (number===30 || number===31) {
        worker.status=number===30?'returned':'failed';
        if (number===30) worker.files.push('cover.png');
        d.whenDisplayed(notice,()=>d.report(notice,state,now));
        d.takeDisplay(notice)();
      } else {
        if (number===27) worker.source='user';
        if (number===32) Object.assign(worker,{status:'stopped',stopRequested:true});
        d.work({type:'run',task,run:worker},number===32?'running':'queued',state,now);
      }
    }
    const commands = {herPlay:number===15, naturalWake:number===13};
    if (item.sync === 'action' && take.referenceStartFrame > 1) {
      step(item.baseAction,1,now,facts,commands);
      step(item.baseAction,take.referenceStartFrame-1,now+(take.referenceStartFrame-2)*1000/30,facts);
      assert.equal(log.length,0,take.id+' started early');
    }
    const start = item.sync === 'action' ? now+(take.referenceStartFrame-1)*1000/30 : now;
    step(item.baseAction,take.referenceStartFrame,start,facts,commands);
    step(item.baseAction,take.referenceStartFrame+1,start+34,facts);
    assert.equal(log.length,number===8 ? 2 : 1,take.id);
    assert.equal(log.at(-1),take.id,item.key);
    assert.equal(offsets.at(-1),0,take.id);
    assert.equal(history[item.key]?.id,take.id);
    triggered.add(take.id);
  }
  assert.equal(pack.events.length,32);
  assert.equal(triggered.size,64);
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

test('focus entry, pause, resume and completion are distinct even within one phase', () => {
  const r=room(), single={...settings,rounds:1}, paused={...first,paused:true};
  r.d.timer('start',first,single,0);r.step('idle-to-typing',1,0);
  r.d.timer('pause',paused,single,8000,first);
  r.d.timer('pause',paused,single,9000,paused);
  r.step('seated-idle',210,9999);assert.deepEqual(r.log,['17A']);
  r.step('seated-idle',213,10000);
  r.d.timer('resume',first,single,38000,paused);r.step('typing',210,38000);
  r.d.timer('tick',null,single,60000,first);r.step('typing-to-idle',1,60000);
  r.d.timer('tick',null,single,5*min,first);r.step('typing-to-idle',1,5*min);
  assert.deepEqual(r.log,['17A','23A','24A','25A']);
});

test('a phase cannot reroll a short break or replay its cue after the cooldown', () => {
  let calls=0;
  const r=room(()=>{calls++;return 0;});
  assert.ok(r.d.timer('tick',rest,settings,0));
  assert.equal(r.d.timer('tick',{...rest},settings,10),false);
  r.step('typing-to-idle',1,20);
  r.d.timer('tick',rest,settings,3*min);r.step('seated-idle',1,3*min);
  assert.equal(calls,2); // once for the event, once for A/B
  r.d.timer('tick',last,settings,4*min,rest);r.step('idle-to-typing',1,4*min);
  r.d.timer('tick',null,settings,6*min,last);r.step('typing-to-idle',1,6*min);
  assert.deepEqual(r.log,['18A','22A','25A']);
});

test('manual controls, muted phases and non-final transitions never celebrate', () => {
  for (const action of ['skip','end','suspend','detach','settings','sync']) {
    const r=room();
    r.d.timer(action,null,settings,0,last);r.step('typing-to-idle',1,0);
    assert.deepEqual(r.log,[],action);
  }
  for (const previous of [first,rest,{...last,paused:true},undefined]) {
    const r=room();
    r.d.timer('tick',null,settings,0,previous);r.step('typing-to-idle',1,0);
    assert.deepEqual(r.log,[]);
  }
  const r=room();
  r.d.timer('tick',rest,{...settings,sound:false},0);
  r.d.timer('tick',rest,settings,min);r.step('seated-idle',1,min);
  r.d.timer('tick',null,{...settings,sound:false},2*min,last);r.step('typing-to-idle',1,2*min);
  assert.deepEqual(r.log,[]);
});

test('pause and resume ignore short pauses, rest intervals, changed phases and disconnections', () => {
  for (const reason of ['early','short','rest','suspend','disconnect','new phase']) {
    const r=room(), phase=reason==='rest' ? rest : first, paused={...phase,paused:true};
    r.d.timer('pause',paused,settings,0,phase);
    if (reason==='suspend') r.d.timer('suspend',paused,settings,500,paused);
    if (reason==='disconnect') r.d.disconnected();
    const at=reason==='early' ? 1999 : reason==='short' ? 29999 : 30000;
    if (at>=2000) r.step('seated-idle',1,2000);
    r.d.timer('resume',reason==='new phase' ? last : phase,settings,at,paused);
    r.step('typing',1,at);r.step('seated-idle',1,at+1000);
    assert.deepEqual(r.log,['short','new phase'].includes(reason) ? ['23A'] : [],reason);
  }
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

function assignment() {
  const task={id:'t',sessionId:'w',runId:'r',parentSessionId:'main'};
  const worker={id:'r',sessionId:'w',source:'delegation',status:'running',files:[] as string[]};
  const notice={id:'n',source:'notification',status:'returned',reportedRuns:{t:'r'}};
  const ask={type:'interaction',sessionId:'w',runId:'r',interaction:{id:'q',kind:'confirm'}};
  const state={companionId:'main',tasks:new Map([['t',task]]),interactions:new Map(),
    runs:new Map<string,object>([['r',worker],['n',notice]])};
  return {task,worker,notice,ask,state};
}

test('the same visible confirmation is consumed once, even after cooldown or a new rendering', () => {
  const {d,step,log}=room();
  const {ask,state}=assignment();
  state.interactions.set('q',ask);
  d.whenDisplayed(ask.interaction,()=>d.work(ask,undefined,state,0));
  assert.equal(d.takeDisplay({...ask.interaction}),undefined,'a snapshot cannot consume a live prompt');
  step('typing',1,0);
  assert.equal(log.length,0);
  d.takeDisplay(ask.interaction)();
  step('typing',2,100,{focusing:true});
  assert.equal(d.takeDisplay(ask.interaction),undefined);
  d.work(ask,undefined,state,5*min);
  step('typing',3,5*min);
  assert.deepEqual(log,['28A']);
});

test('a reply, disconnection or hidden room invalidates a pending prompt before speech', () => {
  for (const reason of ['answered','disconnected','hidden']) {
    const {d,step,log,player,history}=room();
    const {ask,state}=assignment();
    state.interactions.set('q',ask);
    d.whenDisplayed(ask.interaction,()=>d.work(ask,undefined,state,0));
    if (reason==='hidden') {
      d.stop('typing');
      assert.equal(d.takeDisplay(ask.interaction),undefined);
      continue;
    }
    Object.assign(player,{
      play(){player.active=true;return true;},
      cancelBeforeStart(){player.stop();return true;},
    });
    d.takeDisplay(ask.interaction)();
    step('typing',1,0);
    assert.equal(player.active,true);
    if (reason==='answered') state.interactions.clear();
    else d.disconnected();
    step('typing',4,100);
    assert.equal(player.active,false);
    assert.deepEqual(history,{});
    assert.deepEqual(log,[]);
  }
});

test('reports follow the current worker run and one summary consumes every reported result', () => {
  const {d,step,log}=room();
  const {task,worker,notice,state}=assignment();
  worker.status='returned';worker.files.push('drawing.png');
  state.tasks.set('t2',{...task,id:'t2',runId:'r2',sessionId:'w2'});
  state.runs.set('r2',{...worker,id:'r2',sessionId:'w2',status:'failed',files:[]});
  const batch={...notice,reportedRuns:{t:'r',t2:'r2'}};
  state.runs.set(batch.id,batch);
  d.report(batch,state,0);step('phone-reading',1,0);
  const repeated={...notice,id:'n2'};
  state.runs.set(repeated.id,repeated);
  d.report(repeated,state,5*min);step('phone-reading',1,5*min);
  assert.deepEqual(log,['31A']);
});

test('a worker run may announce one start and one confirmed stop, never a queue cancellation', () => {
  const {d,step,log}=room(), {task,worker,state}=assignment();
  const event={type:'run',task,run:worker};
  d.work(event,'queued',state,0);step('typing',1,0);
  d.work(event,'queued',state,4*min);step('typing',1,4*min);
  Object.assign(worker,{status:'stopped',stopRequested:true});
  d.work(event,'running',state,5*min);step('typing-to-idle',1,5*min);
  d.work(event,'running',state,10*min);step('typing-to-idle',1,10*min);
  assert.deepEqual(log,['26A','32A']);

  const queued=room();
  queued.d.work(event,'queued',state,0);queued.step('typing-to-idle',1,0);
  assert.deepEqual(queued.log,[]);
});

test('the voice pack checks the audio clock when a card is answered between draws', async t => {
  // Use the shipped clip and WAV. Only the audio device, fetch transport and
  // face renderer are simulated. The director and voice player run together.
  t.mock.method(globalThis,'fetch',async (url:URL) => new Response(new Uint8Array(readFileSync(url))));
  for (const audible of [false,true]) {
    const {ask,state}=assignment();
    state.interactions.set('q',ask);
    let sample=()=>0;
    const layer={
      active:false,
      play(clip:{voice:{event:number}},time:()=>number) {
        assert.equal(clip.voice.event,28);
        this.active=true;sample=time;return true;
      },
      stop(){this.active=false;},
    };
    const node={
      at:0,stopped:false,connect(){},disconnect(){},
      start(at:number){this.at=at;},stop(){this.stopped=true;},
    };
    const context={
      currentTime:1,state:'running',createBufferSource:()=>node,
      decodeAudioData:async (bytes:ArrayBuffer)=>{assert.ok(bytes.byteLength>44);return bytes;},
    };
    const player=await createVoicePack({prepareVoiceLayer:()=>layer},{context});
    await player.preload('work-check');
    const history:History={};
    const d=new VoiceDirector(player,{history,random:()=>0});
    d.work(ask,undefined,state,0);
    d.step({now:0,audible:true},{action:'typing',frame:1},{});
    assert.ok(node.at>context.currentTime);
    assert.equal(layer.active,true);
    context.currentTime=node.at+(audible ? .001 : -.001);
    state.interactions.clear();
    d.step({now:100,audible:true},{action:'typing',frame:4},{});
    sample();
    assert.equal(node.stopped,!audible);
    assert.equal(layer.active,audible);
    assert.equal(history['work-check']?.id,audible?'28A':undefined);
    player.stop();
  }
});

test('scheduled work, stale summaries, outstanding tasks and plain explanations stay silent', () => {
  for (const reason of ['schedule','review','stale','waiting','text','focus','replaced']) {
    const {d,step,log}=room();
    const {task,worker,notice,state}=assignment();
    worker.status='returned';
    if (reason!=='text') worker.files.push('demo.html');
    if (reason==='schedule') Object.assign(task,{scheduleId:'scheduled'});
    if (reason==='review') worker.source='review';
    if (reason==='stale') task.runId='new';
    if (reason==='waiting') {
      state.tasks.set('other',{...task,id:'other',runId:'r2',sessionId:'w2'});
      state.runs.set('r2',{status:'queued'});
    }
    d.report(notice,state,0);
    if (reason==='replaced') state.runs.set(notice.id,{...notice});
    step('phone-reading',1,100,{focusing:reason==='focus'});
    step('phone-reading',4,200);
    assert.deepEqual(log,[],reason);
  }
});
