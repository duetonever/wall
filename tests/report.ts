import levels from '../src/data/levels.json'
import type {Level} from '../src/core/types'
import {solve} from '../src/core/solver'

for (const level of levels as Level[]) {
  for (const rule of ['all','topOnly','noBottom','sameLane'] as const) {
    const start = performance.now()
    console.log(level.name,rule,solve(level,rule), Math.round(performance.now()-start)+' ms')
  }
  if (level.id==='siege') console.log('fixed_one',solve(level,'all','fixed_one'))
}
