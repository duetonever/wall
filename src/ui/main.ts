import './style.css'
import levelsJson from '../data/levels.json'
import {start,resolve,legal,remaining} from '../core/combat'
import {previewTurn} from '../core/preview'
import {forcedPasses,takeTurn,type TurnStep} from '../core/turn'
import {exchangedSlots,restoreBlueprint,swapBlueprint} from '../core/blueprint'
import {record,playback,type Recording} from '../core/replay'
import type {Mode,Level,Source,Aim,Action,GameEvent} from '../core/types'
import {Board} from '../render/board'
import {same,zones} from '../render/input'
import {pieces} from '../render/shapes'
import {Tabletop} from '../render/tabletop'
import {Sound} from '../audio/sound'
import notices from '../notices.txt?raw'

const $=<T extends HTMLElement=HTMLElement>(selector:string)=>document.querySelector<T>(selector)!
const levels=levelsJson as Level[]
const sound=new Sound()
let scene:Tabletop|Board
let tabletop:Tabletop|undefined, flat:Board|undefined
let available=true
const labels=['左路','中路','右路']
const nav=[...document.querySelectorAll<HTMLButtonElement>('nav button')]
const guide=$<HTMLDialogElement>('#guide')
const settings=$<HTMLDialogElement>('#settings')
const selector=$<HTMLSelectElement>('#mode')
const trial=new URLSearchParams(location.search).get('trial')
const testing=trial==='1'||trial==='2'
let startedAt=performance.now()
function observation(){
  const outcome=state.result
  return {
    outcome,wave:state.wave,bricks:remaining(state),
    seconds:Math.round((performance.now()-startedAt)/1000),
    replay:recording,
  }
}
const previous:ReturnType<typeof observation>[]=[]
let state=start(levels[0]), recording=record(state)
let selected:Source|undefined, hover:Source|undefined, aimed:Aim|undefined
let pressed:{id:number; x:number;y:number;toggle:boolean;drag:boolean}|undefined
let busy=false
let lastEvents:GameEvent[]=[]
let lastMessage=''
const siege=levels[2]
const storageKey='crumblekeep.siege.blueprint.1'
let draft=siege
let planState:ReturnType<typeof start>|undefined
const siegeBattle=()=>state.level.id===siege.id
const slotName=(slot:Source)=>labels[slot.from]+'第 '+(slot.idx+1)+' 层'
const changed=()=>exchangedSlots(siege,draft).length>0
if(!testing){
  try{
    const saved=localStorage.getItem(storageKey)
    if(saved)draft=restoreBlueprint(siege,JSON.parse(saved))
  }catch{ /* Storage may be disabled for a file URL. */ }
}
for(const id of ['stone','heavy','skull','ram'] as const) $('#'+id).setAttribute('src',pieces[id])

