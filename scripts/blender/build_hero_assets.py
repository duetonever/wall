"""Run with Blender --background --python-exit-code 1 --python scripts/blender/build_hero_assets.py
Optional: append -- vm_prybar ... to rebuild a subset. Dimensions below use Blender
metres (X right, Y forward, Z up). glTF maps (x,y,z) to (x,z,-y).
"""
from pathlib import Path
import os
import sys
from math import pi, sin, cos, radians
import bpy
import bmesh
import numpy as np
from mathutils import Vector as V, Matrix as M

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / '.cache/hero_raw'
SHEETS = ROOT / '.cache/renders'
for folder in (RAW, SHEETS):
    folder.mkdir(parents=True, exist_ok=True)
os.environ.setdefault('OPTIX_CACHE_PATH',str(ROOT/'.cache'))
X, Y, Z = V((1,0,0)), V((0,1,0)), V((0,0,1))
ORIGIN = V((0,0,0))
SIDES = (-1,1)
KIT = {}
# Linear-light albedo, roughness and metalness. Separate wear on the cut edges.
FINISH = {
    'iron': ((.092,.12,.16), .43,.76),
    'steel': ((.32,.39,.46), .32,.80),
    'brass': ((.74,.395,.095), .34,.79),
    'oak': ((.36,.129,.039), .68,.02),
    'heartwood': ((.19,.056,.018), .75,.02),
    'hide': ((.103,.034,.019), .81,0),
    'pitch': ((.022,.029,.04), .57,.46),
    'ruby': ((.50,.021,.016), .28,.36),
    'rope': ((.5,.30,.14), .87,0),
    'ember': ((.49,.054,.002), .46,.08),
}


def import_kit():
    """Recover connected shells in bind space, ignoring animation and palette UVs."""
    cache = ROOT / '.cache/cc0'
    files = [ROOT/'src/assets'/f'{n}.glb' for n in ('Knight','barrel','crate_long_A')]
    files += [cache/'kaykit_adv'/f'{n}.gltf' for n in (
        'arrow','crossbow_2handed','staff','axe_2handed','shield_spikes','shield_square','smokebomb')]
    files += [cache/'kaykit_dun'/f'{n}.gltf.glb' for n in (
        'torch_lit','barrel_large_decorated','sword_shield_gold','keg_decorated')]
    files.append(cache/'kaykit_dun/floor_tile_big_spikes.glb')
    for path in files:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=str(path))
        for obj in bpy.context.scene.objects:
            if obj.type != 'MESH':
                continue
            bm = bmesh.new()
            bm.from_mesh(obj.data)
            bm.transform(obj.matrix_world)
            bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=1e-5)
            shells = []
            for v in bm.verts:
                if v.tag:
                    continue
                island = [v]
                v.tag = True
                for p in island:
                    for edge in p.link_edges:
                        q = edge.other_vert(p)
                        if not q.tag:
                            q.tag = True
                            island.append(q)
                ids = {p:i for i,p in enumerate(island)}
                faces = [tuple(ids[p] for p in f.verts) for f in bm.faces if f.verts[0] in ids]
                shells.append(([p.co.copy() for p in island],faces))
            KIT[obj.name] = sorted(shells, key=lambda s:-len(s[0]))
            bm.free()


def turn(axis, angle):
    return M.Rotation(angle,3,axis)


def along(axis):
    return Z.rotation_difference(V(axis)).to_matrix()


def bounds(points):
    a = np.array(points)
    return V(a.min(axis=0)), V(a.max(axis=0))


