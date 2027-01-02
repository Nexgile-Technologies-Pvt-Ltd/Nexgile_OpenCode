/**
 * How the numbers of an answer to a question about data are written (WIS-5), in the card, in a message and in an email. `changeOf` gives a key of `en.json` with its
 * values. Browser-safe: no Node imports.
 */
import { APP_LANGUAGES } from '../i18n/app-languages.ts';
import { ANSWER_LIMITS, type AnswerCard, type AnswerPoints, type LineCycle } from './answer.ts';

/** A program keeps this many digits of a number. One with more is written from its text. */
const SAFE_DIGITS = 15
export const isSafe = (value: string): boolean => value.replace(/[eE].*$/, '').replace(/\D/g, '').replace(/^0+/, '').length <= SAFE_DIGITS

const DATE = /^\d{4}(?:-(?:\d{2}|W\d{1,2}|Q\d))?(?:-\d{2})?(?:[ T]\d{2}:\d{2}.*)?$|^(?:W|KW|CW|Q|S)\s?\d{1,2}\b/i
/** `90 days`, as the company map writes the time that a number looks back, in the language of whoever reads. No language has a word for a quarter that a program can count with. */
export function lengthInWords(length: string, language: string): string {
  const [, count, unit] = /^(\d{1,4}) (day|week|month|quarter|year)s?$/.exec(length) ?? []
  if (count === undefined) return length
  return new Intl.NumberFormat(language, { style: 'unit', unit: unit === 'quarter' ? 'month' : unit!, unitDisplay: 'long' }).format(Number(count) * (unit === 'quarter' ? 3 : 1))
}
/** Whether the rows are one time after the other, so that a line between them says something. */
/** What stands at a line whose value is empty in the source, such as the region of a customer whom the other source does not know. Without a word nobody knows what its number is of. */
export const EMPTY_LINE = '(empty)';
export const lineName = (label: string, t: (key: string) => string): string => (label.trim() === '' ? t('dataAnswer.emptyLine') : label.startsWith(BESIDE) ? `${t('dataAnswer.emptyLine')}${label}` : label);
/** Between the names of a line that stands for two columns: `East · 2026-08`. */
export const BESIDE = ' · ';

/** `Monday` for the 1 of a weekday, `January` for that of a month. What is no such number stays as it is. */
export function cycleName(cell: string, of: LineCycle, language: string, width: 'long' | 'short' = 'long'): string {
  const number = /^\d{1,2}$/.test(cell.trim()) ? Number(cell) : 0;
  if (number < 1 || number > { weekday: 7, month_of_year: 12, quarter_of_year: 4 }[of]) return cell;
  if (of === 'quarter_of_year') return `Q${number}`;
  // the first of January 2001 was a Monday
  return new Intl.DateTimeFormat(language, { ...(of === 'weekday' ? { weekday: width } : { month: width }), timeZone: 'UTC' }).format(Date.UTC(2001, of === 'weekday' ? 0 : number - 1, of === 'weekday' ? number : 1));
}
/** The card as somebody reads it: its rows have the names of the days and months. Whatever shows, writes or sends a card takes it through this. The number stays in what is kept. */
export function withNames<T extends Partial<Pick<AnswerCard, 'points' | 'change' | 'period'>>>(card: T, language: string): T {
  const { points, change, period } = card;
  if (!points || (!points.of && !points.seriesOf)) return card;
  const { of, seriesOf, ...rest } = points;
  const name = (label: string): string => (of ? cycleName(label, of, language) : label);
  return {
    ...card, points: { ...rest, labels: points.labels.map(name), series: points.series.map((one) => (seriesOf ? { ...one, name: cycleName(one.name, seriesOf, language) } : one)) },
    ...(change && { change: { ...change, label: name(change.label) } }), ...(period != null && points.labels.includes(period) && { period: name(period) }),
  };
}
/** A label in every way in which somebody can have written it down: the number, or the name in a language of the app. */
export const namesOfLine = (label: string, of: LineCycle | undefined): string[] =>
  (of ? [...new Set([label, ...['en', ...Object.keys(APP_LANGUAGES)].flatMap((language) => [cycleName(label, of, language), cycleName(label, of, language, 'short')])])] : [label]);

