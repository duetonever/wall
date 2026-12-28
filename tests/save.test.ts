import {expect,test} from 'vitest'
import {Campaign} from '../src/siege/campaign'
import {SaveSlot} from '../src/siege/storage'

function win(run:Campaign){
  const b=run.battle
  while(b.result==='playing'&&b.seconds<90){
    const aim=b.enemies.slice().sort((a,b)=>b.progress-a.progress)[0]?.lane??1
    b.tick({aim,fire:true,combo:b.enemies.length>=3&&!b.cooldown})
  }
  expect(b.result).toBe('won')
}

test('每次领奖后恢复开战前的墙体、备用砖、奖励、种子和蓝图',()=>{
  let run=new Campaign(44)
  for(const reward of ['spring','salvage'] as const){
    win(run)
    run.choose(reward)
    const expected=structuredClone(run.battle.wall)
    run.battle.tick({aim:1,combo:true})
    const {run:next}=Campaign.resume(run.snapshot())
    expect(next.battle.wall).toEqual(expected)
    expect(next.history).toEqual(run.history)
    expect(next.battle.frame).toBe(0)
    expect(next.seed).toBe(44)
    expect(next.battle.perks).toEqual(run.battle.perks)
    run=next
  }
  win(run)
  const base=run.rebuild()
  run.deploy(base)
  const shop=run.rebuild()
  shop.setFirst({lane:0,col:1})
  shop.toggleLock({lane:2,col:0})
  const restored=Campaign.resume(run.snapshot(shop))
  expect(restored.shop?.original).toEqual(base.wall)
  expect(restored.shop?.wall).toEqual(shop.wall)
  expect(restored.shop?.locks).toEqual(['2,0'])
  restored.run.deploy(restored.shop!)
  const deployed=Campaign.resume(restored.run.snapshot())
  expect(deployed.shop).toBeUndefined()
  expect(deployed.run.first).toEqual(0)
  expect(deployed.run.rebuild().locks).toEqual(['2,0'])
  expect(deployed.run.battle.wall).toEqual(shop.wall)
  expect(deployed.run.history).toHaveLength(3)
  win(deployed.run)
})

test('损坏、未来版本和跨标签更新的进度保持原样',()=>{
  const fresh=new Campaign().snapshot()
  const invalid=JSON.parse(fresh)
  invalid.checkpoint.wall[0][0][0]='unknown'
  let raw:string|null=null
  const store={getItem:()=>raw,setItem:(_:string,value:string)=>{raw=value}}
  for(const original of ['{','{"version":2}',JSON.stringify(invalid),fresh.replace('"gate":5','"gate":0')]){
    raw=original
    const slot=new SaveSlot(()=>store)
    expect(slot.read()).toBeUndefined()
    slot.write(fresh)
    expect(slot.warning).toBeTruthy()
    expect(raw).toBe(original)
  }
  raw=null
  const slot=new SaveSlot(()=>store)
  slot.read()
  raw='updated elsewhere'
  slot.write(fresh)
  expect(raw).toBe('updated elsewhere')
  const blocked=new SaveSlot(()=>{throw Error('blocked')})
  blocked.read()
  blocked.write(fresh)
  expect(blocked.warning).toBeTruthy()
})

test('领奖前和进工坊前刷新，保留结算且同一奖励不能领两次',()=>{
  let run=new Campaign(44)
  for(const reward of ['spring','salvage',undefined] as const){
    win(run)
    const before=run.battle
    const raw=run.snapshot()
    run=Campaign.resume(raw).run
    expect(run.battle.result).toBe('won')
    expect(run.battle.wall).toEqual(before.wall)
    expect(run.battle.stats).toEqual(before.stats)
    expect(run.battle.gate).toBe(before.gate)
    expect(run.battle.reserve).toBe(before.reserve)
    for(const patch of [{gate:0},{reserve:199},{stats:{}},{wall:[]}]){
      const invalid=JSON.parse(raw)
      Object.assign(invalid.victory,patch)
      expect(()=>Campaign.resume(JSON.stringify(invalid))).toThrow()
    }
    if(reward){
      run.choose(reward)
      expect(()=>run.choose(reward)).toThrow()
    }else run.deploy(run.rebuild())
    expect(JSON.parse(run.snapshot())).not.toHaveProperty('victory')
  }
  expect(run.history).toHaveLength(3)
  expect(run.rewards).toEqual(['spring','salvage'])
  win(run)
  expect(Campaign.resume(run.snapshot()).run.battle.result).toBe('playing')
})

