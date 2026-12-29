import type {Campaign} from './campaign'
import {hz,type Battle} from './battle'
import {count} from './wall'

interface StageScore {
  grade:string
  points:number
  remaining:number
  efficiency:number
  defense:number
  speed:number
  volley:number
  structural?:{mastery:number;defense:number;efficiency:number;tactical:number}
}

export function score(b:Battle):StageScore{
  const remaining=count(b.wall)
  const capacity=b.wall.flat().length*4
  if(b.structuralMode){
    const mastery=Math.min(35,b.tacticalStats.crushed*5+b.tacticalStats.weaponKills*2+b.tacticalStats.collapses*4)
    const defense=b.gate*5
    const efficiency=Math.min(20,Math.floor((remaining+b.reserve)/Math.max(1,capacity)*28))
    const tactical=(b.tacticalStats.intruders===0?12:Math.max(0,12-b.tacticalStats.intruders*4))+
      Math.min(8,b.tacticalStats.repairs*4+(b.tacticalStats.collapses>0?4:0))
    const points=mastery+defense+efficiency+tactical
    const grade=points>=85?'S':points>=65?'A':'B'
    return {grade,points,remaining,efficiency,defense,speed:0,volley:0,structural:{mastery,defense,efficiency,tactical}}
  }
  const efficiency=Math.min(20,Math.floor(100*remaining/capacity))
  const defense=b.gate*4
  const speed=Math.max(0,20-Math.ceil(Math.max(0,b.seconds-26)*2))
  const volley=Math.min(40,b.bestCombo*8)
  const points=efficiency+defense+speed+volley
  const grade=points>=85?'S':points>=65?'A':'B'
  return {grade,points,remaining,efficiency,defense,speed,volley}
}

// Explicit allowlist. No device IDs, timestamps, URLs or storage contents.
export const topics={aim:'视角与撬砖',source:'小地图与敌情',combo:'楔石倒塌与重武',workshop:'工坊调配',boss:'首领机制',clear:'都清楚'}
const seconds=(ticks:number)=>ticks<0?null:+(ticks/hz).toFixed(2)
export function summary(run:Campaign,topic?:string){
  const b=run.battle
  return {
    version:1,mode:run.daily?'daily':'campaign',day:run.daily?run.seed:undefined,stage:run.daily?1:run.stage+1,result:b.result,rewards:run.rewards,edits:run.edits,
    helpWanted:topic&&Object.hasOwn(topics,topic)?topic:undefined,
    rounds:run.history.concat(b.round).map(s=>({
      throws:s.throws,combos:s.combos,kills:s.kills,breaches:s.breaches,
      controls:s.controls&&{firstThrow:seconds(s.controls.firstThrow),firstCombo:seconds(s.controls.firstCombo),
        firing:seconds(s.controls.firing),empty:seconds(s.controls.empty),
        emptyCombo:s.controls.emptyCombo,coolingCombo:s.controls.coolingCombo}
    })),
    lastRound:{seconds:+b.seconds.toFixed(2),gate:b.gate,remaining:count(b.wall),
      crashed:b.crashed,laneStats:b.laneStats.map(l=>({...l})),
      summons:run.daily?{called:b.called,prevented:b.prevented}:undefined,
      combos:b.volleys,best:b.bestCombo,lossLane:b.result==='lost'?b.breachLane:undefined},
    rating:run.cleared?score(b):undefined
  }
}

function download(url:string,filename:string){
  const link=document.createElement('a')
  link.href=url
  link.download=filename
  link.click()
}
export function exportSummary(run:Campaign,topic?:string){
  const blob=new Blob([JSON.stringify(summary(run,topic),null,2)],{type:'application/json'})
  const url=URL.createObjectURL(blob)
  download(url,'wall-playtest.json')
  setTimeout(()=>URL.revokeObjectURL(url),10000)
}

export function exportCard(run:Campaign){
  const canvas=document.createElement('canvas')
  canvas.width=1080
  canvas.height=640
  const c=canvas.getContext('2d')!
  const b=run.battle,r=score(b)
  c.fillStyle='#183c39';c.fillRect(0,0,1080,640)
  c.strokeStyle='#f2d593';c.lineWidth=4;c.strokeRect(25,25,1030,590)
  const write=(s:string,x:number,y:number,px:number,color='#fff4df')=>{
    c.fillStyle=color;c.font='bold '+px+'px system-ui';c.fillText(s,x,y)
  }
  write('拆东墙 · 砖雨围城',80,118,49)
  write(run.daily?'每日挑战   /   霜冠王':'四战全胜   /   重甲潮',80,182,33,'#a7efe0')
  write(r.grade,78,456,254,'#ffc74b')
  write(r.points+' 分',105,535,42)
  const items=['单炮最高    '+b.bestCombo+' 击破','城门耐久    '+b.gate+' / 5',
    '最终余砖    '+r.remaining+' 块','末战用时    '+b.seconds.toFixed(1)+' 秒']
  items.forEach((s,i)=>write(s,433,248+78*i,42))
  for(let i=0;i<16;i++){
    c.fillStyle=['#e45535','#a7efe0','#ffc74b','#efe2c7'][i%4]
    c.fillRect(435+i*34,525,30,19)
  }
  download(canvas.toDataURL('image/png'),'wall-'+r.grade+'.png')
}
