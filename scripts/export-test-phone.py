"""Export the standalone phone collection in its grip root's local space."""
import sys
from pathlib import Path
import bpy

art,out=map(Path,sys.argv[sys.argv.index("--")+1:])
with bpy.data.libraries.load(str((art/"props/phone.blend").resolve())) as (_, data):
    data.collections=["Miku · 聊天手机"]
collection=data.collections[0]
bpy.context.scene.collection.children.link(collection)
root=collection.objects["手机 · 握持根节点"]
root.location=(0,0,0)
root.rotation_mode="QUATERNION"
root.rotation_quaternion=(1,0,0,0)
bpy.ops.object.select_all(action="DESELECT")
for o in collection.all_objects:
    o.select_set(True)
for mat in {m for o in collection.all_objects if o.type=="MESH" for m in o.data.materials if m}:
    if not mat.node_tree: continue
    # Publish the authored display emission and body pigments as glTF materials.
    nodes=mat.node_tree.nodes
    bsdf=next((n for n in nodes if n.type=="BSDF_PRINCIPLED"),None)
    em=next((n for n in nodes if n.type=="EMISSION"),None)
    if bsdf: continue
    if em:
        p=nodes.new("ShaderNodeBsdfPrincipled")
        color=em.inputs["Color"]
        p.inputs["Emission Color"].default_value=color.default_value
        if color.is_linked:mat.node_tree.links.new(color.links[0].from_socket,p.inputs["Emission Color"])
        p.inputs["Emission Strength"].default_value=em.inputs["Strength"].default_value
        p.inputs["Base Color"].default_value=(0,0,0,1)
        output=next(n for n in nodes if n.type=="OUTPUT_MATERIAL")
        mat.node_tree.links.new(p.outputs[0],output.inputs["Surface"])
bpy.ops.export_scene.gltf(filepath=str((out/"phone.glb").resolve()),use_selection=True,
                         export_animations=False,export_lights=False)
