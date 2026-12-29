import * as T from 'three'
import {PointerLockControls} from 'three/addons/controls/PointerLockControls.js'
import type {Road} from '../../core/types'
import type {RapierWorld} from '../physics/rapierWorld'
import {CHARACTER_HALF_HEIGHT, CHARACTER_RADIUS} from '../physics/rapierWorld'
import {brickH, floor, laneX, wallZ} from './fortress3d'

const CHARACTER_BOTTOM = CHARACTER_RADIUS + CHARACTER_HALF_HEIGHT
const EYE_HEIGHT = 1.65 - CHARACTER_BOTTOM
const WALL_TOP_Y = floor + 4 * brickH
const PEEK_PITCH_BIAS = -.40
const WALK_SPEED = 3.65
const RUN_SPEED = 5.1
const TURN_SPEED = 1.85
const PITCH_SPEED = 1.2
const MAX_PITCH = Math.PI * .485
const FORWARD = new T.Vector3(0, 0, -1)
const WALL_DEPTH = 1.03

/** Pointer-lock FPS movement with safe unlocked drag/arrow-key fallback and over-wall peek. */
export class FpsController {
  readonly camera: T.PerspectiveCamera
  readonly domElement: HTMLElement
  readonly controls: PointerLockControls
  enabled = true
  tacticalMode = false
  introOverview = false
  slowMoEnergy = 1
  slowMoActive = false
  trauma = 0
  grounded = true
  speed = 0
  lockUnsupported = false
  hasInteractedUnlocked = false

  private readonly position = new T.Vector3(0, floor + CHARACTER_BOTTOM, wallZ + 2.75)
  private readonly keys = new Set<string>()
  private readonly euler = new T.Euler(0, 0, 0, 'YXZ')
  private readonly desired = new T.Vector3()
  private readonly eye = new T.Vector3()
  private readonly forward = new T.Vector3()
  private locked = false
  private dragging = false
  private dragPointer = -1
  private dragButton = -1
  private dragMoved = false
  private dragStartX = 0
  private dragStartY = 0
  private lastX = 0
  private lastY = 0
  private tabDownAt = 0
  private tabOpenedThisPress = false
  private peek = 0
  private elapsed = 0
  private reducedMotion = false
  private disposed = false
  private lastMoveEvent?: Event

  constructor(camera: T.PerspectiveCamera, domElement: HTMLElement) {
    this.camera = camera
    this.domElement = domElement
    this.controls = new PointerLockControls(camera, domElement)
    if (typeof matchMedia === 'function') this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
    this.setYawPitch(0, 0)
    this.updateCamera(0)

    domElement.addEventListener('click', this.onClick)
    domElement.addEventListener('contextmenu', this.onContextMenu)
    domElement.addEventListener('pointerdown', this.onPointerDown)
    domElement.addEventListener('pointermove', this.onPointerMove)
    domElement.addEventListener('pointerup', this.onPointerUp)
    domElement.addEventListener('pointercancel', this.onPointerUp)
    this.controls.addEventListener('lock', this.onLock)
    this.controls.addEventListener('unlock', this.onUnlock)
    this.controls.addEventListener('change', this.onControlsChange)
    if (typeof window !== 'undefined') {
      window.addEventListener('pointermove', this.onPointerMove)
      window.addEventListener('pointerup', this.onPointerUp)
      window.addEventListener('pointercancel', this.onPointerUp)
      window.addEventListener('keydown', this.onKeyDown)
      window.addEventListener('keyup', this.onKeyUp)
      window.addEventListener('blur', this.onBlur)
    }
  }

  get isLocked(): boolean {return this.locked || this.controls.isLocked}
  /** True when the most recent pointer interaction was a camera drag (>= 6 px). */
  get didDrag(): boolean {return this.dragMoved}
  /** Current horizontal locomotion speed in m/s (0 when idle); feeds view-model bob. */
  get moveSpeed(): number {return this.speed}
  get isSlowMoActive(): boolean {return this.slowMoActive}
  get tactical(): boolean {return this.tacticalMode}
  get isPeeking(): boolean {return this.peek > .25}
  get yaw(): number {return this.euler.y}
  get position3D(): T.Vector3 {return this.position.clone()}

