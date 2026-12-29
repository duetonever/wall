"""High-Precision Batch 3 for Godot 4.7.1. Run from the repository root.

blender -b --python-exit-code 1 -P scripts/blender/build_godot_heroes_precision.py
Optional selection: -- --only knight minion necro king

Blender 5.3.1 / Cycles OptiX. All design coordinates are glTF Y-up, front +Z.
Only the new equipment enters Blender. Bake it in the first idle frame, then
encode the same triangles and MikkTSpace frames in their rigid mount spaces.
"""
import argparse
import copy
import json
import os
import struct
import sys
import tempfile
import zlib
from math import ceil, cos, pi, radians, sin, tau
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector


ROOT = Path(__file__).resolve().parents[2]
HEROES = {
    'knight': ('knight_warden', 'Knight', 1.80),
    'minion': ('wraith_minion', 'Skeleton_Warrior', 1.65),
    'necro': ('wraith_necromancer', 'Skeleton_Warrior', 1.85),
    'king': ('enemy_iron_king', 'Skeleton_Warrior', 2.55),
}
LIMIT = 14_000_000
EMISSION = 'KHR_materials_emissive_strength'
PNG = b'\x89PNG\r\n\x1a\n'
MAPS = {'Albedo': 2048, 'Normal': 2048, 'ORM': 1024}
SWATCH = {  # sRGB, perceptual roughness, metallic
    'steel': ('6482A5', .31, .77), 'iron': ('39445C', .39, .78),
    'black': ('201F35', .45, .65), 'edge': ('B7CEE2', .27, .81),
    'gold': ('EFB454', .29, .81), 'brass': ('BD7B39', .36, .73),
    'hide': ('72372B', .59, .02), 'crimson': ('BC1935', .73, 0),
    'teal': ('126770', .76, 0), 'violet': ('612595', .72, 0),
    'wine': ('89132D', .68, 0),
}
CLOTH = {'crimson', 'teal', 'violet', 'wine'}
GLOW = {'aqua': (.008, .97, .79, 3.8), 'arcane': (.52, .054, 1., 3.4),
        'ember': (1., .058, .004, 4.6)}
IDENTITY = Matrix.Identity(4)
Y = (0, 1, 0)
Z = (0, 0, 1)


def check(test, message):
    if not test:
        raise ValueError(message)


def read_glb(path):
    raw = path.read_bytes()
    magic, ver, total, n, tag = struct.unpack_from('<4sIII4s', raw)
    check((magic, ver, total, tag) == (b'glTF', 2, len(raw), b'JSON') and n % 4 == 0,
          f'Invalid GLB header: {path}')
    doc = json.loads(raw[20:20+n])
    check(doc['asset']['version'] == '2.0' and len(doc['buffers']) == 1
          and 'uri' not in doc['buffers'][0], 'Expected embedded glTF 2.0')
    size = doc['buffers'][0]['byteLength']
    check(struct.unpack_from('<I4s', raw, 20+n) == (total-28-n, b'BIN\0')
          and total % 4 == 0 and 0 <= total-28-n-size < 4, 'Invalid BIN chunk')
    return doc, bytearray(raw[28+n:28+n+size])


def write_glb(path, doc, buf):
    doc['buffers'][0]['byteLength'] = len(buf)
    meta = json.dumps(doc, separators=(',', ':'), allow_nan=False).encode()
    meta += b' ' * (-len(meta) % 4)
    data = buf + b'\0' * (-len(buf) % 4)
    path.write_bytes(struct.pack('<4sIII4s', b'glTF', 2, 28+len(meta)+len(data),
                                 len(meta), b'JSON') + meta
                     + struct.pack('<I4s', len(data), b'BIN\0') + data)


def values(doc, buf, index):
    a = doc['accessors'][index]
    v = doc['bufferViews'][a['bufferView']]
    dtype = np.dtype({5121: 'u1', 5123: '<u2', 5125: '<u4', 5126: '<f4'}[a['componentType']])
    width = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}[a['type']]
    stride = v.get('byteStride', width*dtype.itemsize)
    start = a.get('byteOffset', 0)
    check(start + (a['count']-1)*stride + width*dtype.itemsize <= v['byteLength'],
          f'Accessor {index} overflows its view')
    return np.ndarray((a['count'], width), dtype, buf, v.get('byteOffset', 0)+start,
                      (stride, dtype.itemsize))


def frames(doc):
    result = {}

    def visit(i, parent):
        check(i not in result, f'Repeated scene node {i}')
        node = doc['nodes'][i]
        q = node.get('rotation', [0, 0, 0, 1])
        local = Matrix.LocRotScale(Vector(node.get('translation', (0, 0, 0))),
                                    Quaternion((q[3], *q[:3])),
                                    Vector(node.get('scale', (1, 1, 1))))
        if 'matrix' in node:
            local = Matrix(np.reshape(node['matrix'], (4, 4)).T.tolist())
        result[i] = parent @ local
        for child in node.get('children', []):
            visit(child, result[i])

    for i in doc['scenes'][doc.get('scene', 0)]['nodes']:
        visit(i, IDENTITY)
    return result


def combat_pose(doc, buf, hero):
    pose = copy.deepcopy(doc)
    idle = 'Idle' if hero == 'knight' else 'Idle_Combat'
    clip = next(a for a in doc['animations'] if a['name'] == idle)
    for channel in clip['channels']:
        t = channel['target']
        sampler = clip['samplers'][channel['sampler']]
        row = 1 if sampler.get('interpolation') == 'CUBICSPLINE' else 0
        pose['nodes'][t['node']][t['path']] = values(doc, buf, sampler['output'])[row].tolist()
    return {doc['nodes'][i]['name']: m for i, m in frames(pose).items()}


def mount(bone, origin, yaw, lean):
    return (bone.inverted() @ Matrix.Translation(origin)
            @ Matrix.Rotation(radians(yaw), 4, 'Y') @ Matrix.Rotation(radians(lean), 4, 'Z'))


def grip(pose):
    # Same authored handslot centre and shaft basis as Batch 2 actors, in Y-up.
    up = Vector((-.54, -.77, .356)).normalized()
    side = up.cross(Vector((.117, -.361, -.914))).normalized()
    local = Matrix((side.cross(up), up, -side)).transposed().to_4x4()
    local.translation = pose['hand.r'].inverted() @ pose['handslot.r'].translation
    return local


def glow(key):
    r, g, b, strength = GLOW[key]
    return {'name': 'Glow_'+key, 'emissiveFactor': [r, g, b],
            'extensions': {EMISSION: {'emissiveStrength': strength}},
            'pbrMetallicRoughness': {'baseColorFactor': [r, g, b, 1],
                                     'roughnessFactor': .25, 'metallicFactor': 0}}


def drop_helmet(doc, hero):
    node = next(n for n in doc['nodes'] if n['name'].endswith('_Helmet'))
    removed = node.pop('mesh')
    node['name'] = 'HeadMount'
    doc['meshes'].pop(removed)
    for n in doc['nodes']:
        if n.get('mesh', -1) > removed:
            n['mesh'] -= 1
    doc['materials'][1] = glow('ember' if hero == 'king' else 'aqua')
    doc['materials'][1]['name'] = 'SpectralEyes'
    if hero != 'king':
        doc['materials'][0] = {'name': 'SpectralSlate', 'pbrMetallicRoughness': {
            'baseColorFactor': [.104, .164, .282, 1], 'metallicFactor': .46, 'roughnessFactor': .38}}


def unit(v):
    return Vector(v).normalized()


def around(axis):
    axis = unit(axis)
    u = axis.orthogonal().normalized()
    return u, axis.cross(u)


