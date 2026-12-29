"""Batch A. blender -b --python-exit-code 1 -P scripts/blender/build_godot_enemies_horizon.py -- --only enemies horizon qa

Godot metres, Y up, +Z model front. Only static additions go through Blender's exporter.
"""
import argparse
import copy
import json
import random
import sys
from math import cos, sin, pi, radians
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_godot_actors_props as actors
import build_godot_world as world
from build_godot_actors_props import Part, read_glb, write_glb, values, export_blender, reset
from build_godot_world import xyz

KING, GUARD, SAPPER, RUNNER = ('enemy_'+s for s in ('iron_king','shield_guard','sapper','skull_runner'))
RING = 'horizon_mountains'
BUDGET = {KING:(2.55,38000,14), GUARD:(1.75,11000,3),
          SAPPER:(1.75,12000,3), RUNNER:(1.62,9000,3), RING:(0,75000,8)}
SOURCE = world.ROOT/'src/assets/Skeleton_Warrior.glb'
TEMP = world.CACHE/'batch_a'
CLIPS = {'Idle_Combat','Hit_A','Running_A'}
IRON, EDGE, BRASS, HIDE, COAL = 'gunmetal','silver','gilt','hide','shadow'
world.ACCENTS.update({
    IRON: ((.075,.105,.156),.79,0), HIDE: ((.205,.065,.032),.03,0),
    'wine': ((.29,.006,.018),0,0), 'ember': ((1,.048,.004),.1,4),
    'plume': ((.9,.008,.023),0,.18), 'cedar': ((.42,.145,.039),0,0),
    'pewter': ((.265,.35,.42),.68,0), 'tar': ((.041,.021,.014),0,0),
    'basalt_mist': ((1,1,1),0,0)
})


def path_for(name):
    return actors.ASSETS/('world' if name == RING else 'enemies')/(name+'.glb')


def plate(a, mat, outline, z, depth, bevel=0):
    a.prism(mat, [(x,y,z) for x,y in outline], (0,0,depth), bevel)


def crest(a, mat, y, z, w, h):
    plate(a, mat, [(0,y+h),(-w,y),(0,y-h),(w,y)], z, .032)


def headgear(name):
    a = Part('Regalia')
    if name == KING:
        a.round(IRON,0,.49,0,.49,.29,.45,12)
        a.round(IRON,0,.78,0,.45,.18,.30,12)
        for y,r in ((.48,.50),(.78,.47),(.93,.365)):
            a.round(BRASS,0,y,0,r,.034,n=12)
        for i in range(12):
            t = i*pi/6
            x,z = .41*sin(t),.41*cos(t)
            a.spike(IRON,(x,.81,z),(x*1.35,1.36 if i%3==0 else 1.16,z*1.35),.139)
            a.jewel(BRASS,(x*1.12,.79,z*1.12),.049,.122)
        for s in (-1,1):
            a.beam(IRON,(s*.365,.67,0),(s*.66,.8,-.13),.16)
            a.spike(BRASS,(s*.66,.8,-.13),(s*.74,1.19,-.22),.125)
            plate(a,IRON,[(s*x,y) for x,y in ((.24,.53),(.42,.62),(.41,.19),(.28,.04))],.26,.105,.012)
            a.beam(BRASS,(0,.432,.49),(s*.415,.595,.33),.041)
            a.beam('ember',(s*.07,.385,.425),(s*.265,.438,.364),.034)
        plate(a,IRON,[(-.32,.31),(0,.37),(.32,.31),(.21,.025),(0,-.065),(-.21,.025)],.352,.094,.016)
        for i in range(-2,3):
            a.box(COAL,i*.088,.157,.45,.036,.237-.044*abs(i),.02)
        crest(a,BRASS,.68,.471,.127,.25)
        crest(a,'ember',.68,.505,.065,.134)
    elif name == GUARD:
        a.round('pewter',0,.59,0,.451,.315,.335,12)
        a.round(IRON,0,.9,0,.34,.088,.21,12)
        a.round(IRON,0,.503,0,.628,.174,.436,16)
        a.round(EDGE,0,.483,0,.637,.035,.63,16)
        a.round(BRASS,0,.679,0,.46,.045,n=12)
        a.box(IRON,0,.393,.441,.087,.313,.078,.014)
        for s in (-1,1):
            a.box('pewter',s*.383,.354,.16,.097,.36,.31,.021)
        for i in range(12):
            t=i*pi/6
            a.jewel(BRASS,(.55*sin(t),.58,.55*cos(t)),.033,.078)
    elif name == SAPPER:
        a.round('tar',0,.57,0,.465,.26,.36,12)
        a.round(HIDE,0,.824,0,.37,.122,.20,12)
        a.round(BRASS,0,.525,0,.48,.064,n=12)
        a.box(IRON,0,.598,.45,.27,.204,.115,.024)
        crest(a,'fire',.6,.509,.089,.09)
        for s in (-1,1):
            a.box(HIDE,s*.415,.315,.018,.094,.5,.282,.035)
    else:
        a.round(HIDE,0,.56,0,.447,.091,.44,12)
        a.beam(IRON,(0,.644,.357),(0,.963,.075),.147)
        a.beam(BRASS,(0,.966,.08),(0,.9,-.25),.137)
        for i in range(10):
            t=i*.245
            y,z=.52+.39*cos(t-.57),-.38*sin(t-.57)
            a.spike('plume' if i%3 else 'crimson',(0,y,z),
                    (0,y+.408*cos(t-.31),z-.58*sin(t-.31)-.14),.154)
    a.attach('head')