class Part:
    """Accumulate rigid hardware in model space, then localize at its pivot."""
    def __init__(self, name, pivot=ORIGIN):
        self.name, self.pivot = name, V(pivot)
        self.bm = bmesh.new()
        parts.append(self)

    def add(self, mat, verts, faces, bevel=0):
        bm = bmesh.new()
        vs = [bm.verts.new(p) for p in verts]
        for ids in faces:
            f = bm.faces.new([vs[i] for i in ids])
            f.material_index = list(FINISH).index(mat(f.calc_center_median()) if callable(mat) else mat)
        bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
        bm.normal_update()
        bmesh.ops.dissolve_limit(bm, angle_limit=.003, verts=list(bm.verts), edges=list(bm.edges),
                                 delimit={'MATERIAL'})
        if bevel:
            bm.normal_update()
            edges = [e for e in bm.edges if e.is_manifold and e.calc_face_angle()>.65]
            wear = {'iron':'steel','heartwood':'oak','pitch':'iron'}.get(mat,mat)
            if edges:
                bmesh.ops.bevel(bm,geom=edges, offset=bevel, segments=1, affect='EDGES',
                                clamp_overlap=True,material=list(FINISH).index(wear))
        bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
        ids = {v:self.bm.verts.new(v.co-self.pivot) for v in bm.verts}
        for f in bm.faces:
            self.bm.faces.new([ids[p] for p in f.verts]).material_index = f.material_index
        bm.free()

    def kit(self, source, mat, pos, size, shells=(0,), rot=None, cut=None, deform=None):
        """Fit selected KayKit shells to a local envelope. Cut plane is in source space."""
        bm = bmesh.new()
        for index in shells:
            vs,fs = KIT[source][index]
            verts = [bm.verts.new(v) for v in vs]
            for f in fs:
                bm.faces.new([verts[i] for i in f])
        if cut:
            axis,d = cut
            result = bmesh.ops.bisect_plane(bm,geom=[*bm.verts,*bm.edges,*bm.faces],
                plane_co=axis*d, plane_no=axis,clear_outer=True,dist=1e-6)
            edges = [e for e in result['geom_cut'] if isinstance(e,bmesh.types.BMEdge) and e.is_boundary]
            if edges:
                bmesh.ops.holes_fill(bm,edges=edges)
        bm.verts.index_update()
        lo,hi = bounds([p.co for p in bm.verts])
        scale = M.Diagonal(V([a/b for a,b in zip(size,hi-lo)]))
        pts = [scale @ (v.co-(hi+lo)/2) for v in bm.verts]
        if deform:
            pts = [deform(p) for p in pts]
        self.add(mat,[V(pos)+(rot or M.Identity(3)) @ p for p in pts],
                 [[p.index for p in f.verts] for f in bm.faces])
        bm.free()

    def loft(self, mat, loops, bevel=0, closed=False):
        n = len(loops[0])
        fs = []
        for j in range(len(loops) if closed else len(loops)-1):
            a,b = n*j,n*((j+1)%len(loops))
            for i in range(n):
                k = (i+1)%n
                fs.append((a+i,a+k,b+k,b+i))
        if not closed:
            fs += [list(reversed(range(n))),list(range(n*(len(loops)-1),n*len(loops)))]
        self.add(mat,[p for loop in loops for p in loop],fs,bevel)

    def box(self, mat, pos, size, bevel=0, rot=None):
        a,b,c = V(size)/2
        self.loft(mat,[[V(pos)+(rot or M.Identity(3)) @ V((x,y,z))
                         for x,y in ((a,b),(-a,b),(-a,-b),(a,-b))] for z in (-c,c)],bevel)

    def beam(self, mat, a,b,w,h, bevel=0):
        axis = V(b)-V(a)
        self.box(mat,(V(a)+V(b))/2,(w,h,axis.length),bevel,along(axis))

    def lathe(self, mat, pos, axis, profile, n=16, closed=False, bevel=0):
        rot = along(axis)
        self.loft(mat,[[V(pos)+rot @ V((r*cos(2*pi*i/n),r*sin(2*pi*i/n),z))
                        for i in range(n)] for z,r in profile],bevel,closed)

    def rod(self, mat, a,b,r,n=12,bevel=0):
        axis = V(b)-V(a)
        self.lathe(mat,a,axis,[(0,r),(axis.length,r)],n,bevel=bevel)

    def band(self, mat, pos, axis, radius, width, n=16):
        h = width/2
        r = radius
        t = min(h*.35,r*.085)
        self.lathe(mat,pos,axis,[(-h,r-t),(t-h,r),(h-t,r),(h,r-t)],n)

    def stud(self, pos, axis, r, mat='brass'):
        self.lathe(mat,pos,axis,[(-r*.28,r),(.25*r,r),(.64*r,.64*r)],8)

    def hand(self, grip, side=1, scale=1):
        # Trim the T-pose above the elbow. Wrist extends back and down toward camera.
        direction = V((side*.32,-1,-.68)).normalized()
        p = V(grip)
        arm = 'Knight_ArmRight' if side>0 else 'Knight_ArmLeft'
        rot = (X*side).rotation_difference(direction).to_matrix()
        def finish(c):
            t = (c-p).dot(direction)/scale
            return 'hide' if t<.046 else 'iron' if t>.135 else 'steel'
        self.kit(arm,finish,p+direction*.107*scale,V((.35,.153,.156))*scale,
                 rot=rot,cut=(X*side,-.48))
        for t,r,w,m in [(.071,.078,.021,'brass'),(.14,.085,.036,'iron'),(.241,.085,.015,'brass')]:
            self.band(m,p+t*scale*direction,direction,r*scale,w*scale,12)
        for i in range(4):
            q = p+V((side*.039,.003,.044-i*.028))*scale
            self.box('steel',q,V((.066,.095,.026))*scale,.006*scale,turn(Z,-side*.2))
        self.stud(p+V((side*.076,-.01,.009))*scale,X*side,.014*scale)
        for i in range(3):
            q = p+V(((i-1)*.034,-.043,.052))*scale
            self.box('iron',q,V((.032,.069,.026))*scale,.005*scale,turn(X,.54))
            self.stud(q+V((0,-.019,.009))*scale,(0,-.5,.85),.006*scale)

    def mesh(self, materials):
        data = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(data)
        self.bm.free()
        for m in materials:
            data.materials.append(m)
        obj = bpy.data.objects.new(self.name,data)
        bpy.context.collection.objects.link(obj)
        obj.location = self.pivot
        return obj