class Equipment:
    """Indexed surfaces with rectangular UV charts. Seam corners share geometry."""
    def __init__(self, quality):
        self.quality = quality
        self.mounts = {}
        self.vertices = []
        self.faces = []
        self.parts = []
        self.keys = []
        self.smooth = []
        self.charts = []

    def attach(self, name, bone, local=IDENTITY, socket=None):
        self.part = name
        self.mounts[name] = (bone, local, socket)

    def steps(self, n):
        return max(5, round(n*self.quality))

    def points(self, pts):
        start = len(self.vertices)
        self.vertices.extend(tuple(p) for p in pts)
        return list(range(start, len(self.vertices)))

    def chart(self, key, faces, uv, size, smooth):
        count = len(faces)
        if key not in GLOW:
            self.charts.append((len(self.faces), np.asarray(uv), size))
        self.faces.extend(faces)
        self.keys.extend([key]*count)
        self.parts.extend([self.part]*count)
        self.smooth.extend([smooth]*count)

    def grid(self, key, ids, smooth=True):
        # Duplicate only UVs across closed seams. Use arc lengths for bevels.
        ids = np.asarray(ids)
        p = np.array([[self.vertices[i] for i in row] for row in ids])
        axes = []
        for dim in (1, 0):
            distances = np.linalg.norm(np.diff(p, axis=dim), axis=2).mean(axis=1-dim)
            axes.append(np.r_[0., np.maximum(distances, .001).cumsum()])
        u, v = axes
        uv = np.stack(np.meshgrid(u/u[-1], v/v[-1]), axis=-1)
        indices = np.arange(ids.size).reshape(ids.shape)
        quads = np.stack([indices[:-1, :-1], indices[:-1, 1:],
                          indices[1:, 1:], indices[1:, :-1]], axis=-1)
        tri = quads[..., [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
        self.chart(key, ids.ravel()[tri].tolist(), uv.reshape(-1, 2)[tri],
                   (u[-1], v[-1]), smooth)

    def solid(self, key, surface, offset):
        # Close a folded sheet, including its entire silhouette and torn edges.
        p = np.asarray(surface)
        a, b = (np.array(self.points(q.reshape(-1, 3))).reshape(q.shape[:2])
                for q in (p, p+offset))
        self.grid(key, a)
        self.grid(key, b[:, ::-1])

        def rim(ids):
            return np.r_[ids[0, :-1], ids[:-1, -1], ids[-1, :0:-1], ids[:0:-1, 0], ids[0, 0]]
        self.grid(key, [rim(b), rim(a)], False)

    def cap(self, key, row):
        pts = np.array([self.vertices[i] for i in row])
        center = self.points([pts.mean(axis=0)])[0]
        radius = np.linalg.norm(pts-pts.mean(axis=0), axis=1).max()
        angles = np.linspace(0, tau, len(row)+1)
        circle = .5 + .5*np.stack([np.cos(angles), np.sin(angles)], axis=-1)
        self.chart(key, [(center, i, j) for i, j in zip(row, row[1:]+row[:1])],
                   [[(.5, .5), a, b] for a, b in zip(circle, circle[1:])],
                   (2*radius, 2*radius), False)

    def rings(self, key, rows, smooth=True, closed=False):
        ids = [self.points(row) for row in rows]
        if closed:
            ids.append(ids[0])
        else:
            self.cap(key, ids[0][::-1])
            self.cap(key, ids[-1])
        self.grid(key, [r+[r[0]] for r in ids], smooth)

    def tube(self, key, path, radii, n=8, smooth=True, closed=False):
        """Parallel-transport a fluted shaft, wire, claw or faceted crystal."""
        path = list(map(Vector, path))
        if np.isscalar(radii):
            radii = [radii]*len(path)
        check(len(path) == len(radii), 'Missing sweep radii')
        rows = []
        for i, (p, r) in enumerate(zip(path, radii)):
            prev = path[i-1] if i or closed else p
            after = path[(i+1) % len(path)] if closed or i+1 < len(path) else p
            axis = unit(after-prev)
            if i == 0:
                u = around(axis)[0]
            else:
                u = unit(u-axis*u.dot(axis))
            v = axis.cross(u)
            rows.append([p+r*(cos(t)*u+sin(t)*v) for t in (tau*k/n for k in range(n))])
        self.rings(key, rows, smooth, closed)

    def turn(self, key, origin, profile, n=20, axis=Y, smooth=True):
        p, d = Vector(origin), unit(axis)
        self.tube(key, [p+d*h for h, _ in profile], [r for _, r in profile], n, smooth)

    def band(self, key, center, radius, width=.043, axis=Y, n=16):
        h = width*.5
        self.turn(key, center, [(-h, radius*.91), (-h*.58, radius),
                                 (h*.58, radius), (h, radius*.91)], n, axis)

    def stud(self, p, r=.019, axis=Z, key='gold'):
        self.turn(key, p, [(-r*.28, r), (r*.2, r), (r*.59, r*.76), (r*.82, r*.29)],
                  self.steps(8), axis)

    def ring(self, key, center, radius, wire, axis=Z, n=32, sides=7):
        u, v = around(axis)
        path = [Vector(center)+radius*(u*cos(t)+v*sin(t)) for t in (tau*i/n for i in range(n))]
        self.tube(key, path, wire, sides, closed=True)

    def spike(self, key, p, q, r, n=6):
        p, q = Vector(p), Vector(q)
        self.tube(key, [p, p.lerp(q, .23), q], [.84*r, r, .035*r], n, False)

    def gem(self, key, p, r, h, axis=Y, n=7):
        self.turn(key, p, [(-h*.5, .035*r), (-.14*h, r), (.18*h, .86*r), (.5*h, .035*r)],
                  n, axis, False)


def cloak(a, hero):
    cloth, length, width, ribbons = {
        'knight': ('crimson', 1.105, .625, 1), 'minion': ('teal', .99, .59, 7),
        'necro': ('violet', 1.095, .72, 7), 'king': ('wine', 1.162, .82, 1),
    }[hero]
    torn = ribbons > 1
    nx = 8 if torn else 56
    ny = a.steps(16)
    for panel in range(ribbons):
        def fold(u, v):
            x = (panel+u)*2/ribbons-1
            split = max(0., (v-.38)/.62)**2
            if torn:
                hem = .083*(1+sin(panel*4.3)) + .2*abs(u-.42-.14*cos(panel))
                curl = split*(.125*sin(panel*3.7+u*2.6)+.062*cos(u*tau))
                x += (.5-u)*.054*split
            else:
                hem = .138*x*x + .025*cos(5*pi*x)
                curl = 0
            pleat = .053*(1+.68*v)*cos(6*pi*x+.75*v*sin(4*x))
            depth = (.38 if hero == 'knight' else .245 if hero == 'king' else .149)
            return Vector((x*(.346+(width-.346)*v)+.063*v*v,
                           .24-length*v-.064*(1-x*x)*(1-v)+hem*v**5,
                           -.377-depth*v-.083*v*v+.117*x*x+pleat+curl))

        surface = [[fold(i/nx, j/ny) for i in range(nx+1)] for j in range(ny+1)]
        a.solid(cloth, surface, (0, 0, .024))
        trim = 'gold' if not torn else 'edge' if hero == 'necro' else 'steel'
        for u in (0, 1):
            if not torn or panel+u in (0, ribbons):
                a.tube(trim, [row[u*nx] for row in surface], .016, 8)
                if not torn:
                    for j in range(26):
                        a.tube('gold', [fold(.021+.958*u, (j+t)/26)-Vector((0, 0, .008))
                                        for t in (.12, .74)], .005, 5)
        if not torn:
            a.tube('gold', surface[-1], .016)
            a.tube('brass', [fold(i/nx, .96) for i in range(nx+1)], .008, 6)
        elif hero == 'necro':
            a.tube('edge', surface[-1], .009, 6)
            a.gem('arcane', surface[-1][4], .019, .089)
    if hero == 'knight':
        # Emboss each ray on the folds, following the fabric instead of a flat decal.
        def relief(t, r, lift=.022):
            return fold(.5+r*cos(t), .505+r*sin(t)*.94)-Vector((0, 0, lift))
        for i in range(12):
            t = i*pi/6
            size = .254 if i % 3 == 0 else .176 if i % 2 == 0 else .138
            a.tube('gold', [relief(t, .045+(size-.045)*j/7) for j in range(8)],
                   [.026, .036, .034, .028, .022, .016, .01, .003], 6, False)
        a.tube('gold', [relief(i*pi/24, .088, .048) for i in range(48)], .014, 7, closed=True)
        a.stud(relief(0, 0, .05), .068, (0, 0, -1))


def shoulders(a, hero):
    king = hero == 'king'
    torn = hero == 'minion'
    base, trim = {'knight': ('steel', 'gold'), 'minion': ('iron', 'steel'),
                  'necro': ('black', 'edge'), 'king': ('iron', 'brass')}[hero]
    n = 8*max(3, round(5*a.quality))
    for s in (-1, 1):
        x = s*(.517 if king else .56 if hero == 'necro' else .433)
        for tier in range(3):
            r = (.307 if king else .229)-tier*.025
            y = (.005 if king else .045)+tier*(.096 if king else .073)
            h = .128 if king else .099

            def point(t, v, radius):
                flute = .011*cos(8*t)*(1-.6*v)
                notch = .051*max(0., cos(5*t+.7*tier))**8 if torn else 0
                return Vector((x+(radius+flute)*sin(t),
                               y+h*v-.04*s*sin(t)+notch*(1-v)-.023*cos(2*t),
                               (radius+flute)*cos(t)))
            # Clockwise when viewed along +Y, with a rolled lower lip.
            profile = [(0, .91), (.06, .995), (.18, 1), (.32, .974),
                       (.71, .912), (.93, .76), (1, .54)]
            a.rings(base, [[point(tau*i/n, v, r*f) for i in range(n)] for v, f in profile])
            a.tube(trim, [point(tau*i/n, .16, r) for i in range(n)], .013, 6, closed=True)
            for k in range(-2, 3):
                t = k*.52
                a.stud(point(t, .44, r*.95), .017 if not king else .022,
                       (sin(t), .25, cos(t)), trim)
        if king:
            for k in (-1, 0, 1):
                p = (x+.035*s, .282, .118*k)
                q = (x+.302*s, .577-.071*abs(k), .244*k)
                a.spike('steel', p, q, .097, 8)
                a.band('brass', Vector(p).lerp(Vector(q), .16), .101, .036,
                       Vector(q)-Vector(p), 10)
        elif hero == 'necro':
            cx = x+s*.218
            a.gem('black', (cx, .223, .108), .131, .493, n=4)
            for side in (-1, 1):
                a.tube('edge', [(cx, .455, .115), (cx+side*.112, .203, .141),
                                (cx, .005, .115)], .014, 6)
            a.gem('aqua', (cx, .226, .23), .038, .175)
            for j in range(3):
                a.gem('arcane', (x+s*.061*j, .369+.056*j, -.113+.108*j), .039, .14)
        else:
            p = (x, .123, .231)
            a.ring(trim, p, .059, .015, n=20)
            a.gem('aqua' if torn else 'gold', p, .043, .124)
            if torn:
                for j in range(3):
                    a.spike('iron', (x+s*.063*j, .257, .1-j*.095),
                            (x+s*(.135+.07*j), .437-.038*j, .115-j*.12), .059)


def breastplate(a, hero):
    if hero == 'knight':
        for j in range(3):
            r = .392-.019*j
            a.band('steel', (0, .035+j*.062, 0), r, .092, n=32)
            a.ring('gold', (0, .012+j*.062, 0), r, .013, Y)
        for s in (-1, 1):
            a.tube('gold', [(0, -.117, .384), (.18*s, -.037, .35),
                            (.31*s, .095, .248)], .025)
        a.gem('gold', (0, -.035, .399), .074, .211)
        return

    king = hero == 'king'
    trim = 'brass' if king else 'edge' if hero == 'necro' else 'steel'
    light = 'ember' if king else 'aqua'
    if king:
        for j in range(3):
            y = -.31+j*.137
            r = .344+.031*j
            a.turn('iron', (0, y, 0), [(0, r*.89), (.028, r), (.135, r+.017),
                                        (.16, r-.015)], 24)
    for s in (-1, 1):
        # Swept ogee ribs, converging around a lantern suspended below the jaw.
        a.tube('black', [(.41*s, .189, .077), (.32*s, .164, .284),
                         (.195*s, .08, .399), (.084*s, .038, .443)], .046)
        for j in range(3):
            y = .044-.115*j
            a.tube(trim, [(.381*s, y+.065, .077), (.34*s, y+.071, .245),
                          (.28*s, y+.032, .354), (.21*s, y-.057, .411),
                          (.135*s, y-.099, .438), (0, y-.157, .448)],
                   [.027, .039, .032, .023, .018, .009], 8, False)
        a.tube('iron', [(.083*s, .101, .457), (.171*s, -.048, .478),
                        (.137*s, -.196, .474), (0, -.349, .431)], .026)
    a.ring('black', (0, -.081, .456), .149, .034)
    a.ring(trim, (0, -.081, .489), .137, .014)
    a.gem(light, (0, -.081, .503), .101, .269, n=9)
    for i in range(8):
        t = i*pi/4
        a.stud((.152*sin(t), -.081+.152*cos(t), .489), .018, key=trim)
    a.spike(trim, (0, -.22, .466), (0, -.419, .411), .055)


def bracers(a, hero):
    knight = hero == 'knight'
    trim = 'gold' if knight else 'brass' if hero == 'king' else 'edge'
    for side in ('l', 'r'):
        a.attach('Vambrace_'+side, 'lowerarm.'+side)
        r = .175 if knight else .139
        a.turn('steel' if knight else 'iron', (0, 0, 0),
               [(.011, r), (.042, r+.013), (.144, r-.01), (.234, r-.02), (.258, r-.027)])
        for y, radius in ((.039, r+.018), (.234, r-.011)):
            a.band(trim, (0, y, 0), radius)
        if knight and side == 'r':
            for i in range(8):
                t = i*pi/4
                a.tube('aqua', [(rad*sin(u), h, rad*cos(u)) for rad, h, u in
                                ((.189, .05, t), (.177, .121, t), (.168, .145, t+.157),
                                 (.157, .22, t+.157))], .009, 6)
        if hero in ('minion', 'necro'):
            a.attach('Talons_'+side, 'hand.'+side)
            a.band('black', (0, .021, -.014), .124, .069)
            a.ring('aqua', (0, .047, -.014), .122, .009, Y, 18, 5)
            for k in range(-1, 2):
                x = .065*k
                a.tube('steel', [(x, .051, .068), (x, .13, .089),
                                 (x, .207, .041), (x, .228, -.022)],
                       [.028, .032, .017, .002], 6, False)
                a.gem('aqua', (x, .131, .114), .014, .061)


def warden(a):
    a.attach('SunCrest', 'head')
    ridge = [(0, .817, .635), (0, .937, .587), (0, 1.076, .484),
             (0, 1.14, .372), (0, 1.214, .213), (0, 1.236, .024),
             (0, 1.213, -.192), (0, 1.132, -.361), (0, 1.012, -.421)]
    a.tube('gold', ridge, [.018, .031, .037, .04, .043, .043, .036, .027, .009], 10, False)
    for s in (-1, 1):
        for x, y, z in ((.065, .68, .688), (.155, .665, .671), (.264, .67, .631),
                        (.389, .716, .521), (.509, .515, .393)):
            a.stud((s*x, y, z), .023, (s*x, .1, z))
    a.attach('MarkingGauntlet', 'hand.r', socket=('Socket_MarkHand', (0, .091, .207)))
    a.turn('steel', (0, 0, -.019), [(-.021, .121), (.015, .149), (.109, .157),
                                     (.176, .152), (.195, .129)], 16)
    for i in range(4):
        x = (i-1.5)*.067
        for j in range(3):
            p = (x, .169+.035*j, .061-.061*j)
            a.band('steel', p, .041, .062, (0, .52, -.86), 10)
            a.stud((x, p[1]+.032, p[2]+.019), .012, (0, .86, .52))
        a.tube('aqua', [(x, .192, .093), (x, .228, .028), (x, .264, -.036)], .007, 5)
    a.band('gold', (0, .091, .127), .116, .049, Z, 24)
    a.ring('aqua', (0, .091, .155), .085, .01)
    a.gem('aqua', (0, .091, .163), .047, .138)
    for i in range(6):
        t = tau*i/6
        a.tube('aqua', [(r*cos(t), .091+r*sin(t), .157) for r in (.06, .11)], .008, 6)


def wrapped(a, lo, hi, r, turns):
    a.band('hide', (0, (lo+hi)/2, 0), r, hi-lo)
    a.tube('hide', [(r*sin(tau*j/16), lo+(hi-lo)*j/(16*turns), r*cos(tau*j/16))
                    for j in range(turns*16+1)], .012, 6)
    for y in (lo, hi):
        a.band('brass', (0, y, 0), r+.019, .049)


def prybar(a):
    a.turn('iron', (0, 0, 0), [(-.596, .061), (-.48, .049), (.248, .056),
                                (.569, .067), (.72, .075)], 12, smooth=False)
    wrapped(a, -.215, .229, .064, 10)
    for y in (-.561, -.486, .573, .66):
        a.band('brass', (0, y, 0), .085, .048)
    a.spike('steel', (0, -.566, 0), (.071, -.84, 0), .078, 8)
    crook = [(0, .673, 0), (-.023, .762, 0), (-.089, .845, 0),
             (-.166, .877, 0), (-.256, .879, 0), (-.338, .841, 0)]
    a.tube('steel', crook, [.072, .083, .093, .099, .101, .093], 12, False)
    for s in (-1, 1):
        a.tube('edge', [(-.317, .851, .045*s), (-.398, .806, .058*s),
                        (-.452, .73, .067*s), (-.496, .627, .079*s)],
               [.055, .058, .043, .009], 7, False)
        a.tube('aqua', [(x, y, s*r) for (x, y, _), r in
                        zip(crook, (.074, .081, .092, .097, .099, .091))]
               + [(-.401, .795, .113*s), (-.46, .708, .102*s)], .011, 6)
        for j in range(3):
            h = .268+.094*j
            rune = [(-.028, h+.057, s*.059), (0, h, s*.063),
                    (.029, h+.065, s*.058), (0, h+.044, s*.063)]
            a.tube('black', rune, .014, 6)
            a.tube('aqua', [(x, y, z+s*.01) for x, y, z in rune], .006, 5)
    a.ring('brass', (-.186, .864, 0), .096, .014, Y, 18, 6)


def hood(a):
    a.attach('ThornCowl', 'head')
    # The flared rim turns inward to a pointed, backswept peak.
    levels = [(-.132, .613, .562, -.061, 1.17), (.016, .574, .573, -.055, 1.07),
              (.176, .523, .597, -.031, .91), (.366, .507, .597, -.009, .82),
              (.594, .531, .611, .018, .77), (.782, .509, .589, .053, .718),
              (.914, .432, .542, .065, .519), (1.015, .328, .45, .05, .28),
              (1.097, .243, .314, -.006, .107), (1.164, .154, .196, -.088, .052),
              (1.227, .091, .114, -.208, .034), (1.274, .013, .021, -.337, .019)]
    n = a.steps(48)
    rows = []
    for y, r, depth, z, opening in levels:
        row = []
        for i in range(n+1):
            t = opening+(tau-2*opening)*i/n
            fold = min(r*.12, .048)*cos(9*t+.72*y)
            row.append(((r+fold)*sin(t), y+.058*cos(3*t)*r,
                        z+(depth+fold)*cos(t)))
        rows.append(row)
    # Inset towards the skull. Reverse the azimuth for the inner surface only.
    p = np.array(rows)
    inset = p.copy()
    inset[:, :, 0] *= .948
    inset[:, :, 2] *= .947
    inset[:, :, 1] -= .02
    a.solid('violet', p, inset-p)
    for edge in (0, -1):
        hem = p[:, edge, :]
        a.tube('edge', hem, .022)
        a.tube('edge', p[:, 2 if edge == 0 else -3, :], .009, 6)
        for j in range(1, 7):
            v = Vector(hem[j])
            a.tube('edge', [v+Vector((.033*sin(t), .052*cos(t), .018))
                            for t in (tau*k/12 for k in range(12))], .006, 5, closed=True)
            a.gem('arcane', v+Vector((0, 0, .023)), .016, .054)
    a.tube('edge', rows[0], .014, 6)
    center = Vector((0, .746, -.276))
    a.ring('black', center, .751, .049, n=64, sides=10)
    for s in (-1, 1):
        a.ring('edge', center, .751+s*.044, .011, n=64, sides=5)
    a.ring('arcane', center+Vector((0, 0, .045)), .75, .012, n=64, sides=5)
    for i in range(15):
        t = pi*(i-1)/12
        direction = Vector((cos(t), sin(t), 0))
        a.spike('iron', center+.766*direction, center+(.988 if i % 2 else .899)*direction, .059)
        p = center+.746*direction+Vector((0, 0, .061))
        a.gem('aqua' if i % 2 else 'arcane', p, .049, .153, direction)
        a.spike('edge', center+.722*direction, center+.645*direction, .028, 5)


def staff(a):
    # Burls and winding root strands stop at the fingers.
    def trunk(t):
        return Vector((.057*sin(6.1*t)*min(1, abs(t)*2), t, .023*sin(9*t)))
    path = [trunk(-.689+1.968*i/36) for i in range(37)]
    a.tube('black', path, [.049+.009*cos(i*1.16)+.017*(i/36)**2 for i in range(37)], 11)
    for k in range(3):
        strand = []
        for i in range(43):
            t = .169+1.139*i/42
            angle = k*tau/3+t*9+.38*sin(11*t)
            strand.append(trunk(t)+Vector((.055*cos(angle), 0, .055*sin(angle))))
        a.tube('brass' if k == 0 else 'iron', strand, .012 if not k else .023, 6)
    for y in (-.627, -.188, .184, .814, 1.14, 1.237):
        a.band('gold', trunk(y), .084 if y < 1 else .107, .061)
    for s in (-1, 1):
        horn = [trunk(1.23), (.152*s, 1.302, 0), (.233*s, 1.405, .012),
                (.281*s, 1.567, .023), (.263*s, 1.733, .023), (.183*s, 1.884, .011)]
        a.tube('black', horn, [.068, .068, .071, .058, .045, .008], 10, False)
        a.spike('gold', horn[-2], (.142*s, 1.924, 0), .048)
        a.tube('gold', [(.034*s, 1.265, .068), (.116*s, 1.368, .067),
                        (.158*s, 1.47, .052), (.21*s, 1.565, .068),
                        (.278*s, 1.594, .067)], .017, 7)
        a.gem('aqua', (.268*s, 1.568, .079), .044, .126)
        a.spike('iron', (.251*s, 1.477, 0), (.396*s, 1.688, 0), .048)
    a.ring('gold', (0, 1.617, -.056), .211, .015)
    a.gem('arcane', (0, 1.62, 0), .148, .496, n=8)
    a.gem('aqua', (0, 1.62, .136), .038, .215)
    a.gem('aqua', (0, 1.968, 0), .039, .11)


def crown(a):
    a.attach('CrownHelm', 'head')
    a.turn('iron', (0, 0, 0), [(.492, .512), (.55, .52), (.756, .481),
                                (.867, .427), (.96, .322), (1.012, .163)], 32)
    for y, r in ((.514, .531), (.795, .483), (.927, .384)):
        a.band('brass', (0, y, 0), r, .044, n=32)
    for i in range(12):
        t = i*pi/6
        d = Vector((sin(t), 0, cos(t)))
        p = d*.418+Vector((0, .811, 0))
        q = d*(.556+.04*(i % 2))+Vector((0, (1.411, 1.163, 1.239)[i % 3], 0))
        a.spike('iron', p, q, .132, 7)
        a.tube('gold', [p+.071*d, p.lerp(q, .22)+.12*d, q], [.022, .026, .003], 5, False)
        a.gem('brass', p+.074*d, .046, .142)
    for s in (-1, 1):
        horn = [(s*x, y, z) for x, y, z in
                ((.417, .646, 0), (.558, .673, -.042), (.694, .761, -.108),
                 (.791, .913, -.166), (.816, 1.085, -.189), (.764, 1.261, -.174),
                 (.681, 1.362, -.127))]
        radii = [.139, .132, .117, .099, .069, .038, .004]
        a.tube('black', horn, radii, 12)
        for j in range(1, 6):
            a.band('brass', horn[j], radii[j]+.009, .042,
                   Vector(horn[j+1])-Vector(horn[j-1]), 12)
        a.tube('iron', [(s*.382, .565, .261), (s*.364, .345, .273),
                        (s*.311, .128, .299), (s*.271, -.014, .294)],
               [.115, .107, .078, .021], 8, False)
        for key, h, r in (('black', .367, .078), ('brass', .456, .037), ('ember', .378, .023)):
            z = .527 if key == 'ember' else .463
            a.tube(key, [(.038*s, h, z+.025), (.17*s, h+.035, z),
                         (.326*s, h+.094, z-.087)], [r*.63, r, r*.63], 8)
    # A dark recessed faceplate with separate raised bars leaves real visor slots.
    def grille(u, v):
        return (.322*u*(.68+.32*v), -.054+.387*v+.097*u*u, .49-.121*u*u+.016*v)
    surface = [[grille(i/8, j/4) for i in range(-8, 9)] for j in range(5)]
    a.solid('black', surface, (0, 0, -.064))
    for edge in (0, -1):
        a.tube('brass', surface[edge], .022)
    for i in range(-4, 5):
        row = [Vector(grille(i/4, v))+Vector((0, 0, .014)) for v in (0, .5, 1)]
        a.tube('steel', row, [.012, .018, .026], 6, False)
        a.stud(row[-1], .017, key='brass')
    a.gem('gold', (0, .647, .519), .116, .476, n=4)
    a.gem('ember', (0, .665, .612), .055, .19)


def shield(a, pose):
    a.attach('BossShield', 'lowerarm.l', mount(pose['lowerarm.l'], (.623, .745, .314), 26, 0))
    outline = [(0, -.694), (.261, -.468), (.459, -.233), (.536, .102),
               (.527, .323), (.305, .375), (0, .493), (-.305, .375),
               (-.527, .323), (-.536, .102), (-.459, -.233), (-.261, -.468)]
    a.rings('iron', [[(x*r, y*r, z) for x, y in outline] for r, z in
                     ((.935, -.081), (1, -.048), (1, .063), (.961, .099),
                      (.875, .111), (.44, .157), (.128, .189))], False)
    for radius, wire, mat in ((.974, .041, 'brass'), (.865, .012, 'gold')):
        a.tube(mat, [(x*radius, y*radius, .102) for x, y in outline], wire, 8, closed=True)
    for p, q in zip(outline, outline[1:]+outline[:1]):
        for t in (0, .5):
            x, y = Vector(p).lerp(Vector(q), t)
            a.stud((x*.973, y*.973, .138), .022, key='edge')
    for i in range(-2, 3):
        p = (i*.202, .418-abs(i)*.046, .029)
        a.spike('gold', p, (i*.25, .799 if not i else .654-.037*abs(i), .054), .119)
        a.gem('ember', (p[0], p[1]+.064, .144), .026, .091)
    for s in (-1, 1):
        for v in (-1, 1):
            a.tube('brass', [(0, 0, .195), (s*.245, v*.139, .151),
                             (s*.418, v*.236, .109)], [.043, .027, .013], 7)
        a.tube('hide', [(s*.122, -.157, -.061), (s*.122, -.087, -.241),
                        (s*.122, .089, -.241), (s*.122, .159, -.061)], .038)
    a.spike('brass', (0, -.167, .165), (0, -.619, .121), .079)
    a.ring('brass', (0, 0, .176), .226, .038)
    a.ring('gold', (0, 0, .202), .171, .014)
    a.gem('ember', (0, 0, .233), .163, .341, Z, 10)


def mace(a, pose):
    bone = pose['handslot.r']
    a.attach('WarMace', 'handslot.r', mount(bone, bone.translation, 5, 34))
    a.turn('iron', (0, 0, 0), [(-.318, .067), (-.267, .049), (.611, .058),
                                (.729, .138), (.84, .182), (1.099, .154), (1.148, .093)], 16)
    wrapped(a, -.244, .173, .059, 8)
    for y, r in ((-.301, .084), (.613, .091), (.756, .171), (1.09, .178)):
        a.band('brass', (0, y, 0), r, .061)
    for i in range(8):
        t = i*pi/4
        d, side = Vector((cos(t), 0, sin(t))), Vector((sin(t), 0, -cos(t)))
        # Forged flanges with broad roots, ridged cheeks and a tapered cutting land.
        rows = []
        for y, radius, w in ((.689, .18, .032), (.811, .322, .056), (.965, .427, .063),
                             (1.047, .388, .059), (1.126, .208, .03)):
            rows.append([Vector((0, y, 0))+d*r+side*b for r, b in
                         ((.119, -w), (radius*.82, -w*.67), (radius, 0),
                          (radius*.82, w*.67), (.119, w))])
        a.rings('steel', rows, False)
        a.tube('edge', [row[2] for row in rows], .013, 5)
    a.spike('brass', (0, 1.108, 0), (0, 1.413, 0), .115, 8)
    a.gem('ember', (0, -.364, 0), .075, .155)


def design(hero, pose, base_tris):
    # Select tessellation before unwrapping. Only curved detail density changes.
    for quality in (1., .85, .7, .55, 1.25, 1.5):
        a = Equipment(quality)
        a.attach('Mantle', 'chest')
        cloak(a, hero)
        shoulders(a, hero)
        breastplate(a, hero)
        bracers(a, hero)
        if hero == 'knight':
            warden(a)
        elif hero == 'minion':
            a.attach('SiegePrybar', 'hand.r', grip(pose))
            prybar(a)
        elif hero == 'necro':
            hood(a)
            a.attach('ArcaneStaff', 'hand.r', grip(pose), ('Socket_CastTip', (0, 1.62, 0)))
            staff(a)
        else:
            crown(a)
            mace(a, pose)
            shield(a, pose)
        total = base_tris+len(a.faces)
        if 22000 <= total <= 38000:
            print(f'{hero}: {total} triangles including {base_tris} source', flush=True)
            return a
    raise ValueError(f'No tessellation fits {hero}')


def unwrap(a, coverage):
    """Pack disjoint charts on even pixels with gutters at both resolutions."""
    charts = sorted(a.charts, key=lambda c: -min(c[2]))
    area = sum(w*h for _, _, (w, h) in charts)
    scale = 1024*(coverage/area)**.5
    uv = np.zeros((len(a.faces), 3, 2), np.float32)
    # Long strips lie horizontally. Each chart owns four extra ORM pixels per side.
    for _ in range(64):
        x = y = row_height = 0
        for start, coords, (w, h) in charts:
            if w < h:
                w, h = h, w
                coords = coords[..., ::-1]
            width, height = max(3, ceil(w*scale)), max(3, ceil(h*scale))
            if x+width+8 > 1024:
                x, y, row_height = 0, y+row_height, 0
            if width+8 > 1024 or y+height+8 > 1024:
                break
            uv[start:start+len(coords)] = ((x+4, y+4)+coords*(width, height))/1024
            row_height = max(row_height, height+8)
            x += width+8
        else:
            return uv
        scale *= .955
    raise ValueError('UV atlas does not fit')


def setup_cycles():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'OPTIX'
    prefs.get_devices()
    for device in prefs.devices:
        device.use = device.type == 'OPTIX'
    devices = [d.name for d in prefs.devices if d.use and d.type == 'OPTIX']
    check(devices, 'An NVIDIA Cycles OptiX device is required')
    print('Cycles OptiX', devices, flush=True)
    scene.cycles.device = 'GPU'
    scene.cycles.seed = 31
    scene.cycles.use_denoising = False
    bake = scene.render.bake
    bake.use_clear = True
    bake.use_selected_to_active = False
    bake.margin_type = 'EXTEND'
    bake.normal_space = 'TANGENT'
    bake.normal_r, bake.normal_g, bake.normal_b = 'POS_X', 'POS_Y', 'POS_Z'
    return scene


def source_material(key):
    """Return bake target and three independent output shaders for one swatch."""
    code, rough, metal = SWATCH[key]
    color = np.array([int(code[k:k+2], 16)/255 for k in (0, 2, 4)])
    color = np.where(color <= .04045, color/12.92, ((color+.055)/1.055)**2.4)
    mat = bpy.data.materials.new('Source_'+key)
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()

    def node(kind):
        return tree.nodes.new('ShaderNode'+kind)

    def connect(value, socket):
        if isinstance(value, bpy.types.NodeSocket):
            tree.links.new(value, socket)
        else:
            socket.default_value = value

    def math(op, *args):
        m = node('Math')
        m.operation = op
        for i, value in enumerate(args):
            connect(value, m.inputs[i])
        return m.outputs[0]

    def mad(x, scale, bias):
        return math('MULTIPLY_ADD', x, scale, bias)

    def emit(c):
        shader = node('Emission')
        connect(c, shader.inputs['Color'])
        return shader.outputs[0]

    position = node('TexCoord').outputs['Object']

    def noise(scale, stretch=(1, 1, 1)):
        mapping = node('VectorMath')
        mapping.operation = 'MULTIPLY'
        connect(position, mapping.inputs[0])
        connect(stretch, mapping.inputs[1])
        tex = node('TexNoise')
        connect(mapping.outputs[0], tex.inputs['Vector'])
        connect(scale, tex.inputs['Scale'])
        connect(3., tex.inputs['Detail'])
        return tex.outputs['Fac']

    mottling = noise(11.)
    grain = noise(74.)
    if key in CLOTH:
        xyz = node('SeparateXYZ')
        connect(position, xyz.inputs[0])
        x, y, z = (xyz.outputs[i] for i in range(3))
        warp = math('SINE', mad(x, 493., mad(z, 211., mad(y, 119., grain))))
        weft = math('SINE', mad(z, 447., mad(x, -235., mad(y, 309., grain))))
        relief = mad(math('MULTIPLY', warp, weft), .165, grain)
        distance = .00068
    elif key == 'hide':
        pores = node('TexVoronoi')
        pores.feature = 'DISTANCE_TO_EDGE'
        connect(position, pores.inputs['Vector'])
        connect(108., pores.inputs['Scale'])
        relief = mad(noise(62., (1.5, .72, 2.3)), .69, pores.outputs['Distance'])
        distance = .0011
    else:
        hammer = node('TexVoronoi')
        connect(position, hammer.inputs['Vector'])
        connect(46., hammer.inputs['Scale'])
        scratch = math('MAXIMUM', 0., mad(noise(25., (.32, 6.4, 2.)), 4., -2.41))
        relief = mad(hammer.outputs['Distance'], .46, mad(scratch, -.21, mad(grain, .28, 0.)))
        distance = .00094

    point = node('NewGeometry').outputs['Pointiness']
    wear = mad(point, 3.8, mad(mottling, .47, -1.635))
    ramp = node('ValToRGB')
    connect(wear, ramp.inputs['Fac'])
    ramp.color_ramp.elements[0].color = (*(.66*color), 1)
    ramp.color_ramp.elements[1].color = (*np.minimum(1., color*1.23+.028*metal), 1)
    ramp.color_ramp.elements.new(.55).color = (*color, 1)
    bump = node('Bump')
    connect(.38, bump.inputs['Strength'])
    connect(distance, bump.inputs['Distance'])
    connect(relief, bump.inputs['Height'])
    bsdf = node('BsdfPrincipled')
    connect(bump.outputs['Normal'], bsdf.inputs['Normal'])

    # Evaluate short-distance hemispherical AO only. No lamps, world or direct pass.
    ao = node('AmbientOcclusion')
    ao.samples = 16
    connect(.19, ao.inputs['Distance'])
    orm = node('CombineXYZ')
    connect(math('MAXIMUM', .15, ao.outputs['AO']), orm.inputs[0])
    connect(mad(grain, .094, rough-.047), orm.inputs[1])
    connect(metal, orm.inputs[2])
    passes = {'Albedo': emit(ramp.outputs['Color']), 'Normal': bsdf.outputs[0],
              'ORM': emit(orm.outputs[0])}
    output = node('OutputMaterial')
    target = node('TexImage')
    tree.nodes.active = target
    return mat, target, output, passes


def rgb_png(image, srgb):
    """Lossless RGB8 PNG, converting float scene-linear albedo to sRGB exactly once."""
    w, h = image.size
    pixels = np.empty(w*h*4, np.float32)
    image.pixels.foreach_get(pixels)
    rgb = np.clip(pixels.reshape(h, w, 4)[::-1, :, :3], 0., 1.)
    check(np.isfinite(rgb).all() and rgb.std() > .001, f'Empty or invalid bake: {image.name}')
    if srgb:
        rgb = np.where(rgb <= .0031308, rgb*12.92, 1.055*rgb**(1/2.4)-.055)
    rows = np.rint(rgb*255).astype(np.uint8).reshape(h, 3*w)
    # Select Sub or Up per row using signed residual magnitudes.
    sub = rows.copy()
    sub[:, 3:] -= rows[:, :-3]
    up = rows.copy()
    up[1:] -= rows[:-1]
    use_up = (np.abs(up.view(np.int8).astype(np.int16)).sum(axis=1)
              < np.abs(sub.view(np.int8).astype(np.int16)).sum(axis=1))
    filtered = np.empty((h, 1+3*w), np.uint8)
    filtered[:, 0] = 1+use_up
    filtered[:, 1:] = np.where(use_up[:, None], up, sub)

    def chunk(tag, data):
        return struct.pack('>I', len(data))+tag+data+struct.pack('>I', zlib.crc32(tag+data))
    ihdr = struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)
    return (PNG+chunk(b'IHDR', ihdr)+(chunk(b'sRGB', b'\0') if srgb else b'')
            +chunk(b'IDAT', zlib.compress(filtered.tobytes(), 9))+chunk(b'IEND', b''))


def bake_atlas(a, pose, coverage):
    scene = setup_cycles()
    uv = unwrap(a, coverage)
    keys = np.array(a.keys)
    faces = np.array(a.faces)
    opaque = ~np.isin(keys, list(GLOW))
    parts = np.array(a.parts)
    positions = np.array(a.vertices)
    posed = np.empty_like(positions)
    rotations = {}
    for name, (bone, local, _) in a.mounts.items():
        frame = np.array(pose[bone] @ local)
        ids = np.unique(faces[parts == name])
        posed[ids] = positions[ids] @ frame[:3, :3].T + frame[:3, 3]
        rotations[name] = frame[:3, :3]

    # The two conversions are proper rotations. Keep the exact bake topology.
    axes = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]])
    ids, remap = np.unique(faces[opaque].ravel(), return_inverse=True)
    mesh = bpy.data.meshes.new('Atlas')
    mesh.from_pydata((posed[ids] @ axes.T).tolist(), [], remap.reshape(-1, 3).tolist())
    mesh.polygons.foreach_set('use_smooth', np.array(a.smooth, dtype=bool)[opaque])
    palette, indices = np.unique(keys[opaque], return_inverse=True)
    materials = [source_material(str(key)) for key in palette]
    for mat, *_ in materials:
        mesh.materials.append(mat)
    mesh.polygons.foreach_set('material_index', indices.astype(np.int32))
    layer = mesh.uv_layers.new(name='UVMap')
    layer.data.foreach_set('uv', uv[opaque].ravel())
    mesh.update()
    obj = bpy.data.objects.new('BakeEquipment', mesh)
    scene.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)

    images = {}
    for label, size in MAPS.items():
        img = bpy.data.images.new(label, size, size, alpha=False, float_buffer=True)
        img.colorspace_settings.name = 'Non-Color'
        for mat, target, output, passes in materials:
            target.image = img
            mat.node_tree.links.new(passes[label], output.inputs['Surface'])
            mat.node_tree.nodes.active = target
        scene.cycles.samples = 2
        scene.render.bake.margin = 3 if label == 'ORM' else 6
        result = bpy.ops.object.bake(type='NORMAL' if label == 'Normal' else 'EMIT')
        check('FINISHED' in result, f'Bake failed: {label}')
        images[label] = rgb_png(img, label == 'Albedo')
        print(label, len(images[label]), 'bytes', flush=True)

    mesh.calc_tangents(uvmap=layer.name)
    normals = np.zeros((len(faces), 3, 3), np.float32)
    tangent = np.zeros((len(faces), 3, 4), np.float32)
    for data, field, dest, width in ((mesh.corner_normals, 'vector', normals, 3),
                                     (mesh.loops, 'tangent', tangent, 3),
                                     (mesh.loops, 'bitangent_sign', tangent, 1)):
        flat = np.empty(len(mesh.loops)*width, np.float32)
        data.foreach_get(field, flat)
        if width == 1:
            dest[opaque, :, 3] = -flat.reshape(-1, 3)  # V flips in glTF
        else:
            dest[opaque, :, :3] = flat.reshape(-1, 3, 3) @ axes
    for name, rotation in rotations.items():
        mask = opaque & (parts == name)
        normals[mask] = normals[mask] @ rotation
        tangent[mask, :, :3] = tangent[mask, :, :3] @ rotation
    # Crystals are flat shaded and have no atlas dependency.
    p, q, r = positions[faces[~opaque]].transpose(1, 0, 2)
    cross = np.cross(q-p, r-p)
    normals[~opaque] = (cross/np.linalg.norm(cross, axis=1, keepdims=True))[:, None, :]
    uv[..., 1] = 1-uv[..., 1]
    return images, normals, tangent, uv


