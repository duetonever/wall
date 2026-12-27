// Run with: node node_modules/vite-node/vite-node.mjs scripts/siege-balance.ts
// Deterministic input simulations. None of these figures measure human win rates.
import {Campaign,type Reward} from '../src/siege/campaign'
import {Battle,hz,type Input} from '../src/siege/battle'
import {count,startingWall,expand} from '../src/siege/wall'
import {stages} from '../src/siege/stages'
import type {Road} from '../src/core/types'

type Policy=(b:Battle)=>Input
function play(b:Battle,input:Policy){
  let empty=0
  let bossDown=0
  while(b.seconds<90 && b.result==='playing'){
    if(!b.enemies.length)empty++
    const boss=b.enemies.find(e=>e.kind==='king')
    b.tick(input(b))
    if(boss && boss.hp<=0)bossDown=b.seconds
  }
  return {result:b.result,seconds:+b.seconds.toFixed(1),ammo:count(b.wall)+b.reserve,
    gate:b.gate,throws:b.stats.throws,combos:b.stats.combos,kills:b.stats.kills,
    lost:b.stats.lost,sling:b.stats.sling,idle:+(empty/hz).toFixed(1),bossDown:+bossDown.toFixed(1)}
}
const plain=startingWall()
const unattended=stages.map((schedule,i)=>{
  const simulate=(lane?:Road)=>play(new Battle(i===3?expand(plain):startingWall(),schedule),()=>({aim:lane??1,fire:lane!==undefined})).result
  return {stage:i+1,idle:simulate(),left:simulate(0),middle:simulate(1),right:simulate(2)}
})
console.table(unattended)
function follow(delay:number,combo:boolean):Policy {
  let aim:Road=1
  return b=>{
    if(b.frame%delay===0)aim=b.enemies.slice().sort((a,b)=>b.progress-a.progress)[0]?.lane??1
    return {aim,depth:.65,fire:true,combo:combo && b.enemies.length>=3 && !b.cooldown}
  }
}
// Take a fresh look every [0.5,1.3] or [1.0,2.6] seconds. The cursor may
// land on the wrong road, aim at the rear, or stop firing until the next look.
function distracted(seed:number,slow:boolean,spam=false):Policy {
  let next=0
  let held:Input={aim:1}
  const random=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/0x100000000)
  return b=>{
    if(b.frame<next)return {...held,combo:spam && b.frame%12===0}
    next=b.frame+Math.round((slow?2:1)*hz*(.5+random()*.8))
    const front=b.enemies.slice().sort((a,b)=>b.progress-a.progress)[0]
    const aim=random()<.18?Math.floor(random()*3) as Road:(front?.lane??1)
    held={aim,depth:random(),offset:random()*3.9-1.95,fire:random()>.12,combo:random()<.38 && !b.cooldown}
    return held
  }
}
const routes:[Reward,Reward][]=[]
for(const first of ['shards','spring','repair'] as Reward[]){
  for(const second of ['double','salvage','bomb','repair'] as Reward[])routes.push([first,second])
}

function simulate(first:Reward,second:Reward,policy:()=>Policy){
  const run=new Campaign(second==='salvage'?44:45)
  const results=[]
  for(let stage=0;stage<4;stage++){
    const data=play(run.battle,policy())
    results.push(data)
    if(data.result!=='won')break
    if(stage===0)run.choose(first)
    if(stage===1)run.choose(second)
    if(stage===2)run.deploy(run.rebuild())
  }
  return results
}
function summarize(results:ReturnType<typeof simulate>){
  const last=results.at(-1)!
  return {result:last.result,stage:results.length,gate:last.gate,
    ammo:results.map(r=>r.ammo).join('/'),slings:results.map(r=>r.sling).join('/'),
    chipped:results.map(r=>r.lost).join('/')}
}
for(const combo of [true,false]){
  const summary=routes.map(([first,second])=>{
    const results=simulate(first,second,()=>follow(38,combo))
    if(first==='spring' && second==='double')console.table(results)
    return {first,second,...summarize(results)}
  })
  console.log({combo,clears:summary.filter(r=>r.result==='won').length})
  console.table(summary)
}

for(const [slow,spam] of [[false,false],[true,false],[false,true],[true,true]]){
  const results=routes.map(([first,second])=>{
    let wins=0
    const failed=[0,0,0,0]
    let damaged=0
    let empty=0
    for(let seed=1;seed<=12;seed++){
      let sequence=seed*53
      const trials=simulate(first,second,()=>distracted(sequence++,slow,spam))
      if(trials.some(r=>r.lost))damaged++
      if(trials.some(r=>r.sling))empty++
      if(trials.at(-1)?.result==='won')wins++
      else failed[trials.length-1]++
    }
    return {first,second,wins,failed:failed.join('/'),damaged,empty}
  })
  console.log({slow,spam,total:routes.length*12,clears:results.reduce((n,r)=>n+r.wins,0)})
  console.table(results)
}
