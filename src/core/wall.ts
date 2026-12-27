import type { Road, State, GameEvent } from './types'

// Operates only on the step's private copy. Slot numbers refer to the pre-pull wall.
export function pull(s: State, lane: Road, idx: number, cause: 'player'|'enemy', events: GameEvent[]) {
  const wall = s.lanes[lane].bricks
  const above = wall.length - idx - 1
  const surge = above >= 3 && s.mode === 'rubble_surge'
  const count = surge ? 2 : Math.min(above, 1)
  const [brick, ...broken] = wall.splice(idx, 1 + count)
  events.push({type:'pull', lane, idx, brick, cause})
  const blasts:Extract<GameEvent,{type:'blast'}>[] = []
  broken.forEach((brick, i) => {
    const slot = idx+i+1
    events.push({type:'break',lane,idx:slot,brick,cause})
    if (brick === 'bomb') blasts.push({type:'blast',lane,idx:slot})
  })
  const rubble = cause === 'player' && (surge || (count>0 && s.level.relic==='shrapnel'))
  return {brick, rubble, blasts}
}
