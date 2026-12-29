"""Phase 2. Run in Blender 5.3.1 with --background --python-exit-code 1 --python
scripts/blender/build_godot_actors_props.py [-- --only characters props siege qa].

Models use Godot metres, +Y up and +Z model front. Keep the KayKit joint tree,
accessors and animation buffers intact. Blender builds new rigid mesh primitives
in bone space. Only QA imports the complete rigs into Blender.
"""
import argparse
import json
import os
from pathlib import Path
import struct
import sys
from math import cos, sin, pi, radians

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True
import build_godot_world as world

ROOT, CACHE = world.ROOT, world.CACHE
ASSETS = ROOT/'godot/assets'
QA = world.RENDERS
TMP = CACHE/'godot_blend'
TAU = 2*pi
xyz = world.xyz
GOLD, STEEL, INK = 'gilt', 'blue_steel', 'obsidian'
AQUA, PURPLE = 'soul', 'arcane'
world.ACCENTS.update({
    STEEL: ((.185,.26,.38),.72,0),
    INK: ((.024,.025,.061),.48,0),
    AQUA: ((.012,.94,.85),.08,3.2),
    PURPLE: ((.51,.065,1),.14,3.6),
    'teal': ((.014,.126,.16),.12,0),
    'amethyst': ((.106,.023,.217),.13,0),
    'silver': ((.53,.63,.76),.71,0),
    'cord': ((.54,.283,.106),.06,0),
    'pitch': ((.025,.015,.046),.58,0),
    'copper': ((.57,.186,.06),.62,0),
})
KNIGHT = 'knight_warden'
MINION = 'wraith_minion'
NECRO = 'wraith_necromancer'
HEROES = {KNIGHT: ('Knight',1.80), MINION: ('Skeleton_Warrior',1.65),
          NECRO: ('Skeleton_Warrior',1.85)}
VEHICLES = {'enemy_ram':['wheel_fl','wheel_fr','wheel_rl','wheel_rr'],
            'enemy_mantlet':['wheel_l','wheel_r'], 'king_crown_shield':[]}
PIVOTS = {'loot_chest': 'Lid', 'oil_barrel':'Fuse', 'rune_trap':'Trigger'}


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    world.MATS.clear()


def read_glb(path):
    data = path.read_bytes()
    magic,ver,total,n,tag = struct.unpack_from('<4sIII4s',data)
    assert (magic,ver,total,tag)==(b'glTF',2,len(data),b'JSON')
    doc = json.loads(data[20:20+n])
    assert struct.unpack_from('<I4s',data,20+n)==(total-28-n,b'BIN\0')
    return doc,bytearray(data[28+n:28+n+doc['buffers'][0]['byteLength']])


def write_glb(path,doc,buf):
    doc['buffers'][0]['byteLength'] = len(buf)
    meta = json.dumps(doc,separators=(',',':'),default=float,allow_nan=False).encode()
    meta += b' '*(-len(meta)%4)
    buf += b'\0'*(-len(buf)%4)
    path.write_bytes(struct.pack('<4sIII4s',b'glTF',2,28+len(meta)+len(buf),len(meta),b'JSON')
                     +meta+struct.pack('<I4s',len(buf),b'BIN\0')+buf)


