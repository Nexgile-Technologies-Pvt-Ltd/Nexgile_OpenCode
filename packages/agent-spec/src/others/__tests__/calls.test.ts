import { describe, expect, test } from 'bun:test'
import { checkPackage } from '../../check/index.ts'
import { good } from '../../check/__tests__/helpers.ts'
import { readPackage } from '../../files/index.ts'
import type { Agent, AgentPackage } from '../../schema/index.ts'
import { ASKED_STEP, askedAgentOf, askedWorkflowId, calledName, callsFrom, levelsOf, mayChange, misfitOf, offerOf, offersTo, otherCalls, usedBy, withAsked } from '../index.ts'

const read = (name: 'credit-check' | 'new-offer' | 'everything' | 'credit'): AgentPackage => {
  const { package: { model }, problems } = readPackage(good(name))
  expect(problems).toEqual([])
  return structuredClone(model) as AgentPackage
}
const check = () => read('credit-check')
const offer = () => read('new-offer')
const flow = { kind: 'workflow', id: 'check-customer' } as const
const expert = { kind: 'agent', id: 'credit-expert' } as const

describe('what a package uses of others', () => {
  test('each step and each helper, with its place', () => {
    const calls = otherCalls(offer())
    expect(calls.map(({ expects, ...call }) => ({ ...call, changes: expects.changes ?? false }))).toEqual([
      { package: 'credit-check', release: '^3.2', kind: 'workflow', id: 'check-customer', file: 'workflows/new-offer.yaml', path: ['steps', 0], by: { kind: 'workflow', id: 'new-offer' }, changes: true },
      { package: 'credit-check', release: '^3.2', kind: 'agent', id: 'credit-expert', file: 'agents/writer.yaml', path: ['team', 'helpers', 0], by: { kind: 'agent', id: 'writer' }, changes: false },
    ])
    expect(calls.map(calledName)).toEqual(['credit-check/workflow/check-customer', 'credit-check/agent/credit-expert'])
    expect(otherCalls(check())).toEqual([])
  })

  test('a step in a branch, in a loop and behind a failure counts too', () => {
    const pkg = offer()
    const step = pkg.workflows['new-offer']!.steps[0]!
    pkg.workflows['new-offer']!.steps = [
      { id: 'way', title: 'Way', kind: 'choose', branches: [{ id: 'a', title: 'A', when: 'true', steps: [step] }], otherwise: { steps: [{ ...step, id: 'other' }] } },
      { id: 'each', title: 'Each', kind: 'each', items: '${input.items}', as: 'item', steps: [{ ...step, id: 'third' }] },
    ] as never
    expect(otherCalls({ ...pkg, agents: {} }).map(({ path }) => path)).toEqual([['steps', 0, 'branches', 0, 'steps', 0], ['steps', 0, 'otherwise', 'steps', 0], ['steps', 1, 'steps', 0]])
  })

  test('what a flow uses, uses its agent, and its agent\'s helper', () => {
    const pkg = offer()
    expect(callsFrom(pkg, { kind: 'workflow', id: 'new-offer' }).map(({ kind }) => kind)).toEqual(['workflow', 'agent'])
    expect(callsFrom(pkg, { kind: 'agent', id: 'writer' }).map(({ kind }) => kind)).toEqual(['agent'])
    expect(callsFrom(pkg, { kind: 'workflow', id: 'constructor' })).toEqual([])
    const used = usedBy(check(), flow)
    expect([[...used.workflows], [...used.agents]]).toEqual([['check-customer'], ['credit-expert', 'payment-reader']])
    // a name of the other package is none of this one
    pkg.agents['credit-expert'] = { ...pkg.agents.writer!, id: 'credit-expert' }
    expect([...usedBy(pkg, { kind: 'agent', id: 'writer' }).agents]).toEqual(['writer'])
  })

  test('a circle of flows or helpers ends', () => {
    const pkg = check()
    pkg.agents['payment-reader']!.team = { helpers: [{ agent: 'credit-expert' }] }
    pkg.workflows['check-customer']!.steps.push({ id: 'again', title: 'Again', kind: 'workflow', workflow: 'check-customer' } as never)
    expect([...usedBy(pkg, flow).agents]).toEqual(['credit-expert', 'payment-reader'])
    expect(levelsOf(pkg.agents, 'credit-expert')).toBe(Number.POSITIVE_INFINITY)
  })
})

