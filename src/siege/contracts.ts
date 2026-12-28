import type {Road, Three} from '../core/types'
import type {Block} from './wall'

export type Element = 'plain' | 'pier' | 'keystone' | 'overhang' | 'charge' | 'bond'
export type Depth = 0 | 1 | 2 // 0 = inner face, 1 = outer face, 2 = full-through masonry
export type WeaponId = 'ballista' | 'oil' | 'fire_lance' | 'mortar'
export type TemplateId = 'standard' | 'arch_ballista' | 'overhang_trap' | 'powder_flame'
export type CollapseDirection = 'outward' | 'inward' | 'vertical'
export type EnemyPhase = 'approach' | 'hold' | 'climb' | 'inside'
export type FpsTool = 'prybar' | WeaponId
export type QualityPreset = 'high' | 'medium' | 'low'

export interface BrickCoord {
  lane: Road
  col: number
  row: number
}

export interface BrickCell {
  id: number
  kind: Block
  element: Element
  depth: Depth
  hp: number
  maxHp: number
}

export interface WallSection {
  lane: Road
  cols: number
  rows: number
  /** cells[col][row], row = 0 is foundation ground level */
  cells: (BrickCell | null)[][]
}

export type WallStructure = Three<WallSection>

export interface FallenBrick extends BrickCoord {
  id: number
  kind: Block
  element: Element
  depth: Depth
  mass: number
}

export interface CollapseCluster {
  lane: Road
  bricks: FallenBrick[]
  direction: CollapseDirection
  minCol: number
  maxCol: number
  /** Normalized lane progress [0..1] crush zone (1.0 is wall foot) */
  minProgress: number
  maxProgress: number
  damage: number
  totalMass: number
  triggersCharge: boolean
}

export interface CollapsePreview {
  target: BrickCoord
  clusters: CollapseCluster[]
  fallenCount: number
  outwardCount: number
  inwardCount: number
  estimatedDamage: number
  triggersCharge: boolean
  opensBreach: boolean
  stressLevel: 'safe' | 'warn' | 'collapse_out' | 'collapse_in'
  flags: string[]
}

export interface PendingCollapse {
  id: number
  lane: Road
  startFrame: number
  impactFrame: number
  cluster: CollapseCluster
  sourceCoord: BrickCoord
  cause: 'player' | 'enemy' | 'charge'
  settled?: boolean
}

export interface GapSegment {
  lane: Road
  startCol: number
  endCol: number
  width: number
  height: number
  bottomOpen: boolean
  topOpen: boolean
  minRow: number
  maxRow: number
}

export interface GapWeaponStatus {
  weapon: WeaponId
  name: string
  unlocked: boolean
  requirement: string
  gap?: GapSegment
  reserveCost: number
  cooldownTicks: number
}

export interface StabilityReport {
  lane: Road
  groundedCount: number
  totalCount: number
  vitalBricks: BrickCoord[]
  overhangCount: number
  chargeCoords: BrickCoord[]
  gaps: GapSegment[]
  weapons: GapWeaponStatus[]
  breachRisk: boolean
}

export interface RubbleZone {
  lane: Road
  minProgress: number
  maxProgress: number
  untilFrame: number
  kind: 'rubble' | 'oil' | 'crater'
  /** Creation frame; used for periodic oil burn ticks. */
  startFrame?: number
}

export interface WeaponSpec {
  id: WeaponId
  name: string
  shortName: string
  requirement: string
  reserveCost: number
  cooldownTicks: number
  description: string
}

export const WEAPON_SPECS: Record<WeaponId, WeaponSpec> = {
  ballista: {
    id: 'ballista',
    name: '直射床弩',
    shortName: '床弩',
    requirement: '竖向枪眼 (宽≥1 · 高≥2)',
    reserveCost: 0,
    cooldownTicks: 165,
    description: '透过射孔沿路精准贯穿最多 2 名敌人并破盾，优先锁定工兵、盾车、攻城锤与持盾目标。',
  },
  oil: {
    id: 'oil',
    name: '滚油沸锅',
    shortName: '滚油',
    requirement: '低矮横豁口 (底层连续宽≥2)',
    reserveCost: 0,
    cooldownTicks: 195,
    description: '自缺口向墙脚倾倒沸油，形成持续灼烧与减速火带。',
  },
  fire_lance: {
    id: 'fire_lance',
    name: '烈焰喷火筒',
    shortName: '喷火',
    requirement: '方形豁口 (≥2×2 贯通)',
    reserveCost: 0,
    cooldownTicks: 165,
    description: '短程锥形烈焰喷射，大范围灼伤并破盾，同时引燃预埋火药链。',
  },
  mortar: {
    id: 'mortar',
    name: '震荡臼炮',
    shortName: '臼炮',
    requirement: '顶部大开口 (顶层缺≥3列或高≥3)',
    reserveCost: 0,
    cooldownTicks: 210,
    description: '高抛范围震爆，强力击退、破盾并震塌邻近悬挑重块引发二次坍塌。',
  },
}

export const ELEMENT_NAMES: Record<Element, string> = {
  plain: '普通砌砖',
  pier: '承重石柱',
  keystone: '拱券楔石',
  overhang: '悬挑重块',
  charge: '预埋火药',
  bond: '榫卯加固',
}

export const TEMPLATE_NAMES: Record<TemplateId, {name: string; summary: string}> = {
  standard: {name: '标准垛墙', summary: '两侧承重柱与均衡垛墙，稳健防守。'},
  arch_ballista: {name: '拱券床弩墙', summary: '中路内置拱券楔石与预留枪眼塞砖，抽 1 砖即可开火。'},
  overhang_trap: {name: '悬挑陷阱墙', summary: '三路预埋外挑重块与楔石，专候盾阵与攻城锤砸扁团灭。'},
  powder_flame: {name: '火药喷火墙', summary: '嵌入预埋火药链，一键炸开方形豁口架设喷火与臼炮。'},
}

export interface FpsViewState {
  aim?: Road
  ready: boolean
  visualFrame: number
  tacticalMode: boolean
  hoveredBrick?: BrickCoord
  hoveredPreview?: CollapsePreview
  activeTool: FpsTool
  slowMoActive: boolean
  quality: QualityPreset
}
