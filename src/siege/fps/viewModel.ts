import * as T from 'three'
import type {FpsTool} from '../contracts'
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
    this.scene.add(new T.HemisphereLight(0xc2d0e4, 0x5c4632, 1.85))
    const key = new T.DirectionalLight(0xffdca8, 3.0)
    key.position.set(-1.5, 2.5, 3.0)
    this.scene.add(key)
    const rim = new T.DirectionalLight(0xaac4e8, 1.5)
    rim.position.set(2.2, 1.0, -.5)
    this.scene.add(rim)
    const fill = new T.DirectionalLight(0xffcf9a, 1.0)
    fill.position.set(1.5, -.4, 2.2)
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
    parent.add(mesh)
    return mesh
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
    this.box(hand, this.materials.leather, [.19, .21, .24], [0, 0, 0])
    this.box(hand, this.materials.iron, [.21, .08, .25], [0, .12, -.01])
    for (let i = 0; i < 3; i++) this.box(hand, this.materials.iron, [.045, .08, .19], [-.06 + i * .06, .09, -.03])
  }

  private makePrybar(): T.Group {
    const g = new T.Group()
    g.position.set(.38, -.42, -.66)
    g.rotation.set(-.32, -.34, -.38)
    this.cylinder(g, this.materials.darkIron, .02, .68, [0, .06, 0], [0, 0, -.12])
    this.cylinder(g, this.materials.iron, .024, .15, [.042, .385, 0], [0, 0, Math.PI / 2.6])
    this.box(g, this.materials.iron, [.12, .03, .036], [.085, .42, 0], [0, 0, -.25])
    this.cylinder(g, this.materials.leather, .027, .2, [-.025, -.16, 0], [0, 0, -.12])
    this.gauntlet(g, -.03, -.21, .03, -.1)
    return g
  }

  private makeBallista(): T.Group {
    const g = new T.Group()
    g.position.set(.08, -.48, -.82)
    g.scale.setScalar(.72)
    g.rotation.x = -.08
    this.box(g, this.materials.wood, [.24, .21, 1.02], [0, 0, -.04])
    this.box(g, this.materials.darkIron, [.28, .055, .78], [0, .12, -.05])
    this.box(g, this.materials.wood, [.065, .09, .86], [-.42, .02, -.24], [0, -.56, 0])
    this.box(g, this.materials.wood, [.065, .09, .86], [.42, .02, -.24], [0, .56, 0])
    for (const x of [-.29, .29]) this.box(g, this.materials.iron, [.08, .115, .17], [x, .025, -.27])
    const bolt = this.cylinder(g, this.materials.darkIron, .014, 1.12, [0, .17, -.24], [Math.PI / 2, 0, 0], 8)
    bolt.name = 'ballista-bolt'
    this.mesh(g, new T.ConeGeometry(.045, .15, 6), this.materials.iron, [0, .17, -.87], [-Math.PI / 2, 0, 0])
    this.gauntlet(g, .23, -.12, .2, .2)
    this.gauntlet(g, -.22, -.12, -.2, -.2)
    return g
  }

  private makeOil(): T.Group {
    const g = new T.Group()
    g.position.set(.35, -.35, -.65)
    this.mesh(g, new T.CylinderGeometry(.24, .18, .25, 20, 1, true), this.materials.darkIron, [0, 0, -.12])
    this.mesh(g, new T.CircleGeometry(.205, 20), this.materials.oil, [0, .128, -.12], [-Math.PI / 2, 0, 0])
    for (const y of [-.08, .07]) this.mesh(g, new T.TorusGeometry(.215, .018, 7, 20), this.materials.iron, [0, y, -.12], [Math.PI / 2, 0, 0])
    this.cylinder(g, this.materials.wood, .035, .65, [.02, .015, .28], [Math.PI / 2, 0, 0])
    this.gauntlet(g, .02, -.02, .47, .1)
    return g
  }

  private makeFireLance(): T.Group {
    const g = new T.Group()
    g.position.set(.29, -.34, -.73)
    g.rotation.z = -.06
    this.cylinder(g, this.materials.darkIron, .07, .9, [0, .02, -.12], [Math.PI / 2, 0, 0], 20)
    for (const z of [-.46, -.18, .16]) this.cylinder(g, this.materials.brass, .079, .045, [0, .02, z], [Math.PI / 2, 0, 0], 20)
    this.cylinder(g, this.materials.wood, .035, .42, [0, -.18, .12], [0, 0, -.1])
    const match = this.mesh(g, new T.SphereGeometry(.027, 10, 6), this.materials.ember, [.08, .05, -.35])
    match.name = 'fire-lance-match'
    this.gauntlet(g, .04, -.2, .13, -.15)
    return g
  }

  private makeMortar(): T.Group {
    const g = new T.Group()
    g.position.set(.23, -.38, -.72)
    this.mesh(g, new T.CylinderGeometry(.14, .19, .55, 20, 1, true), this.materials.darkIron, [0, .1, -.16], [.42, 0, 0])
    this.mesh(g, new T.TorusGeometry(.145, .023, 8, 20), this.materials.brass, [0, .36, -.275], [Math.PI / 2 - .42, 0, 0])
    this.box(g, this.materials.wood, [.4, .12, .48], [0, -.17, -.03])
    this.box(g, this.materials.brass, [.025, .11, .025], [0, .39, -.3])
    this.cylinder(g, this.materials.leather, .013, .48, [.18, .06, .06], [0, 0, -.65], 8)
    this.mesh(g, new T.SphereGeometry(.022, 8, 6), this.materials.ember, [.32, -.075, .06])
    this.gauntlet(g, .25, -.17, .16, -.4)
    return g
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
      prybar: [.38, -.42, -.66], ballista: [.08, -.48, -.82], oil: [.34, -.38, -.65],
      fire_lance: [.29, -.38, -.73], mortar: [.23, -.42, -.72]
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
      // When EffectComposer is active, renderer.toneMapping is NoToneMapping for the
      // main pass; apply matching ACES Filmic tone mapping for the direct viewmodel pass.
      renderer.toneMapping = T.ACESFilmicToneMapping
      renderer.toneMappingExposure = 1.05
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
    const geometries = new Set<T.BufferGeometry>()
    this.scene.traverse(object => {
      if (object instanceof T.Mesh) geometries.add(object.geometry)
    })
    geometries.forEach(geometry => geometry.dispose())
    this.ownedMaterials.forEach(material => material.dispose())
    this.tools.clear()
    this.scene.clear()
  }
}

export default ViewModelRenderer
