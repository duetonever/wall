import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js'
import type {Road} from '../core/types'
import {island} from '../render/island'
import {cameraForBoard,viewH,viewW} from '../render/layout'
import {brickH,box,brickW,laneX,span,v,wallDepth} from '../render/models'
import type {Position} from './battle'
import type {Block} from './wall'

export const clamp=(t:number)=>Math.max(0,Math.min(1,t))
const startZ=-7.34, finishZ=.84, ground=.076
const camera=cameraForBoard()
let activeW=viewW, activeH=viewH, isPortrait=false
export function viewMetrics(){return {w:activeW,h:activeH,portrait:isPortrait}}
let rear=0, front=1
function syncCamera(){
  activeW=isPortrait?20.2:viewW
  activeH=isPortrait?15.8:viewH
  camera.left=-activeW/2
  camera.right=activeW/2
  camera.top=activeH/2
  camera.bottom=-activeH/2
  const elevation=(isPortrait?47:40)*Math.PI/180
  const aim=v(0,isPortrait?.12:.32,isPortrait?-.55:0)
  camera.position.copy(aim).add(v(0,Math.tan(elevation),1).multiplyScalar(32))
  camera.lookAt(aim)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  rear=project({lane:1,offset:0,progress:0}).y
  front=project({lane:1,offset:0,progress:1}).y
}
export function setPortraitView(portrait:boolean){
  if(portrait===isPortrait)return false
  isPortrait=portrait
  syncCamera()
  return true
}
export function location(p:Position,height=0){
  return v(laneX(p.lane)+p.offset,ground+height,startZ+(finishZ-startZ)*p.progress)
}
export function project(p:Position,height=1){
  const q=location(p,height).project(camera)
  return {x:(q.x+1)*.5,y:(1-q.y)*.5}
}
export function projectPoint(pt:T.Vector3){
  const q=pt.clone().project(camera)
  return {x:(q.x+1)*.5,y:(1-q.y)*.5}
}
syncCamera()
export function pointOnLane(x:number,y:number){
  const aim=Math.min(2,Math.max(0,Math.round((x-.5)*activeW/span+1))) as Road
  return {aim,depth:clamp((y-rear)/(front-rear))}
}
export const xAt=(lane:Road,col:number,cols:number)=>laneX(lane)+brickW*((col+.5)/cols-.5)

// Cache the original island and its expensive directional shadow. All moving
// models remain real 3D objects sharing the same orthographic camera.
function lights(shadows:boolean){
  const sun=new T.DirectionalLight(0xffedcf,2.02)
  sun.position.set(9,23,13)
  if(shadows){
    sun.castShadow=true
    Object.assign(sun.shadow.camera,{left:-16,right:16,top:15,bottom:-15,near:2,far:51})
    sun.shadow.camera.updateProjectionMatrix()
    sun.shadow.mapSize.set(1536,1536)
    sun.shadow.bias=-.00036
    sun.shadow.normalBias=.02
    sun.shadow.radius=2
  }
  const hemi=new T.HemisphereLight(0xfff8e9,0xcadfff,1.68)
  const fill=new T.DirectionalLight(0xe2f7ff,.6)
  fill.position.set(6,4,8)
  return [sun,hemi,fill]
}

export class Stage {
  readonly scene=new T.Scene()
  private scenery=new T.Scene()
  private renderer:T.WebGLRenderer
  private background=new T.WebGLRenderTarget(1,1,{samples:2,colorSpace:T.SRGBColorSpace})
  private width=0
  private ratio=0
  constructor(private canvas:HTMLCanvasElement){
    const context=canvas.getContext('webgl2',{antialias:true,alpha:true,powerPreference:'high-performance'})
    if(!context)throw Error('没有可用的 WebGL 2 上下文')
    this.renderer=new T.WebGLRenderer({canvas,context,alpha:true,antialias:true})
    this.renderer.shadowMap.type=T.PCFShadowMap
    this.scene.add(...lights(false))
    this.scene.background=this.background.texture
    this.scenery.add(...lights(true),island())
    canvas.addEventListener('webglcontextrestored',()=>{this.width=0})
  }
  dispose(){
    this.background.dispose()
    this.renderer.dispose()
  }
  draw(){
    const cssWidth=this.canvas.clientWidth
    if(!cssWidth)return
    const width=Math.round(Math.min(1830,cssWidth*Math.min(window.devicePixelRatio||1,1.75)))
    const ratio=activeH/activeW
    const renderer=this.renderer
    if(width!==this.width||Math.abs(ratio-this.ratio)>1e-4){
      const height=Math.round(width*ratio)
      renderer.setSize(width,height,false)
      this.background.setSize(width,height)
      renderer.setRenderTarget(this.background)
      renderer.shadowMap.enabled=true
      renderer.render(this.scenery,camera)
      renderer.shadowMap.enabled=false
      renderer.setRenderTarget(null)
      this.width=width
      this.ratio=ratio
    }
    renderer.render(this.scene,camera)
  }
}

