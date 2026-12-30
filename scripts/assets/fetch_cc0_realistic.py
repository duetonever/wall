"""Download verified CC0 photorealistic PBR textures, 4K HDRIs, and 3D scanned models
from Poly Haven and ambientCG official public APIs into godot/assets/third_party/.

All assets are 100% CC0 Public Domain.
Run: python scripts/assets/fetch_cc0_realistic.py
"""
from concurrent.futures import ThreadPoolExecutor, as_completed
import io
import json
from pathlib import Path
import sys
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[2]
THIRD_PARTY = ROOT / 'godot/assets/third_party'
PH_TEX = THIRD_PARTY / 'polyhaven/textures'
PH_HDRI = THIRD_PARTY / 'polyhaven/hdri'
PH_MOD = THIRD_PARTY / 'polyhaven/models'
ACG_TEX = THIRD_PARTY / 'ambientcg/textures'

UA = {'User-Agent': 'ChaiDongQiang-Godot4-AssetPipeline/1.0'}

# Curated Poly Haven CC0 PBR textures (2K PNG: Diffuse, nor_gl, arm[AO/R/M], Displacement)
POLYHAVEN_TEXTURES = {
    # Castle & Bricks (shared cool-slate masonry palette)
    'castle_brick_01': 'stone_block',
    'castle_wall_slates': 'stone_trim',
    'castle_brick_broken_06': 'brick_broken',
    'rustic_stone_wall_02': 'stone_worn',
    'mossy_brick': 'stone_moss',
    'cobblestone_02': 'courtyard_cobble',
    # Valley, Cliff, Mud Road & Forest Floor
    'cliff_side': 'cliff_rock',
    'lichen_rock': 'lichen_rock',
    'brown_mud_rocks_01': 'dirt_road',
    'forest_ground_04': 'grass',
    # Roof, Oak Wood & Forged Iron
    'grey_roof_tiles_02': 'roof_slate',
    'dark_wooden_planks': 'oak',
    'metal_plate_02': 'iron',
    'rust_coarse_01': 'iron_rust',
    'poly_wool_herringbone': 'wool',
    'rough_linen': 'linen',
    'brown_leather': 'leather',
}

# Curated Poly Haven CC0 4K HDRIs (Day / Dusk Storm / Night)
POLYHAVEN_HDRIS = {
    'drakensberg_solitary_mountain_puresky': 'day_mountain',
    'approaching_storm': 'dusk_storm',
    'kloppenheim_02_puresky': 'night_moon',
}

# Curated Poly Haven CC0 3D Scanned Models (prefer gltf 2k/1k, fallback blend 2k)
POLYHAVEN_MODELS = [
    'fir_tree_01',
    'fir_sapling',
    'fern_02',
    'grass_medium_01',
    'boulder_01',
    'coastal_cliff_01',
    'coastal_cliff_02',
    'coast_rocks_01',
    'Barrel_01',
    'Lantern_01',
]

# Curated ambientCG CC0 PBR supplements (2K PNG ZIPs)
AMBIENTCG_TEXTURES = [
    'Rock064',     # Mossy rock cliff
    'Ground106',   # Wet rutted siege mud
    'Moss002',     # Rich crevice moss layer
]


def http_json(url: str) -> dict:
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode('utf-8'))


def download_file(url: str, dst: Path) -> bool:
    if dst.exists() and dst.stat().st_size > 1024:
        return False
    dst.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=90) as r:
        data = r.read()
    tmp = dst.with_suffix(dst.suffix + '.part')
    tmp.write_bytes(data)
    tmp.replace(dst)
    return True


def fetch_ph_texture(asset_id: str, alias: str) -> str:
    manifest = http_json(f'https://api.polyhaven.com/files/{asset_id}')
    out_dir = PH_TEX / asset_id
    out_dir.mkdir(parents=True, exist_ok=True)
    # 2K JPG (high quality ~1.5-2.5MB) matches Godot BC7 VRAM compression cleanly; 1K PNG for displacement sculpting
    picks = [
        ('Diffuse', '2k', ('jpg', 'png'), 'basecolor'),
        ('nor_gl', '2k', ('jpg', 'png'), 'normal'),
        ('arm', '2k', ('jpg', 'png'), 'orm'),
        ('Displacement', '1k', ('png', 'jpg'), 'disp'),
    ]
    fetched = []
    for key, res, fmts, tag in picks:
        node = manifest.get(key, {})
        res_node = node.get(res) or node.get('1k') or {}
        for fmt in fmts:
            if fmt in res_node and isinstance(res_node[fmt], dict) and 'url' in res_node[fmt]:
                url = res_node[fmt]['url']
                ext = Path(url).suffix or f'.{fmt}'
                dst = out_dir / f'{asset_id}_{tag}{ext}'
                did = download_file(url, dst)
                fetched.append(f'{tag}({"new" if did else "cached"})')
                break
    return f'[PH-TEX] {asset_id} ({alias}): ' + ', '.join(fetched)


