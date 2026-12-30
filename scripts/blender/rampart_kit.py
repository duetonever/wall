"""Offline module masters in Godot metres. A single lightmap-like atlas per kit."""
import math
from math import cos, sin, pi
from pathlib import Path
import sys
import bpy
import bmesh
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_godot_world as w
import build_foreground as fg
from foreground_cloth import relax

CACHE = fg.ROOT / '.cache/rampart'
OFFSETS = {'Portal':0, 'Banner':3, 'Sconce':5, 'Cap':7, 'Quoin':8, 'Crown':9, 'Menhir':0, 'Doors':12}


class Kit(w.Model):
    def mesh(self, mat, points, faces, bevel=0):
        offset = OFFSETS[self.section]
        super().mesh(mat, [(x+offset,y,z) for x,y,z in points], faces, bevel)

    def block(self, mat, outline, z, depth, seed, bevel=.015):
        """Fracture one or two arrises while retaining the original bearing surfaces."""
        rng = np.random.default_rng(seed)
        points = np.array(outline)
        rim = []
        for i,p in enumerate(points):
            if i == seed%4 or (i == (seed+2)%4 and seed%3 == 0):
                for j in (-1,1):
                    q = points[(i+j)%4]
                    rim.append(p+rng.uniform(.09,.26)*(q-p))
            else:
                rim.append(p)
        self.prism(mat, [(*p,z+rng.uniform(-.007,.007)) for p in rim], (0,0,depth), bevel)


def portal(a):
    a.section = 'Portal'
    # Projecting double arch, in a 3.02 m opening. No portcullis intersects the leaves.
    for i in range(17):
        key = i == 8
        def corner(j, outer):
            t = (i+j+(.023 if j==0 else -.023))*pi/17
            d = (.42 if key else .305+.022*sin(4*i))*outer
            return ((1.51+d)*cos(t),(1.01+d)*sin(t))
        a.block(('ashlar','basalt','ashlar','slate')[i%4],
                [corner(j,k) for j,k in [(0,0),(1,0),(1,1),(0,1)]],
                -.429 if key else -.345+.018*sin(i*7), .64, i+12)
    for i in range(3):
        a.box('brass' if i==1 else 'forged',0,1.22-.054*i,-.448,
                  .126-.024*i,.041,.04,.003)
    for s in (-1,1):
        a.beam('bronze',(0,1.32,-.46),(.094*s,1.245,-.46),.023)
        a.beam('bronze',(0,1.146,-.46),(.094*s,1.245,-.46),.023)


def doors(a):
    a.section = 'Doors'
    rng = np.random.default_rng(718)
    for side in (-1,1):
        # Stepped shoulders and uneven planks silhouetted against the reveal.
        for i in range(8):
            u = .018+i*.187
            v = u+.176
            def top(x):
                return 1.805+1.01*math.sqrt(max(0,1-(x/1.51)**2))
            a.prism('oak' if i%3 else 'walnut',
                    [(side*x,y,.003*sin(6*i)) for x,y in
                     [(u,.016),(v,.014+rng.uniform(0,.023)),(v,top(v)),(u,top(u))]],(0,0,.15),.006)
            # Frayed edges and longitudinal checks on selected boards.
            if i%3==1:
                x = (u+.043)*side
                a.prism('void_shadow',[(x,.043,-.006),(x+.014,.043,-.006),
                        (x-.019,.437,-.006)],(0,0,.012))
        for j,y in enumerate((.32,.96,1.64,2.186)):
            reach = (1.47 if j<3 else 1.279)
            a.prism('forged',[(side*x,y+h,-.051) for x,h in
                    [(.062,0),(.18,-.064),(reach,-.088),(reach,.088),(.18,.064)]],(0,0,.04),.003)
            for x in np.linspace(.226,reach-.06,6):
                a.box('bronze' if j==1 else 'dark_iron',x*side,y,-.065,.051,.051,.031,.003)
            for direction in (-1,1):
                w.rod(a,'dark_iron',[(side*x,y+direction*dy,-.027) for x,dy in
                    [(.65,.034),(.53,.132),(.459,.155),(.398,.128),(.408,.086)]],.024)
        a.box('dark_iron',side*.237,1.272,-.036,.209,.205,.049,.004)
        a.box('bronze',side*.237,1.265,-.086,.058,.071,.091,.004)
        w.ring(a,'forged',side*.237,1.151,-.119,.112,.03,16)


