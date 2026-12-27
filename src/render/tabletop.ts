import * as T from 'three'
import {legal} from '../core/combat'
import {roads,type Action,type Aim,type GameEvent,type Source,type State} from '../core/types'
import {Sound} from '../audio/sound'
import {actor,batch,box,brickH,brickW,glow,laneX,loadModels,makeBrick,paint,prop,siegeRam,v,wallZ} from './models'
import {cameraForBoard,center,enemyPosition,floor,pickAim,pickBrick,position,viewH,viewW,type Point} from './layout'
import {cellKey,enemyKey,slotKey,timeline,type Victim} from './timeline'
import {island} from './island'
import {breach,crest,lookout,pierX} from './fortress'
import {same,zones} from './input'

const clamp=(n:number)=>Math.max(0,Math.min(1,n))
const smooth=(n:number)=>n*n*(3-2*n)
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
const bright=(color:number)=>new T.MeshBasicMaterial({color})
const danger=bright(0xe93523)
const light=bright(0xffeb79)
const white=bright(0xfff9d8)
const active=paint(0xffba3b)
const swappable=new T.MeshBasicMaterial({color:0x35f9d5,side:T.BackSide})
const allowed=paint(0x9fddd9)
const split=paint(0xff7762)

const placed=bright(0xffdf60)
const mint=bright(0x51ffde)
// A small inset on the face keeps adjacent highlighted courses distinct.
function bracket(){
  const g=new T.Group()
  for(const sign of [-1,1])for(const edge of [-1,1]){
    box(g,mint,sign*(brickW/2-.38),edge*(brickH/2-.166),0,.49,.074,.026,0,false)
    box(g,mint,sign*(brickW/2-.17),edge*(brickH/2-.27),0,.076,.28,.026,0,false)
  }
  batch(g)
  return g.children[0] as T.Mesh
}
function targetTile(){
  const root=new T.Group()
  const fill=new T.MeshBasicMaterial({transparent:true,opacity:.26,color:0xffe468,depthWrite:false})
  box(root,fill,0,0,0,5.45,.014,4.1,0,false)
  for(const sign of [-1,1]){
    box(root,white,0,.03,sign*2.05,5.54,.045,.085,0,false)
    box(root,white,sign*2.72,.03,0,.085,.045,4.1,0,false)
  }
  return {root,fill}
}
function killMark(){
  const root=new T.Group()
  const disc=new T.Mesh(new T.CircleGeometry(.31,20),danger)
  root.add(disc)
  for(const a of [-.785,.785])box(root,white,0,0,.016,.083,.41,.04,0,false).rotation.z=a
  return root
}
const socket=new T.SphereGeometry(.115,9,7)
const charcoal=bright(0x382628)
function actorPool(){
  const skull=actor('Skeleton_Warrior')
  skull.root.getObjectByName('Skeleton_Warrior_Helmet')!.visible=false
  const head=skull.root.getObjectByName('head')!
  // Make the sockets legible at miniature scale, using the original head bone.
  for(const side of [-1,1]){
    const eye=new T.Mesh(socket,charcoal)
    eye.position.set(side*.176,.408,.35)
    eye.scale.set(1.12,.98,.79)
    eye.rotation.y=side*.54
    head.add(eye)
  }
  box(head,charcoal,0,.28,.411,.066,.083,.055).rotation.z=.78
  for(const x of [-.082,0,.082])box(head,charcoal,x,.13,.391,.028,.094,.04)
  const ram=siegeRam()
  const mark=killMark()
  const root=new T.Group()
  root.add(skull.root,ram)
  return {root,skull,ram,mark,head}
}
const damageColor=0xffd955
function arc(a:T.Vector3,b:T.Vector3,t:number){
  // Pull the brick out into the courtyard, lift above the parapet,
  // then follow the same ballistic arc for the preview and the throw.
  const release=v(a.x,5.35,wallZ+1.15)
  if(t<.28){
    const u=t/.28
    return a.clone().lerp(release,u*u).setZ(wallZ+1.15*Math.min(1,u*3))
  }
  const u=(t-.28)/.72
  return release.lerp(b,u).add(v(0,4*1.65*u*(1-u),0))
}
function makeCamera(){
  const cam=cameraForBoard()
  const sun=new T.DirectionalLight(0xffedcf,2.02)
  sun.position.set(9,23,13)
  sun.castShadow=true
  Object.assign(sun.shadow.camera,{left:-16,right:16,top:15,bottom:-15,near:2,far:51})
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.mapSize.set(1536,1536)
  sun.shadow.bias=-.00036
  sun.shadow.normalBias=.02
  sun.shadow.radius=2
  const hemi=new T.HemisphereLight(0xfff8e9,0xcadfff,1.68)
  return {sun,hemi,cam}
}

