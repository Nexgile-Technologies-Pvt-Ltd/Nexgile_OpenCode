/**
 * What is left of a case after somebody asked to forget it (RTM-8, #1446). The case is done by the real gateway, ledger, approvals, record
 * and journal, and everybody in it writes the name of the customer where they can. Then the whole database is searched: each column of each
 * table, for the name, and for every digest that can be made of a value that somebody knows or tries.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { ActionRequest, Json, RunEvent, RunScope } from '../../contracts/index.ts'
import { attemptEvents } from '../../gateway/index.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld } from '../../gateway/__tests__/world.ts'
import { PostgresLedger } from '../../ledger/index.ts'
import { inputDigest, keyDigest, sentKey } from '../../ledger/key.ts'
import { subjectDigests, wholeDigest } from '../../people/index.ts'
import { StoredJournal } from '../../runs/index.ts'
import { addDecision, addRun, getRun, sha256 } from '../../store/index.ts'
import { known } from '../../testing/index.ts'
import { deletePersonalData } from '../deletion.ts'
import { verifyRecord } from '../verify.ts'

const DAY_MS = 86_400_000
const ADA = 'Quinlan Example'
const TELEPHONE = '+49 30 1234567'

let w: GatewayWorld
beforeAll(async () => {
  w = await gatewayWorld()
})
afterAll(() => w?.drop())

/** Every place in the database, of the program and of its engine, where one of these texts stands, also inside of bytes. */
async function placesWith(texts: Record<string, string>): Promise<string[]> {
  const tables = (await w.people.sql`
    select n.nspname as schema, c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_%' order by 1, 2`) as Array<{ schema: string; name: string }>
  expect(tables.length).toBeGreaterThan(40)
  const found = new Set<string>()
  for (const { schema, name } of tables) {
    const rows = (await w.people.sql.unsafe(`select to_jsonb(x)::text as row from "${schema}"."${name}" x`)) as Array<{ row: string }>
    for (const { row } of rows) {
      for (const [column, value] of Object.entries(JSON.parse(row) as Record<string, Json>)) {
        const written = JSON.stringify(value)
        for (const [what, text] of Object.entries(texts)) if (written.includes(text) || written.includes(Buffer.from(text).toString('hex'))) found.add(`${name}.${column}: ${what}`)
      }
    }
  }
  return [...found].sort()
}

/** Who has the number tries it in each way in which the program makes a digest. */
function digestsOf(telephone: string, scope: RunScope, amount: string): Record<string, string> {
  const input = { invoiceId: telephone, amount }
  const answer = inputDigest({ invoiceId: telephone, amount, words: `For ${ADA}` })
  const key = keyDigest('finance', 'book-refund', [telephone])
  const parts = subjectDigests({ scope, actionId: 'book-refund', input, amount: { value: String(Number(amount)), currency: 'EUR' }, seen: [answer] })
  return {
    'the key': key,
    'the key as the system gets it': sentKey(key).slice('nxg-'.length),
    'the input': inputDigest(input),
    'the input with its name': parts.input,
    'the approval': wholeDigest(parts),
    'the answer': answer,
    'the number': sha256(new TextEncoder().encode(telephone)),
  }
}

const act = async (request: ActionRequest): Promise<string> => codeOf(await w.gateway.act(request))
const journal = () => new StoredJournal({ store: w.people.t.store, record: w.record, clock: w.people.clock })
const by = { actor: { kind: 'person', id: 'otto' }, reason: 'Request 17' } as const

