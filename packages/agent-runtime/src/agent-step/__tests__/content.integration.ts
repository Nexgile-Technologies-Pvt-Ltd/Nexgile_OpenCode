/**
 * An agent step with the real parts around it (SHP-3): hidden values, questions and the record on PostgreSQL, and a program
 * that stops and starts again. Only the model, the business system and the engine are made up.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createContentChecks, parseContentPolicy, storedHiddenValues } from '../../content-checks/index.ts'
import type { ActionResult, ContentChecks, Json, RunScope } from '../../contracts/index.ts'
import { MadeUpAgentMemory } from '../../testing/made-up-agent-memory.ts'
import { PostgresQuestions, StoredCaseFiles } from '../../people/index.ts'
import { type RecordWorld, recordWorld } from '../../record/__tests__/db.ts'
import { destroyCaseKey, getArea } from '../../store/index.ts'
import { StoredSourceAnswers } from '../../knowledge/index.ts'
import { StoredBudgets, StoredRights } from '../../teams/index.ts'
import { until } from '../../testing/cases.ts'
import { ManualClock, MemoryEngine, MemoryRules } from '../../testing/index.ts'
import { runAgentStep, type StepTool } from '../index.ts'
import { bookRefund, calls, PlayedGateway, PlayedModel, PlayedStops, readInvoice, says, stepRequest } from './support.ts'

const IBAN = 'DE89 3704 0044 0532 0130 00'
const EMAIL = 'kim@example.com'

let w: RecordWorld
let sql: SQL
beforeAll(async () => {
  w = await recordWorld()
  sql = new SQL(w.t.ownerUrl, { max: 1 })
  await sql`insert into people (id, issuer, subject, email, name, created_at) values ('ada', 'https://id.example.com', 'ada', 'ada@acme.test', 'Ada', now())`
  await sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values ('finance', 'ada', 'approver', 'hand', 'test', now())`
})
afterAll(async () => {
  await sql?.close()
  await w?.drop()
})

/** The rules of the area come from its settings, as in the program. */
const newChecks = (): ContentChecks =>
  createContentChecks({
    values: storedHiddenValues({ store: w.t.store, keys: w.keys }),
    policyOf: async (areaId) => parseContentPolicy(((await w.t.store.inArea(areaId, (tx) => getArea(tx)))?.settings as { content?: Json } | undefined)?.content),
  })
const setPolicy = (toModel: Json) => sql`update areas set settings = ${JSON.stringify({ content: { places: { to_model: toModel } } })}::text::jsonb where id = 'finance'`

/** A model that asks for the invoice, books what it read and answers with it. */
const readsAndBooks = () =>
  new PlayedModel([
    says('', calls(['get-invoice', { number: 'R-1' }, 'call-1'])),
    ({ messages }) => says('', calls(['book-refund', { number: /\[iban 1 \w+\]/.exec(messages[2]!.text)![0], amount: '10.00' }, 'call-2'])),
    says('{"decision":"refund"}'),
  ])

/** The two ends of the gateway that this test needs: what a system says, and the true values just before the call (GTW-1). */
function systems(checks: () => ContentChecks) {
  const booked: Json[] = []
  const gateway = new PlayedGateway({
    'get-invoice': () => ({ kind: 'done', output: { iban: IBAN, mail: EMAIL }, receipt: 'seen' }),
    'book-refund': async ({ scope, input }): Promise<ActionResult> => {
      const { value, unknown } = await checks().reveal({ areaId: scope.areaId, caseId: scope.caseId, value: input })
      if (unknown.length > 0) return { kind: 'refused', code: 'content', message: 'unknown sign' }
      booked.push(value)
      return { kind: 'done', output: 'booked', receipt: 'attempt-1' }
    },
  })
  return { gateway, booked }
}

