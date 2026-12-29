"""Render the old and staged GLBs with identical Cycles studio lighting."""
from pathlib import Path
import sys
import math
import bpy
from mathutils import Vector
from PIL import Image, ImageDraw

root = Path(__file__).resolve().parents[2]
cache = root/'.cache/foreground'
out = root/'docs/renders/foreground'
out.mkdir(exist_ok=True, parents=True)


def aim(obj, point):
    obj.rotation_euler = (Vector(point)-obj.location).to_track_quat('-Z','Y').to_euler()


def render(path, target, rear, close):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.world = bpy.data.worlds.new('Studio')
    scene.world.color = (.31,.35,.41)
    bpy.ops.import_scene.gltf(filepath=str(path),import_pack_images=True)
    scene.frame_set(1)
    for obj in list(scene.objects):
        if obj.type == 'ARMATURE':
            obj.data.pose_position = 'REST'
    bpy.ops.mesh.primitive_plane_add(size=40,location=(0,0,-.003))
    floor = bpy.data.materials.new('Floor')
    floor.diffuse_color = (.085,.095,.112,1)
    bpy.context.object.data.materials.append(floor)
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 8
    scene.cycles.max_bounces = 4
    scene.cycles.use_denoising = False
    scene.render.resolution_percentage = 100
    scene.render.resolution_x,scene.render.resolution_y = 548,622
    scene.render.image_settings.file_format = 'PNG'
    sign = 1 if rear else -1
    for loc,energy,color,size in [((-2.4,sign*3,4.2),510,(1,.82,.67),3.1),
                                   ((1.4,-sign*1.9,3),455,(.65,.8,1),2),
                                   ((3,sign*1.8,2),105,(.85,.9,1),2.5)]:
        bpy.ops.object.light_add(type='AREA',location=loc)
        light = bpy.context.object
        light.data.energy,light.data.color,light.data.size = energy,color,size
        aim(light,(0,0,1))
    hero = path.parent.name in ('knight_warden','wraith_necromancer','wraith_minion')
    bpy.ops.object.camera_add(location=(1.65,sign*4.2,2.22 if hero else 2.65))
    cam = scene.camera = bpy.context.object
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = (1.16 if close else 2.22) if hero else (.98 if close else 2.12)
    if path.parent.name in ('castle_ballista_turret','castle_oil_cauldron'):
        cam.data.ortho_scale = 1.42 if close else 2.91
    aim(cam, (0,0,(1.52 if hero else 1.04) if close else (.99 if hero else .81)))
    scene.render.filepath = str(target)
    bpy.ops.render.render(write_still=True)


for name in sys.argv[sys.argv.index('--')+1:]:
    folder = cache/name
    old, new = folder/'baseline.glb', folder/(name+'.glb')
    sheet = Image.new('RGB',(1096,1304),'#151c24')
    for j,src in enumerate([old,new]):
        for i in range(2):
            path = folder/f'view-{i}-{j}.png'
            render(src,path,i==0 and name in ('knight_warden','wraith_minion','wraith_necromancer'),i==1)
            sheet.paste(Image.open(path),(548*j,30+652*i))
            ImageDraw.Draw(sheet).text((548*j+16,652*i+7),('e42ed22' if not j else 'ATLAS')+
                                       '   /   '+name+('   /   detail' if i else ''),fill='white',font_size=14)
    sheet.save(out/(name+'.jpg'),quality=91,subsampling=0)