/** A case of the customer with two runs: everybody writes the name of the customer. Every action has an end. */
async function fullCase(): Promise<{ scope: RunScope; canceled: string; digests: Record<string, string> }> {
  const { store } = w.people.t
  const scope = await w.newRun()
  // what was read, and what a person says yes to
  w.finance.invoices.set(TELEPHONE, { invoiceId: TELEPHONE, amount: '600.00', words: `For ${ADA}` })
  const seen = await w.gateway.act({ scope, requestKey: 'read/1', tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: TELEPHONE }, agentId: 'refund-agent', forPerson: null, observationIds: [] })
  if (seen.kind !== 'done') throw new Error(codeOf(seen))
  const request = book(scope, { invoiceId: TELEPHONE, amount: '600.00', requestKey: 'pay/1', observationIds: [seen.receipt] })
  const waiting = await w.gateway.act(request)
  if (waiting.kind !== 'waiting') throw new Error(codeOf(waiting))
  expect(await w.people.approvals.decide({ areaId: 'finance', approvalId: waiting.approvalId, person: 'ben', answer: 'yes', reason: `${ADA} is right` })).toMatchObject({ kind: 'taken' })
  // the call has no answer, nor has the look at it, and a person looks
  const { write } = w.finance
  const noAnswer = { kind: 'not_known', code: 'no_answer', message: `The system said: customer ${ADA} unknown` } as const
  w.finance.readsFail = null
  w.finance.write = async () => (w.finance.readsFail = noAnswer)
  const unknown = await w.gateway.act({ ...request, approvalId: waiting.approvalId })
  if (unknown.kind !== 'unknown') throw new Error(codeOf(unknown))
  expect(await w.ledger.cannotTell('finance', unknown.attemptId, { person: 'otto', where: `the page of ${ADA}`, words: `${ADA} is there twice` })).toMatchObject({ state: 'unknown' })
  await w.ledger.answer('finance', unknown.attemptId, { person: 'otto', saw: 'not_happened', where: `the page of ${ADA}`, words: `${ADA} has no refund there` })
  // the system refuses in its own words
  w.finance.readsFail = null
  w.finance.write = async () => ({ kind: 'refused', code: 'closed', message: `The account of ${ADA} is closed` })
  expect(await act(book(scope, { invoiceId: `for ${ADA}`, amount: '1.00', requestKey: 'pay/2' }))).toBe('refused closed')
  w.finance.write = write

  // the steps, and the message of the end step
  const step = { key: 'decide', id: 'decide', kind: 'agent', retries: 0 } as const
  await journal().stepBegins(scope, { ...step, input: { customer: ADA } })
  await journal().stepEnds(scope, { ...step, result: 'failed', output: null, problem: { code: 'rejected', message: `${ADA} asked twice`, details: { step: 'decide', customer: ADA } }, observationIds: [seen.receipt] })
  await journal().runEnds(scope, { result: 'failed', output: null, problem: { code: 'rejected', message: `The order of ${ADA} cannot be paid`, details: { step: 'decide', customer: ADA } }, observationIds: [], retries: 0 })

  // a second run of the case, which a person cancels while a step is open
  const { releaseId } = (await store.inArea('finance', (tx) => getRun(tx, scope.runId)))!
  const canceled = Bun.randomUUIDv7()
  await store.inArea('finance', (tx) => addRun(tx, { id: canceled, caseId: scope.caseId, releaseId, package: 'refunds', workflow: 'refund', state: 'running', startedBy: { kind: 'person', id: 'sam' }, input: { inline: { customer: ADA, telephone: TELEPHONE } }, at: w.people.clock.now() }))
  await journal().stepBegins({ ...scope, runId: canceled }, { ...step, input: { customer: ADA } })
  await journal().runIsCanceled('finance', canceled, { code: 'canceled', message: `${ADA} took the order back` })
  return { scope, canceled, digests: digestsOf(TELEPHONE, scope, '600.00') }
}

const end = (scope: RunScope) => journal().runEnds(scope, { result: 'done', output: null, problem: null, observationIds: [], retries: 0 })
const forget = ({ caseId }: RunScope) => deletePersonalData({ store: w.people.t.store, clock: w.people.clock, keys: w.keys, engine: { forget: async () => true } }, 'finance', caseId, by)
async function endAndForget(scopes: RunScope[]): Promise<void> {
  for (const scope of scopes) {
    await end(scope)
    expect(await forget(scope)).toEqual([scope.runId])
  }
}
const problemsOf = (events: RunEvent[]) => events.flatMap((event) => ('problem' in event && event.problem ? [[event.type, event.problem.code, 'by' in event.problem ? event.problem.by : 'old', event.problem.message]] : []))

