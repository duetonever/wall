import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import type {Road} from '../../core/types'
import type {Element} from '../contracts'
import {
  brickW,
  wallDepth,
  wallZ,
  laneX as laneCenter
} from '../../render/models'
import {lookout} from '../../render/fortress'
import {
  createBrickMaterials,
  getDefaultMedievalPBR,
  type MedievalPBR,
  type MedievalTextureSet
} from './pbr'

/** FPS-local brick height (slightly lower than classic 0.97m so battlement sightlines clear enemy banners). */
export const brickH = .78
export {brickW, lookout, wallDepth, wallZ}
export const laneX: number[] = [-6.3, 0, 6.3]
export const floor = .17
export const OVERHANG_PROJECTION = .42

export type ColliderKind = 'ground' | 'rampart' | 'stairs' | 'tower' | 'wall' | 'parapet'
export interface ColliderBox {
  cx: number
  cy: number
  cz: number
  hx: number
  hy: number
  hz: number
  kind: ColliderKind
}

/** Exact render/physics box for one removable wall brick. */
export function brickWorldTransform(
  lane: Road,
  col: number,
  row: number,
  cols: number,
  element: Element
): {center: T.Vector3; size: T.Vector3} {
  const count = Math.max(1, cols)
  const width = brickW / count
  const projection = element === 'overhang' ? OVERHANG_PROJECTION : 0
  return {
    center: new T.Vector3(
      laneCenter(lane) + brickW * ((col + .5) / count - .5),
      floor + (row + .5) * brickH,
      // The courtyard face stays flush; only the enemy-facing side projects.
      wallZ - projection * .5
    ),
    size: new T.Vector3(width, brickH, wallDepth + projection)
  }
}

function solidFromTop(
  x: number,
  top: number,
  bottom: number,
  z: number,
  hx: number,
  hz: number,
  kind: ColliderKind
): ColliderBox {
  return {cx: x, cy: (top + bottom) * .5, cz: z, hx, hy: (top - bottom) * .5, hz, kind}
}

function createFortColliders(): ColliderBox[] {
  const boxes: ColliderBox[] = [
    {cx: 0, cy: -.3, cz: -3, hx: 17, hy: .3, hz: 17, kind: 'ground'},
    // Exact inner walking surface: x [-11.5,11.5], z [wallZ+.65,wallZ+4.4].
    solidFromTop(0, floor, -.23, wallZ + 2.525, 11.5, 1.875, 'rampart'),
    // Continuous rear guard: there is no invisible safety floor beyond it.
    {cx: 0, cy: floor + .43, cz: wallZ + 4.55, hx: 11.5, hy: .43, hz: .18, kind: 'parapet'},
    // Invisible front body-blocking barrier across the 3 brick lanes so the player cannot
    // walk through the wall or clip into bricks (kept out of staticOccluders so rays pass).
    // Stops at |x| = 9.6 so the side tower stairs at x = ±10.65 remain open.
    {cx: 0, cy: floor + 1.15, cz: wallZ + wallDepth * .5 + .26, hx: 9.6, hy: 1.15, hz: .14, kind: 'parapet'}
  ]

  const pierWidth = 1.65
  for (const x of [-9.45, -3.15, 3.15, 9.45]) {
    boxes.push({cx: x, cy: 1.9, cz: wallZ + .14, hx: pierWidth * .5, hy: 1.85, hz: 1.095, kind: 'wall'})
  }

  const steps = 10
  const stepDepth = .4
  const stairStart = wallZ + 3.6
  for (const side of [-1, 1]) {
    const x = side * 10.4
    const stairX = side * 10.65
    for (let step = 0; step < steps; step++) {
      const top = floor + (step + 1) * (lookout - floor) / steps
      boxes.push(solidFromTop(stairX, top, -.12, stairStart - (step + .5) * stepDepth, .95, stepDepth * .5, 'stairs'))
    }
    // The solid tower sits at the far end; the thin platform cantilevers over the stair landing.
    boxes.push(solidFromTop(x, lookout - .16, -.12, 4.35, 1.35, .55, 'tower'))
    boxes.push(solidFromTop(x, lookout, lookout - .42, 4.45, 1.35, 1.05, 'tower'))
    // Outer and enemy-facing rails leave the stair entrance completely open.
    boxes.push({cx: side * 11.65, cy: lookout + .42, cz: 4.45, hx: .14, hy: .42, hz: 1.05, kind: 'parapet'})
    boxes.push({cx: x, cy: lookout + .42, cz: 3.48, hx: 1.35, hy: .42, hz: .14, kind: 'parapet'})
  }
  return boxes
}

