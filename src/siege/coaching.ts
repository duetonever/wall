import {roads,type Road} from '../core/types'
import type {Battle} from './battle'

const lanes=['左路','中路','右路']

export type TutorialStep='pull_keystone'|'fire_ballista'|'observe_and_defend'|'done'

export interface TutorialStatus{
  active:boolean
  step:TutorialStep
  text:string
  softSlowMo:boolean
}

/**
 * Interactive 3-step micro-tutorial for Stage 1 first-person tactical siege.
 * Non-blocking: auto-advances on real actions and auto-releases soft slow-mo after 6s real time.
 */
export class TutorialDirector{
  enabled=false
  dismissed=false
  step:TutorialStep='pull_keystone'
  private slowStartedAt=0
  private slowExpired=false
  private completeAt=0

  start(enabled:boolean){
    this.enabled=enabled
    this.dismissed=false
    this.step=enabled?'pull_keystone':'done'
    this.slowStartedAt=0
    this.slowExpired=false
    this.completeAt=0
  }

  dismiss(){
    this.dismissed=true
    this.step='done'
  }

  update(b:Battle,nowMs:number):TutorialStatus{
    if(!this.enabled||this.dismissed||this.step==='done'){
      return {active:false,step:'done',text:'',softSlowMo:false}
    }

    if(this.step==='pull_keystone'){
      const midGuardsGone=b.arrived>4&&!b.enemies.some(e=>e.lane===1&&e.kind==='guard')
      if(b.tacticalStats.collapses>0||b.pendingCollapses.length>0||midGuardsGone){
        this.step='fire_ballista'
        this.slowStartedAt=0
        this.slowExpired=false
      }else{
        const midHold=b.enemies.some(e=>e.lane===1&&e.kind==='guard'&&e.phase==='hold')
        const midClose=b.enemies.some(e=>e.lane===1&&e.kind==='guard'&&e.progress>=.62)
        if(midHold&&!this.slowExpired){
          if(!this.slowStartedAt)this.slowStartedAt=nowMs
          if(nowMs-this.slowStartedAt>6000)this.slowExpired=true
        }
        return {
          active:true,
          step:'pull_keystone',
          text:midHold
            ?'演练 1/3 · 盾阵已在墙脚结阵！对准中路【金色楔石】点左键外塌砸敌（按 C 探头可俯瞰）'
            :midClose
              ?'演练 1/3 · 准备抽掉中路【金色楔石】，等盾阵靠墙即可整排砸扁（左上小地图可见敌情）'
              :'演练 1/3 · 观察左上小地图与石墩观察窗，敌人正从中路逼近',
          softSlowMo:midHold&&!this.slowExpired
        }
      }
    }

    if(this.step==='fire_ballista'){
      if(b.tacticalStats.weaponKills>0||b.weaponReady.ballista>b.frame){
        this.step='observe_and_defend'
        this.completeAt=nowMs+5000
      }else{
        const ballista=b.getGapWeapons(1).find(w=>w.weapon==='ballista')
        const unlocked=!!ballista?.unlocked
        const ranged=b.enemies.some(e=>e.lane===1&&(e.kind==='mantlet'||e.kind==='sapper'))
        return {
          active:true,
          step:'fire_ballista',
          text:unlocked
            ?ranged
              ?'演练 2/3 · 缺口已解锁【2 床弩】！瞄准中路按右键或 F 贯穿工兵与盾车'
              :'演练 2/3 · 缺口已解锁【2 床弩】！按右键或 F 即可透过枪眼射击'
            :'演练 2/3 · 再撬开 1 块中路塞砖露出竖向枪眼，即可解锁【2 床弩】',
          softSlowMo:false
        }
      }
    }

    if(this.step==='observe_and_defend'){
      if(nowMs>=this.completeAt){
        this.step='done'
        return {active:false,step:'done',text:'',softSlowMo:false}
      }
      return {
        active:true,
        step:'observe_and_defend',
        text:'演练完成！按 C 越墙探头 · 按 Tab 战术俯视防两翼 · 缺口过大按 R 补墙',
        softSlowMo:false
      }
    }

    return {active:false,step:'done',text:'',softSlowMo:false}
  }
}

export function firstBattleHint(b:Battle,touch:boolean,aim:Road,held:boolean){
  const {combos,throws}=b.stats
  if(!b.enemies.length)return ''
  const front=b.enemies.reduce((a,e)=>a.progress>=e.progress?a:e)
  const road=lanes[front.lane]
  const ram=b.enemies.find(e=>e.kind==='ram')
  if(held&&!b.enemies.some(e=>e.lane===aim))return '这路已清空，拖到'+road+'继续连投'
  if(!throws&&!combos){
    const src=b.locked!==undefined?'已锁定'+lanes[b.locked]+'取砖 · ':''
    return src+(touch?'按住':'按住左键瞄准')+road+'敌群，拖动连投'
  }
  if(!throws)return '抽底成功！'+(touch?'按住敌阵':'按住左键')+'扫射剩余敌人'
  if(!combos){
    const group=roads.find(lane=>b.enemies.filter(e=>e.lane===lane).length>=3)
    const lane=ram?.lane??group??front.lane
    return '瞄准'+lanes[lane]+(ram?'攻城锤':'敌群')+'，'+(touch?'点「抽底」':'按空格')+'打出整垛齐射'
  }
  if(b.seconds<12&&b.lastCombo&&b.cooldown>2)return '两招都学会了！冷却时仍可连投'
  if(b.locked!==undefined&&b.seconds<16)return '已锁'+lanes[b.locked]+'取砖，准星仍可支援'+road
  return ''
}

export function threatHint(b:Battle){
  if(!b.enemies.length)return ''
  const intruder=b.enemies.find(e=>e.phase==='inside')
  if(intruder)return lanes[intruder.lane]+'快兵突入马道！转身左键清剿！'
  const holdGuards=roads
    .map(lane=>({lane,count:b.enemies.filter(e=>e.lane===lane&&e.kind==='guard'&&e.phase==='hold').length}))
    .sort((a,c)=>c.count-a.count)[0]
  if(holdGuards&&holdGuards.count>=2)return lanes[holdGuards.lane]+'盾阵×'+holdGuards.count+' 墙脚结阵 · 抽楔石外塌砸扁'
  const ram=b.enemies.filter(e=>e.kind==='ram').sort((a,c)=>c.progress-a.progress)[0]
  if(ram&&ram.progress>.48)return lanes[ram.lane]+'攻城锤（'+ram.hp+'/4 血）逼近'
  const engineer=b.enemies.find(e=>(e.kind==='sapper'||e.kind==='mantlet')&&e.phase==='hold')
  if(engineer)return lanes[engineer.lane]+(engineer.kind==='sapper'?'工兵':'盾车')+'拆墙中 · 借缺口床弩点杀'
  const urgent=b.enemies.filter(e=>e.progress>.76&&!e.stun).sort((a,c)=>c.progress-a.progress)[0]
  if(urgent&&urgent.kind!=='king')return lanes[urgent.lane]+'敌军即将贴墙！'
  return ''
}
