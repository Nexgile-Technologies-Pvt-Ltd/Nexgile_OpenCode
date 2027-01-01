/** Workflows on the real engine, with their rows and their record in PostgreSQL. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { type ActionGateway, approvalSignal, type JsonObject } from '../../contracts/index.ts'
import { packageWith, workflowFile } from '../../interpreter/__tests__/made-up.ts'
import { flow } from '../../interpreter/__tests__/made-up.ts'
import { verifyRecord } from '../../record/index.ts'
import { listAreaEvents, listWaitsFor, sha256 } from '../../store/index.ts'
import { MemoryGateway, ScriptedModel, SystemSays } from '../../testing/index.ts'
import { innerRunId, RunIsOver } from '../index.ts'
import { RunsWorld } from './world.ts'

const HOUR = 3_600_000
let w: RunsWorld
const invoice = (invoiceId: string) => ({ invoiceId, amount: '40.00', status: 'paid' })
/** While a name is in here, the system says no to everything about it. */
const closed = new Set<string>()
const newGateway = () => {
  const say = (invoiceId: string) => {
    if (closed.has(invoiceId)) throw new SystemSays('refused', 'closed')
  }
  return new MemoryGateway({
    reads: { 'get-invoice': { run: ({ invoiceId }) => (say(String(invoiceId)), invoice(String(invoiceId))) } },
    actions: { 'book-refund': { key: ['invoiceId'], run: ({ invoiceId }) => (say(String(invoiceId)), { refundId: `G-${String(invoiceId)}` }) } },
  })
}
const read = (id: string, more = '') => `{ id: ${id}, title: ${id}, kind: read, read: get-invoice, with: { invoiceId: ${id} }${more} }`
const ask = (id: string, more = '') => `{ id: ${id}, title: ${id}, kind: ask, to: role:finance-lead, question: Why?, form: [{ id: why, label: Why, kind: text }], deadline: 1d${more} }`

beforeAll(async () => {
  w = await RunsWorld.open()
}, 30_000)
afterAll(() => w?.drop())
beforeEach(() => {
  closed.clear()
  w.outside.gateway = newGateway()
  w.outside.content = async ({ value }) => ({ verdict: 'pass', value: value as never, found: [], marks: [], raisesApproval: false, gaps: [] })
})

const EVERY_KIND = () =>
  packageWith(
    workflowFile('inner', `- ${read('look')}`, 'output: { of: "${steps.look.output.invoiceId}" }'),
    workflowFile(
      'flow',
      `- { id: letter, title: L, kind: agent, agent: letter-reader, with: { invoiceId: R-1, letter: Please. } }
- { id: see, title: S, kind: read, read: get-invoice, with: { invoiceId: "\${input.invoiceId}" } }
- { id: decide, title: D, kind: rule, rule: refund-allowed, with: { amount: "\${steps.see.output.amount}", status: "\${steps.see.output.status}" } }
- { id: book, title: B, kind: action, action: book-refund, with: { invoiceId: "\${input.invoiceId}", amount: "\${steps.see.output.amount}" }, when: "\${steps.decide.output.allowed}" }
- { id: why, title: W, kind: ask, to: role:finance-lead, question: "Why \${steps.book.output.refundId}?", form: [{ id: note, label: Note, kind: text, required: true }], deadline: 1d }
- { id: sum, title: S, kind: code, connection: own, function: sum, version: "1", output: { type: integer } }
- id: both
  title: B
  kind: parallel
  branches:
    - { id: left, title: L, steps: [{ id: all, title: A, kind: each, items: "\${input.list}", at_once: 2, max: 9, steps: [{ id: item, title: I, kind: read, read: get-invoice, with: { invoiceId: "\${item}" } }], output: { of: "\${steps.item.output.invoiceId}" } }] }
    - { id: right, title: R, steps: [{ id: again, title: A, kind: repeat, max: 2, until: "\${steps.round.output.status} == 'paid'", steps: [{ id: round, title: R, kind: read, read: get-invoice, with: { invoiceId: R-9 } }] }] }
- { id: more, title: M, kind: workflow, workflow: inner }
- { id: skipped, title: S, kind: wait, for: 1h, when: "is_missing(\${steps.more.output.of})" }
- { id: paid, title: P, kind: wait, event: paid, key: "\${input.invoiceId}", deadline: 2d, output: { type: object, properties: { amount: { type: string } }, required: [amount] } }
- { id: rest, title: R, kind: wait, for: 1h }
- id: fork
  title: F
  kind: choose
  branches: [{ id: go, title: G, when: "\${steps.paid.output.amount} == '40.00'", steps: [{ id: done, title: D, kind: end, result: closed, message: "Paid \${steps.paid.output.amount}." }] }]
  otherwise: { steps: [] }`.replace('otherwise: { steps: [] }', `otherwise: { steps: [${read('other')}] }`),
      'output: { refund: "${steps.book.output.refundId}", note: "${steps.why.output.note}", all: "${steps.all.output}", of: "${steps.more.output.of}" }'.replace('all: "${steps.all.output}", ', ''),
    ),
  )
const ANSWERS = () => new ScriptedModel([{ calls: [{ name: 'get-invoice', input: { invoiceId: 'R-1' } }] }, '{"amount":"40.00","reason":"late"}'])

/** Does what people and other systems do in that run, until it is over. */
async function accompany(runId: string, invoiceId: string, meanwhile: () => Promise<void> = async () => {}): Promise<void> {
  let isTold = false
  while ((await w.engine.result(runId)) === null) {
    const states = await w.states(runId)
    // The answer may have come while the row of the step still says that it waits
    const question = await w.openQuestion(runId)
    if (question) {
      expect(await w.questions.answer({ areaId: 'finance', questionId: question.questionId, person: 'lea', answer: { note: 'It was late.' } })).toMatchObject({ kind: 'taken' })
    }
    if (states.paid === 'waiting' && !isTold) isTold = (await w.waits.tell({ areaId: 'finance', event: 'paid', key: invoiceId, value: { amount: '40.00', more: 1 }, eventId: runId, by: { kind: 'person', id: 'person-2' } })) === 1
    if (states.rest === 'waiting') w.clock.forward(HOUR)
    await meanwhile()
    await Bun.sleep(5)
  }
}

