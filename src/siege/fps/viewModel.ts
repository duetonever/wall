import * as T from 'three'
import type {FpsTool} from '../contracts'
import {cloneHeroAsset, type HeroAssetName} from './heroAssets'
import {getDefaultMedievalPBR, type MedievalPBR, type MedievalTextureSet} from './pbr'

interface Materials {
  wood: T.MeshStandardMaterial
  iron: T.MeshStandardMaterial
  darkIron: T.MeshStandardMaterial
  brass: T.MeshStandardMaterial
  leather: T.MeshStandardMaterial
  oil: T.MeshStandardMaterial
  ember: T.MeshStandardMaterial
}

const damp = (current: number, target: number, speed: number, dt: number) => current + (target - current) * (1 - Math.exp(-speed * dt))
const easeOut = (t: number) => 1 - (1 - t) ** 3

/** Separate-depth first-person props: no view-model geometry can intersect world walls. */
export class ViewModelRenderer {
  readonly scene = new T.Scene()
  readonly camera: T.PerspectiveCamera
  activeTool: FpsTool = 'prybar'

  private readonly renderer: T.WebGLRenderer
  private readonly pbr: MedievalPBR
  private readonly root = new T.Group()
  private readonly tools = new Map<FpsTool, T.Group>()
  private readonly materials: Materials
  private readonly ownedMaterials = new Set<T.Material>()
  private readonly ownedGeometries = new Set<T.BufferGeometry>()
  private readonly heroMaterials: T.MeshStandardMaterial[] = []
  private ballistaBolt?: T.Object3D
  private fireLanceMatch?: T.Object3D
  private mortarFuse?: T.Object3D
  private oilMaterial?: T.MeshStandardMaterial
  private matchMaterial?: T.MeshStandardMaterial
  private action = ''
  private actionTime = 0
  private switchAmount = 1
  private elapsed = 0
  private disposed = false

  constructor(renderer: T.WebGLRenderer, aspect?: number, pbr: MedievalPBR = getDefaultMedievalPBR()) {
    this.renderer = renderer
    this.pbr = pbr
    const width = renderer.domElement.clientWidth || renderer.domElement.width || 1
    const height = renderer.domElement.clientHeight || renderer.domElement.height || 1
    this.camera = new T.PerspectiveCamera(62, aspect ?? width / Math.max(1, height), .02, 10)
    this.camera.position.set(0, 0, 0)
    this.scene.add(this.root)
    // Match the fortress dusk lighting palette so baked metallic/wood hero GLBs sit naturally in the world.
    this.scene.add(new T.HemisphereLight(0x8baad9, 0x4d3b2c, 1.55))
    const key = new T.DirectionalLight(0xffc27e, 2.55)
    key.position.set(-1.6, 2.4, 2.2)
    this.scene.add(key)
    const rim = new T.DirectionalLight(0x95b8e8, 1.45)
    rim.position.set(2.4, 1.1, -.8)
    this.scene.add(rim)
    const fill = new T.DirectionalLight(0xffd2a4, .95)
    fill.position.set(1.2, -.3, 2.5)
    this.scene.add(fill)

    this.materials = {
      wood: this.material('viewmodel-aged-oak', 0xc49a72, pbr.wood, .72, .04),
      iron: this.material('viewmodel-forged-iron', 0xd2d8dc, pbr.iron, .34, .62),
      darkIron: this.material('viewmodel-blackened-iron', 0x868e96, pbr.iron, .46, .52),
      brass: this.material('viewmodel-antique-brass', 0xe0b768, pbr.iron, .3, .65),
      leather: this.material('viewmodel-leather-gauntlet', 0x9e7355, pbr.wood, .82, .02),
      oil: this.material('viewmodel-hot-oil', 0x94240b, pbr.iron, .22, .1),
      ember: this.material('viewmodel-smouldering-match', 0x6b2009, pbr.iron, .8, .05)
    }
    this.materials.oil.emissive.setHex(0x9b2007)
    this.materials.oil.emissiveIntensity = 1.45
    this.materials.ember.emissive.setHex(0xff4d0a)
    this.materials.ember.emissiveIntensity = 3

    this.tools.set('prybar', this.makePrybar())
    this.tools.set('ballista', this.makeBallista())
    this.tools.set('oil', this.makeOil())
    this.tools.set('fire_lance', this.makeFireLance())
    this.tools.set('mortar', this.makeMortar())
    for (const [id, group] of this.tools) {
      group.visible = id === this.activeTool
      this.root.add(group)
    }
    this.ballistaBolt = this.tools.get('ballista')?.getObjectByName('ballista-bolt')
    this.fireLanceMatch = this.tools.get('fire_lance')?.getObjectByName('fire-lance-match')
  }