def values(doc,buf,i):
    ac = doc['accessors'][i]
    view = doc['bufferViews'][ac['bufferView']]
    n = {'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16}[ac['type']]
    dt = np.dtype({5121:'u1',5123:'<u2',5125:'<u4',5126:'<f4'}[ac['componentType']])
    return np.ndarray((ac['count'],n),dt,buffer=buf,
                      offset=view.get('byteOffset',0)+ac.get('byteOffset',0),
                      strides=(view.get('byteStride',n*dt.itemsize),dt.itemsize))


def matrices(doc):
    result = {}
    def visit(i,parent):
        node = doc['nodes'][i]
        q = node.get('rotation',[0,0,0,1])
        m = Matrix.LocRotScale(Vector(node.get('translation',[0]*3)),
                               Quaternion((q[3],*q[:3])),Vector(node.get('scale',[1]*3)))
        if 'matrix' in node:
            m = Matrix(np.reshape(node['matrix'],(4,4)).T.tolist())
        result[i] = parent@m
        for child in node.get('children',[]):
            visit(child,result[i])
    for root in doc['scenes'][0]['nodes']:
        visit(root,Matrix.Identity(4))
    return result


def bounds(doc,buf):
    points = []
    for i,m in matrices(doc).items():
        node = doc['nodes'][i]
        if 'mesh' not in node:
            continue
        for prim in doc['meshes'][node['mesh']]['primitives']:
            p = values(doc,buf,prim['attributes']['POSITION'])
            points.append(p@np.array(m)[:3,:3].T+np.array(m)[:3,3])
    p = np.concatenate(points)
    return p.min(axis=0),p.max(axis=0)


def export_blender(path):
    bpy.ops.export_scene.gltf(filepath=str(path),export_format='GLB',export_yup=True,
        export_image_format='AUTO',export_animations=False,export_vertex_color='ACTIVE',
        export_tangents=True,export_meshopt_compression_enable=False,
        export_draco_mesh_compression_enable=False,export_use_gltfpack=False)


class Part(world.Model):
    """A collection of static shapes sharing a pivot."""
    def jewel(self,m,p,r,h):
        x,y,z = p
        self.round(m,x,y-h/2,z,.002,h*.55,r,6)
        self.round(m,x,y+h*.05,z,r,h*.45,.002,6)

    def ring(self,m,p,r,t,axis='y',n=24):
        x,y,z = p
        def point(i):
            u,v = r*cos(TAU*i/n),r*sin(TAU*i/n)
            return (x+u,y,z+v) if axis=='y' else (x+u,y+v,z)
        for i in range(n):
            self.beam(m,point(i),point(i+1),t,t)

    def spike(self,m,p,q,r):
        v = (Vector(q)-Vector(p)).normalized()
        u = v.orthogonal().normalized()*r
        w = v.cross(u)
        self.mesh(m,[Vector(p)+u*cos(i*pi/2)+w*sin(i*pi/2) for i in range(4)]+[q],
                  [(3,2,1,0)]+[(i,(i+1)%4,4) for i in range(4)])

    def attach(self,name,p=(0,0,0)):
        self.finish()
        parent = bpy.data.objects.new(name,None)
        bpy.context.scene.collection.objects.link(parent)
        parent.location = xyz(p)
        for obj in self.collection.objects:
            obj.parent = parent
            obj.location -= xyz(p)
        return parent


# Rigid equipment. The reference pose of each bone defines its local coordinates.
def cape(a,cloth,trim,length,width,torn=False):
    def point(i,j):
        u = i/16*2-1
        v = j/8
        hem = (.105*(i%3)+.053*cos(9*u)) if torn else .116*u*u
        return (u*(.305+(width-.305)*v)+.062*v*v,
                .24-v*(length-hem)-.055*(1-u*u),
                -.30-(.08 if torn else .33)*v-.096*v*v+.11*u*u+.045*cos(u*4*pi)*(1+v))
    verts = [point(i,j) for j in range(9) for i in range(17)]
    for j in range(8):
        for i in range(16):
            k = 17*j+i
            a.mesh(cloth,[verts[k+t] for t in (0,1,18,17)],[(0,1,2),(3,0,2)])
    for i in (0,16):
        for j in range(8):
            a.beam(trim,point(i,j),point(i,j+1),.029)
    for i in range(16):
        a.beam(trim,point(i,8),point(i+1,8),.029)
    if not torn:
        # Raised heraldic sun on the cloth, facing out behind the character.
        for i in range(8):
            t = i*pi/4
            r = .265 if i%2==0 else .144
            a.beam(GOLD,(.025,-.32,-.61),(.025+r*cos(t),-.32+r*sin(t),-.61+.39*r*sin(t)),.049)
        a.jewel(GOLD,(.02,-.32,-.634),.079,.2)


def shoulder(a,hero):
    if hero==KNIGHT:
        cape(a,'crimson',GOLD,1.04,.56)
    else:
        cape(a,'teal' if hero==MINION else 'amethyst',STEEL if hero==MINION else PURPLE,
             .96 if hero==MINION else 1.065,.54 if hero==MINION else .66,True)
    for s in (-1,1):
        x = s*(.43 if hero!=NECRO else .54)
        base = STEEL if hero==KNIGHT else ('teal' if hero==MINION else INK)
        rim = GOLD if hero==KNIGHT else (STEEL if hero==MINION else 'amethyst')
        for j in range(3):
            r = .206-j*.023
            a.round(rim,x,.052+j*.069,0,r+.014,.029,r+.011)
            a.round(base,x,.081+j*.069,0,r+.011,.067,r-.017)
        if hero==KNIGHT:
            for j in range(3):
                a.spike(GOLD,(x+s*j*.058,.25,-.08+j*.069),
                        (x+s*(.13+j*.052),.435-j*.046,-.085+j*.069),.056)
            a.jewel(GOLD,(x,.151,.211),.057,.147)
        elif hero==NECRO:
            # Suspended rune pauldrons frame the hood without becoming part of the arm skin.
            cx = s*.731
            a.prism(INK,[(cx-.112,.176,.124),(cx,.406,.124),(cx+.112,.176,.124),
                         (cx,.009,.124)],(0,0,-.078))
            for side in (-1,1):
                a.beam(PURPLE,(cx,.389,.132),(cx+side*.11,.174,.132),.024)
                a.beam(GOLD,(cx,.017,.132),(cx+side*.11,.174,.132),.021)
            a.jewel(AQUA,(cx,.176,.14),.043,.132)
            for j in range(3):
                a.jewel(PURPLE,(x+s*.052*j,.347+.048*j,-.109+j*.103),.046,.169)
            a.jewel(AQUA,(x,.14,.21),.045,.143)
        else:
            a.beam(AQUA,(x-.093,.12,.177),(x+.097,.12,.177),.023)
    if hero!=KNIGHT:
        a.ring(STEEL,(0,-.047,.367),.149,.043,'z',12)
        a.jewel(AQUA,(0,-.045,.382),.095,.235)
        for s in (-1,1):
            a.beam(INK,(s*.39,.174,.1),(s*.096,.028,.348),.068)


def hood(a):
    # Open front, flared pointed back and faceted folds around the skull.
    rings = []
    for j,(y,r,depth,z,opening) in enumerate([
            (-.085,.59,.53,-.09,1.21),(.31,.53,.59,-.025,.93),
            (.68,.54,.6,0,.89),(.924,.45,.52,.054,.66),
            (1.07,.29,.41,.056,.17),(1.17,.083,.12,-.055,0)]):
        ring = []
        for i in range(21):
            t = opening+(TAU-2*opening)*i/20
            ring.append((r*sin(t),y+.025*cos(t*3),z+depth*cos(t)))
        rings.append(ring)
        if j:
            for i in range(20):
                a.mesh('amethyst' if i%5 else INK,[rings[j-1][i],rings[j-1][i+1],ring[i+1],ring[i]],
                       [(0,3,2,1)])
            for i in (0,-1):
                a.beam('silver',rings[j-1][i],ring[i],.043)
    a.round('amethyst',0,1.14,-.068,.132,.081,.008)
    a.ring(INK,(0,.79,-.205),.756,.056,'z',32)
    a.ring(PURPLE,(0,.79,-.175),.752,.024,'z',32)
    for j in range(9):
        t = pi*j/8
        p = (.756*cos(t),.79+.756*sin(t),-.204)
        a.jewel(AQUA if j%2==0 else PURPLE,p,.061,.143)
        a.spike('silver',p,(.889*cos(t),.79+.889*sin(t),-.204),.052)


def prybar(a,x,y,z,s=1):
    def p(u,v,w=0):
        return x+s*u,y+s*v,z+s*w
    for l,h,m,r in ((-.62,.63,STEEL,.098),(-.18,.23,INK,.12),(.54,.67,GOLD,.123)):
        a.beam(m,p(0,l),p(0,h),s*r)
    for j in range(5):
        a.beam('silver',p(0,-.19+j*.088),p(0,-.169+j*.088),.134*s)
    a.beam(AQUA,p(0,.264,.052),p(0,.54,.052),.019*s)
    a.beam(STEEL,p(0,.6),p(-.12,.79),.136*s)
    a.beam(STEEL,p(-.12,.79),p(-.305,.793),.144*s)
    for side in (-1,1):
        a.beam('silver',p(-.286,.793,.046*side),p(-.429,.62,.055*side),.071*s,.053*s)
    a.beam(AQUA,p(-.083,.772,.077),p(-.296,.775,.077),.024*s)
    a.spike('silver',p(0,-.53),p(.093,-.859),.093*s)


def staff(a):
    nodes = [(0,-.68,0),(.03,-.29,0),(0,0,0),(-.07,.59,0),(.03,.94,.014),(-.048,1.27,0)]
    for i,(p,q) in enumerate(zip(nodes,nodes[1:])):
        a.beam(INK,p,q,.091+.007*i)
        a.beam('amethyst',Vector(p)+Vector((.035,0,.04)),Vector(q)+Vector((.035,0,.04)),.036)
    for y in (-.59,-.2,.18,.84,1.24):
        a.round(GOLD,-.036 if y>1 else .008,y,0,.096,.057)
    for s in (-1,1):
        chain = [(-.048,1.22,0),(s*.194,1.36,.022),(s*.264,1.56,0),(s*.22,1.76,0)]
        for p,q in zip(chain,chain[1:]):
            a.beam('amethyst',p,q,.1)
        a.spike(GOLD,chain[-1],(s*.14,1.893,0),.076)
        a.jewel(AQUA,(s*.255,1.549,.069),.052,.121)
    a.jewel(PURPLE,(0,1.62,0),.147,.44)
    a.jewel(AQUA,(0,1.62,.117),.044,.214)
    a.jewel(AQUA,(0,1.96,0),.043,.109)


def equipment(hero):
    torso = Part('Raiment')
    shoulder(torso,hero)
    torso.attach('chest')
    hand = Part('Relic')
    if hero==KNIGHT:
        fore = Part('Marking')
        fore.round(STEEL,0,.018,0,.176,.225,.158,10)
        for y in (.022,.206):
            fore.round(GOLD,0,y,0,.184,.042,.177,10)
        for j in range(6):
            t = TAU*j/6
            fore.beam(AQUA,(.172*cos(t),.052,.172*sin(t)),(.172*cos(t),.205,.172*sin(t)),.024)
        fore.attach('lowerarm.r')
        hand.box(STEEL,0,.09,-.035,.29,.219,.24,.043)
        hand.ring(GOLD,(0,.083,.1),.117,.034,'z',12)
        hand.jewel(AQUA,(0,.087,.121),.049,.136)
        for j in range(4):
            t = pi*j/2
            hand.beam(AQUA,(.064*cos(t),.087+.064*sin(t),.14),
                      (.135*cos(t),.087+.135*sin(t),.14),.019)
        hand.socket('MarkHand',(0,.086,.201))
        hand.attach('hand.r')
    else:
        if hero==NECRO:
            cowl = Part('Hood')
            hood(cowl)
            cowl.attach('head')
            staff(hand)
            hand.socket('CastTip',(0,1.62,0))
        else:
            prybar(hand,0,.126,0,1.1)
        # The shaft crosses the grip at the authored handslot in hand.r space.
        grip = hand.attach('hand.r')
        grip.location = xyz((0,.096125,-.0575))
        grip.rotation_mode = 'QUATERNION'
        up = xyz((-.54,-.77,.356)).normalized()
        side = up.cross(xyz((.117,-.361,-.914))).normalized()
        grip.rotation_quaternion = Matrix((side.cross(up),side,up)).transposed().to_quaternion()
        for side in ('l','r'):
            fist = Part('Soul_'+side)
            fist.round(AQUA,0,.012,-.018,.109,.047,.113)
            for k in range(3):
                fist.box(AQUA,(k-1)*.062,.135,.043,.035,.086,.048,.009)
            fist.attach('hand.'+side)


def append_equipment(doc,buf,extra,geo):
    """Link Blender's static GLB fragments without round-tripping the original rig."""
    buf.extend(b'\0'*(-len(buf)%4))
    offsets = {k:len(doc[k]) for k in ('bufferViews','accessors','materials','meshes','nodes')}
    for view in extra['bufferViews']:
        view['byteOffset'] = view.get('byteOffset',0)+len(buf)
    buf.extend(geo)
    for ac in extra['accessors']:
        ac['bufferView'] += offsets['bufferViews']
    assert not extra.get('textures')
    for material in extra['materials']:
        material['doubleSided'] = True
    for mesh in extra['meshes']:
        for p in mesh['primitives']:
            p['attributes'] = {k:v+offsets['accessors'] for k,v in p['attributes'].items()}
            p['indices'] += offsets['accessors']
            p['material'] += offsets['materials']
    joints = {doc['nodes'][i]['name']:i for i in doc['skins'][0]['joints']}
    for i,node in enumerate(extra['nodes']):
        if 'mesh' in node:
            node['mesh'] += offsets['meshes']
        if 'children' in node:
            node['children'] = [j+offsets['nodes'] for j in node['children']]
        if i in extra['scenes'][0]['nodes']:
            bone = node['name'].split('.')
            bone = '.'.join(bone[:2]) if bone[0] in ('hand','lowerarm') else bone[0]
            doc['nodes'][joints[bone]].setdefault('children',[]).append(i+offsets['nodes'])
            node['name'] = 'Equipment_'+node['name']
    for k in offsets:
        doc[k].extend(extra[k])
    doc['extensionsUsed'] = sorted(set(extra.get('extensionsUsed',[]))|set(doc.get('extensionsUsed',[])))


def character(name):
    reset()
    base,height = HEROES[name]
    doc,buf = read_glb(ROOT/'src/assets'/f'{base}.glb')
    if name!=KNIGHT:
        helmet = next(n for n in doc['nodes'] if n['name'].endswith('_Helmet'))
        helmet.pop('mesh')
        helmet['name'] = 'HeadMount'
        # Opaque glTF primitives isolate eye, core and hand emission from the body.
        doc['materials'][0] = {'name':'Spectral_Slate','pbrMetallicRoughness':{
            'baseColorFactor':[.104,.164,.282,1],'metallicFactor':.46,'roughnessFactor':.38}}
        doc['materials'][1] = {'name':'Soul_Eyes','emissiveFactor':[.018,1,.86],
            'pbrMetallicRoughness':{'metallicFactor':0,'baseColorFactor':[.01,.86,.73,1]},
            'extensions':{'KHR_materials_emissive_strength':{'emissiveStrength':5}}}
    lo,hi = bounds(doc,buf)
    scale = height/(hi[1]-lo[1])
    equipment(name)
    tmp = TMP/'equipment.glb'
    export_blender(tmp)
    append_equipment(doc,buf,*read_glb(tmp))
    if name!=KNIGHT:
        # Drop the now unused helmet mesh while retaining all joint and accessor indices.
        doc['meshes'].pop(1)
        for n in doc['nodes']:
            if n.get('mesh',-1)>1:
                n['mesh'] -= 1
    root = doc['nodes'][doc['scenes'][0]['nodes'][0]]
    root['scale'] = [scale]*3
    root['translation'] = [0,-lo[1]*scale,0]
    root['name'] = name
    write_glb(ASSETS/'characters'/f'{name}.glb',doc,buf)


def siege(name):
    doc,buf = read_glb(CACHE/'hero_raw'/f'{name}.glb')
    if VEHICLES[name]:
        lo,hi = bounds(doc,buf)
        origin = (lo+hi)*.5
        origin[1] = lo[1]
        # The ram points down -X in the raw builder. Bake +90 degrees around Y
        # into all mesh attributes and axle translations. All wheels roll about X.
        turn = name=='enemy_ram'
        for n in doc['nodes']:
            pos = np.array(n.get('translation',[0,0,0]))-origin
            if turn:
                pos = [pos[2],pos[1],-pos[0]]
                for p in doc['meshes'][n['mesh']]['primitives']:
                    for key in ('POSITION','NORMAL','TANGENT'):
                        if key not in p['attributes']:
                            continue
                        idx = p['attributes'][key]
                        v = values(doc,buf,idx)
                        v[:,[0,2]] = v[:,[2,0]]*[1,-1]
                        if key=='POSITION':
                            doc['accessors'][idx].update(min=v.min(0).tolist(),max=v.max(0).tolist())
            n['translation'] = list(pos)
    # The raw shield was modeled with the grip exactly at the origin.
    root = len(doc['nodes'])
    doc['nodes'].append({'name':name+'_root','children':doc['scenes'][0]['nodes']})
    doc['scenes'][0]['nodes'] = [root]
    write_glb(ASSETS/'siege'/f'{name}.glb',doc,buf)


def chest():
    a = Part('Strongbox')
    a.box('oak',0,.06,0,1.34,.12,.88,.02)
    for s in (-1,1):
        a.box('oak',s*.607,.33,0,.116,.504,.84,.013)
        for j in range(3):
            a.box('oak',0,.154+j*.172,s*.405,1.32,.166,.098,.012)
        for t in (-1,1):
            a.box('iron',s*.493,.313,t*.462,.105,.562,.054,.009)
            for j in range(3):
                a.jewel(GOLD,(s*.493,.138+j*.172,t*.489),.025,.059)
        a.box('iron',0,.102,s*.455,1.39,.104,.061,.009)
        a.box('iron',0,.552,s*.455,1.39,.072,.06,.009)
        a.box('iron',s*.665,.312,0,.064,.537,.906,.012)
        a.ring(GOLD,(s*.69,.318,.001),.119,.029,'z',12)
    a.box(GOLD,0,.48,.486,.231,.206,.07,.019)
    a.jewel(AQUA,(0,.483,.536),.073,.145)
    a.box('shadow',0,.326,0,1.14,.12,.687)
    for i in range(7):
        for j in range(4):
            a.jewel([AQUA,'teal','cyan',GOLD][(i+j)%4],((i-3)*.151,.443,(j-1.5)*.154),
                    .079,.207+.123*abs(sin(i*1.8+j*2)))
    a.finish()
    lid = Part('Vault')
    for i in range(12):
        def arc(k,r):
            t = pi*k/12
            return .59+.337*r*sin(t),.456*r*cos(t)
        for x,w,outer,m in [(-.657,1.314,1,'oak'),(-.682,.06,1.03,'iron'),
                           (.622,.06,1.03,'iron'),(-.545,.104,1.055,'iron'),(.441,.104,1.055,'iron')]:
            lid.prism(m,[(x,*arc(k,r)) for k,r in ((i,.84),(i+1,.84),(i+1,outer),(i,outer))],(w,0,0))
    for s in (-1,1):
        lid.prism('oak',[(s*.624-.031,*arc(i,.93)) for i in range(13)],(.062,0,0))
        lid.beam(GOLD,(s*.492-.098,.59,-.458),(s*.492+.098,.59,-.458),.089)
    lid.box('iron',0,.65,.468,.146,.206,.055,.01)
    lid.attach('Lid',(0,.59,-.458))


def cache():
    a = Part('Pallet')
    for x in (-.86,0,.86):
        a.box('oak',x,.078,0,.18,.156,1.21,.02)
    for j in range(6):
        a.box('oak',0,.19,(j-2.5)*.21,2.13,.099,.199,.014)
    for j in range(3):
        for k in range(2):
            for i in range(3):
                a.box('brick' if (j+k+i)%4 else 'stone_worn',(i-1)*.665,
                      .394+j*.32,(k-.5)*.58,.657,.31,.57,.024)
    for x in (-.683,.683):
        a.box('iron',x,1.203,0,.103,.034,1.21,.006)
        for s in (-1,1):
            a.box('iron',x,.689,s*.589,.104,1.053,.04,.004)
            a.box(GOLD,x,.67,s*.615,.15,.125,.03,.004)
    a.finish()


def caltrops():
    a = Part('Thorns')
    for j in range(7):
        u = j*TAU/6
        x,z = (.392*cos(u),.392*sin(u)) if j<6 else (0,0)
        a.round('iron',x,.041,z,.04,.058,.086,6)
        a.round('iron',x,.099,z,.086,.047,.051,6)
        a.spike('iron',(x,.08,z),(x,.322,z),.074)
        for k in range(3):
            t = k*TAU/3+j*.75+.33
            a.spike('iron',(x,.096,z),(x+.215*cos(t),0,z+.215*sin(t)),.073)
        a.round('copper',x,.14,z,.058,.024,.049)
    a.finish()


def barrel():
    a = Part('Powder')
    for s in (-1,1):
        a.box('oak',0,.074,s*.319,1.12,.148,.19,.022)
        for t in (-1,1):
            a.box('iron',t*.421,.083,s*.319,.086,.166,.211,.012)
    levels = [(.14,.378),(.41,.455),(.77,.49),(1.12,.452),(1.391,.377)]
    for (y,r),(y2,r2) in zip(levels,levels[1:]):
        a.round('oak',0,y,0,r,y2-y,r2,16)
    for j in range(16):
        t = TAU*j/16+pi/8
        for (y,r),(y2,r2) in zip(levels,levels[1:]):
            a.beam('shadow',(r*cos(t),y,r*sin(t)),(r2*cos(t),y2,r2*sin(t)),.011)
    for y,r in ((.182,.419),(.397,.479),(.988,.495),(1.261,.434)):
        a.round('iron',0,y,0,r,.079,r,16)
        for i in range(8):
            a.jewel('copper',(r*cos(i*pi/4),y+.038,r*sin(i*pi/4)),.02,.046)
    a.round('pitch',0,1.39,0,.35,.016,n=16)
    a.round('copper',.12,1.395,0,.111,.068)
    a.round('pitch',.12,1.455,0,.065,.025)
    a.finish()
    fuse = Part('Wick')
    for j in range(10):
        def bend(i):
            return .12+.242*(1-cos(i*.183)),1.47+.232*sin(i*.183),0
        fuse.beam('cord' if j%2 else 'oak',bend(j),bend(j+1),.052)
    fuse.jewel('fire',bend(10),.04,.113)
    fuse.attach('Fuse',(.12,1.467,0))


def rune_trap():
    a = Part('Glyph')
    for m,y,r,h,r2 in [('stone_worn',0,.8,.079,.797),('stone_trim',.079,.797,.053,.737),
                        (INK,.132,.702,.026,.702)]:
        a.round(m,0,y,0,r,h,r2)
    for r,m in ((.708,'iron'),(.661,AQUA),(.428,PURPLE)):
        a.ring(m,(0,.164,0),r,.026,n=8)
    for j in range(8):
        t = j*pi/4
        def p(r,d=0):
            return (r*cos(t)-d*sin(t),.169,r*sin(t)+d*cos(t))
        for s in (-1,1):
            a.beam(AQUA,p(.59),p(.516,s*.076),.027)
            a.beam(AQUA,p(.516,s*.076),p(.463),.027)
        a.beam('silver',p(.461,.172),p(.564,.226),.039)
    a.finish()
    pad = Part('Button')
    pad.round('stone_trim',0,.147,0,.373,.055,.35)
    pad.round('iron',0,.202,0,.311,.025)
    for j in range(6):
        t = j*pi/3
        pad.beam(PURPLE,(0,.233,0),(.271*cos(t),.233,.271*sin(t)),.028)
    pad.jewel(AQUA,(0,.246,0),.127,.125)
    pad.attach('Trigger',(0,.155,0))


def rack():
    a = Part('Stores')
    for s in (-1,1):
        x = s*.976
        a.box('oak',x,.861,0,.155,1.722,.23,.02)
        a.box('oak',x,.073,0,.219,.146,.934,.017)
        for y in (.196,.64,1.53):
            a.box('iron',x,y,0,.188,.11,.286,.015)
            a.jewel(GOLD,(x,y,.147),.026,.067)
        a.beam('oak',(x,.522,0),(x,.122,.386),.126)
    for y in (.246,.368,.97,1.18,1.421):
        a.box('oak',0,y,-.128,2.166,.178,.116,.014)
    for y in (.217,.806):
        a.box('oak',0,y,.093,2.2,.114,.62,.015)
        a.box('iron',0,y,.393,2.181,.066,.04,.006)
    for i in range(4):
        x = (i-1.5)*.446
        a.round('pitch',x,.274,.132,.112,.226,.162,12)
        a.round('pitch',x,.5,.132,.162,.092,.06,12)
        a.round('copper',x,.591,.132,.074,.068)
        a.round('cord',x,.659,.132,.042,.059)
        a.round('copper',x,.362,.132,.149,.033)
    for i in range(3):
        prybar(a,-.522+i*.418,1.267,.153,.55)
        a.beam('iron',(-.522+i*.418,1.37,-.061),(-.522+i*.418,1.37,.211),.051)
    for i in range(5):
        a.ring('cord',(.644,1.212,.055+i*.048),.226,.049,'z')
    a.beam('iron',(.644,1.39,-.144),(.644,1.39,.336),.062)
    a.finish()


def brick():
    a = Part('Masonry')
    a.box('brick',0,0,0,.775,.78,1.03,.036)
    a.finish()
    # Keep each bevel and its neighbouring face inside a single tile's mortar line.
    for obj in a.collection.objects:
        for loop in obj.data.uv_layers.active.data:
            loop.uv = loop.uv*.892+Vector((.5,.5))


PROPS = {'loot_chest':chest,'brick_cache':cache,'caltrops':caltrops,'oil_barrel':barrel,
         'rune_trap':rune_trap,'castle_rack':rack,'masonry_brick':brick}


def prop(name):
    reset()
    PROPS[name]()
    path = ASSETS/'props'/f'{name}.glb'
    export_blender(path)
    doc,buf = read_glb(path)
    lo,hi = bounds(doc,buf)
    center = (lo+hi)/2
    if name!='masonry_brick':
        center[1] = lo[1]
    roots = doc['scenes'][0]['nodes']
    for i in roots:
        n = doc['nodes'][i]
        n['translation'] = (np.array(n.get('translation',[0]*3))-center).tolist()
    doc['scenes'][0]['nodes'] = [len(doc['nodes'])]
    doc['nodes'].append({'name':name,'children':roots})
    write_glb(path,doc,buf)


def validate(path):
    name = path.stem
    doc,buf = read_glb(path)
    metadata = json.dumps(doc).lower()
    assert doc['asset']['version']=='2.0'
    assert not any(k in metadata for k in ('meshopt','draco','webp'))
    for img in doc.get('images',[]):
        view = doc['bufferViews'][img['bufferView']]
        pos = view.get('byteOffset',0)
        assert img['mimeType']=='image/png' and buf[pos:pos+8]==b'\x89PNG\r\n\x1a\n'
    nodes = doc['nodes']
    names = {n['name']:i for i,n in enumerate(nodes)}
    active = matrices(doc)
    tris = 0
    for i in active:
        n = nodes[i]
        assert 'Icosphere' not in n['name']
        if 'mesh' not in n:
            continue
        for p in doc['meshes'][n['mesh']]['primitives']:
            assert p.get('mode',4)==4
            vertices = values(doc,buf,p['attributes']['POSITION'])
            indices = values(doc,buf,p['indices'])
            assert np.isfinite(vertices).all() and indices.max()<len(vertices) and len(indices)%3==0
            tris += len(indices)//3
    checks = []
    if name in HEROES:
        base,height = HEROES[name]
        source,raw = read_glb(ROOT/'src/assets'/f'{base}.glb')
        assert doc['skins']==source['skins'] and doc['animations']==source['animations']
        assert len(doc['skins'][0]['joints'])==41
        assert buf[:len(raw)]==raw
        for key in ('accessors','bufferViews'):
            assert doc[key][:len(source[key])]==source[key]
        for i,n in enumerate(source['nodes']):
            if 'skin' in n:
                assert nodes[i]['skin']==n['skin'] and i in active
                assert doc['meshes'][nodes[i]['mesh']]==source['meshes'][n['mesh']]
        # Report body height separately from the floating crown and staff.
        lo,hi = bounds(doc,buf)
        assert abs(lo[1])<1e-5 and hi[1]>=height-1e-5,(lo,hi)
        assert len({n['mesh'] for n in nodes if 'mesh' in n})==len(doc['meshes'])
        clips = {a['name'] for a in doc['animations']}
        assert clips==({'Idle','Jump_Idle','Cheer'} if name==KNIGHT else {'Hit_A','Running_A','Idle_Combat'})
        checks = ['41 joints',*sorted(clips)]
        for tag in {'knight_warden':['Socket_MarkHand'],'wraith_necromancer':['Socket_CastTip']}.get(name,[]):
            parent = next(i for i,n in enumerate(nodes) if names[tag] in n.get('children',[]))
            assert parent in nodes[names['hand.r']]['children']
            checks.append(tag)
        assert all(m.get('alphaMode','OPAQUE')=='OPAQUE' for m in doc['materials'])
    else:
        lo,hi = bounds(doc,buf)
        if name=='masonry_brick':
            assert np.allclose(hi-lo,[.775,.78,1.03],atol=1e-6) and np.allclose(lo,-hi,atol=1e-6)
        elif name!='king_crown_shield':
            assert abs(lo[1])<1e-6 and np.max(abs((lo+hi)[[0,2]]))<1e-6, (lo,hi)
        checks = VEHICLES.get(name,[PIVOTS[name]] if name in PIVOTS else [])
        for tag in checks:
            assert names[tag] in active and np.linalg.norm(active[names[tag]].translation)>.01
    assert 0<tris<=(38000 if name in HEROES else 12000), (name,tris)
    assert path.stat().st_size<24*1024**2
    print('PASS',name,tris,'triangles',path.stat().st_size,'bytes',*checks,flush=True)


def main():
    jobs = {'characters':(HEROES,character),'props':(PROPS,prop),'siege':(VEHICLES,siege)}
    parser = argparse.ArgumentParser()
    parser.add_argument('--only',nargs='+',choices=[*jobs,'qa'],default=[*jobs,'qa'])
    args = parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])
    for d in (QA,TMP):
        d.mkdir(parents=True,exist_ok=True)
    for job,(items,fn) in jobs.items():
        (ASSETS/job).mkdir(parents=True,exist_ok=True)
        for name in items:
            path = ASSETS/job/f'{name}.glb'
            if job in args.only or ('qa' in args.only and not path.exists()):
                fn(name)
            if job in args.only or 'qa' in args.only:
                validate(path)
    if 'qa' in args.only:
        render_sheets()



