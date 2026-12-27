import {expect,test} from 'vitest'
import {Battle,type Spawn} from '../src/siege/battle'
import {dailyStage,dailyWall} from '../src/siege/daily'
import {dailyBook,encode,decode} from '../src/siege/recipe'
import {count,type Stack} from '../src/siege/wall'

const ram:Spawn={kind:'ram',lane:1,offset:0,time:0,progress:.6}
function shot(stack:Stack){
  const b=new Battle([[],[stack],[]],[ram,{...ram,progress:.25},{...ram,lane:2}])
  for(let i=0;i<23;i++)b.tick({aim:1,combo:true})
  return b
}
test('磁吸在主爆炸前聚集同路目标，寒冰和上层控制按较长者结算',()=>{
  expect(shot(['bomb','magnet']).stats.damage).toBe(4)
  expect(shot(['bomb']).stats.damage).toBe(2)
  expect(shot(['ice','heavy']).enemies[0].stun).toBe(71)
  expect(shot(['bomb','ice','magnet']).enemies.map(e=>e.stun)).toEqual([23,23,0])
})
test('召唤被冰冻打断，首领阵亡后援军不再入场',()=>{
  for(const state of ['alive','frozen','dead']){
    const b=new Battle(dailyWall(1),[{...ram,kind:'king',summoner:true},{...ram,time:1,summoned:true}])
    b.tick({aim:1})
    if(state==='frozen')b.enemies[0].stun=120
    if(state==='dead')b.enemies=[]
    for(let i=0;i<60;i++)b.tick({aim:1})
    expect(b.enemies.some(e=>e.summoned)).toBe(state==='alive')
  }
})
test('每日种子复现八列墙和援军，兼容全部新配方码',()=>{
  expect(count(dailyWall(23))).toBe(96)
  expect(dailyStage(22)).toEqual(dailyStage(22))
  expect(dailyStage(22)).not.toEqual(dailyStage(23))
  expect(dailyBook).toHaveLength(336)
  for(const recipe of dailyBook)expect(decode(encode(recipe))).toEqual(recipe)
})
