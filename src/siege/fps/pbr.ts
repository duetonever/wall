import * as T from 'three'
import type {Block} from '../wall'
import type {Element} from '../contracts'

export const MEDIEVAL_TEXTURE_SIZE = 512
export type MedievalTextureKind = 'stone' | 'wood' | 'iron' | 'cobble' | 'mud'

export interface MedievalTextureSet {
  map: T.Texture
  normalMap: T.Texture
  roughnessMap: T.Texture
}

export type MedievalPBR = Record<MedievalTextureKind, MedievalTextureSet>
export type BrickMaterialKind = Block | Element
export type BrickMaterials = Record<BrickMaterialKind, T.MeshStandardMaterial>

const SIZE = MEDIEVAL_TEXTURE_SIZE
const PIXELS = SIZE * SIZE
const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const smooth = (t: number) => t * t * (3 - 2 * t)

/** Small deterministic noise helpers: textures are identical across reloads and tests. */
function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed, 1442695041)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}

function noise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x), iy = Math.floor(y)
  const fx = smooth(x - ix), fy = smooth(y - iy)
  const a = hash(ix, iy, seed), b = hash(ix + 1, iy, seed)
  const c = hash(ix, iy + 1, seed), d = hash(ix + 1, iy + 1, seed)
  return mix(mix(a, b, fx), mix(c, d, fx), fy)
}

function fbm(x: number, y: number, seed: number): number {
  let value = 0, amplitude = .55, frequency = 1, total = 0
  for (let octave = 0; octave < 4; octave++) {
    value += noise(x * frequency, y * frequency, seed + octave * 19) * amplitude
    total += amplitude
    frequency *= 2.03
    amplitude *= .48
  }
  return value / total
}

interface Surface {
  albedo: Uint8Array
  roughness: Uint8Array
  height: Float32Array
}

function surface(): Surface {
  return {
    albedo: new Uint8Array(PIXELS * 4),
    roughness: new Uint8Array(PIXELS * 4),
    height: new Float32Array(PIXELS)
  }
}

function put(surface: Surface, index: number, r: number, g: number, b: number, rough: number, height: number): void {
  const pixel = index * 4
  surface.albedo[pixel] = Math.round(clamp01(r) * 255)
  surface.albedo[pixel + 1] = Math.round(clamp01(g) * 255)
  surface.albedo[pixel + 2] = Math.round(clamp01(b) * 255)
  surface.albedo[pixel + 3] = 255
  const value = Math.round(clamp01(rough) * 255)
  surface.roughness[pixel] = value
  surface.roughness[pixel + 1] = value
  surface.roughness[pixel + 2] = value
  surface.roughness[pixel + 3] = 255
  surface.height[index] = height
}

function stoneSurface(): Surface {
  const out = surface()
  const courseH = 86, blockW = 164, mortar = 7
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const i = y * SIZE + x
    const row = Math.floor(y / courseH)
    const shifted = x + (row & 1 ? blockW * .5 : 0)
    const col = Math.floor(shifted / blockW)
    const lx = ((shifted % blockW) + blockW) % blockW
    const ly = y % courseH
    const edge = Math.min(lx, blockW - lx, ly, courseH - ly)
    const seed = row * 47 + col * 13
    const grain = fbm(x / 47, y / 47, 11)
    const pits = noise(x / 8, y / 8, 37)
    const tint = (hash(col, row, 4) - .5) * .12
    const isMortar = edge < mortar
    let r = isMortar ? .19 : .43 + tint + grain * .15
    let g = isMortar ? .205 : .445 + tint + grain * .14
    let b = isMortar ? .21 : .43 + tint + grain * .12
    let height = isMortar ? .12 + grain * .07 : .56 + grain * .26 - (pits > .79 ? .18 : 0)

    // Hairline fractures follow a slightly wandering path inside selected stones.
    const crackCenter = courseH * (.28 + hash(col, row, 8) * .45) + Math.sin(lx * .075 + seed) * 5
    const cracked = !isMortar && hash(col, row, 9) > .58 && Math.abs(ly - crackCenter) < .85 && lx > 19 && lx < blockW - 15
    if (cracked) {
      r *= .42; g *= .44; b *= .46
      height = .16
    }
    // Moss remains restrained and accumulates near damp mortar rather than coating every block.
    const moss = noise(x / 31, y / 31, 83)
    if (edge < 15 && moss > .57 && row > 1) {
      const amount = clamp01((moss - .57) * 2.8) * (1 - edge / 18)
      r = mix(r, .16, amount); g = mix(g, .235, amount); b = mix(b, .12, amount)
      height -= amount * .05
    }
    put(out, i, r, g, b, isMortar ? .96 : .76 + pits * .21, height)
  }
  return out
}

