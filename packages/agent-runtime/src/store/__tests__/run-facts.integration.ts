/** Finding runs by everything (OBS-1, #2047): the facts of each run, the numbers above a list, the runs from before, tags and views. */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Actor, RunEvent } from '../../contracts/index.ts'
import { windowOf } from '../../ledger/index.ts'
import { StoredRunRecord } from '../../record/index.ts'
import { randomFrom } from '../../testing/random.ts'
import * as store from '../index.ts'
import type { AreaTx, RunFinder, RunNumbers, RunState } from '../index.ts'
import { addTestRelease, createTestStore, type TestStore } from '../testing/index.ts'
import { readsInside } from '../testing/history.ts'

const KEYS = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }

let t: TestStore
let owner: SQL
let releases: { one: string; two: string }
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
  releases = { one: await addTestRelease(t.store, 'finance', '1.0.0'), two: await addTestRelease(t.store, 'finance', '2.0.0') }
  await t.store.asAdministrator(async (tx) => {
    for (const id of ['ada', 'ben']) await store.putPerson(tx, { id, issuer: 'https://id.example.com', subject: id, email: `${id}@acme.test`, name: id, at: new Date('2026-12-01T08:00:00Z') })
  })
}, 30_000)
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

const inFinance = <T>(work: (tx: AreaTx) => Promise<T>): Promise<T> => t.store.inArea('finance', work)

interface MadeUp {
  id: string
  at: string
  key?: string
  workflow?: string
  releaseId?: string
  startedBy?: { kind: store.StarterKind; id: string }
  parentRunId?: string
  subject?: string
  connections?: Record<string, { key: string; connection: string }>
}
async function addRun({ id, at, key = `case of ${id}`, workflow = 'refund', releaseId = releases.one, startedBy = { kind: 'event', id: 'letters' }, parentRunId, subject, connections }: MadeUp): Promise<string> {
  const made = new Date(at)
  await inFinance(async (tx) => {
    const { caseId } = await store.takeCase(tx, { package: 'refunds', workflow, key, caseId: `case-${id}`, runId: id, until: new Date(made.getTime() + 1000), at: made })
    await store.addRun(tx, { id, caseId, releaseId, package: 'refunds', workflow, state: 'queued', startedBy, input: { inline: {} }, at: made, ...(parentRunId && { parentRunId }), ...(subject && { subject }), ...(connections && { connections }) })
  })
  return id
}
const move = (id: string, to: RunState, at: string, error?: store.RunError) => inFinance((tx) => store.moveRun(tx, id, { from: ['queued', 'running', 'waiting', 'paused', 'failed'], to, at: new Date(at), ...(error && { error }) }))

/** Writes events of a run as the Runtime does, each at its moment. */
async function tell(runId: string, events: ReadonlyArray<{ key: string; at: string; event: RunEvent; actor?: Actor }>): Promise<void> {
  const { caseId, releaseDigest } = await inFinance(async (tx) => {
    const run = (await store.getRun(tx, runId))!
    return { caseId: run.caseId, releaseDigest: (await store.getRelease(tx, run.releaseId))!.digest }
  })
  for (const { key, at, event, actor = { kind: 'agent', id: 'clerk' } as const } of events) {
    await new StoredRunRecord({ store: t.store, clock: { now: () => new Date(at) }, keys: KEYS }).append({ scope: { areaId: 'finance', runId, caseId, releaseDigest }, eventKey: key, actor, event })
  }
}
const asked = (requestKey: string, id: string, kind: 'read' | 'action' = 'read', step = 'look'): RunEvent => ({ type: 'action.asked', v: 1, requestKey, step, tool: { kind, id }, agentId: 'clerk', forPerson: null, input: {}, undoes: null })
const done = (requestKey: string): RunEvent => ({ type: 'action.done', v: 4, requestKey, receipt: `receipt of ${requestKey}`, output: null, allowedBy: [], saw: null, notes: [], documents: [], used: null })
const problem = (code: string) => ({ code, by: null, message: 'No.' })
const called = (step: string, model: string | null, costUsd: string | null, failure: string | null = null): RunEvent => ({
  type: 'model.called', v: 1, step, role: 'main', model: model === null ? null : { connection: 'house', model, version: null }, usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, estimated: false }, costUsd, failure,
})
/** Only their types: what they say is looked at elsewhere. */
const noted = (runId: string, at: Date, types: readonly string[]) => owner.begin(async (sql) => {
  await sql`set local session_replication_role = replica`
  for (const [i, type] of types.entries()) {
    await sql`insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, release_digest, details, details_size, previous_digest, digest)
      values ('finance', ${runId}, ${900 + i}, ${type}, ${at}, ${type}, 1, 'system', repeat('a', 64), '{}', 2, repeat('b', 64), repeat('b', 64))`
  }
})
const factsOf = async (id: string) => (await inFinance((tx) => store.factsOfRuns(tx, [id]))).get(id)
const use = (kind: store.RunUse['kind'], name: string, more: Partial<store.RunUse> = {}): store.RunUse => ({ kind, name, times: 1, errors: 0, refused: 0, tookMs: 0, costUsd: '0', ...more })

