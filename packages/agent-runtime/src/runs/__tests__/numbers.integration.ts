/**
 * Whether the numbers agree. What a run costs stands in many places, and each of them is read by somebody else: the run in the list, its
 * steps, the end in the record, Agents and costs, the page Cost, Studio, and the customer's own system. Here the runs do everything that a
 * run can do, the test counts beside them what the models really asked for, and all places have to say the same, to the last digit.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ModelClient } from '../../contracts/index.ts'
import { flow, packageWith, workflowFile } from '../../interpreter/__tests__/made-up.ts'
import { sum } from '../../models/index.ts'
import { listEventCounts, listSteps, listUntoldDays, putReceivers, sumCosts } from '../../store/index.ts'
import { dayCounter } from '../../studio-link/days.ts'
import { CreditWorld } from '../../teams/__tests__/credit-world.ts'
import { creditPackage, GOOD, modelOf } from '../../teams/__tests__/credit.ts'
import { whoAskedWhom } from '../../teams/index.ts'
import { eventCounter, Follower, type Receiver } from '../../telemetry/index.ts'
import { NUMBERS, OUR } from '../../telemetry/names.ts'
import { MemoryGateway, type Reply, ScriptedModel, type ScriptedModelOptions, SystemSays } from '../../testing/index.ts'
import { innerRunId } from '../index.ts'
import type { RunsWorld } from './world.ts'

const HOUR = 3_600_000
const LETTER = '- { id: letter, title: L, kind: agent, agent: letter-reader, with: { invoiceId: R-1, letter: Please. } }'
const ask = (id: string) => `{ id: ${id}, title: ${id}, kind: ask, to: role:finance-lead, question: Why?, form: [{ id: why, label: Why, kind: text }], deadline: 1d }`
const OVER = '{"amount":"40.00","reason":"late"}'
const LOOK = { calls: [{ name: 'get-invoice', input: { invoiceId: 'R-1' } }] }

let c: CreditWorld
let w: RunsWorld
/** What the calls of models cost in all runs of this file, as the models said it. */
const spent: string[] = []
/** Every run that a test looked at, with those inside of it. */
const seen = new Set<string>()

beforeAll(async () => {
  c = await CreditWorld.open()
  w = c.w
  await w.t.store.asAdministrator((tx) => putReceivers(tx, ['studio', 'metrics'], w.clock.now()))
}, 30_000)
afterAll(() => w?.drop())
beforeEach(() => {
  w.outside.gateway = new MemoryGateway({ reads: { 'get-invoice': { run: ({ invoiceId }) => ({ invoiceId, amount: '40.00', status: 'paid' }) } } })
})

/** The model, and what it really asked for. */
function counted(models: ModelClient): ModelClient {
  return {
    highestCost: (...args) => models.highestCost(...args),
    call: async (...args) => {
      const answer = await models.call(...args)
      spent.push(answer.costUsd ?? '0')
      return answer
    },
  }
}
const says = (reply: Reply, options?: ScriptedModelOptions): void => void (w.outside.models = counted(new ScriptedModel(reply, options)))
/** Reads the invoice, and then does not answer before `now`, or before the run is over. */
function hanging(): { hangs: Promise<void>; now: () => void } {
  const [hangs, now] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  says(async (_request, place) => {
    if (place === 0) return LOOK
    hangs.resolve()
    await now.promise
    return OVER
  })
  return { hangs: hangs.promise, now: now.resolve }
}