  private material(name: string, color: number, set: MedievalTextureSet, roughness: number, metalness: number): T.MeshStandardMaterial {
    const mat = new T.MeshStandardMaterial({
      name, color, map: set.map, normalMap: set.normalMap, roughnessMap: set.roughnessMap,
      normalScale: new T.Vector2(.3, .3), roughness, metalness, envMapIntensity: .85
    })
    this.ownedMaterials.add(mat)
    return mat
  }

  private mesh(parent: T.Object3D, geometry: T.BufferGeometry, material: T.Material, position: [number, number, number], rotation?: [number, number, number]): T.Mesh {
    const mesh = new T.Mesh(geometry, material)
    mesh.position.set(...position)
    if (rotation) mesh.rotation.set(...rotation)
    mesh.frustumCulled = false
    this.ownedGeometries.add(geometry)
    parent.add(mesh)
    return mesh
  }

  /** Share the main battlefield PMREM environment map for unified metallic reflections. */
  setEnvironment(env: T.Texture): void {
    this.scene.environment = env
    this.scene.environmentIntensity = 1.15
  }

  /** Replace procedural viewmodel meshes with Cycles-baked hero GLBs when loaded. */
  upgradeHeroModels(): void {
    if (this.disposed) return
    const specs: Record<FpsTool, {asset: HeroAssetName; pos: [number, number, number]; rot: [number, number, number]; scale: number}> = {
      prybar: {asset: 'vm_prybar', pos: [.34, -.21, -.68], rot: [-.32, -.28, -.22], scale: .92},
      ballista: {asset: 'vm_ballista', pos: [.08, -.46, -.80], rot: [-.06, 0, 0], scale: .78},
      oil: {asset: 'vm_oil_pot', pos: [.34, -.36, -.65], rot: [.08, -.12, 0], scale: .92},
      fire_lance: {asset: 'vm_fire_lance', pos: [.29, -.36, -.73], rot: [0, 0, -.05], scale: .96},
      mortar: {asset: 'vm_mortar', pos: [.23, -.40, -.72], rot: [.04, -.08, 0], scale: .92}
    }
    for (const [tool, cfg] of Object.entries(specs) as [FpsTool, typeof specs[FpsTool]][]) {
      const hero = cloneHeroAsset(cfg.asset)
      if (!hero) continue
      hero.scale.setScalar(cfg.scale)
      hero.traverse(node => {
        if (!(node instanceof T.Mesh)) return
        node.frustumCulled = false
        const mats = Array.isArray(node.material) ? node.material : [node.material]
        const cloned = mats.map(m => {
          if (!(m instanceof T.MeshStandardMaterial)) return m
          const copy = m.clone()
          copy.envMapIntensity = 1.15
          if (node.name === 'oil-surface') {
            copy.color.setHex(0xb83812)
            copy.emissive.setHex(0xe6480f)
            copy.emissiveIntensity = 1.65
            copy.roughness = .24
            this.oilMaterial = copy
          } else if (node.name === 'fire-lance-match' || node.name === 'fuse-tip') {
            copy.emissive.setHex(0xff5212)
            copy.emissiveIntensity = 2.8
            if (node.name === 'fire-lance-match') this.matchMaterial = copy
          }
          this.heroMaterials.push(copy)
          return copy
        })
        node.material = Array.isArray(node.material) ? cloned : cloned[0]
      })
      const {root, model} = this.wrapPivot(cfg.pos, cfg.rot)
      model.add(hero)
      const prev = this.tools.get(tool)
      if (prev) this.root.remove(prev)
      root.visible = tool === this.activeTool
      this.tools.set(tool, root)
      this.root.add(root)
    }
    this.ballistaBolt = this.tools.get('ballista')?.getObjectByName('ballista-bolt')
    this.fireLanceMatch = this.tools.get('fire_lance')?.getObjectByName('fire-lance-match')
    this.mortarFuse = this.tools.get('mortar')?.getObjectByName('fuse-tip')
  }