/** What does not differ between two runs of the same workflow. */
const told = async (runId: string) =>
  JSON.parse(
    JSON.stringify((await w.kept(runId)).map(({ event, actor }) => ({ event, actor })))
      .replaceAll(runId, 'RUN')
      .replaceAll(innerRunId(runId, 'more'), 'INNER')
      .replace(/"observation-\d+"/g, '"observation"')
      .replace(/"(questionId|deadline|at)":"[^"]+"/g, '"$1":"x"')
      .replace(/"(ms|latencyMs|durationMs)":\d+/g, '"$1":0'),
  ) as Array<{ event: JsonObject }>
const byName = (events: Array<{ event: JsonObject }>) => events.map(one => JSON.stringify(one)).sort()

describe('a workflow with every kind of step', () => {
  test('comes to its end, and the rows, the record and the inner run say the same', async () => {
    w.outside.models = ANSWERS()
    const pkg = EVERY_KIND()
    const id = Bun.randomUUIDv7()
    const runId = await w.start(pkg, { invoiceId: id, list: ['A', 'B', 'A'] })
    await accompany(runId, id)

    expect(await w.engine.result(runId)).toEqual({ status: 'done', output: { result: 'done', end: { step: 'done', result: 'closed', message: 'Paid 40.00.' } } })
    const row = await w.row(runId)
    expect(row).toMatchObject({ state: 'done', error: null, output: { inline: { refund: `G-${id}`, note: 'It was late.', of: 'look' } } })
    expect(Number(row.costUsd)).toBeGreaterThan(0)
    expect(row.deadlineAt!.getTime() - row.createdAt.getTime()).toBe(30 * 24 * HOUR)
    expect(await w.states(runId)).toEqual({
      letter: 'done', see: 'done', decide: 'done', book: 'done', why: 'done', sum: 'done', both: 'done', all: 'done', 'item/1': 'done', 'item/2': 'done', 'item/3': 'done', again: 'done', 'round/1': 'done', more: 'done',
      skipped: 'skipped', paid: 'done', rest: 'done', fork: 'done', done: 'done',
    })
    const events = await w.events(runId)
    expect(events[0]).toMatchObject({ type: 'run.started', workflow: 'flow', input: { invoiceId: id } })
    expect(events.at(-1)).toMatchObject({ type: 'run.finished', result: 'done', output: row.output && 'inline' in row.output ? (row.output.inline as JsonObject) : null, costUsd: row.costUsd })
    for (const type of ['model.called', 'rule.decided', 'question.asked', 'question.answered'] as const) expect(events.some(event => event.type === type)).toBe(true)
    const ended = events.filter(event => event.type === 'step.finished').map(event => event.step)
    expect(ended).toHaveLength(new Set(ended).size)
    expect((await verifyRecord({ store: w.t.store }, { areaId: 'finance', runId })).problem).toBeNull()

    const inner = innerRunId(runId, 'more')
    expect(await w.row(inner)).toMatchObject({ state: 'done', parentRunId: runId, caseId: row.caseId, workflow: 'inner', startedBy: { kind: 'workflow', id: 'flow' }, output: { inline: { of: 'look' } } })
    expect((await w.events(inner)).map(({ type }) => type)).toEqual(['run.started', 'step.started', 'step.finished', 'run.finished'])
    expect(await w.sql`select * from event_waits`).toHaveLength(0)
  }, 30_000)

  test('the process ends again and again in the middle of it: the same steps, the same events, and the refund is booked once', async () => {
    const pkg = EVERY_KIND()
    const play = async (meanwhile?: (runId: string) => Promise<void>) => {
      w.outside.models = ANSWERS()
      const gateway = newGateway()
      w.outside.gateway = gateway
      const startedAt = w.clock.now()
      const invoiceId = Bun.randomUUIDv7()
      const runId = await w.start(pkg, { invoiceId, list: ['A', 'B', 'A'] }, { startedAt })
      await accompany(runId, invoiceId, () => meanwhile?.(runId) ?? Promise.resolve())
      expect(gateway.calls.filter(({ kind }) => kind === 'action')).toHaveLength(1)
      return { runId, told: byName(JSON.parse(JSON.stringify(await told(runId)).replaceAll(invoiceId, 'INVOICE'))) }
    }
    const whole = await play()
    let stops = 0
    let kept = 0
    const often = await play(async runId => {
      // It gets on by a step or two, and the process ends while it is at the next one
      const now = await w.engineSteps(runId)
      if (now < kept + 2) return
      kept = now
      stops++
      await w.restart()
    })
    expect(stops).toBeGreaterThan(10)
    expect(await w.states(often.runId)).toEqual(await w.states(whole.runId))
    expect(often.told).toEqual(whole.told)
    expect((await verifyRecord({ store: w.t.store }, { areaId: 'finance', runId: often.runId })).problem).toBeNull()
  }, 60_000)
})