function woodSurface(): Surface {
  const out = surface()
  const plankW = 86
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const i = y * SIZE + x
    const plank = Math.floor(x / plankW), lx = x % plankW
    const edge = Math.min(lx, plankW - lx)
    const warp = noise(x / 52, y / 120, plank + 20) * 13
    const grain = Math.sin((x + warp + Math.sin(y * .022) * 3) * .42) * .5 + .5
    const pores = fbm(x / 14, y / 65, 71 + plank)
    const seam = edge < 3
    let r = seam ? .055 : .17 + pores * .105 + grain * .035
    let g = seam ? .042 : .095 + pores * .065 + grain * .025
    let b = seam ? .032 : .052 + pores * .035 + grain * .014
    let height = seam ? .08 : .38 + pores * .28 + grain * .08
    let rough = .69 + grain * .19

    // Two forged nail heads per board, with a small recessed dark rim.
    const nailY = y % 171
    const nailX = Math.min(Math.abs(lx - 16), Math.abs(lx - (plankW - 16)))
    const nailDistance = Math.hypot(nailX, Math.min(Math.abs(nailY - 27), Math.abs(nailY - 145)))
    if (nailDistance < 4.4) {
      const rim = nailDistance > 3.1
      r = rim ? .035 : .12; g = rim ? .032 : .125; b = rim ? .03 : .13
      height = rim ? .25 : .78
      rough = rim ? .86 : .43
    }
    put(out, i, r, g, b, rough, height)
  }
  return out
}

function ironSurface(): Surface {
  const out = surface()
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const i = y * SIZE + x
    const hammer = fbm(x / 18, y / 18, 109)
    const mottling = noise(x / 57, y / 57, 121)
    const scratchA = (x + y * 3 + Math.floor(noise(x / 80, y / 80, 4) * 17)) % 137
    const scratchB = (x * 4 - y + 4096) % 191
    const scratched = scratchA < 1 || (scratchB < 1 && hash(x, y, 6) > .4)
    const rust = mottling > .72 && hammer > .52
    let r = .115 + hammer * .12, g = .125 + hammer * .125, b = .13 + hammer * .13
    if (rust) { r = mix(r, .25, .45); g = mix(g, .135, .45); b = mix(b, .075, .45) }
    if (scratched) { r += .18; g += .18; b += .17 }
    put(out, i, r, g, b, scratched ? .56 : rust ? .94 : .73 + hammer * .25,
      scratched ? .3 : .34 + hammer * .38)
  }
  return out
}

function cobbleSurface(): Surface {
  const out = surface()
  const cellW = 74, cellH = 59
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const i = y * SIZE + x
    const row = Math.floor(y / cellH)
    const shifted = x + (row & 1 ? cellW * .5 : 0)
    const col = Math.floor(shifted / cellW)
    const lx = ((shifted % cellW) + cellW) % cellW
    const ly = y % cellH
    const nx = Math.abs(lx / cellW - .5) * 2
    const ny = Math.abs(ly / cellH - .5) * 2
    const rounded = Math.pow(Math.pow(nx, 5) + Math.pow(ny, 5), 1 / 5)
    const edge = rounded > .83
    const grain = fbm(x / 20, y / 20, 151)
    const tint = hash(col, row, 22) * .17
    let r = edge ? .18 : .31 + tint + grain * .13
    let g = edge ? .19 : .32 + tint + grain * .13
    let b = edge ? .175 : .30 + tint + grain * .12
    const moss = edge && noise(x / 34, y / 34, 77) > .57
    if (moss) { r *= .72; g *= .92; b *= .68 }
    put(out, i, r, g, b, edge ? .94 : .7 + grain * .23,
      edge ? .12 + grain * .06 : .35 + (1 - rounded) * .42 + grain * .12)
  }
  return out
}

