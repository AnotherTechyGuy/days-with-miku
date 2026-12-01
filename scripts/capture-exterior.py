"""Sample the original outdoor collection without window glass or indoor occluders."""
import json
import sys
from pathlib import Path
import bpy
from mathutils import Vector, Matrix
import numpy as np

work=Path(sys.argv[-1])
s=bpy.context.scene
s.frame_set(104)
city=bpy.data.collections["夜城 · 原始几何"]
# Use the author's city instance at its original transform. Keep the authored sky dome and lights.
instance=s.objects["夜城 · 完整三维渲染"]
instance.driver_remove("hide_render")
instance.hide_render=False
for o in s.objects:
    if o==instance or o in set(city.all_objects) or o.type in ("LIGHT","CAMERA"):continue
    if any(c.name.startswith("天空 ·") for c in o.users_collection):continue
    o.driver_remove("hide_render");o.hide_render=True
s.render.use_compositing=False
s.render.image_settings.file_format="PNG"
s.render.image_settings.color_mode="RGB"
s.render.resolution_x=s.render.resolution_y=1280
s.render.resolution_percentage=100
c=s.camera
origin=c.matrix_world.translation.copy()
c.data.lens=18;c.data.sensor_width=36;c.data.sensor_fit="HORIZONTAL"
c.data.shift_x=c.data.shift_y=0
c.data.dof.use_dof=False
directions=[(1,0,0),(-1,0,0),(0,1,0),(0,-1,0),(0,0,1),(0,0,-1)]
poses=[]
for i,d in enumerate(directions):
    c.matrix_world=Matrix.LocRotScale(origin,Vector(d).to_track_quat("-Z","Y"),None)
    bpy.context.view_layer.update()
    proj=c.calc_matrix_camera(bpy.context.evaluated_depsgraph_get(),x=1280,y=1280)
    poses.append(np.array(proj@c.matrix_world.inverted()).tolist())
    s.render.filepath=str(work/f"exterior-{i}.png")
    bpy.ops.render.render(write_still=True)
(work/"exterior.json").write_text(json.dumps({"origin":list(origin),"matrices":poses}),"utf8")
