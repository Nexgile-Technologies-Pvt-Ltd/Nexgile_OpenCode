/**
 * DBR-7 (#1018): the rules that test cases check, with the English strings: the page that lists the agent's proposals by feature
 * and rule, who sees which control, what a decision and a refusal are in words; and the rules on a case's page. The clicks are
 * in `e2e/specs/specs-test-imports.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, TestRuleLinkList, type ProposedTestRuleLink, type TestRule, type TestRuleLink } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { CaseRulesView, type CaseRulesViewProps } from '../CaseRules'
import { TestsNav } from '../parts'
import { coverageWords, decidedWords, groupLinks, ruleName, rulesProblem } from '../rules-model'
import { TestLinksView, type TestLinksViewProps } from '../TestLinksPage'

const noop = () => undefined
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const AT = { orgSlug: 'acme-dev', projectKey: 'SHO' }
const AT_TIME = '2026-12-23T10:00:00.000Z'
const VOUCHERS = { documentId: id(1), feature: 'Vouchers', featureName: 'vouchers' }
const rule = (n: number, over: Partial<TestRule> = {}): TestRule => ({ id: id(100 + n), ...VOUCHERS, ref: `REQ-VCH-00${n}`, text: `Rule ${n} <b>holds</b>.`, gone: false, ...over })
const proposal = (n: number, of: TestRule, over: Partial<ProposedTestRuleLink> = {}): ProposedTestRuleLink => ({
  id: id(200 + n),
  status: 'proposed',
  rule: of,
  reason: `Step ${n} checks it.`,
  limit: null,
  side: null,
  changed: false,
  createdAt: AT_TIME,
  case: { id: id(300 + n), number: n, title: `Case ${n}`, originKey: null },
  ...over,
})
const FIRST = rule(1)
const SECOND = rule(2, { ref: null, text: 'An old voucher is refused.' })
const RETURNS = rule(3, { documentId: id(2), feature: 'Returns', featureName: 'returns', ref: 'REQ-RET-001' })
const ITEMS = [
  proposal(1, FIRST, { case: { id: id(301), number: 1, title: 'Two vouchers <script>', originKey: 'SHOP-T1' } }),
  proposal(4, FIRST),
  proposal(2, SECOND),
  proposal(3, RETURNS),
]
const listOf = (over: Partial<TestRuleLinkList> = {}): TestRuleLinkList =>
  TestRuleLinkList.parse({
    items: ITEMS,
    total: 4,
    features: [
      { documentId: id(1), title: 'Vouchers', proposed: 3, accepted: 2 },
      { documentId: id(2), title: 'Returns', proposed: 1, accepted: 0 },
      { documentId: id(3), title: 'Stock', proposed: 0, accepted: 5 },
    ],
    counts: { proposed: 4, accepted: 7, cases: 1200, withoutRule: 1100 },
    mayDecide: true,
    ...over,
  })
const page = (over: Partial<TestLinksViewProps> = {}) => render(<TestLinksView list={listOf()} at={AT} feature={null} isBusy={false} ticked={new Set()} onFeature={noop} onTick={noop} onDecide={noop} {...over} />)

describe('the page of the proposals', () => {
  test('groups them by feature and rule, in the order of the platform', () => {
    expect(groupLinks(ITEMS).map((f) => [f.name, f.rules.map((r) => [r.rule.ref, r.links.map((l) => l.case.number)])])).toEqual([
      ['vouchers', [['REQ-VCH-001', [1, 4]], [null, [2]]]],
      ['returns', [['REQ-RET-001', [3]]]],
    ])
    expect(groupLinks([])).toEqual([])
    const html = page()
    expect([...html.matchAll(/data-rules-of="([^"]+)"/g)].map((m) => m[1])).toEqual(['vouchers', 'returns'])
    expect(html).toContain('href="/o/acme-dev/specs/SHO/features/vouchers"')
    expect(html).toContain('href="/o/acme-dev/specs/SHO/tests/cases/4"')
    expect(textOf(html)).toContain('TC-1 Two vouchers <script> ( SHOP-T1 ) Step 1 checks it.')
    expect(html).not.toContain('<b>holds')
    expect(html).not.toContain('<script>')
  })
  test('a rule is accepted or declined with all its cases, or those that are ticked', () => {
    const html = page({ ticked: new Set([id(201), id(202)]) })
    expect(html).toContain('aria-label="Accept all 2 proposals for REQ-VCH-001"')
    // a rule without an id is named by its words
    expect(html).toContain('aria-label="Decline the proposal for An old voucher is refused."')
    expect(html).toContain('aria-label="Select TC-4 for REQ-VCH-001"')
    expect(html).toContain('data-rules-bar="2"')
    expect(textOf(html)).toContain('Select all 2 selected Accept Decline')
    expect(html).not.toMatch(/disabled=""[^>]*data-rules-decide/)
    const none = page()
    expect(none.match(/disabled=""[^>]*data-rules-decide/g)).toHaveLength(2)
    // while a decision is on its way nothing can be sent twice
    const busy = page({ isBusy: true, ticked: new Set([id(201)]) })
    for (const control of ['data-rules-decide', 'data-rule-decide', 'data-rules-tick-all', 'data-rule-tick', 'data-rule-proposal-tick']) {
      expect([control, (busy.match(new RegExp(` ${control}="`, 'g')) ?? []).length]).toEqual([control, (busy.match(new RegExp(`disabled=""[^>]* ${control}="`, 'g')) ?? []).length])
    }
  })
  test('who only reads sees the proposals without a control', () => {
    const html = page({ list: listOf({ mayDecide: false }), ticked: new Set() })
    expect(html).toContain('data-rule-proposal="TC-1"')
    expect(html).not.toContain('type="checkbox"')
    expect(html).not.toContain('<button')
  })
  test('says how many cases have no rule, where they are, and asks the agent for them', () => {
    const html = page({ onAsk: noop })
    expect(textOf(html)).toContain('1,100 of 1,200 test cases have no rule, no criterion and no proposal. Show them')
    expect(html).toContain('href="/o/acme-dev/specs/SHO/tests?rule=none"')
    expect(html).toContain('data-rules-ask')
    expect(page()).not.toContain('data-rules-ask')
    const words = (cases: number, withoutRule: number) => en(coverageWords({ cases, withoutRule }).key, coverageWords({ cases, withoutRule }).values)
    expect([words(0, 0), words(3, 0), words(3, 1)]).toEqual(['This project has no test cases yet.', 'Every test case has a rule or a criterion, or a proposal for one.', '1 of 3 test cases has no rule, no criterion and no proposal.'])
    const done = page({ onAsk: noop, list: listOf({ counts: { proposed: 0, accepted: 3, cases: 3, withoutRule: 0 } }) })
    expect([done.includes('data-rules-ask'), done.includes('data-rules-without')]).toEqual([false, false])
  })
  test('one feature, no proposal, and more than one answer holds', () => {
    const html = page()
    expect(textOf(html.slice(html.indexOf('<select'), html.indexOf('</select>')))).toBe('All features Vouchers (3) Returns (1)')
    // the chosen feature stays in the list when nothing waits in it any more, and when it is unknown
    const chosen = page({ feature: id(3), list: listOf({ items: [], total: 0 }) })
    expect(textOf(chosen)).toContain('Stock (0)')
    expect(textOf(chosen)).toContain('No proposal waits for a decision in this feature.')
    expect(textOf(page({ feature: id(9), list: listOf({ items: [], total: 0 }) }))).toContain('One feature')
    const empty = page({ list: listOf({ items: [], total: 0, features: [] }) })
    expect(textOf(empty)).toContain('No proposal waits for a decision.')
    expect(empty).not.toContain('<select')
    expect(textOf(page({ list: listOf({ total: 950 }) }))).toContain('The first 4 of 950 proposals are listed. The next ones follow when these are decided.')
  })
  test('what a decision came to', () => {
    const said = (...args: Parameters<typeof decidedWords>) => decidedWords(...args).map((w) => en(w.key, w.values)).join(' ')
    expect(said('accept', { decided: 1, skipped: 0 })).toBe('1 proposal accepted.')
    expect(said('decline', { decided: 12, skipped: 1 })).toBe('12 proposals declined. The agent will not propose them again. 1 was left as it is: somebody else decided it, or its test case or rule is gone.')
    expect(said('accept', { decided: 0, skipped: 2 })).toBe('2 were left as they are: somebody else decided them, or their test case or rule is gone.')
  })
  test('refusals have a sentence of their own', () => {
    const refused = (code: string, details: Record<string, unknown> = {}, status = 400) => {
      const { key, values } = rulesProblem(new PlatformApiError({ status, code, message: 'for the log', details, requestId: 'r' } as never))
      return en(key, values)
    }
    expect(refused('feature_disabled', { flag: 'specs.test_case_rules' }, 403)).toBe('Rules of test cases are turned off for now.')
    expect(refused('feature_disabled', { flag: 'specs.tests' }, 403)).toBe('Tests are turned off for now in this organisation.')
    expect(refused('limit_reached', { limit: 'rules_per_case', max: 20 }, 422)).toBe('A test case can have at most 20 rules. Unlink one first.')
    expect(refused('validation_failed')).toBe('The feature does not have this rule any more. Search again.')
    expect(refused('internal', {}, 500)).not.toContain('for the log')
  })
  test('the tab Rules stands beside the others', () => {
    const html = render(<TestsNav {...AT} current="rules" />)
    expect([...html.matchAll(/data-tests-nav-link="([^"]+)"/g)].map((m) => m[1])).toEqual(['cases', 'runs', 'bugs', 'rules', 'ai', 'data'])
    expect(html).toContain('aria-current="page" data-tests-nav-link="rules"')
  })
})

describe('the rules of a case', () => {
  const link = (n: number, of: TestRule, over: Partial<TestRuleLink> = {}): TestRuleLink => ({ id: id(400 + n), status: 'accepted', rule: of, reason: null, limit: null, side: null, changed: false, createdAt: AT_TIME, ...over })
  const section = (over: Partial<CaseRulesViewProps> = {}) => render(<CaseRulesView at={AT} items={[]} canEdit isBusy={false} problem={null} found={null} isSearching={false} onSearch={noop} onLink={noop} onUnlink={noop} onSay={null} {...over} />)
  const LINKS = [link(1, FIRST), link(2, { ...SECOND, gone: true }), link(3, RETURNS, { status: 'proposed', reason: 'Step 3 <i>returns</i> it.' })]

  test('an accepted one can be unlinked, a proposed one accepted or declined, one that is gone says so', () => {
    const html = section({ items: LINKS })
    expect([...html.matchAll(/data-case-rule-status="([^"]+)"/g)].map((m) => m[1])).toEqual(['accepted', 'accepted', 'proposed'])
    expect(html.match(/data-case-rule-unlink/g)).toHaveLength(2)
    expect(html).toContain('aria-label="Unlink the rule An old voucher is refused."')
    expect(html.match(/data-case-rule-gone/g)).toHaveLength(1)
    expect(html).toContain('aria-label="Accept the rule REQ-RET-001"')
    expect(html).toContain('aria-label="Decline the rule REQ-RET-001"')
    expect(textOf(html)).toContain('Proposed by the agent. Step 3 <i>returns</i> it.')
    expect(html).not.toContain('<i>')
    expect(html).toContain('href="/o/acme-dev/specs/SHO/features/returns"')
  })
  test('who only reads sees them without a control and without a search', () => {
    const html = section({ items: LINKS, canEdit: false })
    expect(html).not.toContain('<button')
    expect(html).not.toContain('<input')
    expect(textOf(section({ canEdit: false }))).toBe('Rules of features it checks Not linked to a rule.')
  })
  test('a search lists rules to link; one that is linked is not offered again, one that waits is', () => {
    const html = section({ items: LINKS, found: { items: [FIRST, RETURNS, rule(4)], isMore: false } })
    expect(textOf(html)).toContain('3 rules found')
    expect([...html.matchAll(/data-case-rule-result="([^"]+)"/g)].map((m) => m[1])).toEqual(['REQ-VCH-001', 'REQ-RET-001', 'REQ-VCH-004'])
    expect([...html.matchAll(/aria-label="(Link the rule [^"]+)"/g)].map((m) => m[1])).toEqual(['Link the rule REQ-RET-001', 'Link the rule REQ-VCH-004'])
    expect(textOf(section({ found: { items: [], isMore: false } }))).toContain('No rule has all of these words.')
    expect(textOf(section({ found: { items: [FIRST], isMore: true } }))).toContain('The first 1 rules are listed. Add a word to find fewer.')
  })
  test('before the answer nothing can be linked; a refusal is said, and one of the list can be tried again', () => {
    expect(textOf(section({ items: null }))).toBe('Rules of features it checks Reading the rules…')
    const failed = section({ items: null, problem: { key: 'specs.project.errors.offline', retryable: true }, onRetry: noop })
    expect(failed).toContain('data-tests-problem="specs.project.errors.offline"')
    expect(failed).toContain('<button')
    expect(failed).not.toContain('Reading the rules')
  })
  test('a rule is named by its id, or by its first words', () => {
    expect([ruleName(FIRST), ruleName(SECOND), ruleName({ ref: null, text: '😀'.repeat(90) })]).toEqual(['REQ-VCH-001', 'An old voucher is refused.', `${'😀'.repeat(79)}…`])
  })
})
