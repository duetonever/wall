import * as T from 'three'
import {acceleratedRaycast, MeshBVH} from 'three-mesh-bvh'
import type {Road} from '../../core/types'
import type {Battle, Enemy} from '../battle'
import type {BrickCoord, CollapsePreview} from '../contracts'
import {brickWorldTransform, laneX, wallZ} from './fortress3d'
import {enemyWorldPosition} from './enemyRanks3d'

export interface PickResult {
  hitType: 'brick' | 'enemy' | 'none'
  brick?: BrickCoord
  preview?: CollapsePreview
  enemy?: Enemy
  aimLane: Road
  aimDepth: number
  worldPoint: T.Vector3
  distance: number
  withinReach: boolean
}

// Install once; MeshBVH construction is cached by three-mesh-bvh on the geometry itself.
T.Mesh.prototype.raycast = acceleratedRaycast

const clamp01 = (n: number) => Math.max(0, Math.min(1, n))
const CENTER = new T.Vector2(0, 0)
const GROUND = new T.Plane(new T.Vector3(0, 1, 0), 0)

function prepare(mesh: T.Mesh): void {
  const geometry = mesh.geometry as T.BufferGeometry & {boundsTree?: MeshBVH}
  if (!geometry.boundsTree) geometry.boundsTree = new MeshBVH(geometry)
}

/** Centre-screen brick and enemy picking, with static BVH occlusion. */
export class BrickPicker {
  private readonly raycaster = new T.Raycaster()
  private readonly box = new T.Box3()
  private readonly point = new T.Vector3()
  private readonly groundPoint = new T.Vector3()

  pick(camera: T.Camera, battle: Battle, staticOccluders: T.Mesh[], maxReach = 7.2): PickResult {
    camera.updateMatrixWorld()
    this.raycaster.setFromCamera(CENTER, camera)
    this.raycaster.near = 0
    this.raycaster.far = Infinity
    const ray = this.raycaster.ray
    let occluderDist = Infinity
    let worldPoint: T.Vector3 | undefined

    for (const mesh of staticOccluders) {
      if (!mesh.visible) continue
      prepare(mesh)
      mesh.updateWorldMatrix(true, false)
      const hits = this.raycaster.intersectObject(mesh, false)
      if (hits.length && hits[0].distance < occluderDist) {
        occluderDist = hits[0].distance
        worldPoint = hits[0].point.clone()
      }
    }

    let brick: BrickCoord | undefined
    let brickDistance = Infinity
    for (const section of battle.structure) {
      for (let col = 0; col < section.cols; col++) for (let row = 0; row < section.rows; row++) {
        const cell = section.cells[col]?.[row]
        if (!cell) continue
        const transform = brickWorldTransform(section.lane, col, row, section.cols, cell.element)
        this.box.setFromCenterAndSize(transform.center, transform.size)
        const hit = ray.intersectBox(this.box, this.point)
        if (!hit) continue
        const distance = ray.origin.distanceTo(hit)
        if (distance < brickDistance && distance < occluderDist - 1e-5) {
          brickDistance = distance
          brick = {lane: section.lane, col, row}
          worldPoint = hit.clone()
        }
      }
    }

    let enemy: Enemy | undefined
    let enemyDistance = Infinity
    let enemyPoint: T.Vector3 | undefined
    for (const candidate of battle.enemies) {
      if (candidate.hp <= 0) continue
      const base = enemyWorldPosition(candidate)
      const heavy = candidate.kind === 'ram' || candidate.kind === 'king' || candidate.kind === 'mantlet'
      const height = heavy ? 2.05 : 1.7
      const center = base.setY(base.y + height * .5)
      const size = new T.Vector3(heavy ? 1.25 : .72, height, heavy ? 1.05 : .65)
      this.box.setFromCenterAndSize(center, size)
      const hit = ray.intersectBox(this.box, this.point)
      if (!hit) continue
      const distance = ray.origin.distanceTo(hit)
      if (distance < enemyDistance && distance < occluderDist - 1e-5) {
        enemyDistance = distance
        enemy = candidate
        enemyPoint = hit.clone()
      }
    }

    if (!worldPoint) {
      if (!ray.intersectPlane(GROUND, this.groundPoint)) this.groundPoint.copy(ray.at(30, new T.Vector3()))
      worldPoint = this.groundPoint.clone()
    }
    const useEnemy = !!enemy && (!brick || enemyDistance < brickDistance)
    const distance = useEnemy ? enemyDistance : brick ? brickDistance : occluderDist
    if (useEnemy) worldPoint = enemyPoint!
    let lane: Road = 0
    for (const candidate of [0, 1, 2] as const) {
      if (Math.abs(worldPoint.x - laneX[candidate]) < Math.abs(worldPoint.x - laneX[lane])) lane = candidate
    }
    const aimDepth = clamp01((wallZ - worldPoint.z) / 12)
    return {
      hitType: useEnemy ? 'enemy' : brick ? 'brick' : 'none',
      brick: useEnemy ? undefined : brick,
      preview: !useEnemy && brick ? battle.getPreview(brick) : undefined,
      enemy: useEnemy ? enemy : undefined,
      aimLane: lane,
      aimDepth,
      worldPoint,
      distance,
      withinReach: Number.isFinite(distance) && distance <= maxReach
    }
  }
}

export default BrickPicker