test('每日工坊刷新可撤销最近 12 步，完整还原入坊蓝图，损坏历史不覆盖',()=>{
  const run=new Campaign(20700,true)
  const start=run.rebuild()
  start.setFirst({lane:2,col:0})
  start.toggleLock({lane:0,col:1})
  run.deploy(start)
  const shop=run.rebuild()
  shop.swap({lane:0,col:0,row:0},{lane:0,col:0,row:1})
  expect(shop.history).toHaveLength(0)
  for(let i=0;i<110;i++)shop.toggleLock({lane:1,col:i%8})
  expect(shop.history).toHaveLength(100)
  shop.setFirst({lane:0,col:6})
  const changed=structuredClone(shop.wall)
  shop.reset()
  expect(shop.wall).toEqual(start.wall)
  expect(shop.first).toBe(2)
  expect(shop.locks).toEqual(start.locks)
  const raw=run.snapshot(shop)
  expect(raw.length).toBeLessThan(25000)
  const saved=Campaign.resume(raw).shop!
  expect(saved.history).toHaveLength(12)
  saved.undo()
  expect(saved.first).toBe(0)
  expect(saved.wall).toEqual(changed)
  expect(saved.locks).not.toEqual(start.locks)
  const broken=JSON.parse(raw)
  broken.draft.undo[0].wall[0][0].pop()
  expect(()=>Campaign.resume(JSON.stringify(broken))).toThrow()
})

test('未作修改时也发现另一页更新，不用等到下一次编辑',()=>{
  const raw=new Campaign().snapshot()
  let value=raw
  const slot=new SaveSlot(()=>({getItem:()=>value,setItem:()=>{throw Error('unexpected')}}))
  slot.read()
  value=new Campaign(43).snapshot()
  slot.check()
  expect(slot.warning).toContain('其他页面')
  slot.write(raw)
  expect(value).toEqual(new Campaign(43).snapshot())
})

test('结构战役使用关卡模板与波次，v1 存档按需附加并恢复结构字段',()=>{
  const legacy=JSON.parse(new Campaign().snapshot())
  expect(legacy.version).toBe(1)
  expect(legacy).not.toHaveProperty('template')
  expect(legacy).not.toHaveProperty('structuralMode')

  const run=new Campaign(45,false,true)
  expect(run.template).toBe('overhang_trap')
  expect(run.battle.template).toBe(run.template)
  expect(run.battle.structuralMode).toBe(true)
  expect(run.battle.reserve).toBe(2)
  const data=JSON.parse(run.snapshot())
  expect(data).toMatchObject({version:1,template:run.template,structuralMode:true})
  const restored=Campaign.resume(JSON.stringify(data)).run
  expect(restored.template).toBe(run.template)
  expect(restored.battle.template).toBe(run.template)
  expect(restored.battle.structuralMode).toBe(true)
  expect(restored.battle.reserve).toBe(2)
  expect(restored.battle.schedule).toEqual(run.battle.schedule)

  // Stage 3 deploy in structuralMode retains Math.min(30, battle.reserve + 4) and validates cleanly on resume.
  restored.battle.result='won'
  restored.choose('shards')
  restored.battle.result='won'
  restored.choose('double')
  restored.battle.result='won'
  restored.battle.reserve=5
  const shop=restored.rebuild()
  restored.deploy(shop)
  expect(restored.battle.reserve).toBe(9)
  const stage4=Campaign.resume(restored.snapshot()).run
  expect(stage4.battle.reserve).toBe(9)
})
