import './style.css'
import {Sound,lanePan} from '../audio/sound'
import {roads,type Road} from '../core/types'
import {FirstPersonBoard} from './fps/fpsBoard'
import {FpsHud} from './fps/hud'
import {today,dateLabel,interruption} from './daily'
import {Campaign, type Reward} from './campaign'
import {$,stageNames,icon,mini,intros,laneNames,prizes} from './art'
import {count,end,size} from './wall'
import {recipe,blockNames} from './recipe'
import {hz,health,type Input} from './battle'
import {resumePanel,closePanel,endPanel,helpPanel,confirmPanel,credits,pausePanel,dailyTeaserPanel,blueprintPanel} from './panels'
import {records,type Comparison} from './records'
import {exportCard,exportSummary} from './report'
import {SaveSlot} from './storage'
import {formations} from './workshop'
import {TutorialDirector,threatHint} from './coaching'
import {Bench} from './bench'
import {WEAPON_SPECS,type FpsTool,type QualityPreset,type WeaponId} from './contracts'

type Mode='loading'|'ready'|'playing'|'result'|'workshop'|'trial'
const sound=new Sound()
const field=$<HTMLElement>('field')
const panel=$<HTMLDialogElement>('modal')
const attack=$<HTMLButtonElement>('attack')
// The WebGL2 first-person board is the only renderer; there is no 2D fallback.
let board:FirstPersonBoard
const fpsHud=new FpsHud()
const TOOL_KEYS:FpsTool[]=['prybar','ballista','oil','fire_lance','mortar']
let activeTool:FpsTool='prybar'
const narrow=matchMedia('(max-width:680px)')
const portraitMedia=matchMedia('(max-width:680px) and (orientation:portrait)')
const coarse=matchMedia('(pointer:coarse)')
const reduced=matchMedia('(prefers-reduced-motion:reduce)')
const desktopKeys=$('shortcuts').innerHTML
const touchMode=()=>narrow.matches||coarse.matches
let hitstopUntil=0
let prevKills=0
let readyFlashUntil=0
// Structural mode is the only mode: full tactical structure in 3D first person.
let run=new Campaign(Math.floor(Math.random()*65536),false,true)
let bench:Bench|undefined
let report=''
let comparison:Comparison|undefined
let battle=run.battle
let mode:Mode='loading'
let held=false,press=false
let queuedAim:Input|undefined
let lastAim:Input={aim:1,depth:1}
let slot=new SaveSlot()
let unlocked=false
const unlockKey='wall.siege.dailyUnlocked'
try{unlocked=localStorage.getItem(unlockKey)==='1'}catch{/* memory only */}
let onboarded=false
const onboardKey='wall.siege.onboarded.v1'
try{onboarded=localStorage.getItem(onboardKey)==='1'}catch{/* memory only */}
const tutorial=new TutorialDirector()
let pointerDownInfo:{button:number;x:number;y:number}|undefined
function markOnboarded(){
  onboarded=true
  try{localStorage.setItem(onboardKey,'1')}catch{/* memory only */}
}
function hideOnboarding(){
  $('onboarding').hidden=true
  board?.controls.setIntroOverview(false)
}
function switchRun(day?:number){
  bench=undefined
  fromPause=false
  slot=new SaveSlot(undefined,day)
  pending=slot.read()
  warning()
  // Campaign and daily challenge both run the tactical structure in 3D first person.
  run=day===undefined?new Campaign(Math.floor(Math.random()*65536),false,true):new Campaign(day,true,true)
  const hash=run.daily?'#daily-'+run.seed:'#campaign'
  if(location.hash!==hash){
    try{history.replaceState(null,'',hash)}catch{/* file URLs may restrict history */}
  }
  if(!pending&&run.daily)openBench()
  else ready()
  if(pending)resumePanel(pending.run,!!pending.shop,unlocked)
}
$('modeLink').onclick=()=>switchRun(run.daily?undefined:today())
$('todayLink').onclick=()=>switchRun(today())
$('dailyTeaser').onclick=()=>dailyTeaserPanel(run.stage)
let midnight:number|undefined
function updateDayLink(){
  clearTimeout(midnight)
  const link=$('todayLink')
  link.hidden=true
  if(!run.daily||!['workshop','ready'].includes(mode))return
  const day=today()
  link.hidden=run.seed===day
  link.textContent='挑战今天 · '+dateLabel(day)+' UTC'
  // Never replace a live challenge or an unfinished blueprint at midnight.
  midnight=window.setTimeout(updateDayLink,(day+1)*86400000-Date.now()+100)
}
let pending:ReturnType<typeof Campaign.resume>|undefined
function save(){
  slot.write(run.snapshot(bench?.shop))
  warning()
}
function warning(){
  $('saveWarning').hidden=!slot.warning
  $('saveWarning').textContent=slot.warning
}
function checkSave(){
  slot.check()
  warning()
  if(slot.warning&&pending&&panel.open&&panel.classList.contains('resume')){
    panel.querySelector('p')!.textContent=slot.warning+' 刷新可读取最新进度。'
  }
}
window.addEventListener('storage',checkSave)
window.addEventListener('pageshow',checkSave)
window.addEventListener('beforeunload',event=>{
  if(live()||mode==='workshop'){
    event.preventDefault()
    event.returnValue=true
  }
})
let pendingFirst:Road|undefined
let last=0,accumulator=0,previousHUD='',lastDraw=0,resultTime=0
let fromPause=false
let alertUntil=0
let hadBoss=false
let finishFrameTime=0
const heard=new WeakSet<object>()
const warned=new WeakSet<object>()
let lastAuto=0
let wasLocked=false
const esc=()=>{held=press=false;queuedAim=undefined}
const live=()=>mode==='playing'||mode==='trial'
const now=()=>performance.now()

