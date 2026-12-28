import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {actor,box,siegeRam} from '../../render/models'
import {solid} from '../boardScene'
import type {Battle,Enemy,Kind} from '../battle'
import {health} from '../battle'
import {floor,laneX,wallZ} from './fortress3d'
import {cloneHeroAsset} from './heroAssets'
import {upgradeToMedievalPBR,type MedievalPBR,type MedievalTextureKind} from './pbr'

// ---------------------------------------------------------------------------
// M3-B: semi-realistic medieval PBR enemy ranks for the FPS view. Shares the
// brickPicker coordinate frame so a unit's rendered body sits exactly where the
// crosshair picks it, and every unit kind carries its tactical cue.
// ---------------------------------------------------------------------------

/** Texture library shared with the fortress bricks (see pbr.ts). */
export type PbrLibrary = MedievalPBR

export const startZ=-7.34
export const finishZ=4.65
const INSIDE_BASE=1.15, INSIDE_SPAN=2.65

/** World-space ground point of an enemy, identical to brickPicker's hit volume. */
export function enemyWorldPosition(e:Enemy):T.Vector3{
  const inside=e.phase==='inside'
  return new T.Vector3(
    laneX[e.lane]+e.offset*1.25,
    inside?floor:0,
    inside?wallZ+INSIDE_BASE+(e.insideProgress??0)*INSIDE_SPAN:startZ+(finishZ-startZ)*e.progress
  )
}

function pbrMat(pbr:PbrLibrary,name:string,color:number,kind:MedievalTextureKind,roughness:number,metalness:number){
  const t=pbr[kind]
  return new T.MeshStandardMaterial({
    name,color,map:t.map,normalMap:t.normalMap,normalScale:new T.Vector2(.4,.4),
    roughnessMap:t.roughnessMap,roughness,metalness,envMapIntensity:metalness>.4?.9:.6
  })
}

function mat(pbr:PbrLibrary,name:string,color:number,roughness=.85,metalness=0){
  return new T.MeshStandardMaterial({name,color,roughness,metalness})
}

// --- Skeleton infantry ------------------------------------------------------

let warriorParts:T.BufferGeometry|undefined
const ink=0x1c1518
function face(runner:boolean,pbr:PbrLibrary){
  const g=new T.Group()
  const dark=mat(pbr,'enemy-face-ink',ink,.9)
  const bone=pbrMat(pbr,'enemy-face-bone',0xd9d2bf,'stone',.8,.02)
  const eye=new T.SphereGeometry(.112,9,6)
  for(const side of [-1,1]){
    const socket=new T.Mesh(eye,dark)
    socket.position.set(side*.176,.408,.35)
    socket.scale.set(1.12,.98,.79)
    socket.rotation.y=side*.54
    g.add(socket)
  }
  box(g,dark,0,.28,.411,.066,.083,.055).rotation.z=.78
  for(const x of [-.082,0,.082])box(g,dark,x,.13,.391,.028,.094,.04)
  if(runner){
    // Red crest and plumes mark the fast runner.
    const red=pbrMat(pbr,'runner-crest-red',0xc62b22,'wood',.7,.04)
    box(g,red,0,.643,0,.925,.18,.845,.07)
    box(g,mat(pbr,'runner-crest-gold',0xe3a72a,.5,.6),0,.645,.426,.13,.13,.036).rotation.z=Math.PI/4
    for(const s of [-1,1])box(g,red,.48,.665,-.35,.16,.082,.85).rotation.x=s*.43
  }
  return new T.Mesh(solid(g),new T.MeshStandardMaterial({name:'enemy-face',vertexColors:true,roughness:.8}))
}