describe('of a case that was forgotten', () => {
  test('the name is in no column of any table, whoever wrote it, and no value can be guessed from what stays', async () => {
    const { scope, canceled, digests } = await fullCase()
    const { store } = w.people.t
    const names = { name: 'Quinlan', number: '1234567' }
    const before = await placesWith({ ...names, ...digests })
    // the search finds them: there is something to delete
    for (const place of ['runs.error: name', 'action_attempts.error: name', 'decisions.reason: name', 'action_attempts.key: the key', 'action_attempts.input: number', 'approvals.digest: the approval', 'observations.digest: the answer', 'observations.input: number']) expect(before).toContain(place)
    // in the events, not even before: they are encrypted
    expect(before.filter((place) => place.startsWith('run_events.'))).toEqual([])
    const read = async (runId: string) => (await w.record.read({ areaId: 'finance', runId, after: 0, limit: 100 })).map(({ event }) => known(event))
    expect(problemsOf(await read(scope.runId))).toEqual([
      ['action.unknown', 'no_answer', null, `The read "get-refund" gave no answer: The system said: customer ${ADA} unknown`],
      ['action.failed', 'person_saw_nothing', null, `${ADA} has no refund there`],
      ['action.refused', 'closed', 'system', `The account of ${ADA} is closed`],
      ['step.finished', 'rejected', null, `${ADA} asked twice`],
      ['run.finished', 'rejected', null, `The order of ${ADA} cannot be paid`],
    ])

    expect(await forget(scope)).toEqual([scope.runId, canceled].sort())
    expect(await placesWith({ ...names, ...digests })).toEqual([])
    // what happened, and who said it, stays
    expect(problemsOf(await read(scope.runId))).toEqual([
      ['action.unknown', 'no_answer', null, ''],
      ['action.failed', 'person_saw_nothing', null, ''],
      ['action.refused', 'closed', 'system', ''],
      ['step.finished', 'rejected', null, ''],
      ['run.finished', 'rejected', null, ''],
    ])
    expect(problemsOf(await read(canceled))).toEqual([['step.finished', 'canceled', null, ''], ['run.finished', 'canceled', null, '']])
    const [row] = (await w.people.sql`select error::text as error from runs where id = ${scope.runId}`) as [{ error: string }]
    expect(JSON.parse(row.error)).toMatchObject({ code: 'rejected', message: '[deleted]' })
    for (const runId of [scope.runId, canceled]) expect((await verifyRecord({ store }, { areaId: 'finance', runId })).problem).toBeNull()
  })

  test('by a version from before: the same command once more does what that one left', async () => {
    const scope = await w.newRun()
    const request = book(scope, { amount: '600.00' })
    const asked = await w.gateway.act(request)
    if (asked.kind !== 'waiting') throw new Error(codeOf(asked))
    await w.people.approvals.decide({ areaId: 'finance', approvalId: asked.approvalId, person: 'ben', answer: 'yes', reason: null })
    expect(await act({ ...request, approvalId: asked.approvalId })).toBe('done')
    const digests = async () => ((await w.people.sql`
      select a.key, p.digest, (select string_agg(seen_digest, ' ') from decisions where approval_id = p.id) as seen
      from action_attempts a join approvals p on p.area_id = a.area_id and p.run_id = a.run_id where a.run_id = ${scope.runId}`) as Array<{ key: string; digest: string; seen: string }>)[0]!
    const plain = await digests()
    expect(Object.values(plain)).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/), expect.stringMatching(/^[0-9a-f]{64}$/), expect.stringMatching(/^[0-9a-f]{64}$/)])
    await endAndForget([scope])
    const hidden = await digests()
    expect(hidden).toEqual({ key: expect.stringMatching(/^forgotten:test:/), digest: `deleted ${asked.approvalId}`, seen: '' })
    // as the older one left it. No trigger looks
    await w.people.sql.begin(async (sql) => {
      await sql`set local session_replication_role = replica`
      await sql`update action_attempts set key = ${plain.key} where run_id = ${scope.runId}`
      await sql`update approvals set digest = ${plain.digest} where run_id = ${scope.runId}`
      await sql`update decisions set seen_digest = ${plain.seen} where approval_id = ${asked.approvalId}`
    })
    expect(await forget(scope)).toEqual([scope.runId])
    expect(await digests()).toEqual(hidden)
  })

  test('its actions are not done a second time, also when the key of the Runtime was changed since', async () => {
    const { store } = w.people.t
    const scope = await w.newRun()
    const done = book(scope, { amount: '1.00' })
    expect(await act(done)).toBe('done')
    const { invoiceId } = done.input as { invoiceId: string }
    await endAndForget([scope])
    const [row] = (await w.people.sql`select key, state from action_attempts where run_id = ${scope.runId}`) as [{ key: string; state: string }]
    expect(row).toMatchObject({ state: 'done', key: expect.stringMatching(/^forgotten:test:[0-9a-f]{64}$/) })

    w.finance.writes.length = 0
    const again = async () => book(await w.newRun(), { invoiceId, amount: '1.00' })
    expect(await act(await again())).toBe('refused key_reused')
    // it is another invoice, and it is another action
    expect(await act(book(await w.newRun(), { invoiceId: `${invoiceId}-2`, amount: '1.00' }))).toBe('done')
    expect(await act({ ...(await again()), tool: { kind: 'action', id: 'book-small-refund' } })).toBe('done')
    expect(w.finance.writes).toHaveLength(2)

    // the key was changed: the old one still stands in the settings
    const next = { current: 'next', keys: new Map([['next', new Uint8Array(32).fill(8)], ...w.keys.keys]) }
    const change = (keys: typeof next) => {
      w.parts.ledger = new PostgresLedger({ store, now: () => w.people.clock.now(), onChange: attemptEvents(w.record, store), keys })
      w.restart()
    }
    const { ledger } = w.parts
    try {
      change(next)
      expect(await act(await again())).toBe('refused key_reused')
      // without it nobody could know, which is why the program does not start then (apps/agent-runtime)
      change({ current: 'next', keys: new Map([['next', new Uint8Array(32).fill(8)]]) })
      expect(await act(await again())).toBe('done')
    } finally {
      w.parts.ledger = ledger
      w.restart()
    }
  })

  test('ask for an action while its case is forgotten: it happens once, whoever is first', async () => {
    for (let round = 0; round < 12; round++) {
      const scope = await w.newRun()
      const done = book(scope, { amount: '1.00' })
      expect(await act(done)).toBe('done')
      const { invoiceId } = done.input as { invoiceId: string }
      await end(scope)
      const others = await Promise.all(Array.from({ length: 6 }, () => w.newRun()))
      w.finance.writes.length = 0
      const [, ...answers] = await Promise.all([
        Bun.sleep(round).then(() => forget(scope)),
        ...others.map(async (other, i) => {
          await Bun.sleep(i * 3)
          return act(book(other, { invoiceId, amount: '1.00' }))
        }),
      ])
      for (const answer of answers) expect(['done', 'refused key_reused']).toContain(answer as string)
      expect(w.finance.writes).toHaveLength(0)
      // each day has its own limit
      w.people.clock.forward(DAY_MS)
    }
  })

  test('the database lets nobody change the key of an action that still has its values, or of one that is on its way', async () => {
    const scope = await w.newRun()
    expect(await act(book(scope, { amount: '1.00' }))).toBe('done')
    const name = `forgotten:test:${'a'.repeat(64)}`
    const change = (key: string) => w.people.sql`update action_attempts set key = ${key} where run_id = ${scope.runId}`.then(() => 'done', (error: Error) => error.message)
    expect(await change(name)).toContain('cannot be changed')
    await endAndForget([scope])
    // once, and then never again
    expect(await change(`forgotten:test:${'b'.repeat(64)}`)).toContain('cannot be changed')
    expect(await change('c'.repeat(64))).toContain('cannot be changed')
  })
})

