import {readFile} from 'node:fs/promises'
import {gzipSync} from 'node:zlib'
import {defineConfig, type Plugin} from 'vite'
import {viteSingleFile} from 'vite-plugin-singlefile'

// Compress only the real-time entry. Keep the original classic browser requirements.
function models(compress:boolean):Plugin{
  return {
    name:'wall-models',
    enforce:'pre',
    async load(id){
      const [path,query]=id.split('?')
      if(!path.endsWith('.glb')||!query?.includes('wall-gzip'))return
      const glb=await readFile(path)
      const data=compress?gzipSync(glb,{level:9}):glb
      const type=compress?'application/gzip':'model/gltf-binary'
      return 'export default "data:'+type+';base64,'+data.toString('base64')+'"'
    }
  }
}

export default defineConfig(({mode})=>({
  base:'./', assetsInclude:['**/*.glb'], plugins:[models(mode==='siege'),viteSingleFile()],
  build:mode==='siege'?{outDir:'dist-siege',rollupOptions:{input:'siege.html'}}:{}
}))
