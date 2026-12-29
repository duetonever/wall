"""Phase R2 | 拆东墙 | Tier 2 parapet, Blender 5.3.1 / Cycles OptiX.

blender -b --factory-startup --python-exit-code 1 --python scripts/blender/build_realistic_bricks.py -- --only bricks qa

Default builds all nine GLBs. Use --only qa to inspect existing exports, or
--only masonry_brick_v2 for a single asset. No downloads or companion modules.
Model in metres, Blender XYZ = Godot X,-Z,Y. Exterior is Blender +Y.
"""

import argparse
from copy import deepcopy
import json
import os
import random
import struct
import sys
import zlib
from math import cos, pi, radians, sin
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector


ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'godot/assets/props'
MAPS = ROOT / 'godot/assets/third_party/polyhaven/textures'
SHEET = ROOT / 'docs/renders/godot/tactical_bricks_sheet.png'
os.environ.setdefault('OPTIX_CACHE_PATH', str(ROOT / '.cache'))

# wall_contract.gd, default six-column bay
BAY, COLS, H, D, PROJECTION = 4.65, 6, 0.54, 1.03, 0.42
W = BAY / COLS
A, B, C, HALF = 'masonry_brick', 'masonry_brick_v2', 'masonry_brick_v3', 'masonry_brick_half'
KEY, LEDGE, CHARGE, HEAVY, ICE = 'brick_keystone', 'brick_overhang', 'brick_charge', 'brick_heavy', 'brick_ice_rune'
ASSETS = (A, B, C, HALF, KEY, LEDGE, CHARGE, HEAVY, ICE)
SIZE, LIMIT = 1024, 4_500_000
CASTLE, SLATE, BROKEN = 'castle_brick_01', 'castle_wall_slates', 'castle_brick_broken_06'
MOSS, RUSTIC, CLIFF = 'mossy_brick', 'rustic_stone_wall_02', 'cliff_side'
GLOW = {KEY: ((0.015, 0.86, 1.0), 3.0), CHARGE: ((1.0, 0.125, 0.008), 4.0),
        ICE: ((0.14, 0.62, 1.0), 2.2)}


def dimensions(name):
    return (W / 2 if name == HALF else W, H, D + (PROJECTION if name == LEDGE else 0))


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'OPTIX'
    prefs.get_devices()
    for device in prefs.devices:
        device.use = device.type == 'OPTIX'
    gpus = [d.name for d in prefs.devices if d.use]
    require(gpus, 'Cycles needs a working OptiX GPU for the R2 bake and showcase')
    print('[R2] OptiX', gpus, flush=True)
    scene.cycles.device = 'GPU'
    scene.cycles.seed = 231
    scene.cycles.use_animated_seed = False
    scene.cycles.max_bounces = 4
    scene.cycles.diffuse_bounces = 2
    scene.cycles.glossy_bounces = 2
    return scene


def select(objects):
    bpy.ops.object.select_all(action='DESELECT')
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]


def apply(obj, mod):
    select([obj])
    name = mod.name
    require('FINISHED' in bpy.ops.object.modifier_apply(modifier=name), name)


def triangles(obj):
    return sum(len(f.vertices) - 2 for f in obj.data.polygons)


