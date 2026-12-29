import {roads,type Road} from '../core/types'
import {Battle, type BattleOptions, type Perk} from './battle'
import {count,expand, startingWall, supply, upgrade, type Wall} from './wall'
import {Workshop,type Blueprint} from './workshop'
import {dailyStage,dailyWall} from './daily'
import {stages,fpsStages,stageTemplates} from './stages'
import {ELEMENT_NAMES, TEMPLATE_NAMES, type Element, type TemplateId} from './contracts'

export type Reward=Perk|'spring'|'bomb'|'repair'
interface Checkpoint {wall:Wall; gate:number; reserve:number; perks:Perk[]}

// A battle may consume the entire live wall. Only changes to the blueprint
// (special brick awards and workshop moves) carry over across chapters.
export class Campaign {
  stage=0
  edits=0
  first:Road=1
  locks:string[]=[]
  template:TemplateId='standard'
  elements:Record<string,Element>={}
  history:(Battle['stats']&{controls?:Battle['controls']})[]=[]
  rewards:Reward[]=[]
  private blueprint=startingWall()
  private checkpoint:Checkpoint={wall:this.blueprint,gate:5,reserve:0,perks:[]}
  battle:Battle

  constructor(readonly seed=45,readonly daily=false,readonly structuralMode=false){
    if(daily){
      this.stage=3
      this.checkpoint={wall:dailyWall(seed),gate:5,reserve:structuralMode?2:0,perks:[]}
    }else if(structuralMode){
      this.checkpoint={wall:this.blueprint,gate:5,reserve:2,perks:[]}
    }
    this.template=structuralMode?stageTemplates[Math.min(this.stage,3)]:'standard'
    this.battle=this.restore()
  }

  private schedule(stage=this.stage){
    return this.daily?dailyStage(this.seed):this.structuralMode?fpsStages[stage]:stages[stage]
  }

  private restore(){
    const {wall,gate,reserve,perks}=this.checkpoint
    const options:BattleOptions={}
    if(this.structuralMode||this.template!=='standard')options.template=this.template
    if(this.structuralMode)options.structuralMode=true
    if(Object.keys(this.elements).length)options.elements={...this.elements}
    return new Battle(structuredClone(wall),this.schedule(),gate,reserve,[...perks],options)
  }
  retry(){this.battle=this.restore()}
  setTemplate(template:TemplateId){this.template=template;this.retry()}

  // Serialize stable starting conditions, never live enemies, animations or input.
  snapshot(shop?:Workshop){
    const {stage,seed,rewards,history,checkpoint,first,locks,template,elements}=this
    const draft=shop&&{edits:shop.edits,wall:shop.wall,first:shop.first,locks:shop.locks,
      template:shop.template,elements:shop.elements,
      undo:shop.history.slice(-12).map(({wall,first,locks,template,elements})=>({wall,first,locks,template,elements}))}
    // Keep the settlement separate from the retry checkpoint. Only the
    // first chapter needs an unclaimed reward or a workshop transition.
    const {wall,gate,reserve,stats,result,controls}=this.battle
    const victory=stage<3&&result==='won'?{wall,gate,reserve,stats,controls}:undefined
    return JSON.stringify({version:1,victory,daily:this.daily,edits:this.edits,stage,seed,rewards,history,checkpoint,first,locks,draft,
      ...(this.structuralMode||template!=='standard'?{template}:{}),
      ...(Object.keys(elements).length?{elements}:{}),
      ...(this.structuralMode?{structuralMode:true}:{})})
  }

