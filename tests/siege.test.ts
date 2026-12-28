import {expect, test} from 'vitest'
import {startingWall, take, count} from '../src/siege/wall'

test('开局 72 砖。连投取内垛顶，抽底拿外垛，残垛只扣一次',()=>{
  const wall=startingWall()
  expect(count(wall)).toBe(72)
  expect(take(wall,1,'single')).toMatchObject({stack:0, bricks:['heavy']})
  expect(take(wall,1,'combo')).toMatchObject({stack:5, bricks:['heavy','bomb','stone','heavy']})
  for(let i=0;i<4;i++) take(wall,1,'combo')
  expect(take(wall,1,'combo')?.bricks).toEqual(['stone','stone','stone'])
  expect(take(wall,1,'single')).toBeUndefined()
  expect(count(wall)).toBe(48)
})

import {Battle, type Spawn} from '../src/siege/battle'
import {type Wall} from '../src/siege/wall'
const dummies:Spawn[]=[0,1,2,3,4].map(i=>({time:0,lane:1,kind:'skull',progress:.72-.13*i,offset:0}))
test('准星掠过空路不耗砖，持续按住在 1 秒内发射三次，松手即停',()=>{
  const b=new Battle(startingWall(),dummies)
  b.tick({aim:0,fire:true})
  expect(count(b.wall)).toBe(72)
  for(let i=0;i<60;i++)b.tick({aim:1,fire:true})
  expect(b.stats.throws).toBe(3)
  for(let i=0;i<20;i++)b.tick({aim:1})
  expect(b.stats.kills).toBe(5) // first heavy penetrates three
  expect(b.result).toBe('won')
  expect(count(b.wall)).toBe(69)
})

import {type Stack} from '../src/siege/wall'
test('同四砖换底座改变实战效果，右键四秒冷却不吞连发',()=>{
  function fire(bricks:Stack) {
    const wave:Spawn[]=[...dummies.map((d):Spawn=>({...d, kind:'ram'})),{...dummies[0],lane:0}]
    const b=new Battle([[bricks],[],[]],wave)
    b.tick({aim:1,combo:true,fire:true})
    for(let i=0;i<36;i++)b.tick({aim:1,combo:true})
    expect(b.stats.combos).toBe(1)
    expect(b.stats.throws).toBe(0)
    expect(b.enemies.some(e=>e.lane===0)).toBe(false)
    return b
  }
  const piercing=fire(['heavy','bomb','bomb','spring'])
  expect(piercing.stats.explosions).toBe(2)
  expect(piercing.enemies.filter(e=>e.hp<4).length+5-piercing.enemies.length).toBeGreaterThanOrEqual(3)
  const shock=fire(['bomb','heavy','bomb','spring'])
  expect(shock.stats.explosions).toBe(3) // two on the main lane, one on the bounce
  expect(shock.enemies.some(e=>e.stun>0)).toBe(true)
  const b=new Battle(startingWall(),dummies)
  b.tick({aim:1,combo:true,fire:true})
  b.tick({aim:1,combo:true,fire:true})
  expect(b.stats).toMatchObject({combos:1,throws:1})
  expect(count(b.wall)).toBe(67)
})

test('骷髅撞掉外垛顶，攻城锤撞掉残垛。空路扣耐久，全空还能用投石索',()=>{
  const line:Spawn[]=Array.from({length:7},(_,i)=>({...dummies[0],progress:1,kind:i===1?'ram':'skull'}))
  const b=new Battle([[],[['stone','bomb','stone','heavy']],[]],line)
  b.tick({aim:0})
  expect(b.stats.lost).toBe(4)
  expect(b.gate).toBe(0)
  expect(b.result).toBe('lost')
  const last=new Battle([[],[],[]],dummies.slice(0,1))
  for(let i=0;i<40;i++)last.tick({aim:1,fire:true})
  expect(last.result).toBe('won')
  expect(last.stats.sling).toBe(1)
})

