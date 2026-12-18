import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { VoiceDirector, chooseTake } from '../web/director/voices.js';
import { Director, roomDay } from '../web/director/director.js';
import { createVoicePack } from '../web/ui/voice-pack.js';

type Entry = {key:string, id:number, sync:string, baseAction:string, takes:{id:string,referenceStartFrame:number}[]};
type History = Record<string,{at:number,id:string,streak:number,end:number}>;
const pack = JSON.parse(readFileSync(new URL('../scene/voice/manifest.json', import.meta.url), 'utf8'));
const events = new Map<string,Entry>(pack.events.map((e:Entry) => [e.key,e]));
const day = 86_400_000;
function room(random = () => 0, history:History = {}) {
  const log:string[] = [], offsets:number[] = [];
  const player = {
    events, active:false, ready:true, duration:0,
    play(id:string, late:number, start:(ms:number)=>void) {
      if (!this.ready) return false;
      log.push(id); offsets.push(late); start(this.duration); return true;
    },
    stop(){ this.active = false; },
  };
  const d = new VoiceDirector(player, {random,history});
  function step(action:string, frame:number, now:number, extra = {}, commands = {}) {
    d.step({now, hour:12, visible:true, opening:true, ...extra}, {action,frame}, commands);
  }
  return {d, log, player, history, step, offsets};
}
const work = (round:number, paused=false) => ({id:'w'+round, kind:'work', round, paused});
const rest = (round:number, long=false) => ({id:'r'+round, kind:long?'longRest':'rest', round, paused:false});
function timer(d:VoiceDirector, action:string, phase:ReturnType<typeof work>|undefined, now:number,
  {group=1, rounds=4, sound=true, visible=true, transitioned=action==='tick'}={}) {
  d.timer({state:{phase,settings:{sound,rounds},group:phase?{startedAt:group}:undefined},action,transitioned},now,visible);
}
function batch(d:VoiceDirector) {
  const state = {runs:new Map(), tasks:new Map(), sessions:new Map(), interactions:new Map(), companionId:'main'};
  function worker(id:string,status:string,now:number,source='delegation',extra={},eligible=true) {
    const task = {id, sessionId:'s'+id, runId:id,parentSessionId:'main'};
    const run = {id,status,source,sessionId:task.sessionId,...extra};
    const previous=state.runs.get(id)?.status;
    state.tasks.set(id,task); state.runs.set(id,run);
    d.work({task,run},previous,state,now,eligible);
  }
  function report(ids:string[],now:number,eligible=true) {
    const run={id:'note'+now, source:'notification',status:'returned',reportedRuns:Object.fromEntries(ids.map(id=>[id,id]))};
    state.runs.set(run.id,run);
    d.work({run},'running',state,now,eligible);
  }
  return {state, worker, report};
}

for (const event of events.values()) for (const [variant,take] of event.takes.entries()) {
  test(take.id+' '+event.key+' starts once from its action or live event',()=>{
    const draws = event.id===18?[0,0]:event.id===19?[0,.8]:event.id===21?[0]:[];
    const r=room(()=>draws.shift() ?? (variant ? .9 : 0));
    const {step,d,log} = r, now=90_000;
    const id=event.id;
    const facts={hour:[0,5,11,17,23][id] ?? 12,opening:id!==6,musicPlaying:true};
    const out={naturalWake:id===13, herPlay:id===15};
    if (id===7 || id===8 || id===10) {
      if (id===8) { d.touch('seated-idle',now-8000); d.touch('seated-idle',now-4000); }
      d.touch(event.baseAction,now);
    }
    if (id===17) timer(d,'start',work(1),now);
    if ([18,19,20,25].includes(id)) {
      timer(d,'sync',work(id===25?4:1),0);
      timer(d,'tick',id===25?undefined:rest(1,id===20),now);
    }
    if (id===21 || id===22) {
      timer(d,'sync',rest(id===21?1:3),0);
      timer(d,'tick',work(id===21?2:4),now);
    }
    if (id===23 || id===24) {
      timer(d,'sync',work(1),0);
      timer(d,'pause',work(1,true),now-(id===23?2000:30_000));
      if (id===24) timer(d,'resume',work(1),now);
    }
    if ([26,27,30].includes(id)) {
      const b=batch(d);
      b.worker('one','running',id===30?0:now,id===27?'resume':'delegation');
      if (id===30) {
        step('typing',50,0);
        b.worker('one','returned',now-100,'delegation',{files:['out.txt']});
        b.report(['one'],now);
      }
    }
    if (take.referenceStartFrame>1 && event.sync==='action') {
      step(event.baseAction,1,now,facts,out);
      assert.equal(log.length,0);
    }
    step(event.baseAction,take.referenceStartFrame,now,facts,out);
    step(event.baseAction,take.referenceStartFrame+1,now+34,facts,out);
    assert.deepEqual(log,id===8?[(variant?'07B':'07A'),take.id]:id===30?[(variant?'26B':'26A'),take.id]:[take.id]);
    assert.equal(r.history[event.key]?.id,take.id);
    assert.equal(r.offsets.at(-1),0);
  });
}

