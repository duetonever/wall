// Shared by the FPS balance suite and the headless instance benchmark.
import type {Battle,Input} from '../src/siege/battle'
import {roads,type Road} from '../src/core/types'
import {detectGaps,hasBreachRisk} from '../src/siege/structure'
import {WEAPON_SPECS,type BrickCoord,type WeaponId} from '../src/siege/contracts'

type Policy=(b:Battle)=>Input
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

export type FpsPolicyName='idle'|'mixed'|'throwOnly'|'ballistaOnly'|'collapseGreedy'|'collapseAll'|'breachOnly'|'delayedFP'

export const fpsPolicies:Record<FpsPolicyName,()=>Policy>={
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
