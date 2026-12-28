/** The words of the page that asks whether scores are right (FLW-6): a score in the language of the person, and why something was refused, by its reason. */
import type { TFunction } from 'i18next'
import type { ScoreBand } from '@nexgile/agent-spec/scores'
import type { ClassifyStep } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../format'
import { codeOf, detailNumber, detailString, reasonOf } from '../../shell/errors'
import { judgesProblem, type JudgesProblem } from '../judges/words'
import { numberWords } from '../words'

/** The title of a class, or its name in the files when the step does not have it any more. */
export const classTitle = ({ classes }: Pick<ClassifyStep, 'classes'>, id: string): string => written(classes.find((one) => one.id === id)?.title ?? id)
export const scoreWords = (score: number): string => numberWords(score.toFixed(2))
/** "0.80 to 0.89", as a score is written: with two digits, and rounded down. */
export const bandWords = (t: TFunction, { from, to }: Pick<ScoreBand, 'from' | 'to'>): string => t('studio.classes.worth.band', { from: scoreWords(from), to: scoreWords(to === 1 ? 1 : to - 0.01) })

const REASONS: Readonly<Record<string, string>> = {
  newer_version: 'studio.classes.refused.newerVersion', measuring: 'studio.classes.refused.measuring', nothing_marked: 'studio.classes.refused.nothingMarked', not_ready: 'studio.classes.refused.notReady',
  model_unknown: 'studio.classes.refused.modelUnknown', newer_mark: 'studio.classes.refused.newerMark', runtime_too_old: 'studio.classes.refused.runtimeTooOld',
}
const LIMITS: Readonly<Record<string, string>> = {
  studio_class_cases: 'studio.classes.refused.tooMany', studio_class_case_bytes: 'studio.classes.refused.tooLarge', studio_order_bytes: 'studio.classes.refused.tooLarge',
}

/** What a connected Runtime can say no to has the same words as for a judge. */
export function classesProblem(t: TFunction | null, error: unknown): JudgesProblem {
  const code = codeOf(error)
  const reason = REASONS[reasonOf(error) ?? '']
  if (reason) return { key: reason, values: { role: detailString(error, 'role') ?? '' }, isRefusal: true }
  const limit = code === 'limit_reached' ? LIMITS[detailString(error, 'limit') ?? ''] : undefined
  if (limit) return { key: limit, values: { max: formatNumber(detailNumber(error, 'max') ?? 0) }, isRefusal: true }
  if (code === 'validation_failed') return { key: 'studio.classes.refused.fields', isRefusal: true }
  if (code === 'not_found') return { key: 'studio.classes.refused.gone', isRefusal: true }
  return judgesProblem(t, error)
}
