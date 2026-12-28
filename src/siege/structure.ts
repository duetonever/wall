import {roads, type Road} from '../core/types'
import type {Block, Stack, Wall} from './wall'
import {
  WEAPON_SPECS,
  type BrickCell,
  type BrickCoord,
  type CollapseCluster,
  type CollapseDirection,
  type CollapsePreview,
  type Depth,
  type Element,
  type FallenBrick,
  type GapSegment,
  type GapWeaponStatus,
  type StabilityReport,
  type TemplateId,
  type WallSection,
  type WallStructure,
  type WeaponId
} from './contracts'

export const LANE_ROADS = roads
export const WEAPON_ORDER: WeaponId[] = ['ballista', 'oil', 'fire_lance', 'mortar']
export const COLLAPSE_WARNING_TICKS = 36

const cellKey = (col: number, row: number) => col + ',' + row
const NEIGHBORS_8 = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1], [0, 1],
  [1, -1], [1, 0], [1, 1]
] as const
const NEIGHBORS_4 = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const

export function maxHpFor(kind: Block, element: Element = 'plain'): number {
  if (element === 'pier') return 3
  if (element === 'overhang') return 2
  return kind === 'heavy' ? 2 : 1
}

export function massOf(cell: {kind: Block; element: Element}): number {
  if (cell.element === 'overhang' || cell.element === 'pier') return 3
  if (cell.kind === 'heavy') return 2
  return 1
}

/** Depth: 1 for outer-face overhang blocks, 2 for full-through masonry (0 is inner face). */
export function depthFor(_col: number, _cols: number, element: Element): Depth {
  return element === 'overhang' ? 1 : 2
}

function cloneSection(section: WallSection): WallSection {
  return {
    lane: section.lane,
    cols: section.cols,
    rows: section.rows,
    cells: section.cells.map(column => column.map(cell => cell ? {...cell} : null))
  }
}

export function cloneStructure(structure: WallStructure): WallStructure {
  return structure.map(cloneSection) as WallStructure
}

function setSectionElement(section: WallSection, col: number, row: number, element: Element): void {
  const cell = section.cells[col]?.[row]
  if (!cell) return
  cell.element = element
  cell.depth = depthFor(col, section.cols, element)
  cell.maxHp = maxHpFor(cell.kind, element)
  cell.hp = cell.maxHp
}

function resetSection(section: WallSection): void {
  for (let col = 0; col < section.cols; col++) {
    for (let row = 0; row < section.rows; row++) {
      const cell = section.cells[col]?.[row]
      if (!cell) continue
      cell.element = 'plain'
      cell.depth = depthFor(col, section.cols, 'plain')
      cell.maxHp = maxHpFor(cell.kind)
      cell.hp = cell.maxHp
    }
  }
}

function refreshDepths(section: WallSection): void {
  for (let col = 0; col < section.cols; col++) {
    for (let row = 0; row < section.rows; row++) {
      const cell = section.cells[col]?.[row]
      if (cell) cell.depth = depthFor(col, section.cols, cell.element)
    }
  }
}

function centerColumn(section: WallSection): number {
  if (section.cols <= 2) return Math.max(0, Math.floor((section.cols - 1) / 2))
  return Math.min(section.cols - 2, Math.max(1, Math.floor((section.cols - 1) / 2)))
}

function topRow(section: WallSection, col: number): number {
  for (let row = section.rows - 1; row >= 0; row--) {
    if (section.cells[col]?.[row]) return row
  }
  return -1
}

function bottomRow(section: WallSection, col: number): number {
  for (let row = 0; row < section.rows; row++) {
    if (section.cells[col]?.[row]) return row
  }
  return -1
}

function placeSidePiers(section: WallSection): void {
  if (!section.cols) return
  for (const col of [0, section.cols - 1]) {
    for (let row = 0; row < Math.min(3, section.rows); row++) {
      setSectionElement(section, col, row, 'pier')
    }
  }
}

/** Pre-cut the upper half of a 1x2 loophole; the brick at (col,1) is the single plug. */
function carveLoophole(section: WallSection, arch: boolean): void {
  if (section.cols < 3 || section.rows < 3) return
  const col = centerColumn(section)
  if (section.cells[col]?.[2]) section.cells[col][2] = null
  if (!arch) return
  for (const [c, r] of [[col, 3], [col - 1, 3], [col + 1, 3], [col - 1, 2], [col + 1, 2]] as const) {
    setSectionElement(section, c, r, 'keystone')
  }
}

