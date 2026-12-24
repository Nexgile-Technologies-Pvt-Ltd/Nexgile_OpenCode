import { describe, expect, test } from 'bun:test'
import { LostRuleLinks, lostRuleLinks, type RuleLink } from '../LostRuleLinks'
import { render, textOf } from '../../__tests__/fixtures'

const link = (id: string, title: string, landedAt: string | null = null): RuleLink => ({ feature: { id, title }, landedAt })
const links = [link('store', 'Store'), link('pay', 'Payments <b>'), link('store', 'Store'), link('store', 'Store', '2026-12-24T10:00:00.000Z')]

describe('taking a feature off a spec', () => {
  test('counts the links that go with it, but not one whose change is in the feature already', () => {
    expect(lostRuleLinks(links, ['store', 'pay'])).toEqual([])
    expect(lostRuleLinks(links, ['pay'])).toEqual([{ id: 'store', title: 'Store', count: 2 }])
    expect(lostRuleLinks(links, []).map((l) => l.count)).toEqual([2, 1])
  })

  test('the dialog says so before it is saved, and nothing while nothing is lost', () => {
    const html = render(<LostRuleLinks links={links} selected={[]} />)
    expect(textOf(html)).toContain('2 links between criteria of this spec and rules of “Store” are removed')
    expect(textOf(html)).toContain('1 link between a criterion of this spec and a rule of “Payments <b>” is removed')
    expect(render(<LostRuleLinks links={links} selected={['store', 'pay']} />)).not.toContain('data-lost-rule-links')
  })
})
