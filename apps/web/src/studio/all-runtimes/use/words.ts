/** What a report of the use says, in words: the cells, what each line is about, and what is missing. */
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioUseBy, StudioUseColumn, StudioUseKey, StudioUseReport, StudioUseSums } from '@nexgile/platform-client'
import { activeLanguage, dateTimeFormat, formatDay, formatMonth, formatNumber, numberFormat } from '../../../format'
import { dollars } from '../../runtimes/runtime-words'

export type Line = StudioUseReport['lines'][number]
export type Inner = Line['lines'][number]

const unit = (value: number, name: string, digits = 0): string => numberFormat(activeLanguage(), { style: 'unit', unit: name, unitDisplay: 'short', maximumFractionDigits: digits }).format(value)
/** `4.2 sec`, `48 sec`, `12 min 40 sec`, `3 hr 5 min`: the two parts that say something. */
export function lengthWords(ms: number): string {
  if (ms < 9_950) return unit(ms / 1_000, 'second', 1)
  const seconds = Math.round(ms / 1_000)
  if (seconds < 60) return unit(seconds, 'second')
  const two = (large: number, one: string, small: number, other: string): string => (small === 0 ? unit(large, one) : `${unit(large, one)} ${unit(small, other)}`)
  if (seconds < 3_600) return two(Math.floor(seconds / 60), 'minute', seconds % 60, 'second')
  const minutes = Math.round(seconds / 60)
  return two(Math.floor(minutes / 60), 'hour', minutes % 60, 'minute')
}
/** Working time has no days: `640 hr`, and `25 min` for less than an hour. */
const savedWords = (minutes: number): string => (minutes < 60 ? unit(minutes, 'minute') : unit(minutes / 60, 'hour', minutes < 6_000 ? 1 : 0))
/** `31.2M`: the last digits of a large number say nothing to a person. The file has them all. */
export const tokenWords = (tokens: number): string => (tokens < 100_000 ? formatNumber(tokens) : numberFormat(activeLanguage(), { notation: 'compact', maximumFractionDigits: 1 }).format(tokens))
/** More places for a share that would be nothing with one: three of ten thousand runs that failed are not none. */
export const shareWords = (part: number, all: number): string =>
  numberFormat(activeLanguage(), { style: 'percent', ...(part > 0 && part / all < 0.001 ? { maximumSignificantDigits: 1 } : { maximumFractionDigits: 1 }) }).format(part / all)

