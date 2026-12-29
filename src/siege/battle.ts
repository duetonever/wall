import {roads, type Road} from '../core/types'
import {restock, size, supply, take, type Block, type Load, type Wall} from './wall'
import {recipe, encode} from './recipe'
import {
  WEAPON_SPECS,
  type BrickCoord,
  type CollapseCluster,
  type CollapsePreview,
  type Element,
  type EnemyPhase,
  type PendingCollapse,
  type RubbleZone,
  type TemplateId,
  type WallStructure,
  type WeaponId
} from './contracts'
import {
  COLLAPSE_WARNING_TICKS,
  createStructure,
  evaluateGapWeapons,
  hasBreachRisk,
  previewCollapse,
  removeBrickAt,
  repairBrickAt,
  setCellElement,
  syncStructureFromWall,
  syncWallFromStructure
} from './structure'

export type Kind = 'skull' | 'guard' | 'runner' | 'ram' | 'king' | 'sapper' | 'mantlet'
export interface Position {lane: Road; progress: number; offset: number}
export interface Spawn extends Position {time: number; kind: Kind; shield?: boolean; summoner?: boolean; summoned?: boolean}
export interface Enemy extends Spawn {
  id: number
  hp: number
  stun: number
  blink: number
  phase?: EnemyPhase
  holdTicks?: number
  held?: boolean
  armorCrack?: number
  insideProgress?: number
  attackTimer?: number
  intruderCounted?: boolean
}
export interface Input {
  aim: Road
  depth?: number
  offset?: number
  fire?: boolean
  combo?: boolean
  targetKing?: boolean
  pull?: BrickCoord
  pullAim?: Road
  weapon?: {lane: Road; id: WeaponId}
  repair?: BrickCoord
  clearInside?: Road
  slowMo?: boolean
}
export interface BattleOptions {
  template?: TemplateId
  structuralMode?: boolean
  elements?: Record<string, Element>
}
export type Perk = 'shards' | 'double' | 'salvage' | 'overhang_heavy' | 'pierce_bolt' | 'blaze_oil' | 'mason_kit'
export interface Flight {load: Load; target: Enemy; start: number; duration: number; combo: boolean; sling?: boolean; echo?: boolean}
export interface Effect {
  kind:
    | 'burst' | 'hit' | 'blast' | 'jump' | 'chip' | 'pierce' | 'stun' | 'push'
    | 'crash' | 'breach' | 'block' | 'pull' | 'freeze' | 'phase'
    | 'crack' | 'collapse' | 'ballista' | 'oil' | 'flame' | 'mortar' | 'intrude' | 'repair'
  at: Position
  from?: Position
  frame: number
  damage?: number
  fatal?: boolean
  bricks?: number
  cluster?: CollapseCluster
  weapon?: WeaponId
  coord?: BrickCoord
}
export interface TacticalStats {
  collapses: number
  crushed: number
  weaponKills: number
  intruders: number
  repairs: number
}
export type DamageSource = 'crash' | 'collapse' | 'weapon' | 'intrude'
export type CollapseCause = 'player' | 'enemy' | 'charge'

export const health: Record<Kind, number> = {skull: 1, runner: 1, guard: 2, ram: 4, king: 22, sapper: 3, mantlet: 4}
const approach: Record<Kind, number> = {skull: 8, guard: 9, runner: 5.8, ram: 10, king: 21, sapper: 10, mantlet: 12}
export const hz = 60
export const blastRange = .225
export const comboFlight = 22
export const heavyStun = 48
export const iceStun = 24
export const iceBase = 72
export const collapseStun = 90
export const armorCrackTicks = 600
export const rubbleTicks = 6 * hz
export const collapseCycles: Record<'sapper' | 'mantlet', number> = {sapper: 180, mantlet: 210}
export const guardHoldTicks = 360
export const guardHoldAt = .88
export const insideTicks = 4 * hz

// All game time is in integer ticks, even when an animation skips a frame.
export class Battle {
  frame = 0
  enemies: Enemy[] = []
  flights: Flight[] = []
  effects: Effect[] = []
  stats = {throws: 0, kills: 0, combos: 0, explosions: 0, damage: 0, lost: 0, breaches: 0, sling: 0, echoes: 0, recovered: 0}
  tacticalStats: TacticalStats = {collapses: 0, crushed: 0, weaponKills: 0, intruders: 0, repairs: 0}
  structure: WallStructure
  template: TemplateId
  pendingCollapses: PendingCollapse[] = []
  rubbleZones: RubbleZone[] = []
  weaponReady: Record<WeaponId, number> = {ballista: 0, oil: 0, fire_lance: 0, mortar: 0}
  tacticalMode = false
  structuralRules = false
  structuralMode = false
  slowMo = false
  // Aggregate input outcomes in simulation ticks only. No pointer paths,
  // key logs, wall-clock timestamps or device information.
  controls = {firstThrow: -1, firstCombo: -1, firing: 0, empty: 0, emptyCombo: 0, coolingCombo: 0}
  get round() {return {...this.stats, controls: {...this.controls}}}
  lastCombo?: {name: string; kills: number; damage: number}
  bestCombo = 0
  crashed = 0
  bossPhase2 = false
  intruderBreaches = 0
  laneStats: [{crashed: number; lost: number; breaches: number}, {crashed: number; lost: number; breaches: number}, {crashed: number; lost: number; breaches: number}] = [
    {crashed: 0, lost: 0, breaches: 0},
    {crashed: 0, lost: 0, breaches: 0},
    {crashed: 0, lost: 0, breaches: 0}
  ]
  prevented = 0
  called = 0
  get nextSummon() {
    for (let i = this.cursor; i < this.schedule.length; i++)
      if (this.schedule[i].summoned) return this.schedule[i]
  }
  volleys: string[] = []
  breachLane?: Road
  nextCombo = 0
  locked?: Road
  result: 'playing' | 'lost' | 'won' = 'playing'
  private cursor = 0
  private nextFire = 0
  private feeding?: Road
  private nextCollapseId = 1
  private breachCache?: {frame: number; lanes: boolean[]}

