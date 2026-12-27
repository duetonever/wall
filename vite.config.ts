import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

export default defineConfig(({mode})=>({
  base:'./', assetsInclude:['**/*.glb'], plugins:[viteSingleFile()],
  build:mode==='siege'?{outDir:'dist-siege',rollupOptions:{input:'siege.html'}}:{}
}))
