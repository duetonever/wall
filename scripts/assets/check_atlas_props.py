"""Check re-baked scene graphs and every local-space mesh, including all wheel pivots."""
from pathlib import Path
import io
import sys
import numpy as np
from PIL import Image

from check_foreground import read

SMALL = 'brick_cache rune_trap loot_chest castle_rack oil_barrel caltrops'.split()


def check(name):
    folder = Path('.cache/foreground')/name
    path = folder/(name+'.glb')
    old,_,before = read(folder/'baseline.glb')
    doc,view,data = read(path)
    assert doc['scenes']==old['scenes'] and doc['nodes']==old['nodes']
    assert len(doc['meshes'])==len(old['meshes'])
    assert len(doc['materials'])==1 and len(doc['images']) in (3,4)
    side = 1024 if name in SMALL else 2048
    for img in doc['images']:
        with Image.open(io.BytesIO(view(img['bufferView']))) as pixels:
            assert pixels.size==(side,side)
            pixels.verify()
    def triangles(mesh,read_array):
        out = []
        for prim in mesh['primitives']:
            vertices = read_array(prim['attributes']['POSITION'])
            out.append(vertices[read_array(prim['indices']).reshape(-1,3)])
        return np.concatenate(out)
    count,max_shift = 0,0
    for prev,new in zip(old['meshes'],doc['meshes']):
        assert prev['name']==new['name'] and len(new['primitives'])==1
        tri,ref = triangles(new,data),triangles(prev,before)
        assert len(ref)==len(tri) and len(tri)
        count += len(tri)
        # Bidirectional nearest-point distance is independent of vertex splits.
        from scipy.spatial import cKDTree
        a,b = tri.reshape(-1,3),ref.reshape(-1,3)
        delta = max(cKDTree(left).query(right)[0].max() for left,right in [(a,b),(b,a)])
        assert delta<.00001,(name,new['name'],delta)
        max_shift = max(max_shift,delta)
        attrs = {k:data(i) for k,i in new['primitives'][0]['attributes'].items()}
        for v in attrs.values():
            assert np.isfinite(v).all()
        uv = attrs['TEXCOORD_0']
        assert uv.min()>=-1e-5 and uv.max()<=1.00001
        for key in ('NORMAL','TANGENT'):
            norms = np.linalg.norm(attrs[key][:,:3],axis=1)
            assert np.abs(norms-1).max()<.001,(name,new['name'],key,norms.min())
    print(name,count,len(doc['meshes']),'meshes',len(old['materials']),'to 1 mat',side,'px',
          path.stat().st_size,'bytes','max_point_shift',round(float(max_shift),8))


if __name__=='__main__':
    for target in sys.argv[1:]:
        check(target)
