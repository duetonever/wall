import {readdir,readFile,writeFile} from 'node:fs/promises'

const lock=JSON.parse(await readFile('package-lock.json','utf8'))
const siege=process.argv[2]==='siege'
const notices=[]
for(const [folder,pkg] of Object.entries(lock.packages)){
  if(!folder||pkg.dev)continue
  const name=folder.replace('node_modules/','')
  if(siege&&name!=='three')continue
  const license=(await readdir(folder)).find(f=>/^license(\..*)?$/i.test(f))
  if(!license)throw Error('Missing license file for '+name)
  notices.push(name+' '+pkg.version+'\n'+await readFile(folder+'/'+license,'utf8'))
}
await writeFile(siege?'src/siege/notices.txt':'src/notices.txt',notices.join('\n\n'))
