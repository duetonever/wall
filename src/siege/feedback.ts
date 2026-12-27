import {end} from './wall'
import {blastRange} from './battle'
import {project} from './board'
import type {Battle,Effect,Input} from './battle'

export type Cursor=Input & {x:number;y:number;fingerY?:number}
const tau=Math.PI*2
const limited=matchMedia('(prefers-reduced-motion: reduce)')
const red='#fb5527',ink='#32272a',gold='#ffdf58',white='#fffde2'
export class Feedback {
  private ctx:CanvasRenderingContext2D
  private w=1
  private h=1
  constructor(private canvas:HTMLCanvasElement){this.ctx=canvas.getContext('2d')!}
  private circle(x:number,y:number,r:number,fill:string,width=0,k=1){
    const c=this.ctx
    c.beginPath()
    c.ellipse(x,y,r,r*k,0,0,tau)
    if(width){c.strokeStyle=fill;c.lineWidth=width;c.stroke()}
    else{c.fillStyle=fill;c.fill()}
  }
  private label(x:number,y:number,s:string,col=white,px=16){
    const c=this.ctx
    c.lineWidth=px*.19
    c.strokeStyle=ink
    c.fillStyle=col
    c.textAlign='center'
    c.font='900 '+px+'px "Microsoft YaHei",system-ui'
    c.strokeText(s,x,y)
    c.fillText(s,x,y)
  }
  private effect(f:Effect,age:number){
    if(age<0 || age>40)return
    const {w,h,ctx:c}=this
    const pos=project(f.at),x=pos.x*w,y=pos.y*h
    const a=Math.min(1,age/23)
    c.globalAlpha=1-a
    if(f.kind==='freeze'){
      this.label(x,y-40-age,'冰冻','#a7edff',18)
    }else if(f.kind==='block'){
      this.label(x,y-30-age,'格挡',gold,18)
    }else if(f.kind==='blast'){
      const r=95*Math.sqrt(a)
      this.circle(x,y,r,'#ffad3170',0,.78)
      this.circle(x,y,r+3,red,5,.78)
      this.circle(x,y,r,white,6,.78)
      this.circle(x,y,r*.74,gold,12,.78)
    }else if(f.kind==='crash'||f.kind==='breach'){
      c.globalAlpha=1-age/40
      this.label(x,h*.64-age*.95,f.kind==='crash'?'撞墙！':'城门 −1',f.kind==='breach'?'#ff815c':gold,21)
    }else if(f.kind==='hit'){
      c.globalAlpha=1-age/40
      if(age<10)this.circle(x,y,7+age*1.8,white,3)
      this.label(x+12+age*.38,y-age*1.35-15,'−'+f.damage,(f.damage??1)>1?gold:white,18+6*(1-a))
    }else if(f.kind==='stun'||f.kind==='push'){
      this.label(x,y-51-age*.65,f.kind==='stun'?'震晕':'击退',gold,15)
    }else if(f.from){
      const source=project(f.from)
      const color=f.kind==='jump'?'#59ffce':f.kind==='chip'?white:gold
      const u=Math.min(1,age/6)
      const x0=source.x*w,y0=source.y*h
      const cx=(x+x0)/2,cy=(y+y0)/2-(f.kind==='jump'?87:18)
      const tx=x0*(1-u)**2+2*cx*u*(1-u)+x*u*u
      const ty=y0*(1-u)**2+2*cy*u*(1-u)+y*u*u
      c.beginPath();c.moveTo(x0,y0);c.quadraticCurveTo(x0+(cx-x0)*u,y0+(cy-y0)*u,tx,ty)
      c.strokeStyle='#62332690';c.lineWidth=7;c.stroke()
      c.strokeStyle=color;c.lineWidth=4;c.stroke()
      this.circle(tx,ty,6,color)
    }
    c.globalAlpha=1
  }
  draw(b:Battle,cursor?:Cursor,visualFrame=b.frame){
    const {canvas,ctx:c}=this
    const w=1100,h=w*14.5/26
    this.w=w;this.h=h
    const width=Math.min(1980,Math.ceil(canvas.clientWidth*devicePixelRatio))
    if(canvas.width!==width){canvas.width=width;canvas.height=Math.round(width*h/w)}
    c.setTransform(canvas.width/w,0,0,canvas.height/h,0,0)
    c.clearRect(0,0,w,h)
    c.lineCap=c.lineJoin='round'
    for(const e of b.enemies){
      if(e.summoner){
        const p=project(e)
        this.circle(p.x*w,p.y*h,58,'#aa72ea',5,.75)
        if(e.stun)this.label(p.x*w,p.y*h-42,'召唤中断','#a7edff',17)
      }
      if(e.kind==='king')continue
      const pt=project(e,e.kind==='ram'?2.28:e.kind==='guard'?2.43:2.09)
      const x=pt.x*w,y=Math.max(18,pt.y*h)
      const hp=e.kind==='ram'?4:e.kind==='guard'?2:1
      if(hp>1){
        const left=x-6*hp
        c.fillStyle='#3f2720'
        c.beginPath();c.roundRect(left-2,y-7,hp*12+4,10,4);c.fill()
        c.fillStyle=e.stun?'#70ffea':'#ff6743'
        for(let i=0;i<e.hp;i++)c.fillRect(left+1+i*12,y-5,10,6)
      }
      if(e.shield)this.label(x,y-12,'盾','#8ce8ff',18)
      if(e.kind==='ram'&&e.progress>.75&&!e.stun){
        const pos=project(e)
        this.circle(pos.x*w,pos.y*h,limited.matches?49:49+Math.sin(b.frame/5)*4,'#ff391a99',6)
        this.label(x,y-9,'即将撞墙',red,18)
        continue
      }
      if(e.stun)this.label(x,y-11,'✦',gold,18)
      else if(e.progress>.8)this.label(x,y-9,'!',red,23)
    }
    for(let i=b.effects.length-1;i>=0;i--){
      const f=b.effects[i],age=visualFrame-f.frame
      if(age>65)break
      this.effect(f,age)
    }
    if(cursor){
      const target=b.target(cursor.aim,cursor.depth,cursor.offset)
      const x=cursor.x*w,y=cursor.y*h
      if(cursor.fingerY!==undefined){
        c.beginPath();c.moveTo(x,y);c.lineTo(x,cursor.fingerY*h)
        c.strokeStyle='#fffbe6ba';c.lineWidth=3;c.stroke()
      }
      if(target){
        const p=project(target)
        const tx=p.x*w,ty=p.y*h
        const line=b.wall[b.source(true)]
        if(!b.cooldown&&line[end(line,true)]?.[0]==='bomb'){
          const center=project({...target,offset:0})
          const ry=(project({...target,progress:target.progress+blastRange}).y-center.y)*h
          c.save()
          c.setLineDash([10,7])
          this.circle(center.x*w,ty,108,'#ffdc67',4,ry/108)
          c.restore()
        }
        const radius=target.kind==='king'?58:target.kind==='ram'?46:31
        c.save()
        c.translate(tx,ty)
        c.rotate(limited.matches?0:b.seconds*1.3)
        for(let i=0;i<4;i++){
          c.rotate(Math.PI/2)
          c.beginPath();c.arc(0,0,radius,-.48,.48)
          c.strokeStyle='#762e1e';c.lineWidth=6;c.stroke()
          c.strokeStyle=white;c.lineWidth=3.5;c.stroke()
        }
        c.restore()
      }
      this.circle(x,y,11,ink,4);this.circle(x,y,11,white,2)
      this.circle(x,y,4,red)
      c.beginPath()
      for(const k of [-1,1]){
        c.moveTo(x+8*k,y);c.lineTo(x+19*k,y)
        c.moveTo(x,y+8*k);c.lineTo(x,y+19*k)
      }
      c.lineWidth=4;c.strokeStyle=ink;c.stroke()
      c.lineWidth=2;c.strokeStyle=white;c.stroke()
    }
  }
}
