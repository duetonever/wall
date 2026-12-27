import * as T from 'three'
import {roads} from '../core/types'
import {batch,box,brickW,span,wallZ,laneX,prop} from './models'

export const pierWidth=span-brickW
export const pierX=(i:number)=>(i-1.5)*span
export const crestHeight=.363
export const lookout=4.54
const stone=0x929ba4, ash=0x687582, pale=0xc6c9c7, dark=0x3c4454
const red=0xc13226, gold=0xffb32a

// The four piers meet the ends of the three removable wall sections.
// All seven elements rest on a single continuous stone platform.
export function buildMasonry(g:T.Group){
  box(g,ash,0,-.045,wallZ+.32,23.37,.32,4.52,.07)
  for(let i=0;i<32;i++){
    const x=(i-15.5)*.73
    box(g,i%3===1?0x93959a:0x9fa2a0,x,.126,wallZ+.32,.715,.076,4.48)
    box(g,stone,x,.02,8.39,.711,.43,.23,.025)
  }
  for(const road of roads){
    const x=laneX(road)
    box(g,0x71543e,x,.10,wallZ+.19,3.9,.12,4.34)
    for(let i=0;i<12;i++){
      box(g,i%2===0?0xba8654:0xcc9c66,x,.156,3.99+i*.358,3.83,.022,.339)
    }
    for(const side of [-1,1]){
      box(g,0x694a33,x+side*1.74,.173,wallZ+.19,.097,.023,4.34)
      for(let j=0;j<6;j++)box(g,0xd7b269,x+side*1.74,.19,4.17+j*.72,.076,.023,.077)
    }
  }
  for(let i=0;i<=3;i++){
    const x=pierX(i)
    const outer=i===0||i===3
    const z=wallZ+.14
    box(g,stone,x,2.19,z,pierWidth,4.28,2.19,.032)
    box(g,ash,x,.42,z+.34,pierWidth+.012,.55,2.92,.03)
    box(g,pale,x,.75,z+.27,pierWidth+.015,.14,2.78)
    for(const side of [-1,1]){
      const at=x+side*.64
      box(g,ash,at,2.27,z+1.11,.19,2.98,.16)
      box(g,dark,x+side*.47,2.74,z+1.11,.115,.66,.052)
    }
    box(g,ash,x,4.07,z,pierWidth+.075,.19,2.36)
    box(g,stone,x,4.28,z,pierWidth+.18,.25,2.54,.025)
    box(g,pale,x,4.47,z,pierWidth+.22,.14,2.6,.02)
    // Tapered banners and a gold boss on the courtyard side.
    box(g,0x6e3d2b,x,3.6,z+1.19,.94,.11,.12)
    box(g,red,x,2.79,z+1.17,.68,1.59,.076)
    box(g,red,x,2.03,z+1.17,.48,.48,.073).rotation.z=Math.PI/4
    box(g,gold,x,2.45,z+1.238,.28,.28,.048).rotation.z=Math.PI/4
    if(outer)continue
    for(const dx of [-.65,.65])for(const dz of [-1,0,1]){
      box(g,stone,x+dx,4.74,z+dz,.48,.4,.5)
      box(g,pale,x+dx,4.97,z+dz,.54,.08,.56)
    }
  }
  for(const side of [-1,1]){
    box(g,stone,side*10.91,1.2,wallZ+.17,1.42,2.28,3,.04)
    box(g,ash,side*10.91,.39,wallZ+.17,1.49,.49,3.21)
    box(g,pale,side*10.91,2.34,wallZ+.17,1.54,.22,3.16)
    box(g,ash,side*10.91,1.89,wallZ+1.68,1.42,.13,.16)
    for(const offset of [-.21,.21]){
      box(g,dark,side*10.91+offset,1.38,wallZ+1.69,.15,.58,.08)
    }
    for(const dz of [-.83,.12,1.07]){
      box(g,stone,side*11.39,2.65,wallZ+dz,.44,.46,.52)
      box(g,pale,side*11.39,2.9,wallZ+dz,.5,.12,.58)
    }
  }
}

export function buildFortress(g:T.Group){
  buildMasonry(g)
  for(const side of [-1,1]){
    g.add(prop('building_tower_A_red',side*9.8,lookout-.21,wallZ+.1,2.17,Math.PI/6))
    g.add(prop('tree_single_A',side*11.54,.08,3.78,1.7))
    g.add(prop('tree_single_B',side*11.85,0,7.66,1.38))
  }
}

export function crest(){
  const obj=new T.Group()
  box(obj,0x78818a,0,.01,0,brickW+.048,.083,1.042)
  box(obj,0xd0d1c5,0,.084,0,brickW+.074,.088,1.078)
  for(let i=-3;i<=3;i++){
    box(obj,0xaab3b6,i*.665,.216,.275,.412,.205,.48)
    box(obj,0xd0d2cb,i*.665,crestHeight-.027,.275,.455,.054,.52)
  }
  batch(obj)
  return obj
}

export function breach(){
  const obj=new T.Group()
  for(const sign of [-1,1])for(let i=0;i<11;i++){
    const scale=.21+(i%4)*.065
    box(obj,i%3===1?ash:stone,sign*(1.57+.3*Math.sin(i*7)),.109,-1.04+i*.24,scale,.21,scale*.77).rotation.y=i*1.78
  }
  for(const z of [-.16,.54])for(const sign of [-1,1]){
    box(obj,0xe43a25,.254*sign,.065,z,.74,.08,.2).rotation.y=.71*sign
  }
  batch(obj)
  return obj
}
