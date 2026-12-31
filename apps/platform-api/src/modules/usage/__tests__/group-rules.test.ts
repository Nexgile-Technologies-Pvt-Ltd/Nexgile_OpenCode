/** CTL-2: which budget counts for somebody in groups (docs/cloud/budgets.md, "Groups"): the largest value for each person, the one group whose shared budget holds, and what was given on top. */
import { describe, expect, test } from 'bun:test'
import type { BudgetPeriod, BudgetShare, BudgetWork } from '@nexgile/platform-client'
import { budgetsFor, largestEach, ownBudgets, raisedBy, toMicro, type BudgetRow, type GroupBudgetRow, type MoreRules, type Raise } from '../budget-rules.ts'
import { countsIn, type GroupOf } from '../spend-groups.ts'

const day = (n: number) => new Date(Date.UTC(2026, 9, n))
const group = (id: string, made = 1): GroupOf => ({ id, name: `Group ${id}`, fromDirectory: false, createdAt: day(made) })
const of = (groupId: string, share: BudgetShare, amountUsd: number, over: { made?: number; period?: BudgetPeriod; work?: BudgetWork } = {}): GroupBudgetRow => ({
  id: `${groupId}-${share}-${over.work ?? 'all'}-${over.period ?? 'day'}`, groupId, share, work: over.work ?? 'all', period: over.period ?? 'day', amount: toMicro(amountUsd), warnPercent: 80, version: 1, ownerId: null, createdAt: day(over.made ?? 1), updatedAt: day(1),
})
const row = (scope: BudgetRow['scope'], amountUsd: number | null, over: Partial<BudgetRow> = {}): BudgetRow => ({ id: scope, scope, userId: null, work: 'all', period: 'day', amount: amountUsd === null ? null : toMicro(amountUsd), warnPercent: 80, version: 1, updatedAt: day(1), ...over })
const raise = (over: Partial<Raise>): Raise => ({ scope: 'person', userId: 'mia', groupId: null, work: 'all', period: 'day', microusd: toMicro(20), ...over })
const more = (groups: GroupBudgetRow[], place: GroupOf[], over: Partial<MoreRules> = {}): MoreRules => ({ groups, raises: [], place: { groups: place, counts: countsIn(place, groups, null) }, ...over })
const amounts = (rows: BudgetRow[]) => rows.map((b) => [b.scope, b.group?.id ?? null, b.amount === null ? null : b.amount / 1e6])

describe('the largest value for each person', () => {
  test('of all of their groups, compared by day whatever the period is; of two that are the same the older one', () => {
    const groups = [of('a', 'each', 10), of('b', 'each', 100, { period: 'week' }), of('c', 'each', 400, { period: 'month' }), of('d', 'each', 1000)]
    expect(largestEach(groups, [group('a'), group('b'), group('c')], 'all')?.groupId).toBe('b')
    expect(largestEach(groups, [group('a'), group('c')], 'all')?.groupId).toBe('c')
    expect(largestEach(groups, [group('a')], 'all')?.groupId).toBe('a')
    expect(largestEach(groups, [], 'all')).toBeNull()
    expect(largestEach(groups, [group('a')], 'chat')).toBeNull()
    expect(largestEach([of('a', 'each', 10, { made: 3 }), of('b', 'each', 10, { made: 2 })], [group('a'), group('b')], 'all')?.groupId).toBe('b')
    // a shared amount is no value for each
    expect(largestEach([of('a', 'shared', 10)], [group('a')], 'all')).toBeNull()
  })

  test('it stands in place of what everybody has, also when it is smaller; an exception goes before both; other kinds of work keep theirs', () => {
    const rows = [row('organization', 2000), row('each_person', 25), row('each_person', 5, { id: 'chat', work: 'chat' }), row('person', 60, { userId: 'eddie' })]
    const rules = more([of('a', 'each', 10)], [group('a')])
    expect(amounts(ownBudgets(rows, 'mia', rules))).toEqual([['organization', null, 2000], ['each_person', null, 5], ['each_person', 'a', 10]])
    expect(amounts(budgetsFor(rows, 'mia', 'thread', rules))).toEqual([['organization', null, 2000], ['each_person', 'a', 10]])
    expect(amounts(ownBudgets(rows, 'eddie', rules))).toEqual([['organization', null, 2000], ['each_person', null, 5], ['person', null, 60]])
    // an exception without a limit is one too
    expect(amounts(ownBudgets([row('person', null, { userId: 'mia' })], 'mia', rules))).toEqual([['person', null, null]])
    expect(amounts(ownBudgets(rows, null, rules))).toEqual([['organization', null, 2000]])
  })
})

