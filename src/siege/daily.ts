import type {Road} from '../core/types'
import type {Spawn} from './battle'
import {stages} from './stages'
import {expand,startingWall,type Stack} from './wall'

export const today=()=>Math.floor(Date.now()/86400000)
export const dateLabel=(day:number)=>new Date(day*86400000).toISOString().slice(0,10)

// Date determines both the opening order and the lanes of each reinforcement.
export function dailyWall(day:number){
  const wall=expand(startingWall())
  const ammunition:Stack[]=[
    ['bomb','magnet','bomb','spring'],
    ['ice','bomb','magnet','heavy'],
    ['magnet','ice','bomb','bomb']
  ]
  wall.forEach((line,lane)=>line.push(ammunition[(day+lane)%3]))
  return wall
}

export function dailyStage(day:number){
  let seed=day
  const road=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)%3) as Road
  const schedule:Spawn[]=stages[3].map(s=>({...s}))
  schedule.push({time:6,kind:'king',lane:1,offset:0,progress:0,summoner:true})
  for(const time of [10,14,18,22,26]){
    const lane=road()
    for(const offset of [-.82,.82])schedule.push({time,lane,kind:'runner',offset,progress:0,summoned:true})
  }
  return schedule.sort((a,b)=>a.time-b.time)
}