  private box(parent: T.Object3D, mat: T.Material, size: [number, number, number], pos: [number, number, number], rot?: [number, number, number]): T.Mesh {
    return this.mesh(parent, new T.BoxGeometry(...size), mat, pos, rot)
  }

  private cylinder(parent: T.Object3D, mat: T.Material, radius: number, length: number, pos: [number, number, number], rot?: [number, number, number], segments = 14): T.Mesh {
    return this.mesh(parent, new T.CylinderGeometry(radius, radius * .94, length, segments), mat, pos, rot)
  }

  private gauntlet(parent: T.Group, x: number, y: number, z: number, angle = 0): void {
    const hand = new T.Group()
    hand.position.set(x, y, z)
    hand.rotation.z = angle
    parent.add(hand)
    // Tapered leather & steel vambrace forearm sleeve
    this.mesh(hand, new T.CylinderGeometry(.068, .088, .26, 12), this.materials.leather, [0, -.12, .12], [.62, 0, 0])
    this.mesh(hand, new T.TorusGeometry(.082, .016, 7, 14), this.materials.iron, [0, -.04, .05], [Math.PI / 2 + .62, 0, 0])
    this.box(hand, this.materials.darkIron, [.175, .06, .18], [0, -.01, .02])
    // Armored glove & articulated finger plates
    this.box(hand, this.materials.leather, [.17, .16, .2], [0, .03, -.03])
    this.box(hand, this.materials.iron, [.185, .06, .16], [0, .11, -.03])
    this.mesh(hand, new T.TorusGeometry(.078, .012, 6, 12), this.materials.brass, [0, .115, -.04], [Math.PI / 2, 0, 0])
    for (let i = 0; i < 4; i++) {
      this.box(hand, this.materials.iron, [.036, .065, .15], [-.06 + i * .04, .085, -.09], [.25, 0, 0])
    }
  }

  private wrapPivot(pos: [number, number, number], modelRot?: [number, number, number]): {root: T.Group; model: T.Group} {
    const root = new T.Group()
    root.position.set(...pos)
    const model = new T.Group()
    if (modelRot) model.rotation.set(...modelRot)
    root.add(model)
    return {root, model}
  }

  private makePrybar(): T.Group {
    const {root, model} = this.wrapPivot([.34, -.21, -.68], [-.38, -.32, -.30])
    // Forged hexagonal iron bar
    this.mesh(model, new T.CylinderGeometry(.019, .017, .64, 6), this.materials.darkIron, [0, .05, 0], [0, 0, -.08])
    // Leather-wrapped grip + forged collar & pommel rings
    this.mesh(model, new T.CylinderGeometry(.024, .023, .22, 12), this.materials.leather, [-.016, -.16, 0], [0, 0, -.08])
    for (const dy of [-.06, -.26]) {
      this.mesh(model, new T.TorusGeometry(.024, .006, 6, 14), this.materials.iron, [-.016 + dy * .04, dy, 0], [Math.PI / 2, -.08, 0])
    }
    this.mesh(model, new T.CylinderGeometry(.025, .018, .035, 8), this.materials.iron, [-.03, -.29, 0], [0, 0, -.08])
    // Curved gooseneck claw + beveled flat pry head
    this.box(model, this.materials.iron, [.044, .09, .032], [.032, .38, -.018], [.35, 0, -.45])
    this.box(model, this.materials.iron, [.05, .1, .028], [.068, .435, -.055], [.75, 0, -.6])
    this.box(model, this.materials.iron, [.055, .06, .016], [.095, .45, -.105], [1.05, 0, -.6])
    this.gauntlet(model, -.02, -.15, .02, -.08)
    return root
  }