/** What counted, for whoever reads the card: a word that is called like the number or the thing that it stands for is not named a second time. One that is new since the page was kept is. */
export const countedOnce = <T extends { kind: string; title: string; isNew?: true }>(counted: readonly T[]): T[] => {
  const nameOf = ({ title }: T) => title.trim().toLowerCase();
  const named = new Set(counted.filter(({ kind }) => kind !== 'word').map(nameOf));
  return counted.filter((one) => one.kind !== 'word' || one.isNew === true || !named.has(nameOf(one)));
};

export const isInTime = (points: AnswerPoints, row: 'first' | 'last' | 'all'): boolean => points.labels.length > 1 && (row !== 'all' || points.labels.every((label) => DATE.test(label.trim())))

const isCurrency = (unit: string): boolean => /^[A-Z]{3}$/.test(unit) && !new Set(['SQL', 'URL', 'API', 'PDF', 'NEW', 'ALL']).has(unit) && (Intl.supportedValuesOf?.('currency').includes(unit) ?? false)
const PERCENT = /^(?:%|percent|per ?cent|prozent)$/i

/** As many digits behind the point as somebody reads: cents, two, or three that say something for a number below one. */
function digitsFor(value: number, unit: string | null): Intl.NumberFormatOptions {
  if (Number.isInteger(value)) return { maximumFractionDigits: 0 }
  if (unit !== null && isCurrency(unit)) return {}
  return Math.abs(value) >= 1 ? { maximumFractionDigits: 2 } : { maximumSignificantDigits: 3 }
}

/** `2,914`, `€1,234.50`, `12.5%`, in the language of the app. The unit of anything else stands beside it (`unitBeside`). */
export const numberInWords = (value: string, unit: string | null, language: string): string => written(value, unit, language, digitsFor(Number(value), unit)).map((part) => part.value).join('')
function written(value: string, unit: string | null, language: string, digits: Intl.NumberFormatOptions): Intl.NumberFormatPart[] {
  const style: Intl.NumberFormatOptions = unit === null ? {} : isCurrency(unit) ? { style: 'currency', currency: unit } : PERCENT.test(unit) ? { style: 'unit', unit: 'percent' } : {}
  // the text of the number, and not the number, so that one with more digits than a program keeps loses none
  return new Intl.NumberFormat(language, { ...style, ...digits }).formatToParts((isSafe(value) ? Number(value) : value) as Intl.StringNumericLiteral)
}
/** A number that a person set, such as a limit: with every digit that it has. */
export const exactInWords = (value: string, unit: string | null, language: string): string => written(value, unit, language, { maximumFractionDigits: 20 }).map((part) => part.value).join('')
/**
 * A number beside another one that it is held against. `94.996%` under a limit of `95%` would be written as `95%`, and nobody would believe what is said of it: where the digits that are left out
 * say which side of the limit it is on, it keeps them all.
 */
export function heldInWords(value: string, against: string, unit: string | null, language: string): string {
  const parts = written(value, unit, 'en', { ...digitsFor(Number(value), unit), useGrouping: false })
  const shown = Number(parts.filter(({ type }) => type === 'integer' || type === 'decimal' || type === 'fraction' || type === 'minusSign').map((part) => part.value).join(''))
  return Math.sign(shown - Number(against)) === Math.sign(Number(value) - Number(against)) ? numberInWords(value, unit, language) : exactInWords(value, unit, language)
}
/** The programs that draft a number write these in English, because the formula says them (`days_between`). People read them as their language writes them after a number. */
const OF_TIME = new Map([['days', 'day'], ['hours', 'hour'], ['minutes', 'minute']])
/** And this one a question does, over amounts that a source keeps in cents. `Intl` has no word for it. */
const CENTS: Readonly<Record<string, string>> = { de: 'Cent', fr: 'centimes', es: 'céntimos', it: 'centesimi', pt: 'centavos', ja: 'セント', ko: '센트', zh: '分' }
/** What a number in working days is counted in. `Intl` knows only days. */
const WORKING_DAYS: Readonly<Record<string, string>> = { de: 'Arbeitstage', fr: 'jours ouvrés', es: 'días laborables', it: 'giorni lavorativi', pt: 'dias úteis', ja: '営業日', ko: '영업일', zh: '个工作日' }
export function unitInWords(unit: string, language: string): string {
  const one = OF_TIME.get(unit)
  if (unit === 'cents') return CENTS[language.split('-')[0]!] ?? unit
  if (unit === 'working days') return WORKING_DAYS[language.split('-')[0]!] ?? unit
  return one === undefined ? unit : new Intl.NumberFormat(language, { style: 'unit', unit: one, unitDisplay: 'long' }).formatToParts(7).flatMap(({ type, value }) => (type === 'unit' ? [value] : [])).join(' ').trim()
}
export const unitBeside = (unit: string | null, language: string): string | null => (unit === null || isCurrency(unit) || PERCENT.test(unit) ? null : unitInWords(unit, language))
export const isPercent = (unit: string | null): boolean => unit !== null && PERCENT.test(unit)