# QA uses the delivered GLBs, including their real idle actions and movable nodes.
def import_pose(name):
    group = 'characters' if name in HEROES else ('siege' if name in VEHICLES else 'props')
    old = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(ASSETS/group/f'{name}.glb'))
    imported = set(bpy.data.objects)-old
    root = bpy.data.objects.new('Display_'+name,None)
    bpy.context.scene.collection.objects.link(root)
    meshes = []
    for obj in imported:
        if obj.name.startswith('Icosphere'):
            # Bone-shape helper created by the Blender glTF importer, absent on disk.
            obj.hide_render = True
            continue
        if obj.type=='ARMATURE':
            anim = obj.animation_data
            idle = 'Idle' if name==KNIGHT else 'Idle_Combat'
            strip = next(t.strips[0] for t in anim.nla_tracks if t.name==idle)
            anim.action = strip.action
            anim.action_slot = strip.action_slot
        if obj.name=='Lid':
            obj.rotation_mode = 'XYZ'
            obj.rotation_euler.x = radians(-62)
        if not obj.parent:
            obj.parent = root
        if obj.type=='MESH':
            meshes.append(obj)
    bpy.context.scene.frame_set(1)
    return root,meshes


def measured(meshes):
    bpy.context.view_layer.update()
    graph = bpy.context.evaluated_depsgraph_get()
    pts = []
    for obj in meshes:
        ev = obj.evaluated_get(graph)
        mat = np.array(ev.matrix_world)
        coords = np.empty(len(ev.data.vertices)*3,dtype='f')
        ev.data.vertices.foreach_get('co',coords)
        pts.append(coords.reshape(-1,3)@mat[:3,:3].T+mat[:3,3])
    p = np.concatenate(pts)
    assert np.isfinite(p).all()
    return p.min(axis=0),p.max(axis=0)


