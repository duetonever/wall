import {$,icon,stageNames,laneNames,trophy,prizes} from './art'
import type {Campaign} from './campaign'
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
  panel.scrollTop=0
  panel.focus({preventScroll:true})
}
export function closePanel(){panel.close();panel.innerHTML=''}
export const action=(id:string,title:string,primary=false)=>`<button data-do="${id}" class="${primary?'primary':''}">${title}</button>`
const newDay=(run:Campaign)=>run.daily&&run.seed!==today()?action('daily','挑战今天 · '+dateLabel(today())):''
const x=action('back',icon('cross'))
const badge=(s:string)=>`<div class="strap"><span>${s}</span></div>`
const stats=(kills:number,combos:number,explosions:number,crashed?:number)=>`<div class="stats"><strong>击破 <b>${kills}</b></strong>${crashed!==undefined?`<strong>撞墙漏过 <b>${crashed}</b></strong>`:''}<strong>抽底 <b>${combos}</b></strong><strong>爆炸 <b>${explosions}</b></strong></div>`
function lossAdvice(run:Campaign){
  const b=run.battle,s=b.stats,left=count(b.wall)
  if(s.combos===0)return '本场尚未使用「抽底齐射」，遇到成群敌人或攻城锤时按空格或点下方金色齐射键可一次清场！'
  if(left>=18)return `失守时城墙还剩 <b>${left} 块砖</b>，两翼快兵逼近时可更快转火，或锁定砖多的路跨路支援。`
  if(left===0)return '城砖提前打空进入投石索阶段，多用底砖重砖/火药整垛齐射能显著提升每砖伤害效率。'
  return '空路受击会扣耐久，优先拦截反复撞墙的攻城锤与红巾快兵。'
}
function laneAutopsy(run:Campaign){
  const b=run.battle
  const items=b.laneStats.map((l,i)=>{
    const fell=b.breachLane===i
    const detail=l.breaches?`破城 ${l.breaches} 次`:l.lost?`损 ${l.lost} 砖`:'守住'
    return `<span class="laneChip ${fell?'fell':l.crashed||l.lost?'warn':'ok'}"><b>${laneNames[i]}</b> 漏 ${l.crashed} · ${detail}</span>`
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
    showPanel('summary',`${trophy('broken')}${badge(run.daily?'每日挑战 · 霜冠王':'第 '+(run.stage+1)+' 战 · '+stageNames[run.stage])}
    <h2>${breachName}</h2><p>${lossAdvice(run)}</p>
    ${laneAutopsy(run)}
    ${stats(s.kills,s.combos,s.explosions,b.crashed)}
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
      ${stats(s.kills,s.combos,s.explosions,b.crashed)}<div class="dialogButtons">${action('work','进入自由重组工坊 '+icon('advance'),true)}</div>`)
    return
  }
  const rating=score(b)
  const all=run.history.concat(s)
  const sum=(key:keyof typeof s)=>all.reduce((total,entry)=>total+entry[key],0)
  showPanel('summary',`${badge(run.daily?'每日挑战 · '+dateLabel(run.seed):'四战全胜')}<h2>${run.daily?'霜冠王':'重甲潮'} · ${rating.grade} 级</h2>
    <p>末战 ${rating.points} 分 · 单炮最高 <b>${b.bestCombo} 击破</b> · ${b.seconds.toFixed(1)} 秒<br>城门耐久 ${b.gate} / 5 · 余砖 ${rating.remaining} 块</p>
    ${bestLine(run,comparison)}
    <details><summary>评分明细</summary><p>组合炮 ${rating.volley} / 40 · 防守 ${rating.defense} / 20 · 余砖 ${rating.efficiency} / 20 · 速度 ${rating.speed} / 20<br>85 分达 S，65 分达 A。试试把最强一炮留给成队的重甲。</p></details>
    ${stats(sum('kills'),sum('combos'),sum('explosions'))}
    <div class="collection">${run.rewards.map(r=>`<span class="seal">${prizes[r].name}</span>`).join('')}</div>
    <div class="dialogButtons">${newDay(run)}${action('work',run.daily?'重组再战':'重组再战第四场')}${run.daily?action('campaign','返回战役'):action('daily','每日挑战')}${action('card','保存战绩图')}${action('confirm','再来一局',true)}</div>${exportLink}`)
}

const currentQuality=()=>{try{const q=localStorage.getItem('wall.siege.quality.v1');return q==='medium'||q==='low'?q:'high'}catch{return 'high'}}
const qualityButtons=()=>`<div class="qualityGroup" role="group" aria-label="画质挡位"><small>画质挡位</small>${(['high','medium','low'] as const).map(q=>`<button data-do="quality:${q}" aria-pressed="${q===currentQuality()}">${{high:'高',medium:'中',low:'低'}[q]}</button>`).join('')}</div>`
const fpsHelp=`<div class="fpsControls"><b>第一人称守防</b>
  <p><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> 沿马道与塔楼巡防　·　鼠标锁定准星，对准砖缝撬砖</p>
  <p>抽掉楔石会触发墙体向外倒塌，砸扁墙脚的盾阵；抠出缺口即可释放重武。按住 <kbd>Tab</kbd> 切战术俯视，按住 <kbd>Shift</kbd> 战术慢放，<kbd>R</kbd> 键消耗备砖修补缺口。</p></div>`
export function pausePanel(run:Campaign){
  const lifted=run.rewards.map(r=>prizes[r].name).join(' · ')
  showPanel('summary',`${badge(run.daily?'每日挑战 · 霜冠王':'第 '+(run.stage+1)+' 战 · '+stageNames[run.stage])}<h2>战斗暂停</h2>
    <p>${lifted||'鼠标锁定准星抽砖，撬出缺口释放重武。'}</p>
    ${qualityButtons()}${fpsHelp}
    <div class="pauseActions">${action('back','继续游戏',true)}${action('help','查看玩法')}${action('retry','重试本场')}${newDay(run)}${run.stage===3?action('work','重新砌墙'):''}${run.daily?action('campaign','返回战役'):action('confirm','从头再来')}</div>`)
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
  showPanel('help',`<div class="row"><h2>城墙就是弹药</h2>${x}</div>
    <div class="lessons">
    <p><b>WASD 巡防</b>　在城头马道与塔楼间走动，鼠标锁定后准星所指即为撬砖目标。</p>
    <p><b>撬砖与楔石</b>　左键对准砖缝撬下砖块；抽到拱券楔石会让上方墙体失去支撑，向外倒塌砸扁墙脚的盾阵与攻城锤，向内倒塌则威胁马道。</p>
    <p><b>缺口释放重武</b>　按结构抠出缺口：竖向枪眼解锁<b>床弩</b>、低矮横豁口解锁<b>滚油</b>、方形豁口解锁<b>喷火</b>、顶部大开口解锁<b>臼炮</b>。右键或 F 发射，数字键 1–5 切换道具。</p>
    <p><b>战术视角与慢放</b>　按住 Tab 切战术俯视总览三路压力，按住 Shift 进入战术慢放，能量耗尽自动恢复。</p>
    <p><b>补墙</b>　R 键消耗备砖修补当前缺口，恢复承重并关闭重武通道。</p>
    </div>
    <div class="reference"><div>砖块</div><div>单投 / 底砖</div><div>上层附加</div>
    ${[['stone','石砖','单体直击','追敌碎片'],['heavy','重砖','贯穿 3 人','震晕'],['bomb','火药','范围爆炸','追加爆炸'],['spring','弹簧','击退','弹到邻路'],['ice','寒冰','冻结 1.2 秒','范围冻结'],['magnet','磁石','聚拢同路敌人','命中前聚拢']].map(([type,name,main,extra])=>`<div><span class="sample ${type}"></span>${name}</div><div>${main}</div><div>${extra}</div>`).join('')}</div>
    <div class="lessons"><p><b>保住城门</b>　蓝色盾标可挡一次普通石砖或弹簧，重砖、火药与组合炮直接破盾。骷髅攀墙，攻城锤撞塌整垛，破墙工兵会在墙体上抠开缺口。</p>
    <p><b>每日挑战</b>　四战通关后解锁。首领条预告快兵来路，抽底飞行约 0.37 秒。召唤瞬间冻住或震晕霜冠王，就能阻止这批援军。</p>
    <p><b>连战四场</b>　前两战后补 40 砖、选一件奖励。备用砖在整垛耗尽时自动补入，章末清空。第三战后自由砌墙，第四战检验你的组合。</p></div>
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
export function credits(){
  showPanel('help',`<div class="row"><h2>制作与许可</h2>${action('help','返回玩法')}</div><p>角色与场景素材来自 Kay Lousberg 的 KayKit Skeletons、Adventures、Medieval Hexagon。音效取自 Kenney Starter Kit City Builder。以上素材为 CC0。</p><pre></pre>`)
  panel.querySelector('pre')!.textContent=notices
}
