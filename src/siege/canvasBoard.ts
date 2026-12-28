import {roads,type Road} from '../core/types'
import {project,colors,viewMetrics} from './boardScene'
import type {Battle,Enemy} from './battle'
import {end,type Block} from './wall'
import {icons} from './recipe'

// Use the same projection as aimAt, the HUD and the WebGL board. In particular
// the enemy centre must coincide with the targeting reticle at either DPR.
const width=1100
const brick=(b:Block)=>'#'+colors[b].toString(16).padStart(6,'0')
const ink='#203937',cream='#fff1c5',gold='#ffcc51',roof='#c8442a'
export class CanvasBoard {
  private c:CanvasRenderingContext2D
  private h=Math.round(width*14.5/26)
  constructor(private canvas:HTMLCanvasElement){
    canvas.width=width
    canvas.height=this.h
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
  private enemy(e:Enemy,height:number,zoom:number){
    const c=this.c,p=project(e)
    c.save()
    c.translate(p.x*width,p.y*height)
    c.scale(zoom*(e.blink?1.14:1),zoom*(e.blink?.88:1))
    const boss=e.kind==='king',ram=e.kind==='ram'
    const face=e.blink?'#ffffff':cream
    this.disc(0,31,boss?61:ram?40:25,'#71482766',.33)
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
      this.disc(0,-10,24,ink)
      this.disc(0,-10,21,face)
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
    const {w:viewW,h:viewH,portrait}=viewMetrics()
    const height=Math.round(width*viewH/viewW)
    if(this.h!==height){
      this.h=height
      this.canvas.height=height
    }
    const c=this.c
    const scale=26/viewW
    const laneX=(lane:number)=>width*(.5+(lane-1)*6.3/viewW)
    const roadTop=Math.max(18,project({lane:1,offset:0,progress:0},0).y*height-34)
    const wallTop=project({lane:1,offset:0,progress:1},0).y*height+14
    const wallH=Math.min(height-wallTop-28,175*scale)
    const roadW=220*scale
    const halfRoad=roadW/2
    const islandL=Math.max(12,laneX(0)-halfRoad-52*scale)
    const islandR=Math.min(width-12,laneX(2)+halfRoad+52*scale)
    this.rect(0,0,width,height,'#54babc')
    for(let j=0;j<70;j++)this.rect(j*193%width,j*43%height,20+j%23,3,'#b1ebd9')
    this.rect(islandL,Math.max(10,roadTop-22),islandR-islandL,Math.min(height-20,wallTop+wallH-roadTop+34),'#795841',5)
    this.rect(islandL,Math.max(10,roadTop-22),islandR-islandL,Math.min(height-34,wallTop+wallH-roadTop+10),'#9bb66a')
    const source=b.cooldown?-1:b.source(true)
    const feedLane=b.source(false)
    for(const lane of roads){
      const x=laneX(lane)
      this.rect(x-halfRoad,roadTop,roadW,wallTop-roadTop+10,lane===aim?'#ffe69d':'#ebbe78')
      for(let j=0;j<36;j++)this.rect(x-halfRoad+10+j*71%(Math.max(20,roadW-20)),roadTop+8+j*59%(Math.max(20,wallTop-roadTop-16)),9,4,'#ba7b4a55')
      const line=b.wall[lane],w=(roadW-8)/line.length
      const highlighted=lane===source?end(line,true):-1
      const feedCol=lane===feedLane?end(line,false):-1
      const brickPx=Math.max(24,Math.min(36,(wallH-18)/4))
      this.rect(x-halfRoad-2,wallTop,roadW+4,wallH,'#594a3d',3)
      if(b.locked===lane){
        c.strokeStyle='#ffd44f';c.lineWidth=6
        c.strokeRect(x-halfRoad-5,wallTop-3,roadW+10,wallH+6)
      }
      for(const [col,pile] of line.entries()){
        const left=x-halfRoad+4+col*w
        for(const [row,k] of pile.entries()){
          const y=wallTop+wallH-14-(row+1)*brickPx
          this.rect(left,y,w-1,brickPx-1,brick(k),2)
          this.rect(left+2,y+2,w-5,4,'#fff6dd80')
          if(k!=='stone'){
            c.fillStyle=k==='heavy'?cream:ink;c.font=`bold ${Math.round(16*Math.min(1.2,scale))}px system-ui`;c.textAlign='center'
            c.fillText(icons[k],left+w/2,y+brickPx*.7)
          }
        }
        if(col===highlighted){
          c.strokeStyle=gold;c.lineWidth=5;c.strokeRect(left,wallTop+wallH-14-brickPx*pile.length,w-1,brickPx*pile.length)
        }
        if(col===feedCol&&pile.length){
          c.strokeStyle='#7af5e1';c.lineWidth=4;c.strokeRect(left,wallTop+wallH-14-brickPx*pile.length,w-1,brickPx)
        }
      }
    }
    const pierW=44*scale
    for(let i=0;i<4;i++){
      const x=laneX(i-.5)
      this.rect(x-pierW/2,wallTop-34,pierW,wallH+40,'#95a6ae',3)
      this.rect(x-pierW*.62,wallTop-48,pierW*1.24,30,'#e9ddbf',3)
      this.rect(x-pierW*.72,wallTop-58,pierW*1.44,12,roof,3)
      this.rect(x-pierW*.45,wallTop-69,pierW*.9,12,roof)
      this.rect(x-6,wallTop+10,12,32,ink)
    }
    const unitZoom=portrait?1.18:1.05
    for(const e of b.enemies.slice().sort((a,d)=>a.progress-d.progress))this.enemy(e,height,unitZoom)
    for(const f of b.flights){
      const u=(b.frame-f.start)/f.duration
      if(u<0||u>1)continue
      const p=project(f.target),{lane,stack,bricks}=f.load
      const x=laneX(lane)+(f.sling?0:(roadW-8)*((stack+.5)/b.wall[lane].length-.5))
      const r=(f.combo?20:11)*Math.min(1.2,scale)
      const sy=wallTop+40
      c.save();c.translate(x+(p.x*width-x)*u,sy+(p.y*height-sy)*u-440*u*(1-u))
      c.rotate(8*u)
      if(f.combo)this.disc(0,0,r*1.65,'#ffed8299')
      this.rect(-r,-r,r*2,r*2,brick(bricks[0]),3)
      c.restore()
    }
  }
}
