"""Make a texture-free, shared distance mesh library for the 9 tactical bricks."""
from pathlib import Path
import sys

import bmesh
import bpy
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'scripts/assets'))
from check_foreground import read

VARIANTS = dict(plain_1='masonry_brick',plain_2='masonry_brick_v2',
                plain_3='masonry_brick_v3',half='masonry_brick_half',
                keystone='brick_keystone',heavy='brick_heavy',overhang='brick_overhang',
                charge='brick_charge',ice_rune='brick_ice_rune')
CACHE = ROOT/'.cache/rampart'


def build(key,stem):
    doc,_,data = read(ROOT/'godot/assets/props'/(stem+'.glb'))
    surfaces = doc['meshes'][0]['primitives']
    pieces = []
    for index,prim in enumerate(surfaces):
        attrs = prim['attributes']
        xyz = data(attrs['POSITION'])
        faces = data(prim['indices']).reshape(-1,3)
        mesh = bpy.data.meshes.new(key)
        mesh.from_pydata((xyz[:,[0,2,1]]*[1,-1,1]).tolist(),[],faces.tolist())
        mesh.materials.append(bpy.data.materials.new(key+('_Glow' if index else '_Stone')))
        obj = bpy.data.objects.new(key,mesh)
        bpy.context.collection.objects.link(obj)
        pieces.append(obj)
        if index and 'TEXCOORD_0' not in attrs:
            continue
        coords = data(attrs['TEXCOORD_0'])[faces]
        uv = mesh.uv_layers.new(name='StoneUV')
        coords[:,:,1] = 1-coords[:,:,1]
        uv.data.foreach_set('uv',coords.ravel())
        if index:
            continue  # Preserve the paired edges and UVs of the light mask.
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.remove_doubles(bm,verts=list(bm.verts),dist=1.e-6)
        bm.to_mesh(mesh)
        bm.free()
        bpy.context.view_layer.objects.active = obj
        dec = obj.modifiers.new('Distance','DECIMATE')
        dec.ratio = 933/len(mesh.polygons)
        dec.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=dec.name)
        # Keep the original silhouette bounds and origin, even on asymmetric slabs.
        p = np.asarray([v.co[:] for v in mesh.vertices])
        reference = xyz[:,[0,2,1]]*[1,-1,1]
        p = reference.min(0)+(p-p.min(0))*np.ptp(reference,0)/np.ptp(p,0)
        mesh.vertices.foreach_set('co',p.astype('f').ravel())
        mesh.update()
    bpy.ops.object.select_all(action='DESELECT')
    for ob in pieces:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = pieces[0]
    if len(pieces)>1:
        bpy.ops.object.join()
    result = pieces[0]
    result.name = key
    total = len(result.data.polygons)
    assert 800<=total<=1200,(key,total)
    print('LOD',key,total,len(result.data.materials),flush=True)


if __name__=='__main__':
    bpy.ops.wm.read_factory_settings(use_empty=True)
    CACHE.mkdir(exist_ok=True,parents=True)
    for key,stem in VARIANTS.items():
        build(key,stem)
    path = CACHE/'brick_distance.glb'
    bpy.ops.export_scene.gltf(filepath=str(path),export_format='GLB',export_yup=True,
                              export_tangents=True,export_animations=False)
    doc,_,data = read(path)
    assert len(doc['meshes'])==9 and not doc.get('images')
    for mesh in doc['meshes']:
        assert 800<=sum(len(data(p['indices']))//3 for p in mesh['primitives'])<=1200
        for p in mesh['primitives']:
            assert all(np.isfinite(data(i)).all() for i in p['attributes'].values())
    print('LOD bytes',path.stat().st_size)