describe('a person lets a failed step go again', () => {
  test('the run goes on from there, with a second attempt in the rows and a second end in the record', async () => {
    closed.add('bad')
    const runId = await w.start(flow(`- ${read('good')}\n- { id: all, title: All, kind: parallel, branches: [{ id: a, title: A, steps: [${read('bad')}] }, { id: b, title: B, steps: [${read('beside')}] }] }\n- ${read('after')}`))
    expect(await w.over(runId)).toMatchObject({ result: 'failed', problem: { code: 'closed', details: { step: 'bad' } } })
    expect(await w.states(runId)).toEqual({ good: 'done', all: 'failed', bad: 'failed', beside: 'done' })
    expect((await w.engine.result(runId))).toMatchObject({ status: 'failed', step: 'bad' })

    closed.clear()
    const calls = () => (w.outside.gateway as MemoryGateway).calls.map(({ input }) => input.invoiceId)
    const before = calls().length
    expect(await w.engine.retryStep({ runId, step: 'bad', by: 'otto', reason: 'The system is open again.' })).toBe('started')
    expect(await w.over(runId)).toEqual({ result: 'done', output: {}, problem: null })
    // What was done stays done
    expect(calls().slice(before)).toEqual(['bad', 'after'])
    expect(await w.states(runId)).toEqual({ good: 'done', all: 'done', bad: 'done', beside: 'done', after: 'done' })
    expect((await w.steps(runId)).filter(({ key }) => key === 'bad').map(({ attempt, state }) => [attempt, state])).toEqual([[1, 'failed'], [2, 'done']])
    expect((await w.row(runId)).error).toBeNull()
    const events = (await w.events(runId)).map(event => ('step' in event ? `${event.type} ${event.step}${'result' in event ? ` ${event.result}` : ''}` : `${event.type}${'result' in event ? ` ${event.result}` : ''}`))
    // "beside" ends before or after "bad", as it happens
    expect(events.slice(events.indexOf('step.finished bad failed')).filter(event => !event.includes(' beside'))).toEqual([
      'step.finished bad failed', 'step.finished all failed', 'run.finished failed',
      'step.retried bad', 'step.started all', 'step.started bad', 'step.finished bad done', 'step.finished all done', 'step.started after', 'step.finished after done', 'run.finished done',
    ])
    expect(events.filter(event => event.includes(' beside'))).toEqual(['step.started beside', 'step.finished beside done'])
  }, 30_000)

  test('a question that nobody answered is asked anew', async () => {
    const runId = await w.start(flow(`- ${ask('it')}`, 'output: { why: "${steps.it.output.why}" }'))
    await w.question(runId)
    await w.forward(49 * HOUR)
    expect(await w.over(runId)).toMatchObject({ result: 'failed', problem: { code: 'no_answer' } })
    const failed = await w.engine.failedRuns({ limit: 100 })
    expect(await w.engine.retryStep({ runId, step: failed.find(run => run.runId === runId)!.step!, by: 'otto', reason: 'Lea is back.' })).toBe('started')
    const question = await w.question(runId)
    await w.questions.answer({ areaId: 'finance', questionId: question.questionId, person: 'lea', answer: { why: 'So.' } })
    expect(await w.over(runId)).toMatchObject({ result: 'done', output: { why: 'So.' } })
    expect(await w.events(runId, 'question.asked')).toHaveLength(2)
  }, 30_000)

  test('an event that did not come is waited for once more', async () => {
    const runId = await w.start(flow('- { id: it, title: It, kind: wait, event: late, key: "\'R-1\'", deadline: 1h }'))
    // the hour counts from the moment in which the engine begins to wait, which is a little after the step says so
    await w.until(async () => (await w.engine.activity(runId))?.waits.length === 1)
    await w.forward(HOUR)
    expect(await w.over(runId)).toMatchObject({ result: 'failed', problem: { code: 'no_event' } })
    const waitsFor = () => w.t.store.inArea('finance', tx => listWaitsFor(tx, [runId]))
    expect(await waitsFor()).toEqual([])
    expect(await w.waits.tell({ areaId: 'finance', event: 'late', key: 'R-1', value: {}, eventId: 'e-1', by: { kind: 'person', id: 'person-2' } })).toBe(0)
    expect(await w.engine.retryStep({ runId, step: 'it@end', by: 'otto', reason: 'It is on its way.' })).toBe('started')
    await w.until(async () => (await waitsFor()).length === 1)
    expect(await waitsFor()).toMatchObject([{ about: 'event', name: 'late', key: 'R-1' }])
    expect((await waitsFor())[0]!.until!.getTime() - w.clock.now().getTime()).toBeGreaterThan(HOUR - 10_000)
    await w.until(async () => (await w.waits.tell({ areaId: 'finance', event: 'late', key: 'R-1', value: {}, eventId: 'e-2', by: { kind: 'person', id: 'person-2' } })) === 1)
    expect(await w.over(runId)).toMatchObject({ result: 'done' })
    // who let the run go on stands in the record: not the one whom nobody heard, and not the key, which can be the number of a customer
    const told = (await w.t.store.inArea('finance', (tx) => listAreaEvents(tx))).filter(({ type, details }) => type === 'event.told' && JSON.stringify(details).includes(runId))
    expect(told.map(({ actor, details }) => ({ actor, details }))).toEqual([{ actor: { kind: 'person', id: 'person-2' }, details: { event: 'late', count: 1, runs: [{ run: runId, step: 'it' }] } }])
  }, 30_000)

  test('the same event once more is not the next one for which the run waits, also when two programs bring it at the same moment', async () => {
    const waits = (id: string) => `- { id: ${id}, title: ${id}, kind: wait, event: part-paid, key: "'R-2'", deadline: 1d }`
    const runId = await w.start(flow(`${waits('first')}\n${waits('second')}`))
    const tell = (eventId?: string) => w.waits.tell({ areaId: 'finance', event: 'part-paid', key: 'R-2', value: {}, ...(eventId && { eventId }), by: { kind: 'person', id: 'person-2' } })
    const waitsAt = async (step: string) => w.until(async () => (await w.states(runId))[step] === 'waiting' && (await w.t.store.inArea('finance', tx => listWaitsFor(tx, [runId]))).length === 1)
    // nobody waits yet, so this name is still free
    expect(await tell('e-0')).toBe(0)
    await waitsAt('first')
    expect(await Promise.all([tell('pay-1'), tell('pay-1')])).toEqual([1, 1])
    await waitsAt('second')
    // no answer came, and the other system sends it again: it hears what it would have heard, and the second half is still to be paid
    expect(await tell('pay-1')).toBe(1)
    await Bun.sleep(50)
    expect((await w.states(runId)).second).toBe('waiting')
    const told = async () => (await w.t.store.inArea('finance', (tx) => listAreaEvents(tx))).filter(({ type, details }) => type === 'event.told' && JSON.stringify(details).includes(runId)).map(({ details }) => (details as { runs: unknown }).runs)
    expect(await told()).toEqual([[{ run: runId, step: 'first' }]])
    expect(await tell('e-0')).toBe(1)
    expect(await w.over(runId)).toMatchObject({ result: 'done' })
    expect([await tell('e-0'), await tell('pay-1'), await tell()]).toEqual([1, 1, 0])
    // the newest first
    expect(await told()).toEqual([[{ run: runId, step: 'second' }], [{ run: runId, step: 'first' }]])
  }, 30_000)

  test('an agent begins anew, because its last answer would only fail again', async () => {
    let calls = 0
    w.outside.models = new ScriptedModel(() => (++calls <= 3 ? 'no JSON' : '{"amount":"40.00","reason":"late"}'))
    const runId = await w.start(flow('- { id: letter, title: L, kind: agent, agent: letter-reader, with: { invoiceId: R-1, letter: Please. } }'))
    expect(await w.over(runId)).toMatchObject({ result: 'failed', problem: { code: 'answer_invalid' } })
    const before = Number((await w.row(runId)).costUsd)
    expect(await w.engine.retryStep({ runId, step: 'letter@end', by: 'otto', reason: 'Once more.' })).toBe('started')
    expect(await w.over(runId)).toMatchObject({ result: 'done' })
    expect(calls).toBe(4)
    expect(Number((await w.row(runId)).costUsd)).toBeGreaterThan(before)
  }, 30_000)

  test('a workbench and a computer keep what the attempt before has left there, so the next one rests on what that one had read', async () => {
    const more = { workbench: 'workbench: { image: python, commands: 9, keep: 1d }', computer: 'browser: { connection: portal, sites: [portal.example.com] }' }
    for (const [kind, place] of Object.entries(more)) {
      let calls = 0
      w.outside.models = new ScriptedModel(() => (++calls === 1 ? { calls: [{ name: 'get-invoice', input: { invoiceId: 'R-1' } }] } : calls <= 4 ? 'no JSON' : '{"amount":"40.00","reason":"late"}'))
      const runId = await w.start(flow(`- { id: it, title: It, kind: ${kind}, agent: letter-reader, goal: Look., with: { invoiceId: R-1, letter: Please. }, ${place}, timeout: 5m, budget: { money: { amount: "5.00", currency: EUR } } }`))
      expect(await w.over(runId)).toMatchObject({ result: 'failed', problem: { code: 'answer_invalid' } })
      expect(await w.engine.retryStep({ runId, step: 'it@end', by: 'otto', reason: 'Once more.' })).toBe('started')
      expect(await w.over(runId)).toMatchObject({ result: 'done' })
      // the second attempt has read nothing itself
      expect([kind, calls]).toEqual([kind, 5])
      const rests = (await w.kept(runId)).flatMap(({ event }) => (event.type === 'step.finished' && event.result === 'done' ? [event.observationIds] : []))
      expect([kind, rests]).toEqual([kind, [[expect.stringMatching(/^observation-\d+$/)]]])
    }
  }, 30_000)

  test('a run that a step had started and that failed: a person repairs that one first, then the step', async () => {
    closed.add('look')
    const runId = await w.start(packageWith(workflowFile('flow', '- { id: more, title: More, kind: workflow, workflow: inner }', 'output: { of: "${steps.more.output.of}" }'), workflowFile('inner', `- ${read('look')}`, 'output: { of: "${steps.look.output.invoiceId}" }')))
    const inner = innerRunId(runId, 'more')
    expect(await w.over(runId)).toMatchObject({ result: 'failed', problem: { code: 'run_failed', message: expect.stringContaining(inner) } })
    closed.clear()
    expect(await w.engine.retryStep({ runId: inner, step: 'look', by: 'otto', reason: 'Open again.' })).toBe('started')
    expect(await w.over(inner)).toMatchObject({ result: 'done' })
    expect(await w.engine.retryStep({ runId, step: 'more@end', by: 'otto', reason: 'The other one is done.' })).toBe('started')
    expect(await w.over(runId)).toEqual({ result: 'done', output: { of: 'look' }, problem: null })
  }, 30_000)
})