test('exact scenario IDs and non-repeating takes survive reloads',()=>{
  assert.deepEqual([...events.values()].map(e=>e.id),[1,2,3,4,5,6,7,8,10,11,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,29,30]);
  const e=events.get('daily-morning');
  const h={'daily-morning':{id:'01A',streak:1}};
  assert.equal(chooseTake(e,h,()=>.249).id,'01A');
  assert.equal(chooseTake(e,h,()=>.25).id,'01B');
  for (const pick of [0,.1,.3,.9]) {
    let history:History={};
    const log:string[]=[];
    for(let n=0;n<30;n++){
      const r=room(()=>pick,history);
      r.step('seated-greeting',35,n*day);
      assert.equal(r.log.length,1);
      log.push(r.log[0]!); history=structuredClone(r.history);
    }
    for(let i=2;i<log.length;i++) assert.ok(log[i]!==log[i-1] || log[i-1]!==log[i-2]);
  }
});

test('05:00 day, first introduction, independent seated return and relaunch limits',()=>{
  const t=new Date(2026,11,31,23).getTime();
  const boundary=new Date(2027,0,1,5).getTime();
  assert.equal(roomDay(t),roomDay(boundary-1));
  assert.notEqual(roomDay(t),roomDay(boundary));
  const r=room();
  r.step('startup-greeting',230,t,{introduction:true});
  r.step('seated-greeting',32,t+5000,{hour:14});
  const again=room(()=>0,structuredClone(r.history));
  again.step('seated-greeting',32,t+30_000);
  again.step('seated-idle',1,t+31_000);
  again.step('seated-greeting',32,t+40_000,{opening:false});
  again.step('seated-idle',1,boundary-5);
  again.step('seated-greeting',32,boundary-1);
  again.step('seated-idle',1,boundary);
  again.step('seated-greeting',32,boundary+1000);
  assert.deepEqual(r.log,['05A']); assert.deepEqual(again.log,['06A','05A']);
});

test('touch timing uses only accepted clicks and never blocks the original motion',()=>{
  const r=room();
  const d=new Director({onTouch:(action,now)=>r.d.touch(action,now)});
  const stage={state:()=>({action:'typing',ready:true,camera:{arrived:true,target:'main'}}),touch:()=>true};
  for(const t of [0,4500,9000,11500,19499]) assert.ok(d.touch(stage,t));
  assert.equal(d.touch(stage,20_000),false);
  assert.deepEqual(r.log,['07A','08A']);
  for(const t of [27499,32000,34500,37000]) assert.ok(d.touch(stage,t));
  assert.deepEqual(r.log,['07A','08A','07A','08A']);
});

test('end-based gap includes lead and duration, 10 is independent, no waiting or preemption',()=>{
  const r=room();
  r.player.duration=1100;
  r.d.touch('handheld-play',0);
  r.d.touch('handheld-play',3099);
  r.d.touch('handheld-play',3100);
  assert.deepEqual(r.log,['10A','10A']);
  assert.equal(r.d.offer('work-accept',7199),false);
  r.player.active=true;
  timer(r.d,'start',work(1),7200);
  r.player.active=false;
  r.step('typing',1,15_000);
  assert.equal(r.log.length,2);
  assert.ok(r.d.offer('work-accept',16_000));
  assert.equal(r.d.offer('focus-start',16_000),false);
  r.step('typing',1,16_000);
  assert.equal(r.log.at(-1),'26A');
});

test('each typing gesture has one first, a mandatory miss, then a single 25% draw',()=>{
  const r=room(()=>.25);
  let t=0;
  for(const [name,f] of [['chin-rest',55],['headphone-listen',78],['recline-and-yawn',145]] as const) {
    for(let i=0;i<3;i++) {
      r.step('typing',1,t++);
      r.step(name,f,t++,{musicPlaying:true});
      r.step(name,f+1,t++,{musicPlaying:true});
      t+=12_000;
    }
  }
  assert.deepEqual(r.log,['29A','16A','11A']);
  r.step('seated-idle',5,t++);
  r.step('typing',1,t++);
  r.step('chin-rest',55,t++);
  assert.equal(r.log.length,4);
  const yes=room(()=>.249);
  for(let i=0;i<5;i++){yes.step('typing',1,t++);yes.step('chin-rest',55,t++);t+=5000;}
  assert.deepEqual(yes.log,['29A','29A','29B']);
});