def prybar(b):
    b.kit('staff','iron',(0,0,.155),(.048,.048,.61),cut=(Z,.51))
    b.kit('axe_2handed','steel',(0,0,-.115),(.052,.052,.11),cut=(Z,-.05))
    for i in range(11):
        b.band('hide',(0,0,-.107+.021*i),(.17,0,1),.027,.022,12)
    for h in (-.119,.119,.405):
        b.band('brass',(0,0,h),Z,.029,.014)
    b.band('steel',(0,0,.429),Z,.025,.032,8)
    # Swept, tapered crow's foot with a split nail slot.
    def section(y,z,a,w,d,dx=0):
        return [V((dx+x,y+t*cos(a),z-t*sin(a))) for x,t in ((w,d),(-w,d),(-w,-d),(w,-d))]
    loops = [section(0,.438,0,.019,.018)]
    for i in range(9):
        a = i*.266
        loops.append(section(.063*(1-cos(a)),.483+.063*sin(a),a,.021+i*.0014,.019-i*.00084))
    b.loft('steel',loops,.003)
    for s in SIDES:
        b.loft('steel',[section(.096,.536,2.13,.016,.012,s*.016),
                        section(.151,.484,2.46,.014,.006,s*.019),
                        section(.168,.468,2.42,.011,.002,s*.021)],.0015)
    b.hand((0,0,0),scale=.82)


def ballista(b):
    b.kit('crossbow_2handed',lambda p:'iron' if abs(p.x)>.54 or p.y>.49 else 'oak',
          (0,.04,-.006),(1.44,1.11,.31),(0,1,3,4),turn(Z,pi))
    b.box('heartwood',(0,.04,0),(.22,1.04,.196),.026)
    b.box('iron',(0,.06,.11),(.251,.94,.049),.01)
    for s in SIDES:
        b.box('steel',(s*.057,.06,.143),(.031,.91,.027),.005)
        for y in (-.33,-.17,.07,.31,.46):
            b.stud((s*.095,y,.133),Z,.012)
        b.box('brass',(s*.049,-.36,.182),(.023,.048,.116),.005)
        b.beam('iron',(s*.566,.072,-.009),(s*.69,.043,.021),.058,.066,.008)
        b.lathe('brass',(s*.679,.046,0),Z,[(-.034,.043),(.024,.048),(.064,.027),
            (.122,.023),(.127,.032),(.156,.032),(.169,.024)],10)
        b.rod('rope',(s*.679,.046,.144),(0,-.295,.155),.006,7)
        b.box('iron',(s*.25,.326,.044),(.075,.162,.157),.014,turn(Z,-s*.48))
        b.stud((s*.25,.326,.123),Z,.027)
        b.hand((s*.16,-s*.19,-.084),s,1.13)
    b.box('brass',(0,-.36,.145),(.117,.047,.032),.005)
    b.box('brass',(0,.5,.175),(.018,.03,.078),.003)
    # The source arrow points down local Z. Rotate to +Y and narrow the fletching.
    bolt = Part('ballista-bolt',(0,-.295,.155))
    bolt.kit('arrow',lambda p:'steel' if p.y>.737 else 'brass' if p.y<-.082 else 'oak',
             (0,.3175,.155),(.093,.064,1.225),rot=turn(X,pi/2))