function placeOverhangTrap(section: WallSection): void {
  const start = Math.ceil(section.cols / 2)
  const end = section.cols - 2
  for (let col = Math.max(1, start); col <= end; col++) {
    const row = topRow(section, col)
    if (row < 0) continue
    setSectionElement(section, col, row, 'overhang')
    // Keystone support directly beneath the overhanging block.
    if (row > 0 && section.cells[col]?.[row - 1]?.element === 'plain') {
      setSectionElement(section, col, row - 1, 'keystone')
    }
  }
}

function placePowderFlame(section: WallSection): void {
  if (section.cols < 4) return
  const middle = section.lane === 1
  const c = middle ? centerColumn(section) : Math.max(1, Math.min(section.cols - 2, Math.floor(section.cols / 2)))
  const chargeCols = middle ? [c, Math.min(section.cols - 2, c + 1)] : [c]
  const first = chargeCols[0]
  const last = chargeCols[chargeCols.length - 1]
  for (const col of chargeCols) {
    for (const row of [1, 2]) setSectionElement(section, col, row, 'charge')
  }
  const bond = (col: number, row: number) => {
    if (col < 1 || col > section.cols - 2) return
    const cell = section.cells[col]?.[row]
    if (cell && cell.element === 'plain') setSectionElement(section, col, row, 'bond')
  }
  for (const row of [0, 3]) {
    for (let col = first - 1; col <= last + 1; col++) bond(col, row)
  }
  for (const col of [first - 1, last + 1]) {
    for (const row of [1, 2]) bond(col, row)
  }
}

export function applyTemplate(structure: WallStructure, template: TemplateId): WallStructure {
  for (const section of structure) {
    resetSection(section)
    if (template === 'standard') {
      placeSidePiers(section)
    } else if (template === 'arch_ballista') {
      placeSidePiers(section)
      if (section.cols > 3) {
        // Pre-cut ground slot + single plug at (2,1) makes a one-pull 1x2 loophole.
        if (section.cells[2]) section.cells[2][0] = null
        setSectionElement(section, 2, 1, 'plain')
        for (const col of [2, 3]) setSectionElement(section, col, 2, 'keystone')
      }
    } else if (template === 'overhang_trap') {
      if (section.cols > 3) {
        for (const col of [2, 3]) {
          setSectionElement(section, col, 1, 'keystone')
          for (const row of [2, 3]) setSectionElement(section, col, row, 'overhang')
        }
      }
    } else if (template === 'powder_flame') {
      if (section.cols > 3) {
        for (const col of [2, 3]) {
          setSectionElement(section, col, 1, 'charge')
          setSectionElement(section, col, 2, 'bond')
        }
        for (const col of [1, 4]) {
          if (col < section.cols) setSectionElement(section, col, 1, 'charge')
        }
      }
    }
  }
  for (const section of structure) {
    refreshDepths(section)
    for (let col = 0; col < section.cols; col++) {
      for (let row = 0; row < section.rows; row++) {
        const cell = section.cells[col]?.[row]
        if (cell) {
          cell.maxHp = maxHpFor(cell.kind, cell.element)
          cell.hp = Math.min(cell.hp, cell.maxHp)
        }
      }
    }
  }
  return structure
}

export function createStructure(wall: Wall, template: TemplateId = 'standard'): WallStructure {
  let nextId = 1
  const structure = roads.map(lane => {
    const stacks = wall[lane] ?? []
    const cols = stacks.length
    // An arch template wall synced back to Wall has its cut ground brick removed,
    // shortening column 2 by one. Lift that column back into rows 1..3 so applying
    // the template a second time is idempotent instead of cutting another brick.
    const maxLen = stacks.reduce((max, stack) => Math.max(max, stack?.length ?? 0), 0)
    const liftArch = template === 'arch_ballista' && stacks.length > 2 &&
      maxLen >= 4 && (stacks[2]?.length ?? 0) === maxLen - 1
    const cells: (BrickCell | null)[][] = []
    for (let col = 0; col < cols; col++) {
      const stack: Stack = stacks[col] ?? []
      const column: (BrickCell | null)[] = []
      for (let row = 0; row < 4; row++) {
        const kind = liftArch && col === 2 ? (row === 0 ? undefined : stack[row - 1]) : stack[row]
        if (kind === undefined) {
          column.push(null)
        } else {
          const hp = maxHpFor(kind)
          column.push({id: nextId++, kind, element: 'plain', depth: 2, hp, maxHp: hp})
        }
      }
      cells.push(column)
    }
    return {lane, cols, rows: 4, cells}
  }) as WallStructure
  return applyTemplate(structure, template)
}

