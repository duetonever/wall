import * as T from 'three'
import {
  BloomEffect,
  EffectComposer,
  EffectPass,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect
} from 'postprocessing'
import {N8AOPostPass} from 'n8ao'
import {loadModels} from '../../render/models'
import type {Battle, Effect, Enemy, Position} from '../battle'
import type {Block} from '../wall'
import type {
  BrickCoord,
  CollapseCluster,
  Element,
  FpsTool,
  FpsViewState,
  QualityPreset
} from '../contracts'
import {initRapier, RapierWorld, type ActiveBrick} from '../physics/rapierWorld'
import {BrickPicker, type PickResult} from './brickPicker'
import {EnemyRanks3D, enemyWorldPosition, finishZ, startZ} from './enemyRanks3d'
import {FpsController} from './fpsControls'
import {
  brickW,
  brickWorldTransform,
  buildMedievalFortressScene,
  FORT_COLLIDERS,
  laneX,
  wallZ,
  type MedievalFortressScene
} from './fortress3d'
import {createBrickMaterials, createMedievalEnv, getDefaultMedievalPBR, type BrickMaterialKind, type BrickMaterials} from './pbr'
import {VfxManager} from './vfx'
import {ViewModelRenderer} from './viewModel'

const clamp01 = (n: number) => Math.max(0, Math.min(1, n))
const matKey = (kind: Block, element: Element): BrickMaterialKind => element !== 'plain' ? element : kind

/** World-space centre of a lane position or enemy (including inner-rampart intruders). */
function positionToWorld(p: Position & Partial<Pick<Enemy, 'phase' | 'insideProgress'>>, y = 1): T.Vector3 {
  if (p.phase === 'inside') {
    const pos = enemyWorldPosition(p as Enemy)
    pos.y += y
    return pos
  }
  return new T.Vector3(laneX[p.lane] + p.offset * 1.25, y, startZ + (finishZ - startZ) * p.progress)
}

/** Ground rectangle covered by a collapse crush zone. */
function clusterZone(cluster: CollapseCluster, cols: number) {
  const count = Math.max(1, cols)
  const zMin = startZ + (finishZ - startZ) * cluster.minProgress
  const zMax = startZ + (finishZ - startZ) * cluster.maxProgress
  const width = Math.max(.2, (cluster.maxCol - cluster.minCol + 1) * (brickW / count))
  const centerX = laneX[cluster.lane] + brickW * ((cluster.minCol + cluster.maxCol + 1) / 2 / count - .5)
  return {centerX, centerZ: (zMin + zMax) * .5, width, depth: Math.max(.2, Math.abs(zMax - zMin))}
}

/** Tiny instanced-mesh pool with per-instance colour and optional orientation. */
class Pool {
  readonly mesh: T.InstancedMesh
  private readonly dummy = new T.Object3D()
  private readonly tint = new T.Color()
  constructor(scene: T.Scene, geometry: T.BufferGeometry, material: T.Material, capacity: number) {
    this.mesh = new T.InstancedMesh(geometry, material, capacity)
    this.mesh.frustumCulled = false
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    this.mesh.count = 0
    this.mesh.visible = false
    scene.add(this.mesh)
  }
  reset(): void {this.mesh.count = 0}
  place(center: T.Vector3, size: T.Vector3, quat?: T.Quaternion, color?: number): void {
    const m = this.mesh
    if (m.count >= m.instanceMatrix.count) return
    this.dummy.position.copy(center)
    this.dummy.scale.copy(size)
    if (quat) this.dummy.quaternion.copy(quat)
    else this.dummy.quaternion.identity()
    this.dummy.updateMatrix()
    m.setMatrixAt(m.count, this.dummy.matrix)
    if (color !== undefined || m.instanceColor) m.setColorAt(m.count, this.tint.setHex(color ?? 0xffffff))
    m.count++
  }
  finish(): void {
    const m = this.mesh
    m.visible = m.count > 0
    if (!m.visible) return
    m.instanceMatrix.needsUpdate = true
    if (m.instanceColor) m.instanceColor.needsUpdate = true
  }
  dispose(): void {
    this.mesh.removeFromParent()
    this.mesh.dispose()
  }
}

const STRESS_COLOR: Record<string, number> = {
  safe: 0x6fe08a,
  warn: 0xffd24d,
  collapse_out: 0xff5a24,
  collapse_in: 0xffc23d
}