import {supply, upgrade, restock, expand} from '../src/siege/wall'
test('补给先补最薄的墙，溢出全部进备用。拿到的弹簧随本章优先上外垛，章末蓝图仍有',()=>{
  const wall=startingWall(),blueprint=startingWall()
  for(let i=0;i<6;i++)take(wall,2,'combo')
  let reserve=supply(wall,40)
  expect(count(wall)).toBe(72)
  expect(reserve).toBe(16)
  upgrade(wall,'spring',4)
  upgrade(blueprint,'spring',4)
  expect(wall[0][5]).toContain('spring')
  take(wall,0,'combo')
  reserve=restock(wall,0,5,reserve)
  expect(reserve).toBe(12)
  expect(count(wall)).toBe(72)
  const next=expand(blueprint)
  expect(count(next)).toBe(84)
  expect(next.flat(2).filter(x=>x==='spring')).toHaveLength(4)
  expect(blueprint.flat(2)).toHaveLength(72)
})

test('奖励立即改变打法，碎石阵加追击，双投不耗第二块，回收架六杀回一砖',()=>{
  const b=new Battle(startingWall(),Array.from({length:22},(_,i)=>({...dummies[0],progress:.84-i*.04})),5,0,['shards','double','salvage'])
  for(let i=0;i<110;i++) b.tick({aim:1,combo:i===0,fire:true})
  expect(b.stats.kills).toBeGreaterThanOrEqual(6)
  expect(b.stats.echoes).toBe(1)
  expect(b.stats.recovered).toBe(2)
  expect(b.effects.filter(e=>e.kind==='chip').length).toBe(4)
  expect(count(b.wall)+b.reserve).toBe(65)
})

import {Workshop} from '../src/siege/workshop'
test('重组支持整垛、单砖、配方复制与撤销。库存不变，试射不会用掉改好的城墙',()=>{
  const base=expand(startingWall()), workshop=new Workshop(base)
  const inventory=base.flat(2).sort()
  workshop.swap({lane:1,col:6},{lane:0,col:0})
  expect(workshop.wall[0][0]).toEqual(base[1][6])
  workshop.swap({lane:0,col:0,row:0},{lane:0,col:0,row:1})
  expect(workshop.wall[0][0][0]).toBe('bomb')
  workshop.undo()
  expect(workshop.wall[0][0]).toEqual(base[1][6])
  const plan:Stack=['heavy','bomb','bomb','spring']
  expect(workshop.arrange({lane:1,col:6},plan)).toEqual([])
  expect(workshop.wall[1][6]).toEqual(plan)
  expect(workshop.wall.flat(2).sort()).toEqual(inventory)
  expect(workshop.arrange({lane:0,col:6},['spring','spring','spring','spring'])).toHaveLength(3) // 中路首发的弹簧不可外借
  expect(workshop.wall[1][6]).toEqual(plan)
  const trial=workshop.trial({lane:1,col:6})
  expect(trial.flights[0].load.bricks).toEqual(plan)
  expect(workshop.wall.flat(2).sort()).toEqual(inventory)
  workshop.reset()
  expect(workshop.wall).toEqual(base)
})

import {Campaign} from '../src/siege/campaign'
import {type Road} from '../src/core/types'
function fight(b:Battle){
  for(let i=0;i<80*60 && b.result==='playing';i++){
    const foe=b.enemies.slice().sort((a,b)=>b.progress-a.progress)[0]
    const aim:Road=foe?.lane??1
    b.tick({aim,fire:true,combo:b.enemies.length>=3 && !b.cooldown})
  }
  expect(b.result).toBe('won')
}
test('连续四场共用奖励，打赢第三场获得 84 块，第四场能用玩家刚砌的第一炮',()=>{
  const run=new Campaign(45)
  expect(run.choices).toEqual([])
  fight(run.battle)
  const ammo=count(run.battle.wall)+run.battle.reserve
  expect(run.choices.length).toBe(3)
  run.choose('spring')
  expect(count(run.battle.wall)+run.battle.reserve).toBe(ammo+40)
  expect(run.battle.wall.flat(2).filter(b=>b==='spring').length).toBe(4)
  fight(run.battle)
  run.choose('double')
  expect(run.stage).toBe(2)
  fight(run.battle)
  const shop=run.rebuild()
  expect(count(shop.wall)).toBe(84)
  const plan:Stack=['bomb','heavy','bomb','spring']
  shop.arrange({lane:1,col:6},plan)
  run.deploy(shop)
  const final=run.battle
  final.locked=1
  final.tick({aim:1,combo:true})
  expect(final.flights[0].load.bricks).toEqual(plan)
  expect(final.perks).toContain('double')
  fight(final)
  expect(run.cleared).toBe(true)
})

