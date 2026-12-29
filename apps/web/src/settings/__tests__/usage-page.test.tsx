/** Usage and plan: what the table of a period is called, which a screen reader reads first. */
import { describe, expect, test } from 'bun:test'
import { render, textOf } from '../../specs/__tests__/fixtures'
import { MetersTable } from '../pages/UsagePage'

const summary = (start: string, end: string) => ({ period: { start, end }, meters: [{ meter: 'members.count', quantity: 4, limit: 50, percent: 8 }] }) as never

describe('the table of a period', () => {
  test('is named by its days, not "this period" for an earlier one', () => {
    const text = textOf(render(<MetersTable summary={summary('2026-11-01', '2026-11-30')} personal={false} />))
    expect(text).toContain("Usage from Nov 1, 2026 to Nov 30, 2026 against the plan's limits")
    expect(text).not.toContain('this period')
  })

  test('QAL: a model without a price: the row names it, and a cost of nothing but such models is not known', () => {
    const cost = (used: number, withoutPrice?: string[]) =>
      textOf(render(<MetersTable summary={{ period: { start: '2026-11-01', end: '2026-11-30' }, meters: [{ meter: 'ai.cost_estimate_microusd', used, limitKey: null, limit: null, percent: null, ...(withoutPrice ? { withoutPrice } : {}) }] } as never} personal={false} />))
    expect(cost(0)).toContain('$0.00 (estimate)')
    expect(cost(0)).not.toContain('no price')
    expect(cost(0, ['own-large'])).toContain('Not known')
    expect(cost(0, ['own-large'])).toContain('What own-large did is not in it')
    expect(cost(0, ['own-large'])).not.toContain('$0.00 (estimate)')
    expect(cost(1_230_000, ['own-large', 'own-small'])).toContain('$1.23 (estimate)')
    expect(cost(1_230_000, ['own-large', 'own-small'])).toContain('What own-large and own-small did is not in it')
  })
})
