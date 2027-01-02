/**
 * The filter of the runs, as it stands in the address of the page: so "back", a link that somebody sends, and a view that somebody keeps
 * come to the same runs. Its names are those of the route `runs.list`.
 */
import type { CallInput } from '../api/client.ts'

type Asked = NonNullable<CallInput<'runs.list'>['query']>

/** Of a package, so another package has none of them. */
export const IN_PACKAGE = ['package', 'workflow', 'agent', 'tool'] as const
const TIMES = ['last', 'from', 'to'] as const
/** These go to the route as numbers. */
const NUMBERS = ['longerThanMs', 'endedWithinHours', 'moreTokensThan', 'fewerTokensThan', 'moreThinkingThan', 'firstWordOverMs', 'scoreFrom', 'scoreTo'] as const
const TEXTS = [
  'search', 'state', 'release', 'choice', 'who', 'startedBy', 'model', 'longerThanMs', 'dearerThanUsd', 'error', 'proof', 'has', 'costCentre', 'tag', 'moreTokensThan', 'fewerTokensThan', 'moreThinkingThan', 'firstWordOverMs',
  'scoreFrom', 'scoreTo', 'mark', 'severity', 'rule', 'channel', 'language', 'conversation', 'case', 'document', 'documentVersion', 'documentBy',
] as const
/** What can be asked the other way round, by its name in `not`: all runs but these. Each of them can have several values, and `has` has a sign of its own for that. */
export const NEGATABLE = ['package', 'workflow', 'agent', 'release', 'choice', 'state', 'who', 'startedBy', 'model', 'tool', 'error', 'tag', 'costCentre', 'proof', 'conversation', 'case', 'mark', 'channel', 'language', 'severity', 'rule', 'document'] as const
export type Negatable = (typeof NEGATABLE)[number]
export const FIELDS = [...TIMES, ...IN_PACKAGE, ...TEXTS, 'endedWithinHours', 'not'] as const
export type Field = (typeof FIELDS)[number]
export type Filter = Readonly<Partial<Record<Field, string>>>

export const LAST = ['24h', '7d', '30d', '90d'] as const
export const STATES = ['queued', 'running', 'waiting', 'paused', 'done', 'failed', 'canceled', 'overdue'] as const
export const BAD = 'failed,overdue'
/** In place of the name of a model: the run has asked one, no matter which. */
export const ANY_MODEL = '*'
/** In place of a cost centre: the run has none. */
export const NO_CENTRE = '-'
/** In place of a chat program or a language: there is none, or nobody could tell it. */
export const NONE = '-'
/** So many values one field can have. */
export const MOST_VALUES = 50
/** What stands in the record of a run. */
export const PROOFS = ['texts', 'approvals', 'answers', 'decisions', 'stops', 'classes', 'faults'] as const satisfies ReadonlyArray<Asked['proof']>
/** Only where agents ask several sources with one question. */
export const OF_SOURCES = ['sources', 'sources_refused', 'sources_unmatched'] as const
/** Only where answers are held against what was read, what was done, or what was asked. */
export const OF_ANSWERS = ['answers_unsourced', 'answers_untrue', 'answers_incomplete'] as const
/** What a run has when one of the numbers above the list is counted from it. */
export const HAS = ['time', 'first_word', 'tokens', 'cost', 'talk', 'person', 'score', 'wait', 'tool', 'cache', 'file', 'left', 'half_done', 'came_again', ...OF_SOURCES, ...OF_ANSWERS] as const satisfies ReadonlyArray<Asked['has']>
/** The time beside which the numbers stand: the one right before, or the same days a year ago. */
export type Against = NonNullable<NonNullable<CallInput<'runs.numbers'>['query']>['against']>
export const ENDED = ['24', '168'] as const
/** What somebody sees who has not asked for anything yet. */
const USUAL: Filter = { last: '7d' }
const ALL = 'all'

export const MARKS = ['good', 'bad'] as const satisfies ReadonlyArray<Asked['mark']>
/** How bad it is what a rule for texts found in a run (GRD-4), the worst first. */
export const FOUND_SEVERITIES = ['critical', 'high', 'medium', 'low'] as const satisfies ReadonlyArray<Asked['severity']>

const isOne = (choices: readonly string[], value: string): boolean => choices.includes(value)
const isEach = (choices: readonly string[]) => (value: string): boolean => value.split(',').every((one) => isOne(choices, one))
const isWhole = (value: string): boolean => /^\d{1,12}$/.test(value)
const isScore = (value: string): boolean => /^[1-5](?:\.\d{1,3})?$/.test(value) && Number(value) <= 5
/** What an address can have since long, or by hand: what nobody can choose is as if it were not there. */
const isRead: Partial<Record<Field, (value: string) => boolean>> = {
  last: (value) => isOne(LAST, value),
  state: isEach(STATES),
  endedWithinHours: (value) => isOne(ENDED, value),
  proof: isEach(PROOFS),
  has: (value) => value.split(',').every((one) => isOne(HAS, one.replace(/^-/, ''))),
  mark: isEach(MARKS),
  severity: isEach(FOUND_SEVERITIES),
  rule: (value) => value.split('\n').every((one) => /^(?:value|own|mark|topic|harm|rule|server)\/./u.test(one)),
  language: (value) => /^(?:[a-z]{2}|-)(?:,(?:[a-z]{2}|-))*$/.test(value),
  moreTokensThan: isWhole, fewerTokensThan: isWhole, moreThinkingThan: isWhole, firstWordOverMs: isWhole, scoreFrom: isScore, scoreTo: isScore,
  not: isEach(NEGATABLE),
  documentBy: (value) => value === 'touched',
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
  const filter = withFields(found, {})
  return Object.keys(filter).length > 0 || asked.has('before') || asked.get('time') === ALL ? filter : USUAL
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
  /** How the table is arranged, and what stands beside it, as other words of the address. */
  more: Readonly<Record<string, string>>
}

