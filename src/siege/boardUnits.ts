import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {actor,box,siegeRam,laneX,wallZ} from '../render/models'
import {clamp,location,masonry,solid,type Pieces} from './boardScene'
import type {Battle,Enemy,Kind} from './battle'
import {floor} from './fps/fortress3d'
import {getDefaultMedievalPBR,upgradeToMedievalPBR,type MedievalTextureKind} from './fps/pbr'

let warriorParts:T.BufferGeometry|undefined
let chassis:T.Group|undefined
let plainMask:T.Mesh|undefined, runnerMask:T.Mesh|undefined, buckler:T.Mesh|undefined
const ink=0x36252b
const eye=new T.SphereGeometry(.112,9,6)
function face(runner:boolean){
  const mask=new T.Group()
  for(const side of [-1,1]){
    const socket=new T.Mesh(eye,new T.MeshBasicMaterial({color:ink}))
    socket.position.set(side*.176,.408,.35)
    socket.scale.set(1.12,.98,.79)
    socket.rotation.y=side*.54
    mask.add(socket)
  }
  box(mask,ink,0,.28,.411,.066,.083,.055).rotation.z=.78
  for(const x of [-.082,0,.082])box(mask,ink,x,.13,.391,.028,.094,.04)
  if(runner){
    box(mask,0xdd3128,0,.643,0,.925,.18,.845,.07)
    box(mask,0xffce4d,0,.645,.426,.13,.13,.036).rotation.z=Math.PI/4
    for(const s of [-1,1]){
      box(mask,0xe4472d,.48,.665,-.35,.16,.082,.85).rotation.x=s*.43
    }
  }
  return new T.Mesh(solid(mask),masonry)
}

function shield(){
  const ornament=new T.Group()
  for(const [radius,z,color] of [[.477,0,0x263243],[.438,.04,0xffc450],[.35,.088,0x395686]]){
    const disc=new T.Mesh(new T.CylinderGeometry(radius,radius,.098,8),new T.MeshBasicMaterial({color}))
    disc.rotation.x=Math.PI/2
    disc.position.z=z
    ornament.add(disc)
  }
  box(ornament,0xffe7a5,0,0,.149,.26,.26,.035).rotation.z=Math.PI/4
  return new T.Mesh(solid(ornament),masonry)
}

function warrior(kind:Kind){
  const skull=actor('Skeleton_Warrior')
  const head=skull.root.getObjectByName('head')!
  skull.root.getObjectByName('Skeleton_Warrior_Helmet')!.visible=kind==='guard'||kind==='sapper'
  // All textured body parts in this GLB share one skin and bind transform.
  // Keep animation on the original skeleton, draw its eight parts in one call.
  const bodies:T.SkinnedMesh[]=[]
  skull.root.traverse(m=>{
    if(m instanceof T.SkinnedMesh){
      if(m.geometry.hasAttribute('uv'))bodies.push(m)
      else m.visible=false
    }
  })
  warriorParts??=mergeGeometries(bodies.map(m=>m.geometry))
  bodies[0].geometry=warriorParts
  bodies[0].frustumCulled=false
  for(const other of bodies.slice(1))other.removeFromParent()
  const mask=kind==='runner'?(runnerMask??=face(true)):(plainMask??=face(false))
  head.add(mask.clone())
  const shieldMesh=kind==='guard'?(buckler??=shield()).clone():undefined
  if(shieldMesh)skull.root.add(shieldMesh)
  return {skull,head,shieldMesh}
}

