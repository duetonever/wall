"""Bake static fantasy prop surfaces in rest space. Never change the scene graph."""
from pathlib import Path
import io
import sys
import shutil

import bpy
import bmesh
import numpy as np
from PIL import Image
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE),str(HERE.parent/'assets')]
import build_foreground as fg
import check_foreground as check

SIEGE = {'enemy_mantlet','enemy_ram','king_crown_shield'}
INTERIOR = {'castle_bed_sanctum','easter_lore_shrine'}
MATERIAL = {
    'brick':'ashlar','gilt':'brass','iron':'forged','oak':'oak','stone_worn':'basalt',
    'stone_trim':'slate','copper':'bronze','arcane':'glow_violet','obsidian':'coal',
    'silver':'pewter','soul':'glow_cyan','cyan':'jade','shadow':'void_shadow',
    'teal':'teal','cord':'cordage','fire':'ember','pitch':'pitchglow','blue_steel':'steel',
    'amberglass':'ember','linen':'cordage','glass':'pewter','velvet':'violet',
    'amethyst':'glow_violet','hide':'leather','sigil':'glow_cyan',
}


def siege_ids(g,view,read,p):
    """Recover visual regions from the legacy packed maps by connected shell.
    The source GLBs collapsed all material names to a single 'forged' slot.
    """
    pbr = g['materials'][p['material']]['pbrMetallicRoughness']
    xyz = read(p['attributes']['POSITION'])
    faces = read(p['indices']).reshape(-1,3)
    uv = read(p['attributes']['TEXCOORD_0'])[faces].mean(1)
    def sample(key):
        tex = g['textures'][pbr[key]['index']]
        source = g['images'][tex['source']]['bufferView']
        data = np.asarray(Image.open(io.BytesIO(view(source))).convert('RGB'),float)/255
        i,j = np.floor(uv*[data.shape[1],data.shape[0]]).astype(int).T
        return data[j%data.shape[0],i%data.shape[1]]
    rgb = sample('baseColorTexture')
    orm = sample('metallicRoughnessTexture')
    _,ids = np.unique(xyz.round(5),axis=0,return_inverse=True)
    edges = ids.reshape(-1)[faces]
    size = ids.max()+1
    adj = coo_matrix((np.ones(edges.size),(edges.ravel(),np.roll(edges,1,axis=1).ravel())),shape=(size,size))
    count,group = connected_components(adj,directed=False)
    labels = group[edges[:,0]]
    result = np.empty(len(faces),object)
    for i in np.unique(labels):
        mask = labels==i
        r,g,b = np.median(rgb[mask],0)
        metal = np.median(orm[mask,2])
        if metal>.43:
            key = 'bronze' if r>1.16*g else ('steel' if b>.48 else 'forged')
        elif metal>.21:
            key = 'wine' if r>1.45*g else 'dark_iron'
        else:
            key = 'leather_dark' if r<.335 else 'walnut' if r<.52 else 'oak'
        result[mask] = key
    return result.tolist()


def origins(doc):
    absolute = {}
    def visit(i,offset):
        node = doc['nodes'][i]
        assert not set(node).intersection(('rotation','matrix','scale'))
        pos = offset+node.get('translation',[0,0,0])
        # Project moving pieces away from their housing, undoing exactly
        # this translation on export. Avoid tracing through a closed lid.
        if node['name'] in ('Trigger','Lid','Fuse'):
            pos = pos + [0,1.25,0]
        # Separate flush stone courses during projection only. A ray
        # starting inside the next slab would hit its back face.
        if node['name']=='Glyph_stone_worn':
            pos = pos + [0,-.032,0]
        elif node['name']=='Glyph_stone_trim':
            pos = pos + [0,-.016,0]
        if 'mesh' in node:
            assert node['mesh'] not in absolute
            absolute[node['mesh']] = pos
        for child in node.get('children',[]):
            visit(child,pos)
    for root in doc['scenes'][doc['scene']]['nodes']:
        visit(root,np.zeros(3))
    assert len(absolute)==len(doc['meshes'])
    return absolute


def static_data(path):
    g,view,read = check.read(path)
    offsets = origins(g)
    points,faces,materials,owners = [],[],[],[]
    start = 0
    for i,mesh in enumerate(g['meshes']):
        for p in mesh['primitives']:
            vertices = read(p['attributes']['POSITION']) + offsets[i]
            triangles = read(p['indices']).reshape(-1,3).astype(int)
            if path.stem in SIEGE:
                keys = siege_ids(g,view,read,p)
            else:
                keys = [MATERIAL[g['materials'][p['material']]['name']]]*len(triangles)
            points.extend(vertices)
            owners.extend([i]*len(vertices))
            faces.extend(triangles+start)
            materials.extend(keys)
            start += len(vertices)
    return np.array(points),np.array(faces),materials,np.array(owners),None


