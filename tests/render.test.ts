import {it,expect} from 'vitest'
import {Vector3,Group,Raycaster} from 'three'
import {buildMasonry,crest,crestHeight,pierX,pierWidth} from '../src/render/fortress'
import data from '../src/data/levels.json'
import {start,resolve,legal} from '../src/core/combat'
import {roads,type Level,type Action} from '../src/core/types'
import {cameraForBoard,position,viewW,viewH,pickBrick,pickAim,center,enemyPosition,floor} from '../src/render/layout'
import {wallDepth,brickH,brickW,wallZ,laneX,aimZ} from '../src/render/models'
import {zones} from '../src/render/input'
import {timeline} from '../src/render/timeline'

const cam=cameraForBoard()
const [a,b,siege]=data as Level[]
function project(p:Vector3){
  const ndc=p.clone().project(cam)
  return {x:(1+ndc.x)*viewW/2,y:(1-ndc.y)*viewH/2}
}

it('从城内看向敌方，左中右各路的后排、前排、垛口和墙根自上向下排列',()=>{
  let previous=0
  for(const from of roads){
    const far=center({to:from,zone:'back'}), near=center({to:from,zone:'front'})
    const foot=position({from,idx:0})
    const top=position({from,idx:3}).add(new Vector3(0,brickH/2+crestHeight,-wallDepth/2))
    expect(foot.x).toBeCloseTo(laneX(from))
    expect(foot.z).toBeCloseTo(wallZ)
    expect(foot.y-brickH/2).toBeCloseTo(floor)
    expect(near.x).toBeCloseTo(foot.x)
    expect(far.x).toBeCloseTo(foot.x)
    expect(near.z).toBeCloseTo(aimZ('front'))
    expect(far.z).toBeCloseTo(aimZ('back'))
    const projected=[far,near,top,foot].map(project)
    for(const [i,p] of projected.entries()){
      expect(p.x).toBeGreaterThan(previous)
      expect(p.x).toBeLessThan(viewW)
      expect(p.y).toBeGreaterThan(i?projected[i-1].y:0)
      expect(p.y).toBeLessThan(viewH)
    }
    previous=Math.max(...projected.map(p=>p.x))
  }
})

