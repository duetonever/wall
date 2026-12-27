import levels from '../data/levels.json'
import {roads, type Level, type Source, type Relic, type Brick} from './types'

export const acceptsSwap=(level:Level)=>level.id==='siege'||level.id==='powder'

export function equip(level:Level, relics:unknown):Level{
  if(!Array.isArray(relics)||relics.length>1)throw Error('遗物数量错误')
  const {relic:old,...base}=level
  if(!relics.length)return old?base:level
  const relic:Relic=relics[0]
  if(level.id!=='powder'||(relic!=='shrapnel'&&relic!=='shaped')) throw Error('遗物不能用于该关卡')
  return {...base,relic}
}

// Always compare with the bundled starting layout, never an already edited wall.
const originals = new Map((levels as Level[]).map(l => [l.id, structuredClone(l.blueprint)]))

function changes(original:Level['blueprint'], candidate:unknown):Source[] {
  if (!Array.isArray(candidate) || candidate.length !== roads.length) throw Error('蓝图必须包含三路')
  const diff:Source[] = []
  for (const from of roads) {
    const row = candidate[from]
    if (!Array.isArray(row) || row.length !== original[from].length) throw Error('蓝图层数错误')
    for (let idx=0; idx<row.length; idx++) {
      if (row[idx] !== 'stone' && row[idx] !== 'heavy' && row[idx] !== 'bomb') throw Error('蓝图中缺砖或砖种错误')
      if (row[idx] !== original[from][idx]) diff.push({from,idx})
    }
  }
  return diff
}

function defaultWall(base:Level) {
  const wall = originals.get(base.id)
  if (!wall || changes(wall, base.blueprint).length) throw Error('请从关卡默认蓝图开始')
  return wall
}

export function swapBlueprint(base:Level, a:Source, b:Source):Level {
  if (!acceptsSwap(base)) throw Error('教学关不能换砖')
  const blueprint = structuredClone(defaultWall(base))
  for (const slot of [a,b]) {
    if (!roads.includes(slot?.from) || !Number.isInteger(slot.idx) || !blueprint[slot.from][slot.idx]) {
      throw Error('换砖位置无效')
    }
  }
  const first = blueprint[a.from][a.idx], second = blueprint[b.from][b.idx]
  if (first === second) throw Error('请选择两种不同的砖')
  blueprint[a.from][a.idx] = second
  blueprint[b.from][b.idx] = first
  return {...base, blueprint}
}

export function restoreBlueprint(base:Level, blueprint:unknown):Level {
  const diff = changes(defaultWall(base), blueprint)
  if (!diff.length) return base
  if (diff.length !== 2) throw Error('只允许交换一次砖位')
  // Reconstruct the exchange from known slots. No untrusted arrays enter game state.
  return swapBlueprint(base, diff[0], diff[1])
}

// The order is stable even if the first selection was the plain brick.
export function exchangedSlots(base:Level, draft:Level):Source[] {
  if(draft===base)return []
  const diff=changes(defaultWall(base),draft.blueprint)
  const order:Record<Brick,number>={bomb:2,heavy:1,stone:0}
  return diff.sort((a,b)=>order[base.blueprint[b.from][b.idx]]-order[base.blueprint[a.from][a.idx]])
}