describe('a step that fails again after a person has let it go again', () => {
  const because = 'question: "What now, ${steps.look.output.invoiceId}?"'
  const inner = workflowFile('inner', `- ${read('note')}`)
  const what = (id: string) => `[${ask(id).replace('question: Why?', because)}, { id: run-${id}, title: Run, kind: workflow, workflow: inner }, ${read(`last-${id}`)}]`
  const places: Array<[string, () => ReturnType<typeof packageWith>]> = [
    ['of the step', () => packageWith(workflowFile('flow', `- ${read('look')}\n- { id: bad, title: Bad, kind: read, read: get-invoice, with: { invoiceId: bad }, on_failure: { steps: ${what('now')}, then: stop } }`), inner)],
    ['of a step around it', () => packageWith(workflowFile('flow', `- ${read('look')}\n- { id: all, title: All, kind: parallel, branches: [{ id: a, title: A, steps: [${read('bad')}] }, { id: b, title: B, steps: [${read('beside')}] }], on_failure: { steps: ${what('now')}, then: stop } }`), inner)],
    ['of the workflow', () => packageWith(workflowFile('flow', `- ${read('look')}\n- ${read('bad')}`, `on_failure: { steps: ${what('now')} }`), inner)],
  ]
  for (const [place, pkg] of places) {
    test(`the \`on_failure\` ${place} asks a person anew and starts its workflow anew, each time`, async () => {
      closed.add('bad')
      const runId = await w.start(pkg())
      const answers = ['Wait.', 'Wait longer.', 'Give up.']
      for (const [time, why] of answers.entries()) {
        const question = await w.question(runId)
        expect(question.request.text).toBe('What now, look?')
        await w.questions.answer({ areaId: 'finance', questionId: question.questionId, person: 'lea', answer: { why } })
        expect(await w.over(runId)).toMatchObject({ result: 'failed', problem: { code: 'closed', details: { step: 'bad' } } })
        expect((await w.steps(runId)).filter(({ state }) => state === 'running' || state === 'waiting')).toEqual([])
        if (time === answers.length - 1) closed.clear()
        expect(await w.engine.retryStep({ runId, step: 'bad', by: 'otto', reason: 'Once more.' })).toBe('started')
      }
      expect(await w.over(runId)).toMatchObject({ result: 'done' })
      const names = ['now', 'now/back-1', 'now/back-2']
      expect((await w.events(runId, 'question.asked')).map(({ step }) => step)).toEqual(names)
      const states = await w.states(runId)
      expect(states).toEqual({ look: 'done', bad: 'done', ...(place === 'of a step around it' && { all: 'done', beside: 'done' }), ...Object.fromEntries(names.flatMap(key => [[key, 'done'], [key.replace('now', 'run-now'), 'done'], [key.replace('now', 'last-now'), 'done']])) })
      // Each time it is another run, and the parent of all is this one
      expect((await w.sql`select id from runs where parent_run_id = ${runId}`).map(({ id }: { id: string }) => id).sort()).toEqual(names.map(key => innerRunId(runId, key.replace('now', 'run-now'))).sort())
      expect((await verifyRecord({ store: w.t.store }, { areaId: 'finance', runId })).problem).toBeNull()
    }, 30_000)
  }

  test('an action in the `on_failure` that was done stays the only one', async () => {
    closed.add('bad')
    const runId = await w.start(flow(`- { id: bad, title: Bad, kind: read, read: get-invoice, with: { invoiceId: bad }, on_failure: { steps: [{ id: book, title: Book, kind: action, action: book-refund, with: { invoiceId: R-1, amount: "40.00" } }], then: stop } }`))
    for (let time = 0; time < 3; time++) {
      expect(await w.over(runId)).toMatchObject({ result: 'failed' })
      expect(await w.engine.retryStep({ runId, step: 'bad', by: 'otto', reason: 'Once more.' })).toBe('started')
    }
    expect(await w.over(runId)).toMatchObject({ result: 'failed' })
    expect((w.outside.gateway as MemoryGateway).calls.filter(({ kind }) => kind === 'action')).toHaveLength(1)
    expect(await w.states(runId)).toEqual({ bad: 'failed', book: 'done', 'book/back-1': 'done', 'book/back-2': 'done', 'book/back-3': 'done' })
  }, 30_000)

  test('a step of the `on_failure` that had failed itself is not at work any more, also when nothing fails the next time', async () => {
    for (const id of ['bad', 'worse']) closed.add(id)
    const runId = await w.start(flow(`- { id: bad, title: Bad, kind: read, read: get-invoice, with: { invoiceId: bad }, on_failure: { steps: [{ id: worse, title: Worse, kind: read, read: get-invoice, with: { invoiceId: worse }, on_failure: continue }], then: stop } }`))
    expect(await w.over(runId)).toMatchObject({ result: 'failed', problem: { details: { step: 'bad' } } })
    closed.clear()
    expect(await w.engine.retryStep({ runId, step: 'bad', by: 'otto', reason: 'Once more.' })).toBe('started')
    expect(await w.over(runId)).toMatchObject({ result: 'done' })
    expect((await w.steps(runId)).map(({ key, attempt, state }) => `${key} ${attempt} ${state}`).sort()).toEqual(['bad 1 failed', 'bad 2 done', 'worse 1 failed'])
    expect((await w.events(runId, 'step.started')).map(({ step }) => step)).toEqual(['bad', 'worse', 'bad'])
  }, 30_000)
})

