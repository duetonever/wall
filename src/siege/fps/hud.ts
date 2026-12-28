import type {Road} from '../../core/types'
import {roads} from '../../core/types'
import type {Battle, Enemy} from '../battle'
import {WEAPON_SPECS, type FpsTool, type WeaponId} from '../contracts'
import type {PickResult} from './brickPicker'

export interface FpsHudState {
  activeTool: FpsTool
  locked: boolean
  tacticalMode: boolean
  slowMoEnergy: number
  slowMoActive: boolean
  mode: string
  aimLane: Road
}

const WEAPONS: WeaponId[] = ['ballista', 'oil', 'fire_lance', 'mortar']
const TOOLS: FpsTool[] = ['prybar', ...WEAPONS]
const LANE_NAMES: Record<Road, string> = {0: '左路', 1: '中路', 2: '右路'}
/** Radar lane bearings (CSS rotate degrees, clockwise from +x, screen y down). */
const LANE_ANGLE: Record<Road, number> = {0: 210, 1: 270, 2: 330}
const RADAR_INTERVAL = 100 // 10 Hz

const clamp01 = (n: number) => Math.max(0, Math.min(1, n))

/**
 * Drives every first-person HUD element in siege.html.
 * Every DOM write goes through a key-diff cache so unchanged values never touch the DOM.
 */
export class FpsHud {
  private readonly cache = new Map<string, string>()
  private readonly crosshair: HTMLElement
  private readonly crosshairHint: HTMLElement
  private readonly radarArcs: HTMLElement[]
  private readonly blips: HTMLElement
  private readonly edges: Record<'left' | 'right', HTMLElement>
  private readonly slots = new Map<FpsTool, {root: HTMLElement; small: HTMLElement; cool: HTMLElement | null}>()
  private readonly slowmoBar: HTMLElement
  private readonly slowmoFill: HTMLElement
  private readonly tacticalBadge: HTMLElement
  private readonly lockPrompt: HTMLElement
  private lastRadar = -Infinity

  constructor(private readonly doc: Document = document) {
    const q = <T extends HTMLElement>(selector: string) => {
      const el = doc.querySelector<T>(selector)
      if (!el) throw new Error(`FpsHud: missing ${selector}`)
      return el
    }
    this.crosshair = q('#crosshair')
    this.crosshairHint = q('#crosshairHint')
    this.radarArcs = [0, 1, 2].map(lane =>
      q<HTMLElement>(`#radar .arcs i[data-lane="${lane}"]`))
    this.blips = q('#radar .blips')
    this.edges = {left: q('#edgeAlerts .edge[data-side="left"]'), right: q('#edgeAlerts .edge[data-side="right"]')}
    const slots = q('#heavySlots')
    for (const tool of TOOLS) {
      const root = slots.querySelector<HTMLElement>(`.slot[data-tool="${tool}"]`)
      if (!root) throw new Error(`FpsHud: missing slot ${tool}`)
      const small = root.querySelector<HTMLElement>('small')
      const cool = root.querySelector<HTMLElement>('.cool')
      if (!small || (tool !== 'prybar' && !cool)) throw new Error(`FpsHud: incomplete slot ${tool}`)
      this.slots.set(tool, {root, small, cool})
    }
    this.slowmoBar = q('#slowmoBar')
    this.slowmoFill = q('#slowmoBar .track i')
    this.tacticalBadge = q('#tacticalBadge')
    this.lockPrompt = q('#lockPrompt')
  }

  // --- key-diff primitives -------------------------------------------------

  private setAttr(el: HTMLElement, attr: string, value: string): void {
    const key = `${el.id}|${el.dataset.tool ?? ''}|${attr}`
    if (this.cache.get(key) === value) return
    this.cache.set(key, value)
    if (attr === 'hidden') el.toggleAttribute('hidden', value === '1')
    else if (attr === 'class') el.className = value
    else el.setAttribute(attr, value)
  }

  private setClass(el: HTMLElement, className: string): void {
    this.setAttr(el, 'class', className)
  }

  private setHidden(el: HTMLElement, hidden: boolean): void {
    this.setAttr(el, 'hidden', hidden ? '1' : '0')
  }

  private setText(el: HTMLElement, text: string): void {
    const key = `${el.id}|${el.dataset.side ?? el.dataset.lane ?? el.dataset.tool ?? ''}|text`
    if (this.cache.get(key) === text) return
    this.cache.set(key, text)
    el.textContent = text
  }