/** Iron-banded round wooden shield; glows while the guard holds at the wall foot. */
function guardShield(pbr:PbrLibrary){
  const g=new T.Group()
  const wood=pbrMat(pbr,'guard-shield-oak',0x6b4a2c,'wood',.8,.03)
  const iron=pbrMat(pbr,'guard-shield-iron',0x74797c,'iron',.46,.74)
  const glow=new T.MeshStandardMaterial({name:'guard-hold-glow',color:0xffb347,emissive:0xff9a2a,emissiveIntensity:0,roughness:.5,metalness:.1})
  const disc=new T.Mesh(new T.CylinderGeometry(.5,.5,.09,20),wood)
  disc.rotation.x=Math.PI/2
  g.add(disc)
  const rim=new T.Mesh(new T.TorusGeometry(.5,.045,8,24),iron)
  g.add(rim)
  for(const r of [.3,.4])g.add(new T.Mesh(new T.TorusGeometry(r,.025,6,24),iron))
  box(g,iron,0,0,.03,.09,.98,.06)
  box(g,iron,0,0,.03,.98,.09,.06)
  const boss=new T.Mesh(new T.SphereGeometry(.14,12,10),iron)
  boss.position.z=.06
  g.add(boss)
  const mesh=new T.Mesh(solid(g),new T.MeshStandardMaterial({name:'guard-shield',vertexColors:true,roughness:.75,metalness:.15}))
  // Gem that lights up: normal throws bounce off, collapse it instead.
  const gem=new T.Mesh(new T.SphereGeometry(.075,10,8),glow)
  gem.position.set(0,.3,.065)
  mesh.add(gem)
  return {mesh,glow}
}

/** Tall iron-banded tower shield carried by the sapper. */
function towerShield(pbr:PbrLibrary){
  const g=new T.Group()
  const wood=pbrMat(pbr,'sapper-shield-oak',0x5a3f27,'wood',.82,.03)
  const iron=pbrMat(pbr,'sapper-shield-iron',0x5f6467,'iron',.5,.74)
  box(g,wood,0,0,0,.8,1.5,.1)
  for(const y of [-.66,.66])box(g,iron,0,y,.03,.84,.12,.14)
  for(const x of [-.37,.37])box(g,iron,x,0,.03,.1,1.5,.14)
  box(g,iron,0,0,.04,.6,.08,.1)
  const boss=new T.Mesh(new T.SphereGeometry(.17,12,10),iron)
  boss.position.z=.1
  g.add(boss)
  return new T.Mesh(solid(g),new T.MeshStandardMaterial({name:'sapper-shield',vertexColors:true,roughness:.72,metalness:.2}))
}

/** Pickaxe with a wooden haft and a curved iron head. */
function pickaxe(pbr:PbrLibrary){
  const g=new T.Group()
  box(g,pbrMat(pbr,'sapper-pick-oak',0x7a5634,'wood',.8,.03),0,0,0,.07,1.1,.07)
  const iron=pbrMat(pbr,'sapper-pick-iron',0x7b8084,'iron',.4,.8)
  box(g,iron,0,.55,0,.5,.08,.09)
  box(g,iron,-.3,.5,0,.2,.07,.08,.01).rotation.z=.55
  box(g,iron,.3,.5,0,.2,.07,.08,.01).rotation.z=-.55
  return new T.Mesh(solid(g),new T.MeshStandardMaterial({name:'sapper-pick',vertexColors:true,roughness:.6,metalness:.3}))
}

function warrior(kind:Kind,pbr:PbrLibrary){
  const skull=actor('Skeleton_Warrior')
  const head=skull.root.getObjectByName('head')!
  skull.root.getObjectByName('Skeleton_Warrior_Helmet')!.visible=kind==='guard'||kind==='sapper'
  // All textured body parts share one skin/bind transform: draw in a single call.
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
  head.add(face(kind==='runner',pbr))
  return {skull,head}
}

// --- Siege engines ----------------------------------------------------------

