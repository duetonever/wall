"""Blender 5.3.1 --background --python-exit-code 1 --python scripts/blender/build_godot_world.py
Optional arguments after -- : --only pbr castle valley qa --force-pbr
All modeling functions take Godot metres. Conversion happens only at Blender's boundary.
"""
import argparse
from collections import defaultdict
import json
import os
from pathlib import Path
import random
import struct
import sys
import tempfile
import zlib
from math import cos, sin, pi, sqrt, atan2, radians, hypot

import bmesh
import bpy
import numpy as np
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / '.cache'
TEX = ROOT / 'godot/assets/textures'
HAVEN = ROOT / 'godot/assets/third_party/polyhaven/textures'
SCANS = {
    'stone_block': 'castle_brick_01', 'stone_trim': 'castle_wall_slates',
    'stone_worn': 'rustic_stone_wall_02', 'brick': 'castle_brick_broken_06',
    'oak': 'dark_wooden_planks', 'iron': 'metal_plate_02',
    'roof_slate': 'grey_roof_tiles_02', 'grass': 'forest_ground_04',
    'dirt_road': 'brown_mud_rocks_01', 'cliff_rock': 'cliff_side',
}
WORLD = ROOT / 'godot/assets/world'
RENDERS = ROOT / 'docs/renders/godot'
SOURCE = CACHE / 'godot_blend/world_source.blend'
os.environ.setdefault('OPTIX_CACHE_PATH', str(CACHE))
BAYS = dict(L=-6.3, C=0., R=6.3)
PIERS = (-9.45, -3.15, 3.15, 9.45)
F, G, H = .17, 4.37, 8.57
FLOOR_Y, WALL_Z, BAY_WIDTH, BRICK_HEIGHT = 3.77, 5.80, 4.65, .54
BAY_TOP = FLOOR_Y+4*BRICK_HEIGHT
LIMITS = {'citadel_fortress': 65_000_000, 'siege_valley': 45_000_000}
TAU = 2*pi
# sRGB swatch, roughness, metallic, repeat in metres
LIB = {
    'stone_block': ((148, 146, 141), .78, 0, 2),
    'stone_trim': ((194, 180, 153), .64, 0, 2),
    'stone_worn': ((116, 119, 122), .86, 0, 2),
    'brick': ((176, 149, 123), .76, 0, 1),
    'oak': ((120, 74, 44), .68, 0, 2),
    'iron': ((81, 89, 101), .42, .82, 2),
    'roof_slate': ((53, 78, 105), .52, .08, 2),
    'grass': ((103, 128, 66), .94, 0, 4),
    'dirt_road': ((159, 125, 88), .91, 0, 4),
    'cliff_rock': ((106, 105, 101), .88, 0, 4),
}


def png(path, array, srgb=False):
    """Encode byte samples directly, bypassing Blender view/color transforms."""
    def chunk(tag, data):
        return struct.pack('>I', len(data))+tag+data+struct.pack('>I', zlib.crc32(tag+data))
    a = np.clip(array, 0, 255).round().astype('uint8')
    height,width,_ = a.shape
    # Lossless PNG Sub filter.
    a[:,1:] = a[:,1:]-a[:,:-1]
    rows = np.pad(a.reshape(height,-1),((0,0),(1,0)),constant_values=1).tobytes()
    data = chunk(b'IHDR',struct.pack('>2I5B',width,height,8,2,0,0,0))
    data += chunk(b'sRGB', b'\0') if srgb else chunk(b'gAMA', struct.pack('>I', 100000))
    path.write_bytes(b'\x89PNG\r\n\x1a\n'+data+chunk(b'IDAT', zlib.compress(rows, 9))+chunk(b'IEND', b''))


def texture_path(name,tag):
    scan = SCANS[name]
    path = HAVEN/scan/f'{scan}_{tag}.jpg'
    return path if path.is_file() else TEX/f'{name}_{tag}.png'


def bake_tiles(force):
    y, x = (np.indices((2048, 2048), dtype='f')+.5)/2048
    for i, (name, (color, rough, metal, _)) in enumerate(LIB.items()):
        paths = [TEX/f'{name}_{tag}.png' for tag in ('basecolor', 'normal', 'orm')]
        def cached(p,side):
            if not p.is_file():
                return False
            with p.open('rb') as file:
                return file.read(26)[16:]==struct.pack('>IIBB',side,side,8,2)
        if not force and all(texture_path(name,tag).suffix=='.jpg' or cached(p,n)
                             for tag,p,n in zip(('basecolor','normal','orm'),paths,(2048,2048,1024))):
            print('Cached', name)
            continue
        print('Baking', name, flush=True)
        rng = np.random.default_rng(713+i)

        def noise(nx, ny=None):
            # Periodic value noise with smooth derivatives across the wrap.
            ny = ny or nx
            grid = rng.random((ny, nx), dtype='f')*2-1
            u, v = x*nx, y*ny
            a, b = u.astype('i'), v.astype('i')
            c, d = (a+1) % nx, (b+1) % ny
            u, v = u-a.astype('f'), v-b.astype('f')
            u, v = u*u*(3-2*u), v*v*(3-2*v)
            return ((grid[b,a]*(1-u)+grid[b,c]*u)*(1-v)
                    +(grid[d,a]*(1-u)+grid[d,c]*u)*v).astype('f')

        broad = noise(5)*.6+noise(13)*.4
        grain = noise(37)*.48+noise(97)*.31+noise(241)*.21
        dust = noise(324)
        tint = np.zeros_like(x)
        relief = grain*3.4+dust*.19
        tone = broad*.15+grain*.21+dust*.023
        cavity = np.zeros_like(x)
        if name.startswith('stone') or name in ('brick', 'roof_slate'):
            nx, ny = {'roof_slate':(7,10), 'stone_trim':(2,3), 'brick':(4,8)}.get(name, (3,5))
            warp = .001 if name in ('stone_trim','roof_slate') else .006
            v = (y+warp*(grain+.23*dust))*ny
            u = (x+warp*(broad+.46*grain))*nx + (np.floor(v) % ny % 2)*.5
            edge = np.minimum((.5-abs(u%1-.5))/nx, (.5-abs(v%1-.5))/ny)
            cavity = np.clip(1.31-edge*(140 if ny>=8 else 88), 0, 1)
            variation = rng.uniform(-.125,.125,(ny,nx))[np.floor(v).astype(int)%ny,np.floor(u).astype(int)%nx]
            tone += variation+.07*np.exp(-((edge-.012)*180)**2)
            relief -= (13+3*grain)*cavity
            relief += 1.5*np.exp(-((edge-.016)*145)**2)
            tint = .09*broad+.05*variation
            if name == 'roof_slate':
                relief += (v%1)*11
                tint -= .57*np.clip(2*broad+grain+.55*cavity-.55,0,1)
                tone += (v%1-.5)*.36
        elif name == 'oak':
            knots = np.zeros_like(x)
            for j in range(6):
                d = np.hypot((x-j/6+.5)%1-.5,((y-rng.random()+.5)%1-.5)*.44)
                knots += np.exp(-d*d*610)*(1+.18*np.cos(410*d))
            rings = np.sin(TAU*(58*x+noise(13,3)*1.35+broad+knots*1.8))
            tone -= .43*knots
            cavity = np.clip(1-abs((x*6+.5)%1-.5)*23,0,1)
            tone += rings*.105+noise(133,5)*.25
            relief += rings*.98-8*cavity-2*knots
        elif name == 'grass':
            blades = noise(280,89)
            tint = .27*broad+.05*blades
            tone += blades*.27+grain*.21
            relief += blades*1.2
        elif name == 'cliff_rock':
            seams = abs(noise(8)+.13*grain)
            cavity = np.clip(1-12*seams,0,1)*.65
            relief += 27*seams
            tone += .19*broad
        elif name == 'dirt_road':
            pebbles = np.maximum(0,noise(136)-.49)
            tone += .47*pebbles
            relief += 5*pebbles-1.6*abs(noise(13,4))
        elif name == 'iron':
            tone += noise(5,220)*.065
            pits = np.maximum(0,noise(52)+.2*grain-.24)
            tone -= .24*pits
            relief = relief*.38-6*pits**1.6
        # Image rows run down, tangent +V runs up.
        dx, dy = [(np.roll(relief,-1,k)-np.roll(relief,1,k))*.5 for k in (1,0)]
        n = np.stack((-dx,dy,np.ones_like(dx)),axis=2)
        n /= np.linalg.norm(n,axis=2,keepdims=True)
        rgb = (1+tone-.49*cavity)[:,:,None]*np.array(color,dtype='f')
        rgb[:,:,0] += 32*tint
        rgb[:,:,2] -= 39*tint
        png(paths[0],rgb,True)
        png(paths[1], (1+n)*127.5)
        orm = np.stack((1-.52*cavity,rough+.13*grain+.07*broad,
                                np.full_like(x,metal)),axis=2)*255
        png(paths[2],orm.reshape(1024,2,1024,2,3).mean(axis=(1,3)))


def cycles(scene):
    scene.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    for backend in ('OPTIX','CUDA'):
        try:
            devices = prefs.get_devices_for_type(backend)
            if any(d.type == backend for d in devices):
                prefs.compute_device_type = backend
                for d in devices:
                    d.use = d.type == backend
                scene.cycles.device = 'GPU'
                print('Cycles device:', backend, flush=True)
                return
        except (RuntimeError, TypeError, AttributeError) as exc:
            print(exc)
    scene.cycles.device = 'CPU'
    print('Cycles device: CPU')


def main():
    parser = argparse.ArgumentParser()
    jobs = ('pbr','castle','valley','qa')
    parser.add_argument('--only', choices=jobs, nargs='+', default=jobs)
    parser.add_argument('--force-pbr', action='store_true')
    parser.add_argument('--hero-qa',action='store_true',help='Limit QA to castle day, dusk and WallBay')
    args = parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])
    for folder in (TEX,WORLD,RENDERS,SOURCE.parent):
        folder.mkdir(parents=True, exist_ok=True)
    bake_tiles(args.force_pbr)
    if set(args.only) != {'pbr'}:
        build(set(args.only),args.hero_qa)



