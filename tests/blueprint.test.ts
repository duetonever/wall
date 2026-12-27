import {it, expect} from 'vitest'
import levels from '../src/data/levels.json'
import {exchangedSlots, restoreBlueprint, swapBlueprint} from '../src/core/blueprint'
import {legal, resolve, start} from '../src/core/combat'
import {playback, record} from '../src/core/replay'
import {solve} from '../src/core/solver'
import {roads, type Level, type Source, type State} from '../src/core/types'

const [order, surge, siege] = levels as Level[]
const heavy:Source = {from:0, idx:0}
const stone:Source = {from:2, idx:3}

it('允许同路和跨路交换，不改变默认蓝图或重复使用交换机会', () => {
  const before = structuredClone(siege)
  const changed = swapBlueprint(siege,heavy,stone)
  expect(exchangedSlots(siege, siege)).toEqual([])
  expect(exchangedSlots(siege, swapBlueprint(siege,stone,heavy))).toEqual([heavy,stone])
  expect(exchangedSlots(siege, swapBlueprint(siege,{from:1,idx:2},{from:0,idx:3}))).toEqual([{from:1,idx:2},{from:0,idx:3}])
  expect(changed.blueprint[0][0]).toBe('stone')
  expect(changed.blueprint[2][3]).toBe('heavy')
  expect(siege).toEqual(before)
  expect(swapBlueprint(siege,heavy,{from:0,idx:1}).blueprint[0]).toEqual(['stone','heavy','stone','stone'])
  expect(() => swapBlueprint(changed,heavy,stone)).toThrow()
  expect(() => swapBlueprint(siege,heavy,heavy)).toThrow()
  expect(() => swapBlueprint(siege,heavy,{from:1,idx:2})).toThrow()
  for (const idx of [-1,4,1.5,NaN]) expect(() => swapBlueprint(siege,heavy,{from:0,idx})).toThrow()
  expect(() => swapBlueprint(siege,heavy,JSON.parse('{"from":3,"idx":1}'))).toThrow()
})

it('拒绝任意重排、增减砖块、空槽、伪造砖种和教学换砖', () => {
  const wall = structuredClone(siege.blueprint)
  const invalid = (candidate:unknown) => expect(() => restoreBlueprint(siege,candidate)).toThrow()
  invalid(null)
  invalid(wall.slice(1))
  invalid([wall[0],[],wall[2]])
  invalid([Array(4),wall[1],wall[2]])
  invalid([['bomb','stone','stone','stone'],wall[1],wall[2]])
  wall[0][0]='stone'
  invalid(wall)
  wall[2][0]='stone'
  invalid(wall)
  wall[1][0]=wall[1][1]='heavy'
  invalid(wall)
  expect(() => playback({...record(start(siege)),blueprint:wall},[siege])).toThrow()
  for (const tutorial of [order,surge]) {
    const candidate = structuredClone(tutorial.blueprint)
    candidate[0].reverse()
    expect(() => swapBlueprint(tutorial,heavy,{from:0,idx:3})).toThrow()
    expect(() => restoreBlueprint(tutorial,candidate)).toThrow()
    expect(playback(record(start(tutorial)),[tutorial])).toEqual(start(tutorial))
  }
})

it('恢复的重砖能从底层贯穿，录像和蓝图之间不共享可变数组', () => {
  const changed = swapBlueprint(siege,{from:1,idx:2},{from:1,idx:0})
  const state = start(changed,'fixed_one')
  const log = record(state)
  const shot = {type:'throw',from:1,idx:0,to:2,zone:'front'} as const
  log.actions.push({wave:1,action:shot})
  const loaded = playback(JSON.parse(JSON.stringify(log)),[siege])
  expect(loaded).toEqual(resolve(state,shot).nextState)
  expect(loaded.lanes[2].back).toEqual([])
  log.blueprint[1][0] = 'stone'
  expect(state.level.blueprint[1][0]).toBe('heavy')
  expect(loaded.level.blueprint[1][0]).toBe('heavy')
  const end = {type:'end'} as const
  expect(resolve(loaded,end).nextState.wave).toBe(2)
})

// Most layouts admit a quick top-only witness. Use the full solver for the exception.
function canWinFromTop(s:State, seen = new Set<string>()):boolean {
  if (s.result !== 'playing') return s.result === 'won'
  const key = JSON.stringify([s.wave,s.throwsLeft,s.lanes])
  if (seen.has(key)) return false
  seen.add(key)
  for (const from of roads) {
    const idx = s.lanes[from].bricks.length-1
    if (idx<0) continue
    for (const to of roads) for (const zone of ['front','back'] as const) {
      const action = {type:'throw',from,idx,to,zone} as const
      if (legal(s,action,action) && canWinFromTop(resolve(s,action).nextState,seen)) return true
    }
  }
  return canWinFromTop(resolve(s,{type:'end'}).nextState,seen)
}

it('27 种可交换蓝图均可恢复，两种坍塌规则都能通关', () => {
  const slots = roads.flatMap(from => siege.blueprint[from].map((kind,idx) => ({from,idx,kind})))
  const tested = new Set<string>()
  for (const a of slots) for (const b of slots) {
    if (a.kind!=='heavy' || b.kind!=='stone') continue
    const level = swapBlueprint(siege,a,b)
    const key = JSON.stringify(level.blueprint)
    tested.add(key)
    expect(restoreBlueprint(siege, JSON.parse(key))).toEqual(level)
    for (const mode of ['rubble_surge','fixed_one'] as const) {
      const allBuried = level.blueprint.every(row => row[0]==='heavy')
      expect(canWinFromTop(start(level,mode)),key+' '+mode).toBe(!allBuried)
      if (allBuried) expect(solve(level,'all',mode).best).toBe(1)
    }
  }
  expect(tested.size).toBe(27)
})
