import './style.css'
import {Sound} from '../audio/sound'
import {roads,type Road} from '../core/types'
import {CanvasBoard} from './canvasBoard'
import {SiegeBoard,pointOnLane,project,setPortraitView,viewMetrics} from './board'
import {today,dateLabel,interruption} from './daily'
import {Campaign, type Reward} from './campaign'
import {$,stageNames,icon,mini,intros,laneNames,prizes} from './art'
import {count,end,size} from './wall'
import {recipe,blockNames} from './recipe'
import {hz,health,type Input} from './battle'
import {Feedback,type Cursor} from './feedback'
import {resumePanel,closePanel,endPanel,helpPanel,confirmPanel,credits,pausePanel,dailyTeaserPanel} from './panels'
import {records,type Comparison} from './records'
import {exportCard,exportSummary} from './report'
import {SaveSlot} from './storage'
import {formations} from './workshop'
import {firstBattleHint,threatHint} from './coaching'
import {Bench} from './bench'

type Mode='loading'|'ready'|'playing'|'result'|'workshop'|'trial'
const sound=new Sound()
const marks=$<HTMLCanvasElement>('marks')
const panel=$<HTMLDialogElement>('modal')
const attack=$<HTMLButtonElement>('attack')
let board:SiegeBoard|CanvasBoard
const feedback=new Feedback(marks)
const narrow=matchMedia('(max-width:680px)')
const portraitMedia=matchMedia('(max-width:680px) and (orientation:portrait)')
const coarse=matchMedia('(pointer:coarse)')
const reduced=matchMedia('(prefers-reduced-motion:reduce)')
const desktopKeys=$('shortcuts').innerHTML
const touchMode=()=>narrow.matches||coarse.matches
let trauma=0
let hitstopUntil=0
let prevKills=0
let readyFlashUntil=0
let run=new Campaign(Math.floor(Math.random()*65536))
let bench:Bench|undefined
let report=''
let comparison:Comparison|undefined
let battle=run.battle
let mode:Mode='loading'
let cursor:Cursor|undefined
let pointer=-1,held=false,press=false
let queuedAim:Input|undefined
let lastAim:Input={aim:1,depth:1}
let slot=new SaveSlot()
let unlocked=false
const unlockKey='wall.siege.dailyUnlocked'
try{unlocked=localStorage.getItem(unlockKey)==='1'}catch{/* memory only */}
function switchRun(day?:number){
  bench=undefined
  fromPause=false
  slot=new SaveSlot(undefined,day)
  pending=slot.read()
  warning()
  run=day===undefined?new Campaign(Math.floor(Math.random()*65536)):new Campaign(day,true)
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
const esc=()=>{held=press=false;queuedAim=undefined;pointer=-1;cursor=undefined}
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
// Static boards do not need a perpetual animation loop. Always coalesce
// invalidations so that mode changes inside a tick cannot start a second loop.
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
  const changed=setPortraitView(portrait)
  const {w:vw}=viewMetrics()
  for(const lane of roads){
    const btn=$('lanes').children[lane] as HTMLElement|undefined
    if(btn)btn.style.setProperty('--x',(50+(lane-1)*6.3/vw*100)+'%')
  }
  if(changed)invalidate()
}
window.addEventListener('resize',()=>{syncViewport();invalidate()})
portraitMedia.addEventListener('change',syncViewport)
reduced.addEventListener('change',invalidate)
function updateControls(){
  syncViewport()
  invalidate()
  $('shortcuts').innerHTML=touchMode()
    ?`<div>${icon('aim')}指尖上方为瞄准点（带吸附），拖动连投，点「抽底齐射」放组合炮</div><div>${icon('bricks')}点城门路名可锁定取砖路，再点取消</div>`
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
  feedback.clearBanner()
  if(panel.open)closePanel()
  const stage=mode==='workshop'||mode==='trial'?3:run.stage
  updateDayLink()
  $('modeLink').hidden=!unlocked||!['ready','workshop'].includes(mode)
  $('modeLink').textContent=run.daily?'返回四场战役':'每日挑战 · 霜冠王'
  $('dailyTeaser').hidden=unlocked||run.daily||mode!=='ready'
  $('dailyTeaser').textContent='🔒 每日挑战 · 霜冠王（四战通关解锁 · 96 砖寒冰/磁石）'
  $('steps').innerHTML=run.daily?'<div class="step current">每日挑战 · '+dateLabel(run.seed)+' UTC</div>':stageNames.map((v,i)=>`<div class="step ${i===stage?'current':i<stage?'done':''}"><i>${i<stage?icon('check'):i===2?icon('crown'):i+1}</i>${v}</div>`).join('')
  $('pause').hidden=mode==='workshop'||mode==='trial'
  $('lanes').hidden=mode==='trial'
  $('shortcuts').hidden=mode==='trial'
  updateControls()
}

