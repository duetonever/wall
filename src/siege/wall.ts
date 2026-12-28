import {roads,type Brick, type Road, type Three} from '../core/types'

export type Block=Brick|'spring'|'ice'|'magnet'
export type Stack=Block[] // bottom first, so the final item is exposed to continuous fire.
export type Wall=Three<Stack[]>
export interface Load {lane:Road; stack:number; height:number; bricks:Stack}

export function startingWall():Wall {
  return roads.map(()=>[
    ['stone','stone','stone','heavy'],['stone','stone','stone','stone'],
    ['stone','heavy','stone','stone'],['stone','stone','stone','stone'],
    ['bomb','stone','stone','stone'],['heavy','bomb','stone','heavy']
  ]) as Wall
}
export const size=(line:Stack[])=>line.reduce((total,s)=>total+s.length,0)
export const count=(wall:Wall)=>size(wall[0])+size(wall[1])+size(wall[2])

export function end(line:Stack[],outer:boolean) {
  for(let i=0;i<line.length;i++){
    const index=outer ? line.length-1-i : i
    if(line[index].length)return index
  }
  return -1
}
export function take(wall:Wall,lane:Road,action:'single'|'combo'|'crash'):Load|undefined {
  const line=wall[lane],stack=end(line,action!=='single')
  if(stack===-1)return
  const pile=line[stack]
  const height=action==='combo'?0:pile.length-1
  return {lane,stack,height,bricks:pile.splice(height)}
}

/** Fill one damaged column at a time on the weakest lane. Overflow stays off-wall. */
export function supply(wall:Wall,amount:number){
  while(amount>0){
    const lane=roads.reduce((a,b)=>size(wall[a])<=size(wall[b])?a:b)
    const stack=wall[lane].slice().reverse().find(s=>s.length<4)
    if(!stack)break
    const n=Math.min(4-stack.length,amount)
    for(let i=0;i<n;i++)stack.push('stone')
    amount-=n
  }
  return amount
}

export function restock(wall:Wall,lane:Road,col:number,reserve:number){
  const stack=wall[lane][col]
  if(!reserve || stack.length)return reserve
  const n=Math.min(4,reserve)
  for(let i=0;i<n;i++)stack.push('stone')
  return reserve-n
}

/** Spread the new modifiers over outer stacks first, preserving useful bases. */
export function upgrade(wall:Wall,kind:Block,amount:number){
  for(let col=wall[0].length-1;col>=0;col--){
    for(const row of [3,2,1,0])for(const lane of roads){
      const stack=wall[lane][col]
      if(stack[row]!=='stone')continue
      stack[row]=kind
      if(--amount===0)return
    }
  }
}
export function expand(blueprint:Wall):Wall {
  const copy=structuredClone(blueprint)
  for(const line of copy)line.splice(3,0,['stone','stone','stone','stone'])
  // The boss provides starter springs if the player skipped special bricks.
  if(!copy.flat(2).includes('spring'))upgrade(copy,'spring',2)
  return copy
}
