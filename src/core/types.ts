export const RULES = '0.2-review.1'
export const roads = [0, 1, 2] as const
export type Road = typeof roads[number]
export type Three<T> = [T, T, T]
export type Brick = 'stone' | 'heavy' | 'bomb'
export type Relic = 'shrapnel' | 'shaped'
export type Enemy = 'skull' | 'ram'
export type Zone = 'front' | 'back'
export type Mode = 'rubble_surge' | 'fixed_one'
export interface Level {
  id: string
  name: string
  blueprint: Three<Brick[]>
  relic?: Relic
  front: Three<Enemy[]>
  waves: Three<Enemy[]>[]
  throws: number
}
export interface Lane { bricks: Brick[]; front: Enemy[]; back: Enemy[] }
export interface State {
  level: Level
  mode: Mode
  wave: number
  throwsLeft: number
  lanes: Three<Lane>
  result: 'playing' | 'won' | 'breach' | 'empty' | 'reinforcements'
}
export interface Source { from: Road; idx: number }
export interface Aim { to: Road; zone: Zone }
export type Throw = Source & Aim & {type: 'throw'}
export type Action = Throw | {type: 'end'}
export type GameEvent =
  | {type:'pull'; lane:Road; idx:number; brick:Brick; cause:'player'|'enemy'}
  | {type:'break'; lane:Road; idx:number; brick:Brick; cause:'player'|'enemy'|'blast'}
  | {type:'blast'; lane:Road; idx:number}
  | {type:'hit'; lane:Road; zone:Zone; enemy:Enemy; cause:'rubble'|'projectile'|'blast'|'splash'}
  | {type:'crash'|'breach'; lane:Road; enemy:Enemy}
  | {type:'advance'; wave:number}
  | {type:'finish'; result:State['result']}
export interface Step {nextState: State; events: GameEvent[]}