function notify(message:string,life=1300){
  $('alert').textContent=message
  alertUntil=now()+life
}
function html(id:string,content:string){
  const el=$(id)
  if(el.dataset.content===content)return
  el.dataset.content=content
  el.innerHTML=content
}
// The 3D board animates continuously (camera, physics, VFX); coalesce draws so
// mode changes inside a tick cannot start a second loop.
let scheduled=false
function requestDraw(){
  if(scheduled)return
  scheduled=true
  requestAnimationFrame(draw)
}
function invalidate(){
  lastDraw=0
  requestDraw()
}
function syncViewport(){
  const portrait=portraitMedia.matches||(narrow.matches&&window.innerHeight>window.innerWidth*1.12)
  document.body.classList.toggle('portrait',portrait)
  board?.resize()
}
window.addEventListener('resize',()=>{syncViewport();invalidate()})
portraitMedia.addEventListener('change',syncViewport)
reduced.addEventListener('change',invalidate)
function updateControls(){
  syncViewport()
  invalidate()
  $('shortcuts').innerHTML=touchMode()
    ?`<div>${icon('aim')}准星所指即撬砖目标，点画面锁定视角并连投</div><div>${icon('bricks')}点城门路名可锁定取砖路，再点取消</div>`
    :desktopKeys
  previousHUD=''
}
narrow.addEventListener('change',updateControls)
coarse.addEventListener('change',updateControls)
function setMode(next:Mode){
  mode=next
  esc()
  last=lastDraw=accumulator=0
  previousHUD=''
  finishFrameTime=0
  document.body.classList.toggle('inShop',mode==='workshop')
  document.body.classList.toggle('play',mode==='playing')
  $('workshop').hidden=mode!=='workshop'
  $('alert').textContent=''
  alertUntil=0
  $('volley').textContent=''
  if(panel.open)closePanel()
  if(board&&mode!=='playing'&&mode!=='trial')board.controls.unlock()
  const stage=mode==='workshop'||mode==='trial'?3:run.stage
  updateDayLink()
  $('modeLink').hidden=!unlocked||!['ready','workshop'].includes(mode)
  $('modeLink').textContent=run.daily?'返回四场战役':'每日挑战 · 霜冠王'
  $('dailyTeaser').hidden=unlocked||run.daily||mode!=='ready'
  $('dailyTeaser').textContent='🔒 每日挑战 · 霜冠王（四战通关解锁 · 96 砖寒冰/磁石）'
  $('steps').innerHTML=run.daily?'<div class="step current">每日挑战 · '+dateLabel(run.seed)+' UTC</div>':stageNames.map((v,i)=>`<div class="step ${i===stage?'current':i<stage?'done':''}"><i>${i<stage?icon('check'):i===2?icon('crown'):i+1}</i>${v}</div>`).join('')
  $('pause').hidden=mode==='workshop'||mode==='trial'
  $('blueprint').hidden=mode==='workshop'||mode==='trial'
  $('lanes').hidden=mode==='trial'
  $('shortcuts').hidden=mode==='trial'
  if(mode!=='playing')$('coachBanner').hidden=true
  if(mode!=='ready')$('onboarding').hidden=true
  updateControls()
}

function ready(){
  comparison=undefined
  battle=run.battle
  setMode('ready')
  hadBoss=false
  hitstopUntil=0
  prevKills=0
  lastAim={aim:1,depth:1}
  selectTool('prybar',true,true)
  tutorial.start(false)
  const showIntro=!run.daily&&run.stage===0&&!onboarded
  $('onboarding').hidden=!showIntro
  if(board){
    board.controls.setTacticalMode(false)
    board.controls.setIntroOverview(showIntro)
    board.controls.lookAtLane(1)
  }
  pendingFirst=run.stage===3?run.first:undefined
  battle.locked=pendingFirst
  battle.tick({aim:1})
  attack.disabled=false
  refresh()
}
function start(withTutorial=false){
  if(mode!=='ready')return
  hideOnboarding()
  tutorial.start(withTutorial&&!run.daily&&run.stage===0)
  if(!withTutorial&&!run.daily&&run.stage===0)markOnboarded()
  if(board){
    board.controls.setIntroOverview(false)
    board.controls.setTacticalMode(false)
    board.controls.lookAtLane(1)
  }
  setMode('playing')
  save()
  sound.unlock()
  sound.play('pick')
  if(run.daily)notify('第 6 秒霜冠王入场，控制可打断召唤',2200)
  else if(withTutorial)notify('演练开始：跟随上方提示完成两招核心战术',2200)
  else notify('左键撬砖开缺口 · 右键/F 缺口重武 · C 探头 · Tab 俯视',2400)
  refresh()
}
function openBench(){
  if(!bench){
    const shop=pending?.shop??run.rebuild()
    if(run.stage===2)run.deploy(shop)
    bench=new Bench(shop,trial,deploy,()=>sound.play('pick'),save,records.find(run)?.opening)
  }
  setMode('workshop')
  bench.render()
  scrollTo(0,0)
}
function deploy(){
  if(!bench)return
  run.deploy(bench.shop)
  bench=undefined
  save()
  ready()
  scrollTo(0,0)
  sound.play('win')
}
function trial(){
  if(!bench)return
  const {shop,focus,formation,aim}=bench
  battle=shop.trial(focus,formation,aim)
  const {baseline,current}=shop.compare(focus,formation,aim)
  const delta=(key:keyof typeof current)=>{
    const diff=Number((current[key]-baseline[key]).toFixed(1))
    return (diff>0?'+':'')+diff
  }
  report=formations[formation]+' · '+laneNames[aim]+' · 对比入坊时'+laneNames[shop.originalFirst]+'首发<br>伤害 '+current.damage+'（'+delta('damage')+'） 击破 '+current.kills+'（'+delta('kills')+'） 控制 '+current.stun+' 秒（'+delta('stun')+'）'
  setMode('trial')
  // Trial replays stay in the full 3D first-person theatre.
  if(board)board.controls.lookAtLane(aim)
  scrollTo(0,0)
  sound.play('break')
  refresh()
}

