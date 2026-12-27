import {roads,type Source} from '../core/types'

export const aimZones=['front','back'] as const
export const zones=roads.flatMap(to=>aimZones.map(zone=>({to,zone})))
export const same=(a?:Source,b?:Source)=>!!a && a.from===b?.from && a.idx===b.idx