def fetch_ph_hdri(asset_id: str, alias: str) -> str:
    manifest = http_json(f'https://api.polyhaven.com/files/{asset_id}')
    hdri = manifest.get('hdri', {})
    # 2k .hdr (~6MB) loads instantaneously in Godot 4.7 PanoramaSkyMaterial with crisp IBL
    chosen = None
    for res in ('2k', '4k'):
        node = hdri.get(res, {})
        for fmt in ('hdr', 'exr'):
            if fmt in node and 'url' in node[fmt]:
                chosen = (res, fmt, node[fmt]['url'])
                break
        if chosen:
            break
    if not chosen:
        return f'[PH-HDRI] {asset_id}: NOT FOUND'
    res, fmt, url = chosen
    dst = PH_HDRI / f'{alias}_{asset_id}_{res}.{fmt}'
    did = download_file(url, dst)
    mb = dst.stat().st_size / 1_000_000.0
    return f'[PH-HDRI] {alias} ({asset_id} {res}.{fmt}, {mb:.2f} MB) {"new" if did else "cached"}'


def fetch_ph_model(asset_id: str) -> str:
    manifest = http_json(f'https://api.polyhaven.com/files/{asset_id}')
    out_dir = PH_MOD / asset_id
    out_dir.mkdir(parents=True, exist_ok=True)

    # Prefer glTF (1k first to keep repo lean & fast; fallback 2k)
    gltf_node = manifest.get('gltf', {})
    for res in ('1k', '2k'):
        entry = gltf_node.get(res, {}).get('gltf')
        if entry and 'url' in entry:
            main_url = entry['url']
            main_name = Path(main_url).name
            download_file(main_url, out_dir / main_name)
            inc = entry.get('include', {})
            for rel_path, meta in inc.items():
                if isinstance(meta, dict) and 'url' in meta:
                    download_file(meta['url'], out_dir / rel_path)
            return f'[PH-MOD] {asset_id} (gltf {res}, {1 + len(inc)} files)'

    # Fallback: .blend (1k/2k) + included textures
    blend_node = manifest.get('blend', {})
    for res in ('1k', '2k'):
        entry = blend_node.get(res, {}).get('blend')
        if entry and 'url' in entry:
            main_url = entry['url']
            main_name = Path(main_url).name
            download_file(main_url, out_dir / main_name)
            inc = entry.get('include', {})
            for rel_path, meta in inc.items():
                if isinstance(meta, dict) and 'url' in meta:
                    download_file(meta['url'], out_dir / rel_path)
            return f'[PH-MOD] {asset_id} (blend {res}, {1 + len(inc)} files — needs Blender GLB export)'

    return f'[PH-MOD] {asset_id}: NO gltf/blend found'


def fetch_ambientcg(asset_id: str) -> str:
    out_dir = ACG_TEX / asset_id
    if out_dir.exists() and any(out_dir.glob('*_Color.*')):
        return f'[ACG] {asset_id}: cached'
    out_dir.mkdir(parents=True, exist_ok=True)
    # Official ambientCG direct download API
    url = f'https://ambientcg.com/get?file={asset_id}_2K-JPG.zip'
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=90) as r:
        raw = r.read()
    with zipfile.ZipFile(io.BytesIO(raw)) as zf:
        kept = []
        for name in zf.namelist():
            if any(tag in name for tag in ('_Color.', '_NormalGL.', '_Roughness.', '_AmbientOcclusion.', '_Displacement.')):
                target = out_dir / Path(name).name
                target.write_bytes(zf.read(name))
                kept.append(target.name)
    return f'[ACG] {asset_id}: extracted {len(kept)} maps'


def main():
    tasks = []
    with ThreadPoolExecutor(max_workers=6) as pool:
        for aid, alias in POLYHAVEN_TEXTURES.items():
            tasks.append(pool.submit(fetch_ph_texture, aid, alias))
        for aid, alias in POLYHAVEN_HDRIS.items():
            tasks.append(pool.submit(fetch_ph_hdri, aid, alias))
        for aid in POLYHAVEN_MODELS:
            tasks.append(pool.submit(fetch_ph_model, aid))
        for aid in AMBIENTCG_TEXTURES:
            tasks.append(pool.submit(fetch_ambientcg, aid))

        errors = []
        for fut in as_completed(tasks):
            try:
                print(fut.result(), flush=True)
            except Exception as e:
                errors.append(str(e))
                print(f'[ERR] {e}', file=sys.stderr, flush=True)

    manifest_out = {
        'polyhaven_textures': POLYHAVEN_TEXTURES,
        'polyhaven_hdris': POLYHAVEN_HDRIS,
        'polyhaven_models': POLYHAVEN_MODELS,
        'ambientcg_textures': AMBIENTCG_TEXTURES,
        'license': 'CC0-1.0',
    }
    (THIRD_PARTY / 'cc0_realistic_manifest.json').write_text(
        json.dumps(manifest_out, indent=2), encoding='utf-8'
    )
    print(f'\nDONE. Errors={len(errors)}', flush=True)
    if errors:
        sys.exit(1)


if __name__ == '__main__':
    main()
