"""Prepare the three rehearsal Actions against their shared, seated play pose in Goo."""
import json
from math import acos
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

art, out = [Path(p).resolve() for p in sys.argv[sys.argv.index("--") + 1:]]
sys.path.insert(0, str(art / "tools"))
import isao_rig
import sample_motion
import solve_accessories

clips = ("handheld-pickup", "handheld-play", "handheld-dock")
lock = json.loads((art / "library.lock.json").read_text("utf8"))
actions = []
for clip in clips:
    with bpy.data.libraries.load(str(art / "actions" / (clip + ".blend"))) as (_, data):
        data.actions = [lock[f"actions/{clip}.blend"]["action"]]
    actions.append(data.actions[0])

room, rig, mesh = sample_motion.bake.character()
stage = bpy.data.scenes.new("Handheld")
bpy.context.window.scene = stage
stage.render.fps = 30
desk = room.objects["浅 L 形工作台 · 圆角实木"]
shell = room.objects[sample_motion.CHAIR]
gaze = room.objects["视线目标 · 屏幕内的文字"]
for obj in (rig.parent, rig, mesh, gaze, desk, shell):
    stage.collection.objects.link(obj)

def group(name, parent=None, position=(0, 0, 0)):
    obj = bpy.data.objects.new(name, None)
    stage.collection.objects.link(obj)
    obj.parent = parent
    obj.location = position
    obj.rotation_mode = 'QUATERNION'
    return obj

base = group("掌机演出 · 椅脚位移")
seat = group("掌机演出 · 座面旋转", base)
rig.parent.parent = seat
pivot = Vector((0, .15, .52))  # Blender Z-up, the same pivot as the Three.js chair.
hinge = group("掌机演出 · 椅背铰链", group("椅背支点", seat, pivot))
shell.parent = group("靠背网格原点", hinge, -pivot)
console = group("掌机演出 · 双屏机身")
owners = {f"OB{o.name}": o for o in (rig, base, seat, hinge, console, gaze)}
owners["KEKey.004"] = mesh.data.shape_keys

def bind(action):
    for owner in owners.values():
        ad = owner.animation_data_create()
        ad.use_nla = False
        ad.action = None
    for bone in rig.pose.bones:
        bone.matrix_basis = Matrix.Identity(4)
    for slot in action.slots:
        if slot.identifier in owners:
            ad = owners[slot.identifier].animation_data
            ad.action, ad.action_slot = action, slot

def read(bag, path, frame, default):
    values = []
    for j, x in enumerate(default):
        curve = bag.fcurves.find(path, index=j)
        values.append(curve.evaluate(frame) if curve else x)
    return Quaternion(values).normalized() if len(default) == 4 else Vector(values)

def align_body(action, play, frames, seated):
    """Correct the four authored lean controls in proportion to actual hinge travel."""
    def tilt(frame):
        q = read(isao_rig.bag(action, hinge), "rotation_quaternion", frame, (1, 0, 0, 0))
        return 2 * acos(min(1., abs(q.w)))

    upright = tilt(frames[-1] if seated == 1 else 1)
    travel = tilt(seated) - upright
    weights = np.clip([(tilt(f) - upright) / travel for f in frames], 0, 1)
    def wrist(frame):
        stage.frame_set(frame)
        return rig.matrix_world @ rig.pose.bones["右手首"].matrix

    grip = {f: wrist(f).inverted() @ console.matrix_world for f, w in zip(frames, weights) if w > 0}
    source, target = isao_rig.bag(action, rig), isao_rig.bag(play, rig)
    for bone, prop in (("グルーブ", "location"), ("上半身", "rotation_quaternion"),
                       ("上半身2", "rotation_quaternion"), ("首", "rotation_quaternion")):
        path = rig.pose.bones[bone].path_from_id(prop)
        rotating = prop == "rotation_quaternion"
        default = (1, 0, 0, 0) if rotating else (0, 0, 0)
        start, end = read(source, path, seated, default), read(target, path, 1, default)
        delta = start.rotation_difference(end) if rotating else end - start
        samples = [read(source, path, f, default) for f in frames]
        samples = [v @ Quaternion().slerp(delta, float(w)) if rotating else v + delta * float(w)
                   for v, w in zip(samples, weights)]
        isao_rig.put(source, path, samples)
    action.update_tag()
    # Preserve the per-frame grip, including finger travel while docking.
    transforms = []
    for f in frames:
        hand = wrist(f)
        transforms.append(hand @ grip[f] if f in grip else console.matrix_world.copy())
    bag = isao_rig.bag(action, console)
    isao_rig.put(bag, "location", [m.to_translation() for m in transforms])
    rotations = [m.to_quaternion() for m in transforms]
    for a, b in zip(rotations, rotations[1:]):
        b.make_compatible(a)
    isao_rig.put(bag, "rotation_quaternion", rotations)
    action.update_tag()
    return weights

