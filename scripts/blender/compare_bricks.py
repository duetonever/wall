"""Compare imported near and distance meshes using one shared material set."""
from pathlib import Path
import sys
import bpy
from mathutils import Vector
from PIL import Image, ImageDraw

sys.path.insert(0,str(Path(__file__).resolve().parent))
from brick_distance import ROOT, VARIANTS, CACHE


def load(path):
    bpy.ops.object.select_all(action='DESELECT')
    bpy.ops.import_scene.gltf(filepath=str(path),import_pack_images=True)
    return {o.name:o for o in bpy.context.selected_objects if o.type=='MESH'}


bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.world = bpy.data.worlds.new('Studio')
scene.world.color = (.48,.56,.65)
scene.render.engine = 'CYCLES'
scene.cycles.samples = 12
scene.cycles.max_bounces = 3
scene.cycles.use_denoising = False
scene.render.resolution_x = 984
scene.render.resolution_y = 326
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
bpy.ops.object.light_add(type='SUN',location=(1,-3,4))
sun = bpy.context.object
sun.rotation_euler = (-sun.location).to_track_quat('-Z','Y').to_euler()
sun.data.energy = 3.4
sun.data.color = (1,.86,.68)
sun.data.angle = .15
bpy.ops.object.camera_add(location=(3.5,-6,3.4))
cam = scene.camera = bpy.context.object
cam.rotation_euler = (-cam.location).to_track_quat('-Z','Y').to_euler()
cam.data.type = 'ORTHO'
cam.data.ortho_scale = 4.65
axis = cam.rotation_euler.to_matrix() @ Vector((1,0,0))
assets = ROOT/'godot/assets/props'
distant = load(assets/'brick_distance.glb')
for ob in distant.values():
    ob.hide_render = True
sheet = Image.new('RGB',(1968,1056),'#14202c')
for row in range(3):
    group = list(VARIANTS)[row*3:row*3+3]
    close = []
    for i,key in enumerate(group):
        obj = next(iter(load(assets/(VARIANTS[key]+'.glb')).values()))
        obj.location = distant[key].location = (i-1)*1.55*axis
        close.append(obj)
        original = list(obj.data.materials)
        if key in ('keystone', 'ice_rune'):
            # Keep the baseline light unmasked on the left.
            emission = original[1]
            prior = emission.copy()
            obj.data.materials[1] = prior
            for node in list(prior.node_tree.nodes):
                if node.type == 'TEX_IMAGE':
                    prior.node_tree.nodes.remove(node)
            bsdf = prior.node_tree.nodes.get('Principled BSDF')
            from check_foreground import read
            g, _, _ = read(assets/(VARIANTS[key]+'.glb'))
            sock = bsdf.inputs['Emission Color']
            for link in list(sock.links):
                prior.node_tree.links.remove(link)
            sock.default_value = (*g['materials'][1]['emissiveFactor'], 1)

        for slot,m in enumerate(original):
            copied = m.copy()
            distant[key].data.materials[slot] = copied
            if m==original[0]:
                tree = copied.node_tree
                sock = tree.nodes.get('Principled BSDF').inputs['Base Color']
                tint = tree.nodes.new('ShaderNodeMixRGB')
                tint.blend_type = 'MULTIPLY'
                tint.inputs[0].default_value = 1
                tint.inputs[2].default_value = (.7874,.8175,.869,1)
                tree.links.new(sock.links[0].from_socket,tint.inputs[1])
                tree.links.new(tint.outputs[0],sock)
    for i in (0,1):
        for n,key in enumerate(group):
            close[n].hide_render = bool(i)
            distant[key].hide_render = not bool(i)
        file = CACHE/f'bricks_{row}_{i}.png'
        scene.render.filepath = str(file)
        bpy.ops.render.render(write_still=True)
        sheet.paste(Image.open(file),(984*i,352*row+26))
        ImageDraw.Draw(sheet).text((984*i+12,352*row+6),
            ('Baseline' if not i else '14 m mesh / magnified')+'   /   '+'   /   '.join(group),fill='white',font_size=14)
    for key in group:
        distant[key].hide_render = True
sheet.save(ROOT/'docs/renders/rampart/brick_distance.jpg',quality=92,subsampling=0)
