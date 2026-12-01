import * as T from 'three';
import {actionRoutes, actionTitles, cameraPlayer, performancePlayer} from './performance.js';
import {surfaceMaterial} from './materials.js';

async function json(url) {
  const r=await fetch(url);
  if (!r.ok) throw Error('缺少动作测试资源 '+url+'。请运行 scene:build-rehearsal。');
  return r.json();
}
function group(parent, pos) {
  const node=new T.Group();parent.add(node);if(pos)node.position.copy(pos);return node;
}
export async function loadRehearsal(scene,gltf,textures,geometry,maxAnisotropy,shadowDepthRange) {
  const {version}=await json('/performance/current.json');
  if (!/^[a-f0-9]{64}$/.test(version)) throw Error('动作测试包版本无效');
  const directory='/performance/'+version+'/';
  const [room,model,phone,meta,radio,radioMap,keyMap,glassMap,notification,messages,clothMap]=await Promise.all([
    gltf.loadAsync(directory+'surfaces.glb'),gltf.loadAsync(directory+'performer.glb'),
    gltf.loadAsync(directory+'phone.glb'),json(directory+'performance.json'),json(directory+'radio.json'),
    textures.loadAsync(directory+'radio.png'),textures.loadAsync(directory+'key-print.png'),
    textures.loadAsync('/assets/crt-glass.png'),gltf.loadAsync(directory+'message-bubble.glb'),json('/message-response.json'),
    textures.loadAsync(directory+'greeting-cloth.png'),
  ]);
  const light={value:0}, mats=new Map(),maps=new Map();
  const tex=async name=>{
    if (!maps.has(name)) maps.set(name,textures.loadAsync(directory+name).then(t=>{
      t.colorSpace=name.startsWith('board-delta')?T.NoColorSpace:T.SRGBColorSpace;
      t.flipY=false;t.anisotropy=Math.min(8,maxAnisotropy);return t;
    }));
    return maps.get(name);
  };
  const parts={};
  const brushes=[];
  room.scene.traverse(mesh=>{if(mesh.isMesh)brushes.push(mesh);});
  await Promise.all(brushes.map(async mesh=>{
    const {page,board,part}=mesh.userData;
    if (part==='sky') {
      mesh.material=new T.MeshBasicMaterial({map:await tex('outside-'+mesh.userData.exterior+'.webp'),side:T.DoubleSide});
      return;
    }
    const chair=['back','seat','base'].includes(part);
    const matKey=[page,board,chair].join('-');
    if (!mats.has(matKey)) mats.set(matKey,(async ()=>{
      const [base,boardDelta,chairMap]=await Promise.all([
        tex('surface-'+page+'.webp'),board && tex('board-delta-'+page+'.png'),chair && tex('chair-shadow.webp'),
      ]);
      return surfaceMaterial({base,boardDelta,chairMap,boardPower:light,shadowDepthRange});
    })());
    mesh.material=await mats.get(matKey);
    mesh.receiveShadow=!part.startsWith('城区')&&part!=='sky';
    mesh.castShadow=['handheld','back'].includes(part);
    (parts[part]??=[]).push(mesh);
  }));
  scene.background=new T.Color(0x15263c);
  scene.add(room.scene);
  const base=group(scene),seat=group(base);
  const gamePivot=new T.Vector3(0,.52,-.15), phonePivot=new T.Vector3(
    meta.phone.chair.pivotMeters[0],meta.phone.chair.pivotMeters[2],-meta.phone.chair.pivotMeters[1]);
  const hinge=group(seat,gamePivot),undoGame=group(hinge,gamePivot.clone().negate());
  const phoneHinge=group(undoGame,phonePivot),undoPhone=group(phoneHinge,phonePivot.clone().negate());
  // The yawn Action animates the back assembly directly in room coordinates.
  const back=group(undoPhone);
  for (const [part,parent] of Object.entries({back,seat,base})) for(const m of parts[part]||[])parent.add(m);
  const handheld=group(scene), local=group(handheld);
  const bind=meta.clips['handheld-pickup'].props['掌机演出 · 双屏机身'][0];
  const bindMat=new T.Matrix4().compose(new T.Vector3().fromArray(bind),new T.Quaternion().fromArray(bind,3),new T.Vector3(1,1,1));
  local.applyMatrix4(bindMat.invert());
  for(const m of parts.handheld||[])local.add(m);
  scene.add(phone.scene);
  phone.scene.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;}});
  scene.add(new T.HemisphereLight(0xffe8d8,0x545771,.75));
  radioMap.colorSpace=T.SRGBColorSpace;radioMap.magFilter=T.NearestFilter;
  const screen=geometry(radio);
  screen.computeVertexNormals();
  glassMap.colorSpace=T.SRGBColorSpace;
  const tube=new T.Mesh(screen,new T.ShaderMaterial({
    side:T.DoubleSide,uniforms:{signal:{value:radioMap},glass:{value:glassMap}},
    vertexShader:`varying vec2 st; varying float sheen;
      void main(){st=uv;vec3 p=(modelViewMatrix*vec4(position,1.)).xyz;
      sheen=pow(1.-abs(dot(normalize(normalMatrix*normal),normalize(-p))),2.);
      gl_Position=projectionMatrix*vec4(p,1.);}`,
    fragmentShader:`varying vec2 st; varying float sheen; uniform sampler2D signal,glass;
      void main(){vec4 ink=texture2D(glass,st);vec3 rgb=texture2D(signal,st).rgb*vec3(.65,.56,.47);
      gl_FragColor=vec4(mix(rgb,ink.rgb,ink.a*(.2+.8*sheen)),1.);
      #include <colorspace_fragment>
      }`,
  }));
  scene.add(tube);
  keyMap.flipY=false;
  keyMap.anisotropy=Math.min(8,maxAnisotropy);
  const {center,size}=meta.keyboard;
  const keyboard=new T.Vector4(center[0],-center[1],...size);
  const caps=surfaceMaterial({base:await tex('keyboard-bare.webp'),keyboard,shadowDepthRange});
  const ink=surfaceMaterial({printMask:keyMap,inkColor:new T.Color().fromArray(meta.keyboard.ink),shadowDepthRange});
  const bubble=notification.scene;
  scene.add(bubble);bubble.visible=false;
  const bubbleMixer=new T.AnimationMixer(bubble);
  const bubbleActions=notification.animations.map(clip=>{
    for(const track of clip.tracks)track.times=track.times.map(t=>t-1/30);
    const action=bubbleMixer.clipAction(clip);
    action.setLoop(T.LoopOnce,1);action.clampWhenFinished=true;
    return action;
  });
  let bubbleTime=Infinity;
  function popBubble(){
    bubble.visible=true;bubbleTime=0;
    for(const action of bubbleActions)action.reset().play();
    bubbleMixer.update(0);
  }
  function tickBubble(dt){
    if(!bubble.visible)return;
    bubbleTime+=dt;bubbleMixer.update(dt);
    if(bubbleTime>=81/30)bubble.visible=false;
  }
  clothMap.flipY=false;clothMap.generateMipmaps=false;
  clothMap.minFilter=clothMap.magFilter=T.NearestFilter;
  const cloth={clothMap:{value:clothMap},clothScale:{value:new T.Vector3(...meta.cloth.scale)},
    clothTime:{value:0},clothWeight:{value:0}};
  const faceShadowFade={value:0};
  function greeting(frame,weight){
    faceShadowFade.value=frame?weight:0;
    const rows=meta.cloth.frames;
    const t=T.MathUtils.clamp(frame-1,0,rows.length-1);
    const lo=rows[Math.floor(t)],hi=rows[Math.ceil(t)];
    cloth.clothTime.value=T.MathUtils.lerp(lo[0],hi[0],t%1);
    cloth.clothWeight.value=frame?weight*T.MathUtils.lerp(lo[1],hi[1],t%1):0;
  }
  return {model,meta,caps,ink,cloth,light,messages,popBubble,tickBubble,bubble,faceShadowFade,
    props:{phone:phone.scene,base,seat,hinge,phoneHinge,yawn:back,handheld,phonePivot,gamePivot,greeting}};
}

