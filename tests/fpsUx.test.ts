import {describe, expect, it} from 'vitest'
import * as T from 'three'
import {Battle, hz} from '../src/siege/battle'
import {lanePan, Sound} from '../src/audio/sound'
import {TutorialDirector} from '../src/siege/coaching'
import {fpsStages, stageTemplates} from '../src/siege/stages'
import {removeBrickAt, syncWallFromStructure} from '../src/siege/structure'
import {wallDepth, wallZ, floor, FORT_COLLIDERS, brickH} from '../src/siege/fps/fortress3d'
import {FpsHud, minimapEnemyX, minimapEnemyY, preIntrusionLanes} from '../src/siege/fps/hud'
import {FpsController} from '../src/siege/fps/fpsControls'
import {CHARACTER_HALF_HEIGHT, CHARACTER_RADIUS, RapierWorld} from '../src/siege/physics/rapierWorld'
import type {Wall} from '../src/siege/wall'

const CHARACTER_BOTTOM = CHARACTER_RADIUS + CHARACTER_HALF_HEIGHT

function fullWall(cols = 6): Wall {
  return [0, 1, 2].map(() =>
    Array.from({length: cols}, () => Array.from({length: 4}, () => 'stone'))
  ) as Wall
}

function makeFakeElement(tag = 'div', dataset: Record<string, string> = {}) {
  const attrs = new Map<string, string>()
  const styles = new Map<string, string>()
  const el = {
    tagName: tag.toUpperCase(),
    id: '',
    dataset,
    className: '',
    textContent: '',
    innerHTML: '',
    hidden: false,
    parentElement: null as unknown,
    style: {
      setProperty(k: string, v: string) {styles.set(k, v)},
      getPropertyValue(k: string) {return styles.get(k) ?? ''}
    },
    toggleAttribute(attr: string, force?: boolean) {
      const next = force ?? !attrs.has(attr)
      if (next) attrs.set(attr, '')
      else attrs.delete(attr)
      if (attr === 'hidden') el.hidden = next
      return next
    },
    setAttribute(k: string, v: string) {
      attrs.set(k, v)
      if (k === 'class') el.className = v
    },
    getAttribute(k: string) {return attrs.get(k) ?? null},
    classList: {
      toggle(cls: string, force?: boolean) {
        const set = new Set(el.className.split(/\s+/).filter(Boolean))
        const next = force ?? !set.has(cls)
        if (next) set.add(cls)
        else set.delete(cls)
        el.className = [...set].join(' ')
        return next
      }
    },
    querySelector: () => null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined
  }
  return el
}

function makeFakeHudDocument() {
  const map = new Map<string, ReturnType<typeof makeFakeElement>>()
  const heavyRoot = makeFakeElement('div')
  heavyRoot.id = 'heavySlots'
  const slotMap = new Map<string, {root: ReturnType<typeof makeFakeElement>; small: ReturnType<typeof makeFakeElement>; cool: ReturnType<typeof makeFakeElement>}>()

  for (const tool of ['prybar', 'ballista', 'oil', 'fire_lance', 'mortar']) {
    const root = makeFakeElement('div', {tool})
    root.parentElement = heavyRoot
    const small = makeFakeElement('small')
    const cool = makeFakeElement('i')
    root.querySelector = ((sel: string) => sel === 'small' ? small : sel === '.cool' ? cool : null) as never
    slotMap.set(tool, {root, small, cool})
  }
  heavyRoot.querySelector = ((sel: string) => {
    const m = sel.match(/\[data-tool="([^"]+)"\]/)
    return m ? slotMap.get(m[1])?.root ?? null : null
  }) as never

  const ids = [
    '#crosshair', '#crosshairHint', '#hitmarker', '#radar', '#radar header span',
    '#radar .mmField', '#radar .mmWalls', '#radar .mmPlayer', '#radar .mmZones',
    '#radar .blips', '#radar .mmThreats', '#edgeAlerts .edge[data-side="left"]',
    '#edgeAlerts .edge[data-side="right"]', '#slowmoBar', '#slowmoBar .track i',
    '#tacticalBadge', '#lockPrompt', '#attack'
  ]
  for (const sel of ids) {
    const el = makeFakeElement('div')
    el.id = sel
    map.set(sel, el)
  }
  map.set('#heavySlots', heavyRoot)

  const doc = {
    querySelector: (sel: string) => map.get(sel) ?? null
  } as unknown as Document
  return {doc, map, slotMap}
}