def studio_material(name,color,metal=0,emission=0):
    mat = bpy.data.materials.new(name)
    bs = mat.node_tree.nodes.get('Principled BSDF')
    bs.inputs['Base Color'].default_value = (*color,1)
    bs.inputs['Metallic'].default_value = metal
    bs.inputs['Roughness'].default_value = .43
    bs.inputs['Emission Color'].default_value = (*color,1)
    bs.inputs['Emission Strength'].default_value = emission
    return mat


def background(cx,cz,w,h,tint):
    bpy.ops.mesh.primitive_plane_add(size=1,location=(cx,6,cz),rotation=(pi/2,0,0))
    obj = bpy.context.object
    obj.scale = (w,h,1)
    mat = bpy.data.materials.new('Studio gradient')
    obj.data.materials.append(mat)
    nodes,link = mat.node_tree.nodes,mat.node_tree.links.new
    tex = nodes.new('ShaderNodeTexCoord')
    dist = nodes.new('ShaderNodeVectorMath')
    dist.operation = 'DISTANCE'
    dist.inputs[1].default_value = (.5,.52,0)
    link(tex.outputs['UV'],dist.inputs[0])
    ramp = nodes.new('ShaderNodeValToRGB')
    inner,outer = ramp.color_ramp.elements
    inner.color = (*tint,1)
    outer.color = (.009,.014,.026,1)
    outer.position = .59
    link(dist.outputs['Value'],ramp.inputs[0])
    shader = nodes.new('ShaderNodeEmission')
    link(ramp.outputs[0],shader.inputs[0])
    link(shader.outputs[0],nodes.get('Material Output').inputs['Surface'])
    obj.visible_shadow = False


