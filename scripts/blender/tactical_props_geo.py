"""High precision tactical props. Run with Blender 5.3.1 -b --python-exit-code 1 -P this_file.
Geometry, pivot translations and the bake scene use glTF coordinates (Y up).
Run with ordinary Python + NumPy to check geometry and atlas packing alone.
"""
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from math import cos, sin, pi, radians, sqrt, exp
from pathlib import Path
import os
import struct
import sys
import time
import zlib
import numpy as np

START = time.monotonic()
TAU = 2*pi
ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT/'godot/assets/props'
TEMP = ROOT/'.cache/batch_b/precision'
QA = ROOT/'docs/renders/godot'
STANDARD = (.775,.78,1.03)
BRICKS = {
    'masonry_brick': (STANDARD,3000,4500),
    'brick_keystone': (STANDARD,3500,5000),
    'brick_overhang': ((.775,.78,1.45),4000,5500),
    'brick_charge': (STANDARD,3500,5000),
    'brick_heavy': (STANDARD,3000,4500),
    'brick_ice_rune': (STANDARD,3500,5000),
}
PROPS = {
    'castle_bed_sanctum': ((2.2,2.4,1.5),20000,30000),
    'castle_ballista_turret': ((1.9,1.5,2.1),26000,38000),
    'castle_oil_cauldron': ((1.6,1.55,1.4),20000,30000),
    'easter_lore_shrine': ((1.8,2.7,1.6),26000,38000),
    'wraith_summon_brazier': ((1.1,1.65,1.1),18000,28000),
}
SPECS = {**BRICKS, **PROPS}
# Absolute rest origins, in parent-first order.
JOINTS = {
    'castle_ballista_turret': [('YawPivot', (0,.38,0)), ('PitchPivot', (0,1.04,0)),
                                ('BoltNode', (0,1.228,0))],
    'castle_oil_cauldron': [('CauldronPivot', (0,1.06,0))],
}
S, D, L, I, E, G = 'ashlar', 'basalt', 'ivory', 'forged', 'steel', 'brass'
W, H, K, C, F = 'walnut', 'hide', 'coal', 'sigil', 'ember'
# sRGB, roughness, metal fraction. Emissive strengths are independent of albedo.
SWATCH = {
    S: ('a6927f', .81, 0), L: ('d2bc96', .71, 0), D: ('484657', .84, 0),
    I: ('505164', .36, .83), E: ('94a0ad', .32, .81), G: ('d69a47', .31, .74),
    W: ('995032', .64, 0), H: ('5c2e24', .59, 0), K: ('180f19', .87, 0),
    C: ('29edff', .18, .18), F: ('ff5814', .29, .03),
    'rust': ('b44c27', .56, .45), 'sand': ('b48359', .78, 0),
    'cordage': ('daa766', .89, 0), 'ice': ('a3d5f0', .29, .12),
    'blue': ('2770a6', .23, .25), 'floe': ('69c0f1', .21, .22),
    'wine': ('ae142d', .93, 0), 'velvet': ('641730', .95, 0),
    'linen': ('e8cca3', .95, 0), 'amberglass': ('ffb429', .23, .09),
    'amethyst': ('9b5fff', .22, .04), 'jade': ('0ca6a3', .26, .24),
    'pitchglow': ('c43209', .28, .04), 'pearl': ('c3ffff', .19, .08), 'patina': ('46716f', .55, .48),
}
GLOW = {'pitchglow':(1,.098,.001,1.34), C:(.01,.88,1,2.4), F:(1,.088,.004,3.4), 'amberglass':(1,.36,.023,3),
        'amethyst':(.36,.038,1,3), 'jade':(.003,.49,.39,1.15), 'pearl':(.4,1,1,3)}

SWATCH.update({'oak':('c18449',.63,0),'bronze':('97512a',.44,.72),
               'pewter':('717888',.44,.69),'glass':('ffce72',.16,0),
               'frost':('d0eefb',.42,.04),'slate':('68657a',.82,0)})
X,Y,Z = np.eye(3)
BOTH = (-1,1)


def unit(v):
    return v/np.maximum(np.linalg.norm(v,axis=-1,keepdims=True),1.e-12)


def angles(n):
    return np.arange(n)*TAU/n


def length_axis(v):
    return np.r_[0,np.maximum(v,1.e-5).cumsum()]


class Assembly:
    """Keep the parametric charts, rigid body and material identity through triangulation."""
    def __init__(self,name):
        self.name = name
        self.joint = 'Body'
        self.points, self.parts, self.charts = [], [], []
        self.count = 0

    def part(self,m,p):
        self.points.append(np.asarray(p).reshape(-1,3))
        self.parts.append((self.joint,m))
        start = self.count
        self.count += len(self.points[-1])
        return np.arange(start,self.count).reshape(np.shape(p)[:-1])

    def chart(self,indices,uv):
        self.charts.append((len(self.parts)-1,indices.reshape(-1,3),uv.reshape(-1,3,2)))

    def grid(self,idx,u,v):
        corners = np.stack([idx[:-1,:-1],idx[:-1,1:],idx[1:,1:],idx[1:,:-1]],-1)
        local = np.arange(idx.size).reshape(idx.shape)
        tex = np.stack([local[:-1,:-1],local[:-1,1:],local[1:,1:],local[1:,:-1]],-1)
        order = [0,1,2,0,2,3]
        self.chart(corners[...,order],np.stack(np.meshgrid(u,v),-1).reshape(-1,2)[tex[...,order]])

    def loft(self,m,p,caps=True,closed=False):
        """Counterclockwise cross sections viewed from the advancing end."""
        p = np.asarray(p)
        idx = self.part(m,p)
        if closed:
            p,idx = np.concatenate([p,p[:1]]),np.vstack([idx,idx[:1]])
        du = np.linalg.norm(np.roll(p,-1,axis=1)-p,axis=2).mean(0)
        dv = np.linalg.norm(np.diff(p,axis=0),axis=2).mean(1)
        self.grid(np.c_[idx,idx[:,0]],length_axis(du),length_axis(dv))
        if caps and not closed:
            for j in (0,-1):
                ring = p[j]-p[j].mean(0)
                u = unit(ring[0])
                v = unit(np.cross(np.cross(u,ring[1]),u))
                uv = np.column_stack([ring@u,ring@v])
                n = len(ring)
                tri = np.array([(0,i,i+1) for i in range(1,n-1)])
                if j==0:
                    tri = tri[:,::-1]
                self.chart(idx[j,tri],uv[tri])

    def box(self,m,x,y,z,w,h,d,b=0,axes=(X,Y,Z)):
        u,v,t = axes
        b = min(b,min(w,h,d)*.24)
        rings = []
        for dz,f in ([(-d/2,.08),(-d/2+b,1),(d/2-b,1),(d/2,.08)] if b else [(-d/2,1),(d/2,1)]):
            a,c = w/2-(1-f)*b,h/2-(1-f)*b
            q = f*b
            xy = [(-a+q,-c),(a-q,-c),(a,-c+q),(a,c-q),(a-q,c),(-a+q,c),(-a,c-q),(-a,-c+q)]
            rings.append([(x,y,z)+u*i+v*j+t*dz for i,j in (xy if b else xy[::2])])
        self.loft(m,rings)

    def beam(self,m,p,q,w,d=None,b=0,axis=Z):
        p,q = np.array(p),np.array(q)
        t = unit(q-p)
        u = unit(np.cross(axis if abs(axis@t)<.98 else X,t))
        self.box(m,*((p+q)/2),w,d or w,np.linalg.norm(q-p),b,(u,np.cross(t,u),t))