  constructor(
    public wall: Wall,
    readonly schedule: Spawn[],
    public gate = 5,
    public reserve = 0,
    readonly perks: Perk[] = [],
    options: BattleOptions | TemplateId = {}
  ) {
    const opts: BattleOptions = typeof options === 'string' ? {template: options} : options
    const template = opts.template ?? 'standard'
    // Canceled reinforcements belong to this attempt only.
    this.schedule = [...schedule]
    this.template = template
    this.structure = createStructure(wall, template)
    if (opts.elements) {
      for (const [key, element] of Object.entries(opts.elements)) {
        const [lane, col, row] = key.split(',').map(Number)
        if (lane !== 0 && lane !== 1 && lane !== 2) continue
        setCellElement(this.structure, {lane: lane as Road, col, row}, element)
      }
    }
    this.structuralMode = !!opts.structuralMode || template !== 'standard' || Object.keys(opts.elements ?? {}).length > 0
    this.tacticalMode = this.structuralMode
    if (this.structuralMode && this.perks.includes('mason_kit')) this.reserve += 2
    if (template !== 'standard') {
      // Templates may pre-cut a reserved loophole; keep Wall and structure in lockstep.
      syncWallFromStructure(this.wall, this.structure)
    }
  }
  get arrived() {return this.cursor}
  get remaining() {return this.schedule.length - this.cursor + this.enemies.length}
  get seconds() {return this.frame / hz}
  source(combo = false): Road {
    if (this.locked !== undefined && size(this.wall[this.locked])) return this.locked
    if (!combo && this.feeding !== undefined && size(this.wall[this.feeding])) return this.feeding
    return roads.reduce((a, b) => size(this.wall[a]) >= size(this.wall[b]) ? a : b)
  }
  target(aim: Road, depth = 1, offset?: number) {
    let nearest: Enemy | undefined, best = Infinity
    for (const e of this.enemies) {
      if (e.lane !== aim) continue
      const distance = Math.abs(e.progress - depth) + (offset === undefined ? 0 : .06 * Math.abs(e.offset - offset))
      if (distance < best) {best = distance; nearest = e}
    }
    return nearest
  }
  get cooldown() {return Math.max(0, (this.nextCombo - this.frame) / hz)}
  private shoot(enemy: Enemy, combo: boolean) {
    const from = this.source(combo)
    const load = take(this.wall, from, combo ? 'combo' : 'single')
    if (!load) {
      if (!combo) {
        this.flights.push({
          load: {lane: 1, stack: -1, height: 0, bricks: ['stone']}, sling: true,
          target: enemy, start: this.frame, duration: 18, combo: false
        })
        this.nextFire = this.frame + 66
        this.stats.sling++
      }
      return
    }
    if (combo) {
      if (!this.stats.combos) this.controls.firstCombo = this.frame
      this.nextCombo = this.frame + 4 * hz
      this.stats.combos++
      this.volleys.push(encode(load.bricks))
    } else {
      this.feeding = this.wall[from][load.stack].length ? from : undefined
      this.nextFire = this.frame + 24
      if (!this.stats.throws) this.controls.firstThrow = this.frame
      this.stats.throws++
    }
    // A single released right behind a combination must not overtake its payload.
    const duration = combo ? comboFlight : Math.max(16, this.nextCombo - 4 * hz + 24 - this.frame)
    this.flights.push({load, target: enemy, start: this.frame, duration, combo})
    const beforeReserve = this.reserve
    this.reserve = restock(this.wall, from, load.stack, this.reserve)
    if (this.reserve !== beforeReserve) {
      const col = this.structure[from]?.cells[load.stack]
      if (col) col.fill(null)
      this.breachCache = undefined
    }
    if (!combo && this.perks.includes('double') && this.stats.throws % 4 === 0) {
      this.stats.echoes++
      this.flights.push({load, target: enemy, start: this.frame + 5, duration: 16, combo: false, echo: true})
    }
  }
  private visual(kind: Effect['kind'], at: Position, from?: Position, delay = 0) {
    this.effects.push({kind, at: {...at}, from: from && {...from}, frame: this.frame + delay})
  }
  private hit(e: Enemy, damage: number, delay = 0, opts?: {source?: DamageSource; raw?: boolean; ignoreShield?: boolean; weapon?: WeaponId}) {
    if (e.hp <= 0) return
    const ironShield = this.structuralMode && e.kind === 'king' && !e.summoner &&
      e.hp > Math.floor(health.king * .6) && (e.armorCrack ?? 0) <= 0 &&
      opts?.source !== 'collapse' && opts?.weapon !== 'mortar'
    if (ironShield) {
      damage = Math.max(1, Math.round(damage * .35))
      this.effects.push({kind: 'block', at: {...e}, frame: this.frame + delay})
    }
    if (!opts?.raw && e.kind === 'king' && (e.armorCrack ?? 0) > 0) damage *= 1.5
    this.stats.damage += Math.min(e.hp, damage)
    if (!opts?.ignoreShield) e.shield = false
    e.hp -= damage
    e.blink = 8
    this.effects.push({kind: 'hit', at: {...e}, frame: this.frame + delay, damage, fatal: e.hp <= 0})
    const phase2At = this.structuralMode ? Math.floor(health.king * .6) : Math.floor(health.king / 2)
    if (e.kind === 'king' && !this.bossPhase2 && e.hp > 0 && e.hp <= phase2At) {
      this.bossPhase2 = true
      e.stun = Math.max(e.stun, this.structuralMode ? 36 : 30)
      this.effects.push({kind: 'phase', at: {...e}, frame: this.frame + delay})
      if (this.structuralMode && !e.summoner) {
        // Splice summoned flank runners at `cursor` so pending waves are never skipped
        // and the newly spawned runners can never be re-spawned at the schedule tail.
        for (const lane of [0, 2] as const) {
          const spec: Spawn = {lane, time: this.seconds, progress: .12, offset: 0, kind: 'runner', summoned: true}
          this.schedule.splice(this.cursor, 0, spec)
          this.cursor++
          this.enemies.push(this.makeEnemy(spec))
        }
      }
    }
    if (e.hp <= 0) {
      this.stats.kills++
      if (opts?.source === 'collapse') {
        this.tacticalStats.crushed++
        this.reserve += 1
        if (this.structuralMode && this.perks.includes('overhang_heavy')) this.reserve += 1
      }
      if (opts?.source === 'weapon') this.tacticalStats.weaponKills++
      if (this.structuralMode && (e.kind === 'ram' || e.kind === 'king')) {
        this.reserve += 1
      }
      if (e.summoner) {
        for (let i = this.schedule.length - 1; i >= this.cursor; i--)
          if (this.schedule[i].summoned) this.schedule.splice(i, 1)
      }
      this.enemies.splice(this.enemies.indexOf(e), 1)
      if (this.perks.includes('salvage') && this.stats.kills % 6 === 0) {
        this.reserve += supply(this.wall, 1)
        this.stats.recovered++
      }
    }
  }
  private blast(at: Position, damage: number, delay: number) {
    this.visual('blast', at, undefined, delay)
    this.stats.explosions++
    for (const e of [...this.enemies])
      if (e.lane === at.lane && Math.abs(e.progress - at.progress) < blastRange) this.hit(e, damage, delay)
  }
  private gather(target: Enemy, strength: number) {
    const range = .45 + .15 * (strength - 1)
    for (const e of this.enemies) {
      if (e === target || e.lane !== target.lane || e.kind === 'king' || Math.abs(e.progress - target.progress) >= range) continue
      const from = {...e}
      e.progress = target.progress + (e.progress - target.progress) * .22
      this.visual('pull', e, from)
    }
  }
  private freeze(e: Enemy, ticks: number) {
    e.stun = Math.max(e.stun, ticks)
    this.visual('freeze', e)
  }
  private strike(base: Block, target: Enemy, stun: number, delay: number) {
    if (base === 'ice') this.freeze(target, iceBase)
    if (base === 'magnet') this.gather(target, 1)
    const line = this.enemies.filter(e => e.lane === target.lane)
    line.sort((a, b) => a === target ? -1 : b === target ? 1 : Math.abs(a.progress - target.progress) - Math.abs(b.progress - target.progress))
    const hits = base === 'heavy' ? line.slice(0, 3) : base === 'bomb' ? line.filter(e => Math.abs(e.progress - target.progress) < blastRange) : [target]
    if (stun) for (const e of base === 'bomb' ? hits : [target]) {
      e.stun = Math.max(e.stun, stun * heavyStun)
      this.visual('stun', e, undefined, delay)
    }
    if (base === 'bomb') this.blast(target, 2, delay)
    else for (const [i, e] of hits.entries()) {
      if (i) this.visual('pierce', e, hits[i - 1], delay + i * 2)
      if (base === 'spring') {
        this.visual('push', e, undefined, delay)
        e.progress = Math.max(0, e.progress - (e.kind === 'king' ? .035 : .3))
      }
      this.hit(e, base === 'heavy' ? 2 : 1, delay + i * 2)
    }
    return hits
  }
  private impact(f: Flight) {
    const target = f.target.hp > 0 ? f.target : this.target(f.target.lane, f.target.progress)
    if (!target) {this.visual('burst', f.target); return}
    const {base, extra} = recipe(f.load.bricks)
    if (this.structuralMode && target.shield) {
      this.visual('block', target)
      return
    }
    if (target.shield && !f.combo && base !== 'heavy' && base !== 'bomb') {
      target.shield = false
      this.visual('block', target)
      return
    }
    if (extra.magnet) this.gather(target, extra.magnet)
    if (extra.ice) for (const e of this.enemies)
      if (e.lane === target.lane && Math.abs(e.progress - target.progress) < blastRange) this.freeze(e, iceStun * extra.ice)
    const hits = this.strike(base, target, extra.heavy, 0)
    for (let i = 0; i < extra.bomb; i++) this.blast(hits[i % hits.length], 1, (i + 1) * 4)
    let at = target
    for (let i = 0; i < extra.spring; i++) {
      const next = this.enemies.filter(e => Math.abs(e.lane - at.lane) === 1)
        .sort((a, b) => b.progress - a.progress)[0]
      if (!next) break
      this.visual('jump', next, at, 4 + i * 5)
      this.strike(base, next, 0, 8 + i * 5)
      at = next
    }
    const fragments = extra.stone + (f.combo && this.perks.includes('shards') ? 3 : 0)
    for (let i = 0; i < fragments; i++) {
      const nearest = this.enemies.slice().sort((a, b) => b.progress - a.progress)[0]
      if (!nearest) break
      this.visual('chip', nearest, target, 3 + i)
      this.hit(nearest, 1, 7 + i)
    }
  }

