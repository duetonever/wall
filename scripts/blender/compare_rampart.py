"""Identical framing, light, exposure and samples, using only reimported GLBs."""
from pathlib import Path
import sys
import bpy
from mathutils import Vector
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT/'.cache/rampart'
OUT = ROOT/'docs/renders/rampart'
VIEWS = {
    'horizon_mountains': [('North', (0,9,11), (0,30,-166), 32), ('Ridgeline', (0,8,8), (131,42,144), 57)],
    'citadel_fortress': [('Portal', (1.1,2.62,-2), (0,2.12,5.46), 34),
                         ('Standard', (5.02,5.6,.25),(3.15,4.86,4.4),31),
                         ('Wall walk', (-3.6,6.68,10.73), (1.34,4.43,8.24), 29)],
    'siege_valley': [('Ward', (6.4,2.87,-3.41),(9,2.06,1),27),
                     ('Boundary', (-12,4.08,-5.75),(-9,1.93,1),32)]
}


def world(v):
    x,y,z = v
    return Vector((x,-z,y))


def render(name):
    width,height = 720,468
    sheet = Image.new('RGB',(2*width,(height+28)*len(VIEWS[name])),'#14202c')
    draw = ImageDraw.Draw(sheet)
    for j,src in enumerate((CACHE/'original',CACHE)):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        scene = bpy.context.scene
        scene.world = bpy.data.worlds.new('Overcast')
        scene.world.color = (.45,.534,.67)
        bpy.ops.import_scene.gltf(filepath=str(src/(name+'.glb')),import_pack_images=True)
        for obj in scene.objects:
            if 'colonly' in obj.name:
                obj.hide_render = True
        bpy.ops.object.light_add(type='SUN')
        sun = bpy.context.object
        sun.rotation_euler = world((.66,-1,.54)).to_track_quat('-Z','Y').to_euler()
        sun.data.energy = 3.2
        sun.data.color = (1,.88,.734)
        sun.data.angle = .105
        bpy.ops.object.camera_add()
        cam = scene.camera = bpy.context.object
        cam.data.clip_end = 600
        scene.render.engine = 'CYCLES'
        scene.cycles.samples = 12
        scene.cycles.seed = 79
        scene.cycles.max_bounces = 3
        scene.cycles.use_denoising = False
        scene.render.resolution_x,scene.render.resolution_y = width,height
        scene.render.resolution_percentage = 100
        scene.render.image_settings.file_format = 'PNG'
        for i,(label,eye,focus,lens) in enumerate(VIEWS[name]):
            cam.location = world(eye)
            cam.rotation_euler = (world(focus)-cam.location).to_track_quat('-Z','Y').to_euler()
            cam.data.lens = lens
            path = CACHE/f'{name}-{i}-{j}.png'
            scene.render.filepath = str(path)
            bpy.ops.render.render(write_still=True)
            x,y = j*width,i*(height+28)
            sheet.paste(Image.open(path),(x,y+28))
            draw.text((x+14,y+6),('0bda15d' if not j else 'PHASE B')+'    /    '+label,fill='white',font_size=14)
    OUT.mkdir(exist_ok=True,parents=True)
    sheet.save(OUT/(name+'.jpg'),quality=92,subsampling=0)


for target in sys.argv[sys.argv.index('--')+1:]:
    render(target)