def cloth(a):
    a.section = 'Banner'
    a.box('dark_iron',0,2.25,.03,1.36,.046,.061,.003)
    for i in range(-3,4):
        w.ring(a,'bronze',i*.143,2.236,-.007,.044,.013,10)
    # Settle a once-gathered wool blank, preserving seven suspension points.
    grid = []
    for j in range(20):
        v = j/19
        row = []
        for i in range(41):
            u = i/40-.5
            length = 2.19-.48*(.5-abs(u))-.11*sin(11*u+.2)**4
            length -= .13*(i in (2,10,13,15,33,39))
            row.append((u-.085*v*v,.049+.135*v+.041*sin(25*u+v)+.036*sin(14*u-4*v),2.23-v*length))
        grid.append(row)
    grid = np.asarray(relax(grid,False))
    grid[:,:,1] = np.maximum(.024,grid[:,:,1])
    points = (grid[:,:,[0,2,1]]*[1,1,-1]).reshape(-1,3)
    # Woven sun and selvedges share the folds, with actual gaps in the torn hem.
    for j in range(19):
        for i in range(40):
            if (j==18 and i in (2,13,15,32,33,38)) or (j==17 and i in (13,33)):
                continue
            u,v = (i-19.5)/40,(j-7)*.11
            t,r = math.atan2(v,u),math.hypot(u,v)
            mark = (.114 < r < .18+.165*max(0,cos(8*t))**2) or r<.075
            key = 'cordage' if mark or i in (1,38) else 'wine'
            k = j*41+i
            a.mesh(key,points[[k,k+1,k+42,k+41]],[(0,1,2,3)])


def sconce(a):
    a.section = 'Sconce'
    a.box('dark_iron',0,.54,1.08,.17,1.27,.124,.004)
    for s in (-1,1):
        w.rod(a,'forged',[(s*.064,h,d) for h,d in
                            [(.11,1.07),(.65,.7),(.91,.46),(1.02,.13),(.96,-.066),(.82,-.08),(.79,.01)]],.042)
    for j in range(12):
        t = j*pi/6
        def p(h,r):
            return (cos(t)*r,h,sin(t)*r)
        w.rod(a,'forged',[p(-.42,.135),p(-.22,.343),p(.06,.46),p(.118,.45)],.034)
        if j%4==0:
            a.beam('dark_iron',p(.05,.46),(0,.88,0),.019)
        w.profile(a,'ember',*p(-.14,.235),[(0,.085),(.14,.062)],5)
    for i,(r,y) in enumerate([(.19,-.38),(.36,-.215),(.461,.036)]):
        w.profile(a,'bronze' if i==1 else 'forged',0,y,0,
                  [(-.03,r-.035),(-.023,r),(.029,r+.012),(.027,r-.022),(-.03,r-.035)],20)
    w.profile(a,'coal',0,0,0,[(-.39,.15),(-.18,.317),(-.147,.001)],16)


def stones(a):
    for i,(name,width,h,d) in enumerate([('Cap',.9,.154,.617),('Quoin',.48,.42,.39),('Crown',.64,.172,2.374)]):
        a.section = name
        x,y = width/2,h/2
        a.block(['ashlar','slate','basalt'][i],[(-x,-y),(x,-y),(x,y),(-x,y)],-d/2,d,42+i,.013)