export function bindGreetingCloth(material,cloth){
  material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,cloth);
    shader.vertexShader=`attribute float _greeting;
      uniform sampler2D clothMap;
      uniform float clothTime,clothWeight;
      uniform vec3 clothScale;
      `+shader.vertexShader.replace('#include <skinning_vertex>',`
        #include <skinning_vertex>
        if(clothWeight>0. && _greeting>0.) {
          ivec2 lo=ivec2(int(_greeting),int(floor(clothTime)));
          ivec2 hi=ivec2(lo.x,int(ceil(clothTime)));
          vec3 offset=mix(texelFetch(clothMap,lo,0).rgb,texelFetch(clothMap,hi,0).rgb,fract(clothTime));
          transformed+=(offset*255.-128.)/127.*clothScale*clothWeight;
        }`);
  };
}

// Fit to the production room's frame 104 in linear light. Apply the small
// directional exposure correction once in bind space, retaining the fabric
// colors and the idle Action without adding another light or material pass.
export function matchFufuToRoom(surface) {
  const {normal,color}=surface.geometry.attributes;
  for (let i=0;i<color.count;i++) {
    const exposure=Math.exp(-.3035-.0653*normal.getX(i)+.0908*normal.getY(i)+.0118*normal.getZ(i));
    color.setXYZ(i,color.getX(i)*exposure,color.getY(i)*exposure,color.getZ(i)*exposure);
  }
  color.needsUpdate=true;
}