  private makeBallista(): T.Group {
    const {root, model} = this.wrapPivot([.08, -.46, -.80], [-.08, 0, 0])
    model.scale.setScalar(.72)
    // Oak stock, grooved iron track, trigger latch
    this.box(model, this.materials.wood, [.24, .2, 1.04], [0, 0, -.04])
    this.box(model, this.materials.darkIron, [.27, .05, .82], [0, .12, -.06])
    for (const sx of [-.07, .07]) this.box(model, this.materials.iron, [.024, .032, .78], [sx, .15, -.06])
    this.box(model, this.materials.brass, [.06, .09, .12], [0, .11, .34])
    // Recurve prod bow limbs + iron tips + taut bowstring
    for (const s of [-1, 1]) {
      this.box(model, this.materials.wood, [.062, .085, .52], [s * .28, .02, -.24], [0, s * .42, 0])
      this.box(model, this.materials.wood, [.052, .072, .42], [s * .56, .02, -.08], [0, s * .72, 0])
      this.box(model, this.materials.iron, [.082, .115, .17], [s * .26, .025, -.28])
      this.box(model, this.materials.brass, [.068, .082, .08], [s * .7, .02, .06], [0, s * .72, 0])
      // Bowstring halves
      this.cylinder(model, this.materials.leather, .006, .76, [s * .36, .14, .18], [Math.PI / 2, 0, s * 1.18], 6)
    }
    // Complete bolt assembly (shaft + broadhead + fletching)
    const bolt = new T.Group()
    bolt.name = 'ballista-bolt'
    this.cylinder(bolt, this.materials.darkIron, .014, 1.08, [0, .17, -.24], [Math.PI / 2, 0, 0], 8)
    this.mesh(bolt, new T.ConeGeometry(.046, .16, 4), this.materials.iron, [0, .17, -.85], [-Math.PI / 2, Math.PI / 4, 0])
    for (const r of [-.5, .5]) this.box(bolt, this.materials.brass, [.06, .008, .12], [0, .17, .22], [0, 0, r])
    model.add(bolt)
    this.gauntlet(model, .23, -.12, .2, .2)
    this.gauntlet(model, -.22, -.12, -.18, -.2)
    return root
  }

  private makeOil(): T.Group {
    const {root, model} = this.wrapPivot([.34, -.36, -.65])
    // Flared riveted iron cauldron + bottom base + pouring spout lip
    this.mesh(model, new T.CylinderGeometry(.24, .17, .26, 20, 1, true), this.materials.darkIron, [0, 0, -.12])
    this.mesh(model, new T.CylinderGeometry(.17, .17, .025, 16), this.materials.darkIron, [0, -.125, -.12])
    this.mesh(model, new T.CircleGeometry(.21, 20), this.materials.oil, [0, .122, -.12], [-Math.PI / 2, 0, 0])
    this.box(model, this.materials.iron, [.11, .055, .11], [0, .115, -.35], [.35, 0, 0])
    for (const y of [-.08, .08]) {
      this.mesh(model, new T.TorusGeometry(y > 0 ? .226 : .19, .016, 7, 20), this.materials.iron, [0, y, -.12], [Math.PI / 2, 0, 0])
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      this.box(model, this.materials.brass, [.018, .018, .018], [Math.cos(a) * .238, .08, -.12 + Math.sin(a) * .238])
    }
    this.cylinder(model, this.materials.wood, .034, .65, [.02, .015, .28], [Math.PI / 2, 0, 0])
    this.gauntlet(model, .02, -.02, .47, .1)
    return root
  }

