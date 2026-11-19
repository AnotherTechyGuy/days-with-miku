import assert from 'node:assert/strict';
import test from 'node:test';
import type { ServerResponse } from 'node:http';
import { PersonalNotes, handoffPrompt } from '../src/companion/index.js';
import { PiFactory, type ExecutionFactory } from '../src/harness/index.js';
import { WorkService } from '../src/work/index.js';
import { answer, fixture } from './model-fixture.js';
import { temporary, until } from './helpers.js';

test('personal pages preserve complete notes, skip duplicate appends and discard stale revisions', () => {
  const tmp = temporary();
  try {
    const notes = new PersonalNotes(tmp.root), now = new Date(2026,10,19), old = notes.snapshot(now);
    const note = '一把黄伞。\n\n现在想想，我想再等一下。';
    assert.ok(notes.commit(old,{ note, self:'我想试两个结尾。' }));
    assert.ok(!notes.commit(old,{self:'过时了'}));
    assert.ok(notes.commit(notes.snapshot(now),{note}));
    assert.deepEqual(notes.browse('伞'),[{month:'2026-11',text:note}]);
    notes.commit(notes.snapshot(new Date(2026,11,1)),{ note:'另一种声音。' });
    assert.equal(notes.browse()[0]?.month,'2026-12');
    assert.throws(()=>notes.browse('', '../'), /月份/);
    notes.revise('2026-11',note,'');
    assert.equal(notes.browse('伞').length,0);
    assert.equal(notes.self(),'我想试两个结尾。');
  } finally { tmp.cleanup(); }
});

test('idle review counts ten user exchanges, yields to new input and persists even an empty review', async () => {
  const tmp = temporary();
  let now = Date.now(), calls = 0, release: ((s:string)=>void) | undefined;
  const factory:ExecutionFactory = { close(){}, readHistory:async()=>'', open:async opts=>({
    ref:opts.id, run:async()=>({text:'我听着。'}), steer:async()=>false, abort:async()=>{},dispose(){},
    reflect:async()=>{ calls++; return new Promise(resolve=>{ release=resolve; }); },
    cancelMaintenance:()=>release?.('{"self":"旧草稿"}'), tidy:async()=>false,
  }) };
  const options = {dataDir:tmp.root,companionPrompt:'test',personalMemory:true,now:()=>now,factory};
  let work = new WorkService(options);
  const say = async () => { await work.send(work.companionId,'聊两句'); await work.wait(work.companionId); };
  const tick = () => { now+=61000; work.backgroundTick(); };
  try {
    for(let i=0;i<9;i++) await say();
    tick(); assert.equal(calls,0);
    await say(); tick(); await until(()=>calls===1);
    await say(); assert.equal(work.memory.notes.self(),'');
    tick(); await until(()=>calls===2);
    release!('{}'); await until(()=>!!work.getSession(work.companionId).memoryProgress?.through);
    await work.close(); work=new WorkService(options);
    tick(); assert.equal(calls,2);
    assert.equal(work.memory.notes.self(),'');
  } finally { await work.close(); tmp.cleanup(); }
});

test('Pi serves the latest self only to the companion, commits one idle summary and protects an incoming turn', async () => {
  let held:ServerResponse|undefined, hold=false;
  const f=await fixture({},(input,response)=>{
    if(JSON.stringify(input.messages).includes(handoffPrompt.slice(0,15))) {
      if(hold) { held=response; return; }
      if(JSON.stringify(input.messages).includes('explicitOmission')) return answer(response,'{"summary":"等耳机试听结果。"}');
      return answer(response,'等用户试听蓝牙。');
    }
    answer(response,'收到。',35000);
  });
  const factory=new PiFactory(f.config);
  try {
    const options={id:'main',cwd:f.cwd,onEvent:()=>{},personalContext:'SELF_MARKER_ONE'};
    const main=await factory.open(options);
    for(const msg of ['OLD_DONE','second','third','fourth']) await main.run(msg);
    assert.match(JSON.stringify(f.requests.at(-1)?.messages),/SELF_MARKER_ONE/);
    assert.ok(await main.tidy!(handoffPrompt));
    const next=await factory.open({...options,ref:main.ref,personalContext:'SELF_MARKER_TWO'});
    await next.run('第五轮');
    const actual=JSON.stringify(f.requests.at(-1)?.messages);
    assert.match(actual,/等用户试听蓝牙/); assert.match(actual,/second/);
    assert.doesNotMatch(actual,/OLD_DONE|SELF_MARKER_ONE/);
    assert.equal(actual.match(/SELF_MARKER_TWO/g)?.length,1);
    assert.match(await factory.readHistory(main.ref),/OLD_DONE/);
    assert.doesNotMatch(await factory.readHistory(main.ref),/SELF_MARKER/);
    hold=true;
    const pending=next.tidy!(handoffPrompt); const rejected=assert.rejects(pending);
    await until(()=>!!held);
    await next.run('已经试听通过');
    await rejected;
    const simple=await factory.open({id:'worker',cwd:f.cwd,onEvent:()=>{}});
    await simple.run('new work');
    assert.doesNotMatch(JSON.stringify(f.requests.at(-1)?.messages),/SELF_MARKER|试听/);
    assert.equal((await factory.readEntries(main.ref)).filter(e=>e.role==='compaction').length,1);
    hold=false;
    assert.ok(await next.tidy!(handoffPrompt,'已收尾的旧事'));
    await next.run('还有什么？');
    assert.match(JSON.stringify(f.requests.at(-1)?.messages),/等耳机试听结果/);
    assert.doesNotMatch(JSON.stringify(f.requests.at(-1)?.messages),/OLD_DONE|已经试听通过/);
    assert.match(await factory.readHistory(main.ref),/已经试听通过/);
  } finally { held?.destroy(); await factory.close(); await f.close(); }
});
