import {roads,type Road} from '../core/types'
import type {Battle} from './battle'

// Keep the first lesson inside the real fight. The player can discover either
// attack first, pause, or ignore the cues without changing the wave schedule.
const lanes=['左路','中路','右路']
export function firstBattleHint(b:Battle,touch:boolean,aim:Road,held:boolean){
  const {combos,throws}=b.stats
  if(!b.enemies.length)return ''
  const front=b.enemies.reduce((a,e)=>a.progress>=e.progress?a:e)
  const road=lanes[front.lane]
  if(held&&!b.enemies.some(e=>e.lane===aim))return '这路已清空，拖到'+road+'继续连投'
  if(!throws&&!combos)return (touch?'按住':'按住左键瞄准')+road+'敌群，拖动连投'
  if(!throws)return '抽底成功！'+(touch?'按住敌阵':'按住左键')+'扫射剩余敌人'
  if(!combos){
    const group=roads.find(lane=>b.enemies.filter(e=>e.lane===lane).length>=3)
    const lane=group??b.enemies.find(e=>e.kind==='ram')?.lane??front.lane
    return '瞄准'+lanes[lane]+'，'+(touch?'点「抽底」':'按空格')+'打出整垛'
  }
  if(b.seconds<12&&b.lastCombo&&b.cooldown>2)return '两招都学会了！冷却时仍可连投'
  return ''
}
