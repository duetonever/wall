import {roads,type Road} from '../core/types'
import {project,colors} from './boardScene'
import type {Battle,Enemy} from './battle'
import {end,type Block} from './wall'
import {icons} from './recipe'

// Use the same projection as aimAt, the HUD and the WebGL board. In particular
// the enemy centre must coincide with the targeting reticle at either DPR.
const width=1100,height=width*14.5/26
const laneX=(lane:number)=>width*(.5+(lane-1)*6.3/26)
const brick=(b:Block)=>'#'+colors[b].toString(16).padStart(6,'0')
const ink='#203937',cream='#fff1c5',gold='#ffcc51',roof='#c8442a'
export class CanvasBoard {
  private c:CanvasRenderingContext2D
  constructor(canvas:HTMLCanvasElement){
    canvas.width=width
    canvas.height=Math.round(height)
    this.c=canvas.getContext('2d')!
    canvas.setAttribute('aria-label','轻量沙盘 · 三路城堡与来敌')
  }
  private rect(x:number,y:number,w:number,h:number,fill:string,border=0){
    const c=this.c
    c.fillStyle=fill
    c.fillRect(x,y,w,h)
    if(border){c.lineWidth=border;c.strokeStyle=ink;c.strokeRect(x,y,w,h)}
  }
  private disc(x:number,y:number,r:number,fill:string,ratio=1){
    const c=this.c
    c.fillStyle=fill;c.beginPath();c.ellipse(x,y,r,r*ratio,0,0,2*Math.PI);c.fill()
  }
  private enemy(e:Enemy){
    const c=this.c,p=project(e)
    c.save()
    c.translate(p.x*width,p.y*height)
    const boss=e.kind==='king',ram=e.kind==='ram'
    const face=e.blink?'#ff957d':cream
    this.disc(0,31,boss?61:ram?40:24,'#71482766',.33)
    if(ram||boss){
      if(boss)c.scale(1.4,1.4)
      for(const x of [-29,16])this.rect(x,-6,13,35,ink)
      this.rect(-26,-27,52,47,e.summoner?'#624a92':boss?'#555571':roof,4)
      this.rect(-23,-19,46,7,gold)
      this.rect(-14,-3,28,33,face,4)
      this.rect(-10,10,20,16,ink)
      if(boss){
        const crown=e.summoner?'#8de9ff':gold
        for(const x of [-19,-5,9])this.rect(x,-39,10,17,crown,2)
        this.rect(-19,-28,38,6,crown)
      }
    }else{
      for(const x of [-12,4])this.rect(x,11,9,18,ink)
      this.rect(-13,-2,26,22,roof,3)
      this.disc(0,-10,23,ink)
      this.disc(0,-10,20,face)
      for(const x of [-8,8])this.disc(x,-8,5,ink)
      this.rect(-3,-2,6,6,ink)
      if(e.kind==='runner')this.rect(-22,-24,49,8,roof,2)
      if(e.kind==='guard'){
        this.rect(-21,-29,42,12,'#637992',3)
        this.disc(11,13,18,ink);this.disc(11,13,15,gold);this.disc(11,13,11,'#365c86')
      }
    }
    c.restore()
  }
  render(b:Battle,_dt:number,aim:Road|undefined){
    const c=this.c
    this.rect(0,0,width,height,'#54babc')
    for(let j=0;j<70;j++)this.rect(j*193%width,j*43%height,20+j%23,3,'#b1ebd9')
    this.rect(68,31,964,560,'#795841',5)
    this.rect(68,31,964,531,'#9bb66a')
    const source=b.cooldown?-1:b.source(true)
    for(const lane of roads){
      const x=laneX(lane)
      this.rect(x-110,53,220,338,lane===aim?'#ffe69d':'#ebbe78')
      for(let j=0;j<44;j++)this.rect(x-99+j*71%191,60+j*59%303,9,4,'#ba7b4a55')
      const line=b.wall[lane],w=214/line.length
      const highlighted=lane===source?end(line,true):-1
      this.rect(x-112,377,224,169,'#594a3d',3)
      for(const [col,pile] of line.entries()){
        const left=x-107+col*w
        for(const [row,k] of pile.entries()){
          const y=469-row*33
          this.rect(left,y,w-1,32,brick(k),2)
          this.rect(left+2,y+2,w-5,4,'#fff6dd80')
          if(k!=='stone'){
            c.fillStyle=k==='heavy'?cream:ink;c.font='bold 18px system-ui';c.textAlign='center'
            c.fillText(icons[k],left+w/2,y+22)
          }
        }
        if(col===highlighted){
          c.strokeStyle=gold;c.lineWidth=5;c.strokeRect(left,502-33*pile.length,w-1,33*pile.length)
        }
      }
    }
    for(let i=0;i<4;i++){
      const x=laneX(i-.5)
      this.rect(x-24,338,48,204,'#95a6ae',3)
      this.rect(x-29,323,58,32,'#e9ddbf',3)
      this.rect(x-34,312,68,13,roof,3)
      this.rect(x-21,300,42,13,roof)
      this.rect(x-7,381,14,36,ink)
    }
    for(const e of b.enemies.slice().sort((a,d)=>a.progress-d.progress))this.enemy(e)
    for(const f of b.flights){
      const u=(b.frame-f.start)/f.duration
      if(u<0||u>1)continue
      const p=project(f.target),{lane,stack,bricks}=f.load
      const x=laneX(lane)+(f.sling?0:214*((stack+.5)/b.wall[lane].length-.5))
      const r=f.combo?19:10
      c.save();c.translate(x+(p.x*width-x)*u,420+(p.y*height-420)*u-440*u*(1-u))
      c.rotate(8*u)
      if(f.combo)this.disc(0,0,r*1.65,'#ffed8299')
      this.rect(-r,-r,r*2,r*2,brick(bricks[0]),3)
      c.restore()
    }
  }
}
