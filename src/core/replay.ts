import {resolve, start} from './combat'
import {equip,restoreBlueprint} from './blueprint'
import {RULES, type Level, type State, type Action, type Mode, type Relic} from './types'

export interface Recording {
  version:string
  level:string
  blueprint:Level['blueprint']
  relics:Relic[]
  seed:number
  mode:Mode
  actions:{wave:number; action:Action}[]
}

const versionFor=(level:Level)=>level.id==='powder'?'0.3-powder.1':RULES

export function record(s:State):Recording {
  return {version:versionFor(s.level), level:s.level.id, blueprint:structuredClone(s.level.blueprint), relics:s.level.relic?[s.level.relic]:[], seed:0, mode:s.mode, actions:[]}
}

// Only replay bundled encounters. Never accept externally defined game data.
export function playback(data:Recording, levels:Level[]) {
  const level = levels.find(l=>l.id===data?.level)
  if (!level || data.version!==versionFor(level) || data.seed!==0 || (level.id!=='siege'&&data.mode!=='rubble_surge') ||
    !['fixed_one','rubble_surge'].includes(data.mode) || !Array.isArray(data.actions) ||
    data.actions.length>level.throws*level.waves.length) throw Error('录像与当前规则不符')
  let state = start(equip(restoreBlueprint(level,data.blueprint),data.relics),data.mode)
  for (const {wave,action} of data.actions) {
    if (state.wave!==wave) throw Error('波次错误')
    state = resolve(state,action).nextState
  }
  return state
}
