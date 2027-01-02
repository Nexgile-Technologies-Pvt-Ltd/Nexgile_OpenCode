/** The example "refund": its cases without a model, and what they find. */
import { describe, expect, test } from 'bun:test'
import type { Action, AgentPackage, PackageTest, Rule } from '../../schema/index.ts'
import { TestSchema } from '../../schema/index.ts'
import { refundUntil } from '../../schema/__tests__/fixtures.ts'
import { isChangedByHand, makeTests, oldTests, remakeTests } from '../index.ts'
import { failure } from './helpers.ts'

const pkg = refundUntil('2027-12-31')
const made = await makeTests(pkg)
const testsOf = (entry: string) => made.find((one) => one.entry === entry)!.tests
const [ofRule, ofAction] = [testsOf('rule:refund-allowed'), testsOf('action:book-refund')]
const withTests = (tests: readonly PackageTest[], more: Partial<AgentPackage> = {}): AgentPackage => ({ ...pkg, tests: { ...pkg.tests, ...Object.fromEntries(tests.map((one) => [one.id, one])) }, ...more })
const amount = (value: string) => (one: PackageTest) => one.input.amount === value

describe('the cases of the refund example', () => {
  test('at least 25 from its rules, each with an input of its own, and each fits the format', () => {
    const all = [...ofRule, ...ofAction]
    expect(ofRule.length).toBeGreaterThanOrEqual(25)
    expect(ofAction.length).toBeGreaterThanOrEqual(20)
    expect(new Set(all.map(({ id }) => id)).size).toBe(all.length)
    expect(new Set(all.map(({ rule = '', input, at, answers }) => JSON.stringify([rule, input, at, answers]))).size).toBe(all.length)
    for (const one of all) expect(TestSchema.safeParse(one).error?.issues ?? []).toEqual([])
  })

  test('the rule itself passes all of its cases', () => {
    for (const one of ofRule) expect([one.title, failure(pkg.rules['refund-allowed']!, one)]).toEqual([one.title, null])
  })

  test('exactly at the limit, one cent below and above, for each status', () => {
    for (const value of ['4999.99', '5000.00', '5000.01', '0.00', '-0.01']) expect(ofRule.filter(amount(value)).map(({ input }) => input.status).sort()).toEqual(['open', 'paid', 'refunded'])
    const allowed = (value: string) => ofRule.find((one) => amount(value)(one) && one.input.status === 'paid')!.expect.output![0]
    expect([allowed('4999.99'), allowed('5000.00'), allowed('5000.01')]).toEqual(['${output.allowed} == true', '${output.allowed} == true', '${output.allowed} == false'])
  })

  test('each row, a missing value, a choice that does not exist', () => {
    for (const { id } of pkg.rules['refund-allowed']!.table!.rows) expect(ofRule.some(({ description }) => description!.startsWith(`The row "${id}" decides.`))).toBe(true)
    expect(ofRule.filter(({ at, expect: { state } }) => at === '2027-01-15T12:00:00Z' && state === 'failed').map(({ input }) => input)).toEqual([{ status: 'open' }, { amount: '2500.00', status: 'something else' }, { amount: '2500.00' }])
  })

  test('the same input on the first and the last day on which the rule holds, and on the days around them, on which it decides nothing', () => {
    const days = ofRule.filter(({ at }) => at !== '2027-01-15T12:00:00Z')
    expect(days.map(({ at, title, expect: { state } }) => [at, title.split(', ').at(-1), state])).toEqual([
      ['2026-12-31T12:00:00Z', 'a day too early', 'failed'], ['2027-01-01T12:00:00Z', 'on the first day', 'done'], ['2027-12-31T12:00:00Z', 'on the last day', 'done'], ['2028-01-01T12:00:00Z', 'a day too late', 'failed'],
    ])
    expect(new Set(days.map(({ input }) => JSON.stringify(input))).size).toBe(1)
    expect(days.map(({ description }) => description!.split('. ')[0])).toEqual(['The rule does not hold yet, so it decides nothing.', 'The row "not-paid" decides', 'The row "not-paid" decides', 'The rule does not hold any more, so it decides nothing.'])
  })

  test('the approval, the limit and the days of the action', () => {
    const states = (value: string) => ofAction.filter((one) => amount(value)(one) && one.input.invoiceId === 'INV-1' && one.at === '2027-01-15T12:00:00Z').map(({ expect: { state, actions }, answers }) => [state, actions![0]!.times, answers?.[0]?.answer ?? null])
    expect(states('499.99')).toEqual([['done', 1, null]])
    expect(states('500.00')).toEqual([['done', 1, null]])
    expect(states('5000.00')).toEqual([['waiting', 0, null]])
    expect(states('5000.01')).toEqual([['failed', 0, 'yes']])
    expect(states('0.00')).toEqual([['failed', 0, null]])
    // a person answers just above the edge, because the invoice of the test by hand has to hold what is paid back
    expect(states('500.01')).toEqual([['waiting', 0, null], ['done', 1, 'yes'], ['failed', 0, 'no'], ['failed', 0, 'none']])
    expect(ofAction.filter(({ at }) => at !== '2027-01-15T12:00:00Z').map(({ at, expect: { state } }) => [at, state])).toEqual([['2026-12-31T12:00:00Z', 'failed'], ['2027-01-01T12:00:00Z', 'waiting']])
  })

  test('where a place has to be known, nothing went anywhere before in such a test: a person is asked about the first one, unless the package says that it is fine', async () => {
    const action = pkg.actions['book-refund']!
    const states = async (first?: string) => {
      const as_before = { to: ['${input.invoiceId}'], for: ['${run.caseId}'], within: '30d', ...(first && { first }) }
      const [found] = await makeTests({ ...pkg, actions: { 'book-refund': { ...action, approval: { ...action.approval, as_before } as Action['approval'] } } }, { only: ['action:book-refund'] })
      return found!.tests.filter((one) => amount('500.00')(one) && one.input.invoiceId === 'INV-1' && one.at === '2027-01-15T12:00:00Z').map(({ expect: { state }, answers }) => [state, answers?.[0]?.answer ?? null])
    }
    expect(await states()).toEqual([['waiting', null]])
    expect(await states('fine')).toEqual([['done', null]])
  })
  test('where small ones are added up, the edge is the sum from which a person is asked: nothing went out before in such a test', async () => {
    const action = pkg.actions['book-refund']!
    const in_parts = { sum_of: '${input.amount}', currency: 'EUR', over: '300.00', within: '30d', same: ['${input.invoiceId}'] }
    const [found] = await makeTests({ ...pkg, actions: { 'book-refund': { ...action, approval: { ...action.approval, in_parts } as Action['approval'] } } }, { only: ['action:book-refund'] })
    const states = (value: string) => found!.tests.filter((one) => amount(value)(one) && one.input.invoiceId === 'INV-1' && one.at === '2027-01-15T12:00:00Z').map(({ expect: { state }, answers }) => [state, answers?.[0]?.answer ?? null])
    expect(states('300.00')).toEqual([['done', null]])
    expect(states('300.01')).toContainEqual(['waiting', null])
    expect(states('499.99')).toContainEqual(['waiting', null])
  })
  test('whoever must not decide stands there by their address, and without one nobody is asked', async () => {
    const action = pkg.actions['book-refund']!
    const input = { ...action.input, properties: { ...action.input.properties, employee: { type: 'string' as const } }, required: [...action.input.required!, 'employee'] }
    const [found] = await makeTests({ ...pkg, actions: { 'book-refund': { ...action, input, approval: { ...action.approval, never_by: ['${input.employee}'] } as Action['approval'] } } }, { only: ['action:book-refund'] })
    const states = (value: string) => found!.tests.filter((one) => amount(value)(one) && one.at === '2027-01-15T12:00:00Z' && one.input.employee === 'person@example.test').map(({ expect: { state }, answers }) => [state, answers?.[0]?.answer ?? null])
    expect(states('500.00')).toEqual([['done', null]])
    expect(states('500.01')).toEqual([['waiting', null], ['done', 'yes'], ['failed', 'no'], ['failed', 'none']])
    // where a yes is needed, and no address is there
    for (const { input: { employee }, expect: { state }, answers } of found!.tests.filter((one) => amount('500.01')(one) && one.input.employee !== 'person@example.test')) expect([employee, state, answers]).toEqual([employee, 'failed', undefined])
  })
  test('only a case in which the action happens has a start, and it is the one of a test by hand', () => {
    for (const { expect: { state }, start } of ofAction) expect(start).toEqual(state === 'done' ? pkg.tests['small-refund']!.start : undefined)
  })

  test('without a test by hand the cases that change something are left out, and the notes say what is missing', async () => {
    const [action] = await makeTests({ ...pkg, tests: {} }, { only: ['action:book-refund'] })
    expect(action!.tests.every(({ expect: { state } }) => state !== 'done')).toBe(true)
    expect(action!.tests.length).toBeGreaterThan(10)
    expect(action!.notes.join(' ')).toContain('Write one test by hand with "action: book-refund" and "start"')
  })

  test('the same package gives the same tests', async () => {
    expect(await makeTests(structuredClone(pkg))).toEqual(made)
  })
})