export function rehearsalControls(camera,model,data,preset,renderer,draw,resume,restartFufu) {
  const cam=cameraPlayer(camera,data.meta.cameras,data.light);
  const showCamera=id=>{
    cam.set(id);
    for(const btn of document.querySelectorAll('[data-camera]'))btn.setAttribute('aria-pressed',String(btn.dataset.camera===id));
  };
  // The shared skeleton and skinned mesh travel with the swivel seat. The keyboard stays on the desk.
  const player=performancePlayer(model,data.meta,preset,data.props,showCamera,data.messages,data.popBubble,data.tickBubble);
  const actor=model.scene.getObjectByName('Miku_V4_arm');
  if(!actor)throw Error('缺少人物骨架');
  model.scene.updateMatrixWorld(true);
  // Keep the binding root under the mixer. Apply the seat transform to its parent, not to the keys.
  const actorMount=group(model.scene); actorMount.attach(actor);
  const field=id=>document.getElementById(id);
  const options=field('actor-options'), library=field('clip-library');
  const timing=field('exit-timing'),timingByLoop=new Map();
  timing.onchange=()=>timingByLoop.set(player.state().action,timing.value);
  const phase=field('phase'),lastExit=field('last-exit'),reply=field('reply');
  for(const [source,choices] of Object.entries(actionRoutes)){
    const name=document.createElement('dt'),outgoing=document.createElement('dd');
    name.textContent=actionTitles[source]+'循环';
    const list=document.createElement('ul');
    for(const edge of choices){
      const item=document.createElement('li');item.textContent=edge.label;list.append(item);
    }
    outgoing.append(list);field('route-map').append(name,outgoing);
  }
  function refresh(){tick(0);draw();}
  for(const b of library.querySelectorAll('[data-clip]'))b.onclick=()=>{
    const key=b.dataset.clip;
    if(data.meta.cameras[key])cam.replay(key);
    else{
      if(key==='fufu-idle')restartFufu();
      else data.popBubble();
      resume();
    }
    library.open=false;library.querySelector('summary').focus();
    refresh();
  };
  for(const b of document.querySelectorAll('[data-camera]'))b.onclick=()=>{showCamera(b.dataset.camera);refresh();};
  options.onclick=e=>{
    const b=e.target.closest('button[data-edge]');
    if(b && player.trigger(b.dataset.edge,timing.value==='random'))refresh();
  };
  field('cancel-exit').onclick=()=>{player.cancel();refresh();};
  reply.onclick=()=>{player.toggleReply();refresh();};
  field('follow').onchange=e=>player.setFollow(e.target.checked);
  let lastStatus='',lastPhase='';
  function tick(dt) {
    player.tick(dt);cam.update(dt*30);
    actorMount.position.copy(data.props.base.position);actorMount.quaternion.copy(data.props.seat.quaternion);
    const s=player.state(),cameraTarget=cam.state().target;
    const frame=Math.floor(s.frame+1e-7);
    const phaseText=s.period?'第 '+Math.min(frame,s.period)+' / '+s.period+' 帧':'第 '+frame+' 帧';
    if(phaseText!==lastPhase){phase.textContent=phaseText;lastPhase=phaseText;}
    const status=[s.action,s.ready,s.reply,s.destination,s.pending,s.scheduled?.edge,s.scheduled?.frame,
      s.lastExit?.edge,s.lastExit?.frame,s.lastExit?.responseFrame,cameraTarget].join('|');
    if (lastStatus===status)return;
    lastStatus=status;
    const label=actionTitles[s.action]+(s.period?'循环':'');
    field('action-state').textContent=s.pending?'来信 · 等待人物反应':s.action!==s.destination?
      label+' → '+actionTitles[s.destination]:label;
    const choices=actionRoutes[s.action]||[];
    if(options.dataset.source!==s.action){
      options.dataset.source=s.action;
      timing.value=timingByLoop.get(s.action)||'now';
      options.replaceChildren(...choices.map(edge=>{
        const b=document.createElement('button');b.dataset.edge=edge.id;b.textContent=edge.label;return b;
      }));
    }
    for(const b of options.children){
      b.disabled=!s.ready;b.setAttribute('aria-pressed',String(b.dataset.edge===s.scheduled?.edge));
    }
    reply.hidden=s.action!=='phone-reading';reply.disabled=!s.ready;reply.setAttribute('aria-pressed',String(s.reply));
    field('timing-row').hidden=!choices.length;
    field('scheduled').textContent=s.scheduled?'已约第 '+s.scheduled.frame+' 帧 · '+s.scheduled.label:'';
    field('cancel-exit').hidden=!s.scheduled;
    lastExit.hidden=!s.lastExit;
    if(s.lastExit){
      const exit=s.lastExit;
      const show=f=>Math.floor((f+1e-7)*10)/10;
      lastExit.textContent='上次出口 · '+actionTitles[exit.source]+' 第 '+show(exit.frame)+' / '+exit.period+
        ' 帧 → '+exit.label+(exit.responseFrame?'（人物反应第 '+show(exit.responseFrame)+' 帧）':'');
    }
    for(const b of document.querySelectorAll('[data-camera]'))b.setAttribute('aria-pressed',String(b.dataset.camera===cameraTarget));
  }
  showCamera('main');tick(0);
  window.render_game_to_text=()=>JSON.stringify({...player.state(),camera:cam.state(),bubble:data.bubble.visible,drawCalls:renderer.info.render.calls});
  window.advanceTime=ms=>{
    for(let left=ms/1000;left>1e-7;left-=1/30)tick(Math.min(1/30,left));
    draw();
  };
  return {tick, cameraMoving:cam.moving, moveCamera:dt=>cam.update(dt*30)};
}
