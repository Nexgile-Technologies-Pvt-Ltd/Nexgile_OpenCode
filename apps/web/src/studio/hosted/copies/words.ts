/** The words for the copies of a hosted Runtime (RDY-7): how they are, how far a restore and an update are, what did not work, and when the hours for updates come next. Without React. */
import type { TFunction } from 'i18next'
import type { StudioHostedCopies, StudioHostedRestore, StudioHostedRestoreProblem, StudioHostedRestoreState, StudioHostedUpdate, StudioHostedUpdateState } from '@nexgile/platform-client'
import { activeLanguage, browserTimeZone, dateTimeFormat, formatDate, formatDateTime, formatNumber, zoneName } from '../../../format'
import { codeOf, reasonOf } from '../../../shell/errors'
import { studioProblem, type StudioProblem } from '../../studio-errors'
import { hostedProblem } from '../real/words'
import { GOOD, STILL, WAITS } from '../trial-words'
import { minutesOf } from '../watch/words'

export const BAD = 'border-destructive/40 bg-destructive-tint text-destructive'
const DAY_MS = 86_400_000

const REASONS: Readonly<Record<string, string>> = {
  nobody_else: 'studio.hosted.copies.refused.nobodyElse', is_asked: 'studio.hosted.copies.refused.isAsked', no_copies: 'studio.hosted.copies.refused.noCopies', not_ready: 'studio.hosted.copies.refused.notReady',
  same_person: 'studio.hosted.copies.refused.samePerson', answered: 'studio.hosted.copies.refused.answered', over: 'studio.hosted.copies.refused.over', not_there: 'studio.hosted.copies.refused.notThere',
  not_announced: 'studio.hosted.copies.refused.notAnnounced', is_made: 'studio.hosted.copies.refused.isMade',
}
export function copiesProblem(error: unknown): StudioProblem {
  if (codeOf(error) === 'conflict') {
    const key = REASONS[reasonOf(error) ?? '']
    return key ? { key } : hostedProblem(error)
  }
  return codeOf(error) === 'not_found' ? { key: 'studio.hosted.copies.refused.over' } : studioProblem(error)
}

// ── a restore ────────────────────────────────────────────────────────────────

export const RESTORE_STATES: Readonly<Record<StudioHostedRestoreState, { word: string; look: string }>> = {
  asked: { word: 'studio.hosted.copies.state.asked', look: WAITS }, making: { word: 'studio.hosted.copies.state.making', look: WAITS }, ready: { word: 'studio.hosted.copies.state.ready', look: GOOD },
  using: { word: 'studio.hosted.copies.state.using', look: WAITS }, done: { word: 'studio.hosted.copies.state.done', look: GOOD }, failed: { word: 'studio.hosted.copies.state.failed', look: BAD },
  thrown: { word: 'studio.hosted.copies.state.thrown', look: STILL }, refused: { word: 'studio.hosted.copies.state.refused', look: STILL }, withdrawn: { word: 'studio.hosted.copies.state.withdrawn', look: STILL },
  expired: { word: 'studio.hosted.copies.state.expired', look: STILL },
}
export const RESTORE_PROBLEMS: Readonly<Record<StudioHostedRestoreProblem, string>> = {
  copy: 'studio.hosted.copies.problem.copy', counts: 'studio.hosted.copies.problem.counts', tables: 'studio.hosted.copies.problem.tables', record: 'studio.hosted.copies.problem.record', start: 'studio.hosted.copies.problem.start',
  run: 'studio.hosted.copies.problem.run', broken: 'studio.hosted.copies.problem.broken', no_room: 'studio.hosted.copies.problem.noRoom',
}
/** The day of a restore that the program tried, and what came out of it. */
export const triedOf = ({ state }: Pick<StudioHostedRestore, 'state'>): { word: string; look: string } =>
  state === 'done' ? { word: 'studio.hosted.copies.tried.same', look: GOOD } : { word: 'studio.hosted.copies.tried.failed', look: BAD }