export function countStructure(structure: WallStructure): number {
  let total = 0
  for (const section of structure) {
    for (const column of section.cells) {
      for (const cell of column) if (cell) total++
    }
  }
  return total
}

export function syncWallFromStructure(wall: Wall, structure: WallStructure): void {
  for (const lane of roads) {
    const section = structure[lane]
    const stacks: Stack[] = []
    for (let col = 0; col < section.cols; col++) {
      const stack: Block[] = []
      for (let row = 0; row < section.rows; row++) {
        const cell = section.cells[col]?.[row]
        if (cell) stack.push(cell.kind)
      }
      stacks.push(stack)
    }
    wall[lane] = stacks
  }
}

/** Rebuild cells from live wall stacks while retaining matching bricks' identities. */
export function syncStructureFromWall(structure: WallStructure, wall: Wall): void {
  let nextId = 1
  for (const section of structure) {
    for (const column of section.cells) {
      for (const cell of column) if (cell) nextId = Math.max(nextId, cell.id + 1)
    }
  }
  for (const lane of roads) {
    const section = structure[lane]
    const stacks = wall[lane] ?? []
    const cols = stacks.length
    const rows = Math.max(4, section.rows, ...stacks.map(stack => stack.length), 1)
    const cells: (BrickCell | null)[][] = []
    for (let col = 0; col < cols; col++) {
      const column: (BrickCell | null)[] = []
      for (let row = 0; row < rows; row++) {
        const kind = stacks[col]?.[row]
        if (kind === undefined) {
          column.push(null)
          continue
        }
        const old = section.cells[col]?.[row]
        if (old?.kind === kind) {
          column.push(old)
        } else {
          const hp = maxHpFor(kind)
          column.push({id: nextId++, kind, element: 'plain', depth: 2, hp, maxHp: hp})
        }
      }
      cells.push(column)
    }
    section.cols = cols
    section.rows = rows
    section.cells = cells
    refreshDepths(section)
  }
}

function occupied(
  section: WallSection,
  col: number,
  row: number,
  exclude?: {col: number; row: number}
): BrickCell | undefined {
  if (col < 0 || row < 0 || col >= section.cols || row >= section.rows) return undefined
  if (exclude && exclude.col === col && exclude.row === row) return undefined
  return section.cells[col]?.[row] ?? undefined
}

/**
 * Deterministic support BFS in a fixed order:
 * - Foundation row 0 and every pier column bottom are grounded.
 * - Vertical load travels upward, but overhang bricks carry zero load above them.
 * - Lateral interlock grants a cantilever budget of 2 (4 for bond); overhang bricks
 *   cannot be held laterally at all.
 * - Keystones may sit over an empty loophole and still be grounded from the arch.
 * - Integer load pruning: a cantilever cell with `loadAbove > Wmax` (4, bond 7)
 *   is removed and the BFS is rerun until stable.
 */
