import type {Group} from 'three'
import {createModelLoader} from '../../render/models'
import vm_prybar from '../../assets/hero/vm_prybar.glb?url'
import vm_ballista from '../../assets/hero/vm_ballista.glb?url'
import vm_oil_pot from '../../assets/hero/vm_oil_pot.glb?url'
import vm_fire_lance from '../../assets/hero/vm_fire_lance.glb?url'
import vm_mortar from '../../assets/hero/vm_mortar.glb?url'
import enemy_ram from '../../assets/hero/enemy_ram.glb?url'
import enemy_mantlet from '../../assets/hero/enemy_mantlet.glb?url'
import king_crown_shield from '../../assets/hero/king_crown_shield.glb?url'

const urls={vm_prybar,vm_ballista,vm_oil_pot,vm_fire_lance,vm_mortar,enemy_ram,enemy_mantlet,king_crown_shield}
export type HeroAssetName=keyof typeof urls
const sources=new Map<HeroAssetName,Group>()
let loading:Promise<void>|undefined

/** Preload independently so a missing file only affects its own fallback. */
export async function loadHeroAssets():Promise<void>{
  if(import.meta.env.MODE==='test'||typeof window==='undefined'||typeof WebGL2RenderingContext==='undefined')return
  if(loading)return loading
  const loader=createModelLoader()
  loading=Promise.all((Object.keys(urls) as HeroAssetName[]).map(async name=>{
    if(sources.has(name))return
    try{
      const {scene}=await loader.loadAsync(urls[name])
      sources.set(name,scene)
    }catch(error){
      console.warn(`Could not load hero asset ${name}`,error)
    }
  })).then(()=>{}).finally(()=>{loading=undefined})
  return loading
}

export function hasHeroAsset(name:HeroAssetName):boolean{
  return sources.has(name)
}

/** Rigid node transforms are independent. Geometry, materials and textures are shared. */
export function cloneHeroAsset(name:HeroAssetName):Group|undefined{
  return sources.get(name)?.clone(true)
}