function lock(lane?:Road){
  const b=battle
  if(mode!=='ready'&&mode!=='playing')return
  if(lane!==undefined && !size(b.wall[lane])){notify('这一路已没有砖');return}
  pendingFirst=undefined
  b.locked=lane===b.locked?undefined:lane
  sound.play('pick')
  notify(b.locked===undefined?'自动选择砖最多的一路':'从'+laneNames[b.locked]+'取砖 · 再按一次解除')
  refresh()
}
function refresh(){
  const b=battle,s=b.stats,ammo=count(b.wall),preview=mode==='trial'
  const king=b.enemies.find(e=>e.kind==='king')
  if(king&&!hadBoss){
    notify(king.summoner?'霜冠王登场 · 每 4 秒召唤快兵！':'铁冠王登场 · 集火中路！',1850)
    hadBoss=true
    sound.play('blast')
  }
  $('boss').hidden=!king
  if(king){
    const next=king.summoner?b.nextSummon:undefined
    const name=king.summoner?'霜冠王'+(next?' · '+laneNames[next.lane]+'召唤 '+Math.max(0,next.time-b.seconds).toFixed(1)+'s':''):'铁冠王'
    const title=$('boss').querySelector('b')!
    const life=$('boss').querySelector('strong')!
    const hp=king.hp+' / '+health.king
    if(title.textContent!==name)title.textContent=name
    if(life.textContent!==hp){
      $('boss').querySelector('i')!.style.width=100*king.hp/health.king+'%'
      life.textContent=hp
    }
  }
  const key=[b.frame>>2,!!b.lastCombo,b.locked,ammo,b.reserve,s.throws,s.combos,s.kills,b.crashed,s.lost,b.gate,b.enemies.length,mode,now()<readyFlashUntil].join('/')
  if(previousHUD===key)return
  previousHUD=key
  if(mode==='playing'&&now()>=alertUntil){
    const hint=threatHint(b)
    if($('alert').textContent!==hint)$('alert').textContent=hint
  }else if(mode==='ready'&&now()>=alertUntil&&!$('alert').textContent){
    $('alert').textContent=run.stage===0?'点击「开始新兵演练」或直接开战':'查看新城墙，准备好后点「开战」'
  }
  html('hp',Array.from({length:5},(_,i)=>i<b.gate?icon('shield'):'<svg class="down"><use href="#shield"/></svg>').join(''))
  $('hp').setAttribute('aria-label','耐久 '+b.gate+' / 5')
  $('count').textContent=String(preview&&bench?count(bench.shop.wall):ammo)
  $('reserve').textContent=b.reserve?'备用 +'+b.reserve:''
  $('kills').textContent=String(s.kills)
  if(s.kills>prevKills){
    prevKills=s.kills
    if(!reduced.matches){
      const el=$('kills')
      el.classList.remove('pop')
      void el.offsetWidth
      el.classList.add('pop')
    }
  }
  const crashEl=$('crashed')
  crashEl.hidden=!b.crashed||preview
  if(b.crashed)crashEl.textContent='漏 '+b.crashed
  const total=b.schedule.length
  const progress=Math.floor(100*b.arrived/total)
  $('status').textContent=preview?'无损试射':mode==='ready'?'准备迎战':mode==='result'?(b.result==='won'?'战斗胜利':'城门失守'):'入场 '+progress+'%'
  $('remaining').textContent='余敌 '+b.remaining+' / '+total
  $('percent').style.width=progress+'%'
  $('resolved').style.width=100*(total-b.remaining)/total+'%'
  for(const lane of roads){
    const el=$('lanes').children[lane] as HTMLButtonElement
    const n=size(b.wall[lane])
    el.classList.toggle('locked',b.locked===lane)
    el.classList.toggle('empty',n===0)
    el.setAttribute('aria-pressed',String(b.locked===lane))
    el.querySelector('span')!.textContent=n?String(n):'空'
  }
  const from=b.source(true),line=b.wall[from],stack=line[end(line,true)]
  const perkInfo=b.perks.map(k=>prizes[k].name).join(' · ')
  let text=''
  if(stack && !preview){
    const r=recipe(stack)
    const plus=b.perks.includes('shards')?' · 碎石阵':''
    text=mini(stack)+`<div><strong>${r.name}</strong><em>${laneNames[from]}取材 · ${stack.length} 砖</em><p>${r.details.join(' · ')}${plus}</p></div>`
  }else if(!preview)text='<div><strong>紧急投石索</strong><p>按住左键仍可攻击</p></div>'
  html('loadout',text)
  $('loadout').hidden=!text
  if(preview){
    attack.disabled=false
    const fired=bench!.shop.wall[bench!.focus.lane][bench!.focus.col]
    const result=bench!.formation==='summon'
      ?b.nextSummon?' · 等待召唤':b.prevented?' · 打断成功，拦下 2 人':' · 援军到场':''
    const msg=b.lastCombo?report+result:recipe(fired).name+' · 飞行中'
    html('mission','<button data-again="true">再试一炮</button><small>'+msg+'</small>')
    html('attack','返回工坊')
    attack.classList.remove('waiting')
    return
  }
  const label=run.daily?'每日挑战':run.stage===2?'首领战':'第 '+(run.stage+1)+' 战'
  let caption=run.daily?'冰冻或震晕可打断召唤，磁石聚敌后引爆。':intros[run.stage]
  if(touchMode()&&run.stage===0)caption='准星对准砖缝按住连投，右键或 F 发射缺口重武。'
  if(mode==='ready'&&b.locked!==undefined&&pendingFirst===undefined)
    caption='锁定'+laneNames[b.locked]+'取砖，仍可瞄准三路。再点路名解除。'
  if(mode==='playing'){
    const feeding=b.source(),feed=b.wall[feeding]
    const next=feed[end(feed,false)]?.at(-1)
    let extra=perkInfo||(b.locked!==undefined?'再点路名解除':b.cooldown?'撬塌墙体或重武':touchMode()?'点画面锁定准星':'右键/F 缺口重武 · 空格齐射')
    const summon=king?.summoner?b.nextSummon:undefined
    if(summon&&stack&&!b.cooldown&&summon.time-b.seconds<=2.5){
      const window=interruption(stack,b.frame,summon.time)
      if(window==='now')extra='现在对准霜冠王连投可打断'
      else if(window==='early')extra='瞄准霜冠王，稍等再投'
      else if(window==='none')extra='需寒冰或重砖打断'
    }
    caption=ammo?((b.locked!==undefined?'锁定':'自动')+' · '+laneNames[feeding]+'供弹'+(next?'「'+blockNames[next]+'」':'')+' · '+extra):'注意城门，优先击破攻城锤！'
  }
  const opening=mode==='ready'&&run.stage===3
    ?'<button data-opening="true">瞄准中路 · 齐射开战</button>'
    :mode==='playing'&&king&&ammo
      ?'<button data-king="true" '+(b.cooldown?'disabled':'')+'>齐射打王</button>':''
  html('mission',`<div class="headline"><span class="seal ${run.stage===2?'red':''}">${label}</span><strong>${run.daily?'霜冠王':stageNames[run.stage]}</strong>${opening}</div><p>${caption}</p>`)
  const waiting=mode==='playing'&&b.cooldown>0
  attack.classList.toggle('waiting',waiting)
  attack.classList.toggle('readyPop',mode==='playing'&&!waiting&&now()<readyFlashUntil)
  attack.style.setProperty('--cool',(1-b.cooldown/4)*100+'%')
  attack.title=mode==='playing'?'Space · 消耗一整垛砖打出备用组合齐射':''
  attack.disabled=mode==='result'||mode==='playing'&&!ammo
  html('attack',mode==='ready'?(run.stage===0?'开始迎战':'开战')+' '+icon('advance'):waiting?'冷却 '+b.cooldown.toFixed(1)+' 秒':icon('spark')+' 备用齐射')
}
function charge(){
  if(mode!=='playing')return
  lastAim={aim:board.lastPick.aimLane,depth:board.lastPick.aimDepth}
  if(battle.cooldown>0){battle.controls.coolingCombo++;notify('备用齐射冷却中',530);return}
  if(!battle.target(lastAim.aim)){
    const nearest=battle.enemies.slice().sort((a,b)=>b.progress-a.progress)[0]
    if(nearest)lastAim={aim:nearest.lane,depth:nearest.progress}
    else {battle.controls.emptyCombo++;notify('瞄准有敌人的路',720);return}
  }
  queuedAim=lastAim
}

