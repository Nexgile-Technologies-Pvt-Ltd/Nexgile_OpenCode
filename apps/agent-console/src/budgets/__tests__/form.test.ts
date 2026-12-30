import { expect, test } from 'bun:test'
import { type BudgetDraft, closes, draftOf, EMPTY_DRAFT, FOR_IN_FORM, newName, valueOf } from '../form.ts'
import { AT_END, type OwnBudget, PER, WHAT } from '../words.ts'

/** As the Runtime takes it (docs/agents/budgets.md). `e2e/budgets.e2e.ts` sends every kind to it. */
const BUDGET_ID = /^[a-z0-9][a-z0-9-]{0,63}$/
const draft = (more: Partial<BudgetDraft> = {}): BudgetDraft => ({ ...EMPTY_DRAFT, amount: '20', ...more })

test('every budget that the form can make has one limit, and names a package or an agent only where it is for one', () => {
  let count = 0
  const single = { one_person: { for: 'person', person: 'p-1' }, one_key: { for: 'access_key', key: 'p-1' } }
  for (const whom of FOR_IN_FORM) for (const per of PER) for (const what of WHAT) for (const atEnd of AT_END) {
    const made = valueOf(draft({ for: whom, per, what, atEnd, package: 'refunds', agent: 'refunds/clerk', whose: { id: 'p-1', name: 'Ada' } }))
    const value = 'value' in made ? made.value : null
    expect<unknown>(value).toEqual({ ...(whom === 'one_person' || whom === 'one_key' ? single[whom] : { for: whom }), per, atEnd, [what]: what === 'money' ? '20' : 20, ...(what !== 'runs' && atEnd !== 'warn' && { asks: 'calls' }), ...(whom === 'package' && { package: 'refunds' }), ...(whom === 'agent' && { package: 'refunds', agent: 'clerk' }) })
    expect(newName(value!, new Set())).toMatch(BUDGET_ID)
    count++
  }
  expect(count).toBe(8 * 7 * 3 * 4)
})

test('what is missing is said at its field', () => {
  expect(valueOf(draft({ for: 'package', amount: '' }))).toEqual({ problems: { package: 'budgets.form.package.missing', amount: 'budgets.form.amount.missing' } })
  expect(valueOf(draft({ for: 'agent' }))).toEqual({ problems: { agent: 'budgets.form.agent.missing' } })
  expect(valueOf(draft({ amount: '1.500' }))).toEqual({ problems: { amount: 'inbox.field.unclear' } })
  expect(valueOf(draft({ amount: '1.5', what: 'runs' }))).toEqual({ problems: { amount: 'budgets.form.amount.whole' } })
  // what was chosen for another kind of budget before does not go along
  expect(valueOf(draft({ package: 'refunds', agent: 'refunds/clerk' }))).toEqual({ value: { for: 'area', per: 'day', money: '20', atEnd: 'wait', asks: 'calls' } })
  expect([valueOf(draft({ for: 'one_person' })), valueOf(draft({ for: 'one_key' }))]).toEqual([{ problems: { whose: 'budgets.form.person.missing' } }, { problems: { whose: 'budgets.form.key.missing' } }])
  expect(valueOf(draft({ says: 'x'.repeat(201) }))).toEqual({ problems: { says: 'budgets.form.says.long' } })
  expect(valueOf(draft({ isTelling: true, roles: [], people: ' ' }))).toEqual({ problems: { who: 'alerts.form.who.missing' } })
  expect(valueOf(draft({ isTelling: true, people: 'olivia' }))).toEqual({ problems: { people: 'alerts.form.people.wrong' } })
})

