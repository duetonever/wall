import {roads,type Road} from '../core/types'
import {Battle,type Perk,type Spawn} from './battle'
import type {Stack, Wall} from './wall'

export interface Slot {lane:Road; col:number; row?:number}
export class Workshop {
  wall:Wall
  history:Wall[]=[]
  constructor(readonly original:Wall,readonly perks:Perk[]=[]){
    this.wall=structuredClone(original)
  }
  private commit(wall:Wall){
    this.history.push(this.wall)
    this.wall=wall
  }
  reset(){this.commit(structuredClone(this.original))}
  undo(){this.wall=this.history.pop()??this.wall}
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
  /** Move real materials, including from inside the destination column.
   * If the player lacks any ingredient, discard the entire change. */
  arrange(dest:Slot,pattern:Stack){
    const copy=structuredClone(this.wall)
    const target=copy[dest.lane][dest.col]
    const missing:Stack=[]
    if(pattern.length!==target.length)throw Error('配方高度与城墙不符')
    for(const [row,kind] of pattern.entries()){
      if(target[row]===kind)continue
      let source=target
      let index=target.indexOf(kind,row+1)
      if(index<0){
        const other=copy.flat().find(stack=>stack!==target && stack.includes(kind))
        if(!other){missing.push(kind);continue}
        source=other
        index=other.indexOf(kind)
      }
      source[index]=target[row]
      target[row]=kind
    }
    if(!missing.length)this.commit(copy)
    return missing
  }
  trial({lane,col}:Slot){
    const wall=structuredClone(this.wall)
    const row=wall[lane]
    const last=row.length-1
    ;[row[col],row[last]]=[row[last],row[col]]
    const dummies:Spawn[]=roads.flatMap(lane=>[.68,.53,.36,.17].map((progress,i):Spawn=>({
      lane,time:0,progress,kind:i===2?'guard':'skull',offset:i%2?-.82:.82
    })))
    const game=new Battle(wall,dummies,5,0,this.perks)
    game.locked=lane
    game.tick({aim:1,combo:true})
    return game
  }
}
