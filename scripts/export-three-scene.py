"""Export the fixed-camera room and the editable ISAO typing action."""
import hashlib
import json
import re
import shutil
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

mode, source_arg, output_arg = sys.argv[sys.argv.index("--") + 1:]
source = Path(source_arg).resolve()
out = Path(output_arg).resolve()
out.mkdir(parents=True, exist_ok=True)
scene = bpy.context.scene
character = scene.objects["Miku_V4_mesh"]
armature = character.find_armature()
scene.frame_set(104)
CHAIR_SHADOW_PLATE = "chair-dark.png"
TERMINAL_SCREEN = "直屏 · 27寸平面 · 代码差异"
ARCADE_SCREEN = "CRT · 凸面玻璃与游戏"
FUFU_ROOT = "Fufu · revsworks"


def uses_arcade_video():
    nodes = scene.objects[ARCADE_SCREEN].active_material.node_tree.nodes
    selector = nodes.get("CRT · 游戏与电台信号源")
    return selector is None or selector.inputs[0].default_value < 0.5


def three_vector(v):
    return [v.x, v.z, -v.y]

def screen_geometry(name):
    panel = scene.objects[name].evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = panel.to_mesh()
    try:
        mesh.calc_loop_triangles()
        uv = mesh.uv_layers.active.data
        positions, texcoords, indices = [], [], []
        vertices = {}
        for triangle in mesh.loop_triangles:
            for loop in triangle.loops:
                vertex = mesh.loops[loop].vertex_index
                coords = tuple(uv[loop].uv)
                key = (vertex, coords)
                if key not in vertices:
                    vertices[key] = len(vertices)
                    positions.extend(three_vector(panel.matrix_world @ mesh.vertices[vertex].co))
                    texcoords.extend(coords)
                indices.append(vertices[key])
        return dict(positions=positions, uv=texcoords, indices=indices)
    finally:
        panel.to_mesh_clear()


def scene_settings():
    camera = scene.camera
    # A Blender camera looks down local -Z with +Y up, like a Three camera.
    rotation = camera.matrix_world.to_quaternion()
    near, far = camera.data.clip_start, camera.data.clip_end
    projection = camera.calc_matrix_camera(bpy.context.evaluated_depsgraph_get(),
        x=scene.render.resolution_x, y=scene.render.resolution_y)
    lights = []
    for obj in scene.objects:
        if obj.type == "LIGHT" and obj.data.energy > 0 and not obj.hide_render:
            # The five numbered area lights illuminate the character in Three.js.
            # Local cabinet and board lights are already in the room plate.
            if obj.data.type == "AREA" and not re.match(r"^0[1-5] ", obj.name):
                continue
            lights.append(dict(name=obj.name, kind=obj.data.type, power=obj.data.energy,
                color=list(obj.data.color), pos=three_vector(obj.matrix_world.translation),
                toward=three_vector(obj.matrix_world.to_quaternion() @ Vector((0, 0, 1)))))
    arcade = None
    if uses_arcade_video():
        arcade = screen_geometry(ARCADE_SCREEN)
        nodes = scene.objects[ARCADE_SCREEN].active_material.node_tree.nodes
        arcade.update(video=Path(bpy.path.abspath(nodes["投币待机 · NIGHT CIRCUIT"].image.filepath)).name,
            glass=Path(bpy.path.abspath(nodes["玻璃 · 表面高光"].image.filepath)).name,
            intensity=nodes["Emission"].inputs["Strength"].default_value)
    # Both the desk and the animated prop use glTF's Y-up axes.
    y_up = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))
    placement = y_up @ scene.objects[FUFU_ROOT].matrix_world @ y_up.transposed()
    info = dict(source=Path(bpy.data.filepath).name, chairShadowPlate=CHAIR_SHADOW_PLATE,
        fufuMatrix=[list(row) for row in placement],
        terminalScreen=screen_geometry(TERMINAL_SCREEN), arcadeScreen=arcade,
        sha256=hashlib.sha256(Path(bpy.data.filepath).read_bytes()).hexdigest(),
        camera=dict(pos=three_vector(camera.matrix_world.translation),
        forward=three_vector(rotation @ Vector((0, 0, -1))),
        up=three_vector(rotation @ Vector((0, 1, 0))), near=near, far=far,
        projection=[list(row) for row in projection]), lights=lights)
    (out / "room.json").write_text(json.dumps(info, ensure_ascii=False), encoding="utf8")


