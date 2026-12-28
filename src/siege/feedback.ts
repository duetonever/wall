import {end,size} from './wall'
import {blastRange} from './battle'
import {project,viewMetrics} from './board'
import type {Battle,Effect,Input} from './battle'

export type Cursor=Input & {x:number;y:number;fingerY?:number;snapped?:boolean}
const tau=Math.PI*2
const limited=matchMedia('(prefers-reduced-motion: reduce)')
const red='#fb5527',ink='#32272a',gold='#ffdf58',white='#fffde2',mint='#7af5e1'
export class Feedback {
  private ctx:CanvasRenderingContext2D
  private w=1
  private h=1
  private banner?:{text:string;until:number}
  constructor(private canvas:HTMLCanvasElement){this.ctx=canvas.getContext('2d')!}
  flashBanner(text:string,frame:number,duration=54){
    this.banner={text,until:frame+duration}
  }
  clearBanner(){
    this.banner=undefined
  }
  private circle(x:number,y:number,r:number,fill:string,width=0,k=1){
    const c=this.ctx
    c.beginPath()
    c.ellipse(x,y,r,r*k,0,0,tau)
    if(width){c.strokeStyle=fill;c.lineWidth=width;c.stroke()}
    else{c.fillStyle=fill;c.fill()}
  }
  private label(x:number,y:number,s:string,col=white,px=16){
    const c=this.ctx
    c.lineWidth=px*.21
    c.strokeStyle=ink
    c.fillStyle=col
    c.textAlign='center'
    c.font='900 '+px+'px "Microsoft YaHei",system-ui'
    c.strokeText(s,x,y)
    c.fillText(s,x,y)
  }
  private effect(f:Effect,age:number){
    if(age<0 || age>42)return
    const {w,h,ctx:c}=this
    const pos=project(f.at),x=pos.x*w,y=pos.y*h
    const a=Math.min(1,age/23)
    c.globalAlpha=1-a
    if(f.kind==='freeze'){
      this.circle(x,y,42*Math.sqrt(a),'#8de9ff66',4,.75)
      this.label(x,y-42-age,'冰冻','#a7edff',19)
    }else if(f.kind==='phase'){
      const r=135*Math.sqrt(a)
      this.circle(x,y,r,'#ff5f3045',0,.76)
      this.circle(x,y,r,gold,7,.76)
      c.globalAlpha=1-age/42
      this.label(x,y-68-age*.7,'铁冠破甲！',gold,26)
    }else if(f.kind==='block'){
      this.circle(x,y,24+age*1.4,'#8ce8ff',4)
      this.label(x,y-32-age,'盾挡',gold,19)
    }else if(f.kind==='blast'){
      const r=104*Math.sqrt(a)
      this.circle(x,y,r,'#ffad3178',0,.78)
      this.circle(x,y,r+4,red,6,.78)
      this.circle(x,y,r,white,6,.78)
      this.circle(x,y,r*.74,gold,13,.78)
    }else if(f.kind==='crash'||f.kind==='breach'){
      c.globalAlpha=1-age/42
      const wallY=project({lane:f.at.lane,offset:0,progress:1},.4).y*h
      const msg=f.kind==='crash'?(f.bricks&&f.bricks>1?`撞碎 −${f.bricks} 砖`:'撞墙 −1 砖'):'城门 −1！'
      this.circle(x,wallY,28+age*1.6,f.kind==='breach'?'#ff442299':'#ffcc5588',5,.6)
      this.label(x,wallY-10-age*1.05,msg,f.kind==='breach'?'#ff815c':gold,f.kind==='breach'?26:22)
    }else if(f.kind==='hit'){
      c.globalAlpha=1-age/40
      if(age<11){
        this.circle(x,y,9+age*2.2,f.fatal?gold:white,f.fatal?4.5:3)
      }
      const big=(f.damage??1)>1||f.fatal
      this.label(x+14+age*.4,y-age*1.45-16,(f.fatal?'✦ ':'')+'−'+f.damage,big?gold:white,big?24+6*(1-a):19+5*(1-a))
    }else if(f.kind==='stun'||f.kind==='push'){
      this.label(x,y-52-age*.65,f.kind==='stun'?'震晕':'击退',gold,17)
    }else if(f.from){
      const source=project(f.from)
      const color=f.kind==='jump'?'#59ffce':f.kind==='pull'?'#d89aff':f.kind==='chip'?white:gold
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
    const {w:viewW,h:viewH,portrait}=viewMetrics()
    const w=1100,h=w*viewH/viewW
    this.w=w;this.h=h
    const width=Math.min(1980,Math.ceil(canvas.clientWidth*devicePixelRatio))
    const height=Math.round(width*h/w)
    if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height}
    c.setTransform(canvas.width/w,0,0,canvas.height/h,0,0)
    c.clearRect(0,0,w,h)
    c.lineCap=c.lineJoin='round'
    const uiScale=portrait?1.18:1

    // Signature "拆东墙补西墙" visual arc: when drawing bricks from one lane to shoot another.
    if(cursor){
      const srcLane=b.source(false)
      if(srcLane!==cursor.aim&&size(b.wall[srcLane])>0&&b.enemies.some(e=>e.lane===cursor.aim)){
        const srcPt=project({lane:srcLane,offset:0,progress:1},.8)
        const dstPt=project({lane:cursor.aim,offset:0,progress:Math.min(.88,Math.max(.18,cursor.depth??.55))},.6)
        const sx=srcPt.x*w,sy=srcPt.y*h,dx=dstPt.x*w,dy=dstPt.y*h
        const mx=(sx+dx)/2,my=Math.min(sy,dy)-56
        c.save()
        c.setLineDash([12,9])
        c.lineDashOffset=limited.matches?0:-b.frame*.9
        c.beginPath();c.moveTo(sx,sy);c.quadraticCurveTo(mx,my,dx,dy)
        c.strokeStyle='#1d393599';c.lineWidth=7;c.stroke()
        c.strokeStyle=b.locked!==undefined?gold:mint;c.lineWidth=3.5;c.stroke()
        c.restore()
      }
    }

    for(const e of b.enemies){
      if(e.summoner){
        const p=project(e)
        this.circle(p.x*w,p.y*h,62*uiScale,'#aa72ea',5,.75)
        if(e.stun)this.label(p.x*w,p.y*h-46,'受控中','#a7edff',19*uiScale)
      }
      if(e.kind==='king')continue
      const pt=project(e,e.kind==='ram'?2.35:e.kind==='guard'?2.48:2.15)
      const x=pt.x*w,y=Math.max(22,pt.y*h)
      const hp=e.kind==='ram'?4:e.kind==='guard'?2:1
      if(hp>1){
        const pip=13*uiScale
        const left=x-pip*hp/2
        c.fillStyle='#3f2720'
        c.beginPath();c.roundRect(left-3,y-8,hp*pip+6,12*uiScale,4);c.fill()
        c.fillStyle=e.stun?'#70ffea':'#ff6743'
        for(let i=0;i<e.hp;i++)c.fillRect(left+1+i*pip,y-6,pip-2,8*uiScale)
      }
      if(e.shield)this.label(x,y-14,'盾','#8ce8ff',19*uiScale)
      if(e.kind==='ram'&&e.progress>.62&&!e.stun){
        const pos=project(e)
        const urgent=e.progress>.75
        this.circle(pos.x*w,pos.y*h,(limited.matches?50:50+Math.sin(b.frame/5)*5)*uiScale,urgent?'#ff391acc':'#ffae3399',urgent?6:4)
        this.label(x,y-12,urgent?`撞墙预警 ${e.hp}/4`:`攻城锤 ${e.hp}/4`,urgent?red:gold,18*uiScale)
        continue
      }
      if(e.stun)this.label(x,y-13,'✦',gold,19*uiScale)
      else if(e.progress>.78)this.label(x,y-11,'!',red,25*uiScale)
    }
    for(let i=b.effects.length-1;i>=0;i--){
      const f=b.effects[i],age=visualFrame-f.frame
      if(age>65)break
      this.effect(f,age)
    }
    if(this.banner&&visualFrame<=this.banner.until){
      const left=(this.banner.until-visualFrame)/54
      c.globalAlpha=Math.min(1,left*2.6)
      this.label(w/2,h*.22-(1-left)*18,this.banner.text,gold,30*uiScale)
      c.globalAlpha=1
    }
    if(cursor){
      const target=b.target(cursor.aim,cursor.depth,cursor.offset)
      const x=cursor.x*w,y=cursor.y*h
      if(cursor.fingerY!==undefined){
        const fy=cursor.fingerY*h
        c.save()
        c.setLineDash([7,6])
        c.beginPath();c.moveTo(x,y+12);c.lineTo(x,fy)
        c.strokeStyle='#192f31aa';c.lineWidth=5;c.stroke()
        c.strokeStyle='#fffbe6dd';c.lineWidth=2.5;c.stroke()
        c.restore()
        this.circle(x,fy,15,'#fffbe638')
        this.circle(x,fy,15,'#fffbe6cc',2.5)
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
          this.circle(center.x*w,ty,108*(26/viewW),'#ffdc67',4,ry/(108*(26/viewW)))
          c.restore()
        }
        const radius=(target.kind==='king'?60:target.kind==='ram'?48:34)*uiScale
        c.save()
        c.translate(tx,ty)
        c.rotate(limited.matches?0:b.seconds*1.4)
        for(let i=0;i<4;i++){
          c.rotate(Math.PI/2)
          c.beginPath();c.arc(0,0,radius,-.48,.48)
          c.strokeStyle='#762e1e';c.lineWidth=6;c.stroke()
          c.strokeStyle=cursor.snapped?gold:white;c.lineWidth=3.8;c.stroke()
        }
        c.restore()
      }else{
        this.label(x,y-24,'空路停火','#d3e3e1',15*uiScale)
      }
      const active=!!target
      const r=12*uiScale
      this.circle(x,y,r,ink,4);this.circle(x,y,r,active?white:'#b7c6c4',2.2)
      this.circle(x,y,4.5*uiScale,active?red:'#8c9fa0')
      c.beginPath()
      for(const k of [-1,1]){
        c.moveTo(x+9*uiScale*k,y);c.lineTo(x+21*uiScale*k,y)
        c.moveTo(x,y+9*uiScale*k);c.lineTo(x,y+21*uiScale*k)
      }
      c.lineWidth=4;c.strokeStyle=ink;c.stroke()
      c.lineWidth=2.2;c.strokeStyle=active?white:'#b7c6c4';c.stroke()
    }
  }
}
