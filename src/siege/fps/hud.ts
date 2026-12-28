import type {Road} from '../../core/types'
import {roads} from '../../core/types'
import {health, type Battle, type Enemy} from '../battle'
import {ELEMENT_NAMES, WEAPON_SPECS, type FpsTool, type WeaponId} from '../contracts'
import {hasBreachRisk} from '../structure'
import type {PickResult} from './brickPicker'

export interface FpsHudState {
  activeTool: FpsTool
  locked: boolean
  lockUnsupported?: boolean
  hasInteractedUnlocked?: boolean
  tacticalMode: boolean
  introOverview?: boolean
  modalOpen?: boolean
  slowMoEnergy: number
  slowMoActive: boolean
  mode: string
  readyLabel?: string
  aimLane: Road
  playerX?: number
  playerYaw?: number
}

const WEAPONS: WeaponId[] = ['ballista', 'oil', 'fire_lance', 'mortar']
const TOOLS: FpsTool[] = ['prybar', ...WEAPONS]
const LANE_NAMES: Record<Road, string> = {0: '左路', 1: '中路', 2: '右路'}
const MINIMAP_INTERVAL = 80 // ~12.5 Hz

const clamp01 = (n: number) => Math.max(0, Math.min(1, n))

/**
 * Pure helper mapping enemy approach progress [0..1] to top-down minimap Y% inside
 * the battlefield band (6% far spawn -> 68% wall foot). Strictly monotonic downward.
 */
export function minimapEnemyY(progress: number, phase?: Enemy['phase'], insideProgress = 0): number {
  if (phase === 'inside') return 78 + clamp01(insideProgress) * 16
  return 6 + clamp01(progress) * 62
}

/** Pure helper mapping lane + horizontal offset to minimap X%. */
export function minimapEnemyX(lane: Road, offset = 0): number {
  const laneCenter = (lane + .5) / 3 * 100
  return Math.max(5, Math.min(95, laneCenter + offset * 4.5))
}

/** Runners in this band are within the final ~3.5 s tactical reaction window. */
export function preIntrusionLanes(battle: Battle): Road[] {
  if (!battle.structuralMode) return []
  return roads.filter(lane =>
    hasBreachRisk(battle.structure[lane]) &&
    battle.enemies.some(e => e.kind === 'runner' && e.hp > 0 && e.phase !== 'inside' &&
      e.lane === lane && e.progress >= .45 && e.progress < .96)
  )
}

/**
 * Drives every first-person HUD element in siege.html.
 * Uses a WeakMap keyed by HTMLElement instance so sibling elements can never collide.
 */
export class FpsHud {
  private readonly cache = new WeakMap<HTMLElement, Map<string, string>>()
  private readonly crosshair: HTMLElement
  private readonly crosshairHint: HTMLElement
  private readonly hitmarker: HTMLElement | null
  private readonly radar: HTMLElement
  private readonly minimapField: HTMLElement
  private readonly minimapWalls: HTMLElement
  private readonly minimapPlayer: HTMLElement
  private readonly minimapZones: HTMLElement
  private readonly minimapBlips: HTMLElement
  private readonly minimapThreats: HTMLElement
  private readonly minimapHeader: HTMLElement
  private readonly edges: Record<'left' | 'right', HTMLElement>
  private readonly slots = new Map<FpsTool, {root: HTMLElement; small: HTMLElement; cool: HTMLElement | null}>()
  private readonly slowmoBar: HTMLElement
  private readonly slowmoFill: HTMLElement
  private readonly tacticalBadge: HTMLElement
  private readonly lockPrompt: HTMLElement
  private readonly attackBtn: HTMLButtonElement | null
  private lastRadar = -Infinity
  private collapsed = false

