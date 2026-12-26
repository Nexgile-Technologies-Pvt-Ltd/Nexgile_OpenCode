/**
 * RPO-15: whether what the agent said of a feature still fits its rules, for the next comparison
 * (docs/specs/product-forks.md). The code of both sides is the same then; only the feature can have changed.
 */
import { parseFeatureRules, ruleKey, type FeatureRule } from '@nexgile/spec-model/feature-rules'
import type { StoredFinding } from './store.ts'

/** Rules of a feature that a prompt lists. */
const RULES_MAX = 300

/** The rules of a feature that the agent is told of. */
export const toldRules = (markdown: string): FeatureRule[] => parseFeatureRules(markdown).slice(0, RULES_MAX)

type Rule = Pick<FeatureRule, 'ref' | 'text'>

/** The same for the same rules, whatever else the feature says and however its lines are written. */
export const signOfRules = (rules: readonly Rule[]): string =>
  new Bun.CryptoHasher('sha256').update(JSON.stringify(rules.map((r) => [r.ref ?? '', ruleKey(r.text)]))).digest('hex').slice(0, 16)

/**
 * A finding about a rule fits while the rule reads as it did. One about none fits while the feature has the rules the agent
 * was told of: a rule that came later may be the one that the difference is about. What somebody suggested is kept, because
 * the suggestion itself changes the feature.
 */
export function stillFits(findings: ReadonlyArray<Pick<StoredFinding, 'ref' | 'rule' | 'suggestionId' | 'toldOf'>>, rules: readonly Rule[]): boolean {
  if (findings.some((f) => f.suggestionId !== null)) return true
  const sign = signOfRules(rules)
  return findings.every((f) => (f.rule === null ? f.toldOf === undefined || f.toldOf === sign : rules.some((r) => r.ref === f.ref && ruleKey(r.text) === ruleKey(f.rule!))))
}
