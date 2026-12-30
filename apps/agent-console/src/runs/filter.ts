/**
 * The filter of the runs, as it stands in the address of the page: so "back", a link that somebody sends, and a view that somebody keeps
 * come to the same runs. Its names are those of the route `runs.list`.
 */
import type { CallInput } from '../api/client.ts'

type Asked = NonNullable<CallInput<'runs.list'>['query']>

/** Of a package, so another package has none of them. */
export const IN_PACKAGE = ['package', 'workflow', 'agent', 'tool'] as const
const TIMES = ['last', 'from', 'to'] as const
const TEXTS = ['search', 'state', 'release', 'who', 'startedBy', 'model', 'longerThanMs', 'dearerThanUsd', 'error', 'proof', 'has', 'costCentre', 'tag'] as const
export const FIELDS = [...TIMES, ...IN_PACKAGE, ...TEXTS, 'endedWithinHours'] as const
export type Field = (typeof FIELDS)[number]
export type Filter = Readonly<Partial<Record<Field, string>>>

export const LAST = ['24h', '7d', '30d', '90d'] as const
export const STATES = ['queued', 'running', 'waiting', 'paused', 'done', 'failed', 'canceled', 'overdue'] as const
export const BAD = 'failed,overdue'
/** In place of the name of a model: the run has asked one, no matter which. */
export const ANY_MODEL = '*'
/** In place of a cost centre: the run has none. */
export const NO_CENTRE = '-'
/** What stands in the record of a run. */
export const PROOFS = ['texts', 'approvals', 'answers', 'decisions', 'stops', 'faults'] as const satisfies ReadonlyArray<Asked['proof']>
/** What a run has when one of the numbers above the list is counted from it. */
export const HAS = ['time', 'first_word', 'tokens', 'cost', 'talk', 'person', 'score', 'wait', 'tool', 'cache'] as const satisfies ReadonlyArray<Asked['has']>
/** The time beside which the numbers stand: the one right before, or the same days a year ago. */
export type Against = NonNullable<NonNullable<CallInput<'runs.numbers'>['query']>['against']>
export const ENDED = ['24', '168'] as const
/** What somebody sees who has not asked for anything yet. */
const USUAL: Filter = { last: '7d' }
const ALL = 'all'

const isOne = (choices: readonly string[], value: string): boolean => choices.includes(value)
/** What an address can have since long, or by hand: what nobody can choose is as if it were not there. */
const isRead: Partial<Record<Field, (value: string) => boolean>> = {
  last: (value) => isOne(LAST, value),
  state: (value) => value.split(',').every((one) => isOne(STATES, one)),
  endedWithinHours: (value) => isOne(ENDED, value),
  proof: (value) => isOne(PROOFS, value),
  has: (value) => isOne(HAS, value),
}

/**
 * The filter that an address asks for. One without any word of a filter is about the last seven days. One that asks for something, but for
 * no time, is about all of them: so an address from before finds what it always found.
 */
export function filterOf(asked: URLSearchParams): Filter {
  const found: Partial<Record<Field, string>> = {}
  for (const field of FIELDS) {
    const value = (asked.get(field) ?? (field === 'endedWithinHours' ? asked.get('ended') : null))?.trim() ?? ''
    if (value !== '' && (isRead[field]?.(value) ?? true)) found[field] = value
  }
  if (found.from !== undefined || found.to !== undefined) delete found.last
  return Object.keys(found).length > 0 || asked.has('before') || asked.get('time') === ALL ? found : USUAL
}

/** What else stands in the address of the page. */
export interface Beside {
  /** Only the list, without the charts. */
  isList: boolean
  /** The view that the filter came from. */
  view: string
  /** Where in the list the page begins. */
  before: string
  /** The time beside which the numbers stand. */
  against: Against
  /** The charts show that time too, as a pale line. */
  isPale: boolean
}

/** What stands behind the "?" of the address, or nothing. */
export function addressOf(filter: Filter, { isList, view, before, against, isPale }: Partial<Beside> = {}): string {
  const words = new URLSearchParams()
  const isUsual = isSame(filter, USUAL)
  if (Object.keys(filter).length === 0) words.set('time', ALL)
  // beside other words of the address, the usual time has to stand there too
  if (!isUsual || before || view) for (const field of FIELDS) if (filter[field] !== undefined) words.set(field === 'endedWithinHours' ? 'ended' : field, filter[field]!)
  if (view) words.set('view', view)
  if (isList) words.set('show', 'list')
  if (against === 'year_ago') words.set('against', against)
  if (isPale) words.set('lines', 'both')
  if (before) words.set('before', before)
  const text = words.toString()
  return text && `?${text}`
}

