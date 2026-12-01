// Live main shot for the prototype. Adapted from scene/viewer.js: same assets, materials and
// lighting, but the canvas covers the window and rendering pauses while a clip shot is on top.
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {characterMaterial, edgeMaterial, roomMaterial} from '/scene/materials.js';
import {nightLighting as night} from '/scene/night-lighting.js';
import {createTerminalScreen} from '/scene/terminal-screen.js';
import {createArcadeScreen} from '/scene/arcade-screen.js';

function displayGeometry(surface) {
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(surface.positions, 3));
  geometry.setAttribute('uv', new T.Float32BufferAttribute(surface.uv, 2));
  if (surface.indices) geometry.setIndex(surface.indices);
  return geometry;
}

export async function startScene(canvas) {
  const lock = await (await fetch('/scene-assets.lock.json')).json();
  const assets = '/scene-assets/' + lock.bundle + '/';
  const json = async file => {
    const response = await fetch(assets + file);
    if (!response.ok) throw new Error(file + ' 载入失败');
    return response.json();
  };
  const renderer = new T.WebGLRenderer({canvas, antialias:true, powerPreference:'high-performance'});
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  const scene = new T.Scene();
  const textures = new T.TextureLoader();
  const gltf = new GLTFLoader();
  const roomInfo = json('room.json');
  const [info, specs, room, model, plate, shadowPlate, arcade, fufu] = await Promise.all([
    roomInfo, json('materials.json'), gltf.loadAsync(assets + 'room.glb'),
    gltf.loadAsync(assets + 'typing.glb'), textures.loadAsync(assets + 'room-light.png'),
    roomInfo.then(info => info.chairShadowPlate && textures.loadAsync(assets + info.chairShadowPlate)),
    roomInfo.then(({arcadeScreen}) => arcadeScreen &&
      createArcadeScreen(displayGeometry(arcadeScreen), arcadeScreen, assets, textures)),
    roomInfo.then(({fufuMatrix}) => fufuMatrix && gltf.loadAsync(assets + 'fufu-idle.glb')),
  ]);
  const fileNames = new Set(['shading_hint.png']);
  for (const spec of Object.values(specs)) {
    for (const name of [spec.base,spec.shd,spec.sphere,spec.bias,spec.toon]) if (name) fileNames.add(name);
  }
  const maps = new Map(await Promise.all(Array.from(fileNames, async name => {
    const tex = await textures.loadAsync(assets + 'textures/' + encodeURIComponent(name));
    tex.flipY = false;
    tex.colorSpace = name.endsWith('_sb.png') || name === 'shading_hint.png' ? T.NoColorSpace : T.SRGBColorSpace;
    tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    return [name, tex];
  })));
  const white = new T.DataTexture(new Uint8Array([255,255,255,255]),1,1);
  white.needsUpdate = true;
  maps.set(null, white);
  const vec = a => new T.Vector3().fromArray(a);
  const color = a => new T.Color().fromArray(a);
  const camera = new T.PerspectiveCamera();
  camera.position.copy(vec(info.camera.pos));
  camera.up.copy(vec(info.camera.up));
  camera.lookAt(camera.position.clone().add(vec(info.camera.forward)));
  camera.updateMatrixWorld();
  const original = new T.Matrix4().set(...info.camera.projection.flat());
  camera.projectionMatrix.copy(original);
  camera.projectionMatrixInverse.copy(original).invert();
  const projector = original.clone().multiply(camera.matrixWorldInverse);
  const areas = info.lights.filter(light => light.kind === 'AREA');
  const screen = areas.find(light => light.name.includes('屏幕'));
  const deskLamp = areas.find(light => light.name.includes('台灯'));
  const windowLight = areas.find(light => light.name.includes('窗侧'));
  const face = info.lights.find(light => light.name.includes('面部'));
  const center = new T.Vector3(0, 1, 0);
  const directionTo = light => vec(light.pos).sub(center).normalize();
  const keyDirection = directionTo(screen).multiplyScalar(night.screenDirection)
    .addScaledVector(directionTo(deskLamp), night.deskDirection)
    .addScaledVector(vec(face.toward), night.faceDirection).normalize();
  const keyColor = color(deskLamp.color).lerp(color(screen.color), night.screenTint)
    .lerp(color(face.color), night.faceTint).multiplyScalar(night.keyIntensity);
  const key = new T.DirectionalLight(keyColor);
  key.target.position.copy(center);
  key.position.copy(center).addScaledVector(keyDirection, 3);
  key.castShadow = true;
  key.shadow.mapSize.set(1024,1024);
  Object.assign(key.shadow.camera, {left:-0.9,right:0.9,top:0.9,bottom:-0.9,near:0.3,far:5});
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.bias = -0.0003;
  key.shadow.normalBias = 0.0008;
  scene.add(key, key.target);
  plate.colorSpace = T.SRGBColorSpace;
  if (shadowPlate) shadowPlate.colorSpace = T.SRGBColorSpace;
  const shadowDepth = key.shadow.camera.far - key.shadow.camera.near;
  const baked = roomMaterial(plate, projector, shadowDepth);
  const chair = roomMaterial(plate, projector, shadowDepth, {chair:true, shadowPlate});
  room.scene.traverse(obj => {
    if (!obj.isMesh) return;
    obj.material = obj.userData.chairShadow ? chair : baked;
    obj.receiveShadow = true;
  });
  scene.add(room.scene);
  let fufuMixer;
  if (fufu) {
    const rig = fufu.scene.getObjectByName('Fufu_Idle');
    const clip = T.AnimationClip.findByName(fufu.animations, 'Fufu · 待机');
    const placement = new T.Matrix4().set(...info.fufuMatrix.flat());
    placement.scale(new T.Vector3().setScalar(1 / rig.userData.sourceUnitMeters));
    fufu.scene.applyMatrix4(placement);
    scene.add(fufu.scene);
    fufuMixer = new T.AnimationMixer(fufu.scene);
    fufuMixer.clipAction(clip).play();
  }
  const terminal = info.terminalScreen && createTerminalScreen(displayGeometry(info.terminalScreen), powershellRecording, renderer.capabilities);
  if (terminal) scene.add(terminal.mesh);
  if (arcade) scene.add(arcade.mesh);
  const far = new T.Mesh(new T.SphereGeometry(20, 16, 12), baked);
  far.position.copy(camera.position);
  scene.add(far);
  const deskAxis = vec(deskLamp.toward);
  const bouncePos = vec(deskLamp.pos);
  bouncePos.addScaledVector(deskAxis, (0.74 - bouncePos.y) / deskAxis.y);
  const lighting = {
    keyDirection:{value:keyDirection}, keyColor:{value:keyColor}, bouncePos:{value:bouncePos},
    bounceColor:{value:color(deskLamp.color).multiplyScalar(deskLamp.power * night.deskBounce)},
    windowPos:{value:vec(windowLight.pos)}, windowColor:{value:color(windowLight.color)},
    lampPositions:{value:areas.map(light=>vec(light.pos))}, lampAxes:{value:areas.map(light=>vec(light.toward))},
    lampColors:{value:areas.map(light=>color(light.color).multiplyScalar(light.power * night.areaFill))},
  };
  const meshes = [];
  model.scene.traverse(obj => {if (obj.isMesh) meshes.push(obj);});
  const names = Object.keys(specs);
  for (const mesh of meshes) {
    const binding = model.parser.associations.get(mesh);
    const spec = specs[mesh.material.name] || (mesh.isSkinnedMesh && specs[names[binding.primitives]]);
    if (!spec) {mesh.material=baked; mesh.receiveShadow=true; continue;}
    if (!spec.alpha) {mesh.visible=false; continue;}
    const {material, depth} = characterMaterial(spec, maps, lighting);
    mesh.material = material; mesh.customDepthMaterial = depth;
    mesh.castShadow = spec.cast; mesh.receiveShadow = spec.receive; mesh.frustumCulled=false;
    if (spec.edge && spec.alpha > 0.9) {
      const edge = new T.SkinnedMesh(mesh.geometry, edgeMaterial(spec));
      edge.bind(mesh.skeleton, mesh.bindMatrix);
      edge.position.copy(mesh.position); edge.quaternion.copy(mesh.quaternion); edge.scale.copy(mesh.scale);
      edge.morphTargetInfluences = mesh.morphTargetInfluences;
      edge.frustumCulled = false; mesh.parent.add(edge);
    }
  }
  scene.add(model.scene);
  const mixer = new T.AnimationMixer(model.scene);
  for (const clip of model.animations) {
    for (const track of clip.tracks) track.times = track.times.map(time => time - 1 / 30);
    clip.duration = 15;
    mixer.clipAction(clip).play();
  }
  mixer.setTime(103 / 30);
  let active = true, last = 0;
  const syncArcade = () => arcade?.setPlaying(active && !document.hidden);
  document.addEventListener('visibilitychange', () => {last = 0; syncArcade();});
  renderer.setAnimationLoop(now => {
    if (document.hidden || !active) return;
    if (last && now-last < 1000 / 60 - 1) return;
    if (last) {
      const dt = Math.min(0.1, (now-last) / 1000);
      mixer.update(dt); fufuMixer?.update(dt); terminal?.advance(dt * 1000);
    }
    if (last) adapt(now - last);
    last = now; renderer.render(scene, camera);
  });
  syncArcade();
  // Integrated GPUs struggle at 1080p with shadows and outlines. Measure real frame
  // intervals and lower the render resolution until frames arrive in time.
  let width = 1, height = 1, scale = 1, sum = 0, count = 0, calm = 0;
  const stats = {fps:0, pixels:''};
  function applySize() {
    const ratio = Math.min(devicePixelRatio, 1920 / width) * scale;
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    stats.pixels = Math.round(width * ratio) + '×' + Math.round(height * ratio);
  }
  function adapt(interval) {
    if (interval > 250) return;
    sum += interval; count++;
    if (count < 45) return;
    const avg = sum / count; sum = count = 0;
    stats.fps = Math.round(1000 / avg);
    if (avg > 21 && scale > .5) { scale = Math.max(.5, scale * .85); calm = 0; applySize(); }
    else if (avg < 17.5 && scale < 1 && ++calm > 6) { scale = Math.min(1, scale * 1.1); calm = 0; applySize(); }
  }
  return {
    stats,
    resize(w, h) { width = w; height = h; applySize(); },
    // Hidden under a clip shot: stop drawing so the GPU stays quiet.
    setActive(value) { active = value; last = 0; syncArcade(); },
  };
}
