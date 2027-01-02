/** What a stop does to runs on the real engine, with their rows and their record in PostgreSQL. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ActionGateway, ActionRequest, Stop } from '../../contracts/index.ts'
import { flow, packageWith, workflowFile } from '../../interpreter/__tests__/made-up.ts'
import { verifyRecord } from '../../record/index.ts'
import { RunsWorld } from '../../runs/__tests__/world.ts'
import { innerRunId } from '../../runs/index.ts'
import { sha256 } from '../../store/index.ts'
import { MemoryGateway, ScriptedModel } from '../../testing/index.ts'
import { type NewStop, PauseKeeper, type StoppedBy } from '../index.ts'

const HOUR = 3_600_000
let w: RunsWorld
beforeAll(async () => {
  w = await RunsWorld.open()
}, 30_000)
afterAll(() => w?.drop())

/** What reached the business systems, in this order. */
const sent: string[] = []
/** What a call does before the gateway looks for a stop, and what it does at the business system. */
let onTheWay: (id: string) => Promise<void>
let atTheSystem: (id: string) => Promise<void>
/** Asks for a stop of the tool before it sends anything, as the gateway does. */
const newGateway = (): ActionGateway => {
  const inner = new MemoryGateway({
    reads: { 'get-invoice': { run: async ({ invoiceId }) => (sent.push(`read ${String(invoiceId)}`), await atTheSystem(String(invoiceId)), { invoiceId: String(invoiceId), amount: '40.00', status: 'paid' }) } },
    actions: { 'book-refund': { key: ['invoiceId'], run: async ({ invoiceId }) => (sent.push(`book ${String(invoiceId)}`), await atTheSystem(String(invoiceId)), { refundId: `G-${String(invoiceId)}` }) } },
  })
  return {
    act: async (request, signal) => {
      await onTheWay(String(request.input.invoiceId))
      const { scope: { areaId, runId }, tool, agentId } = request
      const stop = await w.stops.covering({ areaId, runId, toolId: tool.id, connection: 'ledgerly', ...(agentId && { agentId }) })
      return stop ? { kind: 'refused', code: 'stopped', message: 'A person stopped this. Do not try it another way.' } : inner.act(request, signal)
    },
  }
}
beforeEach(async () => {
  for (const { stopId } of await w.stops.open('finance')) await w.switches.lift('finance', stopId, 'The test before is over.', otto)
  sent.length = 0
  w.warnings.length = 0
  onTheWay = atTheSystem = async () => {}
  w.outside.gateway = newGateway()
})

const read = (id: string, more = '') => `{ id: ${id}, title: ${id}, kind: read, read: get-invoice, with: { invoiceId: ${id} }${more} }`
const book = (id: string, more = '') => `{ id: ${id}, title: ${id}, kind: action, action: book-refund, with: { invoiceId: ${id}, amount: "40.00" }${more} }`
const ask = (id: string) => `{ id: ${id}, title: ${id}, kind: ask, to: role:finance-lead, question: Why?, form: [{ id: why, label: Why, kind: text }], deadline: 1d }`
const otto: StoppedBy = { kind: 'person', id: 'otto' }

async function set(stop: Partial<NewStop>): Promise<Stop> {
  const result = await w.switches.set('finance', { covers: 'area', id: null, form: 'pause', reason: 'Odd amounts.', ...stop }, otto)
  if (result.kind === 'refused') throw new Error(result.message)
  return result.stop
}
/** Takes it away, and tells the runs as the program does. */
async function goOn(...stops: Stop[]): Promise<void> {
  for (const { stopId } of stops) expect(await w.switches.lift('finance', stopId, 'Repaired.', otto)).toBe('lifted')
  await w.keeper.round()
}
/** Until the run is over. The keeper goes on with its rounds meanwhile, as in the program: a run can come to its stop just when that ends. */
async function over(runId: string) {
  await w.until(async () => (await w.keeper.round(), (await w.engine.result(runId)) !== null), `the end of ${runId}`)
  return await w.over(runId)
}
const stateOf = async (runId: string) => (await w.row(runId)).state
const waitsAt = async (runId: string) => ((await w.sql`select step, stop_id from stopped_runs where run_id = ${runId} order by step`) as Array<{ step: string; stop_id: string }>).map(({ step }) => step)
const paused = (runId: string, ...steps: string[]) => w.until(async () => (await waitsAt(runId)).join() === steps.join() && (await stateOf(runId)) === 'paused', `${runId} to wait at ${steps.join()}`)
const isSound = async (runId: string) => expect((await verifyRecord({ store: w.t.store }, { areaId: 'finance', runId })).problem).toBeNull()

