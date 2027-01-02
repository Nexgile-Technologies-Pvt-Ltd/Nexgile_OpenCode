/** Letters that may say that somebody was hurt or can be, or that data is in the wrong hands (#2215, docs/agents/danger-in-a-letter.md), and which of them somebody wants to see. */
import type { Answer } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import type { AreaOfMe } from '../pages/index.ts'
import { areaPath } from '../state/address.ts'
import { visible } from '../ui/outside.ts'

export type Report = Answer<'danger_reports.get'>
export type DangerState = Report['state']
export type Danger = Report['says'][number]
export const STATES = ['open', 'looked_after', 'done', 'none'] as const satisfies readonly DangerState[]

export interface Asked {
  state: DangerState
  /** `next` of the page before, or empty. */
  after: string
}
/** What somebody writes into the address and nobody knows counts as nothing. */
export const askedOf = (address: URLSearchParams): Asked => ({ state: STATES.find((one) => one === address.get('state')) ?? 'open', after: address.get('after')?.trim() ?? '' })
export function pathToDangers(area: string, { state = 'open', after = '' }: Partial<Asked> = {}): string {
  const text = new URLSearchParams(Object.entries({ state: state === 'open' ? '' : state, after }).filter(([, value]) => value !== '')).toString()
  return areaPath(area, 'danger') + (text && `?${text}`)
}
export const pathToDanger = (area: string, id: string): string => areaPath(area, 'danger', id)

/** `Somebody was hurt · Fire, smoke or heat` */
export const saysIn = (t: Texts['t'], says: readonly Danger[]): string => says.map((one) => t(`danger.says.${one}`)).join(' · ')

/** It says nothing of a thing that can hurt: then other words stand beside it. */
export const isOnlyData = (says: readonly Danger[]): boolean => says.every((one) => one === 'data')

export const mayDecide = ({ roles }: Pick<AreaOfMe, 'roles'>): boolean => roles.includes('operator')
export const mayLeaveOut = ({ roles }: Pick<AreaOfMe, 'roles'>): boolean => roles.includes('administrator')
export const personIn = (t: Texts['t'], person: { name: string | null } | null): string => (person?.name ? visible(person.name) : t('shell.somebody'))
