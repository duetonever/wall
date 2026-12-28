import {roads,type Road} from '../core/types'
import {restock,size,supply,take,type Load,type Wall,type Block} from './wall'
import {recipe,encode} from './recipe'

export type Kind='skull'|'guard'|'runner'|'ram'|'king'
export interface Position {lane:Road; progress:number; offset:number}
export interface Spawn extends Position {time:number; kind:Kind;shield?:boolean; summoner?:boolean; summoned?:boolean}
export interface Enemy extends Spawn {id:number; hp:number; stun:number; blink:number}
export interface Input {aim:Road; depth?:number; offset?:number; fire?:boolean; combo?:boolean; targetKing?:boolean}
export type Perk='shards'|'double'|'salvage'
export interface Flight {load:Load; target:Enemy; start:number; duration:number; combo:boolean; sling?:boolean; echo?:boolean}
export interface Effect {
  kind:'burst'|'hit'|'blast'|'jump'|'chip'|'pierce'|'stun'|'push'|'crash'|'breach'|'block'|'pull'|'freeze'|'phase'
  at:Position; from?:Position; frame:number; damage?:number; fatal?:boolean; bricks?:number
}
export const health={skull:1,runner:1,guard:2,ram:4,king:22}
const approach={skull:8,guard:9,runner:5.8,ram:10,king:21}
export const hz=60
export const blastRange=.225
export const comboFlight=22
export const heavyStun=48
export const iceStun=24
export const iceBase=72

