/** How the page says when a schedule starts, and what became of its times (docs/agents/schedules.md). */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import type { Tone } from '../runs/sentence.ts'
import { refusalText } from '../starts/refusal.ts'
import { visible } from '../ui/outside.ts'
import type { Schedule } from './form.ts'

export type Start = Answer<'schedules.history'>['starts'][number]
/** One call that went out, with what came back. */
export type CallHeard = Start['calls'][number]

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

/** When the operators hear of a call: `after 3 calls in a row that went wrong, when one took longer than 10 seconds`. */
export function tellWords({ t }: Pick<Texts, 't'>, { failed, slowerThan }: NonNullable<Schedule['call']>['tell']): string {
  const said = [...(failed > 0 ? [t('schedules.call.facts.failed', { count: failed })] : []), ...(slowerThan !== null ? [t('schedules.call.facts.slower', { count: slowerThan })] : [])]
  return said.length === 0 ? t('schedules.call.facts.nobody') : said.join(', ')
}

const PROBLEMS: Readonly<Record<string, TextKey>> = {
  timeout: 'schedules.calls.problem.timeout', not_trusted: 'schedules.calls.problem.notTrusted', no_secret: 'schedules.calls.problem.secret', bad_secret: 'schedules.calls.problem.secret', too_many_calls: 'schedules.calls.problem.tooMany', canceled: 'schedules.calls.problem.canceled',
}
/** What is wrong with an answer that its number does not say, or why there is none. Null: there is nothing to add. */
export function problemWords({ t }: Pick<Texts, 't'>, { status, problem }: Pick<CallHeard, 'status' | 'problem'>): string | null {
  if (problem === null) return null
  if (problem === 'redirected') return t('schedules.calls.problem.redirected')
  if (status !== null) return problem === 'unexpected_answer' ? t('schedules.calls.problem.unexpected') : problem === 'timeout' ? t('schedules.calls.problem.timeout') : null
  return t(Object.hasOwn(PROBLEMS, problem) ? PROBLEMS[problem]! : 'schedules.calls.problem.away')
}

/** What becomes of times that nobody started in time. */
export const catchUpWords = ({ t }: Pick<Texts, 't'>, catchUp: Schedule['catchUp']): string => (typeof catchUp === 'object' ? t('schedules.catchUp.all', { count: catchUp.all }) : t(`schedules.catchUp.${catchUp}` satisfies TextKey))

/** Why nothing would start: `customer is missing`, `nobody says which supplier it works with`. */
export const wrongWords = ({ t }: Pick<Texts, 't'>, { what, field }: NonNullable<Schedule['wrong']>): string =>
  field === null ? t('starts.wrong.all') : t(what === 'choice' ? 'chosen.later.wrong' : what === 'missing' ? 'starts.wrong.missing' : 'starts.wrong.other', { value: visible(field) })

/** What the Runtime says about a field, where the page has words of its own for it. The Runtime speaks English. */
const MESSAGES: ReadonlyArray<readonly [RegExp, TextKey]> = [
  [/^(is missing|The field ".*" is missing)/, 'starts.field.missing'],
  [/^No day has this time/, 'schedules.wrong.never'],
  [/^Every day with this time is left out/, 'schedules.wrong.allOut'],
  [/^is a file/, 'schedules.wrong.file'],
  [/^The key of the case is empty/, 'schedules.wrong.key'],
  [/^No active release of this area has/, 'schedules.wrong.gone'],
  [/^This workflow begins only when another system/, 'schedules.form.whyNot.only_by_events'],
  [/^This workflow does something in the name of a person/, 'schedules.form.whyNot.needs_person'],
  [/^This workflow has to begin with a file/, 'schedules.form.whyNot.needs_file'],
  [/^the area has no connection /, 'schedules.call.trouble.gone'],
  [/^leads out of the address/, 'schedules.call.path.out'],
  [/^holds a sign that cannot stand in an address/, 'schedules.call.path.sign'],
  [/^is part of the sign-in/, 'schedules.call.headers.signIn'],
  [/^has a sign in it that cannot be sent in a header/, 'schedules.call.headers.sign'],
  [/^has the header that carries the key/, 'schedules.call.headers.key'],
  [/looks like a key or a password/, 'schedules.call.secret'],
]
export const messageKey = (message: string): TextKey | null => MESSAGES.find(([words]) => words.test(message))?.[1] ?? null
