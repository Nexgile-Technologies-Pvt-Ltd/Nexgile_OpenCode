/** What the page of the use shows, as it stands in its address: the time, what stands beside it, one or two groupings and the columns (docs/agents/usage.md). */
import type { CallInput } from '../api/client.ts'
import type { AreaOfMe } from '../pages/index.ts'

type Query = NonNullable<CallInput<'usage.report'>['query']>
export type TimeName = NonNullable<Query['time']>
export type Beside = NonNullable<Query['beside']>
export type By = NonNullable<Query['by']>

/** In the order of the page. */
export const TIMES = [
  'today', 'yesterday', 'this_week', 'last_week', '7_days', '30_days', '90_days', 'this_month', 'last_month', 'this_quarter', 'last_quarter', '6_months', '12_months',
] as const satisfies readonly TimeName[]
export const BESIDES = ['none', 'before', 'year_ago'] as const satisfies readonly Beside[]
export const BY = ['agent', 'workflow', 'package', 'release', 'model', 'person', 'cost_centre', 'choice', 'day', 'week', 'month'] as const satisfies readonly By[]

/** All of them, in the order of the table, and under which heading somebody chooses them. */
export const COLUMN_GROUPS = {
  use: ['runs', 'all_runs', 'talks', 'people'],
  cost: ['tokens', 'tokens_in', 'tokens_cached', 'tokens_out', 'tokens_thinking', 'cost', 'cost_per_run', 'cost_share'],
  speed: ['middle_time', 'average_time', 'p95_time', 'first_word'],
  end: ['failed', 'waited', 'score', 'time_saved'],
} as const
export type Column = (typeof COLUMN_GROUPS)[keyof typeof COLUMN_GROUPS][number]
export const COLUMNS: readonly Column[] = Object.values(COLUMN_GROUPS).flat()
/** Of whoever has chosen none. */
const USUAL: readonly Column[] = ['runs', 'talks', 'people', 'tokens', 'cost', 'middle_time', 'failed', 'waited', 'time_saved']

/** A time with a name, a month of the calendar, or two days. Of the two days, one can still be missing. */
export type Time = { name: TimeName } | { month: string } | { from: string; to: string }
export interface Asked {
  time: Time
  beside: Beside
  by: By
  then: By | null
  /** Null: those that this browser remembers, or the usual ones. */
  columns: readonly Column[] | null
}

const isMonth = (text: string): boolean => /^\d{4}-(?:0[1-9]|1[0-2])$/.test(text)
export const isDay = (text: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text)
const oneOf = <T extends string>(all: readonly T[], text: string | null): T | null => all.find((one) => one === text) ?? null
/** Columns as they stand in an address or in the memory of a browser: what is none is left out. */
export function columnsOf(text: string | null): readonly Column[] | null {
  const names = (text ?? '').split(',')
  const found = COLUMNS.filter((column) => names.includes(column))
  return found.length > 0 ? found : null
}

/** What cannot be read is as if it were not there. */
export function askedOf(query: URLSearchParams): Asked {
  const month = query.get('month') ?? ''
  const name = query.get('time')
  const day = (field: 'from' | 'to'): string => (isDay(query.get(field) ?? '') ? query.get(field)! : '')
  const by = oneOf(BY, query.get('by')) ?? 'agent'
  const then = oneOf(BY, query.get('then'))
  return {
    time: name === DAYS ? inOrder({ from: day('from'), to: day('to') }) : isMonth(month) ? { month } : { name: oneOf(TIMES, name) ?? 'this_month' },
    beside: oneOf(BESIDES, query.get('beside')) ?? 'before', by, then: then === by ? null : then, columns: columnsOf(query.get('columns')),
  }
}
/** In place of the name of a time: two days that somebody chooses. Without it, `from` and `to` are those of the page of the days. */
export const DAYS = 'days'
/** Any two days are the first and the last one, whichever somebody names first. */
export const inOrder = ({ from, to }: { from: string; to: string }): { from: string; to: string } => (from !== '' && to !== '' && to < from ? { from: to, to: from } : { from, to })

const wordsOf = (time: Time): Record<string, string> => ('month' in time ? { month: time.month } : 'name' in time ? { time: time.name } : { time: DAYS, ...(time.from !== '' && { from: time.from }), ...(time.to !== '' && { to: time.to }) })
/** For the address of the page. What is usual is left out, so that a link stays short. */
export function queryOf({ time, beside, by, then, columns }: Asked): string {
  const words = { ...wordsOf(time), ...(beside !== 'before' && { beside }), by, ...(then !== null && { then }), ...(columns !== null && { columns: columns.join() }) }
  return new URLSearchParams(words).toString().replaceAll('%2C', ',')
}

/** For the route. Null: a day is missing. */
export function daysAsked(time: Time): Pick<Query, 'time' | 'month' | 'from' | 'to'> | null {
  if ('name' in time) return { time: time.name }
  if ('month' in time) return { month: time.month }
  return time.from === '' || time.to === '' ? null : time
}

/** Somebody asks for the page of the cost day by day: so an address from before finds what it always found. */
export const asksForDays = (query: URLSearchParams): boolean => !query.has('time') && ['days', 'from', 'to'].some((name) => query.has(name))

/** What one person has used is shown to these. The Runtime decides it with each request. */
export const maySeePeople = ({ roles }: Pick<AreaOfMe, 'roles'>): boolean => roles.includes('administrator') || roles.includes('auditor')
/** A choice of a connection only where an area can have several behind one name (docs/agents/connection-choices.md), or where the address or a report asks for it. */
export const byFor = ({ features }: Pick<AreaOfMe, 'features'>, { by, then }: { by: By; then: By | null }): readonly By[] =>
  BY.filter((one) => one !== 'choice' || by === one || then === one || HAVE_CHOICES.some((feature) => features?.includes(feature)))
const HAVE_CHOICES = ['connections', 'mcp'] as const
export const namesPeople = ({ by, then }: Pick<Asked, 'by' | 'then'>): boolean => by === 'person' || then === 'person'

/** Which columns stand there. The time saved is only among the usual ones where the settings of the area say how much it is. */
export const columnsShown = (chosen: readonly Column[] | null, hasSaves: boolean): readonly Column[] => chosen ?? USUAL.filter((column) => column !== 'time_saved' || hasSaves)
/** What the Runtime is asked for. It answers with all numbers that it has read, so columns that need the same are one question, and the answer is there at once. */
export function columnsToAsk(columns: readonly Column[] | null, by: By): string {
  const shown = columns ?? USUAL
  const needs = [
    ['runs', true],
    // a package that only called others has a run, and no cost of its own
    ['all_runs', by === 'package' || shown.some((column) => FROM_RUNS.includes(column))], ['first_word', shown.includes('first_word')], ['score', shown.includes('score')],
  ] as const
  return needs.flatMap(([column, isNeeded]) => (isNeeded ? [column] : [])).join()
}
const FROM_RUNS: readonly Column[] = ['all_runs', 'talks', 'middle_time', 'average_time', 'p95_time', 'failed', 'waited', 'time_saved']