export class Tabletop {
  private scene=new T.Scene()
  private camera=cameraForBoard()
  private renderer!:T.WebGLRenderer
  private walls=Array.from({length:12},()=>[makeBrick(false),makeBrick(true)])
  private brackets=roads.flatMap(()=>Array.from({length:4},bracket))
  private moved:Source[]=[]
  private targets=zones.map(()=>targetTile())
  private crowns=roads.map(()=>crest())
  private gaps=roads.map(()=>breach())
  private heroes:ReturnType<typeof actorPool>[]=[]
  private knight!:ReturnType<typeof actor>
  private flag!:T.Group
  private dots=new T.InstancedMesh(new T.SphereGeometry(.09,8,6),white,56)
  private rocks=new T.InstancedMesh(new T.IcosahedronGeometry(1,0),paint(0xb2956a),160)
  private arrow=new T.Group()
  private state!:State
  private order?:Action
  private editing=false
  private swapTarget?:Source
  private motion?:ReturnType<typeof timeline>
  private elapsed=0
  private focused?:Source
  private held=false
  private aim?:Aim
  private predicted:GameEvent[]=[]
  private idleTime=0
  private flight?:()=>void
  private last=0
  private dummy=new T.Object3D()
  private width=0
  speed=1
  constructor(private sound:Sound){}
  get canvas(){return this.renderer.domElement}
  async init(){
    const canvas=document.createElement('canvas')
    const context=canvas.getContext('webgl2',{antialias:true,alpha:true,powerPreference:'high-performance'})
    if(!context)throw Error('没有可用的 WebGL 2 上下文')
    this.renderer=new T.WebGLRenderer({canvas,context,alpha:true,antialias:true})
    this.renderer.shadowMap.enabled=true
    this.renderer.shadowMap.type=T.PCFShadowMap
    this.renderer.shadowMap.autoUpdate=false
    await loadModels()
    const {sun,hemi,cam}=makeCamera()
    this.camera=cam
    this.knight=actor('Knight')
    this.flag=prop('flag_red',0,0,0,6,-Math.PI/2)
    const fill=new T.DirectionalLight(0xe2f7ff,.6)
    fill.position.set(6,4,8)
    this.scene.add(hemi,sun,fill,island(),this.knight.root,this.flag,this.dots,this.rocks,this.arrow)
    this.scene.add(...this.crowns,...this.gaps,...this.brackets)
    for(const pair of this.walls)for(const piece of pair) this.scene.add(piece.root)
    for(const {root} of this.targets)this.scene.add(root)
    for(const inst of [this.rocks,this.dots]){
      inst.frustumCulled=false
      inst.instanceMatrix.setUsage(T.DynamicDrawUsage)
    }
    this.rocks.castShadow=true
    this.arrow.rotation.y=Math.PI/2
    box(this.arrow,light,0,0,0,2.8,.11,.16,0,false)
    for(const dir of [-1,1])box(this.arrow,light,1.11,0,.26*dir,.88,.13,.18,0,false).rotation.y=.72*dir
    canvas.setAttribute('aria-label','立体沙盘，点选或拖动城砖，瞄准任一路的敌阵')
    document.querySelector('#scene')!.append(canvas)
    document.body.classList.add('tabletop')
    this.layout()
    this.last=performance.now()
    requestAnimationFrame(this.frame)
  }
  private layout(){
    const width=this.canvas.parentElement!.clientWidth
    if(width===this.width||!width)return
    this.width=width
    const scale=Math.min(devicePixelRatio,1.75,1880/width)
    this.renderer.setSize(Math.round(width*scale),Math.round(width*scale*viewH/viewW),false)
  }
  point(e:PointerEvent){
    const r=this.canvas.getBoundingClientRect()
    return {x:(e.clientX-r.left)*viewW/r.width,y:(e.clientY-r.top)*viewH/r.height}
  }
  pick(s:State,p:Point){return pickBrick(this.camera,s,p)}
  aimAt(p:Point){return pickAim(this.camera,this.state,p)}
  plan(s:State,src?:Source,hover?:Source,moved:Source[]=[]){
    this.moved=moved
    this.editing=true
    this.swapTarget=hover
    this.show(s,src,undefined,[],!!src)
  }
  draw(s:State,src?:Source,aim?:Aim,events:GameEvent[]=[],held=false){
    this.editing=false
    this.moved=[]
    this.swapTarget=undefined
    this.show(s,src,aim,events,held)
  }
  private show(s:State,src?:Source,aim?:Aim,events:GameEvent[]=[],held=false){
    this.state=s
    this.focused=src
    this.aim=aim
    this.held=held
    this.predicted=events
    this.layout()
    this.render(0)
  }
  async play(s:State,order:Action,events:GameEvent[]){
    this.state=s
    this.speed=1
    this.aim=this.focused=undefined
    this.predicted=[]
    if(reduced.matches){this.sound.play('hit');return}
    this.order=order
    this.motion=timeline(s,order,events)
    this.elapsed=0
    this.last=performance.now()
    await new Promise<void>(resolve=>{this.flight=resolve})
    this.motion=this.order=undefined
  }
  private frame=(now:number)=>{
    requestAnimationFrame(this.frame)
    if(!this.state||this.canvas.hidden)return
    const dt=Math.max(0,now-this.last)
    if(!this.flight&&(reduced.matches||dt<40))return
    this.last=now
    if(this.flight&&this.motion){
      const before=this.elapsed
      this.elapsed+=Math.min(200,dt)*this.speed
      const crossed=(ms:number)=>before<ms&&this.elapsed>=ms
      if(this.order?.type==='throw'&&crossed(60))this.sound.play('throw')
      if(this.motion.removals.some(e=>e.kind!=='throw'&&crossed(e.at)))this.sound.play('break')
      if(this.motion.impacts.some(e=>crossed(e.at)))this.sound.play('hit')
      if(this.elapsed>=this.motion.duration){
        this.flight();this.flight=undefined
        return
      }
    }
    this.idleTime+=dt*.001
    this.render(Math.min(dt*.001,.1))
  }
  private rock(point:T.Vector3,size:number,angle:number,color:number){
    if(this.rocks.count>=160)return
    this.dummy.position.copy(point)
    this.dummy.rotation.set(angle,angle*.6,angle*.45)
    this.dummy.scale.setScalar(size)
    this.dummy.updateMatrix()
    this.rocks.setMatrixAt(this.rocks.count,this.dummy.matrix)
    this.rocks.setColorAt(this.rocks.count++,new T.Color(color))
  }
  private burst(p:T.Vector3,at:number,color:number){
    const u=(this.elapsed-at)/375
    if(u<0||u>=1)return
    for(let i=0;i<16;i++){
      const radius=u*(1.11+(i*17%7)*.24)
      const pos=p.clone().add(v(Math.cos(i*2.4)*radius,0,Math.sin(i*2.4)*radius))
      pos.y=Math.max(.11,p.y+u*(3+i%6)-10*u*u)
      this.rock(pos,(1-u)*(.1+.056*(i%3)),u*12+i,i%4?color:0xffe594)
    }
  }
  private contact(victim:Victim){
    return enemyPosition(victim,victim.index,this.state.lanes[victim.to][victim.zone].length).add(v(0,1.15,0))
  }
  private render(dt:number){
    const s=this.state, src=this.focused, aim=this.aim, plan=this.motion, time=this.elapsed
    const from=this.order?.type==='throw'?this.order:undefined
    const shots=plan?.impacts.filter(e=>e.kind==='projectile')??[]
    this.rocks.count=0
    this.dots.count=0
    this.arrow.visible=false
    let used=0
    for(const lane of roads){
      const wall=s.lanes[lane].bricks
      const cap=this.crowns[lane],hole=this.gaps[lane]
      const drops=plan?.removals.filter(r=>r.slot.from===lane)??[]
      const lost=drops.reduce((h,r)=>h+clamp((time-r.at-(r.kind==='break'?0:110))/190)**2,0)
      const height=Math.max(0,wall.length-lost)
      cap.visible=height>.01
      cap.position.set(laneX(lane),floor+height*brickH,wallZ)
      hole.visible=!cap.visible
      hole.position.set(laneX(lane),floor,wallZ)
      for(let idx=0;idx<4;idx++){
        const slot={from:lane,idx}
        const key=slotKey(slot)
        const heavy=wall[idx]==='heavy'
        const corners=this.brackets[key]
        corners.visible=false
        const pair=this.walls[key]
        pair[0].root.visible=pair[1].root.visible=false
        if(!wall[idx])continue
        const {root,shape,outline,normal,ink,cracks}=pair[Number(heavy)]
        const removal=plan?.removals.find(r=>slotKey(r.slot)===key)
        const selected=same(src,slot)
        root.visible=true
        root.position.copy(position(slot))
        root.rotation.set(0,0,0)
        root.scale.setScalar(1)
        const broken=this.predicted.some(e=>e.type==='break'&&e.lane===lane&&e.idx===idx)
        const shatter=removal?.kind==='break'&&time<removal.at&&time>removal.at-125
        cracks.visible=broken||shatter
        const canSwap=this.editing&&src&&wall[idx]!==s.lanes[src.from].bricks[src.idx]
        const over=same(this.swapTarget,slot)&&(!src||canSwap)
        shape.material=cracks.visible?split:selected?active:over?allowed:normal
        outline.material=selected?glow:canSwap||over?swappable:ink
        if(selected||over)root.position.z+=selected&&this.held?.19:.06
        const moved=this.moved.some(p=>same(p,slot))
        if(this.editing&&(moved||canSwap||selected||over)){
          corners.visible=true
          corners.material=selected||moved?placed:over?white:mint
          corners.position.copy(root.position).add(v(0,.04,.581))
        }
        if(cracks.visible&&!reduced.matches)root.position.x+=.027*Math.sin(68*this.idleTime)
        if(!plan)continue
        if(removal?.kind==='throw'){
          const last=shots.at(-1)
          const end=shots[0]?this.contact(shots[0].victim):center(from!).add(v(0,1,0))
          const u=clamp((time-60)/405)
          root.position.copy(arc(position(slot),end,u))
          const spin=clamp((u-.28)/.72)*Math.PI
          root.rotation.set(-spin,spin,spin*2)
          root.scale.setScalar(1-.65*Math.min(1,u*2.3))
          for(let i=1;i<shots.length;i++){
            const prev=shots[i-1]
            if(time>prev.at)root.position.lerp(this.contact(shots[i].victim),clamp((time-prev.at)/(shots[i].at-prev.at)))
          }
          if(time>(last?.at??465))root.visible=false
          continue
        }
        if(removal && time>=removal.at){
          root.visible=false
          this.burst(root.position,removal.at,heavy?0xf97443:0xe6ecf5)
        }
        for(const r of plan.removals){
          if(r.slot.from!==lane||r.slot.idx>=idx)continue
          const drop=clamp((time-r.at-(r.kind==='break'?0:110))/190)**2
          root.position.y-=brickH*drop
        }
      }
    }
    for(const a of zones){
      const {root,fill}=this.targets[cellKey(a)]
      root.position.copy(center(a))
      root.visible=!this.editing&&!!src&&legal(s,src,a)
      const hovered=aim===a
      fill.color.setHex(hovered?0xff9837:0xfff16a)
      fill.opacity=hovered?.6:.26
      const queue=s.lanes[a.to][a.zone]
      const behind=a.zone==='back'
      const ghosts=this.predicted.filter(e=>e.type==='hit'&&e.zone===a.zone&&e.lane===a.to)
      for(let i=0;i<queue.length;i++){
        const key=enemyKey({...a,index:i})
        const hit=plan?.impacts.find(e=>enemyKey(e.victim)===key)
        if(!this.heroes[used]){
          const model=actorPool()
          this.heroes.push(model)
          this.scene.add(model.root,model.mark)
        }
        const {root:obj,ram,skull,mark,head}=this.heroes[used++]
        const isRam=queue[i]==='ram'
        ram.visible=isRam
        skull.root.visible=!isRam
        obj.visible=true
        obj.position.copy(enemyPosition(a,i,queue.length))
        obj.rotation.set(0,isRam?1.37:0,0)
        const advance=plan&&behind&&!hit?clamp((time-plan.advance)/295):0
        obj.scale.setScalar(behind?.86+.14*advance:1)
        if(advance)obj.position.lerp(enemyPosition({zone:'front',to:a.to},i,queue.length),smooth(advance))
        const charge=hit?.kind==='crash'?clamp((time-hit.at+270)/270):0
        if(charge){
          obj.position.z+=(wallZ-(isRam?2.25:.98)-obj.position.z)*smooth(charge)
          obj.position.x+=(laneX(a.to)-obj.position.x)*smooth(charge)
          if(!isRam)obj.position.y+=Math.max(1,brickH*s.lanes[a.to].bricks.length-1.12)*Math.sin(charge*Math.PI/2)
        }
        mark.visible=!!ghosts[i]
        if(mark.visible){
          mark.position.copy(obj.position).add(v(.55,2.53,.27))
          mark.quaternion.copy(this.camera.quaternion)
        }
        const elapsed=hit?time-hit.at:-1
        if(hit&&elapsed>=0){
          this.burst(obj.position.clone().add(v(0,1,0)),hit.at,isRam?0xe19f4a:0xfff6dc)
          const f=clamp(elapsed/224)
          obj.position.add(v(.22*f,Math.sin(f*Math.PI)*1.17,-f*1.26))
          obj.rotation.z=-f*1.83
          obj.scale.multiplyScalar(1-f*f)
          obj.visible=f<1
        }
        if(!isRam&&obj.visible){
          skull.root.scale.setScalar(1.065)
          skull.play(elapsed>=0?'Hit_A':charge||advance?'Running_A':'Idle_Combat',key*.13%1)
          skull.mixer.update(dt)
          // Tilt the head toward the board camera while keeping the feet on the lane.
          head.rotation.set(-1.19,.03,0)
          head.scale.setScalar(1.19)
        }
      }
    }
    for(let j=used;j<this.heroes.length;j++)this.heroes[j].root.visible=this.heroes[j].mark.visible=false
    if(src&&this.predicted.some(e=>e.type==='hit'&&e.cause==='rubble')){
      this.arrow.visible=true
      this.arrow.position.set(laneX(src.from),1.45,2.45)
    }
    if(from){
      const rubble=plan?.impacts.find(e=>e.kind==='rubble')
      if(rubble&&time>155&&time<rubble.at){
        const p=position(from).add(v(0,2,-1))
        for(let i=0;i<7;i++){
          const u=clamp((time-155-i*3)/119)
          this.rock(p.clone().lerp(this.contact(rubble.victim),u).add(v((i-3)*.19,Math.sin(u*Math.PI)*.72,0)),.2+(i%3)*.06,u*8,damageColor)
        }
      }
    }
    if(src&&aim){
      const targets=timeline(s,{type:'throw',...src,...aim},this.predicted).impacts
        .filter(e=>e.kind==='projectile').map(e=>this.contact(e.victim))
      const end=targets[0]??center(aim).add(v(0,1,0))
      for(let i=0;i<24;i++){
        const t=(i/24+this.idleTime*.35)%1
        this.dummy.position.copy(arc(position(src),end,t))
        this.dummy.scale.setScalar(i%2?1.22:.83)
        this.dummy.updateMatrix()
        this.dots.setMatrixAt(this.dots.count++,this.dummy.matrix)
      }
      // The same victims and ordering drive the follow-through and its preview.
      for(let i=1;i<targets.length;i++){
        const a=targets[i-1], b=targets[i]
        const n=Math.min(16,Math.ceil(a.distanceTo(b)/.38))
        for(let j=0;j<n;j++){
          this.dummy.position.copy(a).lerp(b,(j+this.idleTime*4%1)/n)
          this.dummy.scale.setScalar(.92)
          this.dummy.updateMatrix()
          this.dots.setMatrixAt(this.dots.count++,this.dummy.matrix)
        }
      }
      this.dots.instanceMatrix.needsUpdate=true
    }
    this.rocks.instanceMatrix.needsUpdate=true
    if(this.rocks.instanceColor)this.rocks.instanceColor.needsUpdate=true
    const survivor=s.lanes.findIndex(l=>l.bricks.length>0)
    const won=s.result==='won'&&survivor>=0
    this.knight.root.position.copy(won?v(laneX(survivor)-.22,floor+.135+s.lanes[survivor].bricks.length*brickH,wallZ-.1):v(pierX(1)-.04,lookout,wallZ+.44))
    this.knight.root.rotation.y=.42
    this.knight.root.scale.setScalar(.76)
    const startled=plan?.removals.some(r=>r.kind==='break'&&time>r.at-100&&time<r.at+245)
    this.knight.play(won?'Cheer':startled?'Jump_Idle':'Idle')
    this.knight.mixer.update(dt)
    this.flag.position.copy(won?this.knight.root.position.clone().add(v(.61,0,-.29)):v(pierX(2),lookout,wallZ))
    this.flag.rotation.y=-1.3+.1*Math.sin(this.idleTime*2.7)
    if(startled)this.knight.root.position.y+=Math.abs(Math.sin(time*.011))*.65
    const kick=plan?.impacts.find(e=>time>=e.at&&time-e.at<120)
    this.camera.setViewOffset(viewW,viewH,0,kick?Math.sin((time-kick.at)*.11)*.072:0,viewW,viewH)
    // Only the rig's idle pose changes between inputs. Reuse its shadow.
    this.renderer.shadowMap.needsUpdate=dt===0||!!plan
    this.renderer.render(this.scene,this.camera)
  }
}