describe('a rule changes', () => {
  const changed = (change: (rule: Rule) => void): AgentPackage => {
    const rule = structuredClone(pkg.rules['refund-allowed']!)
    change(rule)
    return withTests([...ofRule, ...ofAction], { rules: { 'refund-allowed': rule } })
  }

  test('"less than" in place of "at most": the case at exactly 5000.00 fails, and making them again shows it', async () => {
    const wrong = changed((rule) => (rule.table!.rows[0]!.when.amount = { less: '5000.00' }))
    const failing = ofRule.filter((one) => failure(wrong.rules['refund-allowed']!, one) !== null)
    expect(failing.map(({ input }) => input)).toEqual([{ amount: '5000.00', status: 'paid' }])
    const { change, add, remove, made: again } = await remakeTests(wrong, { only: ['rule:refund-allowed'] })
    expect(change.map(({ before, after }) => [before.input, before.expect.state, after.expect.state])).toEqual([[{ amount: '5000.00', status: 'paid' }, 'done', 'failed']])
    expect([add, remove]).toEqual([[], []])
    expect(again[0]!.notes.join(' ')).toContain('With amount 5000.00, status paid the rule gives an error: No row of the table fits this case.')
  })

  test('the limit moves: its old edges go, with what the rule says about them now', async () => {
    const { add, remove } = await remakeTests(changed((rule) => {
      rule.table!.rows[0]!.when.amount = { at_most: '6000.00' }
      rule.table!.rows[1]!.when.amount = { more: '6000.00' }
    }), { only: ['rule:refund-allowed'] })
    expect(add.some(amount('6000.01'))).toBe(true)
    const gone = remove.find(({ test: one }) => one.input.amount === '5000.01' && one.input.status === 'paid')!
    expect(gone.now?.output).toContain('${output.allowed} == true')
    expect(remove.find(({ test: one }) => one.input.amount === '5000.00' && one.input.status === 'paid')!.now).toBeNull()
  })

  test('the tests of a changed rule are old, those of others and those by hand are not', async () => {
    expect(await oldTests(withTests([...ofRule, ...ofAction]))).toEqual([])
    const old = await oldTests(changed((rule) => (rule.table!.rows[0]!.then.reason = 'Paid.')))
    expect(old).toEqual([{ entry: 'rule:refund-allowed', tests: ofRule.map(({ id }) => id), why: 'changed' }])
    expect(await oldTests(changed((rule) => {
      rule.title = 'Another title'
      rule.table!.rows[0]!.note = 'A note'
      rule.owner = 'role:finance-lead'
    }))).toEqual([])
    expect((await oldTests(changed((rule) => (rule.state = 'draft')))).map(({ why }) => why)).toEqual(['not_approved'])
    expect((await oldTests(withTests(ofRule, { rules: {} }))).map(({ why }) => why)).toEqual(['gone'])
  })

  test('tests by hand stay, also one that was made and then changed by a person', async () => {
    const [first] = ofRule
    const { made_from: _, ...byHand } = { ...first!, title: 'My own', expect: { state: 'failed' as const } }
    const { add, change, remove } = await remakeTests({ ...withTests(ofRule), tests: { ...withTests(ofRule).tests, [byHand.id]: byHand } }, { only: ['rule:refund-allowed'] })
    expect([add, change, remove]).toEqual([[], [], []])
  })

  test('a made test that a person changed is theirs without any other sign, and they hear what the rule says now', async () => {
    const mine: PackageTest = { ...ofRule.find(amount('5000.01'))!, must: false }
    const others = ofRule.filter(({ id }) => id !== mine.id)
    const before = await remakeTests(withTests([...others, mine]), { only: ['rule:refund-allowed'] })
    expect([before.add, before.change, before.remove]).toEqual([[], [], []])
    expect(before.yours).toEqual([{ test: mine, now: null }])

    const rule = structuredClone(pkg.rules['refund-allowed']!)
    rule.table!.rows[1]!.then.allowed = true
    const { change, yours } = await remakeTests(withTests([...others, mine], { rules: { 'refund-allowed': rule } }), { only: ['rule:refund-allowed'] })
    expect(change.map(({ before: { id } }) => id)).not.toContain(mine.id)
    expect(yours.map(({ test: { id }, now }) => [id, now?.expect.output])).toEqual([[mine.id, expect.arrayContaining(['${output.allowed} == true'])]])
    // the marks of the program itself are no change by hand
    expect(await Promise.all([...ofRule, ...ofAction].map(isChangedByHand))).toEqual([...ofRule, ...ofAction].map(() => false))
  })

  test('while nobody has approved the change, its tests wait', async () => {
    const { remove, waiting } = await remakeTests(changed((rule) => (rule.state = 'draft')))
    expect([remove, waiting.map(({ id }) => id).sort()]).toEqual([[], ofRule.map(({ id }) => id).sort()])
    const gone = await remakeTests(withTests(ofRule, { rules: {} }))
    expect([gone.remove.length, gone.waiting]).toEqual([ofRule.length, []])
  })
})

