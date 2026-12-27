import {expect,test} from 'vitest'
import {Campaign} from '../src/siege/campaign'
import {Records} from '../src/siege/records'

function store(){
  const data=new Map<string,string>()
  const records=new Records(()=>({
    getItem:key=>data.get(key)??null,
    setItem:(key,value)=>{data.set(key,value)}
  }))
  return {data,records}
}
function finish(day:number,kills:number,code='W1-重火火弹'){
  const run=new Campaign(day,true)
  run.battle.result='won'
  run.battle.bestCombo=kills
  run.battle.volleys.push(code)
  return run
}

test('按日期比较，低分不能覆盖纪录，残垛不能用作配方，最近 30 日有界',()=>{
  const {data,records}=store()
  expect(records.finish(new Campaign(30,true))).toBeUndefined()
  expect(records.finish(finish(30,3))?.best.points).toBe(84)
  expect(records.finish(finish(30,2))?.best.points).toBe(84)
  expect(records.finish(finish(30,4,'W1-石'))).toMatchObject({previous:84,best:{points:92}})
  expect(records.find(finish(30,0))?.opening).toBeUndefined()
  expect(records.find(finish(31,0))).toBeUndefined()
  for(let i=31;i<61;i++)records.finish(finish(i,1))
  expect(records.find(finish(30,0))).toBeUndefined()
  expect(records.find(finish(60,0))?.opening).toBe('W1-重火火弹')
  expect(data.size).toBe(1)
  expect(JSON.parse([...data.values()][0])).toHaveLength(30)
})

test('同奖励路线只记最高分，不影响存档；损坏或不可写时不覆盖',()=>{
  const {data,records}=store()
  const run=new Campaign()
  run.stage=3
  run.rewards=['shards','double']
  run.battle.result='won'
  run.battle.bestCombo=5
  const before=run.snapshot()
  expect(records.finish(run)?.best.points).toBe(100)
  expect(run.snapshot()).toBe(before)
  run.rewards=['spring','double']
  expect(records.find(run)).toBeUndefined()
  const key=[...data.keys()][0]
  for(const bad of ['{','null','[{"route":"shards-double","points":61,"opening":"<b>"}]']){
    data.set(key,bad)
    expect(records.finish(run)).toBeUndefined()
    expect(data.get(key)).toBe(bad)
  }
  expect(new Records(()=>{throw Error('disabled')}).finish(run)).toBeUndefined()
})
