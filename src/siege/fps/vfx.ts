import * as T from 'three'
import {
  BatchedRenderer,
  ColorOverLife,
  ConeEmitter,
  ConstantColor,
  ConstantValue,
  Gradient,
  IntervalValue,
  ParticleSystem,
  PointEmitter,
  RenderMode,
  SphereEmitter,
  Vector3 as QuarksVector3,
  Vector4 as QuarksVector4,
  type EmitterShape
} from 'three.quarks'

interface EffectOptions {
  duration?: number
  count?: number
  life?: [number, number]
  speed?: [number, number]
  size?: [number, number]
  color?: number
  alpha?: number
  material?: T.Material
  shape?: EmitterShape
  renderMode?: RenderMode
}

interface LiveSystem {
  system: ParticleSystem
  remaining: number
}

interface Flash {
  light: T.PointLight
  remaining: number
  duration: number
  intensity: number
}

function radialTexture(): T.DataTexture {
  const size = 64
  const pixels = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (x + .5) / size * 2 - 1
    const dy = (y + .5) / size * 2 - 1
    const radius = Math.hypot(dx, dy)
    const alpha = Math.max(0, Math.min(1, 1 - radius)) ** 1.8
    const noise = .84 + .16 * Math.sin(x * 12.73 + y * 7.31) ** 2
    const i = (y * size + x) * 4
    pixels[i] = pixels[i + 1] = pixels[i + 2] = 255
    pixels[i + 3] = Math.round(alpha * noise * 255)
  }
  const texture = new T.DataTexture(pixels, size, size, T.RGBAFormat)
  texture.needsUpdate = true
  texture.colorSpace = T.SRGBColorSpace
  return texture
}

/** Quarks-based pooled-batch effects, intentionally independent from the main renderer. */
export class VfxManager {
  readonly batch = new BatchedRenderer()
  readonly root = new T.Group()
  private readonly scene: T.Object3D
  private readonly texture = radialTexture()
  private readonly materials: {smoke: T.SpriteMaterial; fire: T.SpriteMaterial; spark: T.SpriteMaterial; streak: T.SpriteMaterial}
  private readonly systems: LiveSystem[] = []
  private readonly flashes: Flash[] = []
  private disposed = false

  constructor(scene: T.Object3D) {
    this.scene = scene
    this.root.name = 'siege-quarks-vfx'
    this.root.add(this.batch)
    scene.add(this.root)
    this.materials = {
      smoke: new T.SpriteMaterial({map: this.texture, transparent: true, depthWrite: false, opacity: .62, color: 0xb2a99a}),
      fire: new T.SpriteMaterial({map: this.texture, transparent: true, depthWrite: false, blending: T.AdditiveBlending, color: 0xff7a22}),
      spark: new T.SpriteMaterial({map: this.texture, transparent: true, depthWrite: false, blending: T.AdditiveBlending, color: 0xffc36b}),
      streak: new T.SpriteMaterial({map: this.texture, transparent: true, depthWrite: false, blending: T.AdditiveBlending, color: 0xffb04a})
    }
  }

