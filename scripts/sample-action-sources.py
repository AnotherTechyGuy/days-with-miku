"""Read Blender reference poses for the Three.js motion audit, without saving a scene."""
import json
import sys
from math import pi
from pathlib import Path

import bpy
from mathutils import Quaternion

root = Path(__file__).resolve().parents[1]
art = root / "animation"
sys.path.insert(0, str(art / "tools"))
from accessory_stage import stage

out = Path(sys.argv[sys.argv.index("--") + 1])
index = json.loads((art / "library.lock.json").read_text("utf8"))
names = {Path(path).stem: entry["action"] for path, entry in index.items() if path.startswith("actions/")}
result = {"names": list(names), "bones": {}, "props": {}, "cameras": {}}

# These clips bind their body and mirrored accessory channels directly to the rig.
# Read evaluated joint-to-parent transforms, independent of camera and chair placement.
probes = ("上半身", "上半身2", "首", "左手首", "右手首",
          "左马尾 · 连续截面 37", "右马尾 · 连续截面 37", "刘海 · 弯曲 04", "领带 · 连续截面 15")
for key in ("typing", "seated-idle", "headphone-listen", "chin-rest", "recline-and-yawn",
            "handheld-pickup", "handheld-play", "handheld-dock", "sleep-breathing"):
    scene, rig, _, action = stage(art / "actions", key)
    end = int(action.frame_range.y)
    frames = sorted({1, 2, 7, 16, (end + 1) // 2, end - 1, end})
    rows = result["bones"][key] = {}
    for f in frames:
        scene.frame_set(f)
        bones = rig.evaluated_get(bpy.context.evaluated_depsgraph_get()).pose.bones
        rows[f] = {}
        for name in probes:
            bone = bones[name]
            relative = bone.parent.matrix.inverted() @ bone.matrix
            p, q, _ = relative.decompose()
            rows[f][name] = [bone.parent.name, *p, q.x, q.y, q.z, q.w]

    if key.startswith("handheld-"):
        slot = action.slots["OB掌机演出 · 双屏机身"]
        curves = action.layers[0].strips[0].channelbag(slot).fcurves
        loc = [curves.find("location", index=i) for i in range(3)]
        # The machine is authored in room coordinates. Convert Blender Z-up to web Y-up.
        rows = result["props"][key] = []
        for f in range(1, end + 1):
            x, y, z = [curve.evaluate(f) for curve in loc]
            rows.append([x, z, -y])

camera_basis = Quaternion((1, 0, 0), -pi / 2)
for key in ("phone-camera-in", "phone-camera-out", "camera-crt", "camera-achievements"):
    with bpy.data.libraries.load(str(art / "actions" / (key + ".blend"))) as (_, dst):
        dst.actions = [names[key]]
    action, = dst.actions
    curves = action.layers[0].strips[0].channelbag(action.slots[0]).fcurves
    loc = [curves.find("location", index=i) for i in range(3)]
    rot = [curves.find("rotation_quaternion", index=i) for i in range(4)]
    rows = result["cameras"][key] = []
    for f in range(1, int(action.frame_range.y) + 1):
        x, y, z = [curve.evaluate(f) for curve in loc]
        q = camera_basis @ Quaternion([curve.evaluate(f) for curve in rot]).normalized()
        rows.append([x, z, -y, q.x, q.y, q.z, q.w])

out.write_text(json.dumps(result, ensure_ascii=False), "utf8")