export function groundedSet(section: WallSection, exclude?: {col: number; row: number}): Set<string> {
  const blocked = new Set<string>()

  for (;;) {
    const present = (col: number, row: number): BrickCell | undefined => {
      if (blocked.has(cellKey(col, row))) return undefined
      return occupied(section, col, row, exclude)
    }
    const grounded = new Set<string>()
    const bestLateral = new Map<string, number>()
    const expandedAt = new Map<string, number>()
    const queue: {col: number; row: number; lateral: number}[] = []

    const enqueue = (col: number, row: number, lateral: number): void => {
      const key = cellKey(col, row)
      if (!present(col, row)) return
      const previous = bestLateral.get(key)
      if (previous !== undefined && previous <= lateral) return
      bestLateral.set(key, lateral)
      queue.push({col, row, lateral})
    }

    // Fixed seed order: foundation left-to-right, then every pier in scan order.
    for (let col = 0; col < section.cols; col++) enqueue(col, 0, 0)
    for (let col = 0; col < section.cols; col++) {
      for (let row = 0; row < section.rows; row++) {
        if (present(col, row)?.element === 'pier') enqueue(col, row, 0)
      }
    }

    for (let index = 0; index < queue.length; index++) {
      const {col, row, lateral} = queue[index]
      const key = cellKey(col, row)
      const expanded = expandedAt.get(key)
      if (expanded !== undefined && expanded <= lateral) continue
      const cell = present(col, row)
      if (!cell) continue
      grounded.add(key)
      expandedAt.set(key, lateral)

      // A grounded brick carries the brick above (including overhangs stacked on a support).
      if (present(col, row + 1)) enqueue(col, row + 1, lateral)

      for (const dc of [-1, 1] as const) {
        const nextCol = col + dc
        const neighbor = present(nextCol, row)
        if (!neighbor) continue

        // An arch keystone is grounded by at least one grounded side neighbour.
        if (neighbor.element === 'keystone') {
          enqueue(nextCol, row, lateral)
          continue
        }
        if (neighbor.element === 'overhang') {
          if (cell.element === 'keystone' || cell.element === 'bond') enqueue(nextCol, row, lateral)
          continue
        }
        if (cell.element === 'overhang') continue
        const budget = cell.element === 'bond' || cell.element === 'keystone' ? 4 : 2
        if (lateral + 1 <= budget) enqueue(nextCol, row, lateral + 1)
      }
    }

    const prune: string[] = []
    for (let col = 0; col < section.cols; col++) {
      for (let row = 1; row < section.rows; row++) {
        const cell = present(col, row)
        const key = cellKey(col, row)
        if (!cell || cell.element === 'pier' || !grounded.has(key) || present(col, row - 1)) continue
        let loadAbove = 0
        for (let above = row + 1; above < section.rows; above++) {
          const stacked = present(col, above)
          if (!stacked) break
          loadAbove += massOf(stacked)
        }
        const limit = cell.element === 'bond' || cell.element === 'keystone' ? 7 : 4
        if (loadAbove > limit) prune.push(key)
      }
    }
    if (!prune.length) return grounded
    for (const key of prune) blocked.add(key)
  }
}

function fallenOf(cell: BrickCell, lane: Road, col: number, row: number): FallenBrick {
  return {lane, col, row, id: cell.id, kind: cell.kind, element: cell.element, depth: cell.depth, mass: massOf(cell)}
}

export interface CollapseResult {
  fallen: FallenBrick[]
  clusters: CollapseCluster[]
  chargeChain: BrickCoord[]
}