function crown(pbr:PbrLibrary,frost:boolean){
  const g=new T.Group()
  const gold=pbrMat(pbr,frost?'frost-crown-ice':'iron-crown-gold',frost?0x8de9ff:0xe0a92c,frost?'stone':'iron',.4,frost?.15:.75)
  const dark=pbrMat(pbr,'crown-iron',0x3c4350,'iron',.55,.7)
  const ruby=mat(pbr,'crown-ruby',frost?0xba59fd:0xe63d30,.3,.1)
  for(const side of [-1,1]){
    box(g,dark,.12,1.8,.83*side,2.35,.18,.17)
    box(g,gold,.12,1.84,.93*side,2.41,.103,.08)
    for(let i=-1;i<=1;i++){
      box(g,dark,i*.86,1.98,.49*side,.175,.16,1.03).rotation.x=side*.53
      box(g,gold,i*.86,1.77,.938*side,.146,.146,.096).rotation.z=Math.PI/4
    }
    box(g,gold,-1.54,1.27,side*.495,.19,.19,.55).rotation.x=-.41*side
    box(g,ruby,-1.841,1.23,side*.161,.055,.125,.191).rotation.x=-.39*side
  }
  box(g,dark,-.14,2.26,0,1.28,.15,.97)
  box(g,gold,-.14,2.38,0,1.23,.18,.93)
  for(const sign of [-1,1])for(const i of [-1,0,1]){
    const x=-.14+.48*i
    const height=i?.3:.48
    box(g,gold,x,2.46+.5*height,.345*sign,.24,height,.235)
    box(g,ruby,x,2.46+height,.345*sign,.153,.153,.156).rotation.z=Math.PI/4
  }
  if(!frost){
    // Multi-spiked dark-iron crown crest for the Iron King silhouette.
    for(const [dx,dz,h] of [[-.52,0,.55],[0,0,.78],[.52,0,.55],[-.26,.42,.46],[.26,-.42,.46]] as const){
      const spike=new T.Mesh(new T.ConeGeometry(.11,h,4),dark)
      spike.position.set(-.14+dx,2.48+h*.5,dz)
      spike.rotation.y=Math.PI/4
      g.add(spike)
    }
  }
  return new T.Mesh(solid(g),new T.MeshStandardMaterial({name:frost?'frost-crown':'iron-crown',vertexColors:true,roughness:.5,metalness:.45}))
}

/** Wheeled mantlet: slanted iron-plated plank screen with a throwing arm. */
function mantletModel(pbr:PbrLibrary){
  const root=new T.Group()
  const wood=pbrMat(pbr,'mantlet-oak',0x7a5a3a,'wood',.84,.02)
  const darkWood=pbrMat(pbr,'mantlet-dark-oak',0x4a3622,'wood',.9,.02)
  const iron=pbrMat(pbr,'mantlet-iron',0x6a6e70,'iron',.46,.7)
  box(root,wood,0,.5,0,1.5,.3,2.0)
  for(const sx of [-1,1])for(const sz of [-1,1]){
    const wheel=new T.Mesh(new T.CylinderGeometry(.42,.42,.2,14),darkWood)
    wheel.rotation.z=Math.PI/2
    wheel.position.set(sx*.82,.42,sz*.82)
    root.add(wheel)
    const hub=new T.Mesh(new T.CylinderGeometry(.12,.12,.24,10),iron)
    hub.rotation.z=Math.PI/2
    hub.position.copy(wheel.position)
    root.add(hub)
  }
  // Slanted thick screen facing the wall (+z) with studded plank reinforcements.
  const screen=new T.Group()
  box(screen,wood,0,0,0,1.7,1.7,.16)
  for(const x of [-.6,0,.6])box(screen,darkWood,x,0,.09,.12,1.7,.16)
  for(const y of [-.8,0,.8])box(screen,iron,0,y,.1,1.74,y===0?.08:.12,.18)
  for(const y of [-.8,0,.8])for(const x of [-.72,-.36,0,.36,.72])box(screen,iron,x,y,.2,.055,.055,.04)
  screen.position.set(0,1.35,.95)
  screen.rotation.x=-.28
  root.add(screen)
  const arm=new T.Group()
  box(arm,darkWood,0,0,0,.16,.16,1.5)
  const bucket=new T.Mesh(new T.SphereGeometry(.22,10,8,0,Math.PI*2,0,Math.PI/2),iron)
  bucket.position.set(0,.05,.78)
  bucket.rotation.x=Math.PI
  arm.add(bucket)
  box(arm,iron,0,0,-.7,.3,.3,.3)
  arm.position.set(0,1.15,-.2)
  root.add(arm)
  for(const sx of [-1,1])box(root,wood,sx*.5,1.0,-.2,.14,1.0,.14)
  return {root,arm}
}

