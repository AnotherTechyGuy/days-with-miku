"""Export the standalone notification prop with its authored pop and collapse."""
import sys
from pathlib import Path
import bpy

art,out=map(Path,sys.argv[sys.argv.index("--")+1:])
with bpy.data.libraries.load(str((art/"actions/message-bubble.blend").resolve())) as (_,data):
    data.collections=["提示 · 果冻气泡"]
    data.actions=["提示 · 屏幕消息气泡"]
scene=bpy.context.scene
collection=data.collections[0]
scene.collection.children.link(collection)
root=collection.objects["消息提示 · 弹出控制"]
root.animation_data_create().action=data.actions[0]
root.animation_data.action_slot=data.actions[0].slots[0]
scene.frame_start,scene.frame_end=map(int,data.actions[0].frame_range)
scene.render.fps=30
scene.frame_set(scene.frame_start)
bpy.ops.object.select_all(action="DESELECT")
for obj in collection.all_objects:
    obj.select_set(True)
    if obj.type!="MESH":continue
    mat=obj.active_material
    tree=mat.node_tree
    shader=next(n for n in tree.nodes if n.type=="BSDF_PRINCIPLED")
    out_node=next(n for n in tree.nodes if n.type=="OUTPUT_MATERIAL")
    tree.links.new(shader.outputs[0],out_node.inputs["Surface"])
bpy.ops.export_scene.gltf(filepath=str((out/"message-bubble.glb").resolve()),use_selection=True,
    export_animation_mode="SCENE",export_frame_range=True,export_force_sampling=True,export_lights=False)