describe('a run that another one has started', () => {
  /** A workflow whose cases have this key, started once for each entry of `list` in the input. */
  const forEach = (key: string, more: { input?: string; atOnce?: number } = {}) => {
    const [path, text] = workflowFile('inner', `- ${read('look')}`)
    return packageWith(
      workflowFile('flow', `- { id: all, title: A, kind: each, items: "\${input.list}", at_once: ${more.atOnce ?? 2}, max: 9, steps: [{ id: more, title: M, kind: workflow, workflow: inner, with: { ${more.input ?? 'invoiceId: "${item}"'} } }] }`),
      [path, text.replace('case: { key: "${run.id}" }', () => `case: { key: ${JSON.stringify(key)} }`)],
    )
  }
  const subjects = async (runId: string) => ((await w.sql`select subject, search_subject, case_id from runs where parent_run_id = ${runId} order by input::text, subject`) as Array<{ subject: string | null; search_subject: string | null; case_id: string }>)
  const run = async (pkg: ReturnType<typeof forEach>, list: string[], input: JsonObject = {}) => {
    const runId = await w.start(pkg, { ...input, list })
    expect(await w.over(runId)).toMatchObject({ result: 'done' })
    const rows = await subjects(runId)
    expect(rows).toHaveLength(list.length)
    // the case stays the one of the first run: with it go limits, what was seen, and the deletion
    const { caseId } = await w.row(runId)
    expect(rows.every((row) => row.case_id === caseId)).toBe(true)
    return { runId, names: rows.map((row) => row.subject), searched: rows.map((row) => row.search_subject) }
  }

  test('is about what the key of its own workflow says, as a trigger would write it', async () => {
    const { runId, names, searched } = await run(forEach('${input.invoiceId}'), ['INV-1', ' INV-2  b ', 'Größe-3'])
    expect(names.toSorted()).toEqual(['Größe-3', 'INV-1', 'INV-2 b'])
    expect(searched.toSorted()).toEqual(['größe-3', 'inv-1', 'inv-2 b'])
    expect((await w.row(runId)).subject).toBeNull()
    expect((await run(forEach('lower(${input.invoiceId})'), ['INV-1'])).names).toEqual(['inv-1'])
  }, 30_000)

  test('has no name of its own, and does its work, when the key says nothing: the number of the run, an empty text, or a value that is not there', async () => {
    expect((await run(forEach('${run.id}'), ['INV-1'])).names).toEqual([null])
    expect((await run(forEach('lower(${run.id})'), ['INV-1'])).names).toEqual([null])
    expect((await run(forEach('${input.invoiceId}'), [' '])).names).toEqual([null])
    expect((await run(forEach('${input.day}'), ['INV-1'])).names).toEqual([null])
  }, 30_000)

  test('has none when it is the key of the case that it stands in', async () => {
    const pkg = forEach('${input.invoiceId}')
    const runId = Bun.randomUUIDv7()
    await w.start(pkg, { list: [`case of ${runId}`, 'INV-1'] }, { runId })
    expect(await w.over(runId)).toMatchObject({ result: 'done' })
    expect((await w.row(runId)).caseKey).toBe(`case of ${runId}`)
    expect(new Set((await subjects(runId)).map((row) => row.subject))).toEqual(new Set(['INV-1', null]))
  }, 30_000)

  test('a long name is cut and has a digest, so that two of them stay two', async () => {
    const long = `INV-${'9'.repeat(600)}`
    const { names } = await run(forEach('${input.invoiceId}'), [`${long}1`, `${long}2`])
    expect(new Set(names).size).toBe(2)
    for (const name of names) expect(name).toMatch(/^INV-9{396}… [0-9a-f]{64}$/)
  }, 30_000)

  test('shows nothing that the area hides, and needs no check that is away', async () => {
    const asIs = { found: [], marks: [], raisesApproval: false, gaps: [] }
    const only = (answer: (value: string) => { value: string; verdict: 'pass' | 'refuse' }): void => {
      w.outside.content = async ({ value }) => (typeof value === 'string' && value.startsWith('key ') ? { ...asIs, ...answer(value) } : { ...asIs, verdict: 'pass', value }) as never
    }
    const pkg = forEach('${input.invoiceId}')
    only((value) => ({ verdict: 'pass', value }))
    expect((await run(pkg, ['key jo@acme.test'])).names).toEqual(['key jo@acme.test'])
    only(() => ({ verdict: 'pass', value: 'key [email 1 kfzqt]' }))
    expect((await run(pkg, ['key jo@acme.test'])).names).toEqual([null])
    only((value) => ({ verdict: 'refuse', value }))
    expect((await run(pkg, ['key jo@acme.test'])).names).toEqual([null])
    only(() => {
      throw new Error('The check of the area is away')
    })
    expect((await run(pkg, ['key jo@acme.test'])).names).toEqual([null])
    // what is hidden already stands there as its sign: that is no name
    only((value) => ({ verdict: 'pass', value }))
    expect((await run(pkg, ['[email 1 kfzqt]'])).names).toEqual([null])
  }, 30_000)
})

