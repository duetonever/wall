import * as T from 'three'
import {aimZ,batch,box,laneX,prop} from './models'
import {buildFortress} from './fortress'
import {roads} from '../core/types'

export function island(){
  const land=new T.Group()
  let seed=18637
  const rand=()=> (seed=seed*16807%2147483647)/2147483647
  const jitter=(size:number)=>(rand()-.5)*size
  const pick=(palette:number[])=>palette[Math.floor(rand()*palette.length)]
  const earth=[0x9c6848,0xaf7950,0x885a46,0xc99362]
  const green=[0xa4c650,0xabcd60,0x96b946,0xb3d364]
  const foam=new T.MeshBasicMaterial({color:0xb0efe2})
  const shallows=new T.MeshBasicMaterial({color:0x72d7c5})
  const sand=[0xd1a167,0xffdf92,0xfad188,0xe5b670]
  box(land,0x925744,0,-.79,0,23.7,1.05,17.32,.36)
  box(land,0x829e46,0,-.245,0,23.88,.42,17.54,.15)
  box(land,0xabca5d,0,-.12,0,23.96,.22,17.63,.09)
  box(land,shallows,0,-1.36,0,24.84,.05,18.53,.02,false)

  // A stepped shoreline frames the roads. Keep its blocks below the road
  // surface so the far edge and the bridge entrances stay unobstructed.
  for(const side of [-1,1]){
    for(let i=0;i<24;i++){
      const x=i-11.5, z=side*(8.42+rand()*.24)
      box(land,pick(earth),x,-.83,z,.998,1.1,.65)
      box(land,pick(green),x,-.22,z,.999,.4,.78)
      if(rand()<.65)box(land,foam,x,-1.32,z+side*.63,1.03,.02,.32,0,false)
    }
    for(let i=0;i<18;i++){
      const x=side*(11.63+rand()*.28),z=(i-8.5)*.976
      box(land,pick(earth),x,-.85,z,.62,1.15,.975)
      box(land,pick(green),x,-.215,z,.72,.41,.975)
      if(rand()<.55)box(land,foam,x+side*.62,-1.32,z,.26,.02,.98,0,false)
    }
  }
  for(let i=0;i<320;i++){
    const x=jitter(27),z=jitter(26)-1.7
    if(Math.abs(x)<12.35 && Math.abs(z)<9)continue
    box(land,foam,x,-1.38,z,.15+rand()*.72,.024,.043+rand()*.065,0,false)
  }

  // From the battlements, attackers travel along +Z. The colour boundary
  // coincides with the midpoint between the two selectable enemy ranks.
  const far=-8.30, split=(aimZ('front')+aimZ('back'))*.5, bridge=3.85
  const roadWidth=5.35, rear=0xf6d694, front=0xeeaf6c
  for(const lane of roads){
    const x=laneX(lane)
    const sections=[[far,split,rear],[split,bridge,front]]
    for(const [from,to,color] of sections){
      box(land,color,x,.002,(from+to)/2,roadWidth,.065,to-from,.024,false)
      const count=Math.ceil((to-from)/.44)
      const step=(to-from)/count
      for(const side of [-1,1])for(let i=0;i<count;i++){
        const z=from+(i+.5)*step
        box(land,color,x+side*(roadWidth/2-.1+jitter(.17)),.002,z,.34,.061,step,0,false)
        if(rand()<.65)box(land,pick(sand),x+side*(2.26+jitter(.41)),.042,z,.11+rand()*.28,.012,.09+rand()*.15,0,false)
      }
      for(let i=0;i<count*2;i++){
        box(land,pick(sand),x+jitter(4.11),.043,from+.1+rand()*(to-from-.2),.08+rand()*.15,.013,.045+rand()*.085,0,false)
      }
    }
    for(let i=-5;i<=5;i++)box(land,0xfff2c2,x+i*.47,.055,split,.27,.022,.085,0,false)
    // Each shallow chevron points towards the player's gate.
    for(const z of [far+.58,split+.58,1.05,1.48])for(const sign of [-1,1]){
      box(land,z<split?0xcd9d5c:0xcd8751,x+sign*.265,.055,z,.67,.022,.13,0,false).rotation.y=sign*.63
    }
  }

  const tree=(x:number,z:number,height:number)=>land.add(prop(rand()<.5?'tree_single_A':'tree_single_B',x,0,z,height,rand()*6))
  const rock=(x:number,z:number,scale:number,y=0)=>land.add(prop('rock_single_A',x,y,z,scale,rand()*6))
  function tuft(x:number,z:number){
    for(let i=-1;i<=1;i++){
      box(land,i?0x89b648:0x69993c,x+i*.067,.07,z+jitter(.08),.065,.16+rand()*.13,.071).rotation.z=-i*.52
    }
    if(rand()<.4){
      const shade=pick([0xffefce,0xffbd34,0xff925c])
      box(land,shade,x,.225,z,.145,.11,.148)
      box(land,shade,x+.12,.15,z+.08,.095,.085,.09)
    }
  }
  for(const sign of [-1,1]){
    const middle=sign*laneX(2)/2
    // Low details only on the narrow strips separating playable cells.
    for(let i=0;i<25;i++)tuft(middle+jitter(.29),-8.35+i*.48+jitter(.15))
    for(const z of [-7.95,-4.75,-2.74,1.73]){
      rock(middle,z+jitter(.4),1.15+rand()*.66)
    }
    tree(middle,-8.18,1.06)
    const edge=(x:number)=>sign*x
    for(let i=0;i<57;i++)tuft(edge(10.53+jitter(2.38)),-8.35+rand()*11.8)
    // Woodland clusters stay outside x = ±9, leaving both flanks legible.
    for(const [x,z,height] of [[11.15,-7.65,1.73],[9.84,-7.31,1.34],[10.67,-6.35,1.89],
      [11.55,-5.11,1.51],[10.12,-3.15,1.99],[11.37,-2.71,2.4],[11.21,-1.08,1.56],
      [10.04,.86,1.57],[11.17,1.42,2.27],[10.67,2.53,1.45]]){
      tree(edge(x+jitter(.26)),z+jitter(.43),height+jitter(.38))
    }
    for(const z of [-6.03,-4.34,-1.68,.09,2.5]){
      const x=edge(10.25+jitter(1.28))
      rock(x,z,2.5+rand())
      rock(x+sign*.48,z+.31,1.06+rand())
    }
    // The KayKit fence's model-space centre is offset by -1 on X.
    const size=1.28
    for(const z of [-6.5,-5.05,-2.13,-.68,2.19]){
      land.add(prop('fence_wood_straight',edge(9.46)+size,0,z,size))
    }
    for(const x of [1.96,4.37,8.05])rock(edge(x),-8.62,1.22+rand())
    for(const z of [-8.43,-2.27,1.54,6.82])rock(edge(12.56),z+jitter(.51),2.1+rand(),-1.4)
  }
  buildFortress(land)
  batch(land)
  return land
}