TABLES = ('bufferViews', 'accessors', 'images', 'samplers', 'textures', 'materials', 'meshes', 'nodes')


def fragment(a, name, images, normals, tangent, uv):
    """Encode a static glTF fragment directly, preserving PNG bytes and tangent signs."""
    doc = {key: [] for key in TABLES}
    doc.update(scenes=[{'nodes': []}], extensionsUsed=[EMISSION])
    buf = bytearray()

    def view(data, target=None):
        buf.extend(b'\0'*(-len(buf) % 4))
        v = {'buffer': 0, 'byteOffset': len(buf), 'byteLength': len(data)}
        if target:
            v['target'] = target
        doc['bufferViews'].append(v)
        buf.extend(data)
        return len(doc['bufferViews'])-1

    def accessor(data, position=False):
        index = data.ndim == 1
        dtype = '<u2' if index and data.max() < 65536 else '<u4' if index else '<f4'
        data = np.ascontiguousarray(data, dtype=dtype)
        ac = {'bufferView': view(data.tobytes(), 34963 if index else 34962),
              'count': len(data), 'type': 'SCALAR' if index else f'VEC{data.shape[1]}',
              'componentType': {'<u2': 5123, '<u4': 5125, '<f4': 5126}[dtype]}
        if position:
            ac.update(min=data.min(axis=0).tolist(), max=data.max(axis=0).tolist())
        doc['accessors'].append(ac)
        return len(doc['accessors'])-1

    doc['samplers'].append({'magFilter': 9729, 'minFilter': 9987, 'wrapS': 33071, 'wrapT': 33071})
    for i, label in enumerate(MAPS):
        doc['images'].append({'name': name+'_'+label, 'mimeType': 'image/png',
                              'bufferView': view(images[label])})
        doc['textures'].append({'source': i, 'sampler': 0})
    for family in ('Metalwork', 'Cloth'):
        doc['materials'].append({'name': name+'_'+family, 'doubleSided': family == 'Cloth',
                                 'pbrMetallicRoughness': {'baseColorTexture': {'index': 0},
                                                          'metallicRoughnessTexture': {'index': 2}},
                                 'normalTexture': {'index': 1}, 'occlusionTexture': {'index': 2}})
    lights = sorted(set(a.keys) & GLOW.keys())
    doc['materials'].extend(glow(key) for key in lights)
    groups = np.array([2+lights.index(k) if k in lights else int(k in CLOTH) for k in a.keys])
    positions = np.array(a.vertices, np.float32)[np.array(a.faces)]
    parts = np.array(a.parts)
    mounts = {}
    for part, (bone, local, socket) in a.mounts.items():
        root = len(doc['nodes'])
        mounts[root] = bone
        doc['scenes'][0]['nodes'].append(root)
        q = local.to_quaternion().normalized()
        parent = {'name': part, 'children': [root+1], 'translation': list(local.translation),
                  'rotation': [q.x, q.y, q.z, q.w]}
        doc['nodes'].append(parent)
        doc['nodes'].append({'name': part+'_Mesh', 'mesh': len(doc['meshes'])})
        if socket:
            parent['children'].append(len(doc['nodes']))
            doc['nodes'].append({'name': socket[0], 'translation': list(socket[1])})
        primitives = []
        doc['meshes'].append({'name': part, 'primitives': primitives})
        for group in np.unique(groups[parts == part]):
            mask = (parts == part) & (groups == group)
            fields = {'POSITION': positions, 'NORMAL': normals}
            if group < 2:
                fields.update(TANGENT=tangent, TEXCOORD_0=uv)
            # Weld only corners with identical normals, tangent frames and UVs.
            data = np.concatenate([v[mask] for v in fields.values()], axis=2)
            unique, inverse = np.unique(data.reshape(-1, data.shape[2]), axis=0, return_inverse=True)
            attrs = {}
            start = 0
            for attr, field in fields.items():
                end = start+field.shape[2]
                attrs[attr] = accessor(unique[:, start:end], attr == 'POSITION')
                start = end
            primitives.append({'attributes': attrs, 'indices': accessor(inverse.ravel()),
                               'material': int(group)})
    return doc, buf, mounts


