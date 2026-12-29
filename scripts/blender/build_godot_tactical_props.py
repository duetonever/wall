"""High-Precision Batch 2: 2K/2K/1K Cycles OptiX PBR Baker & Exporter for
6 Tactical Bricks (3k-5k tris) + 5 Castle Hero/Sanctum/Easter-Egg Props (20k-34k tris).

Run with:
  blender --background --python-exit-code 1 --python scripts/blender/build_godot_tactical_props.py
Optional:
  -- --only bricks props qa
"""
import argparse
import json
import os
import struct
import sys
import time
import zlib
from math import pi, radians
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import tactical_props_geo as geo

ROOT = HERE.parent.parent
OUT = ROOT / 'godot/assets/props'
TEMP = ROOT / '.cache/batch_b/precision'
QA = ROOT / 'docs/renders/godot'
for folder in (OUT, TEMP, QA):
    folder.mkdir(parents=True, exist_ok=True)
os.environ.setdefault('OPTIX_CACHE_PATH', str(ROOT / '.cache'))

ALBEDO_RES = 2048
NORMAL_RES = 2048
ORM_RES = 1024


def gltf_to_blender(arr):
    """Convert glTF/Godot (X, Y-up, Z) -> Blender (X, -Z, Y-up)."""
    a = np.asarray(arr, dtype=np.float32)
    out = np.empty_like(a)
    out[..., 0] = a[..., 0]
    out[..., 1] = -a[..., 2]
    out[..., 2] = a[..., 1]
    return out


def vec_g2b(v):
    return Vector((v[0], -v[2], v[1]))