function mudSurface(): Surface {
  const out = surface()
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const i = y * SIZE + x
    const coarse = fbm(x / 53, y / 53, 181)
    const fine = noise(x / 9, y / 9, 197)
    const rut1 = 147 + Math.sin(y * .018) * 14
    const rut2 = 363 + Math.sin(y * .018 + .7) * 14
    const rutDistance = Math.min(Math.abs(x - rut1), Math.abs(x - rut2))
    const rut = clamp01(1 - rutDistance / 22)
    const tread = rut > .2 && (y + Math.floor(x * .3)) % 31 < 4 ? .12 : 0
    const puddle = coarse < .37 && rut > .25
    let r = .17 + coarse * .15, g = .125 + coarse * .115, b = .085 + coarse * .075
    if (puddle) { r *= .56; g *= .63; b *= .72 }
    put(out, i, r, g, b, puddle ? .26 : .78 + fine * .2,
      .25 + coarse * .42 - rut * .23 - tread + (fine > .83 ? .1 : 0))
  }
  return out
}

/** Wrapped Sobel filtering avoids seams when a texture repeats over large masonry. */
function sobelNormalPixels(height: Float32Array): Uint8Array {
  const pixels = new Uint8Array(PIXELS * 4)
  const at = (x: number, y: number) => height[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)]
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const dx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)
      - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1)
    const dy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)
      - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1)
    let nx = -dx * 1.7, ny = -dy * 1.7, nz = 1
    const length = Math.hypot(nx, ny, nz) || 1
    nx /= length; ny /= length; nz /= length
    const offset = (y * SIZE + x) * 4
    pixels[offset] = Math.round((nx * .5 + .5) * 255)
    pixels[offset + 1] = Math.round((ny * .5 + .5) * 255)
    pixels[offset + 2] = Math.round((nz * .5 + .5) * 255)
    pixels[offset + 3] = 255
  }
  return pixels
}

function resolveAnisotropy(renderer?: T.WebGLRenderer): number {
  const max = renderer?.capabilities?.getMaxAnisotropy?.()
  if (typeof max === 'number' && Number.isFinite(max) && max >= 1) return Math.min(4, Math.floor(max))
  return 1
}

function makeTexture(pixels: Uint8Array, srgb: boolean, anisotropy: number): T.Texture {
  let texture: T.Texture
  // jsdom can expose a canvas element without implementing its 2D context.
  // In that case (and in Node/workers) DataTexture is a complete safe fallback.
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    try {
      const canvas = document.createElement('canvas')
      canvas.width = SIZE; canvas.height = SIZE
      const context = canvas.getContext('2d')
      if (context) {
        const image = context.createImageData(SIZE, SIZE)
        image.data.set(pixels)
        context.putImageData(image, 0, 0)
        texture = new T.CanvasTexture(canvas)
      } else texture = new T.DataTexture(pixels, SIZE, SIZE, T.RGBAFormat)
    } catch {
      texture = new T.DataTexture(pixels, SIZE, SIZE, T.RGBAFormat)
    }
  } else texture = new T.DataTexture(pixels, SIZE, SIZE, T.RGBAFormat)

  // Keep CanvasTexture and DataTexture orientation identical and aligned with sobelNormalPixels (-dy).
  texture.flipY = false
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  texture.minFilter = T.LinearMipmapLinearFilter
  texture.magFilter = T.LinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = Math.max(1, Math.min(4, Math.floor(anisotropy)))
  texture.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace
  texture.needsUpdate = true
  return texture
}

function bake(kind: MedievalTextureKind, anisotropy: number): MedievalTextureSet {
  const source = kind === 'stone' ? stoneSurface()
    : kind === 'wood' ? woodSurface()
      : kind === 'iron' ? ironSurface()
        : kind === 'cobble' ? cobbleSurface() : mudSurface()
  const normal = sobelNormalPixels(source.height)
  const set = {
    map: makeTexture(source.albedo, true, anisotropy),
    normalMap: makeTexture(normal, false, anisotropy),
    roughnessMap: makeTexture(source.roughness, false, anisotropy)
  }
  set.map.name = `medieval-${kind}-albedo-512`
  set.normalMap.name = `medieval-${kind}-sobel-normal-512`
  set.roughnessMap.name = `medieval-${kind}-roughness-512`
  return set
}