def render_room():
    scene_settings()
    character.hide_render = True
    # The four contact patches on the desk belong to a separate support object.
    for piece in scene.objects[FUFU_ROOT].children_recursive:
        piece.hide_render = True
    # The web player draws the display surface. Keep the bezel and the existing
    # screen light, but clear the old graphic from the projected room plates.
    for name in ([TERMINAL_SCREEN, ARCADE_SCREEN] if uses_arcade_video() else [TERMINAL_SCREEN]):
        tree = scene.objects[name].active_material.node_tree
        color = tree.nodes["Emission"].inputs["Color"]
        for link in list(color.links):
            tree.links.remove(link)
        color.default_value = (0.006, 0.008, 0.012, 1)
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGB'
    scene.render.resolution_percentage = 100
    scene.render.filepath = str(out / "room-light.png")
    bpy.ops.render.render(write_still=True)
    # Keep the camera, local light tint, pigment and stitching identical. Only
    # the chair's authored band selector changes for this second projection.
    group = bpy.data.node_groups["联名椅 · 夜景分档受光"]
    visibility = group.nodes["人物投影 · 分档受光"].inputs[1]
    visibility.default_value = 0
    scene.render.filepath = str(out / CHAIR_SHADOW_PLATE)
    bpy.ops.render.render(write_still=True)


def author_materials():
    from bl_ext.user_default.mmd_tools.core import pmx
    model = pmx.load(str(source / "Miku_V4.pmx"))
    effects = dict(re.findall(r"Obj\[(\d+)\]\s*=\s*shader\\(\w+)\.fx",
        (source / "Miku_V4.emd").read_text(encoding="cp932")))
    specs = {}
    textures = out / "textures"
    textures.mkdir(exist_ok=True)

    def texture(file):
        if not file:
            return None
        dest = textures / (file.stem + ".png")
        if file.suffix.lower() == ".png":
            shutil.copyfile(file, dest)
        elif not dest.exists():
            image = bpy.data.images.load(str(file), check_existing=False)
            if not image.size[0]:
                raise RuntimeError(f"Cannot decode {file}")
            image.filepath_raw = str(dest)
            image.file_format = 'PNG'
            image.save()
            bpy.data.images.remove(image)
        return dest.name

    def indexed(index):
        return texture(Path(model.textures[index].path)) if index >= 0 else None

    for i, mat in enumerate(model.materials):
        group = effects[str(i)].removeprefix("Alt_")
        shaded = group in {"body", "hair", "clo", "clo2", "eye"}
        specs[mat.name] = dict(base=indexed(mat.texture), sphere=indexed(mat.sphere_texture),
            sphereMode=mat.sphere_texture_mode, alpha=mat.diffuse[3], double=mat.is_double_sided,
            edge=mat.edge_size if mat.enabled_toon_edge else 0, edgeColor=list(mat.edge_color),
            cast=mat.enabled_self_shadow_map, receive=mat.enabled_self_shadow,
            toon=indexed(mat.toon_texture) if not mat.is_shared_toon_texture and not shaded else None,
            shd=texture(source / "shader" / (group + "_shd.png")) if shaded else None,
            bias=texture(source / "shader" / (group + "_sb.png")) if shaded else None)
    if list(specs) != [mat.name for mat in character.data.materials]:
        raise ValueError("PMX material slots differ from the animation mesh")
    texture(source / "shader" / "shading_hint.png")
    (out / "materials.json").write_text(json.dumps(specs, ensure_ascii=False), encoding="utf8")


