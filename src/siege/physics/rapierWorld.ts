import RAPIER from '@dimforge/rapier3d-compat'
import * as T from 'three'
import type {Block} from '../wall'
import type {CollapseCluster, Element} from '../contracts'
import {brickWorldTransform, floor, type ColliderBox} from '../fps/fortress3d'

export type {ColliderBox} from '../fps/fortress3d'

export const MAX_DYNAMIC_BRICKS = 96
export const MAX_DEBRIS = 192
export const CHARACTER_RADIUS = .34
export const CHARACTER_HALF_HEIGHT = .55
const CHARACTER_BOTTOM = CHARACTER_RADIUS + CHARACTER_HALF_HEIGHT
const FIXED_STEP = 1 / 60
const GRAVITY = 18

let ready = false
let initialization: Promise<boolean> | undefined

/** Initialize WASM once. A rejected/unsupported WASM load simply selects analytic physics. */
export function initRapier(): Promise<boolean> {
  if (ready) return Promise.resolve(true)
  if (!initialization) {
    initialization = (async () => {
      try {
        await RAPIER.init()
        ready = true
      } catch {
        ready = false
      }
      return ready
    })()
  }
  return initialization
}

export function isRapierReady(): boolean {
  return ready
}

export interface ActiveBrick {
  position: T.Vector3
  quaternion: T.Quaternion
  size: T.Vector3
  kind: Block
  element: Element
  alpha: number
}

interface BrickRecord extends ActiveBrick {
  active: boolean
  debris: boolean
  landed: boolean
  age: number
  born: number
  sleeping: boolean
  velocity: T.Vector3
  angularVelocity: T.Vector3
  body?: RAPIER.RigidBody
  collider?: RAPIER.Collider
}

function record(debris: boolean): BrickRecord {
  return {
    active: false,
    debris,
    landed: false,
    age: 0,
    born: 0,
    sleeping: false,
    position: new T.Vector3(),
    quaternion: new T.Quaternion(),
    size: new T.Vector3(1, 1, 1),
    kind: 'stone',
    element: 'plain',
    alpha: 0,
    velocity: new T.Vector3(),
    angularVelocity: new T.Vector3()
  }
}

const clampDelta = (value: number) => Math.max(0, Math.min(.1, Number.isFinite(value) ? value : 0))

export class RapierWorld {
  private world?: RAPIER.World
  private controller?: RAPIER.KinematicCharacterController
  private characterBody?: RAPIER.RigidBody
  private characterCollider?: RAPIER.Collider
  private readonly boxes: ColliderBox[]
  private readonly bricks: BrickRecord[] = []
  private readonly debris: BrickRecord[] = []
  private readonly groundImpacts: T.Vector3[] = []
  private serial = 0
  private accumulator = 0
  private characterGrounded = true
  private characterVerticalVelocity = 0
  private disposed = false
  private readonly rotationDelta = new T.Quaternion()
  private readonly rotationEuler = new T.Euler()