  private makeEnemy(spec: Spawn): Enemy {
    if (spec.kind === 'sapper' || spec.kind === 'mantlet') {
      this.tacticalMode = true
      this.structuralMode = true
    }
    const e: Enemy = {...spec, id: this.cursor, hp: health[spec.kind], stun: 0, blink: 0}
    if (spec.kind === 'guard' || spec.kind === 'sapper' || spec.kind === 'mantlet') e.phase = 'approach'
    if (spec.kind === 'sapper' || spec.kind === 'mantlet') {
      e.attackTimer = 0
      if (spec.shield === undefined) e.shield = true
    }
    return e
  }

  private structureMatchesWall(): boolean {
    for (const lane of roads) {
      const section = this.structure[lane]
      const stacks = this.wall[lane]
      if (!section || !stacks || section.cols !== stacks.length) return false
      for (let col = 0; col < section.cols; col++) {
        const stack = stacks[col]
        if (!stack) return false
        let idx = 0
        for (let row = 0; row < section.rows; row++) {
          const cell = section.cells[col]?.[row]
          if (!cell) continue
          if (idx >= stack.length || cell.kind !== stack[idx]) return false
          idx++
        }
        if (idx !== stack.length) return false
      }
    }
    return true
  }

  /** Keep structure bricks aligned with legacy take()/restock() edits to Wall. */
  private reconcile() {
    if (!this.structureMatchesWall()) {
      syncStructureFromWall(this.structure, this.wall)
      this.breachCache = undefined
    }
  }