describe('a cancel', () => {
  test('while a person is asked, in a run inside the run: the question is gone from the inbox, both runs are over, and the record holds', async () => {
    const pkg = packageWith(workflowFile('flow', '- { id: more, title: More, kind: workflow, workflow: inner }'), workflowFile('inner', `- { id: both, title: B, kind: parallel, branches: [{ id: a, title: A, steps: [${ask('it')}] }, { id: b, title: B, steps: [{ id: paid, title: P, kind: wait, event: paid, key: "'R-5'", deadline: 2d }] }] }`))
    const runId = await w.start(pkg)
    const inner = innerRunId(runId, 'more')
    const question = await w.question(inner)
    await w.until(async () => (await w.states(inner)).paid === 'waiting')
    // the run says so a moment after its step
    await w.until(async () => (await w.row(inner)).state === 'waiting')
    await w.until(async () => (await w.row(runId)).state === 'waiting')

    expect(await w.cancel(runId, 'The customer has called.')).toBe(true)
    expect((await w.questions.get('finance', question.questionId))!.state).toBe('withdrawn')
    expect(await w.questions.answer({ areaId: 'finance', questionId: question.questionId, person: 'lea', answer: { why: 'Late.' } })).toMatchObject({ kind: 'late' })
    expect(await w.sql`select * from event_waits where run_id = ${inner}`).toHaveLength(0)
    for (const id of [runId, inner]) {
      expect(await w.over(id)).toEqual({ result: 'canceled', output: null, problem: { code: 'canceled', message: 'The customer has called.' } })
      expect((await w.steps(id)).every(({ state }) => state === 'canceled')).toBe(true)
      expect((await w.events(id)).at(-1)).toMatchObject({ type: 'run.finished', result: 'canceled' })
      expect((await verifyRecord({ store: w.t.store }, { areaId: 'finance', runId: id })).problem).toBeNull()
    }
    const count = (await w.kept(runId)).length
    expect(await w.cancel(runId, 'Again.')).toBe(false)
    expect(await w.kept(runId)).toHaveLength(count)
  }, 30_000)

  test('of a run that is over for the engine and could not write its end: a person can end it all the same', async () => {
    const runId = await w.start(flow(`- ${ask('it')}`))
    const question = await w.question(runId)
    // as the library leaves a run whose program ended with an error that is none of a step
    await w.until(async () => (await w.engine.status(runId)) === 'waiting')
    await w.sql`update agent_engine_dbos.workflow_status set status = 'ERROR' where workflow_uuid = ${runId}`
    expect(await w.engine.status(runId)).toBe('failed')
    expect(await w.cancel(runId, 'It stands still.')).toBe(true)
    expect(await w.row(runId)).toMatchObject({ state: 'canceled' })
    expect((await w.questions.get('finance', question.questionId))!.state).toBe('withdrawn')
    expect((await w.events(runId)).at(-1)).toMatchObject({ type: 'run.finished', result: 'canceled' })
    expect(await w.cancel(runId, 'Again.')).toBe(false)
  }, 30_000)

  test('in the middle of an action: it comes to its end, and nothing of the run is written after its last event', async () => {
    const open = Promise.withResolvers<void>()
    const begun = Promise.withResolvers<void>()
    w.outside.gateway = { act: async () => (begun.resolve(), await open.promise, { kind: 'done', output: { refundId: 'G-1' }, receipt: 'r-1' }) }
    const runId = await w.start(flow(`- { id: book, title: Book, kind: action, action: book-refund, with: { invoiceId: R-1, amount: "40.00" } }\n- ${read('after')}`))
    await begun.promise
    await w.cancel(runId)
    const count = (await w.kept(runId)).length
    open.resolve()
    await Bun.sleep(100)
    expect(await w.kept(runId)).toHaveLength(count)
    expect(await w.states(runId)).toEqual({ book: 'canceled' })
  }, 30_000)

  test('lets no run begin that a step was just starting', async () => {
    const pkg = packageWith(workflowFile('flow', '- { id: more, title: More, kind: workflow, workflow: inner }'), workflowFile('inner', `- ${ask('it')}`))
    const runId = await w.start(pkg)
    const start = w.services
    await w.question(innerRunId(runId, 'more'))
    const { caseId } = await w.row(runId)
    const [digest] = [...w.packages].find(([, known]) => known.pkg === pkg)!
    const parent = { ...(await (async () => ({ scope: { areaId: 'finance', runId, caseId, releaseDigest: digest }, workflow: 'flow', startedBy: { kind: 'person' as const, id: 'mia' }, forPerson: null, input: {}, content: null, startedAt: w.clock.now().toISOString(), level: 1, parentRunId: null }))()) }
    // Canceled between the row of the new run and its start in the engine
    const slow = Object.create(w.inner) as typeof w.inner
    const { engine } = w
    Object.defineProperty(slow, 'options', {
      value: { store: w.t.store, clock: w.clock, journal: w.journal, releases: start.releases, approvals: w.approvals, engine: { start: async (input: never) => (await w.cancel(runId), engine.start(input)), cancel: engine.cancel.bind(engine), signal: engine.signal.bind(engine), status: engine.status.bind(engine) } },
    })
    const late = await slow.start({ parent, key: 'late', workflow: 'inner', input: {}, rests: { input: [], because: [] }, subject: null })
    expect((await w.row(late)).state).toBe('canceled')
    expect(await w.engine.status(late)).toBe('canceled')
    // And after it
    await expect(w.inner.start({ parent, key: 'later', workflow: 'inner', input: {}, rests: { input: [], because: [] }, subject: null })).rejects.toBeInstanceOf(RunIsOver)
  }, 30_000)
})

