import {readFile} from 'node:fs/promises'
import {gzipSync} from 'node:zlib'
import {defineConfig, type Plugin} from 'vite'
import {viteSingleFile} from 'vite-plugin-singlefile'

// Compress GLB models only for the classic single-file build.
// The 3D FPS siege build uses standard multi-file ES chunks and lazy assets.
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

export default defineConfig(({mode})=>{
  const isSiege=mode==='siege'
  return {
    base:'./',
    assetsInclude:['**/*.glb'],
    plugins:isSiege
      ?[models(false)]
      :[models(false),viteSingleFile()],
    build:isSiege
      ?{
        outDir:'dist-siege',
        target:'es2022',
        chunkSizeWarningLimit:2600,
        rollupOptions:{
          input:'siege.html',
          output:{
            manualChunks(id){
              if(id.includes('@dimforge/rapier3d'))return 'vendor-rapier'
              if(id.includes('postprocessing')||id.includes('n8ao'))return 'vendor-postfx'
              if(id.includes('three.quarks')||id.includes('three-mesh-bvh'))return 'vendor-three-ext'
              if(id.includes('node_modules/three'))return 'vendor-three'
              return undefined
            }
          }
        }
      }
      :{}
  }
})
