/** What a run says on its picture, in the words of the reader. The values of the case are in it only when the events have them. */
import { type ChosenRounds, isLoop, type PictureLane, type PictureStep, type RunOnPicture, type Standing } from '@nexgile/agent-picture'
import type { StepState } from '@nexgile/agent-picture/page'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { keyNamed, type TextKey, type Texts } from '../../i18n/index.ts'
import type { Words } from '../words.ts'
import { type RunTime, triesOf } from './run-times.ts'

type T = Texts['t']

export const kindWord = (t: T, { known, kind }: Pick<PictureStep, 'known' | 'kind'>): string => (known ? t(`picture.kind.${known}`) : t('picture.kind.unknown', { kind }))
export const stateWord = (t: T, state: StepState): string => t(state === 'waiting' ? 'picture.state.waiting' : state === 'not_reached' ? 'picture.state.notReached' : `runs.steps.state.${state}`)
export const laneWords = (t: T, { kind, title }: PictureLane, isOfRun: boolean): { title: string; when: null } => ({ title: kind === 'failure' ? t(isOfRun ? 'picture.lane.run' : 'picture.lane.step') : title || t('picture.lane.otherwise'), when: null })
/** The name of a step, also of one that has none. */
export const nameOf = (t: T, { title, id }: Pick<PictureStep, 'title' | 'id'>): string => title || id || t('picture.noTitle')

/** The reason in the language of the reader, also when only the code is known. */
export function whyWords(words: Words, { code, message }: { code: string; message: string }): string {
  const known = keyNamed(`runs.problem.${code}`) ?? keyNamed(`problems.together.why.${code}`)
  return known ? words.t(known) : message || words.t('picture.failed.code', { code })
}

/** `reason: one box too many · amount: 500.01` */
export const inShort = (words: Words, value: Json, most = 2): string => words.leaves(value, most).leaves.map(({ name, value: said }) => (name === '' ? said : `${name}: ${said}`)).join(' · ')

/** `500 rounds, 3 failed` */
const countWords = (t: T, what: TextKey, count: number, failed = 0): string => [t(what, { count }), ...(failed > 0 ? [t('picture.count.failed', { count: failed })] : [])].join(', ')

/** The line below the title of a step: why it failed, whom it waits for, how often it was tried, or what came out. */
export function lineOf(words: Words, on: RunOnPicture<RunTime>, step: PictureStep, standing: Standing<RunTime>): string {
  const { t } = words
  const { state, times, counts } = standing
  if (state === 'not_reached') return stateWord(t, state)
  if (times.length > 1) return countWords(t, 'picture.count.times', times.length, counts.failed)
  const one = times[0]
  // it stands in a loop that this run has taken over as a whole
  if (!one) return stateWord(t, state)
  if (one.hasGap) return t('picture.gap.short')
  const tries = triesOf(one)
  if (state === 'failed') {
    const why = one.problem ? whyWords(words, one.problem) : stateWord(t, state)
    return tries > 1 ? t('picture.failed.times', { why, count: tries }) : why
  }
  if (state === 'waiting') return one.waitsFor === null ? stateWord(t, state) : t('picture.waits.for', { who: words.role(one.waitsFor) })
  if (tries > 1) return t('picture.tries', { count: tries })
  if (state !== 'done' && !(state === 'taken' && step.known === 'choose')) return stateWord(t, state)
  if (isLoop(step)) return roundWords(words, on, step, new Map(on.loopsOf(step).map(({ key }, depth) => [key, one.rounds[depth]!])))
  const taken = step.known === 'choose' ? step.lanes.find((lane) => lane.steps.some((inside) => on.standing(inside).times.some(({ rounds }) => rounds.join('/') === one.rounds.join('/')))) : undefined
  if (taken) return laneWords(t, taken, false).title
  return (one.outputValues === 'shown' && inShort(words, one.output)) || stateWord(t, state)
}

/** `500 rounds, 3 failed`, of a loop in the rounds of the loops around it that are chosen. */
export function roundWords({ t }: Words, on: RunOnPicture<RunTime>, loop: PictureStep, chosen: ChosenRounds): string {
  const rounds = on.rounds(loop, chosen)
  return countWords(t, 'picture.count.rounds', rounds.length, rounds.filter(({ state }) => state === 'failed').length)
}
