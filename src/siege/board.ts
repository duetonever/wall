import * as T from 'three'
import {roads,type Road} from '../core/types'
import {breach,lookout,pierX} from '../render/fortress'
import {floor} from '../render/layout'
import {actor,box,brickH,brickW,laneX,loadModels,prop,v,wallZ} from '../render/models'
import type {Battle,Flight} from './battle'
import {end,type Block} from './wall'
import {blockGeometry,clamp,colors,crestGeometry,location,Pieces,Stage,xAt} from './boardScene'
import {Ranks} from './boardUnits'

export {pointOnLane,project,projectPoint,setPortraitView,viewMetrics} from './boardScene'

const plain=(color:number,opacity=1)=>new T.MeshBasicMaterial({color,transparent:opacity<1,opacity,depthWrite:opacity===1})
const ash=[0xfffefd,0xf4f8fa,0xffffff,0xfef9f4,0xf6f8f8]
function scope(){
  const g=new T.Group()
  box(g,plain(0xfff8a6,.155),0,.064,-3.15,5.27,.01,10.23,0,false)
  const edges=plain(0xfffeed,.92)
  for(const s of [-1,1]){
    box(g,edges,s*2.64,.09,-3.15,.077,.023,10.23,0,false)
    for(const side of [-1,1]){
      box(g,edges,s*2.27,.09,-3.15+side*5.11,.815,.024,.086,0,false)
    }
  }
  return g
}

function ammoFrame(color=0xffe078){
  const g=new T.Group()
  const mat=plain(color)
  for(const sign of [-1,1]){
    box(g,mat,sign*.452,0,0,.07,1,.025,0,false)
    box(g,mat,0,sign*.49,0,1,.023,.025,0,false)
  }
  return g
}

function lockBeacon(){
  const g=new T.Group()
  box(g,plain(0xffcf48,.22),0,.08,wallZ+.78,brickW+.25,.05,.72,0,false)
  box(g,plain(0xffdf68,.95),0,.11,wallZ+1.12,brickW+.25,.08,.11,0,false)
  return g
}

// Briefly pull out of the wall, then let the shot clear the crest before its
// parabolic flight. Track the real enemy, including pushes and lane offsets.
function trajectory(a:T.Vector3,b:T.Vector3,t:number,combo:boolean){
  const release=v(a.x,5.26,wallZ+1.05)
  const lift=combo?.3:.22
  if(t<lift){
    const u=t/lift
    return a.clone().lerp(release,u*u).setZ(wallZ+Math.min(1,u*3))
  }
  const u=(t-lift)/(1-lift)
  const arc=combo?2.16:1.49
  return release.lerp(b,u).add(v(0,4*arc*u*(1-u),0))
}

export class SiegeBoard {
  private stage!:Stage
  private blocks!:Record<Block,Pieces>
  private cap!:Pieces
  private piles:Pieces[]=[]
  private shadows!:Pieces
  private chips!:Pieces
  private trails!:Pieces
  private knight!:ReturnType<typeof actor>
  private flag!:T.Group
  private ranks!:Ranks
  private cue=scope()
  private ammo=ammoFrame(0xffe078)
  private feedCue=ammoFrame(0x7af5e1)
  private lockBar=lockBeacon()
  private holes=roads.map(()=>breach())
  private blink=0
  private reduce=false