/** Generate the complete 512px medieval texture library. No DOM is required. */
export function createMedievalPBR(renderer?: T.WebGLRenderer): MedievalPBR {
  const anisotropy = resolveAnisotropy(renderer)
  return {
    stone: bake('stone', anisotropy),
    wood: bake('wood', anisotropy),
    iron: bake('iron', anisotropy),
    cobble: bake('cobble', anisotropy),
    mud: bake('mud', anisotropy)
  }
}

/** Descriptive alias for callers that prefer an explicit texture factory name. */
export const createMedievalTextures = createMedievalPBR

let defaultPBR: MedievalPBR | undefined
export function getDefaultMedievalPBR(renderer?: T.WebGLRenderer): MedievalPBR {
  if (!defaultPBR) defaultPBR = createMedievalPBR(renderer)
  else if (renderer) {
    const anisotropy = resolveAnisotropy(renderer)
    for (const set of Object.values(defaultPBR)) {
      set.map.anisotropy = anisotropy
      set.normalMap.anisotropy = anisotropy
      set.roughnessMap.anisotropy = anisotropy
    }
  }
  return defaultPBR
}

function fallbackEnvironment(): T.DataTexture {
  const width = 64, height = 32
  const pixels = new Uint8Array(width * height * 4)
  const zenith = [77, 88, 105], horizon = [191, 135, 78], ground = [38, 39, 38]
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const elevation = 1 - y / (height - 1) * 2
    const sky = clamp01(elevation)
    const warm = Math.exp(-Math.abs(elevation) * 7)
    const offset = (y * width + x) * 4
    for (let channel = 0; channel < 3; channel++) {
      const low = mix(ground[channel], horizon[channel], warm)
      pixels[offset + channel] = Math.round(mix(low, zenith[channel], smooth(sky)))
    }
    pixels[offset + 3] = 255
  }
  const texture = new T.DataTexture(pixels, width, height, T.RGBAFormat)
  texture.mapping = T.EquirectangularReflectionMapping
  texture.colorSpace = T.SRGBColorSpace
  texture.needsUpdate = true
  texture.name = 'medieval-dusk-environment-fallback'
  return texture
}

