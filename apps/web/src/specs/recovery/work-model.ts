/** TIM-3: the models of a long run in words, without React (`WorkModel.tsx`; docs/specs/recovery-runs.md, "Which model does what"). */
import type { ModelWord, RecoveryRun } from '@nexgile/platform-client'
import type { PriceByWord } from '../model-words/model-words'
import { costRange, middleOf, money } from './product-tree'

export type RunModel = NonNullable<RecoveryRun['model']>

const HINTS = { quick: 'specs.recovery.tree.how.quick', recommended: 'specs.recovery.tree.how.recommended', strong: 'specs.recovery.tree.how.strong' } as const satisfies Record<ModelWord, string>
/** What a word means for the cost, the time and the result. */
export const wordHint = (word: ModelWord): string => HINTS[word]

/** What the whole run costs with a word; null while nobody can say it. */
export function estimateWords(model: Pick<RunModel, 'estimates'>, word: ModelWord, spentUsd: number): { key: string; values: { low: string; high: string; spent: string } } | null {
  const range = model.estimates?.[word]
  // nothing is left to do that costs anything
  if (!range || range.highUsd <= 0) return null
  const values = { ...costRange(range), spent: money(spentUsd) }
  return { key: values.low === values.high ? 'specs.recovery.models.costsOne' : 'specs.recovery.models.costs', values }
}

/** TIM-2: about what the whole run costs with each word, for the picker; null while nobody can say it. */
export const pricesOfRun = ({ estimates }: Pick<RunModel, 'estimates'>): PriceByWord | null => (estimates ? { recommended: middleOf(estimates.recommended), strong: middleOf(estimates.strong), quick: middleOf(estimates.quick) } : null)

export interface AwayLine {
  key: string
  values: { model: string; other: string; since: string; next: string | null }
}

/** What the run waits for, since when, and what a person can do; the times are still those of the API. */
export function awayWords(a: RunModel['away'][number], run: { state: RecoveryRun['state']; mayBeWeaker: boolean }): AwayLine[] {
  const values = { model: a.model, other: a.other ?? '', since: a.since, next: a.nextAt }
  if (a.isReplaced) return [{ key: a.why === 'no_answer' ? 'specs.recovery.models.away.replaced' : 'specs.recovery.models.away.notOfferedReplaced', values }]
  const waits = a.why === 'not_offered' ? 'specs.recovery.models.away.notOffered' : a.nextAt === null ? 'specs.recovery.models.away.asksNow' : 'specs.recovery.models.away.waitsUntil'
  // whoever allowed a weaker one needs no word about it: it begins by itself
  const canOther = a.other !== null && !run.mayBeWeaker
  return [{ key: waits, values }, ...(canOther ? [{ key: run.state === 'running' ? 'specs.recovery.models.away.otherPause' : 'specs.recovery.models.away.other', values }] : [])]
}
