// Run: npx vite-node scripts/bench-wall.ts [--out baseline.json]
//
// Exercise the actual wall sync and pools without a GPU. Fixed dt=1/hz,
// no slow motion, hitstop or mouse hover. Compare frameDigests using the
// same Three and Rapier versions. Timing excludes hashing and simulation.
import {fpsPolicies,type FpsPolicyName} from './fps-policies'
import {writeFileSync} from 'node:fs'
import * as T from 'three'
import {FirstPersonBoard, Pool} from '../src/siege/fps/fpsBoard'
import {Battle, hz, type Effect} from '../src/siege/battle'
import {expand, startingWall} from '../src/siege/wall'
import {fpsStages, stageTemplates} from '../src/siege/stages'
import type {FpsViewState} from '../src/siege/contracts'
import {createBrickMaterials, type BrickMaterialKind, type BrickMaterials} from '../src/siege/fps/pbr'
import {FORT_COLLIDERS} from '../src/siege/fps/fortress3d'
import {initRapier, RapierWorld} from '../src/siege/physics/rapierWorld'

class BenchPool extends Pool {
  readonly capacity: number
  writes = 0
  colorWrites = 0
  maxCount = 0
  sumCount = 0
  visibleFrames = 0
  mWords?: Uint32Array
  cWords?: Uint32Array
  constructor(geometry: T.BufferGeometry, material: T.Material, capacity: number) {
    super(new T.Scene(), geometry, material, capacity)
    this.capacity = capacity
    const m = this.mesh
    const setMatrix = m.setMatrixAt.bind(m)
    const setColor = m.setColorAt.bind(m)
    m.setMatrixAt = (i, mat) => {this.writes++; return setMatrix(i, mat)}
    m.setColorAt = (i, c) => {this.colorWrites++; return setColor(i, c)}
  }
}

interface Shared {
  materials: BrickMaterials
  box: T.BoxGeometry
  rock: T.IcosahedronGeometry
  plane: T.PlaneGeometry
  gold: T.MeshStandardMaterial
  red: T.MeshStandardMaterial
  crack: T.MeshStandardMaterial
  highlight: T.MeshBasicMaterial
  killZone: T.MeshBasicMaterial
  zonePlane: T.MeshBasicMaterial
}

function makeShared(): Shared {
  const materials = createBrickMaterials()
  return {
    materials,
    box: new T.BoxGeometry(1, 1, 1),
    rock: new T.IcosahedronGeometry(.5, 0),
    plane: new T.PlaneGeometry(1, 1),
    gold: new T.MeshStandardMaterial({color: 0xd9a844, emissive: 0x9b6210, emissiveIntensity: .42, roughness: .42, metalness: .38}),
    red: new T.MeshStandardMaterial({color: 0xe64324, emissive: 0xc92508, emissiveIntensity: 1.0, roughness: .55}),
    crack: new T.MeshStandardMaterial({color: 0xff6a24, emissive: 0xff3d0c, emissiveIntensity: 1.6, roughness: .5, transparent: true, opacity: .42, blending: T.AdditiveBlending, depthWrite: false}),
    highlight: new T.MeshBasicMaterial({color: 0xffffff, transparent: true, opacity: .08, blending: T.NormalBlending, depthWrite: false}),
    killZone: new T.MeshBasicMaterial({color: 0xffffff, transparent: true, opacity: .4, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide}),
    zonePlane: new T.MeshBasicMaterial({color: 0xffffff, transparent: true, opacity: .55, depthWrite: false, side: T.DoubleSide})
  }
}