def oil(b):
    p = V((0,.12,0))
    b.kit('barrel','iron',p,(.449,.449,.26),cut=(Z,.171),
          deform=lambda v: V((v.x*(1+v.z),v.y*(1+v.z),v.z)))
    for z,r in ((-.08,.201),(.069,.243)):
        b.kit('keg_decorated','steel',p+Z*z,(2*r,.036,2*r),(9,),turn(X,pi/2))
        for i in range(12):
            a = i*pi/6
            axis = V((cos(a),sin(a),0))
            b.stud(p+axis*(r-.004)+Z*z,axis,.011)
    b.lathe('iron',p,Z,[(.064,.237),(.139,.247),(.15,.239),(.15,.219),(.095,.205)],24,True)
    b.lathe('brass',p,Z,[(.137,.248),(.145,.245),(.145,.242),(.137,.243)],24,True)
    b.loft('steel',[[V((x,y,z)) for x,z in [(-w,h),(-w+.015,h-.043),(w-.015,h-.043),
        (w,h),(w+.011,h),(w-.007,h-.055),(-w+.007,h-.055),(-w-.011,h)]]
        for w,h,y in ((.067,.16,.336),(.039,.18,.443))],.002)
    b.rod('oak',(0,-.077,.015),(0,-.597,.015),.035)
    for y in (-.132,-.29,-.578):
        b.band('brass',(0,y,.015),Y,.042,.032)
    b.hand((0,-.402,.014),scale=.9)
    surface = Part('oil-surface',p+.132*Z)
    surface.rod('ember',p+.13*Z,p+.133*Z,.222,32)
    for i in range(15):
        r = .035+i*.011
        surface.stud(p+V((r*sin(i*2.4),r*cos(i*2.4),.133)),Z,.006+i%3*.003,'ember')


def lance(b):
    p = V((0,0,.02))
    b.rod('iron',p-Y*.32,p+Y*.535,.068,20)
    b.kit('torch_lit','brass',p+Y*.539,(.19,.19,.254),(0,1),along(Y),cut=(Z,.54))
    b.lathe('brass',p,Y,[(.508,.073),(.648,.095),(.669,.095),(.669,.077),(.515,.055)],20,True)
    b.lathe('pitch',p,Y,[(.49,.056),(.665,.077),(.665,.072),(.49,.05)],20,True)
    for y in (-.309,-.14,.2,.48,.62):
        r = .078 if y<.6 else .093
        b.lathe('brass',p+Y*y,Y,[(-.02,r-.005),(-.015,r),(.015,r),(.02,r-.005),
            (.02,r-.013),(-.02,r-.013)],20,True)
        for s in SIDES:
            b.stud(p+Y*y+X*s*.076,s*X,.009,'steel')
    b.band('iron',p-Y*.33,Y,.057,.037)
    b.stud(p-Y*.351,-Y,.027)
    b.kit('staff','oak',(0,-.12,-.178),(.081,.081,.414),cut=(Z,.55))
    b.box('iron',(0,-.12,-.056),(.112,.116,.092),.014)
    b.hand((0,-.12,-.2))
    b.beam('steel',(.054,.22,.024),(.091,.307,.086),.026,.03,.004)
    b.rod('rope',(.088,.289,.076),(.082,.34,.105),.013,9)
    q = V((.082,.34,.105))
    Part('fire-lance-match',q).kit('torch_lit','ember',q,(.046,.046,.069),(2,))


def mortar(b):
    p = V((0,.16,.1))
    axis = V((0,sin(.42),cos(.42)))
    b.kit('barrel_large_decorated','iron',p-axis*.038,(.383,.383,.431),(0,3,4),along(axis),
          cut=(Z,1.697),deform=lambda v:V((v.x*(1-.41*v.z),v.y*(1-.41*v.z),v.z)))
    b.lathe('iron',p,axis,[(.096,.159),(.247,.148),(.255,.119),(.117,.116)],20,True)
    b.lathe('pitch',p,axis,[(.17,.119),(.246,.119),(.246,.113),(.17,.112)],20,True)
    b.band('pitch',p+axis*.178,axis,.118,.006)
    for t,r in [(-.16,.207),(-.091,.204),(.112,.181),(.23,.169)]:
        b.lathe('brass',p+axis*t,axis,[(-.019,r-.009),(-.012,r),(.014,r),(.019,r-.007),
            (.019,r-.028),(-.019,r-.028)],20,True)
    b.box('heartwood',(0,.03,-.175),(.46,.55,.116),.018)
    b.box('oak',(0,-.11,-.073),(.225,.214,.084),.009,turn(X,.32))
    b.rod('steel',(-.269,.08,.004),(.269,.08,.004),.052)
    for s in SIDES:
        b.box('oak',(s*.211,.08,-.063),(.061,.297,.233),.014)
        b.band('brass',(s*.264,.08,.004),X,.061,.035)
        b.stud((s*.284,.08,.004),X*s,.026,'iron')
    b.kit('smokebomb','iron',(-.131,-.161,-.06),(.148,.148,.173))
    b.rod('brass',(.12,.045,.127),(.199,-.018,.143),.024)
    path = [(.193,-.012,.142),(.254,-.051,.177),(.306,-.084,.16),(.326,-.097,.098)]
    for a,c in zip(path,path[1:]):
        b.rod('rope',a,c,.013,8)
    Part('fuse-tip',path[-1]).stud(path[-1],-Z,.027,'ember')
    b.hand((.252,-.117,-.157))