// ---- First-person tool belt & gap heavy weapons -------------------------------
function flashSlot(tool:FpsTool){
  const slot=document.querySelector<HTMLElement>(`#heavySlots .slot[data-tool="${tool}"]`)
  if(!slot)return
  slot.classList.remove('flash')
  void slot.offsetWidth
  slot.classList.add('flash')
}
function selectTool(tool:FpsTool,silent=false,allowLocked=false){
  if(!TOOL_KEYS.includes(tool))return
  if(!allowLocked&&tool!=='prybar'&&board){
    const lane=board.lastPick.aimLane
    const status=battle.getGapWeapons(lane).find(w=>w.weapon===tool)
    if(!status?.unlocked){
      const spec=WEAPON_SPECS[tool]
      if(!silent){
        sound.play('block')
        flashSlot(tool)
        notify(spec.shortName+'未解锁 · 需'+spec.requirement,1600)
      }
      return
    }
  }
  activeTool=tool
  board?.setTool(tool)
  if(!silent)sound.play('pick')
}
/** Fire one gap weapon on a lane, explaining every failure (lock, cooldown, reserve). */
function fireWeapon(id:WeaponId,lane:Road=board?.lastPick.aimLane??lastAim.aim){
  if(mode!=='playing')return false
  const b=battle,spec=WEAPON_SPECS[id]
  const status=b.getGapWeapons(lane).find(w=>w.weapon===id)
  if(!status?.unlocked){notify(spec.shortName+'未解锁 · 需'+spec.requirement,1500);return false}
  if(b.frame<b.weaponReady[id]){notify(spec.shortName+'冷却 '+((b.weaponReady[id]-b.frame)/hz).toFixed(1)+'s',900);return false}
  if(b.reserve<spec.reserveCost){notify('储备砖不足 · '+spec.shortName+'需 '+spec.reserveCost+' 砖',1100);return false}
  if(!b.fireHeavyWeapon(lane,id))return false
  board?.triggerToolAction('fire')
  sound.play('blast')
  notify(laneNames[lane]+' · '+spec.name+'发射！',1100)
  return true
}
/**
 * Right click / F / Space: fire the selected heavy weapon, or with the prybar
 * selected auto-pick the first unlocked and ready gap weapon on the aimed lane.
 * Falls back to the classic bottom-brick combo volley when no weapon is available.
 */
