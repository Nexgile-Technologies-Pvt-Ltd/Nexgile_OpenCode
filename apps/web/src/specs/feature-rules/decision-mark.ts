/** RUL-4: the mark in the text after a rule that looks wrong: that it is in question, why it stays, or the bug that changes it. */
import { openPointKey, type FeatureRuleCodeWrong, type FeatureRuleDecision, type FeatureRuleView } from '@nexgile/platform-client'
import { ruleKey } from '@nexgile/spec-model/feature-rules'
import { ruleWords } from '@nexgile/spec-model/rule-values'
import type { Words } from './model'

export const bugKey = (d: Pick<FeatureRuleDecision, 'bug'>): string | null => (d.bug === null ? null : `BUG-${d.bug}`)
/** The characters of a reason that stand in the text; the tab has all of them. */
const MARK_REASON = 60

/**
 * QAL-2: what changes the code of a rule that a check found to do something else, once somebody said that the code is wrong. An open point
 * that says the same with a bug of its own says it already.
 */
export const codeWrongOf = (rule: Pick<FeatureRuleView, 'codeWrong' | 'decision'>): FeatureRuleCodeWrong | null =>
  rule.codeWrong && !(rule.decision?.verdict === 'fix' && rule.decision.stage !== 'declined') ? rule.codeWrong : null
/** Whether the rule has the words already that were decided to be right: then only the code has to change. */
export const saysRight = (d: Pick<FeatureRuleDecision, 'right'>, text: string): boolean => d.right !== null && ruleKey(ruleWords(d.right)) === ruleKey(ruleWords(text))

/** "Code is wrong: SHOP-12", as on the home: the rule keeps its words. "Will change" was read as if they were true today. */
export const codeWrongMark = (c: FeatureRuleCodeWrong): Words =>
  c.item === null ? { key: 'specs.rules.codeWrong.mark', values: { number: c.difference } } : { key: 'specs.rules.decision.mark.fixCode', values: { about: c.item } }

/** The mark after the rule's line: "Will change: BUG-31" of one that still says what the code does, "Code is wrong: BUG-31" of one that says what is right. */
export function decisionMark(d: FeatureRuleDecision, text: string): Words {
  if (d.verdict === null || d.verdict === 'unknown') return { key: 'specs.rules.decision.mark.open', values: { point: openPointKey(d.point) } }
  // the reason was given for another rule or another code: it does not stand in the text as if it held still
  if (d.verdict === 'keep' && d.changed) return { key: 'specs.rules.decision.mark.changed', values: { point: openPointKey(d.point) } }
  if (d.verdict === 'keep') {
    const reason = Array.from((d.reason ?? '').replace(/\s+/g, ' ').trim())
    return { key: 'specs.rules.decision.mark.keep', values: { reason: reason.length > MARK_REASON ? `${reason.slice(0, MARK_REASON - 1).join('').trimEnd()}…` : reason.join('') } }
  }
  const about = bugKey(d) ?? openPointKey(d.point)
  if (d.stage === 'declined') return { key: 'specs.rules.decision.mark.declined', values: { about } }
  if (d.stage === 'wording') return { key: 'specs.rules.decision.mark.wording', values: { about } }
  return { key: saysRight(d, text) ? 'specs.rules.decision.mark.fixCode' : 'specs.rules.decision.mark.fix', values: { about } }
}