  private coordPosition(coord: BrickCoord, progress = .9): Position {
    return {lane: coord.lane, progress, offset: 0}
  }

  pullBrick(coord: BrickCoord, aimLane?: Road, cause: CollapseCause = 'player'): boolean {
    if (this.result !== 'playing') return false
    this.tacticalMode = true
    this.reconcile()
    const section = this.structure[coord.lane]
    const cell = section?.cells[coord.col]?.[coord.row]
    if (!cell) return false
    const preview = previewCollapse(this.structure, coord)
    removeBrickAt(this.structure, {lane: coord.lane, col: coord.col, row: coord.row})
    for (const cluster of preview.clusters) {
      for (const brick of cluster.bricks) {
        removeBrickAt(this.structure, {lane: brick.lane, col: brick.col, row: brick.row})
      }
    }
    syncWallFromStructure(this.wall, this.structure)
    this.breachCache = undefined
    if (preview.clusters.length) {
      // All clusters are queued together: 0.6 s crack warning before impact.
      this.effects.push({kind: 'crack', at: this.coordPosition(coord), frame: this.frame, coord: {...coord}})
      for (const cluster of preview.clusters) {
        this.pendingCollapses.push({
          id: this.nextCollapseId++,
          lane: cluster.lane,
          startFrame: this.frame,
          impactFrame: this.frame + COLLAPSE_WARNING_TICKS,
          cluster,
          sourceCoord: {lane: coord.lane, col: coord.col, row: coord.row},
          cause
        })
      }
      return true
    }
    if (cause === 'player') {
      const lane = aimLane ?? coord.lane
      const target = this.enemies
        .filter(e => e.lane === lane && e.phase !== 'inside')
        .sort((a, b) => b.progress - a.progress)[0]
      if (target) {
        this.flights.push({
          load: {lane: coord.lane, stack: coord.col, height: coord.row, bricks: [cell.kind]},
          target,
          start: this.frame,
          duration: 16,
          combo: false
        })
      }
    }
    return true
  }

  settlePendingCollapses(): void {
    for (const p of [...this.pendingCollapses]) {
      if (!p.settled && this.frame >= p.impactFrame) this.settleCollapse(p)
    }
  }