/** Holds the call about `id` until the test lets it go. */
function gate(id: string) {
  const begun = Promise.withResolvers<void>()
  const opened = Promise.withResolvers<void>()
  return { begun: begun.promise, open: () => opened.resolve(), hold: async (other: string) => (other === id ? (begun.resolve(), opened.promise) : undefined) }
}
const wordsOf = async (runId: string) => (await w.events(runId)).flatMap(event => (event.type === 'run.stopped' || event.type === 'run.continued' ? [{ type: event.type, stopId: event.stopId, person: event.person, reason: event.reason }] : []))

describe('a paused run', () => {
  test.each(['run', 'workflow', 'release', 'area'] as const)('waits before its next step, for a stop of the %s, and goes on by itself when that is taken away', async covers => {
    const { begun, open, hold } = gate('first')
    atTheSystem = hold
    const runId = await w.start(flow(`- ${book('first')}\n- ${book('second')}\n- ${read('third')}`))
    await begun
    const stop = await set({ covers, id: { run: runId, workflow: 'flow', release: (await w.row(runId)).releaseId, area: null }[covers] })
    // It was at the business system when the stop came, so it comes to its end. The next one does not begin
    open()
    await paused(runId, 'second')
    expect(await w.states(runId)).toEqual({ first: 'done' })
    expect(sent).toEqual(['book first'])
    // Nobody tells it that the stop is over, because it is not
    expect(await w.keeper.round()).toEqual({ ended: 0, told: 0, moved: 0, reminded: 0, begun: 0, over: 0 })
    await goOn(stop)
    expect(await over(runId)).toMatchObject({ result: 'done' })
    expect(sent).toEqual(['book first', 'book second', 'read third'])
    expect(await wordsOf(runId)).toEqual([
      { type: 'run.stopped', stopId: stop.stopId, person: 'otto', reason: 'Odd amounts.' },
      { type: 'run.continued', stopId: stop.stopId, person: 'otto', reason: 'Repaired.' },
    ])
    expect(await waitsAt(runId)).toEqual([])
    await isSound(runId)
  }, 30_000)

  test('a stop that comes between two steps of the program finds the action on its way: nothing is sent, and it is sent once afterwards', async () => {
    const { begun, open, hold } = gate('first')
    onTheWay = hold
    const runId = await w.start(flow(`- ${book('first')}`))
    await begun
    const stop = await set({ covers: 'run', id: runId })
    open()
    await paused(runId, 'first')
    expect(sent).toEqual([])
    await goOn(stop)
    expect(await over(runId)).toMatchObject({ result: 'done' })
    expect(sent).toEqual(['book first'])
    await isSound(runId)
  }, 30_000)

  test('a run that starts during the stop is taken, and waits before its first step', async () => {
    const stop = await set({})
    const runId = await w.start(flow(`- ${read('first')}`))
    await paused(runId, 'first')
    expect((await w.events(runId)).map(({ type }) => type)).toEqual(['run.started', 'run.stopped'])
    await goOn(stop)
    expect(await over(runId)).toMatchObject({ result: 'done' })
  }, 30_000)

  test('the program ends and starts again while runs wait: they wait on, and go on afterwards', async () => {
    const stop = await set({})
    const pkg = flow(`- ${read('first')}`)
    const runs = [await w.start(pkg), await w.start(pkg), await w.start(pkg)]
    for (const runId of runs) await paused(runId, 'first')
    await w.restart()
    for (const runId of runs) expect(await stateOf(runId)).toBe('paused')
    // Taken away while no program runs: the next one tells the runs
    expect(await w.switches.lift('finance', stop.stopId, 'Repaired.', otto)).toBe('lifted')
    await w.restart()
    await w.keeper.round()
    for (const runId of runs) {
      expect(await over(runId)).toMatchObject({ result: 'done' })
      expect(await wordsOf(runId)).toHaveLength(2)
    }
    expect(sent).toHaveLength(3)
  }, 30_000)

  test('nobody has told it that the stop is over: after ten minutes it looks by itself', async () => {
    const stop = await set({})
    const runId = await w.start(flow(`- ${read('first')}`))
    await paused(runId, 'first')
    // Still there: it looks, and waits on
    const steps = await w.engineSteps(runId)
    w.clock.forward(601_000)
    await w.until(async () => (await w.engineSteps(runId)) > steps, 'a second look')
    expect(await stateOf(runId)).toBe('paused')
    expect(await w.switches.lift('finance', stop.stopId, 'Repaired.', otto)).toBe('lifted')
    w.clock.forward(601_000)
    expect(await over(runId)).toMatchObject({ result: 'done' })
    expect(await wordsOf(runId)).toHaveLength(2)
  }, 30_000)

  test('two branches wait each at its place, and both go on; two stops hold it until both are gone', async () => {
    const ofRun = await set({ reason: 'One.' })
    const runId = await w.start(flow(`- { id: both, title: B, kind: parallel, branches: [{ id: a, title: A, steps: [${book('left')}] }, { id: b, title: B, steps: [${book('right')}] }] }\n- ${read('after')}`))
    await paused(runId, 'both')
    const second = await set({ covers: 'workflow', id: 'flow', reason: 'Two.' })
    await goOn(ofRun)
    await w.until(async () => (await wordsOf(runId)).length === 3, 'the second stop')
    expect(await stateOf(runId)).toBe('paused')
    await goOn(second)
    expect(await over(runId)).toMatchObject({ result: 'done' })
    expect(sent.toSorted()).toEqual(['book left', 'book right', 'read after'])
    expect((await wordsOf(runId)).map(({ type, reason }) => `${type} ${reason}`)).toEqual(['run.stopped One.', 'run.continued Repaired.', 'run.stopped Two.', 'run.continued Repaired.'])

    const { begun, open, hold } = gate('before')
    atTheSystem = hold
    const other = await w.start(flow(`- ${read('before')}\n- { id: both, title: B, kind: parallel, branches: [{ id: a, title: A, steps: [${read('x')}, ${book('left')}] }, { id: b, title: B, steps: [${read('y')}, ${book('right')}] }] }`))
    await begun
    const tool = await set({ covers: 'tool', id: 'book-refund' })
    open()
    await paused(other, 'left', 'right')
    await goOn(tool)
    expect(await over(other)).toMatchObject({ result: 'done' })
    await isSound(other)
  }, 30_000)

  test('one tool, or its connection, or one agent is stopped: what does not need it goes on', async () => {
    const pkg = packageWith(workflowFile('flow', `- ${read('look')}\n- ${book('pay')}`), workflowFile('reading', `- ${read('look')}`))
    const stop = await set({ covers: 'tool', id: 'book-refund' })
    const [paying, reading] = [await w.start(pkg), await w.start(pkg, {}, { workflow: 'reading' })]
    expect(await over(reading)).toMatchObject({ result: 'done' })
    await paused(paying, 'pay')
    expect(await w.states(paying)).toEqual({ look: 'done' })
    await goOn(stop)
    expect(await over(paying)).toMatchObject({ result: 'done' })

    const other = await set({ covers: 'connection', id: 'another-system' })
    expect(await over(await w.start(pkg, {}, { workflow: 'reading' }))).toMatchObject({ result: 'done' })
    await goOn(other)
  }, 30_000)

  test('a stop of the outer run holds the run that its step has started, and both go on', async () => {
    const pkg = packageWith(workflowFile('flow', '- { id: more, title: More, kind: workflow, workflow: inner }'), workflowFile('inner', `- ${read('first')}\n- ${book('second')}`))
    const { begun, open, hold } = gate('first')
    atTheSystem = hold
    const runId = await w.start(pkg)
    await begun
    const stop = await set({ covers: 'run', id: runId })
    open()
    const inner = innerRunId(runId, 'more')
    await paused(inner, 'second')
    expect(await wordsOf(inner)).toHaveLength(1)
    await goOn(stop)
    expect(await over(runId)).toMatchObject({ result: 'done' })
    expect(await over(inner)).toMatchObject({ result: 'done' })
    expect((await wordsOf(inner)).map(({ type }) => type)).toEqual(['run.stopped', 'run.continued'])
    await isSound(inner)
  }, 30_000)

  test('its time goes on: when that is over, the run is overdue, and its "on_failure" waits for the stop too', async () => {
    const stop = await set({})
    const runId = await w.start(flow(`- ${read('first')}`, `deadline: 1h\non_failure: { steps: [${read('tell')}] }`))
    await paused(runId, 'first')
    w.clock.forward(HOUR + 1_000)
    await w.until(async () => (await waitsAt(runId)).join() === 'tell', 'the steps of "on_failure"')
    expect(await stateOf(runId)).toBe('paused')
    expect(await w.states(runId)).toEqual({ first: 'canceled' })
    await goOn(stop)
    expect(await over(runId)).toMatchObject({ result: 'overdue', problem: { code: 'overdue' } })
    expect(sent).toEqual(['read tell'])
    await isSound(runId)
  }, 30_000)

  test('an agent hears nothing of a stop of its run, and its model is asked once', async () => {
    const models = new ScriptedModel([{ calls: [{ name: 'get-invoice', input: { invoiceId: 'R-1' } }] }, '{"amount":"40.00","reason":"late"}'])
    w.outside.models = models
    const { begun, open, hold } = gate('R-1')
    onTheWay = hold
    const runId = await w.start(flow('- { id: letter, title: L, kind: agent, agent: letter-reader, with: { invoiceId: R-1, letter: Please. } }'))
    await begun
    const stop = await set({ covers: 'run', id: runId })
    open()
    await w.until(async () => (await stateOf(runId)) === 'paused', 'the agent to wait')
    expect(sent).toEqual([])
    await goOn(stop)
    expect(await over(runId)).toMatchObject({ result: 'done' })
    expect(sent).toEqual(['read R-1'])
    expect(models.requests).toHaveLength(2)
    expect(JSON.stringify(models.requests)).not.toContain('stopped')
    await isSound(runId)
  }, 30_000)

  test('a stop of the tool of an agent is an answer that the model reads, and the agent goes on without it', async () => {
    const models = new ScriptedModel([{ calls: [{ name: 'get-invoice', input: { invoiceId: 'R-1' } }] }, '{"amount":"40.00","reason":"late"}'])
    w.outside.models = models
    const stop = await set({ covers: 'tool', id: 'get-invoice' })
    const runId = await w.start(flow('- { id: letter, title: L, kind: agent, agent: letter-reader, with: { invoiceId: R-1, letter: Please. } }'))
    expect(await over(runId)).toMatchObject({ result: 'done' })
    expect(sent).toEqual([])
    expect(JSON.stringify(models.requests[1])).toContain('A person stopped this.')
    await goOn(stop)
  }, 30_000)
})