  static resume(raw:string){
    if(raw.length>50000)throw Error('存档过大')
    const data=JSON.parse(raw)
    if(data.version!==1)throw Error('存档版本不兼容')
    const {stage,seed,rewards,history,checkpoint,first,locks,draft}=data
    const valid=(ok:boolean)=>{if(!ok)throw Error('存档格式不正确')}
    const int=(n:number,max:number)=>Number.isSafeInteger(n)&&n>=0&&n<=max
    valid(int(stage,3)&&int(seed,Number.MAX_SAFE_INTEGER))
    const daily=data.daily??false
    valid(typeof daily==='boolean'&&(!daily||(stage===3&&int(seed,99999))))
    const structuralMode=data.structuralMode??false
    valid(typeof structuralMode==='boolean')
    const templates:TemplateId[]=['standard','arch_ballista','overhang_trap','powder_flame']
    valid(data.template===undefined||templates.includes(data.template))
    const template:TemplateId=(data.template as TemplateId|undefined)??(structuralMode?stageTemplates[stage]:'standard')
    valid(templates.includes(template))
    const validElements=(value:unknown):value is Record<string,Element>=>{
      if(typeof value!=='object'||value===null||Array.isArray(value))return false
      return Object.entries(value).every(([key,element])=>{
        const parts=key.split(',')
        if(parts.length!==3||!parts.every(part=>/^\d+$/.test(part)))return false
        const [lane,col,row]=parts.map(Number)
        return lane>=0&&lane<=2&&col>=0&&row>=0&&
          typeof element==='string'&&element!=='plain'&&Object.prototype.hasOwnProperty.call(ELEMENT_NAMES,element)
      })
    }
    valid(data.elements===undefined||validElements(data.elements))
    const elements:Record<string,Element>=data.elements?{...data.elements}:{}
    const run=new Campaign(seed,daily,structuralMode)
    run.template=template
    run.elements=elements
    valid(Array.isArray(rewards)&&rewards.length===(daily?0:Math.min(stage,2)))
    const perks:Perk[]=[]
    for(const [i,r] of rewards.entries()){
      const legacy=i===0?['spring','shards','repair']:['bomb',seed%2?'double':'salvage','repair']
      const structural=i===0?['overhang_heavy','pierce_bolt','repair']:['blaze_oil','mason_kit','repair']
      valid((structuralMode?[...structural,...legacy]:legacy).includes(r))
      if(r==='spring'||r==='bomb')upgrade(run.blueprint,r,4)
      else if(r!=='repair')perks.push(r)
    }
    valid(Array.isArray(history)&&history.length===(daily?0:stage))
    function checkStats(entry:Record<string,number>){
      valid(Object.keys(run.battle.stats).every(key=>int(entry[key],1000000)))
    }
    function checkControls(input:Battle['controls']|undefined){
      if(input===undefined)return // earlier v1 checkpoints
      const {firstThrow,firstCombo,firing,empty}=input
      valid([firstThrow,firstCombo].every(t=>t===-1||int(t,1000000)))
      valid(int(input.emptyCombo,1000000)&&int(input.coolingCombo,1000000))
      valid(int(firing,1000000)&&int(empty,firing))
    }
    for(const entry of history){
      checkStats(entry)
      checkControls(entry.controls)
    }
    const allowed=daily?['stone','heavy','bomb','spring','ice','magnet']:['stone','heavy','bomb','spring']
    const expected=daily?dailyWall(seed):stage===3?expand(run.blueprint):run.blueprint
    const inventory=(w:Wall)=>w.flat(2).sort().join(',')
    const archExpected=structuredClone(expected)
    for(const lane of roads)archExpected[lane][2]=archExpected[lane][2].slice(1)
    const archInventory=inventory(archExpected)
    function checkWall(w:Wall,opening:Road,keys:string[],wallTemplate:TemplateId=template){
      valid(Array.isArray(w)&&w.length===3&&roads.includes(opening))
      for(const lane of roads){
        const line=w[lane]
        valid(Array.isArray(line)&&line.length===expected[lane].length)
        for(const stack of line){
          valid(Array.isArray(stack)&&stack.length<=4&&stack.every(k=>allowed.includes(k)))
        }
      }
      if(stage===3){
        const actual=inventory(w)
        valid(actual===inventory(expected)||(wallTemplate==='arch_ballista'&&actual===archInventory))
      }
      valid(Array.isArray(keys)&&keys.length<=w.flat().length&&keys.every(k=>
        typeof k==='string'&&roads.some(l=>w[l].some((_,i)=>k===l+','+i))))
    }
    checkWall(checkpoint.wall,first,locks,template)
    valid(int(checkpoint.reserve,200)&&int(checkpoint.gate,5)&&checkpoint.gate>0)
    valid(JSON.stringify(checkpoint.perks)===JSON.stringify(perks))
    if(!stage)valid(JSON.stringify(checkpoint.wall)===JSON.stringify(expected)&&checkpoint.gate===5&&checkpoint.reserve===(structuralMode?2:0))
    if(daily)valid(checkpoint.gate===5)
    if(stage===3)valid(structuralMode?int(checkpoint.reserve,200):checkpoint.reserve===0)
    else if(structuralMode)valid(int(checkpoint.reserve,200))
    else valid(count(checkpoint.wall)+checkpoint.reserve<=72+stage*60)
    valid(int(data.edits??0,1000000))
    run.edits=data.edits??0
    run.stage=stage
    run.rewards=rewards
    run.history=history
    run.checkpoint=checkpoint
    run.first=first
    run.locks=locks
    run.retry()
    if(data.victory!==undefined){
      valid(stage<3&&draft===undefined)
      const {wall,gate,reserve,stats}=data.victory
      checkWall(wall,first,locks,template)
      checkStats(stats)
      checkControls(data.victory.controls)
      if(data.victory.controls)run.battle.controls=data.victory.controls
      valid(int(gate,checkpoint.gate)&&gate>0&&gate+stats.breaches===checkpoint.gate)
      valid(int(reserve,200)&&stats.kills<=(structuralMode?fpsStages[stage].length+4:stages[stage].length))
      valid(count(wall)+reserve+stats.throws+stats.lost+stats.combos
        <=count(checkpoint.wall)+checkpoint.reserve+stats.recovered+(structuralMode?stats.kills*2:0))
      valid(stats.recovered===(perks.includes('salvage')?Math.floor(stats.kills/6):0))
      Object.assign(run.battle,{wall,gate,reserve,stats,result:'won'})
    }
    let shop:Workshop|undefined
    if(draft!==undefined){
      valid(stage===3||(structuralMode&&(stage===1||stage===2)))
      checkWall(draft.wall,draft.first,draft.locks,draft.template??template)
      valid(draft.template===undefined||templates.includes(draft.template))
      valid(draft.elements===undefined||validElements(draft.elements))
      shop=run.rebuild()
      valid(int(draft.edits??0,1000000))
      shop.edits=draft.edits??0
      shop.wall=draft.wall
      shop.first=draft.first
      shop.locks=draft.locks
      if(draft.template!==undefined)shop.template=draft.template
      shop.elements=draft.elements?{...draft.elements}:{}
      shop.refreshStructure()
      if(draft.undo!==undefined){
        valid(Array.isArray(draft.undo)&&draft.undo.length<=12)
        shop.history=draft.undo.map((entry:Blueprint)=>{
          checkWall(entry.wall,entry.first,entry.locks,entry.template??template)
          valid(entry.template===undefined||templates.includes(entry.template))
          valid(entry.elements===undefined||validElements(entry.elements))
          return {wall:entry.wall,first:entry.first,locks:entry.locks,
            template:entry.template??'standard',elements:entry.elements?{...entry.elements}:{}}
        })
      }
    }
    return {run,shop}
  }