def armour(name):
    a = Part('Harness')
    if name in (KING,GUARD):
        king = name == KING
        rim = BRASS if king else EDGE
        steel = IRON if king else 'pewter'
        for s in (-1,1):
            x=s*(.49 if king else .435)
            for i in range(3):
                r=(.288 if king else .215)-i*.029
                y=.007+i*.094
                a.round(rim,x,y,0,r,.026)
                a.round(steel,x,y+.026,0,r,.077,r-.025)
            if king:
                for i in range(3):
                    a.spike(IRON,(x,.268,(i-1)*.118),(x*1.55,.56-.068*abs(i-1),(i-1)*.235),.106)
            a.jewel(rim,(x,.135,.232 if king else .179),.063,.153)
        for i in range(3):
            a.round(steel,0,-.29+i*.135,0,.32+i*.022,.139,.36+i*.023,10)
            for s in (-1,1):
                a.beam(rim,(0,-.323+i*.139,.39),(s*.312,-.196+i*.139,.228),.032)
        crest(a,rim,.068,.393,.154,.196)
        crest(a,'ember' if king else 'amber',.068,.426,.082,.132)
        if king:
            # The combat chest pitches forward. Sweep the pleated train away from the legs.
            def fold(i,j):
                u,v=(i-10)/10,j/9
                return (u*(.37+.46*v),.219-1.22*v+.22*v**5*sin(i*2.75),
                        -.36-.24*v+.064*cos(i*1.55)*(1+v)+.113*u*u)
            for j in range(9):
                for i in range(20):
                    a.mesh('wine' if i not in (0,19) else 'crimson',
                           [fold(i,j),fold(i+1,j),fold(i+1,j+1),fold(i,j+1)],[(0,1,2),(0,2,3)])
                for i in (1,19):
                    a.beam(BRASS,fold(i,j),fold(i,j+1),.021)
    else:
        for s in (-1,1):
            a.beam(HIDE,(s*.29,.19,.272),(-s*.231,-.28,.307),.093,.069)
            a.round(HIDE,s*.395,.088,0,.165,.119,.114)
        crest(a,BRASS,-.065,.348,.088,.1)
        if name == SAPPER:
            for i in range(12):
                t=i*pi/6
                a.beam('cedar' if i%2 else HIDE,(.275*sin(t),-.35,-.578+.275*cos(t)),
                       (.275*sin(t),.46,-.578+.275*cos(t)),.148,.134)
            a.round('tar',0,-.36,-.578,.283,.837,n=12)
            for y in (-.33,-.195,.216,.387):
                a.round(IRON,0,y,-.578,.367,.072,n=12)
            for s in (-1,1):
                a.box(HIDE,.236*s,.06,-.829,.096,.83,.077,.01)
                a.box(BRASS,.236*s,.08,-.874,.118,.112,.036)
            crest(a,COAL,.033,-.957,.203,.195)
            crest(a,'fire',.033,-.972,.1,.124)
            a.round(BRASS,0,.465,-.578,.092,.086)
            fuse=[(0,.54,-.578),(.056,.675,-.79),(.296,.743,-.951),(.441,.667,-1.035)]
            for p,q in zip(fuse,fuse[1:]):
                a.beam('cord',p,q,.042)
            a.jewel('fire',fuse[-1],.063,.167)
    a.attach('chest')
    for side in ('l','r'):
        cuff=Part('Vambrace')
        cuff.round(HIDE if name in (SAPPER,RUNNER) else IRON,0,.018,0,.134,.221,.099)
        for y,r in ((.019,.145),(.195,.121)):
            cuff.round(BRASS if name==KING else 'pewter',0,y,0,r,.047)
        cuff.attach('lowerarm.'+side)