// Bake the material colours directly into our generated masonry and ornaments.
// Individual symbols and bevels cost no additional draw calls per block.
export function solid(g:T.Group){
  g.updateMatrixWorld()
  const parts:T.BufferGeometry[]=[]
  g.traverse(mesh=>{
    if(!(mesh instanceof T.Mesh))return
    const geo=mesh.geometry.index?mesh.geometry.toNonIndexed():mesh.geometry.clone()
    geo.applyMatrix4(mesh.matrixWorld)
    geo.deleteAttribute('uv')
    const colors=new Float32Array(3*geo.attributes.position.count)
    const col=mesh.material.color as T.Color
    for(let i=0;i<colors.length;i+=3)col.toArray(colors,i)
    geo.setAttribute('color',new T.BufferAttribute(colors,3))
    parts.push(geo)
  })
  const geo=mergeGeometries(parts)
  for(const part of parts)part.dispose()
  return geo
}
export const masonry=new T.MeshStandardMaterial({vertexColors:true,roughness:.87,flatShading:true})
export const colors:Record<Block,number>={stone:0xb6c4cf,heavy:0xe0432d,bomb:0xffa82b,spring:0x21c893,ice:0x54c6fc,magnet:0xb57ddc}
export function blockGeometry(kind:Block){
  const g=new T.Group()
  const z=wallDepth/2
  box(g,0x435461,0,0,0,1,brickH,wallDepth-.064)
  // A single bevel segment is enough on a 20–40 pixel brick. Geometry is
  // shared by up to 84 instances and by travelling projectiles.
  g.add(new T.Mesh(new RoundedBoxGeometry(.967,brickH-.047,wallDepth,1,.052),
    new T.MeshBasicMaterial({color:colors[kind]})))
  if(kind==='stone'){
    box(g,0xe7e7dc,.24,.29,z,.28,.053,.02)
    box(g,0x8e9da9,-.27,-.21,z,.21,.055,.02)
  }else if(kind==='heavy'){
    for(const side of [-1,1]){
      box(g,0x813030,.39*side,0,0,.065,brickH-.05,wallDepth+.02)
    }
    for(const [s,shade,d] of [[.45,0x792b25,.02],[.34,0xffe48a,.038],[.14,0xb53d2c,.056]]){
      box(g,shade,0,0,z+d,s,s,.028).rotation.z=Math.PI/4
    }
  }else if(kind==='ice'){
    for(const angle of [0,Math.PI/3,-Math.PI/3])
      box(g,0xffffff,0,0,z+.02,.075,.69,.04).rotation.z=angle
  }else if(kind==='magnet'){
    for(const sign of [-1,1]){
      box(g,0x372047,sign*.2,0,z+.02,.14,.51,.04)
      box(g,0xffffff,sign*.2,.2,z+.046,.14,.17,.04)
    }
    box(g,0x372047,0,-.23,z+.02,.53,.12,.04)
  }else if(kind==='bomb'){
    const fuse=0x5a352b
    const ball=new T.Mesh(new T.CylinderGeometry(.245,.245,.045,12),new T.MeshBasicMaterial({color:fuse}))
    ball.position.set(-.025,-.075,z+.014)
    ball.rotation.x=Math.PI/2
    g.add(ball)
    box(g,fuse,.12,.19,z+.021,.117,.22,.041).rotation.z=-.52
    for(const angle of [0,Math.PI/2]){
      box(g,0xfff9b2,.206,.292,z+.047,.272,.085,.04).rotation.z=angle+.33
    }
    box(g,0xf7ba61,-.104,.01,z+.042,.093,.077,.027).rotation.z=.52
  }else{
    for(const sign of [-1,1])for(const y of [-.21,.063]){
      box(g,0x125343,sign*.129,y+.03,z+.018,.383,.148,.041).rotation.z=-.595*sign
      box(g,0xe7ffcf,sign*.129,y+.098,z+.043,.364,.106,.045).rotation.z=-.595*sign
    }
  }
  return solid(g)
}
export function crestGeometry(){
  const g=new T.Group()
  box(g,0x586677,0,.01,0,1,.083,1.042)
  box(g,0xd0d1c5,0,.084,0,1,.088,1.078)
  box(g,0x93a1ac,0,.226,.275,.59,.218,.48)
  box(g,0xdee0d3,0,.361,.275,.65,.067,.52)
  return solid(g)
}

export class Pieces {
  readonly mesh:T.InstancedMesh
  private dummy=new T.Object3D()
  private color=new T.Color()
  constructor(scene:T.Scene,geo:T.BufferGeometry,capacity:number,material:T.Material=masonry){
    this.mesh=new T.InstancedMesh(geo,material,capacity)
    this.mesh.frustumCulled=false
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    this.mesh.count=0
    scene.add(this.mesh)
  }
  reset(){this.mesh.count=0}
  place(x:number,y:number,z:number,w:number,h=1,d=1,rx=0,ry=0,rz=0,color?:number){
    const m=this.mesh,t=this.dummy
    if(m.count>=m.instanceMatrix.count)return
    t.position.set(x,y,z)
    t.scale.set(w,h,d)
    t.rotation.set(rx,ry,rz)
    t.updateMatrix()
    if(color!==undefined||m.instanceColor)m.setColorAt(m.count,this.color.setHex(color??0xffffff))
    m.setMatrixAt(m.count++,t.matrix)
  }
  finish(){
    const m=this.mesh
    m.visible=m.count>0
    if(!m.visible)return
    m.instanceMatrix.needsUpdate=true
    if(m.instanceColor)m.instanceColor.needsUpdate=true
  }
}
