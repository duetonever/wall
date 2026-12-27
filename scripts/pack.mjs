// Rebuild offline GLBs from the original, pinned, public KayKit files.
import {createHash} from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import {NodeIO} from '@gltf-transform/core'
import {dedup, prune, resample, weld} from '@gltf-transform/functions'

const input=process.argv[2]||'.cache/kaykit'
const out='src/assets'
const io=new NodeIO()
await fs.mkdir(out,{recursive:true})
await fs.mkdir(input,{recursive:true})
const sources=JSON.parse(await fs.readFile('assets-manifest.json','utf8'))
for(const {url,sha} of sources.kaykit){
  const name=path.basename(url)
  const license=name==='LICENSE.txt'
  const file=path.join(input,license?url.split('/')[4].slice(7,-4)+'-LICENSE.txt':name)
  let data
  try{data=await fs.readFile(file)}
  catch{
    const res=await fetch(url)
    if(!res.ok) throw Error(url+' '+res.status)
    data=Buffer.from(await res.arrayBuffer())
  }
  const hash=createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex')
  if(hash!==sha)throw Error(file+' differs from the pinned source')
  await fs.writeFile(file,data)
  if(license)await fs.copyFile(file,path.join(out,path.basename(file)))
}
const clips={
  Skeleton_Warrior:['Idle_Combat','Running_A','Hit_A'],
  Knight:['Idle','Cheer','Jump_Idle']
}
for(const {url} of sources.kaykit){
  const file=path.basename(url)
  if(!/\.gl(b|tf)$/.test(file))continue
  const name=path.parse(file).name
  const doc=await io.read(path.join(input,file))
  for(const anim of doc.getRoot().listAnimations()){
    if(clips[name]?.includes(anim.getName()))continue
    for(const item of [...anim.listChannels(),...anim.listSamplers()])item.dispose()
    anim.dispose()
  }
  for(const node of doc.getRoot().listNodes()){
    if(name==='Knight' && node.getMesh() && !node.getName().startsWith('Knight_'))node.setMesh(null)
  }
  await doc.transform(prune(),dedup(),weld(),resample())
  await io.write(out+'/'+name+'.glb',doc)
}
