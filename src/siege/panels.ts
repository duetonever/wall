import {$,icon,stageNames,laneNames,trophy,prizes} from './art'
import type {Campaign} from './campaign'
import type {Battle} from './battle'
import {roads} from '../core/types'
import {ELEMENT_NAMES,TEMPLATE_NAMES,WEAPON_SPECS,type Element} from './contracts'
import {evaluateGapWeapons,hasBreachRisk} from './structure'
import {blockNames} from './recipe'
import {dateLabel,today} from './daily'
import {records,type Comparison} from './records'
import {score,topics} from './report'
import {count} from './wall'
import notices from './notices.txt?raw'

const panel=$<HTMLDialogElement>('modal')
export function showPanel(name:string,html:string){
  panel.className=name
  panel.innerHTML=html
  if(!panel.open)panel.showModal()
  document.body.classList.add('modalOpen')
  panel.scrollTop=0
  panel.focus({preventScroll:true})
}
export function closePanel(){
  panel.close()
  panel.innerHTML=''
  document.body.classList.remove('modalOpen')
}
export const action=(id:string,title:string,primary=false)=>`<button data-do="${id}" class="${primary?'primary':''}">${title}</button>`
const newDay=(run:Campaign)=>run.daily&&run.seed!==today()?action('daily','挑战今天 · '+dateLabel(today())):''
const x=action('back',icon('cross'))
const badge=(s:string)=>`<div class="strap"><span>${s}</span></div>`
function stageRating(run:Campaign){
  if(!run.structuralMode)return ''
  const r=score(run.battle),s=r.structural!
  const gap=r.grade==='S'?'已达最高 S 级':r.grade==='A'?`距 S 级还差 ${85-r.points} 分`:`距 A 级还差 ${65-r.points} 分`
  return `<div class="stageRating"><strong>本关评级 ${r.grade} · ${r.points} 分</strong><span>${gap}</span><small>技巧 ${s.mastery}/35 · 防守 ${s.defense}/25 · 节砖 ${s.efficiency}/20 · 战术 ${s.tactical}/20</small></div>`
}
const stats=(kills:number,combos:number,explosions:number,wallCrashes?:number,breaches?:number,collapses?:number)=>`<div class="stats"><strong>击破 <b>${kills}</b></strong>${wallCrashes!==undefined?`<strong>撞墙 <b>${wallCrashes}</b></strong>`:''}${breaches!==undefined?`<strong>破门 <b>${breaches}</b></strong>`:''}${collapses!==undefined?`<strong>外塌 <b>${collapses}</b></strong>`:combos>0?`<strong>组合炮 <b>${combos}</b></strong>`:''}<strong>爆炸 <b>${explosions}</b></strong></div>`
function lossAdvice(run:Campaign){
  const b=run.battle,s=b.stats,t=b.tacticalStats,left=count(b.wall)
  if(b.intruderBreaches>0)return `有 ${b.intruderBreaches} 名快兵从大缺口突入马道并破门！下次看到小地图中线红闪时，及时按 <b>R 键消耗备砖补墙</b>，或转身左键贴脸清剿。`
  if(s.breaches>=3){
    if(b.structuralMode && t.collapses===0)return `城门在空路被突破 ${s.breaches} 次且尚未触发「外塌倒塌」！先看左上小地图，等盾阵靠墙后对准中路<b>金色楔石</b>左键触发整排砸扁，并留意补墙。`
    return `城门被突破 ${s.breaches} 次！空路受击会直接扣耐久，及时按 <b>R 键补墙</b>封堵缺口并优先拦截攻城锤与破墙工兵。`
  }
  if(t.collapses===0)return '本场尚未触发「外塌倒塌」！先看左上三路小地图，等盾阵靠墙后对准中路<b>金色楔石</b>点左键即可成排砸扁。'
  if(t.weaponKills===0)return '已撬开缺口但未使用缺口重武！留意下方槽位解锁提示，按 <b>右键或 F</b> 可透过枪眼释放床弩/滚油/喷火/臼炮。'
  if(left>=18)return `失守时城墙还剩 <b>${left} 块砖</b>，两翼敌人逼近时可按 <b>C 探头</b>或 <b>Tab 俯视</b>快速转火。`
  return '空路受击会扣耐久，优先拦截攻城锤与破墙工兵，必要时按 R 补墙或切重武解围。'
}
function laneAutopsy(run:Campaign){
  const b=run.battle
  const items=b.laneStats.map((l,i)=>{
    const fell=b.breachLane===i
    const wallCrashes=Math.max(0,l.crashed-l.breaches)
    const detail=l.breaches?`破门 ${l.breaches} 次`:l.lost?`损 ${l.lost} 砖`:'守住'
    return `<span class="laneChip ${fell?'fell':l.crashed||l.lost?'warn':'ok'}"><b>${laneNames[i]}</b> 撞墙 ${wallCrashes} · ${detail}</span>`
  }).join('')
  return `<div class="autopsy">${items}</div>`
}
const exportLink=`<div class="export">
  <label>哪一步最难懂？
    <select name="topic"><option value="">可不选</option>${Object.entries(topics).map(([id,name])=>'<option value="'+id+'">'+name+'</option>').join('')}</select>
  </label>
  ${action('export','导出试玩摘要 JSON')}
  <small>含操作用时和所选反馈，仅下载到本机</small>
</div>`
function bestLine(run:Campaign,comparison?:Comparison){
  if(run.stage!==3)return ''
  const best=comparison?.best??records.find(run)
  if(!best)return ''
  const prefix=run.daily?'本日':'同奖励路线'
  const old=comparison?.previous
  const label=!comparison?'':old===undefined?' · 首次通关':best.points>old?' · 新纪录 +'+(best.points-old):''
  return '<p class="bestLine">'+prefix+'最佳 '+best.points+' 分'+label+(best.opening?'<br>纪录首炮 '+best.opening:'')+'</p>'
}
export function endPanel(run:Campaign,comparison?:Comparison){
  const b=run.battle,s=b.stats
  if(b.result==='lost'){
    const breachName=b.breachLane!==undefined?laneNames[b.breachLane]+'失守':'城门失守'
    const wallCrashes=Math.max(0,b.crashed-s.breaches)
    showPanel('summary',`${trophy('broken')}${badge(run.daily?'每日挑战 · 霜冠王':'第 '+(run.stage+1)+' 战 · '+stageNames[run.stage])}
    <h2>${breachName}</h2><p>${lossAdvice(run)}</p>
    ${laneAutopsy(run)}
    ${stats(s.kills,s.combos,s.explosions,wallCrashes,s.breaches,b.structuralMode?b.tacticalStats.collapses:undefined)}
    <div class="dialogButtons">${newDay(run)}${run.daily?action('campaign','返回战役'):action('confirm','从头再来')}${run.stage===3?action('work','重新砌墙'):''}${action('retry','重试本场',true)}</div>${exportLink}`)
    return
  }
  if(run.choices.length){
    const n=count(b.wall)+b.reserve
    const clean=b.crashed===0&&s.breaches===0
    const summaryLine=clean
      ?`<span class="perfectTag">完美零漏防</span> 击破 ${s.kills} / ${b.schedule.length} 名敌人 · 基础补给 <b>+40 砖</b>（共 ${n+40} 砖）`
      :`击破 ${s.kills} · 撞墙漏过 ${b.crashed}（折损 ${s.lost} 砖） · 补给 <b>+40 砖</b>（共 ${n+40} 砖）`
    showPanel('rewards',`${badge('第 '+(run.stage+1)+' 战 · 胜利')}<h2>挑一件战利品</h2>
      <p>${summaryLine}</p>
      ${stageRating(run)}
      <div class="cards">${run.choices.map(r=>{
        const prize=prizes[r]
        return `<button class="reward" data-prize="${r}"><span class="seal">${prize.tag}</span>
          ${trophy(r)}<strong>${prize.name}</strong><span class="explain">${prize.desc}</span>
          <span class="pick">选择 ${icon('advance')}</span></button>`
      }).join('')}</div><div class="footnote">下一战 · ${stageNames[run.stage+1]}　/　选完战利品后查看新墙，再点击「开战」</div>`)
    return
  }
  if(run.stage===2){
    showPanel('summary',`${trophy('crown')}${badge('第一章 · 告捷')}<h2>铁冠王倒下了</h2>
      <p>每路扩建一垛，本局的特效砖全部归还。<br>新城墙可装 <b>84 块砖</b>${run.rewards.includes('spring')?'。':'，另有 2 块弹簧砖替换石砖。'}<br>下一步进入工坊自由设计第四场的第一炮。</p>
      ${stageRating(run)}
      ${stats(s.kills,s.combos,s.explosions,b.crashed,undefined,b.structuralMode?b.tacticalStats.collapses:undefined)}<div class="dialogButtons">${action('work','进入自由重组工坊 '+icon('advance'),true)}</div>`)
    return
  }
  const rating=score(b)
  const all=run.history.concat(s)
  const sum=(key:keyof typeof s)=>all.reduce((total,entry)=>total+entry[key],0)
  showPanel('summary',`${badge(run.daily?'每日挑战 · '+dateLabel(run.seed):'四战全胜')}<h2>${run.daily?'霜冠王':'重甲潮'} · ${rating.grade} 级</h2>
    <p>${run.structuralMode?`末战 ${rating.points} 分 · ${b.seconds.toFixed(1)} 秒 · 技巧击破 ${b.tacticalStats.weaponKills+b.tacticalStats.crushed}`:`末战 ${rating.points} 分 · 单炮最高 <b>${b.bestCombo} 击破</b> · ${b.seconds.toFixed(1)} 秒`}<br>城门耐久 ${b.gate} / 5 · 余砖 ${rating.remaining} 块</p>
    ${bestLine(run,comparison)}
    <details><summary>评分明细</summary>${rating.structural?`<p>技巧 ${rating.structural.mastery} / 35 · 防守 ${rating.structural.defense} / 25 · 节砖 ${rating.structural.efficiency} / 20 · 战术 ${rating.structural.tactical} / 20<br>85 分达 S，65 分达 A。外塌压杀、重武击破、零突入与及时补墙都会提高评级。</p>`:`<p>组合炮 ${rating.volley} / 40 · 防守 ${rating.defense} / 20 · 余砖 ${rating.efficiency} / 20 · 速度 ${rating.speed} / 20<br>85 分达 S，65 分达 A。试试把最强一炮留给成队的重甲。</p>`}</details>
    ${stats(sum('kills'),sum('combos'),sum('explosions'))}
    <div class="collection">${run.rewards.map(r=>`<span class="seal">${prizes[r].name}</span>`).join('')}</div>
    <div class="dialogButtons">${newDay(run)}${action('work',run.daily?'重组再战':'重组再战第四场')}${run.daily?action('campaign','返回战役'):action('daily','每日挑战')}${action('card','保存战绩图')}${action('confirm','再来一局',true)}</div>${exportLink}`)
}