/** What each place says about one run. */
async function costs(runId: string): Promise<{ record: string; run: string; steps: string; tree: string; told: string | undefined }> {
  seen.add(runId)
  const [steps, tree] = await w.t.store.inArea('finance', async (tx) => [await listSteps(tx, runId), await whoAskedWhom(tx, runId)] as const)
  // the tree has the runs inside too, and those have their costs for themselves
  const inside = new Set([tree[0]!.id])
  const own = tree.filter(({ id, askedBy, kind }) => kind !== 'workflow' && inside.has(askedBy!) && inside.add(id))
  return {
    record: sum((await w.events(runId, 'model.called')).map(({ costUsd }) => costUsd ?? '0')),
    run: (await w.row(runId)).costUsd,
    steps: sum(steps.map(({ costUsd }) => costUsd)),
    tree: sum(own.map(({ costUsd }) => costUsd)),
    told: (await w.events(runId, 'run.finished')).at(-1)?.costUsd,
  }
}
/** All places say that the run cost this. */
async function agree(runId: string, usd: string): Promise<void> {
  expect(await costs(runId)).toEqual({ record: usd, run: usd, steps: usd, tree: usd, told: usd })
}
const since = (): (() => string) => {
  const before = spent.length
  return () => sum(spent.slice(before))
}
const steps = async (runId: string): Promise<string[]> => (await w.steps(runId)).map(({ key, attempt, state }) => `${key} ${attempt} ${state}`)
const stepThatFailed = async (runId: string): Promise<string> => (await w.engine.failedRuns({ limit: 100 })).find((run) => run.runId === runId)!.step!
const again = async (runId: string): Promise<void> => expect(await w.engine.retryStep({ runId, step: await stepThatFailed(runId), by: 'otto', reason: 'Once more.' })).toBe('started')

