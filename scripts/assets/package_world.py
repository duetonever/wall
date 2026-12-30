"""Publish the two assembled GLBs with glTF 2.0 sidecars and shared scan data.

Only the buffer layouts change. Verify every bufferView against the source.
Run after assembling both worlds, before importing the project in Godot.
"""
import hashlib
import json
from pathlib import Path
import struct

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / '.cache/rampart'
DST = ROOT / 'godot/assets/world'
NAMES = ('citadel_fortress', 'siege_valley')
LIMIT = 11 * 1024 * 1024


def load(path):
    raw = path.read_bytes()
    magic, version, length, size, kind = struct.unpack_from('<4sIII4s', raw)
    assert (magic, version, length, kind) == (b'glTF', 2, len(raw), b'JSON')
    doc = json.loads(raw[20:20+size])
    assert struct.unpack_from('<I4s', raw, 20+size) == (len(raw)-28-size, b'BIN\0')
    buffers = [raw[28+size:]]
    for buf in doc['buffers'][1:]:
        buffers.append((path.parent / buf['uri']).read_bytes())
    assert [len(b) for b in buffers] == [buf['byteLength'] for buf in doc['buffers']]
    views = []
    for view in doc['bufferViews']:
        offset = view.get('byteOffset', 0)
        data = buffers[view['buffer']][offset:offset+view['byteLength']]
        assert offset % 4 == 0 and len(data) == view['byteLength']
        views.append(data)
    return doc, views


def append(buf, data):
    offset = len(buf)
    buf.extend(data)
    buf.extend(bytes(-len(buf) % 4))
    return offset


def sidecar(name, data):
    # Content-specific URIs also invalidate the GLB import when a scan changes.
    assert 0 < len(data) <= LIMIT
    path = DST / f'{name}-{hashlib.sha256(data).hexdigest()[:12]}.bin'
    path.write_bytes(data)
    return dict(uri=path.name, byteLength=len(data))


def publish(name, doc, views, shared, offsets):
    local = [bytearray()]
    for view, data in zip(doc['bufferViews'], views):
        if data in offsets:
            view.update(buffer=1, byteOffset=offsets[data])
            continue
        if len(local[-1]) + len(data) > LIMIT:
            local.append(bytearray())
        index = 0 if len(local) == 1 else len(local)
        view.update(buffer=index, byteOffset=append(local[-1], data))
    doc['buffers'] = [dict(byteLength=len(local[0])), shared]
    doc['buffers'].extend(sidecar(name, buf) for buf in local[1:])
    header = json.dumps(doc, separators=(',', ':')).encode()
    header += b' ' * (-len(header) % 4)
    size = 28 + len(header) + len(local[0])
    path = DST / (name + '.glb')
    path.write_bytes(struct.pack('<4sIII4s', b'glTF', 2, size, len(header), b'JSON') +
                     header + struct.pack('<I4s', len(local[0]), b'BIN\0') + local[0])
    assert load(path) == (doc, views)
    print(name, len(views), 'verified views,', size, 'GLB bytes,', doc['buffers'][1:])


def main():
    originals = [load(SRC / (name + '.glb')) for name in NAMES]
    scans = [{views[im['bufferView']] for im in doc['images']} for doc, views in originals]
    common = bytearray()
    offsets = {data: append(common, data) for data in sorted(set.intersection(*scans))}
    shared = sidecar('shared_masonry_wood', common)
    for name, (doc, views) in zip(NAMES, originals):
        publish(name, doc, views, shared, offsets)


if __name__ == '__main__':
    main()
