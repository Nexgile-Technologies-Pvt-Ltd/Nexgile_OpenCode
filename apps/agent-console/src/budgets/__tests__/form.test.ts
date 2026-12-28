import { expect, test } from 'bun:test'
import { type BudgetDraft, draftOf, EMPTY_DRAFT, newName, valueOf } from '../form.ts'
import { AT_END, FOR, type OwnBudget, PER, WHAT } from '../words.ts'

/** As the Runtime takes it (docs/agents/budgets.md). `e2e/budgets.e2e.ts` sends every kind to it. */
const BUDGET_ID = /^[a-z0-9][a-z0-9-]{0,63}$/
const draft = (more: Partial<BudgetDraft> = {}): BudgetDraft => ({ ...EMPTY_DRAFT, amount: '20', ...more })

test('every budget that the form can make has one limit, and names a package or an agent only where it is for one', () => {
  let count = 0
  for (const whom of FOR) for (const per of PER) for (const what of WHAT) for (const atEnd of AT_END) {
    const made = valueOf(draft({ for: whom, per, what, atEnd, package: 'refunds', agent: 'refunds/clerk' }))
    const value = 'value' in made ? made.value : null
    expect(value).toEqual({ for: whom, per, atEnd, [what]: what === 'money' ? '20' : 20, ...(whom === 'package' && { package: 'refunds' }), ...(whom === 'agent' && { package: 'refunds', agent: 'clerk' }) })
    expect(newName(value!, new Set())).toMatch(BUDGET_ID)
    count++
  }
  expect(count).toBe(6 * 3 * 3 * 3)
})

test('what is missing is said at its field', () => {
  expect(valueOf(draft({ for: 'package', amount: '' }))).toEqual({ problems: { package: 'budgets.form.package.missing', amount: 'budgets.form.amount.missing' } })
  expect(valueOf(draft({ for: 'agent' }))).toEqual({ problems: { agent: 'budgets.form.agent.missing' } })
  expect(valueOf(draft({ amount: '1.500' }))).toEqual({ problems: { amount: 'inbox.field.unclear' } })
  expect(valueOf(draft({ amount: '1.5', what: 'runs' }))).toEqual({ problems: { amount: 'budgets.form.amount.whole' } })
  // what was chosen for another kind of budget before does not go along
  expect(valueOf(draft({ package: 'refunds', agent: 'refunds/clerk' }))).toEqual({ value: { for: 'area', per: 'day', money: '20', atEnd: 'wait' } })
})

test('a new budget gets a name that says what it is, and never one that a budget had before', () => {
  const taken = new Set(['help-desk-clerk-day', 'help-desk-clerk-day-2'])
  const value = { for: 'agent', package: 'help-desk', agent: 'clerk', per: 'day' } as const
  expect([newName(value, new Set()), newName(value, taken), newName({ ...value, per: 'month' }, taken)]).toEqual(['help-desk-clerk-day', 'help-desk-clerk-day-3', 'help-desk-clerk-month'])
  expect((['area', 'other_packages', 'person', 'access_key'] as const).map((whom) => newName({ for: whom, per: 'week' }, new Set()))).toEqual(['area-week', 'other-packages-week', 'each-person-week', 'each-key-week'])
  const long = { for: 'agent', package: 'p'.repeat(60), agent: 'a'.repeat(60), per: 'month' } as const
  const names = new Set<string>()
  for (let i = 0; i < 12; i++) names.add(newName(long, names))
  expect(names.size).toBe(12)
  for (const name of names) expect(name).toMatch(BUDGET_ID)
  expect(newName({ for: 'package', package: 'Big_Package.v2', per: 'day' }, new Set())).toMatch(BUDGET_ID)
})

test('to change a budget, the form begins with what holds', () => {
  const budget = { for: 'agent', package: 'desk', agent: 'clerk', what: 'tokens', per: 'week', atEnd: 'refuse' } as OwnBudget
  expect(valueOf(draftOf(budget, '30000'))).toEqual({ value: { for: 'agent', package: 'desk', agent: 'clerk', per: 'week', tokens: 30_000, atEnd: 'refuse' } })
})