def blend_pose(path, raw, target, influence):
    if path.endswith("rotation_quaternion"):
        return Quaternion(raw).slerp(Quaternion(target), float(influence))
    return (1 - influence) * raw + influence * target

def smooth(t):
    t = np.clip(t, 0, 1)
    return t**3 * (10 + t * (-15 + 6*t))

lengths = [int(a.frame_range.y) for a in actions]
handles = [int(a["独立发束轨道"].frame_range.y) for a in actions]
motions, recline = [], {}
spec = isao_rig.fringe_rig(rig, mesh)
sample_motion.lite(stage, mesh)
for clip, action, n in zip(clips, actions, lengths):
    bind(action)
    if clip != "handheld-play":
        seated = n if clip == "handheld-pickup" else 1
        recline[clip] = align_body(action, actions[1], range(1, n+1), seated)
    print("Capture", clip, flush=True)
    motion, _, back = sample_motion.capture_motion(stage, rig, mesh, 1, n)
    motions.append(motion)

# Simulate one continuous take. Both sides of each join read the very same sample.
offsets = [0, lengths[0]-1, lengths[0]+lengths[1]-2]
total = offsets[2] + lengths[2]
motion = dict(lo=1, hi=total, desk=motions[0]["desk"])
for k in ("A", "H", "C", "mats"):
    motion[k] = np.concatenate([m[k][int(i>0):] for i, m in enumerate(motions)])
motion["ss"] = np.concatenate([o + m["ss"][int(i>0):] for i, (o, m) in enumerate(zip(offsets, motions))])
motion["surf"] = np.concatenate([m["surf"][int(i>0):] for i, m in enumerate(motions)])

out.mkdir(parents=True, exist_ok=True)
with TemporaryDirectory(dir=out) as tmp:
    path = Path(tmp) / "continuous.blend"
    solve_accessories.bake_one(motion, "掌机连续靠姿", 1, total, False, rig, spec, back,
                               np.arange(1, total+1), path)
    with bpy.data.libraries.load(str(path)) as (library, data):
        data.actions = list(library.actions)
    solved = isao_rig.bag(data.actions[0], rig)

    for path in sorted({fc.data_path for fc in solved.fcurves}):
        size = 4 if path.endswith("rotation_quaternion") else 3
        curves = [solved.fcurves.find(path, index=j) for j in range(size)]
        samples = np.array([[fc.evaluate(frame) for fc in curves] for frame in range(1, total+1)])
        take, play, dock = [samples[o:o+n].copy() for o, n in zip(offsets, lengths)]
        # Match both pose and incoming motion at the loop wrap. Release this
        # correction as the original dock motion takes over.
        window = 30
        for i in range(window):
            w = smooth(1 - i / (window-1))
            play[-1-i] = blend_pose(path, play[-1-i], take[-1-i], w)
            dock[i] = blend_pose(path, dock[i], play[i], w)
        play[0] = play[-1] = dock[0] = take[-1]
        for clip, action, values, last in zip(clips, actions, (take, play, dock), handles):
            body = isao_rig.bag(action, rig)
            accessory = isao_rig.bag(action["独立发束轨道"], rig)
            # Retain the original physics until the chair starts to recline,
            # and after the chair comes upright again on the return.
            if clip in recline:
                old = [accessory.fcurves.find(path, index=j) for j in range(size)]
                for i, weight in enumerate(recline[clip]):
                    w = smooth(weight * 4)
                    if w < 1:
                        original = np.array([c.evaluate(i+1) for c in old])
                        values[i] = blend_pose(path, original, values[i], w)
            if size == 4:
                # Blender interpolates quaternion components as separate curves.
                for i in range(1, len(values)):
                    if np.dot(values[i-1], values[i]) < 0:
                        values[i] *= -1
            isao_rig.put(body, path, values)
            # Write the same keys on both tracks; appending a hold before key
            # reduction would stretch nearly constant curves over the extra frames.
            isao_rig.put(accessory, path, values)
            if last > len(values):
                for j, v in enumerate(values[-1]):
                    curve = accessory.fcurves.find(path, index=j)
                    curve.keyframe_points.insert(last, float(v)).interpolation = 'LINEAR'
                    curve.update()
    take, play, dock = [isao_rig.bag(a["独立发束轨道"], rig) for a in actions]
    for curve in take.fcurves:
        key, axis = curve.data_path, curve.array_index
        p = play.fcurves.find(key, index=axis)
        d = dock.fcurves.find(key, index=axis)
        if not curve.evaluate(lengths[0]) == p.evaluate(1) == p.evaluate(lengths[1]) == d.evaluate(1):
            raise ValueError(f"Discontinuous handheld accessory: {key}[{axis}]")
    for clip, action in zip(clips, actions):
        bpy.data.libraries.write(str(Path(tmp)/(clip+".blend")), {action}, fake_user=True, compress=True)
    for clip in clips:
        (Path(tmp)/(clip+".blend")).replace(out/(clip+".blend"))