/**
 * M3-A core 3D renderer: dual-camera WebGL2 battlefield with PBR masonry,
 * Rapier collapse debris, quarks VFX and a postprocessing stack that degrades
 * gracefully to a direct render on software WebGL (never a black screen).
 */
export class FirstPersonBoard {
  readonly fpsCamera: T.PerspectiveCamera
  readonly tacticalCamera: T.PerspectiveCamera
  readonly controls: FpsController
  readonly picker: BrickPicker
  readonly viewModel: ViewModelRenderer
  readonly vfx: VfxManager
  rapier!: RapierWorld
  lastPick: PickResult

  private readonly canvas: HTMLCanvasElement
  private readonly renderer: T.WebGLRenderer
  private readonly scene = new T.Scene()
  private readonly fortress: MedievalFortressScene
  private readonly ranks: EnemyRanks3D
  private readonly renderCamera: T.PerspectiveCamera
  private readonly sun: T.DirectionalLight
  private readonly env: T.Texture
  private readonly skyGeo: T.SphereGeometry
  private readonly skyMat: T.ShaderMaterial
  private readonly materials: BrickMaterials
  private readonly unitBox = new T.BoxGeometry(1, 1, 1)
  private readonly rockGeo = new T.IcosahedronGeometry(.5, 0)
  private readonly planeGeo = new T.PlaneGeometry(1, 1)
  private readonly staticPools = new Map<BrickMaterialKind, Pool>()
  private readonly dynamicPools = new Map<BrickMaterialKind, Pool>()
  private readonly accentGold: Pool
  private readonly accentRed: Pool
  private readonly accentIron: Pool
  private readonly crackPool: Pool
  private readonly highlightPool: Pool
  private readonly killZonePool: Pool
  private readonly zonePlanePool: Pool
  private readonly rubblePool: Pool
  private readonly consumed = new WeakSet<Effect>()
  private readonly flatQuat = new T.Quaternion().setFromEuler(new T.Euler(-Math.PI / 2, 0, 0))
  private readonly tmpSize = new T.Vector3()
  private readonly tmpCenter = new T.Vector3()

  private composer?: EffectComposer
  private n8ao?: N8AOPostPass
  private renderPass?: RenderPass
  private quality: QualityPreset = 'high'
  private postFailed = false
  private tool: FpsTool = 'prybar'
  private tacticalBlend = 0
  private elapsed = 0
  private crackTimer = 0
  private oilTimer = 0
  private ready = false
  private disposed = false
  private gui?: {destroy(): void}
  private guiLoading = false

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    const aspect = Math.max(.01, (canvas.clientWidth || 1) / (canvas.clientHeight || 1))
    this.renderer = new T.WebGLRenderer({canvas, antialias: false, powerPreference: 'high-performance'})
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFSoftShadowMap
    this.renderer.toneMapping = T.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.05
    this.renderer.outputColorSpace = T.SRGBColorSpace
    this.detectSoftwareRenderer()

    this.fpsCamera = new T.PerspectiveCamera(78, aspect, .05, 160)
    this.tacticalCamera = new T.PerspectiveCamera(34, aspect, .5, 160)
    this.tacticalCamera.position.set(0, 21.5, 22.5)
    this.tacticalCamera.lookAt(0, 0, -1.5)
    this.renderCamera = new T.PerspectiveCamera(78, aspect, .05, 160)