  constructor(private readonly doc: Document = document) {
    const q = <T extends HTMLElement>(selector: string) => {
      const el = doc.querySelector<T>(selector)
      if (!el) throw new Error(`FpsHud: missing ${selector}`)
      return el
    }
    this.crosshair = q('#crosshair')
    this.crosshairHint = q('#crosshairHint')
    this.hitmarker = doc.querySelector<HTMLElement>('#hitmarker')
    this.radar = q('#radar')
    this.minimapHeader = q('#radar header span')
    this.minimapField = q('#radar .mmField')
    this.minimapWalls = q('#radar .mmWalls')
    this.minimapPlayer = q('#radar .mmPlayer')
    this.minimapZones = q('#radar .mmZones')
    this.minimapBlips = q('#radar .blips')
    this.minimapThreats = q('#radar .mmThreats')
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
    this.attackBtn = doc.querySelector<HTMLButtonElement>('#attack')
  }

  // --- WeakMap key-diff primitives (collision-free) -------------------------

  private slotCache(el: HTMLElement): Map<string, string> {
    let map = this.cache.get(el)
    if (!map) {
      map = new Map()
      this.cache.set(el, map)
    }
    return map
  }

  private setAttr(el: HTMLElement, attr: string, value: string): void {
    const map = this.slotCache(el)
    if (map.get(attr) === value) return
    map.set(attr, value)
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
    const map = this.slotCache(el)
    if (map.get('text') === text) return
    map.set('text', text)
    el.textContent = text
  }

  private setHtml(el: HTMLElement, html: string): void {
    const map = this.slotCache(el)
    if (map.get('html') === html) return
    map.set('html', html)
    el.innerHTML = html
  }

  private setStyle(el: HTMLElement, prop: 'width' | 'height' | 'left' | 'transform', value: string): void {
    const map = this.slotCache(el)
    const key = `style:${prop}`
    if (map.get(key) === value) return
    map.set(key, value)
    el.style.setProperty(prop, value)
  }

  // --- public API ------------------------------------------------------------

  toggleMinimap(): void {
    this.collapsed = !this.collapsed
    this.radar.classList.toggle('collapsed', this.collapsed)
    this.setText(this.minimapHeader, this.collapsed ? '小地图 (M)' : '三路战术图 · M')
  }

  triggerHitmarker(kind: 'hit' | 'crit' | 'kill'): void {
    const el = this.hitmarker
    if (!el) return
    el.className = ''
    // Force reflow when available so rapid hits restart the pop animation.
    if (typeof (el as {offsetWidth?: number}).offsetWidth === 'number') void el.offsetWidth
    el.className = `show ${kind}`
  }

  updateBoss(battle: Battle): void {
    const root = this.doc.querySelector<HTMLElement>('#boss')
    if (!root) return
    const king = battle.enemies.find(e => e.kind === 'king' && e.hp > 0)
    this.setHidden(root, !king)
    if (!king) return
    const next = king.summoner ? battle.nextSummon : undefined
    const title = root.querySelector<HTMLElement>('b')
    const life = root.querySelector<HTMLElement>('strong')
    const fill = root.querySelector<HTMLElement>('.track i')
    if (title) title.textContent = (king.summoner ? '霜冠王' : '铁冠王') +
      (next ? ` · ${LANE_NAMES[next.lane]}召唤 ${Math.max(0, next.time - battle.seconds).toFixed(1)}s` : '')
    if (life) life.textContent = `${Math.max(0, king.hp)} / ${health.king}`
    if (fill) fill.style.width = `${Math.max(0, Math.min(100, king.hp / health.king * 100))}%`
    root.classList.toggle('phase2', battle.structuralMode && battle.bossPhase2)
    const phase = root.querySelector<HTMLElement>('.bossPhase')
    if (phase) {
      this.setHidden(phase, !battle.structuralMode)
      this.setText(phase, battle.bossPhase2 ? '二阶段·狂暴破门' : '一阶段·举盾减伤')
    }
    const crack = root.querySelector<HTMLElement>('.bossCrack')
    if (crack) {
      const ticks = battle.structuralMode ? king.armorCrack ?? 0 : 0
      this.setHidden(crack, ticks <= 0)
      this.setText(crack, `破甲 ×1.5 (${(ticks / 60).toFixed(1)}s)`)
    }
  }