def shield(name):
    a = Part('Bulwark')
    if name == SAPPER:
        for i in range(-3,4):
            a.box('cedar' if i%2 else HIDE,i*.116,0,0,.114,1.294-.034*abs(i),.101,.008)
        for y in (-.54,-.31,.31,.54):
            a.box(IRON,0,y,.062,.875,.092,.063,.009)
            for x in (-.353,0,.353):
                a.jewel(EDGE,(x,y,.103),.03,.068)
        for s in (-1,1):
            a.box('pewter',s*.408,0,0,.058,1.21,.155)
            a.beam(IRON,(0,-.283,.075),(s*.382,.295,.075),.066)
    else:
        king=name==KING
        rim=BRASS if king else 'pewter'
        outline=([(0,-.66),(.457,-.241),(.533,.321),(0,.484),(-.533,.321),(-.457,-.241)]
                 if king else [(-.32,-.503),(.32,-.503),(.488,-.289),(.488,.315),
                               (.324,.51),(-.324,.51),(-.488,.315),(-.488,-.289)])
        plate(a,IRON,outline,-.071,.16,.014)
        for (x,y),(u,v) in zip(outline,outline[1:]+outline[:1]):
            a.beam(rim,(x,y,.088),(u,v,.088),.076)
            a.jewel(BRASS,(x,y,.14),.044,.085)
        for s in (-1,1):
            for t in (-1,1):
                a.beam(rim,(0,0,.086),(.434*s,.277*t,.086),.056)
                if king:
                    a.spike(EDGE,(.36*s,.216*t,.119),(.428*s,.251*t,.344),.082)
        if king:
            for i in range(-2,3):
                a.spike(BRASS,(i*.198,.404-.034*abs(i),.04),
                        (i*.252,.768 if i==0 else .61,.065),.128)
        else:
            for y in (-.368,.368):
                a.box(EDGE,0,y,.104,.881,.053,.059)
        a.ring(rim,(0,0,.139),.245,.059,'z',12)
        crest(a,rim,0,.153,.19,.276)
        a.spike('ember' if king else 'fire',(0,0,.18),(0,0,.337),.154)
    a.box(HIDE,0,0,-.134,.24,.092,.152)
    return a.attach('lowerarm.l')


