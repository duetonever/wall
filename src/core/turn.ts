import {legal,resolve} from './combat'
import {roads,type State,type Action,type Step} from './types'

export interface TurnStep extends Step {action:Action; automatic:boolean}

export function hasThrow(s:State){
  return s.throwsLeft>0 && roads.some(from=>s.lanes[from].bricks.some((_,idx)=>
    roads.some(to=>legal(s,{from,idx},{to,zone:'front'})||legal(s,{from,idx},{to,zone:'back'}))))
}

// Keep each forced pass as a real command. Old recordings may stop just before
// one, or already contain a manual end for that wave. Never pass twice.
export function forcedPasses(s:State):TurnStep[]{
  const steps:TurnStep[]=[]
  while(s.result==='playing' && !hasThrow(s)){
    const action={type:'end'} as const
    const step=resolve(s,action)
    steps.push({...step,action,automatic:true})
    s=step.nextState
  }
  return steps
}
export function takeTurn(s:State,action:Action):TurnStep[]{
  const step=resolve(s,action)
  return [{...step,action,automatic:false},...forcedPasses(step.nextState)]
}