  private emit(position: T.Vector3, options: EffectOptions = {}): ParticleSystem {
    const life = options.life ?? [.45, .9]
    const speed = options.speed ?? [.4, 1.4]
    const size = options.size ?? [.12, .35]
    const color = new T.Color(options.color ?? 0xb8aea0)
    const system = new ParticleSystem({
      autoDestroy: false,
      looping: false,
      duration: options.duration ?? .12,
      shape: options.shape ?? new PointEmitter(),
      startLife: new IntervalValue(life[0], life[1]),
      startSpeed: new IntervalValue(speed[0], speed[1]),
      startSize: new IntervalValue(size[0], size[1]),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QuarksVector4(color.r, color.g, color.b, options.alpha ?? 1)),
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [{time: 0, count: new ConstantValue(options.count ?? 12), cycle: 0, interval: .01, probability: 1}],
      worldSpace: true,
      renderMode: options.renderMode ?? RenderMode.BillBoard,
      material: options.material ?? this.materials.smoke
    })
    const fade = options.material === this.materials.fire || options.material === this.materials.spark || options.material === this.materials.streak
    const start = fade ? new QuarksVector3(1, .52, .12) : new QuarksVector3(color.r, color.g, color.b)
    const end = fade ? new QuarksVector3(.38, .025, .004) : new QuarksVector3(color.r * .55, color.g * .55, color.b * .55)
    system.addBehavior(new ColorOverLife(new Gradient([[start, 0], [end, 1]], [[0, 0], [1, .08], [1, .58], [0, 1]])))
    system.emitter.position.copy(position)
    this.root.add(system.emitter)
    this.batch.addSystem(system)
    system.play()
    this.systems.push({system, remaining: (options.duration ?? .12) + life[1] + .15})
    return system
  }

  /** Short-lived additive point light; pooled per effect and removed after its fade. */
  private flash(pos: T.Vector3, color: number, intensity: number, distance: number, duration: number): void {
    const light = new T.PointLight(color, intensity, distance, 2)
    light.position.copy(pos)
    light.castShadow = false
    this.scene.add(light)
    this.flashes.push({light, remaining: duration, duration, intensity})
  }

  emitDust(pos: T.Vector3, scale = 1): void {
    const amount = Math.max(.1, scale)
    this.emit(pos, {
      count: Math.round(16 * amount), life: [.55, 1.25], speed: [.3, 1.3],
      size: [.12 * amount, .38 * amount], color: 0xb7afa0,
      shape: new SphereEmitter({radius: .14 * amount, thickness: .5})
    })
  }

  emitCrackSparks(pos: T.Vector3): void {
    this.emit(pos, {
      count: 18, life: [.22, .55], speed: [1.4, 3.8], size: [.025, .075],
      color: 0xffad3b, material: this.materials.spark,
      shape: new ConeEmitter({radius: .05, angle: .85})
    })
    this.flash(pos, 0xffb45e, 9, 4.5, .1)
  }

  emitCollapseCloud(pos: T.Vector3, width = 1): void {
    const spread = Math.max(.5, width)
    this.emit(pos, {
      count: Math.round(45 + spread * 10), life: [1.2, 2.6], speed: [.5, 2.2],
      size: [.35, .9], color: 0xaaa294, alpha: .85,
      shape: new SphereEmitter({radius: spread * .45, thickness: 1})
    })
    this.emit(pos, {
      count: 24, life: [.4, 1], speed: [2, 5.5], size: [.035, .11], color: 0x736a5e,
      shape: new SphereEmitter({radius: spread * .35, thickness: .6})
    })
  }

  /** Metallic & wood splinter burst emitted when heavy collapse or mortar shatters enemy shields. */
  emitShieldShatter(pos: T.Vector3): void {
    this.emit(pos, {
      count: 26, life: [.28, .68], speed: [3.2, 7.6], size: [.04, .12],
      color: 0xffd27a, material: this.materials.spark,
      shape: new SphereEmitter({radius: .45, thickness: .8})
    })
    this.emit(pos, {
      count: 16, life: [.45, .95], speed: [1.8, 4.8], size: [.06, .16],
      color: 0x6e5339,
      shape: new SphereEmitter({radius: .35, thickness: .6})
    })
    this.flash(pos.clone().add(new T.Vector3(0, .5, 0)), 0xffbe63, 18, 7, .16)
  }

  /** Mortar muzzle smoke puff at the embrasure when firing a high-arc shell. */
  emitMuzzlePuff(pos: T.Vector3): void {
    this.emit(pos, {
      count: 18, life: [.35, .85], speed: [1.4, 3.6], size: [.18, .46],
      color: 0x8e867c, alpha: .75,
      shape: new ConeEmitter({radius: .14, angle: .42})
    })
    this.flash(pos, 0xff9b38, 16, 5.5, .11)
  }

  emitBallistaStreak(from: T.Vector3, to: T.Vector3): void {
    const direction = to.clone().sub(from)
    const distance = Math.max(.01, direction.length())
    const system = this.emit(from.clone().lerp(to, .35), {
      count: 15, duration: .07, life: [.12, .24], speed: [distance * 2, distance * 3.5],
      size: [.035, .09], color: 0xffa33a, material: this.materials.streak,
      renderMode: RenderMode.StretchedBillBoard,
      shape: new ConeEmitter({radius: .025, angle: .03})
    })
    system.emitter.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), direction.normalize())
  }

  emitOilFire(pos: T.Vector3): void {
    this.emit(pos, {
      count: 28, duration: .45, life: [.55, 1.1], speed: [.8, 2.5], size: [.16, .48],
      material: this.materials.fire, shape: new ConeEmitter({radius: .48, angle: .48})
    })
    this.emit(pos.clone().add(new T.Vector3(0, .35, 0)), {
      count: 18, duration: .55, life: [1, 2.1], speed: [.35, 1.1], size: [.35, .72],
      color: 0x292728, alpha: .75, shape: new SphereEmitter({radius: .3, thickness: .4})
    })
    this.flash(pos.clone().add(new T.Vector3(0, .4, 0)), 0xff6a1e, 26, 8, .34)
  }

  emitFireLance(from: T.Vector3, dir: T.Vector3): void {
    const direction = dir.clone().normalize()
    const system = this.emit(from, {
      count: 52, duration: .4, life: [.25, .62], speed: [6, 12], size: [.13, .34],
      material: this.materials.fire, shape: new ConeEmitter({radius: .08, angle: .28})
    })
    system.emitter.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), direction)
    this.flash(from.clone().addScaledVector(direction, .5), 0xff7a26, 22, 7, .22)
  }

  emitMortarBlast(pos: T.Vector3): void {
    this.emit(pos, {
      count: 46, life: [.22, .65], speed: [3, 9], size: [.24, .65], material: this.materials.fire,
      shape: new SphereEmitter({radius: .15, thickness: 1})
    })
    this.emit(pos, {
      count: 38, life: [.7, 1.6], speed: [1.5, 4], size: [.3, .8], color: 0x383231,
      shape: new SphereEmitter({radius: .3, thickness: .8})
    })
    const light = new T.PointLight(0xff8a32, 65, 12, 2)
    light.position.copy(pos).add(new T.Vector3(0, .5, 0))
    this.scene.add(light)
    this.flashes.push({light, remaining: .16, duration: .16, intensity: light.intensity})
  }

  update(dt: number): void {
    if (this.disposed) return
    const delta = Math.max(0, Math.min(.1, dt))
    this.batch.update(delta)
    for (let i = this.systems.length - 1; i >= 0; i--) {
      const live = this.systems[i]
      live.remaining -= delta
      if (live.remaining > 0) continue
      live.system.stop()
      this.batch.deleteSystem(live.system)
      live.system.emitter.removeFromParent()
      live.system.dispose()
      this.systems.splice(i, 1)
    }
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const flash = this.flashes[i]
      flash.remaining -= delta
      flash.light.intensity = flash.intensity * Math.max(0, flash.remaining / flash.duration) ** 2
      if (flash.remaining > 0) continue
      flash.light.removeFromParent()
      flash.light.dispose()
      this.flashes.splice(i, 1)
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const live of this.systems) {
      this.batch.deleteSystem(live.system)
      live.system.emitter.removeFromParent()
      live.system.dispose()
    }
    this.systems.length = 0
    for (const flash of this.flashes) {flash.light.removeFromParent(); flash.light.dispose()}
    this.flashes.length = 0
    this.root.removeFromParent()
    for (const material of Object.values(this.materials)) material.dispose()
    this.texture.dispose()
  }
}

export default VfxManager