function crown(frost=false){
  const g=new T.Group()
  const gold=frost?0x8de9ff:0xffbc32, shadow=frost?0x503878:0x80391f, ruby=frost?0xba59fd:0xe63d30
  for(const side of [-1,1]){
    box(g,shadow,.12,1.8,.83*side,2.35,.18,.17)
    box(g,gold,.12,1.84,.93*side,2.41,.103,.08)
    for(let i=-1;i<=1;i++){
      box(g,0x3c4350,i*.86,1.98,.49*side,.175,.16,1.03).rotation.x=side*.53
      box(g,gold,i*.86,1.77,.938*side,.146,.146,.096).rotation.z=Math.PI/4
    }
    // Golden horns emerging from the dark iron ram head.
    box(g,gold,-1.54,1.27,side*.495,.19,.19,.55).rotation.x=-.41*side
    box(g,0xffebac,-1.58,1.52,side*.76,.165,.41,.164).rotation.x=.3*side
    box(g,0xff4c20,-1.841,1.23,side*.161,.055,.125,.191).rotation.x=-.39*side
  }
  box(g,0x3b3245,-.14,2.26,0,1.28,.15,.97)
  box(g,gold,-.14,2.38,0,1.23,.18,.93)
  for(const sign of [-1,1])for(let i=-1;i<=1;i++){
    const x=-.14+.48*i
    const height=i?.3:.48
    box(g,gold,x,2.46+.5*height,.345*sign,.24,height,.235)
    box(g,ruby,x,2.46+height,.345*sign,.153,.153,.156).rotation.z=Math.PI/4
  }
  box(g,ruby,-.763,2.4,0,.06,.216,.213).rotation.x=Math.PI/4
  return new T.Mesh(solid(g),masonry)
}

const modelScale:Record<Kind,number>={runner:.84,skull:.94,guard:1.02,ram:.98,king:1.28,sapper:1,mantlet:1.06}
class Puppet {
  readonly root=new T.Group()
  private body?:ReturnType<typeof warrior>
  private iron?:T.Mesh
  private frost?:T.Mesh
  death=-1
  constructor(kind:Kind){
    if(kind==='king'||kind==='ram'){
      this.root.add((chassis??=siegeRam()).clone())
      if(kind==='king'){
        this.iron=crown()
        this.frost=crown(true)
        this.root.add(this.iron,this.frost)
      }
    }else{
      this.body=warrior(kind)
      this.root.add(this.body.skull.root)
    }
  }
  pose(e:Enemy,dt:number,elapsed:number,ready:boolean,shadows:Pieces,death:number){
    const root=this.root
    const beat=elapsed*9+e.id*1.71
    const flash=e.blink/8
    const rush=clamp((e.progress-.915)/.085)**2
    const scale=modelScale[e.kind]*(1-death*death)*(1+flash*.16)
    root.visible=true
    root.position.copy(location(e))
    const size=this.body ? scale*.63 : scale*1.03
    shadows.place(root.position.x,.073,root.position.z,size,size*(this.body ? .78 : 1.45),1,-Math.PI/2)
    root.scale.set(scale*(1+flash*.12),scale*(1-flash*.14),scale*(1+flash*.12))
    root.position.z-=flash*.44
    if(this.body){
      const {skull,head,shieldMesh}=this.body
      skull.play(death||flash?'Hit_A':ready||e.stun?'Idle_Combat':'Running_A',e.id*.121%1)
      skull.mixer.update(dt*(e.stun?.09:e.kind==='runner'?1.34:.89))
      head.rotation.set(-1.19,.03,0)
      head.scale.setScalar(1.17)
      if(shieldMesh){
        shieldMesh.position.set(-.42,.92+Math.sin(beat)*.075,.59)
        shieldMesh.rotation.set(-.36,-.32,.1*Math.sin(beat))
      }
      root.rotation.set(-.45*flash,.082*Math.sin(beat*.54),e.stun?.18*Math.sin(beat):0)
      // Leap up to the battlements, moving along the camera axis so the
      // unit remains selectable even when almost at the wall.
      root.position.y+=rush*2.91
      root.position.z+=rush*3.47
    }else{
      const boss=e.kind==='king'
      if(boss){
        this.iron!.visible=!e.summoner
        this.frost!.visible=!!e.summoner
        root.position.z+=Math.max(0,.81-e.progress*4)
      }
      root.rotation.set(.023*Math.sin(beat),1.34+.032*Math.sin(beat*.45),flash*.14)
      root.position.y+=Math.abs(Math.sin(beat))*.031
      root.position.z+=rush*(boss?1.88:2.39)
    }
    if(death){
      root.rotation.z-=death*2.37
      root.position.y+=Math.sin(Math.PI*death)*1.09
      root.position.z-=death*.92
    }
  }
}

