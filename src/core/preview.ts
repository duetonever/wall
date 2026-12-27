import {resolve} from './combat'
import {takeTurn} from './turn'
import type {State, Action} from './types'

export function preview(s:State, a:Action) {
  return resolve(structuredClone(s), a)
}

export function previewTurn(s:State,a:Action) {
  return takeTurn(structuredClone(s),a)
}
