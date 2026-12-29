/** Budgets of two packages, of which one calls the other (FLW-5), with the real store, record and engine: whose budget is asked, what it does then, and who has used what. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ModelClient } from '../../contracts/index.ts'
import { fixtureWith, packageWith, workflowFile } from '../../interpreter/__tests__/made-up.ts'
import { ask, asksExpert, EXPERT, EXPERT_INPUT, experts, note, saying } from '../../interpreter/__tests__/two-packages.ts'
import { innerRunId } from '../../runs/index.ts'
import { RunsWorld } from '../../runs/__tests__/world.ts'
import { addRun, getRunsAbove, listAreaEvents, sumUsage, USAGE_BY, type UsageBy } from '../../store/index.ts'
import { MemoryGateway } from '../../testing/index.ts'
import { UsageDesk, USUAL_USAGE } from '../../usage/index.ts'
import type { Budget, Budgets } from '../index.ts'

const HOUR = 3_600_000
const INPUT = { invoiceId: 'C-1' }
const CALL = 'assess/credit-check.expert/1'
/** The expert may use half a dollar for each question, and so may the lead. */
const aDay = (more: Partial<Budget>): Budget => ({ for: 'package', package: 'credit-check', per: 'day', money: '0.60', atEnd: 'wait', ...more })
const ofUnit = (money: string, packages: string[]): Budgets[string] => ({ for: 'unit', unit: 'Finance', packages, per: 'month', money, atEnd: 'wait', elsewhere: () => 0 })

const CHECK = `id: check
title: Check
time_zone: Europe/Berlin
case: { key: "\${input.customerId}" }
open_to: [refund]
triggers: []
${EXPERT_INPUT}
steps:
  - { id: judge, title: Judge, kind: agent, agent: expert, with: { customerId: "\${input.customerId}" } }
output: { why: "\${steps.judge.output.why}" }
deadline: 5d
`
/** "credit-check" with a flow that asks its expert. */
const checks = (): AgentPackage => fixtureWith('credit-check', { 'agent-package.yaml': (text) => text.replace('3.2.0', '4.0.0'), 'agents/expert.yaml': EXPERT('expert', `mode: read\ntools: []\n${EXPERT_INPUT}\noutput: { type: object, properties: { why: { type: string } }, required: [why] }`), 'workflows/check.yaml': CHECK })
const startsCheck = (more = ''): AgentPackage =>
  packageWith(workflowFile('flow', `- id: check
  title: Check
  kind: workflow
  package: credit-check
  release: ^4.0
  workflow: check
  expects: { ${EXPERT_INPUT}, output: { type: object, properties: { why: { type: string } }, required: [why] } }
  with: { customerId: "\${input.invoiceId}" }${more}`, 'output: { got: "${steps.check.output}" }'), ['agents/lead.yaml', EXPERT('lead', `mode: read\ntools: []\n${EXPERT_INPUT}\noutput: { type: object, properties: { text: { type: string } }, required: [text] }`)])
/** The rows of the world say "refunds", whatever the files of its package say. */
const named = (pkg: AgentPackage): AgentPackage => ({ ...pkg, manifest: { ...pkg.manifest, name: 'refunds' } })

let world: RunsWorld
beforeAll(async () => {
  world = await RunsWorld.open()
  await world.install(experts())
  // the one that is active now; what asks for 3.2 still gets the one that was active before
  await world.install(checks())
})
afterAll(() => world?.drop())
beforeEach(() => {
  // every test has its own days, and its own month: nothing that one has used counts in another one
  world.clock.forward(32 * 24 * HOUR)
  world.budgets = null
})

