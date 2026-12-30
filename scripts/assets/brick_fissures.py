"""Soften the light inside existing stone grooves without moving the stone or the emitters.

Input is the original brick GLB. Use its embedded scan to vary the light profile.
"""
import io
import json
from pathlib import Path
import struct
import sys

import numpy as np
from PIL import Image

from check_foreground import read


def soften(source, dest):
    g, view, data = read(source)
    stone, glow = g['meshes'][0]['primitives']
    mat = g['materials'][glow['material']]
    assert 'emissiveTexture' not in mat, 'Start from the original unmasked brick'
    attrs = glow['attributes']
    xyz = data(attrs['POSITION'])
    # The incised ribbons on the front, back and crown all have paired X edges.
    yz, groups = np.unique(xyz[:, 1:], axis=0, return_inverse=True)
    u = np.zeros(len(xyz))
    for i in range(len(yz)):
        selection = groups.ravel() == i
        x = xyz[selection, 0]
        assert len(np.unique(x)) == 2
        u[selection] = (x - x.min()) / np.ptp(x)
    v = .5 + xyz[:, 1] + .41 * xyz[:, 2]
    uv = np.column_stack([.04 + .92*u, v]).astype('<f4')
    assert 0 <= uv.min() and uv.max() <= 1

    tex = g['materials'][stone['material']]['pbrMetallicRoughness']['baseColorTexture']['index']
    scan = g['images'][g['textures'][tex]['source']]['bufferView']
    with Image.open(io.BytesIO(view(scan))) as image:
        relief = np.asarray(image.convert('L').resize((64, 256)), float)
    noise = np.clip((relief - relief.mean()) / max(relief.std(), 1), -2, 2)
    edge = np.linspace(-1, 1, 64)
    intensity = np.exp(-((edge + .05*noise) / .55)**2) * (.83 + .13*noise)
    encoded = np.rint(np.clip(intensity, 0, 1)**(1/2.2)*255).astype('uint8')
    mask = io.BytesIO()
    Image.fromarray(encoded).convert('RGB').save(mask, format='PNG')

    raw = source.read_bytes()
    payload = bytearray(raw[28 + struct.unpack_from('<I', raw, 12)[0]:])
    def add(blob):
        index = len(g['bufferViews'])
        g['bufferViews'].append(dict(buffer=0, byteOffset=len(payload), byteLength=len(blob)))
        payload.extend(blob)
        payload.extend(bytes(-len(payload) % 4))
        return index

    attrs['TEXCOORD_0'] = len(g['accessors'])
    g['accessors'].append(dict(bufferView=add(uv.tobytes()), componentType=5126, count=len(uv), type='VEC2'))
    mat['emissiveTexture'] = dict(index=len(g['textures']))
    g['textures'].append(dict(source=len(g['images'])))
    g['images'].append(dict(name=source.stem+'_Fissure', mimeType='image/png', bufferView=add(mask.getvalue())))
    g['buffers'][0]['byteLength'] = len(payload)
    header = json.dumps(g, separators=(',', ':')).encode()
    header += b' ' * (-len(header) % 4)
    dest.write_bytes(struct.pack('<4sIII4s', b'glTF', 2, 28+len(header)+len(payload), len(header), b'JSON')
                     + header + struct.pack('<I4s', len(payload), b'BIN\0') + payload)
    result, _, get = read(dest)
    assert result == g and np.array_equal(get(attrs['POSITION']), xyz)
    print(dest, 'mask', encoded.shape, 'added bytes', dest.stat().st_size-len(raw))


if __name__ == '__main__':
    for path in sys.argv[1:]:
        soften(Path(path), Path('godot/assets/props') / Path(path).name)
