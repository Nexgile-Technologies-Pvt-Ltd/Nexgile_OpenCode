/**
 * The six numbers of the page Results (SHL-5): the calendar of its periods, and what is said of each number. The page, the text that is
 * copied and the PDF all take their words from here, so that they never say different things.
 *
 * A period is a month, a quarter or a year of the calendar in UTC. The small line of a number has a point for each of twelve periods of
 * the same length, each a month after the one before it; the last is the period itself.
 */

type Translate = (key: string, values?: Record<string, unknown>) => string

export type ResultPeriodKind = 'month' | 'quarter' | 'year'
/** `end` is the first moment after it. */
export interface ResultPeriod {
  kind: ResultPeriodKind
  start: Date
  end: Date
}
export const RESULT_PERIOD_MONTHS: Readonly<Record<ResultPeriodKind, number>> = { month: 1, quarter: 3, year: 12 }
export const RESULT_POINTS = 12

const monthStart = (at: Date, months = 0): Date => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + months, 1))
const periodOf = (kind: ResultPeriodKind, start: Date): ResultPeriod => ({ kind, start, end: monthStart(start, RESULT_PERIOD_MONTHS[kind]) })

/** The period that `at` is in. */
export function resultPeriodAt(kind: ResultPeriodKind, at: Date): ResultPeriod {
  return periodOf(kind, monthStart(at, -(at.getUTCMonth() % RESULT_PERIOD_MONTHS[kind])))
}

/** The period that begins with the month `2026-10`; null when none of this kind does. */
export function resultPeriodFrom(kind: ResultPeriodKind, month: string): ResultPeriod | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month)
  if (!m) return null
  const start = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1))
  return start.getUTCMonth() % RESULT_PERIOD_MONTHS[kind] === 0 ? periodOf(kind, start) : null
}

/** The period `by` steps later, or earlier. */
export const resultPeriodStep = (p: ResultPeriod, by: number): ResultPeriod => periodOf(p.kind, monthStart(p.start, by * RESULT_PERIOD_MONTHS[p.kind]))
/** Its first month, as it stands in an address. */
export const resultPeriodName = (p: ResultPeriod): string => p.start.toISOString().slice(0, 7)

/** The periods that the small line is made of, the oldest first. */
export function resultPoints(p: ResultPeriod): ResultPeriod[] {
  return Array.from({ length: RESULT_POINTS }, (_, n) => periodOf(p.kind, monthStart(p.start, n + 1 - RESULT_POINTS)))
}

// ── what is said ────────────────────────────────────────────────────────────

export type ResultNumberName = 'agreed' | 'merged' | 'sentBack' | 'tested' | 'differences' | 'cost'

/** As `ResultNumber` of the platform client. */
export interface ResultNumberOf {
  state: string
  value: number | null
  from: number
  part: number | null
  leftOut: number
  totalUsd: number | null
  before?: { value: number; from: number; part: number | null } | null
}

export interface ResultWords {
  t: Translate
  locale: string
}
export interface SaidNumber {
  /** Its heading: "Sent back or opened again". */
  name: string
  /** "3.5 days"; without a value, why there is none. */
  value: string
  hasValue: boolean
  /** "2 days faster"; null when there is nothing to compare with. */
  change: string | null
  tone: 'good' | 'bad' | 'same'
  /** "Better than before", for somebody who does not see the colour; null where the words of `change` say it, or compare with nothing. */
  toneSays: string | null
  /** What it was counted from: "Middle value of 11 requirements". */
  from: string
  /** One sentence for somebody who sees the number for the first time. */
  how: string
}

const DAY_HOURS = 24
/** Below this many days one digit after the point says something. */
const DAYS_WITH_TENTHS = 10