test('准星能锁定同一排左右不同敌人，重压一条路不能让其他攻城锤自行消失',()=>{
  const b=new Battle(startingWall(),[{...dummies[0],offset:-1},{...dummies[0],offset:1},{...dummies[0],kind:'ram',lane:0,progress:1}])
  b.tick({aim:1,depth:.72,offset:1.1,fire:true})
  expect(b.flights[0].target.offset).toBe(1)
  expect(b.enemies.find(e=>e.kind==='ram')?.progress).toBeLessThan(1)
})

test('抽底战报单独统计主弹、追加爆炸、碎片和跳弹，不计入紧随其后的连投',()=>{
  const wall:Wall=[[['heavy','bomb','stone','spring']],[],[['stone','stone']]]
  const b=new Battle(wall,[...dummies,{...dummies[0],lane:0}])
  b.tick({aim:1,combo:true})
  for(let i=0;i<30;i++)b.tick({aim:1,fire:true})
  expect(b.lastCombo).toMatchObject({name:'穿甲连爆',kills:5,damage:5})
  expect(b.stats.kills).toBe(6)
})

test('双投长局清理历史效果，同时保留未来触发的跳弹',()=>{
  const b=new Battle(startingWall(),Array.from({length:90},(_,i)=>({...dummies[0],time:i*.65,progress:0})),5,0,['double'])
  b.effects.push({kind:'jump',frame:140,at:dummies[0]},{kind:'chip',frame:0,at:dummies[0]})
  let peak=0
  for(let i=0;i<3600 && b.result==='playing';i++){
    b.tick({aim:1,fire:true,combo:i%240===0})
    peak=Math.max(peak,b.effects.length)
    if(i===100)expect(b.effects.map(x=>x.kind)).toContain('jump')
    if(b.effects.some(x=>b.frame-x.frame>90))throw Error('滞留历史效果')
  }
  expect(b.frame).toBeGreaterThan(1000)
  expect(peak).toBeLessThan(40)
})

test('多列城墙优先从内垛借材，不抽走首发或锁定垛，预览与提交一致',()=>{
  const base=expand(startingWall())
  for(const line of base)line.unshift(['stone','stone','stone','stone'])
  const shop=new Workshop(base)
  const left=shop.setFirst({lane:0,col:7})
  const locked={lane:0,col:6} as const
  shop.toggleLock(locked)
  const dest={lane:1,col:7} as const
  const plan:Stack=['heavy','bomb','bomb','spring']
  const {borrowed,wall}=shop.preview(dest,plan)
  expect(left.col).toBe(7)
  expect(borrowed).toEqual([{lane:1,col:6}])
  expect(shop.wall).toEqual(base)
  expect(shop.arrange(dest,plan)).toEqual([])
  expect(shop.wall).toEqual(wall)
  expect(shop.wall[0]).toEqual(base[0])
  expect(shop.arrange(dest,['spring','spring','stone','stone'])).toEqual(['spring'])
  expect(shop.wall).toEqual(wall)
  shop.undo()
  expect(shop.wall).toEqual(base)
  shop.undo()
  expect(shop.protected(locked)).toBe(false)
  shop.undo()
  expect(shop.first).toBe(1)
})