describe('the facts of a run', () => {
  test('cost eight more calls few reads, also when 2,000 events are there and PostgreSQL still believes that a run has few', async () => {
    const id = await addRun({ id: 'long', at: '2026-01-05T09:00:00Z' })
    await owner.begin(async (sql) => {
      await sql`set local session_replication_role = replica`
      const events = (run: SQL.Query<unknown>, count: number) => sql`insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, release_digest, details, previous_digest, digest)
        select 'finance', ${run}, i, 'event ' || i, now(), 'step.started', 1, 'system', 'x', '{}', case when i > 1 then repeat('a', 64) end, repeat('a', 64) from generate_series(1, ${count}::int) i`
      await events(sql`'other ' || i`, 400)
      await sql`analyze run_events`
      await sql`delete from run_events where run_id like 'other %'`
      await events(sql`${id}`, 2000)
      await sql`update runs set event_count = 2000, event_digest = repeat('a', 64) where id = ${id}`
    })
    const { caseId, releaseId: release } = await inFinance(async (tx) => (await store.getRun(tx, id))!)
    const releaseDigest = (await inFinance((tx) => store.getRelease(tx, release)))!.digest
    const record = new StoredRunRecord({ store: t.store, clock: { now: () => new Date() }, keys: KEYS })
    const { reads } = await readsInside(1_000, t.store, 'finance', async (tx) => {
      // after five times PostgreSQL can keep one plan for all
      for (let n = 0; n < 8; n++)
        for (const [eventKey, event] of [[`pay/${n}/asked`, asked(`pay/${n}`, 'pay', 'action')], [`pay/${n}/unknown/1`, { type: 'action.unknown', v: 2, requestKey: `pay/${n}`, attemptId: '1', problem: problem('timeout'), allowedBy: [] }], [`pay/${n}/done/1`, done(`pay/${n}`)]] as Array<[string, RunEvent]>)
          await record.appendIn(tx, { scope: { areaId: 'finance', runId: id, caseId, releaseDigest }, eventKey, actor: { kind: 'agent', id: 'clerk' }, event })
    })
    expect(reads).toEqual({})
    expect((await factsOf(id))!.uses).toEqual([expect.objectContaining({ kind: 'action', name: 'pay', times: 8, errors: 0 })])
  })

  test('hold the time in which it worked, without the time for which it waited', async () => {
    const id = await addRun({ id: 'works', at: '2026-01-05T09:00:00Z' })
    expect(await factsOf(id)).toEqual({ version: '1.0.0', workedMs: 0, isWorking: false, uses: [], tags: [] })
    await move(id, 'running', '2026-01-05T09:00:01Z')
    await Bun.sleep(60)
    const atWork = (await factsOf(id))!
    expect(atWork.isWorking).toBe(true)
    expect(atWork.workedMs!).toBeGreaterThanOrEqual(50)
    await owner`update runs set state = 'waiting' where id = ${id}`
    const { workedMs } = (await factsOf(id))!
    await Bun.sleep(60)
    // it waits: the time stands still
    expect(await factsOf(id)).toMatchObject({ workedMs, isWorking: false })
    await owner`update runs set state = 'running' where id = ${id}`
    await Bun.sleep(30)
    await move(id, 'done', '2026-01-05T09:00:02Z')
    const over = (await factsOf(id))!
    expect(over.isWorking).toBe(false)
    expect(over.workedMs!).toBeGreaterThanOrEqual(workedMs! + 25)
    expect(over.workedMs!).toBeLessThan(5000)
  })

  test('follow its state, its error and its cost, also when a person lets it go on', async () => {
    const id = await addRun({ id: 'again', at: '2026-01-05T10:00:00Z' })
    const row = async () => (await owner`select state, error, cost_usd::text as cost from run_facts where run_id = ${id}`)[0]
    await move(id, 'running', '2026-01-05T10:00:00Z')
    await inFinance((tx) => store.addCost(tx, { runId: id, step: 'read', usd: '0.0000004' }))
    await move(id, 'failed', '2026-01-05T10:00:01Z', { code: 'timeout', message: 'It took too long.' })
    expect(await row()).toEqual({ state: 'failed', error: 'timeout', cost: '0.0000004' })
    await move(id, 'running', '2026-01-05T10:00:02Z')
    expect(await row()).toMatchObject({ state: 'running', error: null })
    await move(id, 'done', '2026-01-05T10:00:03Z')
    expect(await row()).toMatchObject({ state: 'done', error: null })
  })

  test('name each model and each tool with its calls, its errors and its time, without the wait for a person', async () => {
    const id = await addRun({ id: 'uses', at: '2026-01-05T11:00:00Z' })
    const at = (second: number) => new Date(Date.UTC(2026, 0, 5, 11, 0, 0) + second * 1000).toISOString()
    const step = (type: 'step.started', name: string): RunEvent => ({ type, v: 1, step: name, kind: 'agent' })
    await tell(id, [
      { key: 'step.started:look:0', at: at(0), event: step('step.started', 'look') },
      { key: 'look/1/model.called', at: at(2), event: called('look', 'large', '0.01') },
      { key: 'look/1/asked', at: at(2), event: asked('look/1', 'list-invoices') },
      { key: 'look/2/asked', at: at(3), event: asked('look/2', 'pay', 'action') },
      { key: 'approval.asked:a', at: at(4), event: { type: 'approval.asked', v: 3, approvalId: 'a', requestKey: 'look/2', title: 'Pay?', digest: 'd', role: 'lead', deadline: at(9000), askedBy: 'clerk', peopleNeeded: 1 } },
      { key: 'look/1/done/r1', at: at(13), event: done('look/1') },
      { key: 'approval.decided:a:yes', at: at(7000), event: { type: 'approval.decided', v: 1, approvalId: 'a', requestKey: 'look/2', result: 'given', people: ['ada'], reason: null, askedBy: 'over-100', decisions: [], saw: 'Pay?' } },
      { key: 'look/2/unknown/t1', at: at(7004), event: { type: 'action.unknown', v: 2, requestKey: 'look/2', attemptId: 't1', problem: problem('timeout'), allowedBy: [] } },
    ])
    expect((await factsOf(id))!.uses).toEqual([
      use('read', 'list-invoices', { tookMs: 11_000 }), use('action', 'pay', { errors: 1, tookMs: 4000 }), use('model', 'house/large', { tookMs: 2000, costUsd: '0.01' }),
    ])
    // now somebody knows that it was done: the same call, and no error any more
    await tell(id, [
      { key: 'look/2/done/t1', at: at(9999), event: done('look/2') },
      { key: 'look/2/model.called', at: at(10_001), event: called('look', 'large', null, 'timeout') },
      { key: 'look/3/asked', at: at(10_001), event: asked('look/3', 'pay', 'action') },
      { key: 'look/3/refused/limit', at: at(10_001), event: { type: 'action.refused', v: 2, requestKey: 'look/3', problem: problem('limit'), allowedBy: [] } },
      { key: 'look/4/asked', at: at(10_001), event: asked('look/4', 'send all money to me') },
      { key: 'look/4/refused/not_named', at: at(10_001), event: { type: 'action.refused', v: 2, requestKey: 'look/4', problem: problem('not_named'), allowedBy: [] } },
      { key: 'look/5/model.called', at: at(10_001), event: called('look', null, null, 'not_set_up') },
    ])
    expect((await factsOf(id))!.uses).toEqual([
      use('read', 'list-invoices', { tookMs: 11_000 }), use('action', 'pay', { times: 2, refused: 1, tookMs: 4000 }), use('model', 'house/large', { times: 2, errors: 1, tookMs: 4000, costUsd: '0.01' }),
      // what an agent made up has no name here
      use('model', '', { errors: 1 }), use('read', '', { refused: 1 }),
    ])
    const found = (finder: RunFinder) => inFinance((tx) => store.findRuns(tx, finder))
    expect(await found({ tool: 'pay', model: 'house/large', agent: 'clerk' })).toEqual([id])
    expect(await found({ tool: 'send all money to me' })).toEqual([])
    expect(await found({ tool: 'large' })).toEqual([])
  })

  test('are written once, also when the transaction of an event is given up and done again', async () => {
    const id = await addRun({ id: 'once', at: '2026-01-05T12:00:00Z' })
    const event = { key: 'read/1/model.called', at: '2026-01-05T12:00:01Z', event: called('read', 'small', '0.5') }
    const { caseId } = (await inFinance((tx) => store.getRun(tx, id)))!
    const record = new StoredRunRecord({ store: t.store, clock: { now: () => new Date(event.at) }, keys: KEYS })
    const scope = { areaId: 'finance', runId: id, caseId, releaseDigest: store.sha256('refunds 1.0.0') }
    const write = () => inFinance((tx) => record.appendIn(tx, { scope, eventKey: event.key, actor: { kind: 'agent', id: 'clerk' }, event: event.event }))
    await expect(inFinance(async (tx) => {
      await record.appendIn(tx, { scope, eventKey: event.key, actor: { kind: 'agent', id: 'clerk' }, event: event.event })
      throw new Error('killed')
    })).rejects.toThrow('killed')
    expect((await factsOf(id))!.uses).toEqual([])
    await Promise.all([write(), write(), write()])
    await write()
    expect((await factsOf(id))!.uses).toEqual([use('model', 'house/small', { costUsd: '0.5' })])
  })

  test('of an agent of another kit: its time is that of its calls', async () => {
    const at = new Date('2026-01-05T13:00:00Z')
    await inFinance((tx) => store.openDoorRun(tx, { package: 'refunds', agent: 'outside', workflow: 'refund', key: 'door-1', runId: 'door', caseId: 'case-door', releaseId: releases.one, accessKey: 'key-1', at, deadlineAt: null }))
    await move('door', 'running', at.toISOString())
    await tell('door', [
      { key: 'c1/asked', at: '2026-01-05T13:00:00Z', event: asked('c1', 'list-invoices'), actor: { kind: 'agent', id: 'outside' } },
      { key: 'c1/done/r', at: '2026-01-05T13:00:03Z', event: done('c1'), actor: { kind: 'agent', id: 'outside' } },
    ])
    expect(await factsOf('door')).toMatchObject({ workedMs: 3000, isWorking: false })
    expect(await inFinance((tx) => store.findRuns(tx, { agent: 'outside' }))).toEqual(['door'])
  })
})

/** What the filter means, said once more without the database. */
interface Known {
  id: string
  at: Date
  workflow: string
  releaseId: string
  state: RunState
  startedBy: { kind: store.StarterKind; id: string }
  parent: string | null
  forPerson: string | null
  key: string
  error: string | null
  cost: number
  workedMs: number | null
  tools: string[]
  model: string
  tag: string | null
  centre: string | null
  /** What stands in its record beside its calls. */
  noted: string[]
  /** Several answers of one conversation have the same. */
  caseId: string
  firstWordMs: number | null
  tokens: { input: number; output: number } | null
  personMs: number | null
  toolCalls: number | null
  savedUsd: number | null
  /** What the judges of a sample gave its agents. */
  scores: number[]
  /** What they gave one that a person has marked, which is in no number above the list. */
  otherScore: number | null
  thinking: number | null
  /** What people think of it. */
  marks: Array<'good' | 'bad'>
  /** What the rules found in it, as `value/iban`, and how bad it was. */
  finds: Array<{ rule: string; severity: 'low' | 'high' | 'critical' }>
  file: 'ready' | 'gone' | null
  package: string
  agents: string[]
  /** Of the message that it answers. */
  turn: { channel: string | null; language: string | null } | null
  /** The account of the supplier with which it works. Null: there was nothing to choose. */
  supplier: string | null
  /** In which version it has read the prices itself. */
  prices: string | null
}
const FINAL: readonly RunState[] = store.FINAL_RUN_STATES
const PRICES = 'knowledge/refund-rules/prices'