  private setStyle(el: HTMLElement, prop: 'width' | 'height', value: string): void {
    const key = `${el.id}|${el.dataset.tool ?? ''}|${prop}`
    if (this.cache.get(key) === value) return
    this.cache.set(key, value)
    el.style.setProperty(prop, value)
  }

  // --- public API ------------------------------------------------------------

  update(battle: Battle, pick: PickResult, state: FpsHudState): void {
    this.updateCrosshair(pick)
    this.updateRadar(battle, state.aimLane)
    this.updateEdgeAlerts(battle, state.aimLane)
    this.updateHeavySlots(battle, state)
    this.setClass(this.slowmoBar, state.slowMoActive ? 'active' : '')
    this.setStyle(this.slowmoFill, 'width', `${Math.round(clamp01(state.slowMoEnergy) * 100)}%`)
    this.setHidden(this.tacticalBadge, !state.tacticalMode)
    const showLock = (state.mode === 'playing' || state.mode === 'trial') && !state.locked && !state.tacticalMode
    this.setHidden(this.lockPrompt, !showLock)
  }

  /** Click a heavy slot (or the prybar slot) to switch tools. Returns an unbind function. */
  bindHeavySlotClicks(onSelect: (tool: FpsTool) => void): () => void {
    const root = this.slots.get('prybar')!.root.parentElement as HTMLElement
    const handler = (event: Event) => {
      const target = event.target as HTMLElement | null
      const slot = target?.closest<HTMLElement>('.slot[data-tool]')
      const tool = slot?.dataset.tool as FpsTool | undefined
      if (!tool || !TOOLS.includes(tool)) return
      event.preventDefault()
      onSelect(tool)
    }
    root.addEventListener('click', handler)
    return () => root.removeEventListener('click', handler)
  }

  // --- crosshair ----------------------------------------------------------------

  private updateCrosshair(pick: PickResult): void {
    let kind = 'safe'
    let hint = ''
    let hintClass = ''

    if (pick.hitType === 'enemy' && pick.enemy) {
      kind = 'enemy'
      hint = this.enemyHint(pick.enemy)
    } else if (pick.hitType === 'brick' && pick.preview) {
      const preview = pick.preview
      if (preview.stressLevel === 'collapse_out') {
        kind = 'collapse_out'
        hint = `外塌 ${preview.outwardCount} 砖 · 预计伤害 ${preview.estimatedDamage}`
        if (preview.triggersCharge) hint += ' · 引爆火药'
        hintClass = 'out'
      } else if (preview.stressLevel === 'collapse_in') {
        kind = 'collapse_in'
        hint = `内塌警示：${preview.inwardCount} 砖向马道坠落，伤及自身`
        hintClass = 'in'
      } else if (preview.stressLevel === 'warn') {
        hint = `普通撬砖：结构吃紧，再抽恐引发坍塌`
      } else {
        hint = '普通撬砖：左键抽出，塌落可砸向来敌'
      }
    } else if (pick.hitType === 'brick') {
      hint = '普通撬砖：左键抽出'
    } else if (pick.aimDepth > .55) {
      hint = '城外目标：连投砖石或切换缺口重武'
    }

    this.setClass(this.crosshair, kind)
    this.setText(this.crosshairHint, hint)
    this.setClass(this.crosshairHint, hintClass)
  }

  private enemyHint(enemy: Enemy): string {
    if (enemy.phase === 'inside') return '贴脸清剿：突入快兵已上马道，立即清除'
    if (enemy.kind === 'sapper' || enemy.kind === 'mantlet') {
      return enemy.phase === 'hold'
        ? `${enemy.kind === 'sapper' ? '工兵' : '盾车'}正在拆墙：撬塌上方砖体或用重武`
        : `${enemy.kind === 'sapper' ? '工兵' : '盾车'}逼近：预抽悬挑/火药砖候敌`
    }
    if (enemy.kind === 'ram') return enemy.progress > .8 ? '攻城锤撞墙在即：撬塌正上方砖体' : '攻城锤逼近：城外连投或重武拦截'
    if (enemy.kind === 'king') return '铁冠王：城外连投或重武，优先触发坍塌'
    if (enemy.shield) return '持盾敌兵：连投或重武可破盾'
    return '城外来敌：连投砖石或切换缺口重武'
  }

