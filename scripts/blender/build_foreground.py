"""Godot foreground • run in Blender, see docs/FOREGROUND.md."""
import argparse
import io
import json
import math
from pathlib import Path
import struct
import sys

import bmesh
import bpy
import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import tactical_props_geo as geo
from foreground_cloth import actor
import foreground_props

ROOT = HERE.parents[1]
ASSETS = ROOT / 'godot/assets'
SCANS = ASSETS / 'third_party/polyhaven/textures'
CACHE = ROOT / '.cache/foreground'
SIZE = 2048
BRAZIER = 'wraith_summon_brazier'


def brazier():
    """Ruined shrine. Open lattice over a bed of split fuel, six bound votive ribs."""
    a = geo.Assembly(BRAZIER)
    rng = np.random.default_rng(196)
    x, z, y = geo.X, geo.Y, geo.Z  # Assembly uses Y up
    for h, radius, depth in [(0, .545, .13), (.126, .447, .102), (.22, .31, .38), (.59, .336, .094)]:
        count = 12
        sections = []
        for dh, dr in [(0, -.021), (.016, 0), (depth - .019, -.003), (depth, -.029)]:
            edge = []
            for t in geo.angles(count):
                rad = radius + dr + rng.uniform(-.014, .006) - (.08 if h == .22 and dh > .2 else 0)
                edge.append(rad*(math.cos(t)*x - math.sin(t)*y) + (h+dh)*z)
            sections.append(edge)
        a.loft('basalt', sections)
    geo.lathe(a, 'forged', (0, 0, 0), [(.65,.275),(.69,.315),(.745,.31),(.86,.392),
                                        (.88,.393),(.89,.35)], 36)

    def band(h, radius, width, key='forged'):
        rings = []
        for r, height in [(radius-.022,h), (radius,h), (radius,h+width), (radius-.022,h+width)]:
            rings.append([r*(math.cos(t)*x - math.sin(t)*y) + height*z for t in geo.angles(48)])
        a.loft(key, rings, closed=True)

    for params in [(.122,.505,.029),(.256,.314,.043),(.556,.255,.04),
                   (.68,.32,.021,'bronze'),(.839,.402,.049),(1.123,.503,.058),
                   (1.178,.509,.012,'bronze')]:
        band(*params)
    for i, t in enumerate(geo.angles(18)):
        v = math.cos(t)*x + math.sin(t)*y
        u = np.cross(z,v)
        points = [(.362,.8),(.408,.916),(.479,1.07),(.497,1.19)]
        if i % 3 == 0:
            points.extend([(.512,1.24),(.474,1.304),(.421,1.335)])
            geo.ribbon(a,'forged',[r*v+h*z for r,h in [(.49,.127),(.32,.25),(.258,.56),
                                                       (.317,.683)]],.039,.064,u)
            geo.stud(a,'bronze',.313*v+.278*z,.023,v)
            geo.crystal(a,'jade',.315*v+.33*z,.256*v+.515*z,.026,4)
        geo.ribbon(a,'forged',[r*v+h*z for r,h in points],.031,.047,u)
        geo.stud(a,'bronze',.508*v+1.151*z,.017,v,n=6)
        # A narrow chevron between ribs leaves daylight through the basket.
        w = math.cos(t+math.pi/9)*x + math.sin(t+math.pi/9)*y
        geo.tube(a,'forged',[.466*v+1.05*z,.436*geo.unit(v+w)+.937*z,.466*w+1.05*z],.011,5)

    geo.lathe(a,'jade',(0,0,0),[(.864,.355),(.915,.368)],36)
    for i in range(67):
        t = i*2.39996
        r = .354*math.sqrt(i/67)
        p = r*(math.cos(t)*x + math.sin(t)*y) + (.904+.053*(1-r/.36))*z
        axis = geo.unit(rng.uniform(-1,1,3)*[1,.6,1])
        rad = rng.uniform(.036,.071)
        geo.tube(a,'coal',[p+axis*rad*d for d in (-1.1,-.45,.7,1.1)],rad*np.array([.58,1,.86,.34]),5)
    for i,t in enumerate(geo.angles(9)):
        v = math.cos(t)*x + math.sin(t)*y
        p = rng.uniform(.06,.2)*v + .914*z
        tip = rng.uniform(.21,.31)*v + rng.uniform(1.13,1.43)*z
        geo.crystal(a,'jade',p,tip,rng.uniform(.034,.068),5)
    # Interrupted facets and a bright thin fault instead of a solid cyan crown.
    for offset, height, width in [(-.048,1.53,.063),(.056,1.65,.075),(.136,1.34,.041)]:
        geo.crystal(a,'jade',offset*x+.94*z,(offset-.08)*x+height*z,width,6)
        geo.crystal(a,'pearl',(offset+.02)*x+1.01*z,(offset-.066)*x+(height-.044)*z,.013,4)
    geo.pack(a)
    verts = np.concatenate(a.points)
    verts = ((verts-verts.min(0))/np.ptp(verts,0) - [.5,0,.5])*geo.PROPS[BRAZIER][0]
    m = bpy.data.meshes.new(BRAZIER)
    m.from_pydata((verts[:,[0,2,1]]*[1,-1,1]).tolist(), [], a.faces.tolist())
    uv = m.uv_layers.new(name='Atlas')
    uv.data.foreach_set('uv',a.uv.ravel())
    keys = sorted({key for _, key in a.parts})
    for key in keys:
        m.materials.append(bpy.data.materials.new(key))
    for face, part in zip(m.polygons,a.face_parts):
        face.material_index = keys.index(a.parts[part][1])
    obj = bpy.data.objects.new(BRAZIER, m)
    bpy.context.collection.objects.link(obj)
    return obj


