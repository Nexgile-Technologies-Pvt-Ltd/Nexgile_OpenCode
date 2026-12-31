/** How much of an answer that a model still writes a person may read already, by the rules of an area (CHT-2). */
import { CONTENT_MEANINGS, CONTENT_SHAPES, type ContentRule } from '../contracts/index.ts'
import { holdsForHarm } from './harm/rules.ts'
import { wholeSentences } from './harm/sentences.ts'
import type { OutsideCheck } from './outside-checks.ts'
import { type ContentPolicy, movesDays } from './policy.ts'
import { type HiddenWhileWritten, settledTo } from './settled.ts'

export interface RulesOfAnswer {
  policy: ContentPolicy
  outside: readonly OutsideCheck[]
  areaId: string
}

const changes = (rule: ContentRule): boolean => rule !== 'let_through' && rule !== 'note'

/** Null: a check of the whole text can take all of it back, so nobody reads any of it before the end. And a day that a model has worked out from days that were moved is known when its answer is whole. */
function hiddenIn({ policy, outside, areaId }: RulesOfAnswer): HiddenWhileWritten | null {
  if (movesDays(policy)) return null
  if (outside.some((other) => other.isOwn && other.places.has('to_system') && other.isFor?.(areaId, 'to_system', policy) !== false && other.onlyMarks?.(areaId, 'to_system', policy) !== true)) return null
  const rules = policy.places.to_system
  return {
    kinds: new Set(CONTENT_SHAPES.filter((kind) => changes(rules[kind]) && (!policy.shownToPeople.includes(kind) || policy.notKept.includes(kind)))),
    own: policy.own.filter((rule) => changes(rule.places.to_system)),
  }
}

/** Null also where the area hides names: a name that is known once is found everywhere. */
export function settledOfAnswer(text: string, rules: RulesOfAnswer): number | null {
  const hidden = hiddenIn(rules)
  const to = hidden && settledTo(text, hidden)
  return to !== null && holdsForHarm(rules.policy.harm, 'to_system') ? Math.min(to, wholeSentences(text)) : to
}

/** For a program that shows each sentence as soon as it is whole: names are looked for in the sentences that are there, and nothing waits longer than one. */
export function settledBySentence(text: string, rules: RulesOfAnswer): number | null {
  const hidden = hiddenIn(rules)
  if (hidden === null) return null
  const byMeaning = CONTENT_MEANINGS.filter((kind) => hidden.kinds.has(kind))
  const to = settledTo(text, { ...hidden, kinds: new Set([...hidden.kinds].filter((kind) => !byMeaning.some((one) => one === kind))) })
  return to !== null && (byMeaning.length > 0 || holdsForHarm(rules.policy.harm, 'to_system')) ? Math.min(to, wholeSentences(text)) : to
}
