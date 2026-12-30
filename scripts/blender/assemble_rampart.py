"""Assemble reusable baked modules without re-encoding unchanged scan maps.
Run after rampart_kit.py with the original 0bda15d GLBs under .cache/rampart/original.
"""
from copy import deepcopy
import json
import io
from PIL import Image
from math import pi, sin, cos
from pathlib import Path
import struct
import sys
from unittest.mock import patch

import bmesh
import bpy
import numpy as np
from mathutils import Vector, Matrix

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_godot_world as w
import build_foreground as fg
from rampart_kit import CACHE, OFFSETS

PORT = 'citadel_fortress'
BASIN = 'siege_valley'


class Package:
    """Repack only live accessors and images. Both world scenes are flat and static."""
    def __init__(self, name):
        self.path = CACHE/(name+'.glb')
        self.bin = bytearray()
        self.g = dict(asset=dict(version='2.0',generator='Blender '+bpy.app.version_string+' / assemble_rampart'),
                      scene=0,scenes=[dict(name=name,nodes=[])],nodes=[],meshes=[],materials=[],
                      textures=[],images=[],samplers=[],bufferViews=[],accessors=[],
                      extensionsUsed=['KHR_materials_emissive_strength'])
        self.original,self.source = fg.unpack(CACHE/'original'/self.path.name)
        self.images = {}
        self.names = {}

    def view(self, raw, desc=None):
        self.bin.extend(bytes(-len(self.bin)%4))
        v = dict(desc or {},buffer=0,byteOffset=len(self.bin),byteLength=len(raw))
        self.g['bufferViews'].append(v)
        self.bin.extend(raw)
        return len(self.g['bufferViews'])-1

    def texture(self, name, raw, png=False, clamp=False):
        if name in self.images:
            return self.images[name]
        im = dict(bufferView=self.view(raw),mimeType='image/png' if png else 'image/jpeg',name=name)
        i = self.images[name] = len(self.g['images'])
        self.g['images'].append(im)
        wrap = 33071 if clamp else 10497
        self.g['samplers'].append(dict(wrapS=wrap,wrapT=wrap))
        self.g['textures'].append(dict(source=i,sampler=i))
        return i

    @staticmethod
    def data(g,src,i):
        v = g['bufferViews'][i]
        off = v.get('byteOffset',0)
        return src[off:off+v['byteLength']]

    def material(self,name):
        if name in self.names:
            return self.names[name]
        if name=='Setts' or name.startswith(('CitadelKit','WardKit')):
            tile = name=='Setts'
            kit = 'Citadel' if name.startswith('Citadel') else 'Ward'
            def tex(key):
                if tile:
                    tag = {'Normal':'normal','ORM':'orm','BaseColor':'basecolor'}[key]
                    path = w.HAVEN/'cobblestone_02'/('cobblestone_02_'+tag+'.jpg')
                    buf = io.BytesIO()
                    Image.open(path).save(buf,format='JPEG',quality=86 if key=='Normal' else 79,subsampling=0)
                    return dict(index=self.texture(path.stem,buf.getvalue()))
                path = CACHE/kit/(key+('.png' if key=='Emission' else '.jpg'))
                return dict(index=self.texture(kit+'_'+key,path.read_bytes(),key=='Emission',True))
            mat = dict(name=name,doubleSided=True,normalTexture=tex('Normal'),occlusionTexture=tex('ORM'),
                       pbrMetallicRoughness=dict(baseColorTexture=tex('BaseColor'),metallicRoughnessTexture=tex('ORM')))
            if not tile:
                tint = {'WardKitSun':[1,.42,.065],'WardKitMoon':[.22,.77,1],
                        'WardKitDusk':[.69,.17,1],'CitadelKit':[1,1,1]}[name]
                mat.update(emissiveFactor=tint,emissiveTexture=tex('Emission'),
                           extensions={'KHR_materials_emissive_strength':dict(emissiveStrength=2.5)})
        else:
            g = self.original
            mat = deepcopy(next(m for m in g['materials'] if m['name']==name))
            for bag in [mat,mat.get('pbrMetallicRoughness',{})]:
                for k,item in bag.items():
                    if k.endswith('Texture'):
                        im = g['images'][g['textures'][item['index']]['source']]
                        item['index'] = self.texture(im['name'],self.data(g,self.source,im['bufferView']),
                                                     im['mimeType']=='image/png')
        idx = self.names[name] = len(self.g['materials'])
        self.g['materials'].append(mat)
        return idx

    def append(self,g,source,take):
        meshes,acc = {},{}
        def accessor(old):
            if old not in acc:
                a = g['accessors'][old].copy()
                v = a['bufferView']
                a['bufferView'] = self.view(self.data(g,source,v),g['bufferViews'][v])
                acc[old] = len(self.g['accessors'])
                self.g['accessors'].append(a)
            return acc[old]
        for index in g['scenes'][g['scene']]['nodes']:
            node = g['nodes'][index].copy()
            if not take(node):
                continue
            assert 'children' not in node
            if 'mesh' in node:
                i = node['mesh']
                if i not in meshes:
                    mesh = deepcopy(g['meshes'][i])
                    for p in mesh['primitives']:
                        p['indices'] = accessor(p['indices'])
                        p['attributes'] = {k:accessor(v) for k,v in p['attributes'].items()}
                        if 'material' in p:
                            p['material'] = self.material(g['materials'][p['material']]['name'])
                    meshes[i] = len(self.g['meshes'])
                    self.g['meshes'].append(mesh)
                node['mesh'] = meshes[i]
            self.g['scenes'][0]['nodes'].append(len(self.g['nodes']))
            self.g['nodes'].append(node)

    def save(self):
        self.g['buffers'] = [dict(byteLength=len(self.bin))]
        self.bin.extend(bytes(-len(self.bin)%4))
        raw = json.dumps(self.g,separators=(',',':')).encode()
        raw += b' '*(-len(raw)%4)
        self.path.write_bytes(struct.pack('<4sIII4s',b'glTF',2,28+len(raw)+len(self.bin),len(raw),b'JSON')+
                              raw+struct.pack('<I4s',len(self.bin),b'BIN\0')+self.bin)
        def anchors(g):
            return {n['name']:n.get('translation',[0,0,0]) for n in g['nodes'] if 'mesh' not in n}
        assert anchors(self.g)==anchors(self.original)
        print(self.names,flush=True)
        w.validate(self.path)