def weapon(name):
    a=Part('Arsenal')
    end={KING:.79,GUARD:1.23,SAPPER:.724,RUNNER:.29}[name]
    a.round(HIDE,0,-.288,0,.049,end+.288)
    for y in (-.286,.147,end-.082):
        a.round(BRASS,0,y,0,.067,.061)
    if name==KING:
        a.round(IRON,0,.664,0,.105,.174,.235)
        a.round(IRON,0,.838,0,.235,.249,.213)
        for y in (.807,1.05):
            a.round(BRASS,0,y,0,.249,.046)
        for i in range(8):
            x,z=cos(i*pi/4),sin(i*pi/4)
            a.spike('pewter',(.194*x,.947,.194*z),(.438*x,1.008,.438*z),.11)
        a.round(BRASS,0,1.09,0,.141,.314,.003)
        a.jewel('ember',(0,-.313,0),.081,.143)
    elif name==GUARD:
        a.round(HIDE,0,-.546,0,.046,.265)
        a.round(IRON,0,-.58,0,.061,.09)
        plate(a,'pewter',[(-.162,1.361),(0,1.185),(.162,1.361),(0,1.902)],-.035,.07,.009)
        for s in (-1,1):
            a.beam(EDGE,(s*.154,1.354,0),(0,1.885,0),.043)
        a.beam(BRASS,(0,1.179,.046),(0,1.754,.046),.032)
        a.box(IRON,0,1.205,0,.504,.061,.092,.012)
    elif name==SAPPER:
        arc=[(-.565,.406),(-.414,.684),(-.208,.802),(.039,.816),(.264,.758),(.422,.66)]
        for i,((x,y),(u,v)) in enumerate(zip(arc,arc[1:])):
            h,k=[.007,.085,.127,.139,.147,.241][i:i+2]
            plate(a,IRON,[(x,y),(x,y-h),(u,v-k),(u,v)],-.067,.134)
            a.beam(EDGE,(x,y,0),(u,v,0),.042,.143)
        a.box(BRASS,0,.721,0,.175,.216,.18,.016)
        a.box(EDGE,.424,.54,0,.061,.256,.154)
    else:
        outline=[(-.12,.21),(.151,.21),(.238,.741),(-.119,.862),(-.21,.759),
                 (-.197,.63),(-.119,.593),(-.194,.578),(-.175,.434),(-.114,.398),(-.165,.371)]
        plate(a,'pewter',outline,-.034,.068)
        for p,q in zip(outline[3:],outline[4:]+outline[:1]):
            a.beam(EDGE,(*p,0),(*q,0),.035,.081)
        a.box(IRON,0,.216,0,.456,.061,.108)
        for i in range(3):
            a.box(COAL,.082,.353+i*.135,0,.062,.062,.084)
    return a


def combat_pose(doc,buf):
    pose=copy.deepcopy(doc)
    clip=next(a for a in doc['animations'] if a['name']=='Idle_Combat')
    for c in clip['channels']:
        t=c['target']
        pose['nodes'][t['node']][t['path']]=values(doc,buf,clip['samplers'][c['sampler']]['output'])[0].tolist()
    return {doc['nodes'][i]['name']:m for i,m in actors.matrices(pose).items()}


def mount(obj, bone, origin, yaw, lean):
    # Align in first combat frame, then freeze in joint space for every clip.
    rest=Matrix.Translation(origin) @ Matrix.Rotation(radians(yaw),4,'Y') @ Matrix.Rotation(radians(lean),4,'Z')
    basis=Matrix.Rotation(pi/2,4,'X')
    obj.matrix_world=basis @ bone.inverted() @ rest @ basis.inverted()


def enemy(name,path):
    reset()
    doc,buf=read_glb(SOURCE)
    nodes=doc['nodes']
    pose=combat_pose(doc,buf)
    helmet=next(n for n in nodes if n['name'].endswith('_Helmet'))
    removed=helmet.pop('mesh')
    helmet['name']='HeadMount'
    doc['meshes'].pop(removed)
    for node in nodes:
        if node.get('mesh',-1)>removed:
            node['mesh']-=1
    doc['materials'][1]['emissiveFactor']=[1,.036,.002] if name in (KING,RUNNER) else [1,.33,.012]
    headgear(name)
    armour(name)
    # Use the hand as parent and the exact authored slot as grip centre.
    for side in (('l','r') if name==RUNNER else ('r',)):
        obj=weapon(name).attach('hand.'+side)
        s=1 if side=='r' else -1
        tilt={KING:34,GUARD:17,SAPPER:24,RUNNER:42}[name]
        mount(obj,pose['hand.'+side],pose['handslot.'+side].translation,5*s,tilt*s)
    if name!=RUNNER:
        obj=shield(name)
        shield_name=obj.name
        mount(obj,pose['lowerarm.l'],(.623,.745,.314),26,0)
    tmp=TEMP/(name+'.glb')
    export_blender(tmp)
    actors.append_equipment(doc,buf,*read_glb(tmp))
    # The phase 2 linker understands hand aliases. Move the weapon to the
    # authored slot, preserving its transform relative to the parent hand.
    for side in (('l','r') if name==RUNNER else ('r',)):
        hand=next(n for n in nodes if n['name']=='hand.'+side)
        slot=next(n for n in nodes if n['name']=='handslot.'+side)
        i=next(i for i in hand['children'] if nodes[i]['name']=='Equipment_hand.'+side)
        frames=actors.matrices(doc)
        local=frames[nodes.index(slot)].inverted() @ frames[i]
        hand['children'].remove(i)
        slot.setdefault('children',[]).append(i)
        q=local.to_quaternion()
        nodes[i].update(translation=list(local.translation),rotation=[q.x,q.y,q.z,q.w])
    if name!=RUNNER:
        root=next(n for n in nodes if n['name']=='Equipment_'+shield_name)
        root['name']={KING:'BossShield',GUARD:'WarShield',SAPPER:'TowerShield'}[name]
    # Height includes crown / crest, excludes weapons and shields.
    active=actors.matrices(doc)
    head=next(i for i,n in enumerate(nodes) if n['name']=='Equipment_head')
    top=max((values(doc,buf,p['attributes']['POSITION'])@np.array(active[i])[1,:3]+active[i][1][3]).max()
            for i in nodes[head]['children'] for p in doc['meshes'][nodes[i]['mesh']]['primitives'])
    scale=float(BUDGET[name][0]/top)
    root=nodes[doc['scenes'][0]['nodes'][0]]
    root.update(name=name,scale=[scale]*3)
    write_glb(path,doc,buf)


