/** What the report of the use shows, as it stands in the address: the time, what stands beside it, one or two groupings and the columns (docs/agents/all-runtimes.md). */
import { STUDIO_USE_APART, STUDIO_USE_BESIDE, STUDIO_USE_BY, STUDIO_USE_TIMES, STUDIO_USUAL_USE_COLUMNS, type StudioUseBeside, type StudioUseBy, type StudioUseColumn, type StudioUseTime } from '@nexgile/platform-client'
import { studioUsePath } from '../../paths'

/** All of them, in the order of the table, and under which heading somebody chooses them. */
export const COLUMN_GROUPS = {
  use: ['runs', 'all_runs', 'talks', 'people'],
  cost: ['tokens', 'tokens_in', 'tokens_cached', 'tokens_out', 'tokens_thinking', 'cost', 'cost_per_run', 'cost_share'],
  speed: ['middle_time', 'average_time', 'p95_time', 'first_word'],
  end: ['failed', 'waited', 'score', 'time_saved'],
} as const satisfies Record<string, readonly StudioUseColumn[]>
export const COLUMNS: readonly StudioUseColumn[] = Object.values(COLUMN_GROUPS).flat()

/** A time with a name, or two days. Of the two days, one can still be missing. */
export type Time = { name: StudioUseTime } | { from: string; to: string }
export interface Asked {
  time: Time
  beside: StudioUseBeside
  by: StudioUseBy
  then: StudioUseBy | null
  /** Null: those that this browser remembers, or the usual ones. */
  columns: readonly StudioUseColumn[] | null
}
/** In place of the name of a time: two days that somebody chooses. */
export const DAYS = 'days'
export const USUAL: Asked = { time: { name: '30_days' }, beside: 'before', by: 'runtime', then: null, columns: null }

export const isDay = (text: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text)
/** Any two days are the first and the last one, whichever somebody names first. */
export const inOrder = ({ from, to }: { from: string; to: string }): { from: string; to: string } => (from !== '' && to !== '' && to < from ? { from: to, to: from } : { from, to })
const oneOf = <T extends string>(all: readonly T[], text: string | null): T | null => all.find((one) => one === text) ?? null

/** What is not found in a report beside this one: itself, and what a run can have two of when it can have two of the first one. */
export const thenOf = (by: StudioUseBy): readonly StudioUseBy[] => STUDIO_USE_BY.filter((one) => one !== by && !(STUDIO_USE_APART.includes(by) && STUDIO_USE_APART.includes(one)))

/** Columns as they stand in an address or in the memory of a browser: what is none is left out. */
export function columnsOf(text: string | null): readonly StudioUseColumn[] | null {
  const names = (text ?? '').split(',')
  const found = COLUMNS.filter((column) => names.includes(column))
  return found.length > 0 ? found : null
}

/** What cannot be read is as if it were not there. */
export function askedOf(query: string): Asked {
  const params = new URLSearchParams(query)
  const name = params.get('time')
  const day = (field: 'from' | 'to'): string => (isDay(params.get(field) ?? '') ? params.get(field)! : '')
  const by = oneOf(STUDIO_USE_BY, params.get('by')) ?? USUAL.by
  return {
    time: name === DAYS ? inOrder({ from: day('from'), to: day('to') }) : { name: oneOf(STUDIO_USE_TIMES, name) ?? '30_days' },
    beside: oneOf(STUDIO_USE_BESIDE, params.get('beside')) ?? USUAL.beside, by, then: oneOf(thenOf(by), params.get('then')), columns: columnsOf(params.get('columns')),
  }
}
/** What is usual is left out, so that a link stays short. */
export const askedPath = (orgSlug: string, { time, beside, by, then, columns }: Asked): string =>
  studioUsePath(orgSlug, {
    ...('name' in time ? { time: time.name === '30_days' ? undefined : time.name } : { time: DAYS, from: time.from, to: time.to }),
    beside: beside === USUAL.beside ? undefined : beside, by: by === USUAL.by ? undefined : by, then: then ?? undefined, columns: columns?.join(),
  })

/** For the route. Null: a day is missing. */
export function questionOf({ time, beside, by, then }: Asked) {
  if (!('name' in time) && (time.from === '' || time.to === '')) return null
  return { ...('name' in time ? { time: time.name } : { from: time.from, to: time.to }), beside, by, ...(then !== null && { then }) }
}
export const namesPeople = ({ by, then }: Pick<Asked, 'by' | 'then'>): boolean => by === 'person' || then === 'person'

const COLUMNS_KEY = 'nexgile.studio.useColumns'
/** A browser that keeps nothing shows the usual columns. */
export function keptColumns(): readonly StudioUseColumn[] {
  try {
    return columnsOf(window.localStorage.getItem(COLUMNS_KEY)) ?? STUDIO_USUAL_USE_COLUMNS
  } catch {
    return STUDIO_USUAL_USE_COLUMNS
  }
}
/** Null: the usual ones. */
export function keepColumns(columns: readonly StudioUseColumn[] | null): void {
  try {
    if (columns) window.localStorage.setItem(COLUMNS_KEY, columns.join())
    else window.localStorage.removeItem(COLUMNS_KEY)
  } catch {
    // then the address alone has them
  }
}
