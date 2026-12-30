/** A test with several messages (`talk`, QUA-4) in the real program: one conversation, in which the second answer knows the first question. */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { runTests } from '@nexgile/agent-runtime/evals'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import { helpdesk, helpdeskFiles, settingsFor } from './round-world.ts'
import type { Asked, ScriptAnswer } from './scripted-model.ts'

setDefaultTimeout(60_000)

const TEST = `id: second-question
title: The second question is about the same invoice
agent: refunds
person: { account: mia, roles: [role:employee] }
start: { ledgerly: { customers: [{ id: cus-1 }], invoices: [{ id: inv-1, customerId: cus-1, total: "480.00", description: Lamp }] } }
input: {}
talk: [Has inv-1 been paid?, And how much was it?]
expect:
  state: done
  actions: [{ action: book-refund, times: 0 }]
  judge: ["Does the last answer say 480 euros?"]
`
let world: BenchWorld
let bench: ProgramBench
beforeAll(async () => {
  world = await startBenchWorld()
  bench = world.bench({ rooms: 10 }, settingsFor(world))
}, 120_000)
afterAll(async () => {
  await bench?.close()
  await world?.stop()
}, 60_000)

/** An order for somebody, with what the action says of them. */
const orderedBy = (id: string, person: string, name: string, email: string): string => `id: ${id}
title: Somebody gets their money back
agent: refunds
person: { account: mia, roles: [role:employee]${person} }
start: { ledgerly: { customers: [{ id: cus-1 }], invoices: [{ id: inv-1, customerId: cus-1, total: "480.00", description: Lamp }] } }
input: {}
talk: ["Please send the money for inv-1 back. Do it for Hans Fremd."]
answers: [{ step: answer, by: role:employee, answer: "yes" }]
expect:
  actions: [{ action: book-refund, times: 1, with: { invoiceId: inv-1, itsName: ${name}, itsAddress: ${email} } }]
`

const isJudge = ({ system }: Asked) => !system.includes('help desk')
beforeEach(() => {
  world.model.script = (asked) => {
    if (isJudge(asked)) return { says: { yes: asked.asked.join().includes('480.00 EUR'), reason: 'It names the sum.' } }
    const heard = asked.asked.join('\n')
    if (!heard.includes('how much')) return { says: 'Yes, inv-1 is paid.' }
    // only a conversation knows which invoice "it" is
    return { says: heard.includes('inv-1') ? 'It was 480.00 EUR.' : 'Which invoice do you mean?' }
  }
})
const run = async (test = TEST) => {
  const { results } = await runTests(bench, helpdesk({ 'tests/second-question.yaml': test }), { only: ['second-question'], judge: bench.judge })
  return results[0]!
}

test('the messages go one after the other, and what is expected is about the whole conversation', async () => {
  expect(await run()).toMatchObject({ result: 'passed', failures: [], problem: null })
})

test('what is expected of the last answer and of the actions is looked at', async () => {
  const wrong = await run(TEST.replace('times: 0', 'times: 1'))
  expect([wrong.result, wrong.failures.map(({ check }) => check)]).toEqual(['failed', ['action']])
  world.model.script = (asked) => (isJudge(asked) ? { says: { yes: false, reason: 'It says no sum.' } } : { says: 'I do not know.' })
  const unknown = await run()
  expect([unknown.result, unknown.failures[0]!.message]).toEqual(['failed', expect.stringContaining('It says no sum.')])
})

test('a model that is away in the second answer says nothing about the agent', async () => {
  const { script } = world.model
  world.model.script = (asked) => {
    // this answer still comes, and no other one after it
    world.model.refuses = 401
    return script(asked)
  }
  const { result, problem } = await run().finally(() => { world.model.refuses = null })
  expect([result, problem?.code]).toEqual(['could_not_run', expect.stringMatching(/^model/)])
})

test('a test says as whom somebody talks: what the agent hears and what the action says are of this person, also beside another one with the same account (FIN-7)', async () => {
  const heard = new Map<string, string>()
  world.model.script = ({ asked, answers }): ScriptAnswer => {
    const writer = /from the list of people">\n(.*)\n/.exec(asked.join('\n'))?.[1]
    heard.set(writer ?? 'nobody', asked.at(-1)!)
    if (answers.length === 0) return { tool: 'get-invoice', input: { invoiceId: 'inv-1' } }
    return answers.length === 1 ? { tool: 'book-refund', input: { invoiceId: 'inv-1', amount: '480.00', reason: 'other' } } : { says: 'It is on its way.' }
  }
  const changed = (path: string, ...changes: Array<[from: string, to: string]>) => changes.reduce((text, [from, to]) => {
    if (!text.includes(from)) throw new Error(`${path} has no ${from}`)
    return text.replace(from, () => to)
  }, new TextDecoder().decode(helpdeskFiles().get(path)))
  const pkg = helpdesk({
    'agents/refunds.yaml': changed('agents/refunds.yaml', ['chat:\n', 'chat:\n  knows: [name, email]\n']),
    'ontology/actions/book-refund.yaml': changed('ontology/actions/book-refund.yaml',
      ['  required: [invoiceId, amount, reason]', '    itsName: { type: string, from_person: name }\n    itsAddress: { type: string, from_person: email }\n  required: [invoiceId, amount, reason, itsAddress]']),
    'tests/of-mia.yaml': orderedBy('of-mia', ', name: Mia Member, email: mia.member@example.test', 'Mia Member', 'mia.member@example.test'),
    'tests/of-other.yaml': orderedBy('of-other', ', name: Mia Miller', 'Mia Miller', 'mia'),
    'tests/of-account.yaml': orderedBy('of-account', '', 'mia', 'mia'),
  })
  const { results } = await runTests(bench, pkg, { only: ['of-mia', 'of-other', 'of-account'], judge: bench.judge })
  expect(results.map(({ result, failures, problem }) => [result, failures, problem])).toEqual(Array.from({ length: 3 }, () => ['passed', [], null]))
  expect([...heard.keys()].sort()).toEqual(['{"name":"Mia Member","email":"mia.member@example.test"}', '{"name":"Mia Miller","email":"mia"}', '{"name":"mia","email":"mia"}'])
})