def horizon(path):
    reset()
    # Separate escarpments with monotonic elevation to keep all faces inward.
    a=Part('Horizon')
    fields=[]
    def ridge(t):
        return 1-np.abs(np.sin(t))
    for near,count,steps in ((False,800,34),(True,512,16)):
        t=np.arange(count)[:,None]*2*pi/count
        f=np.linspace(0,1,steps+1)[None,:]
        phase=2.7*near
        crest=(.5*ridge(6*t+1.3*np.sin(5*t)+phase)+.28*ridge(17*t+.7+phase)
               +.14*ridge(43*t+.3)+.08*ridge(109*t))
        peaks=(11 if near else 38)+(28 if near else 44)*(crest-crest.min())/np.ptp(crest)
        floor=7 if near else 33
        y=-16+(floor+16)*f+(peaks-floor)*f**3
        # Warp the gullies downhill, branching into successively finer scree fans.
        u=t+.052*np.sin(9*t+5*f+phase)+.019*np.sin(18*t-8*f)+.008*np.sin(49*t+12*f)
        spurs=(13*ridge(14*u+2*f)+6*ridge(34*u-4*f)+3.4*ridge(73*u+7*f)
               +1.9*ridge(149*u-12*f))
        apron=np.exp(-((f-.42)/.22)**2)
        erosion=(spurs-9+apron*7*ridge(10*t+3*f)+1.5*np.sin(y*.59+9*u))
        r=(118.1+49*f**.81 if near else 144+83*f**.83)
        r=r-erosion*np.sin(pi*f)*(.57 if near else 1)
        r+=f*(5*np.sin(7*t)+2*np.cos(33*t))
        verts=np.stack((r*np.sin(t),y,-r*np.cos(t)),axis=-1).reshape(-1,3)
        faces=[]
        for i in range(count):
            for j in range(steps):
                k=i*(steps+1)+j
                q=(k+steps+1)%len(verts)
                faces.extend([(k,q,q+1),(k,q+1,k+1)])
        a.mesh('basalt_mist',verts.tolist(),faces)
        fields.append((near,u,t,f,y,spurs,apron))
    a.finish()
    geo=next(iter(a.collection.objects)).data
    geo.polygons.foreach_set('use_smooth',np.ones(len(geo.polygons),dtype=bool))
    geo.set_sharp_from_angle(angle=radians(56))
    geo.update()
    normals=np.empty(len(geo.vertices)*3,dtype='f')
    geo.vertices.foreach_get('normal',normals)
    colors=[]
    offset=0
    for near,u,t,f,y,spurs,apron in fields:
        slope=normals.reshape(-1,3)[offset:offset+y.size,2].reshape(y.shape)
        offset+=y.size
        strata=np.sin(.93*y+6*np.sin(14*t)+spurs)
        snow=np.clip((y-56+23*(slope-.45)+4*strata+5*np.sin(8*t))/8,0,1)
        scree=np.clip((y-12)/42+.36*slope+.13*strata,0,1)
        rock=np.array([.056,.094,.16])+scree[...,None]*[.125,.147,.18]
        rock*=((.89+.19*strata+.21*np.cos(59*u+5*f))*(1-.23*apron))[...,None]
        if not near:
            rock+=[.033,.056,.095]
        rock+=snow[...,None]*([.79,.87,.96]-rock)
        colors.append(rock.reshape(-1,3))
    colors=np.concatenate(colors)
    attr=geo.color_attributes.new(name='Altitude',type='BYTE_COLOR',domain='POINT')
    geo.color_attributes.active_color=attr
    for item,rgb in zip(attr.data,colors.reshape(-1,3)):
        item.color=(*rgb,1)
    export_blender(path)
    doc,buf=read_glb(path)
    doc['materials'][0]={'name':'BasaltMist','doubleSided':False,
                         'pbrMetallicRoughness':{'metallicFactor':0,'roughnessFactor':1}}
    write_glb(path,doc,buf)


