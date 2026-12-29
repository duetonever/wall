"""Phase R4 Realistic 7.3-7.5-Head-Tall Medieval Characters & Siege Horde Builder (v3).

Run from repository root:
  blender -b --python-exit-code 1 -P scripts/blender/build_realistic_characters.py
Optional filter:
  -- --only knight minion necro king guard sapper runner qa

Generates 7 dark-medieval rigged characters with authentic heroic proportions
(7.2-7.5 heads tall, zero neck gaps, sculpted gothic gorgets, curved shoulder
pauldrons, heraldic tabards/surcoats, tapered kite/tower shields, heroic weapon
ready angles, triangulated MikkTSpace tangents) textured with Poly Haven CC0
photogrammetry PBR maps + procedural chainmail, quilted gambeson, woven wool,
oiled leather, and weathered bone PBR maps.

Coordinate convention:
  Blender (+X = Character Left, -Y = Character Front, +Z = Up, feet at Z = 0)
  -> glTF 2.0 export (export_yup=True) -> Godot (+X Left, +Z Front, +Y Up, feet at Y = 0)
"""
import argparse
import json
import math
import struct
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

ROOT = Path(__file__).resolve().parents[2]
GODOT_ASSETS = ROOT / "godot" / "assets"
POLYHAVEN_TEX = GODOT_ASSETS / "third_party" / "polyhaven" / "textures"
TEX_CACHE = ROOT / ".cache" / "r4_char_textures_v3"
RENDER_DIR = ROOT / "docs" / "renders" / "godot"

ALL_CHARS = ["knight", "minion", "necro", "king", "guard", "sapper", "runner"]


# ---------------------------------------------------------------------------
# 1. Procedural + Poly Haven PBR Texture Cache
# ---------------------------------------------------------------------------
def _save_png_from_array(path: Path, arr_u8: np.ndarray) -> Path:
    h, w, _ = arr_u8.shape
    img = bpy.data.images.new(name=path.stem, width=w, height=h, alpha=True, float_buffer=False)
    img.colorspace_settings.name = "Non-Color"
    f = (arr_u8[::-1].astype(np.float32) / 255.0).ravel()
    img.pixels.foreach_set(f)
    img.filepath_raw = str(path)
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)
    return path


def _height_to_normal(height: np.ndarray, strength: float = 2.8) -> np.ndarray:
    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5 * strength
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5 * strength
    nx = -dx
    ny = dy
    nz = np.ones_like(height)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    out = np.zeros((height.shape[0], height.shape[1], 4), dtype=np.uint8)
    out[..., 0] = np.clip((nx * inv * 0.5 + 0.5) * 255.0, 0, 255).astype(np.uint8)
    out[..., 1] = np.clip((ny * inv * 0.5 + 0.5) * 255.0, 0, 255).astype(np.uint8)
    out[..., 2] = np.clip((nz * inv * 0.5 + 0.5) * 255.0, 0, 255).astype(np.uint8)
    out[..., 3] = 255
    return out