describe('a stop that ends', () => {
  test('one run: it is over with the reason, its question is gone, and the stop ends itself', async () => {
    const [runId, other] = [await w.start(flow(`- ${ask('why')}\n- ${book('pay')}`)), await w.start(flow(`- ${ask('why')}`))]
    const [question] = [await w.question(runId), await w.question(other)]
    const stop = await set({ covers: 'run', id: runId, form: 'end', reason: 'Wrong customer.' })
    expect(await w.keeper.round()).toEqual({ ended: 1, told: 0, moved: 0, reminded: 0, begun: 0, over: 0 })
    expect(await over(runId)).toEqual({ result: 'canceled', output: null, problem: { code: 'canceled', message: 'A person stopped it: Wrong customer.' } })
    expect((await w.questions.get('finance', question!.questionId))!.state).toBe('withdrawn')
    expect((await w.events(runId)).slice(-4).map(({ type }) => type)).toEqual(['run.stopped', 'question.answered', 'step.finished', 'run.finished'])
    expect((await w.stops.open('finance')).map(({ stopId }) => stopId)).not.toContain(stop.stopId)
    expect(await stateOf(other)).toBe('waiting')
    await w.cancel(other)
    await isSound(runId)
  }, 30_000)

  test('an agent: every run that comes to it ends there, and no other one', async () => {
    w.outside.models = new ScriptedModel([])
    const stop = await set({ covers: 'agent', id: 'letter-reader', form: 'end' })
    const [reads, writes] = [await w.start(flow('- { id: letter, title: L, kind: agent, agent: letter-reader, with: { invoiceId: R-1, letter: Please. } }')), await w.start(flow(`- ${book('pay')}`))]
    expect(await w.over(writes)).toMatchObject({ result: 'done' })
    await paused(reads, 'letter')
    expect((await w.keeper.round()).ended).toBe(1)
    expect(await over(reads)).toMatchObject({ result: 'canceled' })
    await goOn(stop)
  }, 30_000)

  test('a workflow: its open runs end with the runs inside them, and what starts afterwards ends too, until it is taken away', async () => {
    const pkg = packageWith(workflowFile('flow', '- { id: more, title: More, kind: workflow, workflow: inner }'), workflowFile('inner', `- ${ask('why')}`))
    const runs = [await w.start(pkg), await w.start(pkg)]
    for (const runId of runs) await w.question(innerRunId(runId, 'more'))
    const stop = await set({ covers: 'workflow', id: 'flow', form: 'end' })
    expect((await w.keeper.round()).ended).toBe(2)
    for (const runId of runs) for (const id of [runId, innerRunId(runId, 'more')]) expect(await over(id)).toMatchObject({ result: 'canceled' })
    const later = await w.start(pkg)
    await paused(later, 'more')
    expect((await w.keeper.round()).ended).toBe(1)
    await goOn(stop)
    const free = await w.start(pkg)
    await w.question(innerRunId(free, 'more'))
    await w.cancel(free)
  }, 30_000)

  test('in the middle of an action: the action comes to its end there, and nothing follows', async () => {
    const { begun, open, hold } = gate('first')
    atTheSystem = hold
    const runId = await w.start(flow(`- ${book('first')}\n- ${book('second')}`))
    await begun
    const stop = await set({ form: 'end' })
    expect((await w.keeper.round()).ended).toBe(1)
    open()
    expect(await over(runId)).toMatchObject({ result: 'canceled' })
    await Bun.sleep(100)
    expect(sent).toEqual(['book first'])
    await goOn(stop)
  }, 30_000)

  test('a run that comes to its end in the same moment stays as it ended', async () => {
    const stop = await set({ form: 'end', covers: 'workflow', id: 'flow' })
    await goOn(stop)
    for (let i = 0; i < 6; i++) {
      const runId = await w.start(flow(`- ${read('first')}`))
      await w.until(async () => sent.length > i)
      const again = await set({ form: 'end', covers: 'workflow', id: 'flow' })
      await w.keeper.round()
      const { result } = await over(runId)
      expect(result).toBeOneOf(['done', 'canceled'])
      expect(await stateOf(runId)).toBe(result)
      expect((await w.events(runId)).filter(({ type }) => type === 'run.finished')).toHaveLength(1)
      await isSound(runId)
      await goOn(again)
    }
  }, 60_000)
})

