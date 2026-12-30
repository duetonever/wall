"""Offline surface and silhouette pass on the two legacy fantasy props.
Only visual meshes. Existing transforms, gameplay and attachment points are opaque inputs.
"""
import bpy
import numpy as np
import tactical_props_geo as geo


class NarrowEdges(geo.Assembly):
    def box(self,m,x,y,z,w,h,d,b=0,axes=(geo.X,geo.Y,geo.Z)):
        width = .003 if m in ('brass','steel','forged','pewter','bronze') else .006
        return super().box(m,x,y,z,w,h,d,min(b,width),axes)


def prop(name):
    a = NarrowEdges(name)
    getattr(geo,name)(a)
    points = np.concatenate(a.points)
    dims = geo.PROPS[name][0]
    points = ((points-points.min(0))/np.ptp(points,0)-[.5,0,.5])*dims
    # Flatten the decorative bubbles into a dark crust.
    if name=='castle_oil_cauldron':
        mask = np.repeat([key in {'rust','amberglass','ember'} for _,key in a.parts],
                         [len(p) for p in a.points])
        points[mask,1] = 1.38+.54*(points[mask,1]-1.38)
    faces = np.concatenate([tri for _,tri,_ in a.charts])
    m = bpy.data.meshes.new(name)
    m.from_pydata((points[:,[0,2,1]]*[1,-1,1]).tolist(),[],faces.tolist())
    keys = sorted({key for _,key in a.parts})
    for key in keys:
        m.materials.append(bpy.data.materials.new(key))
    face_ids = np.repeat([keys.index(a.parts[i][1]) for i,_,_ in a.charts],
                         [len(f) for _,f,_ in a.charts])
    m.polygons.foreach_set('material_index',face_ids.astype(np.int32))
    obj = bpy.data.objects.new(name,m)
    bpy.context.collection.objects.link(obj)
    owners = np.repeat([joint for joint,_ in a.parts],[len(p) for p in a.points])
    for joint in sorted(set(owners)):
        group = obj.vertex_groups.new(name=joint)
        group.add(np.flatnonzero(owners==joint).tolist(),1.,'REPLACE')
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    dec = obj.modifiers.new('Reduce hidden and coplanar detail','DECIMATE')
    dec.ratio = 13700/len(faces)
    dec.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=dec.name)
    # Restore authored overall bounds after the silhouette pass.
    xyz = np.array([v.co[:] for v in m.vertices])
    bounds = (xyz-xyz.min(0))/np.ptp(xyz,0)-[.5,.5,0]
    xyz = bounds*np.array(dims)[[0,2,1]]
    m.vertices.foreach_set('co',xyz.astype(np.float32).ravel())
    m.update()
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=.91,island_margin=.002,margin_method='ADD')
    bpy.ops.object.mode_set(mode='OBJECT')
    for loop in m.uv_layers.active.data:
        loop.uv.x *= .962
    assert 8000<=len(m.polygons)<=14000
    return obj


def parts(doc,obj,ids,indices,world):
    # Partition only after baking the shared atlas. Restore each original local space.
    owner = np.asarray([obj.vertex_groups[v.groups[0].group].name for v in obj.data.vertices])[ids]
    faces = indices.reshape(-1,3)
    assert (owner[faces]==owner[faces[:,0,None]]).all()
    origin = {'Body':(0,0,0),**dict(geo.JOINTS[obj.name])}
    for mesh in doc['meshes']:
        key = mesh['name'] if mesh['name']!=obj.name else 'Body'
        selected = faces[owner[faces[:,0]]==key]
        assert len(selected)
        verts,local = np.unique(selected,return_inverse=True)
        yield mesh,verts,local,world[verts]-origin[key]
