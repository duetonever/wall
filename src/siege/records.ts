import type {Campaign} from './campaign'
import {decode} from './recipe'
import {score} from './report'

interface Best {route:string; points:number; opening?:string}
export interface Comparison {best:Best; previous?:number}
const key='wall.siege.bests.v1'
const route=(run:Campaign)=>run.daily?'day-'+run.seed:run.rewards.join('-')
const byDay=(entry:Best)=>entry.route.startsWith('day-')

// Never use record data as a save. A recipe is just a suggestion and goes
// through the workshop's ordinary inventory and protection checks.
export class Records {
  constructor(private storage:()=>Pick<Storage,'getItem'|'setItem'>=()=>localStorage){}
  private read(){
    const raw=this.storage().getItem(key)
    if(raw===null)return []
    if(raw.length>12000)throw Error('记录过大')
    const items:Best[]=JSON.parse(raw)
    if(!Array.isArray(items)||items.length>42||!items.every(item=>
      typeof item.route==='string'&&/^(day-[0-9]{1,5}|(shards|spring|repair)-(double|salvage|bomb|repair))$/.test(item.route)
      &&Number.isInteger(item.points)&&item.points>=0&&item.points<=100
      &&(item.opening===undefined||typeof item.opening==='string'&&decode(item.opening))
    ))throw Error('记录无效')
    return items
  }
  find(run:Campaign){
    try{return this.read().find(item=>item.route===route(run))}catch{return}
  }
  finish(run:Campaign):Comparison|undefined{
    if(!run.cleared)return
    try{
      const list=this.read()
      const id=route(run)
      const old=list.find(item=>item.route===id)
      const points=score(run.battle).points
      if(old&&points<=old.points)return {best:old,previous:old.points}
      const first=run.battle.volleys[0]
      const best:Best={route:id,points,opening:first&&decode(first)?first:undefined}
      const all=[best,...list.filter(item=>item.route!==id)]
      const keep=all.filter(item=>!byDay(item)).concat(all.filter(byDay).slice(0,30))
      this.storage().setItem(key,JSON.stringify(keep))
      return {best,previous:old?.points}
    }catch{return}
  }
}

export const records=new Records()
