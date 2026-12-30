"""Periodic polar height field, shallow runoff and sediment transport for distant slopes."""
from pathlib import Path
from math import tau
import bpy
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT/'.cache/rampart'
SCAN = ROOT/'godot/assets/third_party/polyhaven/textures/cliff_side'
W,H = 2048,256
R = np.linspace(118.1,232,H)[:,None]
T = np.arange(W)[None,:]*tau/W
DU,DV = tau*R/W,float(R[1,0]-R[0,0])


def erode(bed,rng):
    # Water and sediment leave through the foothills. Longitude wraps, radius doesn't.
    water,load = np.zeros_like(bed),np.zeros_like(bed)
    shifts = [(-1,0),(1,0),(0,-1),(0,1)]
    rain = rng.uniform(.015,.044,bed.shape).astype('f')
    for step in range(46):
        water += rain
        surface = bed+water
        slopes = []
        for dy,dx in shifts:
            slope = np.maximum(0,surface-np.roll(surface,(-dy,-dx),(0,1)))
            if dy:
                slope[0 if dy<0 else -1] = 0
            slopes.append(slope/(DV if dy else DU.astype('f')))
        total = sum(slopes)
        moving = np.minimum(.83*water,total*.17)
        capacity = np.minimum(1.65,.87*moving*np.sqrt(total))
        exchange = (capacity-load)*np.where(load>capacity,.28,.17).astype('f')
        bed -= exchange
        load += exchange
        outgoing = moving/np.maximum(.00001,total)
        sediment = load*outgoing/np.maximum(water,.00001)
        load -= sediment*total
        water -= moving
        for shift,slope in zip(shifts,slopes):
            water += np.roll(slope*outgoing,shift,(0,1))
            load += np.roll(slope*sediment,shift,(0,1))
        water *= .885
        water[[0,-1]],load[[0,-1]] = 0,0
    return bed+load


def terrain():
    rng = np.random.default_rng(18410)
    def field(scale):
        a = gaussian_filter(rng.standard_normal((H,W)).astype('f'),scale,mode=('reflect','wrap'))
        return a/a.std()
    warp = field(22)*.026+field(7)*.006
    def ridges(phase):
        u = T+warp+phase+.0015*R
        return sum(weight*(1-np.abs(np.sin(u*count+phase+np.sin(T*7)*.65)))
                   for count,weight in [(5,.51),(14,.27),(36,.15),(81,.07)])
    saddle = 151+6*np.sin(T*8)+4*field(21)
    spine = 204+7*np.sin(T*6)+4*field(23)
    near = (17+22*ridges(1.5))*np.exp(-((R-saddle)/18)**2)
    far = (41+72*ridges(.1))*np.exp(-((R-spine)/27)**2)
    relief = 3.5*field(12)+1.8*field(5)+.64*field(1.8)
    bed = near+far+relief
    bed = erode(bed.astype('f'),rng)
    bed = -16+(bed+16)*np.clip((R-118.1)/19,0,1)
    bed = -16+(bed+16)*(98/np.max(bed+16))
    bed[:1] = -16
    return bed