def wheel(name, p, axis, radius):
    w = Part('wheel_'+name,p)
    w.lathe('iron',p,axis,[(-.091,radius-.082),(-.091,radius-.016),(-.075,radius),
        (.075,radius),(.091,radius-.016),(.091,radius-.082)],20,True)
    w.lathe('oak',p,axis,[(-.074,.276),(-.074,.345),(.074,.345),(.074,.276)],20,True)
    for i in range(4):
        v = turn(axis,i*pi/4) @ Z
        w.beam('oak',p-v*.304,p+v*.304,.072,.072,.009)
    w.band('iron',p,axis,.133,.229)
    w.band('brass',p,axis,.096,.264,8)
    w.stud(p+axis*.136,axis,.053,'steel')


def ram(b):
    # Rig.pose rotates the entire -X facing frame +pi/2 about glTF Y.
    b.kit('crate_long_A','heartwood',(0,0,.58),(2.04,1.02,.388),(7,8))
    b.box('oak',(0,0,.72),(2.06,1.08,.167),.018)
    for s in SIDES:
        b.rod('iron',(s*.68,-.73,.41),(s*.68,.73,.41),.091)
        b.box('iron',(0,s*.525,.545),(2.1,.083,.102),.014)
        for t in SIDES:
            wheel(('f' if t<0 else 'r')+('l' if s<0 else 'r'),V((t*.68,s*.73,.41)),Y*s,.41)
            b.beam('oak',(t*.839,s*.46,.735),(t*.54,s*.46,1.94),.166,.16,.014)
            b.box('iron',(t*.814,s*.46,.85),(.2,.198,.115),.012,turn(Y,-.23*t))
            b.stud((t*.814,s*.564,.85),Y*s,.04)
        # Shingled oak slopes and iron reinforcing straps.
        for i in range(4):
            b.box('oak' if i%2 else 'heartwood',(0,s*(.116+i*.208),2.149-i*.123),
                  (2.17,.264,.113),.01,turn(X,-.53*s))
        for x in (-.87,0,.87):
            b.box('iron',(x,s*.433,2.029),(.116,1.04,.053),.008,turn(X,-.53*s))
            for h in (.144,.75):
                b.stud((x,s*h,2.32-.59*h),V((0,.5*s,.86)),.034)
        b.box('iron',(0,s*.835,1.755),(2.21,.096,.135),.012)
    b.box('brass',(0,0,2.197),(2.25,.173,.128),.019)
    b.box('oak',(-.26,0,1.136),(2.49,.44,.44),.053)
    b.kit('barrel_large_decorated','iron',(-1.475,0,1.136),(.731,.731,.64),(0,),along(-X))
    for x,r in ((-1.715,.354),(-1.398,.392),(-1.2,.346),(-.92,.302),(.89,.304)):
        b.band('steel' if x!= -1.398 else 'brass',(x,0,1.136),X,r,.075,12)
    for x in (-.76,.66):
        b.band('hide',(x,0,1.136),X,.317,.106,12)
        for s in SIDES:
            b.beam('hide',(x,s*.276,1.14),(x,s*.234,1.994),.083,.06)
    for y,z in ((0,0),(.193,0),(-.193,0),(0,.193),(0,-.193)):
        b.kit('spikes','steel',(-1.83,y,1.136+z),(.145,.145,.221),rot=along(-X))