def hex_to_linear(code):
    rgb = [int(code[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb)


def setup_cycles(scene):
    scene.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    device_used = 'CPU'
    for backend in ('OPTIX', 'CUDA'):
        try:
            prefs.compute_device_type = backend
            prefs.get_devices()
            gpus = [d for d in prefs.devices if d.type == backend]
            if gpus:
                for d in prefs.devices:
                    d.use = d.type == backend
                scene.cycles.device = 'GPU'
                device_used = backend
                break
        except Exception:
            continue
    if device_used == 'CPU':
        scene.cycles.device = 'CPU'
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 3
    scene.cycles.diffuse_bounces = 2
    scene.cycles.glossy_bounces = 2
    print(f'[Batch2] Cycles device: {device_used}', flush=True)
    return device_used


def make_source_material(key):
    """Rich procedural shader for Cycles 2K albedo + 2K tangent-normal baking."""
    mat = bpy.data.materials.new(f'src_{key}')
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get('Principled BSDF')

    hex_col, rough, metal = geo.SWATCH[key]
    base_rgb = hex_to_linear(hex_col)

    coord = nodes.new('ShaderNodeTexCoord')
    geom = nodes.new('ShaderNodeNewGeometry')

    # Classify surface family for tailored procedural micro-relief
    is_wood = key in ('walnut', 'oak', 'hide', 'cordage')
    is_metal = metal > 0.35
    is_cloth = key in ('wine', 'velvet', 'linen')
    is_ice = key in ('ice', 'blue', 'floe', 'frost', 'pearl')
    is_stone = not (is_wood or is_metal or is_cloth or is_ice)

    mapping = nodes.new('ShaderNodeMapping')
    links.new(coord.outputs['Object'], mapping.inputs['Vector'])
    if is_wood:
        mapping.inputs['Scale'].default_value = (18.0, 4.0, 18.0)
    elif is_cloth:
        mapping.inputs['Scale'].default_value = (42.0, 42.0, 42.0)
    elif is_metal:
        mapping.inputs['Scale'].default_value = (22.0, 22.0, 22.0)
    elif is_ice:
        mapping.inputs['Scale'].default_value = (14.0, 14.0, 14.0)
    else:
        mapping.inputs['Scale'].default_value = (12.0, 12.0, 12.0)

    noise1 = nodes.new('ShaderNodeTexNoise')
    noise1.inputs['Scale'].default_value = 3.5 if is_stone else 5.0
    noise1.inputs['Detail'].default_value = 10.0
    noise1.inputs['Roughness'].default_value = 0.65 if is_stone else 0.55
    links.new(mapping.outputs['Vector'], noise1.inputs['Vector'])

    vor = nodes.new('ShaderNodeTexVoronoi')
    vor.feature = 'DISTANCE_TO_EDGE' if (is_stone or is_ice) else 'F1'
    vor.inputs['Scale'].default_value = 6.5 if is_stone else (14.0 if is_metal else 9.0)
    links.new(mapping.outputs['Vector'], vor.inputs['Vector'])

    # Subtle albedo mottling + edge-wear cavity shading via Pointiness (zero directional lighting!)
    dark_col = tuple(max(0.0, c * (0.68 if is_stone else 0.76)) for c in base_rgb) + (1.0,)
    light_col = tuple(min(1.0, c * (1.22 if is_metal else 1.15) + (0.04 if is_metal else 0.015)) for c in base_rgb) + (1.0,)
    mid_col = base_rgb + (1.0,)

    mix_var = nodes.new('ShaderNodeMix')
    mix_var.data_type = 'RGBA'
    mix_var.inputs['A'].default_value = dark_col
    mix_var.inputs['B'].default_value = mid_col
    links.new(noise1.outputs['Fac'], mix_var.inputs['Factor'])

    ramp_edge = nodes.new('ShaderNodeValToRGB')
    ramp_edge.color_ramp.elements[0].position = 0.48
    ramp_edge.color_ramp.elements[1].position = 0.56
    links.new(geom.outputs['Pointiness'], ramp_edge.inputs['Fac'])

    mix_edge = nodes.new('ShaderNodeMix')
    mix_edge.data_type = 'RGBA'
    mix_edge.inputs['B'].default_value = light_col
    links.new(ramp_edge.outputs['Color'], mix_edge.inputs['Factor'])
    links.new(mix_var.outputs['Result'], mix_edge.inputs['A'])

    # Stone/ice micro-crack darkening
    if is_stone or is_ice:
        crack_ramp = nodes.new('ShaderNodeValToRGB')
        crack_ramp.color_ramp.elements[0].position = 0.0
        crack_ramp.color_ramp.elements[0].color = (0.58, 0.58, 0.58, 1.0)
        crack_ramp.color_ramp.elements[1].position = 0.06
        crack_ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)
        links.new(vor.outputs['Distance'], crack_ramp.inputs['Fac'])

        mix_crack = nodes.new('ShaderNodeMix')
        mix_crack.data_type = 'RGBA'
        mix_crack.blend_type = 'MULTIPLY'
        mix_crack.inputs['Factor'].default_value = 0.45
        links.new(mix_edge.outputs['Result'], mix_crack.inputs['A'])
        links.new(crack_ramp.outputs['Color'], mix_crack.inputs['B'])
        links.new(mix_crack.outputs['Result'], bsdf.inputs['Base Color'])
    else:
        links.new(mix_edge.outputs['Result'], bsdf.inputs['Base Color'])

    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal

    # Procedural Bump -> baked directly into crisp 2K Tangent Normal Map
    bump_mix = nodes.new('ShaderNodeMath')
    bump_mix.operation = 'MULTIPLY_ADD'
    bump_mix.inputs[1].default_value = 0.65
    links.new(noise1.outputs['Fac'], bump_mix.inputs[0])
    links.new(vor.outputs['Distance'], bump_mix.inputs[2])

    bump = nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = (
        0.48 if is_stone else
        0.34 if is_wood else
        0.28 if is_cloth else
        0.24 if is_metal else 0.30
    )
    bump.inputs['Distance'].default_value = 0.015 if is_stone else 0.008
    links.new(bump_mix.outputs['Value'], bump.inputs['Height'])
    links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def make_emissive_material(key):
    mat = bpy.data.materials.new(f'glow_{key}')
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    hex_col, rough, metal = geo.SWATCH[key]
    bsdf.inputs['Base Color'].default_value = hex_to_linear(hex_col) + (1.0,)
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    r, g, b, strength = geo.GLOW[key]
    bsdf.inputs['Emission Color'].default_value = (r, g, b, 1.0)
    bsdf.inputs['Emission Strength'].default_value = strength
    return mat


def build_blender_mesh(name, verts_b, faces, uvs, mat_indices, materials):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts_b.tolist(), [], faces.tolist())
    mesh.polygons.foreach_set('use_smooth', [True] * len(mesh.polygons))
    for m in materials:
        mesh.materials.append(m)
    mesh.polygons.foreach_set('material_index', mat_indices.tolist())

    uv_layer = mesh.uv_layers.new(name='UVMap')
    uv_flat = uvs.reshape(-1, 2)
    uv_layer.data.foreach_set('uv', uv_flat.ravel().tolist())
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def save_rgb_png(img, path):
    img.filepath_raw = str(path)
    img.file_format = 'PNG'
    scene = bpy.context.scene
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGB'
    scene.render.image_settings.color_depth = '8'
    scene.render.image_settings.compression = 100
    img.save_render(str(path), scene=scene) if False else img.save()