const DAY = String.raw`(?<![\d-])(\d{4}-\d\d-\d\d)(?![\d-]|[ T]\d\d?:\d\d)`
const IN_DAYS = new RegExp(String.raw`${DAY}(?:\s*(?:-|–|—|~|〜|～|至|から|to|until|till|through|bis)\s*${DAY})?`, 'giu')
const IN_MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/
/** "up to 2026-12-26", "the newest order in the data is 2026-12-26": what stands before the day says no more than the card itself. */
const UP_TO = /^(?:(?:up to|until|till|to|as of)\s+|(?:the\s+)?(?:newest|latest|last|most recent)\b[^\d,;:()]*?\b(?:is|was|of|from|on)\s+)(?=\d{4}-\d\d-\d\d$)/i
/** The day as a time. NaN: there is none such. */
const startOfDay = (day: string): number => { const at = Date.parse(`${day}T00:00:00Z`); return Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== day ? Number.NaN : at }
const DAY_LONG = 24 * 3600_000
/**
 * "2026-12-01 to 2026-12-31": an agent writes the days as it asked for them. Whoever reads the card gets them as their language writes them, and every other word stays. What is kept or sent to a
 * program has the days as they are.
 */
export function periodInWords(period: string, language: string): string {
  const say = (parts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => new Intl.DateTimeFormat(language, { ...parts, timeZone: 'UTC' })
  if (IN_MONTH.test(period.trim())) return say({ year: 'numeric', month: 'long' }).format(startOfDay(`${period.trim()}-01`))
  return period.replace(IN_DAYS, (said: string, first: string, last: string = first) => {
    const [from, to] = [startOfDay(first), startOfDay(last)]
    if (!(from <= to)) return said
    if (from === to) return say({ dateStyle: 'medium' }).format(from)
    const [year, month] = [Number(first.slice(0, 4)), Number(first.slice(5, 7))]
    if (from === Date.UTC(year, 0) && to + DAY_LONG === Date.UTC(year + 1, 0)) return say({ year: 'numeric' }).format(from)
    if (from === Date.UTC(year, month - 1) && to + DAY_LONG === Date.UTC(year, month)) return say({ year: 'numeric', month: 'long' }).format(from)
    return say({ dateStyle: 'medium' }).formatRange(from, to)
  })
}
/** Up to when the data goes, in the same way. */
export const untilInWords = (until: string, language: string): string => periodInWords(until.trim().replace(UP_TO, ''), language)

const SIZES = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte', 'petabyte'] as const
/** As a warehouse counts and asks its price: a gigabyte has a thousand megabytes. */
export function sizeInWords(bytes: number, language: string): string {
  const at = bytes < 1_000 ? 0 : Math.min(SIZES.length - 1, Math.floor(Math.log10(bytes) / 3))
  return new Intl.NumberFormat(language, { style: 'unit', unit: SIZES[at], unitDisplay: at === 0 ? 'long' : 'short', maximumFractionDigits: 1 }).format(bytes / 1_000 ** at)
}
export const priceInWords = (usd: number, language: string): string => new Intl.NumberFormat(language, { style: 'currency', currency: 'USD', maximumSignificantDigits: usd !== 0 && Math.abs(usd) < 0.1 ? 2 : undefined }).format(usd)
const listed = (sources: readonly string[], language: string): string => new Intl.ListFormat(language).format(sources)
/** Whether two ways agreed, and which other system said the same. */
export const checkOf = ({ state, sources = [] }: Pick<AnswerCard['check'], 'state' | 'sources'>, language: string): { key: string; values: Record<string, string> } =>
  (state === 'same' && sources.length > 0 ? { key: 'dataAnswer.check.sameIn', values: { sources: listed(sources, language) } } : { key: `dataAnswer.check.${state}`, values: {} })
/** What the second way gives instead. Null: it gives the same, or nobody knows. */
export function otherOf({ check: { state, value, sources = [] }, unit }: Pick<AnswerCard, 'check' | 'unit'>, language: string): { key: string; values: Record<string, string> } | null {
  if (state !== 'differs' || value === null) return null
  const values = { value: numberInWords(value, unit, language) }
  return sources.length === 0 ? { key: 'dataAnswer.other', values } : { key: 'dataAnswer.otherIn', values: { ...values, sources: listed(sources, language) } }
}
/** The company has approved numbers for this question, and the agent took none of them. */
export function notTakenInWords({ numbers, why }: NonNullable<AnswerCard['notTaken']>, language: string, t: (key: string, values: Record<string, unknown>) => string): string {
  const said = t('dataAnswer.notTaken', { count: numbers.length, titles: listed(numbers.map(({ title }) => title), language) })
  return why === null ? said : `${said} ${t('dataAnswer.notTakenWhy', { why })}`
}
/** `W 52` and what stands behind it, or how many points between two percentages. */
export function changeOf({ change, unit, value }: Pick<AnswerCard, 'change' | 'unit' | 'value'>, language: string): { key: string; values: Record<string, string> } | null {
  if (change === null || value === null) return null
  const before = { label: change.label, value: numberInWords(change.value, unit, language) }
  if (isPercent(unit)) {
    const points = Math.round((Number(value) - Number(change.value)) * 10) / 10
    return points === 0 ? { key: 'dataAnswer.change.same', values: before } : { key: points > 0 ? 'dataAnswer.change.pointsMore' : 'dataAnswer.change.pointsLess', values: { ...before, points: new Intl.NumberFormat(language).format(Math.abs(points)) } }
  }
  if (change.percent === null) return { key: 'dataAnswer.change.before', values: before }
  if (change.percent === 0) return { key: Number(value) === Number(change.value) ? 'dataAnswer.change.same' : 'dataAnswer.change.almost', values: before }
  const size = Math.abs(change.percent)
  return { key: change.percent > 0 ? 'dataAnswer.change.more' : 'dataAnswer.change.less', values: { ...before, percent: new Intl.NumberFormat(language, { style: 'unit', unit: 'percent', maximumFractionDigits: size < 10 ? 1 : 0 }).format(size) } }
}

/** USE-3: something of the company map that an answer goes by and that says something else since. `number`: of the version. */
export interface MapChange {
  kind: string
  title: string
  became: string
  number: number | null
  at: string
  /** What whoever approved it wrote beside it. */
  note: string | null
}
/** `The number “Turnover” changed in version 32 of the company map on 1 January 2027`, without a full stop: the note can follow. */
export function mapChangeOf({ kind, title, became, number, at }: MapChange, language: string, timeZone?: string): { key: string; values: Record<string, string> } {
  const what = became === 'gone' || became === 'outdated' ? became : kind === 'number' ? 'changedNumber' : 'changed'
  const values = { title, date: new Intl.DateTimeFormat(language, { dateStyle: 'long', ...(timeZone !== undefined && { timeZone }) }).format(new Date(at)) }
  return number === null ? { key: `web.data.mapChange.${what}`, values } : { key: `web.data.mapChange.${what}Version`, values: { ...values, number: new Intl.NumberFormat(language).format(number) } }
}
/** What a change means for the numbers that stand there. `anew`: older ones stand beside the last one, all of them worked out with the map of today. `differs`: there is one number. `before`: the numbers are of before the change. */
export type AfterChange = 'anew' | 'differs' | 'before'
/** All that is said of them, a sentence each: the changes, how many more there are, and what it means for the numbers. None: nothing. */
export function mapChangesInWords({ changes = [], moreChanges = 0, after }: { changes?: readonly MapChange[] | undefined; moreChanges?: number | undefined; after: AfterChange }, say: (key: string, values: Record<string, unknown>) => string, language: string, timeZone?: string): string[] {
  if (changes.length === 0) return []
  const sentences = changes.map((change) => {
    const { key, values } = mapChangeOf(change, language, timeZone)
    const note = noteInLine(change.note)
    return say(note === null ? 'web.data.mapChange.plain' : 'web.data.mapChange.withNote', { what: say(key, values), note })
  })
  return [...sentences, ...(moreChanges > 0 ? [say('web.data.mapChange.more', { count: moreChanges })] : []), say(`web.data.mapChange.after.${after}`, {})]
}
/** The first day of `2026-04-01`, `2026-04`, `2026-Q2`, `2026-W14` or `2026`. NaN: no time. */
function beginOf(label: string): number {
  const text = label.trim()
  const quarter = /^(\d{4})-?Q([1-4])$/i.exec(text)
  if (quarter) return Date.UTC(Number(quarter[1]), (Number(quarter[2]) - 1) * 3, 1)
  const week = /^(\d{4})-?W(\d{1,2})$/i.exec(text)
  if (week) {
    // the first week of a year is the one with its fourth of January
    const fourth = Date.UTC(Number(week[1]), 0, 4)
    return fourth - ((new Date(fourth).getUTCDay() + 6) % 7) * DAY_MS + (Number(week[2]) - 1) * 7 * DAY_MS
  }
  return /^\d{4}(?:-\d{2}(?:-\d{2}(?:[ T].*)?)?)?$/.test(text) ? Date.parse(text.slice(0, 10)) : NaN
}
const DAY_MS = 86_400_000
interface Time { place: number; label: string; begin: number }
/** These times from the first to the last, with the place of each in the list. Null: they are no times, or in no order. */
function inOrder(labels: readonly string[]): { times: Time[]; isNewestFirst: boolean } | null {
  const all = labels.map((label, place) => ({ place, label, begin: beginOf(label) }))
  if (all.length === 0 || all.some(({ begin }) => Number.isNaN(begin))) return null
  const isNewestFirst = all.length > 1 && all[1]!.begin < all[0]!.begin
  const times = isNewestFirst ? all.toReversed() : all
  return times.some(({ begin }, n) => n > 0 && begin <= times[n - 1]!.begin) ? null : { times, isNewestFirst }
}
/** When each of them ends. How long the last one is, the one before it says. */
function endsOf(times: readonly Time[]): number[] {
  return times.map(({ begin }, n) => {
    const next = times[n + 1]
    if (next) return next.begin
    const long = n === 0 ? NaN : begin - times[n - 1]!.begin
    const day = new Date(begin)
    return long < 28 * DAY_MS ? begin + long : Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + Math.round(long / (30.44 * DAY_MS)), day.getUTCDate())
  })
}
/** At which of these times something happened, for a mark in a chart: the one in which that day lies. Null: they are no times one after the other, or it was before the first or after the last one. */
export function markIn(labels: readonly string[], at: string): { at: number; side: 'start' | 'end' } | null {
  const order = inOrder(labels)
  if (!order || labels.length < 2) return null
  const day = Date.parse(at.slice(0, 10))
  const ends = endsOf(order.times)
  const found = order.times.find(({ begin }, n) => begin <= day && day < ends[n]!)
  return found ? { at: found.place, side: order.isNewestFirst ? 'end' : 'start' } : null
}

