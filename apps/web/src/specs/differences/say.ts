/** DFT-3: the sentences above the sides of a difference: whom it waits for, and since when its sides say different things. */
import type { Difference } from '@nexgile/platform-client'
import { activeLanguage, dateTimeFormat, formatDate, formatDateTime, formatList, startSentence } from '../../format'
import { serverNow } from '../../server-clock'
import { differingSides, sideName } from './model'

type T = (key: string, values?: Record<string, unknown>) => string

/** "Waits for you", "Waits for Olivia Owner", "Decided". */
export function standingWords(d: Pick<Difference, 'state' | 'waits' | 'waitsForMe' | 'beforeMerge' | 'asked' | 'responsible'>, t: T): string {
  if (d.state === 'gone') return t('specs.differences.turn.ended')
  if (d.state !== 'open' && d.state !== 'asked') return t('specs.differences.turn.decided')
  if (d.beforeMerge) return t('specs.differences.turn.notMerged')
  if (d.waitsForMe) return t('specs.differences.turn.you')
  const person = d.state === 'asked' ? d.asked?.person : d.responsible
  if (d.waits && person?.name) return t('specs.differences.turn.person', { name: person.name })
  return t(d.waits ? 'specs.differences.turn.nobody' : 'specs.differences.turn.nothing')
}

/** "at 16:40" on the day itself, else with the date. */
function when(at: string, t: T): string {
  const isToday = formatDate(at) === formatDate(serverNow())
  return isToday ? t('specs.differences.since.today', { time: dateTimeFormat(activeLanguage(), { timeStyle: 'short' }).format(new Date(at)) }) : t('specs.differences.since.day', { when: formatDateTime(at) })
}

/** "The code and the requirement say different things since pull request 214 was merged at 16:40." */
export function sinceWords(d: Pick<Difference, 'places' | 'pullRequest' | 'beforeMerge' | 'since' | 'state'>, t: T): string {
  const sides = [...new Set(differingSides(d).map((p) => sideName(d, p)).map(({ key, values }) => t(key, values)))]
  // one side is left of it, or none that the reader may see
  if (sides.length < 2) return t('specs.differences.since.oneSide', { when: when(d.since, t) })
  const names = startSentence(formatList(sides))
  const pr = d.pullRequest
  const isOver = d.state === 'gone'
  if (d.beforeMerge) return t('specs.differences.since.notMerged', { sides: names, number: pr?.number ?? '' })
  if (pr?.mergedAt) return t(isOver ? 'specs.differences.since.wasMerged' : 'specs.differences.since.merged', { sides: names, number: pr.number, when: when(pr.mergedAt, t) })
  return t(isOver ? 'specs.differences.since.wasFound' : 'specs.differences.since.found', { sides: names, when: when(d.since, t) })
}