describe('approvals of the real inbox', () => {
  /** What the gateway does with an approval, without the rest of it (GTW-1 #1378). */
  const gateway = (booked = new Set<string>()): ActionGateway => ({
    act: async ({ scope, requestKey, tool, input, approvalId, observationIds, retries }) => {
      if (tool.kind === 'read') return { kind: 'done', output: invoice('x'), receipt: 'r' }
      const digest = sha256(JSON.stringify([scope.runId, tool.id, input]))
      const state = approvalId ? (await w.approvals.get(scope.areaId, approvalId))!.state : null
      if (state === 'given' && (await w.approvals.use({ areaId: scope.areaId, approvalId: approvalId!, runId: scope.runId, requestKey, digest })).kind === 'ok') booked.add(digest)
      if (booked.has(digest)) return { kind: 'done', output: { refundId: 'G-1' }, receipt: 'r-1' }
      if (state !== null && state !== 'open') return { kind: 'refused', code: 'approval_refused', message: state === 'over' ? 'Nobody answered in time. That is a no.' : 'A person said no.' }
      const now = w.clock.now().getTime()
      const approval = await w.approvals.ask({
        scope, requestKey, digest, ...(retries !== undefined && { retries }), actionId: tool.id, input, title: 'Book a refund', amount: { value: '900.00', currency: 'EUR' }, effect: 'final', observationIds: [...observationIds], askedBy: 'refund-above-500', excluded: ['mia'], twoPeople: false,
        people: { role: 'role:finance-lead', standInRole: 'role:finance-head', deadline: new Date(now + 48 * HOUR).toISOString(), end: new Date(now + 96 * HOUR).toISOString() },
      })
      return { kind: 'waiting', approvalId: approval.approvalId }
    },
  })
  const book = (more = '') => `- { id: book, title: Book, kind: action, action: book-refund, with: { invoiceId: R-1, amount: "900.00" }${more} }`
  const approvalOf = async (runId: string) => {
    const open = async () => ((await w.sql`select id from approvals where run_id = ${runId} and state = 'open'`) as Array<{ id: string }>)[0]?.id
    await w.until(async () => (await open()) !== undefined, 'an approval')
    return (await open())!
  }
  beforeEach(() => {
    w.outside.gateway = gateway()
  })

  test('with a deadline of 48 hours: nobody answers, the stand-in is asked, the last end comes, and the step goes to its "on_failure"', async () => {
    const runId = await w.start(flow(`${book(`, on_failure: { steps: [${read('tell')}], then: continue }`)}\n- ${read('after')}`))
    const approvalId = await approvalOf(runId)
    await w.forward(49 * HOUR)
    expect((await w.approvals.get('finance', approvalId))!.state).toBe('open')
    expect((await w.row(runId)).state).toBe('waiting')
    await w.forward(48 * HOUR)
    expect(await w.over(runId)).toMatchObject({ result: 'done' })
    expect((await w.approvals.get('finance', approvalId))!.state).toBe('over')
    expect(await w.states(runId)).toEqual({ book: 'failed', tell: 'done', after: 'done' })
    expect((await w.steps(runId))[0]!.error).toEqual({ code: 'approval_refused', message: 'Nobody answered in time. That is a no.' })
  }, 30_000)

  test('a yes lets it happen; after a no, an operator can have people asked anew', async () => {
    const runId = await w.start(flow(book()))
    const first = await approvalOf(runId)
    await w.approvals.decide({ areaId: 'finance', approvalId: first, person: 'lea', answer: 'no', reason: 'Too much.' })
    expect(await w.over(runId)).toMatchObject({ result: 'failed', problem: { code: 'approval_refused' } })
    expect(await w.engine.retryStep({ runId, step: 'book@approval-1', by: 'otto', reason: 'Lea has agreed on the phone.' })).toBe('started')
    const second = await approvalOf(runId)
    expect(second).not.toBe(first)
    await w.approvals.decide({ areaId: 'finance', approvalId: second, person: 'lea', answer: 'yes', reason: null })
    expect(await w.over(runId)).toMatchObject({ result: 'done' })
    expect((await w.steps(runId)).map(({ attempt, state }) => [attempt, state])).toEqual([[1, 'failed'], [2, 'done']])
  }, 30_000)

  test('two of a list that ask for the same, a no, and an operator: people are asked once each time, also when the process ends whenever the run has come a step further', async () => {
    const runId = await w.start(flow(`- { id: all, title: All, kind: each, items: "\${input.list}", at_once: 2, max: 9, steps: [${book().slice(2)}] }`), { list: ['R-1', 'R-1'] })
    const approvals = async () => (await w.sql`select id, state from approvals where run_id = ${runId} order by id`) as Array<{ id: string; state: string }>
    let [kept, stops] = [0, 0]
    for (;;) {
      const [steps, open] = [await w.engineSteps(runId), (await approvals()).find(({ state }) => state === 'open')]
      if (steps !== kept) {
        kept = steps
        stops++
        await w.restart()
      } else if (open) {
        const isFirst = (await approvals()).length === 1
        await w.approvals.decide({ areaId: 'finance', approvalId: open.id, person: 'lea', answer: isFirst ? 'no' : 'yes', reason: 'So.' })
      } else {
        const ended = await w.engine.result(runId)
        if (ended === null) await Bun.sleep(2)
        else if (ended.status === 'failed') expect(await w.engine.retryStep({ runId, step: ended.step!, by: 'otto', reason: 'They have talked.' })).toBe('started')
        else break
      }
    }
    expect(await w.over(runId)).toMatchObject({ result: 'done' })
    expect((await approvals()).map(({ state }) => state)).toEqual(['refused', 'used'])
    expect(stops).toBeGreaterThan(5)
  }, 60_000)

  test('a signal that nobody of the inbox has sent allows nothing', async () => {
    const runId = await w.start(flow(book()))
    const approvalId = await approvalOf(runId)
    await w.engine.signal({ runId, name: approvalSignal(approvalId), signalId: 'a lie', value: 'given' })
    await w.until(async () => ((await w.sql`select count(*)::int as n from agent_engine.steps where run_id = ${runId} and step_key = 'book@approval-1'`) as Array<{ n: number }>)[0]!.n === 1)
    expect((await w.approvals.get('finance', approvalId))!.state).toBe('open')
    await w.cancel(runId)
    expect((await w.approvals.get('finance', approvalId))!.state).toBe('withdrawn')
  }, 30_000)
})