def active(obj, *others):
    bpy.ops.object.select_all(action='DESELECT')
    for ob in (obj, *others):
        ob.select_set(True)
    bpy.context.view_layer.objects.active = obj


def apply(obj, mod):
    active(obj)
    bpy.ops.object.modifier_apply(modifier=mod.name)


def image(name, channel):
    path = SCANS/name/(name+'_'+channel+('.png' if channel=='disp' else '.jpg'))
    img = Image.open(path).convert('RGB')
    if img.height != img.width:
        img = img.resize((img.width,img.width),Image.Resampling.LANCZOS)
    return np.asarray(img,np.float32)/255


def high_mesh(low):
    hi = low.copy()
    hi.data = low.data.copy()
    bpy.context.collection.objects.link(hi)
    # Apply the narrow rollover to high only. No changes to the UV mesh.
    bevel = hi.modifiers.new('Arrises', 'BEVEL')
    bevel.width = .0028
    bevel.segments = 3
    bevel.angle_limit = .57
    bevel.use_clamp_overlap = False
    bevel.harden_normals = False
    apply(hi,bevel)
    sub = hi.modifiers.new('Relief','SUBSURF')
    sub.subdivision_type = 'SIMPLE'
    sub.levels = 1
    apply(hi,sub)
    m = hi.data
    coords = np.empty((len(m.vertices),3),np.float32)
    normals = np.empty_like(coords)
    m.vertices.foreach_get('co',coords.ravel())
    m.vertices.foreach_get('normal',normals.ravel())
    ids = np.zeros(len(coords),np.int32)
    for f in m.polygons:
        ids[list(f.vertices)] = f.material_index
    for i,mat in enumerate(m.materials):
        scan, _, _, _, tile, depth = LOOK[mat.name]
        take = ids == i
        if not depth or not take.any():
            continue
        disp = image(scan,'disp')[:,:,0]
        xyz = coords[take]/tile
        weights = normals[take]**4
        weights /= np.maximum(1e-6,weights.sum(1)[:,None])
        u,v,w = (np.floor(xyz*len(disp)).astype(int)%len(disp)).T
        height = (weights*np.stack([disp[-w,v],disp[-w,u],disp[-v,u]],1)).sum(1)
        coords[take] += ((height-.5)*depth)[:,None]*normals[take]
    m.vertices.foreach_set('co',coords.ravel())
    m.update()
    m.materials.clear()
    m.materials.append(bpy.data.materials.new('Projection'))
    print('High vertices',len(coords),flush=True)
    return hi