    const pbr = getDefaultMedievalPBR(this.renderer)
    this.env = createMedievalEnv(this.renderer)
    this.scene.environment = this.env
    this.scene.background = new T.Color(0x2c3648)
    this.scene.fog = new T.FogExp2(0x3a404f, .011)
    this.skyGeo = new T.SphereGeometry(95, 24, 14)
    this.skyMat = new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        zenith: {value: new T.Color(0x25324a)},
        mid: {value: new T.Color(0x44506a)},
        horizon: {value: new T.Color(0xc88854)}
      },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec3 vDir; uniform vec3 zenith; uniform vec3 mid; uniform vec3 horizon;
        void main(){
          float h = clamp(normalize(vDir).y, 0.0, 1.0);
          vec3 col = mix(horizon, mid, smoothstep(0.0, 0.24, h));
          col = mix(col, zenith, smoothstep(0.22, 0.85, h));
          gl_FragColor = vec4(col, 1.0);
        }`
    })
    const sky = new T.Mesh(this.skyGeo, this.skyMat)
    sky.frustumCulled = false
    this.scene.add(sky)

    this.fortress = buildMedievalFortressScene(pbr)
    this.scene.add(this.fortress.root)

    this.sun = new T.DirectionalLight(0xffbe78, 2.65)
    this.sun.position.set(-16, 20, -12)
    this.sun.castShadow = true
    Object.assign(this.sun.shadow.camera, {left: -22, right: 22, top: 22, bottom: -22, near: 1, far: 70})
    this.sun.shadow.camera.updateProjectionMatrix()
    this.sun.shadow.bias = -.0004
    this.sun.shadow.normalBias = .03
    this.scene.add(this.sun, this.sun.target)
    this.scene.add(new T.HemisphereLight(0x8baad9, 0x4d3b2c, 1.55))
    const fill = new T.DirectionalLight(0xffd9b0, 1.25)
    fill.position.set(8, 10, 16)
    this.scene.add(fill)

    this.materials = createBrickMaterials(pbr)
    for (const key of Object.keys(this.materials) as BrickMaterialKind[]) {
      this.staticPools.set(key, new Pool(this.scene, this.unitBox, this.materials[key], 160))
      this.dynamicPools.set(key, new Pool(this.scene, this.unitBox, this.materials[key], 300))
    }

    const gold = new T.MeshStandardMaterial({color: 0xffc852, emissive: 0xc27b14, emissiveIntensity: .95, roughness: .42, metalness: .35})
    const red = new T.MeshStandardMaterial({color: 0xe64324, emissive: 0xc92508, emissiveIntensity: 1.15, roughness: .55})
    this.accentGold = new Pool(this.scene, this.unitBox, gold, 192)
    this.accentRed = new Pool(this.scene, this.unitBox, red, 192)
    this.accentIron = new Pool(this.scene, this.unitBox, this.materials.pier, 320)
    this.crackPool = new Pool(this.scene, this.unitBox, new T.MeshStandardMaterial({
      color: 0xff6a24,
      emissive: 0xff3d0c,
      emissiveIntensity: 1.6,
      roughness: .5,
      transparent: true,
      opacity: .42,
      blending: T.AdditiveBlending,
      depthWrite: false
    }), 160)
    this.highlightPool = new Pool(this.scene, this.unitBox, new T.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: .22, blending: T.AdditiveBlending, depthWrite: false
    }), 200)
    this.killZonePool = new Pool(this.scene, this.planeGeo, new T.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: .4, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide
    }), 24)
    this.zonePlanePool = new Pool(this.scene, this.planeGeo, new T.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: .55, depthWrite: false, side: T.DoubleSide
    }), 24)
    this.rubblePool = new Pool(this.scene, this.rockGeo, this.materials.stone, 256)

    this.controls = new FpsController(this.fpsCamera, canvas)
    this.picker = new BrickPicker()
    this.viewModel = new ViewModelRenderer(this.renderer, aspect, pbr)
    this.viewModel.scene.environment = this.env
    this.vfx = new VfxManager(this.scene)
    this.ranks = new EnemyRanks3D(this.scene, pbr)
    this.lastPick = {hitType: 'none', aimLane: 1, aimDepth: 0, worldPoint: new T.Vector3(), distance: Infinity, withinReach: false}

    this.setQuality('high')
    this.resize()
    if (import.meta.env.DEV && typeof window !== 'undefined') window.addEventListener('keydown', this.onKey)
  }

  /** Load shared GLB bodies and initialise Rapier WASM before the first frame. */
  async init(): Promise<void> {
    await loadModels()
    await initRapier()
    this.rapier = new RapierWorld(FORT_COLLIDERS)
    this.ready = true
  }

  setQuality(q: QualityPreset): void {
    this.quality = q
    const shadowSize = q === 'high' ? 2048 : q === 'medium' ? 1024 : 512
    this.sun.shadow.mapSize.set(shadowSize, shadowSize)
    if (this.sun.shadow.map) {this.sun.shadow.map.dispose(); this.sun.shadow.map = null}
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q === 'high' ? 2 : q === 'medium' ? 1.5 : 1))
    this.buildComposer()
    this.resize()
  }

  /** Software rasterizers (SwiftShader/llvmpipe) often fail HDR float targets silently; skip post. */
  private detectSoftwareRenderer(): void {
    try {
      const gl = this.renderer.getContext()
      const dbg = gl.getExtension('WEBGL_debug_renderer_info')
      const name = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER))
      if (/swiftshader|llvmpipe|software|mesa offscreen|angle \(google/i.test(name)) this.postFailed = true
    } catch {
      // If the query itself fails, keep the normal pipeline and rely on try/catch fallback.
    }
  }

  private buildComposer(): void {
    this.composer?.dispose()
    this.composer = undefined
    this.n8ao = undefined
    this.renderPass = undefined
    if (this.quality === 'low' || this.postFailed) {
      this.renderer.toneMapping = T.ACESFilmicToneMapping
      return
    }
    try {
      const width = this.canvas.clientWidth || 1
      const height = this.canvas.clientHeight || 1
      // The composer tonemaps; avoid double ACES on the base render.
      this.renderer.toneMapping = T.NoToneMapping
      const composer = new EffectComposer(this.renderer, {frameBufferType: T.HalfFloatType, multisampling: 0})
      const renderPass = new RenderPass(this.scene, this.renderCamera)
      composer.addPass(renderPass)
      if (this.quality === 'high') {
        const n8ao = new N8AOPostPass(this.scene, this.renderCamera, width, height)
        n8ao.setQualityMode('Medium')
        n8ao.configuration.aoRadius = 1.4
        n8ao.configuration.distanceFalloff = 1
        n8ao.configuration.intensity = 2.4
        n8ao.configuration.halfRes = true
        n8ao.configuration.color.setHex(0x2a2118)
        composer.addPass(n8ao)
        this.n8ao = n8ao
      }
      const bloom = new BloomEffect({mipmapBlur: true, luminanceThreshold: 1, luminanceSmoothing: .25, intensity: .85, radius: .7})
      const vignette = new VignetteEffect({offset: .28, darkness: .62})
      const tone = new ToneMappingEffect({mode: ToneMappingMode.ACES_FILMIC})
      const smaa = new SMAAEffect({preset: SMAAPreset.HIGH})
      composer.addPass(new EffectPass(this.renderCamera, bloom, vignette, tone, smaa))
      this.composer = composer
      this.renderPass = renderPass
    } catch {
      // Software WebGL may reject the HDR/float pipeline; fall back to direct render.
      this.postFailed = true
      this.composer?.dispose()
      this.composer = undefined
      this.n8ao = undefined
      this.renderer.toneMapping = T.ACESFilmicToneMapping
    }
  }

  setTool(tool: FpsTool): void {
    this.tool = tool
    this.viewModel.setTool(tool)
  }

  triggerToolAction(kind: 'pry' | 'throw' | 'fire'): void {
    this.viewModel.triggerAction(kind)
    if (kind === 'fire') this.controls.addTrauma(.22)
  }

  resize(): void {
    const width = this.canvas.clientWidth || 1
    const height = this.canvas.clientHeight || 1
    const aspect = width / Math.max(1, height)
    this.renderer.setSize(width, height, false)
    for (const cam of [this.fpsCamera, this.tacticalCamera, this.renderCamera]) {
      cam.aspect = aspect
      cam.updateProjectionMatrix()
    }
    this.composer?.setSize(width, height)
    this.n8ao?.setSize(width, height)
    this.viewModel.setAspect(aspect)
  }

  render(battle: Battle, dt: number, viewState: FpsViewState): void {
    if (!this.ready || this.disposed) return
    const delta = Math.max(0, Math.min(.1, Number.isFinite(dt) ? dt : 0))
    this.elapsed += delta
    if (viewState.quality !== this.quality) this.setQuality(viewState.quality)

    this.controls.update(delta, this.rapier)
    this.rapier.step(delta)
    this.vfx.update(delta)
    this.fortress.update(this.elapsed)
    this.ranks.player.copy(this.fpsCamera.position)
    this.ranks.update(battle, delta, viewState.ready)
    this.consumeEffects(battle)

    this.syncStaticBricks(battle)
    this.syncCracking(battle, viewState, delta)
    this.syncHover(battle, viewState)
    this.syncDynamic()
    this.syncRubble(battle, delta)
    this.finishPools()

    this.updateCamera(delta)
    this.ranks.billboardTarget.copy(this.renderCamera.position)
    this.viewModel.update(delta, this.controls.moveSpeed)
    this.draw(delta, viewState)
  }

  private consumeEffects(battle: Battle): void {
    for (const eff of battle.effects) {
      if (this.consumed.has(eff) || eff.frame > battle.frame) continue
      this.consumed.add(eff)
      const cols = battle.structure[eff.at.lane]?.cols ?? 6
      switch (eff.kind) {
        case 'collapse': {
          if (!eff.cluster) break
          this.rapier.spawnCollapseCluster(eff.cluster, cols)
          const zone = clusterZone(eff.cluster, cols)
          this.vfx.emitCollapseCloud(new T.Vector3(zone.centerX, .5, zone.centerZ), zone.width)
          this.controls.addTrauma(.65)
          break
        }
        case 'ballista': {
          const to = positionToWorld(eff.at, 1.1)
          const from = new T.Vector3(laneX[eff.at.lane], 2.1, wallZ - .4)
          this.vfx.emitBallistaStreak(from, to)
          this.controls.addTrauma(.24)
          break
        }
        case 'oil':
          this.vfx.emitOilFire(positionToWorld(eff.at, .35))
          break
        case 'flame': {
          const from = new T.Vector3(laneX[eff.at.lane], 1.5, wallZ - .5)
          this.vfx.emitFireLance(from, new T.Vector3(0, -.06, -1))
          break
        }
        case 'mortar':
          this.vfx.emitMortarBlast(positionToWorld(eff.at, .4))
          this.controls.addTrauma(.5)
          break
        case 'hit':
        case 'blast':
          this.vfx.emitDust(positionToWorld(eff.at, 1), eff.kind === 'blast' ? 1.5 : .7)
          break
        case 'intrude':
          this.vfx.emitDust(positionToWorld(eff.at, .6), 1.1)
          break
        case 'crack':
          if (eff.coord) {
            const t = brickWorldTransform(eff.coord.lane, eff.coord.col, eff.coord.row, cols, 'plain')
            this.vfx.emitCrackSparks(t.center)
          }
          break
        default:
          break
      }
    }
  }

  private syncStaticBricks(battle: Battle): void {
    for (const pool of this.staticPools.values()) pool.reset()
    this.accentGold.reset(); this.accentRed.reset(); this.accentIron.reset()
    for (const section of battle.structure) {
      for (let col = 0; col < section.cols; col++) for (let row = 0; row < section.rows; row++) {
        const cell = section.cells[col]?.[row]
        if (!cell) continue
        const t = brickWorldTransform(section.lane, col, row, section.cols, cell.element)
        const pool = this.staticPools.get(matKey(cell.kind, cell.element))!
        if (row === section.rows - 1) {
          // Top row renders as a lower parapet band + narrower merlon cap for real sighting notches.
          const baseH = t.size.y * .58
          const capH = t.size.y * .42
          pool.place(this.tmpCenter.set(t.center.x, t.center.y - t.size.y * .5 + baseH * .5, t.center.z), this.tmpSize.set(t.size.x, baseH, t.size.z))
          pool.place(this.tmpCenter.set(t.center.x, t.center.y + t.size.y * .5 - capH * .5, t.center.z), this.tmpSize.set(t.size.x * .66, capH, t.size.z))
        } else {
          pool.place(t.center, t.size)
        }
        this.elementAccent(cell.element, t.center, t.size)
      }
    }
  }

  private elementAccent(element: Element, center: T.Vector3, size: T.Vector3): void {
    const frontZ = center.z - size.z * .5 - .02
    const backZ = center.z + size.z * .5 + .02
    if (element === 'keystone') {
      // Crisp warm-gold keystone frame + central diamond medallion on both faces (no white-out bloom).
      for (const z of [frontZ, backZ]) {
        this.accentGold.place(this.tmpCenter.set(center.x, center.y, z), this.tmpSize.set(size.x * .34, size.y * .42, .05))
        this.accentGold.place(this.tmpCenter.set(center.x, center.y + size.y * .42, z), this.tmpSize.set(size.x * .9, .055, .04))
        this.accentGold.place(this.tmpCenter.set(center.x, center.y - size.y * .42, z), this.tmpSize.set(size.x * .9, .055, .04))
      }
    } else if (element === 'charge') {
      // Dual-sided red-orange hazard band + glowing fuse core so players spot charges from the rampart!
      for (const z of [frontZ, backZ]) {
        this.accentRed.place(this.tmpCenter.set(center.x, center.y, z), this.tmpSize.set(size.x * .72, size.y * .22, .048))
        this.accentGold.place(this.tmpCenter.set(center.x, center.y + size.y * .24, z), this.tmpSize.set(.1, .1, .055))
      }
    } else if (element === 'overhang') {
      // Dark-iron counterweight straps & amber anchor stud on the courtyard face to signal outer overhang load.
      for (const dx of [-.34, .34]) {
        this.accentIron.place(this.tmpCenter.set(center.x + dx * size.x, center.y, backZ), this.tmpSize.set(.085, size.y * .86, .06))
      }
      this.accentGold.place(this.tmpCenter.set(center.x, center.y - size.y * .16, backZ), this.tmpSize.set(size.x * .42, .08, .055))
    } else if (element === 'pier') {
      for (const dy of [-.32, .32]) this.accentIron.place(this.tmpCenter.set(center.x, center.y + dy * size.y, center.z), this.tmpSize.set(size.x * 1.04, .08, size.z * 1.04))
    } else if (element === 'bond') {
      // Prominent dovetail tenon clamps on the player-facing side.
      for (const dx of [-.28, .28]) {
        this.accentGold.place(this.tmpCenter.set(center.x + dx * size.x, center.y, backZ), this.tmpSize.set(.11, size.y * .52, .06))
      }
      this.accentIron.place(this.tmpCenter.set(center.x, center.y, backZ), this.tmpSize.set(size.x * .62, .075, .05))
    }
  }

  private syncCracking(battle: Battle, viewState: FpsViewState, dt: number): void {
    this.crackPool.reset()
    const frame = viewState.visualFrame
    let sparkAt: T.Vector3 | undefined
    let maxU = 0
    for (const pending of battle.pendingCollapses) {
      if (pending.settled) continue
      const span = Math.max(1, pending.impactFrame - pending.startFrame)
      const u = clamp01((frame - pending.startFrame) / span)
      if (u > maxU) maxU = u
      const amp = .025 + u * .065
      const leanZ = pending.cluster.direction === 'outward'
        ? -u * u * .14
        : pending.cluster.direction === 'inward'
          ? u * u * .14
          : 0
      for (const brick of pending.cluster.bricks) {
        const cols = battle.structure[brick.lane]?.cols ?? 6
        const t = brickWorldTransform(brick.lane, brick.col, brick.row, cols, brick.element)
        const jx = Math.sin(this.elapsed * 64 + brick.id * 2.1) * amp
        const jy = Math.cos(this.elapsed * 76 + brick.id * 1.3) * amp
        const jz = Math.sin(this.elapsed * 53 + brick.id * 3.7) * (amp * .55) + leanZ
        t.center.x += jx
        t.center.y += jy
        t.center.z += jz
        // battle.ts removes collapsed bricks from structure immediately on pull;
        // draw the actual vibrating PBR brick plus a glowing orange-red crack shell.
        this.staticPools.get(matKey(brick.kind, brick.element))!.place(t.center, t.size)
        this.elementAccent(brick.element, t.center, t.size)
        this.crackPool.place(t.center, this.tmpSize.copy(t.size).multiplyScalar(1.06))
        if (!sparkAt && Math.random() < .3) sparkAt = t.center.clone()
      }
    }
    const crackMat = this.crackPool.mesh.material as T.MeshStandardMaterial
    crackMat.opacity = clamp01(.32 + maxU * .38 + Math.sin(this.elapsed * 42) * .08)
    crackMat.emissiveIntensity = 1.6 + maxU * 1.8
    this.crackTimer += dt
    if (sparkAt && this.crackTimer > .1) {
      this.crackTimer = 0
      this.vfx.emitCrackSparks(sparkAt)
    }
  }

  private syncHover(battle: Battle, viewState: FpsViewState): void {
    this.highlightPool.reset()
    this.killZonePool.reset()
    this.lastPick = this.picker.pick(this.renderCamera, battle, this.fortress.staticOccluders)
    if (viewState.tacticalMode || this.controls.introOverview) return
    const preview = this.lastPick.preview ?? viewState.hoveredPreview
    if (!preview) return
    const color = STRESS_COLOR[preview.stressLevel] ?? STRESS_COLOR.safe
    const target = preview.target
    const section = battle.structure[target.lane]
    const cols = section?.cols ?? 6
    const targetCell = section?.cells[target.col]?.[target.row]
    const targetTransform = brickWorldTransform(target.lane, target.col, target.row, cols, targetCell?.element ?? 'plain')
    // Never flood the screen if the camera gets very close to a brick face.
    if (this.renderCamera.position.distanceTo(targetTransform.center) >= .85) {
      this.highlightPool.place(targetTransform.center, this.tmpSize.copy(targetTransform.size).multiplyScalar(1.028), undefined, color)
    }
    for (const cluster of preview.clusters) {
      const ccols = battle.structure[cluster.lane]?.cols ?? 6
      for (const brick of cluster.bricks) {
        const t = brickWorldTransform(cluster.lane, brick.col, brick.row, ccols, brick.element)
        if (this.renderCamera.position.distanceTo(t.center) >= .85) {
          this.highlightPool.place(t.center, this.tmpSize.copy(t.size).multiplyScalar(1.028), undefined, color)
        }
      }
      const zone = clusterZone(cluster, ccols)
      this.killZonePool.place(this.tmpCenter.set(zone.centerX, .04, zone.centerZ), this.tmpSize.set(zone.width, zone.depth, 1), this.flatQuat, color)
    }
    ;(this.killZonePool.mesh.material as T.MeshBasicMaterial).opacity = .5 + Math.sin(this.elapsed * 5) * .18
  }

  private syncDynamic(): void {
    for (const pool of this.dynamicPools.values()) pool.reset()
    const bricks: ActiveBrick[] = this.rapier.getActiveBricks()
    for (const brick of bricks) {
      const pool = this.dynamicPools.get(matKey(brick.kind, brick.element))!
      const shade = Math.round(255 * clamp01(brick.alpha))
      const tint = (shade << 16) | (shade << 8) | shade
      pool.place(brick.position, brick.size, brick.quaternion, tint)
    }
  }

  private syncRubble(battle: Battle, dt: number): void {
    this.zonePlanePool.reset()
    this.rubblePool.reset()
    let oilAt: T.Vector3 | undefined
    for (const zone of battle.rubbleZones) {
      if (zone.untilFrame <= battle.frame) continue
      const cols = battle.structure[zone.lane]?.cols ?? 6
      const fake: CollapseCluster = {
        lane: zone.lane, bricks: [], direction: 'vertical',
        minCol: 0, maxCol: cols - 1, minProgress: zone.minProgress, maxProgress: zone.maxProgress,
        damage: 0, totalMass: 0, triggersCharge: false
      }
      const rect = clusterZone(fake, cols)
      if (zone.kind === 'oil') {
        this.zonePlanePool.place(this.tmpCenter.set(rect.centerX, .05, rect.centerZ), this.tmpSize.set(rect.width, rect.depth, 1), this.flatQuat, 0xff5a1e)
        if (!oilAt) oilAt = new T.Vector3(rect.centerX, .3, rect.centerZ)
      } else if (zone.kind === 'crater') {
        this.zonePlanePool.place(this.tmpCenter.set(rect.centerX, .03, rect.centerZ), this.tmpSize.set(rect.width, rect.depth, 1), this.flatQuat, 0x241d18)
        this.scatterRocks(rect, 10, 0x3a322b)
      } else {
        this.scatterRocks(rect, 12, 0x9a968c)
      }
    }
    this.oilTimer += dt
    if (oilAt && this.oilTimer > .3) {
      this.oilTimer = 0
      this.vfx.emitOilFire(oilAt)
    }
  }

  private scatterRocks(rect: {centerX: number; centerZ: number; width: number; depth: number}, count: number, color: number): void {
    for (let i = 0; i < count; i++) {
      const rx = Math.sin(i * 12.9898 + rect.centerX) * 43758.5453
      const rz = Math.sin(i * 78.233 + rect.centerZ) * 43758.5453
      const fx = rx - Math.floor(rx), fz = rz - Math.floor(rz)
      const s = .18 + (i % 4) * .08
      this.rubblePool.place(
        this.tmpCenter.set(rect.centerX + (fx - .5) * rect.width, .08 + s * .4, rect.centerZ + (fz - .5) * rect.depth),
        this.tmpSize.set(s, s, s), undefined, color
      )
    }
  }

  private finishPools(): void {
    for (const pool of [...this.staticPools.values(), ...this.dynamicPools.values()]) pool.finish()
    this.accentGold.finish(); this.accentRed.finish(); this.accentIron.finish()
    this.crackPool.finish(); this.highlightPool.finish(); this.killZonePool.finish()
    this.zonePlanePool.finish(); this.rubblePool.finish()
  }

  private updateCamera(dt: number): void {
    const cam = this.renderCamera
    if (this.controls.introOverview && !this.controls.tacticalMode) {
      // Elevated 3/4 battlements overview so new players see wall, keystones, and enemy ranks immediately.
      cam.position.set(0, 9.2, wallZ + 12.2)
      cam.lookAt(0, 1.3, 1.2)
      cam.fov = 44; cam.near = .2; cam.far = 160
      cam.aspect = this.fpsCamera.aspect
      cam.updateProjectionMatrix()
      cam.updateMatrixWorld()
      if (this.renderPass) this.renderPass.mainCamera = cam
      if (this.n8ao) this.n8ao.camera = cam
      return
    }
    const target = this.controls.tacticalMode ? 1 : 0
    this.tacticalBlend += (target - this.tacticalBlend) * (1 - Math.exp(-9 * dt))
    const b = clamp01(this.tacticalBlend)
    if (b <= .001) {
      cam.position.copy(this.fpsCamera.position)
      cam.quaternion.copy(this.fpsCamera.quaternion)
      cam.fov = this.fpsCamera.fov; cam.near = this.fpsCamera.near; cam.far = this.fpsCamera.far
    } else if (b >= .999) {
      cam.position.copy(this.tacticalCamera.position)
      cam.quaternion.copy(this.tacticalCamera.quaternion)
      cam.fov = this.tacticalCamera.fov; cam.near = this.tacticalCamera.near; cam.far = this.tacticalCamera.far
    } else {
      cam.position.copy(this.fpsCamera.position).lerp(this.tacticalCamera.position, b)
      cam.quaternion.copy(this.fpsCamera.quaternion).slerp(this.tacticalCamera.quaternion, b)
      cam.fov = T.MathUtils.lerp(this.fpsCamera.fov, this.tacticalCamera.fov, b)
      cam.near = T.MathUtils.lerp(this.fpsCamera.near, this.tacticalCamera.near, b)
      cam.far = T.MathUtils.lerp(this.fpsCamera.far, this.tacticalCamera.far, b)
    }
    cam.aspect = this.fpsCamera.aspect
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()
    if (this.renderPass) this.renderPass.mainCamera = cam
    if (this.n8ao) this.n8ao.camera = cam
  }

  private draw(dt: number, viewState: FpsViewState): void {
    const width = this.canvas.clientWidth || 1
    const height = this.canvas.clientHeight || 1
    if (this.composer && !this.postFailed) {
      try {
        this.composer.render(dt)
      } catch {
        this.postFailed = true
        this.composer.dispose()
        this.composer = undefined
        this.renderer.toneMapping = T.ACESFilmicToneMapping
        this.renderer.render(this.scene, this.renderCamera)
      }
    } else {
      this.renderer.render(this.scene, this.renderCamera)
    }
    if (!viewState.tacticalMode && !this.controls.introOverview && this.tacticalBlend < .5) this.viewModel.render(this.renderer, width, height)
  }

  private onKey = (event: KeyboardEvent): void => {
    if (event.code === 'F9') void this.toggleGui()
  }

  private async toggleGui(): Promise<void> {
    if (this.gui) {this.gui.destroy(); this.gui = undefined; return}
    if (this.guiLoading) return
    this.guiLoading = true
    try {
      const {default: GUI} = await import('lil-gui')
      const gui = new GUI({title: 'FPS 调参'})
      const proxy = {
        quality: this.quality,
        fov: this.fpsCamera.fov,
        fog: (this.scene.fog as T.FogExp2).density,
        sun: this.sun.intensity
      }
      gui.add(proxy, 'quality', ['high', 'medium', 'low']).onChange((v: QualityPreset) => this.setQuality(v))
      gui.add(proxy, 'fov', 50, 100, 1).onChange((v: number) => {this.fpsCamera.fov = v; this.fpsCamera.updateProjectionMatrix()})
      gui.add(proxy, 'fog', 0, .05, .001).onChange((v: number) => {(this.scene.fog as T.FogExp2).density = v})
      gui.add(proxy, 'sun', 0, 5, .1).onChange((v: number) => {this.sun.intensity = v})
      this.gui = gui
    } catch {
      // lil-gui is a dev-only convenience; ignore load failures.
    } finally {
      this.guiLoading = false
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (import.meta.env.DEV && typeof window !== 'undefined') window.removeEventListener('keydown', this.onKey)
    this.gui?.destroy()
    this.controls.dispose()
    this.viewModel.dispose()
    this.vfx.dispose()
    this.ranks.dispose()
    this.rapier?.dispose()
    this.composer?.dispose()
    for (const pool of [...this.staticPools.values(), ...this.dynamicPools.values()]) pool.dispose()
    for (const pool of [this.accentGold, this.accentRed, this.accentIron, this.crackPool, this.highlightPool, this.killZonePool, this.zonePlanePool, this.rubblePool]) {
      ;(pool.mesh.material as T.Material).dispose()
      pool.dispose()
    }
    this.unitBox.dispose(); this.rockGeo.dispose(); this.planeGeo.dispose()
    this.skyGeo.dispose(); this.skyMat.dispose()
    for (const material of Object.values(this.materials)) material.dispose()
    this.env.dispose()
    this.renderer.dispose()
  }
}

export default FirstPersonBoard