export const isSame = (one: Filter, other: Filter): boolean => FIELDS.every((field) => one[field] === other[field])

/** What the address says beside the filter of the numbers above the list. */
export const besideOf = (asked: URLSearchParams): Pick<Beside, 'against' | 'isPale'> => ({ against: asked.get('against') === 'year_ago' ? 'year_ago' : 'before', isPale: asked.get('lines') === 'both' })

/** The filter as the route takes it. */
export function queryOf({ longerThanMs, endedWithinHours, ...filter }: Filter): Asked {
  return { ...(filter as Asked), ...(longerThanMs !== undefined && { longerThanMs: Number(longerThanMs) }), ...(endedWithinHours !== undefined && { endedWithinHours: Number(endedWithinHours) }) }
}

/** The same runs with something else asked for. An empty text, or nothing: no matter what. */
export function withFields(filter: Filter, change: Partial<Record<Field, string | undefined>>): Filter {
  const next: Partial<Record<Field, string>> = { ...filter }
  for (const [field, value] of Object.entries(change) as Array<[Field, string | undefined]>) {
    if (value) next[field] = value
    else delete next[field]
  }
  return next
}

/** With another time, in place of the one before. `time`: only its time counts, so it can be a whole filter. */
export const withTime = (filter: Filter, { last, from, to }: Pick<Filter, 'last' | 'from' | 'to'>): Filter => withFields(filter, { last, from, to })

/**
 * With something of a package: what the filter asked of another package goes, because no run is of both. Without a value, the package goes
 * with the last thing of it.
 */
export function withPart(filter: Filter, field: Exclude<(typeof IN_PACKAGE)[number], 'package'>, value: { package: string; id: string } | null): Filter {
  if (value === null) {
    const rest = withFields(filter, { [field]: undefined })
    return IN_PACKAGE.some((one) => one !== 'package' && rest[one] !== undefined) ? rest : withFields(rest, { package: undefined })
  }
  const isOther = filter.package !== undefined && filter.package !== value.package
  return withFields(filter, { ...(isOther && Object.fromEntries(IN_PACKAGE.map((one) => [one, undefined]))), package: value.package, [field]: value.id })
}

/** What a view keeps: everything but the words that somebody looks for, which can be the name of a customer. */
export const keptOf = (filter: Filter): Record<string, string> => Object.fromEntries(Object.entries(filter).filter(([field]) => field !== 'search')) as Record<string, string>

/** How much is asked for, beside the time. */
export const isMore = (filter: Filter): boolean => FIELDS.some((field) => !isOne(TIMES, field) && filter[field] !== undefined)

// --- Times ----------------------------------------------------------------------------------------------------------------------------------

const partsIn = (timeZone: string, at: number): Record<string, string> =>
  Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, calendar: 'iso8601', numberingSystem: 'latn', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at).map(({ type, value }) => [type, value]))
const dayAt = (timeZone: string, at: number): string => {
  const { year, month, day } = partsIn(timeZone, at)
  return `${year}-${month}-${day}`
}
const isMidnight = (timeZone: string, at: number): boolean => {
  const { hour, minute, second } = partsIn(timeZone, at)
  return `${hour}${minute}${second}` === '000000' && at % 1000 === 0
}

/** There is a time before the one that is asked for: it has a beginning, and has begun. */
export const hasBefore = ({ last, from }: Filter, timeZone: string, now: number): boolean => last !== undefined || (from !== undefined && (from.length === 10 ? from <= dayAt(timeZone, now) : Date.parse(from) < now))

/** The time of a bar for the filter: whole days as days, such as `2026-12-24`, and everything else to the moment. */
export function timeOfBar({ from, to }: { from: string; to: string }, timeZone: string): { from: string; to: string } {
  const [first, end] = [Date.parse(from), Date.parse(to)]
  return isMidnight(timeZone, first) && isMidnight(timeZone, end) ? { from: dayAt(timeZone, first), to: dayAt(timeZone, end - 1) } : { from: new Date(first).toISOString(), to: new Date(end).toISOString() }
}
