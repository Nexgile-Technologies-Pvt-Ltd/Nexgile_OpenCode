/** OLD-3 in the Rules tab: what an agent said that read a rule beside its lines of code, at the rule and as a number of the document. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { CODE_VERDICTS, type FeatureRuleList, type FeatureRuleView, type RuleCodeCheck } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { codeCounts, RuleCodeState } from '../RuleCode'
import { RulesList } from '../RulesPanel'

const noop = () => {}
const EVIL = '<img src=x onerror=alert(1)>'
const PLACE = { orgSlug: 'acme-dev', projectKey: 'NEX' }
const check = (o: Partial<RuleCodeCheck> = {}): RuleCodeCheck => ({ verdict: 'agrees', says: 'It adds 5.00.', why: 'The amount is another one.', at: '2026-12-28T09:00:00.000Z', commit: 'abcdef0123456789', codeChanged: false, suggested: false, chosen: false, point: null, ...o })
const html = (o: Partial<RuleCodeCheck>, place: typeof PLACE | null = PLACE) => render(createElement(RuleCodeState, { check: check(o), place, date: (iso) => iso.slice(0, 10) }))
const said = (o: Partial<RuleCodeCheck>, place: typeof PLACE | null = PLACE) => textOf(html(o, place))

const rule = (n: number, codeCheck: RuleCodeCheck | undefined, o: Partial<FeatureRuleView> = {}): FeatureRuleView => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, ref: `REQ-PAY-00${n}`, text: `Rule ${n}.`, section: 'requirements', heading: 'Requirements', state: 'live', inText: true, certainty: null, decision: null, tests: null, ...(codeCheck ? { codeCheck } : {}), liveSince: null, liveSpec: null, changes: [], retired: null, ...o,
})
const list = (items: FeatureRuleView[]) => {
  const value: FeatureRuleList = { documentId: rule(99, undefined).id, items, counts: { live: items.length, changing: 0, retired: 0 }, certainty: null }
  return render(createElement(RulesList, { state: { status: 'ready', value }, filter: 'all', selectedRule: null, locale: 'en', hrefOf: () => null, onFilter: noop, onShow: noop, onRetry: noop, place: PLACE }))
}

describe('at a rule', () => {
  test('one that agrees has a mark, the day and the commit, and nothing to read about', () => {
    expect(said({})).toBe('✓ Agrees with the code Checked on 2026-12-28 at commit abcdef0.')
    expect(said({ commit: null })).toBe('✓ Agrees with the code Checked on 2026-12-28.')
  })
  test('any other one says what the code says and why, each with words of its own', () => {
    expect(said({ verdict: 'wrong' })).toBe('≠ The code says something else The code: It adds 5.00. The amount is another one. Checked on 2026-12-28 at commit abcdef0.')
    expect(said({ verdict: 'not_whole' })).toStartWith('≠ Something is missing in this rule')
    expect(said({ verdict: 'cannot_tell', says: '', why: '' })).toBe('? The code does not say whether this is right Checked on 2026-12-28 at commit abcdef0.')
    expect(new Set(CODE_VERDICTS.map((verdict) => said({ verdict }))).size).toBe(CODE_VERDICTS.length)
    // the symbol is not read out: the words say the same
    expect(html({ verdict: 'wrong' })).toContain('<span aria-hidden="true">≠</span>')
  })
  test('once its code is another one, what was said of the old code is gone', () => {
    expect(said({ verdict: 'wrong', codeChanged: true })).toBe('↻ The code changed since this rule was checked Checked on 2026-12-28 at commit abcdef0.')
    expect(html({ codeChanged: true })).toContain('data-rule-code="changed"')
  })
  test('says that new words wait, and which open point asks', () => {
    expect(said({ verdict: 'wrong', suggested: true })).toContain('New words that agree with the code wait in this document as a suggestion.')
    expect(html({ verdict: 'wrong', point: 7 })).toContain('href="/o/acme-dev/specs/NEX/open-points/OP-7"')
    expect(said({ verdict: 'wrong', point: 7 }, null)).toContain('OP-7 asks whether the rule or the code is right.')
    expect(html({ verdict: 'wrong', point: 7 }, null)).not.toContain('href')
  })
  test('a person who chose the words is said, beside what the agent said', () => {
    expect(said({ verdict: 'wrong', chosen: true })).toBe('≠ The code says something else The code: It adds 5.00. The amount is another one. A person read this and chose these words. Checked on 2026-12-28 at commit abcdef0.')
    const waits = said({ verdict: 'wrong', chosen: true, suggested: true })
    expect(waits).toContain('The words that a person chose wait in this document as a suggestion.')
    expect(waits).not.toContain('agree with the code')
    expect(waits).not.toContain('chose these words')
  })
  test('what an agent wrote is text', () => {
    expect(html({ verdict: 'wrong', says: EVIL, why: EVIL })).not.toContain('<img')
    expect(said({ verdict: 'wrong', says: EVIL })).toContain(EVIL)
  })
})

describe('in the tab', () => {
  test('the number counts the rules of the text that were read beside their code of now', () => {
    const items = [rule(1, check()), rule(2, check({ verdict: 'wrong' })), rule(3, check({ codeChanged: true })), rule(4, undefined), rule(5, check(), { inText: false })]
    expect(codeCounts(items)).toEqual({ agree: 1, checked: 2 })
    expect(textOf(list(items))).toContain('1 of 2 rules agree with the code.')
    expect(textOf(list([rule(1, check())]))).toContain('1 of 1 rule agrees with the code.')
  })
  test('nothing is said of a rule that nobody read, that left the text, or of a document without any', () => {
    expect(codeCounts([rule(1, undefined), rule(2, check({ codeChanged: true })), rule(3, check(), { inText: false })])).toBeNull()
    expect(list([rule(1, undefined), rule(2, check(), { inText: false })])).not.toMatch(/data-rules?-code/)
    expect([...list([rule(1, check()), rule(2, undefined), rule(3, check({ verdict: 'cannot_tell' }))]).matchAll(/data-rule-code="(\w+)"/g)].map((m) => m[1])).toEqual(['agrees', 'cannot_tell'])
  })
})
