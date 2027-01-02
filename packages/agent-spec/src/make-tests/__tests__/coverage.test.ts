/** What no test touches, and what a test of a workflow surely reaches. */
import { describe, expect, test } from 'bun:test'
import { fixture, refundUntil } from '../../schema/__tests__/fixtures.ts'
import { type AgentPackage, type PackageTest, type Step, walkSteps, type Workflow } from '../../schema/index.ts'
import { makeTests, ruleRunner, surelyReached, untouched } from '../index.ts'
import { decidedNow } from '../rule-cases.ts'
import { rule } from './helpers.ts'

const pkg = fixture('refund')
const refund = pkg.workflows.refund!
const ids = (steps: Iterable<string>) => [...steps].sort()
const step = (id: string, more: object = {}): Step => ({ id, title: id, kind: 'agent', agent: 'a', ...more }) as unknown as Step
const end = (id: string, result = id): Step => step(id, { kind: 'end', result })
const reached = (steps: Step[], expected: PackageTest['expect'], answers?: PackageTest['answers']) => ids(surelyReached({ steps }, { expect: expected, answers }))

describe('the refund example', () => {
  test('its two tests by hand reach the end that they expect, and what stands before it', () => {
    const small = surelyReached(refund, pkg.tests['small-refund']!)
    expect(ids(small)).toEqual(ids(['read-letter', 'invoice', 'decide', 'allowed', 'book', 'booked']))
    // the one that is refused names the question to finance, which stands in what happens after a failure
    expect(ids(surelyReached(refund, pkg.tests['large-refund-refused']!))).toEqual(ids(['read-letter', 'invoice', 'decide', 'allowed', 'book', 'ask-finance']))
  })

  test('what is left: a branch, and the rows that no test of the rule decides with', () => {
    const found = untouched(pkg, Object.values(pkg.tests))
    expect(found.workflows).toEqual([{ id: 'refund', title: refund.title, isTouched: true, steps: [{ id: 'refused', title: 'No refund', kind: 'end' }] }])
    expect(found.rules).toEqual([{ id: 'refund-allowed', title: 'When a refund is allowed', isTouched: true, rows: ['paid', 'too-much', 'not-paid'].map((id) => ({ id, title: id })) }])
    expect([found.actions, found.agents]).toEqual([[], []])
    let steps = 0
    walkSteps(refund, () => void steps++)
    expect(found.all).toMatchObject({ rules: 1, rows: 3, workflows: 1, steps })
  })

  test('the made tests touch every row, and a package without tests is untouched', async () => {
    const made = (await makeTests(pkg)).flatMap(({ tests }) => tests)
    expect(untouched(pkg, made).rules).toEqual([])
    const nothing = untouched(pkg, [])
    expect([nothing.rules[0]!.isTouched, nothing.workflows[0]!.isTouched, nothing.actions.length, nothing.agents.length]).toEqual([false, false, 1, 1])
    expect(nothing.workflows[0]!.steps).toHaveLength(nothing.all.steps)
  })

  test('an event that comes in a test shows that its step was reached, and all that stands before it', () => {
    const flow = (id: string, steps: Step[]) => ({ ...refund, id, title: id, steps, on_failure: undefined }) as unknown as Workflow
    const [day, inner] = [flow('day', [step('look'), step('pay', { kind: 'workflow', workflow: 'inner' }), step('behind')]), flow('inner', [step('first'), step('paid', { kind: 'wait', event: 'paid' }), step('last')])]
    const left = (events: PackageTest['events']) => untouched({ ...pkg, workflows: { day, inner } }, [{ workflow: 'day', input: {}, expect: { state: 'waiting' }, events }]).workflows.map((one) => [one.id, one.steps.map(({ id }) => id)])
    expect(left([{ step: 'paid' }])).toEqual([['day', ['behind']], ['inner', ['last']]])
    expect(left(undefined)).toEqual([['day', ['pay', 'behind']], ['inner', ['first', 'paid', 'last']]])
  })

  test('what a person answers in a workflow that this one starts shows that both were there', () => {
    const flow = (id: string, steps: Step[]) => ({ ...refund, id, title: id, steps, on_failure: undefined }) as unknown as Workflow
    const start = (id: string, workflow: string, more: object = {}) => step(id, { kind: 'workflow', workflow, ...more })
    const day = flow('day', [step('look'), step('letters', { kind: 'each', steps: [start('one-letter', 'refund')] }), start('other', 'more', { when: 'input.x' }), step('sum-up', { kind: 'ask' })])
    const more = flow('more', [step('think'), step('sum-up', { kind: 'ask' })])
    const all: AgentPackage = { ...pkg, workflows: { refund, day, more } }
    const left = (answered: string[], expected: PackageTest['expect'] = { state: 'failed' }) => {
      const { workflows, rules, actions } = untouched(all, [{ workflow: 'day', input: {}, expect: expected, answers: answered.map((one) => ({ step: one, answer: 'yes' as const })) }])
      const steps: Record<string, string[]> = Object.fromEntries(workflows.map((one) => [one.id, one.steps.map(({ id }) => id)]))
      return { steps, rules: rules.filter(({ isTouched }) => !isTouched).length, actions: actions.length }
    }
    const [ofRefund, ofMore] = [untouched(all, []).workflows.find(({ id }) => id === 'refund')!.steps.map(({ id }) => id), ['think', 'sum-up']]
    expect(left([])).toEqual({ steps: { refund: ofRefund, day: ['letters', 'one-letter', 'other', 'sum-up'], more: ofMore }, rules: 1, actions: 1 })
    // the refund asks, so its letter was begun, and all that stands before the question
    expect(left(['ask-finance'])).toEqual({ steps: { refund: ['booked', 'refused'], day: ['other', 'sum-up'], more: ofMore }, rules: 0, actions: 0 })
    // two of them have a question of this name
    expect(left(['sum-up'])).toEqual(left([]))
    // the steps that a test reaches by itself stay as they were
    expect(left(['ask-finance'], { state: 'done' })).toEqual({ steps: { refund: ['booked', 'refused'], day: ['other'], more: ofMore }, rules: 0, actions: 0 })
  })

  test('tests of things that are gone touch nothing', () => {
    const gone = { input: {}, expect: { state: 'done' } } as const
    expect(untouched(pkg, [{ ...gone, workflow: 'constructor' }, { ...gone, rule: 'constructor' }, { ...gone, action: 'gone' }])).toEqual(untouched(pkg, []))
  })
})