/** What stands in a cell. Null: nobody tells it, or there is nothing to count. */
export function cellWords(column: StudioUseColumn, sums: StudioUseSums, total: StudioUseSums): string | null {
  const { runs, allRuns, costUsd, worked, score } = sums
  const count = (value: number | null): string | null => (value === null ? null : formatNumber(value))
  const tokens = (value: number | null): string | null => (value === null ? null : tokenWords(value))
  const length = (ms: number | undefined): string | null => (ms === undefined ? null : lengthWords(ms))
  const share = (part: number | null): string | null => (part === null || !allRuns ? null : shareWords(part, allRuns))
  switch (column) {
    case 'runs': return count(runs)
    case 'all_runs': return count(allRuns)
    case 'talks': return count(sums.talks)
    case 'people': return count(sums.people)
    case 'tokens': return sums.tokensIn === null || sums.tokensOut === null ? null : tokenWords(sums.tokensIn + sums.tokensOut)
    case 'tokens_in': return tokens(sums.tokensIn)
    case 'tokens_cached': return tokens(sums.tokensCached)
    case 'tokens_out': return tokens(sums.tokensOut)
    case 'tokens_thinking': return tokens(sums.tokensThinking)
    case 'cost': return costUsd === null ? null : dollars(costUsd)
    case 'cost_per_run': return costUsd === null || !runs ? null : dollars(String(Number(costUsd) / runs))
    case 'cost_share': return costUsd === null || !(Number(total.costUsd) > 0) ? null : shareWords(Number(costUsd), Number(total.costUsd))
    case 'middle_time': return length(worked?.middle)
    case 'average_time': return length(worked?.mean)
    case 'p95_time': return length(worked?.p95)
    case 'first_word': return length(sums.firstWord?.middle)
    case 'failed': return share(sums.failed)
    case 'waited': return share(sums.waited)
    case 'score': return score && numberFormat(activeLanguage(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(score.mean)
    case 'time_saved': return sums.savedMinutes === null ? null : savedWords(Number(sums.savedMinutes))
  }
}

/** `+12%`, beside the days before, and what it was then. Null: nothing stands beside it, or nothing was there at either time. */
export function changeWords(t: TFunction, column: StudioUseColumn, { runs, costUsd, before }: StudioUseSums): { said: string; value: string } | null {
  if (!before || (column !== 'runs' && column !== 'cost')) return null
  const [now, then] = column === 'runs' ? [runs, before.runs] : [costUsd && Number(costUsd), before.costUsd && Number(before.costUsd)]
  if (now === null || then === null || (Number(now) === 0 && Number(then) === 0)) return null
  const value = column === 'runs' ? formatNumber(before.runs!) : dollars(before.costUsd!)
  if (Number(then) === 0) return { said: t('studio.use.new'), value }
  return { said: numberFormat(activeLanguage(), { style: 'percent', maximumFractionDigits: 0, signDisplay: 'exceptZero' }).format((Number(now) - Number(then)) / Number(then)).replace('-', '−'), value }
}

/** `1 – 30 Nov 2026`, and one day alone. */
export const daysWords = ({ from, to }: { from: string; to: string }): string => dateTimeFormat(activeLanguage(), { dateStyle: 'medium', timeZone: 'UTC' }).formatRange(Date.parse(from), Date.parse(to))
/** The number of a week as calendars have it (ISO 8601), from its Monday: the week with the first Thursday of a year is its first one, so some years have 53. */
export function weekOf(monday: string): number {
  const thursday = Date.parse(monday) + 3 * 86_400_000
  return Math.floor((thursday - Date.UTC(new Date(thursday).getUTCFullYear(), 0, 1)) / (7 * 86_400_000)) + 1
}

/** A line says what it is about, and what that belongs to: the package of an agent, or the address of a person. */
export interface Named {
  id: string
  name: string
  of: string
}
export function nameOf(t: TFunction, about: StudioUseKey): Named {
  const id = JSON.stringify(about)
  const is = (name: string, of = ''): Named => ({ id, name, of })
  const told = (name: string | null, none: string): string => (name === null ? t('studio.use.notTold') : name === '' ? none : written(name))
  switch (about.by) {
    case 'runtime': return is(written(about.name))
    case 'area': return is(t('studio.use.ofRuntime', { area: written(about.area), runtime: written(about.runtime.name) }))
    case 'unit': return is(about.unit ? written(about.unit.name) : t('studio.use.noUnit'))
    case 'package': return is(written(about.package))
    case 'agent': return is(told(about.agent, t('studio.use.noAgent')), written(about.package))
    case 'workflow': return is(told(about.workflow, ''), written(about.package))
    case 'release': return is(told(about.version, ''), written(about.package))
    case 'model': return is(told(about.model, t('studio.use.noModel')))
    case 'person': {
      const { kind, name, email } = about
      if (kind === 'person') return is(written(name ?? email ?? t('studio.use.payer.person')), name && email ? written(email) : '')
      return is(kind === 'key' && name ? t('studio.use.payer.program', { name: written(name) }) : t(PAYERS[kind]))
    }
    case 'cost_centre': return is(told(about.costCentre, t('studio.use.noCentre')))
    case 'day': return is(dateTimeFormat(activeLanguage(), { weekday: 'short', dateStyle: undefined, day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(Date.parse(about.at)))
    case 'week': return is(t('studio.use.week', { number: formatNumber(weekOf(about.at)) }), t('studio.use.week.from', { day: formatDay(about.at) }))
    case 'month': return is(formatMonth(about.at))
  }
}
const PAYERS = {
  person: 'studio.use.payer.person', key: 'studio.use.payer.key', gone: 'studio.use.payer.gone', people: 'studio.use.payer.people', nobody: 'studio.use.payer.nobody', not_told: 'studio.use.payer.not_told',
} as const

/** What has no use at all in these days, such as a Runtime of which only a hole is known. */
export const isUsed = ({ allRuns, runs, calls, costUsd }: StudioUseSums): boolean => [allRuns, runs, calls, costUsd].some((one) => Number(one ?? 0) > 0)

const BY = {
  runtime: 'studio.use.by.runtime', area: 'studio.use.by.area', unit: 'studio.use.by.unit', package: 'studio.use.by.package', agent: 'studio.use.by.agent', workflow: 'studio.use.by.workflow', release: 'studio.use.by.release',
  model: 'studio.use.by.model', person: 'studio.use.by.person', cost_centre: 'studio.use.by.cost_centre', day: 'studio.use.by.day', week: 'studio.use.by.week', month: 'studio.use.by.month',
} as const satisfies Record<StudioUseBy, string>
export const byWords = (t: TFunction, by: StudioUseBy): string => t(BY[by])
/** `Cost centre, then Agent` */
export const groupedWords = (t: TFunction, { by, then }: Pick<StudioUseReport, 'by' | 'then'>): string => (then === null ? byWords(t, by) : t('studio.use.grouped', { by: byWords(t, by), then: byWords(t, then) }))

const folded = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
/** What somebody looks for can be the line, or something in it. */
export function linesWith(t: TFunction, lines: readonly Line[], search: string): readonly Line[] {
  const wanted = folded(search.trim())
  if (wanted === '') return lines
  const has = ({ key }: { key: StudioUseKey }): boolean => {
    const { name, of } = nameOf(t, key)
    return folded(`${name} ${of}`).includes(wanted)
  }
  return lines.flatMap((line) => {
    if (has(line)) return [line]
    const within = line.lines.filter(has)
    return within.length > 0 ? [{ ...line, lines: within, moreLines: 0 }] : []
  })
}