export const FORT_COLLIDERS: ColliderBox[] = createFortColliders()

const unitBox = new T.BoxGeometry(1, 1, 1)
const unitCylinder = new T.CylinderGeometry(.5, .5, 1, 10)
const up = new T.Vector3(0, 1, 0)

function box(
  parent: T.Object3D,
  material: T.Material,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  depth: number,
  shadow = true
): T.Mesh {
  const mesh = new T.Mesh(unitBox, material)
  mesh.position.set(x, y, z)
  mesh.scale.set(width, height, depth)
  mesh.castShadow = shadow
  mesh.receiveShadow = true
  parent.add(mesh)
  return mesh
}

function cylinder(
  parent: T.Object3D,
  material: T.Material,
  x: number,
  y: number,
  z: number,
  radius: number,
  height: number,
  shadow = true
): T.Mesh {
  const mesh = new T.Mesh(unitCylinder, material)
  mesh.position.set(x, y, z)
  mesh.scale.set(radius * 2, height, radius * 2)
  mesh.castShadow = shadow
  mesh.receiveShadow = true
  parent.add(mesh)
  return mesh
}

function beam(parent: T.Object3D, material: T.Material, from: T.Vector3, to: T.Vector3, radius: number): T.Mesh {
  const direction = to.clone().sub(from)
  const mesh = new T.Mesh(unitCylinder, material)
  mesh.position.copy(from).add(to).multiplyScalar(.5)
  mesh.quaternion.setFromUnitVectors(up, direction.clone().normalize())
  mesh.scale.set(radius * 2, direction.length(), radius * 2)
  mesh.castShadow = true
  mesh.receiveShadow = true
  parent.add(mesh)
  return mesh
}

function repeatedTexture(texture: T.Texture, x: number, y: number): T.Texture {
  const clone = texture.clone()
  clone.wrapS = clone.wrapT = T.RepeatWrapping
  clone.repeat.set(x, y)
  clone.needsUpdate = true
  return clone
}

function repeatedSet(set: MedievalTextureSet, x: number, y: number): MedievalTextureSet {
  return {
    map: repeatedTexture(set.map, x, y),
    normalMap: repeatedTexture(set.normalMap, x, y),
    roughnessMap: repeatedTexture(set.roughnessMap, x, y)
  }
}

function texturedMaterial(
  name: string,
  color: number,
  textures: MedievalTextureSet,
  roughness: number,
  metalness = 0
): T.MeshStandardMaterial {
  return new T.MeshStandardMaterial({
    name,
    color,
    map: textures.map,
    normalMap: textures.normalMap,
    normalScale: new T.Vector2(.48, .48),
    roughnessMap: textures.roughnessMap,
    roughness,
    metalness,
    envMapIntensity: metalness > .4 ? .9 : .58
  })
}

export interface MedievalFortressScene {
  root: T.Group
  staticOccluders: T.Mesh[]
  torches: T.PointLight[]
  flames: T.Mesh[]
  colliders: ColliderBox[]
  update(elapsed: number): void
}