function ready(){
  comparison=undefined
  battle=run.battle
  setMode('ready')
  hadBoss=false
  trauma=0
  hitstopUntil=0
  prevKills=0
  $('field').style.transform=''
  lastAim={aim:1,depth:1}
  pendingFirst=run.stage===3?run.first:undefined
  battle.locked=pendingFirst
  battle.tick({aim:1})
  attack.disabled=false
  refresh()
}
function start(){
  if(mode!=='ready')return
  setMode('playing')
  save()
  sound.unlock()
  sound.play('pick')
  if(run.daily)notify('第 6 秒霜冠王入场，控制可打断召唤',2200)
  else if(run.stage===3)notify('重砖、火药或组合炮可直接破盾',2200)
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
  invalidate()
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
    const hint=run.stage===0?firstBattleHint(b,touchMode(),lastAim.aim,held):threatHint(b)
    if($('alert').textContent!==hint)$('alert').textContent=hint
  }else if(mode==='ready'&&now()>=alertUntil&&!$('alert').textContent){
    $('alert').textContent=run.stage===0?'点击下方「开始迎战」或直接点按敌阵开火':'查看新城墙，准备好后点「开战」'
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
  if(touchMode()&&run.stage===0)caption='在敌人下方按住连投，点抽底打出组合炮。'
  if(mode==='ready'&&b.locked!==undefined&&pendingFirst===undefined)
    caption='锁定'+laneNames[b.locked]+'取砖，仍可瞄准三路。再点路名解除。'
  if(mode==='playing'){
    const feeding=b.source(),feed=b.wall[feeding]
    const next=feed[end(feed,false)]?.at(-1)
    let extra=perkInfo||(b.locked!==undefined?'再点路名解除':b.cooldown?'扫射两翼':touchMode()?'点抽底发射组合':'右键或空格抽底')
    const summon=king?.summoner?b.nextSummon:undefined
    if(summon&&stack&&!b.cooldown&&summon.time-b.seconds<=2.5){
      const window=interruption(stack,b.frame,summon.time)
      if(window==='now')extra='现在抽底直击霜冠王可打断'
      else if(window==='early')extra='瞄准霜冠王，稍等再抽底'
      else if(window==='none')extra='需寒冰或上层重砖打断'
    }
    caption=ammo?((b.locked!==undefined?'锁定':'自动')+' · '+laneNames[feeding]+'连投'+(next?'「'+blockNames[next]+'」':'')+' · '+extra):'注意城门，优先击破攻城锤！'
  }
  const opening=mode==='ready'&&run.stage===3
    ?'<button data-opening="true">瞄准中路 · 抽底开战</button>'
    :mode==='playing'&&king&&ammo
      ?'<button data-king="true" '+(b.cooldown?'disabled':'')+'>抽底打王</button>':''
  html('mission',`<div class="headline"><span class="seal ${run.stage===2?'red':''}">${label}</span><strong>${run.daily?'霜冠王':stageNames[run.stage]}</strong>${opening}</div><p>${caption}</p>`)
  const waiting=mode==='playing'&&b.cooldown>0
  const teachCombo=mode==='playing'&&run.stage===0&&s.combos===0&&!waiting&&ammo>0&&(s.throws>=1||b.enemies.length>=3)
  attack.classList.toggle('waiting',waiting)
  attack.classList.toggle('guidePulse',teachCombo)
  attack.classList.toggle('readyPop',mode==='playing'&&!waiting&&now()<readyFlashUntil)
  attack.style.setProperty('--cool',(1-b.cooldown/4)*100+'%')
  attack.disabled=mode==='result'||mode==='playing'&&!ammo
  html('attack',mode==='ready'?(run.stage===0?'开始迎战':'开战')+' '+icon('advance'):waiting?'冷却 '+b.cooldown.toFixed(1)+' 秒':icon('spark')+' 抽底齐射')
}
function aimAt(e:PointerEvent|MouseEvent){
  const rect=marks.getBoundingClientRect()
  const x=Math.min(1,Math.max(0,(e.clientX-rect.left)/rect.width))
  const fingerY=(e.clientY-rect.top)/rect.height
  const touch='pointerType' in e&&e.pointerType==='touch'
  const offsetPx=touch?Math.min(40,rect.height*.15):0
  const y=Math.min(1,Math.max(0,fingerY-offsetPx/rect.height))
  const {w:vw}=viewMetrics()
  const {aim:rawAim,depth:rawDepth}=pointOnLane(x,y)
  const rawOffset=(x-.5)*vw-(rawAim-1)*6.3
  let aim:Road=rawAim, depth=rawDepth, offset=rawOffset, snapped=false
  // Magnetic aim-assist: lock smoothly onto nearby enemies in the aimed lane,
  // or gently snap across a lane divider on touch when the aimed lane is empty.
  const sameLane=battle.enemies.filter(enemy=>enemy.lane===rawAim)
  const pool=sameLane.length?sameLane:(touch?battle.enemies.filter(enemy=>Math.abs(enemy.lane-rawAim)===1):[])
  const radius=sameLane.length?(touch?.17:.095):.11
  let bestDist=radius, bestEnemy=undefined as typeof battle.enemies[number]|undefined
  for(const enemy of pool){
    const p=project(enemy)
    const d=Math.hypot(p.x-x,(p.y-y)*.82)-enemy.progress*.025
    if(d<bestDist){bestDist=d;bestEnemy=enemy}
  }
  if(bestEnemy){
    aim=bestEnemy.lane
    depth=bestEnemy.progress
    offset=bestEnemy.offset
    snapped=true
  }
  lastAim={aim,depth,offset}
  cursor={...lastAim,x,y,fingerY:touch?fingerY:undefined,snapped}
}
function charge(){
  if(mode!=='playing')return
  if(battle.cooldown>0){battle.controls.coolingCombo++;notify('抽底冷却中',530);return}
  if(!battle.target(lastAim.aim)){
    const nearest=battle.enemies.slice().sort((a,b)=>b.progress-a.progress)[0]
    if(!cursor && nearest)lastAim={aim:nearest.lane,depth:nearest.progress}
    else {battle.controls.emptyCombo++;notify('瞄准有敌人的路',720);return}
  }
  queuedAim=lastAim
}
marks.oncontextmenu=e=>e.preventDefault()
marks.onpointerdown=e=>{
  if(e.button!==0&&e.button!==2)return
  if(mode==='ready')start()
  if(mode!=='playing'||pointer!==-1&&pointer!==e.pointerId)return
  sound.unlock()
  aimAt(e)
  if(e.button===0){
    pointer=e.pointerId
    marks.setPointerCapture(pointer)
    held=press=true
  }else charge()
}
marks.onpointermove=e=>{
  if(mode!=='playing'||pointer!==-1&&e.pointerId!==pointer)return
  aimAt(e)
  // Pointer events report a chorded second button as a move, not another down.
  if(e.pointerType==='mouse'&&e.button===2&&(e.buttons&2))charge()
  if(e.pointerType==='mouse'&&e.button===0){
    held=!!(e.buttons&1)
    if(held)press=true
  }
}
marks.onpointerup=e=>{
  if(e.pointerId!==pointer&&pointer!==-1)return
  pointer=-1
  held=false
  if(e.pointerType!=='mouse')cursor=undefined
}
marks.onpointerleave=()=>{if(!held)cursor=undefined}
marks.onpointercancel=esc
marks.onlostpointercapture=()=>{pointer=-1;held=false}
$('lanes').innerHTML=roads.map(l=>`<button data-lane="${l}" style="--x:${50+(l-1)*6.3/26*100}%" title="锁定或解除取砖来源（${l+1}）"><small>${l+1}</small>${laneNames[l]}<span></span></button>`).join('')
$('lanes').onclick=e=>{
  const btn=(e.target as HTMLElement).closest<HTMLButtonElement>('button')
  if(btn)lock(Number(btn.dataset.lane) as Road)
}
attack.onclick=()=>{
  if(mode==='ready')start()
  else if(mode==='trial')openBench()
  else charge()
}
$('mission').onclick=e=>{
  const el=e.target as HTMLElement
  if(mode==='trial'&&el.closest('[data-again]'))trial()
  if(mode==='playing'&&el.closest('[data-king]')){
    const king=battle.enemies.find(e=>e.kind==='king')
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
    else pausePanel(run,board instanceof SiegeBoard)
    return
  }
  if(panel.classList.contains('summary')&&mode==='result'||panel.classList.contains('rewards'))return
  if(fromPause&&panel.classList.contains('help')){pausePanel(run,board instanceof SiegeBoard);fromPause=false;return}
  closePanel()
  last=lastDraw=0
  requestDraw()
}
function pause(){
  if(['loading','result','workshop','trial'].includes(mode)||panel.open)return
  esc()
  fromPause=false
  pausePanel(run,board instanceof SiegeBoard)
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
  switch(button.dataset.do){
    case 'daily':switchRun(today());break
    case 'campaign':switchRun();break
    case 'lite':
      activateLight()
      pausePanel(run,false)
      break
    case 'card':exportCard(run);break
    case 'export':exportSummary(run,panel.querySelector<HTMLSelectElement>('[name=topic]')?.value);break
    case 'back':panelBack();break
    case 'menu':pausePanel(run,board instanceof SiegeBoard);break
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
      run=run.daily?new Campaign(run.seed,true):new Campaign((pending?.run.seed??run.seed)+1)
      pending=undefined
      bench=undefined
      if(run.daily)openBench()
      else {save();ready()}
      break
  }
}
$('pause').onclick=pause
$('guide').onclick=()=>{esc();fromPause=false;helpPanel()}
$('sound').onclick=()=>{
  sound.enabled=!sound.enabled
  sound.unlock()
  sound.play('pick')
  $('sound').setAttribute('aria-label',sound.enabled?'静音':'开启音效')
  $('sound').innerHTML=icon(sound.enabled?'soundOn':'soundOff')
}
window.addEventListener('keydown',e=>{
  if(e.target instanceof HTMLInputElement)return
  if(mode==='workshop'&&!panel.open&&(e.ctrlKey||e.metaKey)&&e.code==='KeyZ'){
    e.preventDefault()
    bench?.undo()
    return
  }
  if(panel.open||e.ctrlKey||e.metaKey||e.altKey||mode==='loading')return
  if(e.code==='Escape'||e.code==='KeyP'){
    if(mode==='trial')openBench()
    else pause()
    return
  }
  if(mode==='workshop'||mode==='trial')return
  if(e.code==='Space'){
    e.preventDefault()
    if(!e.repeat)mode==='ready'?start():charge()
  }
  if(e.code==='KeyQ')lock()
  if(['Digit1','Digit2','Digit3'].includes(e.code)&&!e.repeat)lock((Number(e.code.at(-1))-1) as Road)
})
window.addEventListener('blur',()=>{if(mode==='playing')pause();else esc()})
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
  b.tick({...(queuedAim??lastAim),fire:held||press,combo:!!queuedAim})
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
    if(kills>=3)feedback.flashBanner(name+' ×'+kills+' 击破！',b.frame)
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
  if(live()&&t>=hitstopUntil){
    accumulator+=delta*hz
    while(accumulator>=1&&live()){
      accumulator--
      tick()
    }
  }
  if(mode==='result'&&t-resultTime>=660){endPanel(run,comparison);return}
  const still=mode==='ready'&&(board instanceof CanvasBoard||reduced.matches)
  const settled=mode==='trial'&&(battle.frame>=108||finishFrameTime&&t-finishFrameTime>900)
  if(!still&&!settled)requestDraw()
  if(!live()&&lastDraw&&t-lastDraw<50)return
  const b=battle
  // Let the final hit finish animating without adding time to the score.
  if(b.result!=='playing'&&!finishFrameTime)finishFrameTime=t
  const visualFrame=b.frame+(finishFrameTime?Math.floor((t-finishFrameTime)*hz/1000):0)
  let addTrauma=0
  for(const effect of b.effects){
    if(effect.frame>visualFrame||heard.has(effect))continue
    heard.add(effect)
    if(effect.kind==='jump'||effect.kind==='push')sound.play('bounce')
    if(effect.kind==='freeze')sound.play('freeze')
    if(effect.kind==='pull')sound.play('pull')
    if(effect.kind==='block')sound.play('block')
    if(effect.kind==='phase'){
      addTrauma=Math.max(addTrauma,.75)
      sound.play('phase')
      notify('铁冠王护甲碎裂！趁震晕集火输出！',2000)
      if(!reduced.matches&&mode==='playing')hitstopUntil=Math.max(hitstopUntil,t+42)
    }
    if(effect.kind==='pierce'&&t-lastAuto>65){sound.play('heavy');lastAuto=t}
    if(effect.kind==='crash'){addTrauma=Math.max(addTrauma,.48);sound.play('break')}
    if(effect.kind==='breach'){addTrauma=Math.max(addTrauma,.92);sound.play('breach')}
    if(effect.kind==='blast'){
      addTrauma=Math.max(addTrauma,.62)
      sound.play('blast')
      if(!reduced.matches&&mode==='playing')hitstopUntil=Math.max(hitstopUntil,t+30)
    }
    if(effect.kind==='hit'&&t-lastAuto>68){lastAuto=t;sound.play('hit')}
  }
  if(!reduced.matches){
    if(addTrauma)trauma=Math.min(1,trauma+addTrauma)
    if(trauma>0){
      const mag=trauma*trauma*7.5
      const ox=(Math.sin(t*.09)*mag).toFixed(2)
      const oy=(Math.cos(t*.13)*mag).toFixed(2)
      $('field').style.transform=`translate(${ox}px,${oy}px)`
      trauma=Math.max(0,trauma-delta*3.1)
    }else if($('field').style.transform){
      $('field').style.transform=''
    }
  }
  refresh()
  const elapsed=lastDraw?Math.min(.16,(t-lastDraw)/1000):0
  lastDraw=t
  board.render(b,elapsed,cursor?.aim,mode==='ready',visualFrame)
  feedback.draw(b,cursor,visualFrame)
}
function activateLight(){
  // A WebGL canvas cannot be rebound to 2D. Keep the overlay (and thus input
  // bindings) and the existing Battle while replacing only the world layer.
  const canvas=$<HTMLCanvasElement>('world')
  const replacement=canvas.cloneNode(false) as HTMLCanvasElement
  canvas.replaceWith(replacement)
  const old=board
  board=new CanvasBoard(replacement)
  board.render(battle,0,cursor?.aim)
  if(old instanceof SiegeBoard)old.dispose()
  last=lastDraw=accumulator=0
  requestDraw()
}
async function init(){
  sound.prepare()
  const canvas=$<HTMLCanvasElement>('world')
  const lite=new URLSearchParams(location.search).get('mode')==='2d'
  try{
    if(lite||!window.WebGL2RenderingContext||!window.DecompressionStream||
      !canvas.getContext('webgl2',{antialias:true,alpha:true,powerPreference:'high-performance'})){
      board=new CanvasBoard(canvas)
    }else{
      board=new SiegeBoard(canvas)
      await board.init()
      const fallback=()=>{
        if(!canvas.isConnected)return
        if(mode==='playing')pause()
        activateLight()
        if(panel.classList.contains('summary')&&panel.open&&mode==='playing')pausePanel(run,false)
        $('viewNote').hidden=false
      }
      canvas.addEventListener('webglcontextlost',fallback,{once:true})
      if(canvas.getContext('webgl2')?.isContextLost())fallback()
    }
  }catch(error){
    activateLight()
    console.warn('3D 加载失败，切换轻量沙盘',error)
  }
  const day=location.hash.match(/^#daily-(\d{1,5})$/)
  switchRun(unlocked&&day?Number(day[1]):undefined)
  requestDraw()
  $('boot').hidden=true
}
init().catch(e=>{
  $('boot').textContent='沙盘加载失败，请使用较新的浏览器。'+e.message
  console.error(e)
})
