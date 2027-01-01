/** How it stands with a point of a standard: after the rules that meet it, or after what somebody wrote about it. The page and the files for an assessor say the same. */
import type { SetAnswer, SetRuleState } from './in-use.ts'
import type { PointOfSet } from './points.ts'

/** `outside`: you do it outside of the product, and nobody has said anything about it. Null: it has nothing to do with agents. */
export type PointStands = SetRuleState | 'outside' | null

const WORST: readonly SetRuleState[] = ['not_kept', 'old', 'needs_answer', 'not_known', 'kept', 'not_ours']
/** `states`: those of its rules. `answer`: what somebody wrote about a point without a rule. */
export function howPointStands({ list }: Pick<PointOfSet, 'list'>, states: readonly SetRuleState[], answer: Pick<SetAnswer, 'says'> | undefined): PointStands {
  if (list === 'not_touched') return null
  if (states.length > 0) return WORST.find((state) => states.includes(state)) ?? 'not_known'
  return answer ? ({ yes: 'kept', no: 'not_kept', not_ours: 'not_ours' } as const)[answer.says] : 'outside'
}