export class Ranks {
  private roster=new Map<Enemy,Puppet>()
  private free=new Map<Kind,Puppet[]>()
  private previous?:Battle
  private clock=0
  constructor(private scene:T.Scene){}
  private release(e:Enemy,p:Puppet){
    this.roster.delete(e)
    p.root.visible=false
    const stack=this.free.get(e.kind)??[]
    stack.push(p)
    this.free.set(e.kind,stack)
  }
  update(b:Battle,dt:number,ready:boolean,shadows:Pieces){
    this.clock+=dt
    if(this.previous!==b){
      for(const [e,p] of this.roster)this.release(e,p)
      this.previous=b
    }
    for(const e of b.enemies)if(!this.roster.has(e)){
      const p=this.free.get(e.kind)?.pop()??new Puppet(e.kind)
      if(!p.root.parent)this.scene.add(p.root)
      p.death=-1
      this.roster.set(e,p)
    }
    for(const [e,p] of this.roster){
      if(!b.enemies.includes(e)&&p.death<0)p.death=this.clock
      const death=p.death<0?0:clamp((this.clock-p.death)/.204)
      if(death===1 || p.death>=0 && e.progress>=1)this.release(e,p)
      else p.pose(e,dt,this.clock,ready,shadows,death)
    }
  }
}

// ---------------------------------------------------------------------------
// M3-A: semi-realistic FPS enemy rigs. These reuse the shared KayKit bodies but
// are posed in true world coordinates (wallZ / laneX) instead of the orthographic
// board layout, and add the two new siege units plus inside/hold/armorCrack cues.
// ---------------------------------------------------------------------------

function pbrMat(name:string,color:number,kind:MedievalTextureKind,roughness:number,metalness:number){
  const t=getDefaultMedievalPBR()[kind]
  const m=new T.MeshStandardMaterial({
    name,color,map:t.map,normalMap:t.normalMap,normalScale:new T.Vector2(.4,.4),
    roughnessMap:t.roughnessMap,roughness,metalness,envMapIntensity:metalness>.4?.9:.6
  })
  return m
}

let sapperShieldProto:T.Group|undefined
function sapperShield(){
  if(sapperShieldProto)return sapperShieldProto.clone()
  const g=new T.Group()
  const iron=pbrMat('sapper-tower-iron',0x6f7476,'iron',.5,.72)
  const wood=pbrMat('sapper-shield-oak',0x6d4c30,'wood',.82,.03)
  // Tall rectangular tower shield with a central boss and iron rim bands.
  box(g,wood,0,0,0,.78,1.5,.1)
  box(g,iron,0,.62,.06,.82,.12,.14)
  box(g,iron,0,-.62,.06,.82,.12,.14)
  box(g,iron,-.36,0,.06,.1,1.5,.14)
  box(g,iron,.36,0,.06,.1,1.5,.14)
  const boss=new T.Mesh(new T.SphereGeometry(.16,12,10),iron)
  boss.position.set(0,0,.12);boss.castShadow=true;g.add(boss)
  for(const y of [-.3,.3])box(g,iron,0,y,.07,.6,.06,.12)
  sapperShieldProto=g
  return g.clone()
}