test('who gave an approval can still be checked: a forged first yes stays a problem, and two real people are none', async () => {
  Object.assign(w.package.actions['book-refund']!.approval, { people: 2 })
  w.restart()
  try {
    for (const isForged of [true, false]) {
      const scope = await w.newRun()
      const request = book(scope, { invoiceId: `for ${ADA}, ${isForged}`, amount: '600.00', requestKey: 'pay' })
      const waiting = await w.gateway.act(request)
      if (waiting.kind !== 'waiting') throw new Error(codeOf(waiting))
      const { approvalId } = waiting
      const saw = `It is for ${ADA}`
      if (isForged) await w.people.t.store.inArea('finance', (tx) => addDecision(tx, { id: crypto.randomUUID(), approvalId, person: 'ben', answer: 'yes', reason: null, wanted: null, role: 'finance-lead', ownReason: null, saw, seenDigest: sha256(saw), asStandIn: false, at: w.people.clock.now() }))
      for (const person of isForged ? ['ada'] : ['ben', 'ada']) expect(await w.people.approvals.decide({ areaId: 'finance', approvalId, person, answer: 'yes', reason: `${ADA} is right` })).toMatchObject({ kind: 'taken' })
      expect(await act({ ...request, approvalId })).toBe('done')
      const check = async () => (await verifyRecord({ store: w.people.t.store }, { areaId: 'finance', runId: scope.runId })).problem
      const before = await check()
      expect(before?.code).toBe(isForged ? 'not_decided' : undefined)
      await endAndForget([scope])
      expect(await check()).toEqual(before)
      const events = (await w.record.read({ areaId: 'finance', runId: scope.runId, after: 0, limit: 100 })).map(({ event }) => event)
      expect(events.filter(({ type }) => type === 'approval.said')).toEqual((isForged ? ['ada'] : ['ben', 'ada']).map((person, index, all): RunEvent => ({ type: 'approval.said', v: 3, approvalId, requestKey: 'pay', person, answer: 'yes', role: 'finance-lead', moreNeeded: all.length - 1 - index, reason: null, saw: '', channel: null, goesAt: null })))
      w.people.clock.forward(DAY_MS)
    }
  } finally {
    delete (w.package.actions['book-refund']!.approval as { people?: 2 }).people
    w.restart()
  }
})

