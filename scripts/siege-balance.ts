// Run with: node node_modules/vite-node/vite-node.mjs scripts/siege-balance.ts [--fps]
// Deterministic input simulations. None of these figures measure human win rates.
import {Campaign,type Reward} from '../src/siege/campaign'
import {Battle,hz,type Input} from '../src/siege/battle'
import {count,startingWall,expand} from '../src/siege/wall'
import {fpsStages,stages,stageTemplates} from '../src/siege/stages'
import {detectGaps,hasBreachRisk} from '../src/siege/structure'
import {roads,type Road} from '../src/core/types'
import type {BrickCoord,WeaponId} from '../src/siege/contracts'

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

const fpsOnly=process.argv.includes('--fps')

if(!fpsOnly){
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
}

// --- FPS Structural Tactical Balance Suite ---
function findSmartCollapse(b:Battle,lane:Road):BrickCoord|undefined {
  const section=b.structure[lane]
  const enemies=b.enemies.filter(e=>e.lane===lane && e.phase!=='inside')
  if(!enemies.length)return undefined
  let best:BrickCoord|undefined
  let bestScore=0
  for(let col=0;col<section.cols;col++){
    for(let row=0;row<section.rows;row++){
      const cell=section.cells[col]?.[row]
      if(!cell)continue
      if(cell.element!=='keystone' && cell.element!=='charge')continue
      const coord:BrickCoord={lane,col,row}
      const preview=b.getPreview(coord)
      if(!preview.clusters.length)continue
      const outward=preview.clusters.filter(c=>c.direction!=='inward')
      if(!outward.length)continue
      const hits=enemies.filter(e=>outward.some(c=>e.progress>=c.minProgress && e.progress<=c.maxProgress))
      const value=hits.reduce((sum,e)=>sum+(e.kind==='king'?4:e.kind==='ram'?3:e.kind==='guard'?2:1),0)
      if(preview.opensBreach && value<4)continue
      if(value>=2 && value>bestScore){bestScore=value;best=coord}
    }
  }
  return best
}

function hasArmedTrap(b:Battle,lane:Road):boolean {
  const sec=b.structure[lane]
  for(let col=0;col<sec.cols;col++){
    for(let row=0;row<sec.rows;row++){
      const el=sec.cells[col]?.[row]?.element
      if(el==='keystone' || el==='charge'){
        if(b.getPreview({lane,col,row}).outwardCount>0)return true
      }
    }
  }
  return false
}

function findWeaponAction(b:Battle,lane:Road):{lane:Road;id:WeaponId}|undefined {
  const enemies=b.enemies.filter(e=>e.lane===lane && e.phase!=='inside')
  if(!enemies.length)return undefined
  const unlocked=b.getGapWeapons(lane).filter(w=>w.unlocked && b.frame>=b.weaponReady[w.weapon] && b.reserve>=w.reserveCost)
  for(const w of unlocked){
    if(w.weapon==='ballista' && (enemies.some(e=>e.kind==='mantlet'||e.kind==='sapper'||e.kind==='king'||e.shield) || enemies.length>=2))
      return {lane,id:'ballista'}
    if(w.weapon==='fire_lance' && enemies.filter(e=>e.progress>=.55).length>=2)
      return {lane,id:'fire_lance'}
    if(w.weapon==='oil' && enemies.some(e=>e.progress>=.72))
      return {lane,id:'oil'}
    if(w.weapon==='mortar' && (enemies.length>=2 || enemies.some(e=>e.kind==='king')))
      return {lane,id:'mortar'}
  }
  return undefined
}

function findBreachRepair(b:Battle,lane:Road):BrickCoord|undefined {
  if(b.reserve<=0 || !hasBreachRisk(b.structure[lane]))return undefined
  const section=b.structure[lane]
  const breach=detectGaps(section).find(g=>g.bottomOpen && g.height>=3)
  if(!breach)return undefined
  for(let col=breach.startCol;col<=breach.endCol;col++){
    if(!section.cells[col]?.[0])return {lane,col,row:0}
  }
  return undefined
}

function urgentAim(b:Battle):Road {
  const ranked=b.enemies.filter(e=>e.phase!=='inside').slice().sort((a,c)=>{
    const score=(e:typeof a)=>e.progress+(e.kind==='sapper'||e.kind==='mantlet'?.2:e.kind==='ram'?.15:0)
    return score(c)-score(a)
  })
  return ranked[0]?.lane??1
}