const gateway = () => new MemoryGateway({ reads: { 'get-customer': { run: ({ customerId }) => ({ customerId: customerId!, name: 'Ada', note: 'pays late' }) } }, actions: { 'write-note': { key: ['customerId'], run: () => ({}) } } })
function play(lead: unknown[], expert: unknown[]): ModelClient {
  world.outside.gateway = gateway()
  return (world.outside.models = saying({ lead, expert }))
}
/** A start as from a trigger: what the whole case may use is set aside first. */
async function start(pkg: AgentPackage, more: { isTry?: boolean } = {}): Promise<string> {
  const runId = Bun.randomUUIDv7()
  await world.desk.ready('finance')
  const other = await world.desk.othersOf('finance', pkg, 'flow')
  const at = world.clock.now()
  const run = await world.start(pkg, INPUT, { runId, ...more, beforeIt: async (tx) => {
    const may = await world.desk.enter(tx, { runId, pkg: named(pkg), other, workflow: 'flow', personId: 'mia', accessKey: null, at, until: new Date(at.getTime() + 24 * HOUR) })
    if (may.kind !== 'begins') throw new Error(`The start does not begin: ${JSON.stringify(may)}`)
  } })
  return run
}
const usedOf = async (id: string): Promise<{ used: number; held: number }> => {
  const one = (await world.desk.list('finance'))!.budgets.find((budget) => budget.id === id)!
  const { used, held } = one.all ?? one.each!.those[0]!
  return { used: Number(used), held: Number(held) }
}
const costOf = async (...runs: string[]): Promise<number> => {
  let sum = 0
  for (const run of runs) for (const { costUsd } of await world.events(run, 'model.called')) sum += Number(costUsd)
  return sum
}
const added = async (a: string, b: string): Promise<string> => ((await world.sql`select trim_scale(${a}::text::numeric + ${b}::text::numeric)::text as sum`) as [{ sum: string }])[0].sum
/** Somebody else has used so much of it today. */
const useUp = async (subject = 'credit-check', { kind = 'package', usd = 9 } = {}): Promise<void> => {
  // the first look counts what is there, and takes away what is not in the record
  await world.desk.ready('finance')
  const day = world.clock.now().toISOString().slice(0, 10)
  await world.sql`insert into budget_days (area_id, kind, subject, day, part, usd) values ('finance', ${kind}, ${subject}, ${day}::date, 0, ${usd})`
}
const stepOf = async (runId: string, key: string) => (await world.steps(runId)).find((step) => step.key === key)