def maps(bed):
    def derivative(y):
        return (np.roll(y,-1,axis=1)-np.roll(y,1,axis=1))/(2*DU),np.gradient(y,DV,axis=0)
    dx,dy = derivative(bed)
    up = 1/np.sqrt(1+dx*dx+dy*dy)
    # Follow the rock strata around the full ring. Preserve high frequency relief
    # in tangent space, leaving the broad slope to smooth vertex normals.
    rock = np.asarray(Image.open(SCAN/'cliff_side_basecolor.jpg').convert('RGB'),float)/255
    uv = [np.broadcast_to((.016*bed+.065*np.cos(9*T)-.009*R)%1,bed.shape)*rock.shape[0],
          np.broadcast_to((T*17/tau)%1,bed.shape)*rock.shape[1]]
    scan = np.stack([map_coordinates(c,uv,mode='grid-wrap',order=1) for c in rock.transpose(2,0,1)],axis=-1)
    lum = np.mean(scan,axis=-1)
    tint = np.clip((scan/np.mean(scan,(0,1)))**.44,.64,1.38)
    tint = .3*tint+.7*tint.mean(2,keepdims=True)
    snow = np.clip((bed-47+24*(up-.54)+5*np.sin(11*T)+12*(lum-.47))/7,0,1)
    strata = (.74+.25*up+.078*np.sin(.94*bed+7*np.sin(T*17)))
    base = tint*strata[:,:,None]*[.343,.391,.45]
    base = base*(1-snow[:,:,None])+snow[:,:,None]*[.83,.863,.91]
    haze = np.clip((R-152)/47,0,1)[:,:,None]*.39
    base = (1-haze)*base+haze*[.56,.636,.737]
    delta = bed-gaussian_filter(bed,2.1,mode=('reflect','wrap'))+.56*(lum-.5)
    u,v = derivative(delta)
    n = np.stack([-.51*u,-.51*v,np.ones_like(u)],2)
    n = .5+.5*n/np.linalg.norm(n,axis=2,keepdims=True)
    for name,data in [('RidgeAlbedo',base),('RidgeNormal',n)]:
        Image.fromarray(np.uint8(np.clip(data[::-1],0,1)*255+.5)).save(CACHE/(name+'.jpg'),quality=94,subsampling=0)


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    CACHE.mkdir(exist_ok=True,parents=True)
    bed = terrain()
    maps(bed)
    # Single shared seam, UV split on the loops only.
    cols = W//4
    rows = np.arange(0,H,4)
    r,t = R[rows],T[:,::4]
    heights = gaussian_filter(bed,1.13,mode=('reflect','wrap'))[rows,::4]
    heights[0] = -16
    xyz = np.stack([r*np.sin(t),r*np.cos(t),heights],2)
    faces,uv = [],[]
    for j in range(len(rows)-1):
        for i in range(cols):
            a = j*cols+i
            b = j*cols+(i+1)%cols
            faces.append((a,b,b+cols,a+cols))
            uv.extend([((x*4+.5)/W,(y*4+.5)/H) for x,y in ((i,j),(i+1,j),(i+1,j+1),(i,j+1))])
    name = 'Horizon_basalt_mist'
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(xyz.reshape(-1,3).tolist(),[],faces)
    mesh.uv_layers.new(name='Polar').data.foreach_set('uv',np.asarray(uv,'f').ravel())
    mesh.polygons.foreach_set('use_smooth',np.ones(len(faces),bool))
    mesh.update()
    assert min(p.normal.z for p in mesh.polygons)>0
    obj = bpy.data.objects.new(name,mesh)
    bpy.context.collection.objects.link(obj)
    mat = bpy.data.materials.new('BasaltMist')
    mat.use_nodes = True
    mat.use_backface_culling = True
    mesh.materials.append(mat)
    nodes,link = mat.node_tree.nodes,mat.node_tree.links.new
    bs = nodes.get('Principled BSDF')
    bs.inputs['Roughness'].default_value = .916
    for key in ('RidgeAlbedo','RidgeNormal'):
        node = nodes.new('ShaderNodeTexImage')
        node.image = bpy.data.images.load(str(CACHE/(key+'.jpg')))
        if key=='RidgeNormal':
            node.image.colorspace_settings.name = 'Non-Color'
            norm = nodes.new('ShaderNodeNormalMap')
            link(node.outputs[0],norm.inputs['Color'])
            link(norm.outputs[0],bs.inputs['Normal'])
        else:
            link(node.outputs[0],bs.inputs['Base Color'])
    path = CACHE/'horizon_mountains.glb'
    bpy.ops.export_scene.gltf(filepath=str(path),export_format='GLB',export_yup=True,
                              export_tangents=True,export_animations=False)
    print(name,len(faces)*2,'triangles',path.stat().st_size,'bytes',heights.min(),heights.max())


if __name__=='__main__':
    build()
