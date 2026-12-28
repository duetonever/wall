import {describe, expect, it} from 'vitest'
import type {Road} from '../src/core/types'
import type {Depth, Element, WallSection, WallStructure, WeaponId} from '../src/siege/contracts'
import type {Block, Wall} from '../src/siege/wall'
import {
  analyzeStability,
  cloneStructure,
  computeCollapse,
  createStructure,
  detectGaps,
  evaluateGapWeapons,
  groundedSet,
  hasBreachRisk,
  maxHpFor,
  previewCollapse,
  removeBrickAt,
  repairBrickAt,
  setCellElement,
  syncWallFromStructure
} from '../src/siege/structure'

function fullWall(cols = 6): Wall {
  return [0, 1, 2].map(() =>
    Array.from({length: cols}, () => Array.from({length: 4}, () => 'stone'))
  ) as Wall
}

function blankSection(lane: Road = 0, cols = 6): WallSection {
  return {
    lane,
    cols,
    rows: 4,
    cells: Array.from({length: cols}, () => Array.from({length: 4}, () => null))
  }
}

function put(
  section: WallSection,
  col: number,
  row: number,
  element: Element = 'plain',
  kind: Block = 'stone',
  depth: Depth = element === 'overhang' ? 1 : 2
): void {
  let id = 1
  for (const column of section.cells) {
    for (const cell of column) if (cell) id = Math.max(id, cell.id + 1)
  }
  const hp = maxHpFor(kind, element)
  section.cells[col][row] = {id, kind, element, depth, hp, maxHp: hp}
}

function sectionWithEmpty(empty: [number, number][]): WallSection {
  const section = blankSection()
  for (let col = 0; col < section.cols; col++) {
    for (let row = 0; row < section.rows; row++) put(section, col, row)
  }
  for (const [col, row] of empty) section.cells[col][row] = null
  return section
}

function unlocks(section: WallSection): boolean[] {
  const statuses = evaluateGapWeapons(section)
  const order: WeaponId[] = ['ballista', 'oil', 'fire_lance', 'mortar']
  return order.map(weapon => statuses.find(status => status.weapon === weapon)?.unlocked ?? false)
}

describe('墙体结构与接地', () => {
  it('创建稳定递增 id、固定四行与正确耐久，并压缩同步墙体列', () => {
    const wall = fullWall()
    wall[0][1][0] = 'heavy'
    const structure = createStructure(wall)
    const ids = structure.flatMap(section => section.cells.flatMap(column => column.flatMap(cell => cell ? [cell.id] : [])))
    expect(ids).toHaveLength(72)
    expect(new Set(ids).size).toBe(72)
    expect(Math.min(...ids)).toBe(1)
    expect([...ids].sort((a, b) => a - b)).toEqual(ids)
    expect(structure.every(section => section.rows === 4 && section.cols === 6)).toBe(true)
    expect(structure[0].cells[0][0]).toMatchObject({element: 'pier', hp: 3, maxHp: 3, depth: 2})
    expect(structure[0].cells[1][0]).toMatchObject({kind: 'heavy', hp: 2, maxHp: 2})
    expect(structure[0].cells[0][3]?.element).toBe('plain')

    removeBrickAt(structure, {lane: 0, col: 1, row: 0})
    syncWallFromStructure(wall, structure)
    expect(wall[0][1]).toEqual(['stone', 'stone', 'stone'])
  })

  it('BFS 固定顺序处理地基、竖直支撑、侧向预算与石柱锚点', () => {
    const section = blankSection(0, 5)
    put(section, 0, 0)
    put(section, 0, 1)
    put(section, 1, 1)
    put(section, 2, 1)
    put(section, 3, 1)
    put(section, 4, 2, 'pier')

    const grounded = groundedSet(section)
    expect([...grounded]).toEqual(['0,0', '4,2', '0,1', '1,1', '2,1'])
    expect(grounded.has('3,1')).toBe(false)
    expect([...groundedSet(section)]).toEqual([...grounded])
  })
})