def save_blender_image_rgb(img, path, is_srgb=True):
    """Write an 8-bit RGB PNG (no alpha channel) using Blender's color management."""
    w, h = img.size
    buf = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    rgb = buf.reshape(h, w, 4)[..., :3]
    out_img = bpy.data.images.new(f'tmp_{path.stem}', width=w, height=h, alpha=False, float_buffer=False)
    out_img.colorspace_settings.name = 'sRGB' if is_srgb else 'Non-Color'
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[..., :3] = np.clip(rgb, 0.0, 1.0)
    out_img.pixels.foreach_set(rgba.ravel())
    out_img.filepath_raw = str(path)
    out_img.file_format = 'PNG'
    out_img.save()
    bpy.data.images.remove(out_img)


def write_rgb8_png(path, rgb_u8):
    """Write a compact lossless 24-bit RGB PNG (level-9 zlib, Paeth/Sub filter)."""
    h, w, _ = rgb_u8.shape
    # Blender pixel arrays are bottom-to-top; PNG rows are top-to-bottom.
    rows = rgb_u8[::-1]
    # Sub filter (type 1) dramatically shrinks smooth/normal/albedo PNGs losslessly
    filtered = np.empty((h, 1 + w * 3), dtype=np.uint8)
    filtered[:, 0] = 1
    flat = rows.reshape(h, w * 3)
    filtered[:, 1:4] = flat[:, 0:3]
    filtered[:, 4:] = (flat[:, 3:].astype(np.int16) - flat[:, :-3].astype(np.int16)) & 0xFF
    raw = zlib.compress(filtered.tobytes(), level=9)

    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) + chunk(b'IDAT', raw) + chunk(b'IEND', b'')
    path.write_bytes(png)


def blender_img_to_u8(img, to_srgb=False):
    w, h = img.size
    buf = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    rgb = np.clip(buf.reshape(h, w, 4)[..., :3], 0.0, 1.0)
    if to_srgb:
        rgb = np.where(rgb <= 0.0031308, rgb * 12.92, 1.055 * (rgb ** (1.0 / 2.4)) - 0.055)
    return np.clip(np.rint(rgb * 255.0), 0, 255).astype(np.uint8)


