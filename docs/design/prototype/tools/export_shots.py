"""Prototype export: phone Actions, camera moves and per-shot room lighting for Three.js.

Run through build.py. Modes:
  performer <out>   review scene 12: Miku, keycaps, phone and chair hinge with the approved Actions
  camera <out> <name> <first> <last> [hold]   sample the active camera of the open review scene
  plate <out> <name> <frame>   render the room lighting from the active camera at one frame
"""
import json
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

args = sys.argv[sys.argv.index("--") + 1:]
mode, out = args[0], Path(args[1]).resolve()
out.mkdir(parents=True, exist_ok=True)
scene = bpy.context.scene
TERMINAL_SCREEN = "直屏 · 27寸平面 · 代码差异"
ARCADE_SCREEN = "CRT · 凸面玻璃与游戏"
FUFU_ROOT = "Fufu · revsworks"
CLIPS = ["定稿 · 普通打字", "定稿 · 拿起手机靠回椅背", "定稿 · 靠椅阅读手机", "定稿 · 拇指回信",
         "定稿 · 放回手机", "定稿 · 松手回到键盘"]


def three_vector(v):
    return [v.x, v.z, -v.y]


def camera_state():
    cam = scene.camera
    m = cam.matrix_world
    q = m.to_quaternion()
    projection = cam.calc_matrix_camera(bpy.context.evaluated_depsgraph_get(),
        x=scene.render.resolution_x, y=scene.render.resolution_y)
    return dict(pos=three_vector(m.translation), forward=three_vector(q @ Vector((0, 0, -1))),
                up=three_vector(q @ Vector((0, 1, 0))), projection=[v for row in projection for v in row])


def export_camera(name, first, last):
    frames = []
    for f in range(first, last + 1):
        scene.frame_set(f)
        state = camera_state()
        lamp = bpy.data.lights.get("展板灯 / 掠墙洗光")
        state["lamp"] = lamp.energy / 5 if lamp else 0
        frames.append(state)
    (out / f"camera-{name}.json").write_text(json.dumps(dict(fps=30, first=first, frames=frames)), "utf8")
    print("CAMERA", name, len(frames))


def export_plate(name, frame):
    scene.frame_set(frame)
    hinge = bpy.data.objects.get("椅背 · 后靠铰轴")
    if hinge and hinge.animation_data:
        # Plates show the chair at rest; the live scene moves it.
        hinge.animation_data.use_nla = False
        hinge.animation_data.action = None
        hinge.rotation_euler = (0, 0, 0)
        hinge.rotation_quaternion = (1, 0, 0, 0)
    for obj in scene.objects:
        if obj.name in ("Miku_V4_mesh",) or obj.name.startswith("手机 · "):
            obj.hide_render = True
    for piece in scene.objects[FUFU_ROOT].children_recursive:
        piece.hide_render = True
    for screen in (TERMINAL_SCREEN, ARCADE_SCREEN):
        tree = scene.objects[screen].active_material.node_tree
        color = tree.nodes["Emission"].inputs["Color"]
        for link in list(color.links):
            tree.links.remove(link)
        color.default_value = (0.006, 0.008, 0.012, 1)
    scene.frame_set(frame)
    info = camera_state()
    (out / f"plate-{name}.json").write_text(json.dumps(info), "utf8")
    r = scene.render
    r.resolution_x, r.resolution_y, r.resolution_percentage = 1920, 1080, 100
    r.image_settings.file_format = 'PNG'
    r.image_settings.color_mode = 'RGB'
    r.filepath = str(out / f"plate-{name}.png")
    bpy.ops.render.render(write_still=True)
    visibility = bpy.data.node_groups["联名椅 · 夜景分档受光"].nodes["人物投影 · 分档受光"].inputs[1]
    visibility.default_value = 0
    r.filepath = str(out / f"plate-{name}-chair.png")
    bpy.ops.render.render(write_still=True)
    print("PLATE", name)


