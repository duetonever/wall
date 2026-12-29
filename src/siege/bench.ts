import {roads, type Road} from '../core/types'
import {icon,$,laneNames,mini} from './art'
import {formations,type Formation,slotKey,type Workshop,type Slot} from './workshop'
import {blockNames, icons, recipe, encode,decode,book,dailyBook,recipeId,description} from './recipe'
import {count,type Block,type Stack} from './wall'
import {ELEMENT_NAMES, TEMPLATE_NAMES, type BrickCoord, type CollapsePreview, type Element as BrickElement, type GapWeaponStatus, type TemplateId} from './contracts'

const samples:Stack[]=[['heavy','bomb','bomb','spring'],['bomb','heavy','bomb','spring'],['stone','stone','stone','stone']]
const same=(a:Slot|undefined,b:Slot)=>a?.lane===b.lane&&a?.col===b.col&&a.row===b.row
function slotOf(el:Element|null):Slot|undefined{
  const b=el?.closest<HTMLElement>('[data-slot]')
  if(!b)return
  const [lane,col,row]=b.dataset.slot!.split(',').map(Number)
  return {lane:lane as Road,col,row}
}
const id=(s:Slot)=>[s.lane,s.col,s.row].filter(k=>k!==undefined).join(',')
const format=(s:Slot)=>laneNames[s.lane]+'第 '+(s.col+1)+' 垛'
const names=(s:Stack)=>(Object.keys(icons) as Block[]).map(b=>[b,s.filter(k=>k===b).length] as const)
const instruction='点两块砖交换，或拖动垛顶的编号交换整垛。'
export class Bench {
  private panel=$('workshop')
  focus:Slot
  formation:Formation='opening'
  aim:Road=1
  private pending?:Slot
  private clipboard?:Stack
  private get daily(){return this.shop.original.flat(2).includes('ice')}
  private seen=new Set<string>()
  private code=''
  private mounted=false
  private lastSave=-1
  private catalogProgress=-1
  private collapseResult?:{coord:BrickCoord;preview:CollapsePreview;beforeWeapons:GapWeaponStatus[];afterWeapons:GapWeaponStatus[]}
  private get presets():Stack[]{
    return this.daily?[['bomb','magnet','bomb','spring'],['ice','bomb','magnet','heavy'],...samples.slice(0,2)]:samples
  }
  private record(){
    const stack=this.shop.wall[this.focus.lane][this.focus.col]
    const id=recipeId(stack)
    this.seen.add(id)
    try{
      const saved=JSON.parse(localStorage.getItem('wall.siege.recipes.v1')??'[]')
      if(!Array.isArray(saved)||!saved.every(k=>typeof k==='string'&&decode(k)))return
      for(const k of saved)this.seen.add(k)
      localStorage.setItem('wall.siege.recipes.v1',JSON.stringify([...this.seen]))
    }catch{/* Session progress still works without storage. */}
  }
  private note=instruction
  private drag?:{slot:Slot;x:number;y:number;moved:boolean}
  constructor(readonly shop:Workshop,private test:()=>void,private fight:()=>void,private tap:()=>void,private save:()=>void,private best?:string){
    this.focus=shop.opening
    try{
      const saved=JSON.parse(localStorage.getItem('wall.siege.recipes.v1')??'[]')
      if(Array.isArray(saved))for(const k of saved)if(typeof k==='string'&&decode(k))this.seen.add(k)
    }catch{/* Optional local collection. */}
    const root=this.panel
    const highlight=(el:Element|null)=>{
      root.querySelectorAll('.borrow').forEach(n=>n.classList.remove('borrow'))
      for(const key of el?.closest<HTMLElement>('[data-borrow]')?.dataset.borrow?.split(' ')??[])
        root.querySelector('[data-slot="'+key+'"]')?.parentElement?.classList.add('borrow')
    }
    root.onmouseover=e=>highlight(e.target as Element)
    root.onmouseleave=()=>highlight(null)
    root.onkeyup=()=>highlight(document.activeElement)
    root.onblur=()=>highlight(null)
    root.onpointerdown=e=>{
      if(!e.isPrimary)return
      if(e.button!==0)return
      const slot=slotOf(e.target as Element)
      if(slot){
        this.drag={slot,x:e.clientX,y:e.clientY,moved:false}
        root.setPointerCapture(e.pointerId)
      }
    }
    root.onpointermove=e=>{
      const d=this.drag
      if(!d||!root.hasPointerCapture(e.pointerId))return
      if(Math.hypot(e.clientX-d.x,e.clientY-d.y)<6&&!d.moved)return
      d.moved=true
      const slot=slotOf(document.elementFromPoint(e.clientX,e.clientY))
      root.querySelector('.dragging')?.classList.remove('dragging')
      root.querySelector('.drop')?.classList.remove('drop')
      root.querySelector(`[data-slot="${id(d.slot)}"]`)?.classList.add('dragging')
      if(!slot)return
      if(d.slot.row===undefined)slot.row=undefined
      if(slot.row===undefined&&d.slot.row!==undefined)return
      root.querySelector(`[data-slot="${id(slot)}"]`)?.classList.add('drop')
    }
    root.onpointerup=e=>{
      if(!e.isPrimary)return
      const d=this.drag
      if(!d)return
      this.drag=undefined
      const hit=slotOf(document.elementFromPoint(e.clientX,e.clientY))
      if(!hit){this.render();return}
      if(d.moved){
        if(d.slot.row===undefined)hit.row=undefined
        if(same(hit,d.slot)||hit.row===undefined&&d.slot.row!==undefined){this.render();return}
        this.pending=d.slot
      }
      this.pick(hit)
    }
    root.onpointercancel=()=>{this.drag=undefined;this.render()}
    root.oninput=e=>{
      if(e.target instanceof HTMLInputElement)this.code=e.target.value
    }
    root.onchange=e=>{
      const el=e.target as HTMLSelectElement
      if(el.name==='recipe'&&el.value){
        this.code=el.value
        root.querySelector('input')!.value=this.code
      }
      if(el.name==='formation')this.formation=el.value as Formation
      if(el.name==='aim')this.aim=Number(el.value) as Road
      if(el.name==='aim'||el.name==='formation')this.updateForecast()
    }
    root.onclick=e=>{
      const el=e.target as HTMLElement
      const slot=slotOf(el)
      if(slot&&e.detail===0)this.pick(slot)
      const cmd=el.closest<HTMLButtonElement>('[data-action]')?.dataset.action
      if(cmd)this.act(cmd)
    }
  }
  private pick(s:Slot){
    this.tap()
    const prev=this.pending
    this.focus={lane:s.lane,col:s.col}
    if(same(prev,s)){this.pending=undefined;this.note=instruction}
    else if(prev && (prev.row===undefined)===(s.row===undefined)){
      this.shop.swap(prev,s)
      this.pending=undefined
      this.note=prev.row===undefined?'两垛已交换，可试射查看效果。':'换砖完成，右侧配方已更新。'
    }else{
      this.pending=s
      this.note=s.row===undefined?'已选 '+format(s)+'，再点一个编号交换整垛。':'已选 '+blockNames[this.shop.wall[s.lane][s.col][s.row]]+'，再点一块砖交换。'
    }
    this.render()
  }
  undo(){if(this.shop.history.length)this.act('undo')}
  private elementTarget(s:Slot,stack:Stack):BrickCoord{
    if(this.pending?.row!==undefined)
      return {lane:this.pending.lane,col:this.pending.col,row:this.pending.row}
    return {lane:s.lane,col:s.col,row:Math.max(0,stack.length-1)}
  }
  private act(cmd:string){
    this.tap()
    const s=this.focus
    const stack=this.shop.wall[s.lane][s.col]
    if(cmd==='rack'||cmd==='recipePane'){
      this.panel.querySelector('.'+cmd)?.scrollIntoView({block:'start'})
      return
    }
    this.pending=undefined
    if(cmd==='deploy')return this.fight()
    if(cmd==='trial'){this.record();return this.test()}
    if(cmd.startsWith('template:')){
      const id=cmd.slice(9) as TemplateId
      this.shop.useTemplate(id)
      this.collapseResult=undefined
      this.note='已套用「'+TEMPLATE_NAMES[id].name+'」：'+TEMPLATE_NAMES[id].summary
      this.pending=undefined
      return this.render()
    }
    if(cmd.startsWith('element:')){
      const element=cmd.slice(8) as BrickElement
      const target=this.elementTarget(s,stack)
      const changed=this.shop.setElement(target,element)
      this.collapseResult=undefined
      this.note=changed?'已将第 '+(target.row+1)+' 层改为「'+ELEMENT_NAMES[element]+'」。':
        this.shop.quickFortify&&Object.keys(this.shop.elements).length>=6?'快捷工坊最多自定义 6 个特殊元件；先将一个元件改回普通砌砖。':'该位置没有可改造的砖块。'
      this.pending=undefined
      return this.render()
    }
    if(cmd==='collapse'){
      const target=this.elementTarget(s,stack)
      const result=this.shop.drillCollapse(target)
      this.collapseResult={coord:target,...result}
      this.note=result.preview.fallenCount
        ?'倒塌预演：坠落 '+result.preview.fallenCount+' 块，预计伤害 '+result.preview.estimatedDamage+'。'
        :'倒塌预演：仅拆单砖，无连锁坠落。'
      this.pending=undefined
      return this.render()
    }
    if(cmd==='undo'){
      this.shop.undo()
      this.collapseResult=undefined
      this.note='已撤销上一次修改。'
    }else if(cmd==='reset'){
      this.shop.reset()
      this.collapseResult=undefined
      this.note='已还原入坊时的排列、首发和锁定位置。'
    }else if(cmd==='first'){
      this.focus=this.shop.setFirst(s)
      this.note='已移到最右侧。开战后点「抽底」打出第一炮。'
    }else if(cmd==='lock'){
      this.shop.toggleLock(s)
      this.note=this.shop.protected(s)?'已保护此位置，一键调配不会借用。':'已允许其他垛借材。'
    }else if(cmd==='import'||cmd==='best'){
      if(cmd==='best'&&this.best)this.code=this.best
      const pattern=decode(this.code)
      if(pattern){
        this.clipboard=pattern
        this.code=encode(pattern)
        this.note='已读入「'+recipe(pattern).name+'」，核对借材后点套用。'
      }else{
        this.clipboard=undefined
        this.note='无效配方码。格式示例 W1-重火火弹，从底向上。'
      }
    }else if(cmd==='copy'){
      this.clipboard=stack.slice()
      this.code=encode(stack)
      this.panel.querySelector('details')!.open=true
      this.note='已记下 '+this.code+'。选择另一垛可套用，也可手动复制下方配方码。'
      void navigator.clipboard?.writeText(this.code).catch(()=>{})
    }else if(cmd==='paste'||cmd.startsWith('sample')){
      const plan=cmd==='paste'?this.clipboard!:this.presets[Number(cmd.slice(-1))]
      const {borrowed}=this.shop.preview(s,plan)
      const missing=this.shop.arrange(s,plan)
      this.note=missing.length?'缺少 '+names(missing).filter(([,n])=>n).map(([k,n])=>blockNames[k]+' × '+n).join('、')+'，首发和锁定垛不借材。':borrowed.length?'已借材：'+borrowed.map(format).join('、'):'已在垛内调整。'
    }
    this.render()
  }
  private updateForecast(){
    const {shop,formation,aim,focus,panel}=this
    const {current,baseline}=shop.compare(focus,formation,aim)
    const effect=(shot:typeof current)=>'prevented' in shot
      ?shot.prevented?'拦下 2 人':'援军到场':shot.kills+' 击破'
    const format=(shot:typeof current)=>shot.damage+' 伤 · '+effect(shot)+' · 控制 '+shot.stun+' 秒'
    const status=panel.querySelector<HTMLElement>('.forecast')!
    const lead=formation==='summon'?'召唤前 0.6 秒，直击霜冠王':formation==='opening'?'开战即抽底，瞄准'+laneNames[aim]+'前排':formations[formation]+' · '+laneNames[aim]
    status.innerHTML='<b>'+lead+'</b><br>所选　'+format(current)+'<br>入坊　'+format(baseline)
    this.presets.forEach((stack,i)=>{
      const btn=panel.querySelector<HTMLButtonElement>('[data-action="sample'+i+'"]')!
      const shot=btn.disabled?undefined:shop.measure(stack,formation,aim)
      btn.querySelector('em')!.textContent=shot?shot.damage+' 伤 · '+effect(shot):''
    })
  }
  private updateBuildState(){
    const panel=this.panel
    panel.querySelectorAll<HTMLButtonElement>('[data-action^="template:"]').forEach(btn=>{
      const id=btn.dataset.action!.slice(9)
      btn.setAttribute('aria-pressed',String(this.shop.template===id))
    })
    const stack=this.shop.wall[this.focus.lane][this.focus.col]
    const target=this.elementTarget(this.focus,stack)
    const cell=this.shop.structure[target.lane]?.cells[target.col]?.[target.row]
    panel.querySelectorAll<HTMLButtonElement>('[data-action^="element:"]').forEach(btn=>{
      const id=btn.dataset.action!.slice(8)
      btn.setAttribute('aria-pressed',String(cell?.element===id))
    })
    const gap=panel.querySelector<HTMLElement>('.gapWeapons')
    if(gap){
      gap.innerHTML=this.shop.getGapWeapons().map(entry=>{
        const marks=entry.weapons.map(w=>(w.unlocked?'✓':'·')+w.name).join(' ')
        return `<span><b>${laneNames[entry.lane]}</b> 缺口 ${entry.gaps.length} · ${marks}</span>`
      }).join('')
    }
    const box=panel.querySelector<HTMLElement>('.collapseResult')
    if(box){
      const r=this.collapseResult
      if(!r){
        box.classList.remove('active')
        box.textContent='选一块砖后点「倒塌预演试训」，预览坠落方向与重武解锁变化。'
      }else{
        box.classList.add('active')
        const level={safe:'安全',warn:'警示',collapse_out:'外塌',collapse_in:'内塌'}[r.preview.stressLevel]
        const changes=r.afterWeapons.filter((w,i)=>w.unlocked!==r.beforeWeapons[i]?.unlocked)
          .map(w=>w.name+(w.unlocked?' 解锁':' 失去'))
        box.innerHTML=`<b>${laneNames[r.coord.lane]}第 ${r.coord.col+1} 垛第 ${r.coord.row+1} 层 · ${level}</b>`+
          `<br>坠落 ${r.preview.fallenCount} 块（外 ${r.preview.outwardCount} / 内 ${r.preview.inwardCount}） · 伤害 ${r.preview.estimatedDamage}`+
          `<br>${r.preview.flags.join(' · ')}`+
          (changes.length?`<br>重武变化：${changes.join('、')}`:'<br>重武解锁无变化')
      }
    }
  }
  render(){
    if(this.lastSave!==this.shop.edits){
      this.save()
      this.lastSave=this.shop.edits
    }
    const {lane,col}=this.focus
    const wall=this.shop.wall
    const catalog=this.daily?dailyBook:book
    const progress=catalog.filter(stack=>this.seen.has(recipeId(stack))).length
    const stack=wall[lane][col],r=recipe(stack)
    if(!this.mounted){
      this.mounted=true
      this.mount()
    }
    const el=<T extends HTMLElement=HTMLElement>(selector:string)=>this.panel.querySelector<T>(selector)!
    const button=(cmd:string)=>el<HTMLButtonElement>('[data-action="'+cmd+'"]')
    // Keep real controls mounted. This preserves pointer capture, selected text,
    // keyboard focus and the scroll position of the inventory on small screens.
    this.panel.querySelectorAll('.dragging,.drop,.borrow').forEach(node=>node.classList.remove('dragging','drop','borrow'))
    this.panel.querySelectorAll('.wallLine').forEach((line,l)=>{
      const road=roads[l]
      line.querySelector('small')!.hidden=road!==this.shop.first
      line.querySelectorAll('.pile').forEach((pile,j)=>{
        const s={lane:road,col:j}
        const locked=this.shop.protected(s)
        pile.classList.toggle('protected',locked)
        pile.classList.toggle('focus',road===lane&&j===col)
        pile.classList.toggle('selected',same(this.pending,s))
        const grip=pile.querySelector('button')!
        const number=(locked?'◆':'')+(j+1)
        if(grip.textContent!==number){
          grip.textContent=number
          grip.setAttribute('aria-label',format(s)+(locked?'，禁止外借':'')+'，交换整垛')
        }
        pile.querySelectorAll<HTMLElement>('.block').forEach((cell,i)=>{
          const row=3-i,kind=wall[road][j][row]
          if(kind===undefined){
            if(!cell.classList.contains('empty')){
              cell.className='block empty'
              cell.textContent=''
              cell.setAttribute('aria-label',format(s)+'第 '+(row+1)+' 层空位')
            }
            cell.classList.remove('selected')
            return
          }
          if(!cell.classList.contains(kind)||cell.classList.contains('empty')){
            cell.className='block '+kind
            cell.textContent=icons[kind]
            cell.setAttribute('aria-label',format(s)+'第 '+(row+1)+' 层'+blockNames[kind])
          }
          cell.classList.toggle('selected',same(this.pending,{...s,row}))
        })
      })
    })
    const note=el('.editbar [role=status]')
    if(note.textContent!==this.note)note.textContent=this.note
    button('undo').disabled=!this.shop.history.length
    el('.recipePane .seal').textContent=format(this.focus)
    const locked=this.shop.locks.includes(slotKey(this.focus))
    button('lock').setAttribute('aria-pressed',String(locked))
    button('lock').textContent=locked?'解锁':'锁定'
    button('first').textContent=slotKey(this.focus)===slotKey(this.shop.opening)?'已是首发':'设为首发'
    el('.recipeTitle').innerHTML=mini(stack)+'<div><h3>'+r.name+'</h3><small>'+r.details.join(' · ')+'</small></div>'
    el('.recipePane p').textContent=description(stack)+(this.shop.perks.includes('shards')?'碎石阵另加 3 枚追敌碎片。':'')
    el('.deploy p').textContent=format(this.shop.opening)+'首发，抽底后自动取砖。'
    const preview=(cmd:string,pattern?:Stack)=>{
      const btn=button(cmd)
      if(!pattern){
        btn.disabled=true
        btn.dataset.borrow=''
        btn.querySelector('small')!.textContent=''
        return
      }
      const {missing,borrowed}=this.shop.preview(this.focus,pattern)
      const hint=missing.length?'缺 '+missing.map(k=>icons[k]).join(''):borrowed.length?'借 '+borrowed.map(s=>laneNames[s.lane][0]+(s.col+1)).join('、'):'垛内可配'
      btn.disabled=!!missing.length
      btn.dataset.borrow=borrowed.map(slotKey).join(' ')
      btn.querySelector('small')!.textContent=hint
    }
    preview('paste',this.clipboard)
    this.presets.forEach((pattern,i)=>preview('sample'+i,pattern))
    this.updateForecast()
    this.updateBuildState()
    if(this.catalogProgress!==progress){
      this.catalogProgress=progress
      el('.collectionBook summary').textContent='分享与图鉴 · 已试 '+progress+' / '+catalog.length
      el('[name=recipe]').innerHTML='<option value="">选配方，读入后可套用</option>'+catalog.map(pattern=>
        `<option value="${encode(pattern)}">${this.seen.has(recipeId(pattern))?'✓ ':''}${encode(pattern).slice(3)} · ${recipe(pattern).name}</option>`).join('')
    }
    el<HTMLInputElement>('input').value=this.code
  }

