import {describe, expect, it} from 'vitest'
import type {Road} from '../src/core/types'
import {Battle, hz, type Input, type Spawn} from '../src/siege/battle'
import {Campaign} from '../src/siege/campaign'
import type {TemplateId} from '../src/siege/contracts'
import {fpsStages, stageTemplates} from '../src/siege/stages'
import {removeBrickAt, syncWallFromStructure} from '../src/siege/structure'
import type {Wall} from '../src/siege/wall'

function fullWall(cols = 6): Wall {
  return [0, 1, 2].map(() =>
    Array.from({length: cols}, () => Array.from({length: 4}, () => 'stone'))
  ) as Wall
}

function carve(battle: Battle, cells: {lane: Road; col: number; row: number}[]): void {
  for (const cell of cells) removeBrickAt(battle.structure, cell)
  syncWallFromStructure(battle.wall, battle.structure)
}

function stage1Battle(): Battle {
  return new Battle(fullWall(), fpsStages[0], 5, 3, [], {
    template: stageTemplates[0],
    structuralMode: true
  })
}

describe('M1-B 结构战术接入', () => {
  it('第 1 关 30 秒双爽点：抽楔石压杀盾阵，再开射孔用床弩击杀盾车与工兵', () => {
    const battle = stage1Battle()
    let pulled = false
    let shot = false
    let sawBallista = false
    let sawCrack = false
    let previewClusters = 0

    for (let t = 0; t < 30 * hz; t++) {
      const guards = battle.enemies.filter(e => e.kind === 'guard' && e.phase === 'hold')
      const input: Input = {aim: 1}

      if (!pulled && guards.length >= 4) {
        previewClusters = battle.getPreview({lane: 1, col: 2, row: 1}).clusters.length
        input.pull = {lane: 1, col: 2, row: 1}
        input.pullAim = 1
        pulled = battle.pullBrick({lane: 1, col: 2, row: 1}, 1, 'player')
        expect(pulled).toBe(true)
        expect(previewClusters).toBeGreaterThan(0)
        expect(battle.pendingCollapses.length).toBeGreaterThan(0)
      }

      if (pulled && !shot) {
        const mantlet = battle.enemies.find(e => e.kind === 'mantlet' && e.phase === 'hold')
        const sapper = battle.enemies.find(e => e.kind === 'sapper' && e.phase === 'hold')
        if (mantlet && sapper) {
          const ballista = battle.getGapWeapons(1).find(w => w.weapon === 'ballista')
          expect(ballista?.unlocked).toBe(true)
          expect(battle.fireHeavyWeapon(1, 'ballista')).toBe(true)
          shot = true
        }
      }

      battle.tick(input)
      if (battle.effects.some(e => e.kind === 'crack')) sawCrack = true
      if (battle.effects.some(e => e.kind === 'ballista')) sawBallista = true
      if (shot && !battle.enemies.some(e => e.kind === 'mantlet' || e.kind === 'sapper')) break
    }

    expect(pulled).toBe(true)
    expect(sawCrack).toBe(true)
    expect(shot).toBe(true)
    expect(sawBallista).toBe(true)
    expect(battle.tacticalStats.collapses).toBeGreaterThanOrEqual(1)
    expect(battle.tacticalStats.crushed).toBeGreaterThanOrEqual(3)
    expect(battle.tacticalStats.weaponKills).toBeGreaterThanOrEqual(2)
    expect(battle.enemies.some(e => (e.kind === 'mantlet' || e.kind === 'sapper') && e.time <= 6.2)).toBe(false)
  })

  it('攻城锤撞悬挑时引爆结构自爆坍塌并被砸毁', () => {
    const battle = new Battle(
      fullWall(),
      [{lane: 1, time: 0, progress: .95, kind: 'ram', offset: 0}],
      5, 0, [], {template: 'overhang_trap', structuralMode: true}
    )

    let sawPending = false
    let sawCrack = false
    for (let t = 0; t < 180; t++) {
      battle.tick({aim: 1})
      if (battle.pendingCollapses.length) sawPending = true
      if (battle.effects.some(e => e.kind === 'crack')) sawCrack = true
      if (battle.tacticalStats.collapses >= 1 && !battle.enemies.some(e => e.kind === 'ram')) break
    }

    expect(sawPending).toBe(true)
    expect(sawCrack).toBe(true)
    expect(battle.tacticalStats.collapses).toBeGreaterThanOrEqual(1)
    expect(battle.tacticalStats.crushed).toBeGreaterThanOrEqual(1)
    expect(battle.enemies.some(e => e.kind === 'ram')).toBe(false)
    expect(battle.remaining + battle.stats.kills + battle.crashed).toBe(battle.schedule.length)
  })

  it('快兵穿过大缺口进入 inside，clearInside 可击杀；未清剿者抵达后计入 crashed', () => {
    const battle = new Battle(
      fullWall(),
      [
        {lane: 0, time: 1.2, progress: .94, kind: 'runner', offset: 0},
        {lane: 0, time: 2.5, progress: .94, kind: 'runner', offset: 0}
      ],
      5, 0, [], {structuralMode: true}
    )

    // Open a bottom-touching 1x3 breach on lane 0.
    carve(battle, [
      {lane: 0, col: 2, row: 0},
      {lane: 0, col: 2, row: 1},
      {lane: 0, col: 2, row: 2}
    ])

    let sawIntrude = false
    let cleared = false
    for (let t = 0; t < 220; t++) {
      if (battle.enemies.some(e => e.phase === 'inside')) {
        sawIntrude ||= battle.effects.some(e => e.kind === 'intrude')
        if (!cleared) {
          expect(battle.clearInside(0)).toBe(true)
          cleared = true
        }
      }
      battle.tick({aim: 0})
    }

    // First runner was killed inside the walls; second runner also entered inside before t=220.
    expect(cleared).toBe(true)
    expect(sawIntrude).toBe(true)
    expect(battle.tacticalStats.intruders).toBe(2)
    expect(battle.stats.kills).toBe(1)

    // Let the second runner slip through and reach the inner keep.
    for (let t = 0; t < 500 && battle.crashed < 1; t++) battle.tick({aim: 0})

    expect(battle.crashed).toBe(1)
    expect(battle.laneStats[0].crashed).toBeGreaterThanOrEqual(1)
    expect(battle.gate).toBe(4)
    expect(battle.stats.breaches).toBeGreaterThanOrEqual(1)
    expect(battle.remaining + battle.stats.kills + battle.crashed).toBe(battle.schedule.length)
  })

  it('滚油/喷火/臼炮按缺口解锁并产生对应效果与周期灼烧', () => {
    // Oil: two-wide bottom gap unlocks only oil.
    {
      const battle = new Battle(
        fullWall(),
        [{lane: 0, time: 0, progress: .86, kind: 'king', offset: 0}],
        5, 3, [], {structuralMode: true}
      )
      carve(battle, [
        {lane: 0, col: 1, row: 0},
        {lane: 0, col: 2, row: 0}
      ])
      const status = battle.getGapWeapons(0)
      expect(status.find(w => w.weapon === 'oil')?.unlocked).toBe(true)
      expect(status.find(w => w.weapon === 'fire_lance')?.unlocked).toBe(false)
      expect(status.find(w => w.weapon === 'mortar')?.unlocked).toBe(false)

      battle.tick({aim: 0})
      const king = battle.enemies.find(e => e.kind === 'king')!
      const hpBefore = king.hp
      expect(battle.fireHeavyWeapon(0, 'oil')).toBe(true)
      // Iron-Crowned King Phase 1 shield reduces direct non-mortar/non-collapse oil impact by 65% (3 -> 1) and emits 'block'.
      expect(king.hp).toBe(hpBefore - 1)
      expect(battle.effects.some(e => e.kind === 'block')).toBe(true)
      expect(battle.effects.some(e => e.kind === 'oil')).toBe(true)
      expect(battle.rubbleZones.some(z => z.kind === 'oil' && z.lane === 0)).toBe(true)

      for (let t = 0; t < 61; t++) battle.tick({aim: 0})
      expect(king.hp).toBeLessThan(hpBefore - 1)
      expect(battle.fireHeavyWeapon(0, 'oil')).toBe(false)
    }

    // Fire lance: 2x2 gap with remaining charge bricks on the powder template.
    {
      const battle = new Battle(
        fullWall(),
        [
          {lane: 0, time: 0, progress: .7, kind: 'guard', shield: true, offset: 0},
          {lane: 0, time: 0, progress: .9, kind: 'king', offset: 2},
          {lane: 0, time: 0, progress: .2, kind: 'guard', offset: -2}
        ],
        5, 3, [], {template: 'powder_flame', structuralMode: true}
      )
      carve(battle, [
        {lane: 0, col: 1, row: 0},
        {lane: 0, col: 1, row: 1},
        {lane: 0, col: 2, row: 0},
        {lane: 0, col: 2, row: 1}
      ])
      expect(battle.getGapWeapons(0).find(w => w.weapon === 'fire_lance')?.unlocked).toBe(true)
      expect(battle.structure[0].cells[3][1]?.element).toBe('charge')

      battle.tick({aim: 0})
      const king = battle.enemies.find(e => e.kind === 'king')!
      const kingHp = king.hp
      const reserve = battle.reserve
      expect(battle.fireHeavyWeapon(0, 'fire_lance')).toBe(true)
      expect(battle.reserve).toBe(reserve)
      // Direct flame is also reduced by the Phase-1 iron shield (4 -> 1).
      expect(king.hp).toBe(kingHp - 1)
      expect(battle.enemies.some(e => e.kind === 'guard' && e.progress > .65 && e.progress < .75)).toBe(false)
      expect(battle.enemies.some(e => e.kind === 'guard' && e.progress < .3)).toBe(true)
      expect(battle.tacticalStats.weaponKills).toBeGreaterThanOrEqual(1)
      expect(battle.effects.some(e => e.kind === 'flame')).toBe(true)
      expect(battle.pendingCollapses.length).toBeGreaterThanOrEqual(1)
      expect(battle.structure[0].cells[3][1]?.element).not.toBe('charge')
      expect(battle.structure[0].cells[4][1]?.element).not.toBe('charge')
    }

    // Mortar: a 3x2 top opening unlocks it; densest cluster takes 5 damage, stun >= 75, knockback 0.22 and crater.
    {
      const battle = new Battle(
        fullWall(),
        [
          {lane: 0, time: 0, progress: .6, kind: 'king', offset: 0},
          {lane: 0, time: 0, progress: .6, kind: 'guard', shield: true, offset: 1},
          {lane: 0, time: 0, progress: .85, kind: 'guard', offset: 2},
          {lane: 0, time: 0, progress: .2, kind: 'guard', offset: 3}
        ],
        5, 3, [], {structuralMode: true}
      )
      carve(battle, [
        {lane: 0, col: 1, row: 2},
        {lane: 0, col: 1, row: 3},
        {lane: 0, col: 2, row: 2},
        {lane: 0, col: 2, row: 3},
        {lane: 0, col: 3, row: 2},
        {lane: 0, col: 3, row: 3}
      ])
      const status = battle.getGapWeapons(0)
      expect(status.find(w => w.weapon === 'mortar')?.unlocked).toBe(true)
      expect(status.find(w => w.weapon === 'oil')?.unlocked).toBe(false)

      battle.tick({aim: 0})
      const king = battle.enemies.find(e => e.kind === 'king')!
      const resolved = (() => {
        expect(battle.fireHeavyWeapon(0, 'mortar')).toBe(true)
        expect(battle.effects.some(e => e.kind === 'mortar')).toBe(true)
        expect(king.hp).toBe(17)
        expect(king.progress).toBeLessThan(.40)
        expect(king.stun).toBeGreaterThanOrEqual(75)
        expect(battle.rubbleZones.some(z => z.kind === 'crater' && z.lane === 0)).toBe(true)
        expect(battle.tacticalStats.weaponKills).toBeGreaterThanOrEqual(2)
        const far = battle.enemies.find(e => e.kind === 'guard' && e.progress < .3)
        expect(far?.hp).toBe(2)
        return true
      })()
      expect(resolved).toBe(true)
    }
  })

  it('双跑完全确定且守恒不变量始终成立', () => {
    const scripted = () => {
      const battle = stage1Battle()
      let pulled = false
      let shot = false
      let log = ''
      for (let t = 0; t < 30 * hz; t++) {
        const input: Input = {aim: 1}
        const guards = battle.enemies.filter(e => e.kind === 'guard' && e.phase === 'hold')
        if (!pulled && guards.length >= 4) {
          input.pull = {lane: 1, col: 2, row: 1}
          pulled = true
        }
        if (pulled && !shot) {
          const mantlet = battle.enemies.find(e => e.kind === 'mantlet' && e.phase === 'hold')
          const sapper = battle.enemies.find(e => e.kind === 'sapper' && e.phase === 'hold')
          if (mantlet && sapper) {
            input.weapon = {lane: 1, id: 'ballista'}
            shot = true
          }
        }
        battle.tick(input)
        if (t % 60 === 0) log += `${battle.frame}:${battle.enemies.length}:${battle.stats.kills}:${battle.crashed}|`
      }
      return JSON.stringify({
        log,
        stats: battle.stats,
        tactical: battle.tacticalStats,
        enemies: battle.enemies,
        effects: battle.effects,
        structure: battle.structure,
        rubble: battle.rubbleZones,
        pending: battle.pendingCollapses,
        result: battle.result,
        gate: battle.gate,
        crashed: battle.crashed,
        remaining: battle.remaining
      })
    }
    expect(scripted()).toBe(scripted())

    // Conservation across all four structural stages with mixed structural inputs.
    for (const [index, stage] of fpsStages.entries()) {
      const battle = new Battle(fullWall(), stage, 5, 3, [], {
        template: stageTemplates[index],
        structuralMode: true
      })
      for (let t = 0; t < 1500; t++) {
        const aim = (index % 3) as Road
        const input: Input = {aim}
        if (t % 360 === 0) input.pull = {lane: ((index + t / 360) % 3) as Road, col: 2, row: 1}
        if (t % 420 === 0) input.weapon = {lane: aim, id: 'ballista'}
        battle.tick(input)
        const total = battle.remaining + battle.stats.kills + battle.crashed
        if (total !== battle.schedule.length) {
          throw new Error(`stage ${index} frame ${battle.frame}: ${total} !== ${battle.schedule.length}`)
        }
      }
      expect(battle.remaining + battle.stats.kills + battle.crashed).toBe(battle.schedule.length)
    }
  })

  it('兼容旧模式：stats 键不变、默认不启用结构结阵、Campaign 存档 v1 兼容并支持模板传递', () => {
    const legacy = new Battle(fullWall(), [{lane: 0, time: 0, progress: .86, kind: 'guard', offset: 0}])
    expect(legacy.structuralMode).toBe(false)
    expect(Object.keys(legacy.stats)).toEqual([
      'throws', 'kills', 'combos', 'explosions', 'damage', 'lost', 'breaches', 'sling', 'echoes', 'recovered'
    ])
    expect(legacy.tacticalStats).toEqual({collapses: 0, crushed: 0, weaponKills: 0, intruders: 0, repairs: 0})
    for (let t = 0; t < 120; t++) legacy.tick({aim: 0})
    expect(legacy.enemies[0]?.phase).not.toBe('hold')

    const oldRun = new Campaign(45)
    const oldData = JSON.parse(oldRun.snapshot())
    expect(oldData.version).toBe(1)
    expect(oldData).not.toHaveProperty('template')
    expect(Campaign.resume(JSON.stringify(oldData)).run.stage).toBe(0)

    expect(stageTemplates.length).toBe(4)
    expect(fpsStages.length).toBe(4)
    const run = new Campaign(45, false, true)
    expect(run.structuralMode).toBe(true)
    expect(run.template).toBe(stageTemplates[0] as TemplateId)
    expect(run.battle.template).toBe(stageTemplates[0])
    expect(run.battle.schedule).toEqual(fpsStages[0])
    run.setTemplate('powder_flame')
    expect(run.battle.template).toBe('powder_flame')
    const saved = JSON.parse(run.snapshot())
    expect(saved.version).toBe(1)
    expect(saved.template).toBe('powder_flame')
    expect(Campaign.resume(JSON.stringify(saved)).run.battle.template).toBe('powder_flame')
  })

  it('回归修复：reconcile 检出同数换砖/重排、臼炮震落悬挑不生成白嫖飞砖、坍塌未落地不提前判胜、gate<=0 防御判负', () => {
    // 1. reconcile detects stack/kind signature change even when total brick count stays equal (take + restock)
    {
      const wall = fullWall()
      wall[0][5] = ['heavy', 'bomb', 'stone', 'heavy']
      const battle = new Battle(wall, [{lane: 1, time: 0, progress: .4, kind: 'skull', offset: 0}], 5, 4, [], {structuralMode: true})
      expect(battle.structure[0].cells[5][3]?.kind).toBe('heavy')
      // Simulate take('combo') + restock() leaving exact same brick count (72 === 72) but plain stones in col 5
      battle.wall[0][5] = ['stone', 'stone', 'stone', 'stone']
      battle.getPreview({lane: 0, col: 5, row: 3})
      expect(battle.structure[0].cells[5][3]?.kind).toBe('stone')
      expect(battle.structure[0].cells[5][0]?.kind).toBe('stone')

      // Moving one brick from col 0 to col 1 keeps total count unchanged, still reconciled
      battle.wall[0][0].pop()
      battle.wall[0][1].push('heavy')
      battle.getGapWeapons(0)
      expect(battle.structure[0].cells[0][3]).toBeNull()
      expect(battle.structure[0].cells[1][4]?.kind).toBe('heavy')
    }

    // 2. Mortar shaking lone overhang bricks does not spawn a free thrown brick flight
    {
      const battle = new Battle(
        fullWall(),
        [{lane: 0, time: 0, progress: .6, kind: 'king', offset: 0}],
        5, 3, [], {template: 'overhang_trap', structuralMode: true}
      )
      // Open a 3-wide top gap (cols 1,2,3 row 3) so mortar unlocks, leaving overhang at col 2 row 2 (supported from below, no cluster above)
      carve(battle, [
        {lane: 0, col: 1, row: 3},
        {lane: 0, col: 2, row: 3},
        {lane: 0, col: 3, row: 3}
      ])
      battle.tick({aim: 0})
      const flightsBefore = battle.flights.length
      expect(battle.fireHeavyWeapon(0, 'mortar')).toBe(true)
      expect(battle.flights.length).toBe(flightsBefore)
    }

    // 3. Victory waits for pendingCollapses to settle before setting result = 'won'
    {
      const battle = new Battle(
        fullWall(),
        [{lane: 1, time: 0, progress: .85, kind: 'skull', offset: 0}],
        5, 0, [], {template: 'overhang_trap', structuralMode: true}
      )
      battle.tick({aim: 1})
      expect(battle.pullBrick({lane: 1, col: 2, row: 1}, 1, 'player')).toBe(true)
      expect(battle.pendingCollapses.length).toBe(1)
      // Kill the only enemy immediately before collapse settles
      battle.enemies = []
      battle.tick({aim: 1})
      expect(battle.pendingCollapses.length).toBe(1)
      expect(battle.result).toBe('playing')
      for (let i = 0; i < 40 && battle.result === 'playing'; i++) battle.tick({aim: 1})
      expect(battle.pendingCollapses.length).toBe(0)
      expect(battle.result).toBe('won')
    }

    // 4. Defeat checks defensively handle gate <= 0
    {
      const battle = new Battle(
        [[], [], []],
        [{lane: 0, time: 0, progress: 1, kind: 'skull', offset: 0}],
        0, 0, [], {structuralMode: true}
      )
      battle.tick({aim: 0})
      expect(battle.result).toBe('lost')
    }
  })

  it('回归修复：工兵/盾车空墙前推后修墙不回传、破门击退盾兵清除驻守防二次驻守、每日+结构模式沿用每日波次', () => {
    // 1. Sapper advancing past 0.58 when wall is empty must not teleport back to 0.58 after repair
    {
      const battle = new Battle(
        fullWall(1),
        [{lane: 0, time: 0, progress: .57, kind: 'sapper', offset: 0}],
        5, 2, [], {structuralMode: true}
      )
      for (let i = 0; i < 20; i++) battle.tick({aim: 0})
      const sapper = battle.enemies[0]!
      expect(sapper.phase).toBe('hold')
      expect(sapper.progress).toBeCloseTo(.58, 3)

      // Empty lane 0 wall so sapper advances past 0.58
      carve(battle, [
        {lane: 0, col: 0, row: 0},
        {lane: 0, col: 0, row: 1},
        {lane: 0, col: 0, row: 2},
        {lane: 0, col: 0, row: 3}
      ])
      for (let i = 0; i < 90; i++) battle.tick({aim: 0})
      const advanced = sapper.progress
      expect(advanced).toBeGreaterThan(.65)

      // Repair a brick on lane 0: sapper must NOT teleport backward to 0.58
      expect(battle.repairBrick({lane: 0, col: 0, row: 0})).toBe(true)
      battle.tick({aim: 0})
      expect(sapper.progress).toBeGreaterThanOrEqual(advanced)
    }

    // 2. Breach pushback on a holding guard clears hold state so it neither holds at 0.66 nor double-holds at 0.88
    {
      const battle = new Battle(
        [[], [], []],
        [
          {lane: 1, time: 0, progress: .879, kind: 'guard', offset: 0},
          {lane: 1, time: 0.2, progress: 1, kind: 'skull', offset: 0}
        ],
        5, 0, [], {structuralMode: true}
      )
      for (let i = 0; i < 5; i++) battle.tick({aim: 1})
      const guard = battle.enemies.find(e => e.kind === 'guard')!
      expect(guard.phase).toBe('hold')
      expect(guard.progress).toBeCloseTo(.88, 3)

      // Advance until skull spawns & breaches empty lane 1, pushing guard back to ~0.66
      for (let i = 0; i < 15; i++) battle.tick({aim: 1})
      expect(guard.progress).toBeCloseTo(.66, 2)
      expect(guard.phase).toBe('approach')
      expect(guard.holdTicks).toBe(0)

      // Let stun expire and let guard march past 0.88: it must NOT re-enter hold
      let sawSecondHold = false
      for (let i = 0; i < 240 && battle.enemies.includes(guard); i++) {
        battle.tick({aim: 1})
        if (guard.phase === 'hold') sawSecondHold = true
      }
      expect(sawSecondHold).toBe(false)
    }

    // 3. Campaign with daily=true AND structuralMode=true uses dailyStage(seed) while keeping structuralMode=true
    {
      const dailyClassic = new Campaign(20700, true, false)
      const dailyFps = new Campaign(20700, true, true)
      expect(dailyFps.structuralMode).toBe(true)
      expect(dailyFps.battle.structuralMode).toBe(true)
      expect(dailyFps.battle.schedule).toEqual(dailyClassic.battle.schedule)
      expect(dailyFps.battle.schedule).not.toEqual(fpsStages[3])

      const restored = Campaign.resume(dailyFps.snapshot()).run
      expect(restored.daily).toBe(true)
      expect(restored.structuralMode).toBe(true)
      expect(restored.battle.schedule).toEqual(dailyClassic.battle.schedule)
    }

    // 4. fpsStages pacing & vanguard shield checks
    {
      const fps1Times = [...new Set(fpsStages[0].map(s => s.time))].sort((a, b) => a - b)
      for (let i = 1; i < fps1Times.length; i++) {
        expect(fps1Times[i] - fps1Times[i - 1]).toBeLessThanOrEqual(3.5)
      }
      const fps2OpeningSkulls = fpsStages[1].filter(s => s.time === 0 && s.kind === 'skull')
      expect(fps2OpeningSkulls.every(s => s.progress === .55)).toBe(true)
      for (const stage of fpsStages) {
        const guards = stage.filter(s => s.kind === 'guard')
        expect(guards.length).toBeGreaterThan(0)
        expect(guards.every(s => s.shield)).toBe(true)
      }
    }
  })

  it('M1 核心平衡：禁用 2D 旁路、普通石砖不破盾、床弩限 2 目标优先级、坍塌与重型击杀奖备砖', () => {
    // 1. structuralMode ignores input.fire and input.combo
    {
      const battle = new Battle(
        fullWall(),
        [{lane: 1, time: 0, progress: .4, kind: 'skull', offset: 0}],
        5, 0, [], {structuralMode: true}
      )
      for (let i = 0; i < 60; i++) battle.tick({aim: 1, fire: true, combo: true})
      expect(battle.stats.throws).toBe(0)
      expect(battle.stats.combos).toBe(0)
      expect(battle.flights).toHaveLength(0)
    }

    // 2. Single brick pull throw deals 0 dmg and does NOT strip shield in structuralMode
    {
      const battle = new Battle(
        fullWall(),
        [{lane: 1, time: 0, progress: .5, kind: 'guard', shield: true, offset: 0}],
        5, 0, [], {structuralMode: true}
      )
      battle.tick({aim: 1})
      expect(battle.pullBrick({lane: 1, col: 2, row: 3}, 1, 'player')).toBe(true)
      for (let i = 0; i < 25; i++) battle.tick({aim: 1})
      const guard = battle.enemies[0]!
      expect(guard.hp).toBe(2)
      expect(guard.shield).toBe(true)
      expect(battle.effects.some(e => e.kind === 'block')).toBe(true)
    }

    // 3. Ballista hits at most 2 targets, prioritizing siege/shielded units first and stripping shields
    {
      const battle = new Battle(
        fullWall(),
        [
          {lane: 0, time: 0, progress: .8, kind: 'skull', offset: 0},
          {lane: 0, time: 0, progress: .4, kind: 'sapper', shield: true, offset: 0},
          {lane: 0, time: 0, progress: .5, kind: 'mantlet', shield: true, offset: 0}
        ],
        5, 0, [], {structuralMode: true}
      )
      carve(battle, [{lane: 0, col: 2, row: 1}, {lane: 0, col: 2, row: 2}])
      battle.tick({aim: 0})
      expect(battle.fireHeavyWeapon(0, 'ballista')).toBe(true)
      // Skull at 0.8 was skipped in favor of mantlet (0.5) and sapper (0.4); both killed (4 dmg) leaving skull untouched.
      expect(battle.enemies.some(e => e.kind === 'skull')).toBe(true)
      expect(battle.enemies.some(e => e.kind === 'sapper')).toBe(false)
      expect(battle.enemies.some(e => e.kind === 'mantlet')).toBe(false)
      expect(battle.enemies).toHaveLength(1)
    }

    // 4. Collapse kill awards +1 reserve; ram/king kill awards +1 reserve; king takes 65% collapse dmg
    {
      const battle = new Battle(
        fullWall(),
        [
          {lane: 1, time: 0, progress: .85, kind: 'guard', shield: true, offset: 0},
          {lane: 1, time: 0, progress: .85, kind: 'king', offset: 0}
        ],
        5, 0, [], {template: 'overhang_trap', structuralMode: true}
      )
      battle.tick({aim: 1})
      expect(battle.pullBrick({lane: 1, col: 2, row: 1}, 1, 'player')).toBe(true)
      for (let i = 0; i < 30; i++) battle.tick({aim: 1})
      expect(battle.tacticalStats.crushed).toBe(1)
      expect(battle.reserve).toBe(1)
      const king = battle.enemies.find(e => e.kind === 'king')!
      // overhang_trap col 2 rows 2+3 = 15 dmg; 65% = Math.round(9.75) = 10 -> 22 - 10 = 12
      expect(king.hp).toBe(12)
      expect(king.armorCrack).toBeGreaterThan(0)
      expect(battle.bossPhase2).toBe(true)
    }
  })

  it('败北诊断优先播报突入马道与破门，并拆分撞墙与破门统计', async () => {
    const prevDoc = (globalThis as {document?: unknown}).document
    const dialog = {
      className: '',
      innerHTML: '',
      open: false,
      scrollTop: 0,
      showModal() {this.open = true},
      focus() {},
      close() {this.open = false}
    }
    const prevBody = (globalThis as {document?: {body?: unknown}}).document?.body
    ;(globalThis as {document?: unknown}).document = {
      getElementById: () => dialog,
      body: {classList: {add() {}, remove() {}}}
    }
    try {
      const {endPanel} = await import('../src/siege/panels')
      const run = new Campaign(45, false, true)
      run.battle.tacticalStats.collapses = 0
      run.battle.tacticalStats.intruders = 1
      run.battle.intruderBreaches = 1
      run.battle.stats.breaches = 5
      run.battle.crashed = 7
      run.battle.gate = 0
      run.battle.result = 'lost'
      endPanel(run)
      expect(dialog.innerHTML).toContain('突入马道')
      expect(dialog.innerHTML).not.toContain('尚未触发「外塌倒塌」')
      expect(dialog.innerHTML).toContain('撞墙 <b>2</b>')
      expect(dialog.innerHTML).toContain('破门 <b>5</b>')
      // A runner that entered but was cleared must not be blamed for a later,
      // unrelated wall breach; only an actual inside gate breach takes priority.
      run.battle.intruderBreaches = 0
      endPanel(run)
      expect(dialog.innerHTML).not.toContain('突入马道')
    } finally {
      if (prevDoc === undefined) delete (globalThis as {document?: unknown}).document
      else (globalThis as {document?: unknown}).document = prevDoc
      void prevBody
    }
  })

  it('M4 两阶段铁冠王：一阶段举盾减伤、臼炮破盾 10 秒 1.5x 易伤、二阶段狂暴召唤两翼快兵并保持守恒', () => {
    const battle = new Battle(
      fullWall(),
      [{lane: 1, time: 0, progress: .65, kind: 'king', offset: 0}],
      5, 4, [], {structuralMode: true}
    )
    // Open a 3x3 breach on lane 1 so both ballista and mortar are unlocked.
    carve(battle, [
      {lane: 1, col: 1, row: 0}, {lane: 1, col: 2, row: 0}, {lane: 1, col: 3, row: 0},
      {lane: 1, col: 1, row: 1}, {lane: 1, col: 2, row: 1}, {lane: 1, col: 3, row: 1},
      {lane: 1, col: 1, row: 2}, {lane: 1, col: 2, row: 2}, {lane: 1, col: 3, row: 2}
    ])
    battle.tick({aim: 1})
    const king = battle.enemies.find(e => e.kind === 'king')!
    const startHp = king.hp

    // Phase 1: direct ballista hit is mitigated by iron shield (4 -> 1).
    expect(battle.fireHeavyWeapon(1, 'ballista')).toBe(true)
    expect(king.hp).toBe(startHp - 1)
    expect(battle.effects.some(e => e.kind === 'block')).toBe(true)

    // Mortar ignores the iron shield, deals its full 5 damage, and opens a 600-tick crack window.
    expect(battle.fireHeavyWeapon(1, 'mortar')).toBe(true)
    expect(king.armorCrack).toBe(600)
    expect(king.hp).toBe(startHp - 6)

    // Wait out ballista cooldown, then strike during armorCrack -> 4 * 1.5 = 6 damage, pushing <= 60% HP into Phase 2!
    for (let t = 0; t < 165; t++) battle.tick({aim: 1})
    expect(battle.fireHeavyWeapon(1, 'ballista')).toBe(true)
    expect(battle.bossPhase2).toBe(true)
    expect(battle.effects.some(e => e.kind === 'phase')).toBe(true)
    // Flanking runners summoned on left (0) and right (2) lanes with conservation preserved.
    expect(battle.enemies.some(e => e.kind === 'runner' && e.lane === 0)).toBe(true)
    expect(battle.enemies.some(e => e.kind === 'runner' && e.lane === 2)).toBe(true)
    expect(battle.remaining + battle.stats.kills + battle.crashed).toBe(battle.schedule.length)
  })

  it('M4 纯 3D 战利品、前置快捷工坊、3D 四维评分与 3.5 秒穿洞预警', async () => {
    const {score} = await import('../src/siege/report')
    const {preIntrusionLanes} = await import('../src/siege/fps/hud')

    // 1. Structural campaign offers pure-3D rewards on S1 win & opens quick-fortify workshop on S2 ready.
    const run = new Campaign(45, false, true)
    run.battle.result = 'won'
    expect(run.choices).toEqual(['overhang_heavy', 'pierce_bolt', 'repair'])
    run.choose('pierce_bolt')
    expect(run.stage).toBe(1)
    expect(run.battle.perks).toContain('pierce_bolt')

    // Early quick-fortify workshop on Stage 1 keeps 72-brick wall and saves/resumes cleanly.
    const shop = run.rebuild()
    expect(shop.quickFortify).toBe(true)
    shop.setElement({lane: 0, col: 2, row: 1}, 'keystone')
    const snap = run.snapshot(shop)
    const resumed = Campaign.resume(snap)
    expect(resumed.shop?.quickFortify).toBe(true)
    run.deploy(shop)
    expect(run.stage).toBe(1)
    expect(run.elements['0,2,1']).toBe('keystone')

    // 2. Pure-3D 4-axis scoring rewards collapses/weapons/gate/zero-intrusion without 2D bestCombo.
    run.battle.tacticalStats.collapses = 3
    run.battle.tacticalStats.crushed = 4
    run.battle.tacticalStats.weaponKills = 10
    run.battle.tacticalStats.repairs = 1
    run.battle.tacticalStats.intruders = 0
    const rating = score(run.battle)
    expect(rating.structural).toBeDefined()
    expect(rating.grade).toBe('S')
    expect(rating.points).toBeGreaterThanOrEqual(85)

    // Stage-1 rewards unlock the same quick workshop on Stage 2; the later
    // Stage-2 victory still takes the full 84-brick expansion path.
    run.battle.result = 'won'
    expect(run.choices).toEqual(['blaze_oil', 'mason_kit', 'repair'])
    run.choose('mason_kit')
    expect(run.stage).toBe(2)
    const secondQuickShop = run.rebuild()
    expect(secondQuickShop.quickFortify).toBe(true)
    run.deploy(secondQuickShop)
    run.battle.result = 'won'
    const expansion = run.rebuild()
    expect(expansion.quickFortify).toBe(false)
    expect(expansion.wall.every(lane => lane.length === 7)).toBe(true)

    // 3. 3.5s pre-intrusion warning fires when a runner approaches a breach-risk lane.
    const b = new Battle(
      fullWall(),
      [{lane: 2, time: 0, progress: .62, kind: 'runner', offset: 0}],
      5, 2, ['mason_kit'], {structuralMode: true}
    )
    expect(b.reserve).toBe(4) // mason_kit grants +2 starting reserve
    carve(b, [{lane: 2, col: 2, row: 0}, {lane: 2, col: 2, row: 1}, {lane: 2, col: 2, row: 2}])
    b.tick({aim: 2})
    expect(preIntrusionLanes(b)).toContain(2)
    expect(preIntrusionLanes(b)).not.toContain(0)
  })

  it('M4 四种 3D Perk：悬挑扩域加回收、三连弩、炽油延时增伤、巧匠开局与 deterministic 返还', () => {
    const collapseWith = (perks: ('overhang_heavy')[]) => {
      const battle = new Battle(fullWall(), [
        {lane: 1, time: 0, progress: .57, kind: 'guard', offset: 0},
        {lane: 1, time: 0, progress: .85, kind: 'guard', offset: 1}
      ], 5, 0, perks, {template: 'overhang_trap', structuralMode: true})
      battle.tick({aim: 1})
      expect(battle.getPreview({lane: 1, col: 2, row: 1}).clusters[0]?.minProgress).toBeLessThan(.6)
      for (const enemy of battle.enemies) enemy.stun = 1000
      expect(battle.pullBrick({lane: 1, col: 2, row: 1}, 1, 'player')).toBe(true)
      for (let i = 0; i < 30; i++) battle.tick({aim: 1})
      return battle
    }
    const widened = collapseWith(['overhang_heavy'])
    expect(widened.tacticalStats.crushed).toBe(2)
    expect(widened.reserve).toBe(4) // two normal collapse recoveries + two perk bonuses
    expect(widened.rubbleZones[0]?.minProgress).toBeLessThan(.6)

    const ballista = new Battle(fullWall(), [
      {lane: 0, time: 0, progress: .8, kind: 'skull', offset: 0},
      {lane: 0, time: 0, progress: .4, kind: 'sapper', shield: true, offset: 0},
      {lane: 0, time: 0, progress: .5, kind: 'mantlet', shield: true, offset: 0}
    ], 5, 0, ['pierce_bolt'], {structuralMode: true})
    carve(ballista, [{lane: 0, col: 2, row: 1}, {lane: 0, col: 2, row: 2}])
    ballista.tick({aim: 0})
    expect(ballista.fireHeavyWeapon(0, 'ballista')).toBe(true)
    expect(ballista.enemies).toHaveLength(0)
    expect(ballista.weaponReady.ballista - ballista.frame).toBe(141)

    const blaze = new Battle(fullWall(), [
      {lane: 0, time: 0, progress: .86, kind: 'king', offset: 0}
    ], 5, 0, ['blaze_oil'], {template: 'powder_flame', structuralMode: true})
    carve(blaze, [
      {lane: 0, col: 1, row: 0}, {lane: 0, col: 1, row: 1},
      {lane: 0, col: 2, row: 0}, {lane: 0, col: 2, row: 1}
    ])
    blaze.tick({aim: 0})
    const king = blaze.enemies[0]!
    expect(blaze.fireHeavyWeapon(0, 'oil')).toBe(true)
    expect(king.hp).toBe(21)
    expect(blaze.fireHeavyWeapon(0, 'fire_lance')).toBe(true)
    expect(king.hp).toBe(19) // 5-impact flame reduced to 2 by the intact iron shield
    expect(blaze.rubbleZones.filter(z => z.kind === 'oil').every(z => z.untilFrame - blaze.frame === 540)).toBe(true)

    const mason = new Battle(fullWall(), [], 5, 3, ['mason_kit'], {structuralMode: true})
    expect(mason.reserve).toBe(5)
    carve(mason, [
      {lane: 0, col: 2, row: 0}, {lane: 0, col: 2, row: 1}, {lane: 0, col: 2, row: 2},
      {lane: 1, col: 2, row: 0}, {lane: 1, col: 2, row: 1}, {lane: 1, col: 2, row: 2}
    ])
    expect(mason.repairBrick({lane: 0, col: 2, row: 0})).toBe(true)
    expect(mason.reserve).toBe(4)
    expect(mason.repairBrick({lane: 1, col: 2, row: 0})).toBe(true)
    expect(mason.reserve).toBe(4) // second qualifying repair refunds its cost
  })

  it('M4 快捷工坊限制 6 个自定义特殊元件，inside 破门只计一次突入且 Boss 二阶段提速 25%', () => {
    const run = new Campaign(45, false, true)
    run.battle.result = 'won'
    run.choose('overhang_heavy')
    const shop = run.rebuild()
    const custom = ([0, 1, 2] as const).flatMap(lane => [0, 1].map(row => ({lane, col: 0, row})))
    for (const [i, coord] of custom.entries()) {
      expect(shop.setElement(coord, i % 2 ? 'overhang' : 'keystone')).toBe(true)
    }
    expect(Object.keys(shop.elements)).toHaveLength(6)
    expect(shop.setElement({lane: 2, col: 1, row: 0}, 'charge')).toBe(false)

    const battle = new Battle(fullWall(), [
      {lane: 0, time: 0, progress: .99, kind: 'runner', offset: 0}
    ], 5, 0, [], {structuralMode: true})
    battle.tick({aim: 0})
    const runner = battle.enemies[0]!
    runner.phase = 'inside'
    runner.insideProgress = 1
    battle.tick({aim: 0})
    expect(battle.tacticalStats.intruders).toBe(1)
    expect(battle.intruderBreaches).toBe(1)

    const normal = new Battle(fullWall(), [{lane: 1, time: 0, progress: .4, kind: 'king', offset: 0}], 5, 0, [], {structuralMode: true})
    const enraged = new Battle(fullWall(), [{lane: 1, time: 0, progress: .4, kind: 'king', offset: 0}], 5, 0, [], {structuralMode: true})
    normal.tick({aim: 1})
    enraged.tick({aim: 1})
    enraged.bossPhase2 = true
    const beforeNormal = normal.enemies[0]!.progress
    const beforeEnraged = enraged.enemies[0]!.progress
    normal.tick({aim: 1})
    enraged.tick({aim: 1})
    expect((enraged.enemies[0]!.progress - beforeEnraged) / (normal.enemies[0]!.progress - beforeNormal)).toBeCloseTo(1.25, 5)
  })
})