STONE, TRIM, DARK, WOOD, ROCK = 'stone_block','stone_trim','stone_worn','oak','cliff_rock'
SLATE = 'roof_slate'
COL = 'proxy'
MATS = {}
CC0 = {}
# Linear-light constants for heraldry, foliage tints, and luminous inlays.
ACCENTS = {
    'cast': ((.077,.088,.113),.87,0),
    'bronze': ((.48,.196,.064),.73,0),
    'ember_coal': ((1,.059,.004),0,2),
    'gilt': ((.87,.465,.095), .58, 0),
    'crimson': ((.49,.015,.026),0,0),
    'shadow': ((.017,.025,.04),0,0),
    'fire': ((1,.235,.024),0,7),
    'cyan': ((.04,.82,1),0,3),
    'violet': ((.45,.14,1),0,3),
    'amber': ((1,.47,.092),0,1.8),
}
TINT = {'fir':(.24,.57,.48),'pine':(.18,.47,.52),'leaf':(.65,.97,.69),'moss':(.44,.64,.38)}


def xyz(p):
    return Vector((p[0],-p[2],p[1]))


def material(key):
    if key in MATS:
        return MATS[key]
    m = MATS[key] = bpy.data.materials.new(key)
    tree = m.node_tree
    new, link = tree.nodes.new, tree.links.new
    bs = tree.nodes.get('Principled BSDF')
    if key in ACCENTS:
        rgb, metal, strength = ACCENTS[key]
        bs.inputs['Base Color'].default_value = (*rgb,1)
        bs.inputs['Metallic'].default_value = metal
        bs.inputs['Emission Color'].default_value = (*rgb,1)
        bs.inputs['Emission Strength'].default_value = strength
        return m
    name = 'grass' if key in TINT else key

    def image(tag, y):
        node = new('ShaderNodeTexImage')
        node.location = (-1000,y)
        node.image = bpy.data.images.load(str(texture_path(name,tag)),check_existing=True)
        if tag != 'basecolor':
            node.image.colorspace_settings.name = 'Non-Color'
        return node.outputs[0]

    color = image('basecolor',600)
    if name in (STONE,TRIM,DARK):
        tint = new('ShaderNodeMix')
        tint.location = (-550,600)
        tint.data_type, tint.blend_type = 'RGBA','MULTIPLY'
        tint.inputs[0].default_value = 1
        link(color,tint.inputs[6])
        tint.inputs[7].default_value = (.86,.89,.94,1)
        color = tint.outputs[2]
    link(color,bs.inputs['Base Color'])
    norm = new('ShaderNodeNormalMap')
    norm.location = (-550,-380)
    link(image('normal',-380),norm.inputs['Color'])
    link(norm.outputs[0],bs.inputs['Normal'])
    split = new('ShaderNodeSeparateColor')
    split.location = (-550,100)
    link(image('orm',100),split.inputs[0])
    link(split.outputs[1],bs.inputs['Roughness'])
    link(split.outputs[2],bs.inputs['Metallic'])
    group = bpy.data.node_groups.get('glTF Material Output')
    if not group:
        group = bpy.data.node_groups.new('glTF Material Output','ShaderNodeTree')
        group.interface.new_socket(name='Occlusion',in_out='INPUT',socket_type='NodeSocketFloat')
    ao = new('ShaderNodeGroup')
    ao.node_tree, ao.location = group, (-300,360)
    link(split.outputs[0],ao.inputs['Occlusion'])
    return m


def load_cc0():
    for name in ('rock_single_A','fence_wood_straight','rubble_large'):
        path = (CACHE/'cc0/kaykit_dun/rubble_large.gltf.glb' if name=='rubble_large'
                else ROOT/'src/assets'/f'{name}.glb')
        bpy.ops.import_scene.gltf(filepath=str(path))
        obj = next(o for o in bpy.context.selected_objects if o.type=='MESH')
        points = [obj.matrix_world@v.co for v in obj.data.vertices]
        low = min(v.z for v in points)
        CC0[name] = ([(v.x,v.z-low,-v.y) for v in points],
                     [tuple(f.vertices) for f in obj.data.polygons])
        for obj in list(bpy.context.selected_objects):
            bpy.data.objects.remove(obj, do_unlink=True)


class Model:
    """Batch geometry by architectural section and material, retaining smooth ground seams."""
    def __init__(self,name):
        self.name = name
        self.collection = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(self.collection)
        self.section = name
        self.data = defaultdict(lambda: ([],[]))
        self.lights = []

    def socket(self,tag,p):
        obj = bpy.data.objects.new('Socket_'+tag,None)
        self.collection.objects.link(obj)
        obj.location = xyz(p)
        obj.empty_display_size = .28

    def mesh(self,mat,points,faces,bevel=0):
        section = self.name if mat == COL else self.section
        vs, fs = self.data[section,mat,bevel]
        offset = len(vs)
        vs.extend(xyz(p) for p in points)
        fs.extend(tuple(offset+i for i in face) for face in faces)

    def prism(self,m,outline,step,b=0):
        # Convex outline extruded along step. Orient cap and side faces outward.
        a,d,e = map(Vector,outline[:3])
        if (d-a).cross(e-a).dot(Vector(step))<0:
            outline = outline[::-1]
        n = len(outline)
        pts = list(outline)+[Vector(p)+Vector(step) for p in outline]
        faces = [tuple(reversed(range(n))),tuple(range(n,2*n))]
        faces.extend((i,(i+1)%n,n+(i+1)%n,n+i) for i in range(n))
        self.mesh(m,pts,faces,b)

    def box(self,m,x,y,z,w,h,d,b=0,solid=False):
        self.prism(m,[(x+i*w/2,y+j*h/2,z-d/2) for i,j in
                      ((-1,-1),(1,-1),(1,1),(-1,1))],(0,0,d),b)
        if solid:
            self.box(COL,x,y,z,w,h,d)

    def round(self,m,x,y,z,r,h,top=None,n=8,phase=pi/8):
        top = r if top is None else top
        pts = [(x+radius*cos(TAU*i/n+phase),level,z+radius*sin(TAU*i/n+phase))
               for radius,level in ((r,y),(top,y+h)) for i in range(n)]
        faces = [tuple(range(n)),tuple(reversed(range(n,n*2)))]
        faces.extend((i,n+i,n+(i+1)%n,(i+1)%n) for i in range(n))
        self.mesh(m,pts,faces)

    def beam(self,m,start,end,w,d=None):
        a,v = Vector(start),Vector(end)-Vector(start)
        u = v.cross(Vector((0,0,1)) if abs(v.normalized().z)<.95 else Vector((1,0,0))).normalized()
        t = v.cross(u).normalized()
        self.prism(m,[a+u*i*w/2+t*j*(d or w)/2 for i,j in
                      ((-1,-1),(1,-1),(1,1),(-1,1))],v)

    def instance(self,key,p,s,angle,m):
        pts,faces = CC0[key]
        verts = [(p[0]+s*(x*cos(angle)-z*sin(angle)),p[1]+s*y,
                  p[2]+s*(z*cos(angle)+x*sin(angle))) for x,y,z in pts]
        self.mesh(m,verts,faces)

    def finish(self):
        for (section,m,b),(verts,faces) in self.data.items():
            if not faces:
                continue
            name = section if m=='water' else section+('-colonly' if m==COL else '_'+m)
            geo = bpy.data.meshes.new(name)
            geo.from_pydata(verts,[],faces)
            if b or any(len(f)>4 for f in faces):
                bm = bmesh.new()
                bm.from_mesh(geo)
                if b:
                    bmesh.ops.bevel(bm,geom=list(bm.edges),offset=b,segments=1,
                                    affect='EDGES',clamp_overlap=True)
                bmesh.ops.triangulate(bm,faces=[f for f in bm.faces if len(f.verts)>4])
                bm.to_mesh(geo)
                bm.free()
            geo.update()
            obj = bpy.data.objects.new(name,geo)
            self.collection.objects.link(obj)
            if m==COL:
                obj.hide_render = True
                obj.display_type = 'WIRE'
                continue
            # Valley ruins and paving reuse one weathered atlas with stone-specific tints.
            quarry=self.name=='siege_valley' and m in (STONE,DARK,TRIM)
            geo.materials.append(material(TRIM if quarry else m))
            if m in ACCENTS:
                if m=='crimson' and section not in ('EastWatch','WestWatch','Belfry'):
                    for face in geo.polygons:
                        face.use_smooth=True
                continue
            uv = geo.uv_layers.new(name='UVMap')
            unit = LIB['grass' if m in TINT else m][3]
            if section.startswith(('Oak','Fir')):
                unit *= .19
            for face in geo.polygons:
                axis = max(range(3),key=lambda i:abs(face.normal[i]))
                u,v = ((1,2),(0,2),(0,1))[axis]
                sign = -1 if face.normal[axis]*(-1 if axis==1 else 1)<0 else 1
                for k in face.loop_indices:
                    p = geo.vertices[geo.loops[k].vertex_index].co
                    uv.data[k].uv = (sign*p[u]/unit,p[v]/unit)
                face.use_smooth = section.startswith('Basin')
            attr = geo.color_attributes.new(name='Patina',type='BYTE_COLOR',domain='POINT')
            geo.color_attributes.active_color = attr
            base = TINT.get(m,(1,1,1))
            if quarry:
                base={DARK:(.36,.409,.51),STONE:(.62,.66,.78),TRIM:(1,1,1)}[m]
            for i,vert in enumerate(geo.vertices):
                x,y,z = vert.co
                stain = (.5+.26*sin(x*2.5+y)+.24*cos(y*3+z*2))*(.21 if z<1 else .125)
                if m=='dirt_road':
                    stain += .26*smooth((abs(x)-6.8)/2.4)+.09*sin(2*x+.63*sin(y*.22))
                elif m=='grass':
                    stain += .29*(.5+.5*cos(.64*x+sin(.31*y))*sin(.4*y))
                attr.data[i].color = (*(c*(1-stain*f) for c,f in zip(base,(1,.68,1.1))),1)
        self.data.clear()
        return self

    def export(self):
        bpy.ops.object.select_all(action='DESELECT')
        for o in self.collection.objects:
            o.select_set(True)
        path = WORLD/(self.name+'.glb')
        # AUTO passes existing JPEG bytes through regardless of export quality.
        # Encode temporary 2K copies and restore the originals for QA and the .blend.
        images = {n.image for o in self.collection.objects if o.type=='MESH'
                  for m in o.data.materials for n in m.node_tree.nodes
                  if n.type=='TEX_IMAGE' and n.image.file_format=='JPEG'}
        originals = {im:im.filepath_raw for im in images}
        for im in originals:
            assert tuple(im.size)==(2048,2048),im.name
        with tempfile.TemporaryDirectory() as folder:
            self.write_glb(path)
            if path.stat().st_size > LIMITS[self.name]:
                try:
                    for quality in (84, 76, 68):
                        for im, source in originals.items():
                            im.filepath_raw = source
                            im.reload()
                            _ = im.pixels[0]
                            target = str(Path(folder)/Path(source).name)
                            im.filepath_raw = target
                            im.file_format = 'JPEG'
                            im.save(quality=quality)
                        self.write_glb(path)
                        if path.stat().st_size <= LIMITS[self.name]:
                            break
                finally:
                    for im, source in originals.items():
                        im.filepath_raw = source
                        im.reload()
            validate(path, Path(folder))

    def write_glb(self,path):
        bpy.ops.export_scene.gltf(filepath=str(path),export_format='GLB',export_yup=True,
            export_image_format='AUTO',use_selection=True,export_animations=False,
            export_vertex_color='ACTIVE',export_tangents=True,export_meshopt_compression_enable=False,
            export_draco_mesh_compression_enable=False,export_use_gltfpack=False)