describe('what a test surely reaches', () => {
  test('only the first step, when it expects nothing that says more', () => {
    expect(reached([step('a'), step('b'), end('c')], { state: 'failed' })).toEqual(['a'])
    expect(reached([step('a'), step('b', { after: [] }), step('c')], { state: 'failed' })).toEqual(['a', 'b'])
  })

  test('everything before the end, by "after" and not by the place in the list', () => {
    const list = [step('a'), step('b', { after: ['a'] }), step('beside', { after: ['a'] }), end('done')]
    list[3] = { ...list[3]!, after: ['b'] } as Step
    expect(reached(list, { result: 'done' })).toEqual(['a', 'b', 'done'])
  })

  test('two ends with one result: only what both need', () => {
    const choose = step('which', { kind: 'choose', branches: [{ id: 'x', title: 'x', when: '${true}', steps: [step('in-x'), end('end-x', 'ok')] }, { id: 'y', title: 'y', when: '${true}', steps: [end('end-y', 'ok')] }] })
    expect(reached([step('a'), choose], { result: 'ok' })).toEqual(['a', 'which'])
  })

  test('a branch that ends does not come back, so the step behind it needs the other one', () => {
    const choose = step('which', { kind: 'choose', branches: [{ id: 'x', title: 'x', when: '${true}', steps: [end('end-x', 'no')] }], otherwise: { steps: [step('other')] } })
    expect(reached([choose, end('z', 'yes')], { result: 'yes' })).toEqual(['other', 'which', 'z'])
    // without "otherwise" nobody may have been there
    const { otherwise: _, ...open } = choose as Step & { otherwise: unknown }
    expect(reached([open as Step, end('z', 'yes')], { result: 'yes' })).toEqual(['which', 'z'])
  })

  test('all branches side by side, but not when they may fail; a list may be empty; a step with a condition may be left out', () => {
    const beside = (more = {}) => step('both', { kind: 'parallel', branches: [{ id: 'x', title: 'x', steps: [step('x1'), step('x2')] }, { id: 'y', title: 'y', steps: [step('y1')] }], ...more })
    expect(reached([beside(), end('z')], { result: 'z' })).toEqual(['both', 'x1', 'x2', 'y1', 'z'])
    expect(reached([beside({ on_failure: 'continue' }), end('z')], { result: 'z' })).toEqual(['both', 'z'])
    expect(reached([step('each', { kind: 'each', steps: [step('one')] }), step('again', { kind: 'repeat', steps: [step('twice')] }), step('maybe', { when: '${input.x}' }), end('z')], { result: 'z' })).toEqual(['again', 'each', 'twice', 'z'])
  })

  test('an action that has to happen, one that must not, and a run that is done without an end', () => {
    const list = [step('a'), step('pay', { kind: 'action', action: 'pay' }), step('after')]
    expect(reached(list, { actions: [{ action: 'pay', times: 1 }] })).toEqual(['a', 'pay'])
    expect(reached(list, { actions: [{ action: 'pay', times: 0 }] })).toEqual(['a'])
    expect(reached(list, { state: 'done' })).toEqual(['a', 'after', 'pay'])
    expect(reached([...list, end('z')], { state: 'done' })).toEqual(['a'])
  })

  test('steps that wait for each other do not hang', () => {
    expect(reached([step('a', { after: ['b'] }), step('b', { after: ['a'] }), end('z')], { result: 'z' })).toEqual(['a', 'b', 'z'])
  })
})

