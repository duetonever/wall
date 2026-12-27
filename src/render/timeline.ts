import type {Action, Aim, GameEvent, Road, Source, State} from '../core/types'
import {roads} from '../core/types'

export type Victim = Aim & {index:number}
export const slotKey=(s:Source)=>s.from*4+s.idx
export const cellKey=(a:Aim)=>a.to*2+(a.zone==='back'?1:0)
export const enemyKey=(a:Victim)=>cellKey(a)*3+a.index
export interface Removal {slot:Source;at:number;kind:'throw'|'break'|'crash'}
export interface Impact {victim:Victim;at:number;kind:Extract<GameEvent,{type:'hit'}>['cause']|'crash'}

// Event indices are local to the shrinking queues. Translate them to original
// visual slots once so that an enemy attack cannot destroy the wrong mesh.
export function timeline(s:State,action:Action,events:GameEvent[]){
  const walls=roads.map(from=>s.lanes[from].bricks.map((_,idx)=>({from,idx})))
  const offsets=[0,0,0,0,0,0]
  const removals:Removal[]=[]
  const impacts:Impact[]=[]
  let last=action.type==='end'?0:465
  let crash=0,projectiles=0,cutIndex=0
  for(const event of events){
    if(event.type==='pull'||event.type==='break'){
      const slots=walls[event.lane]
      // Multiple siblings broken in a collapse carry pre-collapse indices.
      if(event.type==='pull'){
        cutIndex=event.idx
        const slot=slots.splice(event.idx,1)[0]
        removals.push({slot,kind:event.cause==='player'?'throw':'crash',at:event.cause==='player'?60:crash})
      }else{
        const index=event.cause==='blast'?event.idx:cutIndex
        removals.push({slot:slots.splice(index,1)[0],kind:'break',at:(event.cause==='player'?60:crash)+125})
      }
    }else if(event.type==='hit'){
      const aim={zone:event.zone,to:event.lane}
      const victim={...aim,index:offsets[cellKey(aim)]++}
      const at=event.cause==='rubble'?295:465+projectiles++*136
      impacts.push({victim,kind:event.cause,at})
      last=Math.max(last,at)
    }else if(event.type==='crash'||event.type==='breach'){
      const to=event.lane
      crash=last+295
      impacts.push({victim:{to,zone:'front',index:offsets[to*2]++},kind:'crash',at:crash})
      last=crash
    }
  }
  const advance=events.some(e=>e.type==='advance')?last+180:Infinity
  const duration=Math.max(last+395,isFinite(advance)?advance+295:0)
  return {removals,impacts,duration,advance}
}