describe('the budget of a package that another one calls', () => {
  test('makes the call wait while others hold it, and lets it go on when they are over', async () => {
    world.budgets = { credit: aDay({}) }
    const models = play([ask, ask, { text: 'Fine.' }, { text: 'Fine.' }], [note, { why: 'One.' }, note, { why: 'Two.' }])
    const [reached, end] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    let isFirst = true
    world.outside.models = { highestCost: (...args) => models.highestCost(...args), call: async (request, signal) => {
      const answer = await models.call(request, signal)
      if (isFirst && request.instructions.includes('Work as expert.')) {
        isFirst = false
        reached.resolve()
        await end.promise
      }
      return answer
    } }
    const first = await start(asksExpert())
    await reached.promise
    const second = await start(asksExpert())
    await world.until(async () => (await stepOf(second, 'assess'))?.state === 'waiting', 'the second one waits')
    expect(await world.row(second)).toMatchObject({ state: 'waiting' })
    expect(await world.row(innerRunId(second, CALL)).catch(() => null)).toBeNull()
    const [stopped] = await world.t.store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['budget.stopped'], limit: 5 }))
    expect(stopped!.details).toMatchObject({ budget: 'credit', package: 'credit-check', runId: second })
    end.resolve()
    expect((await world.over(first)).result).toBe('done')
    world.clock.forward(10 * 60_000)
    expect((await world.over(second)).result).toBe('done')
  })

  test('is asked alone: the case that calls holds the others already, and goes on when it is the last one that fits into them', async () => {
    const last: Partial<Budget> = { package: undefined, atEnd: 'refuse' }
    world.budgets = {
      area: aDay({ ...last, for: 'area', money: '0.50' }), mia: aDay({ ...last, for: 'person', money: '0.50' }), caller: aDay({ package: 'refunds', money: '0.50', atEnd: 'refuse' }),
      both: { ...ofUnit('0.50', ['refunds', 'credit-check']), atEnd: 'refuse' }, one: aDay({ ...last, for: 'area', money: undefined, runs: 1 }), credit: aDay({}),
    }
    play([ask, { text: 'Fine.' }], [note, { why: 'One.' }])
    const run = await start(asksExpert())
    expect((await world.over(run)).result).toBe('done')
    expect((await world.events(run, 'step.finished')).find(({ step }) => step === CALL)).toMatchObject({ result: 'done' })
  })

  test('refuses the call of an agent, which hears why and goes on without it', async () => {
    world.budgets = { credit: aDay({ atEnd: 'refuse' }) }
    await useUp()
    play([ask, { text: 'Without them.' }], [])
    const run = await start(asksExpert())
    expect(await world.over(run)).toMatchObject({ result: 'done', output: { got: { text: 'Without them.' } } })
    const [call] = (await world.events(run, 'step.finished')).filter(({ step }) => step === CALL)
    expect(call).toMatchObject({ result: 'failed', problem: { code: 'budget_over', message: expect.stringMatching(/^The budget of the package "credit-check" for today/) as never } })
  })

  test('of the agent alone that is asked holds too', async () => {
    world.budgets = { credit: aDay({}), expert: aDay({ for: 'agent', agent: 'expert', atEnd: 'refuse' }) }
    await useUp('credit-check/expert', { kind: 'agent' })
    play([ask, { text: 'Without them.' }], [])
    const run = await start(asksExpert())
    expect((await world.over(run)).result).toBe('done')
    expect((await world.events(run, 'step.finished')).find(({ step }) => step === CALL)).toMatchObject({ result: 'failed', problem: { code: 'budget_over', message: expect.stringContaining('agent "expert"') as never } })
  })

  test('lets a call pass by a case that waits in the line and has not begun: what has begun comes to its end first', async () => {
    world.budgets = { credit: aDay({ money: '1.60' }) }
    await useUp('credit-check', { usd: 0.3 })
    play([], [{ why: 'One.' }])
    const caller = startsCheck()
    const once = checks()
    const { check } = once.workflows
    const twice: AgentPackage = { ...once, workflows: { ...once.workflows, check: { ...check!, steps: [...check!.steps, { ...check!.steps[0]!, id: 'once-more' }] } } }
    const at = world.clock.now()
    // a case of the package itself has 0.50, and 0.80 are left. The next one may use 1.00, and the call 0.50
    for (const [pkg, kind] of [[once, 'begins'], [twice, 'waits']] as const) {
      const runId = Bun.randomUUIDv7()
      await world.t.store.inArea('finance', async (tx) => {
        const [{ id: caseId }] = (await world.sql`select id from cases where area_id = 'finance' limit 1`) as [{ id: string }]
        await addRun(tx, { id: runId, caseId, releaseId: 'finance-credit-check-4.0.0', package: 'credit-check', workflow: 'check', state: 'queued', startedBy: { kind: 'person', id: 'mia' }, input: { inline: {} }, at })
        expect(await world.desk.enter(tx, { runId, pkg, workflow: 'check', personId: null, accessKey: null, at, until: new Date(at.getTime() + HOUR) })).toMatchObject({ kind })
      })
    }
    expect(await world.over(await start(caller))).toMatchObject({ result: 'done', output: { got: { why: 'One.' } } })
  })

  test('refuses the call of a step, which fails or answers it', async () => {
    world.budgets = { credit: aDay({ atEnd: 'refuse' }) }
    await useUp()
    play([], [])
    const failed = await world.over(await start(startsCheck()))
    expect(failed).toMatchObject({ result: 'failed', problem: { code: 'budget_over' } })
    const answered = await start(startsCheck('\n  on_failure: { steps: [{ id: sorry, title: Sorry, kind: end, result: not-checked }], then: continue }'))
    expect((await world.over(answered)).result).toBe('done')
    expect(await world.states(answered)).toMatchObject({ check: 'failed', sorry: 'done' })
  })

  test('refuses the call at once when somebody sits there and waits, also when the budget lets others wait', async () => {
    world.budgets = { credit: aDay({}) }
    await useUp()
    play([], [])
    expect(await world.over(await start(startsCheck(), { isTry: true }))).toMatchObject({ result: 'failed', problem: { code: 'budget_over' } })
    // the run of a conversation, and one of another package between it and the call
    const talk = await start(startsCheck())
    await world.until(async () => (await stepOf(talk, 'check'))?.state === 'waiting', 'the step waits')
    await world.sql`update runs set workflow = 'chat:lead' where id = ${talk}`
    expect(await world.t.store.inArea('finance', (tx) => getRunsAbove(tx, talk))).toMatchObject({ workflows: ['chat:lead'] })
    world.clock.forward(HOUR)
    expect(await world.over(talk)).toMatchObject({ result: 'failed', problem: { code: 'budget_over' } })
  })

  test('lets a step wait for the next day, also over a stop of the program', async () => {
    world.budgets = { credit: aDay({}) }
    await useUp()
    play([], [{ why: 'In the end.' }])
    const run = await start(startsCheck())
    await world.until(async () => (await stepOf(run, 'check'))?.state === 'waiting', 'the step waits')
    // nobody has anything back before the next day, so it asks again after a quarter of an hour
    const [{ waits }] = (await world.sql`select waits_until as waits from run_steps where area_id = 'finance' and run_id = ${run} and key = 'check'`) as [{ waits: Date }]
    expect(waits.getTime() - world.clock.now().getTime()).toBeWithin(14 * 60_000, 15 * 60_000 + 1)
    const { models } = world.outside
    await world.restart()
    world.outside.models = models
    await world.forward(16 * 60_000)
    await Bun.sleep(300)
    expect(await stepOf(run, 'check')).toMatchObject({ state: 'waiting', attempt: 1 })
    world.clock.forward(16 * HOUR)
    expect(await world.over(run)).toMatchObject({ result: 'done', output: { got: { why: 'In the end.' } } })
    // it is one case: its call counts on the day on which it began
    expect((await world.steps(run)).filter(({ key }) => key === 'check')).toHaveLength(1)
  })

  test('ends no wait: the case that calls is over at its deadline, and the other flow never begins', async () => {
    world.budgets = { credit: aDay({}) }
    await useUp()
    play([], [])
    const caller = startsCheck()
    const flow = caller.workflows.flow!
    const run = await start({ ...caller, workflows: { ...caller.workflows, flow: { ...flow, deadline: '40m' } } })
    for (const minutes of [16, 16, 16]) {
      await world.until(async () => ((await stepOf(run, 'check'))?.state ?? 'open') !== 'open', 'the step waits')
      await Bun.sleep(200)
      await world.forward(minutes * 60_000)
    }
    expect(await world.over(run)).toMatchObject({ result: 'overdue' })
    expect((await stepOf(run, 'check'))!.state).not.toBe('waiting')
    expect(await world.sql`select id from runs where area_id = 'finance' and parent_run_id = ${run}`).toHaveLength(0)

    // the same when an agent asks: its step is over, and its model is not asked again
    play([ask], [])
    const asks = asksExpert()
    const asked = await start({ ...asks, workflows: { ...asks.workflows, flow: { ...asks.workflows.flow!, deadline: '40m' } } })
    await world.until(async () => (await stepOf(asked, 'assess'))?.state === 'waiting', 'the agent waits')
    for (const minutes of [16, 16, 16]) {
      await Bun.sleep(200)
      await world.forward(minutes * 60_000)
    }
    expect(await world.over(asked)).toMatchObject({ result: 'overdue' })
    expect((await stepOf(asked, 'assess'))!.state).not.toBe('waiting')
    expect(await world.sql`select id from runs where area_id = 'finance' and parent_run_id = ${asked}`).toHaveLength(0)
  })

  test('is never asked for more together than it holds, when many call at once', async () => {
    world.budgets = { credit: aDay({ money: '1.60' }) }
    world.outside.gateway = gateway()
    const models = saying({ lead: [], expert: Array(12).fill({ why: 'Fine.' }) })
    let [now, most] = [0, 0]
    world.outside.models = { highestCost: (...args) => models.highestCost(...args), call: async (request, signal) => {
      most = Math.max(most, ++now)
      await Bun.sleep(60)
      now--
      return models.call(request, signal)
    } }
    const pkg = startsCheck()
    const runs = await Promise.all(Array.from({ length: 12 }, () => start(pkg)))
    const over = Promise.all(runs.map((run) => world.over(run)))
    let isDone = false
    void over.finally(() => (isDone = true)).catch(() => {})
    while (!isDone) {
      world.clock.forward(5_000)
      await Bun.sleep(50)
    }
    expect((await over).map(({ result }) => result)).toEqual(Array(12).fill('done'))
    expect(most).toBe(3)
  })

  test('counts a call at both packages, and once for the area and for the person', async () => {
    world.budgets = {
      area: aDay({ for: 'area', package: undefined, money: '5.00' }), mia: aDay({ for: 'person', package: undefined, money: '5.00' }), caller: aDay({ package: 'refunds', money: '5.00' }), credit: aDay({ money: '5.00' }),
      expert: aDay({ for: 'agent', agent: 'expert', money: '5.00' }), both: ofUnit('5.00', ['refunds', 'credit-check']), others: aDay({ for: 'other_packages', package: undefined, money: '5.00' }),
      runs: aDay({ money: undefined, runs: 9 }), allRuns: aDay({ for: 'area', package: undefined, money: undefined, runs: 9 }), callersRuns: aDay({ package: 'refunds', money: undefined, runs: 9 }),
    }
    play([ask, { text: 'Fine.' }], [note, { why: 'One.' }])
    const run = await start(asksExpert())
    expect((await world.over(run)).result).toBe('done')
    const its = await costOf(innerRunId(run, CALL))
    const all = its + (await costOf(run))
    expect(its).toBeGreaterThan(0)
    const used = Object.fromEntries(await Promise.all(Object.keys(world.budgets).map(async (id) => [id, (await usedOf(id)).used] as const)))
    const [one, both] = [expect.closeTo(its, 9) as number, expect.closeTo(all, 9) as number]
    expect(used).toEqual({ area: both, mia: both, caller: both, credit: one, expert: one, both, others: 0, runs: 1, allRuns: 1, callersRuns: 1 })
  })

  test('stands in the report of the month at both packages, and once in the total', async () => {
    const usage = new UsageDesk({ store: world.t.store, clock: world.clock, rulesOf: () => USUAL_USAGE })
    await usage.ready('finance')
    play([ask, { text: 'Fine.' }], [note, { why: 'One.' }])
    const run = await start(asksExpert())
    expect((await world.over(run)).result).toBe('done')
    const month = world.clock.now().toISOString().slice(0, 7)
    const report = (by: UsageBy) => world.t.store.inArea('finance', (tx) => sumUsage(tx, { month, by }))
    const near = (one: number) => expect.closeTo(one, 9) as number
    const [its, callers] = [await costOf(innerRunId(run, CALL)), await costOf(run)]
    const { total, lines } = await report('package')
    expect([Number(total.costUsd), total.runs]).toEqual([near(its + callers), 2])
    const shown = Object.fromEntries(lines.map(({ package: name, costUsd, runs, across }) => [name, { own: Number(costUsd), runs, others: across!.others.map((one) => [one.package, Number(one.costUsd), one.runs]), calledBy: across!.calledBy.map((one) => [one.package, Number(one.costUsd), one.runs]), sums: [Number(across!.inOthers.costUsd), Number(across!.forOthers.costUsd)] }]))
    expect(shown).toEqual({
      refunds: { own: near(callers), runs: 1, others: [['credit-check', near(its), 1]], calledBy: [], sums: [near(its), 0] },
      'credit-check': { own: near(its), runs: 1, others: [], calledBy: [['refunds', near(its), 1]], sums: [0, near(its)] },
    })
    for (const by of USAGE_BY) {
      const { total: again, lines: all } = await report(by)
      expect([by, again.costUsd]).toEqual([by, total.costUsd])
      expect([by, all.reduce((sum, { costUsd }) => sum + Number(costUsd), 0), all.some(({ across }) => across !== undefined)]).toEqual([by, near(Number(total.costUsd)), by === 'package'])
    }

    // over three packages: the middle one asks no model itself, and the first two are above the last one
    const addLine = async (name: string, callers: string, usd: string): Promise<void> => {
      await world.sql`insert into usage_lines (area_id, payer_kind, payer, package, workflow, release_id, agent, connection, model, cost_centre, callers) values ('finance', 'nobody', '', ${name}, 'f', 'r', 'a', 'c', 'm', '', ${callers})`
      await world.sql`insert into usage_days (area_id, day, line, part, calls, usd, runs) select 'finance', ${`${month}-01`}::date, id, 0, 1, ${usd}::numeric, 1 from usage_lines where package = ${name}`
    }
    await addLine('last', 'first middle', '0.25')
    const now = await report('package')
    const of = (name: string) => now.lines.find((line) => line.package === name)!
    expect(now.total.costUsd).toBe(await added(total.costUsd, '0.25'))
    expect(of('last').across).toEqual({ inOthers: { costUsd: '0', runs: 0 }, others: [], forOthers: { costUsd: '0.25', runs: 1 }, calledBy: [{ package: 'first', costUsd: '0.25', runs: 1 }, { package: 'middle', costUsd: '0.25', runs: 1 }] })
    expect(of('middle')).toMatchObject({ costUsd: '0', runs: 0, across: { inOthers: { costUsd: '0.25', runs: 1 }, others: [{ package: 'last', costUsd: '0.25', runs: 1 }], forOthers: { costUsd: '0' }, calledBy: [] } })
  })

  test('sets aside what the call may use in the budget of its own package, and nowhere a second time', async () => {
    world.budgets = { area: aDay({ for: 'area', package: undefined, money: '5.00' }), caller: aDay({ package: 'refunds', money: '5.00' }), credit: aDay({ money: '5.00' }), both: ofUnit('5.00', ['refunds', 'credit-check']) }
    const models = play([ask, { text: 'Fine.' }], [note, { why: 'One.' }])
    const held: Array<Record<string, number>> = []
    world.outside.models = { highestCost: (...args) => models.highestCost(...args), call: async (request, signal) => {
      held.push(Object.fromEntries(await Promise.all(Object.keys(world.budgets!).map(async (id) => { const { used, held: rest } = await usedOf(id); return [id, Number((used + rest).toFixed(6))] as const }))))
      return models.call(request, signal)
    } }
    expect((await world.over(await start(asksExpert()))).result).toBe('done')
    // the lead first, then the expert twice, then the lead again
    expect(held).toEqual([
      { area: 0.5, caller: 0.5, credit: 0, both: 0.5 }, { area: 0.5, caller: 0.5, credit: 0.5, both: 0.5 }, { area: 0.5, caller: 0.5, credit: 0.5, both: 0.5 },
      { area: 0.5, caller: 0.5, credit: expect.any(Number) as number, both: 0.5 },
    ])
    expect(await usedOf('both')).toMatchObject({ held: 0 })
  })
})
