/** DFT-6: the sentences of the list "Code and documents" that are put together from parts: when it was checked last, and what an answer left. */
import type { DecideTogetherResult, DifferenceLine, DifferenceOverview } from '@nexgile/platform-client'
import { activeLanguage, dateTimeFormat, formatList, formatLongDay } from '../../format'
import { serverNow } from '../../server-clock'
import type { Words } from './model'

type T = (key: string, values?: Record<string, unknown>) => string

/** The day on this person's calendar, `YYYY-MM-DD`. */
const dayOf = (at: number): string => {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** "today at 14:20", "yesterday at 09:05", "on 3 December at 14:20". */
export function momentWords(at: string, now: number = serverNow()): Words {
  const moment = Date.parse(at)
  const time = dateTimeFormat(activeLanguage(), { timeStyle: 'short' }).format(moment)
  const day = dayOf(moment)
  const [today, yesterday] = [new Date(now), new Date(now)]
  yesterday.setDate(yesterday.getDate() - 1)
  if (day === dayOf(today.getTime())) return { key: 'specs.differences.list.checked.today', values: { time } }
  if (day === dayOf(yesterday.getTime())) return { key: 'specs.differences.list.checked.yesterday', values: { time } }
  return { key: 'specs.differences.list.checked.day', values: { day: formatLongDay(at, dayOf(now)), time } }
}

/** Stands for the commit in the sentence, so that the page can make a link of it whatever its place there. */
const COMMIT = '\u2063'
const SHORT = 7

const CHECKED = { last: ['specs.differences.list.checked.last', 'specs.differences.list.checked.lastOn'], now: ['specs.differences.list.checked.now', 'specs.differences.list.checked.nowOn'] } as const

/** "Last checked today at 14:20 on a1b2c3d.": what stands before the commit, the commit, and what stands after it. */
export function checkedParts({ at, commit }: NonNullable<DifferenceOverview['checked']>, start: 'last' | 'now', t: T): { before: string; commit: string | null; after: string } {
  const { key, values } = momentWords(at)
  const when = t(key, values)
  const [alone, withCommit] = CHECKED[start]
  if (commit === null) return { before: t(alone, { when }), commit: null, after: '' }
  const [before = '', after = ''] = t(withCommit, { when, commit: COMMIT }).split(COMMIT)
  return { before, commit: commit.slice(0, SHORT), after }
}

/** Why some of those that were chosen are as they were: each reason once, with its number. */
export function leftWords(left: DecideTogetherResult['left'], t: T): string[] {
  const of = (...reasons: Array<DecideTogetherResult['left'][number]['reason']>) => left.filter((l) => reasons.includes(l.reason))
  const [decided, changed, gone] = [of('decided'), of('changed'), of('gone', 'not_found')]
  const names = [...new Set(decided.flatMap((l) => l.by ?? []))]
  return [
    decided.length > 0 && (names.length > 0 ? t('specs.differences.list.left.decidedBy', { count: decided.length, names: formatList(names) }) : t('specs.differences.list.left.decided', { count: decided.length })),
    changed.length > 0 && t('specs.differences.list.left.changed', { count: changed.length }),
    gone.length > 0 && t('specs.differences.list.left.gone', { count: gone.length }),
  ].filter((words) => words !== false)
}

const ENDED = { agree: 'specs.differences.list.ended.agree', not_merged: 'specs.differences.list.ended.not_merged', same: 'specs.differences.list.ended.same' } as const
const DECIDED = { code_wrong: 'specs.differences.list.decided.code_wrong', text_wrong: 'specs.differences.list.decided.text_wrong', not_a_difference: 'specs.differences.list.decided.not_a_difference' } as const

/** What became of one that does not wait any more: its answer and by whom, or why it ended. Null while it waits. */
export function becameOf(line: Pick<DifferenceLine, 'state' | 'decided' | 'ended' | 'beforeMerge'>): { words: Words; by: string | null; at: string | null } | null {
  if (line.state === 'gone') return { words: { key: ENDED[line.ended?.why ?? 'agree'] }, by: null, at: line.ended?.at ?? null }
  if (line.state === 'open' || line.state === 'asked') return line.beforeMerge ? { words: { key: 'specs.differences.turn.notMerged' }, by: null, at: null } : null
  return { words: { key: DECIDED[line.state] }, by: line.decided?.by.name ?? null, at: line.decided?.at ?? null }
}