describe('模板与定向坍塌', () => {
  it('拱券模板留出一抽即开的 1×2 枪眼，楔石与上方砖保持稳定', () => {
    const structure = createStructure(fullWall(), 'arch_ballista')
    for (const section of structure) {
      expect(section.cells[2][0]).toBeNull()
      expect(section.cells[2][1]).toMatchObject({element: 'plain', depth: 2})
      expect(section.cells[2][2]?.element).toBe('keystone')
      expect(section.cells[3][2]?.element).toBe('keystone')
      for (const col of [0, section.cols - 1]) {
        for (let row = 0; row < 3; row++) expect(section.cells[col][row]?.element).toBe('pier')
      }
    }

    const section = structure[0]
    const snapshot = structuredClone(section)
    const result = computeCollapse(section, {col: 2, row: 1})
    expect(result.fallen).toEqual([])
    expect(section).toEqual(snapshot)
    const supported = groundedSet(section, {col: 2, row: 1})
    expect(supported.has('2,2')).toBe(true)
    expect(supported.has('2,3')).toBe(true)

    removeBrickAt(structure, {lane: 0, col: 2, row: 1})
    expect(detectGaps(section).some(gap => gap.width === 1 && gap.height === 2)).toBe(true)
    expect(unlocks(section)).toEqual([true, false, false, false])
  })

  it('悬挑抽掉楔石后，重块及其上方砖定向外塌', () => {
    const structure = createStructure(fullWall(), 'overhang_trap')
    const section = structure[0]
    for (const col of [2, 3]) {
      expect(section.cells[col][1]?.element).toBe('keystone')
      expect(section.cells[col][2]).toMatchObject({element: 'overhang', depth: 1, hp: 2})
      expect(section.cells[col][3]).toMatchObject({element: 'overhang', depth: 1, hp: 2})
    }

    const result = computeCollapse(section, {col: 2, row: 1})
    expect(result.fallen.map(brick => [brick.col, brick.row])).toEqual([[2, 2], [2, 3]])
    expect(result.clusters).toHaveLength(1)
    expect(result.clusters[0]).toMatchObject({
      direction: 'outward',
      minProgress: 0.72,
      maxProgress: 1,
      totalMass: 6,
      damage: 15
    })

    const preview = previewCollapse(structure, {lane: 0, col: 2, row: 1})
    expect(preview).toMatchObject({stressLevel: 'collapse_out', outwardCount: 2, estimatedDamage: 15})
    expect(preview.flags).toContain('悬挑重块坠落')
  })

  it('内皮拆砖产生 inward 坍塌与中文预警', () => {
    const structure = createStructure(fullWall(1), 'standard')
    for (let row = 0; row < 4; row++) setCellElement(structure, {lane: 0, col: 0, row}, 'plain')
    structure[0].cells[0][0]!.depth = 0

    const preview = previewCollapse(structure, {lane: 0, col: 0, row: 0})
    expect(preview.stressLevel).toBe('collapse_in')
    expect(preview.inwardCount).toBe(3)
    expect(preview.clusters.every(cluster => cluster.direction === 'inward')).toBe(true)
    expect(preview.clusters.every(cluster => cluster.minProgress === 0.95 && cluster.maxProgress === 1)).toBe(true)
    expect(preview.flags.some(flag => flag.includes('内塌警告'))).toBe(true)
  })

  it('火药沿 8 邻域连锁，炸碎非石柱砖并形成贯通大缺口', () => {
    const structure = createStructure(fullWall(), 'powder_flame')
    setCellElement(structure, {lane: 0, col: 0, row: 0}, 'pier')
    const result = computeCollapse(structure[0], {col: 2, row: 1})
    expect(result.chargeChain.map(coord => `${coord.col},${coord.row}`).sort()).toEqual(['1,1', '2,1', '3,1', '4,1'])
    expect(result.fallen.some(brick => brick.col === 0 && brick.row === 0)).toBe(false)

    const preview = previewCollapse(structure, {lane: 0, col: 2, row: 1})
    expect(preview.triggersCharge).toBe(true)
    expect(preview.opensBreach).toBe(true)
    expect(preview.flags[0]).toBe('火药连锁引爆 ×4')
  })
})

describe('缺口武器与修复', () => {
  it.each([
    {name: '床弩竖向枪眼', empty: [[2, 1], [2, 2]] as [number, number][], expected: [true, false, false, false]},
    {name: '滚油触地横口', empty: [[1, 0], [2, 0]] as [number, number][], expected: [false, true, false, false]},
    {name: '喷火筒方口', empty: [[1, 1], [2, 1], [1, 2], [2, 2]] as [number, number][], expected: [true, false, true, false]},
    {name: '臼炮顶部开口', empty: [[1, 3], [2, 3], [3, 3]] as [number, number][], expected: [false, false, false, true]}
  ])('$name 按严格尺寸解锁', ({empty, expected}) => {
    expect(unlocks(sectionWithEmpty(empty))).toEqual(expected)
  })

  it('只有触地且高度至少 3 的缺口产生 breachRisk', () => {
    const bottom = sectionWithEmpty([[2, 0], [2, 1], [2, 2]])
    const top = sectionWithEmpty([[2, 1], [2, 2], [2, 3]])
    expect(hasBreachRisk(bottom)).toBe(true)
    expect(hasBreachRisk(top)).toBe(false)

    const structure: WallStructure = [bottom, blankSection(1), blankSection(2)]
    expect(analyzeStability(structure, 0).breachRisk).toBe(true)
  })

  it('repairBrickAt 拒绝悬空放置，修复后 id 继续递增', () => {
    const structure = createStructure(fullWall(1), 'standard')
    for (const row of [3, 2, 1, 0]) removeBrickAt(structure, {lane: 0, col: 0, row})

    expect(repairBrickAt(structure, {lane: 0, col: 0, row: 2})).toBe(false)
    expect(structure[0].cells[0][2]).toBeNull()
    expect(repairBrickAt(structure, {lane: 0, col: 0, row: 0}, 'heavy')).toBe(true)
    const baseId = structure[0].cells[0][0]!.id
    expect(repairBrickAt(structure, {lane: 0, col: 0, row: 1})).toBe(true)
    expect(structure[0].cells[0][1]!.id).toBeGreaterThan(baseId)
    expect(repairBrickAt(structure, {lane: 0, col: 0, row: 1})).toBe(false)
  })

  it('预览、爆破、接地与深克隆双跑完全一致且不污染输入', () => {
    const structure = createStructure(fullWall(), 'powder_flame')
    const snapshot = structuredClone(structure)
    const coord = {lane: 0, col: 2, row: 1} as const

    const first = previewCollapse(structure, coord)
    const second = previewCollapse(cloneStructure(structure), coord)
    expect(second).toEqual(first)
    expect(computeCollapse(structure[0], coord)).toEqual(computeCollapse(structure[0], coord))
    expect([...groundedSet(structure[0])]).toEqual([...groundedSet(structure[0])])
    expect(structure).toEqual(snapshot)
  })
})