def validate(name,path):
    doc,buf=read_glb(path)
    assert doc['asset']['version']=='2.0'
    assert not any(k in json.dumps(doc).lower() for k in ('meshopt','draco','webp'))
    assert len(doc['buffers'])==1 and 'uri' not in doc['buffers'][0]
    for img in doc.get('images',[]):
        off=doc['bufferViews'][img['bufferView']].get('byteOffset',0)
        assert img['mimeType']=='image/png' and buf[off:off+8]==b'\x89PNG\r\n\x1a\n'
    nodes=doc['nodes']
    active=actors.matrices(doc)
    tris=0
    for i in active:
        if 'mesh' not in nodes[i]:
            continue
        for p in doc['meshes'][nodes[i]['mesh']]['primitives']:
            v=values(doc,buf,p['attributes']['POSITION'])
            ind=values(doc,buf,p['indices']).reshape(-1)
            assert p.get('mode',4)==4 and len(ind)%3==0 and ind.max()<len(v) and np.isfinite(v).all()
            tris+=len(ind)//3
            if name==RING:
                assert 'COLOR_0' in p['attributes'] and 'NORMAL' in p['attributes']
                radius=np.linalg.norm(v[:,[0,2]],axis=1)
                assert radius.min()>=118 and radius.max()<=235
                assert np.isclose(v[:,1].min(),-16) and np.isclose(v[:,1].max(),82)
                x,y,z=v[ind.reshape(-1,3)].transpose(1,0,2)
                normal=np.cross(y-x,z-x)
                assert np.all((normal[:,[0,2]]*x[:,[0,2]]).sum(1)<0)
                # Confirm every direction intersects a skirt edge, including the wrap.
                base=v[np.isclose(v[:,1],-16)]
                angles=np.sort(np.arctan2(base[:,0],base[:,2]))
                assert np.diff(np.r_[angles,angles[0]+2*pi]).max()<.032
    height,cap,mb=BUDGET[name]
    size=path.stat().st_size
    assert 0<tris<=cap and size<=mb*1000000,(name,tris,size)
    if name==RING:
        assert tris>=55000 and len(doc['materials'])==1 and not doc.get('images')
        assert all('col' not in n['name'].lower() for n in nodes)
    else:
        src,raw=read_glb(SOURCE)
        assert buf[:len(raw)]==raw
        for k in ('images','textures','skins','animations'):
            assert doc[k]==src[k]
        for k in ('accessors','bufferViews'):
            assert doc[k][:len(src[k])]==src[k]
        joints=doc['skins'][0]['joints']
        assert len(joints)==41 and {a['name'] for a in doc['animations']}==CLIPS
        for i,n in enumerate(src['nodes']):
            if i in joints:
                for key in ('name','translation','rotation','scale','matrix'):
                    assert nodes[i].get(key)==n.get(key)
                assert [j for j in nodes[i].get('children',[]) if j<len(src['nodes'])]==n.get('children',[])
            if 'skin' in n:
                assert i in active and nodes[i]['skin']==n['skin']
                assert doc['meshes'][nodes[i]['mesh']]==src['meshes'][n['mesh']]
        shields=[i for i,n in enumerate(nodes) if n['name']=='BossShield']
        assert len(shields)==int(name==KING)
        if name==KING:
            arm=next(n for n in nodes if n['name']=='lowerarm.l')
            assert shields[0] in arm['children'] and nodes[shields[0]]['children']
        assert np.isclose(actors.bounds(doc,buf)[1][1],height,atol=.001)
    print('PASS',name,tris,'triangles',size,'bytes',flush=True)