def bake_asset(name):
    t0 = time.monotonic()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    setup_cycles(scene)

    a = geo.geometry(name)
    verts_b = gltf_to_blender(a.p)
    faces = a.faces
    uvs = a.uv

    # Compact 0.78m bricks get 1024^2 (~1000 px/m!); large 1.6-2.7m castle hero props get full 2048^2!
    is_brick = name in geo.BRICKS
    alb_res = 1024 if is_brick else ALBEDO_RES
    nrm_res = 1024 if is_brick else NORMAL_RES
    orm_res = ORM_RES

    # Build source materials for all used swatches
    used_keys = sorted({m for _, m in a.parts})
    key_to_idx = {k: i for i, k in enumerate(used_keys)}
    src_mats = [make_source_material(k) for k in used_keys]
    face_mat_idx = np.array([key_to_idx[a.parts[p][1]] for p in a.face_parts], dtype=np.int32)

    bake_obj = build_blender_mesh(f'{name}_bake', verts_b, faces, uvs, face_mat_idx, src_mats)
    bpy.context.view_layer.objects.active = bake_obj
    bake_obj.select_set(True)

    # Create target bake images
    img_albedo = bpy.data.images.new(f'{name}_BaseColor', alb_res, alb_res, alpha=False)
    img_albedo.colorspace_settings.name = 'sRGB'
    img_normal = bpy.data.images.new(f'{name}_Normal', nrm_res, nrm_res, alpha=False)
    img_normal.colorspace_settings.name = 'Non-Color'
    img_ao = bpy.data.images.new(f'{name}_AO', orm_res, orm_res, alpha=False)
    img_ao.colorspace_settings.name = 'Non-Color'

    # Attach an unconnected Image Texture node to every material for Cycles baking
    tex_nodes = []
    for m in src_mats:
        tn = m.node_tree.nodes.new('ShaderNodeTexImage')
        m.node_tree.nodes.active = tn
        tex_nodes.append(tn)

    def run_bake(target_img, bake_type, samples, margin, pass_filter=None):
        for tn in tex_nodes:
            tn.image = target_img
        scene.cycles.samples = samples
        scene.render.bake.margin = margin
        scene.render.bake.use_clear = True
        scene.render.bake.use_selected_to_active = False
        kwargs = {'type': bake_type}
        if pass_filter is not None:
            kwargs['pass_filter'] = pass_filter
        if bake_type == 'NORMAL':
            scene.render.bake.normal_space = 'TANGENT'
            scene.render.bake.normal_r = 'POS_X'
            scene.render.bake.normal_g = 'POS_Y'
            scene.render.bake.normal_b = 'POS_Z'
        bpy.ops.object.bake(**kwargs)

    run_bake(img_albedo, 'DIFFUSE', samples=2, margin=8 if is_brick else 12, pass_filter={'COLOR'})
    run_bake(img_normal, 'NORMAL', samples=2, margin=8 if is_brick else 12)
    run_bake(img_ao, 'AO', samples=16, margin=8)

    # Write compact 24-bit RGB level-9 PNGs directly (keeps 2K hero props well under 10 MB!)
    p_albedo = TEMP / f'{name}_BaseColor.png'
    p_normal = TEMP / f'{name}_Normal.png'
    p_orm = TEMP / f'{name}_ORM.png'

    write_rgb8_png(p_albedo, blender_img_to_u8(img_albedo, to_srgb=True))
    write_rgb8_png(p_normal, blender_img_to_u8(img_normal, to_srgb=False))

    # Pack 1K Linear ORM: R=AO, G=Roughness, B=Metallic
    ao_buf = np.empty(orm_res * orm_res * 4, dtype=np.float32)
    img_ao.pixels.foreach_get(ao_buf)
    ao_ch = np.clip(ao_buf.reshape(orm_res, orm_res, 4)[..., 0], 0.15, 1.0)
    rough_ch = np.clip(a.rm[..., 0] + (1.0 - ao_ch) * 0.08, 0.08, 0.98)
    metal_ch = np.clip(a.rm[..., 1], 0.0, 1.0)
    orm_u8 = np.clip(np.rint(np.stack([ao_ch, rough_ch, metal_ch], axis=-1) * 255.0), 0, 255).astype(np.uint8)
    write_rgb8_png(p_orm, orm_u8)

    # Strip temporary bake objects & build final Godot-ready PBR + Emissive articulated scene
    bpy.data.objects.remove(bake_obj, do_unlink=True)
    for m in src_mats:
        bpy.data.materials.remove(m, do_unlink=True)

    # Reload saved PNGs cleanly so glTF embeds exact RGB8 PNG bytes
    tex_alb = bpy.data.images.load(str(p_albedo))
    tex_alb.colorspace_settings.name = 'sRGB'
    tex_nrm = bpy.data.images.load(str(p_normal))
    tex_nrm.colorspace_settings.name = 'Non-Color'
    tex_orm = bpy.data.images.load(str(p_orm))
    tex_orm.colorspace_settings.name = 'Non-Color'

    main_mat = bpy.data.materials.new(f'{name}_PBR')
    main_mat.use_nodes = True
    nt = main_mat.node_tree
    bsdf = nt.nodes.get('Principled BSDF')

    n_alb = nt.nodes.new('ShaderNodeTexImage')
    n_alb.image = tex_alb
    nt.links.new(n_alb.outputs['Color'], bsdf.inputs['Base Color'])

    n_orm = nt.nodes.new('ShaderNodeTexImage')
    n_orm.image = tex_orm
    sep = nt.nodes.new('ShaderNodeSeparateColor')
    nt.links.new(n_orm.outputs['Color'], sep.inputs['Color'])
    nt.links.new(sep.outputs['Green'], bsdf.inputs['Roughness'])
    nt.links.new(sep.outputs['Blue'], bsdf.inputs['Metallic'])

    # Connect AO via glTF Material Output node so glTF exports occlusionTexture cleanly
    ao_group = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
    ao_group.interface.new_socket('Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
    g_node = nt.nodes.new('ShaderNodeGroup')
    g_node.node_tree = ao_group
    nt.links.new(sep.outputs['Red'], g_node.inputs['Occlusion'])

    n_nrm = nt.nodes.new('ShaderNodeTexImage')
    n_nrm.image = tex_nrm
    nrm_map = nt.nodes.new('ShaderNodeNormalMap')
    nrm_map.inputs['Strength'].default_value = 1.0
    nt.links.new(n_nrm.outputs['Color'], nrm_map.inputs['Color'])
    nt.links.new(nrm_map.outputs['Normal'], bsdf.inputs['Normal'])

    # Separate emissive materials for GLOW accents so bloom pops crisply in Godot 4.7 Forward+
    glow_keys = sorted({m for _, m in a.parts if m in geo.GLOW})
    export_mats = [main_mat] + [make_emissive_material(k) for k in glow_keys]
    glow_idx = {k: i + 1 for i, k in enumerate(glow_keys)}

    # Build articulated joint hierarchy (Body -> YawPivot -> PitchPivot -> BoltNode, or CauldronPivot)
    joints = geo.JOINTS.get(name, [])
    joint_origins_g = {'Body': np.zeros(3, dtype=np.float32)}
    for jname, jpos in joints:
        joint_origins_g[jname] = np.array(jpos, dtype=np.float32)

    # Group triangles by joint
    face_joints = np.array([a.parts[p][0] for p in a.face_parts])
    face_export_mat = np.array([glow_idx.get(a.parts[p][1], 0) for p in a.face_parts], dtype=np.int32)

    parent_map = {}
    root_obj = None
    joint_order = ['Body'] + [j[0] for j in joints]
    for idx_j, jname in enumerate(joint_order):
        mask = face_joints == jname
        orig_g = joint_origins_g[jname]
        if idx_j == 0:
            parent_orig_g = np.zeros(3, dtype=np.float32)
            parent_obj = None
        else:
            prev_name = joint_order[idx_j - 1]
            parent_orig_g = joint_origins_g[prev_name]
            parent_obj = parent_map[prev_name]

        rel_b = vec_g2b(orig_g - parent_orig_g)
        if np.any(mask):
            sub_faces = faces[mask]
            sub_uvs = uvs[mask]
            sub_mats = face_export_mat[mask]
            uniq, inv = np.unique(sub_faces.ravel(), return_inverse=True)
            local_p_g = a.p[uniq] - orig_g
            local_p_b = gltf_to_blender(local_p_g)
            remapped_faces = inv.reshape(-1, 3)
            obj_name = name if jname == 'Body' else jname
            obj = build_blender_mesh(obj_name, local_p_b, remapped_faces, sub_uvs, sub_mats, export_mats)
        else:
            obj = bpy.data.objects.new(name if jname == 'Body' else jname, None)
            bpy.context.collection.objects.link(obj)
        obj.location = rel_b
        if parent_obj is not None:
            obj.parent = parent_obj
        parent_map[jname] = obj
        if root_obj is None:
            root_obj = obj

    out_glb = OUT / f'{name}.glb'
    bpy.ops.export_scene.gltf(
        filepath=str(out_glb),
        export_format='GLB',
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
        export_image_format='AUTO',
        export_draco_mesh_compression_enable=False,
    )
    info = validate_glb(name, out_glb)
    dt = time.monotonic() - t0
    print(f'[Batch2] {name}.glb  tris={info["tris"]}  size={info["mb"]:.2f} MB  '
          f'imgs={info["imgs"]}  pivots={info["pivots"]}  ({dt:.1f}s)', flush=True)
    return info


def validate_glb(name, path):
    data = path.read_bytes()
    magic, version, total_len, json_len, chunk_type = struct.unpack_from('<4sIII4s', data)
    assert (magic, version, total_len, chunk_type) == (b'glTF', 2, len(data), b'JSON'), name
    meta_bytes = data[20:20 + json_len]
    assert all(tag not in meta_bytes for tag in (b'meshopt', b'draco', b'webp', b'WebP')), name
    doc = json.loads(meta_bytes)
    assert all(img['mimeType'] == 'image/png' for img in doc.get('images', [])), name

    mb = len(data) / 1_000_000.0
    cap_mb = 6.0 if name in geo.BRICKS else 14.0
    assert mb <= cap_mb, f'{name}.glb exceeds cap: {mb:.2f} MB > {cap_mb} MB'

    node_names = {n.get('name', '') for n in doc.get('nodes', [])}
    req_pivots = [j[0] for j in geo.JOINTS.get(name, [])]
    for piv in req_pivots:
        assert piv in node_names, f'{name} missing pivot {piv}'

    # Compute exact world triangle count and bounding box
    bin_start = 28 + json_len

    def read_acc(idx):
        ac = doc['accessors'][idx]
        bv = doc['bufferViews'][ac['bufferView']]
        dt = np.dtype({5126: '<f4', 5125: '<u4', 5123: '<u2', 5121: '<u1'}[ac['componentType']])
        ncomp = {'SCALAR': 1, 'VEC3': 3}[ac['type']]
        off = bin_start + bv.get('byteOffset', 0) + ac.get('byteOffset', 0)
        return np.ndarray((ac['count'], ncomp), dt, buffer=data, offset=off,
                          strides=(bv.get('byteStride', ncomp * dt.itemsize), dt.itemsize))

    # Build parent translation offsets
    nodes = doc.get('nodes', [])
    parent = {}
    for i, n in enumerate(nodes):
        for c in n.get('children', []):
            parent[c] = i

    def world_pos(idx):
        p = np.zeros(3, dtype=np.float64)
        cur = idx
        while cur is not None:
            p += np.array(nodes[cur].get('translation', [0, 0, 0]), dtype=np.float64)
            cur = parent.get(cur)
        return p

    tris = 0
    mins, maxs = np.full(3, 1e9), np.full(3, -1e9)
    for i, n in enumerate(nodes):
        if 'mesh' not in n:
            continue
        wp = world_pos(i)
        for prim in doc['meshes'][n['mesh']]['primitives']:
            pts = read_acc(prim['attributes']['POSITION']) + wp
            mins = np.minimum(mins, pts.min(axis=0))
            maxs = np.maximum(maxs, pts.max(axis=0))
            tris += len(read_acc(prim['indices'])) // 3

    dims, lo, hi = geo.SPECS[name]
    assert lo <= tris <= hi, f'{name} tris={tris} outside [{lo},{hi}]'
    actual_dims = maxs - mins
    assert np.allclose(actual_dims, dims, atol=2e-3), f'{name} dims {actual_dims} != {dims}'
    if name in geo.BRICKS:
        center = (mins + maxs) * 0.5
        assert np.allclose(center, [0, 0, 0], atol=2e-3), f'{name} center {center} != 0'
    else:
        assert abs(mins[1]) < 2e-3, f'{name} bottom Y={mins[1]} != 0'

    return {'tris': tris, 'mb': mb, 'imgs': len(doc.get('images', [])), 'pivots': req_pivots}


def import_glb_at(path, loc_b, rot_z=0.0):
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=str(path))
    added = [o for o in bpy.context.scene.objects if o not in before]
    roots = [o for o in added if o.parent is None]
    for r in roots:
        r.location += Vector(loc_b)
        r.rotation_euler.z += rot_z
    return added


