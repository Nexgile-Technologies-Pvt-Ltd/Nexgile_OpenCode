/**
 * DBR-7 (docs/specs/tests.md, "Cases and rules"): the model of the page that lists which rules the agent proposed for the test
 * cases, and of the rules on a case's page. No React here, so it is tested on its own.
 */
import { RULE_TEST_LIMITS, TEST_RULE_LIMITS, testCaseKey, type DecideTestRuleLinksResult, type ProposedTestRuleLink, type TestLimitSide, type TestRule, type TestRuleLinkList } from '@nexgile/platform-client'
import { isAmountOf } from '@nexgile/spec-model/hold-behavior'
import { ruleReadings } from '@nexgile/spec-model/rule-limits'
import { ruleNumbers } from '@nexgile/spec-model/rule-numbers'
import { formatNumber } from '../../format'
import { codeOf, detailString } from '../../shell/errors'
import { shortName } from '../../shell/display'
import { testsProblem, type TestsProblem } from './errors'

export interface Words {
  key: string
  values?: Record<string, string | number>
}

export type RuleDecision = 'accept' | 'decline'

/** How a sentence names a rule: by its id, or by its first words when it has none. */
export const ruleName = (rule: Pick<TestRule, 'ref' | 'text'>): string => rule.ref ?? shortName(rule.text, 80)

export interface RuleGroup {
  rule: TestRule
  links: ProposedTestRuleLink[]
}
export interface FeatureGroup {
  documentId: string
  /** The feature's title and its name in its address. */
  title: string
  name: string
  rules: RuleGroup[]
}

/** The proposals by feature and rule, in the order in which the platform lists them. */
export function groupLinks(items: readonly ProposedTestRuleLink[]): FeatureGroup[] {
  const features = new Map<string, FeatureGroup>()
  const rules = new Map<string, RuleGroup>()
  for (const link of items) {
    const { documentId, feature: title, featureName: name } = link.rule
    let feature = features.get(documentId)
    if (!feature) features.set(documentId, (feature = { documentId, title, name, rules: [] }))
    let rule = rules.get(link.rule.id)
    if (!rule) {
      rules.set(link.rule.id, (rule = { rule: link.rule, links: [] }))
      feature.rules.push(rule)
    }
    rule.links.push(link)
  }
  return [...features.values()]
}

export const caseKeyOf = (link: Pick<ProposedTestRuleLink, 'case'>): string => testCaseKey(link.case.number)

/** The numbers of a rule, as it writes them: what a case can be below, at or above (RUL-8). No case is above the code of an answer (`HTTP 400`). */
export function numbersOf(text: string): string[] {
  const isAmount = isAmountOf(text)
  return [...new Set(ruleReadings(text).flatMap(ruleNumbers).filter((n) => !n.article).map((n) => n.written))].filter((w) => w.length <= RULE_TEST_LIMITS.limitChars && isAmount(w))
}

export const SIDE_KEYS: Readonly<Record<TestLimitSide, string>> = {
  below: 'specs.tests.rules.side.below',
  at: 'specs.tests.rules.side.at',
  above: 'specs.tests.rules.side.above',
}

/** How far the project's cases are linked. */
export function coverageWords({ cases, withoutRule }: Pick<TestRuleLinkList['counts'], 'cases' | 'withoutRule'>): Words {
  if (cases === 0) return { key: 'specs.tests.rules.noCases' }
  if (withoutRule === 0) return { key: 'specs.tests.rules.allLinked' }
  return { key: 'specs.tests.rules.without', values: { count: withoutRule, without: formatNumber(withoutRule), cases: formatNumber(cases) } }
}

/** What a decision came to: a sentence for those that were decided and one for those that were not. */
export function decidedWords(decision: RuleDecision, { decided, skipped }: DecideTestRuleLinksResult): Words[] {
  return [
    ...(decided > 0 ? [{ key: decision === 'accept' ? 'specs.tests.rules.accepted' : 'specs.tests.rules.declined', values: { count: decided } }] : []),
    ...(skipped > 0 ? [{ key: 'specs.tests.rules.skipped', values: { count: skipped } }] : []),
  ]
}

/** The words for a list, a decision or a link that was refused. */
export function rulesProblem(error: unknown): TestsProblem {
  const code = codeOf(error)
  if (code === 'feature_disabled' && detailString(error, 'flag') === 'specs.test_case_rules') return { key: 'specs.tests.rules.off' }
  if (code === 'limit_reached' && detailString(error, 'limit') === 'rules_per_case') return { key: 'specs.tests.rules.tooMany', values: { max: TEST_RULE_LIMITS.rulesPerCase } }
  // the rule left the text while the person looked at it
  if (code === 'validation_failed') return { key: 'specs.tests.rules.notThere' }
  // RUL-8: the rule got another number while the person looked at it
  if (code === 'invalid_test_case' && detailString(error, 'rule') === 'not_a_limit') return { key: 'specs.tests.rules.notALimit' }
  return testsProblem(error)
}