  update(battle: Battle, pick: PickResult, state: FpsHudState): void {
    const hideCrosshair = state.tacticalMode || !!state.modalOpen || !!state.introOverview
    this.setHidden(this.crosshair, hideCrosshair)
    this.setHidden(this.crosshairHint, hideCrosshair)
    if (!hideCrosshair) this.updateCrosshair(battle, pick)

    this.updateMinimap(battle, pick, state)
    this.updateEdgeAlerts(battle, state.aimLane)
    this.updateHeavySlots(battle, state)

    this.setClass(this.slowmoBar, state.slowMoActive ? 'active' : '')
    this.setHidden(this.slowmoBar, !!state.introOverview || !!state.modalOpen)
    this.setStyle(this.slowmoFill, 'width', `${Math.round(clamp01(state.slowMoEnergy) * 100)}%`)
    this.setHidden(this.tacticalBadge, !state.tacticalMode)

    const inActivePlay = state.mode === 'playing' || state.mode === 'trial'
    const hideLock = !inActivePlay || state.locked || state.tacticalMode || !!state.modalOpen || !!state.introOverview
    this.setHidden(this.lockPrompt, hideLock)
    if (!hideLock) {
      const unlockedPill = !!state.lockUnsupported || !!state.hasInteractedUnlocked
      this.setClass(this.lockPrompt, unlockedPill ? 'compact' : '')
      if (unlockedPill) {
        this.setHtml(this.lockPrompt, '<b>无锁模式</b><span>拖拽/方向键转向</span>')
      } else {
        this.setHtml(this.lockPrompt, '<b>点击画面锁定准星</b><span>WASD 巡防 · 左键撬砖 · 右键重武 · C 探头 · Q 慢放</span>')
      }
    }
    if (this.attackBtn) {
      if (state.mode === 'playing') {
        this.updateAttackButton(battle, state)
      } else {
        this.cache.delete(this.attackBtn)
        if (state.mode === 'ready') {
          const readyLabel = state.readyLabel ?? '开始迎战'
          if (!this.attackBtn.textContent?.includes(readyLabel)) {
            this.attackBtn.textContent = readyLabel
          }
          this.attackBtn.classList.toggle('waiting', false)
          this.attackBtn.disabled = false
        }
      }
    }
  }

