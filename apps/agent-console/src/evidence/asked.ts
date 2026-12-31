/** Which time and which kinds somebody wants to see on the page "Evidence", as they stand in its address. Studio links to it with a time and a kind. */
import type { Answer, CallInput } from '../api/client.ts'
import { areaPath } from '../state/address.ts'
import { addressOf as addressOfRuns } from '../runs/filter.ts'

export type Counted = Answer<'evidence.get'>['counts'][number]
export type Exception = Answer<'evidence.exceptions'>['exceptions'][number]
export type Changed = Answer<'evidence.changes'>['changes'][number]

/** What can be an exception, and what the record of a run has. */
export const EXCEPTIONS = ['texts', 'approvals', 'faults', 'releases', 'settings', 'lists', 'sign_ins'] as const satisfies ReadonlyArray<Exception['kind']>
const OF_RUNS = ['texts', 'approvals', 'answers', 'decisions', 'stops', 'classes', 'faults'] as const satisfies ReadonlyArray<NonNullable<NonNullable<CallInput<'runs.list'>['query']>['proof']>>
export const GROUPS = ['settings', 'keys', 'roles', 'releases', 'help'] as const satisfies ReadonlyArray<NonNullable<NonNullable<CallInput<'evidence.changes'>['query']>['group']>>
export type ExceptionKind = (typeof EXCEPTIONS)[number]
export type Group = (typeof GROUPS)[number]

export interface Asked {
  /** `2026-12-01`, or empty: this month. */
  from: string
  to: string
  /** Of the exceptions. Empty: all. */
  kind: ExceptionKind | ''
  /** `next` of the page of exceptions before, or empty. */
  before: string
  /** Of the changes. Empty: all. */
  group: Group | ''
  changesBefore: string
}

/** A report has no more days, here and in Studio. */
export const MOST_DAYS = 400
const DAY_MS = 86_400_000
const isDay = (text: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text)

/** What somebody writes into the address and nobody knows counts as nothing. */
export function askedOf(address: URLSearchParams): Asked {
  const read = (name: string): string => address.get(name)?.trim() ?? ''
  const day = (name: string): string => (isDay(read(name)) ? read(name) : '')
  return {
    from: day('from'), to: day('to'), kind: EXCEPTIONS.find((one) => one === read('kind')) ?? '', before: read('before'), group: GROUPS.find((one) => one === read('group')) ?? '', changesBefore: read('changesBefore'),
  }
}

export function pathToEvidence(area: string, asked: Partial<Asked>): string {
  const text = new URLSearchParams(Object.entries(asked).filter(([, value]) => value !== '')).toString()
  return areaPath(area, 'evidence') + (text && `?${text}`)
}

/** Why no list can be made of these two days. Null: one can. */
export function wrongTime({ from, to }: Pick<Asked, 'from' | 'to'>): 'order' | 'long' | null {
  if (from === '' || to === '') return null
  if (from > to) return 'order'
  return (Date.parse(to) - Date.parse(from)) / DAY_MS >= MOST_DAYS ? 'long' : null
}

export const timeQuery = ({ from, to }: Pick<Asked, 'from' | 'to'>): { from?: string; to?: string } => ({ ...(from && { from }), ...(to && { to }) })

/** Where the things of a kind stand one by one: on this page with the time that its address names, or among the runs of `time`. Null: this page only counts them. */
export function pathOfKind(area: string, kind: Counted['kind'], asked: Pick<Asked, 'from' | 'to'>, { from, to }: { from: string; to: string }): string | null {
  const ofRuns = OF_RUNS.find((one) => one === kind)
  if (ofRuns) return areaPath(area, 'runs') + addressOfRuns({ from, to, proof: ofRuns })
  if (kind === 'runs') return areaPath(area, 'runs') + addressOfRuns({ from, to })
  if (kind === 'requests') return areaPath(area, 'requests')
  const group = GROUPS.find((one) => one === kind)
  return group ? pathToEvidence(area, { from: asked.from, to: asked.to, group }) : null
}
