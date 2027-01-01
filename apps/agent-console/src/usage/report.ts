/** What the page of the use says, in the words of the reader (docs/agents/usage.md). The Runtime gives every amount as text, in US dollars. */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { lengthIn, tagOf } from '../runs/lengths.ts'
import { visible } from '../ui/outside.ts'
import { dayIn } from '../ui/time.ts'
import type { Asked, Beside, By, Column, Time } from './asked.ts'

type Answered = Answer<'usage.report'>
export type Report = Exclude<Answered, { isBeingMade: true }>
export type Line = Report['lines'][number]
/** A line, one within it, or everything together. */
export type Sums = Report['total']
export type Key = Line['about']
export type Days = Report['days']

export const isBeingMade = (answer: Answered): answer is Exclude<Answered, Report> => 'isBeingMade' in answer

const middle = (month: string): number => Date.parse(`${month}-15`)
/** `December 2026` */
export const monthIn = (language: Texts['language'], month: string): string => new Intl.DateTimeFormat(tagOf(language), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(middle(month))

/** `212.40`, below a heading that says of which money. Up to four places, because one call often costs less than a cent, and more for an amount that would be nothing with four. */
export const usdIn = (language: Texts['language'], usd: string): string =>
  new Intl.NumberFormat(tagOf(language), { minimumFractionDigits: 2, maximumFractionDigits: Number(usd) > 0 && Number(usd) < 0.0001 ? 6 : 4 }).format(Number(usd))

/** `31.2M`, `4,512`: the last digits of a large number say nothing to a person. The file has them all. In British English the M would be an m, which is a thousandth elsewhere. */
export const tokensIn = (language: Texts['language'], tokens: number): string =>
  tokens < 100_000 ? tokens.toLocaleString(tagOf(language)) : new Intl.NumberFormat(language === 'en' ? 'en-US' : 'de-DE', { notation: 'compact', maximumFractionDigits: 1 }).format(tokens)

const countIn = (language: Texts['language'], count: number): string => count.toLocaleString(tagOf(language))
/** `1.1 %`, and more places for a share that would be nothing with one: three of ten thousand runs that failed are not none. */
export const shareIn = (language: Texts['language'], part: number, all: number): string =>
  new Intl.NumberFormat(tagOf(language), { style: 'percent', ...(part > 0 && part / all < 0.001 ? { maximumSignificantDigits: 1 } : { maximumFractionDigits: 1 }) }).format(part / all)

/** What stands in a cell. Null: nobody knows it, or there is nothing to count. */
export function cellOf(language: Texts['language'], column: Column, sums: Sums, total: Sums): string | null {
  const { ofRuns, firstWord, score, runs } = sums
  const length = (ms: number | undefined): string | null => (ms === undefined ? null : lengthIn(language, ms))
  const share = (part: number | undefined): string | null => (part === undefined || !ofRuns?.all ? null : shareIn(language, part, ofRuns.all))
  const count = (value: number | null | undefined): string | null => (value == null ? null : countIn(language, value))
  switch (column) {
    case 'runs': return count(runs)
    case 'all_runs': return count(ofRuns?.all)
    case 'talks': return count(ofRuns?.talks)
    case 'people': return count(sums.people)
    case 'tokens': return tokensIn(language, sums.tokensIn + sums.tokensOut)
    case 'tokens_in': return tokensIn(language, sums.tokensIn)
    case 'tokens_cached': return tokensIn(language, sums.tokensCached)
    case 'tokens_out': return tokensIn(language, sums.tokensOut)
    case 'tokens_thinking': return sums.tokensThinking === null ? null : tokensIn(language, sums.tokensThinking)
    case 'cost': return usdIn(language, sums.costUsd)
    case 'cost_per_run': return runs ? usdIn(language, String(Number(sums.costUsd) / runs)) : null
    case 'cost_share': return Number(total.costUsd) > 0 ? shareIn(language, Number(sums.costUsd), Number(total.costUsd)) : null
    case 'middle_time': return length(ofRuns?.worked?.middle)
    case 'average_time': return length(ofRuns?.worked?.mean)
    case 'p95_time': return length(ofRuns?.worked?.p95)
    case 'first_word': return length(firstWord?.middle)
    case 'failed': return share(ofRuns?.failed)
    case 'waited': return share(ofRuns?.waited)
    case 'score': return score && new Intl.NumberFormat(tagOf(language), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(score.mean)
    case 'time_saved': return ofRuns?.savedMinutes == null ? null : savedIn(language, ofRuns.savedMinutes)
  }
}
/** `640 h`, `4.5 h`, and `25 min` for less than an hour. Working time has no days. */
function savedIn(language: Texts['language'], minutes: number): string {
  if (minutes < 60) return lengthIn(language, minutes * 60_000)
  const hours = minutes / 60
  return `${new Intl.NumberFormat(tagOf(language), { maximumFractionDigits: hours < 100 ? 1 : 0 }).format(hours)}\u00A0${language === 'en' ? 'h' : 'Std.'}`
}

/** `+12 %`, beside the days before. `new`: there was nothing then. Null: nothing stands beside it, or nothing was there at either time. */
export function changeOf({ t, language }: Pick<Texts, 't' | 'language'>, column: Column, { runs, costUsd, before }: Sums): { said: string; value: string } | null {
  if (!before || (column !== 'runs' && column !== 'cost')) return null
  const [now, then] = column === 'runs' ? [runs, before.runs] : [Number(costUsd), Number(before.costUsd)]
  if (now === null || then === null || (now === 0 && then === 0)) return null
  const value = column === 'runs' ? countIn(language, then) : usdIn(language, before.costUsd)
  if (then === 0) return { said: t('usage.new'), value }
  return { said: new Intl.NumberFormat(tagOf(language), { style: 'percent', maximumFractionDigits: 0, signDisplay: 'exceptZero' }).format((now - then) / then).replace('-', '−'), value }
}

/** A line says what it is about, and what that belongs to: the package of an agent, or the connection of a model. */
export interface Named {
  key: string
  name: string
  of: string
  /** The agent whose page it leads to. */
  agent: { package: string; id: string } | null
}
export function nameOf({ t, language }: Pick<Texts, 't' | 'language'>, about: Key): Named {
  const plain = (key: string, name: string, of = ''): Named => ({ key, name, of, agent: null })
  switch (about.by) {
    case 'package': return plain(about.package, visible(about.title ?? about.package), about.title === null ? '' : visible(about.package))
    case 'workflow': return plain(`${about.package}/${about.workflow}`, visible(about.title ?? about.workflow), visible(about.package))
    case 'release': return plain(`${about.package}/${about.release}`, visible(about.version ?? about.release.slice(0, 8)), visible(about.package))
    case 'model': return about.model === '' ? plain('', t('usage.noModel')) : plain(`${about.connection}/${about.model}`, visible(about.model), visible(about.connection))
    case 'agent':
      if (about.agent === '') return plain(`${about.package}/`, t('usage.noAgent'), visible(about.package))
      return { key: `${about.package}/${about.agent}`, name: visible(about.title ?? about.agent), of: visible(about.package), agent: about.title === null ? null : { package: about.package, id: about.agent } }
    case 'person': {
      const { kind, id } = about
      const name = { person: visible(about.name ?? id), key: t('usage.program', { name: visible(about.name ?? id) }), gone: t('usage.gone', { number: id }), people: t('usage.people'), nobody: t('usage.nobody') }[kind]
      return plain(`${kind} ${id}`, name)
    }
    // finance knows a cost centre by its number
    case 'cost_centre': return about.costCentre === '' ? plain('', t('usage.noCentre')) : plain(about.costCentre, visible([about.costCentre, about.title].filter(Boolean).join(' ')))
    case 'choice': {
      const { choices } = about
      const words = (part: (one: (typeof choices)[number]) => string): string => choices.map((one) => visible(part(one))).join(' · ')
      return choices.length === 0 ? plain('', t('usage.noChoice')) : plain(`${about.package}/${choices.map(({ name, key }) => `${name}:${key}`).join(' ')}`, words(({ title, key }) => title ?? key), words(({ nameTitle, name }) => nameTitle ?? name))
    }
    case 'day': return plain(about.at, dayWithName(language, about.at))
    case 'week': return plain(about.at, t('usage.week', { number: weekOf(about.at) }), t('usage.week.from', { day: dayIn(language, about.at) }))
    case 'month': return plain(about.at, monthIn(language, about.at))
  }
}
/** `Mon, 28 Dec 2026` */
const dayWithName = (language: Texts['language'], day: string): string => new Intl.DateTimeFormat(tagOf(language), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(Date.parse(day))
/** The number of a week as calendars have it (ISO 8601), from its Monday: the week with the first Thursday of a year is its first one, so some years have 53. */
export function weekOf(monday: string): number {
  const thursday = Date.parse(monday) + 3 * 86_400_000
  return Math.floor((thursday - Date.UTC(new Date(thursday).getUTCFullYear(), 0, 1)) / (7 * 86_400_000)) + 1
}

/** What only used tools cost nothing and has no run: it is in the file, and would be an empty row here. */
export const isUsed = ({ calls, costUsd, runs, ofRuns }: Sums): boolean => calls > 0 || Number(costUsd) > 0 || (runs ?? 0) > 0 || (ofRuns?.all ?? 0) > 0

/** The months to choose from, the newest first: all that the area keeps, and the one that is shown. */
export function monthsFor(keptFrom: string | undefined, today: string | undefined, shown: string | null): string[] {
  const months: string[] = []
  if (keptFrom !== undefined && today !== undefined) {
    const at = new Date(`${today.slice(0, 7)}-01T00:00:00Z`)
    for (let month = today.slice(0, 7); month >= keptFrom.slice(0, 7); month = at.toISOString().slice(0, 7)) {
      months.push(month)
      at.setUTCMonth(at.getUTCMonth() - 1)
    }
  }
  return shown === null || months.includes(shown) ? months : [...months, shown].toSorted().reverse()
}

/** `Last quarter`, `November 2026`, or the two days. */
export function timeIn({ t, language }: Pick<Texts, 't' | 'language'>, time: Time): string {
  if ('name' in time) return t(`usage.time.${time.name}`)
  if ('month' in time) return monthIn(language, time.month)
  return time.from === '' || time.to === '' ? t('usage.time.days') : daysIn(language, time)
}
/** `1 Jul – 30 Sept 2026`, and one day alone. */
export function daysIn(language: Texts['language'], { from, to }: Days): string {
  return new Intl.DateTimeFormat(tagOf(language), { dateStyle: 'medium', timeZone: 'UTC' }).formatRange(Date.parse(from), Date.parse(to))
}

/** What stands beside a time, in words that fit it: the quarter before a quarter, the 30 days before 30 days. */
export function besideIn({ t }: Pick<Texts, 't'>, beside: Beside, time: Time): string {
  if (beside !== 'before') return t(`usage.beside.${beside}`)
  if ('month' in time) return t('usage.before.month')
  if (!('name' in time)) return t('usage.before.time')
  const [, count, what] = /^(?:(\d+)_|.*_)?(\w+)$/.exec(time.name)!
  if (count !== undefined) return t(`usage.before.${what as 'days' | 'months'}`, { count: Number(count) })
  return t(`usage.before.${BEFORE[what!]!}`)
}
const BEFORE: Readonly<Record<string, 'day' | 'week' | 'month' | 'quarter'>> = { today: 'day', yesterday: 'day', week: 'week', month: 'month', quarter: 'quarter' }

/** `Cost centre, then agent` */
export const groupedIn = ({ t }: Pick<Texts, 't'>, { by, then }: Pick<Asked, 'by' | 'then'>): string => (then === null ? t(`usage.by.${by}`) : t('usage.table.then', { by: t(`usage.by.${by}`), then: t(`usage.by.${then}`) }))

/** People who stand in more than one line: they are once in the total. `isAll`: with two lines, it is all of them. */
export function peopleInSeveral(by: By, { total, lines, more }: Pick<Report, 'total' | 'lines' | 'more'>): { count: number | null } | null {
  if (by === 'person' || more > 0 || total.people === null) return null
  const with_ = lines.filter(({ people }) => (people ?? 0) > 0)
  const twice = with_.reduce((sum, { people }) => sum + people!, 0) - total.people
  // of three lines, one person can be in all of them, and then nobody knows how many they are
  return twice <= 0 ? null : { count: with_.length === 2 ? twice : null }
}

export const columnName = ({ t }: Pick<Texts, 't'>, column: Column): string => t(`usage.column.${column}` as TextKey)
