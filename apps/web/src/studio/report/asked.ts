/**
 * What a report for any days shows, as it stands in its address: the time, what stands beside it, one or two groupings and the columns (SEE-4). The use of the agents
 * (`studio/all-runtimes/use`) and who builds (`studio/builders`) are such reports.
 */
import { STUDIO_USE_BESIDE, STUDIO_USE_TIMES, type StudioUseBeside, type StudioUseTime } from '@nexgile/platform-client'

/** A time with a name, or two days. Of the two days, one can still be missing. */
export type Time = { name: StudioUseTime } | { from: string; to: string }
export interface Asked<By extends string = string, Column extends string = string> {
  time: Time
  beside: StudioUseBeside
  by: By
  then: By | null
  /** Null: those that this browser remembers, or the usual ones. */
  columns: readonly Column[] | null
}
/** In place of the name of a time: two days that somebody chooses. */
export const DAYS = 'days'

export const isDay = (text: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text)
/** Any two days are the first and the last one, whichever somebody names first. */
export const inOrder = ({ from, to }: { from: string; to: string }): { from: string; to: string } => (from !== '' && to !== '' && to < from ? { from: to, to: from } : { from, to })
const oneOf = <T extends string>(all: readonly T[], text: string | null): T | null => all.find((one) => one === text) ?? null

export interface ReportKind<By extends string, Column extends string> {
  by: readonly By[]
  usualBy: By
  /** What the report can be taken apart by, within the first one. */
  thenOf(by: By): readonly By[]
  /** All of them, in the order of the table. */
  columns: readonly Column[]
  usualColumns: readonly Column[]
  /** Where a browser remembers the columns. */
  memory: string
  path(orgSlug: string, place: Record<string, string | undefined>): string
}

export function askedAbout<By extends string, Column extends string>({ by: all, usualBy, thenOf, columns: COLUMNS, usualColumns, memory, path }: ReportKind<By, Column>) {
  const USUAL: Asked<By, Column> = { time: { name: '30_days' }, beside: 'before', by: usualBy, then: null, columns: null }
  /** Columns as they stand in an address or in the memory of a browser: what is none is left out. */
  const columnsOf = (text: string | null): readonly Column[] | null => {
    const names = (text ?? '').split(',')
    const found = COLUMNS.filter((column) => names.includes(column))
    return found.length > 0 ? found : null
  }
  return {
    USUAL,
    columnsOf,
    /** What cannot be read is as if it were not there. */
    askedOf(query: string): Asked<By, Column> {
      const params = new URLSearchParams(query)
      const name = params.get('time')
      const day = (field: 'from' | 'to'): string => (isDay(params.get(field) ?? '') ? params.get(field)! : '')
      const by = oneOf(all, params.get('by')) ?? USUAL.by
      return {
        time: name === DAYS ? inOrder({ from: day('from'), to: day('to') }) : { name: oneOf(STUDIO_USE_TIMES, name) ?? '30_days' },
        beside: oneOf(STUDIO_USE_BESIDE, params.get('beside')) ?? USUAL.beside, by, then: oneOf(thenOf(by), params.get('then')), columns: columnsOf(params.get('columns')),
      }
    },
    /** What is usual is left out, so that a link stays short. */
    askedPath: (orgSlug: string, { time, beside, by, then, columns }: Asked<By, Column>): string =>
      path(orgSlug, {
        ...('name' in time ? { time: time.name === '30_days' ? undefined : time.name } : { time: DAYS, from: time.from, to: time.to }),
        beside: beside === USUAL.beside ? undefined : beside, by: by === USUAL.by ? undefined : by, then: then ?? undefined, columns: columns?.join(),
      }),
    /** For the route. Null: a day is missing. */
    questionOf({ time, beside, by, then }: Asked<By, Column>) {
      if (!('name' in time) && (time.from === '' || time.to === '')) return null
      return { ...('name' in time ? { time: time.name } : { from: time.from, to: time.to }), beside, by, ...(then !== null && { then }) }
    },
    /** A browser that keeps nothing shows the usual columns. */
    keptColumns(): readonly Column[] {
      try {
        return columnsOf(window.localStorage.getItem(memory)) ?? usualColumns
      } catch {
        return usualColumns
      }
    },
    /** Null: the usual ones. */
    keepColumns(columns: readonly Column[] | null): void {
      try {
        if (columns) window.localStorage.setItem(memory, columns.join())
        else window.localStorage.removeItem(memory)
      } catch {
        // then the address alone has them
      }
    },
  }
}