/** One for each language: making a formatter costs far more than using it, and a table of 500 projects writes 3,000 numbers. */
function perLanguage<T>(make: (locale: string) => T): (locale: string) => T {
  const made = new Map<string, T>()
  return (locale) => {
    let found = made.get(locale)
    if (found === undefined) {
      found = make(locale)
      made.set(locale, found)
    }
    return found
  }
}
const tenths = perLanguage((locale) => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }))
const percent = perLanguage((locale) => new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }))
const dollars = perLanguage((locale) => new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol' }))

export function resultDays(days: number, { t, locale }: ResultWords): string {
  const hours = Math.round(days * DAY_HOURS)
  if (hours < 1) return t('specs.results.lessThanHour')
  if (hours < DAY_HOURS) return t('specs.results.hours', { count: hours })
  const shown = days < DAYS_WITH_TENTHS ? Math.round(days * 10) / 10 : Math.round(days)
  return t('specs.results.days', { count: shown, days: tenths(locale).format(shown) })
}
export const resultShare = (share: number, { locale }: ResultWords): string => percent(locale).format(share)
export function resultMoney(usd: number, { t, locale }: ResultWords): string {
  const money = dollars(locale)
  return usd > 0 && usd < 0.005 ? t('specs.results.lessThan', { value: money.format(0.01) }) : money.format(usd)
}

const NAMES: Readonly<Record<ResultNumberName, string>> = {
  agreed: 'specs.results.agreed.name',
  merged: 'specs.results.merged.name',
  sentBack: 'specs.results.sentBack.name',
  tested: 'specs.results.tested.name',
  differences: 'specs.results.differences.name',
  cost: 'specs.results.cost.name',
}
const HOW: Readonly<Record<ResultNumberName, string>> = {
  agreed: 'specs.results.agreed.how',
  merged: 'specs.results.merged.how',
  sentBack: 'specs.results.sentBack.how',
  tested: 'specs.results.tested.how',
  differences: 'specs.results.differences.how',
  cost: 'specs.results.cost.how',
}
/** "Not enough yet, from 5 finished items on". */
const FEW: Readonly<Record<ResultNumberName, string>> = {
  agreed: 'specs.results.agreed.few',
  merged: 'specs.results.few',
  sentBack: 'specs.results.sentBack.few',
  tested: 'specs.results.tested.few',
  differences: 'specs.results.few',
  cost: 'specs.results.few',
}
const NO_VALUE: Readonly<Record<string, string>> = {
  no_release: 'specs.results.noRelease',
  none_found: 'specs.results.noneFound',
  no_agent: 'specs.results.noAgent',
  cost_unknown: 'specs.results.costUnknown',
  failed: 'specs.results.failed',
}

/** The value alone, for a cell of the table. */
export function resultValue(name: ResultNumberName, n: ResultNumberOf, words: ResultWords): string {
  const { t } = words
  if (name === 'differences' && n.state === 'none_found' && n.leftOut > 0) return t('specs.results.differences.onlyOld', { count: n.leftOut })
  if (n.state !== 'counted' || n.value === null) return n.state === 'few' ? t(FEW[name], { count: 5 }) : t(NO_VALUE[n.state] ?? 'specs.results.failed')
  switch (name) {
    case 'agreed':
    case 'merged':
      return resultDays(n.value, words)
    case 'sentBack':
    case 'tested':
      return resultShare(n.value, words)
    case 'differences':
      return t('specs.results.partOf', { part: n.part ?? 0, count: n.from })
    case 'cost':
      return resultMoney(n.value, words)
  }
}

/** What the period before was. Two values that read the same are the same, whatever stands behind the last digit. */
function changeOf(name: ResultNumberName, n: ResultNumberOf, words: ResultWords): Pick<SaidNumber, 'change' | 'tone'> {
  const { t } = words
  if (name === 'differences') {
    const through = n.from - (n.part ?? 0)
    return { change: through === 0 ? t('specs.results.differences.noneThrough') : t('specs.results.differences.through', { count: through }), tone: through === 0 ? 'good' : 'bad' }
  }
  if (!n.before || n.value === null) return { change: null, tone: 'same' }
  const was = resultValue(name, { ...n, value: n.before.value, from: n.before.from, part: n.before.part }, words)
  if (was === resultValue(name, n, words)) return { change: t('specs.results.asBefore'), tone: 'same' }
  const isLess = n.value < n.before.value
  const by = Math.abs(n.value - n.before.value)
  switch (name) {
    case 'agreed':
    case 'merged':
      return { change: t(isLess ? 'specs.results.faster' : 'specs.results.slower', { time: resultDays(by, words) }), tone: isLess ? 'good' : 'bad' }
    case 'sentBack':
      return { change: t('specs.results.was', { value: was }), tone: isLess ? 'good' : 'bad' }
    case 'tested':
      return { change: t('specs.results.was', { value: was }), tone: isLess ? 'bad' : 'good' }
    case 'cost':
      return { change: t(isLess ? 'specs.results.less' : 'specs.results.more', { value: resultMoney(by, words) }), tone: isLess ? 'good' : 'bad' }
  }
}

/** What it was counted from, also when that is too little. */
function fromOf(name: ResultNumberName, n: ResultNumberOf, words: ResultWords): string {
  const { t } = words
  if (n.state === 'failed') return ''
  const isCounted = n.state === 'counted'
  switch (name) {
    case 'agreed':
      return isCounted ? t('specs.results.agreed.from', { count: n.from }) : t('specs.results.agreed.soFar', { count: n.from })
    case 'merged': {
      const from = isCounted ? t('specs.results.merged.from', { count: n.from }) : t('specs.results.merged.soFar', { count: n.from })
      return n.leftOut > 0 ? t('specs.results.sentences', { first: from, second: t('specs.results.merged.leftOut', { count: n.leftOut }) }) : from
    }
    case 'sentBack':
      return isCounted ? t('specs.results.sentBack.from', { part: n.part ?? 0, count: n.from }) : t('specs.results.sentBack.soFar', { count: n.from })
    case 'tested':
      if (n.state === 'no_release') return t('specs.results.tested.noRelease')
      return t('specs.results.tested.from', { part: n.part ?? 0, count: n.from })
    case 'differences': {
      const said =
        n.state === 'no_release'
          ? [t('specs.results.differences.noRelease', { count: n.from })]
          : [t(isCounted ? 'specs.results.differences.from' : 'specs.results.differences.none'), ...(n.before ? [t('specs.results.differences.before', { part: n.before.part ?? 0, count: n.before.from })] : [])]
      // those of an old handbook are older than every release, so they are no part of the number; without a word of them it reads as if there were none
      return [...said, ...(n.leftOut > 0 ? [t('specs.results.differences.old', { count: n.leftOut })] : [])].reduce((first, second) => t('specs.results.sentences', { first: first.replace(/\.$/, ''), second }))
    }
    case 'cost': {
      if (!isCounted) return t('specs.results.cost.soFar', { count: n.from })
      const all = resultMoney(n.totalUsd ?? 0, words)
      return n.leftOut > 0 ? t('specs.results.cost.fromPart', { usd: all }) : t('specs.results.cost.from', { usd: all })
    }
  }
}

export function sayResult(name: ResultNumberName, n: ResultNumberOf, words: ResultWords): SaidNumber {
  const hasValue = n.state === 'counted' && n.value !== null
  const change = hasValue ? changeOf(name, n, words) : { change: null, tone: 'same' as const }
  return {
    name: words.t(NAMES[name]),
    value: resultValue(name, n, words),
    hasValue,
    ...change,
    // the differences are green or amber by whether one was found too late, which is not the same as better or worse than before
    toneSays: name === 'differences' || change.tone === 'same' ? null : words.t(change.tone === 'good' ? 'specs.results.good' : 'specs.results.bad'),
    from: fromOf(name, n, words),
    how: words.t(HOW[name]),
  }
}

/** "October to December 2026", "October 2026", "2026". The days come from the answer (`2026-10-01`). */
export function resultPeriodWords(kind: ResultPeriodKind, from: string, { t, locale }: ResultWords): string {
  const start = new Date(`${from}T00:00:00.000Z`)
  const month = (at: Date, withYear: boolean) => new Intl.DateTimeFormat(locale, { month: 'long', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(at)
  if (kind === 'year') return new Intl.DateTimeFormat(locale, { year: 'numeric', timeZone: 'UTC' }).format(start)
  if (kind === 'month') return month(start, true)
  const last = monthStart(start, 2)
  // three months of the small line may lie in two years
  return t('specs.results.fromTo', { from: month(start, last.getUTCFullYear() !== start.getUTCFullYear()), to: month(last, true) })
}