describe('events from before', () => {
  test('stay readable, and the check of the record still passes, also after their case is forgotten', async () => {
    const { store } = w.people.t
    const scope = await w.newRun()
    const problem = { code: 'rejected', message: `${ADA} asked twice`, details: { step: 'decide', customer: ADA } }
    const old: RunEvent[] = [
      { type: 'approval.asked', v: 1, requestKey: 'pay/1', approvalId: 'approval-1', title: 'Book a refund', digest: 'f'.repeat(64), role: 'finance-lead', deadline: '2027-01-06T09:00:00.000Z', askedBy: 'action:book-refund' },
      { type: 'action.unknown', v: 1, requestKey: 'pay/1', attemptId: 'attempt-1', problem },
      { type: 'step.finished', v: 1, step: 'decide', result: 'failed', problem, observationIds: [], output: null },
    ]
    for (const [i, event] of old.entries()) await w.record.append({ scope, eventKey: `old/${i}`, actor: { kind: 'system' }, event })
    const read = async () => (await w.record.read({ areaId: 'finance', runId: scope.runId, after: 0, limit: 100 })).map(({ event }) => event)
    expect((await read()).slice(-3)).toMatchObject(old)
    await endAndForget([scope])
    expect((await read()).slice(0, 3)).toMatchObject(old.map(({ type, v }) => ({ type, v })))
    // nobody can change the record: what was written in the clear stays until the record is deleted (docs/agents/record.md)
    expect((await read())[1]).toEqual(old[1]!)
    expect((await verifyRecord({ store }, { areaId: 'finance', runId: scope.runId })).problem).toBeNull()
  })
})