def profile(a,m,x,y,z,levels,n=16,phase=0):
    """Turn a radial cross section, ordered from the foot upwards."""
    pts=[(x+r*cos(phase+TAU*i/n),y+h,z+r*sin(phase+TAU*i/n))
         for h,r in levels for i in range(n)]
    faces=[(k+i,k+i+n,k+(i+1)%n+n,k+(i+1)%n)
           for k in range(0,len(pts)-n,n) for i in range(n)]
    if levels[0]!=levels[-1]:
        faces.extend([tuple(range(n)),tuple(reversed(range(len(pts)-n,len(pts))))])
    a.mesh(m,pts,faces)


def rod(a,m,path,width):
    for p,q in zip(path,path[1:]):
        a.beam(m,p,q,width)


def ring(a,m,x,y,z,r,w,n=12):
    rod(a,m,[(x+r*cos(TAU*i/n),y+r*sin(TAU*i/n),z) for i in range(n+1)],w)


def arch(a,x,y,z,r,rise,depth,t,mat=TRIM,segments=13):
    for i in range(segments):
        key=i==segments//2
        def wedge(gap,lip):
            points=[]
            for j,out in ((i,0),(i+1,0),(i+1,1),(i,1)):
                angle=pi*(j+(gap if j==i else -gap))/segments
                extra=out*t*(1.26 if key else 1)
                points.append((x+(r+extra)*cos(angle),y+(rise+extra)*sin(angle),z-depth/2-.04*key-lip))
            return points
        a.prism(mat,wedge(.012,.07*key),(0,0,depth+.22*key),min(.032,t*.12))
        if r>1.5:
            a.prism(COL,wedge(0,0),(0,0,depth+.08*key))
        for side in (-1,1):
            pts=[(u+.035*(u-x),v+.035*(v-y),z+side*(depth/2+.04*key+.07*key))
                 for u,v,_ in wedge(.052,0)]
            if a.section=='Ford':
                # Knock a different corner off each exposed bridge stone.
                corner=(i+side)%4
                p=Vector(pts[corner])
                pts[corner:corner+1]=[p.lerp(Vector(pts[(corner+d)%4]),.14+.09*cos(i+d))
                                      for d in (-1,1)]
            a.prism(DARK if not key else mat,pts,(0,0,side*(.063+.055*key)),.016)


def window(a,x,y,z,r=.34,h=1.32):
    # Paired cusped lights set behind a carved archivolt.
    def lancet(cx,b,w,rise,depth,m):
        for side in (-1,1):
            path=[(cx+side*w*(1-v**1.82),b+rise*v,z-depth) for v in np.linspace(0,1,9)]
            rod(a,m,path,.094 if m==TRIM else .047)
    a.box('shadow',x,y+h*.5,z,2*r,h,.076)
    a.prism('shadow',[(x-r,y+h,z-.04),(x+r,y+h,z-.04),(x+.77*r,y+h+.63*r,z-.04),
                      (x,y+h+1.49*r,z-.04),(x-.77*r,y+h+.63*r,z-.04)],(0,0,.07))
    for s in (-1,1):
        cx=x+s*.45*r
        a.box(TRIM,x+s*(r+.06),y+h/2,z-.034,.16,h,.27,.021)
        for dy in (.07,h-.07):
            a.box(TRIM,x+s*(r+.06),y+dy,z-.055,.24,.13,.34,.018)
        a.box('amber',cx,y+h*.49,z-.056,.73*r,.89*h,.024)
        a.prism('amber',[(cx+i*r,y+h*j,z-.068) for i,j in
                ((-.365,.93),(.365,.93),(.24,1.04),(0,1.11),(-.24,1.04))],(0,0,.022))
        lancet(cx,y+h*.93,.42*r,h*.215,.116,DARK)
        for j in range(4):
            for side in (-1,1):
                rod(a,'iron',[(cx+side*(k%2)*r*.352,y+h*(.07+.21*j+.105*k),z-.089)
                              for k in range(3)],.018)
        a.box(DARK,cx+s*.407*r,y+.49*h,z-.112,.042,h*.92,.11)
    a.box(TRIM,x,y+.5*h,z-.121,.072,h,.137,.009)
    lancet(x,y+h,r+.055,r*1.67,.134,TRIM)
    lancet(x,y+h,r+.174,r*1.96,.075,TRIM)
    cy=y+h+.578*r
    ring(a,TRIM,x,cy,z-.133,.38*r,.055,20)
    for j in range(4):
        cx,dy=x+.178*r*cos(j*pi/2),cy+.178*r*sin(j*pi/2)
        ring(a,'gilt',cx,dy,z-.146,.155*r,.026,10)
        a.box('amber',cx,dy,z-.076,.199*r,.199*r,.03)
    a.box(TRIM,x,y,z-.067,2*r+.5,.16,.46,.025)
    a.box(DARK,x,y-.115,z,2*r+.27,.12,.29,.019)


def banner(a,x,y,z,w=1.1,h=2.7):
    a.box('iron',x,y,z,w+.5,.078,.083,.012)
    def cloth(u,v,d=0):
        length=h*(.8+.2*abs(2*u))
        wave=.057*sin(19*u+2*v)+.029*sin(33*u-3*v)
        return (x+w*(u+.055*v*v*sin(4*v)),y-v*length,
                z-.065-.19*sin(2.72*v)+wave*(.6+v)-d)
    n=24
    pts=[cloth(i/n-.5,j/18) for j in range(19) for i in range(n+1)]
    faces=[(k,k+1,k+n+2,k+n+1) for k in range(18*(n+1)) if k%(n+1)!=n]
    # The exported fabric is already double-sided.
    a.mesh('crimson',pts,faces)
    for side in (-1,1):
        end=x+side*(w/2+.18)
        ring(a,'gilt',end,y,z,.089,.039)
        rod(a,'gilt',[cloth(side*.459,i/18,.024) for i in range(19)],.034)
        tip=cloth(side*.465,.988)
        profile(a,'gilt',*tip,[(-.24,.054),(-.08,.025),(-.05,.047),(0,.026)],8)
        for j in range(3):
            ring(a,'gilt',x+side*w*(.095+j*.17),y-.036,z-.034,.066,.023,8)
    rod(a,'gilt',[cloth(i/24-.5,.967,.023) for i in range(25)],.037)
    def badge(u,v):
        return cloth(u,(.36+v*w/h)/(.8+.4*abs(u)),.102)
    for i in range(16):
        ang=i*pi/8
        points=[badge(r*cos(ang+t),r*sin(ang+t)) for t,r in
                ((-.178,.104),(0,.363 if i%2==0 else .248),(.178,.104))]
        a.prism('gilt',points,(0,0,.045))
    cx,cy,cz=badge(0,0)
    a.prism('gilt',[(cx+.126*w*cos(j*pi/10),cy+.126*w*sin(j*pi/10),cz-.05)
                     for j in range(20)],(0,0,.1),.018)


def merlons(a,x,y,z,length,along_z=False):
    n = max(2,round(length/1.38))
    def part(m,offset,cy,w,h,d,b=0):
        if along_z:
            a.box(m,x,cy,z+offset,d,h,w,b)
        else:
            a.box(m,x+offset,cy,z,w,h,d,b)
    part(STONE,0,y+.235,length,.47,.46)
    part(TRIM,0,y+.43,length+.04,.14,.55,.018)
    part(COL,0,y+.52,length,1.04,.45)
    for i in range(n):
        u = ((i+.5)/n-.5)*length
        for j in range(3):
            part(DARK if j==0 else TRIM,u,y-.61+.23*j,.31+.092*j,.244,.62+.189*j,.022)
        part(STONE,u,y+.81,.78,.67,.49,.038)
        part(TRIM,u,y+1.16,.86,.12,.58,.018)


