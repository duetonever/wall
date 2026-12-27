import type {Block,Stack} from './wall'

export const blockNames:Record<Block,string>={stone:'石砖',heavy:'重砖',bomb:'火药',spring:'弹簧',ice:'寒冰',magnet:'磁石'}
export const icons:Record<Block,string>={stone:'石',heavy:'重',bomb:'火',spring:'弹',ice:'冰',magnet:'磁'}
export const baseNames:Record<Block,string>={stone:'直击',heavy:'贯穿',bomb:'爆破',spring:'击退',ice:'冰冻',magnet:'聚拢'}
export const effects:Record<Block,string>={stone:'碎片',heavy:'震晕',bomb:'爆炸',spring:'跳弹',ice:'寒潮',magnet:'磁吸'}

export function recipe(stack:Stack) {
  const [base,...rest]=stack
  const extra={stone:0,heavy:0,bomb:0,spring:0,ice:0,magnet:0}
  for(const b of rest)extra[b]++
  const name=extra.magnet&&base==='bomb'?'磁吸连爆'
    :base==='ice'&&extra.bomb?'冰裂爆破'
    :base==='magnet'&&extra.ice?'寒磁陷阱'
    :base==='heavy' && extra.bomb ? '穿甲连爆'
    :base==='bomb' && extra.heavy ? (extra.spring?'跳跃震爆':'震荡爆破')
    :base==='bomb' && extra.stone ? '碎片火雨'
    :base==='stone' && extra.stone>=2 ? '碎石齐射'
    :base==='spring'&&extra.bomb?'退潮焰浪'
    :extra.heavy>=2?'重压'+baseNames[base]
    :extra.bomb>=2?'连环爆破'
    :extra.spring>=2?'连环弹射'
    :extra.spring?'弹射'+baseNames[base]:baseNames[base]
  const details=[baseNames[base],...(Object.keys(effects) as Block[])
    .filter(k=>extra[k]).map(k=>effects[k]+(extra[k]>1?'×'+extra[k]:''))]
  return {base,extra,name,details}
}

const kinds=Object.keys(icons) as Block[]
const special=(s:Stack)=>s.includes('ice')||s.includes('magnet')
export function encode(stack:Stack){return (special(stack)?'W2-':'W1-')+stack.map(k=>icons[k]).join('')}
export function decode(text:string):Stack|undefined{
  const code=text.trim()
  if(!/^W[12]-[石重火弹冰磁]{4}$/.test(code))return
  const stack=Array.from(code.slice(3),symbol=>kinds.find(k=>icons[k]===symbol)!)
  return encode(stack)===code?stack:undefined
}

// Upper modifiers commute in battle. Store a single entry for each distinct
// combination while keeping the exact layer order in a shared recipe code.
export const recipeId=([base,...rest]:Stack)=>encode([base,...rest.sort()])
export const dailyBook:Stack[]=[]
for(const base of kinds)for(const a of kinds)for(const b of kinds)for(const c of kinds){
  if(a<=b&&b<=c)dailyBook.push([base,a,b,c])
}

export const book=dailyBook.filter(s=>!special(s))

export function description(stack:Stack){
  const {base,extra}=recipe(stack)
  const lines=[{
    ice:'单体 1 伤，冰冻 1.2 秒',magnet:'单体 1 伤，聚拢同路 ±45% 内的敌人',
    stone:'单体 1 伤',heavy:'同路贯穿至多 3 人，各 2 伤',
    bomb:'同路落点前后各 22.5% 内，群体 2 伤',spring:'单体 1 伤，击退 30%（首领 3.5%）'
  }[base]]
  if(extra.ice)lines.push('同路 ±22.5% 内冰冻 '+(extra.ice*.4).toFixed(1)+' 秒，控制取较长者')
  if(extra.magnet)lines.push('命中前聚拢同路 ±'+(45+15*(extra.magnet-1))+'% 内的敌人')
  if(extra.bomb)lines.push('同路 ±22.5% 范围追加 '+extra.bomb+' 次爆炸，各 1 伤')
  if(extra.heavy)lines.push((base==='bomb'?'范围':'首个目标')+'震晕 '+(extra.heavy*.8).toFixed(1)+' 秒')
  if(extra.spring)lines.push('向邻路跳弹 '+extra.spring+' 次，只重复底砖效果，不继承震晕')
  if(extra.stone)lines.push(extra.stone+' 枚追敌碎片，各 1 伤')
  return lines.join('。')+'。'
}