/** Spoked wooden wheel + iron tire and hub for rotating ram detail. */
function spokedWheel(pbr:PbrLibrary){
  const g=new T.Group()
  const wood=pbrMat(pbr,'ram-spoke-oak',0x5c3e26,'wood',.84,.02)
  const iron=pbrMat(pbr,'ram-tire-iron',0x5c6166,'iron',.45,.74)
  const tire=new T.Mesh(new T.TorusGeometry(.39,.042,7,18),iron)
  g.add(tire)
  for(let i=0;i<4;i++){
    const spoke=new T.Mesh(new T.BoxGeometry(.06,.72,.04),wood)
    spoke.rotation.z=i*Math.PI/4
    g.add(spoke)
  }
  const hub=new T.Mesh(new T.CylinderGeometry(.11,.11,.12,10),iron)
  hub.rotation.x=Math.PI/2
  g.add(hub)
  return new T.Mesh(solid(g),new T.MeshStandardMaterial({name:'ram-spoked-wheel',vertexColors:true,roughness:.65,metalness:.3}))
}

/** Iron-banded ram head cap and reinforcing straps around the battering beam. */
function ramHeadBands(pbr:PbrLibrary){
  const g=new T.Group()
  const iron=pbrMat(pbr,'ram-band-iron',0x646a70,'iron',.42,.78)
  for(const x of [-1.25,-.92]){
    const band=new T.Mesh(new T.TorusGeometry(.27,.035,7,14),iron)
    band.rotation.y=Math.PI/2
    band.position.set(x,1.12,0)
    g.add(band)
  }
  const nose=new T.Mesh(new T.ConeGeometry(.29,.42,6),iron)
  nose.rotation.z=Math.PI/2
  nose.position.set(-1.92,1.12,0)
  g.add(nose)
  return new T.Mesh(solid(g),new T.MeshStandardMaterial({name:'ram-bands',vertexColors:true,roughness:.44,metalness:.72}))
}

// --- Rig --------------------------------------------------------------------

const scale:Record<Kind,number>={runner:.84,skull:.94,guard:1.02,ram:.98,king:1.28,sapper:1.04,mantlet:1.0}

class Rig {
  readonly root=new T.Group()
  private body?:ReturnType<typeof warrior>
  private shield?:{mesh:T.Mesh;glow:T.MeshStandardMaterial}
  private tower?:T.Mesh
  private pick?:T.Mesh
  private arm?:T.Group
  private bands?:T.Mesh
  private wheels?:T.Object3D[]
  private mantletWheels?:T.Object3D[]
  private kingShield?:T.Object3D
  private heroRoots=new Set<T.Object3D>()
  private lastEnemyId=-1
  private lastProgress=0
  private wheelSpin=0
  private iron?:T.Mesh
  private frost?:T.Mesh
  private crack:T.Mesh
  private danger:T.Mesh
  private barGroup:T.Group
  private barBg:T.Mesh
  private barFill:T.Mesh
  private readonly kind:Kind

  private attachHero(obj:T.Group){
    obj.traverse(o=>{
      if(o instanceof T.Mesh){
        o.castShadow=true
        o.receiveShadow=true
        const mats=Array.isArray(o.material)?o.material:[o.material]
        for(const m of mats)if(m instanceof T.MeshStandardMaterial)m.envMapIntensity=1.05
      }
    })
    this.heroRoots.add(obj)
    this.root.add(obj)
  }