def library(kit):
    with bpy.data.libraries.load(str(CACHE/kit/'master.blend')) as (_,dst):
        dst.meshes = [kit]
    mesh = dst.meshes[0]
    result = {}
    for name,x in OFFSETS.items():
        if (kit=='Ward') != (name=='Menhir'):
            continue
        bm = bmesh.new()
        bm.from_mesh(mesh)
        limit = 2 if name in ('Portal','Doors') else .77 if name in ('Banner','Sconce') else .5
        if kit!='Ward':
            bmesh.ops.delete(bm,geom=[v for v in bm.verts if abs(v.co.x-x)>limit], context='VERTS')
        bmesh.ops.translate(bm,verts=list(bm.verts),vec=Vector((-x,0,0)))
        out = bpy.data.meshes.new(name)
        bm.to_mesh(out)
        bm.free()
        assert len(out.polygons)>0
        result[name] = out
    assert sum(len(m.polygons) for m in result.values())==len(mesh.polygons)
    return result


def instance(mesh,name,pos,scale=(1,1,1),angle=0):
    obj = bpy.data.objects.new(name,mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = w.xyz(pos)
    obj.scale = (scale[0],scale[2],scale[1])
    obj.rotation_euler.z = angle
    return obj


def ward(package):
    master = library('Ward')['Menhir']
    variants = {}
    package.append(package.original,package.source,
                   lambda n:not n['name'].startswith(('DayBoundary_','NightBarrier_')))
    for n in package.original['nodes']:
        if not n['name'].startswith(('Socket_DayBoundary_','Socket_NightBarrier_')):
            continue
        key = n['name'][7:]
        inner = key.startswith('Night')
        p = n['translation']
        i = int(key[-2:])
        tint = ('Moon' if i%2 else 'Dusk') if inner else 'Sun'
        # Keep instances unscaled in the final GLB. Four orientations share each tint.
        quarter = round(np.arctan2(p[0],p[2]-11)/(pi/2))%4
        variant = (tint,quarter)
        if variant not in variants:
            mesh = variants[variant] = master.copy()
            mat = 'WardKit'+tint
            mesh.materials.append(bpy.data.materials.get(mat) or bpy.data.materials.new(mat))
            s = 1 if inner else 1.535
            mesh.transform(Matrix.Rotation(quarter*pi/2,4,'Z') @ Matrix.Scale(s,4))
        instance(variants[variant],'Menhir_'+key,p)
    print('Ward variants',len(variants))


def fortress(package):
    # Keep the original proxies, sockets and their precise transforms verbatim.
    protected = lambda n: 'mesh' not in n or n['name'].endswith('-colonly')
    package.append(package.original,package.source,protected)
    parts = library('Citadel')
    mat = bpy.data.materials.new('CitadelKit')
    for mesh in parts.values():
        mesh.materials.append(mat)
    def put(key,pos,scale=(1,1,1),yaw=0):
        instance(parts[key],key,pos,scale,yaw)
    for key in w.LIB.keys() | w.ACCENTS.keys():
        w.MATS[key] = bpy.data.materials.new(key)

    base_arch,base_brazier = w.arch,w.brazier
    def arch(a,x,y,z,r,rise,depth,t,*args,**kwargs):
        if z in (5.39,25.26):
            put('Portal',(x,y,z),(r/1.51,rise/1.01,depth/.54))
        else:
            base_arch(a,x,y,z,r,rise,depth,t,*args,**kwargs)
    def banner(a,x,y,z,width,height):
        put('Banner',(x,y-height,z),(width,height/2.25,1))
    def brazier(a,x,y,z,i):
        put('Sconce',(x,y,z))
        # Retain only the warm flame geometry above the new basket.
        class Flames(w.Model):
            def socket(self,*args): pass
            def mesh(self,m,*args):
                if m=='fire':
                    a.mesh(m,*args)
        base_brazier(Flames('Flames'),x,y,z,i)
    def quoins(a,x,z,width,depth,base,h,courses):
        if a.section not in ('FrontPiers','WestWatch','EastWatch'):
            return original_quoins(a,x,z,width,depth,base,h,courses)
        for i in range(courses):
            u,v = (.495,.321) if i%2 else (.329,.491)
            for sx in (-1,1):
                for sz in (-1,1):
                    put('Quoin',(x+sx*(width/2-u/2+.064),base+h*(i+.5)/courses,z+sz*(depth/2-v/2+.092)),
                        (u/.48,(h/courses-.022)/.42,v/.39),pi*(i%2))
    original_quoins = w.quoins
    class Fortress(w.Model):
        def socket(self,*args): pass
        def box(self,m,x,y,z,width,h,d,b=0,solid=False):
            if m==w.TRIM and h==.12 and (width,d) in [(.86,.58),(.58,.86),(.61,2.32)]:
                put('Crown' if d==2.32 else 'Cap',(x,y,z),yaw=(pi/2 if width==.58 else 0)+pi*(int(x+z)%2))
                return
            super().box(m,x,y,z,width,h,d,b,solid)
        def mesh(self,m,*args):
            if self.section=='Gatehouse' and m in (w.WOOD,'iron','cast'):
                return
            if m!=w.COL:
                super().mesh(m,*args)
    with patch.multiple(w,Model=Fortress,arch=arch,banner=banner,brazier=brazier,quoins=quoins):
        castle = w.castle()
    put('Doors',(0,w.F,5.695))
    pavement = bpy.data.materials.new('Setts')
    count = 0
    for obj in castle.collection.objects:
        if not obj.name.startswith(('Gallery_stone_block','HighBridge_stone_block','citadel_fortress_stone_worn')):
            continue
        # Only large upward surfaces (decks and the 96 treads), never side faces.
        selected = [p for p in obj.data.polygons if p.normal.z>.999 and
                    (p.area>20 or (obj.name.startswith('Gallery_stone_block') and .67<p.area<.95 and len(obj.data.polygons)>1000))]
        if selected:
            obj.data.materials.append(pavement)
            for p in selected:
                p.material_index = 1
            count += len(selected)
    print('Paved faces',count,flush=True)
    assert count == 101, count
    # Batch by part, not by stone. Keep the number of draws independent of repeats.
    for part in parts:
        group = [o for o in bpy.context.scene.objects if o.data==parts[part]]
        print(part,len(group),flush=True)
        fg.active(*group)
        bpy.ops.object.join()
        obj = bpy.context.object
        obj.name = 'Rampart_'+part
        bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)


def assemble(name):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    package = Package(name)
    (fortress if name==PORT else ward)(package)
    path = CACHE/('assembly_'+name+'.glb')
    bpy.ops.export_scene.gltf(filepath=str(path),export_format='GLB',export_yup=True,export_animations=False,
                              export_tangents=True,export_vertex_color='ACTIVE')
    package.append(*fg.unpack(path),lambda n:True)
    package.save()


if __name__=='__main__':
    for target in sys.argv[sys.argv.index('--')+1:]:
        assemble(target)