  lock(): void {
    if (this.disposed || this.lockUnsupported) return
    try {
      const req = (this.domElement as HTMLElement & {requestPointerLock?: () => Promise<void> | void}).requestPointerLock
      if (typeof req !== 'function') {
        this.lockUnsupported = true
        return
      }
      const res = req.call(this.domElement)
      if (res && typeof (res as Promise<void>).catch === 'function') {
        (res as Promise<void>).catch((err: unknown) => {
          this.locked = false
          const name = err && typeof err === 'object' && 'name' in err ? String((err as {name: unknown}).name) : ''
          if (name === 'NotSupportedError') this.lockUnsupported = true
        })
      }
    } catch (err: unknown) {
      this.locked = false
      const name = err && typeof err === 'object' && 'name' in err ? String((err as {name: unknown}).name) : ''
      if (name === 'NotSupportedError') this.lockUnsupported = true
    }
  }

  unlock(): void {
    try {
      if (typeof document !== 'undefined' && document.pointerLockElement) document.exitPointerLock?.()
    } catch {
      /* ignore */
    }
    this.locked = false
  }

  setTacticalMode(active: boolean): void {this.tacticalMode = active}
  setIntroOverview(active: boolean): void {this.introOverview = active}

  setYawPitch(yaw: number, pitch: number): void {
    this.euler.set(T.MathUtils.clamp(pitch, -MAX_PITCH, MAX_PITCH), yaw, 0, 'YXZ')
    this.camera.quaternion.setFromEuler(this.euler)
    this.camera.updateMatrixWorld()
  }

  lookAtLane(lane: Road): void {
    const origin = this.position.clone().add(new T.Vector3(0, EYE_HEIGHT, 0))
    const dx = laneX[lane] - origin.x
    const dz = wallZ - .6 - origin.z
    const dy = floor + 1.5 * brickH - origin.y
    this.setYawPitch(Math.atan2(-dx, -dz), Math.atan2(dy, Math.hypot(dx, dz)))
  }

  addTrauma(amount: number): void {
    if (this.reducedMotion) return
    this.trauma = T.MathUtils.clamp(this.trauma + Math.max(0, amount), 0, 1)
  }

  getEyePosition(): T.Vector3 {return this.camera.position.clone()}
  getForwardDirection(): T.Vector3 {
    this.camera.getWorldDirection(this.forward)
    return this.forward.clone()
  }

