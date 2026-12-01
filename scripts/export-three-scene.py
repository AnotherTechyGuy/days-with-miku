"""Export room settings (camera, lights, screens, Fufu placement) and the PMX material table."""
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
TERMINAL_SCREEN = "直屏 · 27寸平面 · 代码差异"
FUFU_ROOT = "Fufu · revsworks"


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
    # Both the desk and the animated prop use glTF's Y-up axes.
    y_up = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))
    placement = y_up @ scene.objects[FUFU_ROOT].matrix_world @ y_up.transposed()
    info = dict(source=Path(bpy.data.filepath).name, fufuMatrix=[list(row) for row in placement],
        terminalScreen=screen_geometry(TERMINAL_SCREEN),
        sha256=hashlib.sha256(Path(bpy.data.filepath).read_bytes()).hexdigest(),
        camera=dict(pos=three_vector(camera.matrix_world.translation),
        forward=three_vector(rotation @ Vector((0, 0, -1))),
        up=three_vector(rotation @ Vector((0, 1, 0))), near=near, far=far,
        projection=[list(row) for row in projection]), lights=lights)
    (out / "room.json").write_text(json.dumps(info, ensure_ascii=False), encoding="utf8")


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


if mode == "materials":
    author_materials()
elif mode == "settings":
    scene_settings()
else:
    raise ValueError(mode)

