/** What the page "Checks by a model" says, without React (GRD-4). */
import type { TFunction } from 'i18next'
import type { Follow } from '@nexgile/agent-spec/content-rules'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioRuleMeasure, StudioRuleMeasuresArea, StudioTriedJudged } from '@nexgile/platform-client'
import { formatDollars, formatList, formatNumber } from '../../format'
import { codeOf, reasonOf } from '../../shell/errors'
import type { StudioProblem } from '../studio-errors'
import type { WhereAsked } from './judged'
import { questionName } from './severity-words'
import { type Tone, tryProblem } from './try-words'

export const followsWord = (t: TFunction, follow: Follow): string => t(`studio.contentRules.judged.follow.${follow}`)
export const whereWord = (t: TFunction, where: WhereAsked): string => t(`studio.contentRules.judged.where.${where}`)
/** The key of a rule in a measure: `promises-return`, or `own/<name>`. */
export const ruleName = (rule: string): string => (rule.startsWith('own/') ? written(rule.slice('own/'.length)) : questionName(rule))

const seconds = (ms: number): string => formatNumber(Math.max(0.1, Math.round(ms / 100) / 10))
/** "48 right, 1 missed, 1 wrong alarm". Only what there is. */
export function measureWords(t: TFunction, { missed, wrongAlarms, notJudged, p95Ms, costUsd }: StudioRuleMeasure): string {
  return [
    ...(missed > 0 ? [t('studio.contentRules.judged.often.missed', { count: missed, number: formatNumber(missed) })] : []),
    ...(wrongAlarms > 0 ? [t('studio.contentRules.judged.often.wrong', { count: wrongAlarms, number: formatNumber(wrongAlarms) })] : []),
    ...(notJudged > 0 ? [t('studio.contentRules.judged.often.notJudged', { count: notJudged, number: formatNumber(notJudged) })] : []),
    ...(p95Ms > 0 ? [t('studio.contentRules.judged.often.time', { number: seconds(p95Ms) })] : []),
    ...(costUsd !== null && Number(costUsd) > 0 ? [formatDollars(Number(costUsd))] : []),
  ].join(' · ')
}
export const VERDICT_TONES: Readonly<Record<StudioRuleMeasure['verdict'], Tone>> = { good: 'good', weak: 'stop', few: 'quiet' }

/** What 1,000 texts cost there, or why nobody can say it. Null: no rule asks a model. */
export function costWords(t: TFunction, { state, costOf1000 }: Pick<StudioRuleMeasuresArea, 'state' | 'costOf1000'>, asks: boolean): string | null {
  if (!asks) return null
  if (costOf1000 !== null) return t('studio.contentRules.judged.cost.is', { cost: formatDollars(Number(costOf1000)) })
  return t(`studio.contentRules.judged.cost.${state}`)
}

/** The sentence in three parts, with the words that weigh in the middle. A model can name words that do not stand there: then the sentence is whole. */
export function wordsIn(sentence: string, words: string | null): [before: string, words: string, after: string] {
  const at = words === null || words === '' ? -1 : sentence.indexOf(words)
  return at === -1 ? [sentence, '', ''] : [sentence.slice(0, at), words!, sentence.slice(at + words!.length)]
}
/** "One call for all rules · 1.1 s · $0.0011". */
export const effortWords = (t: TFunction, { calls, tookMs, costUsd }: Pick<StudioTriedJudged, 'calls' | 'tookMs' | 'costUsd'>): string =>
  [t('studio.contentRules.judged.tried.calls', { count: calls, number: formatNumber(calls) }), t('studio.contentRules.judged.tried.seconds', { number: seconds(tookMs) }), ...(Number(costUsd) > 0 ? [formatDollars(Number(costUsd))] : [])].join(' · ')
/** Why the model did not judge all of the text, and what follows from that. */
export const withoutWords = (t: TFunction, { why, then }: NonNullable<StudioTriedJudged['without']>): string =>
  `${t(`studio.contentRules.judged.without.${why}`, { defaultValue: t('studio.contentRules.judged.without.away') })} ${t(`studio.contentRules.judged.without.then.${then}`)}`

/** What somebody hears after a try. */
export const triedWords = (t: TFunction, { rules }: Pick<StudioTriedJudged, 'rules'>): string =>
  rules.length === 0 ? t('studio.contentRules.judged.tried.none') : t('studio.contentRules.judged.tried.done', { count: rules.length, number: formatNumber(rules.length), names: formatList(rules.map(({ name }) => written(name))) })

const REFUSED: Readonly<Record<string, string>> = { changed: 'studio.contentRules.judged.often.refused.changed', no_texts: 'studio.contentRules.judged.often.refused.noTexts' }
export function measureProblem(t: TFunction, error: unknown): StudioProblem | { text: string } {
  const reason = reasonOf(error) ?? ''
  if (codeOf(error) !== null && REFUSED[reason]) return { text: t(REFUSED[reason]) }
  return tryProblem(t, error)
}
