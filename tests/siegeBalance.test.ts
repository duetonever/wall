import {expect,test} from 'vitest'
import {roads,type Road} from '../src/core/types'
import {Battle,hz} from '../src/siege/battle'
import {Campaign,type Reward} from '../src/siege/campaign'
import {stages} from '../src/siege/stages'
import {count,expand,startingWall} from '../src/siege/wall'

function takeReward(run:Campaign,reward:Reward){
  const before=run.battle
  const ammo=count(before.wall)+before.reserve
  expect(run.choices).toHaveLength(3)
  expect(run.choices).toContain(reward)
  run.choose(reward)
  const after=run.battle
  expect(count(after.wall)+after.reserve).toBe(ammo+(reward==='repair'?60:40))
  expect(after.gate).toBe(reward==='repair'?Math.min(before.gate+1,5):before.gate)
  if(reward==='bomb' || reward==='spring'){
    expect(after.wall.flat(2).filter(kind=>kind===reward)).toHaveLength(
      before.wall.flat(2).filter(kind=>kind===reward).length+4)
  }else if(reward!=='repair')expect(after.perks).toContain(reward)
}

function follow(b:Battle,combo=true){
  let aim:Road=1
  while(b.result==='playing' && b.seconds<90){
    // Retarget about every 0.63 s without adjusting depth or the source wall.
    if(b.frame%38===0)aim=b.enemies.slice().sort((a,b)=>b.progress-a.progress)[0]?.lane??1
    b.tick({aim,depth:.65,fire:true,combo:combo && b.enemies.length>=3 && !b.cooldown})
  }
}

test('满墙挂机或只按住一路连投都不能完成防守',()=>{
  for(const [index,schedule] of stages.entries()){
    for(const aim of [undefined,...roads]){
      const wall=index===3?expand(startingWall()):startingWall()
      const b=new Battle(wall,schedule)
      while(b.result==='playing' && b.seconds<90)b.tick({aim:aim??1,fire:aim!==undefined})
      expect(b.result,`第 ${index+1} 场，目标 ${aim??'挂机'}`).toBe('lost')
    }
  }
})

test('全部 12 种奖励搭配可连过四场，纯连投和抽底连投均可行',()=>{
  for(const combo of [true,false]){
    for(const first of ['shards','spring','repair'] as Reward[]){
      for(const second of ['double','salvage','bomb','repair'] as Reward[]){
        const run=new Campaign(second==='salvage'?44:45)
        for(let i=0;i<4;i++){
          follow(run.battle,combo)
          const route=`${first}/${second} 抽底=${combo} 第 ${i+1} 场`
          expect(run.battle.result,route).toBe('won')
          expect(run.battle.seconds,route).toBeLessThan(40)
          if(i===0)takeReward(run,first)
          if(i===1)takeReward(run,second)
          if(i===2)run.deploy(run.rebuild())
        }
        expect(run.cleared).toBe(true)
      }
    }
  }
})

test('漏掉攻城锤后仍可救回，工兵恢复一点耐久',()=>{
  const run=new Campaign()
  while(run.battle.gate===5 && run.battle.seconds<60){
    run.battle.tick({aim:2,fire:true})
  }
  expect(run.battle.gate).toBe(4)
  follow(run.battle)
  expect(run.battle.result).toBe('won')
  expect(run.battle.gate).toBeLessThan(5)
  takeReward(run,'repair')
})

test('战斗中不能重复领取奖励，重试与再重组不会重复结算战绩或丢失本场蓝图',()=>{
  const run=new Campaign(44)
  expect(()=>run.choose('repair')).toThrow()
  expect(()=>run.rebuild()).toThrow()
  follow(run.battle)
  run.choose('spring')
  const secondStart=structuredClone(run.battle.wall)
  expect(()=>run.choose('spring')).toThrow()
  for(let i=0;i<hz;i++)run.battle.tick({aim:2,fire:true})
  expect(run.battle.wall).not.toEqual(secondStart)
  run.retry()
  expect(run.battle.wall).toEqual(secondStart)
  expect(run.history).toHaveLength(1)
  expect(run.rewards).toEqual(['spring'])
  follow(run.battle)
  run.choose('salvage')
  follow(run.battle)
  const shop=run.rebuild()
  shop.swap({lane:0,col:0},{lane:1,col:6})
  run.deploy(shop)
  const opening=structuredClone(shop.wall)
  const hp=run.battle.gate
  while(run.battle.result==='playing' && run.battle.seconds<90)run.battle.tick({aim:1})
  expect(run.battle.result).toBe('lost')
  const next=run.rebuild()
  expect(next.wall).toEqual(opening)
  run.deploy(next)
  expect(run.battle.gate).toBe(hp)
  expect(run.battle.frame).toBe(0)
  expect(run.history).toHaveLength(3)
  expect(run.rewards).toEqual(['spring','salvage'])
})

import {score,summary} from '../src/siege/report'

test('同一奖励路线，连投可守住，重组后抽底可获 S。摘要仅含战斗信息',()=>{
  for(const strategy of [false,true]){
    const run=new Campaign(45)
    follow(run.battle,strategy)
    run.choose('shards')
    follow(run.battle,strategy)
    run.choose('double')
    follow(run.battle,strategy)
    const shop=run.rebuild()
    if(strategy)shop.arrange(shop.opening,['bomb','heavy','bomb','spring'])
    run.deploy(shop)
    follow(run.battle,strategy)
    expect(run.cleared).toBe(true)
    expect(score(run.battle).grade).toBe(strategy?'S':'B')
    const data=summary(run)
    expect(data.rounds).toHaveLength(4)
    expect(data.edits).toBe(strategy?1:0)
    expect(data.lastRound.combos).toHaveLength(run.battle.stats.combos)
    expect(data).not.toHaveProperty('seed')
  }
})

test('自愿摘要只导出预定义反馈和按秒计的汇总，旧战史无输入字段仍可用',()=>{
  const run=new Campaign()
  const b=run.battle
  b.tick({aim:1,fire:true})
  for(let i=0;i<60;i++)b.tick({aim:1})
  b.tick({aim:1,combo:true})
  expect(summary(run).rounds[0].controls).toEqual({firstThrow:0,firstCombo:1.02,firing:.02,empty:0,emptyCombo:0,coolingCombo:0})
  expect(summary(run,'source').helpWanted).toBe('source')
  expect(summary(run,'arbitrary text').helpWanted).toBeUndefined()
  expect(summary(run,'__proto__').helpWanted).toBeUndefined()
  follow(b)
  run.choose('spring')
  const raw=JSON.parse(run.snapshot())
  raw.history[0].controls.empty=1000001
  expect(()=>Campaign.resume(JSON.stringify(raw))).toThrow()
  delete raw.history[0].controls
  const older=Campaign.resume(JSON.stringify(raw)).run
  expect(summary(older).rounds[0].controls).toBeUndefined()
  expect(summary(older).rounds[1].controls?.firstThrow).toBeNull()
})