type FpsPolicyName='mixed'|'throwOnly'|'collapseGreedy'|'collapseAll'|'breachOnly'|'delayedFP'

const fpsPolicies:Record<FpsPolicyName,()=>Policy>={
  mixed:()=>b=>{
    const aim=urgentAim(b)
    // Hold throw fire when baiting a shield guard / ram into an armed overhang trap on that lane.
    const baiting=hasArmedTrap(b,aim) &&
      b.enemies.some(e=>e.lane===aim && (e.kind==='guard'||e.kind==='ram') && e.progress>=.55 && e.progress<.9) &&
      !b.enemies.some(e=>e.lane===aim && e.kind==='runner' && e.progress>=.7)
    const input:Input={aim,depth:.65,fire:!baiting,combo:!baiting && b.enemies.length>=3 && !b.cooldown}
    const intruder=b.enemies.find(e=>e.phase==='inside')
    if(intruder){input.clearInside=intruder.lane;return input}
    for(const lane of roads){
      if(b.enemies.some(e=>e.lane===lane && e.kind==='runner')){
        const repair=findBreachRepair(b,lane)
        if(repair){input.repair=repair;return input}
      }
    }
    for(const lane of roads){
      const pull=findSmartCollapse(b,lane)
      if(pull){input.pull=pull;input.pullAim=lane;return input}
    }
    // Pop arch_ballista plug cleanly when ranged siege units hold the lane.
    if(b.template==='arch_ballista'){
      for(const lane of roads){
        const sec=b.structure[lane]
        const plug=sec.cells[2]?.[1]
        if(!sec.cells[2]?.[0] && plug && !b.getGapWeapons(lane).find(w=>w.weapon==='ballista')?.unlocked){
          if(b.enemies.some(e=>e.lane===lane && (e.kind==='ram'||e.kind==='sapper'||e.kind==='mantlet'||e.kind==='guard'))){
            input.pull={lane,col:2,row:1};input.pullAim=lane;return input
          }
        }
      }
    }
    for(const lane of roads){
      const weapon=findWeaponAction(b,lane)
      if(weapon){input.weapon=weapon;return input}
    }
    return input
  },

  throwOnly:()=>{
    let aim:Road=1
    return b=>{
      if(b.frame%30===0)aim=urgentAim(b)
      return {aim,depth:.65,fire:true,combo:b.enemies.length>=3 && !b.cooldown}
    }
  },

  collapseGreedy:()=>b=>{
    const aim=urgentAim(b)
    const input:Input={aim,depth:.65,fire:b.frame%72===0}
    if(b.frame%12===0){
      for(const lane of roads){
        if(!b.enemies.some(e=>e.lane===lane))continue
        const sec=b.structure[lane]
        for(let col=0;col<sec.cols;col++){
          for(let row=0;row<sec.rows;row++){
            if(!sec.cells[col]?.[row])continue
            const coord:BrickCoord={lane,col,row}
            if(b.getPreview(coord).clusters.length>0){
              input.pull=coord;input.pullAim=lane;return input
            }
          }
        }
      }
    }
    return input
  },

  collapseAll:()=>b=>{
    const input:Input={aim:1}
    if(b.frame%6===0){
      for(const lane of roads){
        const sec=b.structure[lane]
        for(let row=0;row<sec.rows;row++){
          for(let col=0;col<sec.cols;col++){
            if(sec.cells[col]?.[row]){
              input.pull={lane,col,row};input.pullAim=lane;return input
            }
          }
        }
      }
    }
    return input
  },

  breachOnly:()=>b=>{
    const input:Input={aim:1,fire:false}
    // Deliberately carve a bottom-touching 1x3 breach on every lane with runners, never clearInside.
    for(const lane of roads){
      if(!hasBreachRisk(b.structure[lane])){
        const sec=b.structure[lane]
        for(const row of [0,1,2]){
          if(sec.cells[2]?.[row]){
            input.pull={lane,col:2,row};input.pullAim=lane;return input
          }
        }
      }
    }
    // Only shoot non-runners occasionally so runners slip through the open breach.
    const nonRunner=b.enemies.find(e=>e.kind!=='runner' && e.phase!=='inside')
    if(nonRunner && b.frame%45===0){input.aim=nonRunner.lane;input.fire=true}
    return input
  },

  delayedFP:()=>{
    let lookLane:Road=1
    let insideSeenAt=-1
    return b=>{
      if(b.frame%51===0)lookLane=urgentAim(b)
      const input:Input={aim:lookLane,depth:.65,fire:b.frame%36<18,combo:b.frame%51===0 && b.enemies.length>=4 && !b.cooldown}
      const intruder=b.enemies.find(e=>e.phase==='inside')
      if(intruder){
        if(insideSeenAt<0)insideSeenAt=b.frame
        if(b.frame-insideSeenAt>=90){input.clearInside=intruder.lane;insideSeenAt=-1;return input}
      }else insideSeenAt=-1
      if(b.frame%51===0){
        const pull=findSmartCollapse(b,lookLane)
        if(pull){input.pull=pull;input.pullAim=lookLane;return input}
        const weapon=findWeaponAction(b,lookLane)
        if(weapon){input.weapon=weapon;return input}
      }
      return input
    }
  }
}