  private updateAttackButton(battle: Battle, state: FpsHudState): void {
    const btn = this.attackBtn!
    if (btn.dataset) delete btn.dataset.content
    const statuses = battle.getGapWeapons(state.aimLane)
    const active = state.activeTool !== 'prybar' ? statuses.find(s => s.weapon === state.activeTool) : undefined
    const bestReady = statuses.find(s => s.unlocked && battle.frame >= battle.weaponReady[s.weapon] && battle.reserve >= WEAPON_SPECS[s.weapon].reserveCost)
    const chosen = active?.unlocked ? active : (bestReady ?? statuses.find(s => s.unlocked))
    const labels: Record<WeaponId, string> = {
      ballista: '发射床弩',
      oil: '倾倒滚油',
      fire_lance: '喷射烈焰',
      mortar: '发射臼炮'
    }
    if (!chosen) {
      this.setText(btn, '撬砖开孔')
      btn.classList.toggle('waiting', false)
      btn.disabled = true
      return
    }
    const spec = WEAPON_SPECS[chosen.weapon]
    const remaining = battle.weaponReady[chosen.weapon] - battle.frame
    if (remaining > 0) {
      this.setText(btn, `${labels[chosen.weapon]} ${(remaining / 60).toFixed(1)}s`)
      btn.classList.toggle('waiting', true)
      btn.style.setProperty('--cool', `${Math.round((1 - remaining / battle.weaponCooldown(chosen.weapon)) * 100)}%`)
      btn.disabled = true
    } else {
      this.setText(btn, labels[chosen.weapon])
      btn.classList.toggle('waiting', false)
      btn.disabled = false
    }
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

  private updateCrosshair(battle: Battle, pick: PickResult): void {
    let kind = 'safe'
    let hint = ''
    let hintClass = ''

    if (pick.hitType === 'enemy' && pick.enemy) {
      kind = 'enemy'
      hint = this.enemyHint(pick.enemy)
    } else if (pick.hitType === 'brick' && pick.brick && pick.preview) {
      const cell = battle.structure[pick.brick.lane]?.cells[pick.brick.col]?.[pick.brick.row]
      const tag = cell && cell.element !== 'plain' ? `[${ELEMENT_NAMES[cell.element]}] ` : ''
      const preview = pick.preview
      if (preview.stressLevel === 'collapse_out') {
        kind = 'collapse_out'
        hint = `${tag}外塌 ${preview.outwardCount} 砖 · 预计伤害 ${preview.estimatedDamage}`
        if (preview.triggersCharge) hint += ' · 引爆火药'
        hintClass = 'out'
      } else if (preview.stressLevel === 'collapse_in') {
        kind = 'collapse_in'
        hint = `${tag}内塌警示：${preview.inwardCount} 砖向马道坠落`
        hintClass = 'in'
      } else if (preview.stressLevel === 'warn') {
        hint = `${tag}撬砖预警：结构吃紧，再抽恐引发坍塌`
      } else if (cell?.element === 'overhang') {
        hint = `${tag}抽断下方楔石可外塌砸敌`
      } else if (cell?.element === 'pier') {
        hint = `${tag}承重柱 · 左键撬除可拆开旁侧支撑`
      } else {
        hint = `${tag}普通撬砖：左键抽出开缺口`
      }
    } else if (pick.hitType === 'brick') {
      hint = '普通撬砖：左键抽出'
    } else if (pick.aimDepth > .55) {
      hint = '城外目标：连投砖石或按右键/F 发重武'
    }

    this.setClass(this.crosshair, kind)
    this.setText(this.crosshairHint, hint)
    this.setClass(this.crosshairHint, hintClass)
  }

  private enemyHint(enemy: Enemy): string {
    if (enemy.phase === 'inside') return '贴脸清剿：突入快兵已上马道，左键清除'
    if (enemy.kind === 'sapper' || enemy.kind === 'mantlet') {
      return enemy.phase === 'hold'
        ? `${enemy.kind === 'sapper' ? '工兵' : '盾车'}拆墙中：按右键/F 借缺口床弩点杀`
        : `${enemy.kind === 'sapper' ? '工兵' : '盾车'}逼近：准备缺口重武拦截`
    }
    if (enemy.kind === 'ram') return enemy.progress > .75 ? '攻城锤撞墙在即：撬塌悬挑/楔石或齐射' : '攻城锤逼近：连投或重武拦截'
    if (enemy.kind === 'king') return '铁冠王：外塌破甲后重武集火'
    if (enemy.shield) return '持盾敌兵：用外塌倒塌或重武破盾'
    return '城外来敌：左键连投或右键/F 发重武'
  }

  // --- rectangular 3-lane tactical minimap ------------------------------------

  private updateMinimap(battle: Battle, pick: PickResult, state: FpsHudState): void {
    const now = performance.now()
    if (now - this.lastRadar < MINIMAP_INTERVAL) return
    this.lastRadar = now

    // Lane highlight columns
    const breachWarnings = new Set(preIntrusionLanes(battle))
    const laneHtml = roads.map(lane => {
      const holdGuards = battle.enemies.filter(e => e.lane === lane && e.kind === 'guard' && e.phase === 'hold' && e.hp > 0).length
      const hasRam = battle.enemies.some(e => e.lane === lane && e.kind === 'ram' && e.hp > 0)
      const hot = lane === state.aimLane ? 'hot' : ''
      const alert = breachWarnings.has(lane) ? 'breachAlert' : holdGuards >= 2 ? 'holdAlert' : hasRam ? 'ramAlert' : ''
      return `<i class="laneCol ${hot} ${alert}" data-lane="${lane}"><em>${LANE_NAMES[lane]}</em></i>`
    }).join('')
    this.setHtml(this.minimapField, laneHtml)

    // Wall masonry health & breach bars (y: 68..76%)
    const wallHtml = roads.map(lane => {
      const section = battle.structure[lane]
      let bricks = 0
      const maxBricks = Math.max(1, section.cols * section.rows)
      for (let c = 0; c < section.cols; c++) for (let r = 0; r < section.rows; r++) if (section.cells[c]?.[r]) bricks++
      const pct = Math.round(bricks / maxBricks * 100)
      const breach = hasBreachRisk(section)
      return `<span class="wallBar ${breach ? 'breach' : ''} ${lane === state.aimLane ? 'hot' : ''}"><i style="width:${pct}%"></i><b>${bricks}</b></span>`
    }).join('')
    this.setHtml(this.minimapWalls, wallHtml)

    // Predicted outward collapse crush zone overlay
    let zoneHtml = ''
    if (pick.preview?.stressLevel === 'collapse_out') {
      for (const cluster of pick.preview.clusters) {
        if (cluster.direction !== 'outward') continue
        const top = minimapEnemyY(cluster.minProgress)
        const bottom = minimapEnemyY(cluster.maxProgress)
        const left = cluster.lane / 3 * 100 + 2
        zoneHtml += `<i class="crushZone" style="left:${left.toFixed(1)}%;top:${top.toFixed(1)}%;height:${Math.max(5, bottom - top).toFixed(1)}%"></i>`
      }
    }
    this.setHtml(this.minimapZones, zoneHtml)

    // Enemy blips moving top (far) -> bottom (wall foot)
    const parts: string[] = []
    for (const e of battle.enemies) {
      if (e.hp <= 0) continue
      const x = minimapEnemyX(e.lane, e.offset)
      const y = minimapEnemyY(e.progress, e.phase, e.insideProgress)
      const classes = [
        'blip',
        e.kind,
        e.phase === 'inside' ? 'inside' : '',
        e.phase === 'hold' ? 'hold' : ''
      ].filter(Boolean).join(' ')
      parts.push(`<i class="${classes}" style="left:${x.toFixed(1)}%;top:${y.toFixed(1)}%"></i>`)
    }
    this.setHtml(this.minimapBlips, parts.join(''))

    // Player marker & FOV cone inside rampart band (bottom 24%)
    const px = 50 + Math.max(-1, Math.min(1, (state.playerX ?? 0) / 11.5)) * 44
    const yawDeg = -((state.playerYaw ?? 0) * 180 / Math.PI)
    this.setStyle(this.minimapPlayer, 'left', `${px.toFixed(1)}%`)
    this.setStyle(this.minimapPlayer, 'transform', `translate(-50%,-50%) rotate(${yawDeg.toFixed(1)}deg)`)

    // Compact threat chips below minimap
    const threats: string[] = []
    for (const lane of roads) {
      const guards = battle.enemies.filter(e => e.lane === lane && e.kind === 'guard' && e.phase === 'hold' && e.hp > 0).length
      const inside = battle.enemies.some(e => e.lane === lane && e.phase === 'inside' && e.hp > 0)
      if (inside) threats.push(`<b class="tInside">${LANE_NAMES[lane]}突入!</b>`)
      else if (breachWarnings.has(lane)) threats.push(`<b class="tBreach">${LANE_NAMES[lane]}破口快兵!</b>`)
      else if (guards >= 2) threats.push(`<b class="tHold">${LANE_NAMES[lane]}盾阵×${guards}</b>`)
    }
    this.setHtml(this.minimapThreats, threats.join(''))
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
      const unlocked = !!status?.unlocked
      const remaining = battle.weaponReady[tool] - battle.frame
      const cooling = remaining > 0
      const pct = cooling ? Math.ceil(remaining / battle.weaponCooldown(tool) * 100) : 0

      let classes = 'slot'
      if (!unlocked) classes += ' locked'
      else classes += ' unlocked'
      if (cooling) classes += ' cooling'
      if (active) classes += ' active'
      this.setClass(slot.root, classes)
      if (slot.cool) this.setStyle(slot.cool, 'height', `${pct}%`)

      let text: string
      if (!unlocked) text = '未解锁'
      else if (cooling) text = active ? `冷却 ${pct}%` : `${pct}%`
      else if (active) text = '使用中'
      else if (status?.gap) text = `豁口 ${status.gap.width}×${status.gap.height}`
      else text = '就绪'
      this.setText(slot.small, text)
    }
  }
}

export default FpsHud