  private settleCollapse(p: PendingCollapse) {
    if (p.settled) return
    p.settled = true
    this.tacticalMode = true
    this.tacticalStats.collapses++
    const cluster = p.cluster
    const strikesField = cluster.direction === 'outward' || cluster.direction === 'vertical'
    if (strikesField) {
      const center = (cluster.minProgress + cluster.maxProgress) / 2
      const halfWidth = (cluster.maxProgress - cluster.minProgress) *
        (this.structuralMode && this.perks.includes('overhang_heavy') ? 1.18 : 1) / 2
      const minProgress = Math.max(0, center - halfWidth)
      const maxProgress = Math.min(1, center + halfWidth)
      const inZone = this.enemies.filter(e =>
        e.lane === cluster.lane &&
        e.phase !== 'inside' &&
        e.progress >= minProgress - 1e-6 &&
        e.progress <= maxProgress + 1e-6
      )
      for (const e of inZone) {
        if (e.hp <= 0) continue
        // Falling masonry ignores the iron shield and cracks it for follow-up fire.
        const damage = e.kind === 'king' ? Math.max(1, Math.round(cluster.damage * 0.65)) : cluster.damage
        this.hit(e, damage, 0, {source: 'collapse', raw: true})
        if (e.hp > 0) {
          e.stun = Math.max(e.stun, collapseStun)
          if (e.kind === 'king') e.armorCrack = Math.max(e.armorCrack ?? 0, armorCrackTicks)
        }
      }
      this.rubbleZones.push({
        lane: cluster.lane,
        minProgress,
        maxProgress,
        untilFrame: this.frame + rubbleTicks,
        kind: 'rubble',
        startFrame: this.frame
      })
    }
    this.effects.push({
      kind: 'collapse',
      at: {lane: cluster.lane, progress: (cluster.minProgress + cluster.maxProgress) / 2, offset: 0},
      frame: this.frame,
      damage: cluster.damage,
      cluster
    })
    this.pendingCollapses = this.pendingCollapses.filter(x => x !== p)
  }

  weaponCooldown(id: WeaponId): number {
    return WEAPON_SPECS[id].cooldownTicks -
      (this.structuralMode && id === 'ballista' && this.perks.includes('pierce_bolt') ? 24 : 0)
  }

  fireHeavyWeapon(lane: Road, id: WeaponId): boolean {
    if (this.result !== 'playing') return false
    this.tacticalMode = true
    this.reconcile()
    const spec = WEAPON_SPECS[id]
    const status = evaluateGapWeapons(this.structure[lane]).find(w => w.weapon === id)
    if (!status?.unlocked) return false
    if (this.frame < this.weaponReady[id]) return false
    if (this.reserve < spec.reserveCost) return false
    this.reserve -= spec.reserveCost
    this.weaponReady[id] = this.frame + this.weaponCooldown(id)
    const at = (progress: number): Position => ({lane, progress, offset: 0})
    const blaze = this.structuralMode && this.perks.includes('blaze_oil')
    const burnTicks = rubbleTicks + (blaze ? 3 * hz : 0)
    const impactBonus = blaze ? 1 : 0

    if (id === 'ballista') {
      this.effects.push({kind: 'ballista', at: at(.62), frame: this.frame, weapon: id})
      const priority = (e: Enemy): number =>
        (e.kind === 'sapper' || e.kind === 'mantlet' || e.kind === 'ram' || e.kind === 'king' || !!e.shield) ? 1 : 0
      const targets = this.enemies
        .filter(e => e.lane === lane && e.phase !== 'inside')
        .sort((a, b) => priority(b) - priority(a) || b.progress - a.progress)
        .slice(0, this.structuralMode && this.perks.includes('pierce_bolt') ? 3 : 2)
      for (const e of targets) this.hit(e, 4, 0, {source: 'weapon', weapon: id})
    } else if (id === 'oil') {
      this.effects.push({kind: 'oil', at: at(.9), frame: this.frame, weapon: id})
      this.rubbleZones.push({
        lane,
        minProgress: .65,
        maxProgress: 1,
        untilFrame: this.frame + burnTicks,
        kind: 'oil',
        startFrame: this.frame
      })
      const targets = this.enemies
        .filter(e => e.lane === lane && e.phase !== 'inside' && e.progress >= .65 - 1e-9 && e.progress <= 1 + 1e-9)
        .sort((a, b) => b.progress - a.progress)
      for (const e of targets) this.hit(e, 3 + impactBonus, 0, {source: 'weapon', ignoreShield: true, weapon: id})
    } else if (id === 'fire_lance') {
      this.effects.push({kind: 'flame', at: at(.78), frame: this.frame, weapon: id})
      this.rubbleZones.push({
        lane,
        minProgress: .45,
        maxProgress: 1,
        untilFrame: this.frame + burnTicks,
        kind: 'oil',
        startFrame: this.frame
      })
      const targets = this.enemies
        .filter(e => e.lane === lane && e.phase !== 'inside' && e.progress >= .45 - 1e-9 && e.progress <= 1 + 1e-9)
        .sort((a, b) => b.progress - a.progress)
      for (const e of targets) this.hit(e, 4 + impactBonus, 0, {source: 'weapon', weapon: id})
      const charges: BrickCoord[] = []
      const section = this.structure[lane]
      for (let col = 0; col < section.cols; col++) {
        for (let row = 0; row < section.rows; row++) {
          if (section.cells[col]?.[row]?.element === 'charge') charges.push({lane, col, row})
        }
      }
      for (const coord of charges) this.pullBrick(coord, lane, 'charge')
    } else {
      // mortar: densest mid/far cluster, knockback + stun + crater + shakes down overhangs
      const laneEnemies = this.enemies.filter(e => e.lane === lane && e.phase !== 'inside')
      const candidates = laneEnemies
      let anchor = .55
      if (candidates.length) {
        let best = -1
        for (const c of candidates) {
          const density = laneEnemies.filter(e => Math.abs(e.progress - c.progress) <= .30).length
          if (density > best) {best = density; anchor = c.progress}
        }
      }
      this.effects.push({kind: 'mortar', at: at(anchor), frame: this.frame, weapon: id})
      const targets = laneEnemies
        .filter(e => Math.abs(e.progress - anchor) <= .30)
        .sort((a, b) => b.progress - a.progress)
      for (const e of targets) {
        this.hit(e, 5, 0, {source: 'weapon', weapon: id})
        if (e.hp > 0) {
          if (this.structuralMode && e.kind === 'king') e.armorCrack = Math.max(e.armorCrack ?? 0, armorCrackTicks)
          e.progress = Math.max(0, e.progress - .22)
          e.stun = Math.max(e.stun, 75)
          this.visual('push', e)
        }
      }
      this.rubbleZones.push({
        lane,
        minProgress: Math.max(0, anchor - .30),
        maxProgress: Math.min(1, anchor + .30),
        untilFrame: this.frame + rubbleTicks,
        kind: 'crater',
        startFrame: this.frame
      })
      const overhangs: BrickCoord[] = []
      const section = this.structure[lane]
      for (let col = 0; col < section.cols; col++) {
        for (let row = 0; row < section.rows; row++) {
          if (section.cells[col]?.[row]?.element === 'overhang') overhangs.push({lane, col, row})
        }
      }
      for (const coord of overhangs) this.pullBrick(coord, lane, 'charge')
    }
    return true
  }

