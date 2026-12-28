// Run after scripts/blender/build_hero_assets.py. Only the exported GLBs are needed here.
import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {NodeIO} from '@gltf-transform/core'
import {ALL_EXTENSIONS,EXTMeshoptCompression} from '@gltf-transform/extensions'
import {prune,dedup,weld,meshopt,textureCompress} from '@gltf-transform/functions'
import {MeshoptEncoder,MeshoptDecoder} from 'meshoptimizer'
import sharp from 'sharp'

const assets={
  vm_prybar:[],
  vm_ballista:['ballista-bolt'],
  vm_oil_pot:['oil-surface'],
  vm_fire_lance:['fire-lance-match'],
  vm_mortar:['fuse-tip'],
  enemy_ram:['wheel_fl','wheel_fr','wheel_rl','wheel_rr'],
  enemy_mantlet:['wheel_l','wheel_r'],
  king_crown_shield:[]
}
await Promise.all([MeshoptEncoder.ready,MeshoptDecoder.ready])
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder':MeshoptEncoder,'meshopt.decoder':MeshoptDecoder
})
const out='src/assets/hero'
await mkdir(out,{recursive:true})
for(const [name,children] of Object.entries(assets)){
  const raw=await readFile(`.cache/hero_raw/${name}.glb`)
  const doc=await io.readBinary(raw)
  const pivots=new Map()
  const wheel=doc.getRoot().listNodes().find(n=>n.getName()==='wheel_fl')?.getMesh()
  // Quantization changes the mesh node's translation and scale. Keep these
  // transforms on an anonymous child so gameplay can animate the original pivot.
  for(const node of doc.getRoot().listNodes()){
    if(!node.getMesh())continue
    pivots.set(node.getName(),node.getWorldMatrix())
    const geometry=doc.createNode().setMesh(node.getMesh())
    // All four ram wheels have the same profile. Face the right hubs outwards
    // below the independent pivot, so each axle still spins in local Z.
    if(wheel && node.getName().startsWith('wheel_')){
      geometry.setMesh(wheel)
      if(node.getName().endsWith('r'))geometry.setRotation([0,1,0,0])
    }
    node.addChild(geometry)
    node.setMesh(null)
  }
  const width=({enemy_ram:352,vm_ballista:336,king_crown_shield:512,vm_prybar:512})[name]??448
  const orm=Math.min(width,320)
  const webp={encoder:sharp,targetFormat:'webp',effort:85}
  await doc.transform(
    prune(),dedup(),weld(),
    // meshopt runs reorder + quantize, then enables EXT_meshopt_compression.
    meshopt({encoder:MeshoptEncoder,level:'high',quantizePosition:14,quantizeTexcoord:12}),
    textureCompress({...webp,slots:/baseColorTexture/,resize:[width,width],quality:68}),
    textureCompress({...webp,slots:/metallicRoughnessTexture/,resize:[orm,orm],quality:58})
  )
  const bytes=await io.writeBinary(doc)
  const decoded=await io.readBinary(bytes)
  const root=decoded.getRoot()
  assert(decoded.hasExtension(EXTMeshoptCompression.EXTENSION_NAME),name)
  const names=root.listNodes().map(n=>n.getName()).filter(Boolean)
  for(const id of [name,...children]){
    const node=root.listNodes().find(n=>n.getName()===id)
    assert(node?.listChildren().some(child=>child.getMesh()),id)
    assert.deepEqual(node.getWorldMatrix(),pivots.get(id),id)
  }
  assert(root.listTextures().length>=2,name)
  for(const tex of root.listTextures()){
    assert.equal(tex.getMimeType(),'image/webp')
    assert(Math.max(...tex.getSize())<=512,name)
  }
  await writeFile(`${out}/${name}.glb`,bytes)
  console.log(`${name}.glb  ${raw.length} -> ${bytes.length} bytes  ${names.join(', ')}`)
}