def solid(label, vertices, faces, bevel=0):
    """Closed mesh in common coordinates, with planar chisel cuts, never rounded subsurf."""
    mesh = bpy.data.meshes.new(label)
    mesh.from_pydata(vertices, [], faces)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    if bevel:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=1,
                        affect='EDGES', clamp_overlap=True)
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    obj = bpy.data.objects.new(label, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def prism(label, profile, low, high, bevel=0, axis=1):
    """Sweep an XZ profile in depth, or an XY profile in height."""
    points = [(x, t, v) if axis == 1 else (x, v, t)
              for t in (low, high) for x, v in profile]
    n = len(profile)
    faces = [list(range(n)), list(range(n, 2*n))]
    for i in range(n):
        j = (i + 1) % n
        faces.append((i, j, j+n, i+n))
    return solid(label, points, faces, bevel)


def rect(left, right, bottom, top):
    return [(left, bottom), (right, bottom), (right, top), (left, top)]


def bounds(obj):
    xyz = np.array([v.co[:] for v in obj.data.vertices])
    return xyz.min(0), xyz.max(0)


def fit(obj, target):
    lo, hi = bounds(obj)
    start, end = target
    for v in obj.data.vertices:
        v.co = start + (np.array(v.co[:]) - lo) * (end - start) / (hi - lo)
    obj.data.update()


def scan_uv(mesh, offset, period):
    """Metric box projection for source detail, independent of the packed bake UV."""
    layer = mesh.uv_layers.new(name='Scan', do_init=False)
    for f in mesh.polygons:
        axis = max(range(3), key=lambda i: abs(f.normal[i]))
        sign = 1 if f.normal[axis] > 0 else -1
        for i in f.loop_indices:
            x, y, z = mesh.vertices[mesh.loops[i].vertex_index].co
            u, v = ((sign*y, z), (-sign*x, z), (sign*x, y))[axis]
            layer.data[i].uv = (offset[0] + u / period, offset[1] + v / period)
    mesh.update()


class Mason:
    def __init__(self, name):
        self.name = name
        self.rng = random.Random(5301 + ASSETS.index(name))
        self.parts = []
        self.glow = []
        self.stones = []
        self.channels = []
        self.images = {}
        self.materials = {}

    def image(self, family, field):
        key = family, field
        if key not in self.images:
            ext = 'png' if field == 'disp' else 'jpg'
            path = MAPS / family / f'{family}_{field}.{ext}'
            image = bpy.data.images.load(str(path), check_existing=True)
            image.colorspace_settings.name = 'sRGB' if field == 'basecolor' else 'Non-Color'
            self.images[key] = image
        return self.images[key]

    def part(self, obj, material):
        if material == 'glow':
            self.glow.append(obj)
        else:
            self.parts.append((obj, material))
        return obj

    def box(self, mat, x, y, z, w, d, h, bevel=0):
        return self.part(prism(mat, rect(x-w/2, x+w/2, z-h/2, z+h/2),
                               y-d/2, y+d/2, bevel), mat)

    def ashlar(self, profile, rear, front, mat='ashlar', bevel=.012):
        obj = prism('Hewn_' + mat, profile, rear, front, bevel)
        self.stones.append(obj)
        return self.part(obj, mat)

    def tube(self, mat, path, radius, sides=6, loop=False):
        """Parallel transport a polygonal cross section along a bar, rope or hoop."""
        points = list(map(Vector, path))
        n = len(points)
        vertices, faces = [], []
        u = None
        for i, p in enumerate(points):
            prev = points[i-1] if i or loop else p
            nxt = points[(i+1) % n] if i+1 < n or loop else p
            tangent = (nxt - prev).normalized()
            if u is None:
                u = tangent.orthogonal().normalized()
            u = (u - tangent * tangent.dot(u)).normalized()
            v = tangent.cross(u)
            for j in range(sides):
                a = j * 2*pi / sides
                vertices.append(tuple(p + radius*(cos(a)*u + sin(a)*v)))
                if i or loop:
                    k, l = i*sides+j, i*sides+(j+1) % sides
                    faces.append(((k-sides) % (n*sides), (l-sides) % (n*sides), l, k))
        if not loop:
            faces.extend([list(range(sides)), list(range((n-1)*sides, n*sides))])
        return self.part(solid(mat, vertices, faces), mat)

    def stud(self, x, y, z, r=.013, mat='steel'):
        sign = 1 if y > 0 else -1
        verts = [(x+radius*r*cos(i*pi/4), y+sign*h*r, z+radius*r*sin(i*pi/4))
                 for radius, h in ((1., 0.), (.69, .51)) for i in range(8)]
        verts.append((x, y + sign*r*.68, z))
        faces = [list(range(8))]
        for i in range(8):
            j = (i+1) % 8
            faces.extend([(i, j, j+8, i+8), (i+8, j+8, 16)])
        return self.part(solid('Boss', verts, faces), mat)

    def sculpt(self, obj, budget):
        target = bounds(obj)
        # Find the chisel lines on a coarse grid, then interpolate the weights.
        def subdivide():
            sub = obj.modifiers.new('Quarry grid', 'SUBSURF')
            sub.subdivision_type = 'SIMPLE'
            sub.levels = sub.render_levels = 2
            apply(obj, sub)

        subdivide()
        group = obj.vertex_groups.new(name='Arrises')
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bm.normal_update()
        edges = {v.index for e in bm.edges if e.calc_face_angle(0) > .24 for v in e.verts}
        bm.free()
        group.add(sorted(edges), 1.0, 'REPLACE')
        subdivide()
        scan_uv(obj.data, (self.rng.random(), self.rng.random()), 1.42)
        for source, strength in ((CASTLE, .009), (CLIFF, .007), ('Spall', -.019)):
            edge = source == 'Spall'
            tex = bpy.data.textures.new(source, type='VORONOI' if edge else 'IMAGE')
            mod = obj.modifiers.new(source, 'DISPLACE')
            mod.texture = tex
            mod.direction = 'NORMAL'
            mod.strength = strength
            if edge:
                tex.noise_scale = .065
                mod.vertex_group = 'Arrises'
                mod.mid_level = .24
                mod.texture_coords = 'LOCAL'
            else:
                tex.image = self.image(source, 'disp')
                mod.texture_coords = 'UV'
                mod.uv_layer = 'Scan'
                mod.mid_level = .5
            apply(obj, mod)
        obj.data.uv_layers.remove(obj.data.uv_layers['Scan'])
        mod = obj.modifiers.new('Game mesh', 'DECIMATE')
        mod.decimate_type = 'COLLAPSE'
        mod.ratio = min(1., budget / triangles(obj))
        mod.use_collapse_triangulate = True
        apply(obj, mod)
        fit(obj, target)

    def channel(self, stones, path, level, axis, width):
        """Cut blind, stepped sockets into the actual stone before atlas generation."""
        sign = 1 if level > 0 else -1

        def ribbon(w, depth, lip):
            contour = [(x-w, t) for x, t in path] + [(x+w, t) for x, t in reversed(path)]
            a, b = sorted((level - sign*depth, level - sign*lip))
            return prism('Incision', contour, a, b, axis=axis)

        self.channels.append((stones, ribbon(width, .032, -.03)))
        self.part(ribbon(width*.99, .034, .024), 'shadow')
        self.part(ribbon(width*.49, .026, .015), 'glow')

    def finish(self):
        fixed = sum(triangles(o) for o, _ in self.parts if o not in self.stones)
        fixed += sum(map(triangles, self.glow))
        budget = (3670 - fixed) // len(self.stones)
        require(budget >= 150, f'{self.name}: detail budget exhausted ({fixed})')
        for stone in self.stones:
            self.sculpt(stone, budget)
        for stones, cutter in self.channels:
            for obj in stones:
                mod = obj.modifiers.new('Rune cut', 'BOOLEAN')
                mod.operation = 'DIFFERENCE'
                mod.solver = 'EXACT'
                mod.object = cutter
                apply(obj, mod)
            bpy.data.objects.remove(cutter, do_unlink=True)
        pieces = [obj for obj, _ in self.parts] + self.glow
        limits = np.array([bounds(obj) for obj in pieces])
        lo, hi = limits[:, 0].min(0), limits[:, 1].max(0)
        size = np.array(dimensions(self.name))[[0, 2, 1]]
        require(np.max(abs(hi-lo-size)) < .03, f'{self.name}: unexpected assembly bounds')
        for obj in pieces:
            for v in obj.data.vertices:
                v.co = (np.array(v.co[:]) - (hi+lo)/2) * size / (hi-lo)
            obj.data.update()
        for obj, key in self.parts:
            if key not in self.materials:
                self.materials[key] = shader(self, key)
            obj.data.materials.clear()
            obj.data.materials.append(self.materials[key][0])
            for poly in obj.data.polygons:
                poly.material_index = 0
            bm = bmesh.new()
            bm.from_mesh(obj.data)
            bmesh.ops.triangulate(bm, faces=list(bm.faces))
            bm.normal_update()
            if obj in self.stones:
                for f in bm.faces:
                    f.smooth = True
                for e in bm.edges:
                    e.smooth = e.is_manifold and e.calc_face_angle() < radians(36)
            bm.to_mesh(obj.data)
            bm.free()
            obj.data.update()
            scan_uv(obj.data, (self.rng.random(), self.rng.random()), self.rng.uniform(1.65, 2.1))
        bodies = [obj for obj, _ in self.parts]
        select(bodies)
        bpy.ops.object.join()
        body = bodies[0]
        body.name = self.name
        # Keep the separately exported lights out of AO and tangent baking.
        for obj in self.glow:
            obj.hide_render = True
        mesh = body.data
        uv = mesh.uv_layers.new(name='Atlas', do_init=False)
        mesh.uv_layers.active_index = mesh.uv_layers.find('Atlas')
        uv.active_render = True
        bpy.context.scene.tool_settings.use_uv_select_sync = True
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.smart_project(angle_limit=radians(64), island_margin=0.0,
                                 area_weight=.35, correct_aspect=False)
        bpy.ops.uv.pack_islands(rotate=True, margin_method='FRACTION', margin=3/SIZE,
                                shape_method='CONVEX')
        bpy.ops.object.mode_set(mode='OBJECT')
        mesh.update()
        return body


def courses(m):
    """Each full unit has staggered internal perpends as well as the bay's running bond."""
    cuts, bed, face, mats = {
        A: (([-.088], [-.19, .119]), -.008, .515, ('ashlar', 'worn', 'ashlar')),
        B: (([-.14, .176], [.047]), .013, .515, ('broken', 'ashlar', 'lichen')),
        C: (([.101], [-.087]), -.027, .515, ('slate', 'worn', 'slate', 'slate')),
        HALF: (([], []), .008, .515, ('ashlar', 'worn')),
        HEAVY: (([-.066], [.109]), .011, .478, ('basalt', 'basalt2')),
        ICE: (([.13], [-.123]), -.015, .492, ('slate', 'basalt2')),
    }[m.name]
    width = dimensions(m.name)[0]
    m.box('mortar', 0, 0, 0, width-.047, 2*face-.052, H-.06)
    stones = []
    for row, splits in enumerate(cuts):
        bottom, top = (-.265, bed-.005) if row == 0 else (bed+.005, .265)
        ends = [-width/2, *splits, width/2]
        for i, (left, right) in enumerate(zip(ends, ends[1:])):
            profile = rect(left+.005, right-.005, bottom, top)
            if m.name == HALF:
                # Opposed setbacks on the two quoins, with a sloping bed joint.
                for j in range(4):
                    x, z = profile[j]
                    x += (.008 if row == 0 else -.008) if (x < 0) == (row == 0) else 0
                    profile[j] = (x, z + (.052*x if abs(z) < .1 else 0))
            if m.name == B and row == 1 and i == 1:
                profile[2:3] = [(right-.005, top-.079), (right-.092, top)]
            inset = 0 if i == 0 else m.rng.uniform(.001, .005)
            stones.append(m.ashlar(profile, -face+inset, face-inset,
                                   mats[len(stones) % len(mats)], m.rng.uniform(.009, .015)))
    return stones


def keystone(m):
    # Splayed voussoirs leave room for a through wedge which widens at the crown.
    m.box('mortar', 0, 0, 0, W-.048, .868, .491)
    for s in (-1, 1):
        for z0, z1 in ((-.27, -.004), (.006, .27)):
            def edge(z):
                return .144 + .196*z
            m.ashlar([(s*edge(z0), z0), (s*.383, z0), (s*.383, z1), (s*edge(z1), z1)],
                     -.465, .465, 'ashlar' if z1 > 0 else 'worn')
    wedge = m.ashlar([(-.084, -.265), (.084, -.265), (.191, .264), (-.191, .264)],
                     -.495, .495, 'ashlar', .009)
    for s in (-1, 1):
        m.channel([wedge], [(-.016, -.216), (.028, -.073), (-.038, -.012),
                            (.038, .089), (-.017, .123), (.012, .232)], s*.495, 1, .022)
        for side in (-1, 1):
            def strap(z):
                return .111 + .202*z
            p = [(side*(strap(z)+dx), z) for z, dx in
                 ((-.25, -.017), (-.25, .017), (.251, .017), (.251, -.017))]
            m.part(prism('Strap', p, *sorted((s*.479, s*.506)), .003), 'bronze')
            for z in (-.183, .047, .193):
                m.stud(side*strap(z), s*.505, z, .012)
            # Proud forged U with an open throat and deeply shaded socket.
            x = .26*side
            m.box('shadow', x, s*.466, .004, .093, .014, .071)
            for dx in (-.058, .058):
                m.box('iron', x+dx, s*.485, .01, .027, .057, .112, .004)
            m.box('iron', x, s*.486, -.042, .13, .058, .021, .003)
    for x in (-.162, .162):
        m.box('bronze', x, 0, .261, .036, 1.002, .018, .003)
    m.channel([wedge], [(.012, -.456), (-.043, -.231), (.055, -.162), (-.039, .01),
                        (.046, .155), (-.037, .303), (.012, .456)], .264, 2, .023)


def corbel(m):
    rear = -(D+PROJECTION)/2
    shoulder = rear + D
    m.box('mortar', 0, rear+D/2, 0, W-.048, D-.046, H-.05)
    # Successive projecting beds meet at the wall plane. The coping spans the full shelf.
    for row, (z0, z1, lip, split) in enumerate(((-.266, -.101, .075, -.064),
                                              (-.092, .074, .237, .084),
                                              (.083, .267, .42, -.104))):
        for left, right in ((-.383, split-.005), (split+.005, .383)):
            m.ashlar(rect(left, right, z0, z1), rear, shoulder+lip,
                     ('slate', 'worn', 'ashlar')[row])
        if row < 2:
            m.box('mortar', 0, shoulder+lip/2-.016, z1+.0045, .732, lip+.02, .022)
    for x in (-.235, .235):
        m.box('iron', x, .525, .002, .066, .029, .167, .005)
        m.box('iron', x, .619, .079, .066, .207, .024, .004)
        m.box('iron', x, .388, -.175, .064, .034, .177, .004)
        m.box('iron', x, .466, -.092, .064, .156, .022, .003)
        for y, z in ((.539, .039), (.539, -.054), (.404, -.222), (.404, -.129)):
            m.stud(x, y, z)
        m.tube('steel', [(x, .524, -.028), (x, .586, -.028)], .023, 8)
        m.tube('iron', [(x+.066*cos(i*pi/8), .576, -.093+.066*sin(i*pi/8))
                       for i in range(16)], .012, 6, True)


def casemate(m):
    # Front niche is open through the coping so the fuse reads from above.
    m.box('mortar', 0, -.217, 0, W-.05, .551, H-.05)
    m.ashlar(rect(-.382, .382, -.265, -.151), -.515, .515, 'worn')
    m.ashlar(rect(-.381, .381, -.142, .265), -.515, .084, 'slate')
    m.box('shadow', 0, .085, .047, .452, .026, .39)
    for s in (-1, 1):
        m.ashlar(rect(*sorted((s*.208, s*.382)), -.148, .264), .081, .515, 'broken')
    # Pitch keg, copper hoops, stopper and a tightening coil of fuse.
    cy = .275
    for mat, z0, z1, radius in (('pitch', -.16, .127, .135), ('bronze', -.13, -.104, .141),
                                ('bronze', .087, .114, .141), ('rust', .127, .145, .113),
                                ('iron', .145, .171, .034)):
        m.tube(mat, [(0, cy, z0), (0, cy, z1)], radius, 16)
    coil = []
    for i in range(39):
        a, r = i*.34, .013 + .00238*i
        coil.append((r*sin(a), cy+r*cos(a), .166+.001*i))
    coil.extend([(.079, .403, .227), (.057, .459, .238)])
    m.tube('rope', coil, .011, 6)
    m.tube('glow', [(.058, .456, .238), (.036, .48, .247)], .018, 8)
    for x in (-.179, -.091, 0, .091, .179):
        m.box('rust', x, .453, .012, .022, .031, .352, .003)
    for z in (-.134, .161):
        m.box('rust', 0, .472, z, .547, .04, .04, .005)
        for x in (-.24, -.179, -.091, 0, .091, .179, .24):
            m.stud(x, .491, z, .014)


def bastion(m):
    courses(m)
    for s in (-1, 1):
        for side in (-1, 1):
            x = side*.328
            m.box('iron', x, s*.483, 0, .097, .043, .529, .006)
            for top in (-1, 1):
                m.box('iron', side*.252, s*.481, top*.209, .237, .042, .078, .005)
                for px in (.173, .329):
                    m.stud(side*px, s*.501, top*.209, .016)
            m.stud(x, s*.504, 0, .016)
        plate = [(.142*cos((i+.5)*pi/4), .173*sin((i+.5)*pi/4)) for i in range(8)]
        m.part(prism('Escutcheon', plate, *sorted((s*.461, s*.502)), .008), 'iron')
        for x in (-.085, .085):
            for z in (-.099, .099):
                m.stud(x, s*.501, z, .019)
        m.stud(0, s*.501, 0, .02, 'bronze')
    for x in (-.328, .328):
        for z in (-.253, .253):
            m.box('iron', x, 0, z, .097, .975, .034, .005)


def frost(m):
    stones = courses(m)
    for s in (-1, 1):
        m.channel([stones[0], stones[3]], [(-.096, -.211), (.033, -.104), (-.022, -.046),
                   (.05, .037), (.001, .082), (.089, .162), (.058, .235)], s*.492, 1, .014)
        m.channel([stones[3]], [(.21, .04), (.176, .102), (.224, .194)], s*.488, 1, .009)
    m.channel([stones[3]], [(.06, -.45), (-.047, -.25), (.09, -.174), (.033, .02),
              (.166, .164), (.012, .29), (.058, .45)], .265, 2, .014)
    # Two-tone prismatic growths share the stone atlas and keep sharp facet normals.
    for side in (-1, 1):
        for x, z in ((-.201, -.016), (.224, -.013), (-.124, .185), (.134, -.151)):
            for i in range(3):
                bx = x + (i-1)*.029
                height = m.rng.uniform(.041, .08)
                base = Vector((bx, side*.476, z-.024))
                axis = Vector(((i-1)*.029, side*.039, height))
                u = axis.normalized().cross(Vector((0, 1, 0))).normalized()
                v = axis.normalized().cross(u)
                verts = [tuple(base + axis*t + .018*(cos(j*pi/3)*u + sin(j*pi/3)*v))
                         for t in (0, .68) for j in range(6)]
                verts.append(tuple(base + axis))
                faces = [list(range(6))]
                for j in range(6):
                    k = (j+1) % 6
                    faces.extend([(j, k, k+6, j+6), (6+j, 6+k, 12)])
                m.part(solid('Ice spar', verts, faces), 'ice' if i != 1 else 'floe')
        for i in range(5):
            x = -.123 + (i-2)*.013
            y = side*(.3+.026*i)
            m.part(solid('Crown ice', [(x-.016,y,.235), (x+.016,y,.235),
                         (x,y-.029,.252), (x,y+.018,.252), (x+.012,y,.281+.003*(i%2))],
                         [(0,2,1,3), (0,3,4), (3,1,4), (1,2,4), (2,0,4)]), 'ice')
    # The longest shard marks the outer limit of the stone's frost rind.
    for s in (-1, 1):
        m.part(solid('Rime', [(.196,s*.469,-.041), (.231,s*.469,-.038),
                     (.212,s*.477,.027), (.213,s*.515,.018)],
                     [(0,1,2), (0,1,3), (1,2,3), (2,0,3)]), 'floe')


BUILD = {A: courses, B: courses, C: courses, HALF: courses, KEY: keystone,
         LEDGE: corbel, CHARGE: casemate, HEAVY: bastion, ICE: frost}


# Linear cool-grey multipliers and relative exposure, applied after desaturation.
STONE = {
    'ashlar': (CASTLE, (.80, .86, .92), .90),
    'worn': (RUSTIC, (.79, .85, .90), .78),
    'broken': (BROKEN, (.80, .86, .91), .85),
    'lichen': (MOSS, (.79, .85, .89), .78),
    'slate': (SLATE, (.78, .85, .92), .72),
    'basalt': (SLATE, (.78, .85, .92), .41),
    'basalt2': (CLIFF, (.79, .85, .92), .44),
    'mortar': (RUSTIC, (.80, .84, .87), .165),
    'shadow': (BROKEN, (.78, .83, .88), .075),
}

# Linear reflectance, roughness, metalness
DETAIL = {
    'iron': ((.072, .083, .094), .49, .88),
    'bronze': ((.232, .125, .049), .46, .82),
    'steel': ((.189, .197, .205), .38, .89),
    'rust': ((.208, .069, .023), .69, .51),
    'pitch': ((.087, .033, .015), .39, .13),
    'rope': ((.33, .18, .065), .87, 0),
    'ice': ((.29, .63, .81), .18, 0),
    'floe': ((.54, .86, .98), .11, 0),
}


def shader(m, key):
    """Return one source shader and the two unlit RGB signals to bake via emission."""
    mat = bpy.data.materials.new('Scan_' + key)
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = nodes.get('Principled BSDF')

    def put(node, socket, value):
        if isinstance(value, bpy.types.NodeSocket):
            links.new(value, node.inputs[socket])
        else:
            node.inputs[socket].default_value = value

    def math(op, a, b):
        node = nodes.new('ShaderNodeMath')
        node.operation = op
        put(node, 0, a)
        put(node, 1, b)
        return node.outputs[0]

    def mix(op, factor, a, b):
        node = nodes.new('ShaderNodeMixRGB')
        node.blend_type = op
        put(node, 0, factor)
        put(node, 1, a)
        put(node, 2, b)
        return node.outputs[0]

    uv = nodes.new('ShaderNodeUVMap')
    uv.uv_map = 'Scan'

    def scan(family, field):
        node = nodes.new('ShaderNodeTexImage')
        node.image = m.image(family, field)
        put(node, 'Vector', uv.outputs[0])
        return node.outputs['Color']

    geom = nodes.new('ShaderNodeNewGeometry')
    noise = nodes.new('ShaderNodeTexNoise')
    put(noise, 'Vector', geom.outputs['Position'])
    put(noise, 'Scale', 18 if key in STONE else 108)
    put(noise, 'Detail', 5)
    noise_fac = noise.outputs['Fac']
    bump = nodes.new('ShaderNodeBump')
    ao = nodes.new('ShaderNodeAmbientOcclusion')
    ao.samples = 16
    put(ao, 'Distance', .11)
    occlusion = ao.outputs['AO']
    if key in STONE:
        family, tint, exposure = STONE[key]
        hsv = nodes.new('ShaderNodeHueSaturation')
        put(hsv, 'Color', scan(family, 'basecolor'))
        put(hsv, 'Saturation', .19)
        put(hsv, 'Value', exposure)
        color = mix('MULTIPLY', 1., hsv.outputs[0], (*tint, 1.))
        if key not in ('shadow', 'mortar'):
            sep = nodes.new('ShaderNodeSeparateXYZ')
            put(sep, 0, geom.outputs['Normal'])
            up = math('MAXIMUM', sep.outputs['Z'], 0.)
            mask = math('MAXIMUM', math('SUBTRACT', noise_fac, .46), 0.)
            moss = mix('MULTIPLY', 1., scan(MOSS, 'basecolor'), (.28, .42, .21, 1.))
            amount = math('MULTIPLY', up, 1.6 if m.name == B else .86)
            if key == 'lichen':
                amount = math('ADD', amount, .7)
            color = mix('MIX', math('MULTIPLY', amount, mask), color, moss)
        orm = nodes.new('ShaderNodeSeparateColor')
        put(orm, 0, scan(family, 'orm'))
        occlusion = math('MULTIPLY', occlusion, orm.outputs[0])
        base = .72 if key.startswith('basalt') else .74
        rough = math('ADD', base, math('MULTIPLY', orm.outputs[1], .92-base))
        metal = 0.
        normal = nodes.new('ShaderNodeNormalMap')
        normal.space = 'TANGENT'
        normal.uv_map = 'Scan'
        put(normal, 'Color', scan(family, 'normal'))
        put(normal, 'Strength', .78)
        put(bump, 'Normal', normal.outputs[0])
        put(bump, 'Height', scan(family, 'disp'))
        put(bump, 'Distance', .009)
        put(bump, 'Strength', .32)
    else:
        rgb, rough, metal = DETAIL[key]
        low = .34 if key == 'rust' else .62
        color = mix('MIX', noise_fac, (*[c*low for c in rgb], 1.), (*rgb, 1.))
        put(bump, 'Height', noise_fac)
        put(bump, 'Strength', .25)
        put(bump, 'Distance', .0012)
    put(bsdf, 'Normal', bump.outputs['Normal'])
    put(bsdf, 'Base Color', color)
    put(bsdf, 'Roughness', rough)
    put(bsdf, 'Metallic', metal)
    pack = nodes.new('ShaderNodeCombineColor')
    put(pack, 0, occlusion)
    put(pack, 1, rough)
    put(pack, 2, metal)
    emit = nodes.new('ShaderNodeEmission')
    dest = nodes.new('ShaderNodeTexImage')
    nodes.active = dest
    return mat, bsdf, emit, dest, color, pack.outputs[0]


def bake(scene, m, body):
    """Keep metallic base color intact. Bake the actual spatial ORM signal including local AO."""
    select([body])
    settings = scene.render.bake
    settings.margin = 3
    settings.margin_type = 'EXTEND'
    settings.use_clear = True
    settings.use_selected_to_active = False
    settings.normal_space = 'TANGENT'
    settings.normal_r, settings.normal_g, settings.normal_b = 'POS_X', 'POS_Y', 'POS_Z'
    scene.cycles.use_denoising = False
    scene.cycles.use_adaptive_sampling = False
    maps = {}
    for field, mode, samples in [('BaseColor', 'EMIT', 4), ('Normal', 'NORMAL', 4), ('ORM', 'EMIT', 4)]:
        target = bpy.data.images.new(field, SIZE, SIZE, alpha=False, float_buffer=True,
                                     is_data=True)
        target.colorspace_settings.name = 'Non-Color'
        for mat, bsdf, emit, dest, color, orm in m.materials.values():
            nt = mat.node_tree
            out = nt.nodes.get('Material Output')
            if mode == 'EMIT':
                nt.links.new(color if field == 'BaseColor' else orm, emit.inputs['Color'])
            nt.links.new((bsdf if mode == 'NORMAL' else emit).outputs[0], out.inputs['Surface'])
            dest.image = target
            nt.nodes.active = dest
        scene.cycles.samples = samples
        result = bpy.ops.object.bake(type=mode, uv_layer='Atlas', margin=3, margin_type='EXTEND',
                                     normal_space='TANGENT', normal_r='POS_X', normal_g='POS_Y',
                                     normal_b='POS_Z', use_clear=True)
        require('FINISHED' in result, f'{m.name}: {field} bake failed')
        buf = np.empty((SIZE, SIZE, 4), dtype=np.float32)
        target.pixels.foreach_get(buf.ravel())
        rgb = np.clip(buf[..., :3], 0., 1.)
        require(np.isfinite(rgb).all() and rgb.max() > .02, f'{m.name}: invalid {field} bake')
        if field == 'BaseColor':
            rgb = np.where(rgb <= .0031308, 12.92*rgb, 1.055*rgb**(1/2.4)-.055)
        if field == 'Normal':
            rgb[rgb[..., 2] < .01] = (.5, .5, 1.)
        maps[field] = np.rint(rgb*255).astype(np.uint8)
        bpy.data.images.remove(target, do_unlink=True)
    return maps


PNG = b'\x89PNG\r\n\x1a\n'


def png(pixels, srgb):
    """RGB8. Select the least costly PNG predictor per scanline before DEFLATE."""
    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag+data))

    rows = pixels[::-1].astype(np.int16)
    up = np.zeros_like(rows)
    up[1:] = rows[:-1]
    left = np.zeros_like(rows)
    left[:, 1:] = rows[:, :-1]
    result = np.empty((SIZE, 1+3*SIZE), dtype='u1')
    cost = np.full(SIZE, np.inf)
    for kind, prediction in enumerate((0, left, up, (left+up)//2)):
        delta = (rows-prediction).astype('u1').reshape(SIZE, -1)
        score = np.abs(delta.view('i1').astype('i2')).sum(axis=1)
        better = score < cost
        result[better, 0] = kind
        result[better, 1:] = delta[better]
        cost[better] = score[better]
    header = struct.pack('>IIBBBBB', SIZE, SIZE, 8, 2, 0, 0, 0)
    space = chunk(b'sRGB', b'\0') if srgb else b''
    return (PNG + chunk(b'IHDR', header) + space +
            chunk(b'IDAT', zlib.compress(result.tobytes(), 9)) + chunk(b'IEND', b''))


def geometry(objects, textured):
    """Split at UV seams and hard normals. Rotate XYZ to XZY-up and flip texture V."""
    rows = []
    for obj in objects:
        mesh = obj.data
        mesh.calc_loop_triangles()
        if textured:
            mesh.calc_tangents(uvmap='Atlas')
            layer = mesh.uv_layers['Atlas']
        for tri in mesh.loop_triangles:
            for index in tri.loops:
                loop = mesh.loops[index]
                x, y, z = mesh.vertices[loop.vertex_index].co
                a, b, c = mesh.corner_normals[index].vector
                row = (x, z, -y, a, c, -b)
                if textured:
                    tx, ty, tz = loop.tangent
                    u, v = layer.data[index].uv
                    row += (tx, tz, -ty, -loop.bitangent_sign, u, 1-v)
                rows.append(row)
    data, index = np.unique(np.asarray(rows, dtype='<f4'), axis=0, return_inverse=True)
    require(len(data) < 65536 and np.isfinite(data).all(), 'Invalid vertex buffer')
    attrs = {'POSITION': data[:, :3], 'NORMAL': data[:, 3:6]}
    if textured:
        attrs.update(TANGENT=data[:, 6:10], TEXCOORD_0=data[:, 10:12])
    return attrs, index.reshape(-1, 1).astype('<u2')


def glb(name, primitives, images):
    """One identity mesh. Embed exact PNG bytes and explicitly share ORM for both bindings."""
    binary = bytearray()
    views, accessors, draws = [], [], []

    def view(payload):
        binary.extend(b'\0' * (-len(binary) % 4))
        views.append(dict(buffer=0, byteOffset=len(binary), byteLength=len(payload)))
        binary.extend(payload)
        return len(views)-1

    def accessor(array, positions=False):
        n, width = array.shape
        spec = dict(bufferView=view(array.tobytes()), count=n,
                    componentType=5123 if width == 1 else 5126,
                    type={1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4'}[width])
        if positions:
            spec.update(min=array.min(0).tolist(), max=array.max(0).tolist())
        accessors.append(spec)
        return len(accessors)-1

    for i, (attrs, indices) in enumerate(primitives):
        attributes = {k: accessor(v, k == 'POSITION') for k, v in attrs.items()}
        draws.append(dict(attributes=attributes, indices=accessor(indices), material=i, mode=4))
    materials = [dict(name=name+'_PBR', normalTexture=dict(index=1), occlusionTexture=dict(index=2),
                      pbrMetallicRoughness=dict(baseColorTexture=dict(index=0),
                                                metallicRoughnessTexture=dict(index=2)))]
    doc = dict(asset=dict(version='2.0', generator='R2 / Blender Cycles OptiX'),
               scene=0, scenes=[dict(nodes=[0])], nodes=[dict(name=name, mesh=0)],
               meshes=[dict(name=name, primitives=draws)], materials=materials,
               bufferViews=views, accessors=accessors, textures=[dict(source=i) for i in range(3)],
               images=[dict(name=f'{name}_{key}', mimeType='image/png', bufferView=view(images[key]))
                       for key in ('BaseColor', 'Normal', 'ORM')])
    if name in GLOW:
        color, power = GLOW[name]
        extension = 'KHR_materials_emissive_strength'
        doc['extensionsUsed'] = [extension]
        materials.append(dict(name=name+'_Emission', emissiveFactor=color,
                              extensions={extension: dict(emissiveStrength=power)},
                              pbrMetallicRoughness=dict(baseColorFactor=[0, 0, 0, 1], metallicFactor=0)))
    binary.extend(b'\0' * (-len(binary) % 4))
    doc['buffers'] = [dict(byteLength=len(binary))]
    meta = json.dumps(doc, separators=(',', ':'), allow_nan=False).encode()
    meta += b' ' * (-len(meta) % 4)
    return (struct.pack('<4sIII4s', b'glTF', 2, 28+len(meta)+len(binary), len(meta), b'JSON')
            + meta + struct.pack('<I4s', len(binary), b'BIN\0') + binary)


def validate_glb(name, data):
    def check(ok, detail):
        require(ok, f'{name}.glb: {detail}')

    magic, version, total, length, tag = struct.unpack_from('<4sIII4s', data)
    check((magic, version, total, tag) == (b'glTF', 2, len(data), b'JSON'), 'bad glTF header')
    check(total <= LIMIT, f'{total} bytes exceeds 4.5 MB')
    meta = data[20:20+length]
    check(not any(codec in meta.lower() for codec in (b'meshopt', b'draco', b'webp')), 'forbidden codec')
    doc = json.loads(meta)
    check(doc['asset']['version'] == '2.0', 'glTF version')
    check(doc['nodes'] == [dict(name=name, mesh=0)], 'expected one identity transform')
    start = 28+length
    check(struct.unpack_from('<I4s', data, start-8) == (total-start, b'BIN\0'), 'bad BIN chunk')

    def view(i):
        spec = doc['bufferViews'][i]
        offset = start + spec.get('byteOffset', 0)
        return memoryview(data)[offset:offset+spec['byteLength']]

    check(len(doc['images']) == 3, 'missing PBR atlas')
    for img in doc['images']:
        raw = view(img['bufferView'])
        check(img['mimeType'] == 'image/png' and raw[:8] == PNG, 'non-PNG texture')
        check(struct.unpack_from('>4sIIBB', raw, 12) == (b'IHDR', SIZE, SIZE, 8, 2), 'expected 1K RGB8 PNG')
    mat = doc['materials'][0]
    check(mat['occlusionTexture']['index'] == mat['pbrMetallicRoughness']['metallicRoughnessTexture']['index'],
          'ORM texture bindings differ')
    if name in GLOW:
        glow = doc['materials'][1]
        power = glow['extensions']['KHR_materials_emissive_strength']['emissiveStrength']
        check(power == GLOW[name][1] and 'baseColorTexture' not in glow['pbrMetallicRoughness'],
              'invalid emission material')

    def read(idx, kind, component, dtype):
        acc = doc['accessors'][idx]
        check((acc['type'], acc['componentType']) == (kind, component), 'unexpected accessor')
        return np.frombuffer(view(acc['bufferView']), dtype=dtype).reshape(acc['count'], -1)

    tris = 0
    points = []
    draws = doc['meshes'][0]['primitives']
    check(len(draws) == 1 + int(name in GLOW), 'missing mesh primitive')
    for i, prim in enumerate(draws):
        pos = read(prim['attributes']['POSITION'], 'VEC3', 5126, '<f4')
        idx = read(prim['indices'], 'SCALAR', 5123, '<u2').ravel()
        check(prim['mode'] == 4 and len(idx) % 3 == 0 and idx.max() < len(pos), 'invalid triangles')
        check(prim['material'] == i, 'incorrect primitive material')
        tris += len(idx)//3
        points.append(pos[idx])
    minimum, maximum = (2200, 4200) if name == A else (1800, 5200)
    check(minimum <= tris <= maximum, f'triangle count {tris} outside [{minimum}, {maximum}]')
    xyz = np.concatenate(points)
    lo, hi = xyz.min(0), xyz.max(0)
    check(np.all(abs((hi+lo)/2) <= .003), f'center {(hi+lo)/2}')
    check(np.all(abs(hi-lo-dimensions(name)) <= .005), f'extents {hi-lo}')
    print(f'[R2] {name}: {tris} tris, {total/1e6:.3f} MB, {hi-lo} m', flush=True)


def export(m, body, maps):
    prims = [geometry([body], True)]
    if m.glow:
        prims.append(geometry(m.glow, False))
    # Try full precision first. If needed, suppress only low-order scan noise,
    # preserving resolution, RGB8 encoding, neutral normals and channel endpoints.
    for steps in ((1, 1, 1), (1, 1, 2), (1, 2, 2), (2, 2, 2), (2, 2, 4), (2, 4, 4),
                  (4, 4, 4), (4, 4, 8), (4, 8, 8), (8, 8, 8)):
        images = {}
        for key, step in zip(('BaseColor', 'Normal', 'ORM'), steps):
            pixels = maps[key]
            if step > 1:
                pixels = np.minimum(255, np.rint(pixels.astype('f4')/step)*step).astype('u1')
            images[key] = png(pixels, key == 'BaseColor')
        data = glb(m.name, prims, images)
        if len(data) <= LIMIT:
            break
    validate_glb(m.name, data)
    print(f'[R2] RGB8 quantization steps {steps}', flush=True)
    path = OUT / (m.name+'.glb')
    staged = path.with_suffix('.glb.tmp')
    staged.write_bytes(data)
    staged.replace(path)


def build(name):
    scene = reset()
    m = Mason(name)
    BUILD[name](m)
    body = m.finish()
    export(m, body, bake(scene, m, body))


def showcase():
    """Re-import the shipped meshes. No proxy cuboids or inflated assembly gaps."""
    scene = reset()
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 900
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGB'
    scene.render.image_settings.color_depth = '8'
    scene.cycles.samples = 64
    scene.cycles.use_denoising = True
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'
    world = scene.world = bpy.data.worlds.new('Dusk')
    world.use_nodes = True
    sky = world.node_tree.nodes.get('Background')
    sky.inputs['Color'].default_value = (.035, .05, .078, 1)
    sky.inputs['Strength'].default_value = .53
    templates = {}
    for name in ASSETS:
        path = OUT / f'{name}.glb'
        validate_glb(name, path.read_bytes())
        before = set(scene.objects)
        bpy.ops.import_scene.gltf(filepath=str(path))
        added = set(scene.objects) - before
        require(len(added) == 1, f'{name}: expected one imported object')
        obj = added.pop()
        templates[name] = obj.data
        bpy.data.objects.remove(obj, do_unlink=True)

    def place(name, loc, yaw=0):
        obj = bpy.data.objects.new(name, templates[name])
        scene.collection.objects.link(obj)
        obj.location = loc
        obj.rotation_euler.z = yaw

    angle = radians(32)
    eye = Vector((0, cos(angle), sin(angle)))
    up = Vector((0, -sin(angle), cos(angle)))
    # Looking toward -Y, screen right is -X. Separate displays along the
    # camera ray so the floating lineup casts no shadow on the wall below.
    for i, name in enumerate((A, KEY, LEDGE, CHARGE, HEAVY, ICE)):
        loc = Vector(((2.5-i)*1.25, 0, 0)) + up*1.285 - eye*3
        place(name, loc, radians(-15))

    rows = ((B, A, C, B, A, C),
            (HALF, C, B, A, C, B, HALF),
            (A, C, A, B, A, C),
            (HALF, B, A, C, B, A, HALF))
    origin = up*(-.80)
    for r, row in enumerate(rows):
        cursor = -BAY/2
        for i, name in enumerate(row):
            half = r % 2 and i in (0, len(row)-1)
            require((name == HALF) == bool(half), 'invalid running bond layout')
            w = W/2 if half else W
            place(name, origin + Vector((cursor+w/2, 0, (r-1.5)*H)))
            cursor += w
        require(abs(cursor-BAY/2) < 1e-6, 'bay width mismatch')

    for pos, energy, size, rgb in [((4, 4, 6), 760, 3.4, (1., .935, .84)),
                                   ((-5, 3, 2), 420, 4., (.67, .80, 1.)),
                                   ((-1, -6, 5), 920, 3., (.71, .87, 1.))]:
        bpy.ops.object.light_add(type='AREA', location=pos)
        lamp = bpy.context.object
        lamp.data.energy, lamp.data.size, lamp.data.color = energy, size, rgb
        lamp.rotation_euler = (-lamp.location).to_track_quat('-Z', 'Y').to_euler()
    bpy.ops.object.camera_add(location=eye*12)
    cam = scene.camera = bpy.context.object
    cam.rotation_euler = (-eye).to_track_quat('-Z', 'Y').to_euler()
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = 7.65
    SHEET.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(SHEET)
    bpy.ops.render.render(write_still=True)
    print('[R2]', SHEET, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--only', nargs='+', choices=('bricks', 'qa', *ASSETS), default=['bricks'])
    args = parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])
    targets = [name for name in ASSETS if 'bricks' in args.only or name in args.only]
    if targets:
        OUT.mkdir(parents=True, exist_ok=True)
        for name in targets:
            build(name)
    if 'qa' in args.only:
        showcase()


if __name__ == '__main__':
    main()
