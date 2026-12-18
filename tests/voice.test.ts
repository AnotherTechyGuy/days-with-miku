import assert from 'node:assert/strict';
import test from 'node:test';
import { Director, startupGreeting } from '../web/director/director.js';

test('only the first visit uses the original introduction, including existing profile migrations', () => {
  assert.deepEqual(startupGreeting(null), { startupVoice: 'startup', next: 'true' });
  for (const marker of ['true', 'random']) {
    assert.deepEqual(startupGreeting(marker), { startupVoice: null, next: null });
  }
});

const facts = { now:1000, workers:0, companionRunning:false, companionStreaming:false,
  inputBusy:false, panelOpen:false, hour:12 };
const pose = (action:string, frame:number, pending?:string) =>
  ({ action, frame, pending, ready:false, camera:{target:'main'} });

for (const [startupVoice, cue] of [['startup',234], ['welcome',238]] as const) {
  test(`${startupVoice} plays once on the opening gesture, never on a late or interrupted cue`, () => {
    for (const frame of [cue, cue + 2, cue + 6, cue + 7]) {
      const d = new Director({ startupVoice });
      const step = (n:number) => d.step(facts, pose('startup-greeting',n)).voice;
      assert.equal(step(cue - 1), undefined);
      assert.equal(step(frame), frame <= cue + 6 ? startupVoice : undefined);
      assert.equal(step(frame), undefined);
      assert.equal(step(cue), undefined);
      assert.equal(d.step(facts,pose('phone-reading',1)).voice, undefined);
    }
    const d = new Director({ startupVoice });
    assert.equal(d.step(facts,pose('startup-greeting',cue,'seated-idle')).voice, undefined);
    assert.equal(d.step(facts,pose('startup-greeting',cue + 1)).voice, undefined);
  });
}

test('the legacy opening channel never plays over the new event voices', () => {
  const d = new Director();
  for (const [action,frame] of [
    ['chin-rest',47], ['handheld-play',273], ['fall-asleep',148],
    ['idle-to-phone',23], ['phone-pickup',9], ['handheld-message',19], ['sleep-message',86],
  ] as const) {
    assert.equal(d.step({...facts,userSendAt:1000}, pose(action,frame)).voice, undefined);
  }
  const back = {...facts,companionRunning:true,companionRunId:'r',outreach:true,companionTrigger:'greeting'};
  assert.equal(new Director().step(back,pose('phone-reading',1)).voice, undefined);
});
