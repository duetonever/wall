import {it,expect,describe} from 'vitest'
import levels from '../src/data/levels.json'
import {start,remaining,resolve,legal} from '../src/core/combat'
import {preview} from '../src/core/preview'
import {playback,record} from '../src/core/replay'
import {solve} from '../src/core/solver'
import type {Action,Level,Road,State,Throw,Zone} from '../src/core/types'

const [a,b,siege] = levels as Level[]
const shot = (from:Road,idx:number,to:Road,zone:Zone='front'):Throw=>({type:'throw',from,idx,to,zone})
const end:Action = {type:'end'}
const heights = (s:State) => s.lanes.map(l=>l.bricks.length)

describe('拔砖顺序与坍塌',()=>{
  it.each([[3,0],[2,1],[1,1],[0,2]])('取索引 %i 额外碎 %i', (idx,n)=>{
    const s=start(a)
    const result=resolve(s,shot(0,idx,2))
    expect(result.events.filter(e=>e.type==='break')).toHaveLength(n)
    expect(result.nextState.lanes[0].bricks).toEqual(s.lanes[0].bricks.filter((_,i)=>i<idx || i>idx+n))
  })
  it('普通砖按拔出前高度瞄准，重砖不跳过前排',()=>{
    const s=start(a)
    for(const [from,idx,ok] of [[1,1,false],[0,2,true],[1,2,false]] as const) {
      const t=shot(from,idx,2,'back')
      expect(legal(s,t,t)).toBe(ok)
      if(!ok) expect(()=>resolve(s,t)).toThrow()
    }
    s.lanes[2].front=[]
    expect(resolve(s,shot(1,2,2,'back')).nextState.lanes[2].back).toEqual([])
  })
  it('教学 A 先拆中顶再贯通，省一砖',()=>{
    const normal=resolve(resolve(start(a),shot(1,3,0)).nextState,shot(1,2,2))
    const reverse=resolve(resolve(start(a),shot(1,2,2)).nextState,shot(0,3,0))
    expect(normal.nextState.result).toBe('won')
    expect(remaining(normal.nextState)).toBe(10)
    expect(remaining(reverse.nextState)).toBe(9)
  })
  it('教学 B 先落石再贯通，固定碎一不会触发落石',()=>{
    const t=shot(0,0,1)
    const {nextState,events}=resolve(start(b),t)
    expect(events.map(e=>e.type==='hit'?e.cause:e.type)).toEqual(['pull','break','break','rubble','projectile','projectile','projectile','finish'])
    expect(nextState.result).toBe('won')
    expect(heights(nextState)).toEqual([1,0,0])
    expect(resolve(start(b,'fixed_one'),t).nextState.result).toBe('empty')
  })
  it('攻城锤撞底坍塌不打友军，骷髅随后拆顶',()=>{
    const s=start(a)
    s.lanes[0].front=['ram','skull']
    const {events,nextState}=resolve(s,end)
    expect(events.filter(e=>e.type==='hit')).toHaveLength(0)
    expect(heights(nextState)).toEqual([0,4,2])
    expect(nextState.result).toBe('reinforcements')
  })
  it('空路受击和零砖清场均失败',()=>{
    expect(resolve(start(b),end).nextState.result).toBe('breach')
    const s=start(b)
    s.lanes[0].bricks=['heavy']
    s.lanes[0].front=[]
    expect(resolve(s,shot(0,0,1)).nextState.result).toBe('empty')
  })
})

const golden:Action[][]=[
  [shot(1,3,0),shot(1,2,2)],
  [shot(0,3,1),shot(0,2,0,'back')],
  [shot(0,1,1),end],
  [shot(2,0,0),end],
  [shot(0,0,1),shot(1,0,0)]
]
const onlyTop:Action[][]=[
  [shot(0,3,2),shot(0,2,2)],
  [shot(1,3,0,'back'),shot(1,2,1)],
  [shot(2,2,2,'back'),end],
  [shot(0,0,0),end],
  [shot(2,1,0),shot(2,0,1)]
]
function run(route:Action[][], expected:number[][]) {
  let s=start(siege)
  const log=record(s)
  route.forEach((actions,i)=>{
    if(i===4) expect(s.lanes.map(l=>l.front.length)).toEqual([1,3,0])
    for(const action of actions) {
      if(route===onlyTop && action.type==='throw') expect(s.lanes[action.from].bricks.length).toBe(action.idx+1)
      const before=structuredClone(s)
      log.actions.push({wave:s.wave,action})
      const prediction=preview(s,action)
      const actual=resolve(s,action)
      expect(prediction).toEqual(actual)
      expect(s).toEqual(before)
      s=actual.nextState
      expect(playback(JSON.parse(JSON.stringify(log)),[siege])).toEqual(s)
    }
    expect(heights(s)).toEqual(expected[i])
  })
  expect(s.result).toBe('won')
  expect(()=>playback({...log,version:'old'},[siege])).toThrow()
}
it('五波原路线、预览和录像逐手一致',()=>run(golden,[[4,2,4],[2,2,4],[1,1,4],[1,1,1],[0,0,1]]))
it('审查版只取顶砖路线',()=>run(onlyTop,[[1,4,4],[1,2,3],[1,2,2],[0,2,2],[0,2,0]]))
it('教学 B 只有一解，五波可只取顶砖，两种规则均可过',()=>{
  expect(solve(b).wins).toBe(1n)
  expect(solve(b,'topOnly').wins).toBe(0n)
  for(const level of [b,siege]) {
    expect(solve(level,'noBottom').wins).toBe(0n)
    expect(solve(level,'sameLane').wins).toBe(0n)
  }
  expect(solve(siege)).toMatchObject({wins:429121n,best:2})
  expect(solve(siege,'topOnly')).toMatchObject({wins:188808n,best:2})
  expect(solve(siege,'all','fixed_one').best).toBe(2)
})