describe('an approval', () => {
  const withoutApproval = ({ approvalId: _, ...request }: ActionRequest): ActionRequest => request
  const approvals = (): ActionGateway => {
    const inner = newGateway()
    return {
      act: async (request, signal) => {
        const { scope, requestKey, tool, input, approvalId, observationIds } = request
        if (tool.kind === 'read') return inner.act(request, signal)
        const state = approvalId ? (await w.approvals.get(scope.areaId, approvalId))!.state : null
        if (state === 'given') return inner.act(withoutApproval(request), signal)
        if (state !== null && state !== 'open') return { kind: 'refused', code: 'approval_refused', message: 'A person said no.' }
        const now = w.clock.now().getTime()
        const approval = await w.approvals.ask({
          scope, requestKey, digest: sha256(`${scope.runId} ${now}`), actionId: tool.id, input, title: 'Book a refund', amount: { value: '900.00', currency: 'EUR' }, effect: 'final', observationIds: [...observationIds], askedBy: 'refund-above-500', excluded: ['mia'], twoPeople: false,
          people: { role: 'role:finance-lead', standInRole: 'role:finance-head', deadline: new Date(now + 48 * HOUR).toISOString(), end: new Date(now + 96 * HOUR).toISOString() },
        })
        return { kind: 'waiting', approvalId: approval.approvalId }
      },
    }
  }
  const approvalOf = async (runId: string) => {
    let id: string | undefined
    await w.until(async () => (id = ((await w.sql`select id from approvals where run_id = ${runId} and state = 'open'`) as Array<{ id: string }>)[0]?.id) !== undefined, 'an approval')
    return id!
  }
  const decide = (approvalId: string, answer: 'yes' | 'no') => w.approvals.decide({ areaId: 'finance', approvalId, person: 'lea', answer, reason: answer === 'no' ? 'Too much.' : null })
  beforeEach(() => {
    w.outside.gateway = approvals()
  })

  test.each([['run', null], ['workflow', 'flow'], ['tool', 'book-refund'], ['area', null]] as const)('of something stopped (%s) cannot be given; the person sees the reason, and can give it afterwards', async (covers, id) => {
    const runId = await w.start(flow(`- ${book('pay')}`))
    const approvalId = await approvalOf(runId)
    const stop = await set({ covers, id: covers === 'run' ? runId : id, reason: 'The bank is closed.' })
    expect(await decide(approvalId, 'yes')).toEqual({ kind: 'refused', problem: { code: 'stopped', message: 'This is stopped now, so it cannot be approved. The reason: The bank is closed.' } })
    expect((await w.approvals.get('finance', approvalId))!).toMatchObject({ state: 'open', decisions: [] })
    await goOn(stop)
    expect(await decide(approvalId, 'yes')).toMatchObject({ kind: 'taken' })
    expect(await over(runId)).toMatchObject({ result: 'done' })
    expect(sent).toEqual(['book pay'])
  }, 30_000)

  test('of what is paused until a time: the person reads when to come back', async () => {
    const runId = await w.start(flow(`- ${book('pay')}`))
    const approvalId = await approvalOf(runId)
    const ends = new Date(w.clock.now().getTime() + 2 * HOUR)
    await set({ covers: 'tool', id: 'book-refund', reason: 'The bank is closed.', until: ends })
    const answer = await decide(approvalId, 'yes')
    expect(answer).toEqual({ kind: 'refused', problem: { code: 'stopped', message: expect.stringMatching(/^This is paused until \w+day, \d+ \w+ \d{4} at \d\d:\d\d \(Europe\/Berlin\), so it cannot be approved before then\. The reason: The bank is closed\.$/) } })
    w.clock.forward(3 * HOUR)
    await new PauseKeeper({ store: w.t.store, clock: w.clock, log: { warn: (event) => void w.warnings.push(event) } }).round()
    expect(await decide(approvalId, 'yes')).toMatchObject({ kind: 'taken' })
    expect(await over(runId)).toMatchObject({ result: 'done' })
  }, 30_000)

  test('a no is taken also then, because it changes nothing outside', async () => {
    const runId = await w.start(flow(`- ${book('pay')}`))
    const approvalId = await approvalOf(runId)
    const stop = await set({})
    expect(await decide(approvalId, 'no')).toMatchObject({ kind: 'taken' })
    await goOn(stop)
    expect(await over(runId)).toMatchObject({ result: 'failed', problem: { code: 'approval_refused' } })
    expect(sent).toEqual([])
  }, 30_000)

  test('given before the stop, it lets nothing happen while the stop holds, and is still good afterwards', async () => {
    const { begun, open, hold } = gate('pay')
    onTheWay = hold
    const runId = await w.start(flow(`- ${book('pay')}`))
    expect(await decide(await approvalOf(runId), 'yes')).toMatchObject({ kind: 'taken' })
    await begun
    const stop = await set({ covers: 'connection', id: 'ledgerly' })
    open()
    await paused(runId, 'pay')
    expect(sent).toEqual([])
    await goOn(stop)
    expect(await over(runId)).toMatchObject({ result: 'done' })
    expect(sent).toEqual(['book pay'])
    expect((await w.steps(runId)).map(({ attempt, state }) => [attempt, state])).toEqual([[1, 'done']])
  }, 30_000)
})
