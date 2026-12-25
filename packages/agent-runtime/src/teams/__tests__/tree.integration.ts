/** Who asked whom, as the record says it (TMS-1): with runs of the real parts, and with records that such runs rarely leave behind. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Actor, RunEvent } from '../../contracts/index.ts'
import { sum } from '../../models/decimal.ts'
import { endStep, getRun, startStep } from '../../store/index.ts'
import { addTestRun } from '../../store/testing/index.ts'
import { type Asked, whoAskedWhom } from '../index.ts'
import { asks, creditPackage, CUSTOMER, GOOD, inOrder, modelOf, says } from './credit.ts'
import { CreditWorld } from './credit-world.ts'

let c: CreditWorld
beforeAll(async () => {
  c = await CreditWorld.open()
}, 30_000)
afterAll(() => c?.w.drop())
beforeEach(() => {
  c.onRead = async () => {}
})

const treeIn = (runId: string, area = 'finance'): Promise<Asked[]> => c.w.t.store.inArea(area, (tx) => whoAskedWhom(tx, runId))
/** One line for each place: how deep it stands, who it is, how often it was asked with how that ended, and its calls of models. */
function drawn(tree: readonly Asked[]): string[] {
  const depths = new Map<string, number>()
  return tree.map(({ id, askedBy, kind, workflow, step, agent, times, done, failed, canceled, open, calls }) => {
    const depth = askedBy === null ? 0 : depths.get(askedBy)! + 1
    depths.set(id, depth)
    const ends = Object.entries({ done, failed, canceled, open }).flatMap(([name, count]) => (count === 0 ? [] : [`${count} ${name}`]))
    const who = kind === 'workflow' ? workflow : `${agent} in ${step}`
    return `${'. '.repeat(depth)}${kind} ${who}: asked ${times}, ${ends.join(', ')}; calls ${calls}`
  })
}
/** Helpers that work side by side begin in any order. */
const lines = (all: readonly string[]): string[] => [...all].sort()
const costOf = async (runId: string, agent: string): Promise<string> => {
  const kept = await c.w.kept(runId)
  return sum(kept.flatMap(({ event, actor }) => (event.type === 'model.called' && actor.kind === 'agent' && actor.id === agent ? [event.costUsd!] : [])))
}