interface FpsStageMetrics {
  policy:FpsPolicyName
  stage:number
  result:'playing'|'lost'|'won'
  seconds:number
  gate:number
  ammo:number
  collapses:number
  crushed:number
  weaponKills:number
  breachRisk:boolean
  intrudes:number
  breaches:number
}

function runFpsSuite(){
  const rows:FpsStageMetrics[]=[]
  const names:FpsPolicyName[]=['mixed','throwOnly','collapseGreedy','collapseAll','breachOnly','delayedFP']
  for(const name of names){
    for(let stage=0;stage<fpsStages.length;stage++){
      const wall=stage===3?expand(startingWall()):startingWall()
      const b=new Battle(wall,fpsStages[stage],5,3,[],{template:stageTemplates[stage],structuralMode:true})
      const policy=fpsPolicies[name]()
      let sawBreachRisk=false
      let intrudes=0
      let lastFrameSeen=-1
      while(b.seconds<90 && b.result==='playing'){
        b.tick(policy(b))
        if(!sawBreachRisk && roads.some(l=>hasBreachRisk(b.structure[l])))sawBreachRisk=true
        for(const fx of b.effects){
          if(fx.kind==='intrude' && fx.frame>lastFrameSeen){intrudes++;lastFrameSeen=fx.frame}
        }
      }
      rows.push({
        policy:name,stage:stage+1,result:b.result,seconds:+b.seconds.toFixed(1),
        gate:b.gate,ammo:count(b.wall)+b.reserve,
        collapses:b.tacticalStats.collapses,crushed:b.tacticalStats.crushed,
        weaponKills:b.tacticalStats.weaponKills,
        breachRisk:sawBreachRisk,intrudes,breaches:b.stats.breaches
      })
    }
  }
  console.log('\n=== FPS Tactical Balance Summary ===')
  console.table(rows)

  const byPolicy=(p:FpsPolicyName)=>rows.filter(r=>r.policy===p)
  const scorePolicy=(p:FpsPolicyName)=>{
    const list=byPolicy(p)
    const wins=list.filter(r=>r.result==='won').length
    const totalGate=list.reduce((s,r)=>s+r.gate,0)
    const totalAmmo=list.reduce((s,r)=>s+r.ammo,0)
    return {wins,totalGate,totalAmmo,intrudes:list.reduce((s,r)=>s+r.intrudes,0),breachRisks:list.filter(r=>r.breachRisk).length}
  }
  const summaryTable=names.map(p=>({policy:p,...scorePolicy(p)}))
  console.table(summaryTable)

  const mixed=scorePolicy('mixed')
  const greedy=scorePolicy('collapseGreedy')
  const all=scorePolicy('collapseAll')
  const breach=scorePolicy('breachOnly')

  const assert=(ok:boolean,msg:string)=>{if(!ok)throw new Error(`FPS balance assertion failed: ${msg}`)}
  assert(mixed.wins===4,`mixed must win all 4 fpsStages (got ${mixed.wins}/4)`)
  assert(all.wins<mixed.wins || all.totalGate<mixed.totalGate,
    `collapseAll should perform worse or lose vs mixed (collapseAll=${JSON.stringify(all)}, mixed=${JSON.stringify(mixed)})`)
  assert(greedy.wins<mixed.wins || greedy.totalGate<mixed.totalGate || greedy.totalAmmo<mixed.totalAmmo,
    `collapseGreedy should perform worse or lose vs mixed (collapseGreedy=${JSON.stringify(greedy)}, mixed=${JSON.stringify(mixed)})`)
  assert(breach.breachRisks>0 && breach.intrudes>0,
    `breachOnly must trigger breach risk and intruders (got breachRisks=${breach.breachRisks}, intrudes=${breach.intrudes})`)
  console.log('FPS tactical balance assertions passed.')
}

runFpsSuite()