  constructor(kind:Kind,pbr:PbrLibrary){
    this.kind=kind
    let needsUpgrade=true
    if(kind==='mantlet'){
      const heroMantlet=cloneHeroAsset('enemy_mantlet')
      if(heroMantlet){
        this.attachHero(heroMantlet)
        this.mantletWheels=['wheel_l','wheel_r'].map(n=>heroMantlet.getObjectByName(n)).filter((w):w is T.Object3D=>!!w)
        // Compact throwing arm perched behind the baked mantlet wall.
        const arm=new T.Group()
        const darkWood=pbrMat(pbr,'mantlet-arm-oak',0x4a3622,'wood',.88,.02)
        const iron=pbrMat(pbr,'mantlet-arm-iron',0x6a6e70,'iron',.46,.7)
        box(arm,darkWood,0,0,0,.15,.15,1.35)
        const bucket=new T.Mesh(new T.SphereGeometry(.2,10,8,0,Math.PI*2,0,Math.PI/2),iron)
        bucket.position.set(0,.05,.72)
        bucket.rotation.x=Math.PI
        arm.add(bucket)
        arm.position.set(0,1.18,-.15)
        this.arm=arm
        this.root.add(arm)
        needsUpgrade=false
      }else{
        const m=mantletModel(pbr)
        this.arm=m.arm
        this.root.add(m.root)
      }
    }else if(kind==='king'||kind==='ram'){
      const heroRam=cloneHeroAsset('enemy_ram')
      if(heroRam){
        this.attachHero(heroRam)
        this.wheels=['wheel_fl','wheel_fr','wheel_rl','wheel_rr'].map(n=>heroRam.getObjectByName(n)).filter((w):w is T.Object3D=>!!w)
        needsUpgrade=false
      }else{
        this.root.add(siegeRam().clone())
        this.bands=ramHeadBands(pbr)
        this.root.add(this.bands)
        this.wheels=[]
        for(const z of [-.73,.73])for(const sign of [-1,1]){
          const wheel=spokedWheel(pbr)
          wheel.position.set(.68*sign,.41,z)
          this.root.add(wheel)
          this.wheels.push(wheel)
        }
      }
      if(kind==='king'){
        const heroShield=cloneHeroAsset('king_crown_shield')
        if(heroShield){
          heroShield.position.set(-1.55,1.48,0)
          heroShield.rotation.set(0,-Math.PI/2,0)
          heroShield.scale.setScalar(1.08)
          this.kingShield=heroShield
          this.attachHero(heroShield)
        }
        this.iron=crown(pbr,false)
        this.frost=crown(pbr,true)
        this.root.add(this.iron,this.frost)
      }
    }else{
      this.body=warrior(kind,pbr)
      this.root.add(this.body.skull.root)
      if(kind==='guard'){
        this.shield=guardShield(pbr)
        this.root.add(this.shield.mesh)
      }
      if(kind==='sapper'){
        this.tower=towerShield(pbr)
        this.tower.position.set(-.46,.95,.52)
        this.root.add(this.tower)
        this.pick=pickaxe(pbr)
        this.root.add(this.pick)
      }
    }
    // Dark-red armour crack glow: heavy weapons deal x1.5 to the king now.
    this.crack=new T.Mesh(
      new T.SphereGeometry(1.15,14,10),
      new T.MeshBasicMaterial({color:0x8f130a,transparent:true,opacity:.35,depthWrite:false,blending:T.AdditiveBlending})
    )
    this.crack.position.y=1.1
    this.crack.visible=false
    this.root.add(this.crack)
    // Red warning halo under intruders on the inner walkway.
    this.danger=new T.Mesh(
      new T.RingGeometry(.5,.72,28),
      new T.MeshBasicMaterial({color:0xff2a1a,transparent:true,opacity:.7,side:T.DoubleSide,depthWrite:false})
    )
    this.danger.rotation.x=-Math.PI/2
    this.danger.position.y=.04
    this.danger.visible=false
    this.root.add(this.danger)
    // Compact billboarded overhead HP bar (shown for damaged, armored, or priority units).
    const heavy=kind==='ram'||kind==='king'||kind==='mantlet'
    const barColor=kind==='ram'||kind==='king'?0xffb338:kind==='sapper'||kind==='mantlet'?0xb98cf0:kind==='guard'?0x4dc9f0:0xff4d3b
    this.barGroup=new T.Group()
    this.barGroup.position.y=(heavy?2.55:2.05)/scale[kind]
    this.barBg=new T.Mesh(
      new T.PlaneGeometry(.92,.12),
      new T.MeshBasicMaterial({color:0x111419,transparent:true,opacity:.8,depthWrite:false})
    )
    this.barFill=new T.Mesh(
      new T.PlaneGeometry(.84,.072),
      new T.MeshBasicMaterial({color:barColor,depthWrite:false})
    )
    this.barFill.position.z=.006
    this.barGroup.add(this.barBg,this.barFill)
    this.barGroup.visible=false
    this.root.add(this.barGroup)
    if(needsUpgrade)upgradeToMedievalPBR(this.root)
  }