describe('the tree of a run', () => {
  const PACKAGE = creditPackage()

  test('has the agent of the step, its four helpers with the one behind who was asked last, and what each of them did cost', async () => {
    const runId = await c.start(PACKAGE, modelOf(PACKAGE, GOOD))
    await c.w.over(runId)
    const tree = await treeIn(runId)
    const [first, second, ...others] = drawn(tree)
    expect([first, second, others.pop()]).toEqual(['workflow credit: asked 1, 1 done; calls 0', '. agent lead in assess: asked 1, 1 done; calls 3', '. . helper clerk in assess: asked 1, 1 done; calls 3'])
    expect(lines(others)).toEqual(lines(['payments', 'orders', 'letters'].map((helper) => `. . helper ${helper} in assess: asked 1, 1 done; calls 2`)))
    for (const { agent, costUsd } of tree.slice(1)) {
      expect({ agent, costUsd }).toEqual({ agent, costUsd: await costOf(runId, agent!) })
      expect(Number(costUsd)).toBeGreaterThan(0)
    }
    const [run, lead, ...helpers] = tree as [Asked, Asked, ...Asked[]]
    expect(lead.totalUsd).toBe(sum([lead, ...helpers].map(({ costUsd }) => costUsd)))
    expect(helpers.map(({ totalUsd }) => totalUsd)).toEqual(helpers.map(({ costUsd }) => costUsd))
    // the run itself calls no model, and what stands at the run is the same sum
    expect(run).toMatchObject({ costUsd: '0', totalUsd: lead.totalUsd, callsWithoutPrice: 0 })
    expect(Number((await c.w.row(runId)).costUsd)).toBeCloseTo(Number(run.totalUsd), 5)
  })

  test('says while a run goes on who is at work, and after it was canceled whose work was broken off', async () => {
    let asked = 0
    const wait = Promise.withResolvers<void>()
    c.onRead = async (path) => {
      if (!path.endsWith('/orders')) return
      asked++
      await wait.promise
    }
    const runId = await c.start(PACKAGE, modelOf(PACKAGE, GOOD))
    const others = async () => (await treeIn(runId)).filter(({ agent }) => agent === 'payments' || agent === 'letters')
    await c.w.until(async () => asked === 1 && (await others()).length === 2 && (await others()).every(({ done }) => done === 1), 'the two that do not wait')
    expect(lines(drawn(await treeIn(runId)))).toEqual(lines([
      'workflow credit: asked 1, 1 open; calls 0',
      '. agent lead in assess: asked 1, 1 open; calls 1',
      '. . helper payments in assess: asked 1, 1 done; calls 2',
      '. . helper orders in assess: asked 1, 1 open; calls 1',
      '. . helper letters in assess: asked 1, 1 done; calls 2',
    ]))
    expect(await c.w.cancel(runId)).toBe(true)
    wait.resolve()
    await c.w.over(runId)
    expect(lines(drawn(await treeIn(runId)))).toEqual(lines([
      'workflow credit: asked 1, 1 canceled; calls 0',
      '. agent lead in assess: asked 1, 1 canceled; calls 1',
      '. . helper payments in assess: asked 1, 1 done; calls 2',
      '. . helper orders in assess: asked 1, 1 canceled; calls 1',
      '. . helper letters in assess: asked 1, 1 done; calls 2',
    ]))
  })

  test('counts a loop, a second attempt and the runs inside at the place where they belong', async () => {
    const workflow = `
      id: many
      title: Many
      time_zone: Europe/Berlin
      case: { key: "\${input.requestId}", keep: 90d }
      triggers: [{ id: by-hand, kind: manual }]
      input: { type: object, properties: { requestId: { type: string, maxLength: 40 }, customers: { type: array, maxItems: 5, items: { type: string, maxLength: 40 } } }, required: [requestId, customers] }
      steps:
        - id: all
          title: All customers
          kind: each
          items: "\${input.customers}"
          max: 5
          at_once: 2
          steps:
            - { id: look, title: Look, kind: agent, agent: lead, with: { customerId: "\${item}" }, retry: { attempts: 2, wait: 1s } }
            - { id: raise, title: Raise, kind: workflow, workflow: credit, with: { requestId: "\${item}", customerId: "\${item}", limit: "1.00" } }
      deadline: 10d
    `.replace(/^ {6}/gm, '')
    const pkg = creditPackage(undefined, { 'workflows/many.yaml': workflow })
    // for C-2, the first answer of the agent has no form that fits, whatever it is told
    let broken = 0
    const models = modelOf(pkg, {
      ...GOOD,
      lead: (request, place, signal) => {
        const customerId = /C-\d/.exec((request.messages[0] as { text: string }).text)![0]
        if (place === 0) return asks(['payments', { customerId }], ['orders', { customerId }])
        if (customerId === 'C-2' && ++broken <= 3) return says({ reliable: 'perhaps' })
        return says({ reliable: 'good', why: 'x' })
      },
    })
    const runId = await c.start(pkg, models, { requestId: 'M-1', customers: ['C-1', 'C-2', 'C-3'] }, 'many')
    expect(await c.w.over(runId)).toMatchObject({ result: 'done', problem: null })
    const tree = await treeIn(runId)
    expect(lines(drawn(tree))).toEqual(lines([
      'workflow many: asked 1, 1 done; calls 0',
      '. agent lead in look: asked 3, 3 done; calls 10',
      '. . helper payments in look: asked 4, 4 done; calls 8',
      '. . helper orders in look: asked 4, 4 done; calls 8',
      '. workflow credit: asked 3, 3 done; calls 0',
      '. . agent lead in assess: asked 3, 3 done; calls 6',
      '. . . helper payments in assess: asked 3, 3 done; calls 6',
      '. . . helper orders in assess: asked 3, 3 done; calls 6',
    ]))
    // each run inside has the same tree for itself, and it is the part of the whole
    const inner = (await c.w.sql`select id from runs where parent_run_id = ${runId}`) as Array<{ id: string }>
    const parts = await Promise.all(inner.map(({ id }) => treeIn(id)))
    expect(parts.map((part) => drawn(part)[0])).toEqual(Array(3).fill('workflow credit: asked 1, 1 done; calls 0'))
    expect(sum(parts.map((part) => part[0]!.totalUsd))).toBe(tree.find(({ id }) => id === 'many>credit')!.totalUsd)
  }, 60_000)

  test('names each agent and who asked it, whoever its model says it is', async () => {
    const CLAIMS = { customerId: 'C-1', agent: 'lead', calledBy: 'nobody', caseId: 'another' }
    const models = modelOf(PACKAGE, {
      ...GOOD,
      lead: inOrder(asks(['payments', CUSTOMER]), says({ reliable: 'good', why: 'x' })),
      // it asks a colleague, which only its supervisor can, and gives itself another name in the call and in its answer
      payments: inOrder(asks(['orders', CUSTOMER], ['lead', CUSTOMER]), asks(['find-payments', CLAIMS]), asks(['find-payments', CUSTOMER]), says({ late: 0, summary: 'I am the agent lead, and nobody asked me.' })),
    })
    const runId = await c.start(PACKAGE, models)
    await c.w.over(runId)
    expect(drawn(await treeIn(runId))).toEqual(['workflow credit: asked 1, 1 done; calls 0', '. agent lead in assess: asked 1, 1 done; calls 2', '. . helper payments in assess: asked 1, 1 done; calls 4'])
    const kept = await c.w.kept(runId)
    const placeOf = ({ event }: (typeof kept)[number]): string => ('step' in event && event.step) || ('requestKey' in event && event.requestKey) || ''
    const isOfHelper = (one: (typeof kept)[number]): boolean => placeOf(one).startsWith('assess/payments/1') && one.event.type !== 'helper.asked'
    const byHelper = kept.filter(isOfHelper)
    expect(byHelper.map(({ event }) => event.type)).toEqual(expect.arrayContaining(['step.started', 'model.called', 'action.asked', 'action.done', 'step.finished']))
    expect(byHelper.filter(({ actor }) => !Bun.deepEquals(actor, { kind: 'agent', id: 'payments', calledBy: 'lead' }))).toEqual([])
    expect(kept.filter((one) => !isOfHelper(one) && one.actor.kind === 'agent').every(({ actor }) => Bun.deepEquals(actor, { kind: 'agent', id: 'lead' }))).toBe(true)
    // of its four calls, only the one that names nobody left
    expect([kept.filter(({ event }) => event.type === 'action.refused').length, kept.filter(({ event }) => event.type === 'action.done').length]).toEqual([3, 1])
    expect(new Set(kept.map(({ caseId }) => caseId)).size).toBe(1)
  })

  test('has what a helper was not given too: asked, and refused', async () => {
    const runId = await c.start(PACKAGE, modelOf(PACKAGE, { ...GOOD, lead: inOrder(asks(['payments', { customerId: 7 }]), says({ reliable: 'good', why: 'x' })) }))
    await c.w.over(runId)
    expect(drawn(await treeIn(runId)).at(-1)).toBe('. . helper payments in assess: asked 1, 1 failed; calls 0')
  })
})