/** Back to every moment of how long: "the last 7 days", or since when, as long as there is less. */
export function reachOf(t: TFunction, { moments }: Pick<StudioHostedCopies, 'moments'>, days: number): string {
  const [newest] = moments
  const oldest = moments.at(-1)
  if (!newest || !oldest) return t('studio.hosted.copies.moments.none')
  // an hour less counts as whole: what is too old goes every few hours
  return Date.parse(newest.to) - Date.parse(oldest.from) >= days * DAY_MS - 3_600_000 ? t('studio.hosted.copies.moments.days', { count: days }) : t('studio.hosted.copies.moments.since', { time: formatDateTime(oldest.from) })
}
/** Whether it goes back to this moment. What was typed is a minute: its end may lie a little beyond what is copied. */
export const isCopied = (moments: StudioHostedCopies['moments'], at: number): boolean => moments.some(({ from, to }) => at >= Date.parse(from) && at <= Date.parse(to))

/** So much of it is done, from 0 to 100. Null: nobody can say it. */
export function farOf({ progress }: Pick<StudioHostedRestore, 'progress'>): number | null {
  if (!progress || progress.all <= 0) return null
  return Math.min(100, Math.floor((progress.done * 100) / progress.all))
}

/** What a copy had in it: "1,200 runs, 2 of them open, 14 files". */
export function foundWords(t: TFunction, { found }: Pick<StudioHostedRestore, 'found'>): string {
  if (!found) return ''
  const say = (n: number | null, key: string): string[] => (n === null ? [] : [t(key, { count: n, formatted: formatNumber(n) })])
  return [
    ...say(found.rows, 'studio.hosted.copies.found.rows'), ...say(found.runs, 'studio.hosted.copies.found.runs'), ...say(found.openRuns, 'studio.hosted.copies.found.open'), ...say(found.files, 'studio.hosted.copies.found.files'),
    ...say(found.minutes, 'studio.hosted.copies.found.minutes'),
  ].join(' · ')
}

// ── an update ────────────────────────────────────────────────────────────────

export const UPDATE_STATES: Readonly<Record<StudioHostedUpdateState, { word: string; look: string }>> = {
  announced: { word: 'studio.hosted.updates.state.announced', look: WAITS }, checking: { word: 'studio.hosted.updates.state.checking', look: WAITS }, changing: { word: 'studio.hosted.updates.state.changing', look: WAITS },
  done: { word: 'studio.hosted.updates.state.done', look: GOOD }, failed: { word: 'studio.hosted.updates.state.failed', look: BAD }, back: { word: 'studio.hosted.updates.state.back', look: BAD },
  withdrawn: { word: 'studio.hosted.updates.state.withdrawn', look: STILL },
}

/** "Sunday, 17 January, 02:00" as the clocks of the customer's hours say it, and which clocks that are, when the person has others. */
export function windowWords(t: TFunction, at: string, timeZone: string): string {
  const time = dateTimeFormat(activeLanguage(), { weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone }).format(new Date(at))
  return browserTimeZone() === timeZone ? time : t('studio.hosted.updates.inZone', { time, zone: zoneName(timeZone) })
}
/** The names of the days, Sunday first, as the service counts them. */
export const dayNames = (): string[] => Array.from({ length: 7 }, (_, day) => dateTimeFormat(activeLanguage(), { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 4 + day))))
export const hourName = (hour: number): string => dateTimeFormat(activeLanguage(), { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 4, hour)))

/** What became of one, in a few words behind its version. */
export function updateWords(t: TFunction, { state, work }: Pick<StudioHostedUpdate, 'state' | 'work'>): string {
  if (state !== 'done') return t(UPDATE_STATES[state].word)
  if (!work) return t('studio.hosted.updates.done')
  return work.lost === 0 ? t('studio.hosted.updates.nothingLost') : t('studio.hosted.updates.lost', { count: work.lost, formatted: formatNumber(work.lost) })
}
/** Longer than whoever comes can wait: "about 20 minutes". */
export const awayWords = (ms: number): string => minutesOf(Math.max(1, Math.ceil(ms / 60_000)))
export const secondsWords = (t: TFunction, ms: number): string => t('studio.hosted.updates.held', { count: Math.max(1, Math.round(ms / 1_000)) })

/** While something is under way the page looks more often. */
export function lookAgainAfter(copies: Pick<StudioHostedCopies, 'restore' | 'update' | 'export'> | null): number {
  if (!copies) return 5_000
  const { restore, update, export: file } = copies
  if (restore?.state === 'making' || restore?.state === 'using' || update?.state === 'checking' || update?.state === 'changing' || file?.state === 'making') return 2_000
  return restore?.state === 'asked' || restore?.state === 'ready' ? 5_000 : 15_000
}
export const dayOf = (at: string): string => formatDate(at)