  constructor(colliders: ColliderBox[]) {
    // Keep an immutable snapshot so callers can safely reuse their scene arrays.
    this.boxes = colliders.map(box => ({...box}))
    if (!ready) return
    try {
      this.world = new RAPIER.World({x: 0, y: -GRAVITY, z: 0})
      this.world.timestep = FIXED_STEP
      this.world.numSolverIterations = 4
      for (const box of this.boxes) {
        const body = this.world.createRigidBody(
          RAPIER.RigidBodyDesc.fixed().setTranslation(box.cx, box.cy, box.cz)
        )
        this.world.createCollider(
          RAPIER.ColliderDesc.cuboid(box.hx, box.hy, box.hz)
            .setFriction(box.kind === 'stairs' ? .92 : .82)
            .setRestitution(.08),
          body
        )
      }
      this.characterBody = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, floor + CHARACTER_BOTTOM, 8.2)
      )
      this.characterCollider = this.world.createCollider(
        RAPIER.ColliderDesc.capsule(CHARACTER_HALF_HEIGHT, CHARACTER_RADIUS).setFriction(.1),
        this.characterBody
      )
      this.controller = this.world.createCharacterController(.025)
      this.controller.setUp({x: 0, y: 1, z: 0})
      this.controller.setSlideEnabled(true)
      this.controller.enableAutostep(.55, .25, true)
      this.controller.enableSnapToGround(.4)
      this.controller.setMaxSlopeClimbAngle(Math.PI * .29)
      this.controller.setMinSlopeSlideAngle(Math.PI * .36)
      this.controller.setApplyImpulsesToDynamicBodies(true)
      // Populate the broad/narrow-phase before the first character query (not only before rendering).
      this.world.step()
    } catch {
      // This also covers devices where WASM loads but a required instruction/runtime is absent.
      this.dropWorld()
    }
  }

  /** Cleanly detach and free the Rapier WASM world when falling back to analytic physics. */
  private dropWorld(): void {
    const world = this.world
    const controller = this.controller
    this.world = undefined
    this.controller = undefined
    this.characterBody = undefined
    this.characterCollider = undefined
    for (let i = 0; i < this.bricks.length; i++) {
      this.bricks[i].body = undefined
      this.bricks[i].collider = undefined
    }
    for (let i = 0; i < this.debris.length; i++) {
      this.debris[i].body = undefined
      this.debris[i].collider = undefined
    }
    if (!world) return
    try {
      if (controller) world.removeCharacterController(controller)
    } catch {
      // Ignore cleanup errors on a lost WASM context.
    }
    try {
      world.free()
    } catch {
      // Ignore cleanup errors on a lost WASM context.
    }
  }

  /** Move the capsule centre; the returned position uses that same convention. */
  moveCharacter(pos: T.Vector3, desiredDelta: T.Vector3, dt: number): {pos: T.Vector3; grounded: boolean} {
    if (this.disposed) return {pos: pos.clone(), grounded: false}
    const safeDt = clampDelta(dt)
    const delta = desiredDelta.clone()
    if (!Number.isFinite(delta.x + delta.y + delta.z)) delta.set(0, 0, 0)
    if (Math.abs(delta.y) > 1e-7) this.characterVerticalVelocity = 0
    else if (!this.characterGrounded) {
      this.characterVerticalVelocity = Math.max(-24, this.characterVerticalVelocity - GRAVITY * safeDt)
      delta.y += this.characterVerticalVelocity * safeDt
    } else delta.y -= .08 * safeDt

    if (this.world && this.controller && this.characterBody && this.characterCollider) {
      try {
        this.characterBody.setTranslation(pos, true)
        this.characterBody.setNextKinematicTranslation(pos)
        this.world.propagateModifiedBodyPositionsToColliders()
        this.controller.computeColliderMovement(this.characterCollider, delta)
        const movement = this.controller.computedMovement()
        const next = new T.Vector3(pos.x + movement.x, pos.y + movement.y, pos.z + movement.z)
        this.characterGrounded = this.controller.computedGrounded()
        if (this.characterGrounded) this.characterVerticalVelocity = 0
        this.characterBody.setTranslation(next, true)
        this.characterBody.setNextKinematicTranslation(next)
        return {pos: next, grounded: this.characterGrounded}
      } catch {
        // A lost WASM context should not take down the render loop.
        this.dropWorld()
      }
    }
    return this.moveCharacterAnalytic(pos, delta, safeDt)
  }

  private supportAt(x: number, z: number, maximumTop: number): number {
    let support = -Infinity
    for (const box of this.boxes) {
      if (Math.abs(x - box.cx) > box.hx + CHARACTER_RADIUS * .45) continue
      if (Math.abs(z - box.cz) > box.hz + CHARACTER_RADIUS * .45) continue
      const top = box.cy + box.hy
      if (top <= maximumTop + .025 && top > support) support = top
    }
    return support
  }

  private characterBlocked(x: number, y: number, z: number): boolean {
    const feet = y - CHARACTER_BOTTOM, head = y + CHARACTER_BOTTOM
    for (const box of this.boxes) {
      // Stair treads are resolved by supportAt/autostep, never as vertical side walls.
      if (box.kind === 'stairs') continue
      if (Math.abs(x - box.cx) >= box.hx + CHARACTER_RADIUS) continue
      if (Math.abs(z - box.cz) >= box.hz + CHARACTER_RADIUS) continue
      const bottom = box.cy - box.hy, top = box.cy + box.hy
      if (head <= bottom + .025 || feet >= top - .025) continue
      // Low boxes are steps, not walls. The following support pass lifts the capsule.
      if (top - feet <= .55 + .025) continue
      return true
    }
    return false
  }

  private moveCharacterAnalytic(pos: T.Vector3, delta: T.Vector3, dt: number): {pos: T.Vector3; grounded: boolean} {
    const next = pos.clone()
    const count = Math.max(1, Math.min(12, Math.ceil(delta.length() / .18)))
    const dx = delta.x / count, dy = delta.y / count, dz = delta.z / count
    let grounded = false
    for (let step = 0; step < count; step++) {
      const oldFeet = next.y - CHARACTER_BOTTOM
      if (!this.characterBlocked(next.x + dx, next.y, next.z)) next.x += dx
      if (!this.characterBlocked(next.x, next.y, next.z + dz)) next.z += dz

      const stepTop = this.supportAt(next.x, next.z, oldFeet + .55)
      if (stepTop > oldFeet + .015 && stepTop <= oldFeet + .55) next.y = stepTop + CHARACTER_BOTTOM

      const candidateY = next.y + dy
      if (dy > 0 && this.characterBlocked(next.x, candidateY, next.z)) {
        this.characterVerticalVelocity = 0
      } else next.y = candidateY

      const feet = next.y - CHARACTER_BOTTOM
      const support = this.supportAt(next.x, next.z, Math.max(oldFeet + .55, feet + .4))
      grounded = support > -Infinity && feet <= support + .06 && feet >= support - .42 && this.characterVerticalVelocity <= 0
      if (grounded) {
        next.y = support + CHARACTER_BOTTOM
        this.characterVerticalVelocity = 0
      } else if (support > -Infinity && feet < support) {
        // Resolve an accidental downward penetration even after a long frame.
        next.y = support + CHARACTER_BOTTOM
        grounded = true
        this.characterVerticalVelocity = 0
      }
    }
    this.characterGrounded = grounded
    // dt is deliberately only used for velocity integration, not to scale the supplied delta twice.
    void dt
    return {pos: next, grounded}
  }

  private acquire(debris: boolean): BrickRecord {
    const pool = debris ? this.debris : this.bricks
    const inactive = pool.find(item => !item.active)
    if (inactive) return inactive
    const limit = debris ? MAX_DEBRIS : MAX_DYNAMIC_BRICKS
    if (pool.length < limit) {
      const created = record(debris)
      pool.push(created)
      return created
    }
    // Prefer the oldest sleeping body; only a completely busy pool recycles live debris/bricks.
    let oldest = pool[0]
    for (const candidate of pool) {
      if (candidate.sleeping && !oldest.sleeping) oldest = candidate
      else if (candidate.sleeping === oldest.sleeping && candidate.born < oldest.born) oldest = candidate
    }
    this.recycle(oldest)
    return oldest
  }

  private activate(
    item: BrickRecord,
    position: T.Vector3,
    size: T.Vector3,
    kind: Block,
    element: Element,
    velocity: T.Vector3,
    angularVelocity: T.Vector3,
    mass: number
  ): void {
    item.active = true
    item.sleeping = false
    item.landed = false
    item.age = 0
    item.born = ++this.serial
    item.alpha = 1
    item.position.copy(position)
    item.size.copy(size)
    item.kind = kind
    item.element = element
    item.velocity.copy(velocity)
    item.angularVelocity.copy(angularVelocity)
    item.quaternion.setFromEuler(this.rotationEuler.set(angularVelocity.x * .025, angularVelocity.y * .025, angularVelocity.z * .025))

    if (!this.world) return
    let createdBody: RAPIER.RigidBody | undefined
    try {
      const volume = Math.max(.005, size.x * size.y * size.z)
      if (!item.body || !item.collider) {
        // Guard reuse when only one of body/collider survived: remove the orphan half first.
        if (item.collider) {
          this.world.removeCollider(item.collider, false)
          item.collider = undefined
        }
        if (item.body) {
          this.world.removeRigidBody(item.body)
          item.body = undefined
        }
        const body = this.world.createRigidBody(
          RAPIER.RigidBodyDesc.dynamic()
            .setTranslation(position.x, position.y, position.z)
            .setLinvel(velocity.x, velocity.y, velocity.z)
            .setAngvel(angularVelocity)
            .setLinearDamping(.13)
            .setAngularDamping(.2)
            .setCcdEnabled(!item.debris)
            .setSoftCcdPrediction(.3)
        )
        createdBody = body
        const collider = this.world.createCollider(
          RAPIER.ColliderDesc.cuboid(size.x * .5, size.y * .5, size.z * .5)
            .setDensity(Math.max(.05, mass / volume))
            .setFriction(.72)
            .setRestitution(item.debris ? .34 : .24),
          body
        )
        item.body = body
        item.collider = collider
        createdBody = undefined
      } else {
        item.body.setTranslation(position, true)
        item.body.setRotation(item.quaternion, true)
        item.body.setLinvel(velocity, true)
        item.body.setAngvel(angularVelocity, true)
        item.body.setLinearDamping(.13)
        item.body.setAngularDamping(.2)
        item.collider.setHalfExtents({x: size.x * .5, y: size.y * .5, z: size.z * .5})
        item.collider.setDensity(Math.max(.05, mass / volume))
        item.collider.setFriction(.72)
        item.collider.setRestitution(item.debris ? .34 : .24)
      }
      item.body.setRotation(item.quaternion, true)
      const direction = Math.sign(velocity.z)
      item.body.applyTorqueImpulse({x: direction * mass * .17, y: angularVelocity.y * .03, z: angularVelocity.z * .04}, true)
    } catch {
      // Remove orphan rigid body if collider creation (or subsequent setup) threw.
      if (createdBody && this.world) {
        try {this.world.removeRigidBody(createdBody)} catch {/* ignore */}
      }
      item.body = undefined
      item.collider = undefined
    }
  }

  spawnCollapseCluster(cluster: CollapseCluster, cols: number): void {
    if (this.disposed || !cluster.bricks.length) return
    let seed = ((cluster.lane + 1) * 0x9e3779b1 ^ cluster.bricks.length * 0x85ebca6b) >>> 0
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0
      let value = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      value ^= value + Math.imul(value ^ (value >>> 7), 61 | value)
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296
    }

    for (const brick of cluster.bricks) {
      const transform = brickWorldTransform(cluster.lane, brick.col, brick.row, cols, brick.element)
      const outward = cluster.direction === 'outward' ? -1 : cluster.direction === 'inward' ? 1 : 0
      const blast = cluster.triggersCharge ? 1.45 : 1
      const velocity = new T.Vector3(
        (random() - .5) * 1.7,
        (.7 + random() * 1.4) * blast,
        outward === 0 ? (random() - .5) * .65 : outward * (2.15 + random() * 1.85) * blast
      )
      const angular = new T.Vector3(
        outward === 0 ? (random() - .5) * 2 : outward * (1.25 + random() * 1.35),
        (random() - .5) * 2.4,
        (random() - .5) * 1.8
      )
      transform.center.x += (random() - .5) * .06
      const main = this.acquire(false)
      this.activate(main, transform.center, transform.size, brick.kind, brick.element, velocity, angular, Math.max(.4, brick.mass))

      const fragments = 2 + (random() > .48 ? 1 : 0)
      for (let fragment = 0; fragment < fragments; fragment++) {
        const size = new T.Vector3(
          Math.max(.1, transform.size.x * (.14 + random() * .12)),
          .1 + random() * .17,
          .12 + random() * .21
        )
        const position = transform.center.clone().add(new T.Vector3(
          (random() - .5) * transform.size.x * .7,
          (random() - .25) * transform.size.y * .7,
          (random() - .5) * transform.size.z
        ))
        const chipVelocity = velocity.clone().multiplyScalar(.85 + random() * .45)
        chipVelocity.x += (random() - .5) * 2.3
        chipVelocity.y += .4 + random() * 1.5
        const chipAngular = new T.Vector3((random() - .5) * 10, (random() - .5) * 10, (random() - .5) * 10)
        this.activate(this.acquire(true), position, size, brick.kind, 'plain', chipVelocity, chipAngular, .12 + random() * .25)
      }
    }
  }

  private recycle(item: BrickRecord): void {
    item.active = false
    item.landed = false
    item.alpha = 0
    item.sleeping = true
    item.velocity.set(0, 0, 0)
    item.angularVelocity.set(0, 0, 0)
    try {
      item.body?.sleep()
    } catch {
      item.body = undefined
      item.collider = undefined
    }
  }

  private updateLifecycle(item: BrickRecord, dt: number): void {
    item.age += dt
    if (!item.debris && !item.landed && item.age > .08 && item.position.y < .62 && item.velocity.y < -.8) {
      item.landed = true
      this.groundImpacts.push(new T.Vector3(item.position.x, .22, item.position.z))
    }
    item.alpha = item.age <= 4.2 ? 1 : Math.max(0, 1 - (item.age - 4.2) / .8)
    if (item.age > 4.2) {
      if (item.body) {
        item.body.setLinearDamping(1.35)
        item.body.setAngularDamping(1.85)
      } else {
        item.velocity.multiplyScalar(Math.exp(-3.6 * dt))
        item.angularVelocity.multiplyScalar(Math.exp(-3.8 * dt))
      }
      if (item.age > 4.65) {
        item.sleeping = true
        item.body?.sleep()
      }
    }
    if (item.age >= 5 || item.position.y < -9) this.recycle(item)
  }

  consumeGroundImpacts(): T.Vector3[] {
    if (!this.groundImpacts.length) return []
    return this.groundImpacts.splice(0, this.groundImpacts.length)
  }

  private stepAnalytic(item: BrickRecord, dt: number): void {
    if (item.sleeping) return
    item.velocity.y -= GRAVITY * dt
    const previousBottom = item.position.y - item.size.y * .5
    item.position.addScaledVector(item.velocity, dt)
    this.rotationDelta.setFromEuler(this.rotationEuler.set(
      item.angularVelocity.x * dt,
      item.angularVelocity.y * dt,
      item.angularVelocity.z * dt
    ))
    item.quaternion.multiply(this.rotationDelta).normalize()

    const bottom = item.position.y - item.size.y * .5
    if (item.velocity.y > 0) return
    let landing = -Infinity
    for (const box of this.boxes) {
      const top = box.cy + box.hy
      if (Math.abs(item.position.x - box.cx) > box.hx + item.size.x * .25) continue
      if (Math.abs(item.position.z - box.cz) > box.hz + item.size.z * .25) continue
      if (previousBottom >= top - .16 && bottom <= top && top > landing) landing = top
    }
    if (landing === -Infinity) return
    item.position.y = landing + item.size.y * .5
    if (Math.abs(item.velocity.y) > .75) item.velocity.y = -item.velocity.y * (item.debris ? .34 : .24)
    else item.velocity.y = 0
    item.velocity.x *= .78
    item.velocity.z *= .78
    item.angularVelocity.multiplyScalar(.74)
    if (item.velocity.lengthSq() < .015 && item.angularVelocity.lengthSq() < .02) item.sleeping = true
  }

  private stepPool(pool: BrickRecord[]): void {
    for (let i = 0; i < pool.length; i++) {
      const item = pool[i]
      if (!item.active) continue
      if (item.body) {
        try {
          const position = item.body.translation()
          const rotation = item.body.rotation()
          const velocity = item.body.linvel()
          item.position.set(position.x, position.y, position.z)
          item.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w)
          item.velocity.set(velocity.x, velocity.y, velocity.z)
          item.sleeping = item.body.isSleeping()
        } catch {
          item.body = undefined
          item.collider = undefined
        }
      } else this.stepAnalytic(item, FIXED_STEP)
      this.updateLifecycle(item, FIXED_STEP)
    }
  }

  step(dt: number): void {
    if (this.disposed) return
    this.accumulator += clampDelta(dt)
    let iterations = 0
    while (this.accumulator + 1e-9 >= FIXED_STEP && iterations < 6) {
      if (this.world) {
        try {
          this.world.timestep = FIXED_STEP
          this.world.step()
        } catch {
          this.dropWorld()
        }
      }
      this.stepPool(this.bricks)
      this.stepPool(this.debris)
      this.accumulator -= FIXED_STEP
      iterations++
    }
  }

  private collectActive(pool: BrickRecord[], out: ActiveBrick[]): void {
    for (let i = 0; i < pool.length; i++) {
      const item = pool[i]
      if (!item.active || item.alpha <= 0) continue
      out.push({
        position: item.position,
        quaternion: item.quaternion,
        size: item.size,
        kind: item.kind,
        element: item.element,
        alpha: item.alpha
      })
    }
  }

  getActiveBricks(): ActiveBrick[] {
    const active: ActiveBrick[] = []
    this.collectActive(this.bricks, active)
    this.collectActive(this.debris, active)
    return active
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (let i = 0; i < this.bricks.length; i++) this.recycle(this.bricks[i])
    for (let i = 0; i < this.debris.length; i++) this.recycle(this.debris[i])
    this.dropWorld()
    this.bricks.length = 0
    this.debris.length = 0
  }
}