def export_performer():
    author_materials()
    # The editable Action includes the baked curves. The historical review
    # stores those same curves on a separate NLA strip.
    anim = armature.animation_data
    if anim.action and anim.action.asset_data and anim.action.get("独立发束轨道"):
        bag = anim.action.layers[0].strips[0].channelbag(anim.action_slot)
        animated = {fc.data_path for fc in bag.fcurves}
        for prefix, count in [("左马尾 · 连续截面 ", 37), ("右马尾 · 连续截面 ", 37),
                              ("领带 · 连续截面 ", 15), ("刘海 · 弯曲 ", 9)]:
            for i in range(1, count + 1):
                bone = armature.pose.bones[f"{prefix}{i:02d}"]
                if not any(path.startswith(bone.path_from_id() + ".") for path in animated):
                    raise ValueError(f"Missing baked curves for {bone.name}")
    elif any(strip.action and strip.action.name == "发束物理 · 打字循环" and not strip.mute
             for track in anim.nla_tracks if not track.mute for strip in track.strips):
        anim.use_nla = True
    else:
        raise ValueError("Missing the approved baked typing motion")
    scene.frame_set(scene.frame_current)
    # Only keep facial targets addressed by this clip, with their original names and values.
    keys = character.data.shape_keys
    ad = keys.animation_data
    actions = {ad.action} if ad.action else set()
    for track in ad.nla_tracks:
        actions.update(strip.action for strip in track.strips if strip.action)
    paths = {fc.data_path for action in actions for layer in action.layers
        for strip in layer.strips for bag in strip.channelbags for fc in bag.fcurves}
    paths.update(fc.data_path for fc in ad.drivers)
    for key in list(keys.key_blocks)[1:][::-1]:
        if key.path_from_id("value") not in paths and abs(key.value) < 0.00001:
            character.shape_key_remove(key)
    # Shader names in the GLB match the PMX groups; the viewer handles the author textures.
    for mat in character.data.materials:
        mat.node_tree.nodes.clear()
        output = mat.node_tree.nodes.new("ShaderNodeOutputMaterial")
        base = mat.node_tree.nodes.new("ShaderNodeBsdfPrincipled")
        mat.node_tree.links.new(base.outputs[0], output.inputs["Surface"])
    bpy.ops.object.select_all(action='DESELECT')
    for obj in (armature, character, scene.objects["键帽组"], scene.objects["键帽 · 移印字母"]):
        obj.hide_set(False)
        obj.select_set(True)
    bpy.context.view_layer.objects.active = armature
    scene.frame_end = 451
    bpy.ops.export_scene.gltf(filepath=str(out / "typing.glb"), use_selection=True,
        use_active_scene=True, export_animation_mode='SCENE', export_frame_range=True,
        export_force_sampling=True, export_frame_step=1, export_def_bones=True,
        export_morph_normal=False, export_try_sparse_sk=True, export_materials='PLACEHOLDER',
        export_vertex_color='NONE', export_animations=True, export_lights=False)