def export_performer():
    character = scene.objects["Miku_V4_mesh"]
    armature = character.find_armature()
    wanted = [bpy.data.actions[n] for n in CLIPS]
    # Keep facial targets addressed by the exported Actions, in their original order.
    used = set()
    for action in wanted:
        for layer in action.layers:
            for strip in layer.strips:
                for bag in strip.channelbags:
                    used.update(fc.data_path for fc in bag.fcurves)
    keys = character.data.shape_keys
    for key in list(keys.key_blocks)[1:][::-1]:
        if key.path_from_id("value") not in used and abs(key.value) < 0.00001:
            character.shape_key_remove(key)
    for mat in character.data.materials:
        mat.node_tree.nodes.clear()
        o = mat.node_tree.nodes.new("ShaderNodeOutputMaterial")
        b = mat.node_tree.nodes.new("ShaderNodeBsdfPrincipled")
        mat.node_tree.links.new(b.outputs[0], o.inputs["Surface"])
    # Phone material colors for a simple live shader in the browser.
    phone_root = scene.objects["手机 · 握持根节点"]
    phone = [phone_root, *phone_root.children_recursive]
    colors = {}
    for obj in phone[1:]:
        for slot in obj.material_slots:
            mat = slot.material
            if not mat or mat.name in colors:
                continue
            color, emit = list(mat.diffuse_color)[:3], 0
            for node in (mat.node_tree.nodes if mat.node_tree else []):
                if node.type == 'BSDF_PRINCIPLED':
                    color = list(node.inputs["Base Color"].default_value)[:3]
                    emit = node.inputs["Emission Strength"].default_value
                elif node.type == 'EMISSION':
                    color, emit = list(node.inputs["Color"].default_value)[:3], node.inputs["Strength"].default_value
            colors[mat.name] = dict(color=color, emit=emit)
    # Export each Action on its own: clear NLA so nothing else is sampled in.
    objs = [armature, character, scene.objects["键帽组"], scene.objects["键帽 · 移印字母"],
            scene.objects["椅背 · 后靠铰轴"], *phone]
    for obj in objs:
        for ad in (obj.animation_data, getattr(getattr(obj.data, "shape_keys", None), "animation_data", None)):
            if ad:
                for track in list(ad.nla_tracks):
                    ad.nla_tracks.remove(track)
                ad.action = None
    for action in bpy.data.actions:
        action.use_fake_user = action in wanted
    bpy.ops.object.select_all(action='DESELECT')
    for obj in objs:
        obj.hide_set(False)
        obj.hide_viewport = False
        obj.select_set(True)
    bpy.context.view_layer.objects.active = armature
    if hasattr(scene, "gltf_action_filter"):
        bpy.ops.scene.gltf2_action_filter_refresh()
        for item in scene.gltf_action_filter:
            item.keep = item.action in wanted
    bpy.ops.export_scene.gltf(filepath=str(out / "performer.glb"), use_selection=True,
        export_animation_mode='ACTIONS', export_force_sampling=True, export_frame_step=1,
        export_def_bones=True, export_morph_normal=False, export_try_sparse_sk=True,
        export_materials='PLACEHOLDER', export_vertex_color='NONE', export_animations=True,
        export_lights=False, export_anim_slide_to_zero=True,
        export_action_filter=hasattr(scene, "gltf_action_filter"))
    meta = dict(phoneMaterials=colors, clips={a.name: dict(frames=list(a.frame_range),
                **{k: a[k] for k in a.keys() if isinstance(a[k], (int, float, str))}) for a in wanted})
    (out / "performer.json").write_text(json.dumps(meta, ensure_ascii=False), "utf8")
    print("PERFORMER ok")


if mode == "performer":
    export_performer()
elif mode == "camera":
    export_camera(args[2], int(args[3]), int(args[4]))
elif mode == "plate":
    export_plate(args[2], int(args[3]))
else:
    raise ValueError(mode)