def bake(low, hi, folder):
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.seed = 113
    scene.world = bpy.data.worlds.new('Bake')
    scene.world.light_settings.distance = .135
    target = bpy.data.materials.new('Receiver')
    target.use_nodes = True
    nodes = target.node_tree.nodes
    tex = nodes.new('ShaderNodeTexImage')
    nodes.active = tex
    low.data.materials.clear()
    low.data.materials.append(target)
    active(low,hi)
    results = []
    for kind,samples in [('NORMAL',1),('AO',12)]:
        dst = bpy.data.images.new(kind,SIZE,SIZE,alpha=True,float_buffer=True)
        dst.colorspace_settings.name = 'Non-Color'
        tex.image = dst
        scene.cycles.samples = samples
        bpy.ops.object.bake(type=kind, use_selected_to_active=True, cage_extrusion=.0032,
                            max_ray_distance=.009, margin=5, margin_type='EXTEND',normal_space='TANGENT')
        pixels = np.empty((SIZE,SIZE,4),np.float32)
        dst.pixels.foreach_get(pixels.ravel())
        data = pixels[::-1,:,:3].copy()
        save(folder/("cage_"+kind+'.png'),data)
        results.append(np.clip(data*255+.5,0,255).astype(np.uint8).astype(np.float32)/255)
        bpy.data.images.remove(dst)
    bpy.data.objects.remove(hi,do_unlink=True)
    return results[0],results[1][:,:,0]


def save(path,pixels):
    Image.fromarray(np.uint8(np.clip(pixels,0,1)*255+.5)).save(path)


# Scan, sRGB midtone, roughness, metal, repeat in metres, relief in metres.
LOOK = {
    'ashlar':('lichen_rock',(102,100,96),.84,0,1.12,.018),
    'ivory':('cliff_side',(124,113,91),.74,0,.78,.006),
    'slate':('cliff_side',(85,83,80),.8,0,.64,.012),
    'pewter':('metal_plate_02',(103,105,105),.59,.71,.46,.002),
    'brass':('metal_plate_02',(133,99,57),.48,.68,.54,.002),
    'walnut':('dark_wooden_planks',(90,65,48),.67,0,1.58,.006),
    'oak':('dark_wooden_planks',(127,94,66),.62,0,1.32,.006),
    'cordage':('rough_linen',(127,108,83),.83,0,.34,.001),
    'wine':('poly_wool_herringbone',(99,42,45),.82,0,.63,.001),
    'pitchglow':('rust_coarse_01',(43,29,21),.2,.03,.53,.001),
    'rust':('rust_coarse_01',(65,37,27),.54,.09,.51,.002),
    'amberglass':('rust_coarse_01',(92,48,22),.26,.05,.48,.001),
    'ember':('rust_coarse_01',(110,56,24),.35,.05,.44,.001),
    'steel':('metal_plate_02',(142,151,156),.34,.85,.54,.002),
    'steel_bright':('metal_plate_02',(180,184,183),.24,.92,.51,.001),
    'dark_iron':('metal_plate_02',(79,84,92),.52,.8,.46,.003),
    'rusted_iron':('rust_coarse_01',(99,81,69),.58,.65,.56,.003),
    'gold':('metal_plate_02',(171,128,66),.34,.81,.47,.001),
    'chainmail':('metal_plate_02',(76,82,87),.47,.79,.26,.002),
    'leather':('brown_leather',(100,66,49),.51,0,.45,.002),
    'leather_dark':('brown_leather',(63,45,37),.59,0,.42,.002),
    'bone':('lichen_rock',(185,167,129),.6,0,.69,.001),
    'bone_dark':('lichen_rock',(149,138,115),.61,0,.54,.001),
    'void_shadow':('rough_linen',(11,8,9),.96,0,.65,0),
    'crimson':('poly_wool_herringbone',(123,46,49),.84,0,.71,.005),
    'violet':('poly_wool_herringbone',(76,55,88),.81,0,.81,.005),
    'teal':('rough_linen',(43,81,80),.86,0,.65,.005),
    'gambeson':('rough_linen',(54,55,61),.86,0,.65,.003),
    'glow_cyan':('lichen_rock',(34,184,191),.29,0,.45,0),
    'glow_violet':('lichen_rock',(131,61,204),.28,0,.45,0),
    'basalt':('lichen_rock',(91,89,85),.82,0,1.05,.019),
    'forged':('metal_plate_02',(92,89,84),.57,.72,.53,.002),
    'bronze':('metal_plate_02',(161,121,67),.39,.79,.36,.001),
    'coal':('cliff_side',(47,43,41),.92,0,.31,.012),
    'jade':('lichen_rock',(35,112,110),.28,.07,.51,.003),
    'pearl':('lichen_rock',(113,209,205),.21,.02,.4,.001)
}


