/**
 * What a judge found, in a few words. A page that only shows results, such as the run beside a list, needs nothing else of the quality: neither
 * what the pages of the quality say (`words.ts`) nor their texts.
 */
import { rankOf } from '@nexgile/agent-spec/severity'
import type { TextKey, Texts } from '../i18n/index.ts'
import type { Judgement } from './words.ts'

/** All judges are brought to this scale. */
export const [LOWEST, HIGHEST] = [1, 5]

const MINUS = '\u2212'
/** `4.6`, and with `isChange` `+0.1` or `−0.5` */
export const scoreIn = (language: Texts['language'], score: number, { isChange = false } = {}): string =>
  score.toLocaleString(language, { minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: isChange ? 'exceptZero' : 'auto' }).replace('-', MINUS)

/** Why there is no result, or not yet. */
const PROBLEMS: Readonly<Record<string, TextKey>> = {
  no_money: 'quality.problem.no_money',
  judge_away: 'quality.problem.judge_away',
  no_judge: 'quality.problem.no_judge',
  no_price: 'quality.problem.no_price',
  gone: 'quality.problem.gone',
  refused_by_rules: 'quality.problem.refused_by_rules',
  no_such_judge: 'quality.problem.no_such_judge',
  nothing_there: 'quality.problem.nothing_there',
  nothing_to_judge: 'quality.problem.nothing_to_judge',
  nobody_knows: 'quality.problem.nobody_knows',
  not_at_end: 'quality.problem.not_at_end',
  does_not_fit: 'quality.problem.does_not_fit',
  judge_is_writer: 'quality.problem.judge_is_writer',
  judge_too_long: 'quality.problem.judge_too_long',
  judge_unclear: 'quality.problem.judge_unclear',
  broken: 'quality.problem.broken',
  no_box: 'quality.problem.no_box',
  box_away: 'quality.problem.box_away',
  code_refused: 'quality.problem.code_refused',
  code_failed: 'quality.problem.code_failed',
  code_mark: 'quality.problem.code_mark',
}
export const problemText = ({ t }: Pick<Texts, 't'>, code: string | null): string => {
  if (code === null) return t('quality.problem.none')
  const key = Object.hasOwn(PROBLEMS, code) ? PROBLEMS[code] : undefined
  return key ? t(key) : t('quality.problem.other', { code })
}

/** As the judge says it: `40 %`, `no`, `2 of 5`. */
export function resultText(texts: Texts, { result, least, most, problem }: Pick<Judgement, 'result' | 'least' | 'most' | 'problem'>): string {
  const { t, language } = texts
  if (result === null) return problemText(texts, problem)
  if (least === 0 && most === 1) return t(result >= 1 ? 'quality.result.yes' : 'quality.result.no')
  if (least === 0 && most === 100) return new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 }).format(result / 100)
  return t('quality.result.of', { result: result.toLocaleString(language, { maximumFractionDigits: 1 }), most: most.toLocaleString(language) })
}

/** What a judge found comes with the worst first, and of the same kind in the order of the settings. */
export const worstFirst = <T extends Pick<Judgement, 'severity'>>(judges: readonly T[]): T[] => judges.toSorted((a, b) => rankOf(a.severity) - rankOf(b.severity))

export const isLowResult = ({ result, goodFrom }: Pick<Judgement, 'result' | 'goodFrom'>): boolean => result !== null && result < goodFrom