def brazier(a,x,y,z,i):
    a.socket(f'Brazier_{i:02}',(x,y,z))
    a.box('iron',x,y+.57,z+1.05,.21,1.25,.18,.03)
    rod(a,'iron',[(x,y+v,z+d) for d,v in
        ((1.12,.13),(.79,.57),(.38,.92),(0,1.05),(-.17,.96),(-.19,.83),(-.11,.76),(0,.81))],.087)
    rod(a,'iron',[(x,y+.48+.236*cos(u),z+.7+.236*sin(u))
                  for u in np.linspace(0,5.6,15)],.048)
    profile(a,'iron',x,y,z,[(-.49,.075),(-.41,.21),(-.29,.26),(-.26,.27)],12)
    for v,r in ((-.39,.25),(-.14,.416),(-.026,.482)):
        profile(a,'gilt',x,y,z,[(v-.036,r-.015),(v,r),(v+.033,r-.01),
                (v+.033,r-.044),(v-.036,r-.015)],16)
    for j in range(12):
        u=TAU*j/12
        rod(a,'iron',[(x+r*cos(u),y+v,z+r*sin(u)) for v,r in
                      ((-.44,.15),(-.24,.356),(-.01,.465),(.083,.48))],.041)
        if j%4==0:
            a.beam('iron',(x+.45*cos(u),y,z+.45*sin(u)),(x,y+.87,z),.026)
        profile(a,'ember_coal',x+.28*cos(u),y-.106,z+.28*sin(u),[(0,.096),(.16,.05)],5)
    for j in range(7):
        u=j*TAU/6
        r=.24 if j else 0
        h=.88 if not j else .38+.142*sin(5*j+i)
        pts=[(x+r*cos(u)+.135*v*v+w*cos(k*TAU/7),y+v*h,z+r*sin(u)+w*sin(k*TAU/7)+.06*sin(7*v))
             for v,w in ((-.2,.086),(.18,.17),(.48,.093),(1,.003)) for k in range(7)]
        a.mesh('fire',pts,[(j*7+k,(j+1)*7+k,(j+1)*7+(k+1)%7,j*7+(k+1)%7)
                           for k in range(7) for j in range(3)])
    a.lights.append(((x,y+.35,z-.25),(1,.245,.045),420))


def stairs(a,x,z,level,direction):
    # Ascend 4.2 m in 8 m. The hollow underside remains accessible.
    w = 2.85
    for i in range(24):
        a.box(STONE,x,level+(i+1)*.175-.15,z+direction*(i+.5)/3,w,.30,.345,.019)
    for side in (-1,1):
        cx = x+side*(w/2-.07)
        a.beam(TRIM,(cx,level,z),(cx,level+4.2,z+direction*8),.19,.19)
        a.beam(WOOD,(cx,level+.89,z),(cx,level+5.09,z+direction*8),.12)
        for j in range(9):
            a.box(WOOD,cx,level+.525*j+.43,z+direction*j,.125,.9,.125)
        a.prism(COL,[(cx-.075,level+off+4.2*t,z+direction*8*t)
                     for t,off in ((0,0),(1,0),(1,.91),(0,.91))],(.15,0,0))
    for m in (DARK,COL):
        a.prism(m,[(x-w/2,level+4.2*t+off,z+8*t*direction)
                   for t,off in ((0,0),(1,0),(1,-.29),(0,-.29))],(w,0,0))


def spire(a,x,y,z,r,h):
    big=r>1
    n=16 if big else 8
    layers=6 if big else 3
    def radius(t):
        return r*(.04+.96*(1-t)**1.25)
    for j in range(layers):
        u,v=j/layers,(j+1)/layers
        b=radius(u)
        profile(a,SLATE,x,y+h*u,z,[(0,b),(.054,b),((v-u)*h+.02,radius(v)*.945)],n)
        a.round('bronze',x,y+h*u,z,b+.012,.035,n=n)
    for k in range(0,n,2):
        t=k*TAU/n
        rod(a,'bronze',[(x+radius(u)*cos(t),y+h*u+.039,z+radius(u)*sin(t))
                        for u in np.linspace(0,1,layers+1)],.067 if big else .031)
    if big:
        for s in (-1,1):
            cx=x+s*.93
            front=z-r*.747
            a.box(DARK,cx,y+.55,front+.42,.72,.86,1,.025)
            window(a,cx,y+.29,front-.085,.188,.362)
            a.prism(SLATE,[(cx-.53,y+.98,front-.21),(cx+.53,y+.98,front-.21),
                            (cx,y+1.56,front-.21)],(0,0,1.4),.026)
            for d in (-1,1):
                a.beam('bronze',(cx+d*.53,y+.98,front-.213),(cx,y+1.56,front-.213),.051)
    profile(a,'bronze',x,y+h,z,[(-.19,.14),(0,.18),(.09,.09),(.19,.159),
                                (.3,.136),(.39,.054),(.7,.075),(.99,.008)],16)
    if big:
        for j in range(12):
            def flag(i,edge):
                return x+i*.156,y+h+.78+.12*sin(i*.53)-edge*(.59-.038*i),z+.19*sin(i*.46)
            a.prism('crimson',[flag(j,0),flag(j+1,0),flag(j+1,1),flag(j,1)],(0,0,.026))


def belfry(a):
    x,y,z=0,9.56,20.75
    profile(a,'bronze',x,y,z,[(0,1.01),(.08,1.023),(.14,.953),(.26,.856),(.41,.776),
            (.62,.694),(1.14,.554),(1.36,.533),(1.44,.565),(1.5,.513),(1.58,.388),
            (1.63,.12),(1.53,.12),(1.44,.385),(1.3,.458),(.65,.587),(.27,.717),
            (.07,.815),(0,1.01)],48)
    for v,r in ((.16,.95),(.235,.895),(.49,.766),(1.23,.57),(1.33,.57)):
        profile(a,'gilt',x,y+v,z,[(-.019,r-.035),(0,r),(.019,r-.026)],40)
    a.box(WOOD,0,11.43,z,3.96,.37,.43,.044)
    for u in (-1.66,-.38,0,.38,1.66):
        a.box('iron',u,11.43,z,.126,.43,.49,.018)
        if abs(u)<1:
            ring(a,'bronze',u*.74,11.206,z,.179,.082)
    profile(a,'iron',0,9.17,z,[(0,.085),(.16,.184),(.33,.18),(.43,.069),(2,.068)],16)


def quoins(a,x,z,w,d,base,h,courses):
    dy=h/courses
    for i in range(courses):
        for sx in (-1,1):
            for sz in (-1,1):
                u,v=(.49,.315) if i%2 else (.315,.49)
                a.box(TRIM if i%3 else DARK,x+sx*(w/2-u/2+.071),base+dy*(i+.5),
                      z+sz*(d/2-v/2+.071),u,dy-.024,v,.026)


def lower_front(a,x,gate):
    """Build a closed backing wall with deep arch reveals facing the approach (-Z)."""
    box = a.box
    a.section = 'Gatehouse' if gate else 'Curtain'
    # Rear masonry closes each opening. The gate leaves sit just inside the reveal.
    box(DARK,x,1.87,6.10,BAY_WIDTH,3.40,.50,.012,True)
    spans = [x] if gate else [x-1.10,x+1.10]
    radius,spring,rise = (1.51,1.98,1.01) if gate else (.64,2.05,.89)
    front = 5.28
    left = x-BAY_WIDTH/2
    for cx in spans:
        right = cx-radius
        box(STONE,(left+right)/2,1.87,5.58,right-left,3.40,.60,.012,True)
        left = cx+radius
        # Fill the spandrels down to the arch, leaving the recess open.
        def curve(u):
            if gate:
                return spring+rise*sqrt(max(0,1-u*u))
            return spring+rise*sqrt(1-((abs(u)+1)/2)**2)*2/sqrt(3)
        for i in range(16):
            u,v = i/8-1,(i+1)/8-1
            p,q = cx+radius*u,cx+radius*v
            a.prism(STONE,[(p,curve(u),front),(q,curve(v),front),
                           (q,3.57,front),(p,3.57,front)],(0,0,.60))
            if gate:
                gap = .022 if i in (7,8) else .006
                a.prism(WOOD,[(p+gap,F,5.70),(q-gap,F,5.70),
                              (q-gap,curve(v),5.70),(p+gap,curve(u),5.70)],(0,0,.17),.009)
            else:
                a.prism(TRIM,[(cx+.63*t,curve(t)+dy,5.19)
                              for t,dy in ((u,0),(v,0),(v,.18),(u,.18))],(0,0,.33),.009)
        for s in (-1,1):
            w = .30 if gate else .16
            for j in range(5):
                step = (spring-F)/5
                box(TRIM,cx+s*(radius+w/2),F+(j+.5)*step,5.40,w,step-.01,.53,.018)
        if gate:
            arch(a,cx,spring,5.39,radius,rise,.54,.29)
            box(COL,cx,1.87,5.78,2*radius,3.40,.16)
            for s in (-1,1):
                for y in (.46,1.16,1.84):
                    box('iron',cx+s*.77,y,5.65,1.40,.112,.088,.012)
                    for j in range(5):
                        box('cast',cx+s*(.17+.30*j),y,5.59,.05,.05,.042,.008)
                ring(a,'iron',cx+s*.22,1.04,5.54,.10,.034)
            for j in range(-5,6):
                px = cx+j*.26
                top = curve(j*.26/radius)+.07
                box('iron',px,(2.14+top)/2,5.40,.069,top-2.14,.082,.008)
                a.round('iron',px,1.94,5.40,.004,.21,.069,4)
            for y,w in ((2.23,2.95),(2.54,2.52),(2.82,1.77)):
                box('iron',cx,y,5.35,w,.078,.076,.008)
        else:
            # Set the slit back between two stone cheeks inside each pointed arch.
            box('shadow',cx,1.85,5.81,.14,1.04,.09)
            for s in (-1,1):
                box(DARK,cx+s*.35,1.85,5.73,.59,1.04,.29,.016)
            for y,h in ((.75,1.16),(2.69,.64)):
                box(DARK,cx,y,5.74,1.28,h,.28,.014)
    right = x+BAY_WIDTH/2
    box(STONE,(left+right)/2,1.87,5.58,right-left,3.40,.60,.012,True)
    if not gate:
        outline = [(x-BAY_WIDTH/2,y,z) for y,z in
                   ((F,4.79),(.49,4.79),(1.10,5.23),(1.10,5.84),(F,5.84))]
        for m,b in ((DARK,.042),(COL,0)):
            a.prism(m,outline,(BAY_WIDTH,0,0),b)
        box(TRIM,x,1.13,5.45,BAY_WIDTH,.14,.68,.022)
    # Three courses step out under the continuous bearing shelf.
    for j in range(-3,4):
        for k in range(3):
            nose = 5.21-.08*k
            box(TRIM if k!=1 else DARK,x+j*.68,3.22+.14*k,(nose+6.35)/2,
                .24+.071*k,.14,6.35-nose,.016)
    box(TRIM,x,FLOOR_Y-.10,5.70,BAY_WIDTH,.20,1.30,.018,True)


