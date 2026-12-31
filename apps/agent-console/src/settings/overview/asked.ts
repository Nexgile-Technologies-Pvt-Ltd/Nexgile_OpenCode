/** What the address of the page "Changes" asks for (SEE-6): a time and filters. The numbers, the charts and the list below them have the same. */
import type { Answer } from '../../api/client.ts'
import { areaPath } from '../../state/address.ts'

export type Overview = Answer<'changes.overview'>
export type Look = Answer<'changes.looks'>['looks'][number]
export type NotDone = Answer<'changes.not_done'>['proposals'][number]
export type Seal = Answer<'changes.seal'>
export type Result = Overview['results'][number]['result']
export const RESULTS = ['new', 'back', 'file', 'refused', 'outdated'] as const satisfies readonly Result[]
export const isDone = (result: string): boolean => result !== 'refused' && result !== 'outdated'

/** Days up to today. `all`: since the area was made. */
export const TIMES = ['7', '30', '90', '365', 'all'] as const
export type Time = (typeof TIMES)[number]
const USUAL: Time = '30'

export interface Asked {
  /** Empty with a time of its own, in `from` and `to`. */
  days: Time | ''
  from: string
  to: string
  search: string
  name: string
  person: string
  result: Result | ''
  /** The place in the list where the page begins. */
  before: string
}
/** What it is asked for beside the time. */
export const FILTERS = ['search', 'name', 'person', 'result'] as const

const isDay = (text: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text)

export function askedOf(query: URLSearchParams): Asked {
  const of = (name: string): string => query.get(name)?.trim() ?? ''
  const [from, to, days] = [of('from'), of('to'), of('days')]
  const filters = { search: of('search'), name: of('name'), person: of('person'), result: RESULTS.find((one) => one === of('result')) ?? '' } as const
  const hasOwn = isDay(from) && isDay(to) && from <= to
  // a link such as "all changes of this connection" names no time, and means every one
  const usual = Object.values(filters).some((value) => value !== '') ? 'all' : USUAL
  return { ...filters, ...(hasOwn ? { from, to, days: '' } : { from: '', to: '', days: TIMES.find((one) => one === days) ?? usual }), before: of('before') }
}

/** The address of the page with these in place of what it has. A new filter begins the list at its start. */
export function pathToChanges(area: string, asked: Asked, next: Partial<Asked> = {}, page: readonly string[] = []): string {
  const all: Asked = { ...asked, before: '', ...next, ...(next.days ? { from: '', to: '' } : next.from ? { days: '' } : {}) }
  const isFiltered = FILTERS.some((name) => all[name] !== '')
  const { days, ...rest } = all
  const query = new URLSearchParams(Object.entries({ days: days === USUAL && !isFiltered ? '' : days, ...rest }).filter(([, value]) => value !== ''))
  const text = query.toString()
  return areaPath(area, 'changes', ...page) + (text && `?${text}`)
}

/** What the Runtime is asked for. `all`: it names no time. */
export const timeQuery = ({ days, from, to }: Asked): { days?: number; from?: string; to?: string } => (days === '' ? { from, to } : days === 'all' ? {} : { days: Number(days) })
export function whichQuery(asked: Asked): { search?: string; name?: string; person?: string; result?: Result } {
  return Object.fromEntries(FILTERS.flatMap((name) => (asked[name] === '' ? [] : [[name, asked[name]]])))
}
