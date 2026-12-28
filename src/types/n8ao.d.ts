// Minimal ambient types for n8ao (the package ships no .d.ts). The constructor
// signature mirrors node_modules/n8ao/src/N8AOPostPass.js: (scene, camera, width, height).
declare module 'n8ao' {
  import type {Scene, Camera, Color} from 'three'
  import {Pass} from 'postprocessing'

  export interface N8AOConfiguration {
    aoSamples: number
    aoRadius: number
    aoTones: number
    distanceFalloff: number
    intensity: number
    denoiseSamples: number
    denoiseRadius: number
    denoiseIterations: number
    renderMode: number
    biasOffset: number
    biasMultiplier: number
    color: Color
    gammaCorrection: boolean
    screenSpaceRadius: boolean
    halfRes: boolean
    depthAwareUpsampling: boolean
    colorMultiply: boolean
    transparencyAware: boolean
    accumulate: boolean
    neuralDenoise: boolean
    depthMips: boolean
  }

  export type N8AOQualityMode =
    | 'Performance' | 'Low' | 'Medium' | 'High' | 'Ultra'
    | 'Neural-Performance' | 'Neural-Low' | 'Neural-Medium' | 'Neural-High'

  export class N8AOPostPass extends Pass {
    constructor(scene: Scene, camera: Camera, width?: number, height?: number)
    configuration: N8AOConfiguration
    scene: Scene
    camera: Camera
    width: number
    height: number
    setQualityMode(mode: N8AOQualityMode): void
    setDisplayMode(mode: 'Combined' | 'AO' | 'No AO' | 'Split' | 'Split AO'): void
    setSize(width: number, height: number): void
    setDepthTexture(depthTexture: unknown): void
    firstFrame(): void
  }

  export class N8AOPass extends N8AOPostPass {}
}