/** What stands behind the "?" of the address, or nothing. */
export function addressOf(filter: Filter, { isList, view, before, against, isPale, more = {} }: Partial<Beside> = {}): string {
  const words = new URLSearchParams()
  const isUsual = isSame(filter, USUAL)
  if (Object.keys(filter).length === 0) words.set('time', ALL)
  // beside other words of the address, the usual time has to stand there too
  if (!isUsual || before || view) for (const field of FIELDS) if (filter[field] !== undefined) words.set(field === 'endedWithinHours' ? 'ended' : field, filter[field]!)
  if (view) words.set('view', view)
  if (isList) words.set('show', 'list')
  if (against === 'year_ago') words.set('against', against)
  if (isPale) words.set('lines', 'both')
  for (const [name, value] of Object.entries(more)) words.set(name, value)
  if (before) words.set('before', before)
  const text = words.toString()
  return text && `?${text}`
}

export const isSame = (one: Filter, other: Filter): boolean => FIELDS.every((field) => one[field] === other[field])

/** What the address says beside the filter of the numbers above the list. */
export const besideOf = (asked: URLSearchParams): Pick<Beside, 'against' | 'isPale'> => ({ against: asked.get('against') === 'year_ago' ? 'year_ago' : 'before', isPale: asked.get('lines') === 'both' })

/** The filter as the route takes it. */
export function queryOf(filter: Filter): Asked {
  return { ...(filter as Asked), ...Object.fromEntries(NUMBERS.flatMap((field) => (filter[field] === undefined ? [] : [[field, Number(filter[field])]]))) }
}

/** The same runs with something else asked for. An empty text, or nothing: no matter what. */
export function withFields(filter: Filter, change: Partial<Record<Field, string | undefined>>): Filter {
  const next: Partial<Record<Field, string>> = { ...filter }
  for (const [field, value] of Object.entries(change) as Array<[Field, string | undefined]>) {
    if (value) next[field] = value
    else delete next[field]
  }
  // these two say more about the document, and nothing without it
  if (next.document === undefined) for (const field of ['documentVersion', 'documentBy'] as const) delete next[field]
  // nothing is left to be asked the other way round
  const not = next.not?.split(',').filter((field) => next[field as Field] !== undefined)
  if (not?.length) next.not = not.join()
  else delete next.not
  return next
}

/** The name of a tag, a model, a cost centre or a document can have a comma in it, so there each value has a line of its own. */
const separatorOf = (field: Field): string => (field === 'tag' || field === 'rule' || field === 'model' || field === 'costCentre' || field === 'document' ? '\n' : ',')
export const valuesOf = (filter: Filter, field: Field): string[] => filter[field]?.split(separatorOf(field)) ?? []
/** All runs but those with one of these values. */
export const isNot = (filter: Filter, field: Field): boolean => valuesOf(filter, 'not').includes(field)

/** One of several values, or with `not` all runs but these. Of a workflow, an agent and a tool, each value has its package in front of it: `refunds/clerk`. */
export function withValues(filter: Filter, field: Negatable, values: readonly string[], not: boolean): Filter {
  const nots = valuesOf(filter, 'not').filter((one) => one !== field)
  const next = withFields(filter, { [field]: values.join(separatorOf(field)) })
  const other = withFields(next, { not: [...nots, ...(not && values.length > 0 ? [field] : [])].join() })
  if (field === 'package' || !isOne(IN_PACKAGE, field) || filter.package === undefined) return other
  // the filter was about one package, and these can be of others: each thing of it says itself of which one it is
  const [name, ...more] = valuesOf(filter, 'package')
  const parts = IN_PACKAGE.filter((one) => one !== 'package' && filter[one] !== undefined)
  if (more.length > 0 || isNot(filter, 'package') || (parts.length === 0 && values.every((value) => value.startsWith(`${name}/`)))) return other
  const named = parts.filter((one) => one !== field).map((one) => [one, valuesOf(filter, one).map((value) => (value.includes('/') ? value : `${name}/${value}`)).join()])
  return withFields(other, { ...Object.fromEntries(named), package: undefined })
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
  // beside several of different packages, each says itself of which one it is
  if (IN_PACKAGE.some((one) => one !== field && filter[one]?.includes('/'))) return withValues(filter, field, [`${value.package}/${value.id}`], false)
  const isOther = filter.package !== undefined && filter.package !== value.package
  // this one alone, and not all but this one
  const not = valuesOf(filter, 'not').filter((one) => one !== field && one !== 'package').join()
  return withFields(filter, { not, ...(isOther && Object.fromEntries(IN_PACKAGE.map((one) => [one, undefined]))), package: value.package, [field]: value.id })
}

/** What a view keeps: everything but the words that somebody looks for, which can be the name of a customer. */
export const keptOf = (filter: Filter): Record<string, string> => Object.fromEntries(Object.entries(filter).filter(([field]) => field !== 'search')) as Record<string, string>

/** How much is asked for, beside the time. */
export const isMore = (filter: Filter): boolean => FIELDS.some((field) => !isOne(TIMES, field) && field !== 'not' && filter[field] !== undefined)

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