test('independent handheld daily skips persist, natural dock only, next day resets',()=>{
  const t=new Date(2026,11,18,8).getTime();
  let r=room(()=>.4);
  for(const i of [0,1,2,3]){
    const at=t+(i===3?day:i*60_000);
    r=room(()=>.4,structuredClone(r.history));
    // 14B starts one frame later than 14A. Cross both reference frames.
    r.step('handheld-pickup',243,at);
    r.step('handheld-pickup',244,at+34);
    r.step('handheld-dock',122,at+12_000,{}, {herPlay:i>0});
    assert.deepEqual(r.log.map(x=>x.slice(0,2)),[['14'],['15'],[],['14','15']][i]);
  }
});

test('interruptions, missing media, offscreen or missed action frames never replay',()=>{
  const r=room();
  r.step('wake-up',205,0);
  r.step('handheld-pickup',1,1000);
  r.step('seated-idle',1,2000);
  r.step('handheld-pickup',250,8000);
  r.step('chin-rest',55,9000,{visible:false});
  r.step('chin-rest',56,9100);
  r.step('headphone-listen',1,10000,{musicPlaying:true});
  r.step('headphone-listen',50,11000);
  r.step('headphone-listen',78,12000,{musicPlaying:true});
  r.player.ready=false;r.step('seated-greeting',32,15000);
  r.player.ready=true;r.step('seated-greeting',33,15100);
  assert.deepEqual(r.history,{});
  r.step('typing',1,16000);
  r.step('chin-rest',58,18000);
  assert.deepEqual(r.offsets,[3]);
});

test('working focus blocks all other families, even an already armed action',()=>{
  const r=room();
  const b=batch(r.d);
  r.step('handheld-pickup',1,0);
  timer(r.d,'start',work(1),200,{sound:false});
  r.step('handheld-pickup',243,8000,{focusing:true});
  r.step('chin-rest',55,16000,{focusing:true});
  r.step('seated-greeting',32,26000,{focusing:true});
  b.worker('a','running',30000);
  r.step('typing',100,30000,{focusing:true});
  r.step('typing',110,45000);
  assert.deepEqual(r.log,[]);
});

test('short break draws once, 21 never speaks in successive rounds and skips at 30%',()=>{
  const r=room(()=>0);
  const {d,step}=r;
  timer(d,'sync',work(1),0);
  for(let i=1;i<4;i++){
    timer(d,'tick',rest(i),i*30000);
    step('typing-to-idle',1,i*30000);
    timer(d,'tick',rest(i),i*30000+5000);
    step('seated-idle',8,i*30000+5000);
    timer(d,'tick',work(i+1),i*30000+15000);
    step('idle-to-typing',1,i*30000+15000);
  }
  assert.deepEqual(r.log,['18A','21A','18A','18B','22A']);
  const miss=room(()=>.70);
  timer(miss.d,'sync',work(1),0);
  timer(miss.d,'tick',rest(1),1000);
  miss.step('seated-idle',1,1000);
  timer(miss.d,'tick',work(2),10000);
  miss.step('typing',1,10000);
  assert.deepEqual(miss.log,[]);
});

test('manual pause and resume count separately per group, repeated pauses and restarts',()=>{
  const r=room();
  timer(r.d,'sync',work(1),0);
  function pause(round:number,t:number,duration:number,group=1) {
    timer(r.d,'pause',work(round,true),t,{group});
    r.step('seated-idle',1,t+1999);
    r.step('seated-idle',1,t+2000);
    timer(r.d,'resume',work(round),t+duration,{group});
    r.step('typing',1,t+duration);
  }
  pause(1,100,29999);
  assert.deepEqual(r.log,['23A']);
  timer(r.d,'sync',work(2),31000);
  pause(2,32000,30000);
  pause(2,70000,40000);
  assert.deepEqual(r.log,['23A','24A']);
  timer(r.d,'sync',work(1),130000,{group:2});
  pause(1,131000,31000,2);
  assert.deepEqual(r.log,['23A','24A','23A','24A']);
});