def mantlet(b):
    b.kit('crate_long_A','heartwood',(0,0,.49),(1.5,2,.31),(7,8))
    b.box('oak',(0,0,.601),(1.5,2,.136),.012)
    b.rod('iron',(-.87,-.82,.42),(.87,-.82,.42),.093)
    tilt = turn(X,-.28)
    def panel(x,y,z):
        return V((0,-.95,1.35))+tilt @ V((x,y,z))
    for s in SIDES:
        wheel('l' if s<0 else 'r',V((s*.82,-.82,.42)),X*s,.42)
        b.beam('oak',(s*.602,.85,.615),panel(s*.602,.07,.592),.141,.139,.013)
        b.box('iron',(s*.6,.74,.355),(.167,.417,.71),.025)
        b.box('oak',panel(s*.663,0,0),(.372,.158,1.7),.011,tilt)
        b.box('iron',panel(s*.721,-.099,0),(.106,.086,1.714),.008,tilt)
    # Two sections separated by a real through slit.
    b.kit('shield_square','oak',panel(0,0,-.249),(.988,.176,1.202),rot=tilt)
    b.box('heartwood',panel(0,0,.67),(.997,.158,.36),.009,tilt)
    for h in (-.79,-.049,.318,.535,.794):
        b.box('iron',panel(0,-.131,h),(1.743,.067,.098),.009,tilt)
        for i in range(-2,3):
            b.stud(panel(i*.36,-.17,h),tilt @ -Y,.032)
    for s in SIDES:
        b.box('steel',panel(s*.471,-.109,.413),(.074,.089,.411),.009,tilt)
    b.box('brass',panel(0,-.19,-.41),(.302,.049,.302),.015,tilt @ turn(Y,pi/4))
    b.stud(panel(0,-.224,-.41),tilt @ -Y,.103,'iron')


def shield(b):
    # Preserve the back grip at zero and layer the gilded Dungeon escutcheon.
    b.kit('shield_spikes','iron',(0,-.114,0),(.817,.144,1.113))
    b.kit('shield_spikes','hide',(0,0,0),(.347,.147,.129),(1,))
    b.kit('sword_shield_gold','brass',(0,-.185,-.02),(.675,.103,.954))
    b.kit('shield_spikes','iron',(0,-.213,-.018),(.566,.092,.799))
    b.kit('shield_spikes','steel',(0,-.314,0),(.425,.216,.469),(2,3,4,5,6))
    for i in range(-2,3):
        h = .655-abs(i)*.054
        b.kit('spikes','brass',(i*.128,-.166,h-.095),(.137,.103,.19))
        b.box('ruby',(i*.128,-.22,h-.132),(.055,.042,.055),.005,turn(Y,pi/4))
    for s in SIDES:
        for i in range(5):
            b.stud((.316*s,-.184,.363-.138*i),-Y,.022)
        b.beam('brass',(0,-.226,-.436),(s*.267,-.223,-.201),.036,.04,.005)
    b.band('brass',(0,-.26,0),Y,.111,.054,12)


def cycles(scene):
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 8
    scene.cycles.max_bounces = 3
    scene.cycles.device = 'CPU'
    if os.environ.get('HERO_DEVICE') == 'CPU':
        return
    try:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        for backend in ('OPTIX','CUDA'):
            devices = prefs.get_devices_for_type(backend)
            if any(d.type == backend for d in devices):
                prefs.compute_device_type = backend
                for d in devices:
                    d.use = d.type == backend
                scene.cycles.device = 'GPU'
                print('Cycles:',backend,flush=True)
                break
    except (RuntimeError,TypeError,AttributeError) as error:
        print('Using CPU:',error)


def run_cycles(operation):
    scene = bpy.context.scene
    try:
        if 'FINISHED' in operation():
            return
    except RuntimeError:
        if scene.cycles.device == 'CPU':
            raise
    scene.cycles.device = 'CPU'
    if 'FINISHED' not in operation():
        raise RuntimeError('Cycles failed')


