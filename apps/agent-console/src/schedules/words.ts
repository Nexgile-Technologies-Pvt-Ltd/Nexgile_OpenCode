/** How the page says when a schedule starts, and what became of its times (docs/agents/schedules.md). */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import type { Tone } from '../runs/sentence.ts'
import { refusalText } from '../starts/refusal.ts'
import { visible } from '../ui/outside.ts'
import type { Schedule } from './form.ts'

export type Start = Answer<'schedules.history'>['starts'][number]

export const nameOf = ({ title, workflowTitle, workflow }: Pick<Schedule, 'title' | 'workflowTitle' | 'workflow'>): string => visible(title ?? workflowTitle ?? workflow)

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

/** What becomes of times that nobody started in time. */
export const catchUpWords = ({ t }: Pick<Texts, 't'>, catchUp: Schedule['catchUp']): string => (typeof catchUp === 'object' ? t('schedules.catchUp.all', { count: catchUp.all }) : t(`schedules.catchUp.${catchUp}` satisfies TextKey))

/** Why nothing would start: `customer is missing`. */
export const wrongWords = ({ t }: Pick<Texts, 't'>, { what, field }: NonNullable<Schedule['wrong']>): string =>
  field === null ? t('starts.wrong.all') : t(what === 'missing' ? 'starts.wrong.missing' : 'starts.wrong.other', { value: visible(field) })

/** What the Runtime says about a field, where the page has words of its own for it. The Runtime speaks English. */
const MESSAGES: ReadonlyArray<readonly [RegExp, TextKey]> = [
  [/^(is missing|The field ".*" is missing)/, 'starts.field.missing'],
  [/^No day has this time/, 'schedules.wrong.never'],
  [/^Every day with this time is left out/, 'schedules.wrong.allOut'],
  [/^is a file/, 'schedules.wrong.file'],
  [/^The key of the case is empty/, 'schedules.wrong.key'],
  [/^No active release of this area has/, 'schedules.wrong.gone'],
]
export const messageKey = (message: string): TextKey | null => MESSAGES.find(([words]) => words.test(message))?.[1] ?? null
