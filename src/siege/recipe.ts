import type {Block,Stack} from './wall'

export const blockNames:Record<Block,string>={stone:'石砖',heavy:'重砖',bomb:'火药',spring:'弹簧'}
export const icons:Record<Block,string>={stone:'石',heavy:'重',bomb:'火',spring:'弹'}
export const baseNames:Record<Block,string>={stone:'直击',heavy:'贯穿',bomb:'爆破',spring:'击退'}
export const effects:Record<Block,string>={stone:'碎片',heavy:'震晕',bomb:'爆炸',spring:'跳弹'}

export function recipe(stack:Stack) {
  const [base,...rest]=stack
  const extra={stone:0,heavy:0,bomb:0,spring:0}
  for(const b of rest)extra[b]++
  const name=base==='heavy' && extra.bomb ? '穿甲连爆'
    :base==='bomb' && extra.heavy ? (extra.spring?'跳跃震爆':'震荡爆破')
    :base==='bomb' && extra.stone ? '碎片火雨'
    :base==='stone' && extra.stone>=2 ? '碎石齐射'
    :extra.spring?'弹射'+baseNames[base]:baseNames[base]
  const details=[baseNames[base],...(Object.keys(effects) as Block[])
    .filter(k=>extra[k]).map(k=>effects[k]+(extra[k]>1?'×'+extra[k]:''))]
  return {base,extra,name,details}
}
