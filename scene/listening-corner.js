import * as T from 'three';

const channels = {daylight:'_daylight', dusk:'_dusk', 'night-cel':'_night'};

function celMaterial(phase) {
  const varyings = 'varying vec3 pigment; varying float exposure;';
  return new T.ShaderMaterial({
    name:'唱片角 · 分档受光', side:T.DoubleSide, vertexColors:true,
    uniforms:{phase:{value:phase}},
    vertexShader:varyings + `
      attribute vec3 _light;
      uniform vec3 phase;
      void main() {
        pigment = color;
        exposure = dot(_light, phase);
        #include <begin_vertex>
        #include <project_vertex>
      }`,
    fragmentShader:varyings + `
      uniform vec3 phase;
      void main() {
        float edge = clamp(.72*fwidth(exposure), .001, .024);
        vec3 stops = vec3(.23, .55, .84);
        vec3 bands = smoothstep(stops-edge, stops+edge, vec3(exposure));
        vec3 dark = pigment*vec3(.22,.26,.39)+vec3(.003,.004,.012);
        vec3 mid = pigment*vec3(.54,.59,.72)+vec3(.002,.002,.006);
        vec3 glint = pigment*1.38 + mat3(vec3(.09,.088,.075),
          vec3(.13,.055,.022),vec3(.008,.011,.024))*phase;
        vec3 paint = mix(mix(dark,mid,bands.x),pigment,bands.y);
        gl_FragColor = vec4(mix(paint,glint,bands.z),1.);
        #include <colorspace_fragment>
      }`,
  });
}

export function createListeningCorner(root, period) {
  const bounds = new T.Box3().setFromObject(root);
  const view = new T.Matrix4(), frustum = new T.Frustum();
  const phase = new T.Vector3();
  for (const mesh of root.children) {
    mesh.material = mesh.name === 'Contacts' ? new T.MeshBasicMaterial({
      vertexColors:true, side:T.DoubleSide, transparent:true, depthWrite:false,
      blending:T.MultiplyBlending, forceSinglePass:true,
    }) : celMaterial(phase);
  }
  function light(period) {
    phase.set(+(period==='daylight'), +(period==='dusk'), +(period==='night-cel'));
    for (const {geometry} of root.children) {
      geometry.setAttribute('color', geometry.getAttribute(channels[period]));
    }
  }
  light(period);
  let nextWarm=0,idle,compiling=false;
  return {
    light,
    // The portrait shot first exposes these two materials. Prepare one at a
    // time during an idle callback; the normal draw still owns all geometry.
    warmup(renderer,camera,scene,allowed) {
      if(idle!==undefined || compiling || nextWarm>=root.children.length || !allowed())return;
      idle=requestIdleCallback(async()=>{
        idle=undefined;
        if(!allowed())return;
        compiling=true;
        const mesh=root.children[nextWarm++];
        try { await renderer.compileAsync(mesh,camera,scene); }
        catch(error) { console.warn('唱片角预热失败',error); }
        finally { compiling=false; }
      });
    },
    cancelWarmup() {
      if(idle!==undefined)cancelIdleCallback(idle);
      idle=undefined;
      nextWarm=root.children.length;
    },
    cull(camera) {
      view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      root.visible = frustum.setFromProjectionMatrix(view).intersectsBox(bounds);
    },
  };
}