def append_equipment(doc, buf, extra, geo, mounts):
    """Relocate a dense, static, embedded fragment without changing any KayKit indices."""
    offsets = {k: len(doc.setdefault(k, [])) for k in TABLES}
    buf.extend(b'\0'*(-len(buf) % 4))
    for v in extra['bufferViews']:
        v['byteOffset'] = v.get('byteOffset', 0)+len(buf)
    buf.extend(geo)
    for ac in extra['accessors']:
        ac['bufferView'] += offsets['bufferViews']
    for image in extra['images']:
        image['bufferView'] += offsets['bufferViews']
    for tex in extra['textures']:
        tex['source'] += offsets['images']
        if 'sampler' in tex:
            tex['sampler'] += offsets['samplers']
    for mat in extra['materials']:
        for section in (mat, mat.get('pbrMetallicRoughness', {})):
            for key, value in section.items():
                if key.endswith('Texture'):
                    value['index'] += offsets['textures']
    for mesh in extra['meshes']:
        for p in mesh['primitives']:
            for attr in p['attributes']:
                p['attributes'][attr] += offsets['accessors']
            p['indices'] += offsets['accessors']
            p['material'] += offsets['materials']
    joints = {doc['nodes'][i]['name']: doc['nodes'][i] for i in doc['skins'][0]['joints']}
    for i, node in enumerate(extra['nodes']):
        if 'mesh' in node:
            node['mesh'] += offsets['meshes']
        if 'children' in node:
            node['children'] = [j+offsets['nodes'] for j in node['children']]
        if i in extra['scenes'][0]['nodes']:
            joints[mounts[i]].setdefault('children', []).append(i+offsets['nodes'])
    for key in TABLES:
        doc[key].extend(extra[key])
    for key in ('extensionsUsed', 'extensionsRequired'):
        if key in extra:
            doc[key] = sorted(set(doc.get(key, [])) | set(extra[key]))


