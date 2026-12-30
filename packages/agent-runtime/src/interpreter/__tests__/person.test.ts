/** The person for whom a run works, in its steps and its rules (#2102): who that is comes from the list of people, is asked once, and is hidden as the area hides. */
import { describe, expect, test } from 'bun:test'
import type { RunPerson } from '@nexgile/agent-spec/expr'
import { createContentChecks, DEFAULT_CONTENT_POLICY, MemoryHiddenValues } from '../../content-checks/index.ts'
import type { ActionRequest, Json, JsonObject } from '../../contracts/index.ts'
import { MemoryGateway, MemoryWorkflows, type MemoryWorkflowsOptions } from '../../testing/index.ts'
import { flow, packageWith, workflowFile } from './made-up.ts'

const MIA: RunPerson = { id: 'p-1', name: 'Mia Member', email: 'mia@acme.test' }
const RULE = `id: may-ask
title: Who may ask
input: { type: object, properties: { amount: { type: string, format: decimal } }, required: [amount] }
output: { type: object, properties: { allowed: { type: boolean }, by: { type: string } }, required: [allowed] }
expressions: { allowed: "ends_with(\${run.person.email}, \\"@acme.test\\")", by: "\${run.person.email}" }
state: approved
source: { kind: document, ref: made-up.pdf }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
`
const reads = () => {
  const asked: ActionRequest[] = []
  const gateway = new MemoryGateway({ reads: { 'get-invoice': { run: (input) => ({ invoiceId: String(input.invoiceId), amount: '1.00', status: 'paid', customerId: 'c' }) } } })
  return { asked, gateway: { act: (request: ActionRequest, signal?: AbortSignal) => (asked.push(request), gateway.act(request, signal)) } }
}
/** `asked`: how often somebody looked who it is. */
const world = (pkg: ReturnType<typeof flow>, person: RunPerson | null, options: MemoryWorkflowsOptions = {}) => {
  const looked: Array<string | null> = []
  const workflows = new MemoryWorkflows(pkg, { ...options, people: { of: async ({ forPerson }) => (looked.push(forPerson), person) } })
  const run = async (more: { forPerson?: string | null } = { forPerson: 'p-1' }, input: JsonObject = {}) => workflows.play(await workflows.start('flow', input, more))
  return { workflows, looked, run }
}
const end = (id: string) => `{ id: ${id}, title: E, kind: end, result: ${id} }`
const choose = (when: string) => `- { id: is, title: I, kind: choose, branches: [{ id: yes, title: Y, when: "${when}", steps: [${end('hit')}] }], otherwise: { title: N, steps: [${end('miss')}] } }`
const resultOf = (run: { engine: { output?: unknown } }) => (run.engine.output as { end: { result: string } } | null)?.end?.result

describe('a step says for whom it is', () => {
  const steps = `- { id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: "\${run.person.name} (\${run.person.email}, \${run.person.id})" } }
- { id: again, title: Again, kind: read, read: get-invoice, with: { invoiceId: "\${run.person.id}" } }`

  test('with what the list of people says, asked once, also over a restart', async () => {
    const { asked, gateway } = reads()
    const { looked, run, workflows } = world(flow(steps), MIA, { gateway })
    const { result } = await run()
    expect(result).toBe('done')
    expect(asked.map(({ input }) => input.invoiceId)).toEqual(['Mia Member (mia@acme.test, p-1)', 'p-1'])
    expect(looked).toEqual(['p-1'])
    // a repeat works for the person of the first run
    const second = await workflows.repeat('run-flow', ['look'])
    await workflows.play(second)
    expect(looked).toEqual(['p-1', 'p-1'])
    expect(asked.at(-1)!.input.invoiceId).toBe('p-1')
  })

  test('for nobody, or for somebody without a name, the step fails in clear words, and nothing is sent', async () => {
    for (const person of [null, { ...MIA, name: ' ' }]) {
      const { asked, gateway } = reads()
      const { run } = world(flow(steps), person, { gateway })
      const { result, problem } = await run({ forPerson: null })
      expect([result, problem?.message]).toEqual(['failed', expect.stringContaining('${run.person.name} is missing: this run works for nobody, or nothing is known of it')])
      expect(asked).toEqual([])
    }
  })

  test('a condition can ask whether there is somebody', async () => {
    for (const [person, result] of [[MIA, 'hit'], [null, 'miss'], [{ ...MIA, email: null }, 'miss']] as const) {
      const { run } = world(flow(choose('not is_missing(${run.person.email}) and ends_with(${run.person.email}, \\"@acme.test\\")')), person)
      expect(resultOf(await run())).toBe(result)
    }
  })

  test('a workflow that says nothing of the person looks nobody up', async () => {
    const { looked, run, workflows } = world(flow(choose('len(${run.id}) > 3')), MIA)
    expect(resultOf(await run())).toBe('hit')
    expect(looked).toEqual([])
    expect([...workflows.engine.store.runs.get('run-flow')!.kept.keys()].filter((key) => key.includes('person'))).toEqual([])
  })
})

describe('a rule decides about the person', () => {
  const pkg = packageWith(['ontology/rules/may-ask.yaml', RULE], workflowFile('flow', `- { id: may, title: May, kind: rule, rule: may-ask, with: { amount: "1.00" } }
${choose('${steps.may.output.allowed}')}`))

  test('with the value, and the record holds what it said', async () => {
    const { run, workflows } = world(pkg, MIA)
    expect(resultOf(await run())).toBe('hit')
    expect(workflows.record.events.find(({ event }) => event.type === 'rule.decided')?.event).toMatchObject({ rule: 'may-ask', output: { allowed: true, by: 'mia@acme.test' } })
    expect(resultOf(await world(pkg, { ...MIA, email: 'eve@other.test' }).run())).toBe('miss')
  })

  test('what the area hides is known to the rule and to a condition, and stands nowhere else', async () => {
    const { places } = DEFAULT_CONTENT_POLICY
    const content = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => ({ ...DEFAULT_CONTENT_POLICY, places: { ...places, from_outside: { ...places.from_outside, email: 'hide' } } }) })
    const { run, workflows } = world(pkg, MIA, { content })
    expect(resultOf(await run())).toBe('hit')
    const { engine, record, journal } = workflows
    const left = JSON.stringify([[...engine.store.runs.get('run-flow')!.kept], record.events, [...journal.runs.values()]])
    expect(left).not.toContain('mia@acme.test')
    expect(record.events.find(({ event }) => event.type === 'rule.decided')?.event).toMatchObject({ output: { by: '[email 1 kfzqt]' } as Json })
    expect(resultOf(await world(flow(choose('ends_with(${run.person.email}, \\"@acme.test\\")')), MIA, { content }).run())).toBe('hit')
  })

  test('an area that lets no address in ends the run before anything is done', async () => {
    const { places } = DEFAULT_CONTENT_POLICY
    const content = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => ({ ...DEFAULT_CONTENT_POLICY, places: { ...places, from_outside: { ...places.from_outside, email: 'refuse' } } }) })
    const { run } = world(pkg, MIA, { content })
    expect((await run()).problem).toMatchObject({ code: 'content_refused', message: 'The rules of the area do not let this run use who its person is.' })
  })
})