def studio():
    reset()
    scene=bpy.context.scene
    world.cycles(scene)
    prefs=bpy.context.preferences.addons['cycles'].preferences
    if scene.cycles.device!='GPU' or prefs.compute_device_type!='OPTIX':
        raise RuntimeError('QA requires Cycles OptiX')
    devices=prefs.get_devices_for_type('OPTIX')
    for d in devices:
        d.use=d.type=='OPTIX' and '4060' in d.name
    if not any(d.use for d in devices):
        raise RuntimeError('RTX 4060 unavailable for OptiX')
    print('QA OptiX', [d.name for d in devices if d.use],flush=True)
    scene.render.resolution_x,scene.render.resolution_y=1600,900
    scene.render.resolution_percentage=100
    scene.render.image_settings.file_format='PNG'
    scene.render.image_settings.color_mode='RGB'
    scene.cycles.samples=32
    scene.cycles.use_denoising=True
    scene.cycles.max_bounces=4
    scene.view_settings.view_transform='AgX'
    scene.view_settings.look='AgX - Medium High Contrast'
    bpy.ops.object.camera_add(location=(0,-20,0),rotation=(pi/2,0,0))
    scene.camera=bpy.context.object
    scene.camera.data.clip_end=450
    return scene


def render(scene,title):
    scene.render.filepath=str(world.RENDERS/(title+'.png'))
    bpy.ops.render.render(write_still=True)


def exhibit(name,x,z,back):
    old=set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(path_for(name)))
    items=set(bpy.data.objects)-old
    root=bpy.data.objects.new('Display',None)
    bpy.context.scene.collection.objects.link(root)
    meshes=[]
    for o in items:
        if not o.parent:
            o.parent=root
        if o.name.startswith('Icosphere'):
            o.hide_render=True
        elif o.type=='MESH':
            meshes.append(o)
    rig=next(o for o in items if o.type=='ARMATURE')
    assert len(rig.data.bones)==41
    anim=rig.animation_data
    tracks={t.name:t.strips[0] for t in anim.nla_tracks}
    assert set(tracks)==CLIPS
    mounts=[o for o in items if o.parent==rig and o.parent_type=='BONE']
    assert mounts
    for title in (['Idle_Combat'] if back else ['Running_A','Hit_A','Idle_Combat']):
        strip=tracks[title]
        anim.action=strip.action
        anim.action_slot=strip.action_slot
        positions=[]
        for j,f in enumerate(np.linspace(strip.action_frame_start,strip.action_frame_end,5)):
            bpy.context.scene.frame_set(round(f))
            bones=rig.pose.bones
            positions.append(tuple(bones['hand.r'].matrix.translation))
            transforms=np.array([(rig.matrix_world@bones[o.parent_bone].matrix).inverted()@o.matrix_world for o in mounts])
            if not j:
                initial=transforms
            assert np.allclose(initial,transforms,atol=1e-5)
        assert np.ptp(positions,axis=0).max()>.0001,(name,title)
    bpy.context.scene.frame_set(round(strip.action_frame_start))
    for side in ('l','r'):
        assert bones['hand.'+side].matrix.translation.z < bones['upperarm.'+side].matrix.translation.z
    root.rotation_euler=(Matrix.Rotation(radians(9),3,'X')@
                         Matrix.Rotation(radians(157 if back else -18),3,'Z')).to_euler()
    lo,hi=actors.measured(meshes)
    feet,_=actors.measured([o for o in meshes if '_Leg' in o.name])
    root.location=(x-(lo[0]+hi[0])/2,0,z-feet[2])
    lo,hi=actors.measured(meshes)
    assert lo[0]>x-1.49 and hi[0]<x+1.49 and hi[2]<z+2.80 and lo[2]>z-.24,(name,lo,hi)
    print('POSE',name,back,lo,hi,flush=True)


