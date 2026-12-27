import {Battle, type Perk} from './battle'
import {expand, startingWall, supply, upgrade, type Wall} from './wall'
import {Workshop} from './workshop'
import {stages} from './stages'

export type Reward=Perk|'spring'|'bomb'|'repair'
interface Checkpoint {wall:Wall; gate:number; reserve:number; perks:Perk[]}

// A battle may consume the entire live wall. Only changes to the blueprint
// (special brick awards and workshop moves) carry over across chapters.
export class Campaign {
  stage=0
  history:Battle['stats'][]=[]
  rewards:Reward[]=[]
  private blueprint=startingWall()
  private checkpoint:Checkpoint={wall:this.blueprint,gate:5,reserve:0,perks:[]}
  battle:Battle

  constructor(readonly seed=45){this.battle=this.restore()}

  private restore(){
    const {wall,gate,reserve,perks}=this.checkpoint
    return new Battle(structuredClone(wall),stages[this.stage],gate,reserve,[...perks])
  }
  retry(){this.battle=this.restore()}

  get cleared(){return this.stage===3 && this.battle.result==='won'}
  get choices():Reward[]{
    if(this.battle.result!=='won')return []
    if(this.stage===0)return ['shards','spring','repair']
    if(this.stage===1)return [this.seed%2?'double':'salvage','bomb','repair']
    return []
  }
  choose(reward:Reward){
    if(!this.choices.includes(reward))throw Error('当前没有这项奖励')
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
    this.history.push({...this.battle.stats})
    this.checkpoint={wall,gate,reserve,perks}
    this.stage++
    this.retry()
  }

  rebuild(){
    if(this.stage===3)return new Workshop(structuredClone(this.checkpoint.wall),[...this.checkpoint.perks])
    if(this.stage!==2||this.battle.result!=='won')throw Error('先击退第一章首领')
    return new Workshop(expand(this.blueprint),[...this.battle.perks])
  }
  deploy(shop:Workshop){
    if(this.stage===2 && this.battle.result==='won'){
      this.history.push({...this.battle.stats})
      this.checkpoint={wall:structuredClone(shop.wall),gate:this.battle.gate,reserve:0,perks:[...this.battle.perks]}
      this.stage=3
    }else if(this.stage===3){
      this.checkpoint.wall=structuredClone(shop.wall)
    }else throw Error('尚未进入重组阶段')
    this.retry()
  }
}