test('敌潮进度区分未入场、场上、击破和撞墙离场的敌人',()=>{
  const b=new Battle(startingWall(),[{...dummies[0],progress:1},{...dummies[1],time:1}])
  b.tick({aim:1})
  expect([b.arrived,b.remaining,b.stats.kills]).toEqual([1,1,0])
  while(b.frame<=60)b.tick({aim:1,fire:true})
  expect([b.arrived,b.remaining]).toEqual([2,1])
  for(let i=0;i<30;i++)b.tick({aim:1})
  expect([b.arrived,b.remaining,b.stats.kills]).toEqual([2,0,1])
})

test('多靶场实射对比同阵型首发，按存活目标累计有效震晕秒数',()=>{
  const shop=new Workshop(expand(startingWall()))
  const dest={lane:0,col:6} as const
  shop.arrange(dest,['bomb','heavy','heavy','spring'])
  const before=structuredClone(shop.wall)
  for(const kind of ['group','guards','rams','king'] as const){
    const shot=shop.trial(dest,kind,2)
    expect(shot.flights[0].target.lane).toBe(2)
    for(let i=0;i<30;i++)shot.tick({aim:2})
    const {current,baseline}=shop.compare(dest,kind,2)
    expect(current.damage).toBe(shot.stats.damage)
    expect(current.kills).toBe(shot.stats.kills)
    if(kind==='king'){
      expect(current).toEqual({damage:2,kills:0,stun:1.6})
      expect(baseline).toEqual({damage:3,kills:0,stun:.8})
    }
    expect(shop.wall).toEqual(before)
  }
})

import {book,decode,encode,recipeId,description} from '../src/siege/recipe'
test('图鉴去重上层排列，配方码保留顺序，只接受已知版本四块砖',()=>{
  expect(new Set(book.map(recipeId)).size).toBe(80)
  for(const stack of book)expect(decode(encode(stack))).toEqual(stack)
  expect(decode('W1-重火火弹')).toEqual(['heavy','bomb','bomb','spring'])
  for(const code of ['W2-重火火弹','W1-重火火','W1-重火火弹重','W1-重火火冰','<b>']){
    expect(decode(code)).toBeUndefined()
  }
  expect(description(['heavy','heavy','heavy','spring'])).toContain('首个目标震晕 1.6 秒')
})

test('盾墙挡一次普通投石，可由重砖或组合直接击破',()=>{
  const target:Spawn={...dummies[0],kind:'guard',shield:true}
  for(const kind of ['stone','heavy'] as const){
    const b=new Battle([[],[[kind,'stone',kind]],[]],[target])
    for(let i=0;i<20;i++)b.tick({aim:1,fire:true})
    expect(b.stats.damage).toBe(kind==='stone'?0:2)
    if(kind==='stone')expect(b.enemies[0].shield).toBe(false)
  }
  const b=new Battle([[],[['stone','stone']],[]],[target])
  for(let i=0;i<25;i++)b.tick({aim:1,combo:true})
  expect(b.stats.damage).toBe(2)
})

import {firstBattleHint,threatHint} from '../src/siege/coaching'
import {pointOnLane,project,setPortraitView,viewMetrics} from '../src/siege/boardScene'

test('首战提示跟随实战操作，先抽底或先连投都能学另一招，且与锁定路一致',()=>{
  for(const combo of [true,false]){
    const b=new Campaign().battle
    b.tick({aim:1})
    expect(firstBattleHint(b,true,1,false)).toContain('中路')
    b.locked=0
    expect(firstBattleHint(b,true,1,false)).toContain('已锁定左路取砖')
    b.locked=undefined
    b.tick({aim:1,combo,fire:!combo})
    expect(firstBattleHint(b,true,1,false)).toContain(combo?'按住敌阵':'点「抽底」')
    expect(firstBattleHint(b,false,1,false)).toContain(combo?'左键':'空格')
    b.tick({aim:1,combo:!combo,fire:combo})
    for(let i=0;i<24;i++)b.tick({aim:1})
    expect(firstBattleHint(b,true,1,false)).toContain('冷却')
    b.enemies=b.enemies.filter(e=>e.lane===2)
    expect(firstBattleHint(b,true,1,true)).toContain('拖到右路')
  }
})