  update(dt: number, rapierWorld: RapierWorld): void {
    if (this.disposed) return
    const delta = Math.max(0, Math.min(.1, Number.isFinite(dt) ? dt : 0))
    this.elapsed += delta
    // PointerLockControls rotates the camera directly; adopt its look so updateCamera keeps it.
    if (this.enabled && this.isLocked) {
      this.euler.setFromQuaternion(this.camera.quaternion, 'YXZ')
      this.euler.x = T.MathUtils.clamp(this.euler.x, -MAX_PITCH, MAX_PITCH)
      this.euler.z = 0
    } else if (this.enabled && !this.isLocked) {
      // Smooth keyboard turning fallback (works seamlessly when pointer lock is unavailable).
      const turnInput = Number(this.keys.has('ArrowLeft')) - Number(this.keys.has('ArrowRight'))
      const pitchInput = Number(this.keys.has('ArrowUp')) - Number(this.keys.has('ArrowDown'))
      if (turnInput || pitchInput) {
        this.hasInteractedUnlocked = true
        this.euler.y += turnInput * TURN_SPEED * delta
        this.euler.x = T.MathUtils.clamp(this.euler.x + pitchInput * PITCH_SPEED * delta, -MAX_PITCH, MAX_PITCH)
        this.euler.z = 0
      }
    }
    const forwardInput = Number(this.keys.has('KeyW')) - Number(this.keys.has('KeyS'))
    const sideInput = Number(this.keys.has('KeyD')) - Number(this.keys.has('KeyA'))
    this.forward.copy(FORWARD).applyAxisAngle(T.Object3D.DEFAULT_UP, this.euler.y)
    const right = new T.Vector3(-this.forward.z, 0, this.forward.x)
    this.desired.copy(this.forward).multiplyScalar(forwardInput).addScaledVector(right, sideInput)
    if (this.desired.lengthSq() > 1) this.desired.normalize()
    const moving = this.desired.lengthSq() > 0 && !this.introOverview
    const velocity = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? RUN_SPEED : WALK_SPEED
    this.speed = moving ? velocity : 0
    this.desired.multiplyScalar(moving ? velocity * delta : 0)
    const moved = rapierWorld.moveCharacter(this.position, this.desired, delta)
    this.position.copy(moved.pos)
    this.grounded = moved.grounded

    const peekTarget = this.keys.has('KeyC') && !this.introOverview ? 1 : 0
    this.peek += (peekTarget - this.peek) * (1 - Math.exp(-12 * delta))
    if (this.introOverview) this.slowMoActive = false
    if (this.slowMoActive) {
      this.slowMoEnergy = Math.max(0, this.slowMoEnergy - delta / 3.5)
      if (this.slowMoEnergy === 0) this.slowMoActive = false
    } else this.slowMoEnergy = Math.min(1, this.slowMoEnergy + delta / 8)
    this.trauma = Math.max(0, this.trauma - delta * 1.45)
    this.updateCamera(delta)
  }

  private updateCamera(_dt: number): void {
    const bob = this.reducedMotion ? 0 : Math.sin(this.elapsed * 10) * Math.min(1, this.speed / WALK_SPEED) * .014
    const baseY = this.position.y + EYE_HEIGHT
    const peekY = Math.max(baseY + 1.2, WALL_TOP_Y + .72)
    const eyeY = T.MathUtils.lerp(baseY, peekY, this.peek) + bob
    // Holding C rises above the 4-row battlement and leans out past the outer parapet edge.
    const nearWall = this.position.z <= wallZ + 2.8
    const targetZ = nearWall
      ? Math.min(this.position.z - .85, wallZ - WALL_DEPTH * .5 - .35)
      : this.position.z - Math.cos(this.euler.y) * .85
    const targetX = this.position.x - Math.sin(this.euler.y) * (nearWall ? .35 : .85)
    this.eye.set(
      T.MathUtils.lerp(this.position.x, targetX, this.peek),
      eyeY,
      T.MathUtils.lerp(this.position.z, targetZ, this.peek)
    )
    this.camera.position.copy(this.eye)
    const viewEuler = this.euler.clone()
    viewEuler.x = T.MathUtils.clamp(viewEuler.x + this.peek * PEEK_PITCH_BIAS, -MAX_PITCH, MAX_PITCH)
    const shake = this.reducedMotion ? 0 : this.trauma * this.trauma
    if (shake > 0) {
      this.camera.position.x += Math.sin(this.elapsed * 73.1) * shake * .065
      this.camera.position.y += Math.sin(this.elapsed * 91.7 + 1.2) * shake * .055
      this.camera.position.z += Math.sin(this.elapsed * 67.3 + 2.7) * shake * .045
      this.camera.quaternion.setFromEuler(viewEuler)
      this.camera.rotateZ(Math.sin(this.elapsed * 83.9) * shake * .025)
    } else this.camera.quaternion.setFromEuler(viewEuler)
    this.camera.updateMatrixWorld()
  }

