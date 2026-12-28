import {cp, copyFile, mkdir, rm, stat} from 'node:fs/promises'

const siege='dist-siege/siege.html'
const {size}=await stat(siege)
if(process.argv[2]==='pages'){
  await rm('dist-pages/assets',{recursive:true,force:true})
  await mkdir('dist-pages',{recursive:true})
  await cp('dist-siege','dist-pages',{recursive:true})
  await copyFile('dist/index.html','dist-pages/classic.html').catch(()=>{})
  await copyFile('portal.html','dist-pages/index.html').catch(()=>{})
  console.log('Staged multi-file 3D FPS siege into dist-pages (entry html:',size,'bytes)')
}else{
  await rm('play/assets',{recursive:true,force:true})
  await mkdir('play',{recursive:true})
  await cp('dist-siege','play',{recursive:true})
  console.log('Synced multi-file 3D FPS siege to play/ (entry html:',size,'bytes)')
}