/** Prefilter a cold overcast zenith and amber low horizon for stone/metal reflections. */
export function createMedievalEnv(renderer: T.WebGLRenderer): T.Texture {
  let pmrem: T.PMREMGenerator | undefined
  let skyGeometry: T.SphereGeometry | undefined
  let skyMaterial: T.ShaderMaterial | undefined
  let target: T.WebGLRenderTarget | undefined
  try {
    const scene = new T.Scene()
    skyGeometry = new T.SphereGeometry(40, 32, 16)
    skyMaterial = new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: {
        zenith: {value: new T.Color(0x4c596d)},
        horizon: {value: new T.Color(0xc28a50)},
        nadir: {value: new T.Color(0x272a29)}
      },
      vertexShader: `varying vec3 vDirection;
        void main(){vDirection=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
      fragmentShader: `varying vec3 vDirection;
        uniform vec3 zenith; uniform vec3 horizon; uniform vec3 nadir;
        void main(){
          float h=normalize(vDirection).y;
          float upper=smoothstep(0.0,0.82,max(h,0.0));
          float lower=smoothstep(0.0,0.65,max(-h,0.0));
          vec3 col=mix(horizon,zenith,upper);
          col=mix(col,nadir,lower);
          float cloud=sin(vDirection.x*.31+sin(vDirection.z*.17))*sin(vDirection.z*.23)*.035;
          col*=1.0+cloud*smoothstep(.05,.65,h);
          gl_FragColor=vec4(col,1.0);
        }`
    })
    const sky = new T.Mesh(skyGeometry, skyMaterial)
    scene.add(sky)
    pmrem = new T.PMREMGenerator(renderer)
    target = pmrem.fromScene(scene, .045, .1, 100)
    const rt = target
    const texture = rt.texture
    texture.name = 'medieval-overcast-amber-pmrem'
    // Tie the PMREM WebGLRenderTarget lifecycle to the returned texture so disposing
    // the environment texture also releases its backing framebuffer/renderbuffer.
    let targetDisposed = false
    const onDispose = () => {
      if (targetDisposed) return
      targetDisposed = true
      texture.removeEventListener('dispose', onDispose)
      rt.dispose()
    }
    texture.addEventListener('dispose', onDispose)
    target = undefined
    return texture
  } catch {
    // Software WebGL and headless tests may not support the PMREM render path.
    target?.dispose()
    return fallbackEnvironment()
  } finally {
    skyGeometry?.dispose()
    skyMaterial?.dispose()
    pmrem?.dispose()
  }
}

function upgradeMaterial(old: T.Material, textures: MedievalPBR): T.Material {
  if (!(old instanceof T.MeshToonMaterial)) return old
  const label = `${old.name}`.toLowerCase()
  const kind: MedievalTextureKind = /iron|steel|metal|silver|armou?r/.test(label) ? 'iron'
    : /wood|oak|leather|brown/.test(label) ? 'wood' : 'stone'
  const detail = textures[kind]
  const material = new T.MeshStandardMaterial({
    name: old.name ? `${old.name}-medieval-pbr` : 'kaykit-medieval-pbr',
    color: old.color.clone(),
    map: old.map,
    emissive: old.emissive.clone(),
    emissiveMap: old.emissiveMap,
    emissiveIntensity: old.emissiveIntensity,
    normalMap: detail.normalMap,
    normalScale: new T.Vector2(kind === 'iron' ? .22 : .3, kind === 'iron' ? .22 : .3),
    roughnessMap: detail.roughnessMap,
    roughness: kind === 'iron' ? .48 : .8,
    metalness: kind === 'iron' ? .72 : .03,
    envMapIntensity: kind === 'iron' ? .9 : .55,
    side: old.side,
    transparent: old.transparent,
    opacity: old.opacity,
    alphaTest: old.alphaTest,
    depthWrite: old.depthWrite,
    vertexColors: old.vertexColors
  })
  return material
}

/** Upgrade loaded KayKit assets without replacing their source albedo or vertex colours. */
export function upgradeToMedievalPBR(root: T.Object3D): void {
  const textures = getDefaultMedievalPBR()
  root.traverse(object => {
    if (!(object instanceof T.Mesh)) return
    object.castShadow = true
    object.receiveShadow = true
    if (Array.isArray(object.material)) {
      object.material = object.material.map(material => upgradeMaterial(material, textures))
    } else object.material = upgradeMaterial(object.material, textures)
  })
}

/** Materials for every gameplay block and structural element, using restrained natural colours. */
export function createBrickMaterials(pbr: MedievalPBR = getDefaultMedievalPBR()): BrickMaterials {
  const make = (
    name: BrickMaterialKind,
    color: number,
    detail: MedievalTextureSet,
    roughness: number,
    metalness = 0,
    emissive = 0x000000,
    emissiveIntensity = 0
  ) => {
    const material = new T.MeshStandardMaterial({
      name: `brick-${name}-medieval`,
      color,
      map: detail.map,
      normalMap: detail.normalMap,
      normalScale: new T.Vector2(.38, .38),
      roughnessMap: detail.roughnessMap,
      roughness,
      metalness,
      emissive,
      emissiveIntensity,
      envMapIntensity: metalness > .4 ? .95 : .62
    })
    material.userData.medievalElement = name
    return material
  }

  const materials: BrickMaterials = {
    stone: make('stone', 0xb3b1a7, pbr.stone, .87),
    heavy: make('heavy', 0x66645e, pbr.stone, .79, .16),
    bomb: make('bomb', 0x514b3e, pbr.iron, .72, .18, 0x4a1108, .16),
    spring: make('spring', 0x72735f, pbr.iron, .43, .73),
    ice: make('ice', 0x91abb3, pbr.stone, .24, .08),
    magnet: make('magnet', 0x55515c, pbr.iron, .39, .82),
    plain: make('plain', 0xb3b1a7, pbr.stone, .87),
    pier: make('pier', 0x494c4c, pbr.iron, .48, .68),
    keystone: make('keystone', 0xb6975d, pbr.stone, .64, .24, 0x7a4714, .28),
    overhang: make('overhang', 0x3d4140, pbr.stone, .9, .08),
    charge: make('charge', 0x302d29, pbr.iron, .81, .12, 0x7d160b, .38),
    bond: make('bond', 0x765238, pbr.wood, .82, .03)
  }
  materials.ice.transparent = true
  materials.ice.opacity = .82
  materials.ice.depthWrite = true
  return materials
}