  repairBrick(coord: BrickCoord): boolean {
    if (this.result !== 'playing') return false
    this.tacticalMode = true
    this.reconcile()
    if (this.reserve <= 0) return false
    const breachRisk = this.structuralMode && this.laneBreachRisk(coord.lane)
    if (!repairBrickAt(this.structure, coord, 'stone', 'plain')) return false
    this.reserve--
    syncWallFromStructure(this.wall, this.structure)
    this.breachCache = undefined
    this.tacticalStats.repairs++
    // Alternate qualifying refunds: exactly 50% over a repair sequence while
    // keeping the fixed-step simulation and replays fully deterministic.
    if (breachRisk && this.perks.includes('mason_kit') && this.tacticalStats.repairs % 2 === 0) this.reserve++
    this.effects.push({kind: 'repair', at: this.coordPosition(coord), frame: this.frame, coord: {...coord}})
    return true
  }

  clearInside(lane: Road): boolean {
    if (this.result !== 'playing') return false
    const intruders = this.enemies
      .filter(e => e.lane === lane && e.phase === 'inside')
      .sort((a, b) => (b.insideProgress ?? 0) - (a.insideProgress ?? 0))
    let cleared = false
    for (const e of intruders) {
      if (e.hp <= 0) continue
      this.hit(e, e.hp, 0, {source: 'intrude'})
      cleared = true
    }
    return cleared
  }

  getGapWeapons(lane: Road) {
    this.reconcile()
    return evaluateGapWeapons(this.structure[lane])
  }

  getPreview(coord: BrickCoord): CollapsePreview {
    this.reconcile()
    const preview = previewCollapse(this.structure, coord)
    if (this.structuralMode && this.perks.includes('overhang_heavy')) {
      for (const cluster of preview.clusters) {
        const center = (cluster.minProgress + cluster.maxProgress) / 2
        const halfWidth = (cluster.maxProgress - cluster.minProgress) * 1.18 / 2
        cluster.minProgress = Math.max(0, center - halfWidth)
        cluster.maxProgress = Math.min(1, center + halfWidth)
      }
    }
    return preview
  }

  private laneBreachRisk(lane: Road) {
    if (!this.structuralMode && !this.structuralRules) return false
    if (!this.breachCache || this.breachCache.frame !== this.frame) {
      this.reconcile()
      const lanes = roads.map(l => hasBreachRisk(this.structure[l]))
      this.breachCache = {frame: this.frame, lanes}
    }
    return this.breachCache.lanes[lane]
  }

  private preburiedTarget(lane: Road): BrickCoord | undefined {
    const section = this.structure[lane]
    // Prefer a charge brick: pulling it detonates the chain.
    for (let col = section.cols - 1; col >= 0; col--) {
      for (let row = 0; row < section.rows; row++) {
        if (section.cells[col]?.[row]?.element === 'charge') return {lane, col, row}
      }
    }
    // Otherwise strike the support directly beneath an overhang block.
    for (let col = section.cols - 1; col >= 0; col--) {
      for (let row = 0; row < section.rows - 1; row++) {
        const cell = section.cells[col]?.[row]
        if (!cell) continue
        if (section.cells[col]?.[row + 1]?.element !== 'overhang') continue
        // Prefer the keystone support, otherwise whatever brick holds the block.
        if (cell.element === 'keystone') return {lane, col, row}
        return {lane, col, row}
      }
    }
    return undefined
  }