def front_piers(a):
    a.section = 'FrontPiers'
    for i,x in enumerate(PIERS,1):
        a.box(STONE,x,(F+6.35)/2,5.81,1.65,6.35-F,2.26,.035,True)
        a.box(DARK,x,1.32,4.53,1.57,2.32,.46,.034,True)
        quoins(a,x,5.81,1.50,2.26,F,6.35-F,14)
        for y in (3.65,6.23):
            a.box(TRIM,x,y,5.81,1.65,.24,2.56,.025)
        for s in (-1,1):
            a.box(STONE,x+s*.51,6.66,5.81,.54,.62,2.22,.026,True)
            a.box(TRIM,x+s*.51,7.02,5.81,.61,.12,2.32,.018)
        for s in (-1,1):
            a.box('iron',x+s*.59,5.26,4.60,.085,.11,.30,.01)
        banner(a,x,5.26,4.48,.87,2.22)
        brazier(a,x,5.58,3.61,i)


def castle():
    a = Model('citadel_fortress')
    box = a.box
    for tag,x in BAYS.items():
        a.socket('WallBay_'+tag,(x,FLOOR_Y,WALL_Z))
    for tag,p in {'Knight_Spawn':(0,F,13),'Day_Exit':(0,F,25.65),
                  'Secret_Alcove':(-9,F,17.55),'Keep_Bell':(0,H+2,20.8),
                  'PropRack_01':(-3.6,F,23.9),'PropRack_02':(3.6,F,23.9)}.items():
        a.socket(tag,p)
    # Single courtyard surface. Valley ground is below it.
    box(DARK,0,F-.235,15.15,27.6,.47,21.3,0,True)
    for x in (-4.15,4.15):
        box(TRIM,x,F-.03,16,.23,.068,18.8)
    for tag,x in BAYS.items():
        lower_front(a,x,tag=='C')
    front_piers(a)
    # Gallery and recessed arcade
    a.section = 'Gallery'
    box(STONE,0,G-.32,8.675,26.8,.64,4.65,.025,True)
    box(TRIM,0,G-.19,6.47,26.97,.23,.25,.025)
    for x in PIERS:
        quoins(a,x,9.15,1.42,3.55,.28,3.29,7)
        box(DARK,x,1.95,9.15,1.42,3.56,3.55,.025,True)
        box(TRIM,x,3.14,9.15,1.63,.34,3.68,.028)
    for x in BAYS.values():
        arch(a,x,2.57,9.15,2.44,1.15,3.54,.31)
        for j in range(10):
            box(WOOD,x+(j-4.5)*.48,G-.15,7.96,.18,.29,1.48,.017)
        for s in (-1,1):
            a.beam(WOOD,(x+s*2.35,2.61,7.54),(x+s*1.21,4.08,7.46),.16)
    for s in (-1,1):
        # Closed perimeter with a passable rear gate
        box(STONE,13.53*s,2.1,16.36,.92,4.14,18.64,.018,True)
        merlons(a,13.53*s,4.17,16.36,18.64,True)
        box(STONE,s*7.9,2.14,25.45,12.1,4,1.02,.025,True)
        merlons(a,s*7.9,4.14,25.45,12.1)
        box(STONE,s*2.43,3,25.22,1.17,5.7,1.53,.034,True)
        quoins(a,s*2.43,25.22,1.17,1.53,.28,5.37,10)
        window(a,s*2.43,3.31,24.42,.24,.82)
        for z in (11.8,16.2,20.6,24.7):
            box(DARK,s*13.65,2,z,1.35,3.92,1.02,.05,True)
            box(TRIM,s*13.65,3.84,z,1.47,.35,1.2,.032)
        stairs(a,s*5.9,19,F,-1)
        stairs(a,s*9,11,G,1)
        # Upper side walks join bridge and both front towers.
        box(STONE,12.14*s,H-.35,14.8,3.12,.7,14.8,.022,True)
        merlons(a,13.54*s,H,15.92,12.64,True)
        for z in (11.68,15.65,19.72):
            quoins(a,12.34*s,z,2.35,1.35,.26,7.15,13)
            box(STONE,12.34*s,4.03,z,2.35,7.73,1.35,.028,True)
            box(TRIM,12.34*s,7.53,z,2.8,.52,1.79,.026)
            box(TRIM,12.34*s,4.24,z,2.65,.35,1.7,.026)
        for z in (12,15.4,18.8):
            box(WOOD,s*13.68,6.12,z,.24,3.58,.27)
            a.beam(WOOD,(s*13.68,4.57,z),(s*13.68,7.86,z+2.96),.19)
            a.beam(WOOD,(s*13.68,7.86,z),(s*13.68,4.57,z+2.96),.19)
        # projecting timber balconies above the side walls
        box(WOOD,s*13.56,G-.15,15.52,1.97,.3,8.86,.02,True)
        for z in range(12,20):
            a.beam(WOOD,(s*13.75,G-1.3,z),(s*14.47,G-.15,z),.17)
            box(WOOD,s*14.42,G+.41,z,.12,.87,.12)
        box(WOOD,s*14.42,G+.9,15.52,.17,.13,8.86,0,True)
    arch(a,0,2.95,25.26,1.85,1.62,1.45,.41)
    box(DARK,0,5.21,25.26,4.26,1.23,1.39,.028,True)
    merlons(a,0,5.83,25.26,5.85)
    # Secret nook behind the west stair, accessible from the south.
    box(DARK,-9,1.74,15.62,3.16,3.14,.37,.02,True)
    for x in (-10.43,-7.57):
        box(STONE,x,1.67,17.13,.32,3,3.27,.018,True)
    arch(a,-9,2.26,18.71,1.27,.78,.4,.23)
    box('gilt',-9,1.58,15.84,.12,1.32,.09)
    box('gilt',-9,1.79,15.84,.84,.12,.09)
    a.section = 'HighBridge'
    box(STONE,0,H-.38,20.65,27.32,.76,3.3,.024,True)
    merlons(a,0,H,22.12,27.45)
    merlons(a,0,H,19.18,14.7)
    for x in (-11.85,-4,4,11.85):
        quoins(a,x,20.65,1.5,3.15,.26,7.35,14)
        box(STONE,x,4.1,20.65,1.5,7.86,3.15,.035,True)
        for y in (.55,4.38,5.49,7.65):
            box(TRIM,x,y,20.65,1.79,.37,3.42,.022)
    for x in (-7.94,0,7.94):
        arch(a,x,5.2,20.65,3.24,2.65,3.25,.4)
        for j in range(-4,5):
            lift = 2.65*sqrt(1-(j/5.15)**2)
            box(DARK,x+j*.66,6.6+lift/2,20.65,.67,2.85-lift,3)
    for i,s in enumerate((-1,1),5):
        a.section = 'WestWatch' if s<0 else 'EastWatch'
        x,z = s*12.08,7.04
        a.socket('Tower_'+('L' if s<0 else 'R'),(x,H,z))
        quoins(a,x,z,3.68,4.61,.29,7.5,16)
        box(STONE,x,4.16,z,3.68,8.33,4.61,.06,True)
        for y,w,h in ((.56,4,.85),(3.78,3.92,.27),(4.1,4,.16),(7.3,4,.32),(8.22,4.85,.7)):
            box(TRIM if h<.5 else DARK,x,y,z,w,h,w+.74,.036,True)
        for t in (-1,1):
            box(TRIM,x+t*1.59,4.12,4.65,.42,8.17,.48,.04)
            for k in range(9):
                box(DARK,x+t*1.59,.63+k*.79,4.39,.51,.31,.21,.022)
        window(a,x,1.31,4.68,.43,1.39)
        window(a,x,4.84,4.68,.53,1.48)
        for j in range(-2,3):
            box(TRIM,x+j*.88,7.72,4.57,.51,.89,1.03,.032)
            box(TRIM,x+s*2.09,7.72,z+j*1.05,.79,.89,.53,.032)
        merlons(a,x,H,4.49,4.78)
        merlons(a,x+s*2.14,H,z,5.24,True)
        for t in (-1,1):
            for q in (-1,1):
                box(STONE,x+t*1.39,H+1.28,z+q*1.53,.49,2.56,.49,.024,True)
                box(TRIM,x+t*1.39,H+2.33,z+q*1.53,.69,.37,.69,.018)
            arch(a,x,H+1.43,z+t*1.53,1.15,.96,.47,.23)
            spire(a,x+t*1.91,H+2.62,z-1.88,.52,1.61)
        a.lights.append(((x,9.83,z),(1,.34,.084),540))
        box(DARK,x,H+2.59,z,3.88,.34,4.04,.035,True)
        spire(a,x,H+2.73,z,3.14,3.82)
        banner(a,x,9.57,4.08,1.41,2.64)
        brazier(a,x,4.14,3.68,i)
    a.section = 'Belfry'
    for x in (-2.26,2.26):
        for z in (19.5,22):
            quoins(a,x,z,.78,.78,H,3.32,7)
            box(STONE,x,10.36,z,.78,3.58,.78,.046,True)
            box(TRIM,x,11.76,z,1.05,.35,1.04,.026)
            spire(a,x,12.34,z,.84,1.85)
        banner(a,x,11.71,19.02,.84,2.44)
    for z in (19.5,22):
        arch(a,0,10.58,z,1.89,1.44,.71,.35)
    box(DARK,0,12.32,20.75,5.57,.56,3.87,.035,True)
    belfry(a)
    a.lights.append(((0,10.71,19.34),(1,.48,.115),720))
    spire(a,0,12.56,20.75,3.38,3.88)
    return a.finish()