it('正交相机下，12 块城砖的正面和边缘可独立拾取',()=>{
  const s=start(a)
  for(const from of roads)for(let idx=0;idx<4;idx++){
    for(const x of [-.44,0,.44])for(const y of [-.4,0,.4]){
      const p=project(position({from,idx}).add(new Vector3(x*brickW,y*brickH,wallDepth/2)))
      expect(p.x).toBeGreaterThan(0)
      expect(p.x).toBeLessThan(viewW)
      expect(p.y).toBeGreaterThan(0)
      expect(p.y).toBeLessThan(viewH)
      expect(pickBrick(cam,s,p)).toEqual({from,idx})
      expect(pickAim(cam,s,p)).toBeUndefined()
    }
  }
})
it('四根塔柱与三路城砖两端实际接合，不能从柱身取砖',()=>{
  const fixed=new Group()
  buildMasonry(fixed)
  fixed.updateMatrixWorld()
  const s=start(siege)
  for(const from of roads){
    expect(pierX(from)+pierWidth/2).toBeCloseTo(laneX(from)-brickW/2)
    expect(pierX(from+1)-pierWidth/2).toBeCloseTo(laneX(from)+brickW/2)
    for(let idx=0;idx<4;idx++){
      const p=position({from,idx})
      for(const side of [-1,1]){
        // Measure the first solid surface in the built mesh, not just the constants.
        const hit=new Raycaster(p,new Vector3(side,0,0)).intersectObject(fixed,true)[0]
        expect(hit?.distance).toBeCloseTo(brickW/2,1)
      }
    }
  }
  for(let i=0;i<4;i++){
    const p=project(new Vector3(pierX(i),floor+2*brickH,wallZ+wallDepth/2))
    expect(pickBrick(cam,s,p)).toBeUndefined()
  }
})
it('石基、塔柱和相邻垛口不挡住任何一层正面',()=>{
  const fixed=new Group()
  buildMasonry(fixed)
  for(const road of roads){
    const cap=crest()
    cap.position.set(laneX(road),floor+4*brickH,wallZ)
    fixed.add(cap)
  }
  fixed.updateMatrixWorld()
  const direction=cam.getWorldDirection(new Vector3()).negate()
  for(const from of roads)for(let idx=0;idx<4;idx++){
    for(const x of [-.44,0,.44])for(const y of [-.4,0,.4]){
      const p=position({from,idx}).add(new Vector3(x*brickW,y*brickH,wallDepth/2))
      const hits=new Raycaster(p,direction).intersectObject(fixed,true)
      expect(hits.length,'lane '+from+', layer '+idx+', x '+x+', y '+y).toBe(0)
    }
  }
})
it('城垛随高度改变，点垛口取当前顶砖，拆空后无法再点出砖',()=>{
  const state=start(a)
  for(const from of roads){
    const stack=state.lanes[from].bricks
    while(stack.length){
      const idx=stack.length-1
      const top=position({from,idx}).add(new Vector3(0,brickH/2+crestHeight,.275))
      expect(pickBrick(cam,state,project(top))).toEqual({from,idx})
      for(let layer=0;layer<=idx;layer++){
        const p=position({from,idx:layer}).add(new Vector3(0,0,wallDepth/2))
        expect(pickBrick(cam,state,project(p))).toEqual({from,idx:layer})
      }
      stack.pop()
    }
    expect(pickBrick(cam,state,project(position({from,idx:0})))).toBeUndefined()
  }
})
it('空格与敌人身体都吸附到正确的路和排，越界取消，后排非法投掷不自动改投前排',()=>{
  const s=start(siege)
  for(const z of zones)s.lanes[z.to][z.zone]=[]
  for(const z of zones){
    expect(pickAim(cam,s,project(center(z)))).toBe(z)
    expect(pickBrick(cam,s,project(center(z)))).toBeUndefined()
  }
  for(const z of zones)s.lanes[z.to][z.zone]=['skull','skull','skull']
  for(const z of zones){
    for(let i=0;i<3;i++)for(const h of [0,1,2.05]){
      const p=project(enemyPosition(z,i,3).add(new Vector3(0,h,0)))
      expect(pickAim(cam,s,p)).toBe(z)
      expect(pickBrick(cam,s,p)).toBeUndefined()
    }
  }
  const rear=pickAim(cam,s,project(center({zone:'back',to:1})))!
  expect(legal(s,{from:0,idx:1},rear)).toBe(false)
  expect(legal(s,{from:0,idx:3},rear)).toBe(true)
  expect(legal(s,{from:0,idx:0},rear)).toBe(false)
  s.lanes[1].front=[]
  expect(legal(s,{from:0,idx:0},rear)).toBe(true)
  for (const z of zones) s.lanes[z.to][z.zone]=['ram']
  for (const z of zones) {
    const ram=enemyPosition(z,0,1)
    for (const [y,dz] of [[1.2,1.25],[2.1,0],[1.2,-1.25]])
      expect(pickAim(cam,s,project(ram.clone().add(new Vector3(0,y,dz))))).toBe(z)
  }
  expect(pickAim(cam,s,{x:0,y:0})).toBeUndefined()
})
it('落石先击中攻城锤，重砖再依次贯穿中路三个原始槽位',()=>{
  const s=start(b)
  const action:Action={type:'throw',from:0,idx:0,to:1,zone:'front'}
  const t=timeline(s,action,resolve(s,action).events)
  expect(t.removals.map(r=>r.slot.idx)).toEqual([0,1,2])
  expect(t.impacts.map(h=>[h.kind,h.victim.to,h.victim.index])).toEqual([
    ['rubble',0,0],['projectile',1,0],['projectile',1,1],['projectile',1,2]
  ])
  expect(t.impacts.every((e,i)=>!i||e.at>t.impacts[i-1].at)).toBe(true)
})
it('同一路先投顶砖再被撞底，演出按变动后的索引定位原始砖块',()=>{
  const s=start(siege)
  s.throwsLeft=1
  s.lanes[0].front=['ram','skull']
  const action:Action={type:'throw',from:0,idx:3,to:2,zone:'front'}
  const t=timeline(s,action,resolve(s,action).events)
  expect(t.removals.filter(e=>e.slot.from===0).map(e=>e.slot.idx)).toEqual([3,0,1,2])
  expect(t.impacts.filter(e=>e.victim.to===2).map(e=>e.victim.index)).toEqual([0,1])
})