def array(items, name, width, dtype=np.float32):
    data = np.empty(len(items)*width, dtype)
    items.foreach_get(name,data)
    return data.reshape(-1,width)


def unit(v):
    return v / np.maximum(np.linalg.norm(v,axis=-1,keepdims=True),1.e-8)


def raster(m,folder,offset=4):
    """Rasterise exact face IDs, object space, and a signed edge curvature mask."""
    assert all(len(f.vertices)==3 for f in m.polygons)
    m.calc_tangents()
    uv = array(m.uv_layers.active.data,'uv',2).reshape(-1,3,2).astype(float)
    assert np.isfinite(uv).all() and uv.min()>=-1e-5 and uv.max()<=1.00001
    uv[:,:,1] = 1-uv[:,:,1]
    uv = uv*SIZE-.5
    idx = array(m.loops,'vertex_index',1,np.int32).reshape(-1,3)
    pos = array(m.vertices,'co',3)[idx]
    normal = array(m.loops,'normal',3).reshape(-1,3,3)
    tangent = array(m.loops,'tangent',3).reshape(-1,3,3)
    sign = array(m.loops,'bitangent_sign',1).reshape(-1,3)
    material = array(m.polygons,'material_index',1,np.int32).ravel()
    bm = bmesh.new()
    bm.from_mesh(m)
    bm.normal_update()
    angle = np.array([e.calc_face_angle_signed(0.) for e in bm.edges],np.float32)
    bm.free()
    bends = angle[array(m.loops,'edge_index',1,np.int32).reshape(-1,3)[:,[1,2,0]]]
    sides = np.roll(pos,1,axis=1)-np.roll(pos,-1,axis=1)
    area = np.linalg.norm(np.cross(sides[:,0],sides[:,1]),axis=1)
    alt = area[:,None]/np.maximum(np.linalg.norm(sides,axis=2),1.e-8)
    ids = np.zeros((SIZE,SIZE),np.uint8)
    xyz, nrm, tan = [np.zeros((SIZE,SIZE,3),np.float32) for _ in range(3)]
    hand, curve = [np.zeros_like(ids,np.float32) for _ in range(2)]
    lo = np.maximum(0,np.ceil(uv.min(1)).astype(int))
    extent = np.maximum(0,np.minimum(SIZE,np.floor(uv.max(1)).astype(int)+1)-lo)
    count = extent.prod(1)
    owner = np.full_like(ids,-1,dtype=np.int32)
    seen = np.zeros_like(ids)
    for i in range(0,len(idx),96):
        sizes = count[i:i+96]
        f = np.repeat(np.arange(i,i+len(sizes)),sizes)
        k = np.arange(len(f))-np.repeat(sizes.cumsum()-sizes,sizes)
        x = k%extent[f,0]+lo[f,0]
        y = k//extent[f,0]+lo[f,1]
        a,b,c = uv[i:i+96].transpose(1,0,2)
        ax,ay = (a-c).T
        bx,by = (b-c).T
        det = ax*by-bx*ay
        if np.any(np.abs(det)<1.e-10):
            raise ValueError('degenerate UV triangle')
        j = f-i
        dx,dy = x-c[j,0],y-c[j,1]
        u = (dx*by[j]-dy*bx[j])/det[j]
        v = (dy*ax[j]-dx*ay[j])/det[j]
        ok = (u>=0)&(v>=0)&(u+v<=1)
        x,y,f = x[ok],y[ok],f[ok]
        w = np.stack([u[ok],v[ok],1-u[ok]-v[ok]],1).astype(np.float32)
        np.add.at(seen,(y,x),(w.min(1)>1e-5).astype(np.uint8))
        owner[y,x] = f
        ids[y,x] = 1+material[f]
        for out,src in [(xyz,pos),(nrm,normal),(tan,tangent)]:
            out[y,x] = np.einsum('ij,ijk->ik',w,src[f])
        hand[y,x] = sign[f,0]
        curve[y,x] = (np.exp(-w*alt[f]/.003)*bends[f]).sum(1)
    collisions = int((seen>1).sum())
    print('UV occupancy',np.mean(ids>0),'overlap pixels',collisions,flush=True)
    if collisions:
        # Unfold self-overlapping projection fragments into a reserved side strip.
        fix = np.unique(owner[seen>1])
        flat = array(m.uv_layers.active.data,'uv',2).reshape(-1,3,2)*SIZE
        for face in fix:
            local = flat[face]-flat[face].min(0)
            local *= min(1,64/max(local.max(0)))
            flat[face] = local+[SIZE-70,offset]
            offset += math.ceil(local[:,1].max())+7
        assert offset < SIZE and folder.name != BRAZIER
        m.uv_layers.active.data.foreach_set('uv',(flat/SIZE).ravel())
        m.update()
        return raster(m,folder,offset)
    save(folder/'material_id.png',ids/len(m.materials))
    save(folder/'height_up_curvature.png',np.dstack([xyz[:,:,2]/pos[:,:,2].max(),
                                                     nrm[:,:,2]*.5+.5,.5+curve*.35]))
    return ids, xyz, nrm, tan, hand, curve


