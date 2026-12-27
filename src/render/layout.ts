import * as T from 'three'
import {roads,type Aim,type Source,type State} from '../core/types'
import {aimZ,brickH,brickW,laneX,v,wallDepth,wallZ} from './models'
import {zones} from './input'
import {crestHeight} from './fortress'

export const viewW=26, viewH=14.5
export const floor=.164
export const position=({from,idx}:Source)=>v(laneX(from),floor+(idx+.5)*brickH,wallZ)
export const center=(a:Aim)=>v(laneX(a.to),.08,aimZ(a.zone))
export function enemyPosition(a:Aim,index:number,count:number){
  return center(a).add(v((index-(count-1)/2)*(a.zone==='front'?1.76:1.64)))
}
export function cameraForBoard(){
  const cam=new T.OrthographicCamera(-viewW/2,viewW/2,viewH/2,-viewH/2,.1,110)
  const elevation=40*Math.PI/180
  const aim=v(0,.32,0)
  cam.position.copy(aim).add(v(0,Math.tan(elevation),1).multiplyScalar(32))
  cam.lookAt(aim)
  cam.updateMatrixWorld()
  return cam
}
const raycast=new T.Raycaster()
const box=new T.Box3()
const point=v()
const ground=new T.Plane(v(0,1,0),-.075)
export type Point={x:number;y:number}
function cast(cam:T.OrthographicCamera,p:Point){
  raycast.setFromCamera(new T.Vector2(p.x/viewW*2-1,1-p.y/viewH*2),cam)
  return raycast.ray
}
export function pickBrick(cam:T.OrthographicCamera,s:State,p:Point){
  const ray=cast(cam,p)
  let closest=Infinity, picked:Source|undefined
  for(const from of roads)for(let idx=0;idx<s.lanes[from].bricks.length;idx++){
    const top=idx===s.lanes[from].bricks.length-1
    const extra=top?crestHeight:0
    const size=v(brickW+.078,brickH+extra,wallDepth)
    box.setFromCenterAndSize(position({from,idx}).add(v(0,extra/2,0)),size)
    if(!ray.intersectBox(box,point))continue
    const dist=point.distanceToSquared(ray.origin)
    if(dist<closest){closest=dist;picked={from,idx}}
  }
  return picked
}
export function pickAim(cam:T.OrthographicCamera,s:State,p:Point){
  if(pickBrick(cam,s,p))return
  const ray=cast(cam,p)
  // The top of a helmet can project above the ground footprint of its lane.
  for(const a of zones){
    const enemies=s.lanes[a.to][a.zone]
    for(let i=0;i<enemies.length;i++){
      const c=enemyPosition(a,i,enemies.length).add(v(0,1.08,0))
      if(ray.intersectsBox(box.setFromCenterAndSize(c,enemies[i]==='ram'?v(1.8,2.16,2.8):v(1.62,2.2,1.22))))return a
    }
  }
  if(!ray.intersectPlane(ground,point))return
  return zones.find(a=>Math.abs(laneX(a.to)-point.x)<2.78 && Math.abs(aimZ(a.zone)-point.z)<2.2)
}