test('suspend, skip, hidden, disconnect and end do not produce stale timer cues',()=>{
  const r=room();
  timer(r.d,'start',work(1),0,{visible:false});
  timer(r.d,'suspend',work(1,true),500);
  r.step('seated-idle',1,6000);
  timer(r.d,'resume',work(1),40000);
  r.step('typing',1,41000);
  timer(r.d,'pause',work(1,true),43000);
  r.d.disconnected();
  r.step('seated-idle',1,50000);
  timer(r.d,'skip',rest(1),60000,{transitioned:true});
  r.step('seated-idle',1,60000);
  timer(r.d,'sync',work(4),65000);
  timer(r.d,'end',undefined,90000);
  r.step('typing-to-idle',1,90000);
  assert.deepEqual(r.log,[]);
});

test('parallel and queued tasks speak only once per batch, start and result intervals are independent',()=>{
  const r=room(), b=batch(r.d);
  b.worker('one','queued',0);
  b.worker('two','queued',0);
  r.step('typing',1,0);
  b.worker('one','running',1000);
  r.step('typing',1,1000);
  b.worker('two','running',5000);
  r.step('typing',1,5000);
  b.worker('one','returned',9000,'delegation',{writtenFiles:['a']});
  b.report(['one'],11000);
  r.step('typing',1,11000);
  assert.deepEqual(r.log,['26A']);
  b.worker('two','returned',12000,'delegation',{changedFiles:true});
  b.report(['one'],13000); // an early partial report arriving after the final worker
  r.step('phone-reading',1,13000);
  assert.deepEqual(r.log,['26A']);
  b.report(['two'],15000);
  r.step('phone-reading',1,15000);
  assert.deepEqual(r.log,['26A','30A']);
  for(const t of [300999, 310000]) {
    const id=String(t);
    b.worker(id,'running',t,'resume');
    r.step('typing',1,t);
    b.worker(id,'returned',t+1000,'resume',{files:['b']});
    b.report([id],t+4000);
    r.step('phone-reading',1,t+4000);
  }
  b.report(['two'],900000);
  r.step('phone-reading',1,900000);
  assert.deepEqual(r.log,['26A','30A','27A']);
});

test('a delegation can begin while she is still reading the user message',()=>{
  const r=room(), b=batch(r.d);
  b.worker('one','running',1000);
  r.step('phone-reading',100,1000);
  r.step('phone-putdown',1,6000);
  r.step('typing',1,9000);
  assert.deepEqual(r.log,['26A']);
});

test('scheduled workers, failure, cancellation and reports without deliverables stay quiet',()=>{
  const r=room(),b=batch(r.d);
  b.state.sessions.set('sauto',{scheduledWorker:true});
  b.worker('auto','running',0);r.step('typing',1,0);
  let t=5000;
  for(const outcome of ['returned','failed','stopped']){
    b.worker(outcome,'running',t,'delegation',{},false);
    b.worker(outcome,outcome,t+1000);
    b.report([outcome],t+8000);r.step('phone-reading',1,t+8000);
    t+=15000;
  }
  b.worker('new','running',t); b.worker('new','stopped',t+1);
  r.step('typing',5,t+50);
  assert.deepEqual(r.log,[]);
});

test('the audio clock controls lead-in cancellation and actual end even with zero output gain',async t=>{
  t.mock.method(globalThis,'fetch',async (url:URL)=>new Response(new Uint8Array(readFileSync(url))));
  let sample=()=>0;
  const layer={active:false,play(_:unknown,time:()=>number){this.active=true;sample=time;return true;},stop(){this.active=false;}};
  const node={at:0,stopped:false,connect(){},disconnect(){},start(at:number){this.at=at;},stop(){this.stopped=true;}};
  const context={currentTime:1,state:'running',createBufferSource:()=>node,decodeAudioData:async(bytes:ArrayBuffer)=>({duration:(bytes.byteLength-44)/96000})};
  const player=await createVoicePack({prepareVoiceLayer:()=>layer},{context,gain:{value:0}});
  await player.preload('touch-head');
  const history:History={};
  const d=new VoiceDirector(player,{history,random:()=>0});
  assert.ok(d.touch('typing',0));
  assert.equal(d.offer('focus-start',1),false);
  assert.ok(node.at>context.currentTime);
  d.step({now:20,focusing:true,visible:true},{action:'typing',frame:1},{});
  assert.equal(node.stopped,true);
  assert.deepEqual(history,{});
  node.stopped=false;
  const now=Date.now();
  assert.ok(d.touch('typing',now));
  context.currentTime=node.at+.01;sample();
  assert.ok(history['touch-head']!.end>now+350);
  assert.equal(player.cancelBeforeStart(),false);
  assert.equal(layer.active,true);
  player.stop();
  assert.equal(layer.active,false);
  assert.ok(history['touch-head']!.end<=Date.now());
});