describe('FPS UX regressions & improvements', () => {
  it('minimap maps progress monotonically downward toward the wall', () => {
    const far = minimapEnemyY(0)
    const mid = minimapEnemyY(.5)
    const foot = minimapEnemyY(1)
    const inside = minimapEnemyY(1, 'inside', .5)
    expect(far).toBeLessThan(mid)
    expect(mid).toBeLessThan(foot)
    expect(foot).toBeLessThanOrEqual(68)
    expect(inside).toBeGreaterThan(76)

    expect(minimapEnemyX(0)).toBeLessThan(minimapEnemyX(1))
    expect(minimapEnemyX(1)).toBeLessThan(minimapEnemyX(2))
  })

  it('FpsHud WeakMap cache updates all 5 weapon slots independently without collision', () => {
    const {doc, slotMap} = makeFakeHudDocument()
    const hud = new FpsHud(doc)
    const battle = new Battle(fullWall(), fpsStages[0], 5, 0, [], {template: 'standard', structuralMode: true})

    // Carve a 2x4 breach on lane 1: unlocks ballista, oil, fire_lance, mortar (all 0 reserveCost).
    for (let col = 2; col <= 3; col++) for (let row = 0; row <= 3; row++) {
      removeBrickAt(battle.structure, {lane: 1, col, row})
    }
    syncWallFromStructure(battle.wall, battle.structure)
    battle.weaponReady.ballista = battle.frame + 82 // 50% cooling (82/165)

    hud.update(battle, {
      hitType: 'none', aimLane: 1, aimDepth: 0, worldPoint: new T.Vector3(), distance: Infinity, withinReach: false
    }, {
      activeTool: 'prybar', locked: true, tacticalMode: false, slowMoEnergy: 1, slowMoActive: false, mode: 'playing', aimLane: 1
    })

    expect(slotMap.get('prybar')!.small.textContent).toBe('使用中')
    expect(slotMap.get('ballista')!.small.textContent).toBe('50%')
    expect(slotMap.get('ballista')!.cool.style.getPropertyValue('height')).toBe('50%')
    expect(slotMap.get('oil')!.small.textContent).toBe('豁口 2×4')
    expect(slotMap.get('oil')!.cool.style.getPropertyValue('height')).toBe('0%')
    expect(slotMap.get('fire_lance')!.small.textContent).toBe('豁口 2×4')
    expect(slotMap.get('mortar')!.small.textContent).toBe('豁口 2×4')
  })

  it('FpsHud active weapon slot shows 使用中/冷却 XX%, unlocked pill persists, and #attack updates dynamically', () => {
    const {doc, map, slotMap} = makeFakeHudDocument()
    const hud = new FpsHud(doc)
    const battle = new Battle(fullWall(), fpsStages[0], 5, 0, [], {template: 'standard', structuralMode: true})

    // Before carving gaps: #attack shows 撬砖开孔
    hud.update(battle, {
      hitType: 'none', aimLane: 1, aimDepth: 0, worldPoint: new T.Vector3(), distance: Infinity, withinReach: false
    }, {
      activeTool: 'prybar', locked: false, lockUnsupported: true, hasInteractedUnlocked: true,
      tacticalMode: false, slowMoEnergy: 1, slowMoActive: false, mode: 'playing', aimLane: 1
    })
    expect(map.get('#attack')!.textContent).toBe('撬砖开孔')
    // Unlocked compact pill remains visible even after interaction!
    expect(map.get('#lockPrompt')!.hidden).toBe(false)
    expect(map.get('#lockPrompt')!.className).toBe('compact')
    expect(map.get('#lockPrompt')!.innerHTML).toContain('无锁模式')

    // Carve 2x4 breach on lane 1 -> ballista/oil/fire_lance/mortar unlocked
    for (let col = 2; col <= 3; col++) for (let row = 0; row <= 3; row++) {
      removeBrickAt(battle.structure, {lane: 1, col, row})
    }
    syncWallFromStructure(battle.wall, battle.structure)
    battle.weaponReady.ballista = battle.frame + 82

    hud.update(battle, {
      hitType: 'none', aimLane: 1, aimDepth: 0, worldPoint: new T.Vector3(), distance: Infinity, withinReach: false
    }, {
      activeTool: 'oil', locked: true, tacticalMode: false, slowMoEnergy: 1, slowMoActive: false, mode: 'playing', aimLane: 1
    })
    expect(slotMap.get('oil')!.small.textContent).toBe('使用中')
    expect(map.get('#attack')!.textContent).toBe('倾倒滚油')

    hud.update(battle, {
      hitType: 'none', aimLane: 1, aimDepth: 0, worldPoint: new T.Vector3(), distance: Infinity, withinReach: false
    }, {
      activeTool: 'ballista', locked: true, tacticalMode: false, slowMoEnergy: 1, slowMoActive: false, mode: 'playing', aimLane: 1
    })
    expect(slotMap.get('ballista')!.small.textContent).toBe('冷却 50%')
    expect(map.get('#attack')!.textContent).toContain('发射床弩')
  })

  it('FORT_COLLIDERS blocks walking through the brick wall while stairs still climb to lookout height', () => {
    const world = new RapierWorld(FORT_COLLIDERS)
    try {
      let pos = new T.Vector3(0, floor + CHARACTER_BOTTOM, wallZ + 2.75)
      for (let i = 0; i < 120; i++) {
        pos = world.moveCharacter(pos, new T.Vector3(0, 0, -.1), 1 / 60).pos
      }
      // Must stop safely behind the brick courtyard face (wallZ + wallDepth/2).
      expect(pos.z).toBeGreaterThan(wallZ + wallDepth * .5 + .2)

      // Climb the right tower stairs from rampart bottom to lookout platform.
      let stairPos = new T.Vector3(10.65, floor + CHARACTER_BOTTOM, wallZ + 3.8)
      for (let i = 0; i < 120; i++) {
        stairPos = world.moveCharacter(stairPos, new T.Vector3(0, 0, -.06), 1 / 60).pos
      }
      expect(stairPos.y - CHARACTER_BOTTOM).toBeGreaterThan(floor + 2.5)
      expect(brickH).toBeLessThan(.9)
    } finally {
      world.dispose()
    }
  })

  it('Stage 1 idle player cannot win with zero kills', () => {
    const battle = new Battle(fullWall(), fpsStages[0], 5, 0, [], {
      template: stageTemplates[0],
      structuralMode: true
    })
    for (let t = 0; t < 90 * hz && battle.result === 'playing'; t++) battle.tick({aim: 1})
    expect(battle.result).toBe('lost')
  })

  it('TutorialDirector advances cleanly through all 3 steps and releases soft slow-mo after 6s', () => {
    const battle = new Battle(fullWall(), fpsStages[0], 5, 2, [], {
      template: stageTemplates[0],
      structuralMode: true
    })
    const dir = new TutorialDirector()
    dir.start(true)

    // Advance until middle guards reach wall foot (hold).
    for (let t = 0; t < 10 * hz; t++) {
      battle.tick({aim: 1})
      if (battle.enemies.some(e => e.lane === 1 && e.kind === 'guard' && e.phase === 'hold')) break
    }
    const s1 = dir.update(battle, 1000)
    expect(s1.active).toBe(true)
    expect(s1.step).toBe('pull_keystone')
    expect(s1.softSlowMo).toBe(true)

    // Soft slow-mo expires after 6s real time so it never traps a player.
    const s1Late = dir.update(battle, 7500)
    expect(s1Late.softSlowMo).toBe(false)

    // Pull middle keystone -> advances to fire_ballista.
    battle.pullBrick({lane: 1, col: 2, row: 1}, 1, 'player')
    const s2 = dir.update(battle, 7600)
    expect(s2.step).toBe('fire_ballista')

    // Simulate firing ballista -> advances to observe_and_defend completion banner.
    battle.weaponReady.ballista = battle.frame + 120
    const s3 = dir.update(battle, 8000)
    expect(s3.step).toBe('observe_and_defend')

    // Expires cleanly after 5s.
    expect(dir.update(battle, 13500).active).toBe(false)
  })

  it('lanePan maps lanes to stereo field and new audio cues fail gracefully without Web Audio', () => {
    expect(lanePan(0)).toBeLessThan(0)
    expect(lanePan(1)).toBe(0)
    expect(lanePan(2)).toBeGreaterThan(0)
    const sound = new Sound()
    expect(() => sound.play('pry', lanePan(0))).not.toThrow()
    expect(() => sound.play('crack', lanePan(1))).not.toThrow()
    expect(() => sound.play('collapse', lanePan(2))).not.toThrow()
    expect(() => sound.play('intrude', lanePan(0))).not.toThrow()
    expect(() => sound.play('ballista', lanePan(1))).not.toThrow()
    expect(() => sound.play('oil', lanePan(0))).not.toThrow()
    expect(() => sound.play('fire_lance', lanePan(2))).not.toThrow()
    expect(() => sound.play('mortar', lanePan(1))).not.toThrow()
  })

  it('FpsController M2: C peek clears blind zone, Shift sprints, Q toggles slow-mo, modal blocks keys, lock handles transient errors', async () => {
    const listeners = new Map<string, ((e: unknown) => void)[]>()
    const winListeners = new Map<string, ((e: unknown) => void)[]>()
    let modalOpen = false
    const prevDoc = (globalThis as {document?: unknown}).document
    const prevWin = (globalThis as {window?: unknown}).window
    const prevPerf = (globalThis as {performance?: unknown}).performance
    ;(globalThis as {document?: unknown}).document = {
      querySelector: (sel: string) => sel === 'dialog[open]' && modalOpen ? {} : null,
      pointerLockElement: null
    }
    ;(globalThis as {window?: unknown}).window = {
      addEventListener: (k: string, fn: (e: unknown) => void) => {
        const list = winListeners.get(k) ?? []
        list.push(fn)
        winListeners.set(k, list)
      },
      removeEventListener: (k: string, fn: (e: unknown) => void) => {
        winListeners.set(k, (winListeners.get(k) ?? []).filter(f => f !== fn))
      }
    }
    if (!prevPerf) (globalThis as {performance?: unknown}).performance = {now: () => 0}

    const dom = {
      style: {},
      ownerDocument: {pointerLockElement: null, addEventListener: () => {}, removeEventListener: () => {}},
      addEventListener: (k: string, fn: (e: unknown) => void) => {
        const list = listeners.get(k) ?? []
        list.push(fn)
        listeners.set(k, list)
      },
      removeEventListener: (k: string, fn: (e: unknown) => void) => {
        listeners.set(k, (listeners.get(k) ?? []).filter(f => f !== fn))
      },
      requestPointerLock: () => Promise.reject(Object.assign(new Error('transient'), {name: 'SecurityError'}))
    } as unknown as HTMLElement

    const cam = new T.PerspectiveCamera(78, 16 / 9, .05, 160)
    const world = new RapierWorld(FORT_COLLIDERS)
    const ctrl = new FpsController(cam, dom)

    const fireKey = (type: 'keydown' | 'keyup', code: string, repeat = false) => {
      let prevented = false
      for (const fn of winListeners.get(type) ?? []) {
        fn({code, repeat, preventDefault: () => {prevented = true}})
      }
      return prevented
    }

    try {
      // 1. SecurityError rejection must NOT mark lockUnsupported = true
      ctrl.lock()
      await Promise.resolve()
      expect(ctrl.lockUnsupported).toBe(false)
      ;(dom as unknown as {requestPointerLock: () => Promise<void>}).requestPointerLock =
        () => Promise.reject(Object.assign(new Error('unsupported'), {name: 'NotSupportedError'}))
      ctrl.lock()
      await Promise.resolve()
      expect(ctrl.lockUnsupported).toBe(true)

      // 2. Modal guard: when dialog[open] exists, keydown returns without preventDefault or state change
      modalOpen = true
      expect(fireKey('keydown', 'Tab')).toBe(false)
      expect(ctrl.tacticalMode).toBe(false)
      expect(fireKey('keydown', 'KeyQ')).toBe(false)
      expect(ctrl.slowMoActive).toBe(false)
      modalOpen = false

      // 3. Q toggles slow-mo on and off; Shift sprints
      fireKey('keydown', 'KeyQ')
      expect(ctrl.slowMoActive).toBe(true)
      fireKey('keydown', 'KeyQ')
      expect(ctrl.slowMoActive).toBe(false)

      fireKey('keydown', 'KeyW')
      fireKey('keydown', 'ShiftLeft')
      ctrl.update(1 / 60, world)
      expect(ctrl.moveSpeed).toBeGreaterThan(4.5)
      fireKey('keyup', 'KeyW')
      fireKey('keyup', 'ShiftLeft')

      // 4. Holding C rises above WALL_TOP_Y + 0.72 and leans past outer parapet edge with -0.40 pitch bias
      fireKey('keydown', 'KeyC')
      for (let i = 0; i < 60; i++) ctrl.update(1 / 60, world)
      const eye = ctrl.getEyePosition()
      expect(eye.y).toBeGreaterThanOrEqual(floor + 4 * brickH + .7)
      expect(eye.z).toBeLessThanOrEqual(wallZ - wallDepth * .5 - .33)
      fireKey('keyup', 'KeyC')

      // 5. Unlocked right-drag rotates camera at 0.0056 rad/px even if setPointerCapture throws and move arrives via window
      ;(dom as unknown as {setPointerCapture: () => void}).setPointerCapture = () => {throw new Error('capture unsupported')}
      const yawBefore = ctrl.yaw
      for (const fn of listeners.get('pointerdown') ?? []) fn({button: 2, pointerId: 1, pointerType: 'mouse', clientX: 100, clientY: 100})
      for (const fn of winListeners.get('pointermove') ?? []) fn({pointerId: 1, pointerType: 'mouse', clientX: 200, clientY: 100})
      for (const fn of winListeners.get('pointerup') ?? []) fn({pointerId: 1})
      expect(ctrl.didDrag).toBe(true)
      expect(ctrl.hasInteractedUnlocked).toBe(true)
      expect(ctrl.yaw).toBeCloseTo(yawBefore - 100 * .0056, 3)

      // 6. Unlocked Arrow keys rotate yaw/pitch whenever enabled && !isLocked
      for (let i = 0; i < 60; i++) ctrl.update(1 / 60, world)
      const yawArrowBefore = ctrl.yaw
      const pitchArrowBefore = new T.Euler().setFromQuaternion(cam.quaternion, 'YXZ').x
      fireKey('keydown', 'ArrowLeft')
      fireKey('keydown', 'ArrowUp')
      ctrl.update(1 / 60, world)
      expect(ctrl.yaw).toBeGreaterThan(yawArrowBefore)
      expect(new T.Euler().setFromQuaternion(cam.quaternion, 'YXZ').x).toBeGreaterThan(pitchArrowBefore)
      fireKey('keyup', 'ArrowLeft')
      fireKey('keyup', 'ArrowUp')
    } finally {
      ctrl.dispose()
      world.dispose()
      if (prevDoc === undefined) delete (globalThis as {document?: unknown}).document
      else (globalThis as {document?: unknown}).document = prevDoc
      if (prevWin === undefined) delete (globalThis as {window?: unknown}).window
      else (globalThis as {window?: unknown}).window = prevWin
      if (prevPerf === undefined) delete (globalThis as {performance?: unknown}).performance
      else (globalThis as {performance?: unknown}).performance = prevPerf
    }
  })

  it('FpsHud.triggerHitmarker restarts animation classes cleanly', () => {
    const {doc, map} = makeFakeHudDocument()
    const hud = new FpsHud(doc)
    hud.triggerHitmarker('hit')
    expect(map.get('#hitmarker')!.className).toBe('show hit')
    hud.triggerHitmarker('crit')
    expect(map.get('#hitmarker')!.className).toBe('show crit')
    hud.triggerHitmarker('kill')
    expect(map.get('#hitmarker')!.className).toBe('show kill')
  })

  it('renderBlueprintHtml renders all 3 lanes, element badges, and weapon unlock pills', async () => {
    const prevDoc = (globalThis as {document?: unknown}).document
    ;(globalThis as {document?: unknown}).document = {getElementById: () => makeFakeElement('dialog')}
    try {
      const {renderBlueprintHtml} = await import('../src/siege/panels')
      const battle = new Battle(fullWall(), fpsStages[0], 5, 0, [], {
        template: 'overhang_trap',
        structuralMode: true
      })
      const html = renderBlueprintHtml(battle, '测试蓝图')
      expect(html).toContain('测试蓝图')
      expect(html).toContain('左路')
      expect(html).toContain('中路')
      expect(html).toContain('右路')
      expect(html).toContain('悬')
      expect(html).toContain('楔')
      expect(html).toContain('床弩')
      expect(html).toContain('滚油')
    } finally {
      if (prevDoc === undefined) delete (globalThis as {document?: unknown}).document
      else (globalThis as {document?: unknown}).document = prevDoc
    }
  })

  it('FpsHud restores #attack label to 开始迎战 on ready after playing, and prizes omit Space volley copy', async () => {
    const {doc, map} = makeFakeHudDocument()
    const hud = new FpsHud(doc)
    const battle = new Battle(fullWall(), fpsStages[0], 5, 0, [], {template: 'standard', structuralMode: true})
    for (let col = 2; col <= 3; col++) for (let row = 0; row <= 3; row++) {
      removeBrickAt(battle.structure, {lane: 1, col, row})
    }
    syncWallFromStructure(battle.wall, battle.structure)

    hud.update(battle, {
      hitType: 'none', aimLane: 1, aimDepth: 0, worldPoint: new T.Vector3(), distance: Infinity, withinReach: false
    }, {
      activeTool: 'ballista', locked: true, tacticalMode: false, slowMoEnergy: 1, slowMoActive: false, mode: 'playing', aimLane: 1
    })
    expect(map.get('#attack')!.textContent).toBe('发射床弩')

    hud.update(battle, {
      hitType: 'none', aimLane: 1, aimDepth: 0, worldPoint: new T.Vector3(), distance: Infinity, withinReach: false
    }, {
      activeTool: 'prybar', locked: false, tacticalMode: false, slowMoEnergy: 1, slowMoActive: false, mode: 'ready', aimLane: 1
    })
    expect(map.get('#attack')!.textContent).toBe('开始迎战')

    const {prizes} = await import('../src/siege/art')
    for (const prize of Object.values(prizes)) {
      expect(prize.desc).not.toContain('Space')
      expect(prize.desc).not.toContain('备用齐射')
    }
  })

  it('M4 boss HUD shows HP, phase labels and a live armor-crack countdown', () => {
    const {doc, map} = makeFakeHudDocument()
    const boss = makeFakeElement('div')
    const parts = {
      b: makeFakeElement('b'), strong: makeFakeElement('strong'), fill: makeFakeElement('i'),
      phase: makeFakeElement('em'), crack: makeFakeElement('span')
    }
    boss.querySelector = ((selector: string) => ({
      b: parts.b, strong: parts.strong, '.track i': parts.fill,
      '.bossPhase': parts.phase, '.bossCrack': parts.crack
    })[selector] ?? null) as never
    map.set('#boss', boss)
    const hud = new FpsHud(doc)
    const battle = new Battle(fullWall(), [{lane: 1, time: 0, progress: .5, kind: 'king', offset: 0}], 5, 0, [], {structuralMode: true})
    battle.tick({aim: 1})
    hud.updateBoss(battle)
    expect(boss.hidden).toBe(false)
    expect(parts.phase.textContent).toBe('一阶段·举盾减伤')
    expect(parts.strong.textContent).toBe('22 / 22')
    battle.enemies[0]!.armorCrack = 151
    battle.bossPhase2 = true
    hud.updateBoss(battle)
    expect(parts.phase.textContent).toBe('二阶段·狂暴破门')
    expect(parts.crack.textContent).toBe('破甲 ×1.5 (2.5s)')
    expect(parts.crack.hidden).toBe(false)
    battle.enemies = []
    hud.updateBoss(battle)
    expect(boss.hidden).toBe(true)
  })

  it('M4 3.5s pre-intrusion warning marks the breach lane and minimap threat in red', () => {
    const {doc, map} = makeFakeHudDocument()
    const hud = new FpsHud(doc)
    const battle = new Battle(fullWall(), [{lane: 2, time: 0, progress: .62, kind: 'runner', offset: 0}], 5, 0, [], {structuralMode: true})
    for (let row = 0; row < 3; row++) removeBrickAt(battle.structure, {lane: 2, col: 2, row})
    syncWallFromStructure(battle.wall, battle.structure)
    battle.tick({aim: 2})
    expect(preIntrusionLanes(battle)).toEqual([2])
    hud.update(battle, {
      hitType: 'none', aimLane: 0, aimDepth: 0, worldPoint: new T.Vector3(), distance: Infinity, withinReach: false
    }, {
      activeTool: 'prybar', locked: true, tacticalMode: false, slowMoEnergy: 1, slowMoActive: false, mode: 'playing', aimLane: 0
    })
    expect(map.get('#radar .mmField')!.innerHTML).toContain('breachAlert')
    expect(map.get('#radar .mmThreats')!.innerHTML).toContain('破口快兵')
    battle.enemies[0]!.progress = .44
    expect(preIntrusionLanes(battle)).toEqual([])
    battle.enemies[0]!.progress = .96
    expect(preIntrusionLanes(battle)).toEqual([])
  })
})
