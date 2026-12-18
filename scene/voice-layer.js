import { BufferAttribute } from 'three';

// Keep the mixer's binding width intact. Only the four affected primitives
// need an extra renderer weight for え in the current performer.
export function voiceLayer(model, supplement) {
  const faces = new Map(), additions = new Map(), found = new Set();
  model.scene.traverse(mesh => {
    const keys = mesh.morphTargetDictionary, values = mesh.morphTargetInfluences;
    if (!mesh.isSkinnedMesh || keys?.['あ'] === undefined || faces.has(values)) return;
    const index = model.parser.associations.get(mesh)?.primitives;
    const shape = supplement.primitives[index];
    const extend = !!shape && keys['え'] === undefined;
    if (shape) found.add(String(index));
    if (extend) {
      const g = mesh.geometry;
      if (!g.morphTargetsRelative || g.attributes.position.count !== shape.count ||
          g.morphAttributes.position.length !== values.length) {
        throw Error('语音口型与人物模型不匹配');
      }
      const data = new Float32Array(shape.count * 3);
      for (const [i,x,y,z] of shape.deltas) data.set([x,y,z], 3*i);
      const attr = new BufferAttribute(data, 3);
      attr.name = 'え';
      additions.set(g, attr);
    }
    faces.set(values, {values, keys, extend, base:values.slice()});
  });
  if (!faces.size || found.size !== Object.keys(supplement.primitives).length) {
    throw Error('缺少语音口型所需的人物网格');
  }
  let current, applied = false;
  function play(clip, elapsedSeconds) {
    if (current) return false;
    const {frames, fps, shapes, baseMask} = clip;
    const names = new Set([...Object.keys(shapes), ...Object.keys(baseMask)]);
    const tracks = [];
    for (const {values, keys, extend, base} of faces.values()) {
      for (const name of names) {
        const index = name === 'え' && extend ? base.length : keys[name];
        if (index === undefined) {
          if (name === 'え') continue;
          throw Error('语音动画缺少形态键 ' + name);
        }
        tracks.push({values, index, shape:shapes[name], mask:baseMask[name]});
      }
    }
    current = {frames, fps, tracks, elapsedSeconds};
    return true;
  }
  function sample() {
    // Save the already sampled pose, including touch feedback. Three may skip
    // unchanged mixer tracks on the next tick, so always undo this after draw.
    for (const [geometry, attr] of additions) geometry.morphAttributes.position.push(attr);
    for (const {values, base, extend} of faces.values()) {
      if (current) for (let i=0; i<base.length; i++) base[i]=values[i];
      if (extend) values.push(0);
    }
    if (!current) return;
    applied = true;
    const {elapsedSeconds, fps, frames, tracks} = current;
    const at = elapsedSeconds() * fps;
    if (!Number.isFinite(at) || at < 0) return;
    if (at >= frames - 1) { current = null; return; }
    const i = Math.floor(at), f = at-i;
    const value = curve => curve ? curve[i] + f*(curve[i+1]-curve[i]) : 0;
    for (const {values, index, mask, shape} of tracks) {
      const base = values[index] * (1-value(mask));
      values[index] = base + (1-base)*value(shape);
    }
  }
  function restore() {
    for (const geometry of additions.keys()) geometry.morphAttributes.position.pop();
    for (const {values, base, extend} of faces.values()) {
      if (extend) values.length = base.length;
      if (applied) for (let i=0; i<base.length; i++) values[i]=base[i];
    }
    applied = false;
  }
  return {
    sample, restore,
    controls: {play, stop() { current = null; }, get active() { return !!current; }},
  };
}