def compose(folder,keys,fields,normal,ao):
    ids, xyz, nrm, tan, hand, curve = fields
    rgb, orm, emission = [np.zeros_like(xyz) for _ in range(3)]
    missed = (normal[:,:,2]<.01)&(ids!=0)
    print('Unprojected or reversed samples',missed.sum(),flush=True)
    normal[missed] = [.5,.5,1]
    ao[missed] = 1
    # Mask-weighted denoise avoids pulling black through chart boundaries.
    ao = gaussian_filter(ao*(ids>0),1)/np.maximum(.0001,gaussian_filter((ids>0).astype('f'),1))
    rust = image('rust_coarse_01','basecolor')
    for i,key in enumerate(keys,1):
        scan, tint, rough, metal, tile, _ = LOOK[key]
        color, micro, arm = [image(scan,ch) for ch in ('basecolor','normal','orm')]
        # Prefilter scans at the receiving texel footprint, especially on small ironwork.
        sigma = max(.45, 1.4/tile)
        for tex in (color, micro, arm):
            gaussian_filter(tex,(sigma,sigma,0),mode='wrap',output=tex)
        median = np.maximum(.03,np.mean(color[::4,::4],(0,1)))
        y,x = np.where(ids==i)
        for start in range(0,len(y),180000):
            at = (y[start:start+180000],x[start:start+180000])
            p,n,t = xyz[at],unit(nrm[at]),unit(tan[at])
            b = np.cross(n,t)*hand[at][:,None]
            weights = n**6
            weights /= np.maximum(weights.sum(1)[:,None],1.e-6)
            col, bump, surface, oxide = [np.zeros_like(n) for _ in range(4)]
            for axis,(s,v) in enumerate([(1,2),(0,2),(0,1)]):
                w = weights[:,axis,None]
                uv = np.floor(p[:,[s,v]]*[1,-1]/tile*len(color)).astype(int)%len(color)
                sample = uv[:,1],uv[:,0]
                col += w*color[sample]
                surface += w*arm[sample]
                bump[:,[s,v]] += w*(micro[sample][:,:2]*2-1)
                oxide += w*rust[sample]
            col = np.clip((col/median)**.89,.29,2.2)*(np.asarray(tint)/255)
            occ = np.clip(ao[at][:,None],0,1)
            up = np.maximum(0,n[:,2,None])
            worn = np.clip(curve[at][:,None]*.86,0,1)*occ
            occluded = np.clip(.78-occ,0,.78)
            dryness = surface[:,1,None]-.5
            r = rough+dryness*.42
            metallic = np.full_like(r,metal)
            if metal>.5:
                exposed = worn*(.68+.32*surface[:,0,None])
                tarnish = np.clip((oxide[:,0,None]-.38)*1.35+occluded*.85,0,.75)*(1-exposed)
                col = col*(1-tarnish)+oxide*tarnish*.73
                col = col*(1-exposed*.66)+exposed*.66*np.array([.77,.75,.7])
                r = r*(1-exposed)+.22*exposed+tarnish*.27
                metallic = metallic*(1-tarnish)+exposed*.1
            else:
                col *= 1+.23*worn
                mud = np.clip((.34-p[:,2,None])/.26,0,1)*(.22+.72*dryness)
                col = col*(1-mud)+mud*oxide*.54
                r += .09*mud
            col *= 1-.18*occluded
            col += up*occluded*.055
            if folder.name=='castle_oil_cauldron' and key in ('forged','bronze','brass','pewter'):
                # Charred underside and irregular wet tracks down the painted outer shell.
                radius = np.linalg.norm(p[:,:2],axis=1)[:,None]
                inside = np.clip((.55-radius)*24,0,1)
                scorch = inside*np.clip((.9-p[:,2,None])*2,0,1)
                stain = np.clip((oxide[:,0,None]-.35)*3.5,0,1)
                spill = np.clip((.21-abs(p[:,0,None]))*7,0,1)*np.clip((p[:,2,None]-.63)*2,0,1)
                spill *= stain*np.clip(-p[:,1,None]*4,0,1)
                col *= (1-.64*scorch)*(1-.69*spill)
                metallic *= (1-.91*scorch)*(1-.92*spill)
                r = r*(1-scorch)+.89*scorch
                r = r*(1-spill)+.21*spill
            rgb[at] = col
            orm[at] = np.hstack([occ*(.86+.14*surface[:,0,None]),np.clip(r,.17,.96),metallic])
            if key in ('jade','pearl','glow_cyan','glow_violet','ember','glow_ember','amber'):
                glow = {'jade':(.035,.57,.55),'pearl':(.6,1,1),'glow_cyan':(.05,.95,1),
                        'glow_violet':(.71,.23,1),'ember':(1,.37,.09),'glow_ember':(1,.25,.052),'amber':(1,.49,.12)}[key]
                emission[at] = glow*(.35+.85*surface[:,0,None])*(.68+.5*dryness)
                if key == 'jade':
                    fault = np.clip((col[:,1,None]-.52)*7.,0,1)
                    radiance = np.clip((1.31-p[:,2,None])*1.75,.10,.94)
                    emission[at] *= np.maximum(fault,radiance)
                    rgb[at] *= .49+.42*fault
            # Reproject the scan gradients into the same Mikk frame as the cage bake.
            macro = normal[at]*2-1
            macro[:,:2] += .63*np.stack([(bump*t).sum(1),(bump*b).sum(1)],1)
            normal[at] = .5+.5*unit(macro)
    near = distance_transform_edt(ids==0,return_distances=False,return_indices=True)
    maps = {}
    for name,pixels in [('BaseColor',rgb),('Normal',normal),('ORM',orm),('Emission',emission)]:
        if name=='Emission' and not pixels.any():
            continue
        padded = pixels[tuple(near)]
        if name=='Normal':
            padded = .5+.5*unit(padded*2-1)
        maps[name] = Image.fromarray(np.uint8(np.clip(padded,0,1)*255+.5))
        maps[name].save(folder/(name+'.png'))
    return maps


