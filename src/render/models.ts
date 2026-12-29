import * as T from 'three'
import {GLTFLoader, type GLTF} from 'three/addons/loaders/GLTFLoader.js'
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js'
import {clone} from 'three/addons/utils/SkeletonUtils.js'
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'

export const v=(x=0,y=0,z=0)=>new T.Vector3(x,y,z)
const input=import.meta.glob<string>([
  '../assets/Knight.glb',
  '../assets/Skeleton_Warrior.glb',
  '../assets/barrel.glb',
  '../assets/building_tower_A_red.glb',
  '../assets/crate_long_A.glb',
  '../assets/fence_wood_straight.glb',
  '../assets/flag_red.glb',
  '../assets/rock_single_A.glb',
  '../assets/tree_single_A.glb',
  '../assets/tree_single_B.glb'
],{query:'?wall-gzip',import:'default',eager:true})
const source=new Map<string,GLTF>()
const ramp=new T.DataTexture(new Uint8Array([70,171,255]),3,1,T.RedFormat)
ramp.minFilter=ramp.magFilter=T.NearestFilter
ramp.needsUpdate=true
export function createModelLoader(){
  return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
}
export async function loadModels(){
  const loader=createModelLoader()
  await Promise.all(Object.entries(input).map(async ([path,url])=>{
    const id=path.split('/').pop()!.split('.')[0]
    const response=await fetch(url)
    if(!response.ok)throw new Error(`Failed to load ${id} (${response.status})`)
    const bytes=url.startsWith('data:application/gzip')
      ?new Response(response.body!.pipeThrough(new DecompressionStream('gzip')))
      :response
    const gltf=await loader.parseAsync(await bytes.arrayBuffer(),'')
    gltf.scene.traverse(o=>{
      if(!(o instanceof T.Mesh)) return
      o.castShadow=true
      o.receiveShadow=true
      const old=o.material as T.MeshStandardMaterial
      o.material=new T.MeshToonMaterial({map:old.map,gradientMap:ramp,color:old.color,side:old.side})
    })
    source.set(id,gltf)
  }))
}
export function prop(name:string,x:number,y:number,z:number,scale=1,rotation=0){
  const obj=source.get(name)!.scene.clone()
  obj.position.set(x,y,z)
  obj.scale.setScalar(scale)
  obj.rotation.y=rotation
  return obj
}
export function actor(name:'Knight'|'Skeleton_Warrior'){
  const gltf=source.get(name)!
  const root=clone(gltf.scene)
  const mixer=new T.AnimationMixer(root)
  const actions=new Map(gltf.animations.map(a=>[a.name,mixer.clipAction(a)]))
  let active:T.AnimationAction|undefined
  function play(animation:string,offset=0){
    const next=actions.get(animation)!
    if(next===active)return
    active?.stop()
    next.reset().play()
    next.time=offset
    active=next
    mixer.update(0)
  }
  return {root,mixer,play}
}