def surface(name, extent):
    color, rough, metal = FINISH[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    tree = m.node_tree
    new,link = tree.nodes.new,tree.links.new
    shader = tree.nodes.get('Principled BSDF')
    out = tree.nodes.get('Material Output')
    wood = name in ('oak','heartwood')
    coord = new('ShaderNodeNewGeometry')
    scale = new('ShaderNodeVectorMath')
    scale.operation = 'MULTIPLY'
    scale.inputs[1].default_value = (V((16,2,27)) if wood else V((11,11,11)))/extent
    link(coord.outputs['Position'],scale.inputs[0])
    noise = new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 3.6
    noise.inputs['Detail'].default_value = 4
    noise.inputs['Distortion'].default_value = .42
    link(scale.outputs[0],noise.inputs['Vector'])
    grain = new('ShaderNodeValToRGB')
    link(noise.outputs[0],grain.inputs[0])
    for stop,level,factor in zip(grain.color_ramp.elements,(.29,.70),(.48,1.52) if wood else (.66,1.34)):
        stop.position = level
        stop.color = (*[v*factor for v in color],1)
    ao = new('ShaderNodeAmbientOcclusion')
    ao.samples = 6
    ao.inputs['Distance'].default_value = .083*extent
    shade = new('ShaderNodeMixRGB')
    shade.blend_type = 'MULTIPLY'
    shade.inputs[0].default_value = .56
    link(grain.outputs[0],shade.inputs[1])
    link(ao.outputs['Color'],shade.inputs[2])
    bump = new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = .25
    bump.inputs['Distance'].default_value = .001*extent
    link(noise.outputs[0],bump.inputs['Height'])
    link(bump.outputs[0],shader.inputs['Normal'])
    link(bump.outputs[0],ao.inputs['Normal'])
    vary = new('ShaderNodeMath')
    vary.operation = 'MULTIPLY_ADD'
    vary.inputs[1].default_value = .43
    vary.inputs[2].default_value = rough-.215
    link(noise.outputs[0],vary.inputs[0])
    link(shade.outputs[0],shader.inputs['Base Color'])
    link(vary.outputs[0],shader.inputs['Roughness'])
    shader.inputs['Metallic'].default_value = metal
    orm = new('ShaderNodeCombineColor')
    link(ao.outputs['AO'],orm.inputs[0])
    link(vary.outputs[0],orm.inputs[1])
    orm.inputs[2].default_value = metal
    emit = new('ShaderNodeEmission')
    link(emit.outputs[0],out.inputs['Surface'])
    target = new('ShaderNodeTexImage')
    return m,target,emit,[shade.outputs[0],orm.outputs[0]]


def baked(images, hot):
    m = bpy.data.materials.new('molten' if hot else 'forged')
    m.use_nodes = True
    tree = m.node_tree
    new,link = tree.nodes.new,tree.links.new
    shader = tree.nodes.get('Principled BSDF')
    base,orm = [new('ShaderNodeTexImage') for _ in images]
    base.image,orm.image = images
    split = new('ShaderNodeSeparateColor')
    link(base.outputs[0],shader.inputs['Base Color'])
    link(orm.outputs[0],split.inputs[0])
    link(split.outputs[1],shader.inputs['Roughness'])
    link(split.outputs[2],shader.inputs['Metallic'])
    group = bpy.data.node_groups.get('glTF Material Output')
    if group is None:
        group = bpy.data.node_groups.new('glTF Material Output','ShaderNodeTree')
        group.interface.new_socket(name='Occlusion',in_out='INPUT',socket_type='NodeSocketFloat')
    settings = new('ShaderNodeGroup')
    settings.node_tree = group
    link(split.outputs[0],settings.inputs['Occlusion'])
    if hot:
        shader.inputs['Emission Color'].default_value = (1,.067,.002,1)
        shader.inputs['Emission Strength'].default_value = 1.15
    return m


def bake(name, extent):
    materials = [surface(key,extent) for key in FINISH]
    objects = [p.mesh([t[0] for t in materials]) for p in parts]
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.uv.smart_project(angle_limit=radians(62),island_margin=.006,scale_to_bounds=True)
    bpy.ops.object.mode_set(mode='OBJECT')
    images = []
    for i,suffix in enumerate(('base','orm')):
        image = bpy.data.images.new(name+'_'+suffix,512,512,alpha=False)
        if i:
            image.colorspace_settings.name = 'Non-Color'
        for m,target,emit,outputs in materials:
            target.image = image
            m.node_tree.nodes.active = target
            m.node_tree.links.new(outputs[i],emit.inputs[0])
        run_cycles(lambda:bpy.ops.object.bake(type='EMIT',margin=2,margin_type='EXTEND',use_clear=True))
        if max(image.pixels[::64])<.1:
            raise RuntimeError('Empty bake '+image.name)
        image.pack()
        images.append(image)
    cold,hot = baked(images,False),baked(images,True)
    for o in objects:
        o.data.materials.clear()
        o.data.materials.append(hot if o.name in ('fire-lance-match','oil-surface','fuse-tip') else cold)
    bpy.ops.export_scene.gltf(filepath=str(RAW/(name+'.glb')),export_format='GLB',export_apply=True,
        export_image_format='AUTO',use_selection=True,export_animations=False,export_yup=True)
    return objects


def sheet(name, objects, front, combat):
    scene = bpy.context.scene
    scene.world = bpy.data.worlds.new('Studio')
    scene.world.color = (.38,.43,.55)
    scene.render.film_transparent = True
    scene.cycles.samples = 6
    scene.cycles.use_denoising = True
    size = 480
    scene.render.resolution_percentage = 100
    scene.render.resolution_x = scene.render.resolution_y = size
    pts = [o.matrix_world @ v.co for o in objects for v in o.data.vertices]
    lo,hi = bounds(pts)
    center = (lo+hi)/2
    length = (hi-lo).length
    side = Z.cross(front)
    for d,w,c in [((-2,-2,3),185,(1,.81,.62)),((1,2,2),155,(.71,.84,1)),((2,-1,1),76,(1,.94,.82))]:
        bpy.ops.object.light_add(type='AREA',location=center+V(d)*length*.63)
        light = bpy.context.object
        light.rotation_euler = (-V(d)).to_track_quat('-Z','Y').to_euler()
        light.data.energy = w*length**2
        light.data.size = length*1.64
        light.data.color = c
    bpy.ops.object.camera_add()
    camera = scene.camera = bpy.context.object
    camera.data.lens = 52
    camera.data.clip_start = .001
    sheet = np.ones((size*2,size*2,4),dtype=np.float32)
    for i,d in enumerate((front,side,front+side*.85+Z*.66,V(combat))):
        d = d.normalized()
        q = (-d).to_track_quat('-Z','Y')
        camera.rotation_euler = q.to_euler()
        local = [q.inverted() @ (p-center) for p in pts]
        a,b = bounds(local)
        offset = (a+b)*.5
        if i<2:
            camera.data.type = 'ORTHO'
            camera.data.ortho_scale = max((b-a).xy)*1.16
            dist = length*2
        else:
            camera.data.type = 'PERSP'
            dist = max(p.z+max(abs(p.x-offset.x),abs(p.y-offset.y))*1.19*104/36 for p in local)
        offset.z = dist
        camera.location = center+q @ offset
        tmp = SHEETS/(name+'_view.png')
        scene.render.filepath = str(tmp)
        scene.render.image_settings.file_format = 'PNG'
        scene.render.image_settings.color_mode = 'RGBA'
        scene.view_settings.view_transform = 'AgX'
        run_cycles(lambda:bpy.ops.render.render(write_still=True))
        view = bpy.data.images.load(str(tmp),check_existing=False)
        pixels = np.array(view.pixels[:],dtype=np.float32).reshape(size,size,4)
        bpy.data.images.remove(view)
        tmp.unlink()
        alpha = pixels[:,:,3:]
        mask = alpha[:,:,0]>.5
        assert mask.sum()>size*size*.015 and not any(mask[[0,-1]].flatten()) and not mask[:,[0,-1]].any()
        bg = np.linspace(.12,.24,size)[:,None,None]*np.array([.72,.85,1])
        rgb = pixels[:,:,:3]*alpha+bg*(1-alpha)
        x,y = (i%2)*size,(1-i//2)*size
        sheet[y:y+size,x:x+size,:3] = rgb
    sheet[:,size-1:size+1,:3] = sheet[size-1:size+1,:,:3] = .018
    image = bpy.data.images.new('inspection',size*2,size*2)
    image.pixels.foreach_set(sheet.ravel())
    image.filepath_raw = str(SHEETS/(name+'_sheet.png'))
    image.file_format = 'PNG'
    image.save()


def build(name,model,front,combat,extent):
    print('Building',name,flush=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    cycles(bpy.context.scene)
    parts.clear()
    model(Part(name))
    objects = bake(name,extent)
    sheet(name,objects,front,combat)


parts = []
import_kit()
jobs = {
    'vm_prybar': (prybar,Y,(-.53,-1,.45),.72),
    'vm_ballista': (ballista,Y,(-.22,-1,.53),1.4),
    'vm_oil_pot': (oil,Y,(-.59,-1,.72),.8),
    'vm_fire_lance': (lance,Y,(-.49,-1,.37),1),
    'vm_mortar': (mortar,Y,(-.55,-1,.65),.62),
    'enemy_ram': (ram,-X,(-1,.32,.91),2.4),
    'enemy_mantlet': (mantlet,-Y,(.34,-1,.94),2.1),
    'king_crown_shield': (shield,-Y,(-.54,-1,.58),1.2),
}
for name in sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else jobs:
    build(name,*jobs[name])