// The `this` context expected by the real sync methods (capacities match fpsBoard).
function makeHarness(s: Shared, rapier: RapierWorld) {
  const staticPools = new Map<BrickMaterialKind, BenchPool>()
  const dynamicPools = new Map<BrickMaterialKind, BenchPool>()
  for (const key of Object.keys(s.materials) as BrickMaterialKind[]) {
    staticPools.set(key, new BenchPool(s.box, s.materials[key], 160))
    dynamicPools.set(key, new BenchPool(s.box, s.materials[key], 300))
  }
  // Inherit the prototype so internal this.elementAccent / this.scatterRocks resolve;
  // only the fields the sync methods touch are supplied (no WebGLRenderer is built).
  const h = Object.assign(Object.create(FirstPersonBoard.prototype), {
    staticPools, dynamicPools,
    accentGold: new BenchPool(s.box, s.gold, 192),
    accentRed: new BenchPool(s.box, s.red, 192),
    accentIron: new BenchPool(s.box, s.materials.pier, 384),
    crackPool: new BenchPool(s.box, s.crack, 160),
    highlightPool: new BenchPool(s.box, s.highlight, 200),
    killZonePool: new BenchPool(s.plane, s.killZone, 24),
    zonePlanePool: new BenchPool(s.plane, s.zonePlane, 24),
    rubblePool: new BenchPool(s.rock, s.materials.stone, 256),
    tmpCenter: new T.Vector3(), tmpSize: new T.Vector3(),
    baseCenter: new T.Vector3(), baseSize: new T.Vector3(),
    tmpOffset: new T.Vector3(), tmpQuat: new T.Quaternion(),
    diamondQuat: new T.Quaternion().setFromEuler(new T.Euler(0, 0, Math.PI / 4)),
    flatQuat: new T.Quaternion().setFromEuler(new T.Euler(-Math.PI / 2, 0, 0)),
    elapsed: 0, crackTimer: 0, oilTimer: 0,
    rapier,
    vfx: {emitCrackSparks() {}, emitOilFire() {}}
  })
  const order: [string, BenchPool][] = [
    ...[...staticPools.entries()].map(([k, p]) => [`static:${k}`, p] as [string, BenchPool]),
    ...[...dynamicPools.entries()].map(([k, p]) => [`dyn:${k}`, p] as [string, BenchPool]),
    ['accentGold', h.accentGold], ['accentRed', h.accentRed], ['accentIron', h.accentIron],
    ['crack', h.crackPool], ['highlight', h.highlightPool], ['killZone', h.killZonePool],
    ['zonePlane', h.zonePlanePool], ['rubble', h.rubblePool]
  ]
  return {h, order}
}

// Real private sync methods, invoked headlessly via the prototype.
const sync = FirstPersonBoard.prototype as unknown as {
  syncStaticBricks(b: Battle): void
  syncCracking(b: Battle, v: FpsViewState, dt: number): void
  syncDynamic(): void
  syncRubble(b: Battle, dt: number): void
  finishPools(): void
}

// --- FNV-1a over 32-bit words for comparable per-frame / per-battle digests ---
const FNV_OFFSET = 0x811c9dc5
const FNV_PRIME = 0x01000193
const fnv = (h: number, w: number) => Math.imul(h ^ w, FNV_PRIME) >>> 0
function fnvWords(h: number, words: Uint32Array, len: number): number {
  for (let i = 0; i < len; i++) h = Math.imul(h ^ words[i], FNV_PRIME)
  return h >>> 0
}
const scratchF = new Float32Array(1)
const scratchU = new Uint32Array(scratchF.buffer)
const f32bits = (x: number) => {scratchF[0] = x; return scratchU[0]}
const hex = (h: number) => (h >>> 0).toString(16).padStart(8, '0')

interface PoolStat {capacity: number; writes: number; colorWrites: number; maxCount: number; sumCount: number; visibleFrames: number}
const addStat = (a: PoolStat, p: BenchPool) => {
  a.writes += p.writes; a.colorWrites += p.colorWrites
  a.maxCount = Math.max(a.maxCount, p.maxCount); a.sumCount += p.sumCount; a.visibleFrames += p.visibleFrames
}

const ms = (a: bigint, b: bigint) => Number(b - a) / 1e6
const now = () => process.hrtime.bigint()
function pct(sorted: number[], p: number): number {
  if (!sorted.length) return 0
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p / 100 * sorted.length) - 1))]
}
const round = (n: number, d = 5) => +n.toFixed(d)