def measure(doc, buf):
    """Whole default scene, including floating regalia, shield and weapons."""
    tris = 0
    bottom, top = np.inf, -np.inf
    active = frames(doc)
    for i, frame in active.items():
        node = doc['nodes'][i]
        if 'mesh' not in node:
            continue
        for prim in doc['meshes'][node['mesh']]['primitives']:
            attrs = prim['attributes']
            points = values(doc, buf, attrs['POSITION'])
            indices = values(doc, buf, prim['indices']).ravel()
            check(prim.get('mode', 4) == 4 and len(indices) % 3 == 0
                  and indices.max() < len(points), 'Invalid triangle indices')
            for attr, idx in attrs.items():
                data = values(doc, buf, idx)
                check(len(data) == len(points) and np.isfinite(data).all(), f'Invalid {attr}')
            y = points @ np.array(frame)[1, :3]+frame[1][3]
            bottom, top = min(bottom, y.min()), max(top, y.max())
            tris += len(indices)//3
    return tris, float(bottom), float(top)


def validate(path, hero, src, raw):
    name, _, height = HEROES[hero]
    doc, buf = read_glb(path)
    size = path.stat().st_size
    check(size <= LIMIT, f'{size} bytes exceeds 14 MB')
    metadata = json.dumps(doc).lower()
    check(not any(tag in metadata for tag in ('meshopt', 'draco', 'webp')), 'Forbidden codec')
    check(EMISSION in doc.get('extensionsUsed', []), 'Missing emission extension')
    for v in doc['bufferViews']:
        check(v['buffer'] == 0 and 0 <= v.get('byteOffset', 0) <= len(buf)-v['byteLength'],
              'Invalid buffer view')
    check(buf[:len(raw)] == raw, 'Source binary changed')
    for key in ('accessors', 'bufferViews', 'images', 'textures', 'samplers'):
        check(doc[key][:len(src[key])] == src[key], f'Source {key} changed')
    check(doc['skins'] == src['skins'] and doc['animations'] == src['animations'],
          'Skin or animation changed')
    joints = doc['skins'][0]['joints']
    expected = ({'Idle', 'Jump_Idle', 'Cheer'} if hero == 'knight'
                else {'Idle_Combat', 'Running_A', 'Hit_A'})
    check(len(joints) == len(set(joints)) == 41 and
          {a['name'] for a in doc['animations']} == expected, 'Unexpected rig or clips')
    nodes = doc['nodes']
    active = frames(doc)
    for i, original in enumerate(src['nodes']):
        node = nodes[i]
        if i in joints:
            before = {k: v for k, v in original.items() if k != 'children'}
            after = {k: v for k, v in node.items() if k != 'children'}
            check(i in active and before == after and
                  [j for j in node.get('children', []) if j < len(src['nodes'])]
                  == original.get('children', []), f'Joint changed: {i}')
        if 'skin' in original:
            check(i in active and node['skin'] == original['skin']
                  and doc['meshes'][node['mesh']] == src['meshes'][original['mesh']],
                  f'Skinned mesh changed: {i}')
        if hero != 'knight' and original['name'].endswith('_Helmet'):
            check('mesh' not in node, 'Helmet still attached')
    check({nodes[i]['mesh'] for i in active if 'mesh' in nodes[i]} == set(range(len(doc['meshes']))),
          'Orphan mesh')

    def find(label):
        matches = [i for i, n in enumerate(nodes) if n.get('name') == label]
        check(len(matches) == 1 and matches[0] in active, f'Missing or duplicate {label}')
        return matches[0]

    paths = {'knight': [('hand.r', 'MarkingGauntlet', 'Socket_MarkHand')],
             'minion': [('hand.r', 'SiegePrybar')],
             'necro': [('hand.r', 'ArcaneStaff', 'Socket_CastTip')],
             'king': [('lowerarm.l', 'BossShield'), ('handslot.r', 'WarMace')]}
    for chain in paths[hero]:
        for parent, child in zip(chain, chain[1:]):
            check(find(child) in nodes[find(parent)]['children'], f'Wrong parent for {child}')
        anchor = find(chain[1])
        check(any('mesh' in nodes[c] for c in nodes[anchor]['children']), 'Empty mount')
        if chain[1] in ('SiegePrybar', 'ArcaneStaff', 'WarMace'):
            check((active[anchor].translation-active[find('handslot.r')].translation).length < 1e-5,
                  'Grip is off the right hand slot')

    check(len(doc['images']) == len(src['images'])+3, 'Expected one three-map atlas')
    for i, img in enumerate(doc['images']):
        view = doc['bufferViews'][img['bufferView']]
        start = view.get('byteOffset', 0)
        check(img['mimeType'] == 'image/png' and 'uri' not in img and
              buf[start:start+8] == PNG and buf[start+12:start+16] == b'IHDR', 'Expected PNG')
        if i >= len(src['images']):
            label = list(MAPS)[i-len(src['images'])]
            res = MAPS[label]
            check(img['name'] == name+'_'+label and
                  struct.unpack_from('>IIBB', buf, start+16) == (res, res, 8, 2),
                  f'Invalid RGB8 map: {label}')
    first = len(src['textures'])
    for j in range(3):
        tex = doc['textures'][first+j]
        check(tex['source'] == len(src['images'])+j and tex['sampler'] == len(src['samplers']),
              'Texture relocation error')
    for j, mat in enumerate(doc['materials'][len(src['materials']):]):
        pbr = mat['pbrMetallicRoughness']
        if j < 2:
            check(pbr['baseColorTexture']['index'] == first and mat['normalTexture']['index'] == first+1
                  and pbr['metallicRoughnessTexture']['index'] == mat['occlusionTexture']['index'] == first+2
                  and (j == 0 or mat['doubleSided']), 'Broken equipment PBR links')
        else:
            check(mat['extensions'][EMISSION]['emissiveStrength'] > 1 and
                  'baseColorTexture' not in pbr, 'Invalid glow')
    count, low, high = measure(doc, buf)
    check(22000 <= count <= 38000, f'{count} triangles')
    check(abs(low) < 1e-5 and abs(high-low-height) <= .0005, f'Y bounds {low}, {high}')
    print(f'PASS {name}: {count} tris, {size:,} bytes, {high-low:.4f} m, 41 joints', flush=True)