  private onClick = (event: MouseEvent): void => {
    if (event.button === 0 && !this.isLocked && !this.dragMoved) this.lock()
  }
  private onContextMenu = (event: Event): void => event.preventDefault()
  private onLock = (): void => {this.locked = true; this.dragging = false; this.dragMoved = false}
  private onUnlock = (): void => {this.locked = false; this.dragging = false}
  private onControlsChange = (): void => {
    if (this.isLocked) this.euler.setFromQuaternion(this.camera.quaternion, 'YXZ')
  }
  private onPointerDown = (event: PointerEvent): void => {
    if (!this.enabled || this.isLocked || (event.button !== 0 && event.button !== 2 && event.pointerType !== 'touch')) return
    this.dragging = true
    this.dragMoved = false
    this.dragPointer = event.pointerId ?? 0
    this.dragButton = event.button
    this.dragStartX = this.lastX = event.clientX
    this.dragStartY = this.lastY = event.clientY
    try {this.domElement.setPointerCapture(this.dragPointer)} catch { /* optional in synthetic events */ }
  }
  private onPointerMove = (event: PointerEvent): void => {
    if (event === this.lastMoveEvent) return
    this.lastMoveEvent = event
    if (!this.enabled || !this.dragging || (event.pointerId ?? 0) !== this.dragPointer || this.isLocked) return
    const threshold = this.dragButton === 2 ? 6 : 8
    if (!this.dragMoved && Math.hypot(event.clientX - this.dragStartX, event.clientY - this.dragStartY) < threshold) return
    this.dragMoved = true
    this.hasInteractedUnlocked = true
    const sensitivity = .0056
    this.setYawPitch(this.euler.y - (event.clientX - this.lastX) * sensitivity,
      this.euler.x - (event.clientY - this.lastY) * sensitivity)
    this.lastX = event.clientX; this.lastY = event.clientY
  }
  private onPointerUp = (event: PointerEvent): void => {
    if ((event.pointerId ?? 0) === this.dragPointer) {this.dragging = false; this.dragPointer = -1; this.dragButton = -1}
  }
  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.enabled) return
    if (typeof document !== 'undefined' && document.querySelector('dialog[open]')) return
    const code = event.code || event.key
    this.keys.add(code)
    if (code === 'KeyQ' && !event.repeat && !this.introOverview) {
      if (this.slowMoActive) this.slowMoActive = false
      else if (this.slowMoEnergy > .08) this.slowMoActive = true
    }
    if (code === 'Tab' && !event.repeat) {
      this.tabDownAt = performance.now()
      if (!this.tacticalMode) {
        this.tacticalMode = true
        this.tabOpenedThisPress = true
      } else {
        this.tabOpenedThisPress = false
      }
    }
    if (code === 'Tab' || code.startsWith('Arrow') || code === 'Space') event.preventDefault()
  }
  private onKeyUp = (event: KeyboardEvent): void => {
    const code = event.code || event.key
    this.keys.delete(code)
    if (code === 'Tab') {
      const heldMs = performance.now() - this.tabDownAt
      if (heldMs >= 220 || !this.tabOpenedThisPress) {
        this.tacticalMode = false
      }
      this.tabOpenedThisPress = false
      event.preventDefault()
    }
  }
  private onBlur = (): void => {
    this.keys.clear(); this.dragging = false; this.dragMoved = false; this.tacticalMode = false; this.slowMoActive = false
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.unlock()
    this.controls.removeEventListener('change', this.onControlsChange)
    this.controls.removeEventListener('lock', this.onLock)
    this.controls.removeEventListener('unlock', this.onUnlock)
    this.controls.disconnect()
    this.domElement.removeEventListener('click', this.onClick)
    this.domElement.removeEventListener('contextmenu', this.onContextMenu)
    this.domElement.removeEventListener('pointerdown', this.onPointerDown)
    this.domElement.removeEventListener('pointermove', this.onPointerMove)
    this.domElement.removeEventListener('pointerup', this.onPointerUp)
    this.domElement.removeEventListener('pointercancel', this.onPointerUp)
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointermove', this.onPointerMove)
      window.removeEventListener('pointerup', this.onPointerUp)
      window.removeEventListener('pointercancel', this.onPointerUp)
      window.removeEventListener('keydown', this.onKeyDown)
      window.removeEventListener('keyup', this.onKeyUp)
      window.removeEventListener('blur', this.onBlur)
    }
    this.keys.clear()
  }
}

export default FpsController