test('zero closes: it needs a reason, refuses whatever was chosen before, and tells nobody', () => {
  expect([closes(draft({ amount: '0' })), closes(draft({ amount: '0,00' })), closes(draft({ amount: '' })), closes(draft())]).toEqual([true, true, false, false])
  expect(valueOf(draft({ amount: '0' }))).toEqual({ problems: { says: 'budgets.form.says.missing' } })
  expect(valueOf(draft({ amount: '0', what: 'runs', says: ' Ask your lead. ', isTelling: true, atEnd: 'slow' }))).toEqual({ value: { for: 'area', per: 'day', runs: 0, atEnd: 'refuse', says: 'Ask your lead.' } })
})

test('what people read and whom it tells go along, and only where they mean something', () => {
  expect(valueOf(draft({ says: 'Ask your lead.', isTelling: true, people: 'olivia@example.test, ada@example.test' }))).toEqual({ value: { for: 'area', per: 'day', money: '20', atEnd: 'wait', asks: 'calls', says: 'Ask your lead.', tell: { roles: ['administrator'], people: ['olivia@example.test', 'ada@example.test'] } } })
  // one that only warns holds nobody back, so nobody reads why
  expect(valueOf(draft({ says: 'Ask your lead.', atEnd: 'warn', asksCalls: false }))).toEqual({ value: { for: 'area', per: 'day', money: '20', atEnd: 'warn' } })
  expect(valueOf(draft({ asksCalls: false }))).toEqual({ value: { for: 'area', per: 'day', money: '20', atEnd: 'wait', asks: 'starts' } })
})

test('a new budget gets a name that says what it is, and never one that a budget had before', () => {
  const taken = new Set(['help-desk-clerk-day', 'help-desk-clerk-day-2'])
  const value = { for: 'agent', package: 'help-desk', agent: 'clerk', per: 'day' } as const
  expect([newName(value, new Set()), newName(value, taken), newName({ ...value, per: 'month' }, taken)]).toEqual(['help-desk-clerk-day', 'help-desk-clerk-day-3', 'help-desk-clerk-month'])
  expect((['area', 'other_packages', 'person', 'access_key'] as const).map((whom) => newName({ for: whom, per: 'week' }, new Set()))).toEqual(['area-week', 'other-packages-week', 'each-person-week', 'each-key-week'])
  expect([newName({ for: 'person', person: 'p-1', per: 'any_24_hours' }, new Set()), newName({ for: 'access_key', key: 'k-1', per: 'hour' }, new Set(['one-key-hour']))]).toEqual(['one-person-any-24-hours', 'one-key-hour-2'])
  const long = { for: 'agent', package: 'p'.repeat(60), agent: 'a'.repeat(60), per: 'month' } as const
  const names = new Set<string>()
  for (let i = 0; i < 12; i++) names.add(newName(long, names))
  expect(names.size).toBe(12)
  for (const name of names) expect(name).toMatch(BUDGET_ID)
  expect(newName({ for: 'package', package: 'Big_Package.v2', per: 'day' }, new Set())).toMatch(BUDGET_ID)
})

test('to change a budget, the form begins with what holds', () => {
  const budget = { for: 'agent', package: 'desk', agent: 'clerk', whose: null, what: 'tokens', per: 'week', atEnd: 'refuse', asks: 'starts', says: null, tell: null } as OwnBudget
  expect(valueOf(draftOf(budget, '30000'))).toEqual({ value: { for: 'agent', package: 'desk', agent: 'clerk', per: 'week', tokens: 30_000, atEnd: 'refuse', asks: 'starts' } })
  const ofOne = { ...budget, for: 'person', package: null, agent: null, whose: { id: 'p-1', name: null }, per: 'any_7_days', asks: 'calls', says: 'Ask your lead.', tell: { roles: [], people: ['olivia@example.test'] } } as OwnBudget
  expect(valueOf(draftOf(ofOne, '5'))).toEqual({ value: { for: 'person', person: 'p-1', per: 'any_7_days', tokens: 5, atEnd: 'refuse', asks: 'calls', says: 'Ask your lead.', tell: { people: ['olivia@example.test'] } } })
})