def unpack(path):
    raw = path.read_bytes()
    magic,ver,total,n = struct.unpack_from('<4sIII',raw)
    assert magic==b'glTF' and ver==2 and total==len(raw)
    return json.loads(raw[20:20+n]),raw[28+n:]


def king_parts(doc,xyz,indices):
    faces = indices.reshape(-1,3)
    is_shield = xyz[:,0]>1.75
    assert (is_shield[faces]==is_shield[faces[:,0,None]]).all()
    for mesh in doc['meshes']:
        rigid = mesh['name']=='BossShield_Mesh'
        selected = faces[is_shield[faces[:,0]]==rigid]
        assert len(selected)
        vertices,local = np.unique(selected,return_inverse=True)
        yield mesh,vertices,local,xyz[vertices]-([3,0,0] if rigid else [0,0,0])


def export(path,low,maps,partition=None,quality=(86,90)):
    """Preserve node hierarchy, sockets, bind poses and every sampled track byte for byte."""
    doc,source = unpack(path)
    binary = bytearray()
    old_views,old_acc = doc['bufferViews'],doc['accessors']
    doc.update(bufferViews=[],accessors=[],images=[],textures=[],samplers=[{'wrapS':33071,'wrapT':33071}])
    doc['asset']['generator'] = 'Blender '+bpy.app.version_string+' / build_foreground.py'

    def view(raw):
        binary.extend(bytes(-len(binary)%4))
        doc['bufferViews'].append(dict(buffer=0,byteOffset=len(binary),byteLength=len(raw)))
        binary.extend(raw)
        return len(doc['bufferViews'])-1

    remap = {}
    def keep(index):
        if index not in remap:
            item = old_acc[index].copy()
            src = old_views[item['bufferView']]
            start = src.get('byteOffset',0)
            item['bufferView'] = view(source[start:start+src['byteLength']])
            assert 'byteStride' not in src
            remap[index] = len(doc['accessors'])
            doc['accessors'].append(item)
        return remap[index]

    for anim in doc.get('animations',[]):
        for samp in anim['samplers']:
            for key in ('input','output'):
                samp[key] = keep(samp[key])
    for skin in doc.get('skins',[]):
        skin['inverseBindMatrices'] = keep(skin['inverseBindMatrices'])

    def acc(arr,component=5126,bounds=False):
        arr = np.asarray(arr,dtype={5126:'<f4',5125:'<u4',5123:'<u2',5121:'u1'}[component])
        assert np.isfinite(arr).all()
        item = dict(bufferView=view(arr.tobytes()),componentType=component,count=len(arr),
                    type=['SCALAR','VEC2','VEC3','VEC4'][arr.shape[1]-1])
        if bounds:
            item.update(min=arr.min(0).tolist(),max=arr.max(0).tolist())
        doc['accessors'].append(item)
        return len(doc['accessors'])-1

    def yup(v):
        return v[:,[0,2,1]]*np.array([1,1,-1],np.float32)

    m = low.data
    m.calc_tangents()
    vert = array(m.loops,'vertex_index',1,np.int32).ravel()
    uv = array(m.uv_layers.active.data,'uv',2)
    uv[:,1] = 1-uv[:,1]
    tangent = yup(array(m.loops,'tangent',3))
    # A collapsed UV derivative can make Mikk return a zero vector at a
    # split corner. Keep the imported normal and supply a stable perpendicular.
    bad = np.linalg.norm(tangent,axis=1)<1e-6
    if bad.any():
        n = yup(array(m.loops,'normal',3))[bad]
        tangent[bad] = unit(np.cross(n,np.eye(3)[np.argmin(abs(n),axis=1)]))
        print('Singular tangent repairs',bad.sum(),flush=True)
    data = np.hstack([vert[:,None],uv,yup(array(m.loops,'normal',3)),tangent,
                      -array(m.loops,'bitangent_sign',1)])
    unique,indices = np.unique(data,axis=0,return_inverse=True)
    ids = unique[:,0].astype(int)
    xyz = yup(array(m.vertices,'co',3)[ids])
    chunks = foreground_props.parts(doc,low,ids,indices,xyz) if path.stem in geo.JOINTS else [
        (doc['meshes'][0],slice(None),indices,xyz)]
    if path.stem=='enemy_iron_king':
        chunks = king_parts(doc,xyz,indices)
    if partition:
        chunks = partition(doc,low,ids,indices,xyz)
    for mesh,sel,faces,coords in chunks:
        attrs = dict(POSITION=acc(coords,bounds=True),NORMAL=acc(unique[sel,3:6]),
                     TEXCOORD_0=acc(unique[sel,1:3]),TANGENT=acc(unique[sel,6:]))
        mesh['primitives'] = [dict(attributes=attrs,indices=acc(faces.reshape(-1,1),5123 if len(coords)<65536 else 5125),material=0)]
        if doc.get('skins') and mesh is doc['meshes'][0]:
            body_ids = ids[sel]
            names = [doc['nodes'][i]['name'] for i in doc['skins'][0]['joints']]
            joints = np.zeros((len(m.vertices),4),np.uint8)
            weights = np.zeros_like(joints,dtype=np.float32)
            for v in m.vertices:
                for i,g in enumerate(sorted(v.groups,key=lambda g:-g.weight)[:4]):
                    joints[v.index,i] = names.index(low.vertex_groups[g.group].name)
                    weights[v.index,i] = g.weight
            assert weights[body_ids].sum(1).min()>.001
            attrs.update(JOINTS_0=acc(joints[body_ids],5121),WEIGHTS_0=acc(weights[body_ids]/weights[body_ids].sum(1)[:,None]))
    for key,img in maps.items():
        buf = io.BytesIO()
        png = key=='Emission'
        img.save(buf,format='PNG' if png else 'JPEG',quality=quality[int(key=='Normal')],subsampling=0)
        doc['textures'].append(dict(sampler=0,source=len(doc['images'])))
        doc['images'].append(dict(bufferView=view(buf.getvalue()),name=path.stem+'_'+key,
                                  mimeType='image/png' if png else 'image/jpeg'))
    material = dict(name=path.stem+'_PBR',doubleSided=True,normalTexture=dict(index=1),
                    occlusionTexture=dict(index=2),pbrMetallicRoughness=dict(
                        baseColorTexture=dict(index=0),metallicRoughnessTexture=dict(index=2)))
    doc.pop('extensionsUsed',None)
    if 'Emission' in maps:
        material.update(emissiveFactor=[1,1,1],emissiveTexture=dict(index=3),
                        extensions={'KHR_materials_emissive_strength':{'emissiveStrength':2.1}})
        doc['extensionsUsed'] = ['KHR_materials_emissive_strength']
    doc['materials'] = [material]
    doc['buffers'] = [dict(byteLength=len(binary))]
    binary.extend(bytes(-len(binary)%4))
    raw = json.dumps(doc,separators=(',',':')).encode()
    raw += b' '*(-len(raw)%4)
    out = CACHE/path.stem/path.name
    out.write_bytes(struct.pack('<4sIII4s',b'glTF',2,28+len(raw)+len(binary),len(raw),b'JSON')+
                    raw+struct.pack('<I4s',len(binary),b'BIN\x00')+binary)
    assert unpack(out)[0]['nodes']==doc['nodes'] and out.stat().st_size<14000000
    print('Staged',out,len(m.polygons),'triangles',out.stat().st_size,'bytes',flush=True)