def menhir(a):
    a.section = 'Menhir'
    # A split basalt slab with bronze repairs and two deeply recessed rune beds.
    for i,(h,r,top,dy) in enumerate([(-.65,.83,.8,.75),(.105,.75,.68,.16),(.26,.635,.586,.184),
                                      (2.94,.585,.61,.125),(3.075,.603,.48,.17)]):
        a.round('ashlar' if i%2 else 'slate',0,h,0,r,dy,top)
    for s in (-1,1):
        a.block('basalt',[(s*.235,.419),(s*.532,.409),(s*.473,3.02),(s*.21,2.999)],-.402,.804,19+s)
        a.block('slate',[(s*.021,3.22),(s*.424,3.16),(s*.309,3.58),(s*.19,3.81+.185*s)],-.24,.48,76+s)
        for i in range(4):
            a.box('bronze',s*.396,[.48,.873,2.72,2.91][i],0,.055,.062,.853,.003)
        for j in range(2):
            x = s*(.279+.093*j)
            a.beam('dark_iron',(x,.535,-.407),(x*.92,2.94,-.407),.032)
        def inlay(p,q,b=.038):
            a.beam('jade',(*p,s*.316),(*q,s*.316),b,.032)
        for d in (-1,1):
            inlay((0,2.29),(d*.169,1.893))
            inlay((d*.169,1.893),(0,1.49))
            inlay((0,1.14),(d*.123,1.32),.027)
            inlay((0,2.516),(d*.143,2.639),.028)
        inlay((0,.733),(0,1.777))
        inlay((0,2.015),(0,2.786))
    a.box('coal',0,1.706,0,.526,2.552,.617,.003)
    w.profile(a,'jade',0,3.9,0,[(-.41,.009),(.017,.122),(.23,.002)],7)


def master(name):
    a = Kit(name)
    for make in ([menhir] if name=='Ward' else [portal,cloth,sconce,stones,doors]):
        make(a)
    mesh = bpy.data.meshes.new(name)
    result = bmesh.new()
    for (part,key,b),(vs,fs) in a.data.items():
        if not mesh.materials.get(key):
            mesh.materials.append(bpy.data.materials.new(key))
        local = bpy.data.meshes.new(part)
        local.from_pydata(vs,[],fs)
        bm = bmesh.new()
        bm.from_mesh(local)
        if part == 'Banner' and key in ('cordage','wine'):
            bmesh.ops.remove_doubles(bm,verts=list(bm.verts),dist=.00001)
            for face in bm.faces:
                face.smooth = True
        if b:
            bmesh.ops.bevel(bm,geom=list(bm.edges),offset=b,segments=1,affect='EDGES',clamp_overlap=True)
        for face in bm.faces:
            face.material_index = mesh.materials.find(key)
        bm.to_mesh(local)
        result.from_mesh(local)
        bm.free()
        bpy.data.meshes.remove(local)
    # Weld across the woven pattern as well, keeping a continuous cloth normal.
    if name != 'Ward':
        verts = [v for v in result.verts if 2.4<v.co.x<3.6 and v.co.y>0 and v.co.z<2.21]
        bmesh.ops.remove_doubles(result,verts=verts,dist=.00001)
    bmesh.ops.triangulate(result,faces=list(result.faces))
    result.to_mesh(mesh)
    result.free()
    obj = bpy.data.objects.new(name,mesh)
    bpy.context.collection.objects.link(obj)
    fg.active(obj)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=.97,island_margin=.0023,margin_method='ADD')
    bpy.ops.object.mode_set(mode='OBJECT')
    for loop in mesh.uv_layers.active.data:
        loop.uv.x *= .93
    return obj


def bake(name):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    fg.SIZE = 1024 if name=='Ward' else 2048
    folder = CACHE/name
    folder.mkdir(exist_ok=True,parents=True)
    # Stay inside the cage at the fractured stone edges.
    for key in ('basalt','ashlar','slate'):
        fg.LOOK[key] = (*fg.LOOK[key][:-1],.005)
    low = master(name)
    keys = [m.name for m in low.data.materials]
    print('Master',name,len(low.data.polygons),keys,flush=True)
    fields = fg.raster(low.data,folder)
    normal,ao = fg.bake(low,fg.high_mesh(low),folder)
    maps = fg.compose(folder,keys,fields,normal,ao)
    # The cached master keeps exact baked tangents and UVs for the assembly step.
    bpy.ops.wm.save_as_mainfile(filepath=str(folder/'master.blend'),compress=True)
    for key,image in maps.items():
        if key=='Emission' and name=='Ward':
            # Achromatic mask so three tints can share the same relief.
            mono = np.asarray(image).max(2)
            fg.Image.fromarray(np.repeat(mono[:,:,None],3,axis=2)).save(folder/'Emission.png')
        if key!='Emission':
            image.save(folder/(key+'.jpg'),quality=91 if key=='Normal' else 86,subsampling=0)


if __name__=='__main__':
    for kit in sys.argv[sys.argv.index('--')+1:]:
        bake(kit)