function gapWeapon(lane:Road=board?.lastPick.aimLane??lastAim.aim){
  if(mode!=='playing')return false
  if(activeTool!=='prybar')return fireWeapon(activeTool,lane)
  const auto=battle.getGapWeapons(lane).find(w=>w.unlocked&&battle.frame>=battle.weaponReady[w.weapon]&&battle.reserve>=WEAPON_SPECS[w.weapon].reserveCost)
  if(auto&&fireWeapon(auto.weapon,lane))return true
  charge()
  return false
}
/** R: fill the most urgent empty cell of a lane from the foundation row upwards. */
function repairLane(lane:Road){
  if(mode!=='playing')return false
  const b=battle,section=b.structure[lane]
  if(b.reserve<=0){notify('储备砖不足 · 击破回收或战后补给',1200);return false}
  for(let row=0;row<section.rows;row++)for(let col=0;col<section.cols;col++){
    if(section.cells[col]?.[row])continue
    if(b.repairBrick({lane,col,row})){
      board?.triggerToolAction('pry')
      sound.play('pick',lanePan(lane))
      if(activeTool!=='prybar'){
        const stillUnlocked=b.getGapWeapons(lane).find(w=>w.weapon===activeTool)?.unlocked
        if(!stillUnlocked){
          selectTool('prybar',true,true)
          notify('缺口已闭合，切回撬棍 · 备砖 -1',1300)
          return true
        }
      }
      notify('修补'+laneNames[lane]+'缺口 · 备砖 -1',1100)
      return true
    }
  }
  notify(laneNames[lane]+'墙体完整，无需修补',900)
  return false
}
/** Left click: clear intruders, pry the aimed brick, fire the heavy tool or throw bricks. */
function primary(pick=board.lastPick){
  if(!live()||mode==='trial')return
  const b=battle
  const inside=pick.enemy?.phase==='inside'||
    (pick.hitType!=='brick'&&pick.distance<=5.5&&b.enemies.some(e=>e.lane===pick.aimLane&&e.phase==='inside'&&e.hp>0))
  if(inside&&b.clearInside(pick.aimLane)){
    board.triggerToolAction('pry')
    sound.play('heavy')
    notify('已清剿突入马道的快兵！',1100)
    return
  }
  if(activeTool!=='prybar'){fireWeapon(activeTool,pick.aimLane);return}
  if(pick.hitType==='brick'&&pick.brick&&pick.withinReach){
    const preview=pick.preview??b.getPreview(pick.brick)
    if(b.pullBrick(pick.brick,pick.aimLane,'player')){
      board.triggerToolAction('pry')
      sound.play('pry',lanePan(pick.brick.lane))
      if(preview.clusters.length){
        board.controls.addTrauma(.55)
        notify('楔石已抽！半面墙即将倾倒！',1300)
      }
      return
    }
  }
  // Empty crosshair: hold to keep throwing bricks down the aimed lane.
  lastAim={aim:pick.aimLane,depth:pick.aimDepth}
  held=press=true
  board.triggerToolAction('throw')
}

// ---- Pointer-lock input loop (with safe unlocked click-vs-drag fallback) -----
field.addEventListener('contextmenu',e=>e.preventDefault())
field.addEventListener('pointerdown',e=>{
  if((e.button!==0&&e.button!==2)||panel.open||!live()&&mode!=='ready')return
  if((e.target as HTMLElement).closest('#lanes,#onboarding,#coachBanner'))return
  e.preventDefault()
  sound.unlock()
  if(mode==='ready'){
    if(!$('onboarding').hidden)return
    start(false)
    board.controls.lock()
    return
  }
  if(!board.controls.isLocked){
    if(e.button===2){gapWeapon(board.lastPick.aimLane);return}
    pointerDownInfo={button:e.button,x:e.clientX,y:e.clientY}
    return
  }
  if(e.button===2){gapWeapon(board.lastPick.aimLane);return}
  primary(board.lastPick)
})
window.addEventListener('pointerup',e=>{
  if(e.button===0)held=false
  if(pointerDownInfo&&e.button===pointerDownInfo.button){
    const moved=Math.hypot(e.clientX-pointerDownInfo.x,e.clientY-pointerDownInfo.y)
    pointerDownInfo=undefined
    if(moved<6&&!board.controls.didDrag&&live()&&!panel.open){
      board.controls.lock()
      primary(board.lastPick)
    }
  }
})
window.addEventListener('pointercancel',()=>{held=false;pointerDownInfo=undefined})
$('obStart').onclick=()=>{sound.unlock();start(true);board?.controls.lock()}
$('obSkip').onclick=()=>{sound.unlock();start(false);board?.controls.lock()}
$('coachSkip').onclick=()=>{tutorial.dismiss();markOnboarded();$('coachBanner').hidden=true}
$('lanes').innerHTML=roads.map(l=>`<button data-lane="${l}" style="--x:${50+(l-1)*6.3/26*100}%" title="锁定或解除取砖来源"><small>${l+1}</small>${laneNames[l]}<span></span></button>`).join('')
$('lanes').onclick=e=>{
  const btn=(e.target as HTMLElement).closest<HTMLButtonElement>('button')
  if(btn)lock(Number(btn.dataset.lane) as Road)
}
fpsHud.bindHeavySlotClicks(selectTool)
attack.onclick=()=>{
  if(mode==='ready')start()
  else if(mode==='trial')openBench()
  else gapWeapon()
}
$('mission').onclick=e=>{
  const el=e.target as HTMLElement
  if(mode==='trial'&&el.closest('[data-again]'))trial()
  if(mode==='playing'&&el.closest('[data-king]')){
    const king=battle.enemies.find(en=>en.kind==='king')
    if(king&&!battle.cooldown)queuedAim={aim:king.lane,depth:king.progress,targetKing:true}
  }
  if(mode==='ready'&&run.stage===3&&el.closest('[data-opening]')){
    start()
    lastAim={aim:1,depth:1}
    charge()
  }
}

