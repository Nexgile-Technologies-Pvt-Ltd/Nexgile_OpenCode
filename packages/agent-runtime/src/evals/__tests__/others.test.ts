import { describe, expect, test } from 'bun:test'
import type { AgentPackage, ObjectData, OtherAnswer, PackageTest } from '@nexgile/agent-spec/schema'
import { asksExpert, experts } from '../../interpreter/__tests__/two-packages.ts'
import { packageWith, workflowFile } from '../../interpreter/__tests__/made-up.ts'
import type { JsonObject } from '../../contracts/index.ts'
import { ANSWERS_OF_THE_TEST, OtherAnswers } from '../others.ts'

const NOW = new Date('2027-02-01T09:00:00Z')
const object = (properties: Record<string, object>, required: string[] = Object.keys(properties)) => ({ type: 'object', properties, required }) as unknown as ObjectData
const TEXT = { type: 'string' }
interface Called {
  release?: string
  workflow?: string
  input?: ObjectData
  output?: ObjectData
}
/** A package whose flow `flow` starts these flows of "credit-check", one after the other. */
const calling = (...calls: Called[]): AgentPackage =>
  packageWith(workflowFile('flow', calls.map(({ release = '^3.2', workflow = 'check', input = object({ customerId: TEXT }), output }, at) => `- { id: s${at}, title: S, kind: workflow, package: credit-check, release: "${release}", workflow: ${workflow}, expects: ${JSON.stringify({ input, ...(output && { output }) })}, with: { customerId: x } }`).join('\n')))
const testWith = (more: Partial<PackageTest> = {}) => ({ id: 'one', title: 'One', workflow: 'flow', input: {}, expect: { state: 'done' }, ...more }) as PackageTest
const answers = (pkg: AgentPackage, others: OtherAnswer[] = [], given: AgentPackage[] = [], more: Partial<PackageTest> = {}) => new OtherAnswers(pkg, testWith({ others, ...more }), new Map(given.map((one) => [one.manifest.name, one])), () => NOW)
const empty = (name = 'credit-check', version = '3.2.0') => ({ ...packageWith(workflowFile('nothing', '- { id: done, title: Done, kind: end, result: done }')), manifest: { ...packageWith(workflowFile('nothing', '- { id: done, title: Done, kind: end, result: done }')).manifest, name, version } }) as AgentPackage
/** What the made-up read says for a call of the flow with this input. */
const ask = (all: OtherAnswers, installed: AgentPackage, input: JsonObject, part: 'answer' | 'until' = 'answer', at = 0) => {
  const { method: _, path: __, ...operation } = all.inTest(installed).reads[`${part}-${at}`]!.call as unknown as JsonObject
  return all.call(operation, input)
}

describe('which releases stand in', () => {
  test('one for each range, with the lowest release that it takes, and nothing for a package that calls nobody', () => {
    expect(answers(calling({}, { release: '~4.0.3' }, { release: '^3.2' }, { release: '5.1.0' })).releases).toEqual(['3.2.0', '4.0.3', '5.1.0'].map((version) => ({ package: 'credit-check', version, real: null })))
    expect(answers(packageWith(workflowFile('flow', '- { id: done, title: Done, kind: end, result: done }'))).releases).toEqual([])
  })

  test('a given package runs itself, and what it calls is called in the test too', () => {
    const other = structuredClone({ ...calling({ workflow: 'rate' }), manifest: empty('credit-check', '3.4.1').manifest })
    const step = other.workflows.flow!.steps[0] as { package: string }
    step.package = 'ratings'
    other.workflows.check = { ...other.workflows.flow!, id: 'check' }
    expect(answers(calling({}), [], [other]).releases).toEqual([{ package: 'ratings', version: '3.2.0', real: null }, { package: 'credit-check', version: '3.4.1', real: other }])
    // two packages that call each other are given once each
    step.package = 'refund'
    expect(answers(calling({}), [], [other]).releases.map((one) => [one.package, one.real !== null])).toEqual([['refund', false], ['credit-check', true]])
  })

  test('a test with recorded answers asks no real package', () => {
    const recorded = { answers: [] } as unknown as PackageTest['recorded']
    expect(answers(calling({}), [], [empty()], { recorded }).releases).toEqual([{ package: 'credit-check', version: '3.2.0', real: null }])
  })
})

