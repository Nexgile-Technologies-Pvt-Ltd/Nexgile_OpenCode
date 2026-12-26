/** A program that stops while a model answers, again and again, with the real engine: each of these calls is paid, and nobody knows what it cost (RTM-4). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type Agent, type AgentPackage, emptyPackage, type Workflow } from '@nexgile/agent-spec/schema'
import type { ModelClient } from '../../contracts/index.ts'
import { RunsWorld } from '../../runs/__tests__/world.ts'
import { ScriptedModel } from '../../testing/index.ts'

let w: RunsWorld
beforeAll(async () => {
  w = await RunsWorld.open()
}, 30_000)
afterAll(() => w?.drop())

function packageWith(budget: Agent['budget']): AgentPackage {
  const agent = { id: 'reader', title: 'Reader', role: 'You read.', instructions: 'Read.', model: 'main', mode: 'read', tools: [], output: { type: 'object', properties: { said: { type: 'string' } }, required: ['said'] }, max_model_calls: 1, max_answer_tokens: 1000, budget }
  const flow = { id: 'flow', title: 'Flow', time_zone: 'UTC', deadline: '10d', case: { key: '${run.id}', keep: '30d' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { type: 'object', properties: {} }, steps: [{ id: 'work', title: 'Work', kind: 'agent', agent: 'reader' }] }
  return {
    ...emptyPackage({ format: 'nexgile.agents/v1', name: 'refunds', version: '1.0.0', title: 'Refunds', description: 'Refunds.', owner: 'role:finance-head' } as AgentPackage['manifest']),
    agents: { reader: agent as unknown as Agent }, workflows: { flow: flow as unknown as Workflow },
  }
}

const money = (amount: number | string): Agent['budget'] => ({ money: { amount: typeof amount === 'string' ? amount : amount.toFixed(6), currency: 'USD' } })

/** The program stops in the middle of the first `stops` calls. `paused`: a person stopped the agent meanwhile, and lets it go on after a while. */
async function played(pkg: AgentPackage, stops: number) {
  const model = new ScriptedModel(['{"said":"so"}'])
  let calls = 0
  let most = 0
  let tokens = 0
  w.outside.models = {
    highestCost: async (request) => {
      const highest = await model.highestCost(request)
      if (highest.kind === 'cost') most = Number(highest.usd)
      tokens = Math.ceil(Buffer.byteLength(JSON.stringify([request.instructions, request.tools, request.messages])) / 2) + request.maxOutputTokens
      return highest
    },
    call: (request, signal) => (++calls <= stops ? new Promise(() => {}) : model.call(request, signal)),
  } satisfies ModelClient
  const runId = await w.start(pkg)
  for (let stop = 1; stop <= stops; stop++) {
    await w.until(async () => calls === stop || (await w.engine.result(runId)) !== null, `call ${stop}`)
    if ((await w.engine.result(runId)) !== null) break
    await w.restart()
  }
  const { result, problem } = await w.over(runId)
  return { result, problem, calls, most, tokens }
}

describe('each of them counts with the most that it can have cost', () => {
  let one: Awaited<ReturnType<typeof played>>
  beforeAll(async () => {
    one = await played(packageWith(money('1.00')), 0)
    expect(one).toMatchObject({ result: 'done', calls: 1 })
  }, 30_000)

  test('so the budget of money is not passed', async () => {
    const { result, problem, calls } = await played(packageWith(money(one.most * 3.5)), 6)
    expect({ result, code: problem?.code, calls }).toEqual({ result: 'failed', code: 'budget_reached', calls: 3 })
    expect(problem!.message).toEndWith(' 3 calls were cut off, so nobody knows what they used: they count with the most.')
  }, 60_000)

  test('nor is the one of tokens', async () => {
    const { result, problem, calls } = await played(packageWith({ ...money('1.00'), tokens: Math.floor(one.tokens * 2.5) }), 6)
    expect({ result, code: problem?.code, calls }).toEqual({ result: 'failed', code: 'too_many_tokens', calls: 2 })
  }, 60_000)

  test('but none of them is a call of the agent, who has only one: it ends as if nothing had been', async () => {
    const { result, problem, calls } = await played(packageWith(money('1.00')), 4)
    expect({ result, problem, calls }).toEqual({ result: 'done', problem: null, calls: 5 })
  }, 60_000)
})
