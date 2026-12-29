// Run with: node node_modules/vite-node/vite-node.mjs scripts/siege-balance.ts [--fps]
// Deterministic input simulations. None of these figures measure human win rates.
import {Campaign,type Reward} from '../src/siege/campaign'
import {Battle,hz,type Input} from '../src/siege/battle'
import {count,startingWall,expand} from '../src/siege/wall'
import {fpsStages,stages,stageTemplates} from '../src/siege/stages'
import {detectGaps,hasBreachRisk} from '../src/siege/structure'
import {roads,type Road} from '../src/core/types'
import {WEAPON_SPECS,type BrickCoord,type WeaponId} from '../src/siege/contracts'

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
  if(b.pendingCollapses.some(p=>p.lane===lane))return undefined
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
  if(b.pendingCollapses.some(p=>p.lane===lane))return undefined
  const enemies=b.enemies.filter(e=>e.lane===lane && e.phase!=='inside')
  if(!enemies.length)return undefined
  const unlocked=b.getGapWeapons(lane).filter(w=>w.unlocked && b.frame>=b.weaponReady[w.weapon] && b.reserve>=w.reserveCost)
  for(const w of unlocked){
    if(w.weapon==='mortar' && (enemies.length>=2 || enemies.some(e=>e.kind==='king' || e.kind==='ram' || e.kind==='guard')))
      return {lane,id:'mortar'}
    if(w.weapon==='ballista')
      return {lane,id:'ballista'}
    if(w.weapon==='fire_lance' && enemies.some(e=>e.progress>=.45))
      return {lane,id:'fire_lance'}
    if(w.weapon==='oil' && enemies.some(e=>e.progress>=.65))
      return {lane,id:'oil'}
    if(w.weapon==='mortar')
      return {lane,id:'mortar'}
  }
  return undefined
}

