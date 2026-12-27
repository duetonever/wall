import {roads, type Road} from '../core/types'
import {icon,$,laneNames,mini} from './art'
import {type Workshop,type Slot} from './workshop'
import {blockNames, icons, recipe} from './recipe'
import type {Block,Stack} from './wall'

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
  focus:Slot={lane:1,col:6}
  first:Road=1
  private pending?:Slot
  private clipboard?:Stack
  private note=instruction
  private drag?:{slot:Slot;x:number;y:number;moved:boolean}
  constructor(readonly shop:Workshop,private test:()=>void,private fight:()=>void,private tap:()=>void){
    const root=this.panel
    root.onpointerdown=e=>{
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
  private act(cmd:string){
    this.tap()
    const s=this.focus
    const stack=this.shop.wall[s.lane][s.col]
    this.pending=undefined
    if(cmd==='deploy')return this.fight()
    if(cmd==='trial')return this.test()
    if(cmd==='undo'){
      this.shop.undo()
      this.note='已撤销上一次修改。'
    }else if(cmd==='reset'){
      this.shop.reset()
      this.note='已还原初始排列。'
    }else if(cmd==='first'){
      const dest={lane:s.lane,col:6}
      if(s.col!==6)this.shop.swap(s,dest)
      this.first=s.lane
      this.focus=dest
      this.note='已把这垛移到最右侧。开战后按右键打出第一炮。'
    }else if(cmd==='copy'){
      this.clipboard=stack.slice()
      this.note='配方已复制，点目标垛的编号，再点「套用」。'
    }else if(cmd==='paste'||cmd.startsWith('sample')){
      const plan=cmd==='paste'?this.clipboard!:samples[Number(cmd.slice(-1))]
      const missing=this.shop.arrange(s,plan)
      this.note=missing.length?'缺少 '+names(missing).filter(([,n])=>n).map(([k,n])=>blockNames[k]+' × '+n).join('、')+'，保留原排列。':'已从其他位置调入材料，不额外消耗砖。'
    }
    this.render()
  }
  render(){
    const {lane,col}=this.focus
    const wall=this.shop.wall
    const stack=wall[lane][col],r=recipe(stack)
    this.panel.innerHTML=`<div class="shopTitle"><div><h2>自由重组</h2><p>下一战 · 重甲潮　中路重甲纵队，两侧快兵突袭。</p></div>
    <div class="inventory">${names(wall.flat(2)).map(([k,n])=>`<span><i class="sample ${k}"></i>${blockNames[k]} <b>${n}</b></span>`).join('')}</div></div>
    <div class="shopBody">
    <div class="rack"><div class="flow"><span>连投从左侧取顶砖 →</span><span>← 抽底从最右垛开始</span></div>
    ${roads.map(l=>`<div class="wallLine"><strong>${laneNames[l]}${this.first===l?'<small>首发</small>':''}</strong>${wall[l].map((pile,j)=>{
      const s={lane:l,col:j}
      return `<div class="pile ${l===lane&&col===j?'focus':''} ${same(this.pending,s)?'selected':''}">
      <button class="grip" data-slot="${id(s)}" aria-label="${format(s)}，交换整垛">${j+1}</button>
      ${[3,2,1,0].map(k=>{
        const cell={...s,row:k}
        return `<button class="block ${pile[k]} ${same(this.pending,cell)?'selected':''}" data-slot="${id(cell)}" aria-label="${format(s)}第 ${k+1} 层${blockNames[pile[k]]}">${icons[pile[k]]}</button>`
      }).join('')}</div>`
    }).join('')}</div>`).join('')}
    <div class="editbar"><span role="status">${this.note}</span><button data-action="undo" ${this.shop.history.length?'':'disabled'}>${icon('undo')}撤销</button><button data-action="reset">还原</button></div></div>
    <div class="recipePane">
      <div class="row"><span class="seal">${format(this.focus)}</span><button data-action="first">${lane===this.first&&col===6?'已是首发':'设为首发'}</button></div>
      <div class="recipeTitle">${mini(stack)}<div><h3>${r.name}</h3><small>${r.details.join(' · ')}</small></div></div>
      <div class="pair"><button data-action="copy">复制配方</button><button data-action="paste" ${this.clipboard?'':'disabled'}>套用</button><button data-action="trial">${icon('aim')}试射</button></div>
      <h4>一键调配 <small>从现有材料调入</small></h4>
      <div class="presets">${samples.map((pattern,i)=>`<button data-action="sample${i}">${recipe(pattern).name}<span>${pattern.map(k=>`<i class="sample ${k}"></i>`).join('')}</span></button>`).join('')}</div>
        <p>底砖决定主效果。上层石砖加碎片、重砖震晕、火药引爆、弹簧跳到邻路。</p>
    </div></div>
    <div class="deploy"><div><b>第二章 · 84 块砖</b><p>${laneNames[this.first]}第 7 垛首发，抽底后自动取砖。可直接使用当前排列。</p></div>
    <button class="primary" data-action="deploy">出战第四场 ${icon('advance')}</button></div>`
  }
}