  private enemyBreachWall(e: Enemy): boolean {
    this.reconcile()
    const section = this.structure[e.lane]
    if (e.kind === 'sapper') {
      // Peel the outermost masonry column from the top.
      for (let col = section.cols - 1; col >= 0; col--) {
        for (let row = section.rows - 1; row >= 0; row--) {
          if (section.cells[col]?.[row]) {
            this.pullBrick({lane: e.lane, col, row}, e.lane, 'enemy')
            return true
          }
        }
      }
    } else if (e.kind === 'mantlet') {
      // Pound the highest brick on the lane.
      let best: BrickCoord | undefined
      let bestRow = -1
      for (let col = 0; col < section.cols; col++) {
        for (let row = section.rows - 1; row >= 0; row--) {
          if (section.cells[col]?.[row]) {
            if (row > bestRow) {bestRow = row; best = {lane: e.lane, col, row}}
            break
          }
        }
      }
      if (best) {
        this.pullBrick(best, e.lane, 'enemy')
        return true
      }
    }
    return false
  }

  private slowFactor(e: Enemy) {
    let factor = 1
    for (const z of this.rubbleZones) {
      if (z.lane !== e.lane || z.untilFrame <= this.frame) continue
      if (e.progress >= z.minProgress && e.progress <= z.maxProgress) {
        factor = Math.min(factor, z.kind === 'oil' ? .55 : .65)
      }
    }
    return factor
  }

  private burnZones() {
    if (this.rubbleZones.length) this.rubbleZones = this.rubbleZones.filter(z => z.untilFrame > this.frame)
    for (const z of this.rubbleZones) {
      if (z.kind !== 'oil') continue
      const start = z.startFrame ?? (z.untilFrame - rubbleTicks)
      const elapsed = this.frame - start
      if (elapsed <= 0 || elapsed % 60 !== 0) continue
      for (const e of [...this.enemies]) {
        if (e.lane !== z.lane || e.phase === 'inside' || e.hp <= 0) continue
        if (e.progress < z.minProgress || e.progress > z.maxProgress) continue
        this.hit(e, 1, 0, {source: 'weapon', ignoreShield: true})
      }
    }
  }

  private countIntruder(e: Enemy): void {
    if (e.intruderCounted) return
    e.intruderCounted = true
    this.tacticalStats.intruders++
  }

