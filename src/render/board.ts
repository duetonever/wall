import {Application, Graphics, Sprite, Texture} from 'pixi.js'
import {roads, type Aim, type Source, type State, type Road, type GameEvent, type Action} from '../core/types'
import {legal} from '../core/combat'
import {field,pieces,boardLayout} from './shapes'
import {same,zones,aimZones} from './input'

type Point = {x:number;y:number}
const wide = boardLayout(1120,530,240,47)
const compact = boardLayout(660,630,146,56)
async function texture(src:string) {
  const img = new Image()
  img.src=src
  await img.decode()
  return Texture.from(img)
}

export class Board {
  app = new Application()
  small = matchMedia('(max-width:680px)').matches
  get layout(){return this.small?compact:wide}
  get w(){ return this.layout.w }
  get h(){ return this.layout.h }
  get bw(){ return this.layout.bw }
  get bh(){ return this.layout.bh }
  get canvas(){return this.app.canvas as HTMLCanvasElement}
  textures: Record<string,Texture>={}
  speed=1
  async init(){
    await this.app.init({width:this.w,height:this.h,resolution:2,autoStart:false,preference:'canvas',antialias:true})
    const all={...pieces,wide:field(wide),small:field(compact)}
    await Promise.all(Object.entries(all).map(async ([key,url])=>{this.textures[key]=await texture(url)}))
    this.canvas.setAttribute('aria-label','左中右三路战场，选择下方城砖后瞄准中间前排或上方后排')
    document.querySelector('#scene')!.append(this.canvas)
  }
  floor(_l:Road){return this.layout.floor}
  brick({from,idx}:Source){return {x:this.layout.lane(from),y:this.floor(from)-this.bh*(idx+.5)}}
  target(a:Aim){return {x:this.layout.lane(a.to),y:this.layout.rank(a.zone==='front')}}
  point(e:PointerEvent) {
    const r=this.canvas.getBoundingClientRect()
    return {x:(e.clientX-r.left)*this.w/r.width,y:(e.clientY-r.top)*this.h/r.height}
  }
  pick(s:State,p:Point):Source|undefined {
    for(const from of roads){
      if(Math.abs(p.x-this.layout.lane(from))>this.bw/2+5) continue
      const idx=Math.floor((this.floor(from)-p.y)/this.bh)
      if(s.lanes[from].bricks[idx]) return {from,idx}
    }
  }
  aimAt(p:Point){
    const {pitch,depth}=this.layout
    return zones.find(a=>{
      const {x,y}=this.target(a)
      return p.x>=x-pitch/2 && p.x<x+pitch/2 && p.y>=y-depth/2 && p.y<y+depth/2
    })
  }
  private sprite(name:string,x:number,y:number,w:number,h:number,alpha=1){
    const sp=this.app.stage.addChild(new Sprite(this.textures[name]))
    sp.anchor.set(.5)
    sp.position.set(x,y)
    sp.width=w
    sp.height=h
    sp.alpha=alpha
    return sp
  }
  private pen(){return this.app.stage.addChild(new Graphics())}
  private arc(start:Point,end:Point,t:number){
    const bow=4*t*(1-t)
    const sameLane=start.x===end.x
    return {
      x:start.x+(end.x-start.x)*t+(sameLane?bow*this.bw*.26:0),
      y:start.y+(end.y-start.y)*t-bow*(sameLane?14:Math.min(70,end.y*.65))
    }
  }
  private trail(start:Point,end:Point,color:number) {
    const g=this.pen()
    const count=Math.ceil(Math.hypot(start.x-end.x,start.y-end.y)/16)
    for(let i=1;i<count;i++){
      const {x,y}=this.arc(start,end,i/count)
      g.circle(x,y,3.6).fill(color).stroke({color:0x243434,width:1.5})
    }
    const {x,y}=end
    g.circle(x,y,20).stroke({width:5,color:0x273435}).circle(x,y,20).stroke({width:3,color})
    for (const d of [1,-1]) g.moveTo(x+13*d,y).lineTo(x+27*d,y).moveTo(x,y+13*d).lineTo(x,y+27*d).stroke({color,width:4})
  }
  plan(s:State,selected?:Source,hover?:Source,moved:Source[]=[]){
    this.draw(s,undefined,undefined,[],false,undefined,{selected,hover,moved})
  }
  draw(s:State,source?:Source,aim?:Aim,events:GameEvent[]=[],held=false,flight?:{action:Action;t:number},planning?:{selected?:Source;hover?:Source;moved:Source[]}){
    if(this.small!==matchMedia('(max-width:680px)').matches){
      this.small=!this.small
      this.app.renderer.resize(this.w,this.h)
    }
    const {w,h,bw,bh,pitch,depth,crest,lane:laneCenter}=this.layout
    for (const child of this.app.stage.removeChildren()) child.destroy()
    this.sprite(this.small?'small':'wide',w/2,h/2,w,h)
    const flagSize=this.small?40:56
    for(const side of [-1,1]){
      const x=w/2 + side*(pitch*1.5+flagSize*.37)
      const flag=this.sprite('flag',x,crest-14-flagSize/2,flagSize,flagSize)
      flag.scale.x*=side
    }
    const t=flight?.t ?? 0
    const moving=flight?.action.type==='throw'?flight.action:undefined
    const frontHit=events.find(e=>e.type==='hit' && e.cause==='rubble')
    const stage=this.pen()
    if(source) for (const a of zones) {
      if(!legal(s,source,a)) continue
      const focused=a.zone===aim?.zone && a.to===aim.to
      const {x,y}=this.target(a)
      stage.roundRect(x-pitch/2+6,y-depth/2+6,pitch-12,depth-12,16)
        .fill({color:0xfffb9e,alpha:focused?.52:.2}).stroke({color:focused?0xb34525:0x527348,width:focused?5:3})
    }
    for(const from of roads){
      const lane=s.lanes[from]
      if(!lane.bricks.length){
        const x=laneCenter(from),y=this.floor(from)-2*bh
        stage.circle(x,y,22).fill(0x9d402e).stroke({color:0xf6c27d,width:3})
        stage.moveTo(x-9,y-9).lineTo(x+9,y+9).moveTo(x+9,y-9).lineTo(x-9,y+9).stroke({color:0xffebbc,width:4})
      }
      const fall=events.filter(e=>(e.type==='break'||e.type==='pull') && e.cause==='player' && e.lane===from)
      lane.bricks.forEach((kind,idx)=>{
        const slot={from,idx}
        const active=same(source,slot)
        const broken=events.some(e=>e.type==='break' && e.lane===from && e.idx===idx && e.cause==='player')
        let {x,y}=this.brick(slot)
        if(moving && t>.14){
          if(same(moving,slot) || (broken && t>.38)) return
          if(from===moving.from && idx>moving.idx && !broken) y+=bh*fall.length*Math.min(1,Math.max(0,(t-.3)*3)**2)
        }
        if(active)y+=held?4:1
        if(broken && flight) x+=Math.sin(t*100)*3
        this.sprite(kind,x,y,bw,bh+1)
        if(planning){
          const {selected,hover}=planning
          const chosen=same(selected,slot)||planning.moved.some(p=>same(p,slot))
          const swappable=selected && kind!==s.lanes[selected.from].bricks[selected.idx]
          const hot=same(hover,slot) && (!selected || swappable)
          if(chosen || swappable || hot){
            const frame=this.pen().roundRect(x-bw/2+3,y-bh/2+3,bw-6,bh-6,7)
            frame.stroke({color:chosen?0xffd14a:hot?0xfff5c7:0x50eacc,width:chosen||hot?5:3})
          }
        }
        if(active) this.pen().roundRect(x-bw/2,y-bh/2,bw,bh,6).stroke({color:0x243833,width:6}).stroke({color:0xffcf52,width:4})
        if(broken) this.pen().moveTo(x-17,y-bh/2).lineTo(x-4,y+2).lineTo(x+2,y-6).lineTo(x+18,y+bh/2)
          .moveTo(x-4,y+2).lineTo(x-7,y+bh/2).stroke({color:0x62222a,width:5})
      })
      if(s.result==='won' && lane.bricks.length && s.lanes.findIndex(l=>l.bricks.length)===from)
        this.sprite('flag',laneCenter(from)+18,this.floor(from)-bh*lane.bricks.length-27,58,58)
      for(const zone of aimZones){
        const list=lane[zone]
        const {x,y}=this.target({to:from,zone})
        const kills=events.filter(e=>e.type==='hit' && e.lane===from && e.zone===zone)
        const size=Math.min(this.small?92:94,(pitch-12)/Math.max(1,list.length)/1.06)*(zone==='back'?.84:1)
        list.forEach((kind,i)=>{
          const cx=x+(i-(list.length-1)/2)*size*1.06
          const hit=kills[i]
          const impact=hit?.type==='hit' && hit.cause==='rubble'?.42:.68+.07*i
          const crash=events.some(e=>e.type==='crash' && e.lane===from)
          const charge=flight && crash && zone==='front' && !hit?Math.max(0,(t-.68)/.32):0
          const cy=y+charge*(crest-12-y)
          if(flight && hit && t>impact){
            const f=(t-impact)/(1-impact)
            const dust=this.pen()
            for(let j=0;j<9;j++) {
              const angle=j*2.4
              dust.circle(cx+Math.cos(angle)*f*size,cy+Math.sin(angle)*f*size-20*f,7-5*f).fill(j%2?0xffefc2:0x8f5831)
            }
            return
          }
          stage.ellipse(cx,cy+size*.45,size*.48,size*.09).fill({color:0x664020,alpha:.23})
          this.sprite(kind,cx,cy,size*(kind==='ram'?1.36:1),size,zone==='back'?.8:1)
          if(hit && !flight){
            const gx=cx+size*.31,gy=cy-size*.37
            this.pen().circle(gx,gy,14).fill(0xb93727).stroke({color:0x672d24,width:2})
              .moveTo(gx-5,gy-5).lineTo(gx+5,gy+5).moveTo(gx-5,gy+5).lineTo(gx+5,gy-5).stroke({width:4,color:0xfff5cf})
          }
        })
      }
    }
    const src=source??moving
    if(src){
      const p=this.brick(src)
      if(frontHit && (!flight||t<.46)){
        const x=p.x,y=crest-12
        this.pen().poly([x-7,y,x-7,y-23,x-18,y-23,x,y-44,x+18,y-23,x+7,y-23,x+7,y]).fill(0xffc242).stroke({color:0x81441c,width:3})
      }
      if(aim && legal(s,src,aim)) this.trail(p,this.target(aim),0xfff7d7)
      if(moving && t>.14 && t<.7){
        const {x,y}=this.arc(p,this.target(moving),(t-.14)/.56)
        this.sprite(s.lanes[src.from].bricks[src.idx],x,y,bw*.48,bh*.7).rotation=t*10
      }
    }
    this.app.render()
  }
  async play(s:State,action:Action,events:GameEvent[]){
    this.speed=1
    if(matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let elapsed=0,last=performance.now()
    const duration=action.type==='throw'?460:300
    while(elapsed<duration){
      const now=await new Promise<number>(r=>requestAnimationFrame(r))
      elapsed+=Math.max(0,now-last)*this.speed
      last=now
      this.draw(s,undefined,undefined,events,false,{action,t:elapsed/duration})
    }
  }
}
