import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, release, platform } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { app, nativeImage, screen } from 'electron';

// Inject only during an explicit performance check. No readback or synchronous GPU wait.
function installProbe() {
  const stage = mikuCheck.stage(), renderer = stage.renderer, gl = renderer.getContext();
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const curtain = document.querySelector('#curtain canvas');
  const ctx = curtain.getContext('2d');
  let sample, pending = [], raf, fixedPose = false;
  const render = renderer.render, clear = ctx.clearRect, shot = stage.shot, perform = stage.perform;
  let forcedCamera;
  stage.shot = name => shot(forcedCamera ?? name);
  stage.perform = (...args) => fixedPose ? false : perform(...args);
  const orders = new Map();
  stage.scene.traverse(o => { if (o.isMesh) orders.set(o,o.renderOrder); });
  const opaque = o => !Array.isArray(o.material) && !o.material.transparent && o.material.depthWrite && o.material.depthTest;
  function order(mode) {
    for (const [o, original] of orders) {
      o.renderOrder = original;
      if (!opaque(o)) continue;
      if ((mode === 'chair' || mode === 'both') && ['back','seat'].includes(o.userData.part)) o.renderOrder = 1;
      if ((mode === 'actor' || mode === 'both') && o.isSkinnedMesh && o.material.uniforms?.baseMap && o.material.lights && !o.material.defines?.PMX_ALPHA_CUTOUT) o.renderOrder = -1;
    }
  }
  function poll() {
    if (!ext) return;
    const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
    pending = pending.filter(({query, target}) => {
      if (!disjoint && !gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return true;
      if (!disjoint) target.gpu.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(query);
      return false;
    });
  }
  renderer.render = function(...args) {
    const target = sample;
    if (!target) return render.apply(this, args);
    poll();
    const now = performance.now();
    const query = ext && pending.length < 16 ? gl.createQuery() : null;
    if (query) gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
    try { return render.apply(this, args); }
    finally {
      if (query) { gl.endQuery(ext.TIME_ELAPSED_EXT); pending.push({query, target}); }
      target.draws.push(now);
      target.cpu.push(performance.now() - now);
      const {calls, triangles} = renderer.info.render;
      target.calls.push(calls); target.triangles.push(triangles);
      target.programs.push(renderer.info.programs.length);
    }
  };
  ctx.clearRect = function(...args) {
    if (sample) sample.ribbon.push(performance.now());
    return clear.apply(this, args);
  };
  function callback(now) {
    if (sample) sample.raf.push(now);
    if (fixedPose) stage.redraw();
    poll();
    raf = requestAnimationFrame(callback);
  }
  raf = requestAnimationFrame(callback);
  const unlisten = miku.onRoomVisibility(signal => { if (sample) sample.visibility.push({at:performance.now(),...signal}); });
  window.scenePerf = {
    camera(name) { forcedCamera = name; if (name) shot(name); },
    fixedPose(value) { fixedPose = value; stage.setPlaying(!value); },
    order,
    orderInfo() { return renderer.renderLists.get(stage.scene,0).opaque.map(({object,material,groupOrder,renderOrder}) => ({name:object.name,part:object.userData.part,skinned:!!object.isSkinnedMesh,material:material.name,groupOrder,renderOrder})); },
    programs() {
      const objects = {};
      stage.scene.traverse(o => {
        if (!o.isMesh || Array.isArray(o.material)) return;
        const program = renderer.properties.get(o.material).currentProgram;
        if (program) (objects[program.id] ??= []).push(o.name);
      });
      return renderer.info.programs.map(({id,name}) => ({id,name,objects:objects[id]??[]}));
    },
    fixedShots() {
      const rows = {};
      for (const mode of ['original','chair','actor','both']) {
        order(mode); stage.advance(0); rows[mode] = renderer.domElement.toDataURL();
      }
      order('original'); stage.advance(0);
      return rows;
    },
    environment: () => ({
      canvas: [renderer.domElement.width, renderer.domElement.height], window: [innerWidth, innerHeight],
      devicePixelRatio, screen: [screen.width, screen.height], lighting: stage.state().lighting,
      antialias: gl.getContextAttributes().antialias, samples: gl.getParameter(gl.SAMPLES),
      gpu: gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER), timerQuery: !!ext,
      parallelShaderCompile: !!gl.getExtension('KHR_parallel_shader_compile'),
      three: '0.172.0', reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    }),
    start() { sample = {start: performance.now(), draws: [], cpu: [], gpu: [], calls: [], triangles: [], programs: [], raf: [], ribbon: [], visibility: []}; },
    async stop() {
      const result = sample;
      result.end = performance.now(); sample = undefined;
      // A query may finish a few frames after the sampled interval.
      for (let i = 0; pending.some(item => item.target === result) && i < 20; i++) {
        await new Promise(resolve => setTimeout(resolve, 25)); poll();
      }
      return result;
    },
    dispose() { unlisten(); cancelAnimationFrame(raf); renderer.render = render; ctx.clearRect = clear; stage.shot = shot; stage.perform = perform; for (const {query} of pending) gl.deleteQuery(query); },
  };
}

