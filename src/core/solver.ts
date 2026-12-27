import {legal, remaining, resolve, start} from './combat'
import {roads, type Level, type Mode, type State, type Action, type Brick, type Enemy} from './types'

export type Restriction = 'all'|'topOnly'|'noBottom'|'sameLane'
interface Node {state:State; paths:bigint}

// Within a wave/throw bucket, enemies and walls are ordered queues.
// Distinct symbols and queue separators preserve type, length and order.
const symbol:Record<Brick|Enemy,string> = {stone:'s',heavy:'h',bomb:'b',skull:'k',ram:'r'}
function key(s: State) {
  let key = ''
  for (const l of s.lanes) {
    for (const queue of [l.bricks,l.front,l.back]) {
      for (const item of queue) key += symbol[item]
      key += '|'
    }
  }
  return key
}

export function solve(level:Level, restriction:Restriction='all', mode:Mode='rubble_surge') {
  const buckets = Array.from({length:level.waves.length*level.throws},()=>new Map<string,Node>())
  let wins = 0n, best = 0, visited = 0
  function add(s:State, paths:bigint) {
    if (s.result === 'won') {
      wins += paths
      best = Math.max(best,remaining(s))
    }
    if (s.result !== 'playing') return
    const bucket = buckets[s.wave*level.throws-s.throwsLeft]
    const k = key(s)
    const prior = bucket.get(k)
    if (prior) prior.paths += paths
    else bucket.set(k,{state:s, paths})
  }
  add(start(level,mode),1n)
  // Process shallowest wave first, so early ends and exhausted turns merge
  // before expanding the next wave. Count ordered commands, not unique boards.
  for (const bucket of buckets) {
    for (const {state:s,paths} of bucket.values()) {
      visited++
      const step = (a:Action)=>add(resolve(s,a).nextState,paths)
      step({type:'end'})
      for (const from of roads) {
        const height = s.lanes[from].bricks.length
        for (let idx=0;idx<height;idx++) {
          if (restriction === 'topOnly' && idx !== height-1 || restriction === 'noBottom' && idx === 0) continue
          for (const to of roads) {
            if (restriction === 'sameLane' && from !== to) continue
            for (const zone of ['front','back'] as const) {
              if (legal(s,{from,idx},{to,zone})) step({type:'throw',from,idx,to,zone})
            }
          }
        }
      }
    }
    bucket.clear()
  }
  return {wins,best,visited}
}