describe('events from outside', () => {
  const waits = (key: string) => `- { id: it, title: It, kind: wait, event: paid, key: "${key}", deadline: 2d, output: { type: object, properties: { amount: { type: string } } } }`

  test('go to every run that waits for this key, once, and to no other; a key may be long', async () => {
    const long = 'k'.repeat(600)
    const [one, two, other] = [flow(waits('${input.invoiceId}')), flow(waits('${input.invoiceId}')), flow(waits('${input.invoiceId}'))]
    const ids = [await w.start(one, { invoiceId: long }), await w.start(two, { invoiceId: long }), await w.start(other, { invoiceId: `${long}!` })]
    for (const id of ids) await w.until(async () => (await w.states(id)).it === 'waiting')
    const event = { areaId: 'finance', event: 'paid', key: long, value: { amount: '1.00' }, eventId: 'e-1', by: { kind: 'person', id: 'person-2' } as const }
    expect(await w.waits.tell({ ...event, event: 'sent' })).toBe(0)
    expect(await w.waits.tell({ ...event, areaId: 'sales' })).toBe(0)
    expect(await w.waits.tell(event)).toBe(2)
    for (const id of ids.slice(0, 2)) expect((await w.over(id)).result).toBe('done')
    // once more: the answer is the same, and nobody hears it again
    expect(await w.waits.tell(event)).toBe(2)
    expect(await w.waits.tell({ ...event, eventId: 'e-2' })).toBe(0)
    expect((await w.states(ids[2]!)).it).toBe('waiting')
    await w.cancel(ids[2]!)
  }, 30_000)

  test('and what a run waits for is there until the wait is over, whatever ends it', async () => {
    const waitsFor = async (runId: string) => (await w.t.store.inArea('finance', tx => listWaitsFor(tx, [runId]))).map(({ about, name, key, until }) => ({ about, name, key, until }))
    /** Until it is there: a run says so with its step, the row of the event comes a moment later. */
    const isThere = async (runId: string, about: 'event' | 'time', days: number) => {
      const before = w.clock.now().getTime()
      await w.until(async () => (await waitsFor(runId)).length === 1)
      const [one] = await waitsFor(runId)
      expect(one!.about).toBe(about)
      expect(Math.abs(one!.until!.getTime() - before - days * 24 * HOUR)).toBeLessThan(10_000)
      return one!
    }
    const heard = await w.start(flow(waits("'R-1'")))
    expect(await isThere(heard, 'event', 2)).toMatchObject({ name: 'paid', key: 'R-1' })
    await w.until(async () => (await w.waits.tell({ areaId: 'finance', event: 'paid', key: 'R-1', value: { amount: '1.00' }, eventId: 'e-1', by: { kind: 'person', id: 'person-2' } })) === 1)
    expect((await w.over(heard)).result).toBe('done')

    const canceled = await w.start(flow(waits("'R-2'")))
    await isThere(canceled, 'event', 2)
    await w.cancel(canceled, 'Enough.')

    // the time that comes first ends the wait: here the one of the workflow
    const late = await w.start(packageWith(workflowFile('flow', '- { id: it, title: It, kind: wait, for: 3d }', 'deadline: 1d')))
    expect(await isThere(late, 'time', 1)).toMatchObject({ name: null, key: null })
    const unheard = await w.start(packageWith(workflowFile('flow', waits("'R-3'"), 'deadline: 1d')))
    await isThere(unheard, 'event', 1)
    const slept = await w.start(flow('- { id: it, title: It, kind: wait, for: 1d }\n- { id: next, title: Next, kind: wait, for: 2d }'))
    await isThere(slept, 'time', 1)
    await w.until(async () => (await w.engine.activity(slept))?.waits.length === 1 && (await w.engine.activity(late))?.waits.length === 1 && (await w.engine.activity(unheard))?.waits.length === 1)
    await w.forward(24 * HOUR)
    expect((await w.over(late)).result).toBe('overdue')
    expect((await w.over(unheard)).result).toBe('overdue')
    await w.until(async () => (await w.states(slept)).next === 'waiting')
    // the time of the step before is not there any more
    await isThere(slept, 'time', 2)
    await w.cancel(slept, 'Enough.')

    for (const runId of [heard, canceled, late, unheard, slept]) expect(await waitsFor(runId)).toEqual([])
    // not only hidden: nothing of it is left in the rows
    expect(await w.sql`select * from run_steps where run_id in ${w.sql([heard, canceled, late, unheard, slept])} and waits_until is not null`).toHaveLength(0)
  }, 30_000)

  test('a key that is empty would be the key of every case without one: the step fails', async () => {
    expect(await w.over(await w.start(flow(waits('${input.invoiceId}')), { invoiceId: '' }))).toMatchObject({ result: 'failed', problem: { code: 'empty_key' } })
  }, 30_000)
})

test('a large value goes through the object store and comes back as it was', async () => {
  const large = 'ü'.repeat(200_000)
  w.outside.functions = async () => ({ kind: 'done', output: { text: large } })
  const step = (id: string, input = '') => `- { id: ${id}, title: C, kind: code, connection: own, function: f, version: "1"${input}, output: { type: object, properties: { text: { type: string } }, required: [text] } }`
  const runId = await w.start(flow(`${step('one')}\n${step('two', ', with: { text: "${steps.one.output.text}" }')}`, 'output: { text: "${steps.two.output.text}" }'))
  expect((await w.over(runId)).output).toEqual({ text: large })
  expect((await w.row(runId)).output).toMatchObject({ owner: `runs/${runId}`, size: expect.any(Number) })
}, 30_000)

test('a run of a release that is not there fails and says so', async () => {
  const runId = await w.start(flow(`- ${read('one')}`), {}, { workflow: 'nowhere' })
  expect(await w.over(runId)).toEqual({ result: 'failed', output: null, problem: { code: 'cannot_run', message: 'The release has no workflow "nowhere".' } })
}, 30_000)
