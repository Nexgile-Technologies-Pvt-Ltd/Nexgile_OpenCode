/** The words for a test report in the trend, without React (QUA-6). */
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioTrendReport } from '@nexgile/platform-client'
import { formatDateTime, formatList, formatNumber, formatPercent } from '../../format'
import { timeWords } from '../release/words'
import { dollars } from '../runtimes/runtime-words'
import { percentOf, percentOfScale, type Measure } from './values'

type Read = NonNullable<StudioTrendReport['read']>

export const nameWords = (one: { id: string; title: string | null }, t: TFunction): string => (one.title === null ? t('studio.releases.report.lockedCase', { number: one.id }) : written(one.title))

/** A value of the scale of the chart. */
export function sayValue(t: TFunction, measure: Measure, value: number): string {
  if (measure === 'cost') return dollars(value)
  return measure === 'time' ? timeWords(t, value * 1000) : formatPercent(value)
}

export const rightWords = (t: TFunction, { right, tests }: Read['numbers']): string =>
  t('studio.trend.right', { count: tests, right: formatNumber(right), tests: formatNumber(tests), percent: formatPercent(Math.floor((percentOf(right, tests) ?? 0) * 10) / 10) })
export const costWords = (t: TFunction, { costUsd }: Read['numbers']): string => (costUsd === null ? t('studio.trend.noPrice') : dollars(costUsd))
export const timeOf = (t: TFunction, { ms }: Read['numbers']): string => (ms === null ? '' : timeWords(t, ms))

/** "4.2 of 5, 9 of 12 good". */
export function judgeWords(t: TFunction, { average, most, judged, good }: Read['numbers']['judges'][number]): string {
  return average === null ? t('studio.trend.judge.none') : t('studio.trend.judge.said', { average: formatNumber(average), most: formatNumber(most), good: formatNumber(good), judged: formatNumber(judged) })
}

/** "2 tests began to fail: …". Empty: nothing did, or nobody can say. */
export function changedWords(t: TFunction, { read }: StudioTrendReport): string[] {
  const changes = read?.changes
  if (!changes) return []
  const list = (what: 'fell' | 'rose') => {
    const [all, names] = [changes[what] ?? 0, changes[`${what}Names`]]
    if (all === 0) return []
    const shown = names.slice(0, 3).map((one) => nameWords(one, t))
    return [t(`studio.trend.${what}.names`, { count: all, number: formatNumber(all), names: formatList(all > shown.length ? [...shown, t('studio.trend.others', { count: all - shown.length, number: formatNumber(all - shown.length) })] : shown) })]
  }
  return [
    ...list('fell'), ...list('rose'),
    ...(changes.fell === null ? [t('studio.trend.tooMany')] : []),
    ...(changes.testsChanged ? [t('studio.trend.otherTests', { version: changes.since })] : []),
  ]
}

/** The version, and when its tests ran. */
export const headWords = (t: TFunction, { version, read }: StudioTrendReport): string => (read ? t('studio.trend.point', { version, time: formatDateTime(read.testedAt) }) : t('studio.trend.pointUnread', { version }))

/** Everything about a point, the version first: beside the pointer, and for whoever hears it. */
export function pointWords(t: TFunction, point: StudioTrendReport, measure: Measure, shown: readonly string[], keyOf: (judge: Read['numbers']['judges'][number]) => string): string[] {
  const { read, release } = point
  const ofRelease = release ? [t(release.takenBack ? 'studio.trend.releaseBack' : 'studio.trend.release', { version: release.version })] : []
  if (!read) return [headWords(t, point), t('studio.trend.unread'), ...ofRelease]
  const { numbers } = read
  const judges = numbers.judges.filter((judge) => shown.includes(keyOf(judge)))
  const value = {
    right: [rightWords(t, numbers)],
    cost: [t('studio.trend.cost', { cost: costWords(t, numbers) })],
    time: numbers.ms === null ? [] : [t('studio.trend.time', { time: timeOf(t, numbers) })],
    judges: judges.map((judge) => t('studio.trend.judge.line', { judge: written(judge.title), said: judgeWords(t, judge), percent: formatPercent(Math.round(percentOfScale(judge) ?? 0)) })),
  }[measure]
  return [headWords(t, point), ...value, ...(read.result === 'passed_with_exception' ? [t('studio.trend.result.passed_with_exception')] : []), ...changedWords(t, point), ...ofRelease]
}