describe('what stands in', () => {
  test('takes what every caller gives, gives what every caller expects, and is open to nobody but the callers', () => {
    const pkg = calling(
      { input: object({ customerId: { type: 'string', maxLength: 10 }, amount: { type: 'integer' } }), output: object({ may: { type: 'boolean' }, why: TEXT }) },
      { input: object({ customerId: { type: 'string', maxLength: 40 } }), output: object({ may: { type: 'boolean' }, rating: TEXT }) },
    )
    const all = answers(pkg, [{ package: 'credit-check', workflow: 'check', gave: { may: true, why: 'So.' } }])
    const { check } = all.inTest(empty()).workflows
    expect(check!.input).toEqual(object({ customerId: { type: 'string', maxLength: 40 }, amount: { type: 'integer' } }, ['customerId']))
    expect([check!.open_to, Object.keys(check!.output!)]).toEqual([['refund'], ['may', 'why', 'rating']])
    expect(ask(all, empty(), { customerId: 'C-1' })).toMatchObject({ kind: 'done', output: { may: true, why: 'So.', rating: expect.any(String) } })
  })

  test('two releases of one package differ when their callers do', () => {
    const all = answers(calling({ output: object({ may: { type: 'boolean' } }) }, { release: '^4.0', output: object({ rating: TEXT }) }))
    expect([empty(), empty('credit-check', '4.0.0')].map((one) => Object.keys(all.inTest(one).workflows.check!.output!))).toEqual([['may'], ['rating']])
  })

  test('is only in the package that it stands for, and changes nothing of what is installed', () => {
    const all = answers(calling({}))
    const [own, other] = [empty('refund'), empty()]
    const before = structuredClone(other)
    expect(all.inTest(own)).toBe(own)
    expect(all.inTest(other).connections!.connections[ANSWERS_OF_THE_TEST]).toEqual({ kind: 'http', access: 'itself' })
    expect(other).toEqual(before)
  })

  test('an agent has its own flow, and the real agent stays for the flows of its package', () => {
    const pkg = asksExpert()
    const alone = answers(pkg, [{ package: 'credit-check', agent: 'expert', gave: { why: 'So.' } }])
    expect(alone.inTest(empty())).toMatchObject({ workflows: { 'ask:expert': { open_to: ['refund'] } }, agents: { expert: { tools: [], open_to: ['refund'] } } })
    const beside = answers(pkg, [{ package: 'credit-check', agent: 'expert', gave: { why: 'So.' } }], [experts()])
    const inside = beside.inTest(experts())
    expect(inside.agents.expert).toEqual(experts().agents.expert!)
    expect(inside.workflows['ask:expert']!.steps.map(({ kind }) => kind)).toEqual(['read'])
  })

  test('a real package that starts the answered flow itself gets the real one', () => {
    const other = { ...packageWith(workflowFile('check', '- { id: done, title: Done, kind: end, result: done }'), workflowFile('twice', '- { id: a, title: A, kind: workflow, workflow: check, with: {} }\n- { id: b, title: B, kind: workflow, workflow: check, with: {} }')), manifest: empty().manifest } as AgentPackage
    const { check, twice, 'own:check': real } = answers(calling({}), [{ package: 'credit-check', workflow: 'check' }], [other]).inTest(other).workflows
    expect(check!.steps.map(({ kind }) => kind)).toEqual(['read'])
    expect(twice!.steps.map((step) => (step as { workflow: string }).workflow)).toEqual(['own:check', 'own:check'])
    expect(real).toEqual({ ...other.workflows.check!, id: 'own:check' })
  })
})

describe('the answers', () => {
  const CHECK = { package: 'credit-check', workflow: 'check' }
  const pkg = calling({ input: object({ customerId: TEXT, amount: { type: 'string', format: 'decimal' } }, ['customerId']), output: object({ may: { type: 'boolean' } }) })

  test('the first one that fits, whatever the order of the fields is', () => {
    const all = answers(pkg, [{ ...CHECK, with: { amount: '2.00', customerId: 'C-1' }, gave: { may: true } }, { ...CHECK, with: { customerId: 'C-1' }, gave: { may: false } }])
    expect(ask(all, empty(), { customerId: 'C-1', amount: '2.00' })).toMatchObject({ output: { may: true } })
    expect(ask(all, empty(), { customerId: 'C-1' })).toMatchObject({ output: { may: false } })
    expect(ask(all, empty(), { customerId: 'C-2' })).toMatchObject({ kind: 'refused', code: 'no_answer' })
  })

  test('one that takes time says until when, from the time of the test', () => {
    const all = answers(pkg, [{ ...CHECK, with: { customerId: 'C-1' }, gave: { may: true }, takes: '2h' }, { ...CHECK, gave: { may: true } }])
    expect(ask(all, empty(), { customerId: 'C-1' }, 'until')).toMatchObject({ output: { until: '2027-02-01T11:00:00.000Z' } })
    expect(ask(all, empty(), { customerId: 'C-2' }, 'until')).toMatchObject({ output: {} })
  })

  test('who calls hears a refusal at once, and one that takes time from its run', () => {
    const refused = { code: 'budget_used_up', message: 'Nothing left.' }
    const all = answers(pkg, [{ ...CHECK, with: { customerId: 'C-1' }, refused }, { ...CHECK, with: { customerId: 'C-2' }, refused, takes: '1h' }])
    expect(all.refusal('credit-check', 'check', { customerId: 'C-1' })).toEqual(refused)
    expect(all.refusal('credit-check', 'check', { customerId: 'C-2' })).toBeNull()
    expect(ask(all, empty(), { customerId: 'C-2' })).toEqual({ kind: 'refused', ...refused })
    expect(all.notes).toEqual([])
  })

  test('without an answer the result says once what to write, and a long input is cut', () => {
    const all = answers(pkg)
    const input = { customerId: 'x'.repeat(1000) }
    expect([1, 2].map(() => all.refusal('credit-check', 'check', input)?.code)).toEqual(['no_answer', 'no_answer'])
    expect(all.notes).toHaveLength(1)
    expect(all.notes[0]!.length).toBeLessThan(700)
    // a flow that nobody of the test calls is none of its business
    expect(all.refusal('credit-check', 'other', {})).toBeNull()
  })
})