describe('how many levels a team has', () => {
  const agents = (team: Record<string, readonly string[]>) => Object.fromEntries(Object.entries(team).map(([id, helpers]) => [id, { id, team: { helpers: helpers.map((agent) => ({ agent })) } }])) as unknown as Record<string, Agent>
  test('the longest way counts', () => {
    const team = agents({ a: ['b', 'c'], b: ['c'], c: ['d'], d: [], e: ['e'], f: ['gone'] })
    expect(['a', 'b', 'c', 'd', 'e', 'f', 'gone'].map((id) => levelsOf(team, id))).toEqual([4, 3, 2, 1, Number.POSITIVE_INFINITY, 2, 1])
  })
  test('one of another package brings its own', () => {
    const { agents: team } = offer()
    expect(levelsOf(team, 'writer')).toBe(2)
    expect(levelsOf(team, 'writer', (name) => (name === 'credit-check/credit-expert' ? 2 : 100))).toBe(3)
  })
  test('60 agents who all know each other take no time', () => {
    const names = Array.from({ length: 60 }, (_, index) => `a${index}`)
    const started = performance.now()
    expect(levelsOf(agents(Object.fromEntries(names.map((id, index) => [id, names.slice(index + 1)]))), 'a0')).toBe(60)
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})

describe('what a package offers', () => {
  test('only to whom "open_to" names', () => {
    expect(offersTo(check(), 'new-offer').map(({ kind, id, title, expects }) => [kind, id, title, expects.changes ?? false])).toEqual([
      ['workflow', 'check-customer', 'Check the customer', true], ['agent', 'credit-expert', 'Knows how a customer pays', false],
    ])
    for (const other of ['credit-check', 'new-offers', 'constructor', '']) expect(offersTo(check(), other)).toEqual([])
    expect(offersTo(offer(), 'credit-check')).toEqual([])
    expect(offerOf(check(), { kind: 'agent', id: 'payment-reader' })?.openTo).toEqual([])
    expect(offerOf(check(), { kind: 'agent', id: 'constructor' })).toBeNull()
  })

  test('with what goes in and what comes back, as "expects" takes it', () => {
    const { expects } = offerOf(check(), flow)!
    expect(Object.keys(expects.input.properties)).toEqual(['customerId', 'amount'])
    // a field whose shape follows from an agent, and one that an expression makes
    expect(expects.output).toEqual({ type: 'object', properties: { rating: { type: 'string', enum: ['good', 'unsure', 'bad'] }, onAccount: { type: 'boolean' }, why: { type: 'string' } }, required: ['rating', 'onAccount', 'why'] })
    // whoever writes down all that is offered has a call that fits
    for (const { kind, id, expects: all } of offersTo(check(), 'new-offer')) expect(misfitOf({ release: '^3', kind, id, expects: all }, 'new-offer', check())).toBeNull()
  })

  test('a flow changes something when a step, an agent, an own flow or one of another package does', () => {
    expect(mayChange(check(), flow)).toBe(true)
    expect(mayChange(check(), expert)).toBe(false)
    const pkg = check()
    pkg.workflows['check-customer']!.steps = pkg.workflows['check-customer']!.steps.filter(({ kind }) => kind !== 'action')
    expect(mayChange(pkg, flow)).toBe(false)
    pkg.workflows.inner = { ...pkg.workflows['check-customer']!, id: 'inner', steps: check().workflows['check-customer']!.steps }
    pkg.workflows['check-customer']!.steps.push({ id: 'in', title: 'In', kind: 'workflow', workflow: 'inner' } as never)
    expect(mayChange(pkg, flow)).toBe(true)
    const helper = check()
    helper.agents['payment-reader']!.mode = 'act'
    expect(mayChange(helper, expert)).toBe(true)
    const over = offer()
    over.workflows['new-offer']!.steps = over.workflows['new-offer']!.steps.slice(0, 1)
    expect(mayChange(over, { kind: 'workflow', id: 'new-offer' })).toBe(true)
    ;(over.workflows['new-offer']!.steps[0] as unknown as { expects: { changes?: boolean } }).expects.changes = false
    expect(mayChange(over, { kind: 'workflow', id: 'new-offer' })).toBe(false)
  })
})

describe('whether a release gives what is expected', () => {
  const [step, helper] = otherCalls(offer()) as [ReturnType<typeof otherCalls>[number], ReturnType<typeof otherCalls>[number]]
  const with_ = (change: (pkg: AgentPackage) => void, call = step, caller = 'new-offer') => {
    const pkg = check()
    change(pkg)
    return misfitOf(call, caller, pkg)
  }
  test('the examples do', () => {
    expect(misfitOf(step, 'new-offer', check())).toBeNull()
    expect(misfitOf(helper, 'new-offer', check())).toBeNull()
  })
  test.each<[string, (pkg: AgentPackage) => void, string, string]>([
    ['another number', (pkg) => { pkg.manifest.version = '4.0.0' }, 'not_in_range', 'credit-check 4.0.0 is none of the releases "^3.2".'],
    ['the flow is gone', (pkg) => { delete pkg.workflows['check-customer'] }, 'not_there', 'credit-check 3.2.0 has no workflow "check-customer".'],
    ['nobody may', (pkg) => { delete pkg.workflows['check-customer']!.open_to }, 'not_open', 'The owner of the workflow "check-customer" of credit-check 3.2.0 does not let "new-offer" use it: "open_to" does not name it.'],
    ['somebody else may', (pkg) => { pkg.workflows['check-customer']!.open_to = ['new-offers'] }, 'not_open', 'does not let "new-offer" use it'],
    ['one more field is needed', (pkg) => { const { input } = pkg.workflows['check-customer']!; input!.properties.country = { type: 'string' }; input!.required!.push('country') }, 'other_input', 'What the workflow "check-customer" of credit-check 3.2.0 is given does not fit: "country" is needed, and nobody gives it.'],
    ['a field is gone', (pkg) => { delete pkg.workflows['check-customer']!.input!.properties.amount; pkg.workflows['check-customer']!.input!.required = ['customerId'] }, 'other_input', '"amount" is given, and there is no such field.'],
    ['a smaller limit', (pkg) => { Object.assign(pkg.workflows['check-customer']!.input!.properties.amount!, { maximum: '1000' }) }, 'other_input', '"amount" has no upper limit, and at most 1000 are taken.'],
    ['the answer is gone', (pkg) => { delete pkg.workflows['check-customer']!.output!.onAccount }, 'other_output', 'What the workflow "check-customer" of credit-check 3.2.0 gives back is not what "new-offer" expects: "onAccount" is needed, and nobody gives it.'],
    ['nothing comes back', (pkg) => { delete pkg.workflows['check-customer']!.output }, 'other_output', '"onAccount" is needed, and nobody gives it.'],
    ['the answer is another one', (pkg) => { pkg.workflows['check-customer']!.output!.onAccount = '${steps.assess.output.why}' }, 'other_output', '"onAccount" is a text, and yes or no is taken.'],
  ])('%s', (_, change, code, message) => {
    const misfit = with_(change)
    expect(misfit?.code).toBe(code as never)
    expect(misfit?.message).toContain(message)
  })
  test('one that only read may not begin to change something', () => {
    expect(with_((pkg) => { pkg.agents['payment-reader']!.mode = 'act' }, helper)).toEqual({ code: 'changes_something', message: 'The agent "credit-expert" of credit-check 3.2.0 may change something in a business system, and "new-offer" expects that it only reads.' })
    expect(with_((pkg) => { pkg.agents['payment-reader']!.mode = 'act' })).toBeNull()
  })
  test('what is new and what nobody asked for breaks nothing', () => {
    expect(with_((pkg) => {
      const own = pkg.workflows['check-customer']!
      own.input!.properties.country = { type: 'string' }
      own.output!.more = '${input.customerId}'
      delete own.output!.why
      own.open_to = ['offers', 'new-offer']
      pkg.manifest.version = '3.9.4'
    })).toBeNull()
  })
  test('nobody learns why who may not call it', () => {
    // whether it would fit is not said before "open_to" names the caller
    expect(with_((pkg) => { delete pkg.workflows['check-customer']!.output }, step, 'stranger')?.code).toBe('not_open')
  })
})

describe('an agent that others ask', () => {
  test('gets a workflow with one step, and no other one does', () => {
    const pkg = check()
    const asked = withAsked(pkg)
    expect(Object.keys(asked.workflows)).toEqual(['check-customer', 'ask:credit-expert'])
    expect(asked.workflows['ask:credit-expert']).toEqual({
      id: 'ask:credit-expert', title: 'Knows how a customer pays', description: 'Says how reliable a customer is, and why. It does not decide about a limit.', time_zone: 'Europe/Berlin',
      case: { key: '${run.id}' }, triggers: [], input: pkg.agents['credit-expert']!.input!,
      steps: [{ id: ASKED_STEP, title: 'Knows how a customer pays', kind: 'agent', agent: 'credit-expert', with: { customerId: '${input.customerId}', question: '${input.question}' } }],
      output: { answer: '${steps.answer.output}' }, deadline: '800d', open_to: ['new-offer'],
    })
    // the package itself stays as it is, and so does its digest
    expect(Object.keys(pkg.workflows)).toEqual(['check-customer'])
    expect(withAsked(offer()).workflows).toEqual(offer().workflows)
    const plain = offer()
    expect(withAsked(plain)).toBe(plain)
  })
  test('its name is of no file, and is read back', () => {
    expect(askedAgentOf(askedWorkflowId('credit-expert'))).toBe('credit-expert')
    for (const own of ['check-customer', 'asks', 'ask-credit-expert']) expect(askedAgentOf(own)).toBeNull()
  })
  test('a package without a workflow has one then', () => {
    const pkg = check()
    pkg.workflows = {}
    expect(withAsked(pkg).workflows['ask:credit-expert']!.time_zone).toBe('UTC')
  })
  test('the flow around it is one that the format takes, but for its name', () => {
    const asked = withAsked(check()).workflows['ask:credit-expert']!
    const { model } = readPackage(new Map([...good('credit-check'), ['workflows/asked.yaml', new TextEncoder().encode(JSON.stringify({ ...asked, id: 'asked' }))]])).package
    expect(model.workflows!.asked).toEqual({ ...asked, id: 'asked' } as never)
    expect(checkPackage(new Map([...good('credit-check'), ['workflows/asked.yaml', new TextEncoder().encode(JSON.stringify({ ...asked, id: 'asked' }))]])).errors).toBe(0)
  })
})