function panelBack(){
  if(panel.classList.contains('resume'))return
  if(panel.classList.contains('confirm')){
    if(pending)resumePanel(pending.run,!!pending.shop,unlocked)
    else if(mode==='result')endPanel(run,comparison)
    else pausePanel(run)
    return
  }
  if(panel.classList.contains('summary')&&mode==='result'||panel.classList.contains('rewards'))return
  if(fromPause&&(panel.classList.contains('help')||panel.classList.contains('blueprint'))){pausePanel(run);fromPause=false;return}
  closePanel()
  last=lastDraw=0
  requestDraw()
}
function pause(){
  if(['loading','result','workshop','trial'].includes(mode)||panel.open)return
  esc()
  board?.controls.unlock()
  fromPause=false
  pausePanel(run)
}
panel.oncancel=e=>{e.preventDefault();panelBack()}
panel.onclick=e=>{
  const button=(e.target as HTMLElement).closest<HTMLButtonElement>('button')
  if(!button)return
  sound.unlock()
  const reward=button.dataset.prize as Reward|undefined
  if(reward&&run.choices.includes(reward)){
    run.choose(reward)
    save()
    ready()
    sound.play('win')
    notify('已装备「'+prizes[reward].name+'」 · 查看新墙后点「开战」',2800)
    return
  }
  const cmd=button.dataset.do??''
  // Pause dialog buttons carry "quality:high|medium|low"; a plain switch case cannot match them.
  if(cmd.startsWith('quality:')){setQuality(cmd.slice(8) as QualityPreset);return}
  switch(cmd){
    case 'daily':switchRun(today());break
    case 'campaign':switchRun();break
    case 'card':exportCard(run);break
    case 'export':exportSummary(run,panel.querySelector<HTMLSelectElement>('[name=topic]')?.value);break
    case 'back':panelBack();break
    case 'menu':pausePanel(run);break
    case 'blueprint':fromPause=fromPause||panel.classList.contains('summary');blueprintPanel(run);break
    case 'help':fromPause=fromPause||panel.classList.contains('summary');helpPanel();break
    case 'notices':credits();break
    case 'confirm':confirmPanel(run.daily);break
    case 'work':openBench();break
    case 'retry':run.retry();ready();break
    case 'resume':
      if(!pending)return
      run=pending.run
      if(run.battle.result==='won'){
        battle=run.battle
        setMode('result')
        refresh()
        endPanel(run)
      }else if(pending.shop)openBench()
      else ready()
      pending=undefined
      break
    case 'new':
      run=run.daily?new Campaign(run.seed,true,true):new Campaign((pending?.run.seed??run.seed)+1,false,true)
      pending=undefined
      bench=undefined
      if(run.daily)openBench()
      else {save();ready()}
      break
  }
}
$('pause').onclick=pause
$('blueprint').onclick=()=>{
  if(mode==='loading'||mode==='workshop'||mode==='trial')return
  esc()
  board?.controls.unlock()
  fromPause=false
  blueprintPanel(run)
}
// Quality is shared by the header select, the pause dialog buttons and the 3D renderer.
let quality:QualityPreset=(localStorage.getItem('wall.siege.quality.v1') as QualityPreset|null)??'high'
if(!['high','medium','low'].includes(quality))quality='high'
function setQuality(q:QualityPreset){
  quality=q
  try{localStorage.setItem('wall.siege.quality.v1',q)}catch{/* Optional. */}
  $<HTMLSelectElement>('quality').value=q
  panel.querySelectorAll<HTMLElement>('[data-do^="quality:"]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.do==='quality:'+q)))
  board?.setQuality(q)
}
$<HTMLSelectElement>('quality').value=quality
$<HTMLSelectElement>('quality').onchange=e=>setQuality((e.target as HTMLSelectElement).value as QualityPreset)
$('guide').onclick=()=>{esc();fromPause=false;helpPanel()}
$('sound').onclick=()=>{
  sound.enabled=!sound.enabled
  sound.unlock()
  sound.play('pick')
  $('sound').setAttribute('aria-label',sound.enabled?'静音':'开启音效')
  $('sound').innerHTML=icon(sound.enabled?'soundOn':'soundOff')
}
window.addEventListener('keydown',e=>{
  if(e.target instanceof HTMLInputElement||e.target instanceof HTMLSelectElement)return
  if(mode==='workshop'&&!panel.open&&(e.ctrlKey||e.metaKey)&&e.code==='KeyZ'){
    e.preventDefault()
    bench?.undo()
    return
  }
  if(panel.open||e.ctrlKey||e.metaKey||e.altKey||mode==='loading')return
  if(e.code==='Escape'||e.code==='KeyP'){
    if(e.code==='Escape'&&board?.controls.tacticalMode){
      board.controls.setTacticalMode(false)
      return
    }
    // Esc releases pointer lock natively (never delivered while locked); an explicit pause also unlocks.
    if(board)board.controls.unlock()
    if(mode==='trial')openBench()
    else pause()
    return
  }
  if(mode==='workshop'||mode==='trial'||mode==='result')return
  if(e.code==='Space'){
    e.preventDefault()
    if(!e.repeat)mode==='ready'?start(!$('onboarding').hidden):gapWeapon()
    return
  }
  if(e.repeat)return
  if(e.code==='KeyM'){fpsHud.toggleMinimap();return}
  if(e.code==='KeyB'){
    if(mode==='ready'||mode==='playing'){
      esc();board?.controls.unlock();fromPause=false;blueprintPanel(run)
    }
    return
  }
  if(e.code==='KeyF')gapWeapon()
  if(e.code==='KeyR')repairLane(board.lastPick.aimLane)
  if(e.code==='KeyQ')lock()
  const tool=TOOL_KEYS[Number(e.code.at(-1))-1]
  if(e.code.startsWith('Digit')&&tool)selectTool(tool)
})
window.addEventListener('blur',()=>{held=false;if(mode==='playing')pause();else esc()})
document.addEventListener('visibilitychange',()=>{
  if(document.hidden&&mode==='playing')pause()
  if(!document.hidden){updateDayLink();invalidate()}
})

function tick(){
  const b=battle
  if(mode==='trial'){
    if(b.frame<108)b.tick({aim:bench!.aim})
    return
  }
  const beforeFire=b.stats.throws+b.stats.sling,beforeCombo=b.stats.combos
  const prior=b.lastCombo
  const {echoes,recovered}=b.stats
  const {prevented,called}=b
  const cooling=b.cooldown>0
  // Pointer moves between the tap and the next physics tick must not
  // redirect a volley. A prior projectile can still clear its lane first.
  b.tick({...(queuedAim??lastAim),fire:held||press,combo:!!queuedAim,slowMo:board.controls.slowMoActive})
  if(queuedAim&&b.stats.combos===beforeCombo&&count(b.wall)){
    b.controls.emptyCombo++
    notify('目标已清空，未消耗砖块',850)
  }
  press=false
  queuedAim=undefined
  if(b.prevented>prevented)notify('打断召唤！少来 '+(b.prevented-prevented)+' 名快兵',1700)
  if(b.called>called)notify('援军已到 · '+(b.called-called)+' 名快兵',1150)
  if(cooling&&!b.cooldown){sound.play('ready');readyFlashUntil=now()+650}
  if(b.stats.echoes>echoes)sound.play('echo')
  if(b.stats.recovered>recovered)sound.play('recover')
  for(const enemy of b.enemies){
    if(enemy.kind!=='ram')continue
    if(enemy.progress<=.75){warned.delete(enemy);continue}
    if(!warned.has(enemy)){
      warned.add(enemy)
      notify(laneNames[enemy.lane]+'攻城锤逼近！',1150)
      sound.play('warning')
    }
  }
  if(b.lastCombo && b.lastCombo!==prior){
    const {name,kills,damage}=b.lastCombo
    $('volley').textContent=name+(damage?' · 击破 '+kills+' · '+damage+' 伤害':' · 目标已清空')
    if(kills>=3)notify(name+' ×'+kills+' 击破！',1500)
  }
  if(b.stats.combos!==beforeCombo){
    sound.play('break')
    const shot=b.flights.find(f=>f.combo)
    if(shot)$('volley').textContent=recipe(shot.load.bricks).name+' · 发射'
    if(pendingFirst!==undefined){pendingFirst=undefined;b.locked=undefined}
  }
  if(b.stats.throws+b.stats.sling>beforeFire)sound.play('throw')
  if(b.locked!==undefined && !size(b.wall[b.locked])){
    b.locked=undefined
    pendingFirst=undefined
    notify('此路已空，自动换路',1100)
  }
  if(b.result!=='playing'){
    if(run.cleared)comparison=records.finish(run)
    if(run.cleared&&!run.daily){
      unlocked=true
      try{localStorage.setItem(unlockKey,'1')}catch{/* memory only */}
    }
    if(b.result==='won'&&run.stage<3)save()
    held=press=false
    setMode('result')
    resultTime=now()
    sound.play(b.result==='won'?'win':'lose')
  }
}

function draw(t:number){
  scheduled=false
  if(mode==='loading'||mode==='workshop'||document.hidden||panel.open){last=0;return}
  if(alertUntil&&t>=alertUntil){alertUntil=0;$('alert').textContent='';previousHUD=''}
  const delta=Math.min(.2,Math.max(0,last?(t-last)/1000:0))
  last=t
  // Shift tactical slow motion (or tutorial soft slow-mo) scales the fixed-step accumulator,
  // keeping the simulation deterministic (same ticks, just slower wall-clock).
  const tut=mode==='playing'?tutorial.update(battle,t):{active:false,step:'done' as const,text:'',softSlowMo:false}
  const coachEl=$('coachBanner')
  coachEl.hidden=!tut.active
  if(tut.active){
    const textEl=coachEl.querySelector('.coachText')!
    if(textEl.textContent!==tut.text)textEl.textContent=tut.text
    if(tut.step==='observe_and_defend'&&!onboarded)markOnboarded()
  }
  const slow=live()&&(board.controls.slowMoActive||tut.softSlowMo)
  if(live()&&t>=hitstopUntil){
    accumulator+=delta*hz*(board.controls.slowMoActive?.3:tut.softSlowMo?.45:1)
    while(accumulator>=1&&live()){
      accumulator--
      tick()
    }
  }
  if(mode==='result'&&t-resultTime>=660){endPanel(run,comparison);return}
  requestDraw()
  const b=battle
  // Let the final hit finish animating without adding time to the score.
  if(b.result!=='playing'&&!finishFrameTime)finishFrameTime=t
  const visualFrame=b.frame+(finishFrameTime?Math.floor((t-finishFrameTime)*hz/1000):0)
  for(const effect of b.effects){
    if(effect.frame>visualFrame||heard.has(effect))continue
    heard.add(effect)
    const pan=lanePan(effect.at.lane)
    if(effect.kind==='jump'||effect.kind==='push')sound.play('bounce',pan)
    if(effect.kind==='freeze')sound.play('freeze',pan)
    if(effect.kind==='pull')sound.play('pull',pan)
    if(effect.kind==='block')sound.play('block',pan)
    if(effect.kind==='phase'){
      board.controls.addTrauma(.75)
      sound.play('phase',pan)
      fpsHud.triggerHitmarker('crit')
      notify('铁冠王护甲碎裂！趁震晕集火输出！',2000)
      if(!reduced.matches&&mode==='playing')hitstopUntil=Math.max(hitstopUntil,t+42)
    }
    if(effect.kind==='pierce'&&t-lastAuto>65){sound.play('heavy',pan);fpsHud.triggerHitmarker('crit');lastAuto=t}
    if(effect.kind==='crash'){board.controls.addTrauma(.48);sound.play('break',pan)}
    if(effect.kind==='breach'){board.controls.addTrauma(.92);sound.play('breach',pan)}
    if(effect.kind==='blast'){
      board.controls.addTrauma(.62)
      sound.play('blast',pan)
      fpsHud.triggerHitmarker('crit')
      if(!reduced.matches&&mode==='playing')hitstopUntil=Math.max(hitstopUntil,t+30)
    }
    if(effect.kind==='hit'){
      fpsHud.triggerHitmarker(effect.fatal?'kill':'hit')
      if(t-lastAuto>68){lastAuto=t;sound.play('hit',pan)}
    }
    // Tactical structure effects: cracking masonry warns, collapses and heavy weapons thunder.
    if(effect.kind==='crack'){board.controls.addTrauma(.2);sound.play('crack',pan)}
    if(effect.kind==='collapse'){board.controls.addTrauma(.8);sound.play('collapse',pan);fpsHud.triggerHitmarker('crit')}
    if(effect.kind==='ballista'||effect.kind==='mortar'){board.controls.addTrauma(.35);sound.play('heavy',pan)}
    if(effect.kind==='oil'||effect.kind==='flame')sound.play('blast',pan)
    if(effect.kind==='intrude'){board.controls.addTrauma(.5);sound.play('intrude',pan);notify('警报！快兵从缺口突入马道！',1600)}
    if(effect.kind==='repair')sound.play('pick',pan)
  }
  refresh()
  const elapsed=lastDraw?Math.min(.16,(t-lastDraw)/1000):0
  lastDraw=t
  const pick=board.lastPick
  if(mode==='playing'){
    lastAim={aim:pick.aimLane,depth:pick.aimDepth}
    // Keep viewmodel honest: if aiming at a lane where active weapon is locked, return to prybar.
    if(activeTool!=='prybar'&&!b.getGapWeapons(pick.aimLane).find(w=>w.weapon===activeTool)?.unlocked){
      selectTool('prybar',true,true)
    }
  }
  document.body.classList.toggle('tactical',board.controls.tacticalMode)
  board.render(b,elapsed,{
    aim:pick.aimLane,
    ready:mode==='ready',
    visualFrame,
    tacticalMode:board.controls.tacticalMode,
    hoveredBrick:pick.brick,
    hoveredPreview:pick.preview,
    activeTool,
    slowMoActive:board.controls.slowMoActive||tut.softSlowMo,
    quality
  })
  const pos=board.controls.position3D
  fpsHud.update(b,board.lastPick,{
    activeTool,
    locked:board.controls.isLocked,
    lockUnsupported:board.controls.lockUnsupported,
    hasInteractedUnlocked:board.controls.hasInteractedUnlocked,
    tacticalMode:board.controls.tacticalMode,
    introOverview:board.controls.introOverview,
    modalOpen:panel.open,
    slowMoEnergy:board.controls.slowMoEnergy,
    slowMoActive:board.controls.slowMoActive||tut.softSlowMo,
    mode,
    aimLane:board.lastPick.aimLane,
    playerX:pos.x,
    playerYaw:board.controls.yaw
  })
  // Losing pointer lock (Esc) only shows the lock prompt; pausing stays explicit.
  if(board.controls.isLocked!==wasLocked){
    wasLocked=board.controls.isLocked
    document.body.classList.toggle('locked',wasLocked)
  }
}

// ---- Read-only automation hooks (Playwright WebGL2 tests) ---------------------
interface Wall3dDebug{
  getState():{
    mode:Mode;frame:number;stage:number;kills:number;bricks:number;gate:number;reserve:number
    activeTool:FpsTool;aimLane:Road;locked:boolean;tacticalMode:boolean;slowMoActive:boolean;slowMoEnergy:number
    tacticalStats:Record<string,number>;cooldown:number;weaponReady:Record<WeaponId,number>
    lastPickSummary:Record<string,unknown>
    weaponStatuses:{weapon:WeaponId;unlocked:boolean;requirement:string;reserveCost:number;cooldownRemaining:number}[]
  }
  setYawPitch(yaw:number,pitch:number):void
  lookAtLane(lane:Road):void
  setTactical(on:boolean):void
  setTool(tool:FpsTool):void
  pullHovered():boolean
  fireWeapon(id:WeaponId):boolean
  startGame():void
  openWorkshop():void
}
declare global{interface Window{__wall3d?:Wall3dDebug}}
function installDebugHooks(){
  window.__wall3d={
    getState(){
      const pick=board.lastPick
      const lane=pick.aimLane
      return {
        mode,
        frame:battle.frame,
        stage:run.stage,
        kills:battle.stats.kills,
        bricks:count(battle.wall),
        gate:battle.gate,
        reserve:battle.reserve,
        activeTool,
        aimLane:lane,
        locked:board.controls.isLocked,
        tacticalMode:board.controls.tacticalMode,
        slowMoActive:board.controls.slowMoActive,
        slowMoEnergy:Number(board.controls.slowMoEnergy.toFixed(3)),
        tacticalStats:{...battle.tacticalStats},
        cooldown:battle.cooldown,
        weaponReady:{...battle.weaponReady},
        lastPickSummary:{
          hitType:pick.hitType,
          aimLane:pick.aimLane,
          aimDepth:Number(pick.aimDepth.toFixed(3)),
          distance:Number.isFinite(pick.distance)?Number(pick.distance.toFixed(2)):null,
          withinReach:pick.withinReach,
          brick:pick.brick?{...pick.brick}:null,
          stressLevel:pick.preview?.stressLevel??null,
          outwardCount:pick.preview?.outwardCount??0,
          estimatedDamage:pick.preview?.estimatedDamage??0,
          enemyKind:pick.enemy?.kind??null,
          enemyPhase:pick.enemy?.phase??null
        },
        weaponStatuses:battle.getGapWeapons(lane).map(w=>({
          weapon:w.weapon,
          unlocked:w.unlocked,
          requirement:w.requirement,
          reserveCost:w.reserveCost,
          cooldownRemaining:Math.max(0,battle.weaponReady[w.weapon]-battle.frame)
        }))
      }
    },
    setYawPitch(yaw,pitch){board.controls.setYawPitch(yaw,pitch)},
    lookAtLane(lane){board.controls.lookAtLane(lane)},
    setTactical(on){board.controls.setTacticalMode(on)},
    setTool(tool){selectTool(tool,true,true)},
    pullHovered(){primary(board.lastPick);return true},
    fireWeapon(id){return fireWeapon(id)},
    startGame(){start(false)},
    openWorkshop(){
      if(!run.daily&&run.stage<2){
        bench=undefined
        run=new Campaign(today(),true,true)
      }
      openBench()
    }
  }
}

async function init(){
  sound.prepare()
  const canvas=$<HTMLCanvasElement>('world')
  if(!window.WebGL2RenderingContext||!canvas.getContext('webgl2',{antialias:true,alpha:true,powerPreference:'high-performance'})){
    throw Error('当前浏览器不支持 WebGL2，无法进入 3D 城墙守防。请改用最新版 Chrome / Edge / Firefox。')
  }
  board=new FirstPersonBoard(canvas)
  await board.init()
  board.setQuality(quality)
  board.setTool(activeTool)
  canvas.addEventListener('webglcontextlost',e=>{
    e.preventDefault()
    if(mode==='playing')pause()
    const boot=$('boot')
    boot.hidden=false
    boot.textContent='WebGL 上下文丢失 · 请刷新页面重新进入 3D 守防'
  })
  installDebugHooks()
  const day=location.hash.match(/^#daily-(\d{1,5})$/)
  switchRun(unlocked&&day?Number(day[1]):undefined)
  requestDraw()
  $('boot').hidden=true
}
init().catch(e=>{
  const boot=$('boot')
  boot.hidden=false
  boot.textContent='3D 战场加载失败：'+(e instanceof Error?e.message:String(e))
  console.error(e)
})