test('余敌、击破、撞墙漏过三数严格对账，破城震荡波保护后排不连秒，首领半血触发二阶段',()=>{
  const b=new Battle([[['stone']],[],[]],[
    {time:0,lane:0,kind:'skull',progress:1,offset:0},
    {time:0,lane:1,kind:'runner',progress:1,offset:0},
    {time:0,lane:1,kind:'runner',progress:.85,offset:0},
    {time:0,lane:2,kind:'king',progress:.5,offset:0},
  ])
  b.tick({aim:2})
  // Lane 0 skull crashes wall (-1 brick); Lane 1 front runner breaches empty gate (-1 gate) and pushes trailing runner back
  expect(b.crashed).toBe(2)
  expect(b.laneStats[0]).toEqual({crashed:1,lost:1,breaches:0})
  expect(b.laneStats[1]).toEqual({crashed:1,lost:0,breaches:1})
  expect(b.gate).toBe(4)
  const trailing=b.enemies.find(e=>e.lane===1)!
  expect(trailing.progress).toBeLessThan(.75)
  expect(trailing.stun).toBeGreaterThan(0)
  // Accounting invariant: remaining + kills + crashed === total scheduled
  expect(b.remaining+b.stats.kills+b.crashed).toBe(b.schedule.length)

  // Boss phase 2 at <= 50% HP triggers stagger + phase effect once
  const king=b.enemies.find(e=>e.kind==='king')!
  king.hp=12
  b.wall[2]=[['heavy','stone','stone','stone']]
  b.locked=2
  b.tick({aim:2,combo:true})
  for(let i=0;i<30;i++)b.tick({aim:2})
  expect(b.bossPhase2).toBe(true)
  expect(b.effects.some(e=>e.kind==='phase')).toBe(true)

  // Threat hint highlights approaching ram with exact lane and HP
  const ramBattle=new Battle(startingWall(),[{time:0,lane:0,kind:'ram',progress:.62,offset:0}])
  ramBattle.tick({aim:1})
  expect(threatHint(ramBattle)).toContain('左路攻城锤')
  expect(threatHint(ramBattle)).toContain('4/4')
})

test('竖屏相机裁剪海洋边距后三路投影与触屏坐标保持严格一致',()=>{
  setPortraitView(true)
  expect(viewMetrics().portrait).toBe(true)
  for(const lane of [0,1,2] as const){
    const pt=project({lane,progress:.5,offset:0})
    expect(pointOnLane(pt.x,pt.y).aim).toBe(lane)
    // Legacy normalized lane centers from smoke tests also map to the exact lane
    const legacyX=0.5+(lane-1)*6.3/26
    expect(pointOnLane(legacyX,0.33).aim).toBe(lane)
  }
  setPortraitView(false)
  expect(viewMetrics().portrait).toBe(false)
})

test('十分钟稀疏来敌，投石索接班后特效与飞行物仍只保留短时窗口',()=>{
  const schedule:Spawn[]=Array.from({length:461},(_,i)=>({
    kind:'skull',lane:1,progress:0,offset:0,time:i*1.31
  }))
  const b=new Battle(startingWall(),schedule,5,0,['double'])
  let effects=0,flights=0
  while(b.result==='playing'&&b.seconds<620){
    b.tick({aim:1,fire:true,combo:!b.cooldown&&b.seconds<45})
    effects=Math.max(effects,b.effects.length)
    flights=Math.max(flights,b.flights.length)
  }
  expect(b.result).toBe('won')
  expect(b.seconds).toBeGreaterThan(600)
  expect(b.stats.sling).toBeGreaterThan(300)
  expect(b.stats.kills).toBe(schedule.length)
  expect(effects).toBeLessThan(20)
  expect(flights).toBeLessThanOrEqual(3)
  expect(b.volleys.length).toBeLessThanOrEqual(12)
})