function makeFlag(material: T.MeshStandardMaterial, x: number, y: number, z: number): T.Mesh {
  const geometry = new T.PlaneGeometry(1.15, 1.55, 6, 7)
  const uv = geometry.getAttribute('uv')
  const colors = new Float32Array(uv.count * 3)
  const red = new T.Color(0x652c27), gold = new T.Color(0xb99a58)
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i), v = uv.getY(i)
    const heraldry = Math.abs(u - .5) < .075 || Math.abs(v - .57) < .055
    const color = heraldry ? gold : red
    color.toArray(colors, i * 3)
  }
  geometry.setAttribute('color', new T.BufferAttribute(colors, 3))
  const flag = new T.Mesh(geometry, material)
  flag.position.set(x + .64, y, z)
  flag.castShadow = true
  flag.receiveShadow = true
  flag.userData.restPositions = (geometry.getAttribute('position').array as Float32Array).slice()
  return flag
}

function addForest(root: T.Group, wood: T.Material): void {
  const count = 34
  const crownMaterial = new T.MeshStandardMaterial({color: 0x202c29, roughness: .98, metalness: 0})
  const trunks = new T.InstancedMesh(unitCylinder, wood, count)
  const crowns = new T.InstancedMesh(new T.ConeGeometry(1, 2.8, 7), crownMaterial, count)
  const matrix = new T.Matrix4(), position = new T.Vector3(), scale = new T.Vector3()
  const rotation = new T.Quaternion()
  for (let i = 0; i < count; i++) {
    const random = (salt: number) => {
      const value = Math.sin(i * 91.733 + salt * 37.119) * 43758.5453
      return value - Math.floor(value)
    }
    const x = (random(1) - .5) * 34
    const z = -12.5 - random(2) * 6
    const height = 2.5 + random(3) * 2.5
    position.set(x, height * .25, z)
    scale.set(.25, height * .5, .25)
    matrix.compose(position, rotation, scale)
    trunks.setMatrixAt(i, matrix)
    position.y = height * .67
    scale.setScalar(.75 + random(4) * .6)
    scale.y = height / 2.8
    matrix.compose(position, rotation, scale)
    crowns.setMatrixAt(i, matrix)
  }
  trunks.instanceMatrix.needsUpdate = true
  crowns.instanceMatrix.needsUpdate = true
  trunks.castShadow = crowns.castShadow = false
  trunks.receiveShadow = crowns.receiveShadow = false
  root.add(trunks, crowns)
}

function addBarricades(root: T.Group, wood: T.Material, iron: T.Material): void {
  for (const lane of [-6.3, 0, 6.3]) for (const z of [-3.8, -7.15]) {
    const center = lane + (z < -5 ? .45 : -.35)
    beam(root, wood, new T.Vector3(center - 1.5, .63, z), new T.Vector3(center + 1.5, .63, z), .105)
    for (const offset of [-.95, 0, .95]) {
      beam(root, wood, new T.Vector3(center + offset - .48, .04, z - .48), new T.Vector3(center + offset + .48, 1.18, z + .48), .075)
      beam(root, wood, new T.Vector3(center + offset + .48, .04, z - .48), new T.Vector3(center + offset - .48, 1.18, z + .48), .075)
      const tip = new T.Mesh(new T.ConeGeometry(.09, .3, 7), iron)
      tip.position.set(center + offset, 1.26, z)
      tip.castShadow = true
      root.add(tip)
    }
  }
}