  get cleared(){return this.stage===3 && this.battle.result==='won'}
  get choices():Reward[]{
    if(this.battle.result!=='won')return []
    if(this.structuralMode){
      if(this.stage===0)return ['overhang_heavy','pierce_bolt','repair']
      if(this.stage===1)return ['blaze_oil','mason_kit','repair']
      return []
    }
    if(this.stage===0)return ['shards','spring','repair']
    if(this.stage===1)return [this.seed%2?'double':'salvage','bomb','repair']
    return []
  }
  private get compatibleChoices():Reward[]{
    const choices=this.choices
    // v1 3D checkpoints could already contain the legacy IDs. Keep accepting
    // them programmatically while the reward panel offers only the 3D perks.
    if(!this.structuralMode||this.battle.result!=='won')return choices
    if(this.stage===0)return [...choices,'shards','spring']
    if(this.stage===1)return [...choices,this.seed%2?'double':'salvage','bomb']
    return choices
  }
  choose(reward:Reward){
    if(!this.compatibleChoices.includes(reward))throw Error('当前没有这项奖励')
    const wall=structuredClone(this.battle.wall)
    const perks=[...this.battle.perks]
    const repair=reward==='repair'
    const gate=Math.min(5,this.battle.gate+(repair?1:0))
    const reserve=supply(wall,this.battle.reserve+40+(repair?20:0))
    if(reward==='spring'||reward==='bomb'){
      upgrade(wall,reward,4)
      upgrade(this.blueprint,reward,4)
    }else if(reward!=='repair')perks.push(reward)
    this.rewards.push(reward)
    this.history.push(this.battle.round)
    this.checkpoint={wall,gate,reserve,perks}
    this.stage++
    this.template=this.structuralMode?stageTemplates[Math.min(this.stage,3)]:'standard'
    this.retry()
  }

  rebuild(){
    if(this.stage===3){
      const shop=new Workshop(structuredClone(this.checkpoint.wall),[...this.checkpoint.perks],this.first,[...this.locks],this.template)
      shop.edits=this.edits
      shop.elements={...this.elements}
      shop.refreshStructure()
      return shop
    }
    if(this.structuralMode&&(this.stage===1||this.stage===2)&&this.battle.result==='playing'){
      const shop=new Workshop(structuredClone(this.checkpoint.wall),[...this.checkpoint.perks],this.first,[...this.locks],this.template)
      shop.quickFortify=true
      shop.edits=this.edits
      shop.elements={...this.elements}
      shop.refreshStructure()
      return shop
    }
    if(this.stage!==2||this.battle.result!=='won')throw Error('先击退第一章首领')
    const shop=new Workshop(expand(this.blueprint),[...this.battle.perks],1,[],this.template)
    shop.elements={...this.elements}
    shop.refreshStructure()
    return shop
  }
  deploy(shop:Workshop){
    if(this.stage===2 && this.battle.result==='won'){
      this.history.push(this.battle.round)
      const reserve=this.structuralMode?Math.min(30,this.battle.reserve+4):0
      this.checkpoint={wall:structuredClone(shop.wall),gate:this.battle.gate,reserve,perks:[...this.battle.perks]}
      this.stage=3
    }else if(this.stage===3){
      this.checkpoint.wall=structuredClone(shop.wall)
    }else if(this.structuralMode&&(this.stage===1||this.stage===2)&&this.battle.result==='playing'&&shop.quickFortify){
      // Early workshops alter the next stage's starting wall only: no extra
      // chapter advance, history entry, supply grant or 84-brick expansion.
      this.checkpoint.wall=structuredClone(shop.wall)
    }else throw Error('尚未进入重组阶段')
    this.template=shop.template??'standard'
    this.elements={...(shop.elements??{})}
    this.edits=shop.edits
    this.first=shop.first
    this.locks=[...shop.locks]
    this.retry()
  }
}