/** On each clock of the world a day is over so long after it is in UTC. */
const EVERYWHERE_MS = 12 * 3600_000
type WithPoints = Pick<AnswerCard, 'points' | 'unit' | 'askedAt' | 'older' | 'counted'>
/** The entries of the map by which it was counted, and since when each of them says what it says. */
const countedBy = ({ counted = [] }: WithPoints): string => JSON.stringify(counted.map(({ kind, id, approvedAt = '' }) => `${kind}/${id} ${approvedAt}`).sort())
/** The days of which a question asks, such as those of "last 6 months". None: of all. */
export type DaysAsked = ReadonlyArray<{ from: string; to: string }>
/** What the numbers of then say of times of which the question still asks, when that time was over: half a month of then is no number of that month. Null: the two cannot be compared. */
function beside(card: WithPoints, kept: WithPoints, days: DaysAsked) {
  const [now, then, at] = [card.points, kept.points, kept.askedAt]
  const order = now && !now.isCut && inOrder(now.labels)
  const before = then && then.labels.length > 1 && inOrder(then.labels)
  if (!now || !then || !order || !before || at === null || card.unit !== kept.unit) return null
  const isAsked = (begin: number): boolean => days.length === 0 || days.some(({ from, to }) => Date.parse(from) <= begin && begin <= Date.parse(to))
  const ends = endsOf(before.times)
  const over = before.times.map((one, n) => ({ ...one, end: ends[n]! })).filter(({ end }) => end + EVERYWHERE_MS <= Date.parse(at))
  const whole = over.filter(({ begin }) => isAsked(begin))
  const places = new Map(whole.map(({ label, place }) => [label, place]))
  const keptOf = (name: string, label: string): string | null => { const place = places.get(label); return place === undefined ? null : then.series.find((one) => one.name === name)?.values[place] ?? null }
  /** That a source has rows since the fifteenth alone does not say that it had more: perhaps it began there. It had when times before that one had numbers, or when this one had another number and was counted in the same way. */
  const lostBefore = (since: string) => {
    const first = Date.parse(since.slice(0, 10))
    const hasLost = countedBy(card) === countedBy(kept) || over.some(({ end, place }) => end <= first && then.series.some(({ values }) => values[place] !== null))
    return new Set(whole.flatMap(({ label, begin, end }) => (end <= first || (begin < first && hasLost) ? [label] : [])))
  }
  return { now, at, order, whole, keptOf, lostBefore }
}
/**
 * USE-3: whether an answer that is asked again can have lost what its sources had before, because one of them keeps only its last rows: a time has no number any more, or the first one has another.
 * Then somebody has to look since when they have rows, for `withOlder`.
 */