export function computeCollapse(section: WallSection, removed: {col: number; row: number}): CollapseResult {
  const lane = section.lane
  const work = cloneSection(section)
  const removedCell = work.cells[removed.col]?.[removed.row] ?? null
  if (!removedCell) return {fallen: [], clusters: [], chargeChain: []}
  work.cells[removed.col][removed.row] = null

  const blasted = new Map<string, FallenBrick>()
  const detonated = new Set<string>()
  const chargeChain: BrickCoord[] = []
  const chargeQueue: {col: number; row: number}[] = []

  const detonate = (col: number, row: number): void => {
    chargeChain.push({lane, col, row})
    for (const [dc, dr] of NEIGHBORS_8) {
      const nc = col + dc
      const nr = row + dr
      if (nc < 0 || nr < 0 || nc >= work.cols || nr >= work.rows) continue
      const neighbor = work.cells[nc]?.[nr]
      if (!neighbor || neighbor.element === 'pier') continue
      const key = cellKey(nc, nr)
      blasted.set(key, fallenOf(neighbor, lane, nc, nr))
      work.cells[nc][nr] = null
      if (neighbor.element === 'charge' && !detonated.has(key)) {
        detonated.add(key)
        chargeQueue.push({col: nc, row: nr})
      }
    }
  }
  const drainCharges = (): void => {
    for (let index = 0; index < chargeQueue.length; index++) {
      const coord = chargeQueue[index]
      detonate(coord.col, coord.row)
    }
    chargeQueue.length = 0
  }

  if (removedCell?.element === 'charge') {
    detonated.add(cellKey(removed.col, removed.row))
    chargeQueue.push({col: removed.col, row: removed.row})
    drainCharges()
  }

  let grounded = groundedSet(work)
  for (;;) {
    const unstable: {col: number; row: number}[] = []
    for (let col = 0; col < work.cols; col++) {
      for (let row = 0; row < work.rows; row++) {
        const cell = work.cells[col]?.[row]
        if (!cell || cell.element !== 'charge') continue
        const key = cellKey(col, row)
        if (detonated.has(key) || grounded.has(key)) continue
        unstable.push({col, row})
      }
    }
    if (!unstable.length) break
    for (const {col, row} of unstable) {
      const cell = work.cells[col]?.[row]
      if (!cell) continue
      const key = cellKey(col, row)
      detonated.add(key)
      blasted.set(key, fallenOf(cell, lane, col, row))
      work.cells[col][row] = null
      chargeQueue.push({col, row})
    }
    drainCharges()
    grounded = groundedSet(work)
  }

  const fallenMap = new Map<string, FallenBrick>(blasted)
  for (let col = 0; col < work.cols; col++) {
    for (let row = 0; row < work.rows; row++) {
      const cell = work.cells[col]?.[row]
      if (!cell) continue
      const key = cellKey(col, row)
      if (!grounded.has(key) && !fallenMap.has(key)) fallenMap.set(key, fallenOf(cell, lane, col, row))
    }
  }
  const fallen = [...fallenMap.values()].sort((a, b) => a.col - b.col || a.row - b.row || a.id - b.id)

  const visited = new Set<string>()
  const clusters: CollapseCluster[] = []
  const removedDepth = removedCell?.depth
  const removedElement = removedCell?.element
  for (const seed of fallen) {
    const seedKey = cellKey(seed.col, seed.row)
    if (visited.has(seedKey)) continue
    const group: FallenBrick[] = []
    const queue: FallenBrick[] = [seed]
    visited.add(seedKey)
    for (let index = 0; index < queue.length; index++) {
      const current = queue[index]
      group.push(current)
      for (const [dc, dr] of NEIGHBORS_8) {
        const key = cellKey(current.col + dc, current.row + dr)
        if (visited.has(key)) continue
        const neighbor = fallenMap.get(key)
        if (!neighbor) continue
        visited.add(key)
        queue.push(neighbor)
      }
    }
    group.sort((a, b) => a.col - b.col || a.row - b.row || a.id - b.id)
    const minCol = Math.min(...group.map(brick => brick.col))
    const maxCol = Math.max(...group.map(brick => brick.col))
    const totalMass = group.reduce((sum, brick) => sum + brick.mass, 0)
    const weightedMass = group.reduce((sum, brick) => sum + brick.mass * (1 + brick.row * 0.25), 0)
    const hasOverhang = group.some(brick => brick.element === 'overhang')

    let direction: CollapseDirection
    if (hasOverhang || removedDepth === 1 || removedElement === 'keystone') {
      direction = 'outward'
    } else if (removedDepth === 0) {
      direction = 'inward'
    } else {
      const centroid = group.reduce((sum, brick) => sum + brick.col, 0) / group.length
      const meanDepth = group.reduce((sum, brick) => sum + brick.depth, 0) / group.length
      if (meanDepth < 0.5) direction = 'inward'
      else if (meanDepth === 1) direction = 'outward'
      else if (Math.abs(centroid - removed.col) < 0.5) direction = 'vertical'
      else direction = centroid < removed.col ? 'inward' : 'outward'
    }

    const minProgress = direction === 'outward' ? 0.72 : direction === 'inward' ? 0.95 : 0.9
    clusters.push({
      lane,
      bricks: group,
      direction,
      minCol,
      maxCol,
      minProgress,
      maxProgress: 1,
      damage: Math.max(1, Math.round(weightedMass * 1.5)),
      totalMass,
      triggersCharge: chargeChain.length > 0
    })
  }
  return {fallen, clusters, chargeChain}
}