def build(hero):
    name, source, height = HEROES[hero]
    folder = ROOT/'godot/assets'/('enemies' if hero == 'king' else 'characters')
    folder.mkdir(parents=True, exist_ok=True)
    src, raw = read_glb(ROOT/'src/assets'/(source+'.glb'))
    base = copy.deepcopy(src)
    if hero != 'knight':
        drop_helmet(base, hero)
    pose = combat_pose(base, raw, hero)
    a = design(hero, pose, measure(base, raw)[0])
    # If a noisy atlas exceeds the cap, repack and rebake at lower coverage.
    # Keep full RGB8 resolution, lossless compression and the entire source buffer.
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        path = Path(tmp)/(name+'.glb')
        for coverage in (.56, .39, .26):
            doc, buf = copy.deepcopy(base), raw.copy()
            append_equipment(doc, buf, *fragment(a, name, *bake_atlas(a, pose, coverage)))
            _, lo, hi = measure(doc, buf)
            scale = height/(hi-lo)
            root = doc['nodes'][doc['scenes'][0]['nodes'][0]]
            root.update(name=name, scale=[scale]*3, translation=[0, -lo*scale, 0])
            write_glb(path, doc, buf)
            if path.stat().st_size <= LIMIT:
                break
            print('Oversize atlas:', path.stat().st_size, flush=True)
        validate(path, hero, src, raw)
        path.replace(folder/path.name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--only', choices=list(HEROES), nargs='+', default=list(HEROES))
    args = parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])
    cache = ROOT/'.cache'
    cache.mkdir(exist_ok=True)
    os.environ.setdefault('OPTIX_CACHE_PATH', str(cache))
    for hero in dict.fromkeys(args.only):
        build(hero)


if __name__ == '__main__':
    main()
