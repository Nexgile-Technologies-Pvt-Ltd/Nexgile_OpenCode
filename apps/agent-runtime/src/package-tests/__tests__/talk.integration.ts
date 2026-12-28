/** A test with several messages (`talk`, QUA-4) in the real program: one conversation, in which the second answer knows the first question. */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { runTests } from '@nexgile/agent-runtime/evals'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import { helpdesk, settingsFor } from './round-world.ts'
import type { Asked } from './scripted-model.ts'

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
