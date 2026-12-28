// Fixed input benchmark, never a player win-rate estimate.
// Unlike tests/daily.test.ts's original auto-source baseline, this models
// the ready tick and the first-volley lock used by the browser entry point.
import type {Road} from '../src/core/types'
import {Campaign} from '../src/siege/campaign'
import {decode} from '../src/siege/recipe'
import {score} from '../src/siege/report'
import {count} from '../src/siege/wall'

const plans=['纯连投','默认首发','W2-火磁火弹','W2-冰火磁重','W1-重火火弹','W1-火重火弹','W1-石石石石']
function attempt(day:number,plan:string){
  const run=new Campaign(day,true)
  const shop=run.rebuild()
  const pattern=decode(plan)
  if(plan.startsWith('W')&&(!pattern||shop.arrange(shop.opening,pattern).length))
    throw Error('配方不可用 '+plan)
  run.deploy(shop)
  const b=run.battle
  b.locked=run.first
  b.tick({aim:1})
  let aim:Road=1,first=0
  const single=plan==='纯连投'
  while(b.seconds<90&&b.result==='playing'){
    if((b.frame-1)%38===0)aim=b.enemies.slice().sort((a,b)=>b.progress-a.progress)[0]?.lane??1
    const opening=b.frame===1
    const combo=!single&&b.enemies.length>=3&&!b.cooldown
    b.tick({aim,depth:opening?1:.65,fire:!opening||single,combo})
    if(b.stats.combos)b.locked=undefined
    if(b.stats.combos===1&&b.lastCombo)first=b.lastCombo.kills
  }
  if(b.result==='playing')throw Error('超时 '+plan+' '+day)
  const won=b.result==='won'
  return {won,S:won&&score(b).grade==='S',points:won?score(b).points:0,
    remaining:count(b.wall),first,prevented:b.prevented,called:b.called}
}
console.log('模拟 UTC 日序 20700–20729，每 38 帧换目标，失守计 0 分。')
console.table(plans.map(plan=>{
  const log=Array.from({length:30},(_,i)=>attempt(20700+i,plan))
  const mean=(field:keyof ReturnType<typeof attempt>)=>
    +(log.reduce((n,r)=>n+Number(r[field]),0)/log.length).toFixed(2)
  return {方案:plan,通关:log.filter(r=>r.won).length,S:log.filter(r=>r.S).length,
    均分:mean('points'),余砖:mean('remaining'),首炮击破:mean('first'),
    打断人数:mean('prevented'),援军到场:mean('called')}
}))