function mantletModel(){
  const root=new T.Group()
  const wood=pbrMat('mantlet-oak',0x7a5a3a,'wood',.84,.02)
  const darkWood=pbrMat('mantlet-dark-oak',0x4f3a26,'wood',.9,.02)
  const iron=pbrMat('mantlet-iron',0x6a6e70,'iron',.46,.7)
  // Wheeled chassis.
  box(root,wood,0,.5,0,1.5,.3,2.0)
  for(const sx of [-1,1])for(const sz of [-1,1]){
    const wheel=new T.Mesh(new T.CylinderGeometry(.42,.42,.2,14),darkWood)
    wheel.rotation.z=Math.PI/2
    wheel.position.set(sx*.82,.42,sz*.82)
    wheel.castShadow=true;root.add(wheel)
    const hub=new T.Mesh(new T.CylinderGeometry(.12,.12,.24,10),iron)
    hub.rotation.z=Math.PI/2;hub.position.copy(wheel.position);root.add(hub)
  }
  // Slanted wooden mantlet shield facing the wall (+z).
  const shield=new T.Group()
  box(shield,wood,0,0,0,1.7,1.7,.14)
  for(const x of [-.6,0,.6])box(shield,darkWood,x,0,.08,.12,1.7,.16)
  box(shield,iron,0,.8,.08,1.74,.12,.18)
  box(shield,iron,0,-.8,.08,1.74,.12,.18)
  shield.position.set(0,1.35,.95)
  shield.rotation.x=-.28
  root.add(shield)
  // Catapult arm on top, throwing toward +z.
  const arm=new T.Group()
  box(arm,darkWood,0,0,0,.16,.16,1.5)
  const bucket=new T.Mesh(new T.SphereGeometry(.22,10,8,0,Math.PI*2,0,Math.PI/2),iron)
  bucket.position.set(0,.05,.78);bucket.rotation.x=Math.PI;arm.add(bucket)
  box(arm,iron,0,0,-.7,.3,.3,.3)
  arm.position.set(0,1.15,-.2)
  root.add(arm)
  // Frame uprights.
  for(const sx of [-1,1])box(root,wood,sx*.5,1.0,-.2,.14,1.0,.14)
  return {root,arm}
}

const fpsScale:Record<Kind,number>={runner:.84,skull:.94,guard:1.02,ram:.98,king:1.28,sapper:1.04,mantlet:1.0}