def tube(a,m,path,r,n=8,closed=False):
    p = np.asarray(path)
    tangent = np.roll(p,-1,0)-np.roll(p,1,0)
    if not closed:
        tangent[0],tangent[-1] = p[1]-p[0],p[-1]-p[-2]
    t = unit(tangent)
    ref = np.eye(3)[np.argmin(abs(t).max(0))]
    u = unit(np.cross(t,ref))
    v = np.cross(t,u)
    c = angles(n)
    a.loft(m,p[:,None,:]+np.asarray(r).reshape(-1,1,1)*(
        u[:,None,:]*np.cos(c)[None,:,None]+v[:,None,:]*np.sin(c)[None,:,None]),closed=closed)


def loop(a,m,p,u,v,r,n=24,sides=7):
    t = angles(n)[:,None]
    tube(a,m,p+np.cos(t)*u+np.sin(t)*v,r,sides,True)


def lathe(a,m,p,profile,n=24,stretch=1,axis=Y,flute=0):
    h,r = np.array(profile).T
    t = angles(n)
    u = unit(np.cross(axis,Y)) if abs(axis@Y)<.95 else X
    v = np.cross(axis,u)
    rr = r[:,None]*(1+flute*np.cos(t*(n//3)))
    a.loft(m,p+h[:,None,None]*axis+rr[:,:,None]*(
        np.cos(t)[:,None]*u+np.sin(t)[:,None]*stretch*v))


def stud(a,m,p,r,axis=Z,n=8):
    lathe(a,m,p,[(0,r),(.38*r,r),(.7*r,r*.68)],n,axis=axis)


def stone(a,m,center,size,n,b,seed=8):
    """Weld six gridded faces over a rounded block. Carve spalls out of the arrises."""
    half = np.array(size)/2
    cube = np.indices((n+1,)*3).reshape(3,-1).T
    boundary = ((cube==0)|(cube==n)).any(1)
    t = np.linspace(-1,1,n+1)
    q = (t+.21*np.sin(pi*t))[cube[boundary]]
    p = half*q
    core = np.clip(p,b-half,half-b)
    normal = unit(p-core)
    rng = np.random.default_rng(seed)
    erosion = rng.uniform(-.05,.09,len(p))*b
    for i in range(n*3):
        k = rng.integers(3)
        hit = half*rng.choice(BOTH,3)
        hit[k] *= rng.uniform(-1,1)
        radius = b*rng.uniform(.8,2)
        erosion += b*rng.uniform(.24,.86)*np.maximum(0,1-np.linalg.norm(p-hit,axis=1)/radius)
    grid = np.zeros((n+1,)*3,dtype=int)
    grid.reshape(-1)[boundary] = a.part(m,center+core+normal*(b-erosion[:,None]))
    for k in range(3):
        for side in BOTH:
            idx = grid.transpose(k,(k+2)%3,(k+1)%3)[0 if side<0 else -1,::side,:]
            a.grid(idx,t*half[(k+1)%3],t*half[(k+2)%3])


def crystal(a,m,p,tip,r,n=6):
    t = unit(np.subtract(tip,p))
    u = unit(np.cross(t,Z))
    v = np.cross(t,u)
    rings = []
    for h,w in [(0,.61),(.27,1),(.69,.76),(1,.018)]:
        theta = angles(n)+h*.43
        rings.append(p+np.subtract(tip,p)*h+r*w*(np.cos(theta)[:,None]*u+np.sin(theta)[:,None]*v))
    a.loft(m,rings)


def braid(a,p,q,r,turns,count,sag=0):
    t = unit(np.subtract(q,p))
    u = unit(np.cross(t,Z if abs(t@Z)<.9 else X))
    v = np.cross(t,u)
    h = np.linspace(0,1,count)[:,None]
    for j,m in enumerate(['cordage','oak','cordage']):
        phase = TAU*(turns*h+j/3)
        tube(a,m,p+h*np.subtract(q,p)+sag*np.sin(h*TAU)*Y+
             r*(u*np.cos(phase)+v*np.sin(phase)),r*.93,6)


def channel(a,m,path,w,side=1,rim=I):
    """A luminous floor between two raised, dark-cut channel walls."""
    for p,q in zip(path,path[1:]):
        u = unit(np.cross(Z,np.subtract(q,p)))
        a.beam(m,p,q,w,.008)
        for s in BOTH:
            d = s*w*.65*u+Z*.007*side
            a.beam(rim,p+d,q+d,.35*w,.03)


def masonry_brick(a):
    stone(a,S,(0,0,0),STANDARD,16,.065)


def brick_keystone(a):
    stone(a,S,(0,-.01,0),(.756,.68,.868),9,.05)
    for s in BOTH:
        a.box('sand',0,s*.319,0,.775,.119,.978,.024)
        a.box(G,s*.148,.361,0,.054,.058,.986,.01)
        a.box(G,s*.098,-.355,0,.044,.068,.984,.01)
        for f in BOTH:
            for y,h,x,w in [(-.157,.222,.219,.191),(.158,.234,.253,.2),(-.002,.105,.189,.074)]:
                a.box(L,s*x,y,f*.453,w,h,.095,.015)
            a.box(K,s*.281,0,f*.441,.109,.083,.021)
            for y in (-.218,.213):
                stud(a,G,(s*.256,y,f*.498),.023,f*Z)
    for f in BOTH:
        for m,z,w,h in [(G,.434,.175,.374),('bronze',.466,.147,.35),(I,.476,.118,.338)]:
            a.loft(m,[[(s*w*(1+.21*v),v*h,(z+d)*f) for s,v in [(-1,-1),(1,-1),(1,1),(-1,1)][::f]]
                      for d in (0,.025)])
        for s in BOTH:
            for y in (-.275,.29):
                stud(a,G,(s*.111*(1+y*.56),y,f*.489),.024,f*Z)
            channel(a,C,[(x*s,y,.502*f) for x,y in [(0,.157),(.09,.016),(0,-.121)]],.021,f,'bronze')
            a.beam(G,(s*.127,-.342,f*.468),(s*.187,.342,f*.468),.022,.086,.004)
        for y,v in [(.155,.326),(-.121,-.293)]:
            channel(a,C,[(0,y,.502*f),(0,v,.502*f)],.022,f)
        crystal(a,'pearl',(0,-.039,.506*f),(0,.081,.506*f),.022,4)
    a.box(I,0,.374,0,.238,.028,.97,.005)
    a.box(C,0,.389,0,.027,.002,.956)


def brick_overhang(a):
    stone(a,S,(0,-.056,.205),(.742,.659,1.02),8,.05)
    stone(a,'sand',(0,.208,0),(.775,.242,1.45),8,.035)
    for s in BOTH:
        x = .193*s
        for j,(y,z,w) in enumerate([(-.279,-.309,.183),(-.153,-.392,.226),(-.028,-.49,.267)]):
            a.box(L if j!=1 else S,x,y,z,w,.136,.335,.02)
            a.box('sand',x,y+.042,z-.011,w+.041,.041,.349,.009)
        for f in BOTH:
            tube(a,L,[(x+f*.078,-.325+.42*t,-.426-.056*t-.176*t**4) for t in np.linspace(0,1,10)],.025,7)
        a.box(I,x,.333,-.342,.302,.032,.419,.008)
        a.box(K,x,.35,-.342,.264,.006,.345)
        loop(a,E,(x,.37,-.342),.105*X,.134*Z,.022,20,7)
        a.box(I,x,.361,-.193,.101,.065,.078,.011)
        a.box(I,x,.347,.252,.119,.045,.875,.01)
        a.box(I,x,.136,.714,.119,.413,.022,.005)
        for z in (-.105,.213,.529):
            stud(a,E,(x,.366,z),.027,Y)
        a.box(I,x,.207,-.715,.262,.191,.04,.008)
        loop(a,'pewter',(x,.197,-.752),.091*X,.064*Y,.023,16,7)
        a.box(E,x,.27,-.746,.078,.045,.059,.007)
        stud(a,G,(x,.204,.72),.028)
    a.box(L,0,.355,.64,.69,.072,.154,.012)


def brick_charge(a):
    stone(a,'sand',(0,0,0),(.775,.705,.844),8,.043)
    for s in BOTH:
        x = s*.256
        a.box(I,x,0,0,.117,.78,.968,.02)
        for v in BOTH:
            a.box('rust',x,v*.383,0,.069,.014,.919,.003)
            stud(a,E,(x,.377,v*.315),.029,Y,6)
            for f in BOTH:
                stud(a,'pewter',(x,v*.279,f*.479),.045,f*Z,6)
        a.box(K,0,.355,s*.177,.332,.026,.194,.006)
        for i in (-1,0,1):
            a.box(F,i*.095,.364,s*.177,.042,.012,.132)
        a.box(K,0,-.034,s*.433,.412,.429,.044,.008)
        for v in BOTH:
            a.box('rust',v*.171,-.034,s*.475,.046,.44,.08,.01)
            a.box(I,0,-.034+v*.217,s*.473,.396,.052,.084,.01)
        for i in range(4):
            y = -.175+i*.095
            a.box(F,0,y,s*.456,.298,.052,.009)
            t = .45*s
            a.box(I,0,y+.036,s*.48,.308,.037,.061,.006,(X,Y*cos(t)+Z*sin(t),Z*cos(t)-Y*sin(t)))
    a.box(K,0,.272,.433,.391,.134,.037)
    a.box(I,0,.342,.471,.408,.02,.082,.004)
    braid(a,(-.158,.256,.483),(.153,.277,.483),.012,4,29,.029)
    for s in BOTH:
        stud(a,G if s>0 else F,(s*.159,.266,.448),.041)


def brick_heavy(a):
    stone(a,D,(0,0,0),(.768,.772,.93),11,.05)
    for s in BOTH:
        for v in BOTH:
            a.box(I,s*.282,v*.344,0,.209,.098,1.007,.018)
            a.box('pewter',s*.352,v*.291,0,.072,.178,1.014,.012)
            for f in BOTH:
                z = f*.489
                a.beam(E,(s*.192,v*.346,z),(s*.347,v*.192,z),.088,.043,.009)
                stud(a,G,(s*.302,v*.294,f*.506),.028,f*Z)
                stud(a,E,(s*.222,v*.345,f*.499),.022,f*Z)
            stud(a,E,(s*.274,.386,v*.327),.03,Y)
    for f in BOTH:
        a.box(I,0,0,f*.464,.722,.126,.044,.008)
        outline = [(0,-.222),(.124,-.113),(.167,.111),(0,.187),(-.167,.111),(-.124,-.113)]
        for m,w,z in [(E,1,.47),(I,.86,.487),('pewter',.68,.502)]:
            a.loft(m,[[(x*w*r,y*w*r,(z+d)*f) for x,y in outline[::f]]
                      for r,d in [(1,0),(1,.012),(.93,.02)]])
        a.beam(G,(0,-.116,.521*f),(0,.091,.521*f),.028,.017,.004)
        for s in BOTH:
            stud(a,E,(s*.247,0,f*.483),.031,f*Z)
            a.beam(G,(0,.039,.521*f),(s*.068,.079,.521*f),.024,.017)
    a.box(I,0,.38,0,.221,.042,.954,.011)
    a.box('pewter',0,.402,0,.083,.014,.872,.003)


def brick_ice_rune(a):
    stone(a,'ice',(0,-.037,0),(.775,.607,.914),11,.058)
    stone(a,'floe',(0,-.322,0),(.744,.136,1.03),6,.026)
    a.box('frost',0,.243,0,.724,.068,.971,.013)
    for f in BOTH:
        for m,z,w,h in [('frost',.443,.251,.3),('blue',.468,.209,.263)]:
            a.loft(m,[[(x*w*r,y*h*r,f*(z+d)) for x,y in [(0,-1),(1,0),(0,1),(-1,0)][::f]]
                      for d,r in [(0,1),(.016,1),(.027,.91)]])
        for s in BOTH:
            channel(a,C,[(x*s,y,.496*f) for x,y in [(0,-.205),(.138,.014),(0,.212)]],.021,f,'blue')
            channel(a,'pearl',[(0,.014,.496*f),(.095*s,.123,.496*f)],.016,f,'blue')
            for i in range(4):
                x = s*(.21+.041*i)
                crystal(a,['frost','floe','blue','ice'][i],(x,-.266,.457*f),
                        (x+s*(i-2)*.027,.04-.033*i+.057*sin(i*5),.481*f),.047)
        channel(a,'pearl',[(0,-.223,.499*f),(0,.238,.499*f)],.025,f,'blue')
        for s in BOTH:
            for i in range(4):
                x,z = s*(.172+.036*i),f*(.241+.061*cos(i*2))
                crystal(a,['ice','floe','frost','blue'][i],(x,.256,z),
                        (x+.043*s,.342+.061*sin(i*1.43),z+f*.04),.059)
        for s in BOTH:
            a.beam('blue',(0,.274,.44*f),(.08*s,.274,0),.044,.026,axis=Y)
    a.box(C,0,.28,0,.026,.011,.87)


def ribbon(a,m,path,width,depth,axis=Z):
    """Rectangular profile following a planar curve, with bevelled arrises."""
    path = np.array(path)
    u = unit(np.cross(axis,np.gradient(path,axis=0)))
    a.loft(m,[p+np.array([x*w*u[i]+y*axis*depth for x,y in
             [(-.4,-.5),(.4,-.5),(.5,-.4),(.5,.4),(.4,.5),(-.4,.5),(-.5,.4),(-.5,-.4)]])
             for i,(p,w) in enumerate(zip(path,np.broadcast_to(width,len(path))))])


def helm(a,p,k,m):
    def pt(x,y,z):
        return p+k*np.array([x,y,z])
    def shell(mat,profile,flute=0):
        lathe(a,mat,p,np.array(profile)*k,30,1.12,flute=flute)
    shell(m,[(0,.127),(.043,.143),(.126,.154),(.165,.153),(.194,.147),
             (.228,.158),(.27,.143),(.314,.098),(.337,.038)],.029)
    shell(G,[(.01,.134),(.023,.15),(.037,.149)])
    shell(K,[(.159,.158),(.213,.164)])
    for s in BOTH:
        # Peaked bevor, paired oculars and individually punched breathing slots.
        for mat,y,w in [(m,.115,.094),(G,.213,.016),(m,.233,.026),(G,.068,.009)]:
            a.beam(mat,pt(0,y,.223-y*.074),pt(s*.144,y+.016,.083),w*k,.028*k,.004*k,axis=Y)
        for i in range(5):
            x = .027+i*.022
            a.beam(K,pt(s*x,.087,.222-.94*x),pt(s*x,.135,.222-.94*x),.011*k,.018*k)
        stud(a,G,pt(.154*s,.188,0),.034*k,s*X,12)
        for i in range(1,5):
            t = s*i*.534
            tube(a,m,[pt(r*sin(t),y,r*1.12*cos(t)) for y,r in
                      [(.23,.159),(.271,.147),(.316,.103),(.34,.04)]],.007*k)
    ribbon(a,G,[pt(0,y,z) for y,z in [(.048,.213),(.154,.225),(.233,.209),(.303,.143),
              (.35,.047),(.346,-.073),(.287,-.153),(.173,-.177)]],.021*k,.021*k,X)


def fabric(a,m,p,subdivide=True):
    if subdivide:
        # Uniform cubic B-spline refinement of the cloth control net.
        for axis in [0,1]:
            p = p.swapaxes(0,axis)
            padded = np.concatenate([2*p[:1]-p[1:2],p,2*p[-1:]-p[-2:-1]])
            out = np.empty((len(p)*2-1,*p.shape[1:]))
            out[::2] = (padded[:-2]+6*p+padded[2:])/8
            out[1::2] = (p[1:]+p[:-1])/2
            p = out.swapaxes(0,axis)
    idx = a.part(m,p)
    a.grid(idx,length_axis(np.linalg.norm(np.diff(p,axis=1),axis=2).mean(0)),
           length_axis(np.linalg.norm(np.diff(p,axis=0),axis=2).mean(1)))
    return p


def castle_bed_sanctum(a):
    a.box(D,0,.065,0,2.2,.13,1.5,.038)
    a.box(S,0,.148,0,2.13,.088,1.437,.022)
    for i in range(7):
        a.box(D,0,.308+i*.229,-.637,1.91,.225,.16,.009)
    for s in BOTH:
        x = s*.936
        a.box(S,x,.95,-.51,.236,1.111,.321,.019)
        for y,w,h,m in [(.283,.302,.219,L),(.436,.25,.09,S),(1.442,.265,.103,L),
                        (1.538,.32,.093,S),(1.617,.329,.069,L)]:
            a.box(m,x,y,-.486,w,h,.446,.016)
        for i in range(3):
            lathe(a,L if i==1 else S,(x+.084*(i-1),.45,-.286+.028*(i%2)),
                  [(0,.067),(.07,.068),(.108,.049),(.87,.048),(.917,.064),(.96,.063)],12)
        lathe(a,L,(x,1.643,-.466),[(0,.154),(.074,.127),(.093,.092),(.364,.007)],8)
        # Recessed vault courses and archivolts.
        def arch(t,z):
            return (s*(.953-.356*t-.597*t*t),1.633+.705*t,z)
        for i in range(8):
            a.beam(L if i%2 else S,arch((i+.012)/8,-.089),arch((i+.988)/8,-.089),.128,1.169,.011)
        for z,m,w in [(.482,L,.081),(.521,G,.023),(-.541,L,.08)]:
            ribbon(a,m,[arch(t,z) for t in np.linspace(0,1,17)],w,.057)
        # Three lobes meet in two pendant cusps.
        for z,m,r in [(.457,L,.045),(.5,G,.011),(-.5,S,.037)]:
            tube(a,m,[(s*(.635+.29*cos(t)),1.555+.272*sin(t),z)
                      for t in np.linspace(0,pi*.89,17)],r)
            tube(a,m,[(s*.365*cos(t),1.542+.617*sin(t),z)
                      for t in np.linspace(.15,pi/2,12)],r)
        a.box(D,x,1.582,-.093,.177,.11,1.166,.019)
        crystal(a,G,(x,1.59,.432),(x,1.347,.432),.089)
        a.box('velvet',s*.638,1.156,-.54,.235,1.152,.024,.005)
        for v in BOTH:
            a.box(G,s*.638+v*.087,1.156,-.525,.013,1.12,.009)
    for r,m in [(.293,'bronze'),(.257,G),(.127,G)]:
        loop(a,m,(0,1.477,-.518),r*X,r*Y,.018,32)
    for t in angles(12):
        crystal(a,G,(.11*cos(t),1.477+.11*sin(t),-.513),(.245*cos(t),1.477+.245*sin(t),-.513),.031,4)
    crystal(a,G,(0,2.082,.51),(0,2.413,.51),.115,4)
    crystal(a,'wine',(0,2.156,.583),(0,2.336,.583),.066,4)
    # Mortised cot and turned bedposts.
    for s in BOTH:
        a.box(W,-.194,.608,.103+s*.451,1.61,.139,.103,.018)
        a.box('oak',-.194,.625,.103+s*.504,1.592,.026,.018,.004)
        for v in BOTH:
            x,z = -.194+.725*v,.103+.433*s
            lathe(a,W,(x,.18,z),[(0,.062),(.049,.072),(.097,.044),(.232,.04),
                  (.298,.067),(.365,.053),(.513,.066),(.56,.042),(.636,.007)],12)
            stud(a,G,(x,.604,z+s*.063),.032,s*Z)
    a.box('linen',-.194,.717,.103,1.52,.168,.893,.04)
    def fold(i,j):
        u,v = i/24,j/22
        over = max(0,v-.72)
        quilt = .049*abs(sin(6*pi*u)*sin(5*pi*v))
        return (.591-u*1.145,.814+quilt+.022*sin(9*pi*u+v*3)-1.37*over,
                -.381+min(v,.72)*1.37+.043*sin(10*pi*u+3*v)*over*4+.17*over)
    quilt = fabric(a,'wine',np.array([[fold(i,j) for i in range(25)] for j in range(23)]))
    for i in (2,5,43,46):
        tube(a,G if i%2 else 'velvet',quilt[:,i]+.007*(Y+Z),.009 if i%2 else .021,6)
    tube(a,'bronze',quilt[-1],.012)
    for x,y,z in quilt[-1,1::2]:
        lathe(a,'cordage',(x,y,z),[(-.082,.016),(-.032,.008),(-.021,.014),(0,.008)],7)
    for j in (4,13,22,31,39):
        for i in range(8,42,8):
            stud(a,G,quilt[j,i],.013,Y if j<31 else Z,6)
    def pillow(u,v):
        puff = (max(0,(1-u*u)*(1-v*v)))**.46
        return (-.758-.187*u,.807+.158*puff-.078*exp(-6*(u*u+v*v))+.01*sin(10*v+5*u),.096+.344*v)
    linen = fabric(a,'linen',np.array([[pillow(u,v) for u in np.linspace(-1,1,11)] for v in np.linspace(-1,1,15)]))
    for edge in (linen[0],linen[-1],linen[:,0],linen[:,-1]):
        tube(a,'cordage',edge,.009,6)
    # Side table, sallet and translucent hourglass lantern.
    lathe(a,S,(.826,.191,.252),[(0,.226),(.085,.196),(.13,.126),(.414,.113),(.523,.209)],12)
    a.box(L,.826,.734,.224,.466,.108,.816,.024)
    helm(a,np.array([.806,.792,.394]),.94,E)
    base = np.array([.838,.792,.017])
    lathe(a,'glass',base,[(0,.106),(.123,.104),(.192,.024),(.273,.104),(.4,.105)],24)
    lathe(a,'amberglass',base,[(.02,.092),(.074,.084),(.192,.012),(.302,.086),(.348,.091)],20)
    for y in (0,.381):
        lathe(a,G,base+y*Y,[(0,.135),(.019,.151),(.043,.119)],12)
    for t in angles(5):
        lathe(a,G,base+.125*(cos(t)*X+sin(t)*Z),[(.039,.013),(.387,.013)],8)
    lathe(a,'bronze',base,[(.414,.112),(.493,.032)],12)
    loop(a,G,base+.52*Y,.047*X,.047*Y,.011,16)


def gear(a,p,r,h,n,axis=Y):
    lathe(a,I,p,[(-h*.65,r*.88),(-h*.39,r),(h*.39,r),(h*.65,r*.88)],n*2,axis=axis)
    u = Z if abs(axis@X)>.9 else X
    v = np.cross(axis,u)
    for t in angles(n):
        radial = u*cos(t)+v*sin(t)
        a.box('pewter',*(p+radial*r*1.029),r*3.28/n,h,r*.19,.009,
              (np.cross(axis,radial),axis,radial))
    for s in BOTH:
        loop(a,G,p+s*axis*h*.651,u*.834*r,v*.834*r,h*.089,n*2,6)


def castle_ballista_turret(a):
    lathe(a,W,(0,0,0),[(0,.564),(.041,.632),(.155,.632),(.194,.591)],48)
    for y in (.024,.158):
        lathe(a,I,(0,y,0),[(0,.633),(.009,.65),(.038,.65),(.052,.619)],40)
    for t in angles(20):
        axis = X*cos(t)+Z*sin(t)
        stud(a,G,axis*.626+.106*Y,.022,axis)
    gear(a,.264*Y,.572,.078,36)
    a.joint = 'YawPivot'
    lathe(a,'bronze',.312*Y,[(0,.536),(.024,.577),(.063,.574),(.1,.531)],40)
    for i in range(-4,5):
        a.box(W,i*.115,.413,0,.111,.072,2*sqrt(.535**2-(i*.115)**2),.008)
    for s in BOTH:
        x = .281*s
        a.box(I,x,.477,0,.157,.097,.814,.016)
        for v in BOTH:
            a.beam(W,(x,.482,.33*v),(x,1.037,.015*v),.128,.134,.012,axis=X)
            a.beam('oak',(x+.065*s,.495,.33*v),(x+.065*s,1.037,.015*v),.043,.016,axis=X)
            a.box(I,x,.557,.297*v,.172,.096,.172,.011)
            stud(a,G,(x+s*.078,.557,v*.296),.036,s*X)
        lathe(a,I,(x,1.04,0),[(-.099,.134),(.057,.139),(.097,.105)],24,axis=X*s)
        stud(a,G,(x+s*.098,1.04,0),.07,X*s,12)
    a.joint = 'PitchPivot'
    a.box(W,0,1.042,-.072,.298,.226,1.851,.028)
    tube(a,E,[(-.39,1.04,0),(.39,1.04,0)],.052,18)
    a.box(K,0,1.159,-.072,.121,.022,1.842,.005)
    for s in BOTH:
        a.box('oak',.094*s,1.171,-.075,.072,.069,1.854,.011)
        a.box(G,.102*s,1.205,-.075,.024,.008,1.826)
        for z in (-.912,-.581,-.18,.269,.729):
            a.box(I,.137*s,1.049,z,.067,.269,.084,.009)
            stud(a,G,(.168*s,1.045,z),.024,s*X)
        # Torsion bundles captured between the two cheek beams.
        x = s*.287
        for y in (.919,1.372):
            a.box(W,s*.27,y,.47,.485,.096,.33,.017)
            a.box(I,s*.46,y,.47,.073,.116,.357,.012)
            stud(a,G,(x,y+.049,.47),.074,Y,12)
        for t in angles(5):
            p = (x+.108*cos(t),.958,.47+.108*sin(t))
            braid(a,p,p+.378*Y,.016,3.25,24)
        def limb(t,y):
            return np.array([s*(.29+.69*t),y,.472-.146*t-.454*t*t])
        for i,m in enumerate([W,'oak','bronze','oak',W]):
            ribbon(a,m,[limb(t,1.055+.032*i) for t in np.linspace(0,1,23)],np.linspace(.134,.049,23),.033,Y)
        for t in (.23,.55,.8,.983):
            u = unit(limb(t+.01,0)-limb(t,0))
            a.box(G if t>.9 else I,*limb(t,1.117),.068,.188,.176-.093*t,.01,(u,Y,np.cross(u,Y)))
            stud(a,G,limb(t,1.21),.021,Y)
        tube(a,G,[limb(.979,1.161),limb(1,1.236)],.035,10)
        braid(a,limb(1,1.228),(.026*s,1.228,-.939),.006,10,62)
        # Transverse winch and pawl.
        gear(a,np.array([s*.238,1.009,-.742]),.133,.047,16,X*s)
        a.beam(I,(s*.231,1.185,-.65),(s*.235,1.076,-.556),.047,.061,.008,axis=X)
        stud(a,G,(s*.269,1.01,-.742),.044,s*X)
    tube(a,E,[(-.31,1.01,-.742),(.31,1.01,-.742)],.031,12)
    a.beam('bronze',(.313,1.01,-.742),(.313,.832,-.847),.038,.042,.006)
    tube(a,W,[(.31,.832,-.847),(.467,.832,-.847)],.032,12)
    a.beam(I,(0,.96,-.462),(0,.746,-.373),.072,.064,.009)
    for s in BOTH:
        a.beam(I,(s*.159,1.124,-.97),(s*.116,1.445,-.97),.039,.055,.005)
    a.box(G,0,1.442,-.97,.298,.042,.074,.006)
    loop(a,G,(0,1.455,-.97),.037*X,.037*Y,.009,20)
    a.joint = 'BoltNode'
    tube(a,'oak',[(0,1.228,-.942),(0,1.228,.875)],.042,16)
    lathe(a,E,(0,1.228,.811),[(0,.054),(.072,.061),(.093,.128),(.29,.002)],8,.54,axis=Z)
    for z in (.764,-.606,-.918):
        lathe(a,G,(0,1.228,z),[(0,.045),(.044,.046)],16,axis=Z)
    for t in (0,1.23,-1.23):
        v = cos(t)*Y+sin(t)*X
        for i in range(12):
            p = 1.228*Y+Z*(-.878+i*.021)+.034*v
            a.beam('wine' if i%4 else L,p,p+.091*v*(1-i*.053)-.059*Z,.024,.012,axis=np.cross(v,Z))


def castle_oil_cauldron(a):
    for s in BOTH:
        x = .622*s
        for y,w,h,d,m in [(.065,.34,.13,1.4,D),(.162,.316,.085,1.332,S),
                          (.423,.237,.486,.441,S),(.69,.266,.092,.517,L),
                          (.812,.221,.18,.412,'slate'),(.918,.307,.077,.521,S)]:
            a.box(m,x,y,0,w,h,d,.018)
        for v in BOTH:
            a.beam(I,(x,.195,v*.548),(x,.978,v*.062),.078,.098,.014,axis=X)
            a.box(G,x,.216,v*.541,.13,.051,.145,.009)
            stud(a,'pewter',(x,.238,v*.559),.031,Y)
            lathe(a,L,(x+.11*s,.18,.143*v),[(0,.053),(.091,.062),(.15,.036),(.45,.039),(.49,.06)],12)
            crystal(a,G,(x,.897,v*.236),(x,1.086,v*.236),.066,5)
        lathe(a,I,(x,1.06,0),[(-.124,.141),(-.083,.187),(.106,.188),(.142,.151)],32,axis=X*s)
        for t in angles(10):
            stud(a,G,(x+.139*s,1.06+.122*cos(t),.122*sin(t)),.018,s*X)
        loop(a,'bronze',(x+.143*s,1.06,0),.154*Y,.154*Z,.018,32)
    a.joint = 'CauldronPivot'
    tube(a,E,[(-.81,1.06,0),(.88,1.06,0)],.076,24)
    wheel = np.array([.844,1.06,0])
    loop(a,W,wheel,.298*Y,.298*Z,.035,44,10)
    loop(a,G,wheel+.026*X,.299*Y,.299*Z,.011,44)
    for t in angles(8):
        tube(a,I,[wheel,wheel+.297*(Y*cos(t)+Z*sin(t))],[.031,.019])
    stud(a,G,wheel,.092,X,12)
    tube(a,'oak',[wheel+.294*Z,wheel+.294*Z+.165*X],.034,16)
    # The rim fans forward into a raised spout. The inner wall returns to the pitch line.
    theta = angles(64)
    lip = np.maximum(0,1-abs(theta-1.5*pi)/.38)
    profile = [(.301,.149),(.319,.216),(.389,.311),(.493,.394),(.654,.468),(.795,.499),
               (.984,.519),(1.142,.515),(1.292,.491),(1.376,.538),(1.435,.554),(1.47,.53),
               (1.473,.468),(1.423,.461),(1.294,.428)]
    rings = []
    for y,r in profile:
        f = np.clip((y-1.29)/.16,0,1)
        rings.append(np.column_stack([r*np.cos(theta),y+.077*f*lip,-r*np.sin(theta)+.163*lip*f]))
    a.loft(I,rings)
    for j in (10,12):
        tube(a,'bronze' if j==10 else G,rings[j],.017,8,True)
    for y,r in [(.494,.392),(.706,.489),(1.185,.513),(1.327,.513)]:
        lathe(a,'bronze',(0,y,0),[(-.034,r-.019),(-.02,r+.017),(.022,r+.023),(.035,r-.002)],48)
        loop(a,G,(0,y,0),r*X*1.023,r*Z*1.023,.012,48)
    for i,t in enumerate(angles(20)):
        v = X*cos(t)+Z*sin(t)
        tube(a,'pewter',[y*Y+r*v for y,r in profile[1:9]],[.012,.015,.017,.02,.02,.019,.017,.014],7)
        for y,r in [(.707,.505),(1.189,.536)]:
            stud(a,G,y*Y+r*v,.029,v,7)
        if i%2:
            crystal(a,'bronze',.826*Y+.499*v,1.101*Y+.519*v,.056,5)
    rng = np.random.default_rng(82)
    lathe(a,'pitchglow',(0,1.354,0),[(0,.454),(.017,.453),(.039,.269),(.031,.048)],48)
    for j in range(33):
        t,r,w = rng.uniform(0,TAU),.396*sqrt(rng.random()),rng.uniform(.019,.069)
        p = (cos(t)*r,1.381+.011*sin(11*t),sin(t)*r)
        lathe(a,['rust',F,'pitchglow','amberglass'][j%4],p,
              [(w*sin(h),w*cos(h)) for h in np.linspace(-.57,1.498,6)],12)
        if j%4==0:
            loop(a,F,p,w*X*1.27,w*Z*1.27,.005,14,5)


def chain(a,start,end,sag,n):
    # Ellipse length 0.120, wire diameter 0.023. Arc-length spacing leaves
    # clearance between successive perpendicular links, including at the sag.
    t = np.linspace(0,1,151)[:,None]
    p = start+t*np.subtract(end,start)-4*t*(1-t)*sag*Y
    arc = length_axis(np.linalg.norm(np.diff(p,axis=0),axis=1))
    step = arc[-1]/(n-1)
    path = np.array([np.interp(np.linspace(0,arc[-1],n),arc,q) for q in p.T]).T
    for i,(center,u) in enumerate(zip(path,unit(np.gradient(path,axis=0)))):
        v = unit(np.cross(u,Z))
        if i%2:
            v = np.cross(u,v)
        loop(a,I if i%3 else 'pewter',center,u*step*.707,v*step*.421,step*.123,22,9)


def easter_lore_shrine(a):
    for y,w,h,d,m in [(.079,1.8,.158,1.6,D),(.196,1.694,.1,1.51,'slate'),
                      (.268,1.714,.047,1.526,'bronze'),(.326,1.77,.084,1.562,D)]:
        a.box(m,0,y,0,w,h,d,.018)
    for i in range(5):
        a.box(S,.34*(i-2),.378,0,.338,.078,1.52,.011)
    for s in BOTH:
        # Two broken halves of the stone tablet. Outline travels around the fracture.
        trace = [(.015,.395),(.038,.893),(.017,1.36),(.074,1.592),(.013,1.84),
                 (.027,2.174),(.013,2.694 if s==1 else 2.613)]
        outer = [(.446,2.492),(.675,2.264),(.72,.396)]
        for p,q in zip(trace,trace[1:]):
            def edge(y):
                return np.interp(y,[.39,2.264,2.492,trace[-1][1]],[.72,.675,.446,.013])
            levels = [p[1]]+[y for x,y in outer[:2][::-1] if p[1]<y<q[1]]+[q[1]]
            for y0,y1 in zip(levels,levels[1:]):
                def strip(y):
                    return (np.interp(y,[p[1],q[1]],[p[0],q[0]]),edge(y))
                x0,x1 = strip(y0)
                x2,x3 = strip(y1)
                ring = [(x0,y0),(x1,y0),(x3,y1)]
                if x3>x2+.0001:
                    ring.append((x2,y1))
                a.loft('slate',[[(s*x,y,z) for x,y in ring[::s]] for z in (-.761,-.483)])
        for x,m,w in [(0,L,.044),(.058,D,.028)]:
            ribbon(a,m,[(s*(u-x),y,-.474) for u,y in
                       [(.669,.415),(.623,2.228),(.415,2.434),(.096,2.561)]],w,.06)
        for j in range(3):
            y = .824+j*.361
            channel(a,'amethyst',[(x*s,y+h,-.464) for x,h in
                    [(.549,0),(.414,.098),(.502,.177),(.39,.257)]],.019,rim=D)
        for j in range(3):
            y = .827+.497*j
            tube(a,D,[(.643*s,y,-.482),(.534*s,y-.044,-.48),(.491*s,y-.027,-.481),
                      (.398*s,y-.102,-.484)],[.013,.011,.007,.002],5)
    seal = np.array([0,2.009,-.456])
    for r,m,w in [(.419,'bronze',.028),(.382,'amethyst',.012),(.298,D,.031),(.296,C,.013)]:
        loop(a,m,seal+(.023*Z if m==C else 0),X*r,Y*r,w,48,7)
    for i,t in enumerate(angles(16)):
        u = X*cos(t)+Y*sin(t)
        a.beam(G if i%2 else C,seal+.337*u+.013*Z,seal+.412*u+.013*Z,.021,.026)
    for s in BOTH:
        channel(a,C,[(x*s,2.009+y,-.45) for x,y in [(0,.254),(.157,0),(0,-.254)]],.02,rim=D)
    crystal(a,'amethyst',(0,1.819,-.417),(0,2.203,-.417),.048)
    # Kneeling on the left poleyn with the other greave vertical.
    lathe(a,D,(0,0,.084),[(.674,.18),(.856,.227),(1.09,.189),(1.273,.287),
                           (1.376,.293),(1.431,.138)],30,.751,flute=.045)
    lathe(a,'pewter',(0,0,.104),[(.926,.197),(1.032,.213),(1.239,.296),(1.337,.279),
                                  (1.406,.168)],36,.813,flute=.055)
    for y,r in [(.882,.229),(.947,.21),(1.401,.176)]:
        lathe(a,'bronze',(0,y,.097),[(0,r),(.018,r+.016),(.044,r)],24,.84)
    helm(a,np.array([0,1.401,.137]),1.129,'pewter')
    for s in BOTH:
        knee = np.array([s*.214,.522 if s<0 else .829,.348])
        heel = np.array([s*.221,.501,-.098 if s<0 else .318])
        tube(a,D,[(s*.127,.866,.095),knee],[.132,.107],14)
        tube(a,'pewter',[heel,(heel+knee)/2,knee],[.069,.094,.086],14)
        lathe(a,'pewter',knee,[(-.115,.046),(-.072,.119),(.054,.124),(.115,.062)],16,1.086,flute=.053)
        stud(a,G,knee+.112*Z,.042)
        a.box(I,heel[0],.483,heel[2]+.047,.165,.131,.304,.029)
        for i in range(4):
            a.box('pewter',heel[0],.526-i*.012,heel[2]+.055*i,.171,.069,.072,.015)
        for j in range(4):
            a.box('pewter',s*(.158+j*.012),.93-j*.061,.279+j*.014,.203,.089,.061,.014)
            stud(a,'bronze',(s*(.228+.012*j),.923-j*.061,.306+j*.014),.016)
        shoulder = np.array([s*.327,1.293,.087])
        elbow = np.array([s*.342,1.016,.318])
        wrist = np.array([s*.077,1.112,.523])
        tube(a,D,[shoulder,elbow,wrist],.088,12)
        for j in range(3):
            r = .147+.008*j
            lathe(a,'pewter',shoulder-j*.044*Y,[(0,r),(.06,r*.947),(.119,r*.654),(.146,.041)],24,1.09,flute=.063)
            loop(a,'bronze',shoulder-j*.044*Y,r*X,r*1.09*Z,.012,24,6)
        tube(a,'pewter',[elbow,elbow*.8+wrist*.2,wrist],[.109,.122,.069],12)
        tube(a,G,[.26*elbow+.74*wrist,.21*elbow+.79*wrist],.087,12)
        for j in range(4):
            x = s*(.018+j*.026)
            tube(a,E,[(x,1.145,.49),(x,1.16,.548),(x,1.135,.581),(x,1.074,.579)],.019,7)
        for t in np.linspace(-.91,.91,6):
            tube(a,'bronze',[shoulder+np.array([r*sin(t),y,r*cos(t)*1.09])
                 for y,r in [(.012,.151),(.064,.143),(.121,.103),(.145,.045)]],.007,6)
        for j in range(3):
            tube(a,'pewter',[elbow*(1-u)+shoulder*u for u in (.15*j,.15*j+.056,.15*j+.139)],
                 [.098,.105,.091],14)
        x = .69*s
        lathe(a,D,(x,.415,.611),[(0,.107),(.146,.093),(.162,.071)],8)
        loop(a,G,(x,.583,.611),.072*X,.072*Y,.018,18)
        chain(a,(x,.608,.611),(.071*s,1.088,.571),.149,10)
        chain(a,(.394*s,1.31,.254),(0,1.208,.426),.064,6)
    # Diamond section fuller with pierced quillons and violet pommel.
    a.loft(E,[[(r*cos(t),y,.536-.039*sin(t)) for t in angles(4)]
              for y,r in [(.407,.016),(.814,.066),(1.003,.074)]])
    a.box(G,0,.779,.574,.012,.399,.008)
    ribbon(a,G,[(-.249,.939,.536),(-.195,1.012,.536),(0,1.034,.536),(.195,1.012,.536),
                (.249,.939,.536)],.041,.073)
    lathe(a,H,(0,1.027,.536),[(0,.038),(.219,.034)],12)
    crystal(a,'amethyst',(0,1.182,.536),(0,1.347,.536),.065)


def wraith_summon_brazier(a):
    for m,profile,n,flute in [
        (D,[(0,.453),(.05,.52),(.133,.52),(.18,.433),(.222,.421)],12,0),
        ('bronze',[(.086,.527),(.107,.541),(.142,.523)],24,0),
        ('slate',[(.167,.422),(.221,.425),(.259,.298),(.314,.267)],24,0),
        (D,[(.226,.301),(.324,.263),(.399,.175),(.621,.178),(.782,.302)],48,.111),
        (I,[(.601,.224),(.649,.276),(.786,.292),(.826,.337),(.872,.342)],32,0),
        (I,[(.804,.279),(.897,.39),(1.06,.458),(1.13,.447),(1.148,.399),(1.02,.351)],48,.021)]:
        lathe(a,m,(0,0,0),profile,n,flute=flute)
    for y,r,m in [(.225,.39,I),(.335,.253,G),(.65,.281,'bronze'),(.79,.294,G),
                  (.864,.351,'bronze'),(1.051,.457,'pewter'),(1.126,.454,G)]:
        loop(a,m,y*Y,r*X,r*Z,.022,48,8)
    for i,t in enumerate(angles(12)):
        v = X*cos(t)+Z*sin(t)
        u = np.cross(Y,v)
        if i%2==0:
            ribbon(a,I,[r*v+y*Y for r,y in [(.473,.143),(.395,.246),(.304,.309),
                       (.219,.51),(.241,.632)]],[.11,.103,.083,.052,.075],.081,u)
            crystal(a,'patina',.357*Y+.289*v,.598*Y+.338*v,.053)
        for s in BOTH:
            tube(a,'jade',[.673*Y+.285*v,.717*Y+.293*v+.041*s*u,.762*Y+.293*v],.009,6)
            for j in range(2):
                path = []
                for h in np.linspace(0,1,18):
                    theta = t+.279*s*h+j*.034
                    r = .276+.229*h+.044*sin(pi*h)
                    path.append((r*cos(theta),.762+.39*h,r*sin(theta)))
                tube(a,I if j==0 else 'pewter',path,.021 if not j else .009,6)
        crystal(a,I,1.019*Y+.464*v,1.336*Y+.481*v,.059,5)
        stud(a,'jade',1.109*Y+.498*v,.026,v)
    for i,t in enumerate(angles(14)):
        v = X*cos(t)+Z*sin(t)
        crystal(a,['jade','floe',C,'jade'][i%4],.989*Y+.191*v,
                (1.288+.137*sin(t*3))*Y+.343*v+.042*np.cross(Y,v),.102,5)
    for i,t in enumerate(angles(7)):
        v = X*cos(t)+Z*sin(t)
        crystal(a,[C,'pearl','jade'][i%3],1.036*Y+.098*v,1.489*Y+.186*v,.114,6)
    a.loft(C,[[(x+r*cos(t+h),h,-r*sin(t+h)) for t in angles(8)] for x,h,r in
              [(0,1.096,.129),(-.025,1.309,.163),(.049,1.473,.111),(.042,1.568,.067),(-.081,1.65,.004)]])


def pack(a):
    """Pack chart rectangles on an even texel grid, leaving a gutter in both mip chains."""
    sizes = np.array([np.ptp(uv.reshape(-1,2),0) for _,_,uv in a.charts])
    assert sizes.min()>0
    rotate = sizes[:,0]<sizes[:,1]
    sizes[rotate] = sizes[rotate,::-1]
    # Split a little more resolution toward small ornaments and fine wires.
    sizes = np.maximum(sizes,.009)**.91
    order = np.argsort(-sizes[:,1])
    low,high = 0,1024/np.sqrt(np.prod(sizes,axis=1).sum())
    placement = None
    for _ in range(14):
        scale = (low+high)*.5
        rects = np.maximum(2,np.ceil(sizes*scale).astype(int))+6
        shelves = []
        pos = np.empty_like(rects)
        bottom = 0
        for i in order:
            w,h = rects[i]
            if w>1024:
                break
            for row in shelves:
                if row[0]+w<=1024:
                    break
            else:
                row = [0,bottom]
                bottom += h
                if bottom>1024:
                    break
                shelves.append(row)
            pos[i] = row
            row[0] += w
        else:
            placement = pos,rects
            low = scale
            continue
        high = scale
    pos,rects = placement
    faces,tex,ids = [],[],[]
    rm = np.zeros((1024,1024,2),np.float32)
    for i,(part,tri,uv) in enumerate(a.charts):
        if rotate[i]:
            uv = uv[...,::-1]
        uv = (uv-uv.min((0,1)))/np.ptp(uv,axis=(0,1))
        tex.append((pos[i]+3+(rects[i]-6)*uv)/1024)
        faces.append(tri)
        ids.extend([part]*len(tri))
        x,y = pos[i]
        w,h = rects[i]
        rm[y:y+h,x:x+w] = SWATCH[a.parts[part][1]][1:]
    a.faces = np.concatenate(faces).astype(np.int32)
    a.uv = np.concatenate(tex).astype(np.float32)
    a.face_parts = np.array(ids)
    a.rm = rm


def geometry(name):
    a = Assembly(name)
    globals()[name](a)
    dims,lo,hi = SPECS[name]
    p = np.concatenate(a.points)
    p = (p-p.min(0))/np.ptp(p,0)-.5
    if name in PROPS:
        p[:,1] += .5
    a.p = p*dims
    a.owner = np.repeat(np.arange(len(a.parts)),[len(chunk) for chunk in a.points])
    pack(a)
    print('LOW',name,len(a.faces),'triangles',len(a.charts),'charts',flush=True)
    assert lo<=len(a.faces)<=hi
    assert np.isfinite(a.uv).all() and 0<a.uv.min()<a.uv.max()<1
    return a


def subdivide(a):
    """Split each triangle four ways twice, with shared edge midpoints on closed solids."""
    p,tri,owner = a.p,a.faces,a.owner
    for level in range(2):
        edges = np.stack([tri,np.roll(tri,-1,axis=1)],-1).reshape(-1,2)
        edges.sort(axis=1)
        key = edges[:,0].astype(np.int64)*len(p)+edges[:,1]
        keys,indices = np.unique(key,return_inverse=True)
        i,j,k = tri.T
        u,v,w = indices.reshape(-1,3).T+len(p)
        tri = np.stack([(i,u,w),(u,j,v),(w,v,k),(u,v,w)],axis=1).reshape(3,-1).T
        start,end = np.divmod(keys,len(p))
        owner = np.r_[owner,owner[start]]
        p = np.vstack([p,(p[start]+p[end])*.5])
    return p,tri.astype(np.int32),owner