def smooth(t):
    t = min(1,max(0,t))
    return t*t*(3-2*t)


def height(x,z):
    edge = max((abs(x)-33)/22,(-z-46)/24,(z-27)/3)
    ridges = 10+2.8*sin(x*.33+z*.24)+1.5*cos(z*.58-x*.35)+2*cos(x*.19+z*.41)
    if z>24 and abs(x)<36:
        ridges *= .34
    flank = smooth((abs(x)-11)/19)
    rolls = .91+.68*cos(x*.34+z*.17)+.45*sin(z*.39)
    creek = smooth(1-abs(x-creek_x(z))/5.2)*smooth((15-z)/9)
    return smooth(edge)*ridges + flank*rolls*(1-creek)-creek*.95


def creek_x(z):
    return -25+1.75*sin(.165*(z+19))


def basin(a):
    # Identical ground triangles for the render mesh and proxy, no tiny prop detail.
    def point(x,z):
        if abs(x)==9 and -53<z<5:
            x += .34*sin(z*.32)+.21*cos(.93*z+x)+.08*sin(2.73*z)
        return x,height(x,z),z
    points = [point(x,z) for z in range(-70,31) for x in range(-55,56)]
    faces = []
    for j in range(100):
        for i in range(110):
            k = j*111+i
            pair = [(k,k+111,k+1),(k+1,k+111,k+112)]
            faces.extend(pair)
            x,z = i-54.5,j-69.5
            a.section = f'Basin_{i//22}_{j//20}'
            road = abs(x)<9 and -52<z<5
            creek = abs(x-creek_x(z))<3 and z<9
            mat = ('dirt_road' if road else ROCK if creek or height(x,z)>3.1 else 'grass')
            _,fs = a.data[a.section,mat,0]
            # Compact shared grid per material per chunk, preserving smooth normals.
            fs.extend(pair)
    for key,(_,fs) in list(a.data.items()):
        used = sorted({k for f in fs for k in f})
        remap = {k:i for i,k in enumerate(used)}
        a.data[key] = ([xyz(points[k]) for k in used],[tuple(remap[k] for k in f) for f in fs])
    a.mesh(COL,points,faces)
    a.section = 'ValleyStream'
    for z in range(-61,8):
        w = 1.6*smooth((9-z)/6)
        a.mesh('water',[(creek_x(z+j)+i*w,-.39,z+j) for j in (0,1) for i in (-1,1)],
               [(0,2,1),(1,2,3)])


def rune(a,x,y,z,index,inner):
    tag = 'NightBarrier' if inner else 'DayBoundary'
    a.socket(f'{tag}_{index:02}',(x,y,z))
    a.section = tag
    h = 3.28 if inner else 5.1
    r = .54 if inner else .82
    light = ('cyan' if index%2 else 'violet') if inner else 'gilt'
    a.round(DARK,x,y-.42,z,r*1.61,.83,r*1.44)
    a.round(TRIM,x,y+.34,z,r*1.43,.19)
    profile(a,ROCK,x,y,z,[(.45,r*1.19),(.62,r*1.245),(.76,r*1.09),
            (h-.57,r*.88),(h-.49,r*.95),(h-.32,r*.9)],8,pi/8)
    a.round(COL,x,y-.21,z,r*1.21,h+.33,r*.85)
    for v,b in ((.65,1.25),(h-.49,1.06)):
        profile(a,'cast',x,y+v,z,[(-.115,b*r-.044),(-.075,b*r),(.075,b*r),(.115,b*r-.044)],8,pi/8)
        for j in range(8):
            u=j*pi/4
            a.round('bronze',x+b*r*.927*cos(u),y+v-.054,z+b*r*.927*sin(u),.048,.108,n=5)
    a.round(light,x,y+h-.3,z,r*.98,.105)
    profile(a,TRIM,x,y+h,z,[(-.19,r),(-.12,1.18*r),(.081,1.09*r),(.19,.79*r)],8,pi/8)
    for side in (-1,1):
        front=z+side*r*1.034
        a.box('shadow',x,y+h*.533,front,r*.93,h*.508,.074)
        for t in (-1,1):
            a.box(DARK,x+t*.535*r,y+h*.533,front+side*.065,.32*r,h*.57,.34,.041)
            for u in (-1,1):
                a.beam(light,(x,y+h*(.55+.132*t),front+side*.065),
                       (x+u*r*.325,y+h*.55,front+side*.065),.057)
                a.beam(TRIM,(x,y+h*(.55+.167*t),front+side*.144),
                       (x+u*r*.457,y+h*.55,front+side*.144),.068)
            a.box(light,x,y+h*(.55+.188*t),front+side*.061,.061,h*.118,.046)
        profile(a,light,x,y+h*.55,front+side*.11,[(-.218,.008),(0,.091),(.218,.008)],6)
    for i in range(5):
        u=TAU*i/5+index
        profile(a,DARK,x+.49*r*cos(u),y+h+.23,z+.49*r*sin(u),
                [(0,.183),(.22,.139),(.39+.19*sin(u),.009)],5)
    profile(a,light,x,y+h+.76,z,[(-.29,.01),(.076,.221),(.496,.009)],7)
    if inner:
        a.lights.append(((x,y+h*.63,z-.84),(.07,.73,1) if index%2 else (.4,.055,1),310))


def roadside(a,rng):
    """Rough verges, gravel and twin cart ruts on each approach."""
    a.section = 'Verge'
    uniform = rng.uniform
    for side in (-1,1):
        for i in range(205):
            z = uniform(-44,3)
            x = side*uniform(8.48,11.56)
            a.instance('rock_single_A',(x,-.013,z),uniform(.26,1.62),uniform(0,TAU),
                       DARK if i%3 else TRIM)
            x = side*uniform(9,11.53)
            for k in range(5):
                dx,dz = uniform(-.19,.19),uniform(-.18,.18)
                h = uniform(.13,.44)
                a.mesh('moss',[(x+dx,0,z+dz),(x+dx+.064,0,z+dz),
                               (x+dx*1.76,h,z+dz*1.83)],[(0,1,2)])
        for lane in (-6.3,0,6.3):
            for j in range(-44,3):
                def rut(z):
                    return lane+side*.84+.22*cos(z*.37)+.41*sin(z*.17)
                if rng.random()<.81:
                    a.beam('track',(rut(j),-.012,j),(rut(j+1),-.012,j+1),.042,uniform(.1,.19))


def rough_mass(a,m,x,y,z,w,h,d,seed,crag=False):
    """Fractured shoulders, leaning crown and a chipped upper bevel."""
    n=12 if crag else 7
    levels=([(0,1.04),(.31,1),(.62,.81),(.69,.86),(.91,.68),(1,.49)] if crag else
            [(0,.73),(.39,1),(.81,.83),(1,.47)])
    pts=[]
    for t,r in levels:
        for j in range(n):
            u=TAU*j/n+seed
            v=u+.13*sin(4*u+seed+t)
            wave=.17*sin(3*u+.8*t)+.095*sin(5*u-2*t)+.056*cos(9*u+7*t)
            b=r*(1+wave)
            dy=.097*sin(u+seed)+.061*cos(3*u+t)+.035*sin(5*u+4*t)
            pts.append((x+w*(b*cos(v)+.24*t*sin(seed)),y+h*t*(1+dy),
                        z+d*(b*sin(v)+.25*t*cos(seed))))
    faces=[(k+i,k+n+i,k+n+(i+1)%n,k+(i+1)%n)
           for k in range(0,len(pts)-n,n) for i in range(n)]
    faces.append(tuple(reversed(range(len(pts)-n,len(pts)))))
    faces.append(tuple(range(n)))
    a.mesh(m,pts,faces)


def tree(a,pine,seed):
    rng=random.Random(seed+971)
    phase=rng.random()*TAU
    # Alternating ribs flare out into exposed roots.
    n=12
    pts=[]
    for v,r in ((0,.172),(.128,.082),(.31,.06),(.55,.037),(.87 if pine else .68,.019)):
        for j in range(n):
            u=TAU*j/n+v
            b=r*(.55 if j%2 else 1)
            bend=.019 if pine else .091
            pts.append((b*cos(u)+bend*sin(10*v),v,b*sin(u)+bend*sin(7*v)))
    a.mesh(WOOD,pts,[(k+i,k+n+i,k+n+(i+1)%n,k+(i+1)%n)
                     for k in range(0,n*4,n) for i in range(n)])
    if pine:
        n=16
        for j in range(5+seed%3):
            f=j/(4+seed%3)
            radius=.31*(1-.67*f)
            level=.29+.61*f
            pts=[]
            for k in range(3):
                for i in range(n):
                    u=i*TAU/n+phase+2.4*j
                    tooth=i%2
                    r=radius*(.17,1-.34*tooth,.33)[k]*rng.uniform(.84,1.13)
                    y=level+(.042,.076*tooth-.069,.225-.07*f)[k]+rng.uniform(-.029,.029)
                    pts.append((r*cos(u),y,r*sin(u)))
            faces=[(k+i,k+i+n,k+n+(i+1)%n,k+(i+1)%n) for k in (0,n) for i in range(n)]
            pts.append((0,level+.31-.081*f,0))
            faces.extend((2*n+i,3*n,2*n+(i+1)%n) for i in range(n))
            a.mesh('pine' if j%2==0 else 'fir',pts,faces)
    else:
        for j in range(7):
            u=phase+j*2.4
            v=.33+j*.039
            r=.33-.023*j
            tip=(r*cos(u),v+.348,r*sin(u))
            rod(a,WOOD,[(.091*sin(10*v),v,.091*sin(7*v)),
                        (.14*cos(u+.43),v+.13,.14*sin(u+.43)),
                        (.29*cos(u),v+.19,.29*sin(u)),tip],.058-j*.003)
            rough_mass(a,'leaf' if j%3 else 'moss',tip[0],tip[1]-.12,tip[2],
                       .244,.28,.219,u)
        rough_mass(a,'leaf',0,.775,0,.29,.318,.274,phase)