  pose(e:Enemy,dt:number,elapsed:number,ready:boolean,player:T.Vector3,billboardTarget:T.Vector3){
    const inside=e.phase==='inside'
    const hold=e.phase==='hold'
    const flash=e.blink/8
    const beat=elapsed*9+e.id*1.71
    const s=scale[this.kind]
    this.root.visible=true
    this.root.position.copy(enemyWorldPosition(e))
    this.root.scale.set(s*(1+flash*.12),s*(1-flash*.14),s*(1+flash*.12))
    this.root.rotation.set(0,0,0)
    if(flash)this.root.position.z-=.3

    if(this.body){
      const {skull,head}=this.body
      const still=hold||ready||e.stun>0
      skull.play(flash?'Hit_A':still?'Idle_Combat':'Running_A',e.id*.121%1)
      skull.mixer.update(dt*(e.stun?.09:this.kind==='runner'?1.34:.89))
      head.rotation.set(-1.19,.03,0)
      head.scale.setScalar(1.17)
      if(inside){
        // Runner on the rampart turns to face the player.
        this.root.rotation.y=Math.atan2(player.x-this.root.position.x,player.z-this.root.position.z)
      }else if(this.shield){
        const {mesh,glow}=this.shield
        if(hold){
          // Shield raised forward, crouched: plain throws are useless here.
          mesh.position.set(-.2,.78,.66)
          mesh.rotation.set(-.08,-.12,.04*Math.sin(beat))
          this.root.position.y-=.12
          this.root.rotation.x=.18
        }else{
          mesh.position.set(-.42,.92+Math.sin(beat)*.075,.5)
          mesh.rotation.set(-.36,-.32,.1*Math.sin(beat))
        }
        const pulse=hold?.55+Math.sin(elapsed*6)*.25:0
        glow.emissiveIntensity=pulse
        glow.opacity=hold?.6+Math.sin(elapsed*6)*.3:0
        glow.transparent=true
      }else if(this.pick){
        // Sapper charges at mid-field .58 and hammers the wall in slow strokes.
        const cycle=((e.attackTimer??0)%90)/90
        const lift=hold?Math.sin(cycle*Math.PI)*1.1-.4:-.9
        this.pick.position.set(.5,1.05,.2)
        this.pick.rotation.set(-lift,.2,0)
        this.tower!.position.y=.95+(hold?-.06:Math.sin(beat)*.03)
      }
    }else if(this.arm){
      // Mantlet parked at .42: arm winches back and snaps forward.
      const cycle=((e.attackTimer??0)%210)/210
      this.arm.rotation.x=hold?(cycle<.75?-1+cycle/.75*.4:-.6+(cycle-.75)/.25*.6):-.5
      this.root.position.y+=Math.abs(Math.sin(beat))*.02
      if(this.mantletWheels?.length){
        if(this.lastEnemyId!==e.id){
          this.lastEnemyId=e.id
          this.lastProgress=e.progress
          this.wheelSpin=e.progress*28
        }
        if(!ready&&!hold&&e.stun<=0)this.wheelSpin+=(e.progress-this.lastProgress)*28
        this.lastProgress=e.progress
        for(const w of this.mantletWheels)w.rotation.x=this.wheelSpin
      }
    }else{
      // Ram and king face the wall; the ram head points down -x, so turn 90 degrees.
      this.root.rotation.y=Math.PI/2+.03*Math.sin(beat*.45)
      this.root.rotation.x=.02*Math.sin(beat)+flash*.14
      this.root.position.y+=Math.abs(Math.sin(beat))*.031
      if(this.wheels){
        if(this.lastEnemyId!==e.id){
          this.lastEnemyId=e.id
          this.lastProgress=e.progress
          this.wheelSpin=e.progress*28
        }
        if(!ready&&e.stun<=0)this.wheelSpin+=(e.progress-this.lastProgress)*28
        this.lastProgress=e.progress
        for(const w of this.wheels)w.rotation.z=this.wheelSpin
      }
      if(this.kingShield){
        // Boss heavy iron shield stands intact until armor-cracked or Phase 2 shattered.
        this.kingShield.visible=!(e.armorCrack&&e.armorCrack>0)&&!e.summoner&&e.hp>Math.floor(health.king*.6)
      }
      if(this.iron&&this.frost){
        this.iron.visible=!e.summoner
        this.frost.visible=!!e.summoner
      }
    }
    this.danger.visible=inside
    if(inside){
      const p=1+Math.sin(elapsed*8)*.12
      this.danger.scale.set(p,p,p)
      this.danger.position.y=.04/s
      ;(this.danger.material as T.MeshBasicMaterial).opacity=.45+Math.sin(elapsed*8)*.25
    }
    const cracked=this.kind==='king'&&(e.armorCrack??0)>0
    this.crack.visible=cracked
    if(cracked)(this.crack.material as T.MeshBasicMaterial).opacity=.22+Math.sin(elapsed*7)*.14
    const maxHp=Math.max(1,health[this.kind])
    const ratio=Math.max(0,Math.min(1,e.hp/maxHp))
    const showBar=e.hp<maxHp||inside||this.kind==='ram'||this.kind==='king'||this.kind==='sapper'||this.kind==='mantlet'||(this.kind==='guard'&&hold)
    this.barGroup.visible=showBar
    if(showBar){
      this.barFill.scale.x=Math.max(.001,ratio)
      this.barFill.position.x=-.42*(1-ratio)
      this.barGroup.lookAt(billboardTarget)
    }
  }

