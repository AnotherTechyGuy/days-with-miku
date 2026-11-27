// Check the exported skin, since a bone can follow its parent even with a frozen bake.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { sceneAssets } from './scene-assets.mjs';
import { AnimationMixer, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

if (!process.argv[2]) {
  const load = async path => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
  const response = await load('../scene/message-response.json');
  const library = await load('../animation/library.lock.json');
  assert.ok(library['actions/' + response.bubbleAction + '.blend']);
  const previews = Object.values(library).map(row => row.preview).filter(Boolean);
  for (const [activity, reaction] of Object.entries(response.reactionByActivity)) {
    assert.ok(library['actions/' + activity + '.blend']);
    assert.ok(library['actions/' + reaction + '.blend']);
    const preview = previews.find(item => item.reaction === reaction);
    assert.ok(preview, 'Missing review for ' + reaction);
    assert.equal((preview.reactionStartFrame - preview.bubbleStartFrame) / preview.fps,
      response.reactionDelaySeconds, 'Refresh the demonstration timing for ' + reaction);
  }
}
const input = process.argv[2] ?? join(await sceneAssets({checkSources: true}), 'typing.glb');
if (!process.argv[2]) {
  const folder = dirname(input);
  const room = JSON.parse(await readFile(join(folder, 'room.json'), 'utf8'));
  if (room.fufuMatrix) {
    assert.ok(room.fufuMatrix.length === 4 && room.fufuMatrix.every(row =>
      row.length === 4 && row.every(Number.isFinite)), 'Invalid Fufu room placement');
    const bytes = await readFile(join(folder, 'fufu-idle.glb'));
    const fufu = await new GLTFLoader().parseAsync(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
    const rig = fufu.scene.getObjectByName('Fufu_Idle');
    assert.ok(rig?.userData.sourceUnitMeters > 0, 'Missing Fufu bind scale');
    assert.ok(fufu.scene.getObjectByName('Fufu_Surface')?.isSkinnedMesh, 'Missing Fufu skin');
    const clip = fufu.animations.find(item => item.name === 'Fufu · 待机');
    const chest = rig.getObjectByName('Chest');
    assert.ok(chest?.isBone && clip?.duration > 0, 'Missing Fufu breathing action');
    const mixer = new AnimationMixer(fufu.scene);
    mixer.clipAction(clip).play();
    mixer.setTime(0);
    const rest = chest.position.clone();
    let travel = 0;
    for (let t = 0; t < clip.duration; t += 1 / 30) {
      mixer.setTime(t);
      travel = Math.max(travel, chest.position.distanceTo(rest));
    }
    assert.ok(travel > 0.0001, 'Fufu chest stays still while the room plays');
    console.log('Fufu idle moves in the released room asset.');
  }
}
const bytes = await readFile(input);
const { scene, animations, parser } = await new GLTFLoader().parseAsync(
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '',
);
const meshes = [];
scene.traverse(object => { if (object.isSkinnedMesh) meshes.push(object); });
const nodes = parser.json.nodes;
// Keycaps and their printed legends are separate meshes. A static second mesh
// leaves the letters floating above the keys even when the hand animates.
for (const name of ['键帽组', '键帽 · 移印字母']) {
  const clip = parser.json.animations.find(animation => animation.name === name);
  const channel = clip?.channels.find(({target}) => target.path === 'weights' && nodes[target.node].name === name);
  assert.ok(channel, 'Missing key animation: ' + name);
  const sampler = clip.samplers[channel.sampler];
  const times = await parser.getDependency('accessor', sampler.input);
  const values = await parser.getDependency('accessor', sampler.output);
  const stride = values.count / times.count;
  assert.ok(Number.isInteger(stride) && stride > 0);
  let travel = 0;
  for (let index = stride; index < values.count; index++) {
    travel = Math.max(travel, Math.abs(values.getX(index) - values.getX(index % stride)));
  }
  assert.ok(travel > 0.1, 'Key animation is static: ' + name);
}
const probes = [
  ['左马尾 · 连续截面 37', '頭'], ['右马尾 · 连续截面 37', '頭'],
  ['领带 · 连续截面 15', '上半身2'], ['刘海 · 弯曲 04', '頭'],
].map(([name, anchorName]) => {
  let best;
  for (const mesh of meshes) {
    const bones = mesh.skeleton.bones;
    const index = bones.findIndex(b => nodes[parser.associations.get(b).nodes].name === name);
    if (index < 0) continue;
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    for (let i = 0; i < skinIndex.count; i++) {
      for (let j = 0; j < skinIndex.itemSize; j++) {
        if (skinIndex.getComponent(i, j) !== index) continue;
        const weight = skinWeight.getComponent(i, j);
        if (weight > (best?.weight ?? 0)) best = { mesh, vertex: i, weight };
      }
    }
  }
  assert.ok(best, 'Missing weighted skin for ' + name);
  const anchor = best.mesh.skeleton.bones.find(b => nodes[parser.associations.get(b).nodes].name === anchorName);
  assert.ok(anchor, 'Missing parent reference for ' + name);
  return { ...best, name, anchor, start: new Vector3(), maxDisplacement: 0 };
});
const mixer = new AnimationMixer(scene);
for (const clip of animations) mixer.clipAction(clip).play();
const point = new Vector3();
for (let frame = 1; frame <= 450; frame++) {
  mixer.setTime(frame / 30);
  scene.updateMatrixWorld(true);
  for (const probe of probes) {
    probe.mesh.getVertexPosition(probe.vertex, point);
    probe.mesh.localToWorld(point);
    probe.anchor.worldToLocal(point);
    if (frame === 1) probe.start.copy(point);
    probe.maxDisplacement = Math.max(probe.maxDisplacement, probe.start.distanceTo(point));
  }
}
for (const probe of probes) {
  assert.ok(probe.maxDisplacement > 0.0001, 'Baked motion is static relative to its parent: ' + probe.name);
  console.log('Baked skin moves:', probe.name);
}
