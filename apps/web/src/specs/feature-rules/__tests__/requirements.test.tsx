/**
 * DPH-1 in the Rules tab, rendered with `react-dom/server` and the real English strings: a requirement in full depth as a title with
 * its criteria below it, what is counted (the criteria, not a title whose criteria say what holds), and whose criteria are listed
 * when a filter leaves out the title or the others.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { FeatureRuleCertainty, FeatureRuleList, FeatureRuleTests, FeatureRuleView } from '@nexgile/platform-client'
import { countRules } from '@nexgile/spec-model/rule-certainty'
import { render, textOf } from '../../__tests__/fixtures'
import { filterCounts, filterRules, ruleBlocks } from '../model'
import { codeCounts } from '../RuleCode'
import { RulesList } from '../RulesPanel'
import { testedCounts } from '../RuleTests'

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const noop = () => {}
const certainty = (state: FeatureRuleCertainty['state']): FeatureRuleCertainty => ({ state, reason: state === 'concluded' ? 'Two mails name it.' : null, confirmation: null, evidence: { pieces: state === 'read' ? 1 : 0, unchecked: 0, changed: 0, earlierWording: 0 } })
const rule = (n: number, ref: string | null, text: string, o: Partial<FeatureRuleView> = {}): FeatureRuleView => ({ id: id(n), ref, text, section: 'requirements', heading: null, state: 'live', inText: true, certainty: null, decision: null, tests: null, liveSince: null, liveSpec: null, changes: [], retired: null, ...o })
const gone = (at: string): Partial<FeatureRuleView> => ({ state: 'retired', inText: false, retired: { at, reason: null, spec: null, replacedBy: null } })
const change: FeatureRuleView['changes'][number] = { id: id(90), spec: { id: id(50), slug: 'raise', title: 'Raise the limit' }, state: 'planned', action: 'change', criterionId: '1.1', wording: 'IF the amount differs by more than 5 euros, it is held.', reason: null }

/** Two requirements, a rule of one line between them, one more under Behaviour, a retired criterion and a retired requirement with its two. */
const ITEMS: FeatureRuleView[] = [
  rule(1, 'REQ-MAT-001', 'Match an invoice', { kind: 'requirement', hasCriteria: true }),
  rule(2, 'AC-MAT-001.1', 'WHEN an invoice comes, its order is looked for.', { kind: 'criterion', requirementId: id(1) }),
  rule(3, 'AC-MAT-001.2', 'IF the amount differs, it is held.', { kind: 'criterion', requirementId: id(1), state: 'changing', changes: [change] }),
  rule(4, 'REQ-MAT-002', 'An invoice has a number.'),
  rule(5, 'REQ-MAT-003', 'Say who matched it', { kind: 'requirement' }),
  rule(6, null, 'A match is kept for 10 years.', { section: 'behaviour' }),
  rule(7, 'AC-MAT-001.3', 'It is printed.', { kind: 'criterion', requirementId: id(1), ...gone('2026-12-20T10:00:00.000Z') }),
  rule(8, 'REQ-MAT-009', 'Fax it', { kind: 'requirement', hasCriteria: true, ...gone('2026-12-21T10:00:00.000Z') }),
  rule(9, 'AC-MAT-009.1', 'It is sent by fax.', { kind: 'criterion', requirementId: id(8), ...gone('2026-12-21T10:00:00.000Z') }),
]
const value = (items: FeatureRuleView[] = ITEMS, certaintyOf: FeatureRuleList['certainty'] = null): FeatureRuleList => ({ documentId: id(100), items, counts: { live: 4, changing: 1, retired: 2, requirements: 2, criteria: 2 }, certainty: certaintyOf })
const list = (o: Partial<Parameters<typeof RulesList>[0]> = {}) =>
  render(createElement(RulesList, { state: { status: 'ready', value: value() }, filter: 'all', selectedRule: null, locale: 'en', hrefOf: () => null, onFilter: noop, onShow: noop, onRetry: noop, ...o }))
/** The entries in their order, each criterion with an arrow, a title that is only named in brackets. */
const shape = (html: string) => {
  let depth = 0
  return [...html.matchAll(/<ul[^>]*data-rule-criteria|<\/ul>|data-rule-ref="([^"]*)"|data-rule-of="[^"]*"[^>]*><p[^>]*><span[^>]*>([^<]*)/g)].flatMap(([whole, ref, named]) => {
    if (whole.startsWith('<ul')) depth++
    else if (whole === '</ul>') depth = Math.max(0, depth - 1)
    else return [`${depth > 0 ? '→ ' : ''}${named === undefined ? ref || '–' : `(${named.trim()})`}`]
    return []
  })
}