  private makeFireLance(): T.Group {
    const {root, model} = this.wrapPivot([.29, -.36, -.73], [0, 0, -.06])
    // Blackened barrel + flared brass dragon-snout muzzle + reinforcing bands
    this.cylinder(model, this.materials.darkIron, .068, .86, [0, .02, -.1], [Math.PI / 2, 0, 0], 20)
    this.mesh(model, new T.CylinderGeometry(.092, .068, .15, 16, 1, true), this.materials.brass, [0, .02, -.59], [Math.PI / 2, 0, 0])
    for (const z of [-.48, -.2, .14]) {
      this.cylinder(model, this.materials.brass, .078, .044, [0, .02, z], [Math.PI / 2, 0, 0], 20)
    }
    this.cylinder(model, this.materials.wood, .035, .42, [0, -.18, .12], [0, 0, -.1])
    this.box(model, this.materials.iron, [.022, .1, .04], [.072, .03, -.3], [0, 0, -.35])
    const match = this.mesh(model, new T.SphereGeometry(.029, 10, 6), this.materials.ember, [.082, .06, -.34])
    match.name = 'fire-lance-match'
    this.gauntlet(model, .04, -.2, .13, -.15)
    return root
  }

  private makeMortar(): T.Group {
    const {root, model} = this.wrapPivot([.23, -.40, -.72])
    // Heavy banded bronze/iron barrel + muzzle reinforce + breech knob + iron trunnions
    this.mesh(model, new T.CylinderGeometry(.145, .195, .52, 20, 1, true), this.materials.darkIron, [0, .1, -.16], [.42, 0, 0])
    this.mesh(model, new T.TorusGeometry(.148, .025, 8, 20), this.materials.brass, [0, .34, -.265], [Math.PI / 2 - .42, 0, 0])
    this.mesh(model, new T.TorusGeometry(.188, .02, 8, 20), this.materials.brass, [0, -.04, -.1], [Math.PI / 2 - .42, 0, 0])
    this.cylinder(model, this.materials.iron, .042, .44, [0, -.03, -.08], [0, 0, Math.PI / 2], 12)
    this.box(model, this.materials.wood, [.4, .12, .48], [0, -.17, -.03])
    this.box(model, this.materials.brass, [.025, .11, .025], [0, .38, -.29])
    this.cylinder(model, this.materials.leather, .013, .48, [.18, .06, .06], [0, 0, -.65], 8)
    this.mesh(model, new T.SphereGeometry(.024, 8, 6), this.materials.ember, [.32, -.075, .06])
    this.gauntlet(model, .25, -.17, .16, -.4)
    return root
  }

  setTool(tool: FpsTool): void {
    if (tool === this.activeTool) return
    this.activeTool = tool
    this.switchAmount = 0
    this.action = ''
    this.actionTime = 0
    for (const [id, group] of this.tools) group.visible = id === tool
  }

  selectTool(tool: FpsTool): void {this.setTool(tool)}

  /** Unified action entry: pry (撬砖), throw (泼油/投掷), fire (床弩/喷火/臼炮击发). */
  triggerAction(kind: 'pry' | 'throw' | 'fire'): void {
    if (kind === 'pry') this.triggerPry()
    else if (kind === 'throw') this.triggerThrow()
    else this.triggerFire()
  }

  triggerPry(): void {this.start('pry', .48)}
  triggerThrow(): void {this.start('throw', .55)}
  triggerFire(): void {this.start('fire', .48)}
  triggerPour(): void {this.start('pour', .7)}
  triggerFlame(): void {this.start('flame', .55)}
  triggerMortar(): void {this.start('mortar', .65)}

  private start(action: string, duration: number): void {
    this.action = action
    this.actionTime = duration
  }

  setAspect(aspect: number): void {
    this.camera.aspect = Math.max(.01, aspect)
    this.camera.updateProjectionMatrix()
  }