describe('the one group whose shared budget holds', () => {
  const groups = [group('a', 1), group('b', 2), group('c', 3)]
  test('the chosen one, while the person is in it; else the oldest shared budget, the oldest value for each, the oldest group', () => {
    const budgets = [of('c', 'shared', 10, { made: 5 }), of('b', 'shared', 10, { made: 7 }), of('a', 'each', 10, { made: 1 })]
    expect(countsIn(groups, budgets, null)?.id).toBe('c')
    expect(countsIn(groups, budgets, 'a')?.id).toBe('a')
    // who left the chosen group counts as if nobody had chosen
    expect(countsIn(groups.slice(1), budgets, 'a')?.id).toBe('c')
    expect(countsIn(groups.slice(0, 2), [of('b', 'each', 10, { made: 9 })], null)?.id).toBe('b')
    expect(countsIn([group('z', 2), group('y', 1)], [], null)?.id).toBe('y')
    expect(countsIn([group('z', 1), group('y', 1)], [], null)?.id).toBe('y')
    expect(countsIn([], budgets, 'a')).toBeNull()
  })
  test('a new shared budget of another group moves nobody who counts in one already', () => {
    const before = [of('b', 'shared', 10, { made: 5 })]
    expect(countsIn(groups, before, null)?.id).toBe('b')
    expect(countsIn(groups, [...before, of('a', 'shared', 10, { made: 6 }), of('c', 'shared', 10, { made: 7, period: 'month' })], null)?.id).toBe('b')
  })
  test('it holds besides what the person has, for the kind of work that it is for', () => {
    const rules = more([of('a', 'shared', 100), of('a', 'shared', 30, { work: 'chat' }), of('b', 'shared', 7, { made: 2 })], [group('a'), group('b')])
    expect(amounts(budgetsFor([row('each_person', 25)], 'mia', 'chat', rules))).toEqual([['each_person', null, 25], ['group', 'a', 100], ['group', 'a', 30]])
    expect(amounts(budgetsFor([row('each_person', 25)], 'mia', 'thread', rules))).toEqual([['each_person', null, 25], ['group', 'a', 100]])
    expect(ownBudgets([], 'mia', rules)[0]!.group?.name).toBe('Group a')
  })
})

describe('what was given on top', () => {
  const each = row('each_person', 25)
  test('is added to that budget of that person, group or organisation, and all of them together', () => {
    expect(raisedBy(each, 'mia', [raise({}), raise({ microusd: toMicro(5) })])).toMatchObject({ amount: toMicro(50), raised: toMicro(25) })
    for (const other of [raise({ userId: 'eddie' }), raise({ work: 'chat' }), raise({ period: 'month' }), raise({ scope: 'organization' }), raise({ scope: 'group', groupId: 'a' })]) expect(raisedBy(each, 'mia', [other])).toBe(each)
    const shared: BudgetRow = { ...row('group', 100), group: { id: 'a', name: 'A', ownerId: null } }
    expect(raisedBy(shared, 'mia', [raise({ scope: 'group', groupId: 'a', userId: 'eddie' })])).toMatchObject({ amount: toMicro(120) })
    expect(raisedBy(shared, 'mia', [raise({ scope: 'group', groupId: 'b' }), raise({})])).toBe(shared)
    expect(raisedBy(row('organization', 10), null, [raise({ scope: 'organization' })])).toMatchObject({ amount: toMicro(30) })
  })
  test('of an exception it is for the person whose exception it is; one without a limit stays without', () => {
    const exception = row('person', 60, { userId: 'mia' })
    expect(raisedBy(exception, 'mia', [raise({})])).toMatchObject({ amount: toMicro(80) })
    expect(raisedBy(exception, 'eddie', [raise({ userId: 'eddie' })])).toBe(exception)
    const none = row('person', null, { userId: 'mia' })
    expect(raisedBy(none, 'mia', [raise({})])).toBe(none)
  })
  test('it follows the person into the value of another group, so nobody asks twice for the same day', () => {
    const rules = more([of('a', 'each', 10)], [group('a')], { raises: [raise({})] })
    expect(amounts(ownBudgets([row('each_person', 25)], 'mia', rules))).toEqual([['each_person', 'a', 30]])
  })
})