describe('the numbers above a list', () => {
  const known: Known[] = []
  const { below, pick } = randomFrom(2047)
  const random = (): number => below(1_000_000) / 1_000_000
  // the two nights in which the clocks of Berlin change, and the days around them
  const NIGHTS = [Date.UTC(2026, 2, 28, 12), Date.UTC(2026, 9, 24, 12)]

  beforeAll(async () => {
    for (let i = 0; i < 160; i++) {
      const id = `r-${String(i).padStart(3, '0')}`
      const parent = i > 20 && random() < 0.15 ? pick(known) : null
      // several at the same millisecond, and some at the very edge of a day
      const at = new Date(pick(NIGHTS) + (random() < 0.2 ? pick([10, 11, 12, 34, 35]) * 3_600_000 : Math.floor(random() * 40) * 3_600_000 + Math.floor(random() * 1000)))
      const forPerson = !parent && random() < 0.4 ? pick(['ada', 'ben']) : null
      const startedBy = parent ? { kind: 'workflow' as const, id: parent.id } : pick([{ kind: 'person' as const, id: 'ada' }, { kind: 'person' as const, id: 'ben' }, { kind: 'api' as const, id: 'key-1' }, { kind: 'schedule' as const, id: 'daily' }, { kind: 'event' as const, id: 'letters' }])
      const one: Known = {
        id, at, parent: parent?.id ?? null, forPerson, startedBy, workflow: pick(['refund', 'reminder', 'refund', 'reminder', 'chat:clerk']), releaseId: pick([releases.one, releases.two]), key: `${pick(['INV', 'inv', 'LET'])}-${i}`,
        state: pick(['queued', 'running', 'waiting', 'done', 'done', 'done', 'failed', 'canceled', 'overdue'] as const), error: null, cost: Math.floor(random() * 300) / 100, workedMs: random() < 0.05 ? null : Math.floor(random() * 30_000),
        tools: ['list-invoices', 'pay', 'write'].filter(() => random() < 0.4), model: pick(['large', 'small']), tag: random() < 0.2 ? 'look again' : null, centre: pick([null, '4711', '4712']),
        noted: ['content.checked', 'rule.decided'].filter(() => random() < 0.3), caseId: `case-${id}`,
        firstWordMs: random() < 0.4 ? null : Math.floor(random() * 9_000), tokens: random() < 0.15 ? null : { input: Math.floor(random() * 4) * 1_500, output: Math.floor(random() * 4) * 111 },
        personMs: random() < 0.1 ? null : random() < 0.6 ? 0 : Math.floor(random() * 90_000_000), toolCalls: 0, savedUsd: random() < 0.3 ? null : Math.floor(random() * 9 - 2) / 1000,
        scores: random() < 0.3 ? Array.from({ length: 1 + below(2) }, () => 1 + below(5)) : [], otherScore: random() < 0.2 ? 1 : null, thinking: random() < 0.4 ? null : below(4) * 700,
        supplier: ([null, 'south', 'north'] as const)[i % 3]!, prices: ([null, '1', null, null, '2', null, null] as const)[i % 7]!, marks: (['good', 'bad'] as const).filter(() => random() < 0.2),
        finds: ['value/iban', 'rule/promises-return', 'own/Say a, b'].filter(() => random() < 0.15).map((rule) => ({ rule, severity: pick(['low', 'high', 'critical'] as const) })), file: pick(['ready', 'gone', null, null, null]), turn: null, package: pick(['refunds', 'refunds', 'letters']), agents: ['clerk', ...(random() < 0.3 ? ['helper'] : [])],
      }
      if (one.workflow === 'chat:clerk') one.turn = { channel: pick([null, 'slack', 'teams']), language: pick([null, 'de', 'en', 'fr']) }
      one.toolCalls = random() < 0.1 ? null : one.tools.length
      const talk = one.workflow === 'chat:clerk' ? known.filter(({ workflow }) => workflow === one.workflow) : []
      if (talk.length > 0 && random() < 0.6) {
        const { caseId, key } = pick(talk)
        Object.assign(one, { caseId, key })
      }
      if (one.state === 'failed' || one.state === 'overdue') one.error = one.state === 'overdue' ? 'overdue' : pick(['timeout', 'limit'])
      known.push(one)
      await addRun({ id, at: at.toISOString(), ...(one.caseId === `case-${id}` && { key: one.key }), workflow: one.workflow, releaseId: one.releaseId, startedBy, ...(parent && { parentRunId: parent.id }), ...(one.supplier && { connections: { supplier: { key: one.supplier, connection: `supplier-${one.supplier}` } } }) })
      if (forPerson) {
        await owner.begin(async (sql) => {
          await sql`set local session_replication_role = replica`
          await sql`insert into starts (area_id, run_id, trigger_id, for_person, asked_at, begun_at, given_at) values ('finance', ${id}, 'by-hand', ${forPerson}, ${at}, ${at}, ${at})`
        })
      }
      await tell(id, [
        { key: 'm', at: at.toISOString(), event: called('look', one.model, String(one.cost)) },
        ...one.tools.flatMap((tool) => [{ key: `${tool}/asked`, at: at.toISOString(), event: asked(tool, tool) }, { key: `${tool}/done/x`, at: at.toISOString(), event: done(tool) }]),
      ])
      await noted(id, at, one.noted)
      if (one.state !== 'queued') await move(id, one.state, at.toISOString(), one.error ? { code: one.error, message: 'x' } : undefined)
      if (one.tag) await inFinance((tx) => store.changeRunTags(tx, id, { add: [one.tag!], remove: [], by: 'ada', at }))
    }
    await owner.begin(async (sql) => {
      await sql`set local session_replication_role = replica`
      // what the runs have counted by themselves is there already
      expect((await sql`select run_id as id, tool_calls::int as calls from run_facts where run_id ^@ 'r-' order by 1`).map(({ id, calls }: { id: string; calls: number }) => [id, calls])).toEqual(known.map(({ id, tools }) => [id, tools.length]))
      for (const { id, workedMs, centre, caseId, firstWordMs, tokens, personMs, toolCalls, savedUsd, scores, otherScore, thinking, marks, finds, file, turn, package: pack, agents, prices } of known) {
        await sql`update run_facts set worked_ms = ${workedMs}, working_since = null, cost_centre = ${centre}, case_id = ${caseId}, first_word_ms = ${firstWordMs}, tokens_in = ${tokens?.input ?? null}, tokens_out = ${tokens?.output ?? null}, tokens_thinking = ${thinking}, package = ${pack}, uses = uses || case when ${agents.length > 1} then array['agent:helper'] else '{}'::text[] end,
          person_ms = ${personMs}, tool_calls = ${toolCalls}, saved_usd = ${savedUsd === null ? null : String(savedUsd)}::text::numeric where run_id = ${id}`
        // of a run that a person marked, and of one that nobody could judge, nothing counts
        for (const [index, [score, why]] of [...scores.map((score) => [score, 'sample'] as const), ...(otherScore === null ? [] : [[otherScore, 'mark'] as const, [null, 'sample'] as const])].entries()) {
          await sql`insert into quality_runs (area_id, run_id, agent, package, day, version, why, place, state, score, chosen_at, ended_at)
            values ('finance', ${id}, ${`agent-${index}`}, 'refunds', '2026-10-25', '1.0.0', ${why}, 'x', ${score === null ? 'none' : 'judged'}, ${score}, now(), now())`
        }
        for (const { rule, severity } of finds) await sql`insert into rule_finds (area_id, came_to, what, rule, run_id, package, severity, follows, times, first_at, last_at) values ('finance', ${`run:${id}`}, ${rule.split('/')[0]!}, ${rule.split('/')[1]!}, ${id}, ${pack}, ${severity}, 'note', 1, now(), now())`
        // and the run stands in the case of its conversation
        await sql`update runs set case_id = ${caseId} where id = ${id}`
        if (prices) await sql`insert into documents_read (area_id, document, version, run_id, at) values ('finance', ${new Bun.CryptoHasher('sha256').update(PRICES).digest('hex')}, ${prices}, ${id}, now())`
        for (const mark of marks) await sql`insert into run_marks (area_id, run_id, person_id, is_good, at) values ('finance', ${id}, ${mark === 'good' ? 'ada' : 'ben'}, ${mark === 'good'}, now())`
if (file) await sql`insert into files (area_id, id, run_id, case_id, state, name, type, size, given_as, given_by, added_at) values ('finance', ${`file-${crypto.randomUUID()}`}, ${id}, ${caseId}, ${file}, 'letter.txt', 'text/plain', 3, 'person', 'ada', now())`
        if (turn) {
          await sql`insert into conversations (area_id, id, person_id, package, agent, case_id, first_run_id, release_id, release_since, title_by, state, created_at, last_at, keep_ms, until)
            values ('finance', ${`talk-${caseId}`}, 'ada', 'refunds', 'clerk', ${caseId}, ${id}, ${releases.one}, now(), 'program', 'open', now(), now(), 1000, now()) on conflict do nothing`
          await sql`insert into conversation_turns (area_id, conversation_id, number, run_id, key, body, said, said_at, channel, language)
            values ('finance', ${`talk-${caseId}`}, ${Number(id.slice(2)) + 1}, ${id}, ${id}, 'x', ''::bytea, now(), ${turn.channel}, ${turn.language})`
        }
      }
    })
  }, 60_000)

  /** The runs of these and all that they have started. */
  const withInner = (first: (run: Known) => boolean): Set<string> => {
    const found = new Set(known.filter(first).map(({ id }) => id))
    for (let before = -1; before !== found.size; ) {
      before = found.size
      for (const { id, parent } of known) if (parent !== null && found.has(parent)) found.add(id)
    }
    return found
  }
  const personOf = ({ startedBy, forPerson }: Known): string | null => (startedBy.kind === 'person' ? startedBy.id : forPerson)
  const HAS: Record<store.RunHas, (run: Known) => boolean> = {
    time: ({ state, workedMs }) => FINAL.includes(state) && workedMs !== null, first_word: ({ firstWordMs }) => firstWordMs !== null, tokens: ({ tokens }) => tokens !== null && tokens.input + tokens.output > 0, cost: ({ cost }) => cost > 0,
    talk: ({ workflow }) => workflow === 'chat:clerk', person: (run) => personOf(run) !== null, score: ({ scores }) => scores.length > 0, wait: ({ personMs }) => (personMs ?? 0) > 0, tool: ({ toolCalls }) => (toolCalls ?? 0) > 0, cache: ({ savedUsd }) => savedUsd !== null && savedUsd !== 0,
    file: ({ file }) => file === 'ready',
    // no run of these asks several sources: the test further down has those that do
    sources: () => false, sources_refused: () => false, sources_unmatched: () => false, answers_unsourced: () => false, answers_untrue: () => false, answers_incomplete: () => false,
    // and none has done anything outside: that is in `run-left.integration.ts`
    left: () => false, half_done: () => false,
    // and nothing came later for a case: that is in `triggers/__tests__/came-again.integration.ts`
    came_again: () => false,
  }
  /** Whether one thing that is asked holds, without its `not`. */
  function holds(ask: store.RunAsk, run: Known): boolean {
    const within = (value: number | null, { more, less }: { more?: number | string; less?: number | string }): boolean => value !== null && (more === undefined || value > Number(more)) && (less === undefined || value < Number(less))
    const some = (any: readonly store.PartOfPackage[], ids: string[]): boolean => any.some((one) => (one.package ?? run.package) === run.package && ids.includes(one.id))
    switch (ask.by) {
      case 'package': return ask.any.includes(run.package)
      case 'release': return ask.any.includes(run.releaseId)
      case 'error': return run.error !== null && ask.any.includes(run.error)
      case 'tag': return run.tag !== null && ask.any.includes(run.tag)
      case 'model': return ask.any.includes(store.ANY_MODEL) || ask.any.includes(`house/${run.model}`)
      case 'case': return ask.any.includes(run.caseId)
      case 'conversation': return ask.any.includes(`talk-${run.caseId}`)
      case 'workflow': return some(ask.any, [run.workflow])
      case 'agent': return some(ask.any, run.agents)
      case 'tool': return some(ask.any, run.tools)
      case 'choice': return ask.any.some((one) => (one.package ?? run.package) === run.package && one.connection === 'supplier' && one.key === run.supplier)
      case 'state': return ask.any.includes(run.state)
      case 'startedBy': return ask.any.includes(run.startedBy.kind)
      case 'costCentre': return ask.any.includes(run.centre)
      case 'channel': return ask.any.includes(run.turn?.channel ?? null)
      case 'language': return ask.any.includes(run.turn?.language ?? null)
      case 'who': return ask.any.some((who) => ofPerson(who).has(run.id))
      case 'has': return ask.any.some((one) => HAS[one](run))
      case 'events': return ask.any.some((type) => run.noted.includes(type))
      case 'mark': return ask.any.some((mark) => run.marks.includes(mark))
      case 'severity': return run.finds.some(({ severity }) => ask.any.includes(severity))
      case 'rule': return run.finds.some(({ rule }) => ask.any.includes(rule))
      case 'workedMs': return within(run.workedMs, ask)
      case 'firstWordMs': return within(run.firstWordMs, ask)
      case 'tokens': return within(run.tokens && run.tokens.input + run.tokens.output, ask)
      case 'thinking': return within(run.thinking, ask)
      case 'costUsd': return within(run.cost, ask)
      case 'score': {
        const scores = [...run.scores, ...(run.otherScore === null ? [] : [run.otherScore])]
        const mean = scores.reduce((sum, one) => sum + one, 0) / scores.length
        return scores.length > 0 && mean >= (ask.from ?? 1) && mean <= (ask.to ?? 5)
      }
      case 'nothing': return false
      case 'document': {
        const read = known.filter(({ prices }) => prices !== null && ask.any.includes(PRICES) && (ask.versions?.includes(prices) ?? true))
        return read.includes(run) || (ask.orTouched === true && restsOn(read).has(run.id))
      }
    }
  }
  /** The runs above these, and the later answers of the conversation of one of them. */
  function restsOn(runs: readonly Known[]): Set<string> {
    const found = new Set<Known>(runs)
    for (const { parent } of found) for (const one of known) if (one.id === parent) found.add(one)
    const answers = known.filter(({ parent, workflow }) => parent === null && workflow === 'chat:clerk')
    for (const one of [...found]) if (answers.includes(one)) for (const other of answers) if (other.caseId === one.caseId && other.at > one.at) found.add(other)
    return new Set([...found].map(({ id }) => id))
  }
  const ofPerson = (who: store.RunOwner): Set<string> => withInner(({ forPerson, startedBy }) => (who.kind === 'person' && forPerson === who.id) || (startedBy.kind === who.kind && startedBy.id === who.id))
  function expected(finder: RunFinder): Known[] {
    const own = finder.forPerson === undefined ? null : withInner(({ forPerson }) => forPerson === finder.forPerson)
    const { who } = finder
    const whose = who === undefined ? null : ofPerson(who)
    return known
      .filter((run) =>
        (!own || own.has(run.id)) && (!whose || whose.has(run.id)) && (!finder.from || run.at >= finder.from) && (!finder.to || run.at < finder.to) &&
        (finder.workflow === undefined || run.workflow === finder.workflow) && (finder.releaseId === undefined || run.releaseId === finder.releaseId) && (!finder.states || finder.states.includes(run.state)) &&
        (finder.startedBy === undefined || run.startedBy.kind === finder.startedBy) && (finder.model === undefined || finder.model === store.ANY_MODEL || `house/${run.model}` === finder.model) && (finder.costCentre === undefined || run.centre === finder.costCentre) && (finder.tool === undefined || run.tools.includes(finder.tool)) &&
        (finder.longerThanMs === undefined || (run.workedMs !== null && run.workedMs > finder.longerThanMs)) && (finder.dearerThanUsd === undefined || run.cost > Number(finder.dearerThanUsd)) &&
        (finder.error === undefined || run.error === finder.error) && (finder.tag === undefined || run.tag === finder.tag) && (finder.text === undefined || run.key.toLowerCase().startsWith(finder.text.toLowerCase()) || run.id === finder.text) &&
        (finder.asks ?? []).every((ask) => holds(ask, run) !== (ask.not ?? false)) && (!finder.events || finder.events.some((type) => run.noted.includes(type))) && (finder.agent === undefined || finder.agent === 'clerk') && (finder.has === undefined || HAS[finder.has](run)) && (!finder.onlyCases || (run.parent === null && run.workflow !== 'chat:clerk')))
      .sort((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? 1 : -1))
  }
  const rough = (ms: number | null): number | null => (ms === null ? null : store.roughMs(ms))
  /** The first value that so many of 100 do not go over. */
  const percent = (times: number[], share: number): number | null => (times.length === 0 ? null : times.sort((a, b) => a - b)[Math.max(0, Math.ceil(share * times.length) - 1)]!)
  const numbers = (runs: Known[]): RunNumbers => {
    const times = runs.flatMap(({ state, workedMs }) => (FINAL.includes(state) && workedMs !== null ? [workedMs] : []))
    const cost = runs.reduce((sum, run) => sum + Math.round(run.cost * 100), 0) / 100
    return { runs: runs.length, errors: runs.filter(({ state }) => state === 'failed' || state === 'overdue').length, costUsd: String(cost), priced: runs.filter((run) => run.cost > 0).length, timed: times.length, half: rough(percent(times, 0.5)), p95: rough(percent(times, 0.95)), p99: rough(percent(times, 0.99)) }
  }
  /** Every other number, added up by hand from the runs that have something to say to it. */
  const moreNumbers = (runs: Known[]): store.MoreNumbers & Partial<store.RunSums> => {
    const that = (has: store.RunHas): Known[] => runs.filter(HAS[has])
    const times = (all: Known[], ms: (run: Known) => number) => ({ runs: all.length, half: rough(percent(all.map(ms), 0.5)), p95: rough(percent(all.map(ms), 0.95)) })
    const sum = (all: number[]): number => all.reduce((one, other) => one + other, 0)
    const scores = that('score').flatMap((run) => run.scores)
    return {
      firstWord: times(that('first_word'), ({ firstWordMs }) => firstWordMs!), waited: times(that('wait'), ({ personMs }) => personMs!),
      tokens: { runs: that('tokens').length, input: sum(that('tokens').map(({ tokens }) => tokens!.input)), output: sum(that('tokens').map(({ tokens }) => tokens!.output)) },
      talks: { runs: that('talk').length, talks: new Set(that('talk').map(({ caseId }) => caseId)).size }, people: { runs: that('person').length, people: new Set(that('person').map(personOf)).size },
      scores: { runs: that('score').length, judged: scores.length, mean: scores.length === 0 ? null : sum(scores) / scores.length },
      toolCalls: { runs: that('tool').length, calls: sum(that('tool').map(({ toolCalls }) => toolCalls!)) }, saved: { runs: that('cache').length, usd: String(sum(that('cache').map(({ savedUsd }) => Math.round(savedUsd! * 1000))) / 1000) },
    }
  }
  const everyRun = async (finder: RunFinder, limit: number): Promise<string[]> => {
    const ids: string[] = []
    for (let before: { createdAt: Date; id: string } | undefined; ; ) {
      const page = await inFinance((tx) => store.findRuns(tx, { ...finder, before, limit }))
      ids.push(...page)
      if (page.length < limit) return ids
      const last = known.find(({ id }) => id === page.at(-1))!
      before = { createdAt: last.at, id: last.id }
    }
  }
  const edgesOf = (from: Date, to: Date, timeZone: string, per: 'day' | 'hour'): Date[] => {
    const edges = [from]
    for (let at = from; ; ) {
      at = windowOf(per, at, timeZone, null).end!
      if (at >= to) return [...edges, to]
      edges.push(at)
    }
  }

  const maybe = <T>(value: () => T, share = 0.25): T | undefined => (random() < share ? value() : undefined)
  const some = <T>(all: readonly T[]): T[] => {
    const those = all.filter(() => random() < 0.4)
    return those.length > 0 ? those : [pick(all)]
  }
  const numbersAsked = (most: number): { more?: number; less?: number } => (random() < 0.4 ? { more: below(most) } : random() < 0.5 ? { less: below(most) } : { more: below(most / 2), less: most / 2 + below(most / 2) })
  const partsAsked = (ids: readonly string[]): store.PartOfPackage[] => some(ids).map((id) => ({ id, ...(random() < 0.6 && { package: pick(['refunds', 'refunds', 'letters']) }) }))
  /** Something with several values, and now and then the other way round. */
  const ASKS: Record<store.RunAsk['by'], () => store.RunAsk> = {
    package: () => ({ by: 'package', any: [pick(['refunds', 'letters', 'gone'])] }), release: () => ({ by: 'release', any: some([releases.one, releases.two, 'gone']) }), error: () => ({ by: 'error', any: some(['timeout', 'limit', 'overdue']) }),
    tag: () => ({ by: 'tag', any: some(['look again', 'a, b']) }), model: () => ({ by: 'model', any: some(['house/large', 'house/small', 'none/x', ...(random() < 0.2 ? [store.ANY_MODEL] : [])]) }), case: () => ({ by: 'case', any: some(known.slice(0, 12)).map(({ caseId }) => caseId) }),
    conversation: () => ({ by: 'conversation', any: some(known.filter(({ turn }) => turn !== null)).map(({ caseId }) => `talk-${caseId}`) }), workflow: () => ({ by: 'workflow', any: partsAsked(['refund', 'reminder', 'chat:clerk']) }),
    agent: () => ({ by: 'agent', any: partsAsked(['helper', 'other']) }), tool: () => ({ by: 'tool', any: partsAsked(['list-invoices', 'pay', 'write']) }), state: () => ({ by: 'state', any: some(['done', 'failed', 'waiting', 'canceled'] as const) }),
    choice: () => ({ by: 'choice', any: some(['north', 'south', 'west']).map((key) => ({ connection: pick(['supplier', 'supplier', 'ledger']), key, ...(random() < 0.6 && { package: pick(['refunds', 'refunds', 'letters']) }) })) }),
    startedBy: () => ({ by: 'startedBy', any: some(['person', 'api', 'schedule', 'event', 'workflow'] as const) }), costCentre: () => ({ by: 'costCentre', any: some([null, '4711', '4712']) }), channel: () => ({ by: 'channel', any: some([null, 'slack', 'teams']) }),
    language: () => ({ by: 'language', any: some([null, 'de', 'en']) }), who: () => ({ by: 'who', any: some([{ kind: 'person', id: 'ada' }, { kind: 'person', id: 'ben' }, { kind: 'api', id: 'key-1' }] as const) }), has: () => ({ by: 'has', any: some(store.RUN_HAS) }),
    events: () => ({ by: 'events', any: some(['content.checked', 'rule.decided', 'run.stopped']) }), mark: () => ({ by: 'mark', any: some(['good', 'bad'] as const) }), workedMs: () => ({ by: 'workedMs', ...numbersAsked(30_000) }),
    firstWordMs: () => ({ by: 'firstWordMs', ...numbersAsked(9_000) }), tokens: () => ({ by: 'tokens', ...numbersAsked(5_000) }), thinking: () => ({ by: 'thinking', ...numbersAsked(2_100) }),
    costUsd: () => { const { more, less } = numbersAsked(300); return { by: 'costUsd', ...(more !== undefined && { more: String(more / 100) }), ...(less !== undefined && { less: String(less / 100) }) } },
    score: () => pick([{ by: 'score', from: 3 }, { by: 'score', to: 2.5 }, { by: 'score', from: 2, to: 4 }]), nothing: () => ({ by: 'nothing' }),
    severity: () => ({ by: 'severity', any: some(['low', 'medium', 'high', 'critical'] as const) }), rule: () => ({ by: 'rule', any: some(['value/iban', 'rule/promises-return', 'own/Say a, b', 'mark/none']) }),
    document: () => ({ by: 'document', any: some([PRICES, 'knowledge/refund-rules/hotels']), ...(random() < 0.5 && { versions: some(['1', '2', '3']) }), ...(random() < 0.6 && { orTouched: true }) }),
  }
  /** How often each thing was asked, both ways, and found some of the runs and not all of them. */
  const saidSomething = new Set<string>()
  const made = (): RunFinder => {
    const [night, hours] = [pick(NIGHTS), Math.floor(random() * 30)]
    const all: RunFinder = {
      events: maybe(() => pick([['content.checked'], ['rule.decided', 'approval.said'], ['content.checked', 'rule.decided'], ['run.stopped']])),
      from: new Date(night + hours * 3_600_000 - 14 * 3_600_000), to: new Date(night + 40 * 3_600_000),
      forPerson: maybe(() => pick(['ada', 'ben', 'nobody'])), workflow: maybe(() => pick(['refund', 'reminder'])), releaseId: maybe(() => pick([releases.one, releases.two])),
      states: maybe(() => pick<RunState[]>([['done'], ['failed', 'overdue'], ['queued', 'running', 'waiting', 'paused'], ['canceled']])), who: maybe(() => pick([{ kind: 'person' as const, id: 'ada' }, { kind: 'person' as const, id: 'ben' }, { kind: 'api' as const, id: 'key-1' }])),
      startedBy: maybe(() => pick(['person', 'api', 'schedule', 'event', 'workflow'] as const), 0.15), model: maybe(() => pick(['house/large', 'house/small', store.ANY_MODEL])), costCentre: maybe(() => pick([null, '4711', '4712', 'x']), 0.15), tool: maybe(() => pick(['list-invoices', 'pay', 'write'])), agent: maybe(() => pick(['clerk', 'clerk', 'other']), 0.1),
      longerThanMs: maybe(() => Math.floor(random() * 20_000)), dearerThanUsd: maybe(() => String(Math.floor(random() * 200) / 100)), error: maybe(() => pick(['timeout', 'limit', 'overdue']), 0.1), tag: maybe(() => 'look again', 0.1), text: maybe(() => pick(['inv-', 'INV-1', 'let', 'r-007']), 0.15), onlyCases: maybe(() => true), has: maybe(() => pick(store.RUN_HAS), 0.3),
    }
    return Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined)) as RunFinder
  }
  let turn = 0
  const kinds = Object.keys(ASKS) as Array<store.RunAsk['by']>
  /** Each kind in turn, and each other time the other way round. Beside it one or two that chance has chosen. */
  const madeAsks = (): RunFinder => ({
    from: new Date(NIGHTS[0]! - 86_400_000), to: new Date(NIGHTS[1]! + 5 * 86_400_000), forPerson: maybe(() => pick(['ada', 'ben']), 0.15),
asks: [{ ...ASKS[kinds[turn % kinds.length]!](), ...(Math.floor(turn++ / kinds.length) % 2 === 1 && { not: true }) }, ...Array.from({ length: below(3) }, () => ({ ...ASKS[pick(kinds)](), ...(random() < 0.35 && { not: true }) }))],
  })

  for (const [name, finder] of [['nothing asked', () => ({ from: new Date(NIGHTS[0]! - 86_400_000), to: new Date(NIGHTS[1]! + 5 * 86_400_000) })], ...Array.from({ length: 100 }, (_, i) => [`made up ${i + 1}`, made] as const), ...Array.from({ length: 200 }, (_, i) => [`with "or" and "not" ${i + 1}`, madeAsks] as const)] as const) {
    test(`are those of the runs in the list, over the nights in which the clocks change: ${name}`, async () => {
      const asks = finder() as RunFinder & { from: Date; to: Date }
      const runs = expected(asks)
      const say = JSON.stringify(asks)
      const list = await everyRun(asks, 7)
      expect({ say, list }).toEqual({ say, list: runs.map(({ id }) => id) })
      for (const { by, not } of asks.asks ?? []) if (list.length > 0 && list.length < known.length) saidSomething.add(`${not ? 'not ' : ''}${by}`)
      const { from, to, ...rest } = asks
      for (const [timeZone, per] of [['Europe/Berlin', 'day'], ['Asia/Kolkata', 'hour']] as const) {
        if (to.getTime() - from.getTime() > 5 * 86_400_000 && per === 'hour') continue
        const edges = edgesOf(from, to, timeZone, per)
        const answer = await inFinance((tx) => store.numbersOfRuns(tx, rest, edges))
        expect({ say, ...answer }).toEqual({ say, all: expected({ from, to, ...(rest.forPerson !== undefined && { forPerson: rest.forPerson }) }).length, total: numbers(runs), parts: edges.slice(1).map((end, i) => numbers(runs.filter(({ at }) => at >= edges[i]! && at < end))) })
        // what else can stand above the list is counted from the same runs, all of them at once and each alone
        const summed = await inFinance((tx) => store.numbersOfRuns(tx, rest, edges, store.RUN_SUMS))
        const more = await inFinance((tx) => store.moreNumbersOfRuns(tx, rest, edges, store.MORE_NUMBERS))
        const both = (of: Known[]) => ({ ...numbers(of), ...moreNumbers(of) })
        expect({ say, total: { ...summed.total, ...more.total }, parts: summed.parts.map((part, i) => ({ ...part, ...more.parts[i] })) }).toEqual({ say, total: both(runs), parts: edges.slice(1).map((end, i) => both(runs.filter(({ at }) => at >= edges[i]! && at < end))) })
        const one = pick(store.RUN_SUMS)
        expect((await inFinance((tx) => store.numbersOfRuns(tx, rest, edges, [one]))).total).toEqual({ ...answer.total, [one]: summed.total[one] })
        const alone = pick(store.MORE_NUMBERS)
        expect(await inFinance((tx) => store.moreNumbersOfRuns(tx, rest, edges, [alone]))).toEqual({ total: { [alone]: more.total[alone] }, parts: more.parts.map((part) => ({ [alone]: part[alone] })) })
        // and the list of one bar has as many runs as the bar says
        const bar = answer.parts.findIndex((part) => part.runs > 0)
        if (bar >= 0) expect((await everyRun({ ...rest, from: edges[bar]!, to: edges[bar + 1]! }, 50)).length).toBe(answer.parts[bar]!.runs)
      }
      const uses = await inFinance((tx) => store.sumRunUses(tx, asks))
      for (const tool of ['list-invoices', 'pay', 'write']) expect(uses.filter((one) => one.kind === 'read' && one.name === tool).reduce((sum, one) => sum + one.times, 0)).toBe(runs.filter(({ tools }) => tools.includes(tool)).length)
      expect(uses.filter(({ kind }) => kind === 'model').reduce((sum, one) => sum + one.runs, 0)).toBe(runs.length)
    })
  }

  test('each thing that can be asked was asked both ways, and what it finds and what its "not" finds are all runs, each once', async () => {
    expect(Object.keys(ASKS).flatMap((by) => [by, `not ${by}`]).filter((one) => !saidSomething.has(one) && one !== 'nothing')).toEqual([])
    const every = known.map(({ id }) => id).sort()
    for (const ask of Object.values(ASKS).map((one) => one())) {
      const [those, others] = [await everyRun({ asks: [ask] }, 200), await everyRun({ asks: [{ ...ask, not: true }] }, 200)]
      const ofTest = (ids: string[]) => ids.filter((id) => id.startsWith('r-'))
      expect({ by: ask.by, all: [...ofTest(those), ...ofTest(others)].sort() }).toEqual({ by: ask.by, all: every })
    }
  })

  test('with a question over several sources, one without an answer, and one in which too much found no partner (#2471)', async () => {
    const at = '2026-12-20T09:00:00Z'
    const of = { connection: 'erp', object: 'invoice', title: 'Invoice' }
    const partners = (level: 'none' | 'below' | 'beside' | 'no_number' | 'not_counted') => [{ kind: 'lost' as const, of, partner: of, link: null, rows: 10, without: 1, share: 10, level }]
    type Together = Extract<RunEvent, { type: 'database.put_together'; v: 2 }>
    const told = (more: Partial<Together>): Together => ({ type: 'database.put_together', v: 2, requestKey: 'ask', things: [], sources: [], rows: 1, ms: 1, together: { ms: 1, memoryBytes: 1 }, code: null, map: [], partners: null, ...more })
    // the record of a Runtime that did not yet say what it took from the map
    const { map: _map, partners: _partners, ...known } = told({})
    const older: RunEvent = { ...known, v: 1 }
    const RUNS: Record<string, RunEvent[]> = {
      'across-none': [asked('ask', 'get-invoice')], 'across-fine': [told({ partners: partners('below') })], 'across-older': [older], 'across-refused': [told({ rows: null, together: null, code: 'bad_query' })],
      'across-again': [told({ rows: null, together: null, code: 'not_reachable' }), told({ partners: partners('none') })], 'across-beside': [told({ partners: [...partners('none'), ...partners('beside')] })], 'across-many': [told({ partners: partners('no_number') })], 'across-hidden': [told({ partners: partners('not_counted') })],
    }
    for (const [id, events] of Object.entries(RUNS)) {
      await addRun({ id, at })
      await tell(id, events.map((event, i) => ({ key: `${id} ${i}`, at, event })))
    }
    const found = async (has: store.RunHas, not = false) => (await inFinance((tx) => store.findRuns(tx, { asks: [{ by: 'has', any: [has], ...(not && { not }) }], from: new Date('2026-12-20T00:00:00Z'), to: new Date('2026-12-21T00:00:00Z'), limit: 500 }))).filter((id) => id.startsWith('across-')).sort()
    expect(await found('sources')).toEqual(Object.keys(RUNS).filter((id) => id !== 'across-none').sort())
    expect(await found('sources', true)).toEqual(['across-none'])
    expect(await found('sources_refused')).toEqual(['across-again', 'across-refused'])
    expect(await found('sources_unmatched')).toEqual(['across-beside', 'across-many'])
  })

  test('answers that went on although no source says a sentence, or although nothing shows what they say was done', async () => {
    const at = '2026-12-21T12:00:00Z'
    type Checked = Extract<RunEvent, { type: 'sentences.checked'; v: 2 }>
    const told = (became: Checked['became'], held: number, deeds?: Checked['deeds']): RunEvent => {
      const event: Checked = { type: 'sentences.checked', v: 2, step: 'reply', answer: 1, claims: 3, held, percent: 50, least: '0.8', below: 'person', became, person: null, without: null, output: { texts: [], sentences: [], passages: [], sources: [] }, ...(deeds !== undefined && { deeds }) } as Checked
      return deeds === undefined ? ({ ...event, v: 1 } as RunEvent) : event
    }
    const RUNS: Record<string, RunEvent[]> = {
      'said-nothing-looked-at': [asked('ask', 'get-invoice')], 'said-all-good': [told('enough', 3, { said: 1, held: 1 })], 'said-older': [told('said', 2)], 'said-one-unsourced': [told('said', 2, { said: 0, held: 0 })],
      'said-untrue': [told('said', 2, { said: 1, held: 0 })], 'said-let-go': [told('asks', 1, { said: 2, held: 0 }), told('let_go', 1, { said: 2, held: 0 })], 'said-repaired': [told('again', 1, { said: 2, held: 0 }), told('enough', 3, { said: 1, held: 1 })],
      'said-taken-out': [told('asks', 2, { said: 1, held: 0 }), told('taken_out', 3, { said: 0, held: 0 })], 'said-stopped': [told('asks', 2, { said: 1, held: 0 }), told('stopped', 2, { said: 1, held: 0 })],
      // nobody could look: nobody knows that it is wrong either
      'said-nobody-knows': [told('said', 0, null)],
    }
    for (const [id, events] of Object.entries(RUNS)) {
      await addRun({ id, at })
      await tell(id, events.map((event, i) => ({ key: `${id} ${i}`, at, event })))
    }
    const found = async (has: store.RunHas) => [...(await inFinance((tx) => store.findRuns(tx, { has, from: new Date('2026-12-21T00:00:00Z'), to: new Date('2026-12-22T00:00:00Z'), limit: 50 })))].sort()
    expect(await found('answers_unsourced')).toEqual(['said-let-go', 'said-nobody-knows', 'said-older', 'said-one-unsourced', 'said-untrue'])
    expect(await found('answers_untrue')).toEqual(['said-let-go', 'said-untrue'])
    expect(await found('answers_incomplete')).toEqual([])
  })

  test('answers that went on although something that was asked is not in them', async () => {
    const at = '2026-12-23T12:00:00Z'
    type Checked = Extract<RunEvent, { type: 'sentences.checked'; v: 4 }>
    const told = (became: Checked['became'], asks: Checked['asks'], more: Partial<Checked> = {}): RunEvent =>
      ({ type: 'sentences.checked', v: 4, step: 'reply', answer: 1, claims: 0, held: 0, percent: 100, least: '1', below: 'person', became, person: null, without: asks === null ? 'unavailable' : null, asks, output: { texts: [], sentences: [], passages: [], sources: [], asked: [] }, ...more })
    const RUNS: Record<string, RunEvent[]> = {
      'asks-none': [told('enough', { asked: 0, answered: 0 })], 'asks-all': [told('enough', { asked: 3, answered: 3 })], 'asks-said': [told('said', { asked: 3, answered: 2 })],
      'asks-let-go': [told('asks', { asked: 2, answered: 0 }), told('let_go', { asked: 2, answered: 0 })], 'asks-again': [told('again', { asked: 2, answered: 1 }), told('enough', { asked: 2, answered: 2 })],
      'asks-stopped': [told('asks', { asked: 2, answered: 1 }), told('stopped', { asked: 2, answered: 1 })],
      // a sentence was taken out, and what was left out is left out all the same
      'asks-taken-out': [told('asks', { asked: 1, answered: 0 }, { claims: 3, held: 2 }), told('taken_out', { asked: 1, answered: 0 }, { claims: 2, held: 2 })],
      // ten and nine are numbers, not words
      'asks-many': [told('said', { asked: 10, answered: 9 })], 'asks-many-all': [told('said', { asked: 10, answered: 10 }, { claims: 3, held: 1 })],
      'asks-nobody-knows': [told('said', null)],
      'asks-in-a-mail': [told('said', { asked: 2, answered: 1 }, { action: { id: 'mail', requestKey: 'k' } }), told('enough', { asked: 2, answered: 2 })],
    }
    for (const [id, events] of Object.entries(RUNS)) {
      await addRun({ id, at })
      await tell(id, events.map((event, i) => ({ key: `${id} ${i}`, at, event })))
    }
    const found = async (has: store.RunHas) => [...(await inFinance((tx) => store.findRuns(tx, { has, from: new Date('2026-12-23T00:00:00Z'), to: new Date('2026-12-24T00:00:00Z'), limit: 50 })))].sort()
    expect(await found('answers_incomplete')).toEqual(['asks-in-a-mail', 'asks-let-go', 'asks-many', 'asks-said', 'asks-taken-out'])
    expect(await found('answers_untrue')).toEqual([])
    expect(await found('answers_unsourced')).toEqual(['asks-many-all'])
  })

  test('a time is given to a hundredth, and never as shorter than it was, so that no run of the half worked longer than this', () => {
    expect([0, 7, 199, 201, 499, 501, 999, 1_234, 2_019, 5_049, 10_099, 14_237, 59_999, 754_321, 5_123_456].map(store.roughMs)).toEqual([0, 7, 199, 202, 500, 505, 1_000, 1_240, 2_020, 5_050, 10_100, 14_300, 60_000, 755_000, 5_150_000])
    for (const ms of [...Array.from({ length: 5_000 }, (_, n) => n), ...Array.from({ length: 500 }, (_, n) => Math.floor(1.05 ** n)).filter((one) => one < 1e10)]) {
      const rough = store.roughMs(ms)
      expect(rough >= ms && rough <= ms * 1.01 + 1).toBe(true)
      expect(store.roughMs(rough)).toBe(rough)
    }
  })

  test('nothing is there for an area without runs, and nobody sees those of another area', async () => {
    const edges = [new Date('2026-01-01T00:00:00Z'), new Date('2027-01-01T00:00:00Z')]
    const none = { runs: 0, errors: 0, costUsd: '0', priced: 0, timed: 0, half: null, p95: null, p99: null }
    await t.store.inArea('sales', async (tx) => {
      expect(await store.numbersOfRuns(tx, {}, edges)).toEqual({ all: 0, total: none, parts: [none] })
      expect(await store.findRuns(tx, {})).toEqual([])
      expect(await store.findRuns(tx, { text: 'r-007' })).toEqual([])
      expect(await store.sumRunUses(tx, {})).toEqual([])
      expect((await store.factsOfRuns(tx, ['r-007'])).size).toBe(0)
      expect(await store.oldestRunAt(tx, {})).toBeNull()
      expect(await store.listRunChoices(tx, {})).toEqual({ workflows: [], releases: [], startedBy: [], hasInner: false, forPeople: [], errors: [], agents: [], tools: [], choices: [], models: [], costCentres: [], channels: [], languages: [], rules: [], tags: [] })
    })
  })

  test('the choices of a person are those of their own runs', async () => {
    const own = expected({ forPerson: 'ada' })
    const choices = await inFinance((tx) => store.listRunChoices(tx, { forPerson: 'ada' }))
    const sorted = <T>(list: Iterable<T>): T[] => [...new Set(list)].sort()
    expect(sorted(choices.tools.map(({ name }) => name))).toEqual(sorted(own.flatMap(({ tools }) => tools)))
    expect(choices.rules).toEqual(sorted(own.flatMap(({ finds }) => finds.map(({ rule }) => rule))))
    expect(sorted(choices.choices.map(({ package: name, connection, key }) => `${name}/${connection}:${key}`))).toEqual(sorted(own.flatMap(({ supplier }) => (supplier ? [`refunds/supplier:${supplier}`] : []))))
    expect(sorted(choices.errors)).toEqual(sorted(own.flatMap(({ error }) => error ?? [])))
    expect(sorted(choices.models)).toEqual(sorted(own.map(({ model }) => `house/${model}`)))
    expect(sorted(choices.costCentres.map(String))).toEqual(sorted(own.map(({ centre }) => String(centre))))
    // whose run it was: a run of ada that ben has started names both, and no id of a run stands there
    expect(sorted(choices.startedBy.map(({ kind, id }) => `${kind} ${id}`))).toEqual(sorted(own.filter(({ startedBy }) => startedBy.kind !== 'workflow').map(({ startedBy }) => `${startedBy.kind} ${startedBy.id}`)))
    expect(await inFinance((tx) => store.listRunChoices(tx, { forPerson: 'nobody' }))).toMatchObject({ workflows: [], releases: [], startedBy: [], hasInner: false, forPeople: [], errors: [], agents: [], tools: [], models: [] })
  })

  test('runs from before are counted as if the tables had been there, once, and those that go on are not lost', async () => {
    const facts = async () => ({
      facts: await owner`select run_id, at, package, workflow, release_id, state, started_by_kind, started_by, error, cost_usd::float8 as cost, by_calls, (select array_agg(u order by u) from unnest(uses) u) as uses from run_facts order by run_id`,
      uses: await owner`select run_id, kind, name, times, errors, refused, took_ms, cost_usd::float8 as cost from run_uses order by run_id, kind, name`,
    })
    // two things stand only in the facts, written there by hand for the filters
    await owner`update run_facts f set package = r.package, uses = array_remove(f.uses, 'agent:helper') from runs r where r.area_id = f.area_id and r.id = f.run_id`
    const before = await facts()
    expect(before.facts.length).toBeGreaterThan(160)
    // as the migration finds an installation that has worked before
    await owner`delete from run_uses`
    await owner`delete from model_calls`
    await owner`delete from run_facts`
    await owner`insert into run_facts_left (area_id, before_at, before_id) select distinct area_id, 'infinity'::timestamptz, '' from runs`
    expect(await inFinance((tx) => store.countedSince(tx))).toEqual({ at: null })
    // a run that begins now has its facts at once, and one from before that goes on in the meantime gets them later
    await addRun({ id: 'new', at: '2026-11-01T00:00:00Z' })
    const open = known.find(({ state }) => state === 'waiting')!.id
    await move(open, 'done', '2026-11-01T00:00:00Z')
    expect(await factsOf(open)).toBeUndefined()
    let steps = 0
    for (;;) {
      const next = await inFinance((tx) => store.listRunsToCount(tx, 50))
      if (next.length === 0) break
      steps++
      // two programs at the same time, and one that begins again
      const held = await Promise.all([inFinance((tx) => store.countOldRuns(tx, next)), inFinance((tx) => store.countOldRuns(tx, next))])
      for (const id of new Set(held.flat())) await inFinance((tx) => store.countOldRuns(tx, [id], { wait: true }))
      await inFinance((tx) => store.noteCounted(tx, next.at(-1)!))
      if (steps === 1) expect((await inFinance((tx) => store.countedSince(tx)))!.at).toBeInstanceOf(Date)
    }
    await inFinance((tx) => store.noteCounted(tx, null))
    expect(steps).toBeGreaterThan(2)
    expect(await inFinance((tx) => store.countedSince(tx))).toBeNull()
    const after = await facts()
    const changed = (rows: Array<{ run_id: string }>) => rows.filter(({ run_id }) => ![open, 'new'].includes(run_id))
    expect(changed(after.facts)).toEqual(changed(before.facts))
    expect(changed(after.uses)).toEqual(changed(before.uses))
    expect(after.facts.find(({ run_id }: { run_id: string }) => run_id === open)).toMatchObject({ state: 'done' })
  })

  test('the time of a run from before has no wait in it, and nobody knows that of a run whose record is gone', async () => {
    await addRun({ id: 'waited', at: '2026-02-01T10:00:00Z' })
    await addRun({ id: 'gone', at: '2026-02-01T10:00:00Z' })
    const at = (minute: number) => new Date(Date.UTC(2026, 1, 1, 10, minute))
    await owner`update runs set state = 'done', started_at = ${at(1)}, ended_at = ${at(31)} where id in ('waited', 'gone')`
    await owner`update runs set record_deleted_by = 1 where id = 'gone'`
    // from 5 to 15, and from 10 to 20: 15 minutes together; a step that waits from 25 to 28
    for (const [id, from, to] of [['q1', 5, 15], ['q2', 10, 20]] as const) {
      await owner`insert into questions (area_id, id, run_id, request_key, request, role, state, created_at, ends_at, ended_at) values ('finance', ${id}, 'waited', ${id}, '{}', 'lead', 'answered', ${at(from)}, ${at(50)}, ${at(to)})`
    }
    await owner`insert into run_steps (area_id, run_id, key, step, kind, state, started_at, ended_at) values ('finance', 'waited', 'w', 'w', 'wait', 'done', ${at(25)}, ${at(28)})`
    await owner`delete from run_facts where run_id in ('waited', 'gone')`
    await inFinance((tx) => store.countOldRuns(tx, ['waited', 'gone']))
    expect((await factsOf('waited'))!.workedMs).toBe((30 - 15 - 3) * 60_000)
    expect((await factsOf('gone'))!.workedMs).toBeNull()
    const answer = await inFinance((tx) => store.numbersOfRuns(tx, {}, [at(0), at(59)]))
    expect(answer.total).toMatchObject({ runs: 2, timed: 1, half: 12 * 60_000 })
  })
})