def plant(a,placements):
    # glTF nodes share mesh accessors. Keep separate transforms for frustum culling.
    for variant,locations in placements.items():
        pine,seed=variant
        group=Model(('Fir' if pine else 'Oak')+str(seed))
        tree(group,pine,seed)
        group.finish()
        for original in list(group.collection.objects):
            for i,(p,scale,angle) in enumerate(locations):
                obj=original.copy() if i else original
                obj.location=xyz(p)
                obj.rotation_euler.z=-angle
                obj.scale=(scale,)*3
                a.collection.objects.link(obj)
            group.collection.objects.unlink(original)
        bpy.data.collections.remove(group.collection)
    return a


def valley():
    a = Model('siege_valley')
    rng = random.Random(729)
    uniform = rng.uniform
    basin(a)
    # West road crosses the brook on a broken parapet bridge.
    a.section = 'Ford'
    for z in (-21.12,-16.88):
        arch(a,-25,.14,z,4.6,1.62,.76,.43)
        for i in range(-5,6):
            a.box(DARK,-25+i,2.14,z,1,.47,.73,.035)
            if i not in (-3,-2,2):
                a.box(STONE,-25+i,2.68,z,.98,uniform(.47,1.12),.58,.04,True)
    a.box(STONE,-25,2.11,-19,11.6,.48,4.33,.025,True)
    for i in range(14):
        for j in range(5):
            a.box(DARK if (j+i)%4 else TRIM,-25+(i-6.5)*.81,2.31,-19+(j-2)*.713,
                  .798,.103,.70,.024)
    for i in range(24):
        x=-25+5.28*sin(i*4.71+.61)
        z=-19+(-1 if i%2 else 1)*(2.81+.19*(i%7))
        rough_mass(a,DARK,x,height(x,z)-.18,z,.43,.57,.37,i)
    for s in (-1,1):
        x = -25+s*5.8
        a.box(DARK,x,1,-19,1.33,2.55,4.95,.04,True)
        for m in (DARK,COL):
            a.prism(m,[(x+s*t*5,2.35+(height(x+s*5,-19)-2.35)*t+dy,-21.12)
                       for t,dy in ((0,0),(1,0),(1,-.43),(0,-.43))],(0,0,4.24))
    a.section = 'Ruins'
    for j in range(12):
        x,z = 18+j*1.32,-29+sin(j*.48)*1.3
        y = height(x,z)
        h = (3.5+1.5*cos(j*.55)) if j not in (4,5,9) else .38
        a.box(COL,x,y+h/2-.34,z,1.35,h+.68,1.38)
        rows=max(2,round((h+.68)/.51))
        step=(h+.68)/rows
        for row in range(rows):
            cut=.31+.34*(row%2)
            for start,end in ((0,cut),(cut,1)):
                chip=.15*(1+sin(9*j+start*8)) if row==rows-1 else 0
                a.box(DARK if (row+j)%4==0 else STONE,x+1.32*((start+end)/2-.5),
                      y-.68+step*(row+.5)-chip/2,z+.049*sin(7*row+j),1.32*(end-start)-.014,
                      step-chip,1.38,.033)
        if j%3==0:
            a.beam(WOOD,(x,y+h-.71,z-.49),(x+.74,y+h+1.15,z-.92),.17)
            a.beam(WOOD,(x,y+h-.51,z-.27),(x-1.78,y+h+.25,z-.92),.19)
    for x,z in ((18,-29),(32,-30)):
        y = height(x,z)
        a.round(COL,x,y-.42,z,2.12,6.24,1.87)
        for row in range(12):
            for j in range(12):
                if row>8+2.6*sin(2.3*j+x)+1.8*cos(j):
                    continue
                u=(j+.5*(row%2))*pi/6
                base=2.14-.022*row
                outline=[(x+b*cos(u+t),y-.42+row*.54,z+b*sin(u+t))
                         for b,t in ((base,-.256),(base,.256),(base-.67,.256),(base-.67,-.256))]
                a.prism(DARK if j%4 else TRIM,outline,(0,.522,0),.031)
        for j in (-1,1):
            a.beam(WOOD,(x+j,y+2,z-1.57),(x+j*1.48,y+6.3,z-1.25),.23)
            a.beam(WOOD,(x+j*1.53,y+4.42,z-1.19),(x-j*.91,y+5.7,z-1.45),.21)
    for x,z in ((17,-31),(24,-26),(29,-32),(-29,-22),(-32,-11),(-17,-20)):
        a.instance('rubble_large',(x,height(x,z)-.15,z),.62,uniform(0,TAU),DARK)
    for x,z in ((-21,-9),(-31,-16),(17,-12),(13,-38),(-14,-34)):
        for j in range(3):
            a.instance('fence_wood_straight',(x,height(x,z+j*1.97)-.1,z+j*1.97),1.76,0,WOOD)
    a.section = 'Shrine'
    y = height(30,-5)
    a.box(DARK,30,y-.14,-5,5.7,.62,5,.032,True)
    for s in (-1,1):
        a.box(STONE,30+s*2,y+1.48,-5,.65,3.03,4,.035,True)
    arch(a,30,y+2.99,-6.75,1.72,1.15,.64,.49)
    a.box(DARK,30,y+1.94,-3.22,4.22,4.21,.61,.04,True)
    a.round(TRIM,30,y,-5,.89,1.12,.57)
    a.round('cyan',30,y+1.32,-5,.04,.62,.42)
    a.round('cyan',30,y+1.94,-5,.42,.72,.04)
    inner = [(-16,2),(-9,1),(9,1),(16,2),(16,17),(14,25),(-14,25),(-16,17)]
    outer = [(-41,-43),(-24,-54),(0,-56),(24,-54),(41,-43),(44,-15),(41,12),(25,24),(-27,24),(-43,-9)]
    for ring in (inner,outer):
        for i,(x,z) in enumerate(ring,1):
            rune(a,x,height(x,z),z,i,ring==inner)
    for key,x in BAYS.items():
        a.socket('EnemySpawn_'+key,(x,0,-45))
    loot = [(-33,-10),(-18,-23),(-19,9),(30,-6),(23,-23),(32,13)]
    for i,(x,z) in enumerate(loot,1):
        a.socket(f'LootSpot_{i:02}',(x,y+.17 if i==4 else height(x,z),z))
    for i,x in enumerate(list(BAYS.values())*2,1):
        a.socket(f'TrapSpot_{i:02}',(x,0,-7 if i<=3 else -21))
    # Godot scatters the photogrammetry foliage.
    reserved = inner+outer+loot+[(-34,-19),(-16,-19),(30,-5)]
    a.section = 'Scree'
    for j in range(400):
        z = uniform(-61,21)
        if j<150:
            x = creek_x(z)+rng.choice((-1,1))*uniform(1.55,3.31)
            scale = uniform(1.3,6)
        else:
            x = rng.choice((-1,1))*uniform(12,51)
            scale = uniform(1.4,10)
        if z>0 and abs(x)<19 or any(hypot(x-u,z-v)<2 for u,v in reserved):
            continue
        rough_mass(a,ROCK,x,height(x,z)-.063*scale,z,.173*scale,.192*scale,
                   scale*(.143+.044*sin(j)),uniform(0,TAU))
    # Layered basalt crags break the ridge silhouette.
    a.section = 'Ridges'
    for i in range(155):
        if i<95:
            x,z = rng.choice((-1,1))*uniform(45,51),uniform(-65,24)
        else:
            x,z = uniform(-50,50),uniform(-66,-59)
        w,h,d,t=uniform(2.4,4),uniform(5,12),uniform(.6,2.3),uniform(0,TAU)
        rough_mass(a,ROCK,x,height(x,z)-5,z,w,h,d+1,t,True)
    roadside(a,rng)
    return a.finish()