function program(scope: RunScope, model: PlayedModel, gateway: PlayedGateway, engine: MemoryEngine, tools: StepTool[] = [readInvoice, bookRefund]) {
  const { store } = w.t
  const log = { warn: () => {} }
  const questions = new PostgresQuestions({ store, record: w.record, engine, clock: w.clock, content: newChecks(), log })
  engine.register('step', async (ctx) => {
    const request = { ...stepRequest({ tools }), scope }
    const result = await runAgentStep(request, { ctx, models: model, gateway, record: w.record, stops: new PlayedStops(), content: newChecks(), questions, rules: new MemoryRules(w.clock), rights: new StoredRights({ store, clock: w.clock }), budgets: new StoredBudgets({ store, clock: w.clock }), sources: new StoredSourceAnswers({ store, clock: w.clock }), files: new StoredCaseFiles({ store, keys: w.keys }), memory: new MadeUpAgentMemory() })
    return JSON.parse(JSON.stringify(result)) as Json
  })
  return questions
}

const endOf = async (engine: MemoryEngine, runId: string): Promise<Json> => {
  await until('the run ends', () => engine.store.runs.get(runId)?.end != null)
  return JSON.parse(JSON.stringify(engine.store.runs.get(runId)!.end)) as Json
}
const rowsOf = async (scope: RunScope) => JSON.stringify(await sql`select e::text from run_events e where run_id = ${scope.runId} order by number`)

