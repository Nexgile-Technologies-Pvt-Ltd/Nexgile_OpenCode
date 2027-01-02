/**
 * The words and rules of a theme that is live, and of one that came back (FDB-3), with no React, so the tests read them directly.
 *
 * Days are UTC, as the server counts them and as the message to the people who wrote says them: the page and the email name the
 * same day everywhere. The day that a person names is theirs, and it is the one that both say (`markDays`, `markLive` in feedback/live.ts).
 */
import { THEME_LIVE_LIMITS, type ThemeDetail, type ThemeLiveNow, type ThemeTell, type ThemeTold } from '@nexgile/platform-client'
import { hasWebAddress } from '@nexgile/spec-model/feedback-live'
import { dayHere, formatLongDay, formatNumber } from '../../../format'
import { codeOf, reasonOf } from '../../../shell/errors'
import { feedbackProblem, type FeedbackProblem } from '../model'
import type { Words } from './model'

type T = (key: string, values?: Record<string, unknown>) => string

/** "12 January", with its year when it is another one. */
export const dayOf = (at: string, now: number): string => formatLongDay(at.slice(0, 10), new Date(now).toISOString().slice(0, 10))

/** The days that a person can name as the one since which it is live: a year back, up to today where they are, which can be another day than in UTC. */
export const markDays = (now: number): { first: string; today: string } => ({ first: dayHere(now - 365 * 86_400_000), today: dayHere(now) })

/** "Live since 12 January, with 4.12". */
export function liveWords(live: Pick<ThemeLiveNow, 'since' | 'version'>, now: number): Words {
  const day = dayOf(live.since, now)
  return live.version === null ? { key: 'specs.feedback.desk.live.since', values: { day } } : { key: 'specs.feedback.desk.live.sinceWith', values: { day, version: live.version } }
}

/** What says so: the release, or the person who marked it. */
export function sourceWords(live: Pick<ThemeLiveNow, 'source' | 'by'>): Words {
  if (live.source !== 'person') return { key: 'specs.feedback.desk.live.byRelease' }
  return live.by?.name ? { key: 'specs.feedback.desk.live.byPerson', values: { name: live.by.name } } : { key: 'specs.feedback.desk.live.bySomebody' }
}

/** "4 by email, 2 in Nexgile"; one way alone is one part. */
export function waysWords({ emails, members }: Pick<ThemeTell, 'emails' | 'members'>, t: T): string {
  return [emails > 0 && t('specs.feedback.desk.live.byEmail', { n: formatNumber(emails) }), members > 0 && t('specs.feedback.desk.live.inApp', { n: formatNumber(members) })].filter(Boolean).join(', ')
}

export const peopleOf = (some: Pick<ThemeTell, 'emails' | 'members'> | null): number => (some ? some.emails + some.members : 0)

/** Who sent the message, and when. */
export function toldWords(told: ThemeTold, when: string): Words {
  const people = peopleOf(told)
  const values = { count: people, n: formatNumber(people), when }
  if (told.byItself) return { key: 'specs.feedback.desk.live.toldByItself', values }
  return told.by?.name ? { key: 'specs.feedback.desk.live.toldBy', values: { ...values, name: told.by.name } } : { key: 'specs.feedback.desk.live.told', values }
}

export type DeliveryKind = 'waiting' | 'retrying' | 'failed' | 'again'
const DELIVERY_KEYS: Readonly<Record<DeliveryKind, string>> = {
  waiting: 'specs.feedback.desk.live.waiting',
  retrying: 'specs.feedback.desk.live.retrying',
  failed: 'specs.feedback.desk.live.failed',
  again: 'specs.feedback.desk.live.again',
}
/** Every one that failed can be sent again. */
const AGAIN_ALL = 'specs.feedback.desk.live.againAll'

/** What became of the emails that did not simply arrive, each in a sentence; none while there is nothing to say. */
export function deliveryWords(told: ThemeTold): Array<Words & { kind: DeliveryKind }> {
  const counts: Array<[DeliveryKind, number]> = [['waiting', told.waiting - told.retrying], ['retrying', told.retrying], ['failed', told.failed], ['again', told.again]]
  return counts.filter(([, count]) => count > 0).map(([kind, count]) => ({ kind, key: kind === 'again' && count === told.failed ? AGAIN_ALL : DELIVERY_KEYS[kind], values: { count, n: formatNumber(count) } }))
}

export interface Message {
  subject: string
  words: string
}

/** What is wrong with a message before it is sent: the server refuses the same. */
export function messageProblems(message: Message): Partial<Record<keyof Message, Words>> {
  const problems: Partial<Record<keyof Message, Words>> = {}
  const limits = { subject: THEME_LIVE_LIMITS.subjectChars, words: THEME_LIVE_LIMITS.wordsChars }
  for (const field of ['subject', 'words'] as const) {
    const text = message[field].trim()
    if (text === '') problems[field] = { key: 'specs.feedback.desk.live.errors.empty' }
    else if ([...text].length > limits[field]) problems[field] = { key: 'specs.feedback.desk.live.errors.long', values: { max: formatNumber(limits[field]) } }
    else if (hasWebAddress(text)) problems[field] = { key: 'specs.feedback.desk.live.errors.address' }
  }
  return problems
}

const REASON_KEYS: Readonly<Record<string, string>> = {
  not_live: 'specs.feedback.desk.live.errors.notLive',
  told_already: 'specs.feedback.desk.live.errors.toldAlready',
  nobody: 'specs.feedback.desk.live.errors.nobody',
  theme_archived: 'specs.feedback.desk.errors.archived',
}

/** The sentence of a refused press; `conflict`: the page shows something older than what is true now. */
export function liveProblem(error: unknown): FeedbackProblem {
  const problem = feedbackProblem(error)
  if (problem.silent) return problem
  const key = codeOf(error) === 'conflict' ? REASON_KEYS[reasonOf(error) ?? ''] : undefined
  if (key) return { key, conflict: true }
  if (codeOf(error) === 'feature_disabled') return { key: 'specs.feedback.desk.live.off' }
  if (codeOf(error) === 'limit_reached') return { key: 'specs.feedback.desk.live.errors.tooOften' }
  return problem
}

/** Whether something about the message changes without anybody doing anything: emails on their way, or one that goes out by itself. */
export const isUnderWay = (theme: Pick<ThemeDetail, 'live'>): boolean => (theme.live.told?.waiting ?? 0) > 0 || theme.live.tell?.goesOutAt != null