describe('a test of a rule runs without a Runtime', () => {
  const pays = refundUntil('2027-12-31').rules['refund-allowed']!
  const run = ruleRunner({ rules: { 'refund-allowed': pays, person: rule({ id: 'person', input: { type: 'object', properties: {} }, decided_by: 'role:finance-head' } as unknown as Parameters<typeof rule>[0]) } })
  const of = (input: PackageTest['input'], expected: PackageTest['expect'], more: Partial<PackageTest> = {}) => run({ rule: 'refund-allowed', input, expect: expected, ...more })
  const paid = { amount: '10.00', status: 'paid' }
  test('passed, failed and could not run, with the row and a reason', () => {
    expect(of(paid, { output: ['${output.allowed} == true'] })).toEqual({ result: 'passed', message: null, row: 'paid', output: { allowed: true, reason: 'The invoice is paid.' } })
    expect(of(paid, { output: ['${output.allowed} == true', '${output.reason} == \'x\''] })).toMatchObject({ result: 'failed', message: "${output.reason} == 'x' is not true.", row: 'paid' })
    expect(of({ amount: 'ten', status: 'paid' }, { output: ['${output.allowed} == true'] })).toMatchObject({ result: 'failed', row: null, output: null })
    expect(of({ amount: 'ten', status: 'paid' }, { state: 'failed' }).result).toBe('passed')
    expect(of(paid, { state: 'failed' })).toMatchObject({ result: 'failed', message: 'The rule decides, and it should not.' })
    expect(of(paid, { output: ['${output.nothing} == 1'] }).result).toBe('could_not_run')
    // the input is there too, as in a test of a workflow
    expect(of(paid, { output: ["${input.status} == 'paid' and ${output.allowed}"] }).result).toBe('passed')
    expect(of(paid, { output: ['decimal(${input.amount}) > 10'] })).toMatchObject({ result: 'failed', message: 'decimal(${input.amount}) > 10 is not true.' })
    expect(of(paid, { result: 'booked' }).result).toBe('could_not_run')
    expect(of(paid, { state: 'done' }, { rule: 'gone' })).toMatchObject({ result: 'could_not_run', message: 'There is no rule "gone" any more.' })
    expect(of({}, { state: 'done' }, { rule: 'person' }).result).toBe('could_not_run')
  })
  test('outside of its days it decides nothing, as in a run, and without a day the first one counts', () => {
    const yes: PackageTest['expect'] = { state: 'done', output: ['${output.allowed} == true'] }
    const late = 'It held until 2027-12-31, and it is 2028-01-01.'
    for (const at of [undefined, '2027-01-01T00:00:00Z', '2027-12-31T23:59:59Z', '2028-01-01T00:30:00+02:00']) expect(of(paid, yes, { at }).result).toBe('passed')
    expect(of(paid, yes, { at: '2028-01-01T00:00:00Z' })).toEqual({ result: 'failed', message: late, row: null, output: null })
    expect(of(paid, { output: yes.output }, { at: '2028-01-01T00:00:00Z' })).toEqual({ result: 'failed', message: late, row: null, output: null })
    expect(of(paid, { state: 'failed' }, { at: '2026-12-31T23:59:59Z' }).result).toBe('passed')
  })
  test('decides also when nobody has approved it yet: its tests are for the person who is to approve it', () => {
    const draft = ruleRunner({ rules: { 'refund-allowed': { ...pays, state: 'draft' } } })
    expect(draft({ rule: 'refund-allowed', input: paid, expect: { output: ['${output.allowed} == true'] } }).result).toBe('passed')
  })
})