describe('what a run cost is the same everywhere', () => {
  test('when an agent answers at once, and when its answers are wrong and the package tries again', async () => {
    const own = since()
    says(() => OVER)
    const good = await w.start(flow(LETTER))
    expect(await w.over(good)).toMatchObject({ result: 'done' })
    await agree(good, own())

    const second = since()
    let calls = 0
    says(() => (++calls <= 4 ? 'no JSON' : OVER))
    const tried = await w.start(flow(LETTER.replace(' }', ' }, retry: { attempts: 2, wait: 1s, errors: any_error }')))
    await w.until(async () => {
      w.clock.forward(1000)
      return (await w.engine.result(tried)) !== null
    })
    expect(calls).toBe(5)
    await agree(tried, second())
  }, 30_000)

  test('after a person let the step go again, twice', async () => {
    const own = since()
    let calls = 0
    says(() => (++calls <= 6 ? 'no JSON' : OVER))
    const runId = await w.start(flow(LETTER))
    for (const failed of [3, 6]) {
      expect(await w.over(runId)).toMatchObject({ result: 'failed', problem: { code: 'answer_invalid' } })
      expect(calls).toBe(failed)
      await agree(runId, own())
      await again(runId)
    }
    expect(await w.over(runId)).toMatchObject({ result: 'done' })
    expect(calls).toBe(7)
    await agree(runId, own())
    // each attempt has what it cost itself
    const [first, second, third] = (await w.steps(runId)).map(({ costUsd }) => costUsd)
    expect([first, second]).toEqual([sum(spent.slice(-7, -4)), sum(spent.slice(-4, -1))])
    expect(third).toBe(spent.at(-1)!)
  }, 30_000)

  test('of an agent that works because a step had failed, and once more when it fails again', async () => {
    const own = since()
    says(() => OVER)
    let isClosed = true
    w.outside.gateway = new MemoryGateway({
      reads: { 'get-invoice': { run: ({ invoiceId }) => {
        if (isClosed) throw new SystemSays('refused', 'closed')
        return { invoiceId, amount: '40.00', status: 'paid' }
      } } },
    })
    const runId = await w.start(flow(`- { id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: R-1 }, on_failure: { steps: [${LETTER.slice(2)}], then: stop } }`))
    for (const calls of [1, 2, 3]) {
      expect(await w.over(runId)).toMatchObject({ result: 'failed', problem: { details: { step: 'look' } } })
      expect(await w.events(runId, 'model.called')).toHaveLength(calls)
      await agree(runId, own())
      isClosed = calls < 3
      await again(runId)
    }
    expect(await w.over(runId)).toMatchObject({ result: 'done' })
    await agree(runId, own())
    expect((await steps(runId)).filter((step) => step.startsWith('letter'))).toEqual(['letter 1 done', 'letter/back-1 2 done', 'letter/back-2 3 done'])
  }, 30_000)

  test('while the agent still works, and after somebody canceled the run in the middle', async () => {
    const own = since()
    const { hangs } = hanging()
    const runId = await w.start(flow(LETTER))
    await hangs
    expect(own()).not.toBe('0')
    expect(await costs(runId)).toEqual({ record: own(), run: own(), steps: own(), tree: own(), told: undefined })
    await w.cancel(runId, 'Not needed any more.')
    expect(await w.over(runId)).toMatchObject({ result: 'canceled' })
    await agree(runId, own())
  }, 30_000)

  test('when the time of the run is over between two calls', async () => {
    const own = since()
    says((_request, place) => {
      if (place === 1) w.clock.forward(HOUR)
      return LOOK
    })
    const runId = await w.start(flow(LETTER, 'deadline: 1h'))
    expect(await w.over(runId)).toMatchObject({ result: 'overdue' })
    expect(await w.events(runId, 'model.called')).toHaveLength(2)
    await agree(runId, own())
  }, 30_000)

  test('with an agent for each item, beside one that fails, and a program that stops in the middle', async () => {
    const own = since()
    let calls = 0
    const stops = Promise.withResolvers<void>()
    says(async (_request, place, signal) => {
      if (place === 0) return LOOK
      if (++calls === 3) {
        stops.resolve()
        await new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)))
      }
      return calls === 5 ? { fails: 'filtered' } : OVER
    })
    const each = `- { id: all, title: A, kind: each, items: "\${input.list}", max: 10, at_once: 1, steps: [ ${LETTER.replace(' }', ' }, on_failure: continue').slice(2)} ] }`
    const runId = await w.start(flow(each), { list: ['a', 'b', 'c', 'd', 'e'] })
    await stops.promise
    await w.restart()
    w.outside.gateway = new MemoryGateway({ reads: { 'get-invoice': { run: ({ invoiceId }) => ({ invoiceId, amount: '40.00', status: 'paid' }) } } })
    await w.over(runId)
    await agree(runId, own())
    const items = (await w.steps(runId)).filter(({ kind }) => kind === 'agent')
    expect(items).toHaveLength(5)
    expect(items.every(({ costUsd }) => Number(costUsd) > 0)).toBe(true)
  }, 30_000)

  test('of a run and of the one that it started: each has its own, and Agents and costs has both', async () => {
    const own = since()
    says(() => OVER)
    const pkg = packageWith(workflowFile('flow', `${LETTER}\n- { id: more, title: M, kind: workflow, workflow: inner }`), workflowFile('inner', LETTER))
    const runId = await w.start(pkg)
    expect(await w.over(runId)).toMatchObject({ result: 'done' })
    const [outer, inner] = spent.slice(-2) as [string, string]
    await agree(runId, outer)
    await agree(innerRunId(runId, 'more'), inner)
    const [whole] = await w.t.store.inArea('finance', (tx) => whoAskedWhom(tx, runId))
    expect(whole!.totalUsd).toBe(own())
  }, 30_000)

  test('of an agent with its helpers, whose costs are those of its step', async () => {
    const own = since()
    c.connect()
    const pkg: AgentPackage = creditPackage()
    const runId = await c.start(pkg, counted(modelOf(pkg, GOOD)))
    expect(await w.over(runId)).toMatchObject({ result: 'done' })
    expect((await w.events(runId, 'model.called')).length).toBeGreaterThan(10)
    await agree(runId, own())
    expect((await w.steps(runId)).filter(({ costUsd }) => costUsd !== '0').map(({ key }) => key)).toEqual(['assess'])
  }, 30_000)

  test('with a call for which nobody had set a price: it adds nothing, and each place that can say so says it', async () => {
    const own = since()
    const { hangs, now } = hanging()
    const runId = await w.start(flow(LETTER))
    await hangs
    // no agent makes such a call today, because each has a limit for its money. The record can hold one all the same
    const { caseId } = await w.row(runId)
    const releaseDigest = [...w.packages.keys()].at(-1)!
    await w.record.append({
      scope: { areaId: 'finance', runId, caseId, releaseDigest }, eventKey: 'letter/unpriced', actor: { kind: 'agent', id: 'letter-reader' },
      event: { type: 'model.called', v: 1, step: 'letter', role: 'main', model: { connection: 'own', model: 'without-a-price', version: null }, usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, estimated: false }, costUsd: null, failure: null },
    })
    spent.push('0')
    now()
    expect(await w.over(runId)).toMatchObject({ result: 'done' })
    await agree(runId, own())
    const [, reader] = await w.t.store.inArea('finance', (tx) => whoAskedWhom(tx, runId))
    expect([reader!.calls, reader!.callsWithoutPrice]).toEqual([3, 1])
  }, 30_000)

  test('of a cheap model, whose calls cost less than a millionth', async () => {
    const own = since()
    says((_request, place) => (place < 3 ? LOOK : OVER), { prices: { input: '0.0001', output: '0.0003' } })
    const runId = await w.start(flow(LETTER))
    expect(await w.over(runId)).toMatchObject({ result: 'done' })
    expect(Number(own())).toBeGreaterThan(0)
    expect(Number(own())).toBeLessThan(0.000001)
    await agree(runId, own())
  }, 30_000)
})