describe('a requirement in full depth in the Rules tab', () => {
  test('its criteria stand below it, each once, and the rules of one line beside it', () => {
    const html = list()
    expect(shape(html)).toEqual(['REQ-MAT-001', '→ AC-MAT-001.1', '→ AC-MAT-001.2', 'REQ-MAT-002', 'REQ-MAT-003', '–', '(REQ-MAT-001)', '→ AC-MAT-001.3', 'REQ-MAT-009', '→ AC-MAT-009.1'])
    // each list of criteria is called by its requirement
    expect(html).toContain('aria-label="REQ-MAT-001 Match an invoice"')
    expect([...html.matchAll(/data-rule="([^"]*)"/g)].map(([, i]) => i)).toHaveLength(ITEMS.length)
  })

  test('the numbers count what holds, not the titles; a title without criteria is a rule', () => {
    expect(filterCounts(ITEMS)).toEqual({ all: 7, today: 5, changing: 1, retired: 2 })
    const text = textOf(list())
    for (const said of ['(7)', '(5)', '(1)', '(2)']) expect(text).toContain(said)
    // a change that is planned with a title alone is listed, so it is counted there
    const planned = ITEMS.map((r) => (r.ref === 'REQ-MAT-001' ? { ...r, state: 'changing' as const, changes: [change] } : r))
    expect(filterCounts(planned)).toEqual({ all: 7, today: 5, changing: 2, retired: 2 })
  })

  test('a filter that leaves out the title, or the other criteria, still says whose a criterion is', () => {
    expect(shape(list({ filter: 'changing' }))).toEqual(['(REQ-MAT-001)', '→ AC-MAT-001.2'])
    expect(shape(list({ filter: 'retired' }))).toEqual(['(REQ-MAT-001)', '→ AC-MAT-001.3', 'REQ-MAT-009', '→ AC-MAT-009.1'])
    expect(shape(list({ filter: 'today' }))).toEqual(['REQ-MAT-001', '→ AC-MAT-001.1', '→ AC-MAT-001.2', 'REQ-MAT-002', 'REQ-MAT-003', '–'])
    // only what nobody confirmed: a title has no state of its own, so it is only named
    const states = new Map([[id(2), certainty('confirmed')], [id(3), certainty('read')], [id(4), certainty('confirmed')], [id(5), certainty('confirmed')], [id(6), certainty('concluded')]])
    const marked = value(ITEMS.map((r) => ({ ...r, certainty: states.get(r.id) ?? null })), countRules([...states.values()].map((s) => s.state)))
    const html = list({ state: { status: 'ready', value: marked }, onlyNotConfirmed: true, onOnlyNotConfirmed: noop })
    expect(shape(html)).toEqual(['(REQ-MAT-001)', '→ AC-MAT-001.2', '–'])
    expect(html).toContain('data-rules="2"')
  })

  test('"It looks wrong" is asked of a criterion, a rule of one line and a title without criteria, not of a title whose criteria say what holds', () => {
    const html = list({ decisions: { ask: noop, suggest: null, busy: null } })
    const asked = [...html.matchAll(/<button(?=[^>]*data-rule-ask)[^>]*aria-label="([^"]*)"/g)].map(([, label]) => label!)
    expect(asked).toHaveLength(5)
    expect(asked.filter((label) => label.includes('REQ-MAT-001'))).toEqual([])
    expect(asked.some((label) => label.includes('REQ-MAT-003'))).toBe(true)
  })

  test('a criterion whose requirement is not in the list stands alone, and the order of the rules stays', () => {
    const [, first, second, one] = ITEMS
    expect(ruleBlocks([one!, first!, second!], [one!, first!, second!]).map((b) => [b.rule.ref, b.isListed, b.criteria.length])).toEqual([['REQ-MAT-002', true, 0], ['AC-MAT-001.1', true, 0], ['AC-MAT-001.2', true, 0]])
    // a criterion that comes after another rule, as one that left the text does, goes to its requirement
    expect(ruleBlocks([ITEMS[0]!, one!, second!], ITEMS).map((b) => [b.rule.ref, b.criteria.map((c) => c.ref)])).toEqual([['REQ-MAT-001', ['AC-MAT-001.2']], ['REQ-MAT-002', []]])
    expect(ruleBlocks([], ITEMS)).toEqual([])
    expect(filterRules(ITEMS, 'changing').map((r) => r.ref)).toEqual(['AC-MAT-001.2'])
  })

  test('tests and the check of the code count the criteria; a test linked to a title is shown and not counted', () => {
    const tests = (cases: number): FeatureRuleTests => ({ cases, seen: null }) as unknown as FeatureRuleTests
    const of = ITEMS.slice(0, 4).map((r, i) => ({ ...r, tests: tests(i === 0 || i === 2 ? 1 : 0) }))
    expect(testedCounts(of)).toEqual({ tested: 1, seen: 0, rules: 3 })
    const checked = { verdict: 'agrees', codeChanged: false } as unknown as NonNullable<FeatureRuleView['codeCheck']>
    expect(codeCounts(of.map((r) => ({ ...r, codeCheck: checked })))).toEqual({ agree: 3, checked: 3 })
  })
})