test('10,000 tests of a rule and a workflow of 500 steps take a few seconds', () => {
  const many = Array.from({ length: 10_000 }, (_, index) => ({ rule: 'refund-allowed', input: { amount: `${index}.00`, status: 'paid' }, at: '2027-02-01T12:00:00Z', expect: { output: ['${output.allowed} == true'] } }))
  const long: Workflow = { ...refund, id: 'long', steps: [...Array.from({ length: 499 }, (_, index) => step(`s${index}`)), end('z')] }
  const large: AgentPackage = { ...pkg, workflows: { ...pkg.workflows, long } }
  const started = performance.now()
  const found = untouched(large, [...many, ...Array.from({ length: 200 }, () => ({ workflow: 'long', input: {}, expect: { result: 'z' } }))])
  expect(performance.now() - started).toBeLessThan(10_000)
  expect(found.workflows.map(({ id }) => id)).toEqual(['refund'])
}, 30_000)

test('a case that was made before is compared with what the rule does on its day: outside of its days nothing', () => {
  const pays = refundUntil('2027-12-31').rules['refund-allowed']!
  const now = (at: string) => decidedNow(pays, { amount: '10.00', status: 'paid' }, at)
  for (const at of ['2027-01-01T12:00:00Z', '2027-12-31T12:00:00Z']) expect(now(at)).toMatchObject({ state: 'done' })
  for (const at of ['2026-12-31T12:00:00Z', '2028-01-01T12:00:00Z']) expect(now(at)).toEqual({ state: 'failed' })
  // what a person decides, no program can say, on no day
  const asks = rule({ id: 'asks', input: { type: 'object', properties: {} }, decided_by: 'role:finance-head' } as unknown as Parameters<typeof rule>[0])
  for (const at of ['1999-01-01T12:00:00Z', '2027-06-01T12:00:00Z', '2999-01-01T12:00:00Z']) expect(decidedNow(asks, {}, at)).toBeNull()
})
