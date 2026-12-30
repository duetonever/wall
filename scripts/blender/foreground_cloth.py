"""Offline relaxation for the existing R4 cape grid, retaining the skin weight rows."""
import numpy as np
import bpy
from mathutils import Vector
import build_realistic_characters as r4


def relax(grid, knight):
    # Damped Verlet cloth with stretch, shear and bending constraints. Pin the yoke.
    pts = np.array(grid, dtype=float)
    rows,cols = pts.shape[:2]
    v,u = np.mgrid[0:1:complex(rows),-1:1:complex(cols)]
    # Break the regular accordion folds and distress the hem before settling.
    pts[:,:,1] += (.011+.037*v)*np.sin(9*u+2.1*v+1.9*np.sin(4*u+v))
    pts[:,:,0] += .046*v*v*np.sin(4*u-3*v)
    pts[:,:,2] += (.02*np.sin(10*u+v)+.043*np.sin(4*u-.5))*v**3
    pts[-1,[4,5,17,29,36]] += [0,.006,.035]
    p = pts.reshape(-1,3)
    index = np.arange(len(p)).reshape(rows,cols)
    constraints = []
    for dy,dx,stiffness in [(1,0,1),(0,1,1),(1,1,.63),(1,-1,.63),(2,0,.22),(0,2,.22)]:
        left = index[:rows-dy,max(0,-dx):cols-max(0,dx)].ravel()
        right = index[dy:,max(0,dx):cols-max(0,-dx)].ravel()
        rest = np.linalg.norm(p[left]-p[right],axis=1,keepdims=True)
        constraints.append((left,right,rest,stiffness))
    fixed = p[:cols].copy()
    last = p.copy()
    for step in range(36):
        velocity = (p-last)*.86
        last[:] = p
        p += velocity+[.00008,.00012,-.00059]
        for _ in range(4):
            p[:cols] = fixed
            for a,b,rest,k in constraints:
                delta = p[b]-p[a]
                correction = delta*(.47*k)*(1-rest/np.maximum(1e-6,np.linalg.norm(delta,axis=1,keepdims=True)))
                p[a] += correction
                p[b] -= correction
            p[:,2] = np.maximum(p[:,2],.039)
    p[:cols] = fixed
    if knight:
        # Rest-pose clearance for the existing side scabbard, taper across folds.
        x,y,z = p.T
        along = np.clip((.958-z)/.818,0,1)
        centre = .233+.093*along
        clearance = .019+.632*along+.058
        falloff = np.exp(-((x-centre)/.132)**2)
        y += np.maximum(0,clearance-y)*falloff
    return [[Vector(v) for v in row] for row in pts]


def actor(name,keys):
    from unittest.mock import patch
    original = r4.ArmorBuilder.add_cloth_grid
    def cloth(self,grid,mat,*args,**kwargs):
        if len(grid)==20 and len(grid[0])==41:
            grid = relax(grid,name=='knight_warden')
        return original(self,grid,mat,*args,**kwargs)
    mats = {k:bpy.data.materials.new(k) for k in keys}
    with patch.object(r4.ArmorBuilder,'add_cloth_grid',cloth):
        arm,objects,_,_ = getattr(r4,'build_'+name.removeprefix('enemy_'))(mats)
    obj = objects[0]
    # Only rest geometry is needed. Original glTF rig and samples stay untouched.
    obj.modifiers.clear()
    obj.parent = None
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    if name=='enemy_iron_king':
        # The original shield is a rigid bone child. Atlas it separately in the
        # same UV domain, leaving its bind transform and detachable node intact.
        shield = objects[1]
        shield.parent = None
        shield.matrix_world = obj.matrix_world.copy()
        shield.location.x += 3
        shield.select_set(True)
        bpy.ops.object.join()
    if len(obj.data.polygons)>20000:
        mod = obj.modifiers.new('Simplify','DECIMATE')
        mod.ratio = 19200/len(obj.data.polygons)
        mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=.99,island_margin=.0018,margin_method='ADD')
    bpy.ops.object.mode_set(mode='OBJECT')
    for loop in obj.data.uv_layers.active.data:
        loop.uv.x *= .924 if name.startswith('enemy_') else .962
    assert 14000<=len(obj.data.polygons)<=20000
    return obj
