"""Compare staged GLB data against an untouched source GLB (Python + Pillow + NumPy)."""
import io
import json
from pathlib import Path
import struct
import sys

import numpy as np
from PIL import Image


def read(path):
    raw = path.read_bytes()
    magic, version, total, n, tag = struct.unpack_from('<4sIII4s',raw)
    assert (magic,version,total,tag)==(b'glTF',2,len(raw),b'JSON')
    doc = json.loads(raw[20:20+n])
    chunk,kind = struct.unpack_from('<I4s',raw,20+n)
    assert kind==b'BIN\x00' and chunk==total-n-28

    def view(index):
        v = doc['bufferViews'][index]
        start = n+28+v.get('byteOffset',0)
        assert start%4==0 and start+v['byteLength']<=total
        return raw[start:start+v['byteLength']]

    def data(index):
        a = doc['accessors'][index]
        typ = {5121:'u1',5123:'<u2',5125:'<u4',5126:'<f4'}[a['componentType']]
        size = {'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16,'SCALAR':1}[a['type']]
        return np.frombuffer(view(a['bufferView']),typ,a['count']*size,
                             a.get('byteOffset',0)).reshape(-1,size)

    return doc,view,data


def verify(folder):
    path = folder/(folder.name+'.glb')
    old,_,before = read(folder/'baseline.glb')
    d,view,data = read(path)
    assert old['nodes']==d['nodes'] and old['scenes']==d['scenes']
    assert len(d['materials'])==1 and len(d['images']) in (3,4)
    assert path.stat().st_size<14000000
    for im in d['images']:
        with Image.open(io.BytesIO(view(im['bufferView']))) as tex:
            side = 1024 if folder.name.startswith('enemy_') and folder.name!='enemy_iron_king' else 2048
            assert tex.size==(side,side)
            tex.verify()
    assert len(d.get('animations',[]))==len(old.get('animations',[]))
    for orig,now in zip(old.get('animations',[]),d.get('animations',[])):
        assert orig['name']==now['name'] and orig['channels']==now['channels']
        assert len(orig['samplers'])==len(now['samplers'])
        for a,b in zip(orig['samplers'],now['samplers']):
            assert a.get('interpolation')==b.get('interpolation')
            for key in ['input','output']:
                assert np.array_equal(before(a[key]),data(b[key]))
    for orig,now in zip(old.get('skins',[]),d.get('skins',[])):
        assert orig['joints']==now['joints']
        assert np.array_equal(before(orig['inverseBindMatrices']),data(now['inverseBindMatrices']))
    tris = 0
    for mesh in d['meshes']:
        for p in mesh['primitives']:
            attrs = {k:data(v) for k,v in p['attributes'].items()}
            xyz = attrs['POSITION']
            faces = data(p['indices']).reshape(-1,3)
            assert faces.max()<len(xyz) and all(np.isfinite(a).all() for a in attrs.values())
            tris += len(faces)
            assert np.allclose(np.linalg.norm(attrs['NORMAL'],axis=1),1,atol=.001)
            assert np.allclose(np.linalg.norm(attrs['TANGENT'][:,:3],axis=1),1,atol=.001)
            uv = attrs['TEXCOORD_0']
            assert uv.min()>=-1e-5 and uv.max()<=1.00001
            if mesh['name']=='BossShield_Mesh':
                assert 'WEIGHTS_0' not in attrs and 'JOINTS_0' not in attrs
            elif 'skins' in d:
                assert np.allclose(attrs['WEIGHTS_0'].sum(1),1)
                assert attrs['JOINTS_0'].max()<len(d['skins'][0]['joints'])
            if folder.name=='wraith_summon_brazier':
                assert np.allclose(xyz.min(0),[-.55,0,-.55]) and np.allclose(xyz.max(0),[.55,1.65,.55])
    assert 14000<=tris<=20000 if 'skins' in d else 8000<=tris<=14000
    print(folder.name,tris,path.stat().st_size,'bytes',len(d.get('animations',[])),'clips verified')


if __name__=='__main__':
    for name in sys.argv[1:]:
        verify(Path('.cache/foreground')/name)