function findLoopholePull(b:Battle,lane:Road):BrickCoord|undefined {
  const sec=b.structure[lane]
  if(b.getGapWeapons(lane).some(w=>w.unlocked))return undefined
  // Pop arch_ballista plug cleanly first.
  if(!sec.cells[2]?.[0] && sec.cells[2]?.[1])return {lane,col:2,row:1}
  // Prefer carving row 1..2 in middle columns (avoiding row 0 breach risk and piers).
  for(const col of [2,3,1,4]){
    if(col>=sec.cols)continue
    for(const row of [2,1]){
      const cell=sec.cells[col]?.[row]
      if(!cell || cell.element==='pier' || cell.element==='keystone' || cell.element==='overhang')continue
      const coord:BrickCoord={lane,col,row}
      const prev=b.getPreview(coord)
      if(!prev.opensBreach && prev.inwardCount===0)return coord
    }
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

type FpsPolicyName='idle'|'mixed'|'throwOnly'|'ballistaOnly'|'collapseGreedy'|'collapseAll'|'breachOnly'|'delayedFP'

const fpsPolicies:Record<FpsPolicyName,()=>Policy>={
  idle:()=>()=>({aim:1}),

  mixed:()=>b=>{
    const aim=urgentAim(b)
    const input:Input={aim}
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
    for(const lane of roads){
      const weapon=findWeaponAction(b,lane)
      if(weapon){input.weapon=weapon;return input}
    }
    for(const lane of roads){
      if(b.enemies.some(e=>e.lane===lane && e.phase!=='inside')){
        const loop=findLoopholePull(b,lane)
        if(loop){input.pull=loop;input.pullAim=lane;return input}
      }
    }
    // Repair any breach risk once spare bricks accumulate and immediate threats are addressed.
    for(const lane of roads){
      const repair=findBreachRepair(b,lane)
      if(repair){input.repair=repair;return input}
    }
    // Fallback: single-brick pry throw at unshielded approaching enemies when weapons are cooling.
    if(b.frame%36===0){
      const target=b.enemies.find(e=>e.lane===aim && e.phase!=='inside' && !e.shield)
      if(target){
        const sec=b.structure[aim]
        for(let col=1;col<sec.cols-1;col++){
          for(let row=sec.rows-1;row>=1;row--){
            const cell=sec.cells[col]?.[row]
            if(!cell || cell.element==='pier' || cell.element==='keystone' || cell.element==='overhang' || cell.element==='charge')continue
            const coord:BrickCoord={lane:aim,col,row}
            const prev=b.getPreview(coord)
            if(!prev.opensBreach && prev.inwardCount===0 && prev.clusters.length===0){
              input.pull=coord;input.pullAim=aim;return input
            }
          }
        }
      }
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

  ballistaOnly:()=>b=>{
    const input:Input={aim:urgentAim(b)}
    for(const lane of roads){
      if(!b.enemies.some(e=>e.lane===lane&&e.phase!=='inside'))continue
      const ready=b.getGapWeapons(lane).some(w=>w.weapon==='ballista'&&w.unlocked)&&
        b.frame>=b.weaponReady.ballista&&b.reserve>=WEAPON_SPECS.ballista.reserveCost
      if(ready){input.weapon={lane,id:'ballista'};return input}
    }
    for(const lane of roads){
      if(!b.enemies.some(e=>e.lane===lane&&e.phase!=='inside'))continue
      const pull=findLoopholePull(b,lane)
      if(pull){input.pull=pull;input.pullAim=lane;return input}
    }
    return input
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
      if(b.frame%30===0)lookLane=urgentAim(b)
      const input:Input={aim:lookLane}
      const intruder=b.enemies.find(e=>e.phase==='inside')
      if(intruder){
        if(insideSeenAt<0)insideSeenAt=b.frame
        if(b.frame-insideSeenAt>=60){input.clearInside=intruder.lane;insideSeenAt=-1;return input}
      }else insideSeenAt=-1
      if(b.frame%30===0){
        const repair=findBreachRepair(b,lookLane)
        if(repair){input.repair=repair;return input}
        const pull=findSmartCollapse(b,lookLane)
        if(pull){input.pull=pull;input.pullAim=lookLane;return input}
        const weapon=findWeaponAction(b,lookLane)
        if(weapon){input.weapon=weapon;return input}
        if(b.enemies.some(e=>e.lane===lookLane && e.phase!=='inside')){
          const loop=findLoopholePull(b,lookLane)
          if(loop){input.pull=loop;input.pullAim=lookLane;return input}
        }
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
  const names:FpsPolicyName[]=['idle','mixed','throwOnly','ballistaOnly','collapseGreedy','collapseAll','breachOnly','delayedFP']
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
  const summaryTable=names.map(p=>({policy:p,...scorePolicy(p),crushed:byPolicy(p).reduce((s,r)=>s+r.crushed,0),weaponKills:byPolicy(p).reduce((s,r)=>s+r.weaponKills,0)}))
  console.table(summaryTable)

  const idle=scorePolicy('idle')
  const mixed=scorePolicy('mixed')
  const throwOnly=scorePolicy('throwOnly')
  const ballistaOnly=scorePolicy('ballistaOnly')
  const delayedFP=scorePolicy('delayedFP')
  const greedy=scorePolicy('collapseGreedy')
  const all=scorePolicy('collapseAll')
  const breach=scorePolicy('breachOnly')

  const assert=(ok:boolean,msg:string)=>{if(!ok)throw new Error(`FPS balance assertion failed: ${msg}`)}
  assert(idle.wins===0,`idle must LOSE all stages (got ${idle.wins}/4)`)
  assert(throwOnly.wins===0,`throwOnly must LOSE all stages in 3D structuralMode (got ${throwOnly.wins}/4)`)
  assert(byPolicy('ballistaOnly').filter(r=>r.stage>=3).every(r=>r.result==='lost'),
    `ballistaOnly must struggle/lose on S3-S4 (got ${ballistaOnly.wins}/4 total wins)`)
  assert(mixed.wins===4,`mixed must win all 4 fpsStages (got ${mixed.wins}/4)`)
  assert(delayedFP.wins===4,`delayedFP must win all 4 fpsStages (got ${delayedFP.wins}/4)`)
  for(const policy of ['mixed','delayedFP'] as const){
    const durations=byPolicy(policy).map(r=>r.seconds)
    assert(durations.every(s=>s>=50&&s<=75),`${policy} wins must last 50-75s (got ${durations.join('/')})`)
  }
  const mixedCrushed=byPolicy('mixed').reduce((s,r)=>s+r.crushed,0)
  assert(mixedCrushed>0,`mixed must get collapse kills (got crushed=${mixedCrushed})`)
  assert(all.wins<mixed.wins || all.totalGate<mixed.totalGate,
    `collapseAll should perform worse or lose vs mixed (collapseAll=${JSON.stringify(all)}, mixed=${JSON.stringify(mixed)})`)
  assert(greedy.wins<mixed.wins || greedy.totalGate<mixed.totalGate || greedy.totalAmmo<mixed.totalAmmo,
    `collapseGreedy should perform worse or lose vs mixed (collapseGreedy=${JSON.stringify(greedy)}, mixed=${JSON.stringify(mixed)})`)
  assert(breach.breachRisks>0 && breach.intrudes>0,
    `breachOnly must trigger breach risk and intruders (got breachRisks=${breach.breachRisks}, intrudes=${breach.intrudes})`)
  console.log('FPS tactical balance assertions passed.')
}

runFpsSuite()