async function main() {
  const outIdx = process.argv.indexOf('--out')
  const outPath = outIdx >= 0 ? process.argv[outIdx + 1] : undefined
  const wasm = await initRapier()
  const physics = wasm ? 'rapier-wasm' : 'rapier-analytic'
  const shared = makeShared()
  const dt = 1 / hz
  const names: FpsPolicyName[] = ['idle', 'mixed', 'throwOnly', 'ballistaOnly', 'collapseGreedy', 'collapseAll', 'breachOnly', 'delayedFP']

  const globalStats = new Map<string, PoolStat>()
  const staticSamples: number[] = []
  const totalSamples: number[] = []
  const subSum = {crack: 0, dynamic: 0, rubble: 0, finish: 0, tick: 0, physics: 0}
  const battles: Record<string, unknown>[] = []
  let globalChecksum = FNV_OFFSET
  let totalFrames = 0
  let totalWrites = 0
  let totalColorWrites = 0

  for (const name of names) {
    for (let stage = 0; stage < fpsStages.length; stage++) {
      const wall = stage === 3 ? expand(startingWall()) : startingWall()
      const b = new Battle(wall, fpsStages[stage], 5, 3, [], {template: stageTemplates[stage], structuralMode: true})
      const rapier = new RapierWorld(FORT_COLLIDERS)
      const {h, order} = makeHarness(shared, rapier)
      const policy = fpsPolicies[name]()
      const consumed = new WeakSet<Effect>()
      const viewState: FpsViewState = {ready: false, visualFrame: 0, tacticalMode: false, activeTool: 'prybar', slowMoActive: false, quality: 'high'}
      const frameDigests: number[] = []
      let battleChecksum = FNV_OFFSET
      let frames = 0
      let staticMsSum = 0

      while (b.seconds < 90 && b.result === 'playing') {
        const t0 = now(); b.tick(policy(b)); const t1 = now()
        const p0 = now(); rapier.step(dt); const p1 = now()
        // Mirror consumeEffects: only collapse spawns dynamic debris that the wall sync draws.
        for (const eff of b.effects) {
          if (consumed.has(eff) || eff.frame > b.frame) continue
          consumed.add(eff)
          if (eff.kind === 'collapse' && eff.cluster) {
            rapier.spawnCollapseCluster(eff.cluster, b.structure[eff.at.lane]?.cols ?? 6)
          }
        }
        h.elapsed += dt
        viewState.visualFrame = b.frame

        const s0 = now(); sync.syncStaticBricks.call(h, b); const s1 = now()
        sync.syncCracking.call(h, b, viewState, dt); const s2 = now()
        sync.syncDynamic.call(h); const s3 = now()
        sync.syncRubble.call(h, b, dt); const s4 = now()
        sync.finishPools.call(h); const s5 = now()
        rapier.consumeGroundImpacts()

        const staticMs = ms(s0, s1)
        staticSamples.push(staticMs)
        totalSamples.push(ms(s0, s5))
        staticMsSum += staticMs
        subSum.crack += ms(s1, s2); subSum.dynamic += ms(s2, s3)
        subSum.rubble += ms(s3, s4); subSum.finish += ms(s4, s5)
        subSum.tick += ms(t0, t1); subSum.physics += ms(p0, p1)

        // Per-frame visual digest over every pool's visible matrices/colors/counts.
        let d = FNV_OFFSET
        for (const [, p] of order) {
          const m = p.mesh
          d = fnv(fnv(d, m.count), m.visible ? 1 : 0)
          if (m.count > 0) {
            const ma = m.instanceMatrix.array as Float32Array
            p.mWords ??= new Uint32Array(ma.buffer, ma.byteOffset, p.capacity * 16)
            d = fnvWords(d, p.mWords, m.count * 16)
            if (m.instanceColor) {
              const ca = m.instanceColor.array as Float32Array
              p.cWords ??= new Uint32Array(ca.buffer, ca.byteOffset, p.capacity * 3)
              d = fnvWords(d, p.cWords, m.count * 3)
            }
          }
          p.maxCount = Math.max(p.maxCount, m.count)
          p.sumCount += m.count
          if (m.visible) p.visibleFrames++
        }
        d = fnv(d, f32bits((h.accentRed.mesh.material as T.MeshStandardMaterial).emissiveIntensity))
        d = fnv(d, f32bits((h.crackPool.mesh.material as T.MeshStandardMaterial).opacity))
        d = fnv(d, f32bits((h.crackPool.mesh.material as T.MeshStandardMaterial).emissiveIntensity))
        frameDigests.push(d)
        battleChecksum = fnv(battleChecksum, d)
        frames++
      }

      const sum = (pred: (n: string) => boolean, field: 'writes' | 'colorWrites') =>
        order.filter(([n]) => pred(n)).reduce((s, [, p]) => s + p[field], 0)
      const staticW = sum(n => n.startsWith('static:'), 'writes')
      const dynW = sum(n => n.startsWith('dyn:'), 'writes')
      const accentW = sum(n => n.startsWith('accent'), 'writes')
      const crackW = h.crackPool.writes
      const rubbleW = h.rubblePool.writes + h.zonePlanePool.writes
      const battleWrites = sum(() => true, 'writes')
      const battleColorWrites = sum(() => true, 'colorWrites')
      for (const [n, p] of order) {
        const g = globalStats.get(n) ?? {capacity: p.capacity, writes: 0, colorWrites: 0, maxCount: 0, sumCount: 0, visibleFrames: 0}
        addStat(g, p); globalStats.set(n, g)
      }
      globalChecksum = fnv(globalChecksum, battleChecksum)
      totalFrames += frames; totalWrites += battleWrites; totalColorWrites += battleColorWrites

      battles.push({
        policy: name, stage: stage + 1, frames, result: b.result,
        staticW, crackW, dynW, accentW, rubbleW, totalW: battleWrites, colorW: battleColorWrites,
        staticMsMean: round(staticMsSum / Math.max(1, frames)),
        checksum: hex(battleChecksum),
        ...(outPath ? {frameDigests: frameDigests.map(hex)} : {})
      })
      rapier.dispose()
    }
  }

  console.log(`\n=== bench-wall: static-wall sync baseline (${physics}, dt=1/${hz}, three r${T.REVISION}) ===`)
  console.table(battles.map(({frameDigests: _fd, ...r}) => r))

  const poolRows = [...globalStats.entries()].map(([name, s]) => ({
    pool: name, cap: s.capacity, writes: s.writes, colorWrites: s.colorWrites,
    maxCount: s.maxCount, meanVisible: s.visibleFrames ? round(s.sumCount / s.visibleFrames, 1) : 0,
    visibleFrames: s.visibleFrames
  }))
  console.log('\n--- per-pool visible matrices/colors/counts (all 32 rounds) ---')
  console.table(poolRows)

  const sortedStatic = staticSamples.slice().sort((a, b) => a - b)
  const sortedTotal = totalSamples.slice().sort((a, b) => a - b)
  const timing = {
    staticMs: {p50: round(pct(sortedStatic, 50)), p90: round(pct(sortedStatic, 90)), p95: round(pct(sortedStatic, 95)), p99: round(pct(sortedStatic, 99)), max: round(sortedStatic.at(-1) ?? 0), mean: round(staticSamples.reduce((a, b) => a + b, 0) / Math.max(1, staticSamples.length))},
    syncTotalMs: {p50: round(pct(sortedTotal, 50)), p90: round(pct(sortedTotal, 90)), p95: round(pct(sortedTotal, 95)), p99: round(pct(sortedTotal, 99)), max: round(sortedTotal.at(-1) ?? 0), mean: round(totalSamples.reduce((a, b) => a + b, 0) / Math.max(1, totalSamples.length))},
    subStageMeanMs: {crack: round(subSum.crack / totalFrames), dynamic: round(subSum.dynamic / totalFrames), rubble: round(subSum.rubble / totalFrames), finish: round(subSum.finish / totalFrames), tick: round(subSum.tick / totalFrames), physics: round(subSum.physics / totalFrames)}
  }
  console.log('\n--- hot-path timing (ms, all frames) ---')
  console.log('static   ', timing.staticMs)
  console.log('syncTotal', timing.syncTotalMs)
  console.log('subMean  ', timing.subStageMeanMs)
  console.log(`\nframes=${totalFrames} totalMatrixWrites=${totalWrites} totalColorWrites=${totalColorWrites}`)
  console.log(`globalChecksum=${hex(globalChecksum)}`)

  if (outPath) {
    writeFileSync(outPath, JSON.stringify({
      meta: {physics, dt, hz, threeRevision: T.REVISION, frames: totalFrames, totalMatrixWrites: totalWrites, totalColorWrites: totalColorWrites, globalChecksum: hex(globalChecksum)},
      timing, pools: Object.fromEntries(globalStats), battles
    }, null, 2))
    console.log(`baseline written: ${outPath}`)
  }
}

void main()