def caption(text,cx,cz,material):
    bpy.ops.object.text_add(location=(cx,-3,cz),rotation=(pi/2,0,0))
    obj = bpy.context.object
    obj.data.body = text.upper().replace('_','  ')
    obj.data.align_x = 'CENTER'
    obj.data.align_y = 'CENTER'
    obj.data.space_character = 1.22
    obj.data.size = .157
    obj.data.materials.append(material)
    obj.visible_shadow = False


def exhibit(name,cx,cz,w,h,back,mats):
    hero = name in HEROES
    root,meshes = import_pose(name)
    azimuth = 211 if hero and back else 34
    if name==MINION:
        azimuth = 213 if back else 23
    pitch = 10 if hero else {'caltrops':33,'rune_trap':49,'brick_cache':26,
                              'loot_chest':27,'king_crown_shield':12}.get(name,19)
    if name=='enemy_ram':
        azimuth = 52
    if name=='castle_rack':
        azimuth = 23
    if name=='king_crown_shield':
        azimuth = 22
    angle = radians(pitch)
    root.rotation_euler = (Matrix.Rotation(angle,3,'X')@Matrix.Rotation(radians(azimuth),3,'Z')).to_euler()
    lo,hi = measured(meshes)
    scale = min((w-.35)/(hi[0]-lo[0]),(h-.76)/(hi[2]-lo[2]))
    root.scale = (scale,)*3
    root.location = (cx-scale*(lo[0]+hi[0])*.5,0,cz+.11-scale*(lo[2]+hi[2])*.5)
    low,high = measured(meshes)
    assert low[0]>cx-w/2 and high[0]<cx+w/2 and low[2]>cz-h/2+.4 and high[2]<cz+h/2
    if hero:
        tint = {KNIGHT:(.175,.121,.088),MINION:(.028,.178,.191),NECRO:(.15,.074,.23)}[name]
        # Stand on the evaluated foot plane, independent of hand-held accessories.
        feet = [o for o in meshes if '_Leg' in o.name]
        root.rotation_euler = (0,0,radians(azimuth))
        lowfeet,_ = measured(feet)
        root.rotation_euler = (Matrix.Rotation(angle,3,'X')@Matrix.Rotation(radians(azimuth),3,'Z')).to_euler()
        z = root.location.z+(lowfeet[2]-root.location.z)*cos(angle)
        for j,(r,d,offset) in enumerate(((.92,.104,-.082),(.94,.023,-.037),(.911,.045,-.014))):
            bpy.ops.mesh.primitive_cylinder_add(vertices=64,radius=r,depth=d,
                location=(root.location.x,.03,z+offset),rotation=(angle,0,0))
            obj = bpy.context.object
            obj.data.materials.append(mats[j%2])
            bevel = obj.modifiers.new('Soft edges','BEVEL')
            bevel.width = .009
            bevel.segments = 2
    else:
        tint = (.108,.144,.19)
    background(cx,cz,w-.019,h-.022,tint)
    caption(name,cx,cz-h/2+.179,mats[2])


