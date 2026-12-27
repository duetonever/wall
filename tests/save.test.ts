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
