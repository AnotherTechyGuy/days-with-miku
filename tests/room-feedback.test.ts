import assert from 'node:assert/strict';
import test from 'node:test';
import { roomPointer } from '../web/ui/room-pointer.js';
import { messageBubble } from '../scene/message-bubble.js';

test('head status starts on pointer entry, without waiting for a director tick', () => {
  const room = Object.assign(new EventTarget(),{style:{}});
  const hint = {classList:new Set(),style:{},textContent:'',offsetHeight:40};
  Object.assign(globalThis,{window:new EventTarget(),innerWidth:1280,innerHeight:720,document:{
    body:{matches:()=>false},getElementById:(id:string)=>id==='stage'?room:hint,
  }});
  try {
    const stage={state:()=>({camera:{target:'main',arrived:true}}),head:()=>({x:500,y:200,r:40}),crtFeedback(){}};
    roomPointer({stage,crt:{},director:{canTouch:()=>true},chat:{expanded:()=>false},herNow:()=>'在忙自己的事',
      openCrt(){},blocksCrt:()=>false,select(){},focusing:()=>false});
    room.dispatchEvent(Object.assign(new Event('pointermove'),{clientX:500,clientY:200,isPrimary:true}));
    assert.ok(hint.classList.has('on'));
    assert.equal(hint.textContent,'在忙自己的事');
  } finally {
    for (const key of ['window','innerWidth','innerHeight','document']) Reflect.deleteProperty(globalThis,key);
  }
});

test('incoming bubble is still travelling at the old deadline and clears at 1650 ms',()=>{
  const box={getBoundingClientRect:()=>({width:1000,height:600,left:0,top:0})};
  const svg={style:{translate:''},classList:new Set(),setAttribute(){},remove(){},querySelectorAll:()=>[],
    animate:()=>({pause(){},cancel(){}})};
  Object.assign(globalThis,{document:{createElementNS:()=>svg},matchMedia:()=>({matches:false})});
  try {
    const bubble=messageBubble({...box,parentElement:box,after(){}},null,null,()=>null,11);
    bubble.pop(); bubble.tick(1/3); bubble.place();
    const x=parseFloat(svg.style.translate);
    bubble.tick(.1); bubble.place();
    assert.ok(parseFloat(svg.style.translate)>x);
    bubble.tick(1.2); assert.ok(bubble.visible);
    bubble.tick(.02); assert.ok(!bubble.visible);
  } finally {
    for (const key of ['document','matchMedia']) Reflect.deleteProperty(globalThis,key);
  }
});
