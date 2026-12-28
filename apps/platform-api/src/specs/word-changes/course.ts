/** OLD-6: what the answer of an agent makes of a text. Pure. */
import { WORD_CHANGE_LIMITS, type WordTextReason } from '@nexgile/platform-client'
import type { RuleReading } from '@nexgile/spec-model/rule-verdicts'
import { keepsNewWords, onlySmallWords, type WordPair } from '@nexgile/spec-model/word-changes'
import { rewordedRule, ruleWords } from '@nexgile/spec-model/rule-values'
import { keyOfRule } from './look.ts'
import type { TextRow } from './store.ts'

const cutWhy = (text: string) => text.trim().slice(0, WORD_CHANGE_LIMITS.whyChars).replace(/[\ud800-\udbff]$/, '') || null
export const toPerson = (t: TextRow, reason: WordTextReason, why: string | null = null): TextRow => ({ ...t, state: 'person', step: null, reason, why: why && cutWhy(why) })
const asked = (t: TextRow): TextRow => (t.tries + 1 >= WORD_CHANGE_LIMITS.tries ? { ...toPerson(t, 'no_answer'), tries: t.tries + 1 } : { ...t, tries: t.tries + 1 })

/** The names in braces, whose values stand in a line of their own: a rule that lost one would say no value any more. */
const namesOf = (words: string) => (words.match(/\{[^{}]+\}/g) ?? []).toSorted().join('\n')
const sameNames = (before: string, after: string) => namesOf(before) === namesOf(after)

/** Other words for a rule, with its values behind them as its row has them. */
export const withWords = (t: TextRow, words: string, madeBy: 'agent' | 'person'): TextRow => {
  const after = rewordedRule(t.before, words)
  return { ...t, after, afterKey: keyOfRule(after), madeBy }
}

/**
 * A quick model read the sentence: `right` null, and its grammar holds; `undefined`, and it said nothing usable. What it writes counts only
 * when it put nothing but the grammar in order: else a person sees both.
 */
export function withReading(t: TextRow, right: string | null | undefined, pairs: readonly WordPair[]): TextRow {
  if (right === undefined) return asked(t)
  const words = ruleWords(t.after!)
  const made: TextRow = { ...t, state: 'made', step: null, reason: null, why: null }
  if (right === null || keyOfRule(right) === keyOfRule(words)) return made
  if (!sameNames(words, right)) return asked(t)
  if (!onlySmallWords(words, right) || !keepsNewWords(words, right, pairs)) return toPerson(t, 'grammar', right)
  return withWords(made, right, 'agent')
}

/** An agent wrote the rule again: another one reads it beside the code next. The same words need nobody. */
export function withRewriting(t: TextRow, right: string | null | undefined): TextRow {
  if (right === undefined || (right !== null && !sameNames(ruleWords(t.before), right))) return asked(t)
  if (right === null || keyOfRule(rewordedRule(t.before, right)) === t.beforeKey) return { ...t, state: 'left', step: null }
  return { ...withWords(t, right, 'agent'), step: 'check', tries: 0 }
}

/** Another agent read the new words beside the code. Only when it says that they are right, they are made. */
export function withCheck(t: TextRow, reading: RuleReading | null | undefined): TextRow {
  if (!reading) return asked(t)
  if (reading.verdict === 'agrees') return { ...t, state: 'made', step: null, reason: null, why: null }
  return toPerson(t, reading.verdict === 'cannot_tell' ? 'no_code' : 'against_code', [reading.why, reading.says].filter((s) => s !== '').join(' '))
}
