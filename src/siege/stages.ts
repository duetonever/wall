import type {Road} from '../core/types'
import type {TemplateId} from './contracts'
import type {Kind,Spawn} from './battle'

type Row=[seconds:number,lane:Road,kind:Kind,count?:number,progress?:number]
function wave(rows:Row[]):Spawn[]{
  return rows.flatMap(([time,lane,kind,count=1,progress=0])=>{
    const spread=count===3?1.56:1.9
    return Array.from({length:count},(_,n)=>({
      lane,time,kind,progress,offset:(n-(count-1)*.5)*spread
    }))
  }).sort((a,b)=>a.time-b.time)
}

// Formations enter at the far lip of the island. An initial depth on the
// opening rows makes the first volley actionable before the first spawn.
export const stages:Spawn[][]=[
  wave([
    [0,0,'skull',2,.30],[0,1,'skull',3,.42],[0,1,'ram',1,.02],[0,2,'skull',2,.12],
    [2.5,0,'skull',2],[3,1,'skull',3],[4.5,2,'skull',3],
    [6.5,0,'skull',2],[8,1,'skull',3],
    [10,2,'skull',2],[11,0,'skull',2],
    [13,2,'ram'],[14,1,'skull',2],[15.5,0,'skull',3],
    [17.5,1,'skull',3],[18,0,'skull',2]
  ]),
  wave([
    [0,0,'runner',2,.14],[0,1,'ram',1,.16],[0,2,'skull',3,.38],[0,2,'guard',2,.05],
    [2.8,0,'skull',3],[4.5,2,'runner',2],
    [6.5,1,'skull',3],[8,0,'runner',2],[9,2,'skull',2],
    [10.5,0,'skull',3],[11.5,1,'skull',2],
    [12.8,2,'runner',2],[15,0,'ram'],
    [15.8,2,'skull',3],[17,1,'runner',2],
    [19,1,'skull',2],[20.5,2,'runner',2]
  ]),
  wave([
    [0,1,'skull',3,.44],[0,0,'ram',1,.19],[0,2,'runner',2,.22],
    [3,2,'skull',3],[5,1,'skull',2],
    [8,1,'king'],[8,0,'runner',2],[8,2,'runner',2],
    [11,0,'guard',2],[14,2,'skull',3],
    [17,0,'runner',2],[19,2,'runner',2]
  ]),
  wave([
    [0,1,'guard',3,.56],[0,1,'guard',2,.32],[0,1,'ram',1,.02],
    [0,0,'runner',2,.18],[0,2,'skull',2,.26],
    [2,0,'skull',3],[3,1,'guard',2],[4,2,'runner',2],
    [5.5,0,'ram'],[7,2,'skull',3],
    [8,1,'skull',3],[9.5,1,'runner',3],[11,2,'guard',2],
    [12,1,'ram'],[13.5,0,'skull',2],[14,2,'runner',2],
    [15,1,'guard',3],[16.5,0,'skull',3],
    [18,2,'ram'],[19,0,'runner',2],[19,1,'runner',2],
    [21,1,'guard',3],[22,0,'skull',3],
    [23,1,'skull',3],[24,0,'skull',2]
  ])
]

// A small vanguard teaches the shield before the final column arrives.
for(const stage of stages.slice(2)){
  for(const enemy of stage.filter(e=>e.kind==='guard').slice(0,3))enemy.shield=true
}

// Structural (FPS) campaign templates, one per chapter.
export const stageTemplates:TemplateId[]=['overhang_trap','arch_ballista','overhang_trap','powder_flame']