function statistics(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a,b) => a-b);
  const percentile = n => sorted[Math.ceil(sorted.length*n)-1];
  return {median: percentile(.5), p95: percentile(.95), p99: percentile(.99), max: sorted.at(-1)};
}
function timing(times) {
  const intervals = times.slice(1).map((time,i) => time-times[i]);
  const over = ms => intervals.filter(value => value > ms).length;
  return {count: times.length, fps: intervals.length ? 1000*intervals.length/(times.at(-1)-times[0]) : null,
    frameMs: statistics(intervals), over33: over(33.3), over50: over(50), over100: over(100),
    over33Ratio: intervals.length ? over(33.3)/intervals.length : null, over50Ratio: intervals.length ? over(50)/intervals.length : null};
}

export async function checkScenePerformance(window, startup) {
  const page = window.webContents, read = code => page.executeJavaScript(code);
  const click = selector => read(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const output = process.env.MIKU_PERF_OUTPUT;
  if (!output) throw Error('Use npm run perf:scene to set an output directory');
  mkdirSync(output, {recursive: true});
  const quick = process.argv.includes('--quick'), visual = process.argv.includes('--visual');
  const backgroundOnly = process.argv.includes('--background-only'), ribbonOnly = process.argv.includes('--ribbon-only');
  const longOnly = process.argv.includes('--long-only');
  const panelOnly = process.argv.includes('--panel-only');
  const panelLong = process.argv.includes('--panel-long');
  const actionsOnly = visual && process.argv.includes('--actions-only');
  const small = process.argv.includes('--small'), fixed2k = process.argv.includes('--2k');
  window.show(); window.focus();
  if (small) window.setContentSize(1280,720); else window.maximize();
  await wait(1000);
  if (fixed2k) await read('mikuCheck.stage().setResolution("2k")');
  if (await read('!document.querySelector("#chat").classList.contains("closed")')) await click('#chat-open');
  await wait(2000);
  const startupFrames=await read('window.stopSceneStartup?.()');
  if(startupFrames){
    startup.callbacks=timing(startupFrames.raf);startup.observedDraws=timing(startupFrames.observedDraws);
    startup.roomCallbacks=timing(startupFrames.raf.filter(t=>t>=startupFrames.marks?.room));
    startup.settleCallbacks=timing(startupFrames.raf.filter(t=>t>=startupFrames.marks?.interactive));
    writeFileSync(join(output,'startup-frames.json'),JSON.stringify(startupFrames));
  }
  await read(`(${installProbe.toString()})()`);
  const variant = process.argv.find(arg => arg.startsWith('--order='))?.split('=')[1];
  if (variant) await read(`scenePerf.order(${JSON.stringify(variant)})`);
  if (process.argv.includes('--panel-60')) await read(`void (mikuCheck.stage().setMaxFps=new Proxy(mikuCheck.stage().setMaxFps,{apply:(fn,self,args)=>fn.call(self,60)}))`);
  const display = screen.getDisplayMatching(window.getBounds());
  const report = {commit: execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(), date: new Date().toISOString(),
    os: `${platform()} ${release()}`, cpu: cpus()[0]?.model, electron: process.versions.electron,
    display: {size:display.size, scale:display.scaleFactor, frequency:display.displayFrequency ?? null},
    gpuFeatures: app.getGPUFeatureStatus(), quality: fixed2k ? '2k' : 'auto', environment: await read('scenePerf.environment()'),
    startup, conditions: {quick, visual, small, arguments: process.argv.slice(2)}, results: {}};
  const save = () => writeFileSync(join(output,'report.json'), JSON.stringify(report,null,2));
  save();
  const capture = async name => {
    if (!visual) return;
    const state = await read('mikuCheck.scene()');
    writeFileSync(join(output, name+'.png'), (await page.capturePage()).toPNG());
    writeFileSync(join(output, name+'.json'), JSON.stringify(state,null,2));
    if (process.argv.includes('--order-visual') && (['room','chat','panel'].includes(name) || name.startsWith('lighting-'))) {
      const shots = await read('scenePerf.fixedShots()');
      const baseline = nativeImage.createFromDataURL(shots.original).toBitmap();
      report.pixelDifferences ??= {};
      report.pixelDifferences[name] = {};
      for (const [mode, url] of Object.entries(shots)) {
        const image = nativeImage.createFromDataURL(url), pixels = image.toBitmap();
        let changed = 0, largest = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const difference = Math.max(Math.abs(pixels[i]-baseline[i]), Math.abs(pixels[i+1]-baseline[i+1]),
            Math.abs(pixels[i+2]-baseline[i+2]), Math.abs(pixels[i+3]-baseline[i+3]));
          if (difference) changed++;
          largest = Math.max(largest,difference);
        }
        report.pixelDifferences[name][mode] = {changed, largest, pixels: pixels.length/4};
        writeFileSync(join(output,`${name}-${mode}.png`),image.toPNG());
      }
    }
  };
  const start = () => read('scenePerf.start()');
  const stop = async name => {
    const raw = await read('scenePerf.stop()');
    const result = {three:timing(raw.draws), raf:timing(raw.raf), ribbon:timing(raw.ribbon), cpuMs:statistics(raw.cpu), gpuMs:statistics(raw.gpu),
      gpuSamples:raw.gpu.length, calls:statistics(raw.calls), triangles:statistics(raw.triangles), programs:statistics(raw.programs),
      firstSubmissionMs:raw.draws.length ? raw.draws[0]-raw.start : null, durationMs:raw.end-raw.start,
      state:await read('mikuCheck.scene()'), visibility:raw.visibility, nativeWindow:{minimized:window.isMinimized(),visible:window.isVisible()},
      curtain:await read('document.querySelector("#curtain").open'),
      resources:await read('({...mikuCheck.stage().renderer.info.memory})')};
    report.results[name]=result;
    writeFileSync(join(output,name+'.json'),JSON.stringify(raw)); save();
    console.log(name, JSON.stringify({fps:result.three.fps, maxMs:result.three.frameMs?.max, draws:result.three.count,
      gpuMs:result.gpuMs?.median, ribbonFps:result.ribbon.fps, camera:result.state.camera.target}));
  };
  const sample = async (name, action, ms = 2200) => {
    if (!visual) await start();
    if (action) await action();
    await wait(ms);
    if (!visual) await stop(name);
    if (!visual && ['room','chat','panel-first','panel-second','crt-in'].includes(name)) {
      report.results[name].shaderPrograms = await read('scenePerf.programs()'); save();
    }
    if (visual) for (let i=0;i<40 && !await read('mikuCheck.scene().camera.arrived');i++) await wait(100);
    await capture(name);
  };
  const pressEsc = () => { page.sendInputEvent({type:'keyDown',keyCode:'Escape'}); page.sendInputEvent({type:'keyUp',keyCode:'Escape'}); };
  const diagnostics=!visual && process.argv.includes('--panel-diagnostics');
  const inspector=page.debugger;
  const metrics=async()=>Object.fromEntries((await inspector.sendCommand('Performance.getMetrics')).metrics.map(({name,value})=>[name,value]));
  async function panelSample(name) {
    const before=diagnostics && await metrics();
    await sample(name,()=>click('[data-open=settings]'),1300);
    if (diagnostics) {
      const after=await metrics();
      report.results[name].chromiumMetrics=Object.fromEntries(['LayoutDuration','RecalcStyleDuration','ScriptDuration','TaskDuration','JSHeapUsedSize']
        .map(key=>[key,after[key]-before[key]])); save();
    }
  }
  try {
    if(diagnostics){inspector.attach();await inspector.sendCommand('Performance.enable');}
    if (process.argv.includes('--ribbon-reference') || process.argv.includes('--ribbon-cases')) {
      const { captureRibbonReference, checkRibbonCases } = await import('./check-ribbon-performance.mjs');
      if (process.argv.includes('--ribbon-reference')) await captureRibbonReference(window,output);
      if (process.argv.includes('--ribbon-cases')) await checkRibbonCases(window,output);
      return;
    }
    if (process.argv.includes('--order-matrix')) {
      await read('scenePerf.fixedPose(true)');
      for (const camera of ['main','phone','portrait']) {
        await read(`scenePerf.camera('${camera}')`);
        await wait(3000);
        for (let round=1;round<=3;round++) {
          const modes=['original','chair','actor','both'];
          for (const mode of [...modes.slice(round-1),...modes.slice(0,round-1)]) {
            await read(`scenePerf.order('${mode}')`); await wait(250);
            await sample(`${camera}-${mode}-${round}`,null,2200);
          }
        }
      }
      await read('scenePerf.order("original");scenePerf.fixedPose(false);scenePerf.camera(null)');
      return;
    }
    if (!actionsOnly) {
      await sample('room', null, 3500);
      report.opaqueOrder = await read('scenePerf.orderInfo()'); save();
    }
    if (!backgroundOnly && !ribbonOnly && !actionsOnly && !longOnly) {
      if (!panelOnly) {
        await sample('chat-in', async () => { await click('#chat-open'); await read('scenePerf.camera("phone")'); }, 2800);
        await sample('chat', null, 3500);
        await sample('chat-out', async () => { await click('#chat-open'); await read('scenePerf.camera("main")'); }, 2800);
        await read('scenePerf.camera(null)');
      }
      await panelSample('panel-first');
      if(panelLong)app.getAppMetrics();
      await sample('panel', null, panelLong?20000:3500);
      if(panelLong) {
        report.panelProcesses=app.getAppMetrics().map(({type,cpu,memory})=>({type,cpuPercent:cpu.percentCPUUsage,workingSetKB:memory?.workingSetSize}));
        await click('[data-page=general]');
        await wait(600);window.unmaximize();window.setContentSize(1280,720);await wait(700);
        const point=await read(`(()=>{const box=document.querySelector('#ws .pg').getBoundingClientRect();return {x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2)}})()`);
        await sample('panel-scroll-small',async()=>{
          for(let i=0;i<8;i++) {page.sendInputEvent({type:'mouseWheel',...point,deltaX:0,deltaY:-120,canScroll:true});await wait(40);}
        },1600);
        report.panelScroll=await read(`(()=>{const p=document.querySelector('#ws .pg');return {top:p.scrollTop,content:p.scrollHeight,viewport:p.clientHeight}})()`);
        save();window.maximize();await wait(500);
      }
      await sample('panel-out', () => click('[data-open=settings]'), 1300);
      await panelSample('panel-second');
      await sample('panel-out-second', () => click('[data-open=settings]'), 1300);
      if (panelOnly) return;
      await sample('crt-in', () => read('mikuCheck.openCrt()'), 1600);
      await sample('crt-out', () => read('mikuCheck.leaveCrt()'), 1600);
      if (visual) {
        const original = await read('mikuCheck.scene().lighting');
        for (const [period,hour] of [['daylight',10],['dusk',17],['night-cel',21]]) {
          await read(`(async()=>{const getHours=Date.prototype.getHours;Date.prototype.getHours=()=>${hour};try{await mikuCheck.syncLighting()}finally{Date.prototype.getHours=getHours}})()`);
          await wait(500); await capture('lighting-'+period);
        }
        await read(`(async()=>{const getHours=Date.prototype.getHours;Date.prototype.getHours=()=>${{'daylight':10,'dusk':17,'night-cel':21}[original]};try{await mikuCheck.syncLighting()}finally{Date.prototype.getHours=getHours}})()`);
      }
      if (process.argv.includes('--render-only')) return;
    }
    async function background(name, ms, tray = false, skip = false) {
      if (!visual) await start();
      if (tray) window.close(); else window.minimize();
      await wait(ms);
      if (!visual) {
        await stop(name+'-hidden');
        const hidden = report.results[name+'-hidden'];
        if (hidden.visibility.some(signal=>signal.mode==='visible')) {
          hidden.interrupted=true; save(); console.warn(name+': visibility changed during hidden sampling');
        }
      }
      if (!visual) await start();
      if (tray) window.show(); else window.restore();
      window.focus();
      if (visual) { await capture(name+'-start'); await wait(700); await capture(name+'-middle'); }
      if (skip) { await wait(500); if (skip==='click') await click('#curtain'); else pressEsc(); }
      await wait(2400);
      if (!visual) await stop(name+'-restore');
      await capture(name+'-end');
      if (await read('document.querySelector("#curtain").open')) throw Error(name+': curtain did not close');
    }
    if (longOnly) { await background('minimize-65s',65000); return; }
    if (!ribbonOnly && !actionsOnly) {
      await background('minimize-3s',3000);
      if (!quick) { await background('minimize-30s',30000); await background('minimize-65s',65000); }
    }
    if (!actionsOnly) await background('tray-11s',11000,true);
    if (!actionsOnly && (!quick || visual)) {
      await background('tray-skip',11000,true,'esc');
      await background('tray-click',11000,true,'click');
    }
    if (visual) {
      // Advance the existing performer through legal routes rather than editing the model or its pose.
      const shots = await read(`(() => {
        const stage=mikuCheck.stage(), shots={};
        stage.setActive(false); stage.cancel(); stage.followPhone(false);
        const waitFor=(condition)=>{for(let i=0;i<3000;i++){if(condition())return true;stage.elapse(100)}return false};
        const route=(to)=>{if(!waitFor(()=>stage.state().ready))return false;
          if(stage.state().action===to)return true;
          const edge=stage.routes().find(r=>r.to===to);
          return !!edge && stage.perform(edge.id,false,true) && waitFor(()=>stage.state().action===to && stage.state().ready)};
        function take(name){stage.resume(); shots[name]={state:stage.state(),png:stage.renderer.domElement.toDataURL()};stage.setActive(false)}
        if(!route('seated-idle')){route('typing');route('seated-idle')}
        if(stage.state().action==='seated-idle')take('seated-idle');
        if(route('typing')){
          take('typing');
          const yawn=stage.routes().find(r=>r.clip==='recline-and-yawn');
          if(yawn && stage.perform(yawn.id,false,true)){stage.elapse(1800);take('yawn');waitFor(()=>stage.state().action==='typing' && stage.state().ready)}
          if(route('phone-reading'))take('phone-reading');
        }
        stage.resume();return shots;
      })()`);
      for (const [name, shot] of Object.entries(shots)) {
        writeFileSync(join(output,`action-${name}.png`),nativeImage.createFromDataURL(shot.png).toPNG());
        writeFileSync(join(output,`action-${name}.json`),JSON.stringify(shot.state,null,2));
      }
    }
  } finally { if(diagnostics && inspector.isAttached())inspector.detach(); await read('scenePerf.dispose()'); save(); }
}