def low_mesh(path):
    name = path.stem
    if name in INTERIOR:
        a = fg.geo.geometry(name)
        vertices,faces,uv = a.p,a.faces,a.uv
        owners = np.zeros(len(vertices),int)
        materials = [MATERIAL.get(a.parts[i][1],a.parts[i][1]) for i in a.face_parts]
    else:
        vertices,faces,materials,owners,uv = static_data(path)
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata((vertices[:,[0,2,1]]*[1,-1,1]).tolist(),[],faces.tolist())
    keys = sorted(set(materials))
    for key in keys:
        mesh.materials.append(bpy.data.materials.new(key))
    mesh.polygons.foreach_set('material_index',np.array([keys.index(k) for k in materials],np.int32))
    obj = bpy.data.objects.new(name,mesh)
    bpy.context.collection.objects.link(obj)
    fg.active(obj)
    for i in np.unique(owners):
        obj.vertex_groups.new(name=str(i)).add(np.where(owners==i)[0].tolist(),1.,'REPLACE')
    if uv is not None:
        if name=='easter_lore_shrine':
            uv[:,:,0] *= .962
        mesh.uv_layers.new(name='Atlas').data.foreach_set('uv',uv.ravel())
    else:
        # Restore split glTF seams within each original object. Never merge
        # vertices between different pivots, even if they coincide at rest.
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bm.verts.index_update()
        # Store the handles before any weld. BMesh can reindex after each edit.
        groups = [[v for v in bm.verts if owners[v.index]==i] for i in np.unique(owners)]
        for group in groups:
            bmesh.ops.remove_doubles(bm,verts=group,dist=.000001)
        bm.to_mesh(mesh)
        bm.free()
        assert len(mesh.polygons)==len(faces),(name,len(faces),len(mesh.polygons))
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        compact = name in ('castle_rack','loot_chest','caltrops')
        bpy.ops.uv.smart_project(angle_limit=.34 if name=='caltrops' else .61 if compact else .96,island_margin=.0026,margin_method='ADD')
        if compact:
            bpy.ops.uv.select_all(action='SELECT')
            bpy.ops.uv.pack_islands(rotate=True,margin=.0028,margin_method='ADD',shape_method='CONVEX')
        bpy.ops.object.mode_set(mode='OBJECT')
        for loop in mesh.uv_layers.active.data:
            loop.uv.x *= .92
    owner = np.array([int(obj.vertex_groups[v.groups[0].group].name) for v in mesh.vertices])
    chunks = owner[np.array([p.vertices[:] for p in mesh.polygons])]
    assert (chunks==chunks[:,:1]).all(), 'Weld crossed a pivot'
    print('Low',name,len(mesh.polygons),keys,flush=True)
    return obj,keys


def partition(doc,obj,ids,indices,xyz):
    offsets = origins(doc)
    owner = np.array([int(obj.vertex_groups[v.groups[0].group].name) for v in obj.data.vertices])[ids]
    faces = indices.reshape(-1,3)
    assert (owner[faces]==owner[faces[:,0,None]]).all()
    for i,mesh in enumerate(doc['meshes']):
        chosen = faces[owner[faces[:,0]]==i]
        assert len(chosen)
        used,local = np.unique(chosen,return_inverse=True)
        yield mesh,used,local,xyz[used]-offsets[i]


def build(name):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    folder = fg.CACHE/name
    folder.mkdir(exist_ok=True,parents=True)
    source = fg.ASSETS/('siege' if name in SIEGE else 'props')/(name+'.glb')
    if not (folder/'baseline.glb').exists():
        if check.read(source)[0]['materials'][0]['name']==name+'_PBR':
            raise ValueError(f'Restore {name} baseline from 0bda15d first. See docs/ATLAS_PROPS.md')
        shutil.copyfile(source,folder/'baseline.glb')
    source = folder/'source'/source.name
    source.parent.mkdir(exist_ok=True)
    shutil.copyfile(folder/'baseline.glb',source)
    fg.SIZE = 2048 if name in SIEGE | INTERIOR else 1024
    obj,keys = low_mesh(source)
    fields = fg.raster(obj.data,folder)
    saved = fg.LOOK.copy()
    try:
        if name=='rune_trap':
            # Keep thin relief inside the 3.2 mm projection cage.
            for key in ('basalt','slate','coal'):
                fg.LOOK[key] = (*fg.LOOK[key][:-1],.0045)
        normal,ao = fg.bake(obj,fg.high_mesh(obj),folder)
        maps = fg.compose(folder,keys,fields,normal,ao)
    finally:
        fg.LOOK.update(saved)
    fg.export(source,obj,maps,partition=partition,quality=(72,83) if fg.SIZE==1024 else (86,90))


if __name__=='__main__':
    for target in sys.argv[sys.argv.index('--')+1:]:
        build(target)