const currentQuality=()=>{try{const q=localStorage.getItem('wall.siege.quality.v1');return q==='medium'||q==='low'?q:'high'}catch{return 'high'}}
const qualityButtons=()=>`<div class="qualityGroup" role="group" aria-label="画质挡位"><small>画质挡位</small>${(['high','medium','low'] as const).map(q=>`<button data-do="quality:${q}" aria-pressed="${q===currentQuality()}">${{high:'高',medium:'中',low:'低'}[q]}</button>`).join('')}</div>`
const fpsHelp=`<div class="fpsControls"><b>第一人称守防操作</b>
  <p><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> 巡防马道与塔楼 · <kbd>Shift</kbd> 疾跑 · 无锁模式下拖拽画面或 <kbd>↑↓←→</kbd> 转视角</p>
  <p><kbd>C</kbd> 登垛探头俯瞰 · <kbd>Tab</kbd> 切换/长按战术俯视 · <kbd>M</kbd> 折叠小地图 · <kbd>Q</kbd> 慢放 · <kbd>R</kbd> 补墙 · <kbd>B</kbd> 蓝图</p></div>`
export function pausePanel(run:Campaign){
  const lifted=run.rewards.map(r=>prizes[r].name).join(' · ')
  showPanel('summary',`${badge(run.daily?'每日挑战 · 霜冠王':'第 '+(run.stage+1)+' 战 · '+stageNames[run.stage])}<h2>战斗暂停</h2>
    <p>${lifted?'已获战利品：<b>'+lifted+'</b>':'左键抽砖开缺口 · 右键/F 缺口重武 · 按 C 探头观察敌情。'}</p>
    ${qualityButtons()}${fpsHelp}
    <div class="pauseActions">${action('back','继续游戏',true)}${action('blueprint','查看墙体蓝图')}${action('help','查看玩法')}${action('retry','重试本场')}${newDay(run)}${run.stage===3?action('work','重新砌墙'):''}${run.daily?action('campaign','返回战役'):action('confirm','从头再来')}</div>`)
}
export function resumePanel(run:Campaign,draft:boolean,unlocked:boolean){
  const won=run.battle.result==='won'
  const next=run.stage===2?'继续重组城墙？':'继续领取战利品？'
  showPanel('resume',`${badge(run.daily?'每日挑战 · '+dateLabel(run.seed):'本机存档')}<h2>${won?next:draft?'继续砌墙？':run.daily?'继续挑战霜冠王？':'继续第 '+(run.stage+1)+' 战？'}</h2>
    <p>${won?'第 '+(run.stage+1)+' 战已获胜，无需重打。':draft?'恢复上次排列、首发路与锁定垛。':'从本场开战前恢复，保留已选奖励。'}</p>
    ${bestLine(run)}
    <div class="dialogButtons">${action('resume','继续上次进度',true)}${action('confirm','开新局')}${newDay(run)}${unlocked?(run.daily?action('campaign','返回战役'):action('daily','每日挑战')):''}</div>`)
}
export function confirmPanel(daily:boolean){
  showPanel('confirm',`<h2>${daily?'重新开始每日挑战？':'重新开始四场战斗？'}</h2><p>${daily?'将重置本日挑战的蓝图。四场战役不受影响。':'将替换当前战役进度和本局奖励。'}</p><div class="dialogButtons">${action('back','取消')}${action('new','重新开始',true)}</div>`)
}
export function helpPanel(){
  showPanel('help',`<div class="row"><h2>城墙就是弹药 · 3D 守防指南</h2>${x}</div>
    <div class="lessons">
    <p><b>看清敌情</b>　左上角<b>三路战术图</b>自上而下显示敌潮逼近（按 <kbd>M</kbd> 折叠），四根石墩设有眼高<b>瞭望观察窗</b>。按住 <kbd>C</kbd> 登垛探头俯瞰墙脚，轻点或按住 <kbd>Tab</kbd> 切换战术俯视总览三路。</p>
    <p><b>巡防与撬砖</b>　<kbd>WASD</kbd> 在城头马道与双侧塔楼间巡防（<kbd>Shift</kbd> 疾跑，<kbd>Q</kbd> 慢放）；锁定或拖拽视角瞄准砖缝，左键撬除或贴脸清剿马道快兵。</p>
    <p><b>缺口重武与补墙</b>　抠出竖向枪眼解锁<b>床弩</b>、底层横豁口解锁<b>滚油</b>、方形豁口解锁<b>喷火</b>、顶部大开口解锁<b>臼炮</b>。右键或 <kbd>F</kbd> 发射，按 <kbd>1</kbd>–<kbd>5</kbd> 切道具，<kbd>R</kbd> 消耗备砖修补缺口。</p>
    </div>
    <div class="reference"><div>结构元件</div><div>内侧视觉特征</div><div>战术作用</div>
    <div><b style="color:#8f5808">拱券楔石</b></div><div>暖金镶框 + 45°菱形金块</div><div>抽出引发整段外塌砸扁盾阵并回收备砖</div>
    <div><b style="color:#8f2d18">预埋火药</b></div><div>双面脉动红带 + 火星点</div><div>拆除/撞击引爆 8 格炸出大洞</div>
    <div><b style="color:#3d4140">悬挑重块</b></div><div>双暗铁竖带 + 铁扣菱徽</div><div>高重量砸敌，抽下方楔石触发</div>
    <div><b style="color:#343838">承重石柱</b></div><div>深铁箍环竖柱</div><div>高耐久支点，稳固两侧悬臂</div>
    <div><b style="color:#654328">榫卯加固</b></div><div>木色燕尾榫扣</div><div>扩大横向咬合跨度支撑拱券</div></div>
    <div class="lessons"><p><b>保住城门</b>　盾卫到墙脚会结阵举盾免疫普通单砖，必须靠<b>外塌</b>或<b>缺口重武</b>（床弩/喷火/臼炮）破盾；工兵与盾车会停在中场拆墙，用<b>缺口床弩</b>点杀；快兵会钻入触地高 ≥ 3 的大缺口突入马道。</p></div>
    <div class="row"><button data-do="notices">制作与许可</button>${action('back','明白了',true)}</div>`)
  panel.querySelector('button')!.setAttribute('aria-label','关闭玩法')
}
export function dailyTeaserPanel(stage:number){
  showPanel('help',`<div class="row"><h2>每日挑战 · 霜冠王</h2>${x}</div>
    <div class="lessons">
    <p><b>解锁条件</b>　通关四场战役即可永久解锁（当前进度：第 ${stage+1} / 4 战）。</p>
    <p><b>96 砖终极工坊</b>　解锁 <b>寒冰砖</b>（冻结打断首领召唤）与 <b>磁石砖</b>（聚拢同路敌群后一炮连爆），共有 336 种组合配方可探索。</p>
    <p><b>每日同题竞技</b>　每天按 UTC 日期生成专属城墙与来敌种子，独立保存工坊草稿并记录本日最高分与纪录首炮。</p>
    </div>
    <div class="row"><span></span>${action('back','继续四场战役',true)}</div>`)
}
const ELEMENT_BADGE:Record<Element,string>={
  plain:'·',pier:'柱',keystone:'楔',overhang:'悬',charge:'药',bond:'榫'
}
export function renderBlueprintHtml(battle:Battle,title:string){
  const tpl=TEMPLATE_NAMES[battle.template]
  const lanes=roads.map(lane=>{
    const section=battle.structure[lane]
    const breach=hasBreachRisk(section)
    const weapons=evaluateGapWeapons(section)
      .map(w=>`<span class="bpW ${w.unlocked?'on':''}">${w.unlocked?'✓':'·'}${WEAPON_SPECS[w.weapon].shortName}</span>`).join('')
    const rows:string[]=[]
    for(let row=section.rows-1;row>=0;row--){
      const cols:string[]=[]
      for(let col=0;col<section.cols;col++){
        const cell=section.cells[col]?.[row]
        if(!cell){
          cols.push('<i class="bpCell empty" title="缺口"></i>')
        }else{
          const label=`${blockNames[cell.kind]} · ${ELEMENT_NAMES[cell.element]}`
          cols.push(`<i class="bpCell ${cell.kind} el-${cell.element}" title="${label}">${ELEMENT_BADGE[cell.element]}</i>`)
        }
      }
      rows.push(`<div class="bpRow">${cols.join('')}</div>`)
    }
    return `<section class="bpLane${breach?' breach':''}"><header><b>${laneNames[lane]}</b>${breach?'<em class="bpWarn">大缺口风险</em>':`<span>${section.cols}×${section.rows}</span>`}</header><div class="bpGrid">${rows.join('')}</div><div class="bpWeapons">${weapons}</div></section>`
  }).join('')
  return `<div class="row"><h2>${title}</h2>${x}</div>
    <p class="bpSub">当前蓝图：<b>${tpl.name}</b> — ${tpl.summary}</p>
    <div class="bpLanes">${lanes}</div>
    <div class="bpLegend"><span><i class="elChip el-keystone">楔</i>拱券楔石</span><span><i class="elChip el-overhang">悬</i>悬挑重块</span><span><i class="elChip el-charge">药</i>预埋火药</span><span><i class="elChip el-pier">柱</i>承重石柱</span><span><i class="elChip el-bond">榫</i>榫卯加固</span><span><i class="elChip empty"></i>缺口/射孔</span></div>
    <div class="row"><span></span>${action('back','关闭蓝图',true)}</div>`
}
export function blueprintPanel(run:Campaign){
  const title=run.daily?'霜冠王 · 城墙蓝图':`第 ${run.stage+1} 战 · ${stageNames[run.stage]}蓝图`
  showPanel('help blueprint',renderBlueprintHtml(run.battle,title))
  panel.querySelector('button')?.setAttribute('aria-label','关闭蓝图')
}
export function credits(){
  showPanel('help',`<div class="row"><h2>制作与许可</h2>${action('help','返回玩法')}</div><p>角色与场景素材来自 Kay Lousberg 的 KayKit Skeletons、Adventures、Medieval Hexagon。音效取自 Kenney Starter Kit City Builder。以上素材为 CC0。</p><pre></pre>`)
  panel.querySelector('pre')!.textContent=notices
}