def build(name, reuse):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    global SIZE
    enemy = name.startswith('enemy_')
    SIZE = 1024 if enemy and name!='enemy_iron_king' else 2048
    folder = CACHE/name
    folder.mkdir(parents=True,exist_ok=True)
    if enemy:
        LOOK.update(wood=LOOK['walnut'],ash=LOOK['oak'],linen=LOOK['cordage'],
                    glow_ember=LOOK['ember'],amber=LOOK['amberglass'])
    if name in geo.JOINTS:
        low = foreground_props.prop(name)
    else:
        low = brazier() if name==BRAZIER else actor(name,LOOK)
    path = ASSETS/('enemies' if enemy else 'props' if name in geo.PROPS else 'characters')/(name+'.glb')
    keys = [mat.name for mat in low.data.materials]
    print('Low',name,len(low.data.polygons),keys,flush=True)
    fields = raster(low.data,folder)
    if reuse:
        normal,ao = [np.asarray(Image.open(folder/('cage_'+k+'.png')),np.float32)/255 for k in ['NORMAL','AO']]
        ao = ao[:,:,0]
    else:
        normal,ao = bake(low,high_mesh(low),folder)
    export(path,low,compose(folder,keys,fields,normal,ao))


if __name__=='__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('assets',nargs='+')
    parser.add_argument('--reuse-cage',action='store_true',help='Only when low, UV and high geometry are unchanged')
    args = parser.parse_args(sys.argv[sys.argv.index('--')+1:])
    for item in args.assets:
        build(item,args.reuse_cage)