function tip(title:string,detail:string) {
  $('#tip').textContent=title
  $('#detail').textContent=detail
}
function status(){
  const current=planState??state
  const {level,throwsLeft,wave,result}=current
  const planning=!!planState
  const canReturn=planning&&siegeBattle()&&state.result==='playing'
  document.body.classList.toggle('planning',planning)
  $('#wave').textContent=planning?'战前蓝图':'第 '+wave+' / '+level.waves.length+' 波'
  const heavy=level.blueprint.flat().filter(b=>b==='heavy').length
  $('#name').textContent=planning?'普通砖 '+(remaining(current)-heavy)+'　重砖 '+heavy:level.name
  $('#countLabel').textContent=planning?'城砖':'余砖'
  $('#count').textContent=String(remaining(current))
  $('#actionLabel').textContent=planning?'可换位':'可投掷'
  const ammo=$('#ammo')
  if(planning) ammo.textContent=changed()?'0 次':'1 次'
  else ammo.innerHTML=Array.from({length:level.throws},(_,i)=>i<throwsLeft?'<i class="on"></i>':'<i></i>').join('')
  ammo.setAttribute('aria-label',planning?ammo.textContent!:throwsLeft+' 次')
  $('#restart').hidden=planning
  $('#edit').hidden=testing||!(canReturn||(!planning&&siegeBattle()&&result==='playing'))
  $('#edit').textContent=planning?'返回本局':'改蓝图'
  $('#undo').hidden=!planning
  $<HTMLButtonElement>('#undo').disabled=!changed()
  $('#begin').hidden=!planning
  $('#begin span').textContent=canReturn?'重新开战':'开战'
  $('#end').hidden=planning
  $('#replan').hidden=testing||!siegeBattle()
  $<HTMLButtonElement>('#save').disabled=planning
  nav.forEach((btn,i)=>{
    const active=levels[i].id===level.id
    btn.classList.toggle('active',active)
    btn.setAttribute('aria-pressed',String(active))
  })
  $('#result').hidden=result==='playing'
  $<HTMLButtonElement>('#end').disabled=result!=='playing'||busy
  $('#next').hidden=result!=='won'||level.id===siege.id
  $('#retry').classList.toggle('primary',$('#next').hidden)
  $('#retry').textContent=result==='won'?'再玩一次':'重新挑战'
  if(result!=='playing'){
    const breach=lastEvents.find(e=>e.type==='breach')
    const why={
      won:'守住了 '+remaining(state)+' 块砖'+(level.id===levels[0].id?'，本关最多可留 10 块。':'，城旗仍在！'),
      breach:breach?.type==='breach'?labels[breach.lane]+'已空，'+(breach.enemy==='ram'?'攻城锤':'骷髅')+'攻破了城门。':'敌军撞进了空路。',
      empty:'城墙耗尽。守到终波还要留一块砖。',
      reinforcements:'终波后排尚有敌人，试试高层砖或重砖。'
    }
    $('#result h2').textContent=result==='won'?(remaining(state)===1?'最后一砖！':'守城成功'):'城门失守'
    $('#result p').textContent=why[result]
    tip('第 '+wave+' 波 · '+(result==='won'?'胜利':'失守'),lastMessage||why[result])
  }
}
function idle(){
  const detail=lastMessage || '也可以先点砖，再点敌人。每波最多投掷两次。'
  if(state.level.id===levels[0].id) {
    if(state.throwsLeft===2) tip('拖动城砖，砸向任一路的敌人',detail)
    else tip('试试重砖，一次最多贯穿 3 个敌人',detail)
  } else if(state.level.id===levels[1].id) tip('只有一次投掷，同时救下两路','满墙抽底会触发落石，砸中本路前排。')
  else tip('守住五波，至少留下一块砖',lastMessage||'前排本波撞墙。可以收手，让城墙挡下敌人。')
}
function redraw(){
  if(busy) return
  if(planState){
    const moved=exchangedSlots(siege,draft)
    scene.plan(planState,selected,hover,moved)
    if(moved.length){
      const [a,b]=moved
      const advice=b.idx===3?'顶层重砖可以直接取出，不会碎砖。':
        b.idx===0?(planState.mode==='rubble_surge'?'满墙抽底会多碎两块，落石能打本路前排。':'抽底会多碎一块，当前规则没有落石。'):
        '开局抽这块重砖，上方会多碎一块。'
      return tip('重砖换位　'+slotName(a)+' → '+slotName(b),advice+'可撤销重选。')
    }
    if(!selected)return tip('拖动红色重砖，与普通砖换位','可同路或跨路换一次，每路保持四层。也可直接开战。')
    const heavy=draft.blueprint[selected.from][selected.idx]==='heavy'
    const allowed=hover&&draft.blueprint[hover.from][hover.idx]!==draft.blueprint[selected.from][selected.idx]
    const title=slotName(selected)+(heavy?' · 重砖':' · 普通砖')
    if(hover&&allowed)return tip(title+'  ⇄  '+slotName(hover),'确认后可以撤销。开战前不会触发坍塌。')
    return tip(title,'请选择青色边框的'+(heavy?'普通砖':'重砖')+'换位，再点原砖可取消。')
  }
  const src=selected??hover
  if(!src || state.result!=='playing'){
    scene.draw(state)
    if(state.result==='playing') idle()
    return
  }
  const target=aimed && legal(state,src,aimed)?aimed:undefined
  const candidate=target??zones.find(z=>legal(state,src,z))
  const turns=candidate?previewTurn(state,{type:'throw',...src,...candidate}):[]
  const step=turns[0]
  const events=step?.events.filter(e=>e.type==='break' && e.cause==='player' || e.type==='hit' && (e.cause==='rubble'||!!target))??[]
  const breaks=events.filter(e=>e.type==='break').length
  const kills=events.filter(e=>e.type==='hit').length
  const surge=events.some(e=>e.type==='hit' && e.cause==='rubble')
  const heavy=state.lanes[src.from].bricks[src.idx]==='heavy'
  const info=[slotName(src),heavy?'重砖':'普通砖']
  if(candidate) info.push(breaks?'额外碎 '+breaks+' 砖':'安全抽取')
  if(surge) info.push('本路落石')
  if(target) info.push('击倒 '+kills+' 个')
  const reach=heavy?'优先贯穿前排，余力打后排':src.idx>=2?'可打前排或后排':'只能打前排'
  let hint=candidate?reach+'。右键或拖回取消。':'这块砖够不到敌人，换一块试试。'
  if(aimed && !target && candidate) hint=state.lanes[aimed.to][aimed.zone].length?reach:'这里没有敌人，请选高亮区域。'
  if(step && target){
    const final=turns.at(-1)!
    const crash=turns.flatMap(t=>t.events).filter(e=>e.type==='crash').length
    hint=labels[target.to]+(target.zone==='front'?'前排':'后排')+' · '+(crash?crash+' 次撞墙 · ':'')+'结算后余 '+remaining(final.nextState)+' 砖'
    if(final.automatic)hint+=' · 自动收手'
    if(final.nextState.result!=='playing') hint+=final.nextState.result==='won'?' · 可获胜':' · 将失守'
  }
  tip(info.join(' · '),hint)
  scene.draw(state,src,target,events,!!selected)
}
function clear(){
  selected=hover=aimed=pressed=undefined
  scene.canvas.style.cursor='default'
}
function openPlan(mode:Mode='rubble_surge'){
  if(busy||testing)return
  clear()
  planState=start(draft,mode)
  status()
  redraw()
}
function exchange(a:Source,b:Source){
  if(!planState||changed())return
  if(same(a,b)){cancel();return}
  if(draft.blueprint[a.from][a.idx]===draft.blueprint[b.from][b.idx]){
    pressed=undefined
    hover=b
    redraw()
    tip('两块砖的类型相同','请换一块带青色边框的砖。换位次数已保留。')
    return
  }
  draft=swapBlueprint(siege,a,b)
  sound.play('pick')
  openPlan(planState.mode)
}
function commit(step:TurnStep){
  recording.actions.push({wave:state.wave,action:step.action})
  lastEvents=step.events
  state=step.nextState
  if(step.automatic)lastMessage='没有可投目标，已自动收手'+(state.result==='playing'?'，进入第 '+state.wave+' 波。':'。')
}
function reset(level:Level,mode:Mode='rubble_surge',load?:Recording){
  if(busy)return
  const restored=load?playback(load,levels):start(level,mode)
  if(testing && siegeBattle()) previous.push(observation())
  startedAt=performance.now()
  clear()
  planState=undefined
  state=restored
  if(siegeBattle())draft=state.level
  recording=load??record(state)
  lastEvents=[]
  lastMessage=''
  if(load){
    let before=start(state.level,mode)
    for(const {action} of load.actions){
      const step=resolve(before,action)
      before=step.nextState
      lastEvents=step.events
    }
    lastMessage='已恢复录像，共 '+load.actions.length+' 步。'
  }
  for(const pass of forcedPasses(state))commit(pass)
  status()
  redraw()
}
async function act(command:Action){
  if(busy||planState||state.result!=='playing') return
  const steps=takeTurn(state,command)
  busy=true
  clear()
  const buttons=[...document.querySelectorAll<HTMLButtonElement>('header button:enabled,.hud button:enabled,#end')]
  for(const b of buttons)b.disabled=true
  try{
    for(const step of steps){
      const {action,events,nextState}=step
      if(scene instanceof Board)sound.play(action.type==='throw'?'throw':'hit')
      await scene.play(state,action,events)
      if(nextState.result!=='playing')sound.play(nextState.result==='won'?'win':'lose')
      const hits=events.filter(e=>e.type==='hit').length
      const lost=remaining(state)-remaining(nextState)
      const attacks=events.flatMap(e=>e.type==='crash'||e.type==='breach'?[labels[e.lane]+(e.enemy==='ram'?'撞底':'拆顶')]:[])
      lastMessage=[action.type==='end'?'主动收手':slotName(action)+'投向'+labels[action.to],
        ...(hits?['击倒 '+hits+' 个']:[]), ...attacks, '消耗 '+lost+' 砖'].join(' · ')
      commit(step)
    }
  }finally{
    busy=false
    for(const b of buttons)b.disabled=false
    status()
    redraw()
  }
}
function cancel(){clear();redraw()}
function pointerControls(){
  const canvas=scene.canvas
  canvas.oncontextmenu=e=>{e.preventDefault();cancel()}
  canvas.onpointerdown=e=>{
    if(busy){scene.speed=2.5;return}
    if(!e.isPrimary || e.button!==0 || (!planState&&state.result!=='playing')) return
    const p=scene.point(e)
    const src=scene.pick(planState??state,p)
    if(planState){
      if(changed()||!src){cancel();return}
      if(selected){exchange(selected,src);return}
    }
    if(src){
      hover=src
      sound.play('pick')
      pressed={id:e.pointerId,...p,toggle:same(selected,src),drag:false}
      canvas.setPointerCapture(e.pointerId)
      selected=src
      aimed=undefined
      canvas.style.cursor='grabbing'
      redraw()
    }else if(selected){
      const aim=scene.aimAt(p)
      if(aim && legal(state,selected,aim)) void act({type:'throw',...selected,...aim})
      else cancel()
    }
  }
  canvas.onpointermove=e=>{
    if(busy||!e.isPrimary||(!planState&&state.result!=='playing'))return
    const p=scene.point(e)
    if(pressed && Math.hypot(pressed.x-p.x,pressed.y-p.y)>(scene instanceof Tabletop?.22:6)) pressed.drag=true
    const src=scene.pick(planState??state,p)
    if(planState&&changed())return
    const aim=selected&&!planState?scene.aimAt(p):undefined
    canvas.style.cursor=pressed?'grabbing':src?'grab':aim?'crosshair':'default'
    if((same(hover,src)||(!hover&&!src)) && aimed===aim) return
    hover=src
    aimed=aim
    redraw()
  }
  canvas.onpointerup=e=>{
    if(!pressed||pressed.id!==e.pointerId||!selected)return
    const p=scene.point(e)
    if(planState){
      const dst=scene.pick(planState,p)
      if(dst&&!same(dst,selected))exchange(selected,dst)
      else if(!dst||pressed.drag)cancel()
      else {pressed=undefined;redraw()}
      return
    }
    const aim=scene.aimAt(p)
    if(aim && legal(state,selected,aim)) void act({type:'throw',...selected,...aim})
    else if(pressed.toggle||pressed.drag||!same(scene.pick(planState??state,p),selected)) cancel()
    else {pressed=undefined;redraw()}
  }
  canvas.onpointercancel=cancel
  canvas.onpointerleave=()=>{if(!pressed){hover=aimed=undefined;redraw()}}
}
function controls(){
  $('#notices').textContent=notices
  window.addEventListener('pointerdown',()=>sound.unlock(),true)
  $('#mute').onclick=()=>{
    sound.enabled=!sound.enabled
    $('#mute').setAttribute('aria-pressed',String(!sound.enabled))
    $('#mute').title=sound.enabled?'关闭音效':'开启音效'
    if(sound.enabled){sound.unlock();sound.play('pick')}
  }
  $('#view').onclick=async()=>{
    if(busy)return
    clear()
    await chooseView(scene instanceof Board)
    redraw()
  }
  window.addEventListener('keydown',e=>{if(e.key==='Escape') cancel()})
  window.addEventListener('blur',()=>{if(pressed) cancel()})
  window.addEventListener('resize',redraw)
  nav.forEach((btn,i)=>btn.onclick=()=>i===2?openPlan(planState?.mode??state.mode):reset(levels[i]))
  $('#undo').onclick=()=>{if(planState){draft=siege;openPlan(planState.mode)}}
  $('#edit').onclick=$('#replan').onclick=()=>{
    if(!planState){openPlan(state.mode);return}
    draft=state.level
    planState=undefined
    cancel()
    status()
  }
  $('#begin').onclick=()=>{
    if(!planState)return
    try{localStorage.setItem(storageKey,JSON.stringify(draft.blueprint))}catch{ /* Session only. */ }
    reset(draft,planState.mode)
  }
  $('#end').onclick=()=>void act({type:'end'})
  $('#restart').onclick=$('#retry').onclick=()=>reset(state.level,state.mode)
  $('#next').onclick=()=>state.level.id===levels[0].id?reset(levels[1]):openPlan()
  $('#rules').onclick=()=>{
    cancel()
    $('#collapse').textContent=(planState??state).mode==='fixed_one'?'固定坍塌　抽非顶砖时，上方额外碎一块，没有落石。':'再看承重　抽顶砖安全。上方有一两块时，紧挨着的一块碎裂。满墙抽底时，额外碎两块并用落石击倒本路前排一敌。'
    guide.showModal()
  }
  $('#options').onclick=()=>{cancel();$('#error').textContent='';selector.value=planState?.mode??state.mode;settings.showModal()}
  $('#apply').onclick=()=>{settings.close();openPlan(selector.value as Mode)}
  function download(data:unknown,prefix:string){
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
    a.download=prefix+'-'+Date.now()+'.json'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),1000)
  }
  $('#save').onclick=()=>download(recording,'replay-'+state.level.id)
  $('#observations').onclick=()=>download({previous,current:observation()},'trial-'+trial)
  const file=$<HTMLInputElement>('#file')
  $('#load').onclick=()=>file.click()
  file.onchange=async()=>{
    const f=file.files?.[0]
    file.value=''
    if(!f) return
    try{
      if(f.size>65536) throw Error()
      const log:Recording=JSON.parse(await f.text())
      const level=levels.find(l=>l.id===log.level)
      if(!level || (level!==levels[2] && log.mode!=='rubble_surge'))throw Error()
      reset(level,log.mode,log)
      settings.close()
    }catch{$('#error').textContent='无法读取这份录像，请检查文件和规则版本。'}
  }
}
async function chooseView(use3D:boolean){
  busy=true
  const btn=$<HTMLButtonElement>('#view')
  btn.disabled=true
  if(use3D&&!tabletop&&available){
    try{
      const candidate=new Tabletop(sound)
      await candidate.init()
      tabletop=candidate
    }catch(err){
      console.warn('3D 初始化失败，使用平面战场',err)
      available=false
    }
  }
  if((!use3D||!tabletop)&&!flat){
    flat=new Board()
    await flat.init()
  }
  scene=use3D&&tabletop?tabletop:flat!
  if(tabletop)tabletop.canvas.hidden=scene!==tabletop
  if(flat)flat.canvas.hidden=scene!==flat
  document.body.classList.toggle('tabletop',scene===tabletop)
  btn.textContent=scene===tabletop?'2D':available?'3D':'2D'
  btn.title=available?'切换到 '+btn.textContent+' 战场':'当前浏览器无法加载 3D，已启用 2D'
  btn.disabled=!available
  busy=false
  pointerControls()
}
async function launch(){
  tip('正在布置战场…','')
  const view=new URLSearchParams(location.search).get('view')
  await chooseView(view==='3d'||(view!=='2d'&&innerWidth>=600))
  controls()
  if(testing) {
    document.body.classList.add('trial')
    $('#load').hidden=true
    $('#observations').hidden=false
    reset(levels[2],trial==='2'?'fixed_one':'rubble_surge')
  }
  else openPlan()
}
void launch().catch(err=>{tip('加载失败','请刷新页面重试。');console.error(err)})
