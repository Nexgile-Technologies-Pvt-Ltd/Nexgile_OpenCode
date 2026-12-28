/** How the page says when a schedule starts, and what became of its times (docs/agents/schedules.md). */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import type { Tone } from '../runs/sentence.ts'
import { refusalText } from '../starts/refusal.ts'
import { visible } from '../ui/outside.ts'
import type { Schedule } from './form.ts'

export type Start = Answer<'schedules.history'>['starts'][number]

const tagOf = (language: Texts['language']): string => (language === 'en' ? 'en-GB' : 'de-DE')

export const nameOf = ({ title, workflowTitle, workflow }: Pick<Schedule, 'title' | 'workflowTitle' | 'workflow'>): string => visible(title ?? workflowTitle ?? workflow)

const dayAt = (at: number, timeZone: string): string => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(at)

/** `Today, 07:00`, `Tomorrow, 07:00`, `1 Jan, 06:00`, and of another year with the year. By the clock of `timeZone`. */
export function dayTime({ language }: Pick<Texts, 'language'>, at: string, now: number, timeZone: string): string {
  const moment = Date.parse(at)
  const ahead = Math.round((Date.parse(dayAt(moment, timeZone)) - Date.parse(dayAt(now, timeZone))) / 86_400_000)
  const clock = new Intl.DateTimeFormat(tagOf(language), { hour: '2-digit', minute: '2-digit', timeZone }).format(moment)
  if (Math.abs(ahead) > 1) return `${shortDay({ language }, at, now, timeZone)}, ${clock}`
  const word = new Intl.RelativeTimeFormat(tagOf(language), { numeric: 'auto' }).format(ahead, 'day')
  return `${word.charAt(0).toLocaleUpperCase(tagOf(language))}${word.slice(1)}, ${clock}`
}

/** `31 Dec`, and of another year than now `4 Jan 2027`. */
export function shortDay({ language }: Pick<Texts, 'language'>, at: string, now: number, timeZone: string): string {
  const isOther = dayAt(Date.parse(at), timeZone).slice(0, 4) !== dayAt(now, timeZone).slice(0, 4)
  return new Intl.DateTimeFormat(tagOf(language), { day: 'numeric', month: 'short', ...(isOther && { year: 'numeric' }), timeZone }).format(Date.parse(at))
}

/** `07:00`, or with the seconds `07:00:01`. */
export const clockAt = ({ language }: Pick<Texts, 'language'>, at: string, timeZone: string, hasSeconds = false): string =>
  new Intl.DateTimeFormat(tagOf(language), { hour: '2-digit', minute: '2-digit', ...(hasSeconds && { second: '2-digit' }), timeZone }).format(Date.parse(at))

/** `41 sec`, `3 min`, `2 hr`: how long a run took. */
export function took({ language }: Pick<Texts, 'language'>, from: string, to: string): string {
  const seconds = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000))
  const [unit, count] = seconds < 90 ? (['second', seconds] as const) : seconds < 90 * 60 ? (['minute', seconds / 60] as const) : seconds < 36 * 3600 ? (['hour', seconds / 3600] as const) : (['day', seconds / 86_400] as const)
  return new Intl.NumberFormat(tagOf(language), { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: 0 }).format(count)
}

const TONES: Readonly<Record<NonNullable<Start['run']>['state'], Tone>> = { queued: 'plain', running: 'waiting', waiting: 'waiting', paused: 'waiting', done: 'good', failed: 'bad', canceled: 'plain', overdue: 'bad' }
export const toneOf = ({ outcome, run }: Pick<Start, 'outcome' | 'run'>): Tone => (outcome === 'refused' || outcome === 'missed' ? 'bad' : run ? TONES[run.state] : 'plain')

/** What became of this time, in a few words: `Done, 41 runs`, `Left out: the last one still ran`. */
export function endedWords({ t }: Pick<Texts, 't'>, { outcome, why, times, run }: Pick<Start, 'outcome' | 'why' | 'times' | 'run'>): string {
  switch (outcome) {
    case 'left_out':
      return t(why === 'waits' ? 'schedules.ended.left_out.waits' : 'schedules.ended.left_out')
    case 'missed':
      return times > 1 ? t('schedules.ended.missed', { count: times }) : t('schedules.ended.missed.one')
    case 'refused':
      return t('schedules.ended.refused')
    default: {
      if (!run) return t(outcome === 'joined' ? 'schedules.ended.joined' : 'schedules.ended.gone')
      const state = t(`runs.state.${run.state}` satisfies TextKey)
      return run.made > 0 ? t('schedules.ended.made', { state, count: run.made }) : state
    }
  }
}

/** More about why nothing was started. Null: the few words say it all. */
export function whyWords({ t }: Pick<Texts, 't'>, { outcome, why, times }: Pick<Start, 'outcome' | 'why' | 'times'>): string | null {
  if (outcome === 'joined') return t('schedules.why.joined')
  if (outcome === 'missed') return t(why === 'too_many' ? 'schedules.why.too_many' : times > 1 ? 'schedules.why.late' : 'schedules.why.late.one')
  if (outcome !== 'refused') return null
  return t(refusalText({ code: 'conflict', reason: why }, false) ?? 'schedules.why.refused')
}

/** On which days it does not start: "not on public holidays of Germany, Berlin". */
export function leaveOutWords({ t, language }: Pick<Texts, 't' | 'language'>, leaveOut: Schedule['leaveOut']): string[] {
  if (!leaveOut) return []
  const { holidays, place, days = [] } = leaveOut
  return [...(holidays === undefined ? [] : [t('schedules.not.holidays', { place: place?.[language] ?? holidays })]), ...(days.length > 0 ? [t('schedules.not.days', { count: days.length })] : [])]
}

/** What becomes of times that nobody started in time. */
export const catchUpWords = ({ t }: Pick<Texts, 't'>, catchUp: Schedule['catchUp']): string => (typeof catchUp === 'object' ? t('schedules.catchUp.all', { count: catchUp.all }) : t(`schedules.catchUp.${catchUp}` satisfies TextKey))

/** What the Runtime says about a field, where the page has words of its own for it. The Runtime speaks English. */
const MESSAGES: ReadonlyArray<readonly [RegExp, TextKey]> = [
  [/^is missing/, 'starts.field.missing'],
  [/^No day has this time/, 'schedules.wrong.never'],
  [/^Every day with this time is left out/, 'schedules.wrong.allOut'],
  [/^is a file/, 'schedules.wrong.file'],
  [/^The key of the case is empty/, 'schedules.wrong.key'],
  [/^No active release of this area has/, 'schedules.wrong.gone'],
]
export const messageKey = (message: string): TextKey | null => MESSAGES.find(([words]) => words.test(message))?.[1] ?? null