  dispose(){
    const isHero=(o:T.Object3D)=>{
      let cur:T.Object3D|null=o
      while(cur){if(this.heroRoots.has(cur))return true; cur=cur.parent}
      return false
    }
    this.root.traverse(o=>{if(o instanceof T.Mesh&&!isHero(o))o.geometry.dispose()})
    ;(this.bands?.material as T.Material|undefined)?.dispose()
    if(this.wheels)for(const w of this.wheels)if(w instanceof T.Mesh&&!isHero(w))(w.material as T.Material).dispose()
    ;(this.barBg.material as T.Material).dispose()
    ;(this.barFill.material as T.Material).dispose()
    this.root.removeFromParent()
  }
}

/** Pool of semi-realistic PBR enemy rigs driven by the live Battle state. */
export class EnemyRanks3D {
  private roster=new Map<Enemy,Rig>()
  private free=new Map<Kind,Rig[]>()
  private previous?:Battle
  private clock=0
  private camera?:T.Camera
  /** Override the point intruders turn toward (defaults to the scene camera). */
  readonly player=new T.Vector3(0,1.6,wallZ+3.4)
  /** Active rendering camera position that overhead HP bars billboard toward. */
  readonly billboardTarget=new T.Vector3(0,1.6,wallZ+3.4)

  constructor(private scene:T.Scene,private pbr:PbrLibrary){}

  update(battle:Battle,dt:number,ready:boolean){
    this.clock+=dt
    if(this.previous!==battle){
      for(const [e,r] of this.roster)this.release(e,r)
      this.previous=battle
    }
    for(const e of battle.enemies)if(!this.roster.has(e)){
      const r=this.free.get(e.kind)?.pop()??new Rig(e.kind,this.pbr)
      if(!r.root.parent)this.scene.add(r.root)
      this.roster.set(e,r)
    }
    const player=this.playerPosition()
    for(const [e,r] of [...this.roster]){
      if(!battle.enemies.includes(e)||e.hp<=0){this.release(e,r);continue}
      r.pose(e,dt,this.clock,ready,player,this.billboardTarget)
    }
  }

  private playerPosition(){
    if(!this.camera)this.scene.traverse(o=>{if(!this.camera&&o instanceof T.Camera)this.camera=o})
    if(this.camera){
      this.camera.getWorldPosition(this.player)
      this.player.y=Math.max(this.player.y,floor)
    }
    return this.player
  }

  private release(e:Enemy,r:Rig){
    this.roster.delete(e)
    r.root.visible=false
    const stack=this.free.get(e.kind)??[]
    stack.push(r)
    this.free.set(e.kind,stack)
  }

  dispose(){
    for(const [,r] of this.roster)r.dispose()
    for(const [,list] of this.free)for(const r of list)r.dispose()
    this.roster.clear()
    this.free.clear()
    this.camera=undefined
  }
}
