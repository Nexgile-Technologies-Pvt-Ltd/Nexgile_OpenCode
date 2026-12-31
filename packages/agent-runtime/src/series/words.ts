/** What the operators read when a series is over without a run that went well, on the page Problems: every try with its time and why it failed. No text of a case. */
import { momentOf, timeOf } from '../ledger/index.ts'
import type { SeriesToSee } from '../store/index.ts'
import type { SeriesWhy } from './next.ts'

/** The codes of the entries. */
export const TRIES_OVER = 'tries.over'
export const TRIES_ASK = 'tries.asks'

export interface SeriesName {
  title: string
  plannedAt: Date
  isSchedule: boolean
}

/** How one try ended, as the end of a sentence. */
export function wordsOfTry({ failedAs, system, step }: { failedAs: string | null; system: string | null; step: string | null }): string {
  const at = step === null ? '' : ` at the step "${step}"`
  switch (failedAs) {
    case 'away': return system === null ? `a system was away${at}` : `"${system}" was away`
    case 'time_up': return `the time was up${at}`
    case 'refused': return `a rule, a limit or a person refused it${at}`
    case 'unknown': return `nobody can say whether an action happened${at}`
    case 'canceled': return 'a person canceled it'
    default: return `it failed${at}`
  }
}

/** Why none comes any more. */
export const WHY_NO_TRY: Record<SeriesWhy, string> = {
  last: 'It was the last try.',
  too_late: 'The next try would come too late.',
  refused: 'What a rule, a limit or a person has refused is not tried again.',
  other_failure: 'This kind of failure is not tried again.',
  release_gone: 'Its release may not begin runs any more.',
  starter_gone: 'The key or the person that began the first run has no access any more.',
  input_gone: 'What the first run began with is not there any more, or the rules of the area do not let it in.',
  budget_over: 'A limit of the area is used up.',
  changed: 'It is not tried again by itself.',
  unknown: 'It is not tried again before somebody has looked in the system.',
  canceled: '', by_person: '', by_hand: '',
}
const many = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`

export function wordsOfEnd({ title, plannedAt, isSchedule }: SeriesName, { tries }: Pick<SeriesToSee, 'tries'>, why: SeriesWhy, outside: { done: number; unknown: number } | null, timeZone: string): string {
  const all = tries.map((one) => `${timeOf(one.startedAt ?? one.beganAt, timeZone)} ${wordsOfTry(one)}`).join('; ')
  const did = !outside ? '' : outside.unknown > 0 ? ` Nobody can say whether ${many(outside.unknown, 'action')} happened.` : ` ${many(outside.done, 'action')} of it ${outside.done === 1 ? 'was' : 'were'} done already.`
  return `"${title}"${isSchedule ? ` of ${momentOf(plannedAt, timeZone)}` : ''} did not go well: ${all}.${did} ${WHY_NO_TRY[why]}`.trimEnd()
}