// Four structural stages built around those templates:
// 1. Shield guards mass at the middle wall foot (keystone drop), then mantlet +
//    sapper hold midfield (plug pulled, ballista fires); skulls/runners finish.
// 2. Ram detonation + fast runners slipping through an opened breach.
// 3. Iron-crowned king with a shield phalanx and wall breakers.
// 4. Full three-lane combined-arms siege.
export const fpsStages:Spawn[][]=[
  // Act 1 (0–18s): an immediately actionable shield crush, then the first
  // engineer pair. Act 2 (18–44s) alternates flanks and gap/repair pressure.
  // Act 3 (44–66s) recombines every lesson without a long quiet tail.
  wave([
    [0,1,'guard',1,.62],[0,0,'skull',2,.28],[0,2,'skull',2,.32],
    [.8,1,'guard',1,.62],[1.6,1,'guard',1,.62],[2.4,1,'guard',1,.62],
    [4.6,0,'skull',2,.16],[5.4,1,'mantlet',1,.32],[6.2,1,'sapper',1,.32],
    [7.8,2,'runner',2,.18],[9.2,0,'runner',2,.16],[11.2,1,'skull',3,.2],
    [13.2,2,'ram',1,.22],[15.2,0,'skull',3,.2],[17.2,1,'runner',2,.2],
    [19.2,0,'mantlet',1,.3],[20.8,2,'sapper',1,.3],[22.4,2,'runner',2,.2],
    [24,1,'skull',3,.2],[25.6,0,'ram',1,.25],[27.2,0,'runner',2,.2],
    [28.8,1,'guard',3,.35],[30.4,2,'skull',3,.2],[32,1,'mantlet',1,.3],
    [33.6,0,'sapper',1,.3],[35.2,2,'runner',2,.22],[36.8,0,'skull',3,.2],
    [38.4,1,'ram',1,.25],[40,1,'runner',2,.2],[41.6,2,'guard',2,.35],
    [43.2,1,'skull',3,.2],[44.8,2,'mantlet',1,.34],[46.4,1,'sapper',1,.32],
    [48,0,'ram',1,.3],[49.6,2,'runner',2,.28],[51.2,1,'guard',3,.45],
    [52.8,0,'skull',3,.3],[54.4,0,'runner',2,.28],[56,0,'mantlet',1,.32],
    [57.6,2,'sapper',1,.32],[59.2,1,'runner',2,.3],[60.8,2,'guard',3,.45]
  ]),
  wave([
    [0,1,'ram',1,.55],[0,1,'skull',2,.55],[0,0,'runner',2,.35],
    [2.2,1,'runner',2,.48],[4,2,'skull',3,.2],[5.5,0,'guard',2,.55],
    [7,2,'ram',1,.4],[8.5,1,'runner',2,.2],[10,0,'sapper',1,.34],
    [11.5,2,'mantlet',1,.32],[13,2,'runner',2,.2],[14.5,0,'runner',2,.25],
    [16,1,'skull',3,.15],[17.5,2,'ram',1,.3],[19,1,'guard',3,.45],
    [20.5,0,'runner',2,.25],[22,2,'sapper',1,.3],[23.5,0,'mantlet',1,.32],
    [25,1,'ram',1,.3],[26.5,2,'runner',2,.25],[28,0,'skull',3,.25],
    [29.5,2,'guard',2,.4],[31,1,'runner',2,.2],[32.5,1,'sapper',1,.3],
    [34,0,'ram',1,.35],[35.5,2,'mantlet',1,.3],[37,0,'runner',2,.25],
    [38.5,2,'skull',3,.25],[40,0,'guard',3,.45],[41.5,2,'runner',2,.25],
    [43,1,'ram',1,.3],[44.5,1,'skull',3,.25],[46,1,'mantlet',1,.35],
    [47.5,0,'sapper',1,.32],[49,2,'ram',1,.35],[50.5,0,'runner',2,.3],
    [52,2,'guard',3,.5],[53.5,1,'runner',2,.3],[55,0,'mantlet',1,.34],
    [56.5,2,'sapper',1,.32],[58,0,'ram',1,.35],[59.5,2,'runner',2,.32],
    [61,1,'guard',3,.48],[62.5,0,'runner',2,.32]
  ]),
  wave([
    [0,1,'guard',3,.62],[0,0,'runner',2,.28],[.6,1,'guard',2,.45],
    [2,2,'skull',3,.28],[3.5,0,'sapper',1,.35],[5.2,2,'mantlet',1,.35],
    [6.8,1,'ram',1,.3],[8.5,2,'runner',2,.22],[10,0,'guard',2,.4],
    [11.5,2,'skull',3,.2],[13.5,1,'sapper',1,.25],[15.5,0,'runner',2,.22],
    [17.5,2,'guard',3,.35],[19,1,'mantlet',1,.32],[20.5,1,'skull',3,.2],
    [22,0,'ram',1,.35],[23.5,2,'runner',2,.24],[25,2,'sapper',1,.3],
    [26.5,0,'guard',3,.42],[28,0,'mantlet',1,.32],[29.5,1,'runner',2,.25],
    [31,2,'ram',1,.32],[32.5,0,'skull',3,.25],[34,1,'sapper',1,.32],
    [35.5,1,'guard',3,.45],[37,0,'runner',2,.25],[38.5,2,'mantlet',1,.3],
    [40,1,'ram',1,.3],[41.5,2,'skull',3,.25],[43,1,'runner',2,.28],
    [44,1,'king',1,.34],[45.5,0,'guard',3,.45],[47,2,'runner',2,.3],
    [48.5,0,'sapper',1,.32],[50,2,'mantlet',1,.34],[51.5,1,'ram',1,.35],
    [53,0,'skull',3,.3],[54.5,0,'runner',2,.3],[56,2,'guard',3,.45],
    [57.5,1,'sapper',1,.32],[59,2,'runner',2,.32],[60.5,0,'ram',1,.35]
  ]),
  wave([
    [0,0,'ram',1,.3],[0,1,'guard',2,.62],[0,2,'sapper',1,.35],
    [2.8,0,'skull',3,.2],[4.8,1,'mantlet',1,.35],[6.8,2,'runner',2,.3],
    [8.8,0,'guard',2,.5],[10.5,1,'ram',1,.25],[12.5,2,'skull',3,.2],
    [14,0,'runner',2,.24],[15.5,1,'sapper',1,.25],[17.5,1,'runner',2,.22],
    [19,2,'mantlet',1,.28],[20.5,1,'guard',3,.45],[22,2,'ram',1,.3],
    [23.5,0,'runner',2,.24],[25,0,'sapper',1,.32],[26.5,1,'skull',3,.25],
    [28,0,'mantlet',1,.34],[29.5,2,'runner',2,.26],[31,0,'ram',1,.34],
    [32.5,2,'guard',3,.44],[34,1,'sapper',1,.32],[35.5,1,'runner',2,.25],
    [37,1,'mantlet',1,.34],[38.5,2,'skull',3,.25],[40,1,'ram',1,.34],
    [41.5,0,'runner',2,.28],[43,0,'guard',3,.46],[44,1,'king',1,.32],
    [45.5,2,'sapper',1,.32],[47,2,'runner',2,.3],[48.5,0,'mantlet',1,.34],
    [50,2,'ram',1,.34],[51.5,1,'guard',3,.48],[53,0,'runner',2,.3],
    [54.5,1,'sapper',1,.32],[56,2,'mantlet',1,.34],[57.5,0,'ram',1,.34],
    [59,2,'guard',3,.48],[60.5,1,'runner',2,.32],[62,0,'skull',3,.32]
  ])
]

for (const stage of fpsStages) {
  for (const enemy of stage.filter(e => e.kind === 'guard')) enemy.shield = true
}