def ensure_procedural_pbr_textures() -> dict:
    TEX_CACHE.mkdir(parents=True, exist_ok=True)
    files = {
        "chainmail_nrm": TEX_CACHE / "chainmail_nrm.png",
        "chainmail_alb": TEX_CACHE / "chainmail_alb.png",
        "cloth_nrm": TEX_CACHE / "cloth_nrm.png",
        "cloth_alb": TEX_CACHE / "cloth_alb.png",
        "leather_nrm": TEX_CACHE / "leather_nrm.png",
        "leather_alb": TEX_CACHE / "leather_alb.png",
        "bone_nrm": TEX_CACHE / "bone_nrm.png",
        "bone_alb": TEX_CACHE / "bone_alb.png",
    }
    files.update({f"quilt_{k}": TEX_CACHE / f"quilt_{k}.png" for k in ("alb", "nrm")})
    if all(p.exists() for p in files.values()):
        return files

    size = 384
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32) / size
    rng = np.random.default_rng(4042026)

    # 1. Chainmail interlocking rings
    u = xx * 34.0
    v = yy * 34.0
    h_mail = np.zeros((size, size), dtype=np.float32)
    for oy, ox in ((0.0, 0.0), (0.5, 0.5)):
        fu = (u + ox) % 1.0 - 0.5
        fv = (v + oy) % 1.0 - 0.5
        r = np.sqrt(fu * fu + fv * fv)
        ring = np.exp(-((r - 0.34) / 0.085) ** 2)
        h_mail = np.maximum(h_mail, ring)
    h_mail = np.clip(h_mail + rng.normal(0, 0.03, (size, size)).astype(np.float32), 0.0, 1.0)
    _save_png_from_array(files["chainmail_nrm"], _height_to_normal(h_mail, 5.5))
    alb_mail = np.zeros((size, size, 4), dtype=np.uint8)
    val = np.clip((0.12 + 0.48 * h_mail) * 255.0, 0, 255).astype(np.uint8)
    alb_mail[..., 0] = (val * 0.94).astype(np.uint8)
    alb_mail[..., 1] = (val * 0.97).astype(np.uint8)
    alb_mail[..., 2] = val
    alb_mail[..., 3] = 255
    _save_png_from_array(files["chainmail_alb"], alb_mail)

    # 2. Heavy medieval woven wool & gambeson diamond quilting
    warp = 0.5 + 0.5 * np.sin(xx * math.tau * 84.0)
    weft = 0.5 + 0.5 * np.sin(yy * math.tau * 84.0 + xx * math.tau * 21.0)
    grime = 0.5 + 0.5 * np.sin(xx * math.tau * 3.0) * np.cos(yy * math.tau * 4.0)
    h_cloth = np.clip(0.45 * warp + 0.45 * weft + 0.1 * grime, 0.0, 1.0).astype(np.float32)
    _save_png_from_array(files["cloth_nrm"], _height_to_normal(h_cloth, 2.5))
    alb_c = np.zeros((size, size, 4), dtype=np.uint8)
    cv = np.clip((0.68 + 0.24 * h_cloth) * 255.0, 0, 255).astype(np.uint8)
    alb_c[..., 0] = cv
    alb_c[..., 1] = cv
    alb_c[..., 2] = cv
    alb_c[..., 3] = 255
    _save_png_from_array(files["cloth_alb"], alb_c)

    # Padded diamonds with recessed intersecting seams.
    seams = np.minimum(np.abs(np.sin((xx + yy) * math.tau * 3)),
                       np.abs(np.sin((xx - yy) * math.tau * 3)))
    quilt = np.sqrt(seams)
    alb_c[..., :3] = (cv * (0.48 + 0.52 * quilt))[..., None]
    _save_png_from_array(files["quilt_alb"], alb_c)
    _save_png_from_array(files["quilt_nrm"], _height_to_normal(quilt + 0.08 * h_cloth, 7))

    # 3. Pebbled weathered oiled leather (with rich tonal blotches & creases)
    noise = rng.random((size // 4, size // 4)).astype(np.float32)
    noise = np.repeat(np.repeat(noise, 4, axis=0), 4, axis=1)
    for _ in range(4):
        noise = (noise + np.roll(noise, 1, 0) + np.roll(noise, -1, 0) + np.roll(noise, 1, 1) + np.roll(noise, -1, 1)) * 0.2
    crease = 0.22 * np.sin(xx * math.tau * 6.0 + noise * 4.0) * np.cos(yy * math.tau * 5.0)
    h_leather = np.clip(noise * 0.78 + 0.22 + crease, 0.0, 1.0).astype(np.float32)
    _save_png_from_array(files["leather_nrm"], _height_to_normal(h_leather, 3.6))
    alb_l = np.zeros((size, size, 4), dtype=np.uint8)
    lv = np.clip((0.46 + 0.42 * h_leather) * 255.0, 0, 255).astype(np.uint8)
    alb_l[..., 0] = lv
    alb_l[..., 1] = (lv * 0.88).astype(np.uint8)
    alb_l[..., 2] = (lv * 0.76).astype(np.uint8)
    alb_l[..., 3] = 255
    _save_png_from_array(files["leather_alb"], alb_l)

    # 4. Weathered aged bone with dark pores & cracks
    b_fine = rng.random((size // 2, size // 2)).astype(np.float32)
    b_fine = np.repeat(np.repeat(b_fine, 2, axis=0), 2, axis=1)
    for _ in range(3):
        b_fine = (b_fine + np.roll(b_fine, 1, 0) + np.roll(b_fine, 1, 1)) / 3.0
    striation = 0.22 * np.sin(yy * math.tau * 18.0 + b_fine * 2.5)
    h_bone = np.clip(b_fine * 0.65 + striation + 0.20, 0.0, 1.0).astype(np.float32)
    _save_png_from_array(files["bone_nrm"], _height_to_normal(h_bone, 3.0))
    alb_b = np.zeros((size, size, 4), dtype=np.uint8)
    bv = np.clip((0.58 + 0.36 * h_bone) * 255.0, 0, 255).astype(np.uint8)
    alb_b[..., 0] = bv
    alb_b[..., 1] = (bv * 0.94).astype(np.uint8)
    alb_b[..., 2] = (bv * 0.82).astype(np.uint8)
    alb_b[..., 3] = 255
    _save_png_from_array(files["bone_alb"], alb_b)

    return files


def _bake_albedo(name, source, tint):
    """Work on encoded sRGB bytes. Only the final PNG is sampled as sRGB."""
    dst = TEX_CACHE / f"{name}_{tint}.png"
    if dst.exists() and (not source or source.stat().st_mtime <= dst.stat().st_mtime):
        return dst
    color = np.array(list(bytes.fromhex(tint)), dtype=np.float32)
    if source:
        img = bpy.data.images.load(str(source), check_existing=False)
        img.colorspace_settings.name = "Non-Color"
        size = 320
        img.scale(size, size)
        pixels = np.empty((size, size, 4), dtype=np.float32)
        img.pixels.foreach_get(pixels.ravel())
        bpy.data.images.remove(img)
        texture = pixels[::-1, :, :3]
        # Normalize exposure so the same palette works on dark scans and light weaves.
        texture = np.clip(texture / np.maximum(texture.mean(axis=(0, 1)), 0.04), 0.22, 1.85)
        v, u = np.mgrid[:size, :size] * (math.tau / size)
        wear = 0.035 * np.sin(4*u + np.sin(7*v)) * np.cos(3*v) + 0.018 * np.cos(97*u + 83*v)
        rgb = color * texture * (1 + wear[..., None])
    else:
        rgb = np.tile(color, (4, 4, 1))
    rgba = np.full((*rgb.shape[:2], 4), 255, dtype=np.uint8)
    rgba[..., :3] = np.clip(np.rint(rgb), 0, 255)
    return _save_png_from_array(dst, rgba)


def build_material_library(proc_tex: dict) -> dict:
    maps = dict(proc_tex)
    for family, folder in (("metal", "metal_plate_02"), ("rust", "rust_coarse_01"),
                           ("wood", "dark_wooden_planks")):
        maps[family + "_alb"] = POLYHAVEN_TEX / folder / f"{folder}_basecolor.jpg"
        normal = TEX_CACHE / f"{folder}_normal.jpg"
        if not normal.exists():
            img = bpy.data.images.load(str(POLYHAVEN_TEX / folder / f"{folder}_normal.jpg"))
            img.colorspace_settings.name = "Non-Color"
            img.scale(512, 512)
            img.filepath_raw = str(normal)
            img.file_format = "JPEG"
            img.save()
            bpy.data.images.remove(img)
        maps[family + "_nrm"] = normal

    mats = {}

    def material(key, name, tint, family=None, metal=0.0, rough=0.8, relief=0.45, glow=None):
        mat = mats[key] = bpy.data.materials.new(name=name)
        nt = mat.node_tree
        bsdf = nt.nodes["Principled BSDF"]
        bsdf.inputs["Metallic"].default_value = metal
        bsdf.inputs["Roughness"].default_value = rough
        albedo = _bake_albedo(name, maps[family + "_alb"] if family else None, tint)
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(str(albedo), check_existing=True)
        tex.image.colorspace_settings.name = "sRGB"
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        if family:
            tn = nt.nodes.new("ShaderNodeTexImage")
            tn.image = bpy.data.images.load(str(maps[family + "_nrm"]), check_existing=True)
            tn.image.colorspace_settings.name = "Non-Color"
            nm = nt.nodes.new("ShaderNodeNormalMap")
            nm.inputs["Strength"].default_value = relief
            nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
            nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
        if glow:
            bsdf.inputs["Emission Color"].default_value = (*glow[:3], 1)
            bsdf.inputs["Emission Strength"].default_value = glow[3]

    material("steel", "Steel_Gothic", "a4b5cb", "metal", .91, .29, .38)
    material("steel_bright", "Steel_Polished", "d4dfed", "metal", .94, .22, .24)
    material("dark_iron", "Iron_Blackened", "434653", "metal", .82, .36, .72)
    material("rusted_iron", "Iron_Rusted", "514338", "rust", .71, .51, .62)
    material("gold", "Gilded_Brass", "e4ad53", "metal", .87, .29, .26)
    material("bronze", "Aged_Bronze", "ab763d", "metal", .78, .41)
    material("chainmail", "Chainmail_Hauberk", "484e59", "chainmail", .76, .42, .78)
    material("leather", "Oiled_Leather", "59321e", "leather", .04, .49)
    material("leather_dark", "Dark_Leather", "321e17", "leather", .03, .58)
    material("wood", "Aged_Oak", "644126", "wood", .02, .65, .8)
    material("ash", "Ash_Wood", "ab794a", "wood", .02, .58)
    material("bone", "Weathered_Bone", "c0ac85", "bone", .02, .61)
    material("bone_dark", "Crypt_Bone", "9a937d", "bone", .02, .64)
    material("void_shadow", "Visor_Shadow", "070509", rough=.98)
    material("crimson", "Wool_Crimson", "8f0a1b", "cloth", rough=.83, relief=.27)
    material("wine", "Wool_Burgundy", "56091d", "cloth", rough=.86, relief=.28)
    material("teal", "Shroud_Teal", "0e484d", "cloth", rough=.84, relief=.34)
    material("violet", "Velvet_Violet", "40165f", "cloth", rough=.77, relief=.21)
    material("gambeson", "Gambeson_Charcoal", "303039", "quilt", rough=.87, relief=.84)
    material("linen", "Tattered_Linen", "80663d", "cloth")
    material("glow_cyan", "Glow_SoulCyan", "0cf6ff", glow=(.005, .86, 1, 3))
    material("glow_violet", "Glow_ArcaneViolet", "9326fd", glow=(.42, .015, 1, 4))
    material("glow_ember", "Glow_Ember", "ff3602", glow=(1, .066, .002, 5))
    material("amber", "Amber_Glass", "f89014", rough=.16, glow=(1, .32, .01, 1.5))
    return mats


class ArmorBuilder:
    def __init__(self, mats: dict):
        self.mats = mats
        self.mat_list: list = []
        self.mat_index: dict = {}
        self.bm = bmesh.new()
        self.deform_layer = self.bm.verts.layers.deform.new("Skin")
        self.uv_layer = self.bm.loops.layers.uv.new("UVMap")
        self.bone_to_idx: dict = {}

    def set_bones(self, bone_names: list):
        self.bone_to_idx = {n: i for i, n in enumerate(bone_names)}

    def _get_mat_idx(self, mat_key: str) -> int:
        if mat_key not in self.mat_index:
            self.mat_index[mat_key] = len(self.mat_list)
            self.mat_list.append(self.mats[mat_key])
        return self.mat_index[mat_key]

    def _assign_weights(self, verts, weights: dict):
        if not weights:
            return
        for v in verts:
            if not v.is_valid:
                continue
            d = v[self.deform_layer]
            for bname, w in weights.items():
                if w > 1e-4 and bname in self.bone_to_idx:
                    d[self.bone_to_idx[bname]] = w

    def _box_project_uv(self, faces, scale: float = 1.6):
        for f in faces:
            if not f.is_valid:
                continue
            n = f.normal
            ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
            for loop in f.loops:
                co = loop.vert.co
                if az >= ax and az >= ay:
                    u, v = co.x * scale, co.y * scale
                elif ax >= ay:
                    u, v = co.y * scale, co.z * scale
                else:
                    u, v = co.x * scale, co.z * scale
                loop[self.uv_layer].uv = (u, v)

    def _tag_faces(self, faces, mat_key: str, smooth: bool = True, uv_scale: float = 1.6):
        midx = self._get_mat_idx(mat_key)
        valid_f = [f for f in faces if f.is_valid]
        for f in valid_f:
            f.material_index = midx
            f.smooth = smooth
        for f in valid_f:
            f.normal_update()
        self._box_project_uv(valid_f, uv_scale)

    def loft_limb(
        self,
        p0: Vector,
        p1: Vector,
        profile: list,
        mat_key: str,
        weights_fn,
        segs: int = 12,
        cap: bool = True,
        smooth: bool = True,
        keel_front: float = 0.0,
        uv_scale: float = 1.8,
    ):
        axis = p1 - p0
        length = axis.length
        if length < 1e-5:
            return
        z_dir = axis / length
        ref = Vector((0.0, -1.0, 0.0)) if abs(z_dir.y) < 0.92 else Vector((1.0, 0.0, 0.0))
        x_dir = ref.cross(z_dir).normalized()
        y_dir = z_dir.cross(x_dir).normalized()

        rings = []
        created_verts = []
        for t, rx, ry, y_off in profile:
            center = p0 + axis * t + y_dir * y_off
            ring = []
            for i in range(segs):
                ang = (i / segs) * math.tau
                ca, sa = math.cos(ang), math.sin(ang)
                keel = keel_front * max(0.0, sa) ** 3
                pt = center + x_dir * (ca * rx) + y_dir * (sa * ry + keel)
                v = self.bm.verts.new(pt)
                ring.append(v)
                created_verts.append((v, t))
            rings.append(ring)

        for v, t in created_verts:
            self._assign_weights([v], weights_fn(t))

        faces = []
        for r_idx in range(len(rings) - 1):
            r0, r1 = rings[r_idx], rings[r_idx + 1]
            for i in range(segs):
                ni = (i + 1) % segs
                try:
                    faces.append(self.bm.faces.new((r0[i], r0[ni], r1[ni], r1[i])))
                except ValueError:
                    pass
        if cap:
            try:
                faces.append(self.bm.faces.new(list(reversed(rings[0]))))
            except ValueError:
                pass
            try:
                faces.append(self.bm.faces.new(rings[-1]))
            except ValueError:
                pass

        bmesh.ops.recalc_face_normals(self.bm, faces=faces)
        self._tag_faces(faces, mat_key, smooth=smooth, uv_scale=uv_scale)

    def add_ellipsoid(
        self,
        center: Vector,
        radii: Vector,
        mat_key: str,
        weights: dict,
        rot: Euler = None,
        u_seg: int = 14,
        v_seg: int = 10,
        smooth: bool = True,
        uv_scale: float = 2.0,
    ):
        ret = bmesh.ops.create_uvsphere(self.bm, u_segments=u_seg, v_segments=v_seg, radius=1.0)
        verts = ret["verts"]
        rmat = rot.to_matrix().to_4x4() if rot else Matrix.Identity(4)
        smat = Matrix.Diagonal((radii.x, radii.y, radii.z, 1.0))
        xform = Matrix.Translation(center) @ rmat @ smat
        for v in verts:
            v.co = xform @ v.co
        self._assign_weights(verts, weights)
        vset = set(verts)
        faces = {f for v in verts for f in v.link_faces}
        self._tag_faces(faces, mat_key, smooth=smooth, uv_scale=uv_scale)

    def add_box(
        self,
        center: Vector,
        size: Vector,
        mat_key: str,
        weights: dict,
        rot: Euler = None,
        bevel: float = 0.0,
        smooth: bool = False,
        uv_scale: float = 2.0,
    ):
        ret = bmesh.ops.create_cube(self.bm, size=1.0)
        verts = ret["verts"]
        rmat = rot.to_matrix().to_4x4() if rot else Matrix.Identity(4)
        smat = Matrix.Diagonal((size.x, size.y, size.z, 1.0))
        xform = Matrix.Translation(center) @ rmat @ smat
        for v in verts:
            v.co = xform @ v.co
        vset = set(verts)
        faces = {f for v in verts for f in v.link_faces}
        if bevel > 0.0:
            edges = list({e for f in faces for e in f.edges})
            bev = bmesh.ops.bevel(
                self.bm, geom=edges, offset=bevel, offset_type="OFFSET",
                segments=1, affect="EDGES", clamp_overlap=True
            )
            verts = [v for v in vset.union(bev["verts"]) if v.is_valid]
            vset = set(verts)
            faces = {f for v in verts for f in v.link_faces}
        self._assign_weights(verts, weights)
        self._tag_faces(faces, mat_key, smooth=smooth, uv_scale=uv_scale)

    def shell(self, rows, materials, weights, segments=24, deform=None, smooth=True):
        """Loft horizontal sections (centre, half-width, depth) with optional sculpted relief."""
        rings = []
        for i, (center, rx, ry) in enumerate(rows):
            ring = []
            for j in range(segments):
                a = j * math.tau / segments
                offset = Vector((rx * math.sin(a), -ry * math.cos(a), 0))
                if deform:
                    offset = deform(i, a, offset)
                ring.append(self.bm.verts.new(center + offset))
            self._assign_weights(ring, weights[i] if isinstance(weights, list) else weights)
            rings.append(ring)
        if isinstance(materials, str):
            materials = [materials] * (len(rows) - 1)
        for low, high, mat in zip(rings[:-1], rings[1:], materials, strict=True):
            faces = [self.bm.faces.new((low[j-1], low[j], high[j], high[j-1])) for j in range(segments)]
            self._tag_faces(faces, mat, smooth)
        for verts, mat in ((rings[0][::-1], materials[0]), (rings[-1], materials[-1])):
            self._tag_faces([self.bm.faces.new(verts)], mat, False)

    def rod(self, start, end, radius, mat, weights, tip=None, segs=8):
        tip = radius if tip is None else tip
        self.loft_limb(start, end, [(0, radius, radius, 0), (1, tip, tip, 0)],
                       mat, lambda _: weights, segs=segs)

    def stud(self, point, radius, mat, weights):
        self.add_ellipsoid(point, Vector((radius,) * 3), mat, weights, u_seg=8, v_seg=5)

    def add_cone_spike(self, base: Vector, tip: Vector, radius: float, mat_key: str, weights: dict, segs: int = 8):
        axis = tip - base
        length = axis.length
        if length < 1e-5:
            return
        z_dir = axis / length
        ref = Vector((0, 1, 0)) if abs(z_dir.y) < 0.9 else Vector((1, 0, 0))
        x_dir = ref.cross(z_dir).normalized()
        y_dir = z_dir.cross(x_dir).normalized()
        ring = [self.bm.verts.new(base + (x_dir * math.cos(i / segs * math.tau) + y_dir * math.sin(i / segs * math.tau)) * radius) for i in range(segs)]
        vtip = self.bm.verts.new(tip)
        self._assign_weights(ring + [vtip], weights)
        faces = [self.bm.faces.new((ring[i], ring[(i + 1) % segs], vtip)) for i in range(segs)]
        faces.append(self.bm.faces.new(list(reversed(ring))))
        bmesh.ops.recalc_face_normals(self.bm, faces=faces)
        self._tag_faces(faces, mat_key, smooth=False, uv_scale=2.2)

    def add_cloth_grid(self, grid_pts: list, mat_key: str, weights_grid: list, thickness: float = 0.015, uv_scale: float = 2.0, trim_mat: str = None):
        nrows, ncols = len(grid_pts), len(grid_pts[0])
        front_v = [[self.bm.verts.new(grid_pts[r][c]) for c in range(ncols)] for r in range(nrows)]
        back_v = []
        for r in range(nrows):
            row_b = []
            for c in range(ncols):
                p = grid_pts[r][c]
                pr = grid_pts[min(nrows - 1, r + 1)][c] - grid_pts[max(0, r - 1)][c]
                pc = grid_pts[r][min(ncols - 1, c + 1)] - grid_pts[r][max(0, c - 1)]
                n = pc.cross(pr)
                n = n.normalized() if n.length >= 1e-6 else Vector((0, 1, 0))
                vb = self.bm.verts.new(p - n * thickness)
                row_b.append(vb)
                self._assign_weights([front_v[r][c], vb], weights_grid[r][c])
            back_v.append(row_b)

        faces_main, faces_trim, rim_faces = [], [], []
        for r in range(nrows - 1):
            for c in range(ncols - 1):
                is_border = trim_mat and (c == 0 or c == ncols - 2 or r == nrows - 2)
                target = faces_trim if is_border else faces_main
                target.append(self.bm.faces.new((front_v[r][c], front_v[r][c + 1], front_v[r + 1][c + 1], front_v[r + 1][c])))
                target.append(self.bm.faces.new((back_v[r][c], back_v[r + 1][c], back_v[r + 1][c + 1], back_v[r][c + 1])))
        for r in range(nrows - 1):
            rim_faces.append(self.bm.faces.new((front_v[r][0], front_v[r + 1][0], back_v[r + 1][0], back_v[r][0])))
            rim_faces.append(self.bm.faces.new((front_v[r][ncols - 1], back_v[r][ncols - 1], back_v[r + 1][ncols - 1], front_v[r + 1][ncols - 1])))
        for c in range(ncols - 1):
            rim_faces.append(self.bm.faces.new((front_v[nrows - 1][c], front_v[nrows - 1][c + 1], back_v[nrows - 1][c + 1], back_v[nrows - 1][c])))
            rim_faces.append(self.bm.faces.new((front_v[0][c], back_v[0][c], back_v[0][c + 1], front_v[0][c + 1])))

        bmesh.ops.recalc_face_normals(self.bm, faces=faces_main + faces_trim + rim_faces)
        self._tag_faces(faces_main, mat_key, smooth=True, uv_scale=uv_scale)
        if trim_mat:
            self._tag_faces(faces_trim + rim_faces, trim_mat, smooth=True, uv_scale=uv_scale)
        else:
            self._tag_faces(rim_faces, mat_key, smooth=True, uv_scale=uv_scale)

    def to_mesh_object(self, name: str, armature_obj, bone_names: list):
        # Triangulate cleanly so glTF 2.0 exports MikkTSpace tangents with ZERO warnings!
        bmesh.ops.triangulate(self.bm, faces=self.bm.faces[:])
        # Project after triangulation. Non-planar panels can switch dominant
        # axis within a quad, collapsing one triangle's UVs in a quad projection.
        self.bm.normal_update()
        for key, idx in self.mat_index.items():
            scale = {"chainmail": 2.6, "gambeson": 2.9, "wood": 1.1}.get(key, 1.85)
            self._box_project_uv((f for f in self.bm.faces if f.material_index == idx), scale)
        mesh = bpy.data.meshes.new(name + "_Mesh")
        self.bm.to_mesh(mesh)
        self.bm.free()
        for m in self.mat_list:
            mesh.materials.append(m)
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        if armature_obj is not None:
            for bname in bone_names:
                obj.vertex_groups.new(name=bname)
            obj.parent = armature_obj
            mod = obj.modifiers.new("Armature", "ARMATURE")
            mod.object = armature_obj
        return obj


# ---------------------------------------------------------------------------
# 3. Heroic 7.3-Head-Tall Realistic Medieval Skeleton Coordinates
# ---------------------------------------------------------------------------
def compute_skeleton_joints(H: float, bulk: float = 1.0) -> dict:
    """Heroic 7.3-head medieval proportions: head ~0.138*H, strong shoulders, zero neck gaps."""
    z_foot = 0.0
    z_ankle = 0.056 * H
    z_knee = 0.278 * H
    z_hip = 0.495 * H
    z_spine = 0.590 * H
    z_chest = 0.720 * H
    z_neck = 0.818 * H
    z_head = (1 - 1 / 7.4) * H
    z_crown = 1.000 * H

    hip_x = 0.058 * H * bulk
    sh_x = 0.121 * H * bulk
    upper_arm_len = 0.162 * H
    lower_arm_len = 0.152 * H
    hand_len = 0.068 * H

    el_x = sh_x + 0.043 * H * bulk
    el_z = z_chest + 0.068 * H - upper_arm_len * 0.92
    el_y = 0.002 * H

    wr_x = el_x + 0.016 * H * bulk
    wr_z = el_z - lower_arm_len * 0.53
    wr_y = -0.126 * H

    hd_x = wr_x + 0.008 * H
    hd_z = wr_z - hand_len * 0.46
    hd_y = -0.183 * H

    return {
        "H": H,
        "bulk": bulk,
        "Root": (Vector((0, 0, 0)), Vector((0, 0, 0.12 * H)), None),
        "Hips": (Vector((0, 0, z_hip)), Vector((0, 0, z_spine)), "Root"),
        "Spine": (Vector((0, 0, z_spine)), Vector((0, 0, z_chest)), "Hips"),
        "Chest": (Vector((0, 0, z_chest)), Vector((0, 0, z_neck)), "Spine"),
        "Neck": (Vector((0, 0, z_neck)), Vector((0, 0, z_head)), "Chest"),
        "Head": (Vector((0, 0, z_head)), Vector((0, 0, z_crown)), "Neck"),
        "UpperLeg.L": (Vector((hip_x, 0, z_hip)), Vector((hip_x * 1.24, -0.008 * H, z_knee)), "Hips"),
        "LowerLeg.L": (Vector((hip_x * 1.24, -0.008 * H, z_knee)), Vector((hip_x * 1.52, 0.010 * H, z_ankle)), "UpperLeg.L"),
        "Foot.L": (Vector((hip_x * 1.52, 0.010 * H, z_ankle)), Vector((hip_x * 1.85, -0.095 * H, z_foot + 0.015 * H)), "LowerLeg.L"),
        "UpperLeg.R": (Vector((-hip_x, 0, z_hip)), Vector((-hip_x * 1.24, -0.008 * H, z_knee)), "Hips"),
        "LowerLeg.R": (Vector((-hip_x * 1.24, -0.008 * H, z_knee)), Vector((-hip_x * 1.52, 0.010 * H, z_ankle)), "UpperLeg.R"),
        "Foot.R": (Vector((-hip_x * 1.52, 0.010 * H, z_ankle)), Vector((-hip_x * 1.85, -0.095 * H, z_foot + 0.015 * H)), "LowerLeg.R"),
        "Shoulder.L": (Vector((0.03 * H, 0, z_neck - 0.025 * H)), Vector((sh_x, 0, z_chest + 0.068 * H)), "Chest"),
        "UpperArm.L": (Vector((sh_x, 0, z_chest + 0.068 * H)), Vector((el_x, el_y, el_z)), "Shoulder.L"),
        "LowerArm.L": (Vector((el_x, el_y, el_z)), Vector((wr_x, wr_y, wr_z)), "UpperArm.L"),
        "Hand.L": (Vector((wr_x, wr_y, wr_z)), Vector((hd_x, hd_y, hd_z)), "LowerArm.L"),
        "Shoulder.R": (Vector((-0.03 * H, 0, z_neck - 0.025 * H)), Vector((-sh_x, 0, z_chest + 0.068 * H)), "Chest"),
        "UpperArm.R": (Vector((-sh_x, 0, z_chest + 0.068 * H)), Vector((-el_x, el_y, el_z)), "Shoulder.R"),
        "LowerArm.R": (Vector((-el_x, el_y, el_z)), Vector((-wr_x, wr_y, wr_z)), "UpperArm.R"),
        "Hand.R": (Vector((-wr_x, wr_y, wr_z)), Vector((-hd_x, hd_y, hd_z)), "LowerArm.R"),
        "Cloak_Top": (Vector((0, 0.092 * H * bulk, z_neck - 0.015 * H)), Vector((0, 0.132 * H * bulk, z_spine + 0.04 * H)), "Chest"),
        "Cloak_Mid": (Vector((0, 0.132 * H * bulk, z_spine + 0.04 * H)), Vector((0, 0.168 * H * bulk, z_knee + 0.09 * H)), "Cloak_Top"),
        "Cloak_Low": (Vector((0, 0.168 * H * bulk, z_knee + 0.09 * H)), Vector((0, 0.212 * H * bulk, z_ankle + 0.05 * H)), "Cloak_Mid"),
    }


BONE_ORDER = [
    "Root", "Hips", "Spine", "Chest", "Neck", "Head",
    "UpperLeg.L", "LowerLeg.L", "Foot.L",
    "UpperLeg.R", "LowerLeg.R", "Foot.R",
    "Shoulder.L", "UpperArm.L", "LowerArm.L", "Hand.L",
    "Shoulder.R", "UpperArm.R", "LowerArm.R", "Hand.R",
    "Cloak_Top", "Cloak_Mid", "Cloak_Low",
]


def create_armature(name: str, joints: dict):
    arm_data = bpy.data.armatures.new(name + "_Armature")
    arm_obj = bpy.data.objects.new(name + "_Rig", arm_data)
    bpy.context.scene.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")
    ebones = {}
    for bname in BONE_ORDER:
        head, tail, parent_name = joints[bname]
        eb = arm_data.edit_bones.new(bname)
        eb.head = head
        eb.tail = tail
        if parent_name:
            eb.parent = ebones[parent_name]
        ebones[bname] = eb
    bpy.ops.object.mode_set(mode="OBJECT")
    return arm_obj


# ---------------------------------------------------------------------------
# 4. Shared Realistic Medieval Neck/Gorget, Helmets, Skulls, Armor & Tabards
# ---------------------------------------------------------------------------
def build_solid_neck_gorget(ab: ArmorBuilder, joints: dict, collar_mat: str, neck_mat: str, trim_mat: str):
    """Continuous armored gorget + mail neck aventail so heads NEVER float detached!"""
    H = joints["H"]
    b = joints["bulk"]
    nk0 = joints["Neck"][0]
    hd0 = joints["Head"][0]
    # Broad sloped steel gorget plate seated cleanly onto upper chest & clavicles
    ab.loft_limb(
        nk0 - Vector((0, 0, 0.042 * H)),
        hd0 + Vector((0, 0, 0.032 * H)),
        [
            (0.00, 0.115 * H * b, 0.092 * H * b, 0.004 * H),
            (0.35, 0.072 * H * b, 0.068 * H * b, 0.002 * H),
            (0.75, 0.056 * H * b, 0.056 * H * b, 0.0),
            (1.00, 0.052 * H * b, 0.054 * H * b, 0.0),
        ],
        neck_mat,
        lambda t: {"Chest": 1.0 - t, "Neck": t} if t < 0.5 else {"Neck": 0.6, "Head": 0.4},
        segs=14,
    )
    # Beveled steel gorget rim ring
    ab.loft_limb(
        nk0 - Vector((0, 0, 0.022 * H)),
        nk0 + Vector((0, 0, 0.026 * H)),
        [(0.0, 0.104 * H * b, 0.088 * H * b, 0.0), (0.6, 0.078 * H * b, 0.074 * H * b, 0.0), (1.0, 0.066 * H * b, 0.066 * H * b, 0.0)],
        collar_mat, lambda _t: {"Chest": 0.65, "Neck": 0.35}, segs=14
    )
    ab.loft_limb(
        nk0 + Vector((0, 0, 0.020 * H)),
        nk0 + Vector((0, 0, 0.032 * H)),
        [(0.0, 0.070 * H * b, 0.070 * H * b, 0.0), (1.0, 0.068 * H * b, 0.068 * H * b, 0.0)],
        trim_mat, lambda _t: {"Neck": 0.7, "Chest": 0.3}, segs=14
    )


def build_anatomical_skull(ab, joints, bone_mat, eye_glow):
    h0, h1, _ = joints["Head"]
    h = h1.z - h0.z
    w = {"Head": 1.0}

    def p(x, y, z):
        return h0 + Vector((x, y - .09, z)) * h

    def oval(x, y, z, rx, ry, rz, mat, tilt=0):
        ab.add_ellipsoid(p(x, y, z), Vector((rx, ry, rz)) * h, mat, w,
                         rot=Euler((0, tilt, 0)), u_seg=12, v_seg=8)

    # Temple hollows, zygomatic arches and sloping rami frame the orbital cavities.
    ab.shell([(p(0, y, z), rx*h, ry*h) for z, y, rx, ry in (
        (.24, -.03, .20, .25), (.38, .04, .29, .32), (.55, .06, .36, .41),
        (.70, .04, .375, .45), (.84, .06, .34, .39), (.94, .08, .24, .28),
        (1, .08, .08, .1))], bone_mat, w)
    oval(0, -.298, .255, .215, .155, .125, bone_mat)
    oval(0, -.29, .165, .212, .149, .086, "void_shadow")
    oval(0, -.278, .079, .195, .16, .078, bone_mat)
    for s in (-1, 1):
        oval(s*.268, -.268, .375, .099, .153, .076, bone_mat, -.37*s)
        ab.rod(p(.268*s, -.125, .36), p(.148*s, -.283, .066), .062*h, bone_mat, w, .043*h)
        oval(.157*s, -.374, .49, .142, .077, .122, "void_shadow", -.28*s)
        oval(.17*s, -.382, .606, .191, .094, .058, bone_mat, -.32*s)
        oval(.15*s, -.452, .49, .062, .028, .037, eye_glow, -.28*s)
        oval(.029*s, -.443, .361, .037, .026, .09, "void_shadow", -.21*s)
        for i in range(4):
            x = s * (.025 + i*.05)
            for z in (.14, .206):
                oval(x, -.437 + x*x*1.72, z, .023, .021, .036, bone_mat)


def build_cowl(ab, joints, mat, edging):
    # Arch sections run over the crown from the left shoulder to the right.
    # The rear sections gather into a hooked liripipe behind the skull.
    h0, h1, _ = joints["Head"]
    h = h1.z - h0.z
    grid, weights = [], []
    for y, width, top, hem in (
        (-.74, .455, 1.04, -.33), (-.707, .478, 1.08, -.31),
        (-.62, .50, 1.105, -.29), (-.46, .53, 1.14, -.28),
        (-.26, .55, 1.165, -.29), (-.05, .56, 1.17, -.28),
        (.15, .54, 1.13, -.26), (.35, .49, 1.06, -.28),
        (.52, .37, .97, -.28), (.63, .27, .84, -.22),
        (.73, .16, .72, .13), (.83, .105, .54, .25),
        (.90, .065, .37, .21), (.96, .014, .105, .07)):
        row, wr = [], []
        for i in range(-18, 19):
            u = i / 18
            t = abs(u)
            a = min(1, t / .48) * math.pi / 2
            drop = max(0, (t - .48) / .52)
            x = width * math.sin(a) * (1 + drop**3 * (.87 + .35 * math.sin(5*y)))
            x *= 1 + .05 * math.sin(14*y + 4*t) * drop
            z = top - (top - hem) * (.37 * (1 - math.cos(a)) + .63 * drop)
            z += .12 * math.exp(-t * 12) * max(0, -y)
            depth = y + .17 * t * max(0, -y) + .08 * drop**2
            row.append(h0 + Vector((math.copysign(x, u), depth, z)) * h)
            blend = min(.94, max(0, (.3 - z) * 1.5))
            wr.append({"Head": 1-blend, "Chest": blend})
        grid.append(row)
        weights.append(wr)
    ab.add_cloth_grid(grid, mat, weights, thickness=h*.024)
    for i in range(36):
        ab.rod(grid[0][i], grid[0][i+1], h*.019, edging, weights[0][i], segs=6)
    # Deep interior behind the face, above the mantle.
    ab.add_ellipsoid(h0 + Vector((0, .11, .46))*h, Vector((.45, .36, .61))*h,
                     "void_shadow", {"Head": 1.0})


def build_gothic_helmet(ab, joints, style, steel_mat, trim_mat, glow_mat=None):
    base, crown, _ = joints["Head"]
    h = crown.z - base.z
    w = {"Head": 1.0}
    king = style == "iron_crown_greathelm"
    sapper = style == "sapper_cap"
    build_solid_neck_gorget(ab, joints, steel_mat, "gambeson" if sapper else "chainmail", trim_mat)

    def p(x, y, z):
        return base + Vector((x, y - .055, z)) * h

    def plate(profile, mats, deform=None):
        ab.shell([(p(0, 0, z), x*h, y*h) for z, x, y in profile], mats, w, 32, deform)

    if style in ("armet", "iron_crown_greathelm"):
        # Deep orbital slot between a swept brow and a sharply keeled bevor.
        def visor(i, a, v):
            ridge = max(0, math.cos(a)) ** 12
            v.y -= h * ridge * (.045, .105, .14, .205, .19, .025, .06, .083, .085, .05, .03, .012, 0)[i]
            v.z -= h * (.065 if 3 <= i <= 8 else .035) * max(0, math.cos(a))**5
            return v

        plate([(-.04,.31,.376), (.06,.362,.45), (.28,.402,.525), (.49,.42,.56),
               (.514,.426,.555), (.529,.403,.475), (.617,.409,.48), (.636,.448,.565),
               (.672,.449,.555), (.81,.418,.49), (.91,.338,.40), (.98,.207,.245), (1,.06,.08)],
              [trim_mat, steel_mat, steel_mat, steel_mat, "void_shadow", glow_mat or "void_shadow",
               "void_shadow", trim_mat, steel_mat, steel_mat, steel_mat, steel_mat], visor)
        for s in (-1, 1):
            ab.stud(p(s*.415, -.056, .583), .078*h, trim_mat, w)
            ab.stud(p(s*.463, -.056, .583), .049*h, steel_mat, w)
            for k in range(4):
                x = .088 + .061*k
                y = -.525 * math.sqrt(1 - (x/.41)**2) - .16 * (1 - (x/.41)**2)**6
                ab.rod(p(s*x, y+.04, .192+.018*k), p(s*x, y-.028, .338+.018*k),
                       .017*h, "void_shadow", w)
        if king:
            plate([(.692,.46,.588), (.725,.474,.597), (.778,.465,.565), (.8,.456,.54)],
                  [trim_mat, steel_mat, trim_mat])
            for i in range(10):
                a = i * math.tau / 10
                x, y = math.sin(a)*.403, -math.cos(a)*.505
                tip = p(x*1.32, y*1.26, 1.32 if i % 2 == 0 else 1.075)
                ab.add_cone_spike(p(x,y,.74), tip, .117*h, trim_mat, w, 5)
                ab.stud(p(x*1.123,y*1.136,.759), .04*h, "dark_iron", w)
            ab.rod(p(0,-.653,.593), p(0,-.776,.42), .035*h, trim_mat, w, .018*h)
        else:
            comb = [p(0,y,z) for y,z in ((-.57,.614),(-.454,.867),(-.27,.99),(0,1.05),
                                           (.22,1.016),(.40,.903),(.48,.74))]
            for low, high in zip(comb, comb[1:]):
                ab.rod(low, high, .046*h, steel_mat, w)
                offset = Vector((0,0,.037*h))
                ab.rod(low+offset, high+offset, .015*h, trim_mat, w)
        return

    plate([(-.09,.306,.35),(.17,.354,.41),(.35,.388,.44),(.61,.418,.473),
           (.723,.421,.48),(.877,.36,.406),(.98,.214,.257),(1,.06,.08)],
          [steel_mat if sapper else "chainmail"]*2 + ["void_shadow",trim_mat] + [steel_mat]*3)
    if sapper:
        for a in (0, math.pi/2):
            for k in range(12):
                def strap(i):
                    t = math.pi*i/12
                    return p(.415*math.cos(t)*math.sin(a), .48*math.cos(t)*math.cos(a), .698+.314*math.sin(t))
                ab.rod(strap(k), strap(k+1), h*.035, "dark_iron", w)
        for s in (-1,1):
            ab.rod(p(s*.168,-.34,.497), p(s*.168,-.529,.497), .154*h, "dark_iron", w, segs=16)
            ab.rod(p(s*.168,-.522,.497), p(s*.168,-.568,.497), .131*h, "bronze", w, segs=16)
            ab.add_ellipsoid(p(s*.168,-.57,.497), Vector((.102,.041,.102))*h, "amber", w)
        for z in (.13,.21,.29):
            ab.rod(p(-.094,-.402,z), p(.094,-.402,z), .018*h, trim_mat, w)
    else:
        plate([(.466,.694,.745),(.496,.698,.75),(.66,.453,.517),(.735,.433,.488)],
              [trim_mat, steel_mat, trim_mat])
        for k in range(-3,4):
            ab.stud(p(.44*math.sin(k*.42),-.506*math.cos(k*.42),.704), .023*h, "steel_bright", w)


def build_armored_humanoid_body(
    ab: ArmorBuilder,
    joints: dict,
    plate_mat: str,
    under_mat: str,
    trim_mat: str,
    leather_mat: str,
    tabard_mat: str = None,
    pauldron_tiers: int = 3,
    spiked_pauldrons: bool = False,
    chest_glow: str = None,
    right_gauntlet_glow: str = None,
):
    H, b = joints["H"], joints["bulk"]
    hips, chest = {"Hips": 1.0}, {"Chest": 1.0}
    heavy = plate_mat in ("steel", "dark_iron")
    runner = plate_mat == "leather_dark"
    sapper = plate_mat == "leather"
    knight = bool(right_gauntlet_glow)
    edge = "steel_bright" if knight else trim_mat

    def p(x, y, z):
        return Vector((x*b, y*b, z)) * H

    def section(z, width, depth):
        return p(0, 0, z), width*H*b, depth*H*b

    ab.shell([section(*r) for r in ((.414,.111,.076),(.505,.113,.082),(.56,.091,.072),
              (.675,.106,.079),(.766,.127,.082),(.809,.093,.064))],
             under_mat, [hips,hips,hips,{"Spine":1},chest,chest])
    # Flutes converge on the lower point of the plackart.
    def flutes(i, a, v):
        f = max(0, math.cos(a))
        v.y -= H*b * (.014*f**12 + .0045*f**2*math.cos(16*a)) * (0.5 if not heavy else 1)
        v.z -= H*.036*f**5 * (1 if i < 3 else .35)
        return v

    ab.shell([section(*r) for r in ((.60,.093,.083),(.609,.096,.085),(.655,.113,.097),
              (.723,.131,.106),(.765,.134,.098),(.804,.11,.079),(.82,.081,.068))],
             [trim_mat] + [plate_mat]*5, [{"Spine":1}]*2+[{"Spine":.5,"Chest":.5}]+[chest]*4,
             segments=64, deform=flutes)

    # Overlapping abdominal lames, fauld and a studded war belt.
    for k in range(3):
        z = .55 + k*.032
        r = .103 - .005*k
        ab.shell([section(z,r,.087), section(z+.005,r,.087), section(z+.043,r-.008,.08)],
                 [edge,plate_mat], {"Spine":.7, "Hips":.3})
    ab.shell([section(.497,.117,.091),section(.507,.116,.094),section(.552,.106,.092),
              section(.56,.106,.087)], [trim_mat,leather_mat,leather_mat], hips)
    for k in range(-3,4):
        ab.stud(p(.112*math.sin(k*.36),-.093*math.cos(k*.36),.529), H*.005, trim_mat, hips)
    for scale, mat, y in ((1,trim_mat,-.096),(.7,leather_mat,-.103)):
        ab.add_box(p(0,y,.529), Vector((.057*scale,.014,.039*scale))*H, mat, hips, bevel=.003*H)
    ab.rod(p(-.022,-.112,.53),p(.009,-.112,.53),H*.003,trim_mat,hips)

    if tabard_mat:
        grid, weights = [], []
        for r in range(16):
            v = r/15
            row = []
            for i in range(-9,10):
                u = i/9
                tear = (.009*math.sin(i*4) + .043*(i%4 == 1)) if (runner or spiked_pauldrons or not heavy) else 0
                z = .508 - v*(.238 if heavy else .185) + v**5*(.057*abs(u) + tear)
                y = -.095 - .036*v + .009*u*u + .004*math.cos(u*9+v*3)
                row.append(p(u*(.055+.008*v)+.016*v*v, y, z))
            grid.append(row)
            weights.append([hips]*len(row))
        ab.add_cloth_grid(grid,tabard_mat,weights,thickness=.003*H)
        if heavy:
            for col in (1,-2):
                for r in range(15):
                    d = Vector((0,-.003*H,0))
                    ab.rod(grid[r][col]+d,grid[r+1][col]+d,H*.002,trim_mat,hips,segs=5)
            # Pointed heraldic cross in laid gold cord.
            for x,z,x2,z2 in ((0,.46,0,.332),(-.036,.424,.036,.424),(-.03,.41,-.03,.437),(.03,.41,.03,.437)):
                ab.rod(p(x,-.113-(.46-z)*.17,z),p(x2,-.113-(.46-z2)*.17,z2),.004*H,trim_mat,hips)

    if chest_glow:
        for radius, y, mat in ((.038,-.122,trim_mat),(.031,-.132,"dark_iron"),(.018,-.14,chest_glow)):
            ab.add_ellipsoid(p(0,y,.72), Vector((radius,.012,radius*1.38))*H,mat,chest,
                             u_seg=8,v_seg=6,smooth=False)
        for s in (-1,1):
            for k in range(3):
                z = .68 + k*.029
                start, mid, end = p(s*.024,-.119,z),p(s*.068,-.096,z+.019),p(s*.099,-.065,z+.052)
                for a, c in ((start,mid),(mid,end)):
                    ab.rod(a,c,.006*H,trim_mat,chest,.004*H)
                    if not heavy:
                        d = Vector((0,-.005*H,0))
                        ab.rod(a+d,c+d,.0017*H,chest_glow,chest)
    if runner or sapper:
        for s in (-1,1):
            for a, c in ((p(s*.103,-.04,.814),p(s*.078,-.094,.744)),
                         (p(s*.078,-.094,.744),p(s*.046,-.098,.571))):
                ab.rod(a,c,H*.012,leather_mat,chest)
                ab.stud(c,H*.009,"bronze",chest)
        if runner:
            for k in range(4):
                for i in range(-4,5):
                    a = i*.227
                    ab.add_box(p(.132*math.sin(a),-.111*math.cos(a),.654+.032*k),
                               Vector((.025,.009,.042))*H, "leather", chest,
                               Euler((0,.08,a)),bevel=.003*H)
                    ab.stud(p(.137*math.sin(a),-.117*math.cos(a),.665+.032*k),.0028*H,"bronze",chest)

    for s, side in ((1,"L"),(-1,"R")):
        upper, lower, hand = [part+"."+side for part in ("UpperArm","LowerArm","Hand")]
        sh, el, _ = joints[upper]
        wr, grip, _ = joints[hand]
        uw, lw, hw = {upper:1}, {lower:1}, {hand:1}

        def limb(start, end, profile, mat, weights):
            ab.loft_limb(start,end,[(t,rx*H*b,ry*H*b,0) for t,rx,ry in profile],
                         mat,lambda _: weights,segs=16)

        limb(sh,el,[(-.09,.043,.045),(.5,.046,.047),(1,.033,.034)],under_mat,uw)
        # Sloped spaulders with rolled edges and an overlapping fan of lames.
        def slope(i, a, v):
            v.z -= s*v.x*.41 + H*.012*max(0,math.cos(a))**4
            return v

        for k in reversed(range(pauldron_tiers)):
            center = sh + p(s*(.014 + .012*k),0,.007-.034*k)
            r = .073 - k*.008
            profile = ((-.022,r),(-.017,r+.002),(-.011,r),(.019,r*.86),(.042,r*.56),(.051,r*.22))
            rows = [(center+p(0,0,z),x*H*b,x*H*b*1.13) for z,x in profile]
            ab.shell(rows,[edge,trim_mat,plate_mat,plate_mat,plate_mat],uw,24,slope)
            for a in (-.45,.45):
                ab.stud(center+p(r*math.sin(a),-r*math.cos(a)*1.14,-.018-s*r*math.sin(a)*.41),
                        H*.0045,trim_mat,uw)
        if spiked_pauldrons:
            for k in (-1,0,1):
                start = sh + p(s*.045,.038*k,.024)
                ab.stud(start,.019*H,trim_mat,uw)
                ab.add_cone_spike(start,start+p(s*.055,.035*k,.097-.026*abs(k)),.017*H,plate_mat,uw)
        ab.stud(el,.04*H*b,plate_mat,{upper:.5,lower:.5})
        limb(el,wr,[(0,.034,.035),(.28,.041,.041),(.86,.028,.029),(1.11,.032,.032)],plate_mat,lw)
        for t,radius in ((.17,.041),(.83,.032),(.98,.034)):
            ab.rod(el.lerp(wr,t),el.lerp(wr,t+.048),radius*H*b,trim_mat,lw,segs=16)
        if knight and side == "R":
            for t in (.57,.69):
                ab.rod(el.lerp(wr,t),el.lerp(wr,t+.036),(.045-.014*t)*H*b,right_gauntlet_glow,lw,segs=16)
        build_hand(ab,wr,grip,H,hw,plate_mat,s)

        thigh, shin, foot = [part+"."+side for part in ("UpperLeg","LowerLeg","Foot")]
        hip, knee, _ = joints[thigh]
        ankle = joints[foot][0]
        tw, sw, fw = {thigh:1},{shin:1},{foot:1}
        limb(hip,knee,[(-.07,.057,.063),(.34,.06,.062),(.75,.045,.05),(1,.039,.041)],
             plate_mat if heavy else under_mat,tw)
        for k in range(3):
            c = hip.lerp(knee,.075+.132*k) + p(s*.021,-.017,0)
            width = .059 - .003*k
            ab.shell([(c+p(0,0,z),width*H*b*r,.068*H*b*r)
                      for z,r in ((-.024,1),(-.018,1.02),(.019,.9))],
                     [trim_mat,plate_mat],tw,20,slope)
        kw = {thigh:.5, shin:.5}
        ab.stud(knee,.044*H*b,under_mat,kw)
        ab.shell([(knee+p(0,-.022,z),x*H*b,y*H*b) for z,x,y in (
            (-.046,.033,.031),(-.038,.041,.036),(0,.049,.052),(.032,.044,.039),(.04,.04,.036))],
            [edge,plate_mat,plate_mat,edge],kw,16)
        ab.stud(knee+p(s*.045,-.02,0),.012*H,trim_mat,kw)
        boot = plate_mat if heavy else leather_mat
        limb(knee,ankle,[(.07,.041,.043),(.36,.045,.048),(.77,.029,.034),(1.09,.032,.035)],boot,sw)
        for t,r in ((.22,.047),(.74,.034),(.925,.034)):
            ab.rod(knee.lerp(ankle,t),knee.lerp(ankle,t+.042),r*H*b,edge if heavy else plate_mat,sw,segs=16)
        if heavy:
            ab.rod(knee.lerp(ankle,.14)+p(0,-.044,0),ankle+p(0,-.034,0),.005*H,edge,sw,.002*H)
        build_boot(ab,ankle,H,fw,s,boot,edge)


def build_hand(ab, wrist, grip, H, weights, mat, s):
    ab.rod(wrist,grip,.028*H,"leather_dark",weights,.031*H)
    ab.stud(wrist,.03*H,mat,weights)
    ab.add_ellipsoid(grip,Vector((.029,.026,.036))*H,"leather_dark",weights)
    for i in range(4):
        c = grip + Vector((s*.003,-.017,.021-i*.014))*H
        ab.rod(c+Vector((-s*.021,0,0))*H,c+Vector((s*.021,0,0))*H,.008*H,mat,weights)
    ab.rod(grip+Vector((-s*.022,.012,.021))*H,grip+Vector((-s*.029,-.019,0))*H,.011*H,mat,weights)


def build_boot(ab, ankle, H, weights, s, mat, edge):
    def toe(i, a, v):
        v.x -= s*v.y*.19
        return v
    profile = [(0,-.034,.034,.083),(.01,-.034,.036,.084),(.024,-.035,.036,.085),
               (.041,-.02,.035,.069),(.061,0,.032,.044),(.084,.005,.029,.035)]
    ab.shell([(Vector((ankle.x,y*H,z*H)),rx*H,ry*H) for z,y,rx,ry in profile],
             ["leather_dark",mat,mat,mat,mat],weights,24,toe)
    for k in range(4):
        y = -.029-.021*k
        z = .054-.007*k
        width = .034-.001*k*k
        ab.shell([(Vector((ankle.x-s*y*.19*H,y*H,level*H)),width*r*H,.025*H*r)
                  for level,r in ((z-.017,1),(z-.013,1.025),(z,.73))],
                 [edge,mat],weights,16,toe)


def build_flowing_cloak(ab: ArmorBuilder, joints: dict, cloth_mat: str, trim_mat: str = None, tattered: bool = False, full_length: float = 0.76):
    H, b = joints["H"], joints["bulk"]
    sh_z = joints["Chest"][1].z - 0.020 * H
    top_w, bot_w = 0.148 * H * b, 0.296 * H * b
    nrows, ncols = 20, 41
    grid, wgrid = [], []
    for r in range(nrows):
        v = r / (nrows - 1)
        row_pts, row_w = [], []
        z = sh_z - v * (full_length * H)
        half_w = top_w + (bot_w - top_w) * (v ** 0.85)
        y_base = (0.079 + 0.116 * v + 0.044 * (v ** 2)) * H * b
        if v < 0.15:
            bw = {"Chest": 0.65, "Cloak_Top": 0.35}
        elif v < 0.45:
            t = (v - 0.15) / 0.30
            bw = {"Cloak_Top": 1.0 - t, "Cloak_Mid": t}
        elif v < 0.78:
            t = (v - 0.45) / 0.33
            bw = {"Cloak_Mid": 1.0 - t, "Cloak_Low": t}
        else:
            bw = {"Cloak_Low": 1.0}
        for c in range(ncols):
            u = (c / (ncols - 1)) * 2.0 - 1.0
            x = u * half_w + .058 * v*v*H
            pleat = math.cos(u * math.pi * 5.0 + v * 2) * (0.014 + 0.024 * v) * H
            wrap = u*u * (.064+.08*v) * H
            z_mod = z + (abs(math.sin(c * 2.3 + 0.5)) * 0.085 * H * v**7 if tattered else 0.0)
            row_pts.append(Vector((x, y_base + pleat - wrap, max(0.04 * H, z_mod))))
            row_w.append(bw)
        grid.append(row_pts)
        wgrid.append(row_w)
    ab.add_cloth_grid(grid, cloth_mat, wgrid, thickness=0.0035 * H, uv_scale=2.2, trim_mat=trim_mat)


# ---------------------------------------------------------------------------
# 5. Seven Distinct Realistic Dark-Medieval Characters
# ---------------------------------------------------------------------------
def build_knight_warden(mats: dict):
    joints = compute_skeleton_joints(H=1.86, bulk=1.02)
    arm = create_armature("KnightWarden", joints)
    ab = ArmorBuilder(mats)
    ab.set_bones(BONE_ORDER)
    H = joints["H"]

    build_armored_humanoid_body(
        ab, joints,
        plate_mat="steel", under_mat="chainmail", trim_mat="gold", leather_mat="leather",
        tabard_mat="crimson", pauldron_tiers=3, spiked_pauldrons=False,
        chest_glow=None, right_gauntlet_glow="glow_cyan",
    )
    build_gothic_helmet(ab, joints, "armet", "steel", "gold")
    build_flowing_cloak(ab, joints, "crimson", trim_mat="gold", tattered=False, full_length=0.72)

    # Belted knight longsword in leather scabbard at left hip (+X)
    hip_l = joints["Hips"][0] + Vector((0.125 * H, 0.01 * H, 0.02 * H))
    tip_l = hip_l + Vector((0.05 * H, 0.34 * H, -0.44 * H))
    ab.loft_limb(hip_l, tip_l, [(0.0, 0.024, 0.014, 0.0), (1.0, 0.014, 0.008, 0.0)], "leather", lambda _t: {"Hips": 1.0}, segs=8)
    hilt_top = hip_l - (tip_l - hip_l).normalized() * 0.24
    ab.loft_limb(hip_l, hilt_top, [(0.0, 0.015, 0.015, 0.0), (1.0, 0.013, 0.013, 0.0)], "leather_dark", lambda _t: {"Hips": 1.0}, segs=8)
    ab.add_box(hip_l, Vector((0.04, 0.21, 0.024)), "gold", {"Hips": 1.0}, bevel=0.004)
    ab.add_ellipsoid(hilt_top, Vector((0.026, 0.026, 0.032)), "gold", {"Hips": 1.0}, u_seg=10, v_seg=8)

    mesh_obj = ab.to_mesh_object("KnightWarden_Mesh", arm, BONE_ORDER)
    sock = bpy.data.objects.new("Socket_MarkHand", None)
    bpy.context.scene.collection.objects.link(sock)
    sock.parent = arm
    sock.parent_type = "BONE"
    sock.parent_bone = "Hand.R"
    sock.location = (0, 0.06, 0)
    return arm, [mesh_obj, sock], joints, ["Idle", "Walk", "Running_A", "Dodge", "Command_Mark", "Cheer"]


def build_wraith_minion(mats: dict):
    """Spectral Armored Grave-Wraith Sappers/Breacher with open hooded skull + glowing ribcage + siege crowbar!"""
    joints = compute_skeleton_joints(H=1.80, bulk=0.90)
    arm = create_armature("WraithMinion", joints)
    ab = ArmorBuilder(mats)
    ab.set_bones(BONE_ORDER)
    H = joints["H"]

    # Dark corroded armor + gaunt skeletal skull + tattered teal tabard/mantle!
    build_armored_humanoid_body(
        ab, joints,
        plate_mat="rusted_iron", under_mat="gambeson", trim_mat="dark_iron", leather_mat="leather_dark",
        tabard_mat="teal", pauldron_tiers=2, spiked_pauldrons=False,
        chest_glow="glow_cyan",
    )
    build_solid_neck_gorget(ab, joints, "teal", "gambeson", "rusted_iron")
    build_anatomical_skull(ab, joints, "bone_dark", "glow_cyan")
    build_cowl(ab, joints, "teal", "teal")
    build_flowing_cloak(ab, joints, "teal", tattered=True, full_length=.72)

    hr = joints["Hand.R"][1]
    w = {"Hand.R":1}
    axis = Vector((-.31,-.55,.77)).normalized()
    claw = hr + axis*.91
    ab.rod(hr-axis*.46,claw,.021,"dark_iron",w,.029)
    ab.add_cone_spike(hr-axis*.45,hr-axis*.58,.026,"steel",w)
    for i in range(5):
        start = hr+axis*(.54+i*.057)
        ab.rod(start,start+axis*.012,.03,"rusted_iron",w)
        ab.rod(start+axis*.023,start+axis*.029,.028,"glow_cyan",w)
    last = claw
    for i in range(1,10):
        t = i*math.pi/9
        point = claw + axis*(.104*math.sin(t)) + Vector((-.112,-.044,0))*(1-math.cos(t))
        ab.rod(last,point,.038-i*.002,"dark_iron",w)
        last = point
    ab.add_cone_spike(last,last-axis*.098,.026,"steel",w,4)

    mesh_obj = ab.to_mesh_object("WraithMinion_Mesh", arm, BONE_ORDER)
    return arm, [mesh_obj], joints, ["Idle_Combat", "Running_A", "Pry_Loop", "Throw_Brick", "Hit_A"]


def build_wraith_necromancer(mats: dict):
    joints = compute_skeleton_joints(H=1.94, bulk=0.90)
    arm = create_armature("WraithNecromancer", joints)
    ab = ArmorBuilder(mats)
    ab.set_bones(BONE_ORDER)
    H = joints["H"]

    build_solid_neck_gorget(ab, joints, "bronze", "violet", "gold")
    build_anatomical_skull(ab, joints, "bone", "glow_violet")
    build_cowl(ab, joints, "violet", "bronze")
    hw = {"Head":.5, "Chest":.5}
    halo = Vector((0,.12,.94))*H
    for i in range(40):
        a = i*math.tau/40
        def radial(t):
            return Vector((math.sin(t),0,math.cos(t)))
        for r,mat in ((.157,"dark_iron"),(.143,"bronze")):
            ab.rod(halo+radial(a)*r*H, halo+radial(a+math.tau/40)*r*H, .009, mat, hw)
        if i%2 == 0:
            inner = halo+radial(a)*.14*H
            tip = halo+radial(a)*(.24 if i%10 == 0 else .193)*H
            ab.add_cone_spike(inner,tip,.023,"bronze" if i%4 else "dark_iron",hw,5)
            ab.stud(halo+radial(a)*.15*H,.014,"gold",hw)

    def folds(i,a,v):
        v *= 1 + .083*math.cos(a*12+i*.31) + .037*math.cos(a*19-i*.25)
        v.z += H*(.009*math.sin(a*5) + .036*max(0,math.cos(a))**5) * max(0,1-i*.23)
        return v
    rows = [(.019,.205),(.031,.204),(.043,.201),(.16,.17),(.3,.143),(.45,.114),
            (.54,.089),(.665,.105),(.755,.128),(.816,.093)]
    ab.shell([(Vector((0,0,z))*H,r*H,r*.84*H) for z,r in rows],
             ["violet","bronze"]+["violet"]*7,
             [{"LowerLeg.L":.5,"LowerLeg.R":.5}]*4+[{"Hips":1}]*3+[{"Spine":1}]+[{"Chest":1}]*2,
             80,folds)
    belt = {"Hips":1}
    ab.shell([(Vector((0,0,z))*H,x*H,x*.9*H) for z,x in ((.49,.117),(.5,.118),(.564,.108),(.574,.11))],
             ["gold","bronze","gold"],belt)
    for s,side in ((1,"L"),(-1,"R")):
        sh,el,_ = joints["UpperArm."+side]
        wr,grip,_ = joints["Hand."+side]
        uw, lw = {"UpperArm."+side:1}, {"LowerArm."+side:1}
        build_boot(ab,joints["Foot."+side][0],H,{"Foot."+side:1},s,"leather_dark","bronze")
        ab.rod(sh,el,H*.056,"violet",uw,H*.046,16)
        ab.stud(el,H*.048,"violet",uw)
        ab.rod(el,wr,H*.047,"violet",lw,H*.065,16)
        ab.rod(el.lerp(wr,.87),wr,H*.066,"bronze",lw,H*.068,16)
        ab.rod(el.lerp(wr,.97),wr,H*.069,"gold",lw,H*.069,16)
        build_hand(ab,wr,grip,H,{"Hand."+side:1},"bone",s)
        ab.shell([(sh+Vector((s*.017,0,z))*H,x*H,x*H) for z,x in
                  ((-.025,.078),(-.014,.08),(.034,.055),(.052,.021))],
                 ["gold","dark_iron","bronze"],uw)
        for k in range(3):
            a = sh+Vector((s*(.026+k*.014),0,.03))*H
            ab.add_cone_spike(a,a+Vector((s*.039,0,.087-.018*k))*H,.024,"bronze",uw)
        for k in range(2):
            chain = [Vector((s*.109*t,-.128+.067*t*t,.68+.107*t**2+k*.029))*H
                     for t in np.linspace(0,1,15)]
            for a,c in zip(chain,chain[1:]):
                ab.rod(a,c,.006,"gold",{"Chest":1},segs=6)
        ab.rod(Vector((s*.035,-.106,.504))*H,Vector((s*.062,-.176,.055))*H,.009,"bronze",belt)
    for z,y,r,mat in ((.68,-.131,.027,"gold"),(.68,-.148,.016,"glow_violet"),(.53,-.102,.032,"gold")):
        ab.stud(Vector((0,y,z))*H,r*H,mat,{"Chest":1} if z>.6 else belt)
    build_flowing_cloak(ab,joints,"violet",tattered=True,full_length=.756)

    hr = joints["Hand.R"][1]
    w = {"Hand.R":1}
    def shaft(t):
        return hr + Vector((-.085*t,-.032*t,t))
    top = shaft(.84)
    ab.rod(shaft(.035-hr.z),top,.018,"dark_iron",w,.03)
    for i in range(3):
        prev = shaft(.22)
        for k in range(1,19):
            a = i*math.tau/3 + k*.45
            r = .027+(.095*math.sin((k-13)*math.pi/6) if k>13 else 0)
            pt = shaft(.22+.048*k)+Vector((math.sin(a),math.cos(a),0))*r
            ab.rod(prev,pt,.012,"bronze" if i==1 else "dark_iron",w)
            prev = pt
        ab.add_cone_spike(prev,prev+Vector((0,0,.103)),.015,"gold",w)
    crystal = top+Vector((0,0,.157))
    ab.shell([(crystal+Vector((0,0,z)),r,r) for z,r in
              ((-.15,.007),(-.047,.063),(.058,.068),(.156,.004))],"glow_violet",w,6,smooth=False)

    mesh_obj = ab.to_mesh_object("WraithNecromancer_Mesh", arm, BONE_ORDER)
    sock = bpy.data.objects.new("Socket_CastTip", None)
    bpy.context.scene.collection.objects.link(sock)
    sock.parent = arm
    sock.parent_type = "BONE"
    sock.parent_bone = "Hand.R"
    bone = arm.data.bones["Hand.R"]
    sock.matrix_basis = (bone.matrix_local @ Matrix.Translation((0,bone.length,0))).inverted() @ Matrix.Translation(crystal)
    return arm, [mesh_obj, sock], joints, ["Idle_Combat", "Running_A", "Cast_Spell", "Hit_A"]


def build_shield(ab, width, height, transform, boss):
    """Cambered planks or plate, bound in metal with a projecting central spine."""
    w = {} if boss else {"LowerArm.L":1}
    face, rim, trim = ("dark_iron","bronze","gold") if boss else ("wood","dark_iron","steel")
    def p(x,z,d=0):
        return transform @ Vector((x*width, width*.41*x*x-d, z*height))
    grid = []
    for i in range(17):
        t = i/16
        row = []
        for j in range(-10,11):
            u = j/10
            x = .5*u*(1-.94*t**(4.5 if boss else 2.55))
            z = .49-t+.12*abs(u)**2*t**3 - (.103 if boss else .078)*abs(u)**1.4*(1-t)**4
            row.append(p(x,z))
        grid.append(row)
    ab.add_cloth_grid(grid,face,[[w]*21]*17,thickness=.045*width,trim_mat=rim)
    for s in (-1,1):
        for i in range(0,16,2):
            c = grid[i][s*9+10] + transform.to_3x3() @ Vector((0,-.048*width,0))
            ab.stud(c,.013*width,trim,w)
        for z in (.28,.12):
            a,b = p(0,z-.14,.06*width),p(s*.388,z,.066*width)
            ab.rod(a,b,.019*width,rim,w,.011*width)
        if boss:
            ab.add_cone_spike(p(s*.395,.39),p(s*.48,.583),.056,trim,w,6)
    if boss:
        ab.add_cone_spike(p(0,.46),p(0,.646),.067,rim,w,6)
    ab.rod(p(0,-.486,.048*width),p(0,.475,.048*width),.019*width,trim,w,.032*width)
    for d,r,m in ((.066,.153,rim),(.099,.121,trim),(.13,.097,face),(.167,.051,"glow_ember" if boss else trim)):
        ab.rod(p(0,.09,(d-.04)*width),p(0,.09,d*width),r*width,m,w,r*.88,10)
    for z in (-.085,.085):
        ab.rod(p(-.06,z),p(-.06,z,-.154),.022,"dark_iron",w)
    ab.rod(p(-.06,-.085,-.154),p(-.06,.085,-.154),.024,"leather_dark",w)


def shield_mount(joints):
    # Local -Y turns toward +X (the character's left). Keep the grip behind the board.
    grip = joints["Hand.L"][1]
    angle = math.radians(26)
    rot = Matrix.Rotation(angle,4,"Z")
    width = .96 if joints["H"] > 2 else .6
    return Matrix.Translation(grip) @ rot @ Matrix.Translation((.06*width,-.154,0))


def build_iron_king(mats: dict):
    joints = compute_skeleton_joints(H=2.58, bulk=1.14)
    arm = create_armature("EnemyIronKing", joints)
    ab = ArmorBuilder(mats)
    ab.set_bones(BONE_ORDER)
    build_armored_humanoid_body(
        ab, joints, plate_mat="dark_iron", under_mat="chainmail", trim_mat="bronze",
        leather_mat="leather_dark", tabard_mat="wine", pauldron_tiers=3,
        spiked_pauldrons=True, chest_glow="glow_ember")
    build_gothic_helmet(ab, joints, "iron_crown_greathelm", "dark_iron", "gold", "glow_ember")
    build_flowing_cloak(ab, joints, "wine", tattered=True, full_length=.756)

    # Build the six blades perpendicular to the actual haft axis.
    hr = joints["Hand.R"][1]
    w = {"Hand.R":1}
    axis = Vector((-.34,-.57,.749)).normalized()
    x = axis.cross(Vector((0,1,0))).normalized()
    y = axis.cross(x)
    def haft(t):
        return hr + axis*t
    ab.rod(haft(-.43),haft(1.208),.038,"dark_iron",w,.049,12)
    ab.rod(haft(-.344),haft(.19),.044,"leather_dark",w)
    ab.rod(haft(.724),haft(1.21),.099,"dark_iron",w,.112,12)
    for t,r in ((-.42,.069),(-.16,.05),(.152,.056),(.623,.077),(.713,.116),(1.182,.125)):
        ab.rod(haft(t),haft(t+.043),r,"bronze",w,r*.96,12)
    for i in range(6):
        a = i*math.tau/6
        radial = x*math.cos(a)+y*math.sin(a)
        lateral = axis.cross(radial)
        grid = [[haft(t)+radial*d+lateral*.018 for d in (.07,r-.032,r)]
                for t,r in ((.76,.124),(.82,.177),(.98,.251),(1.159,.265),(1.195,.152))]
        ab.add_cloth_grid(grid,"dark_iron",[[w]*3]*5,thickness=.036)
        for low,high in zip(grid,grid[1:]):
            ab.rod(low[-1],high[-1],.016,"gold",w,.011)
    ab.add_cone_spike(haft(1.21),haft(1.474),.081,"bronze",w,6)

    mesh_obj = ab.to_mesh_object("EnemyIronKing_Mesh", arm, BONE_ORDER)

    sb = ArmorBuilder(mats)
    build_shield(sb,.96,1.62,Matrix.Identity(4),True)
    shield_obj = sb.to_mesh_object("BossShield", None, [])
    shield_obj.parent = arm
    shield_obj.parent_type = "BONE"
    shield_obj.parent_bone = "LowerArm.L"
    bone = arm.data.bones["LowerArm.L"]
    tail = bone.matrix_local @ Matrix.Translation((0,bone.length,0))
    shield_obj.matrix_basis = tail.inverted() @ shield_mount(joints)
    # Every forearm vertex remains behind the curved board in bone space.
    inverse = shield_mount(joints).inverted()
    group = mesh_obj.vertex_groups["LowerArm.L"].index
    clearance = min((inverse @ v.co).y for v in mesh_obj.data.vertices
                    if any(g.group == group for g in v.groups))
    assert clearance > .096, f"Shield clearance too small: {clearance}"

    return arm, [mesh_obj, shield_obj], joints, ["Idle_Combat", "Walk", "Running_A", "Attack_Slam", "Hit_A", "Die"]


def build_shield_guard(mats: dict):
    joints = compute_skeleton_joints(H=1.82, bulk=1.00)
    arm = create_armature("EnemyShieldGuard", joints)
    ab = ArmorBuilder(mats)
    ab.set_bones(BONE_ORDER)

    build_armored_humanoid_body(
        ab, joints,
        plate_mat="steel", under_mat="gambeson", trim_mat="bronze", leather_mat="leather",
        tabard_mat="gambeson", pauldron_tiers=2,
    )
    build_gothic_helmet(ab, joints, "kettle_helm", "steel", "bronze")

    hr = joints["Hand.R"][1]
    w = {"Hand.R":1}
    axis = Vector((-.052,-.069,1)).normalized()
    bottom, top = hr-axis*(hr.z-.048),hr+axis*.986
    ab.rod(bottom,top,.018,"ash",w,.021,12)
    ab.rod(bottom,bottom+axis*.117,.023,"dark_iron",w)
    ab.rod(top-axis*.124,top+axis*.068,.028,"dark_iron",w)
    for t in (-.113,-.071,.012):
        ab.rod(top+axis*t,top+axis*(t+.014),.031,"bronze",w)
    ab.loft_limb(top,top+axis*.325,[(0,.018,.012,0),(.28,.055,.017,0),(.56,.042,.014,0),
                 (1,.002,.002,0)],"steel_bright",lambda _:w,segs=4,smooth=False)
    build_shield(ab,.60,1.04,shield_mount(joints),False)

    mesh_obj = ab.to_mesh_object("EnemyShieldGuard_Mesh", arm, BONE_ORDER)
    return arm, [mesh_obj], joints, ["Idle_Combat", "Walk", "Running_A", "Attack_Swing", "Hit_A", "Die"]


def build_sapper(mats: dict):
    joints = compute_skeleton_joints(H=1.78, bulk=1.00)
    arm = create_armature("EnemySapper", joints)
    ab = ArmorBuilder(mats)
    ab.set_bones(BONE_ORDER)

    build_armored_humanoid_body(
        ab, joints,
        plate_mat="leather", under_mat="gambeson", trim_mat="rusted_iron", leather_mat="leather_dark",
        tabard_mat="leather_dark", pauldron_tiers=2, spiked_pauldrons=False, chest_glow=None,
    )
    build_gothic_helmet(ab, joints, "sapper_cap", "leather", "dark_iron")

    # Carry the keg high and at an angle so its head and burning slow match clear the cap.
    ch = Vector((.107,.306,1.376))
    axis = Vector((.372,.033,.928)).normalized()
    w = {"Chest":1}
    def keg(t):
        return ch + axis*t
    ab.loft_limb(keg(-.357),keg(.357),[(0,.176,.176,0),(.24,.205,.205,0),(.5,.217,.217,0),
                 (.76,.205,.205,0),(1,.176,.176,0)],"wood",lambda _:w,segs=20,smooth=False)
    for t,r in ((-.347,.188),(-.2,.212),(0,.226),(.2,.212),(.347,.188)):
        ab.rod(keg(t-.022),keg(t+.022),r,"dark_iron",w,segs=20)
    ab.rod(keg(.35),keg(.402),.051,"bronze",w)
    point = keg(.4)
    for i in range(1,11):
        tip = keg(.4)+Vector((.019*i,-.012*i,.175*math.sin(i*.233)))
        ab.rod(point,tip,.012,"linen",w)
        point = tip
    ab.stud(point,.028,"glow_ember",w)
    for i in range(6):
        ab.add_cone_spike(point,point+Vector((.056*math.cos(i),.028*math.sin(i),.043+.012*i)),
                          .007,"amber",w,5)

    hr = joints["Hand.R"][1]
    w = {"Hand.R":1}
    axis = Vector((-.385,-.57,.722)).normalized()
    head = hr+axis*.639
    ab.rod(hr-axis*.277,head,.023,"wood",w,.029)
    ab.rod(head-axis*.14,head+axis*.053,.047,"dark_iron",w)
    cross = axis.cross(Vector((0,1,.31))).normalized()
    for side in (-1,1):
        last = head
        for i in range(1,9):
            t = i/8
            pt = head+cross*(side*t*(.325 if side==1 else .226))-axis*(.156*t*t)
            radius = .046*(1-.96*t) if side==1 else .04+.013*t
            ab.rod(last,pt,radius+.005,"steel" if i>=7 else "dark_iron",w,radius,5)
            last = pt
    mount = shield_mount(joints)
    w = {"LowerArm.L":1}
    def disc(x,y,z):
        return mount @ Vector((x,y,z))
    for depth,radius,mat in ((0,.223,"steel"),(-.02,.203,"dark_iron"),(-.047,.124,"bronze"),
                             (-.072,.105,"dark_iron"),(-.113,.073,"steel")):
        ab.rod(disc(0,depth+.032,0),disc(0,depth,0),radius,mat,w,radius*.94,24)
    for i in range(12):
        a = i*math.tau/12
        ab.stud(disc(.17*math.sin(a),-.026,.17*math.cos(a)),.011,"bronze",w)
    ab.rod(disc(0,0,0),joints["Hand.L"][1],.024,"leather_dark",w)

    mesh_obj = ab.to_mesh_object("EnemySapper_Mesh", arm, BONE_ORDER)
    return arm, [mesh_obj], joints, ["Idle_Combat", "Walk", "Running_A", "Attack_Swing", "Hit_A", "Die"]


def build_skull_runner(mats: dict):
    joints = compute_skeleton_joints(H=1.74, bulk=0.88)
    arm = create_armature("EnemySkullRunner", joints)
    ab = ArmorBuilder(mats)
    ab.set_bones(BONE_ORDER)

    build_armored_humanoid_body(
        ab, joints,
        plate_mat="leather_dark", under_mat="gambeson", trim_mat="rusted_iron", leather_mat="leather",
        tabard_mat="crimson", pauldron_tiers=1, spiked_pauldrons=False, chest_glow=None,
    )
    build_solid_neck_gorget(ab, joints, "crimson", "gambeson", "rusted_iron")
    build_anatomical_skull(ab, joints, "bone", "glow_ember")
    build_flowing_cloak(ab, joints, "crimson", tattered=True, full_length=.52)
    for i in range(3):
        ab.shell([(Vector((0,-.014,1.449+.023*i+z)),r,.121) for z,r in
                  ((-.022,.137),(0,.154),(.021,.142))],"crimson",{"Neck":1},24,
                 lambda _,a,v: v+Vector((0,0,.032*math.sin(a+i*.67))))
    for i in range(3):
        a = Vector((-.12,.04,1.465))
        tip = Vector((-.43-i*.043,.265,1.341+.083*i))
        ab.add_cloth_grid([[a.lerp(tip,t)+Vector((0,.076*math.sin(t*6),z*(1-.72*t)))
                            for z in (-.036,.036)] for t in np.linspace(0,1,12)],
                          "crimson", [[{"Chest":1}]*2]*12, thickness=.005)

    for s, side in ((1,"L"),(-1,"R")):
        grip = joints["Hand."+side][1]
        w = {"Hand."+side:1}
        axis = Vector((s*.46,-.76,.56 if s==1 else .29)).normalized()
        across = Vector((s*.8,0,-.6))
        across = (across-axis*across.dot(axis)).normalized()
        root = grip+axis*.111
        ab.rod(grip-axis*.143,root,.021,"leather",w)
        ab.stud(grip-axis*.142,.033,"bronze",w)
        for d in (-1,1):
            ab.rod(root,root+across*(d*.119)+axis*.044,.022,"bronze",w,.011)
        blade = []
        for k in range(17):
            t = k/16
            c = root+axis*(.68*t) + across*(.063*t-.218*t**3)
            width = (.033+.042*t*t)*min(1,(1-t)*5)+.001
            blade.append([c+across*(width*u) for u in (-1,-.61,.48,1)])
        ab.add_cloth_grid(blade,"steel",[ [w]*4 for _ in blade],thickness=.012,trim_mat="steel_bright")

    mesh_obj = ab.to_mesh_object("EnemySkullRunner_Mesh", arm, BONE_ORDER)
    return arm, [mesh_obj], joints, ["Idle_Combat", "Walk", "Running_A", "Attack_Swing", "Hit_A", "Die"]


# ---------------------------------------------------------------------------
# 6. Procedural Realistic Medieval Skeletal Animation Generator (NLA Actions)
# ---------------------------------------------------------------------------
def _pose_bone(arm_obj, bone_name: str, rot_deg: tuple, loc: tuple = None, frame: int = 1):
    pb = arm_obj.pose.bones.get(bone_name)
    if not pb:
        return
    pb.rotation_mode = "XYZ"
    pb.rotation_euler = Euler(tuple(math.radians(a) for a in rot_deg), "XYZ")
    pb.keyframe_insert("rotation_euler", frame=frame)
    if loc is not None:
        pb.location = Vector(loc)
        pb.keyframe_insert("location", frame=frame)


def _reset_pose(arm_obj):
    for pb in arm_obj.pose.bones:
        pb.rotation_mode = "XYZ"
        pb.rotation_euler = (0.0, 0.0, 0.0)
        pb.location = (0.0, 0.0, 0.0)


def build_animations_for_rig(arm_obj, anim_names: list, H: float):
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="POSE")
    arm_obj.animation_data_create()

    for aname in anim_names:
        _reset_pose(arm_obj)
        act = bpy.data.actions.new(name=aname)
        arm_obj.animation_data.action = act

        if aname in ("Idle", "Idle_Combat"):
            combat = aname == "Idle_Combat"
            lean = 3.0 if combat else 1.5
            for f, ph in ((1, 0.0), (16, 1.0), (31, 0.0)):
                _pose_bone(arm_obj, "Hips", (0, 0, 0), (0, 0, 0), f)
                _pose_bone(arm_obj, "Spine", (lean * 0.5 + 2.5 * ph, 0, 0), None, f)
                _pose_bone(arm_obj, "Chest", (1.0 * ph, 0, 0), None, f)
                _pose_bone(arm_obj, "Head", (-lean * 0.6 - 2.0 * ph, 0, 3.0 * ph), None, f)
                _pose_bone(arm_obj, "UpperArm.R", (-2.0 if combat else 8.0, 0, 0), None, f)
                _pose_bone(arm_obj, "LowerArm.R", (-3.0 * ph if combat else 14.0, 0, 0), None, f)
                _pose_bone(arm_obj, "UpperArm.L", (-2.0 if combat else 5.0, 0, 0), None, f)
                _pose_bone(arm_obj, "LowerArm.L", (-2.0 * ph if combat else 21.0, 0, 0), None, f)
                _pose_bone(arm_obj, "Cloak_Top", (5.0 + 3.0 * ph, 0, 0), None, f)
                _pose_bone(arm_obj, "Cloak_Mid", (6.0 - 4.0 * ph, 0, 0), None, f)
                _pose_bone(arm_obj, "Cloak_Low", (4.0 + 6.0 * ph, 0, 0), None, f)

        elif aname in ("Walk", "Running_A"):
            run = aname == "Running_A"
            stride = 36.0 if run else 22.0
            knee = 48.0 if run else 26.0
            arm_sw = 38.0 if run else 20.0
            lean = 14.0 if run else 6.0
            frames = 24 if run else 32
            for step in range(5):
                f = 1 + int(round((frames - 1) * step / 4.0))
                s = math.sin((step / 4.0) * math.tau)
                c = math.cos((step / 4.0) * math.tau)
                bob = abs(s) * (0.032 if run else 0.016) * H
                _pose_bone(arm_obj, "Hips", (lean * 0.4, 0, s * 7.0), (0, 0, bob - 0.02 * H), f)
                _pose_bone(arm_obj, "Spine", (lean * 0.6, 0, -s * 8.0), None, f)
                _pose_bone(arm_obj, "Head", (-lean * 0.8, 0, s * 4.0), None, f)
                _pose_bone(arm_obj, "UpperLeg.L", (s * stride, 0, 0), None, f)
                _pose_bone(arm_obj, "LowerLeg.L", (-max(0.0, -c) * knee - 6.0, 0, 0), None, f)
                _pose_bone(arm_obj, "UpperLeg.R", (-s * stride, 0, 0), None, f)
                _pose_bone(arm_obj, "LowerLeg.R", (-max(0.0, c) * knee - 6.0, 0, 0), None, f)
                _pose_bone(arm_obj, "UpperArm.L", (-s * arm_sw + 10.0, 0, 8.0), None, f)
                _pose_bone(arm_obj, "LowerArm.L", (34.0 if run else 18.0, 0, 0), None, f)
                _pose_bone(arm_obj, "UpperArm.R", (s * arm_sw + 12.0, 0, -8.0), None, f)
                _pose_bone(arm_obj, "LowerArm.R", (34.0 if run else 18.0, 0, 0), None, f)
                _pose_bone(arm_obj, "Cloak_Top", (22.0 if run else 10.0, 0, -s * 4.0), None, f)
                _pose_bone(arm_obj, "Cloak_Mid", (14.0 + 6.0 * c, 0, -s * 6.0), None, f)
                _pose_bone(arm_obj, "Cloak_Low", (10.0 - 8.0 * c, 0, -s * 8.0), None, f)

        elif aname == "Dodge":
            for f, p in ((1, 0.0), (6, 1.0), (14, 0.5), (20, 0.0)):
                _pose_bone(arm_obj, "Hips", (26.0 * p, 0, -18.0 * p), (0, -0.06 * H * p, -0.08 * H * p), f)
                _pose_bone(arm_obj, "UpperLeg.L", (35.0 * p, 0, 0), None, f)
                _pose_bone(arm_obj, "LowerLeg.L", (-52.0 * p, 0, 0), None, f)
                _pose_bone(arm_obj, "UpperLeg.R", (-24.0 * p, 0, 0), None, f)
                _pose_bone(arm_obj, "Cloak_Top", (35.0 * p, 0, 0), None, f)

        elif aname == "Command_Mark":
            for f, p in ((1, 0.0), (7, 1.0), (15, 0.9), (22, 0.0)):
                _pose_bone(arm_obj, "Chest", (6.0 * p, 0, 14.0 * p), None, f)
                _pose_bone(arm_obj, "UpperArm.R", (82.0 * p, 0, -12.0 * p), None, f)
                _pose_bone(arm_obj, "LowerArm.R", (18.0 * p, 0, 0), None, f)
                _pose_bone(arm_obj, "UpperArm.L", (-14.0 * p, 0, 14.0 * p), None, f)
                _pose_bone(arm_obj, "Cloak_Top", (12.0 * p, 0, 0), None, f)

        elif aname == "Pry_Loop":
            for f, p in ((1, -0.6), (8, 1.0), (16, -0.6)):
                _pose_bone(arm_obj, "Hips", (12.0 + 10.0 * p, 0, 0), (0, -0.04 * H * p, -0.04 * H), f)
                _pose_bone(arm_obj, "Spine", (14.0 + 14.0 * p, 0, 0), None, f)
                _pose_bone(arm_obj, "UpperArm.R", (58.0 + 28.0 * p, 0, -18.0), None, f)
                _pose_bone(arm_obj, "LowerArm.R", (32.0 - 14.0 * p, 0, 0), None, f)
                _pose_bone(arm_obj, "UpperArm.L", (46.0 + 22.0 * p, 0, 18.0), None, f)
                _pose_bone(arm_obj, "LowerArm.L", (40.0, 0, 0), None, f)
                _pose_bone(arm_obj, "Cloak_Top", (18.0 + 8.0 * p, 0, 0), None, f)

        elif aname == "Throw_Brick":
            for f, p in ((1, -0.8), (8, 1.0), (18, 0.0)):
                _pose_bone(arm_obj, "Spine", (-18.0 * max(0.0, -p) + 22.0 * max(0.0, p), 0, -18.0 * p), None, f)
                _pose_bone(arm_obj, "UpperArm.R", (125.0 * max(0.0, -p) + 55.0 * max(0.0, p), 0, -14.0), None, f)
                _pose_bone(arm_obj, "LowerArm.R", (45.0 * max(0.0, -p) + 10.0, 0, 0), None, f)

        elif aname == "Cast_Spell":
            for f, a_r, a_l, ch in ((1, 20, 20, 0), (10, 118, 86, -12), (17, 68, 56, 16), (26, 20, 20, 0)):
                _pose_bone(arm_obj, "Chest", (ch, 0, 0), None, f)
                _pose_bone(arm_obj, "UpperArm.R", (a_r, 0, -16.0), None, f)
                _pose_bone(arm_obj, "LowerArm.R", (24.0, 0, 0), None, f)
                _pose_bone(arm_obj, "UpperArm.L", (a_l, 0, 18.0), None, f)
                _pose_bone(arm_obj, "LowerArm.L", (32.0, 0, 0), None, f)
                _pose_bone(arm_obj, "Cloak_Top", (22.0 if f == 17 else 8.0, 0, 0), None, f)

        elif aname in ("Attack_Swing", "Attack_Slam"):
            heavy = aname == "Attack_Slam"
            wind = 132.0 if heavy else 95.0
            for f, r_arm, sp, tw in ((1, 25, 5, 0), (10, wind, -18, -22), (17, -15, 28, 26), (28, 25, 5, 0)):
                _pose_bone(arm_obj, "Spine", (sp, 0, tw), None, f)
                _pose_bone(arm_obj, "UpperArm.R", (r_arm, 0, -18.0), None, f)
                _pose_bone(arm_obj, "LowerArm.R", (28.0 if f == 10 else 14.0, 0, 0), None, f)
                _pose_bone(arm_obj, "UpperArm.L", (32.0, 0, 22.0), None, f)
                _pose_bone(arm_obj, "LowerArm.L", (55.0, 0, 0), None, f)

        elif aname == "Hit_A":
            for f, p in ((1, 0.0), (5, 1.0), (14, 0.0)):
                _pose_bone(arm_obj, "Spine", (-24.0 * p, 0, 14.0 * p), None, f)
                _pose_bone(arm_obj, "Head", (-22.0 * p, 0, -12.0 * p), None, f)
                _pose_bone(arm_obj, "UpperArm.R", (-18.0 * p, 0, -28.0 * p), None, f)
                _pose_bone(arm_obj, "UpperArm.L", (-14.0 * p, 0, 24.0 * p), None, f)

        elif aname == "Die":
            for f, p in ((1, 0.0), (10, 0.45), (22, 1.0)):
                _pose_bone(arm_obj, "Root", (-86.0 * p, 0, 0), (0, 0.35 * H * p, 0.06 * H * p), f)
                _pose_bone(arm_obj, "Spine", (-18.0 * p, 0, 0), None, f)
                _pose_bone(arm_obj, "UpperArm.R", (42.0 * p, 0, -45.0 * p), None, f)
                _pose_bone(arm_obj, "UpperArm.L", (28.0 * p, 0, 42.0 * p), None, f)
                _pose_bone(arm_obj, "LowerLeg.L", (-24.0 * p, 0, 0), None, f)

        elif aname == "Cheer":
            for f, p in ((1, 0.0), (10, 1.0), (20, 0.8), (30, 0.0)):
                _pose_bone(arm_obj, "Chest", (-10.0 * p, 0, 0), None, f)
                _pose_bone(arm_obj, "UpperArm.R", (135.0 * p, 0, -18.0 * p), None, f)
                _pose_bone(arm_obj, "UpperArm.L", (125.0 * p, 0, 18.0 * p), None, f)

        tr = arm_obj.animation_data.nla_tracks.new()
        tr.name = aname
        strip = tr.strips.new(aname, 1, act)
        strip.name = aname

    arm_obj.animation_data.action = None
    _reset_pose(arm_obj)
    bpy.ops.object.mode_set(mode="OBJECT")


# ---------------------------------------------------------------------------
# 7. Export, GLB Verification & Studio QA Contact Sheet (Cycles OptiX)
# ---------------------------------------------------------------------------
def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def verify_glb(path: Path, expected_anims: list, expected_h: float, require_shield: bool = False):
    raw = path.read_bytes()
    magic, ver, total, n, tag = struct.unpack_from("<4sIII4s", raw)
    assert magic == b"glTF" and ver == 2, f"Bad GLB: {path}"
    doc = json.loads(raw[20 : 20 + n])
    anims = [a.get("name", "") for a in doc.get("animations", [])]
    nodes = [nd.get("name", "") for nd in doc.get("nodes", [])]
    missing = [a for a in expected_anims if a not in anims]
    assert not missing, f"{path.name} missing animations: {missing} (found: {anims})"
    if require_shield:
        assert "BossShield" in nodes, f"{path.name} missing BossShield node!"
    size_mb = path.stat().st_size / (1024 * 1024)
    print(f"[R4 EXPORT OK] {path.name}: {size_mb:.2f} MB | H_target={expected_h:.2f}m | anims={anims}")


BUILDERS = {
    "knight": (build_knight_warden, GODOT_ASSETS / "characters" / "knight_warden.glb", False),
    "minion": (build_wraith_minion, GODOT_ASSETS / "characters" / "wraith_minion.glb", False),
    "necro": (build_wraith_necromancer, GODOT_ASSETS / "characters" / "wraith_necromancer.glb", False),
    "king": (build_iron_king, GODOT_ASSETS / "enemies" / "enemy_iron_king.glb", True),
    "guard": (build_shield_guard, GODOT_ASSETS / "enemies" / "enemy_shield_guard.glb", False),
    "sapper": (build_sapper, GODOT_ASSETS / "enemies" / "enemy_sapper.glb", False),
    "runner": (build_skull_runner, GODOT_ASSETS / "enemies" / "enemy_skull_runner.glb", False),
}


def build_and_export_one(key: str, proc_tex: dict):
    reset_scene()
    mats = build_material_library(proc_tex)
    fn, out_path, req_shield = BUILDERS[key]
    arm, objs, joints, anims = fn(mats)
    build_animations_for_rig(arm, anims, joints["H"])

    out_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_skins=True,
        export_normals=True,
        export_tangents=True,
        export_materials="EXPORT",
        export_image_format="AUTO",
    )
    verify_glb(out_path, anims, joints["H"], require_shield=req_shield)


def render_studio_qa_sheet():
    reset_scene()
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = True
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "OPTIX"
        prefs.get_devices()
        for d in prefs.devices:
            d.use = d.type == "OPTIX"
        scene.cycles.device = "GPU"
    except Exception:
        scene.cycles.device = "CPU"

    scene.render.resolution_x = 3840
    scene.render.resolution_y = 1100
    scene.view_settings.view_transform = "AgX"

    world = bpy.data.worlds.new("Studio")
    scene.world = world
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (0.13, 0.158, 0.21, 1.0)
    bg.inputs["Strength"].default_value = 0.75

    bpy.ops.mesh.primitive_plane_add(size=28.0, location=(0, 0, 0))
    fl = bpy.context.active_object
    fm = bpy.data.materials.new("Floor")
    fm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.07, 0.075, 0.085, 1.0)
    fm.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.65
    fl.data.materials.append(fm)

    xs = [-5.27,-3.72,-2.17,.04,2.03,3.59,5.26]
    angles = [-9,20,-11,-9,-12,-23,4]
    order = ["necro", "knight", "minion", "king", "guard", "sapper", "runner"]
    for idx, key in enumerate(order):
        _, glb_path, _ = BUILDERS[key]
        if not glb_path.exists():
            continue
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=str(glb_path))
        new_objs = [o for o in bpy.data.objects if o not in before]
        roots = [o for o in new_objs if o.parent is None]
        for r in roots:
            r.location.x += xs[idx]
            r.rotation_euler.z += math.radians(angles[idx])

    def add_light(name, ltype, loc, rot_deg, energy, color, size=2.5):
        ld = bpy.data.lights.new(name, type=ltype)
        ld.energy = energy
        ld.color = color
        if ltype == "AREA":
            ld.size = size
        lo = bpy.data.objects.new(name, ld)
        scene.collection.objects.link(lo)
        lo.location = loc
        lo.rotation_euler = Euler(tuple(math.radians(a) for a in rot_deg), "XYZ")

    add_light("Key", "AREA", (5.0, -7.0, 5.4), (62, 0, 32), 1800, (1.0, 0.94, 0.86), 4.5)
    add_light("Fill", "AREA", (-6.0, -5.5, 3.8), (68, 0, -40), 720, (0.68, 0.80, 1.0), 5.0)
    add_light("Rim", "AREA", (0.0, 6.0, 5.0), (52, 0, 180), 2850, (0.85, 0.92, 1.0), 7.0)

    cam_d = bpy.data.cameras.new("Cam")
    cam_d.type = "ORTHO"
    cam_d.ortho_scale = 12.64
    cam_o = bpy.data.objects.new("Cam", cam_d)
    scene.collection.objects.link(cam_o)
    cam_o.location = (0.0, -12.6, 2.66)
    direction = Vector((0.0, 0.0, 1.51)) - cam_o.location
    cam_o.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam_o

    RENDER_DIR.mkdir(parents=True, exist_ok=True)
    out_img = RENDER_DIR / "realistic_characters_sheet.png"
    scene.render.filepath = str(out_img)
    bpy.ops.render.render(write_still=True)
    print(f"[R4 QA RENDER] Saved {out_img}")


def main():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", nargs="*", default=ALL_CHARS + ["qa"])
    args = ap.parse_args(argv)

    reset_scene()
    proc_tex = ensure_procedural_pbr_textures()

    for key in args.only:
        if key in BUILDERS:
            build_and_export_one(key, proc_tex)
    if "qa" in args.only:
        render_studio_qa_sheet()


if __name__ == "__main__":
    main()
