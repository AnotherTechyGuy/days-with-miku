import assert from 'node:assert/strict';
import test from 'node:test';
import { nextFrameAt } from '../scene/frame-pacing.js';

const budget = 1000/60;

for (const hz of [60, 65, 72, 75, 80, 85, 90, 95, 100, 120, 144, 165, 170]) {
  test(`60 FPS target on a ${hz} Hz display sequence`, () => {
    const period=1000/hz, draws:number[]=[];
    let deadline=0;
    for(let frame=0;frame<hz*10;frame++) {
      const now=frame*period, next=nextFrameAt(now,deadline,budget);
      if(next===null)continue;
      deadline=next;draws.push(now);
    }
    assert.ok(Math.abs(draws.length-600)<=1,`${draws.length} submissions in 10 seconds`);
    const gaps=draws.slice(1).map((now,index)=>now-draws[index]!);
    assert.ok(Math.min(...gaps)>=Math.floor(hz/60)*period-1e-6);
    assert.ok(Math.max(...gaps)<=Math.ceil(hz/60)*period+1e-6);
  });
}

test('a late frame rebases the deadline and does not immediately catch up', () => {
  const first=nextFrameAt(0,0,budget)!;
  const normal=nextFrameAt(budget,first,budget)!;
  const late=nextFrameAt(50,normal,budget)!;
  assert.equal(late,50+budget);
  assert.equal(nextFrameAt(58.333,late,budget),null);
  assert.ok(nextFrameAt(66.667,late,budget));
});
