import {roads,type Road} from '../core/types'
import {summonedPair} from './daily'
import {stages} from './stages'
import {Battle,type Perk,type Spawn} from './battle'
import type {Stack, Wall} from './wall'

export interface Slot {lane:Road; col:number; row?:number}
export const slotKey=({lane,col}:Slot)=>lane+','+col
export type Blueprint={wall:Wall;first:Road;locks:string[]}
export class Workshop {
  wall:Wall
  history:Blueprint[]=[]
  edits=0
  first:Road=1
  locks:string[]=[]
  get originalOpening(){return {lane:this.originalFirst,col:this.original[this.originalFirst].length-1}}
  get opening(){return {lane:this.first,col:this.wall[this.first].length-1}}
  protected(s:Slot){return slotKey(s)===slotKey(this.opening)||this.locks.includes(slotKey(s))}
  toggleLock(s:Slot){
    const key=slotKey(s)
    this.commit(this.wall)
    this.locks=this.locks.includes(key)?this.locks.filter(k=>k!==key):[...this.locks,key]
  }
  setFirst(s:Slot){
    const dest={lane:s.lane,col:this.wall[s.lane].length-1}
    const before=this.edits
    if(s.col!==dest.col)this.swap({lane:s.lane,col:s.col},dest)
    if(this.first!==s.lane&&before===this.edits)this.commit(this.wall)
    this.first=s.lane
    return dest
  }
  constructor(readonly original:Wall,readonly perks:Perk[]=[],readonly originalFirst:Road=1,private originalLocks:string[]=[]){
    this.first=originalFirst
    this.locks=[...originalLocks]
    this.wall=structuredClone(original)
  }
  private commit(wall:Wall){
    // Avoid filling the undo history with swaps of identical bricks.
    if(wall!==this.wall&&JSON.stringify(wall)===JSON.stringify(this.wall))return
    this.edits++
    this.history.push({wall:this.wall,first:this.first,locks:this.locks})
    if(this.history.length>100)this.history.shift()
    this.wall=wall
  }
  reset(){
    if(this.first===this.originalFirst&&JSON.stringify(this.locks)===JSON.stringify(this.originalLocks))
      this.commit(structuredClone(this.original))
    else{
      this.commit(this.wall)
      this.wall=structuredClone(this.original)
    }
    this.first=this.originalFirst
    this.locks=[...this.originalLocks]
  }
  undo(){
    const prev=this.history.pop()
    if(prev){this.edits++;Object.assign(this,prev)}
  }
  swap(a:Slot,b:Slot){
    const copy=structuredClone(this.wall)
    const left=copy[a.lane][a.col],right=copy[b.lane][b.col]
    if(a.row===undefined && b.row===undefined){
      copy[a.lane][a.col]=right
      copy[b.lane][b.col]=left
    }else if(a.row!==undefined && b.row!==undefined){
      const tmp=left[a.row]
      left[a.row]=right[b.row]
      right[b.row]=tmp
    }else return
    this.commit(copy)
  }
  // Plan and execute with the same order. Only the selected destination may
  // intentionally change a protected column. Never commit a partial recipe.
  preview(dest:Slot,pattern:Stack){
    const wall=structuredClone(this.wall)
    const target=wall[dest.lane][dest.col]
    if(pattern.length!==target.length)throw Error('配方高度与城墙不符')
    const sources=roads.flatMap(lane=>wall[lane].map((stack,col)=>({
      lane,col,stack,outer:col===wall[lane].length-1
    }))).filter(s=>s.stack!==target&&!this.protected(s))
      .sort((a,b)=>Number(a.outer)-Number(b.outer))
    const borrowed:Slot[]=[]
    const available=[...target,...sources.flatMap(s=>s.stack)]
    const missing=pattern.filter(kind=>{
      const i=available.indexOf(kind)
      if(i<0)return true
      available.splice(i,1)
      return false
    })
    if(!missing.length)for(const [row,kind] of pattern.entries()){
      if(target[row]===kind)continue
      let source=target
      let index=target.indexOf(kind,row+1)
      if(index<0){
        const other=sources.find(s=>s.stack.includes(kind))!
        source=other.stack
        index=source.indexOf(kind)
        if(!borrowed.some(s=>slotKey(s)===slotKey(other)))
          borrowed.push({lane:other.lane,col:other.col})
      }
      source[index]=target[row]
      target[row]=kind
    }
    return {wall,missing,borrowed}
  }
  arrange(dest:Slot,pattern:Stack){
    const {wall,missing}=this.preview(dest,pattern)
    if(!missing.length)this.commit(wall)
    return missing
  }
  trial({lane,col}:Slot,formation:Formation='group',aim:Road=1,baseline=false){
    const wall=structuredClone(baseline?this.original:this.wall)
    const from=baseline?this.originalFirst:lane
    const row=wall[from]
    const last=row.length-1
    if(!baseline)[row[col],row[last]]=[row[last],row[col]]
    const game=new Battle(wall,targets(formation,aim),5,0,this.perks)
    fireTrial(game,from,formation,aim)
    return game
  }
  compare(slot:Slot,formation:Formation,aim:Road){
    return {current:this.measure(this.wall[slot.lane][slot.col],formation,aim),
      baseline:this.measure(this.original[this.originalFirst].at(-1)!,formation,aim)}
  }
  // Only the fired stack, perks and enemy formation affect the first impact.
  // A small scratch wall avoids cloning 96 bricks for every preset preview.
  measure(stack:Stack,formation:Formation,aim:Road){
    const game=new Battle([[],[[...stack]],[]],targets(formation,aim),5,0,this.perks)
    fireTrial(game,1,formation,aim)
    while(!game.lastCombo&&game.frame<108&&game.result==='playing')game.tick({aim})
    // Survivors have already spent one tick of control during march.
    const frames=game.enemies.reduce((n,e)=>n+(e.stun?e.stun+1:0),0)
    const impact={damage:game.stats.damage,kills:game.stats.kills,stun:frames/60}
    if(formation!=='summon')return impact
    while(game.nextSummon&&game.result==='playing'&&game.frame<108)game.tick({aim})
    return {...impact,prevented:game.prevented}
  }
}

function fireTrial(game:Battle,from:Road,formation:Formation,aim:Road){
  game.locked=from
  if(formation==='opening')game.tick({aim}) // same ready frame as the real battle
  game.tick({aim,combo:true})
}

export const formations={opening:'实战开场',group:'常规群怪',guards:'重甲纵队',rams:'攻城锤突击',king:'铁冠王单体',summon:'霜冠王召唤'}
export type Formation=keyof typeof formations
function targets(formation:Formation,aim:Road):Spawn[]{
  // Daily and campaign share the entire first wave.
  if(formation==='opening')return stages[3].filter(s=>s.time===0)
  if(formation==='summon')return [
    {lane:aim,time:0,progress:.17,kind:'king',summoner:true,offset:0},
    ...summonedPair(.6,aim===0?2:0)
  ]
  if(formation==='king')return [{lane:aim,time:0,progress:.45,kind:'king',offset:0}]
  if(formation==='rams')return roads.map(lane=>({lane,time:0,progress:.58,kind:'ram',offset:0}))
  return roads.flatMap(lane=>[.68,.53,.36,.17].map((progress,i):Spawn=>({
    lane,time:0,progress,shield:formation==='guards'&&lane===aim&&i<3,kind:formation==='guards'||i===2?'guard':'skull',offset:i%2?-.82:.82
  })))
}