describe('a step with values that the area hides', () => {
  test('the model gets signs, the system gets the values, and the database shows neither to a reader', async () => {
    await setPolicy({ email: 'hide' })
    const scope = await w.newRun()
    const model = readsAndBooks()
    const { gateway, booked } = systems(newChecks)
    const engine = new MemoryEngine({ clock: new ManualClock() })
    program(scope, model, gateway, engine)
    await engine.start({ runId: scope.runId, program: 'step', input: null })
    expect(JSON.stringify(await endOf(engine, scope.runId))).toContain('"decision":"refund"')
    expect(booked).toEqual([{ number: IBAN.replaceAll(' ', ''), amount: '10.00' }])
    for (const text of [JSON.stringify(model.requests), await rowsOf(scope), JSON.stringify(await sql`select v::text from hidden_values v`)]) {
      for (const value of [IBAN, IBAN.replaceAll(' ', ''), EMAIL]) expect(text).not.toContain(value)
    }
    const events = await w.record.read({ areaId: 'finance', runId: scope.runId, after: 0, limit: 100 })
    expect(events.filter(({ event }) => event.type === 'content.checked').map(({ event }) => event)).toMatchObject([
      { place: 'to_model', verdict: 'pass', found: [{ kind: 'iban', rule: 'hide', count: 1 }, { kind: 'email', rule: 'hide', count: 1 }] },
    ])

    // the personal data of the case is deleted: its signs mean nothing any more, and nothing new is kept
    const [sign] = [/\[iban 1 \w+\]/.exec(JSON.stringify(model.requests))![0]]
    const place = { areaId: scope.areaId, caseId: scope.caseId }
    expect((await newChecks().reveal({ ...place, value: sign })).unknown).toEqual([])
    await w.t.store.inArea('finance', (tx) => destroyCaseKey(tx, scope.caseId, w.clock.now()))
    expect((await newChecks().reveal({ ...place, value: sign })).unknown).toEqual([{ path: '', sign }])
    const late = await newChecks().check({ ...place, place: 'to_model', value: `again ${IBAN}` })
    expect(late.value).toMatch(/^again \[iban 2 \w+\]$/)
    expect((await newChecks().reveal({ ...place, value: late.value })).unknown).toHaveLength(1)
    expect(await sql`select 1 from hidden_values where case_id = ${scope.caseId}`).toHaveLength(0)
  })

  test('a person of the area is asked, the program stops meanwhile, and the yes of an approver lets the address through', async () => {
    await setPolicy({ email: 'ask' })
    const scope = await w.newRun()
    const model = readsAndBooks()
    const { gateway, booked } = systems(newChecks)
    const first = new MemoryEngine({ clock: new ManualClock() })
    program(scope, model, gateway, first)
    await first.start({ runId: scope.runId, program: 'step', input: null })
    const open = async () => (await sql`select id, title, state from questions where run_id = ${scope.runId}`) as Array<{ id: string; title: string; state: string }>
    await until('the question is there', async () => (await open()).length === 1)
    expect((await open()).map(({ title, state }) => [title, state])).toEqual([['May the agent "refund-agent" give its model 1 email address?', 'open']])
    // the first call had nothing to hide; the second one waits
    expect(model.requests).toHaveLength(1)
    first.stop()

    // another program, with nothing but what the first one has kept
    const second = new MemoryEngine({ clock: first.clock, store: first.store })
    const questions = program(scope, model, gateway, second)
    const [question] = await open()
    const answer = (person: string, letThrough: Json) => questions.answer({ areaId: 'finance', questionId: question!.id, person, answer: { letThrough } })
    expect((await answer('nobody', true)).kind).toBe('refused')
    expect((await answer('ada', 'yes')).kind).toBe('refused')
    expect((await answer('ada', true)).kind).toBe('taken')
    expect(JSON.stringify(await endOf(second, scope.runId))).toContain('"decision":"refund"')
    expect(await open()).toHaveLength(1)
    expect(JSON.stringify(model.requests[1])).toContain(EMAIL)
    expect(JSON.stringify(model.requests)).not.toContain(IBAN)
    expect(booked).toHaveLength(1)
  })

  test('an agent whose days are moved counts right, and the system and the person get the true days', async () => {
    const settings = { content: { places: { to_model: { date: 'hide' } }, hiddenAs: { date: 'moved' } } }
    await sql`update areas set settings = ${JSON.stringify(settings)}::text::jsonb where id = 'finance'`
    const scope = await w.newRun()
    const day = (text: string): number => Date.parse(text) / 86_400_000
    const iso = (days: number): string => new Date(days * 86_400_000).toISOString().slice(0, 10)
    const planVisit = { ...bookRefund, name: 'plan-visit', ref: { kind: 'action' as const, id: 'plan-visit' }, input: { type: 'object' as const, properties: { on: { type: 'string' as const, format: 'date' as const }, after: { type: 'integer' as const } }, required: ['on', 'after'], additionalProperties: false as const } }
    let read: string[] = []
    const model = new PlayedModel([
      says('', calls(['get-invoice', { number: 'R-1' }, 'call-1'])),
      ({ messages }) => {
        read = [...messages[2]!.text.matchAll(/\[date \d+ \w{5} ([^\]]+)\]/g)].map((one) => one[1]!)
        const [from, to] = read.map(day)
        return says('', calls(['plan-visit', { on: iso(to! + 14), after: to! - from! }, 'call-2']))
      },
      says('{"decision":"refund"}'),
    ])
    const planned: Json[] = []
    const gateway = new PlayedGateway({
      'get-invoice': () => ({ kind: 'done', output: { moved_in: '2026-05-03', moved_out: '10 May 2026', number: 4711 }, receipt: 'seen' }),
      'plan-visit': async ({ input }): Promise<ActionResult> => {
        const { value, unknown } = await newChecks().reveal({ areaId: scope.areaId, caseId: scope.caseId, value: input })
        planned.push(unknown.length === 0 ? value : { unknown: unknown.length })
        return { kind: 'done', output: 'planned', receipt: 'attempt-1' }
      },
    })
    const engine = new MemoryEngine({ clock: new ManualClock() })
    program(scope, model, gateway, engine, [readInvoice, planVisit])
    await engine.start({ runId: scope.runId, program: 'step', input: null })
    expect(JSON.stringify(await endOf(engine, scope.runId))).toContain('"decision":"refund"')

    expect(planned).toEqual([{ on: '2026-05-24', after: 7 }])
    // the model has read other days, and how to write one of its own
    expect(read).toHaveLength(2)
    for (const text of [JSON.stringify(model.requests), await rowsOf(scope)]) for (const value of ['2026-05-03', '10 May 2026', '2026-05-24']) expect(text).not.toContain(value)
    // also the day on which it works, which it hears with its task
    expect(model.requests[0]!.messages[0]!.text).toMatch(/\n\[It is Monday, \[date \d+ [a-z]{5} \d{1,2} \p{L}+ \d{4}\] at 09:00, Europe\/Berlin\. /u)
    for (const text of [JSON.stringify(model.requests), await rowsOf(scope)]) expect(text).not.toContain('4 January 2027')
    expect(model.requests[1]!.instructions).toMatch(/you write as "\[date 0 [a-z]{5} 26 April 2026\]"/)
    // the letters in that rule are others with every case, so a vendor that keeps what it has read hears that it ends before them
    const [first, second] = model.requests.map(({ instructions, shared }) => instructions.slice(0, shared))
    expect(second).toBe(first)
    expect(first).not.toContain('[date 0')
  })
})
