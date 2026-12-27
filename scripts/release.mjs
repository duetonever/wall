import {copyFile, mkdir, stat} from 'node:fs/promises'

const siege='dist-siege/siege.html'
const {size}=await stat(siege)
if(size>2300000)throw Error('Siege HTML exceeds 2.3 MB: '+size)
if(process.argv[2]==='pages'){
  await mkdir('dist-pages',{recursive:true})
  await copyFile('dist/index.html','dist-pages/classic.html')
  await copyFile('portal.html','dist-pages/index.html')
  await copyFile(siege,'dist-pages/siege.html')
}else{
  await mkdir('play',{recursive:true})
  await copyFile(siege,'play/siege.html')
  console.log('play/siege.html',size,'bytes')
}