def render_sheets():
    preview = os.environ.get('ACTORS_PREVIEW')=='1'
    for title,items,cols in [('characters_sheet',list(HEROES)*2,3),
                             ('props_siege_sheet',list(PROPS)+list(VEHICLES),5)]:
        reset()
        scene = bpy.context.scene
        world.cycles(scene)
        scene.world = bpy.data.worlds.new('Midnight')
        scene.world.color = (.063,.091,.136)
        mats = (studio_material('Basalt',(.031,.048,.078),.38),
                studio_material('Bronze',(.64,.31,.078),.68),
                studio_material('Label',(.58,.714,.87),0,.83))
        w,h = 12.8/cols,3.6
        for i,name in enumerate(items):
            exhibit(name,(i%cols-(cols-1)/2)*w,(.5-i//cols)*h,w,h,i>=cols,mats)
        for p,energy,size,color in [((-5,-6,7),1260,6,(1,.797,.601)),
                                     ((5,-5,2),890,5,(.59,.77,1)),
                                     ((-2,3,6),1980,6,(.4,.69,1)),
                                     ((6,1,-1),460,4,(.35,.57,1))]:
            bpy.ops.object.light_add(type='AREA',location=p)
            obj = bpy.context.object
            obj.data.energy,obj.data.size,obj.data.color = energy,size,color
            obj.rotation_euler = (-Vector(p)).to_track_quat('-Z','Y').to_euler()
        bpy.ops.object.camera_add(location=(0,-20,0),rotation=(pi/2,0,0))
        cam = scene.camera = bpy.context.object
        cam.data.type = 'ORTHO'
        cam.data.ortho_scale = 12.8
        scene.render.resolution_x,scene.render.resolution_y = 1280,720
        scene.render.resolution_percentage = 100
        scene.render.image_settings.file_format = 'PNG'
        scene.render.image_settings.color_mode = 'RGB'
        scene.cycles.use_denoising = True
        scene.cycles.use_adaptive_sampling = False
        scene.cycles.samples = 4 if preview else 48
        scene.cycles.max_bounces = 4
        scene.view_settings.view_transform = 'AgX'
        scene.view_settings.look = 'AgX - Medium High Contrast'
        scene.render.filepath = str((TMP if preview else QA)/(title+'.png'))
        try:
            bpy.ops.render.render(write_still=True)
        except RuntimeError:
            if scene.cycles.device=='CPU':
                raise
            print('Retrying QA render on CPU',flush=True)
            scene.cycles.device = 'CPU'
            bpy.ops.render.render(write_still=True)


if __name__=='__main__':
    main()
