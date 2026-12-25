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
})