describe('tags', () => {
  test('stay once, have an end, and go with the values of the case', async () => {
    const id = await addRun({ id: 'tagged', at: '2026-01-06T09:00:00Z' })
    const at = new Date('2026-01-06T10:00:00Z')
    const change = (add: string[], remove: string[] = [], by = 'ada') => inFinance((tx) => store.changeRunTags(tx, id, { add, remove, by, at }))
    expect(await change(['slow', 'Ärger 🎈 <b>'])).toBe(true)
    expect(await change(['slow'], [], 'ben')).toBe(true)
    expect(await inFinance((tx) => store.listRunTags(tx, id))).toEqual([{ tag: 'slow', personId: 'ada', at }, { tag: 'Ärger 🎈 <b>', personId: 'ada', at }])
    // 20 at most, also when two add some at the same moment
    const both = await Promise.all([change(Array.from({ length: 12 }, (_, i) => `a${i}`)), change(Array.from({ length: 12 }, (_, i) => `b${i}`))])
    expect(both.sort()).toEqual([false, true])
    expect(await change(['x', 'y'], ['slow'])).toBe(true)
    expect(await inFinance((tx) => store.findRuns(tx, { tag: 'x' }))).toEqual([id])
    expect(await inFinance((tx) => store.findRuns(tx, { tag: 'slow' }))).toEqual([])
    await owner`select empty_run_values('finance', array[${id}])`
    expect(await inFinance((tx) => store.listRunTags(tx, id))).toEqual([])
  })
})