  update(dt: number, moveSpeed = 0): void {
    if (this.disposed) return
    const delta = Math.max(0, Math.min(.1, dt))
    this.elapsed += delta
    this.switchAmount = Math.min(1, this.switchAmount + delta * 4.5)
    if (this.actionTime > 0) this.actionTime = Math.max(0, this.actionTime - delta)
    else this.action = ''
    const group = this.tools.get(this.activeTool)
    if (!group) return
    const basePositions: Record<FpsTool, [number, number, number]> = {
      prybar: [.34, -.21, -.68], ballista: [.08, -.46, -.80], oil: [.34, -.36, -.65],
      fire_lance: [.29, -.36, -.73], mortar: [.23, -.40, -.72]
    }
    const base = basePositions[this.activeTool]
    const gait = Math.min(1, moveSpeed / 3.65)
    const bobX = Math.sin(this.elapsed * 8.5) * .013 * gait
    const bobY = Math.abs(Math.cos(this.elapsed * 8.5)) * .014 * gait
    const switchDrop = (1 - easeOut(this.switchAmount)) * .42
    group.position.set(base[0] + bobX, base[1] + bobY - switchDrop + Math.sin(this.elapsed * 1.8) * .003, base[2])
    group.rotation.z = Math.sin(this.elapsed * 4.25) * .007 * gait
    if (this.action === 'pry') group.rotation.x = -Math.sin((1 - this.actionTime / .48) * Math.PI) * .65
    else if (this.action === 'throw') {
      const t = 1 - this.actionTime / .55
      group.rotation.x = Math.sin(t * Math.PI) * .8
      group.position.z -= Math.sin(t * Math.PI) * .3
    } else if (this.action === 'fire' || this.action === 'mortar') {
      const strength = this.actionTime / (this.action === 'fire' ? .48 : .65)
      group.position.z += strength * (this.action === 'fire' ? .12 : .24)
      group.rotation.x = -strength * (this.action === 'fire' ? .09 : .2)
    } else if (this.action === 'pour') group.rotation.x = -Math.sin((1 - this.actionTime / .7) * Math.PI) * 1.05
    else if (this.action === 'flame') {
      group.position.x += Math.sin(this.elapsed * 67) * .008 * (this.actionTime / .55)
      group.rotation.z += Math.sin(this.elapsed * 53) * .012
    } else group.rotation.x = damp(group.rotation.x, 0, 14, delta)

    if (this.ballistaBolt) {
      this.ballistaBolt.visible = !(this.activeTool === 'ballista' && this.action === 'fire' && this.actionTime > .16)
    }
    if (this.fireLanceMatch) {
      const flaring = this.activeTool === 'fire_lance' && this.action === 'flame'
      const pulse = 1 + Math.sin(this.elapsed * (flaring ? 32 : 9)) * (flaring ? .35 : .14)
      this.fireLanceMatch.scale.setScalar(pulse)
      const emberIntensity = flaring ? 4.8 : 2.6 + Math.sin(this.elapsed * 7) * .6
      this.materials.ember.emissiveIntensity = emberIntensity
      if (this.matchMaterial) this.matchMaterial.emissiveIntensity = emberIntensity
    }
    if (this.mortarFuse) {
      const firing = this.activeTool === 'mortar' && this.action === 'mortar'
      this.mortarFuse.scale.setScalar(1 + Math.sin(this.elapsed * (firing ? 36 : 11)) * (firing ? .4 : .15))
    }
    if (this.oilMaterial) {
      this.oilMaterial.emissiveIntensity = 1.45 + Math.sin(this.elapsed * 5.2) * .25
    }
  }

  /** Draw after the main scene with a cleared depth buffer so props never clip into walls. */
  render(renderer: T.WebGLRenderer = this.renderer, width?: number, height?: number): void {
    if (this.disposed) return
    if (width !== undefined && height !== undefined && height > 0) this.setAspect(width / height)
    const autoClear = renderer.autoClear
    const prevToneMapping = renderer.toneMapping
    const prevExposure = renderer.toneMappingExposure
    try {
      renderer.autoClear = false
      // Match the main EffectComposer's ACES Filmic curve and exposure so weapons blend into the scene.
      renderer.toneMapping = T.ACESFilmicToneMapping
      renderer.toneMappingExposure = 1.06
      renderer.clearDepth()
      renderer.render(this.scene, this.camera)
    } finally {
      renderer.autoClear = autoClear
      renderer.toneMapping = prevToneMapping
      renderer.toneMappingExposure = prevExposure
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.ownedGeometries.forEach(geometry => geometry.dispose())
    this.ownedGeometries.clear()
    this.ownedMaterials.forEach(material => material.dispose())
    this.ownedMaterials.clear()
    for (const mat of this.heroMaterials) mat.dispose()
    this.heroMaterials.length = 0
    this.tools.clear()
    this.scene.clear()
  }
}

export default ViewModelRenderer