const geometries=new Map<string,T.BufferGeometry>()
const materials=new Map<number,T.MeshStandardMaterial>()
export function paint(color:number){
  if(!materials.has(color))materials.set(color,new T.MeshStandardMaterial({color,roughness:.88,flatShading:true}))
  return materials.get(color)!
}
export function box(parent:T.Object3D,tint:number|T.Material,x:number,y:number,z:number,w:number,h:number,d:number,r=0,shadow=true){
  const key=r?[w,h,d,r].join('/'):'cube'
  if(!geometries.has(key))geometries.set(key,r?new RoundedBoxGeometry(w,h,d,2,r):new T.BoxGeometry())
  const obj=new T.Mesh(geometries.get(key),typeof tint==='number'?paint(tint):tint)
  if(!r)obj.scale.set(w,h,d)
  obj.position.set(x,y,z)
  obj.castShadow=shadow
  obj.receiveShadow=true
  parent.add(obj)
  return obj
}
// Merge only immutable scenery; all moving props retain their individual transforms.
export function batch(staticGroup:T.Group){
  staticGroup.updateMatrixWorld()
  const groups=new Map<string,{material:T.Material; shadow:boolean; geos:T.BufferGeometry[]}>()
  staticGroup.traverse(o=>{
    if(!(o instanceof T.Mesh))return
    const material=o.material as T.MeshStandardMaterial
    const key=(material.map?.uuid??material.uuid)+'/'+o.castShadow
    if(!groups.has(key))groups.set(key,{material,shadow:o.castShadow,geos:[]})
    const geo:T.BufferGeometry=o.geometry.index?o.geometry.toNonIndexed():o.geometry.clone()
    geo.applyMatrix4(o.matrixWorld)
    for(const attr in geo.attributes)if(!['position','normal','uv'].includes(attr))geo.deleteAttribute(attr)
    groups.get(key)!.geos.push(geo)
  })
  staticGroup.clear()
  for(const {geos,material,shadow} of groups.values()){
    const mesh=new T.Mesh(mergeGeometries(geos),material)
    for(const g of geos)g.dispose()
    mesh.castShadow=shadow
    mesh.receiveShadow=true
    staticGroup.add(mesh)
  }
}
export const brickH=.97
export const wallZ=5.8
export const span=6.3
export const laneX=(lane:number)=>(lane-1)*span
export const aimZ=(zone:'front'|'back')=>zone==='front'?-1.12:-6
export const wallDepth=1.03
export const brickW=4.65
const ink=new T.MeshBasicMaterial({color:0x26343b,side:T.BackSide})
export const glow=new T.MeshBasicMaterial({color:0xffdf49,side:T.BackSide})
export function makeBrick(heavy:boolean){
  const root=new T.Group()
  const shape=box(root,heavy?0xe24932:0xb3c1cb,0,0,0,brickW,brickH-.046,wallDepth,.087)
  const outline=box(root,ink,0,0,0,brickW+.078,brickH+.022,wallDepth+.07,.097,false)
  const trim=new T.Group()
  if(heavy){
    for(const x of [-1.73,1.73]){
      box(trim,0x6f3431,x,0,0,.18,brickH-.035,wallDepth+.04,.025)
      box(trim,0xffbf4b,x,0,.56,.13,.13,.05,.01).rotation.z=Math.PI/4
    }
    for(const [size,color,z] of [[.58,0x823732,.534],[.46,0xffcc50,.56],[.175,0xb93826,.59]]){
      box(trim,color,0,0,z,size,size,.052,.02).rotation.z=Math.PI/4
    }
  }else{
    box(trim,0x88999e,-1.87,-.23,.519,.32,.046,.018)
    box(trim,0x88999e,-1.59,-.23,.519,.11,.046,.018)
    box(trim,0xdde1dc,1.74,.245,.519,.53,.055,.018)
  }
  batch(trim)
  root.add(trim)
  const cracks=new T.Group()
  for(const [x,y,a,l] of [[-.45,.22,-.84,.46],[-.36,-.014,.75,.37],[-.37,-.23,-.85,.46],[-.07,.04,1.35,.34],[.52,.14,.7,.61],[.45,-.24,-.52,.43]]){
    box(cracks,0x602224,x,y,.61,.085,l,.04).rotation.z=a
  }
  batch(cracks)
  cracks.scale.set(1.54,1.13,1)
  root.add(cracks)
  return {root,shape,outline,cracks,normal:shape.material,ink}
}

export function siegeRam(){
  const g=new T.Group()
  g.add(prop('crate_long_A',0,.37,0,5.1))
  const shaft=prop('barrel',-.4,1.07,0,3.8)
  shaft.rotation.z=Math.PI/2
  g.add(shaft)
  box(g,0x774027,-.34,1.12,0,2.56,.46,.46,.06)
  box(g,0x536572,-1.55,1.12,0,.53,.77,.75,.115)
  for(const z of [-.6,.6]){
    for(const sign of [-1,1]){
      const wheel=new T.Mesh(new T.CylinderGeometry(.403,.403,.24,12),paint(0x483028))
      wheel.rotation.x=Math.PI/2
      wheel.position.set(.68*sign,.41,z)
      wheel.castShadow=true
      g.add(wheel)
      box(g,0xe59942,.68*sign,.4,z*1.22,.32,.32,.07,.03).rotation.z=Math.PI/4
      box(g,0x854524,.66*sign,1.26,z*.82,.21,1.45,.19).rotation.z=.25*sign
    }
    box(g,0xb53b2c,0,1.93,z*.61,2.16,.19,.92,.035).rotation.x=.53*Math.sign(z)
  }
  box(g,0xffb03d,0,2.18,0,2.26,.16,.22,.04)
  batch(g)
  return g
}