describe('a step that a person let go again', () => {
  test('is at work, and so is its run; the time that it took is its own', async () => {
    let calls = 0
    const [hangs, now] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    says(async () => {
      if (++calls <= 3) return 'no JSON'
      hangs.resolve()
      await now.promise
      return OVER
    })
    const runId = await w.start(flow(`- { id: both, title: B, kind: parallel, branches: [ { id: one, title: One, steps: [ ${LETTER.slice(2)} ] }, { id: two, title: Two, steps: [ ${ask('it')} ] } ] }`))
    const { questionId } = await w.question(runId)
    await w.until(async () => (await w.states(runId)).letter === 'failed')
    await w.questions.answer({ areaId: 'finance', questionId, person: 'lea', answer: { why: 'So.' } })
    expect(await w.over(runId)).toMatchObject({ result: 'failed' })
    await again(runId)
    await hangs.promise
    expect((await w.row(runId)).state).toBe('running')
    // the other branch is done and stays so
    expect((await steps(runId)).sort()).toEqual(['both 1 failed', 'both 2 running', 'it 1 done', 'letter 1 failed', 'letter 2 running'])
    w.clock.forward(5000)
    now.resolve()
    expect(await w.over(runId)).toMatchObject({ result: 'done' })
    const [, second] = (await w.steps(runId)).filter(({ key }) => key === 'letter')
    const tookMs = second!.endedAt!.getTime() - second!.startedAt.getTime()
    expect(tookMs).toBeGreaterThanOrEqual(5000)
    expect(tookMs).toBeLessThan(HOUR)
    expect(second!.input).toEqual({ inline: { invoiceId: 'R-1', letter: 'Please.' } })
    const events = await w.events(runId)
    const back = events.findIndex(({ type }) => type === 'step.retried')
    expect(events.slice(back + 1, back + 3)).toEqual([{ type: 'step.started', v: 1, step: 'both', kind: 'parallel' }, { type: 'step.started', v: 1, step: 'letter', kind: 'agent' }])
    await costs(runId)
  }, 30_000)

  test('waits for a person again, and so does its run', async () => {
    const runId = await w.start(flow(`- ${ask('it')}`))
    const first = await w.question(runId)
    await w.forward(49 * HOUR)
    expect(await w.over(runId)).toMatchObject({ result: 'failed', problem: { code: 'no_answer' } })
    await again(runId)
    const second = await w.question(runId)
    expect(second.questionId).not.toBe(first.questionId)
    await w.until(async () => (await w.row(runId)).state === 'waiting', 'a run that waits')
    expect(await steps(runId)).toEqual(['it 1 failed', 'it 2 waiting'])
    await w.questions.answer({ areaId: 'finance', questionId: second.questionId, person: 'lea', answer: { why: 'So.' } })
    expect(await w.over(runId)).toMatchObject({ result: 'done' })
    expect(await steps(runId)).toEqual(['it 1 failed', 'it 2 done'])
    await costs(runId)
  }, 30_000)

  test('whose beginning had failed begins once, with one event', async () => {
    let isThere = false
    w.outside.gateway = new MemoryGateway({ reads: { 'get-invoice': { run: ({ invoiceId }) => {
      if (!isThere) throw new SystemSays('refused', 'There is no such invoice yet.')
      return { invoiceId, amount: '40.00', status: 'paid' }
    } } } })
    const runId = await w.start(flow('- { id: look, title: L, kind: read, read: get-invoice, with: { invoiceId: R-1 } }'))
    expect(await w.over(runId)).toMatchObject({ result: 'failed' })
    isThere = true
    await again(runId)
    expect(await w.over(runId)).toMatchObject({ result: 'done' })
    expect(await steps(runId)).toEqual(['look 1 failed', 'look 2 done'])
    expect(await w.events(runId, 'step.started')).toHaveLength(2)
    await costs(runId)
  }, 30_000)
})