def validate(path,encoded_dir=None):
    """Check the actual exported triangles. Closed faces may touch a bay boundary."""
    data = path.read_bytes()
    magic, version, size, length, kind = struct.unpack_from('<4sIII4s',data)
    assert (magic,version,size,kind)==(b'glTF',2,len(data),b'JSON')
    meta = data[20:20+length]
    doc = json.loads(meta)
    assert all(tag not in meta for tag in (b'meshopt',b'draco',b'webp',b'WebP'))
    assert all(img['mimeType'] in ('image/png','image/jpeg') for img in doc['images'])
    start = 28+length

    def read(idx):
        ac = doc['accessors'][idx]
        view = doc['bufferViews'][ac['bufferView']]
        dt = np.dtype({5126:'<f4',5125:'<u4',5123:'<u2',5121:'u1'}[ac['componentType']])
        n = {'SCALAR':1,'VEC3':3}[ac['type']]
        off = start+view.get('byteOffset',0)+ac.get('byteOffset',0)
        return np.ndarray((ac['count'],n),dt,buffer=data,offset=off,
                          strides=(view.get('byteStride',n*dt.itemsize),dt.itemsize))

    castle_file = path.stem=='citadel_fortress'
    total = [0,0]
    sockets = {}
    for node in doc['nodes']:
        assert 'matrix' not in node and 'children' not in node
        assert 'rotation' not in node and 'scale' not in node
        pos = node.get('translation',[0,0,0])
        if 'mesh' not in node:
            sockets[node['name']] = pos
            continue
        col = node['name'].endswith('-colonly')
        for prim in doc['meshes'][node['mesh']]['primitives']:
            assert prim.get('mode',4)==4
            att = prim['attributes']
            points = read(att['POSITION'])+pos
            tri = points[read(prim['indices']).reshape(-1,3)]
            total[int(col)] += len(tri)
            # AABB rejection followed by triangle/box separating-axis test.
            lo, hi = tri.min(axis=1),tri.max(axis=1)
            # Permit 5 mm of shelf contact only at the bottom of the opening.
            bottom = FLOOR_Y+.005
            half = np.array([BAY_WIDTH/2,(BAY_TOP-bottom)/2,.725])-1e-6
            for x in BAYS.values():
                center = [x,(bottom+BAY_TOP)/2,WALL_Z-.21]
                mask = np.all((hi>center-half)&(lo<center+half),axis=1)
                for t in tri[mask]-center:
                    edges = np.roll(t,1,axis=0)-t
                    axes = [np.cross(edges[0],edges[1])]
                    axes.extend(np.cross(edge,u) for edge in edges for u in np.eye(3))
                    assert any((t@v).min()>abs(v)@half or (t@v).max()<-abs(v)@half
                               for v in axes), (node['name'],x,t+center)
    if castle_file:
        for key,x in BAYS.items():
            assert np.allclose(sockets['Socket_WallBay_'+key],(x,FLOOR_Y,WALL_Z),rtol=0,atol=1e-6)
    else:
        assert any(n['name']=='ValleyStream' and 'mesh' in n for n in doc['nodes'])
    assert len(sockets)==(17 if castle_file else 33), sockets.keys()
    print('Export stats',path.name,'bytes',len(data),'visual/proxy triangles',total,
          'sockets',len(sockets),'textures',len(doc['images']),flush=True)
    assert (160000 if castle_file else 120000)<=total[0]<=250000
    assert 0<total[1]<=30000 and size<=LIMITS[path.stem]
    for img in doc['images']:
        view=doc['bufferViews'][img['bufferView']]
        off=start+view.get('byteOffset',0)
        name=img['name']
        if img['mimeType']=='image/jpeg':
            assert data[off:off+3]==b'\xff\xd8\xff',name
            if encoded_dir:
                expected = encoded_dir/(name+'.jpg')
                assert data[off:off+view['byteLength']]==expected.read_bytes(),name
        elif name in ('Ward_Emission','Citadel_Emission'):
            side = 1024 if name=='Ward_Emission' else 2048
            assert struct.unpack_from('>IIBB',data,off+16)==(side,side,8,2),name
            assert data[off:off+view['byteLength']]==(CACHE/'rampart'/name.split('_')[0]/'Emission.png').read_bytes()
        else:
            side=1024 if name.endswith('_orm') else 2048
            assert struct.unpack_from('>IIBB',data,off+16)==(side,side,8,2),name
            assert data[off:off+view['byteLength']]==(TEX/(name+'.png')).read_bytes(),name
    print('PASS',path.name,'SAT, sockets, budgets and embedded maps',flush=True)


def build(jobs,hero_qa=False):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    cycles(scene)
    ACCENTS['water'] = ((.045,.21,.27),.31,0)
    ACCENTS['track'] = ((.245,.145,.077),.03,0)
    models = []
    if jobs & {'valley','qa'}:
        load_cc0()
    for job,fn in [('castle',castle),('valley',valley)]:
        if job in jobs or 'qa' in jobs:
            print('Building',job,flush=True)
            model = fn()
            models.append(model)
            if job in jobs:
                model.export()
    if len(models)==2:
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=str(SOURCE),relative_remap=True)
    if 'qa' in jobs:
        render_qa(scene,models,hero_qa)



def preview_color():
    # glTF multiplies COLOR_0 automatically. Mirror that in Cycles after exporting.
    for key,m in MATS.items():
        if key in ACCENTS:
            continue
        tree = m.node_tree
        color = tree.nodes.get('Principled BSDF').inputs['Base Color']
        attr = tree.nodes.new('ShaderNodeVertexColor')
        attr.layer_name = 'Patina'
        mix = tree.nodes.new('ShaderNodeMixRGB')
        mix.blend_type = 'MULTIPLY'
        mix.inputs[0].default_value = 1
        tree.links.new(color.links[0].from_socket,mix.inputs[1])
        tree.links.new(attr.outputs[0],mix.inputs[2])
        tree.links.new(mix.outputs[0],color)


def standins():
    grid = Model('QA_Masonry')
    rng = random.Random(905)
    for x in BAYS.values():
        for j in range(4):
            for i in range(6):
                grid.box('brick' if rng.random()>.23 else STONE,
                         x+(i-2.5)*.775,FLOOR_Y+(j+.5)*BRICK_HEIGHT,WALL_Z,.762,BRICK_HEIGHT-.016,1.03,.034)
    grid.finish()
    bpy.ops.object.select_all(action='DESELECT')
    bpy.ops.import_scene.gltf(filepath=str(ROOT/'src/assets/Knight.glb'))
    knight = list(bpy.context.selected_objects)
    for obj in knight:
        if obj.name.startswith('Icosphere'):
            obj.hide_render = True
        if not obj.parent:
            obj.rotation_mode = 'XYZ'
            obj.rotation_euler.z += pi
            obj.location = xyz((-1.7,G,8.56))
    return knight


def sky(scene,dusk):
    world = scene.world = bpy.data.worlds.new('Blue hour' if dusk else 'Low sun')
    nodes = world.node_tree.nodes
    link = world.node_tree.links.new
    bg = nodes.get('Background')
    coord = nodes.new('ShaderNodeTexCoord')
    sep = nodes.new('ShaderNodeSeparateXYZ')
    link(coord.outputs['Generated'],sep.inputs[0])
    ramp = nodes.new('ShaderNodeValToRGB')
    slope = nodes.new('ShaderNodeMath')
    slope.operation = 'MULTIPLY'
    slope.inputs[1].default_value = -1
    link(sep.outputs['Z'],slope.inputs[0])
    link(slope.outputs[0],ramp.inputs[0])
    link(ramp.outputs[0],bg.inputs[0])
    low,high = ramp.color_ramp.elements
    low.color = (.15,.105,.24,1) if dusk else (1.3,.84,.54,1)
    high.position = .28
    high.color = (.013,.04,.125,1) if dusk else (.19,.43,.8,1)
    bg.inputs[1].default_value = .86 if dusk else .81


def render_qa(scene,models,hero_qa=False):
    preview = os.environ.get('WORLD_PREVIEW')=='1'
    out = SOURCE.parent if preview else RENDERS
    if (WORLD/'horizon_mountains.glb').exists():
        bpy.ops.import_scene.gltf(filepath=str(WORLD/'horizon_mountains.glb'))
    knight = standins()
    preview_color()
    lamps = []
    for model in models:
        for p,color,w in model.lights:
            bpy.ops.object.light_add(type='POINT',location=xyz(p))
            light = bpy.context.object.data
            light.color,light.shadow_soft_size = color,.58
            lamps.append((light,w))
    bpy.ops.object.light_add(type='SUN')
    sun = bpy.context.object
    sun.data.angle = radians(8)
    bpy.ops.object.camera_add()
    cam = scene.camera = bpy.context.object
    cam.data.clip_end = 420
    scene.render.resolution_x, scene.render.resolution_y = 1280,720
    scene.render.resolution_percentage = 50 if preview else 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGB'
    scene.render.use_persistent_data = True
    scene.cycles.samples = 3 if preview else 36
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.max_bounces = 3
    scene.cycles.use_denoising = True
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'
    shots = [
        ('castle_hero_day',(17,10,-31),(0,6.55,10),36),
        ('castle_hero_dusk',(-15,8.8,-32),(0,6.45,10),37),
        ('knight_gameplay_cam',(-.34,10.36,14.42),(0,3.9,3),22),
        ('valley_overview',(7,119,87),(0,0,-20),34),
        ('wallbay_detail',(4.7,6.15,-5.94),(0,4.85,WALL_Z),33)]
    for name,pos,target,lens in shots:
        if hero_qa and name not in ('castle_hero_day','castle_hero_dusk','wallbay_detail'):
            continue
        dusk = name.endswith('dusk')
        for o in knight:
            o.hide_render = name!='knight_gameplay_cam' or o.name.startswith('Icosphere')
        sky(scene,dusk)
        sun.data.energy = 1.95 if dusk else 5.4
        sun.data.color = (.39,.56,1) if dusk else (1,.741,.465)
        sun.rotation_euler = xyz((.73,-.74,.36) if dusk else (-.78,-.68,.59)).to_track_quat('-Z','Y').to_euler()
        for light,w in lamps:
            light.energy = w*(1 if dusk else .17)
        cam.location = xyz(pos)
        cam.rotation_euler = (xyz(target)-xyz(pos)).to_track_quat('-Z','Y').to_euler()
        cam.data.lens = lens
        cam.data.type = 'ORTHO' if name=='valley_overview' else 'PERSP'
        if cam.data.type=='ORTHO':
            cam.data.ortho_scale = 155
            scene.world.node_tree.nodes.get('Background').inputs[0].links[0].from_node.color_ramp.elements[0].color = (.045,.077,.12,1)
        scene.render.filepath = str(out/(name+'.png'))
        print('Rendering',name,scene.cycles.samples,flush=True)
        try:
            bpy.ops.render.render(write_still=True)
        except RuntimeError:
            if scene.cycles.device=='CPU':
                raise
            print('Retrying render on CPU',flush=True)
            scene.cycles.device = 'CPU'
            bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    main()