  // --- radar --------------------------------------------------------------------

  private updateRadar(battle: Battle, aimLane: Road): void {
    const now = performance.now()
    if (now - this.lastRadar < RADAR_INTERVAL) return
    this.lastRadar = now

    for (const lane of roads) {
      this.setClass(this.radarArcs[lane]!, lane === aimLane ? 'hot' : '')
    }

    const parts: string[] = []
    for (const e of battle.enemies) {
      if (e.hp <= 0) continue
      const angle = LANE_ANGLE[e.lane] * Math.PI / 180
      const radius = e.phase === 'inside' ? 4 : 12 + clamp01(e.progress) * 34
      const x = 50 + Math.cos(angle) * radius / 1.32
      const y = 50 + Math.sin(angle) * radius / 1.32
      const classes = [
        (e.kind === 'ram' || e.kind === 'king' || e.kind === 'mantlet') && e.phase !== 'inside' ? 'ram' : '',
        e.phase === 'inside' ? 'inside' : '',
        e.phase === 'hold' ? 'hold' : ''
      ].filter(Boolean).join(' ')
      parts.push(`<i class="${classes}" style="left:${x.toFixed(1)}%;top:${y.toFixed(1)}%"></i>`)
    }
    const html = parts.join('')
    const key = '#radar|blips|html'
    if (this.cache.get(key) !== html) {
      this.cache.set(key, html)
      this.blips.innerHTML = html
    }
  }

  // --- edge alerts ----------------------------------------------------------------

  private updateEdgeAlerts(battle: Battle, aimLane: Road): void {
    const sides: Record<'left' | 'right', string[]> = {left: [], right: []}
    for (const e of battle.enemies) {
      if (e.hp <= 0 || e.lane === aimLane) continue
      const inside = e.phase === 'inside'
      const heavy = e.kind === 'ram'
      const engineer = e.kind === 'sapper' || e.kind === 'mantlet'
      if (!inside && !heavy && !engineer) continue
      const side = e.lane < aimLane ? 'left' : 'right'
      const label = inside ? '突入' : heavy ? '攻城锤' : e.kind === 'sapper' ? '工兵' : '盾车'
      const text = `${LANE_NAMES[e.lane]}${label}`
      if (!sides[side].includes(text)) sides[side].push(text)
    }
    for (const side of ['left', 'right'] as const) {
      const el = this.edges[side]
      const text = sides[side].join('·')
      this.setText(el, text)
      this.setClass(el, text ? 'edge show' : 'edge')
    }
  }

  // --- heavy slots ------------------------------------------------------------------

  private updateHeavySlots(battle: Battle, state: FpsHudState): void {
    const statuses = battle.getGapWeapons(state.aimLane)
    const byId = new Map(statuses.map(s => [s.weapon, s]))

    for (const tool of TOOLS) {
      const slot = this.slots.get(tool)!
      const active = state.activeTool === tool
      if (tool === 'prybar') {
        if (slot.cool) this.setStyle(slot.cool, 'height', '0%')
        this.setClass(slot.root, `slot unlocked${active ? ' active' : ''}`)
        this.setText(slot.small, active ? '使用中' : '默认')
        continue
      }
      const status = byId.get(tool)
      const spec = WEAPON_SPECS[tool]
      const unlocked = !!status?.unlocked
      const remaining = battle.weaponReady[tool] - battle.frame
      const cooling = remaining > 0
      const pct = cooling ? Math.ceil(remaining / spec.cooldownTicks * 100) : 0

      let classes = 'slot'
      if (!unlocked) classes += ' locked'
      else classes += ' unlocked'
      if (cooling) classes += ' cooling'
      if (active) classes += ' active'
      this.setClass(slot.root, classes)
      if (slot.cool) this.setStyle(slot.cool, 'height', `${pct}%`)

      let text: string
      if (!unlocked) text = '未解锁'
      else if (cooling) text = `${pct}%`
      else if (battle.reserve < spec.reserveCost) text = `缺${spec.reserveCost}余砖`
      else if (status?.gap) text = `豁口 ${status.gap.width}×${status.gap.height}`
      else text = '就绪'
      this.setText(slot.small, text)
    }
  }
}

export default FpsHud