// All game time is in integer ticks, even when an animation skips a frame.
export class Battle {
  frame=0
  enemies:Enemy[]=[]
  flights:Flight[]=[]
  effects:Effect[]=[]
  stats={throws:0,kills:0,combos:0,explosions:0,damage:0,lost:0,breaches:0,sling:0,echoes:0,recovered:0}
  // Aggregate input outcomes in simulation ticks only. No pointer paths,
  // key logs, wall-clock timestamps or device information.
  controls={firstThrow:-1,firstCombo:-1,firing:0,empty:0,emptyCombo:0,coolingCombo:0}
  get round(){return {...this.stats,controls:{...this.controls}}}
  lastCombo?:{name:string;kills:number;damage:number}
  bestCombo=0
  crashed=0
  bossPhase2=false
  laneStats:[{crashed:number;lost:number;breaches:number},{crashed:number;lost:number;breaches:number},{crashed:number;lost:number;breaches:number}]=[
    {crashed:0,lost:0,breaches:0},
    {crashed:0,lost:0,breaches:0},
    {crashed:0,lost:0,breaches:0},
  ]
  prevented=0
  called=0
  get nextSummon(){
    for(let i=this.cursor;i<this.schedule.length;i++)
      if(this.schedule[i].summoned)return this.schedule[i]
  }
  volleys:string[]=[]
  breachLane?:Road
  nextCombo=0
  locked?:Road
  result:'playing'|'lost'|'won'='playing'
  private cursor=0
  private nextFire=0
  private feeding?:Road
  constructor(public wall:Wall,readonly schedule:Spawn[],public gate=5,public reserve=0,readonly perks:Perk[]=[]){
    // Canceled reinforcements belong to this attempt only.
    this.schedule=[...schedule]
  }
  get arrived(){return this.cursor}
  get remaining(){return this.schedule.length-this.cursor+this.enemies.length}
  get seconds(){return this.frame/hz}
  source(combo=false):Road{
    if(this.locked!==undefined && size(this.wall[this.locked]))return this.locked
    if(!combo && this.feeding!==undefined && size(this.wall[this.feeding]))return this.feeding
    return roads.reduce((a,b)=>size(this.wall[a])>=size(this.wall[b])?a:b)
  }
  target(aim:Road,depth=1,offset?:number){
    let nearest:Enemy|undefined,best=Infinity
    for(const e of this.enemies){
      if(e.lane!==aim)continue
      const distance=Math.abs(e.progress-depth)+(offset===undefined?0:.06*Math.abs(e.offset-offset))
      if(distance<best){best=distance;nearest=e}
    }
    return nearest
  }
  get cooldown(){return Math.max(0,(this.nextCombo-this.frame)/hz)}
  private shoot(enemy:Enemy,combo:boolean){
    const from=this.source(combo)
    const load=take(this.wall,from,combo?'combo':'single')
    if(!load){
      if(!combo){
        this.flights.push({load:{lane:1,stack:-1,height:0,bricks:['stone']},sling:true,
          target:enemy,start:this.frame,duration:18,combo:false})
        this.nextFire=this.frame+66
        this.stats.sling++
      }
      return
    }
    if(combo){
      if(!this.stats.combos)this.controls.firstCombo=this.frame
      this.nextCombo=this.frame+4*hz
      this.stats.combos++
      this.volleys.push(encode(load.bricks))
    }else{
      this.feeding=this.wall[from][load.stack].length?from:undefined
      this.nextFire=this.frame+24
      if(!this.stats.throws)this.controls.firstThrow=this.frame
      this.stats.throws++
    }
    // A single released right behind a combination must not overtake its payload.
    const duration=combo?comboFlight:Math.max(16,this.nextCombo-4*hz+24-this.frame)
    this.flights.push({load,target:enemy,start:this.frame,duration,combo})
    this.reserve=restock(this.wall,from,load.stack,this.reserve)
    if(!combo && this.perks.includes('double') && this.stats.throws%4===0){
      this.stats.echoes++
      this.flights.push({load,target:enemy,start:this.frame+5,duration:16,combo:false,echo:true})
    }
  }
  private visual(kind:Effect['kind'],at:Position,from?:Position,delay=0){
    this.effects.push({kind,at:{...at},from:from&&{...from},frame:this.frame+delay})
  }
  private hit(e:Enemy,damage:number,delay=0){
    if(e.hp<=0)return
    this.stats.damage+=Math.min(e.hp,damage)
    e.shield=false
    e.hp-=damage
    e.blink=8
    this.effects.push({kind:'hit',at:{...e},frame:this.frame+delay,damage,fatal:e.hp<=0})
    if(e.kind==='king'&&!this.bossPhase2&&e.hp>0&&e.hp<=Math.floor(health.king/2)){
      this.bossPhase2=true
      e.stun=Math.max(e.stun,30)
      this.effects.push({kind:'phase',at:{...e},frame:this.frame+delay})
    }
    if(e.hp<=0){
      this.stats.kills++
      if(e.summoner){
        for(let i=this.schedule.length-1;i>=this.cursor;i--)
          if(this.schedule[i].summoned)this.schedule.splice(i,1)
      }
      this.enemies.splice(this.enemies.indexOf(e),1)
      if(this.perks.includes('salvage')&&this.stats.kills%6===0){
        this.reserve+=supply(this.wall,1)
        this.stats.recovered++
      }
    }
  }
  private blast(at:Position,damage:number,delay:number){
    this.visual('blast',at,undefined,delay)
    this.stats.explosions++
    for(const e of [...this.enemies])
      if(e.lane===at.lane && Math.abs(e.progress-at.progress)<blastRange)this.hit(e,damage,delay)
  }
  private gather(target:Enemy,strength:number){
    const range=.45+.15*(strength-1)
    for(const e of this.enemies){
      if(e===target||e.lane!==target.lane||e.kind==='king'||Math.abs(e.progress-target.progress)>=range)continue
      const from={...e}
      e.progress=target.progress+(e.progress-target.progress)*.22
      this.visual('pull',e,from)
    }
  }
  private freeze(e:Enemy,ticks:number){
    e.stun=Math.max(e.stun,ticks)
    this.visual('freeze',e)
  }
  private strike(base:Block,target:Enemy,stun:number,delay:number){
    if(base==='ice')this.freeze(target,iceBase)
    if(base==='magnet')this.gather(target,1)
    const line=this.enemies.filter(e=>e.lane===target.lane)
    line.sort((a,b)=>a===target?-1:b===target?1:Math.abs(a.progress-target.progress)-Math.abs(b.progress-target.progress))
    const hits=base==='heavy'?line.slice(0,3):base==='bomb'?line.filter(e=>Math.abs(e.progress-target.progress)<blastRange):[target]
    if(stun)for(const e of base==='bomb'?hits:[target]){
      e.stun=Math.max(e.stun,stun*heavyStun)
      this.visual('stun',e,undefined,delay)
    }
    if(base==='bomb')this.blast(target,2,delay)
    else for(const [i,e] of hits.entries()){
      if(i)this.visual('pierce',e,hits[i-1],delay+i*2)
      if(base==='spring'){
        this.visual('push',e,undefined,delay)
        e.progress=Math.max(0,e.progress-(e.kind==='king'?.035:.3))
      }
      this.hit(e,base==='heavy'?2:1,delay+i*2)
    }
    return hits
  }
  private impact(f:Flight){
    const target=f.target.hp>0?f.target:this.target(f.target.lane,f.target.progress)
    if(!target){this.visual('burst',f.target);return}
    const {base,extra}=recipe(f.load.bricks)
    if(target.shield&&!f.combo&&base!=='heavy'&&base!=='bomb'){
      target.shield=false
      this.visual('block',target)
      return
    }
    if(extra.magnet)this.gather(target,extra.magnet)
    if(extra.ice)for(const e of this.enemies)
      if(e.lane===target.lane&&Math.abs(e.progress-target.progress)<blastRange)this.freeze(e,iceStun*extra.ice)
    const hits=this.strike(base,target,extra.heavy,0)
    for(let i=0;i<extra.bomb;i++)this.blast(hits[i%hits.length],1,(i+1)*4)
    let at=target
    for(let i=0;i<extra.spring;i++){
      const next=this.enemies.filter(e=>Math.abs(e.lane-at.lane)===1)
        .sort((a,b)=>b.progress-a.progress)[0]
      if(!next)break
      this.visual('jump',next,at,4+i*5)
      this.strike(base,next,0,8+i*5)
      at=next
    }
    const fragments=extra.stone+(f.combo&&this.perks.includes('shards')?3:0)
    for(let i=0;i<fragments;i++){
      const nearest=this.enemies.slice().sort((a,b)=>b.progress-a.progress)[0]
      if(!nearest)break
      this.visual('chip',nearest,target,3+i)
      this.hit(nearest,1,7+i)
    }
  }
  private march(){
    for(const e of [...this.enemies]){
      if(e.blink)e.blink--
      if(e.stun){e.stun--;continue}
      e.progress+=1/(approach[e.kind]*hz)
      if(e.progress<1)continue
      const heavy=e.kind==='ram' || e.kind==='king'
      const load=take(this.wall,e.lane,heavy?'combo':'crash')
      if(load){
        this.stats.lost+=load.bricks.length
        this.laneStats[e.lane].lost+=load.bricks.length
        this.reserve=restock(this.wall,e.lane,load.stack,this.reserve)
        this.effects.push({kind:'crash',at:{...e},frame:this.frame,bricks:load.bricks.length})
      }else{
        this.gate--
        this.stats.breaches++
        this.laneStats[e.lane].breaches++
        this.breachLane=e.lane
        this.visual('breach',e)
        if(!this.gate){this.result='lost';return}
        // Push back trailing enemies on the breached lane so a cluster cannot one-shot multiple gate HP in one beat.
        for(const other of this.enemies){
          if(other!==e&&other.lane===e.lane&&other.progress<1&&other.progress>=.72){
            other.progress=Math.max(0,other.progress-.22)
            other.stun=Math.max(other.stun,24)
            this.visual('push',other)
          }
        }
      }
      if(heavy){
        e.progress=e.kind==='king'?.76:.72
        e.stun=24
      }else{
        this.crashed++
        this.laneStats[e.lane].crashed++
        e.hp=0
        this.enemies.splice(this.enemies.indexOf(e),1)
      }
    }
  }
  tick(input:Input){
    if(this.result!=='playing')return
    while(this.cursor<this.schedule.length && this.schedule[this.cursor].time<=this.seconds){
      const spec=this.schedule[this.cursor]
      // The frost queen's reinforcements fail if she is dead or controlled.
      if(spec.summoned&&!this.enemies.some(e=>e.summoner&&!e.stun)){
        this.prevented++
        this.schedule.splice(this.cursor,1)
        continue
      }
      if(spec.summoned)this.called++
      this.cursor++
      this.enemies.push({...spec,id:this.cursor,hp:health[spec.kind],stun:0,blink:0})
    }
    for(const f of this.flights){
      if(this.frame<f.start+f.duration)continue
      const {kills,damage}=this.stats
      this.impact(f)
      if(f.combo)this.lastCombo={
        name:recipe(f.load.bricks).name,
        kills:this.stats.kills-kills,
        damage:this.stats.damage-damage
      }
      if(f.combo)this.bestCombo=Math.max(this.bestCombo,this.stats.kills-kills)
    }
    this.flights=this.flights.filter(f=>this.frame<f.start+f.duration)
    if(input.fire){
      this.controls.firing++
      if(!this.enemies.some(e=>e.lane===input.aim))this.controls.empty++
    }
    const combo=!!input.combo && this.frame>=this.nextCombo
    if(combo || input.fire && this.frame>=this.nextFire){
      const e=combo&&input.targetKing
        ?this.enemies.find(enemy=>enemy.kind==='king'&&enemy.lane===input.aim)
        :this.target(input.aim,input.depth,input.offset)
      if(e)this.shoot(e,combo)
    }
    this.march()
    if(this.result==='playing'&&!this.enemies.length && this.cursor===this.schedule.length && !this.flights.length)this.result='won'
    this.frame++
    // Delayed chip and bounce effects aren't necessarily in frame order.
    if(this.effects.some(f=>this.frame-f.frame>90))
      this.effects=this.effects.filter(f=>this.frame-f.frame<=90)
  }
}