/** Build the complete FPS fortress and battlefield using only shared/procedural assets. */
export function buildMedievalFortressScene(
  pbr: MedievalPBR = getDefaultMedievalPBR()
): MedievalFortressScene {
  const root = new T.Group()
  root.name = 'medieval-fortress-and-battlefield'
  const staticOccluders: T.Mesh[] = []
  const torches: T.PointLight[] = []
  const flames: T.Mesh[] = []
  const flags: T.Mesh[] = []

  const stoneTextures = repeatedSet(pbr.stone, 2, 2)
  const floorTextures = repeatedSet(pbr.cobble, 7, 2)
  const mudTextures = repeatedSet(pbr.mud, 5, 6)
  const woodTextures = repeatedSet(pbr.wood, 2, 2)
  const stone = texturedMaterial('weathered-limestone', 0xa7a69d, stoneTextures, .88)
  const darkStone = texturedMaterial('basalt-and-damp-stone', 0x666963, stoneTextures, .93)
  const cobble = texturedMaterial('rampart-cobblestones', 0xb0aca0, floorTextures, .88)
  const mud = texturedMaterial('rutted-battlefield-mud', 0x8a7963, mudTextures, .94)
  const wood = texturedMaterial('aged-oak', 0x8a694c, woodTextures, .82)
  const iron = texturedMaterial('forged-iron', 0x777b7b, pbr.iron, .38, .78)
  const brickMaterials = createBrickMaterials(pbr)

  // Battlefield ground, three compressed muddy routes, and a shallow moat.
  staticOccluders.push(box(root, mud, 0, -.14, -4.5, 34, .2, 30, false))
  for (const x of laneX) {
    box(root, mud, x, -.015, -3.6, 4.85, .04, 15.4, false)
    box(root, wood, x, .045, 2.68, 4.55, .16, 2.05)
    for (const side of [-1, 1]) box(root, iron, x + side * 1.85, .135, 2.68, .09, .04, 2.03, false)
  }
  const waterNormal = repeatedTexture(pbr.mud.normalMap, 6, 1)
  const waterMaterial = new T.MeshStandardMaterial({
    name: 'dark-moat-water', color: 0x34464a, roughness: .2, metalness: .18,
    normalMap: waterNormal, normalScale: new T.Vector2(.16, .16),
    transparent: true, opacity: .86, depthWrite: true, envMapIntensity: 1.15
  })
  box(root, waterMaterial, 0, -.025, 2.68, 28, .055, 1.82, false)
  addBarricades(root, wood, iron)
  addForest(root, wood)

  // Walkable inner rampart and its continuous low rear parapet.
  staticOccluders.push(box(root, stone, 0, -.03, wallZ + 2.525, 23, .4, 3.75))
  box(root, cobble, 0, floor - .025, wallZ + 2.525, 23, .05, 3.75)
  staticOccluders.push(box(root, stone, 0, floor + .43, wallZ + 4.55, 23, .86, .36))
  box(root, darkStone, 0, floor + .88, wallZ + 4.55, 23.16, .08, .45)
  for (let i = 0; i < 29; i++) {
    box(root, darkStone, -11.05 + i * .79, floor + .16, wallZ + 4.35, .055, .23, .04, false)
  }

  // Four masonry piers with eye-level embrasure observation windows & forged iron bars.
  for (const x of [-9.45, -3.15, 3.15, 9.45]) {
    // Lower pedestal (y: 0..1.38)
    staticOccluders.push(box(root, stone, x, .69, wallZ + .14, 1.65, 1.38, 2.19))
    box(root, darkStone, x, .26, wallZ + .14, 1.78, .38, 2.34)
    box(root, brickMaterials.pier, x, .76, wallZ + .14, 1.71, .12, 2.25)
    // Eye-level embrasure window (y: 1.38..2.26, clear opening 0.86m wide)
    for (const side of [-1, 1]) {
      staticOccluders.push(box(root, stone, x + side * .6275, 1.82, wallZ + .14, .395, .88, 2.19))
      // Forged vertical framing straps on the jambs
      box(root, iron, x + side * .63, 1.9, wallZ + 1.255, .075, 2.2, .045)
    }
    // Sill & lintel trim + thinner vertical iron window bars (see-through!)
    box(root, darkStone, x, 1.37, wallZ + .14, .93, .07, 2.24, false)
    box(root, darkStone, x, 2.27, wallZ + .14, .93, .07, 2.24, false)
    for (const dx of [-.22, .22]) {
      box(root, iron, x + dx, 1.82, wallZ - .18, .034, .88, .048, false)
    }
    // Upper pier cap (y: 2.26..3.68) matching the 3.29m FPS brick wall height
    staticOccluders.push(box(root, stone, x, 2.97, wallZ + .14, 1.65, 1.42, 2.19))
    for (const y of [2.52, 3.22]) {
      box(root, brickMaterials.pier, x, y, wallZ + .14, 1.71, .12, 2.25)
    }
    box(root, darkStone, x, 3.74, wallZ + .14, 1.87, .23, 2.43)
  }

  // Ten broad solid steps on either side climb directly to each lookout.
  const steps = 10, stepDepth = .4, stairStart = wallZ + 3.6
  for (const side of [-1, 1]) {
    const x = side * 10.4
    const stairX = side * 10.65
    for (let step = 0; step < steps; step++) {
      const top = floor + (step + 1) * (lookout - floor) / steps
      const z = stairStart - (step + .5) * stepDepth
      box(root, stone, stairX, (top - .12) * .5, z, 1.9, top + .12, stepDepth)
      box(root, cobble, stairX, top + .009, z, 1.91, .018, stepDepth, false)
    }
    staticOccluders.push(box(root, darkStone, x, lookout * .5 - .08, 4.35, 2.7, lookout - .16, 1.1))
    staticOccluders.push(box(root, cobble, x, lookout - .21, 4.45, 2.7, .42, 2.1))
    box(root, stone, side * 11.65, lookout + .42, 4.45, .28, .84, 2.1)
    box(root, stone, x, lookout + .42, 3.48, 2.7, .84, .28)
    for (const dz of [-.85, -.28, .28, .85]) {
      box(root, darkStone, side * 11.65, lookout + .99, 4.45 + dz, .38, .3, .4)
    }
    for (const dx of [-1.12, -.37, .37, 1.12]) {
      box(root, darkStone, x + dx, lookout + .99, 3.48, .4, .3, .38)
    }
    // Narrow recessed arrow slits read as masonry detail, not flat decals.
    for (const dx of [-.52, .52]) {
      box(root, iron, x + dx, 2.65, 4.912, .13, .72, .025, false)
    }
  }

  // Medieval standards have vertex-coloured heraldry and gently animated cloth.
  const flagMaterial = new T.MeshStandardMaterial({
    name: 'weathered-heraldic-linen', vertexColors: true, roughness: .91,
    metalness: 0, side: T.DoubleSide
  })
  for (const [x, y, z] of [[-8.75, 6.7, 6.35], [8.75, 6.7, 6.35], [-7.9, 2.1, -6.2], [7.9, 2.1, -6.2]] as const) {
    cylinder(root, wood, x, y - 1.25, z, .047, 3.25)
    const spear = new T.Mesh(new T.ConeGeometry(.095, .32, 8), iron)
    spear.position.set(x, y + .55, z)
    root.add(spear)
    const flag = makeFlag(flagMaterial, x, y, z)
    flags.push(flag)
    root.add(flag)
  }

  // Oak brazier stands, forged bowls, emissive flame meshes, and inexpensive lights.
  const bowlGeometry = new T.CylinderGeometry(.29, .17, .2, 12, 1, true)
  const flameGeometry = new T.ConeGeometry(.14, .58, 9)
  const flameMaterial = new T.MeshStandardMaterial({
    name: 'living-brazier-flame', color: 0xffb04d, emissive: 0xff5b16,
    emissiveIntensity: 2.6, roughness: .7, transparent: true, opacity: .9,
    depthWrite: false
  })
  const braziers: Array<[number, number, number]> = [
    [-10.4, lookout, 5.22], [10.4, lookout, 5.22], [-6.3, floor, 9.35], [6.3, floor, 9.35]
  ]
  for (const [x, baseY, z] of braziers) {
    for (const angle of [0, Math.PI * 2 / 3, Math.PI * 4 / 3]) {
      beam(root, wood,
        new T.Vector3(x + Math.cos(angle) * .31, baseY + .02, z + Math.sin(angle) * .31),
        new T.Vector3(x + Math.cos(angle) * .16, baseY + .86, z + Math.sin(angle) * .16), .045)
    }
    const bowl = new T.Mesh(bowlGeometry, iron)
    bowl.position.set(x, baseY + .88, z)
    bowl.castShadow = true
    root.add(bowl)
    const flame = new T.Mesh(flameGeometry, flameMaterial)
    flame.position.set(x, baseY + 1.2, z)
    flame.castShadow = false
    root.add(flame)
    flames.push(flame)
    const light = new T.PointLight(0xff9a49, 17, 9, 2)
    light.position.set(x, baseY + 1.25, z)
    light.castShadow = false
    root.add(light)
    torches.push(light)
  }

  // Merge immutable meshes by material. Animated cloth/flames and instanced trees stay independent.
  root.updateMatrixWorld(true)
  const dynamicMeshes = new Set<T.Mesh>([...flags, ...flames])
  const batches = new Map<string, {material: T.Material; shadow: boolean; receive: boolean; geometries: T.BufferGeometry[]}>()
  const originals: T.Mesh[] = []
  for (const child of [...root.children]) {
    if (!(child instanceof T.Mesh) || child instanceof T.InstancedMesh || dynamicMeshes.has(child) || Array.isArray(child.material)) continue
    const key = `${child.material.uuid}/${child.castShadow}/${child.receiveShadow}`
    let batch = batches.get(key)
    if (!batch) {
      batch = {material: child.material, shadow: child.castShadow, receive: child.receiveShadow, geometries: []}
      batches.set(key, batch)
    }
    const geometry = child.geometry.clone()
    geometry.applyMatrix4(child.matrixWorld)
    batch.geometries.push(geometry)
    originals.push(child)
  }
  for (const original of originals) root.remove(original)
  const mergedOccluders: T.Mesh[] = []
  for (const batch of batches.values()) {
    const geometry = mergeGeometries(batch.geometries, false)
    for (const part of batch.geometries) part.dispose()
    if (!geometry) continue
    const mesh = new T.Mesh(geometry, batch.material)
    mesh.name = `fortress-static-${batch.material.name || batch.material.uuid}`
    mesh.castShadow = batch.shadow
    mesh.receiveShadow = batch.receive
    root.add(mesh)
    mergedOccluders.push(mesh)
  }
  staticOccluders.splice(0, staticOccluders.length, ...mergedOccluders)

  const update = (elapsed: number): void => {
    for (let i = 0; i < torches.length; i++) {
      const flicker = Math.sin(elapsed * 13.1 + i * 2.7) * .09 + Math.sin(elapsed * 23.7 + i) * .045
      torches[i].intensity = 17 * (1 + flicker)
      flames[i].scale.set(1 - flicker * .6, 1 + flicker, 1 - flicker * .6)
      flames[i].rotation.y = elapsed * .8 + i
    }
    for (let f = 0; f < flags.length; f++) {
      const flag = flags[f]
      const attribute = flag.geometry.getAttribute('position') as T.BufferAttribute
      const rest = flag.userData.restPositions as Float32Array
      for (let i = 0; i < attribute.count; i++) {
        const x = rest[i * 3], y = rest[i * 3 + 1]
        const freeEdge = x + .575
        attribute.setZ(i, Math.sin(elapsed * 2.3 + x * 4.7 + y * 1.4 + f) * .085 * freeEdge)
      }
      attribute.needsUpdate = true
      flag.geometry.computeVertexNormals()
    }
  }

  return {root, staticOccluders, torches, flames, colliders: FORT_COLLIDERS, update}
}