export function detectGaps(section: WallSection): GapSegment[] {
  const visited: boolean[][] = Array.from(
    {length: section.cols},
    () => Array.from({length: section.rows}, () => false)
  )
  const isEmpty = (col: number, row: number): boolean =>
    col >= 0 && row >= 0 && col < section.cols && row < section.rows && !section.cells[col]?.[row]

  const gaps: GapSegment[] = []
  for (let col = 0; col < section.cols; col++) {
    for (let row = 0; row < section.rows; row++) {
      if (!isEmpty(col, row) || visited[col][row]) continue
      const queue = [{col, row}]
      visited[col][row] = true
      let minCol = col, maxCol = col, minRow = row, maxRow = row
      let bottomOpen = false, topOpen = false
      for (let index = 0; index < queue.length; index++) {
        const current = queue[index]
        minCol = Math.min(minCol, current.col)
        maxCol = Math.max(maxCol, current.col)
        minRow = Math.min(minRow, current.row)
        maxRow = Math.max(maxRow, current.row)
        bottomOpen ||= current.row === 0
        topOpen ||= current.row === section.rows - 1
        for (const [dc, dr] of NEIGHBORS_4) {
          const nextCol = current.col + dc
          const nextRow = current.row + dr
          if (!isEmpty(nextCol, nextRow) || visited[nextCol][nextRow]) continue
          visited[nextCol][nextRow] = true
          queue.push({col: nextCol, row: nextRow})
        }
      }
      gaps.push({
        lane: section.lane,
        startCol: minCol,
        endCol: maxCol,
        width: maxCol - minCol + 1,
        height: maxRow - minRow + 1,
        bottomOpen,
        topOpen,
        minRow,
        maxRow
      })
    }
  }
  return gaps.sort((a, b) => a.startCol - b.startCol || a.minRow - b.minRow || a.endCol - b.endCol)
}

function bottomRunWidth(section: WallSection, gap: GapSegment): number {
  let best = 0
  let run = 0
  for (let col = gap.startCol; col <= gap.endCol; col++) {
    if (!section.cells[col]?.[0]) {
      run++
      if (run > best) best = run
    } else {
      run = 0
    }
  }
  return best
}

export function evaluateGapWeapons(section: WallSection): GapWeaponStatus[] {
  const gaps = detectGaps(section)
  const matches: Record<WeaponId, (gap: GapSegment) => boolean> = {
    ballista: gap => gap.width >= 1 && gap.height >= 2,
    oil: gap => gap.bottomOpen && gap.width >= 2,
    fire_lance: gap => gap.width >= 2 && gap.height >= 2,
    mortar: gap => (gap.topOpen && gap.width >= 3) || gap.height >= 3
  }
  return WEAPON_ORDER.map(weapon => {
    const spec = WEAPON_SPECS[weapon]
    const gap = gaps.find(candidate => matches[weapon](candidate))
    return {
      weapon,
      name: spec.name,
      unlocked: gap !== undefined,
      requirement: spec.requirement,
      ...(gap ? {gap} : {}),
      reserveCost: spec.reserveCost,
      cooldownTicks: spec.cooldownTicks
    }
  })
}

export function breachRiskOfGaps(gaps: GapSegment[]): boolean {
  return gaps.some(gap => gap.bottomOpen && gap.height >= 3)
}

export function hasBreachRisk(section: WallSection): boolean {
  return breachRiskOfGaps(detectGaps(section))
}

export function previewCollapse(structure: WallStructure, coord: BrickCoord): CollapsePreview {
  const section = structure[coord.lane]
  const empty: CollapsePreview = {
    target: {...coord},
    clusters: [],
    fallenCount: 0,
    outwardCount: 0,
    inwardCount: 0,
    estimatedDamage: 0,
    triggersCharge: false,
    opensBreach: false,
    stressLevel: 'safe',
    flags: []
  }
  if (!section?.cells[coord.col]?.[coord.row]) return empty

  const clonedLane = cloneSection(section)
  const beforeRisk = hasBreachRisk(clonedLane)
  const {fallen, clusters, chargeChain} = computeCollapse(clonedLane, coord)
  const post = cloneSection(clonedLane)
  post.cells[coord.col][coord.row] = null
  for (const brick of fallen) post.cells[brick.col][brick.row] = null
  const opensBreach = hasBreachRisk(post)

  const outwardCount = clusters
    .filter(cluster => cluster.direction === 'outward')
    .reduce((sum, cluster) => sum + cluster.bricks.length, 0)
  const inwardCount = clusters
    .filter(cluster => cluster.direction === 'inward')
    .reduce((sum, cluster) => sum + cluster.bricks.length, 0)
  const estimatedDamage = clusters.reduce((sum, cluster) => sum + cluster.damage, 0)
  const anyOut = outwardCount > 0
  const anyIn = inwardCount > 0
  const vertical = clusters.length > 0 && !anyOut && !anyIn
  const stressLevel: CollapsePreview['stressLevel'] = anyOut ? 'collapse_out'
    : anyIn ? 'collapse_in'
      : vertical || opensBreach ? 'warn' : 'safe'

  const flags: string[] = []
  if (chargeChain.length) flags.push(`火药连锁引爆 ×${chargeChain.length}`)
  if (anyOut) flags.push('外塌：落砖砸向敌方')
  if (anyIn) flags.push('内塌警告：落砖危及马道')
  if (vertical) flags.push('垂直塌落：砸向墙脚')
  if (fallen.some(brick => brick.element === 'overhang')) flags.push('悬挑重块坠落')
  if (opensBreach && !beforeRisk) flags.push('开出触地高≥3缺口')
  if (!clusters.length) flags.push('仅拆单砖')

  return {
    target: {...coord},
    clusters,
    fallenCount: fallen.length,
    outwardCount,
    inwardCount,
    estimatedDamage,
    triggersCharge: chargeChain.length > 0,
    opensBreach,
    stressLevel,
    flags
  }
}

