/** What somebody looks at in the whole graph, as the address says it (KNW-5): the view, the filters, and the things they look for. So a view can be sent to somebody else. Pure. */
import type { CallInput } from '../../api/client.ts'

/** The tab "Facts" shows one thing with what lies around it, all of the graph as a picture, or the same as a table. */
export const VIEWS = ['one', 'whole', 'table'] as const
export type View = (typeof VIEWS)[number]
export const CONFIRMED = ['yes', 'person', 'rule', 'no', 'all'] as const
export type Confirmed = (typeof CONFIRMED)[number]
/** In percent, as steps that one can press. */
export const SURE = [50, 70, 90] as const
/** The last so many days. */
export const DAYS = [7, 30, 365] as const

export interface Filter {
  kinds: string[]
  links: string[]
  /** The name of a document. */
  document: string | null
  /** Days of the calendar, the last one with all of it. */
  since: string | null
  until: string | null
  /** In percent. */
  sure: number | null
  confirmed: Confirmed
}
export const EVERYTHING: Filter = { kinds: [], links: [], document: null, since: null, until: null, sure: null, confirmed: 'yes' }

export interface Asked {
  view: View
  filter: Filter
  /** The thing that somebody looks for. */
  thing: string | null
  /** The two ends of the shortest way. */
  start: string | null
  end: string | null
}

const several = (text: string | null): string[] => [...new Set((text ?? '').split(',').filter(Boolean))]
const oneOf = <T extends string>(all: readonly T[], text: string | null, otherwise: T): T => all.find((one) => one === text) ?? otherwise
const number = (text: string | null): string | null => (/^[1-9]\d{0,17}$/.test(text ?? '') ? text : null)
const day = (text: string | null): string | null => (/^\d{4}-\d\d-\d\d$/.test(text ?? '') && !Number.isNaN(Date.parse(text!)) ? text : null)

export function askedIn(query: URLSearchParams): Asked {
  const sure = Number(query.get('sure') ?? '')
  return {
    view: oneOf(VIEWS, query.get('view'), 'one'),
    filter: {
      kinds: several(query.get('kind')), links: several(query.get('link')), document: query.get('document') || null, since: day(query.get('since')), until: day(query.get('until')),
      sure: Number.isInteger(sure) && sure > 0 && sure <= 100 ? sure : null, confirmed: oneOf(CONFIRMED, query.get('confirmed'), 'yes'),
    },
    thing: number(query.get('thing')), start: number(query.get('start')), end: number(query.get('end')),
  }
}
type Words = Record<string, string | number | null>
/** What usually holds is not in the address, so that it stays short. */
const filterWords = ({ kinds, links, document, since, until, sure, confirmed }: Filter): Words => ({ kind: kinds.join(','), link: links.join(','), document, since, until, sure, confirmed: confirmed === 'yes' ? '' : confirmed })
/** For the address of a page. */
export const wordsOfAsked = ({ view, filter, thing, start, end }: Asked): Words => ({ view: view === 'one' ? '' : view, ...filterWords(filter), thing, start, end })

type Query = NonNullable<CallInput<'knowledge_facts.whole_file'>['query']>
/** For the Runtime: the same filters for the picture, the lists, the way and the file, so that their numbers are the same. */
export const queryOf = ({ kinds, links, document, since, until, sure, confirmed }: Filter): Omit<Query, 'format'> => ({
  ...(kinds.length > 0 && { kind: kinds.join(',') }), ...(links.length > 0 && { link: links.join(',') }), ...(document !== null && { document }), ...(since !== null && { since }), ...(until !== null && { until }),
  ...(sure !== null && { sure }), ...(confirmed !== 'yes' && { confirmed }),
})
export const isEverything = (filter: Filter): boolean => Object.keys(queryOf(filter)).length === 0

/** So many days ago by the calendar of the area, today being one of them. `today`: `2026-12-31`. */
export function daysAgo(today: string, days: number): string {
  const date = new Date(`${today}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() - days + 1)
  return date.toISOString().slice(0, 10)
}
/** Which of `DAYS` a filter says, today. Null: another time, or none. */
export const daysOf = ({ since, until }: Pick<Filter, 'since' | 'until'>, today: string): number | null => (until !== null || since === null ? null : (DAYS.find((days) => daysAgo(today, days) === since) ?? null))