export function mayHaveLost(card: WithPoints, kept: WithPoints, days: DaysAsked): boolean {
  const both = beside(card, kept, days)
  if (!both) return false
  const { now, order: { times }, whole, keptOf } = both
  const first = times[0]!
  return now.series.some(({ name, values }) => whole.some(({ label, begin }) => begin < first.begin && keptOf(name, label) !== null)
    || times.some(({ label, place }) => { const old = keptOf(name, label); return old !== null && (values[place] === null || (label === first.label && values[place] !== old)) }))
}
/** The same answer with the numbers of then for the times of which something is lost before `since`, which is the first day of which all its sources have rows. The card says which ones they are, and from when. */
export function withOlder<Card extends WithPoints>(card: Card, kept: WithPoints, days: DaysAsked, since: string): Card {
  const both = beside(card, kept, days)
  if (!both) return card
  const { now, at, order: { times, isNewestFirst }, whole, keptOf, lostBefore } = both
  const lost = lostBefore(since)
  const gone = whole.filter(({ label, begin }) => begin < times[0]!.begin && lost.has(label) && now.series.some(({ name }) => keptOf(name, label) !== null))
  const all: Array<Omit<Time, 'place'> & { place: number | null }> = [...gone.map((one) => ({ ...one, place: null })), ...times]
  if (all.length > ANSWER_LIMITS.points) return card
  const taken = new Set<string>()
  const series = now.series.map(({ name, values }) => {
    const own = all.map(({ label, place }) => {
      const value = place === null ? null : values[place]!
      const old = lost.has(label) ? keptOf(name, label) : null
      if (old === null || old === value) return value
      taken.add(label)
      return old
    })
    return { name, values: isNewestFirst ? own.toReversed() : own }
  })
  if (taken.size === 0) return card
  const labels = all.map(({ label }) => label)
  const older = labels.filter((label) => taken.has(label))
  // what was taken over before is as old as it was then
  const isOldest = kept.older && older.some((label) => kept.older!.labels.includes(label)) && kept.older.at < at
  return { ...card, points: { ...now, labels: isNewestFirst ? labels.toReversed() : labels, series }, older: { labels: older, at: isOldest ? kept.older!.at : at } }
}
/** That some of the numbers are older, in one sentence. */
export function olderInWords({ labels, at }: NonNullable<AnswerCard['older']>, language: string, timeZone?: string): { key: string; values: Record<string, string> } {
  const date = new Intl.DateTimeFormat(language, { dateStyle: 'long', ...(timeZone !== undefined && { timeZone }) }).format(new Date(at))
  return labels.length === 1 ? { key: 'dataAnswer.older.one', values: { label: labels[0]!, date } } : { key: 'dataAnswer.older.several', values: { first: labels[0]!, last: labels.at(-1)!, date } }
}
/** The note on one line, without its last full stop. */
export const noteInLine = (note: string | null, most = 300): string | null => {
  const line = (note ?? '').replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '')
  return line === '' ? null : line.length > most ? `${line.slice(0, most - 1)}…` : line
}
