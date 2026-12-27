import { roads, type Level, type State, type GameEvent, type Step, type Action,
  type Mode, type Road, type Zone, type Source, type Aim, type Throw } from './types'
import { pull } from './wall'

export function start(level: Level, mode:Mode='rubble_surge'):State {
  const lane = (i:Road) => ({bricks:[...level.blueprint[i]], front:[...level.front[i]], back:[...level.waves[0][i]]})
  return {level, mode, wave:1, throwsLeft:level.throws, lanes:[lane(0),lane(1),lane(2)], result:'playing'}
}

export const remaining = (s:State) => s.lanes.reduce((n,l)=>n+l.bricks.length,0)

export function legal(s:State, {from,idx}: Source, {to,zone}: Aim) {
  if (s.result !== 'playing' || !Number.isInteger(idx) || !roads.includes(from) || !roads.includes(to)
      || (zone !== 'front' && zone !== 'back')) return false
  const kind = s.lanes[from].bricks[idx]
  const target = s.lanes[to]
  if (!kind || !target[zone].length) return false
  if (zone === 'front') return true
  if (kind === 'heavy') return !target.front.length
  return kind === 'bomb' || idx >= 2
}

function hit(s:State, lane:Road, zone:Zone, cause:Extract<GameEvent,{type:'hit'}>['cause'], events:GameEvent[]) {
  const enemy = s.lanes[lane][zone].shift()
  if (enemy) events.push({type:'hit', lane, zone, enemy, cause})
}

const neighbors = [[1],[0,2],[1]] as const

// A pull finishes its entire collapse before the first explosion. Each queued
// blast consumes one already broken bomb, so a chain cannot revisit a brick.
function extract(s:State, from:Road, idx:number, cause:'player'|'enemy', events:GameEvent[]) {
  const {brick,rubble,blasts} = pull(s,from,idx,cause,events)
  for (const blast of blasts) {
    events.push(blast)
    const {lane} = blast
    while (s.lanes[lane].front.length) hit(s,lane,'front','blast',events)
    if (s.level.relic==='shaped') {
      while (s.lanes[lane].back.length) hit(s,lane,'back','blast',events)
      continue
    }
    for (const adjacent of neighbors[lane]) {
      const wall = s.lanes[adjacent].bricks
      const top = wall.pop()
      if (!top) continue
      events.push({type:'break',lane:adjacent,idx:wall.length,brick:top,cause:'blast'})
      if (top==='bomb') blasts.push({type:'blast',lane:adjacent,idx:wall.length})
    }
  }
  if (rubble) hit(s,from,'front','rubble',events)
  return brick
}

function finish(s:State, result:State['result'], events:GameEvent[]) {
  s.result = result
  events.push({type:'finish', result})
}

function endWave(s:State, events:GameEvent[]) {
  for (const lane of roads) {
    const {front,bricks} = s.lanes[lane]
    while (front.length) {
      const enemy = front.shift()!
      if (!bricks.length) {
        events.push({type:'breach', lane, enemy})
        return finish(s,'breach',events)
      }
      events.push({type:'crash', lane, enemy})
      extract(s,lane,enemy === 'ram' ? 0 : bricks.length-1,'enemy',events)
    }
  }
  if (!remaining(s)) return finish(s,'empty',events)
  if (s.wave === s.level.waves.length) {
    return finish(s,s.lanes.some(l=>l.back.length) ? 'reinforcements' : 'won',events)
  }
  for (const i of roads) {
    const l = s.lanes[i]
    l.front = l.back
    l.back = [...s.level.waves[s.wave][i]]
  }
  s.throwsLeft = s.level.throws
  events.push({type:'advance', wave:++s.wave})
}

export function resolve(state:State, action:Action):Step {
  if (state.result !== 'playing') throw Error('本局已结束')
  if (action.type !== 'end' && (action.type !== 'throw' || !legal(state,action,action))) throw Error('无效投掷')
  const copy = (i:Road) => {
    const l = state.lanes[i]
    return {bricks:l.bricks.slice(),front:l.front.slice(),back:l.back.slice()}
  }
  const s:State = {...state, lanes:[copy(0),copy(1),copy(2)]}
  const events:GameEvent[] = []
  if (action.type === 'end') endWave(s,events)
  else {
    const {from,idx,to,zone} = action
    const brick = extract(s,from,idx,'player',events)
    if (brick === 'stone') hit(s,to,zone,'projectile',events)
    else if (brick === 'bomb') {
      for (let i=0;i<2;i++) hit(s,to,zone,'projectile',events)
      for (const adjacent of neighbors[to]) hit(s,adjacent,zone,'splash',events)
    } else {
      for (let i=0;i<3;i++) hit(s,to,s.lanes[to].front.length ? 'front' : 'back','projectile',events)
    }
    s.throwsLeft--
    if (!remaining(s)) finish(s,'empty',events)
    else if (!s.throwsLeft || s.lanes.every(l=>!l.front.length && !l.back.length)) endWave(s,events)
  }
  return {nextState:s, events}
}

export const resolveThrow = (s:State,a:Throw) => resolve(s,a)