def enemies_sheet():
    scene=studio()
    scene.world=bpy.data.worlds.new('Twilight')
    scene.world.color=(.095,.11,.17)
    scene.camera.data.type='ORTHO'
    scene.camera.data.ortho_scale=12
    text=actors.studio_material('Parchment',(.97,.76,.47),0,.96)
    base=actors.studio_material('Slate',(.041,.058,.088),.36)
    trim=actors.studio_material('Band',(.39,.222,.09),.69)
    for col,name in enumerate((KING,GUARD,SAPPER,RUNNER)):
        x=3*(col-1.5)
        for back in (False,True):
            mid=(-1 if back else 1)*1.6875
            z=mid-1.052
            actors.background(x,mid,2.985,3.359,(.245,.104,.077) if not col else (.103,.167,.229))
            exhibit(name,x,z,back)
            for h,r,d,mat in [(-.009,.824,.084,base),(-.053,.812,.022,trim)]:
                bpy.ops.mesh.primitive_cylinder_add(vertices=48,radius=r,depth=d,
                    location=(x,0,z+h+.052),rotation=(radians(9),0,0))
                bpy.context.object.data.materials.append(mat)
            actors.caption(name[6:]+'   /   %.2f M'%BUDGET[name][0],x,mid-1.45,text)
    for p,color,w in [((-4,-5,6),(1,.79,.58),1500),((5,-4,2),(.55,.76,1),980),
                      ((2,3,5),(.53,.75,1),2300),((-5,2,0),(1,.42,.2),810)]:
        bpy.ops.object.light_add(type='AREA',location=p)
        lamp=bpy.context.object
        lamp.rotation_euler=(-Vector(p)).to_track_quat('-Z','Y').to_euler()
        lamp.data.energy,lamp.data.color,lamp.data.size=w,color,5
    render(scene,'enemies_sheet')


def panorama():
    scene=studio()
    world.sky(scene,False)
    ramp=scene.world.node_tree.nodes.get('Background').inputs[0].links[0].from_node.color_ramp
    ramp.elements[0].color=(.57,.67,.92,1)
    ramp.elements[1].position=.55
    ramp.elements[1].color=(.12,.34,.69,1)
    ramp.elements.new(.27).color=(1.57,1.25,1.016,1)
    for name in ('citadel_fortress','siege_valley',RING):
        bpy.ops.import_scene.gltf(filepath=str(actors.ASSETS/'world'/(name+'.glb')))
    for obj in scene.objects:
        if '-col' in obj.name.lower():
            obj.hide_render=True
    bpy.ops.object.light_add(type='SUN')
    sun=bpy.context.object
    sun.data.angle=radians(6)
    sun.data.energy=4.3
    sun.data.color=(1,.808,.642)
    sun.rotation_euler=xyz((-.78,-.59,.53)).to_track_quat('-Z','Y').to_euler()
    cam=scene.camera
    cam.location=xyz((9,6.6,-37))
    cam.rotation_euler=(xyz((0,10.15,9))-cam.location).to_track_quat('-Z','Y').to_euler()
    cam.data.lens=26
    render(scene,'horizon_panorama')


def main():
    parser=argparse.ArgumentParser()
    jobs=['enemies','horizon','qa']
    parser.add_argument('--only',nargs='+',choices=jobs+['panorama'],default=jobs)
    selected=parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []).only
    TEMP.mkdir(parents=True,exist_ok=True)
    for name in BUDGET:
        path=path_for(name)
        job='horizon' if name==RING else 'enemies'
        if job in selected or ('qa' in selected and not path.exists()):
            path.parent.mkdir(parents=True,exist_ok=True)
            if name==RING:
                horizon(path)
            else:
                enemy(name,path)
        if job in selected or 'qa' in selected:
            validate(name,path)
    if 'qa' in selected:
        world.RENDERS.mkdir(parents=True,exist_ok=True)
        enemies_sheet()
    if set(selected) & {'qa','panorama'}:
        panorama()


if __name__ == "__main__":
    main()