  constructor(private canvas:HTMLCanvasElement){}
  async init(){
    await loadModels()
    this.reduce=matchMedia('(prefers-reduced-motion: reduce)').matches
    this.stage=new Stage(this.canvas)
    const scene=this.stage.scene
    this.ranks=new Ranks(scene)
    this.knight=actor('Knight')
    this.flag=prop('flag_red',pierX(2),lookout,wallZ,6,-Math.PI/2)
    scene.add(this.flag,this.knight.root,this.cue,this.ammo,this.feedCue,this.lockBar,...this.holes)
    for(const lane of roads)this.holes[lane].position.set(laneX(lane),floor,wallZ)
    this.blocks={
      stone:new Pieces(scene,blockGeometry('stone'),96),
      heavy:new Pieces(scene,blockGeometry('heavy'),96),
      bomb:new Pieces(scene,blockGeometry('bomb'),96),
      ice:new Pieces(scene,blockGeometry('ice'),96),
      magnet:new Pieces(scene,blockGeometry('magnet'),96),
      spring:new Pieces(scene,blockGeometry('spring'),96),
    }
    this.cap=new Pieces(scene,crestGeometry(),24)
    this.shadows=new Pieces(scene,new T.CircleGeometry(1,16),80,plain(0x522f29,.24))
    this.chips=new Pieces(scene,new T.IcosahedronGeometry(1),280,new T.MeshLambertMaterial({flatShading:true}))
    this.trails=new Pieces(scene,new T.SphereGeometry(1,7,5),64,plain(0xffffff))
    this.piles=[...Object.values(this.blocks),this.cap,this.shadows,this.chips,this.trails]
  }
  dispose(){this.stage?.dispose()}
  private build(b:Battle){
    this.ammo.visible=false
    this.feedCue.visible=false
    this.lockBar.visible=b.locked!==undefined
    if(b.locked!==undefined)this.lockBar.position.x=laneX(b.locked)
    const selected=b.source(true)
    const feedLane=b.source(false)
    for(const lane of roads){
      const line=b.wall[lane]
      const len=line.length
      const width=brickW/len
      const outer=end(line,true)
      const inner=end(line,false)
      this.holes[lane].visible=outer<0
      for(let i=0;i<len;i++){
        const stack=line[i]
        if(!stack.length)continue
        const x=xAt(lane,i,len)
        for(let j=0;j<stack.length;j++){
          const shade=(lane*7+i*3+j*2)%ash.length
          const stone=stack[j]==='stone'
          this.blocks[stack[j]].place(x,floor+(j+.5)*brickH,wallZ,width,1,1,
            0,0,stone&&shade<2?Math.PI:0,stone?ash[shade]:undefined)
        }
        this.cap.place(x,floor+stack.length*brickH,wallZ,width)
        if(lane===selected && i===outer && b.cooldown===0){
          this.ammo.visible=true
          this.ammo.position.set(x,floor+stack.length*brickH/2,wallZ+.602)
          this.ammo.scale.set(width,stack.length*brickH,1)
        }
        if(lane===feedLane && i===inner){
          this.feedCue.visible=true
          this.feedCue.position.set(x,floor+(stack.length-.5)*brickH,wallZ+.606)
          this.feedCue.scale.set(width,brickH,1)
        }
      }
    }
  }
  private rocket(b:Battle,f:Flight){
    const t=(b.frame-f.start)/f.duration
    if(t<0 || t>=1)return
    const {lane,stack,height,bricks}=f.load
    const x=f.sling?pierX(1):xAt(lane,stack,b.wall[lane].length)
    const a=v(x,f.sling?lookout+.57:floor+(height+.5)*brickH,wallZ)
    const z=location(f.target,1)
    const p=trajectory(a,z,t,f.combo)
    const spin=Math.max(0,t-.19)*Math.PI
    const width=f.combo?1.08:f.sling?.38:.64
    const tone=f.echo?0x94ffff:f.combo?0xffde6a:0xfffbd9
    this.blocks[bricks[0]].place(p.x,p.y,p.z,width,width,width,-spin,spin*2.77,-spin*1.38)
    for(let i=0;i<10;i++){
      const past=t-i*.018
      if(past<=0)break
      const q=trajectory(a,z,past,f.combo)
      const r=(1-i*.096)*width*.23
      this.trails.place(q.x,q.y,q.z,r,r,r,0,0,0,tone)
    }
    // The other layers first slide down under gravity, then break up into
    // coloured sparks that spiral into the shot.
    if(!f.combo || this.reduce)return
    for(let k=1;k<bricks.length;k++){
      const u=clamp(t/.34)
      const y=a.y+k*brickH
      if(u<1){
        const size=(1-u*u)*.79
        this.blocks[bricks[k]].place(x,y-u*u*k*brickH,wallZ,size,size,size,0,0,u*.33)
      }
      for(let i=0;i<7;i++){
        const phase=2.094*k+i*.641+t*6.35
        const rise=clamp((t-i*.01)/.68)
        const radius=Math.sin(rise*Math.PI)*1.07
        const r=.142*(1-rise)
        if(r<.015)continue
        this.chips.place(x+(p.x-x)*rise+Math.cos(phase)*radius,y+(p.y-y)*rise+radius,
          wallZ+(p.z-wallZ)*rise+Math.sin(phase)*radius,r,r,r,t*7,phase,0,colors[bricks[k]])
      }
    }
  }
  private rubble(b:Battle,visualFrame:number){
    if(this.reduce)return
    for(let j=b.effects.length-1;j>=0;j--){
      const f=b.effects[j],age=visualFrame-f.frame
      if(age>55)break
      if(age<0||age>23)continue
      const crash=f.kind==='breach'||f.kind==='crash'
      if(!crash && f.kind!=='hit' && f.kind!=='blast' && f.kind!=='burst')continue
      const big=f.kind==='blast' || crash
      const p=crash?v(laneX(f.at.lane),2.17,wallZ+.84):location(f.at,.95)
      const color=crash?0xa5b3bd:f.kind==='blast'?0xff701d:f.fatal?0xfff7dc:0xd9b367
      const u=age/24
      for(let i=0;i<(big?20:f.fatal?10:4);i++){
        const phase=i*2.399+f.frame
        const spread=u*(1.49+i%4*.48)*(big?1.46:.73)
        const r=(1-u)*(.064+i%4*.035)*(big?1.31:.94)
        const y=p.y+u*(3.09+i%6)-10*u*u
        this.chips.place(p.x+Math.cos(phase)*spread,Math.max(.1,y),p.z+Math.sin(phase)*spread,
          r,r*.93,r*.75,u*7,phase,u*9,i%4?color:0xffce5c)
      }
    }
  }
  render(b:Battle,dt:number,aim:Road|undefined,ready:boolean,visualFrame=b.frame){
    if(!this.stage)return
    // Measured peak is three concurrent projectiles. Allow ten samples per
    // projectile and grow only if a new perk actually exceeds the pool.
    if(10*b.flights.length>this.trails.mesh.instanceMatrix.count){
      const old=this.trails.mesh
      this.stage.scene.remove(old)
      old.dispose()
      this.trails=new Pieces(this.stage.scene,old.geometry,Math.max(160,10*b.flights.length),old.material as T.Material)
      this.piles[this.piles.length-1]=this.trails
    }
    for(const pool of this.piles)pool.reset()
    this.build(b)
    this.cue.visible=aim!==undefined
    if(aim!==undefined)this.cue.position.x=laneX(aim)
    this.blink+=dt
    this.flag.rotation.y=-1.3+.12*Math.sin(this.blink*2.5)
    const fire=b.flights.some(f=>f.combo && f.start<=b.frame)
    this.knight.root.position.set(pierX(1)-.04,lookout,wallZ+.44)
    this.knight.root.rotation.y=.42
    this.knight.root.scale.setScalar(.76)
    this.knight.play(b.result==='won'?'Cheer':fire?'Jump_Idle':'Idle')
    this.knight.mixer.update(dt)
    this.ranks.update(b,dt,ready,this.shadows)
    for(const f of b.flights)this.rocket(b,f)
    this.rubble(b,visualFrame)
    for(const pool of this.piles)pool.finish()
    this.stage.draw()
  }
}