  private mount(){
    const wall=this.shop.wall
    const quick=this.shop.quickFortify
    this.panel.classList.toggle('quickFortify',quick)
    this.panel.innerHTML=`<div class="shopTitle"><div><h2>${quick?'战前快捷工坊':'自由重组'}</h2><p>${quick?'72 砖快速布防 · 可切换模板，最多自定义 6 个楔石/悬挑/火药元件。':this.daily?'每日挑战 · 靶场选「霜冠王召唤」，试试寒冰和震晕。':'下一战 · 重甲潮　中路重甲纵队，两侧快兵突袭。'}</p></div>
    <div class="inventory">${names(wall.flat(2)).filter(([,n])=>n).map(([k,n])=>`<span><i class="sample ${k}"></i>${blockNames[k]} <b>${n}</b></span>`).join('')}</div></div>
    <div class="shopBody">
    <div class="rack"><div class="flow"><span>连投从左侧取顶砖 →</span><span>← 抽底从最右垛开始</span></div>
    ${roads.map(l=>`<div class="wallLine"><strong>${laneNames[l]}<small>首发</small></strong>${wall[l].map((_,j)=>
      `<div class="pile">
      <button class="grip" data-slot="${l},${j}"></button>
      ${[3,2,1,0].map(k=>`<button class="block" data-slot="${l},${j},${k}"></button>`).join('')}</div>`
    ).join('')}</div>`).join('')}
    <div class="editbar"><span role="status"></span><button data-action="undo">${icon('undo')}撤销</button><button data-action="reset">还原</button></div></div>
    <div class="recipePane">
      <div class="row"><span class="seal"></span><button data-action="lock"></button><button data-action="first"></button></div>
      <div class="recipeTitle"></div>
      <div class="range">
      <select name="formation" aria-label="靶场阵型">${Object.entries(formations).filter(([key])=>key!=='summon'||this.daily).map(([k,label])=>`<option value="${k}">${label}</option>`).join('')}</select>
      <select name="aim" aria-label="瞄准路">${roads.map(l=>`<option value="${l}" ${this.aim===l?'selected':''}>${laneNames[l]}</option>`).join('')}</select>
      </div>
      <div class="forecast" role="status"></div>
      <div class="pair"><button data-action="copy">复制配方</button><button data-action="paste">套用<small></small></button><button data-action="trial">${icon('aim')}试射</button></div>
      ${this.best?'<button class="best" data-action="best">读入纪录首炮 '+this.best+'</button>':''}
      <details class="collectionBook">
      <summary></summary>
      <div class="range"><input aria-label="配方码" maxlength="12" placeholder="W1-重火火弹"><button data-action="import">读入</button></div>
      <select aria-label="配方图鉴" name="recipe"></select>
      </details>
      <h4>一键调配 <small>◆ 首发与锁定垛不外借</small></h4>
      <div class="presets">${this.presets.map((pattern,i)=>`<button data-action="sample${i}">${recipe(pattern).name}<em></em><small></small></button>`).join('')}</div>
      <p></p>
      <h4>墙体构筑模板 <small>整套垛型，一键套用</small></h4>
      <div class="templates">${(Object.keys(TEMPLATE_NAMES) as TemplateId[]).map(id=>`<button data-action="template:${id}" aria-pressed="${this.shop.template===id}"><b>${TEMPLATE_NAMES[id].name}</b><small>${TEMPLATE_NAMES[id].summary}</small></button>`).join('')}</div>
      <h4>单砖结构元件 <small>${quick?'快捷改造最多 6 个 · 当前 '+Object.keys(this.shop.elements).length+'/6':'作用于当前选中砖格'}</small></h4>
      <div class="elements">${(Object.keys(ELEMENT_NAMES) as BrickElement[]).filter(id=>!quick||['plain','keystone','overhang','charge'].includes(id)).map(id=>`<button data-action="element:${id}" aria-pressed="false">${ELEMENT_NAMES[id]}</button>`).join('')}</div>
      <h4>三路缺口与重武解锁</h4>
      <div class="gapWeapons" role="status"></div>
      <div class="drill">
      <button class="drillBtn" data-action="collapse">${icon('aim')}一键倒塌预演试训</button>
      <div class="collapseResult" role="status"></div>
      </div>
    </div></div>
    <div class="deploy"><div><b>${quick?'下一战快速部署':this.daily?'每日挑战':'第二章'} · ${count(wall)} 块砖</b><p></p></div>
    <button class="jump" data-action="rack">回城墙</button>
    <button class="jump" data-action="recipePane">配方与试射</button>
    <button class="primary" data-action="deploy">${quick?'部署并迎战下一关':this.daily?'挑战霜冠王':'出战第四场'} ${icon('advance')}</button></div>`
    const input=this.panel.querySelector('input')!
    input.onfocus=()=>input.select()
  }
}
