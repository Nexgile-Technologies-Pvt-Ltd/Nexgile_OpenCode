/** What a report of the use says, in words: the cells, what each line is about, and what is missing. */
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_USUAL_USE_COLUMNS, type StudioUseBy, type StudioUseColumn, type StudioUseKey, type StudioUseSums } from '@nexgile/platform-client'
import { activeLanguage, formatNumber, numberFormat } from '../../../format'
import type { ColumnWords } from '../../report/ColumnsButton'
import type { Named, TableKind } from '../../report/ReportTable'
import { changeOf, timeWords } from '../../report/words'
import { dollars } from '../../runtimes/runtime-words'
import { COLUMN_GROUPS } from './asked'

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
  return { said: changeOf(t, Number(now), Number(then)), value }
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
    default: return is(...timeWords(t, about))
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
/** Under which heading somebody chooses the columns. */
const GROUP = { use: 'studio.use.columns.use', cost: 'studio.use.columns.cost', speed: 'studio.use.columns.speed', end: 'studio.use.columns.end' } as const satisfies Record<keyof typeof COLUMN_GROUPS, string>
const COLUMN_WORDS = {
  runs: ['studio.use.column.runs', 'studio.use.column.runs.more'], all_runs: ['studio.use.column.all_runs', 'studio.use.column.all_runs.more'], talks: ['studio.use.column.talks', 'studio.use.column.talks.more'],
  people: ['studio.use.column.people', 'studio.use.column.people.more'], tokens: ['studio.use.column.tokens', 'studio.use.column.tokens.more'], tokens_in: ['studio.use.column.tokens_in', 'studio.use.column.tokens_in.more'],
  tokens_cached: ['studio.use.column.tokens_cached', 'studio.use.column.tokens_cached.more'], tokens_out: ['studio.use.column.tokens_out', 'studio.use.column.tokens_out.more'],
  tokens_thinking: ['studio.use.column.tokens_thinking', 'studio.use.column.tokens_thinking.more'], cost: ['studio.use.column.cost', 'studio.use.column.cost.more'],
  cost_per_run: ['studio.use.column.cost_per_run', 'studio.use.column.cost_per_run.more'], cost_share: ['studio.use.column.cost_share', 'studio.use.column.cost_share.more'],
  middle_time: ['studio.use.column.middle_time', 'studio.use.column.middle_time.more'], average_time: ['studio.use.column.average_time', 'studio.use.column.average_time.more'],
  p95_time: ['studio.use.column.p95_time', 'studio.use.column.p95_time.more'], first_word: ['studio.use.column.first_word', 'studio.use.column.first_word.more'], failed: ['studio.use.column.failed', 'studio.use.column.failed.more'],
  waited: ['studio.use.column.waited', 'studio.use.column.waited.more'], score: ['studio.use.column.score', 'studio.use.column.score.more'], time_saved: ['studio.use.column.time_saved', 'studio.use.column.time_saved.more'],
} as const satisfies Record<StudioUseColumn, readonly [string, string]>
export const COLUMN_NAMES: ColumnWords<StudioUseColumn> = {
  groups: (Object.keys(COLUMN_GROUPS) as Array<keyof typeof COLUMN_GROUPS>).map((group) => ({ title: GROUP[group], columns: COLUMN_GROUPS[group] })), words: COLUMN_WORDS, usual: STUDIO_USUAL_USE_COLUMNS,
}
export const USE_TABLE: TableKind<StudioUseBy, StudioUseColumn, StudioUseKey, StudioUseSums> = {
  byWords, columnWords: COLUMN_WORDS, nameOf, cellWords: (_, ...cell) => cellWords(...cell), changeWords, isUsed, addsUp: ['runs', 'all_runs', 'talks', 'people', 'tokens', 'cost', 'time_saved'],
}