export function analyzeStability(structure: WallStructure, lane: Road): StabilityReport {
  const section = structure[lane]
  const grounded = groundedSet(section)
  let groundedCount = 0
  let totalCount = 0
  let overhangCount = 0
  const vitalBricks: BrickCoord[] = []
  const chargeCoords: BrickCoord[] = []
  for (let col = 0; col < section.cols; col++) {
    for (let row = 0; row < section.rows; row++) {
      const cell = section.cells[col]?.[row]
      if (!cell) continue
      totalCount++
      if (grounded.has(cellKey(col, row))) groundedCount++
      if (cell.element === 'overhang') overhangCount++
      if (cell.element === 'charge') chargeCoords.push({lane, col, row})
      if (computeCollapse(section, {col, row}).clusters.length) vitalBricks.push({lane, col, row})
    }
  }
  const gaps = detectGaps(section)
  return {
    lane,
    groundedCount,
    totalCount,
    vitalBricks,
    overhangCount,
    chargeCoords,
    gaps,
    weapons: evaluateGapWeapons(section),
    breachRisk: breachRiskOfGaps(gaps)
  }
}

export function removeBrickAt(structure: WallStructure, coord: BrickCoord): BrickCell | undefined {
  const section = structure[coord.lane]
  const cell = section?.cells[coord.col]?.[coord.row]
  if (!cell) return undefined
  section.cells[coord.col][coord.row] = null
  return cell
}

function nextStructureId(structure: WallStructure): number {
  let nextId = 1
  for (const section of structure) {
    for (const column of section.cells) {
      for (const cell of column) if (cell) nextId = Math.max(nextId, cell.id + 1)
    }
  }
  return nextId
}

export function repairBrickAt(
  structure: WallStructure,
  coord: BrickCoord,
  kind: Block = 'stone',
  element: Element = 'plain'
): boolean {
  const section = structure[coord.lane]
  if (!section || coord.col < 0 || coord.row < 0 || coord.col >= section.cols || coord.row >= section.rows) return false
  if (section.cells[coord.col]?.[coord.row]) return false
  // Never allow floating bricks: only the ground row or directly above a brick.
  if (coord.row > 0 && !section.cells[coord.col]?.[coord.row - 1]) return false
  const hp = maxHpFor(kind, element)
  section.cells[coord.col][coord.row] = {
    id: nextStructureId(structure),
    kind,
    element,
    depth: depthFor(coord.col, section.cols, element),
    hp,
    maxHp: hp
  }
  return true
}

export function setCellElement(structure: WallStructure, coord: BrickCoord, element: Element): boolean {
  const section = structure[coord.lane]
  const cell = section?.cells[coord.col]?.[coord.row]
  if (!cell) return false
  cell.element = element
  cell.depth = depthFor(coord.col, section.cols, element)
  cell.maxHp = maxHpFor(cell.kind, element)
  cell.hp = Math.min(cell.hp, cell.maxHp)
  return true
}

export function sectionOccupied(section: WallSection, col: number, row: number): boolean {
  return !!section.cells[col]?.[row]
}