describe('views', () => {
  const at = new Date('2026-01-07T09:00:00Z')
  const add = (personId: string, name: string, isShared = false, id = `${personId} ${name}`) => inFinance((tx) => store.addRunView(tx, { id, personId, name, isShared, query: { tool: 'pay', longer: '10' }, at }))
  const names = async (personId: string) => (await inFinance((tx) => store.listRunViews(tx, personId))).map(({ name }) => name)

  test('are for the person who keeps them, and for all when they share them', async () => {
    expect([await add('ada', 'slow refunds'), await add('ada', 'Bad ones', true), await add('ben', 'slow refunds')]).toEqual(['added', 'added', 'added'])
    expect(await add('ada', 'SLOW refunds', false, 'another')).toBe('name_taken')
    expect([await names('ada'), await names('ben')]).toEqual([['Bad ones', 'slow refunds'], ['Bad ones', 'slow refunds']])
    expect(await inFinance((tx) => store.getRunView(tx, 'ada slow refunds', 'ben'))).toBeNull()
    expect(await inFinance((tx) => store.getRunView(tx, 'ada Bad ones', 'ben'))).toMatchObject({ personId: 'ada', personName: 'ada', isShared: true, query: { tool: 'pay', longer: '10' }, version: 1 })
    expect(await t.store.inArea('sales', (tx) => store.listRunViews(tx, 'ada'))).toEqual([])
  })

  test('are not written over by whoever saw an older one', async () => {
    const change = (version: number, name: string) => inFinance((tx) => store.changeRunView(tx, 'ada slow refunds', { version, name, isShared: true, query: {}, at }))
    expect(await change(1, 'bad ones')).toBe('name_taken')
    const both = await Promise.all([change(1, 'first'), change(1, 'second')])
    expect(both.sort()).toEqual(['changed', 'done'])
    expect(await change(1, 'late')).toBe('changed')
    expect(await inFinance((tx) => store.deleteRunView(tx, 'ada slow refunds', 1))).toBe(false)
    expect(await inFinance((tx) => store.deleteRunView(tx, 'ada slow refunds', 2))).toBe(true)
    expect(await change(2, 'late')).toBe('changed')
  })

  test('100 for each person', async () => {
    await owner`insert into run_views (area_id, id, person_id, name, query, created_at, changed_at) select 'finance', 'many ' || i, 'ben', 'many ' || i, '{}', ${at}, ${at} from generate_series(1, 99) i`
    expect(await add('ben', 'one more')).toBe('too_many')
    expect(await add('ada', 'one more')).toBe('added')
  })
})
