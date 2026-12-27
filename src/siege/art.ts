import type {Reward} from './campaign'
import type {Block, Stack} from './wall'
import {blockNames} from './recipe'

export const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id)! as T
export const icon=(name:string)=>`<svg aria-hidden="true"><use href="#${name}"/></svg>`
export const laneNames=['左路','中路','右路']
export const stageNames=['登陆战','双翼突袭','铁冠王','重甲潮']
export const intros=['瞄准敌群按住连投，右键抽底打穿中路。','注意两翼的快兵，用抽底压住成群来敌。','击破中路铁冠王，守住两翼，战后自由砌墙。','中路重甲集结，用你刚砌好的组合迎击。']
export const mini=(pile:Stack)=>`<div class="mini" title="${pile.map(b=>blockNames[b]).join('、')}">${pile.map(k=>`<i class="${k}"></i>`).join('')}</div>`
export const prizes:Record<Reward,{name:string;tag:string;desc:string}>={
  shards:{name:'碎石阵',tag:'升级',desc:'每次抽底多射出 3 枚碎石，自动追击最接近城墙的敌人。'},
  spring:{name:'弹簧砖 × 4',tag:'特效砖',desc:'优先装入外垛。单投能击退，放在底砖上方让主弹跳到邻路。'},
  double:{name:'双重投掷',tag:'升级',desc:'每连投 4 次，追加一发相同的砖，不额外消耗城墙。'},
  salvage:{name:'回收架',tag:'升级',desc:'每击破 6 个敌人，回收 1 块石砖，自动补到最薄的一路。'},
  bomb:{name:'火药砖 × 4',tag:'特效砖',desc:'优先装入外垛。单投炸一片，放在底砖上方可追加爆炸。'},
  repair:{name:'工兵队',tag:'补给',desc:'追加 20 块石砖，城门恢复 1 点耐久。满墙后存入本章备用。'}
}
const front:Record<Block,string>={ice:'#73dcff',magnet:'#be93f0',stone:'#a2bcc8',spring:'#42c397',heavy:'#e35634',bomb:'#f8a334'}
const top:Record<Block,string>={ice:'#defaff',magnet:'#edd6ff',stone:'#e4f1f4',spring:'#a2ffd1',heavy:'#ff976c',bomb:'#ffde74'}
const side:Record<Block,string>={ice:'#44839f',magnet:'#673c99',stone:'#6c8592',spring:'#24856b',heavy:'#ba3723',bomb:'#d97629'}
function block(b:Block,x:number,y:number,s:number,r:number){
  const mark=b==='spring'?'<path d="m-12-3 25-1-23 8 22-1-21 8 21-1" fill="none" stroke="#164d44" stroke-width="3"/>'
    :b==='bomb'?'<circle cx="0" cy="3" r="8.5" fill="#3d3831"/><path d="M0-5q1-6 8-5" fill="none"/><path d="M8-11l2-4m1 6 4-2" stroke="#af3122"/><circle cx="-3" cy="0" r="2" fill="white" stroke="none"/>'
    :b==='heavy'?'<path d="M0-6 9 3 0 12-9 3z" fill="#ffde72"/>'
    :'<path d="M-25-4h15m-15 4h6" stroke="#e5fcff"/>'
  return `<g transform="translate(${x} ${y}) rotate(${r}) scale(${s})"><path d="M-30-9h60v25h-60Z" fill="${front[b]}"/><path d="M-30-9l11-9h60L30-9z" fill="${top[b]}"/><path d="M30-9l11-9V7L30 16z" fill="${side[b]}"/>${mark}</g>`
}
export function trophy(what:Reward|'crown'|'flag'|'broken'){
  const symbols={
    spring:block('stone',72,78,.81,6)+block('spring',72,59,.94,4)+block('spring',65,32,1,-9),
    bomb:block('stone',72,78,.8,5)+block('bomb',65,63,.9,-3)+block('bomb',78,34,1,10),
    double:block('heavy',51,63,.88,-26)+block('heavy',96,41,.98,-26)+'<path d="m20 86 12-6m46 8 24-12" stroke="#bc602d"/>',
    shards:block('stone',62,70,1,-13)+block('stone',48,30,.35,-35)+block('stone',83,22,.37,18)+block('stone',111,40,.4,-21),
    repair:block('stone',52,72,.71,0)+block('stone',96,72,.71,0)+block('stone',75,54,.71,0)+'<path d="M63 13h20v13h13v19H83v13H63V45H50V26h13Z" fill="#e95535"/>',
    salvage:block('stone',70,57,.78,-6)+'<path d="M29 59Q28 21 70 17L57 8M70 17 56 30M122 48Q125 92 75 94l15-13M75 94l15 8" stroke="#28735c" stroke-width="6" fill="none"/>',
    crown:'<path d="m32 31 25 12 18-28 19 28 25-12-9 54H41Z" fill="#ffc338"/><path d="M38 69h75v15H38z" fill="#ff9f26"/><path d="m76 40 9 11-9 11-9-11Z" fill="#f15d3b"/>',
    flag:block('heavy',68,83,.8,0)+'<path d="M61 69V15" stroke-width="5"/><path d="M62 15q20-7 48 6L96 32l11 14Q79 36 62 42Z" fill="#e54c30"/>',
    broken:block('stone',45,70,.83,-15)+block('heavy',93,67,.74,18)+'<path d="M64 10L49 30h24L61 49" stroke="#9d4021" stroke-width="5" fill="none"/>'
  }
  return `<svg viewBox="0 0 150 110" class="trophy" aria-hidden="true"><circle cx="75" cy="55" r="49" fill="#fff1b5" stroke="none"/><ellipse cx="75" cy="94" rx="48" ry="5" fill="#d9bd7b" opacity=".58" stroke="none"/><path d="m18 29 3 7 6 3-6 3-3 7-3-7-6-3 6-3zM126 8l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM133 69l2 5 6 2-6 2-2 5-2-5-6-2 6-2z" stroke="#c67d23" fill="#ffca41" stroke-width="1.5"/><g stroke="#223435" stroke-width="2.8" stroke-linejoin="round">${symbols[what]}</g></svg>`
}