def render_qa_sheets():
    # 1. Tactical Bricks 1600x900 Showcase (Top: 6 bricks close-up, Bottom: 32deg WallBay row)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    setup_cycles(scene)
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 900
    scene.cycles.samples = 32
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'

    world_bg = scene.world = bpy.data.worlds.new('Studio')
    world_bg.use_nodes = True
    world_bg.node_tree.nodes.get('Background').inputs[0].default_value = (0.025, 0.032, 0.052, 1.0)
    world_bg.node_tree.nodes.get('Background').inputs[1].default_value = 0.6

    # Studio lights
    for loc, energy, color, size in [
        ((5, -7, 6), 950, (1.0, 0.92, 0.82), 3.0),
        ((-6, -5, 4), 420, (0.65, 0.82, 1.0), 3.5),
        ((0, 6, 5), 500, (0.75, 0.88, 1.0), 4.0),
    ]:
        bpy.ops.object.light_add(type='AREA', location=loc)
        l = bpy.context.object
        l.data.energy = energy
        l.data.color = color
        l.data.size = size
        l.rotation_euler = (Vector((0, 0, 0.6)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()

    # Top row: all 6 high-precision bricks
    brick_names = ['masonry_brick', 'brick_keystone', 'brick_overhang', 'brick_charge', 'brick_heavy', 'brick_ice_rune']
    for i, bname in enumerate(brick_names):
        x = (i - 2.5) * 1.48
        import_glb_at(OUT / f'{bname}.glb', (x, 0.0, 1.85), rot_z=radians(-24))

    # Bottom row: mini 6x3 WallBay showing instant tactical readability
    layout = [
        ['brick_heavy', 'masonry_brick', 'masonry_brick', 'brick_charge', 'masonry_brick', 'brick_heavy'],
        ['masonry_brick', 'brick_ice_rune', 'brick_keystone', 'brick_keystone', 'brick_ice_rune', 'masonry_brick'],
        ['masonry_brick', 'masonry_brick', 'brick_overhang', 'brick_overhang', 'masonry_brick', 'masonry_brick'],
    ]
    for r_idx, row_kinds in enumerate(layout):
        for c_idx, kind in enumerate(row_kinds):
            x = (c_idx - 2.5) * 0.785
            y_off = -0.21 if kind == 'brick_overhang' else 0.0
            z = -1.65 + r_idx * 0.79
            import_glb_at(OUT / f'{kind}.glb', (x, 1.2 + y_off, z), rot_z=0.0)

    bpy.ops.object.camera_add(location=(0.0, -9.8, 2.3))
    cam = scene.camera = bpy.context.object
    cam.rotation_euler = (Vector((0.0, 0.4, 0.35)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    cam.data.lens = 45
    scene.render.filepath = str(QA / 'tactical_bricks_sheet.png')
    bpy.ops.render.render(write_still=True)
    print('[Batch2] Rendered tactical_bricks_sheet.png', flush=True)

    # 2. Castle Hero Props 1600x900 Showcase
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    setup_cycles(scene)
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 900
    scene.cycles.samples = 32
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'

    world_bg = scene.world = bpy.data.worlds.new('StudioProps')
    world_bg.use_nodes = True
    world_bg.node_tree.nodes.get('Background').inputs[0].default_value = (0.022, 0.028, 0.048, 1.0)
    world_bg.node_tree.nodes.get('Background').inputs[1].default_value = 0.55

    for loc, energy, color, size in [
        ((7, -9, 7), 1600, (1.0, 0.90, 0.78), 4.0),
        ((-8, -6, 5), 750, (0.62, 0.80, 1.0), 4.5),
        ((0, 7, 6), 800, (0.72, 0.88, 1.0), 5.0),
    ]:
        bpy.ops.object.light_add(type='AREA', location=loc)
        l = bpy.context.object
        l.data.energy = energy
        l.data.color = color
        l.data.size = size
        l.rotation_euler = (Vector((0, 0, 1.0)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()

    # Subtle studio floor plinth
    bpy.ops.mesh.primitive_plane_add(size=24, location=(0, 0, 0))
    fl = bpy.context.object
    fmat = bpy.data.materials.new('Floor')
    fmat.use_nodes = True
    fbsdf = fmat.node_tree.nodes.get('Principled BSDF')
    fbsdf.inputs['Base Color'].default_value = (0.045, 0.052, 0.072, 1.0)
    fbsdf.inputs['Roughness'].default_value = 0.65
    fl.data.materials.append(fmat)

    placements = [
        ('castle_bed_sanctum', (-4.2, 0.8, 0.0), radians(-22)),
        ('castle_ballista_turret', (-1.4, -0.4, 0.0), radians(-30)),
        ('castle_oil_cauldron', (1.2, -0.3, 0.0), radians(22)),
        ('wraith_summon_brazier', (3.1, -0.5, 0.0), radians(15)),
        ('easter_lore_shrine', (5.1, 0.7, 0.0), radians(-18)),
    ]
    for pname, loc, rz in placements:
        import_glb_at(OUT / f'{pname}.glb', loc, rot_z=rz)

    bpy.ops.object.camera_add(location=(0.5, -11.5, 3.6))
    cam = scene.camera = bpy.context.object
    cam.rotation_euler = (Vector((0.4, 0.2, 1.05)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    cam.data.lens = 42
    scene.render.filepath = str(QA / 'castle_hero_props_sheet.png')
    bpy.ops.render.render(write_still=True)
    print('[Batch2] Rendered castle_hero_props_sheet.png', flush=True)


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument('--only', nargs='*', default=['bricks', 'props', 'qa'])
    args = parser.parse_args(argv)
    jobs = set(args.only)

    targets = []
    if 'bricks' in jobs:
        targets.extend(geo.BRICKS.keys())
    if 'props' in jobs:
        targets.extend(geo.PROPS.keys())
    for extra in jobs:
        if extra in geo.SPECS and extra not in targets:
            targets.append(extra)

    t_all = time.monotonic()
    for name in targets:
        bake_asset(name)
    if 'qa' in jobs:
        render_qa_sheets()
    print(f'[Batch2] COMPLETE in {time.monotonic() - t_all:.1f}s', flush=True)


if __name__ == '__main__':
    main()