/** One FPS-world enemy: model + phase-driven pose, independent of the 2.5D board. */
export class FpsUnit {
  readonly root=new T.Group()
  private body?:ReturnType<typeof warrior>
  private shield?:T.Group
  private arm?:T.Group
  private iron?:T.Mesh
  private frost?:T.Mesh
  private danger:T.Mesh
  private crack:T.Mesh
  readonly kind:Kind
  constructor(kind:Kind){
    this.kind=kind
    if(kind==='mantlet'){
      const m=mantletModel();this.arm=m.arm;this.root.add(m.root)
    }else if(kind==='king'||kind==='ram'){
      this.root.add((chassis??=siegeRam()).clone())
      if(kind==='king'){this.iron=crown();this.frost=crown(true);this.root.add(this.iron,this.frost)}
    }else{
      this.body=warrior(kind)
      this.root.add(this.body.skull.root)
      if(kind==='sapper'){this.shield=sapperShield();this.shield.position.set(0,1.0,.62);this.root.add(this.shield)}
    }
    // Red danger halo for intruders; orange crack glow for the armored king.
    this.danger=new T.Mesh(new T.RingGeometry(.5,.72,24),new T.MeshBasicMaterial({color:0xff2a1a,transparent:true,opacity:.6,side:T.DoubleSide,depthWrite:false}))
    this.danger.rotation.x=-Math.PI/2;this.danger.position.y=.06;this.danger.visible=false;this.root.add(this.danger)
    this.crack=new T.Mesh(new T.SphereGeometry(1.05,12,10),new T.MeshBasicMaterial({color:0xff6a20,transparent:true,opacity:.32,depthWrite:false,blending:T.AdditiveBlending}))
    this.crack.position.y=1.1;this.crack.visible=false;this.root.add(this.crack)
    upgradeToMedievalPBR(this.root)
  }
  update(e:Enemy,dt:number,elapsed:number){
    const inside=e.phase==='inside'
    const heavy=this.kind==='ram'||this.kind==='king'||this.kind==='mantlet'
    const x=laneX(e.lane)+e.offset*1.25
    const z=inside?wallZ+1.1+(e.insideProgress??0)*2.4:wallZ-(1-e.progress)*12
    const y=inside?floor:0
    const flash=e.blink/8
    const beat=elapsed*9+e.id*1.71
    const hold=e.phase==='hold'
    const s=fpsScale[this.kind]
    this.root.visible=true
    this.root.position.set(x,y,z)
    this.root.scale.set(s*(1+flash*.12),s*(1-flash*.14),s*(1+flash*.12))
    if(this.body){
      const {skull,head,shieldMesh}=this.body
      const anim=flash?'Hit_A':hold||e.stun?'Idle_Combat':'Running_A'
      skull.play(anim,e.id*.121%1)
      skull.mixer.update(dt*(e.stun?.09:this.kind==='runner'?1.34:.89))
      head.rotation.set(-1.19,.03,0);head.scale.setScalar(1.17)
      this.root.rotation.y=0
      if(hold){this.root.position.y-=.12;this.root.rotation.x=.18}
      else this.root.rotation.x=0
      if(shieldMesh){shieldMesh.position.set(-.42,.92+Math.sin(beat)*.075,.59);shieldMesh.rotation.set(-.36,-.32,.1*Math.sin(beat))}
      if(this.shield){this.shield.position.y=1.0+(hold?-.1:Math.sin(beat)*.04);this.shield.rotation.x=hold?.12:-.06}
    }else if(this.arm){
      this.root.rotation.y=0
      const swing=hold?Math.sin(elapsed*2.2+e.id)*.5-.35:-.5
      this.arm.rotation.x=swing
    }else{
      this.root.rotation.y=Math.PI/2
      if(this.iron&&this.frost){this.iron.visible=!e.summoner;this.frost.visible=!!e.summoner}
      this.root.position.y+=Math.abs(Math.sin(beat))*.03
    }
    this.danger.visible=inside
    if(inside){const p=1+Math.sin(elapsed*8)*.12;this.danger.scale.set(p,p,p);(this.danger.material as T.MeshBasicMaterial).opacity=.45+Math.sin(elapsed*8)*.2}
    this.crack.visible=(e.armorCrack??0)>0
    if(this.crack.visible){(this.crack.material as T.MeshBasicMaterial).opacity=.22+Math.sin(elapsed*10)*.12}
  }
  dispose(){
    // Only the per-unit cue meshes own their geometry; warrior/chassis parts are
    // shared with the 2.5D board and pooled, so they must not be disposed here.
    this.danger.geometry.dispose();(this.danger.material as T.Material).dispose()
    this.crack.geometry.dispose();(this.crack.material as T.Material).dispose()
    this.root.removeFromParent()
  }
}

/** Roster of FPS enemy rigs keyed by live Enemy, with pooled reuse and PBR upgrade. */
export class FpsRanks {
  private roster=new Map<Enemy,FpsUnit>()
  private free=new Map<Kind,FpsUnit[]>()
  private previous?:Battle
  private clock=0
  constructor(private scene:T.Scene){}
  update(b:Battle,dt:number){
    this.clock+=dt
    if(this.previous!==b){
      for(const [e,u] of this.roster)this.release(e,u)
      this.previous=b
    }
    for(const e of b.enemies)if(!this.roster.has(e)){
      const u=this.free.get(e.kind)?.pop()??new FpsUnit(e.kind)
      if(!u.root.parent)this.scene.add(u.root)
      this.roster.set(e,u)
    }
    for(const [e,u] of [...this.roster]){
      if(!b.enemies.includes(e)){this.release(e,u);continue}
      u.update(e,dt,this.clock)
    }
  }
  private release(e:Enemy,u:FpsUnit){
    this.roster.delete(e)
    u.root.visible=false
    const stack=this.free.get(e.kind)??[]
    stack.push(u);this.free.set(e.kind,stack)
  }
  dispose(){
    for(const [,u] of this.roster)u.dispose()
    for(const [,list] of this.free)for(const u of list)u.dispose()
    this.roster.clear();this.free.clear()
  }
}