test('all runs together: Cost, Studio and the system of the customer have the same sum, and as many runs', async () => {
  for (const receiver of [dayCounter(), eventCounter(w.t.store)] as Receiver[]) {
    const problems: unknown[] = []
    await new Follower({ store: w.t.store, clock: w.clock, program: receiver.name, receiver, onAway: () => {}, onBack: () => {}, onGivenUp: () => {}, onError: (error) => problems.push(error) }).sendAll()
    expect(problems).toEqual([])
  }
  const all = sum(spent)
  const { page, counts } = await w.t.store.inArea('finance', async (tx) => ({
    page: await sumCosts(tx, { from: '2027-01-01', to: '2028-12-31', timeZone: 'Europe/Berlin' }),
    counts: await listEventCounts(tx),
  }))
  const rows = await Promise.all([...seen].map(async (runId) => ({ run: await w.row(runId), ends: await w.events(runId, 'run.finished') })))
  // nobody has started a run that this test did not look at
  const [{ n }] = (await w.sql`select count(*)::int as n from runs`) as [{ n: number }]
  expect(seen.size).toBe(n)
  // what was begun again was brought to its end too
  expect([...(await w.sql`select r.state, s.key, s.attempt, s.state as step from runs r join run_steps s on s.area_id = r.area_id and s.run_id = r.id where r.ended_at is not null and s.ended_at is null`)]).toEqual([])
  expect(sum(rows.map(({ run }) => run.costUsd))).toBe(all)
  expect(page.total).toMatchObject({ costUsd: all, calls: spent.length, callsWithoutPrice: 1, runs: rows.filter(({ run }) => run.costUsd !== '0').length })
  for (const part of [page.days, page.agents, page.workflows, page.models]) {
    expect(sum(part.map(({ costUsd }) => costUsd))).toBe(all)
    expect(part.reduce((calls, one) => calls + one.calls, 0)).toBe(spent.length)
  }

  const ends = (of: typeof rows, result: string) => of.flatMap((one) => one.ends).filter((end) => end.result === result).length
  const outer = rows.filter(({ run }) => run.parentRunId === null)
  const days = await w.t.store.asAdministrator((tx) => listUntoldDays(tx, 1000))
  const ofDays = (name: 'started' | 'done' | 'failed' | 'canceled' | 'overdue') => days.reduce((total, day) => total + day[name], 0)
  // Studio gets six digits of each day
  expect(Math.abs(Number(sum(days.map(({ costUsd }) => costUsd))) - Number(all))).toBeLessThan(0.000001 * days.length)
  expect(ofDays('started')).toBe(outer.length)
  for (const result of ['done', 'failed', 'canceled', 'overdue'] as const) expect({ [result]: ofDays(result) }).toEqual({ [result]: ends(outer, result) })

  const counter = (name: string, result?: string) => counts.filter((one) => one.name === name && (result === undefined || one.labels[OUR.result] === result)).reduce((total, one) => total + one.value, 0)
  expect(counter(NUMBERS.modelCost)).toBeCloseTo(Number(all), 12)
  expect(counter(NUMBERS.modelCalls)).toBe(spent.length)
  for (const result of ['done', 'failed', 'canceled', 'overdue'] as const) expect({ [result]: counter(NUMBERS.runsFinished, result) }).toEqual({ [result]: ends(rows, result) })
}, 30_000)