  private march() {
    const tactical = this.structuralMode || this.structuralRules
    for (const e of [...this.enemies]) {
      if (e.blink) e.blink--
      if (e.armorCrack) e.armorCrack--
      if (e.phase === 'inside') {
        if (e.stun) {e.stun--; continue}
        e.insideProgress = (e.insideProgress ?? 0) + 1 / insideTicks
        if (e.insideProgress < 1) continue
        this.countIntruder(e)
        this.intruderBreaches++
        this.gate--
        this.stats.breaches++
        this.laneStats[e.lane].breaches++
        this.breachLane = e.lane
        this.effects.push({kind: 'breach', at: {...e}, frame: this.frame})
        e.hp = 0
        this.enemies.splice(this.enemies.indexOf(e), 1)
        this.crashed++
        this.laneStats[e.lane].crashed++
        if (this.gate <= 0) {this.result = 'lost'; return}
        continue
      }
      if (e.stun) {e.stun--; continue}

      if (e.kind === 'guard' && tactical) {
        if (e.phase === 'hold') {
          if ((e.holdTicks ?? 0) > 0) {
            e.holdTicks = (e.holdTicks ?? 0) - 1
            continue
          }
          e.phase = 'approach'
        }
      }

      const slow = this.slowFactor(e)
      const phaseSpeed = this.structuralMode && e.kind === 'king' && this.bossPhase2 ? 1.25 : 1
      const step = (1 / (approach[e.kind] * hz)) * slow * phaseSpeed

      if (e.kind === 'sapper' || e.kind === 'mantlet') {
        const stop = e.kind === 'sapper' ? .58 : .42
        this.reconcile()
        const section = this.structure[e.lane]
        let hasWall = false
        for (let col = 0; col < section.cols && !hasWall; col++) {
          for (let row = 0; row < section.rows; row++) {
            if (section.cells[col]?.[row]) {hasWall = true; break}
          }
        }
        if (hasWall) {
          if (e.phase === 'hold') {
            if (e.progress < stop) {
              e.phase = 'approach'
            } else {
              e.attackTimer = (e.attackTimer ?? 0) + 1
              if (e.attackTimer >= collapseCycles[e.kind]) {
                e.attackTimer = 0
                this.enemyBreachWall(e)
              }
              continue
            }
          }
          if (e.progress <= stop && e.progress + step >= stop) {
            e.progress = stop
            e.phase = 'hold'
            e.attackTimer = 0
            continue
          }
          if (e.progress < stop) {
            e.progress += step
            continue
          }
        } else if (e.phase === 'hold') {
          e.phase = 'approach'
        }
      }

      if (e.kind === 'guard' && tactical && !e.held && e.phase !== 'hold' && e.progress < guardHoldAt && e.progress + step >= guardHoldAt) {
        e.progress = guardHoldAt
        e.phase = 'hold'
        e.holdTicks = guardHoldTicks
        e.held = true
        continue
      }

      e.progress += step

      if (e.kind === 'runner' && e.progress >= 1 && this.laneBreachRisk(e.lane)) {
        e.phase = 'inside'
        e.insideProgress = 0
        e.progress = 1
        this.countIntruder(e)
        this.visual('intrude', e)
        continue
      }

      if (e.progress < 1) continue

      if (e.kind === 'ram' && tactical) {
        this.reconcile()
        const preburied = this.preburiedTarget(e.lane)
        if (preburied) {
          this.pullBrick(preburied, e.lane, 'enemy')
          // Keep the ram inside the collapse crush zone during the crack warning.
          e.progress = .88
          e.stun = 24
          continue
        }
      }

      const heavy = e.kind === 'ram' || e.kind === 'king'
      const load = take(this.wall, e.lane, heavy ? 'combo' : 'crash')
      if (load) {
        this.stats.lost += load.bricks.length
        this.laneStats[e.lane].lost += load.bricks.length
        const beforeReserve = this.reserve
        this.reserve = restock(this.wall, e.lane, load.stack, this.reserve)
        if (this.reserve !== beforeReserve) {
          const col = this.structure[e.lane]?.cells[load.stack]
          if (col) col.fill(null)
          this.breachCache = undefined
        }
        this.effects.push({kind: 'crash', at: {...e}, frame: this.frame, bricks: load.bricks.length})
      } else {
        this.gate--
        this.stats.breaches++
        this.laneStats[e.lane].breaches++
        this.breachLane = e.lane
        this.visual('breach', e)
        if (this.gate <= 0) {this.result = 'lost'; return}
        // Push back trailing enemies on the breached lane so a cluster cannot one-shot multiple gate HP in one beat.
        for (const other of this.enemies) {
          if (other !== e && other.lane === e.lane && other.progress < 1 && other.progress >= .72) {
            other.progress = Math.max(0, other.progress - .22)
            other.stun = Math.max(other.stun, 24)
            if (other.kind === 'guard' && other.phase === 'hold') {
              other.phase = 'approach'
              other.holdTicks = 0
              other.held = true
            }
            this.visual('push', other)
          }
        }
      }
      if (heavy) {
        e.progress = e.kind === 'king' ? .76 : .72
        e.stun = 24
      } else {
        this.crashed++
        this.laneStats[e.lane].crashed++
        e.hp = 0
        this.enemies.splice(this.enemies.indexOf(e), 1)
      }
    }
  }

  tick(input: Input) {
    if (this.result !== 'playing') return
    this.slowMo = !!input.slowMo
    while (this.cursor < this.schedule.length && this.schedule[this.cursor].time <= this.seconds) {
      const spec = this.schedule[this.cursor]
      // The frost queen's reinforcements fail if she is dead or controlled.
      if (spec.summoned && !this.enemies.some(e => e.summoner && !e.stun)) {
        this.prevented++
        this.schedule.splice(this.cursor, 1)
        continue
      }
      if (spec.summoned) this.called++
      this.cursor++
      this.enemies.push(this.makeEnemy(spec))
    }
    if (input.pull) this.pullBrick(input.pull, input.pullAim ?? input.aim, 'player')
    if (input.weapon) this.fireHeavyWeapon(input.weapon.lane, input.weapon.id)
    if (input.repair) this.repairBrick(input.repair)
    if (input.clearInside !== undefined) this.clearInside(input.clearInside)
    this.settlePendingCollapses()
    for (const f of this.flights) {
      if (this.frame < f.start + f.duration) continue
      const {kills, damage} = this.stats
      this.impact(f)
      if (f.combo) this.lastCombo = {
        name: recipe(f.load.bricks).name,
        kills: this.stats.kills - kills,
        damage: this.stats.damage - damage
      }
      if (f.combo) this.bestCombo = Math.max(this.bestCombo, this.stats.kills - kills)
    }
    this.flights = this.flights.filter(f => this.frame < f.start + f.duration)
    if (!this.structuralMode) {
      if (input.fire) {
        this.controls.firing++
        if (!this.enemies.some(e => e.lane === input.aim)) this.controls.empty++
      }
      const combo = !!input.combo && this.frame >= this.nextCombo
      if (combo || input.fire && this.frame >= this.nextFire) {
        const e = combo && input.targetKing
          ? this.enemies.find(enemy => enemy.kind === 'king' && enemy.lane === input.aim)
          : this.target(input.aim, input.depth, input.offset)
        if (e) this.shoot(e, combo)
      }
    }
    this.burnZones()
    this.march()
    if (this.result === 'playing' && !this.enemies.length && this.cursor === this.schedule.length && !this.flights.length && !this.pendingCollapses.length) this.result = 'won'
    this.frame++
    // Delayed chip and bounce effects aren't necessarily in frame order.
    if (this.effects.some(f => this.frame - f.frame > 90))
      this.effects = this.effects.filter(f => this.frame - f.frame <= 90)
  }
}