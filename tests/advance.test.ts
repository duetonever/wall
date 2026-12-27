import {expect,it} from 'vitest'
import {start,resolve,remaining} from '../src/core/combat'
import {record,playback} from '../src/core/replay'
import {previewTurn} from '../src/core/preview'
import {hasThrow,takeTurn,forcedPasses} from '../src/core/turn'
import type {Action,Level} from '../src/core/types'
import data from '../src/data/levels.json'

const levels=data as Level[]
const siege=levels[2]
const actions:Action[]=[
  {type:'throw',from:1,idx:2,to:2,zone:'front'},
  {type:'throw',from:0,idx:0,to:0,zone:'front'},
  {type:'throw',from:2,idx:0,to:1,zone:'front'},
]
it('第 2 波只剩低层普通砖与后排攻城锤，自动收手后保留 4 砖进入第 3 波',()=>{
  let s=start(siege)
  const log=record(s)
  for(const action of actions){
    for(const step of takeTurn(s,action)){
      log.actions.push({wave:s.wave,action:step.action})
      s=step.nextState
    }
  }
  expect(remaining(s)).toBe(4)
  expect(s.lanes.map(l=>l.bricks.length)).toEqual([1,2,1])
  expect(s.wave).toBe(3)
  expect(s.lanes[0].front).toEqual(['ram'])
  expect(s.throwsLeft).toBe(2)
  expect(playback(log,levels)).toEqual(s)
  expect(log.actions[3]).toEqual({wave:2,action:{type:'end'}})
  const old=playback({...log,actions:log.actions.slice(0,3)},levels)
  expect(hasThrow(old)).toBe(false)
  expect(forcedPasses(old)[0].nextState).toEqual(s)
  expect(forcedPasses(s)).toEqual([])
})
it('只要有高层普通砖或重砖能够射到后排就不收手',()=>{
  const s=actions.reduce((s,a)=>resolve(s,a).nextState,start(siege))
  s.lanes[0].bricks=['stone','stone','stone']
  expect(forcedPasses(s)).toEqual([])
  s.lanes[0].bricks=['heavy']
  expect(forcedPasses(s)).toEqual([])
  s.lanes[0].bricks=['stone']
  s.lanes[1].front=['skull']
  expect(forcedPasses(s)).toEqual([])
})

it('预览、实际投掷和自动收手完整一致，不能改写待选局面',()=>{
  const s=actions.slice(0,2).reduce((s,a)=>resolve(s,a).nextState,start(siege))
  const before=structuredClone(s)
  const predicted=previewTurn(s,actions[2])
  expect(predicted.map(step=>step.automatic)).toEqual([false,true])
  expect(predicted).toEqual(takeTurn(s,actions[2]))
  expect(s).toEqual(before)
})

it('终波后排够不到时按原规则判负，不跳出第五波',()=>{
  const s=actions.reduce((s,a)=>resolve(s,a).nextState,start(siege))
  s.wave=5
  const passes=forcedPasses(s)
  expect(passes).toHaveLength(1)
  expect(passes[0].nextState.result).toBe('reinforcements')
  expect(passes[0].nextState.wave).toBe(5)
})