def export_room_geometry():
    # Combine the visible solid room meshes in world space. Their Goo lighting is
    # sampled projectively from the clean room pass made with this exact camera.
    import numpy as np
    dg = bpy.context.evaluated_depsgraph_get()
    positions = []
    room_triangles, chair_triangles = [], []
    offset = 0
    excluded = {"Miku_V4_mesh", "键帽组", "键帽 · 移印字母", "缓存背景 · 可见范围", TERMINAL_SCREEN}
    if uses_arcade_video():
        excluded.add(ARCADE_SCREEN)
    excluded.update(piece.name for piece in scene.objects[FUFU_ROOT].children_recursive)
    sources = []
    for entry in dg.object_instances:
        obj = entry.object
        if obj.type not in {"MESH", "CURVE", "FONT", "SURFACE"} or obj.hide_render:
            continue
        if obj.original.name in excluded or obj.original.display_type in {"WIRE", "BOUNDS"}:
            continue
        if any(c.hide_render for c in obj.original.users_collection) and not entry.is_instance:
            continue
        mesh = obj.to_mesh()
        try:
            if not mesh or not mesh.polygons:
                continue
            # Clear window panes contribute color in the light pass, not solid depth.
            if any(tag in obj.name for tag in ("玻璃 · 窗", "窗玻璃", "窗面反射", "落地玻璃")):
                continue
            mesh.calc_loop_triangles()
            vertices = np.empty((len(mesh.vertices), 3), dtype=np.float32)
            mesh.vertices.foreach_get("co", vertices.ravel())
            matrix = np.asarray(entry.matrix_world, dtype=np.float32)
            world = vertices @ matrix[:3,:3].T + matrix[:3,3]
            vertices = world[:,[0,2,1]].copy()
            vertices[:,2] *= -1
            indices = np.empty((len(mesh.loop_triangles), 3), dtype=np.int32)
            mesh.loop_triangles.foreach_get("vertices", indices.ravel())
            positions.append(vertices)
            upholstery = any(mat and mat.name.startswith("联名椅面料 · ") for mat in mesh.materials)
            target = chair_triangles if upholstery else room_triangles
            target.append(indices + offset)
            offset += len(vertices)
            sources.append(obj.original.name)
        finally:
            obj.to_mesh_clear()
    # Both receivers use the same vertex buffer and room plate. Separate index
    # ranges let the chair soften the moving shadow without changing the desk.
    import struct
    xyz = np.concatenate(positions).astype("<f4")
    room_indices = np.concatenate(room_triangles)
    chair_indices = np.concatenate(chair_triangles)
    ids = np.concatenate((room_indices, chair_indices)).astype("<u4")
    vertex_bytes, index_bytes = xyz.tobytes(), ids.tobytes()
    size = len(vertex_bytes) + len(index_bytes)
    gltf = dict(asset=dict(version="2.0"), scene=0, scenes=[dict(nodes=[0, 1])],
        nodes=[dict(name="Night room", mesh=0), dict(name="Chair", mesh=1, extras=dict(chairShadow=True))],
        meshes=[dict(primitives=[dict(attributes=dict(POSITION=0), indices=i)]) for i in (1, 2)],
        buffers=[dict(byteLength=size)],
        bufferViews=[dict(buffer=0,byteLength=len(vertex_bytes),target=34962),
            dict(buffer=0,byteOffset=len(vertex_bytes),byteLength=len(index_bytes),target=34963)],
        accessors=[dict(bufferView=0,componentType=5126,count=len(xyz),type="VEC3",
            min=xyz.min(axis=0).tolist(),max=xyz.max(axis=0).tolist()),
            dict(bufferView=1,componentType=5125,count=room_indices.size,type="SCALAR"),
            dict(bufferView=1,byteOffset=room_indices.size * 4,componentType=5125,
                 count=chair_indices.size,type="SCALAR")])
    metadata = json.dumps(gltf,separators=(",",":")).encode()
    metadata += b" " * (-len(metadata) % 4)
    with (out / "room.glb").open("wb") as dest:
        dest.write(struct.pack("<4sII",b"glTF",2,28 + len(metadata) + size))
        dest.write(struct.pack("<I4s",len(metadata),b"JSON") + metadata)
        dest.write(struct.pack("<I4s",size,b"BIN\0") + vertex_bytes + index_bytes)
    print("Room geometry:", len(sources), "objects,", len(ids), "triangles.")


if mode == "materials":
    author_materials()
elif mode == "room":
    export_room_geometry()
    render_room()
elif mode == "settings":
    scene_settings()
elif mode == "performer":
    export_performer()
else:
    raise ValueError(mode)

