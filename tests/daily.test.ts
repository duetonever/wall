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
    expect(b.called).toBe(state==='alive'?1:0)
    expect(b.prevented).toBe(state==='alive'?0:1)
    expect(b.nextSummon).toBeUndefined()
  }
})
test('每日种子复现八列墙和援军，兼容全部新配方码',()=>{
  expect(count(dailyWall(23))).toBe(96)
  expect(dailyStage(22)).toEqual(dailyStage(22))
  expect(dailyStage(22)).not.toEqual(dailyStage(23))
  expect(dailyBook).toHaveLength(336)
  for(const recipe of dailyBook)expect(decode(encode(recipe))).toEqual(recipe)
})

import {Campaign} from '../src/siege/campaign'
import {SaveSlot,saveKey} from '../src/siege/storage'
test('每日草稿独立保存；切换日期不影响原战役，不能向战役混入新砖',()=>{
  const campaign=new Campaign(45)
  const store=new Map([[saveKey,campaign.snapshot()]])
  const storage=()=>({getItem:(k:string)=>store.get(k)??null,setItem:(k:string,v:string)=>{store.set(k,v)}})
  const run=new Campaign(20700,true)
  const shop=run.rebuild()
  shop.setFirst({lane:2,col:7})
  const slot=new SaveSlot(storage,20700)
  slot.write(run.snapshot(shop))
  expect(slot.read()?.shop?.first).toBe(2)
  expect(slot.read()?.shop?.wall).toEqual(shop.wall)
  expect(new SaveSlot(storage,20701).read()).toBeUndefined()
  expect(store.get(saveKey)).toEqual(campaign.snapshot())
  expect(()=>Campaign.resume(run.snapshot().replace('"daily":true','"daily":false'))).toThrow()
})

test('连续 30 个每日种子：混合抽底稳定通关，纯连投会耗更多砖',()=>{
  const consumed=[0,0]
  for(let day=20700;day<20730;day++)for(const combo of [false,true]){
    const b=new Campaign(day,true).battle
    let aim:0|1|2=1
    while(b.result==='playing'&&b.seconds<90){
      if(b.frame%38===0)aim=b.enemies.slice().sort((a,b)=>b.progress-a.progress)[0]?.lane??1
      b.tick({aim,depth:.65,fire:true,combo:combo&&b.enemies.length>=3&&!b.cooldown})
    }
    if(combo)expect(b.result).toBe('won')
    consumed[Number(combo)]+=96-count(b.wall)
  }
  expect(consumed[1]).toBeLessThan(consumed[0])
})

test('击杀霜冠王立即撤去未来召唤，保留正常来敌且不改动重试时间表',()=>{
  const schedule:Spawn[]=[
    {...ram,kind:'king',summoner:true},
    {...ram,time:1,kind:'skull'},
    {...ram,time:26,summoned:true}
  ]
  const b=new Battle(dailyWall(1),schedule)
  b.tick({aim:1,combo:true})
  b.enemies[0].hp=1
  for(let i=0;i<25;i++)b.tick({aim:1})
  expect(b.remaining).toBe(1)
  expect(b.schedule).toHaveLength(2)
  expect(schedule).toHaveLength(3)
  while(b.result==='playing'&&b.seconds<3)b.tick({aim:1,fire:true})
  expect(b.result).toBe('won')
  expect(b.seconds).toBeLessThan(2)
})

test('实战开场预报与真实出战首炮一致，切换首发和瞄准路都不改库存',()=>{
  for(const day of [20700,20701,20702]){
    const run=new Campaign(day,true)
    const shop=run.rebuild()
    const original=structuredClone(shop.wall)
    for(const lane of [0,1,2] as const){
      shop.setFirst({lane,col:7})
      for(const aim of [0,1,2] as const){
        const forecast=shop.compare(shop.opening,'opening',aim)
        run.deploy(shop)
        const b=run.battle
        b.locked=run.first
        b.tick({aim:1})
        b.tick({aim,combo:true})
        while(!b.lastCombo&&b.frame<60)b.tick({aim})
        expect(forecast.current).toMatchObject({damage:b.stats.damage,kills:b.stats.kills})
        expect(forecast.current.stun).toEqual(b.enemies.reduce((n,e)=>n+(e.stun?e.stun+1:0),0)/60)
        expect(run.rebuild().compare(shop.opening,'opening',aim).baseline).toEqual(forecast.current)
      }
    }
    expect(shop.wall).toEqual(original)
  }
})

import {interruption,summonedPair} from '../src/siege/daily'

test('打断提示严格匹配生成顺序、飞行帧和控制边界',()=>{
  const stacks:Stack[]=[['ice'],['stone','heavy'],['heavy','ice'],['magnet'],['bomb','ice','heavy']]
  for(const stack of stacks)for(const gap of [0,1,22,23,45,46,47,69,70,71,93,94,95]){
    const b=new Battle([[],[[...stack]],[]],[{...ram,time:0,kind:'king',summoner:true},...summonedPair(gap/60,2)])
    b.tick({aim:1,combo:true})
    for(let i=0;i<=gap;i++)b.tick({aim:1})
    expect(b.prevented===2).toBe(interruption(stack,0,gap/60)==='now')
  }
})

test('每日工坊召唤靶能验证两种打断和无控制炮的差异',()=>{
  const shop=new Campaign(20700,true).rebuild()
  for(const stack of [['ice','stone','stone','stone'],['bomb','heavy','stone','stone'],['bomb','magnet','bomb','spring']] as Stack[]){
    expect(shop.arrange(shop.opening,stack)).toEqual([])
    const current=shop.compare(shop.opening,'summon',1).current
    const game=shop.trial(shop.opening,'summon',1)
    while(game.frame<40)game.tick({aim:1})
    expect(current).toMatchObject({prevented:game.prevented})
    expect(game.prevented).toBe(stack.includes('magnet')?0:2)
  }
})

test('同路重叠时抽底打王只指定首领，与普通抽底共用耗砖和冷却',()=>{
  const wave:Spawn[]=[{...ram,kind:'skull'},{...ram,kind:'king',summoner:true},...summonedPair(.6,0)]
  for(const targetKing of [true,false]){
    const b=new Battle([[],[['ice','magnet','heavy','magnet']],[]],wave)
    b.tick({aim:1,combo:true,targetKing})
    expect(b.flights[0].target.kind).toBe(targetKing?'king':'skull')
    expect(count(b.wall)).toBe(0)
    expect(b.nextCombo).toBe(240)
    for(let i=0;i<40;i++)b.tick({aim:1})
    expect(b.prevented).toBe(targetKing?2:0)
  }
})