describe('an entry that gives no cases says why', () => {
  const noteFor = async (action: Partial<Action> | null, rule: Partial<Rule> = {}): Promise<string> => {
    const entries = { actions: { 'book-refund': { ...pkg.actions['book-refund']!, ...action } as Action }, rules: { 'refund-allowed': { ...pkg.rules['refund-allowed']!, ...rule } as Rule } }
    const [found] = await makeTests({ ...pkg, ...entries }, { only: [action ? 'action:book-refund' : 'rule:refund-allowed'] })
    expect(found!.tests).toEqual([])
    return found!.notes.join(' ')
  }
  test('a draft, a rule of a person, a limit for each person', async () => {
    expect(await noteFor(null, { state: 'draft' })).toBe('Nobody has approved it yet.')
    expect(await noteFor(null, { state: 'outdated' })).toContain('its owner has to look at it first')
    expect(await noteFor(null, { table: undefined, decided_by: 'role:finance-lead' })).toContain('A person decides here (role:finance-lead)')
    expect(await noteFor({ limit: { sum_of: '${input.amount}', currency: 'EUR', max: '5000.00', per: 'day', for: 'person' } })).toContain('a limit for each person')
    expect(await noteFor({ valid: { from: '2020-01-01', until: '2020-12-31' } })).toContain('no day on which this action')
  })
})
