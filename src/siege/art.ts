import type {Reward} from './campaign'
import type {Block, Stack} from './wall'
import {blockNames} from './recipe'

export const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id)! as T
export const icon=(name:string)=>`<svg aria-hidden="true"><use href="#${name}"/></svg>`
export const laneNames=['左路','中路','右路']
export const stageNames=['登陆战','双翼突袭','铁冠王','重甲潮']
export const intros=[
  '先抽中路金色楔石砸扁盾阵，再借缺口床弩击破中场工兵。',
  '攻城锤撞击悬挑可引爆自毁，防两翼快兵穿洞突入马道。',
  '外塌重砖可震裂铁冠王护甲，趁破甲借缺口重武集火。',
  '三路重甲集结，结合工坊结构与缺口重武守住城门。'
]
export const mini=(pile:Stack)=>`<div class="mini" title="${pile.map(b=>blockNames[b]).join('、')}">${pile.map(k=>`<i class="${k}"></i>`).join('')}</div>`
export const prizes:Record<Reward,{name:string;tag:string;desc:string}>={
  shards:{name:'碎石阵',tag:'升级',desc:'组合石击或碎石齐射时多飞出 3 枚碎石，自动追击最接近城墙的敌人。'},
  spring:{name:'弹簧砖 × 4',tag:'特效砖',desc:'优先补充至外侧垛位。撬砖单投可击退敌人，叠层引动可跳击邻路。'},
  double:{name:'双重投掷',tag:'升级',desc:'每连续撬投 4 次追加一发相同砖石，不额外消耗城墙砖块。'},
  salvage:{name:'回收架',tag:'升级',desc:'每击破 6 名敌人回收 1 块备砖，自动补入最薄的一路或储备。'},
  bomb:{name:'火药砖 × 4',tag:'特效砖',desc:'优先补充至外侧垛位。撬砖单投引发范围爆炸，叠层引动可追加爆破。'},
  overhang_heavy:{name:'重磅悬挑',tag:'3D 结构',desc:'外塌碾压范围扩大 18%，每次坍塌击杀额外回收 1 块备用砖。'},
  pierce_bolt:{name:'连发弩机',tag:'3D 重武',desc:'床弩贯穿目标由 2 名增至 3 名，冷却时间缩短 0.4 秒。'},
  blaze_oil:{name:'炽油配方',tag:'3D 重武',desc:'滚油与喷火灼烧带延长 3 秒，命中时额外造成 1 点火焰伤害。'},
  mason_kit:{name:'巧匠补给',tag:'3D 工兵',desc:'每战开局多 2 块备砖；修补大缺口时，每两次有一次返还 1 块备砖。'},
  repair:{name:'工兵队',tag:'补给',desc:'补充 20 块石砖并恢复 1 点城门耐久，溢出部分存入备用砖（可供重武与 R 补墙）。'}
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
    overhang_heavy:block('heavy',70,67,1.08,0)+block('stone',70,34,.8,0)+'<path d="M30 85h90" stroke="#6c3b21" stroke-width="6"/>',
    pierce_bolt:'<path d="M22 72 125 25M42 83 133 48" stroke="#80552c" stroke-width="6"/><path d="m112 20 22-1-8 20M121 40l20 2-10 18" fill="#e8dcc0"/>',
    blaze_oil:'<path d="M77 12Q99 42 84 55q22-4 27 15 4 27-35 32-40-4-37-31 3-20 27-35-4 24 11 27 17-15 0-51Z" fill="#f06b2d"/><path d="M75 58q18 24 1 37-19-7-12-22 4-8 11-15Z" fill="#ffd45c"/>',
    mason_kit:block('stone',55,74,.72,0)+block('stone',93,74,.72,0)+'<path d="m38 37 66 35M99 29 54 82" stroke="#795234" stroke-width="7"/><path d="m27 26 22-14 13 19-22 14Z" fill="#c6d0d0"/>',
    crown:'<path d="m32 31 25 12 18-28 19 28 25-12-9 54H41Z" fill="#ffc338"/><path d="M38 69h75v15H38z" fill="#ff9f26"/><path d="m76 40 9 11-9 11-9-11Z" fill="#f15d3b"/>',
    flag:block('heavy',68,83,.8,0)+'<path d="M61 69V15" stroke-width="5"/><path d="M62 15q20-7 48 6L96 32l11 14Q79 36 62 42Z" fill="#e54c30"/>',
    broken:block('stone',45,70,.83,-15)+block('heavy',93,67,.74,18)+'<path d="M64 10L49 30h24L61 49" stroke="#9d4021" stroke-width="5" fill="none"/>'
  }
  return `<svg viewBox="0 0 150 110" class="trophy" aria-hidden="true"><circle cx="75" cy="55" r="49" fill="#fff1b5" stroke="none"/><ellipse cx="75" cy="94" rx="48" ry="5" fill="#d9bd7b" opacity=".58" stroke="none"/><path d="m18 29 3 7 6 3-6 3-3 7-3-7-6-3 6-3zM126 8l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM133 69l2 5 6 2-6 2-2 5-2-5-6-2 6-2z" stroke="#c67d23" fill="#ffca41" stroke-width="1.5"/><g stroke="#223435" stroke-width="2.8" stroke-linejoin="round">${symbols[what]}</g></svg>`
}