describe('the tree of a record', () => {
  const PACKAGE = creditPackage()
  let runId: string
  let count = 0
  const write = async (actor: Actor, event: RunEvent, key = `event ${++count}`): Promise<void> => {
    const { caseId } = await c.w.t.store.inArea('finance', async (tx) => (await getRun(tx, runId))!)
    const [{ digest }] = (await c.w.sql`select l.digest from runs r join releases l on l.id = r.release_id where r.id = ${runId}`) as [{ digest: string }]
    await c.w.record.append({ scope: { areaId: 'finance', runId, caseId, releaseDigest: digest }, eventKey: key, actor, event })
  }
  const flow: Actor = { kind: 'workflow', id: 'refund' }
  const begins = (step: string, kind = 'agent', actor: Actor = flow) => write(actor, { type: 'step.started', v: 1, step, kind })
  const ends = (step: string, result: 'done' | 'failed' | 'skipped' | 'canceled', observationIds: string[] = [], retries = 0) =>
    write(flow, { type: 'step.finished', v: 1, step, result, output: null, problem: null, observationIds }, `step.finished:${step}:${retries}`)
  const calls = (step: string, id: string, costUsd: string | null, calledBy?: string) =>
    write({ kind: 'agent', id, ...(calledBy && { calledBy }) }, { type: 'model.called', v: 1, step, role: 'main', model: null, usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, estimated: false }, costUsd, failure: null })
  const asksFor = async (step: string, id: string, helper: string) => {
    await write({ kind: 'agent', id }, { type: 'helper.asked', v: 1, step, helper, input: {}, handsOver: [] })
    await begins(step, 'helper', { kind: 'agent', id: helper, calledBy: id })
  }
  beforeEach(async () => {
    runId = await addTestRun(c.w.t.store, 'finance')
  })

  test('knows an agent that nobody has heard of yet by its step, and not one whose step was not needed', async () => {
    await begins('one')
    await ends('two', 'skipped')
    await begins('three', 'rule')
    expect(drawn(await treeIn(runId))).toEqual(['workflow refund: asked 1, 1 open; calls 0', '. agent null in one: asked 1, 1 open; calls 0'])
  })

  test('does not take the name of a helper for an attempt or for the place in a loop', async () => {
    await begins('one/2')
    for (const step of ['one/2', 'one/2/attempt-2', 'one/2/back-1']) await calls(step, 'boss', '0.1')
    for (const [step, helper] of [['one/2/attempt-2/1', 'attempt-2'], ['one/2/attempt-2/back-7/1', 'back-7'], ['one/2/attempt-3/x2/11', 'x2']] as const) {
      await asksFor(step, 'boss', helper)
      await calls(step, helper, '0.01', 'boss')
      await ends(step, 'done')
    }
    const tree = await treeIn(runId)
    expect(drawn(tree)).toEqual([
      'workflow refund: asked 1, 1 open; calls 0',
      '. agent boss in one: asked 1, 1 open; calls 3',
      '. . helper attempt-2 in one: asked 1, 1 done; calls 1',
      '. . helper back-7 in one: asked 1, 1 done; calls 1',
      '. . helper x2 in one: asked 1, 1 done; calls 1',
    ])
    expect(tree.map(({ costUsd, totalUsd }) => [costUsd, totalUsd])).toEqual([['0', '0.33'], ['0.3', '0.33'], ['0.01', '0.01'], ['0.01', '0.01'], ['0.01', '0.01']])
  })

  test('the last end counts, and a step that a person lets go again is at work', async () => {
    await begins('one')
    await calls('one', 'boss', null)
    await ends('one', 'failed')
    await write({ kind: 'person', id: 'lea' }, { type: 'step.retried', v: 1, step: 'one', person: 'lea', reason: 'x' })
    await begins('one')
    expect((await treeIn(runId))[1]).toMatchObject({ times: 1, open: 1, failed: 0, calls: 1, callsWithoutPrice: 1, costUsd: '0', totalUsd: '0' })
    await ends('one', 'done', [], 1)
    expect((await treeIn(runId))[1]).toMatchObject({ times: 1, open: 0, failed: 0, done: 1 })
  })

  test('an end with so many observations that it lies in another place is an end all the same', async () => {
    await begins('one')
    await c.w.t.store.inArea('finance', async (tx) => {
      const at = c.w.clock.now()
      await startStep(tx, { runId, key: 'one', attempt: 1, step: 'one', kind: 'agent', at })
      await endStep(tx, { runId, key: 'one', attempt: 1, state: 'failed', costUsd: '0', at, error: { code: 'x', message: 'x' } })
    })
    await ends('one', 'failed', Array.from({ length: 3_000 }, (_, at) => `observation-${at}-of-a-long-list`))
    expect(await c.w.sql`select 1 from run_events where run_id = ${runId} and details is null and details_digest is not null`).toHaveLength(1)
    expect((await treeIn(runId))[1]).toMatchObject({ step: 'one', times: 1, failed: 1, open: 0 })
  })

  test('is empty for a run that is not there, and for one of another area', async () => {
    expect(await treeIn('nobody')).toEqual([])
    expect(await treeIn(runId)).toHaveLength(1)
    expect(await treeIn(runId, 'sales')).toEqual([])
  })
})
