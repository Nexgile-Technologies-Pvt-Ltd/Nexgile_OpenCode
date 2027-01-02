/**
 * The open door on the tables of the Runtime (ADK-7), in front of the real gateway with its ledger, approvals, record and observations on
 * PostgreSQL. The business system is the made-up finance system of the gateway's own tests.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { type ContentPolicy, DEFAULT_CONTENT_POLICY, hidesInNames } from '../../content-checks/index.ts'
import type { JsonObject } from '../../contracts/index.ts'
import { gatewayWorld, STOP, type GatewayWorld } from '../../gateway/__tests__/world.ts'
import { refundsPackage } from '../../gateway/__tests__/package.ts'
import { inputDigest } from '../../ledger/index.ts'
import { deleteOldObservations } from '../../observations/index.ts'
import { verifyRecord, type RuntimeKeys } from '../../record/index.ts'
import { StoredJournal } from '../../runs/index.ts'
import { activateRelease, addAccessKey, addObservation, deactivateRelease, listSeenByRun, openDoorRun, setReleaseState, sha256 } from '../../store/index.ts'
import { addTestRelease, addTestRun } from '../../store/testing/index.ts'
import { until } from '../../testing/cases.ts'
import { HIDDEN_IN_CASE, MAY_HAVE_HAPPENED, NEEDS_CASE, type DoorAnswer, type OpenDoor, type OutsideAgent } from '../door.ts'
import { CASE_HEADER, createDoorHandler, TAKES_LONG } from '../mcp.ts'
import { createStoredDoor, MOST_SEEN, type StoredDoor } from '../stored.ts'

const RELEASE_ID = 'finance-refunds-1.0.0'
const CLERK: OutsideAgent = { areaId: 'finance', package: 'refunds', agentId: 'refund-agent', workflowId: 'refund', keyId: 'key-clerk' }
const SECOND: OutsideAgent = { ...CLERK, agentId: 'second-agent', keyId: 'key-second' }
/** The same agent with a second key, which another person made. */
const NEW_KEY: OutsideAgent = { ...CLERK, keyId: 'key-new' }
/** And with a key that somebody made who approves nothing here. */
const THIRD_KEY: OutsideAgent = { ...CLERK, keyId: 'key-third' }

let w: GatewayWorld
let stored: StoredDoor
let door: OpenDoor
let journal: StoredJournal
let count = 0
let policy: ContentPolicy
/** What the package asks for on top of it, by the digest of its release. */
let ofPackage: Record<string, ContentPolicy> = {}
const hidesInName = hidesInNames((_area, { release }) => ofPackage[release ?? ''] ?? policy)
/** An invoice and a case that no other test has. */
const fresh = (): { invoiceId: string; caseId: string } => ({ invoiceId: `door-inv-${++count}`, caseId: `door case ${count}` })
const refund = (invoiceId: string, amount: string): JsonObject => ({ invoiceId, amount })

interface RunLine { id: string; state: string; agent: string | null; named: boolean | null; key: string; caseId: string; by: string }
/** The runs of outside agents, the oldest first. */
const doorRuns = async (keyLike = '%'): Promise<RunLine[]> =>
  [...((await w.people.sql`
    select r.id, r.state, r.door_agent as agent, r.door_case as named, c.key, r.case_id as "caseId", r.started_by_kind || ':' || r.started_by as by
    from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.door_agent is not null and c.key like ${keyLike} order by r.created_at, r.id`) as RunLine[])]
const eventsOf = async (runId: string): Promise<string[]> => (await w.events(runId)).map(({ type }) => type)
const approve = async (approvalId: string, person = 'ben', answer: 'yes' | 'no' = 'yes'): Promise<void> => {
  expect((await w.people.approvals.decide({ areaId: 'finance', approvalId, person, answer, reason: answer === 'no' ? 'Not this one.' : null })).kind).toBe('taken')
}
const idOf = (answer: DoorAnswer): string => {
  if (answer.state !== 'waits_for_approval') throw new Error(`It does not wait: ${JSON.stringify(answer)}`)
  return answer.approvalId
}

beforeAll(async () => {
  w = await gatewayWorld()
  const { t, clock } = w.people
  // a signal about a run that the engine does not run finds nobody, as in the program
  w.people.engine.unknown = true
  const at = clock.now()
  await t.store.inArea('finance', async (tx) => {
    await activateRelease(tx, { releaseId: RELEASE_ID, instead: null, by: 'otto', reason: 'For a test', at })
    for (const [id, agent, by] of [['key-clerk', 'refund-agent', 'cora'], ['key-second', 'second-agent', 'cora'], ['key-new', 'refund-agent', 'otto'], ['key-third', 'refund-agent', 'nils']] as const) {
      await addAccessKey(tx, { id, name: id, hash: sha256(id), start: 'nxr_made-up', role: 'agent', agent: { package: 'refunds', agent, workflow: 'refund' }, by, at, endsAt: new Date(at.getTime() + 300 * 86_400_000) })
    }
  })
  journal = new StoredJournal({ store: t.store, record: w.record, clock })
})
afterAll(() => w.drop())
beforeEach(async () => {
  Object.assign(w, { stop: () => null, package: refundsPackage() })
  Object.assign(w.finance, { next: [], readsFail: null, words: {}, version: null, onWrite: () => {} })
  policy = DEFAULT_CONTENT_POLICY
  ofPackage = {}
  w.broken.clear()
  // each test has its own day, and so its own limit
  w.people.clock.forward(24 * 3_600_000)
  w.restart()
  w.finance.writes.length = 0
  w.finance.reads.length = 0
  openDoor()
})

/** The door in front of the gateway as it is now. Again after `w.restart()`, which makes a new gateway. */
function openDoor(keys: RuntimeKeys = w.keys): void {
  stored = createStoredDoor({ store: w.people.t.store, gateway: w.gateway, approvals: w.people.approvals, journal, releases: { load: async () => w.package }, keys, hidesInName, clock: w.people.clock })
  door = stored.door
}

describe('the refund task', () => {
  test('a small refund goes through, a large one waits for a person and is done after the yes, and one above the limit of the day is refused', async () => {
    const [a, b, c] = [fresh(), fresh(), fresh()]
    expect(await door.call(CLERK, { tool: 'book-refund', input: refund(a.invoiceId, '120.00'), caseId: a.caseId })).toEqual({ state: 'done', output: { refundId: `rf-${a.invoiceId}` }, receipt: expect.any(String) })

    const large = await door.call(CLERK, { tool: 'book-refund', input: refund(b.invoiceId, '700.00'), caseId: b.caseId })
    const approvalId = idOf(large)
    expect(w.finance.writes.length).toBe(1)
    expect((await door.approval(CLERK, approvalId)).state).toBe('waits_for_approval')
    await approve(approvalId)
    expect(await door.approval(CLERK, approvalId)).toEqual({ state: 'done', output: { refundId: `rf-${b.invoiceId}` }, receipt: expect.any(String) })
    expect(w.finance.writes.map(({ input }) => input.invoiceId)).toEqual([a.invoiceId, b.invoiceId])

    // 820 of 1,000 euros are used
    expect(await door.call(CLERK, { tool: 'book-refund', input: refund(c.invoiceId, '250.00'), caseId: c.caseId })).toMatchObject({ state: 'refused', code: 'over_limit' })
    expect(w.finance.writes.length).toBe(2)

    // each case is a run of the workflow that the agent works on, started by its key, and its record says what happened
    const runs = await doorRuns('door case %')
    expect(runs.slice(-3).map(({ state, agent, named, key, by }) => ({ state, agent, named, key, by }))).toEqual([a, b, c].map(({ caseId }) => ({ state: 'running', agent: 'refund-agent', named: true, key: caseId, by: 'api:key-clerk' })))
    const [first, second, third] = runs.slice(-3)
    expect(await eventsOf(first!.id)).toEqual(['run.started', 'action.asked', 'action.done'])
    expect(await eventsOf(second!.id)).toEqual(['run.started', 'action.asked', 'approval.asked', 'approval.said', 'approval.decided', 'action.done'])
    expect(await eventsOf(third!.id)).toEqual(['run.started', 'action.asked', 'action.refused'])
    const asked = (await w.events(first!.id)).find(({ type }) => type === 'action.asked')!
    expect(asked).toMatchObject({ agentId: 'refund-agent', tool: { kind: 'action', id: 'book-refund' } })
  })

  test('a no of the person: the refund is not booked, and asking again changes nothing', async () => {
    const { invoiceId, caseId } = fresh()
    const approvalId = idOf(await door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '700.00'), caseId }))
    await approve(approvalId, 'ben', 'no')
    const refused = await door.approval(CLERK, approvalId)
    expect(refused).toMatchObject({ state: 'refused' })
    expect(await door.approval(CLERK, approvalId)).toEqual(refused)
    expect(w.finance.writes).toEqual([])
  })

  test('whoever made the key of the agent cannot approve what it asks for', async () => {
    await w.people.give('cora', 'finance-lead')
    const { invoiceId, caseId } = fresh()
    const approvalId = idOf(await door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '700.00'), caseId }))
    expect((await w.people.approvals.get('finance', approvalId))!.request.excluded).toEqual(['cora'])
    expect((await w.people.approvals.decide({ areaId: 'finance', approvalId, person: 'cora', answer: 'yes', reason: null })).kind).toBe('refused')
    await w.people.take('cora', 'finance-lead')
  })
})

test('an agent that writes an account: whoever tries every account finds no digest of the call that proves it', async () => {
  const { invoiceId, caseId } = fresh()
  const input = { ...refund(invoiceId, '120.00'), note: 'To DE89370400440532013000' }
  const call = () => door.call(CLERK, { tool: 'book-refund', input, caseId })
  const first = await call()
  expect(first.state).toBe('done')
  expect(await call()).toEqual(first)
  expect(w.finance.writes.map((write) => write.input.note)).toEqual([input.note])
  const { id: runId } = (await doorRuns('door case %')).at(-1)!
  const rows = JSON.stringify(await Promise.all(['action_attempts', 'run_events'].map((table) => w.people.sql.unsafe(`select x::text from ${table} x where run_id = $1`, [runId]))))
  expect(rows).toMatch(/To \[iban 1 \w+\]/)
  expect(rows).toMatch(/door\/action\/book-refund\/[0-9a-f]{32}/)
  // as the agent wrote it, and as it goes out, with the amount in its shortest spelling
  for (const amount of ['120.00', '120']) expect(rows).not.toContain(inputDigest({ ...input, amount }).slice(0, 32))
})

test('an account that the area hides: the agent reads a sign, and hands it on in its case; anywhere else it hears why that does not work', async () => {
  const { invoiceId, caseId } = fresh()
  const iban = 'DE89370400440532013000'
  w.finance.invoices.set(invoiceId, { invoiceId, amount: '100.00', iban })
  const read = async (inCase: string | null): Promise<string> => {
    const answer = await door.call(CLERK, { tool: 'get-invoice', input: { invoiceId }, caseId: inCase })
    return answer.state === 'done' ? String((answer.output as JsonObject).iban) : JSON.stringify(answer)
  }
  const book = (toWhom: string, inCase: string | null) => door.call(CLERK, { tool: 'book-refund', input: { ...refund(invoiceId, '20.00'), note: `To ${toWhom}` }, caseId: inCase })
  const sign = await read(caseId)
  expect(sign).toMatch(/^\[iban 1 \w+\]$/)
  // another case, and calls without a case: each of them is one of its own
  for (const [toWhom, inCase] of [[sign, fresh().caseId], [await read(null), null]] as const)
    expect(await book(toWhom, inCase)).toMatchObject({ state: 'refused', code: 'content', message: expect.stringContaining('A sign holds only in the case in which it was given') })
  expect(w.finance.writes).toEqual([])
  expect((await book(sign, caseId)).state).toBe('done')
  // after the end of the case it is still the same case
  expect((await door.closeCase(CLERK, caseId)).state).toBe('done')
  expect((await book(sign, caseId)).state).toBe('done')
  expect(w.finance.writes.map(({ input }) => input.note)).toEqual([`To ${iban}`])
})

test('the same call after a new key of the Runtime, or after an update from a version whose names had no key, is the same request', async () => {
  const withNewKey: RuntimeKeys = { current: 'new', keys: new Map([['new', new Uint8Array(32).fill(8)], ...w.keys.keys]) }
  const { sql } = w.people
  const names = async (caseId: string) => [...(await sql`select a.request_key as name from approvals a join runs r on r.id = a.run_id join cases c on c.id = r.case_id where c.key = ${caseId}`)].map(({ name }) => name as string)
  for (const way of ['new key', 'update'] as const) {
    openDoor()
    // each has its own day, and so its own limit
    w.people.clock.forward(24 * 3_600_000)
    w.finance.writes.length = 0
    const [small, large] = [fresh(), fresh()]
    const book = ({ invoiceId, caseId }: typeof small, amount: string) => door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, amount), caseId })
    const done = await book(small, '20.00')
    expect(done.state).toBe('done')
    const approvalId = idOf(await book(large, '700.00'))

    if (way === 'new key') openDoor(withNewKey)
    else {
      await sql.begin(async (tx) => {
        await tx`set local session_replication_role = replica`
        for (const [{ invoiceId }, amount] of [[small, '20.00'], [large, '700.00']] as const) {
          const [{ name }] = (await tx`select ${'door/action/book-refund/' + inputDigest(refund(invoiceId, amount)).slice(0, 32)} as name`) as unknown as [{ name: string }]
          await tx`update action_attempts set request_key = ${name} where input->>'invoiceId' = ${invoiceId}`
          await tx`update approvals set request_key = ${name} where request->'input'->>'invoiceId' = ${invoiceId}`
        }
      })
    }
    // also when a stop came since: what was done already is told, and not refused
    w.stop = () => STOP
    expect(await book(small, '20.00')).toEqual(done)
    w.stop = () => null
    // nobody is asked a second time, and the yes for the first call counts for the second
    expect(idOf(await book(large, '700.00'))).toBe(approvalId)
    expect((await names(large.caseId)).length).toBe(1)
    await approve(approvalId)
    expect((await door.approval(CLERK, approvalId)).state).toBe('done')
    expect((await book(large, '700.00')).state).toBe('done')
    expect(w.finance.writes.map(({ input }) => input.invoiceId)).toEqual([small.invoiceId, large.invoiceId])
    // another input is another request
    expect((await book(small, '21.00')).state).toBe('refused')
  }
})

describe('what an outside agent sees', () => {
  test('the tools of its agent in the active release, and nothing without one', async () => {
    // "personal-refund" has a limit for each person, and nobody stands behind a call through the door (#1607)
    expect(w.package.agents['refund-agent']!.tools).toContain('action:personal-refund')
    expect((await door.tools(CLERK)).map(({ name }) => name)).toEqual(['get-invoice', 'get-refund', 'book-refund', 'book-small-refund', 'send-letter'])
    expect((await door.tools(SECOND)).map(({ name }) => name)).toEqual(['book-refund'])
    expect((await door.tools({ ...CLERK, agentId: 'reader' })).map(({ name }) => name)).toEqual(['get-invoice'])
    // an agent, a workflow or a package that the area does not have
    for (const other of [{ agentId: 'nobody' }, { workflowId: 'payroll' }, { package: 'payroll' }, { areaId: 'sales' }, { areaId: 'no-area' }]) {
      const agent = { ...CLERK, ...other }
      expect([other, await door.tools(agent)]).toEqual([other, []])
      expect([other, (await door.call(agent, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: 'x' })).state]).toEqual([other, 'refused'])
    }
    const { store } = w.people.t
    await store.inArea('finance', (tx) => deactivateRelease(tx, RELEASE_ID))
    try {
      expect(await door.tools(CLERK)).toEqual([])
      expect(await door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: 'x' })).toEqual({ state: 'refused', code: 'not_valid', message: 'This agent has no access here now.' })
    } finally {
      await store.inArea('finance', (tx) => activateRelease(tx, { releaseId: RELEASE_ID, instead: null, by: 'otto', reason: 'For a test', at: w.people.clock.now() }))
    }
    // the active release was signed with a key that nobody trusts any more: nothing new begins with it
    await store.inArea('finance', (tx) => setReleaseState(tx, RELEASE_ID, 'revoked', 'Its key was taken back.'))
    try {
      expect(await door.tools(CLERK)).toEqual([])
      expect(await door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: 'x' })).toEqual({ state: 'refused', code: 'not_valid', message: 'This agent has no access here now.' })
    } finally {
      await store.inArea('finance', (tx) => setReleaseState(tx, RELEASE_ID, 'installed', 'For a test'))
    }
    expect((await door.tools(CLERK)).length).toBe(5)
    expect(await doorRuns('x')).toEqual([])
  })

  test('the gateway refuses what the door let through by mistake: an action for an agent whose file does not name it', async () => {
    // the door's own list is one check, and the gateway is the other
    const scope = { areaId: 'finance', runId: (await doorRunOf(SECOND, fresh().caseId)).id, caseId: '', releaseDigest: '' }
    const run = (await w.people.sql`select r.case_id as "caseId", l.digest from runs r join releases l on l.id = r.release_id and l.area_id = r.area_id where r.id = ${scope.runId}`) as Array<{ caseId: string; digest: string }>
    const result = await w.gateway.act({ scope: { ...scope, caseId: run[0]!.caseId, releaseDigest: run[0]!.digest }, requestKey: 'by-hand', tool: { kind: 'action', id: 'send-letter' }, input: { invoiceId: 'inv-1' }, agentId: 'second-agent', forPerson: null, observationIds: [] })
    expect(result).toMatchObject({ kind: 'refused', code: 'not_named' })
  })
})

/** Opens the run of a case through a call that the gateway refuses or does, and gives its row. */
async function doorRunOf(agent: OutsideAgent, caseId: string): Promise<RunLine> {
  await door.call(agent, { tool: 'book-refund', input: { invoiceId: `opens-${caseId}`, amount: '1.00' }, caseId })
  return (await doorRuns(caseId)).at(-1)!
}

describe('a case', () => {
  test('the calls of one case share a run, and an action rests on what its reads saw: when that has changed, it is refused', async () => {
    const { invoiceId, caseId } = fresh()
    w.finance.invoices.set(invoiceId, { invoiceId, amount: '300.00' })
    const seen = await door.call(CLERK, { tool: 'get-invoice', input: { invoiceId }, caseId })
    expect(seen).toMatchObject({ state: 'done', output: { invoiceId, amount: '300.00' } })
    // somebody changes the invoice in the business system after the agent read it
    w.finance.invoices.set(invoiceId, { invoiceId, amount: '30.00' })
    const stale = await door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '300.00'), caseId })
    expect(stale).toMatchObject({ state: 'refused', code: 'data_changed' })
    expect(w.finance.writes).toEqual([])
    // it reads again and decides again
    await door.call(CLERK, { tool: 'get-invoice', input: { invoiceId }, caseId })
    expect((await door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '30.00'), caseId })).state).toBe('done')
    expect((await doorRuns(caseId)).length).toBe(1)
  })

  test('without a case id each call is a case of its own: its run ends with the answer, and the action does not rest on the read', async () => {
    const { invoiceId } = fresh()
    w.finance.invoices.set(invoiceId, { invoiceId, amount: '300.00' })
    const before = (await doorRuns('call %')).length
    await door.call(CLERK, { tool: 'get-invoice', input: { invoiceId }, caseId: null })
    w.finance.invoices.set(invoiceId, { invoiceId, amount: '30.00' })
    // nobody can say that these two calls belong together, so the change is not noticed
    expect((await door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '300.00'), caseId: null })).state).toBe('done')
    const runs = (await doorRuns('call %')).slice(before)
    expect(runs.map(({ state, named, key, id }) => [state, named, key === `call ${id}`])).toEqual([['done', false, true], ['done', false, true]])
    expect(new Set(runs.map(({ caseId }) => caseId)).size).toBe(2)
    expect(await eventsOf(runs[1]!.id)).toEqual(['run.started', 'action.asked', 'action.done', 'run.finished'])
  })

  test('a call without a case that waits for a person keeps its run open until that is decided', async () => {
    const { invoiceId } = fresh()
    const approvalId = idOf(await door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '700.00'), caseId: null }))
    const run = (await doorRuns('call %')).at(-1)!
    expect(run.state).toBe('running')
    await approve(approvalId)
    expect((await door.approval(CLERK, approvalId)).state).toBe('done')
    expect((await doorRuns('call %')).at(-1)).toMatchObject({ id: run.id, state: 'done' })
  })

  test('the agent closes its case: the run is done, and the next call with the same id begins a new run of the same case', async () => {
    const { invoiceId, caseId } = fresh()
    await door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '10.00'), caseId })
    expect(await door.closeCase(CLERK, caseId)).toEqual({ state: 'done', output: null, receipt: caseId })
    expect(await door.closeCase(CLERK, caseId)).toMatchObject({ state: 'refused', code: 'not_valid' })
    // the same refund again is the same piece of work, also from another run: the first result comes back, and nothing is booked twice
    expect(await door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '10.00'), caseId })).toMatchObject({ state: 'done', output: { refundId: `rf-${invoiceId}` } })
    expect(await door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '11.00'), caseId })).toMatchObject({ state: 'refused', code: 'key_reused' })
    const runs = await doorRuns(caseId)
    expect(runs.map(({ state }) => state)).toEqual(['done', 'running'])
    expect(runs[0]!.caseId).toBe(runs[1]!.caseId)
    expect((await eventsOf(runs[0]!.id)).at(-1)).toBe('run.finished')
    expect(w.finance.writes.length).toBe(1)
  })

  test('closing a case takes back what waits for a person: a yes that comes later books nothing', async () => {
    const [open, given] = [fresh(), fresh()]
    const first = idOf(await door.call(CLERK, { tool: 'book-refund', input: refund(open.invoiceId, '700.00'), caseId: open.caseId }))
    const second = idOf(await door.call(CLERK, { tool: 'book-refund', input: refund(given.invoiceId, '600.00'), caseId: given.caseId }))
    await approve(second)
    for (const { caseId } of [open, given]) expect((await door.closeCase(CLERK, caseId)).state).toBe('done')
    for (const id of [first, second]) {
      expect((await w.people.approvals.get('finance', id))!.state).toBe('withdrawn')
      expect((await door.approval(CLERK, id)).state).toBe('refused')
    }
    expect((await w.people.approvals.decide({ areaId: 'finance', approvalId: first, person: 'ben', answer: 'yes', reason: null })).kind).not.toBe('taken')
    expect(w.finance.writes).toEqual([])
  })

  test('a case id that a run of the Runtime itself holds, or the run of another agent, is not taken over', async () => {
    const { store } = w.people.t
    const runId = await addTestRun(store, 'finance', { releaseId: RELEASE_ID, at: w.people.clock.now() })
    expect(await door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'inv-1' }, caseId: `case of ${runId}` })).toEqual({ state: 'refused', code: 'case_taken', message: 'Somebody else works on the case with this id. Take another id for yours.' })
    expect(await eventsOf(runId)).toEqual([])

    const { invoiceId, caseId } = fresh()
    expect((await door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '10.00'), caseId })).state).toBe('done')
    expect(await door.call(SECOND, { tool: 'book-refund', input: refund(`${invoiceId}-b`, '10.00'), caseId })).toMatchObject({ state: 'refused', code: 'case_taken' })
    expect(await door.closeCase(SECOND, caseId)).toMatchObject({ state: 'refused', code: 'not_valid' })
    expect((await doorRuns(caseId)).map(({ agent, state }) => [agent, state])).toEqual([['refund-agent', 'running']])
    expect(w.finance.writes.length).toBe(1)
  })

  test('the id of a case can be written with a space more or a sign that nobody sees: it is the same run, and a case of somebody else is not taken', async () => {
    const { invoiceId, caseId } = fresh()
    const ways = [caseId, caseId.replace(' ', '  '), caseId.replace(' ', '\u00a0'), caseId.replace(' ', '\u00ad ')]
    w.finance.invoices.set(invoiceId, { invoiceId, amount: '300.00' })
    for (const way of ways) expect((await door.call(CLERK, { tool: 'get-invoice', input: { invoiceId }, caseId: way })).state).toBe('done')
    // what was read under one spelling counts for an action under another one
    w.finance.invoices.set(invoiceId, { invoiceId, amount: '30.00' })
    expect(await door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '300.00'), caseId: ways[1]! })).toMatchObject({ state: 'refused', code: 'data_changed' })
    expect((await doorRuns(caseId)).map(({ key }) => key)).toEqual([caseId])

    const runId = await addTestRun(w.people.t.store, 'finance', { releaseId: RELEASE_ID, at: w.people.clock.now() })
    expect(await door.call(CLERK, { tool: 'get-invoice', input: { invoiceId }, caseId: `case  of ${runId}` })).toMatchObject({ state: 'refused', code: 'case_taken' })
    expect(await door.call(SECOND, { tool: 'book-refund', input: refund(`${invoiceId}-b`, '10.00'), caseId: ways[2]! })).toMatchObject({ state: 'refused', code: 'case_taken' })

    expect(await door.closeCase(CLERK, ways[3]!)).toEqual({ state: 'done', output: null, receipt: ways[3]! })
    expect((await doorRuns(caseId)).map(({ state }) => state)).toEqual(['done'])
  })

  test('an id that holds what the area hides is refused before anything is written, because lists show it; a number that is no account goes through', async () => {
    const written = async () => JSON.stringify([await doorRuns(), [...(await w.people.sql`select count(*)::int as n from hidden_values`)]])
    const before = await written()
    for (const caseId of ['refund DE89 3704 0044 0532 0130 00', 'DE89370400440532013000', 'card 4111-1111-1111-1111', '\uff14111 1111 1111 1111']) {
      const { invoiceId } = fresh()
      for (const call of [{ tool: 'book-refund', input: refund(invoiceId, '10.00'), caseId }, { tool: 'get-invoice', input: { invoiceId }, caseId }]) {
        expect(await door.call(CLERK, call)).toEqual({ state: 'refused', code: 'bad_input', message: HIDDEN_IN_CASE })
      }
      expect(await door.closeCase(CLERK, caseId)).toMatchObject({ state: 'refused', code: 'not_valid' })
    }
    expect(HIDDEN_IN_CASE).not.toMatch(/\d/)
    expect(w.finance.writes).toEqual([])
    expect(await written()).toBe(before)
    // the same length, and other check digits
    for (const caseId of ['refund DE88 3704 0044 0532 0130 00', 'order 4111 1111 1111 1112']) {
      expect((await door.call(CLERK, { tool: 'book-refund', input: refund(fresh().invoiceId, '10.00'), caseId })).state).toBe('done')
      expect(await doorRuns(caseId)).toHaveLength(1)
    }
  })

  test('an area that hides email addresses from today on: the case that is open under one goes on, and the next one is refused', async () => {
    const { invoiceId } = fresh()
    const caseId = `letter ${count} of bo@acme.test`
    const book = () => door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '10.00'), caseId })
    const first = await book()
    expect(first.state).toBe('done')
    policy = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, input: { ...DEFAULT_CONTENT_POLICY.places.input, email: 'refuse' } } }
    expect(await book()).toEqual(first)
    expect((await door.closeCase(CLERK, caseId)).state).toBe('done')
    expect(await book()).toEqual({ state: 'refused', code: 'bad_input', message: HIDDEN_IN_CASE })
    expect(w.finance.writes).toHaveLength(1)
    expect((await doorRuns(caseId)).map(({ state }) => state)).toEqual(['done'])
  })

  test('a package that hides them itself: the same, by the release that a new case would begin with', async () => {
    const hides = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, input: { ...DEFAULT_CONTENT_POLICY.places.input, email: 'hide' as const } } }
    const caseId = () => `letter ${++count} of cy@acme.test`
    const book = (id: string) => door.call(CLERK, { tool: 'book-refund', input: refund(fresh().invoiceId, '10.00'), caseId: id })
    ofPackage = { ['b'.repeat(64)]: hides }
    expect((await book(caseId())).state).toBe('done')
    const [active] = (await w.people.sql`select digest from releases where area_id = 'finance' and id = ${RELEASE_ID}`) as Array<{ digest: string }>
    ofPackage = { [active!.digest]: hides }
    expect(await book(caseId())).toEqual({ state: 'refused', code: 'bad_input', message: HIDDEN_IN_CASE })
  })

  test('ten first calls of a case at the same moment make one run, and the same action in them is booked once', async () => {
    const { invoiceId, caseId } = fresh()
    const answers = await Promise.all(Array.from({ length: 10 }, () => door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '10.00'), caseId })))
    expect(answers.map(({ state }) => state)).toEqual(Array.from({ length: 10 }, () => 'done'))
    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1)
    expect(w.finance.writes.length).toBe(1)
    const runs = await doorRuns(caseId)
    expect(runs.length).toBe(1)
    expect((await eventsOf(runs[0]!.id)).filter((type) => type === 'run.started' || type === 'action.done')).toEqual(['run.started', 'action.done'])
  })

  test('a new case id for every call does not get around the limit of the agent for the day', async () => {
    const states: string[] = []
    for (let n = 0; n < 4; n++) states.push((await door.call(CLERK, { tool: 'book-refund', input: refund(fresh().invoiceId, '300.00'), caseId: n === 3 ? null : `made up ${count}` })).state)
    expect(states).toEqual(['done', 'done', 'done', 'refused'])
    // the limit is the agent's: another agent of the package has its own
    expect((await door.call(SECOND, { tool: 'book-refund', input: refund(fresh().invoiceId, '300.00'), caseId: null })).state).toBe('done')
    expect(w.finance.writes.length).toBe(4)
  })

  test(`an action rests on the last answers to ${MOST_SEEN} different questions of its case at most`, async () => {
    const { caseId } = fresh()
    const { store } = w.people.t
    const { run } = (await store.inArea('finance', (tx) => openDoorRun(tx, { package: 'refunds', agent: 'refund-agent', workflow: 'refund', key: caseId, runId: Bun.randomUUIDv7(), caseId: Bun.randomUUIDv7(), releaseId: RELEASE_ID, accessKey: 'key-clerk', at: w.people.clock.now(), deadlineAt: null }))) as { run: { runId: string } }
    const at = w.people.clock.now().getTime()
    await w.people.sql`
      insert into observations (area_id, id, run_id, tool_kind, tool, input, at, digest, kept_digest, kept_size, keep_until)
      select 'finance', 'seen-' || ${caseId.replaceAll(' ', '-')} || '-' || lpad(n::text, 4, '0'), ${run.runId}, 'read', 'get-refund', jsonb_build_object('invoiceId', n), ${new Date(at)}::timestamptz - (n || ' seconds')::interval, 'd', 'k', 1, ${new Date(at + 86_400_000)}
      from generate_series(1, ${MOST_SEEN + 50}) n`
    const asked: string[][] = []
    const act = w.gateway.act.bind(w.gateway)
    w.gateway.act = async (request, signal) => {
      asked.push(request.observationIds)
      return act({ ...request, observationIds: [] }, signal)
    }
    await door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: 'no-such-invoice' }, caseId })
    expect(asked[0]!.length).toBe(MOST_SEEN)
    // the newest ones, the oldest of them first
    expect([asked[0]![0], asked[0]!.at(-1)]).toEqual([String(MOST_SEEN).padStart(4, '0'), '0001'].map((number) => `seen-${caseId.replaceAll(' ', '-')}-${number}`))
  })
})

describe('what the agent has read counts until it reads it again (#1488)', () => {
  const invoice = (invoiceId: string, amount: string) => w.finance.invoices.set(invoiceId, { invoiceId, amount })
  const CHANGED = { state: 'refused', code: 'data_changed' }

  test('also when it has asked another question 200 times since', async () => {
    const { invoiceId, caseId } = fresh()
    invoice(invoiceId, '700.00')
    const read = (tool: string) => door.call(CLERK, { tool, input: { invoiceId }, caseId })
    const book = () => door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '10.00'), caseId })
    expect((await read('get-invoice')).state).toBe('done')
    for (let time = 0; time < MOST_SEEN; time++) {
      w.people.clock.forward(1000)
      await read('get-refund')
    }
    invoice(invoiceId, '5.00')
    expect(await book()).toMatchObject(CHANGED)
    expect(w.finance.writes).toEqual([])
    // as the message says: it reads it again, and goes on
    expect((await read('get-invoice')).state).toBe('done')
    expect((await book()).state).toBe('done')
    expect(w.finance.writes.length).toBe(1)
    // two hundred questions, on a machine that runs other tests beside this one
  }, 30_000)

  test('also when the area does not keep the answer any more', async () => {
    const { sql } = w.people
    await sql`update areas set settings = settings || '{"observationDays": 1}' where id = 'finance'`
    try {
      const [changed, same] = [fresh(), fresh()]
      for (const { invoiceId, caseId } of [changed, same]) {
        invoice(invoiceId, '700.00')
        expect((await door.call(CLERK, { tool: 'get-invoice', input: { invoiceId }, caseId })).state).toBe('done')
      }
      w.people.clock.forward(25 * 3_600_000)
      // the answers themselves are deleted, and only their digests stay
      expect(await deleteOldObservations({ store: w.people.t.store, clock: w.people.clock }, 'finance')).toBeGreaterThanOrEqual(2)
      invoice(changed.invoiceId, '5.00')
      const book = ({ invoiceId, caseId }: { invoiceId: string; caseId: string }) => door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '10.00'), caseId })
      expect(await book(changed)).toMatchObject(CHANGED)
      expect(w.finance.writes).toEqual([])
      expect((await book(same)).state).toBe('done')
      expect((await door.call(CLERK, { tool: 'get-invoice', input: { invoiceId: changed.invoiceId }, caseId: changed.caseId })).state).toBe('done')
      expect((await book(changed)).state).toBe('done')
    } finally {
      await sql`update areas set settings = settings - 'observationDays' where id = 'finance'`
    }
  })

  test('the same question is the same with its fields in another order, and another one when one value differs', async () => {
    const { caseId } = fresh()
    const { store } = w.people.t
    const { run } = (await store.inArea('finance', (tx) => openDoorRun(tx, { package: 'refunds', agent: 'refund-agent', workflow: 'refund', key: caseId, runId: Bun.randomUUIDv7(), caseId: Bun.randomUUIDv7(), releaseId: RELEASE_ID, accessKey: 'key-clerk', at: w.people.clock.now(), deadlineAt: null }))) as { run: { runId: string } }
    const at = w.people.clock.now().getTime()
    const seen: Array<[string, string, object]> = [['a1', 'get-refund', { x: 1, y: { p: 'ä', q: 2 } }], ['b1', 'get-refund', { x: 2 }], ['a2', 'get-refund', { y: { q: 2, p: 'ä' }, x: 1 }], ['c1', 'get-invoice', { x: 2 }], ['d1', 'get-refund', { x: '2' }], ['b2', 'get-refund', { x: 2 }]]
    await store.inArea('finance', async (tx) => {
      for (const [n, [id, tool, input]] of seen.entries()) await addObservation(tx, { id: `${caseId.replaceAll(' ', '-')}-${id}`, runId: run.runId, tool: { kind: 'read', id: tool }, input: input as JsonObject, forPerson: null, at: new Date(at + n), version: null, digest: 'd', kept: { digest: 'd', size: 1, keyId: null, until: new Date(at + 86_400_000) } })
    })
    expect((await store.inArea('finance', (tx) => listSeenByRun(tx, run.runId, 10))).map((id) => id.slice(caseId.length + 1))).toEqual(['b2', 'd1', 'c1', 'a2'])
    expect((await store.inArea('finance', (tx) => listSeenByRun(tx, run.runId, 2))).map((id) => id.slice(caseId.length + 1))).toEqual(['b2', 'd1'])
  })
})

describe('what the second look found (#1465)', () => {
  /** The words of the gateway when a check could not be made. */
  const NOT_CHECKED = 'A check could not be made, so nothing was done now. Try it again later.'

  test('an action that is done once for each case is refused without a case id, however often, and with one it is done once', async () => {
    // "close the month" has no input, and its key is the case: `key: ['${run.caseId}']`
    w.package.agents['refund-agent']!.tools.push('action:close-month')
    w.restart()
    openDoor()
    expect((await door.tools(CLERK)).map(({ name, needsCase }) => [name, needsCase])).toEqual([['get-invoice', false], ['get-refund', false], ['book-refund', false], ['book-small-refund', false], ['send-letter', false], ['close-month', true]])
    const before = (await doorRuns()).length
    // a kit that sends the call again after its own timeout: without a case, each call would be a case of its own and close the month again
    for (const _ of [1, 2]) expect(await door.call(CLERK, { tool: 'close-month', input: {}, caseId: null })).toEqual({ state: 'refused', code: 'bad_input', message: NEEDS_CASE })
    expect(w.finance.writes.length).toBe(0)
    expect((await doorRuns()).length).toBe(before)

    const { caseId } = fresh()
    const first = await door.call(CLERK, { tool: 'close-month', input: {}, caseId })
    expect(first).toMatchObject({ state: 'done', receipt: expect.any(String) })
    expect(await door.call(CLERK, { tool: 'close-month', input: {}, caseId })).toEqual(first)
    expect(w.finance.writes.length).toBe(1)
    // another case is another month to close
    const other = await door.call(CLERK, { tool: 'close-month', input: {}, caseId: fresh().caseId })
    expect(other.state === 'done' && first.state === 'done' && other.receipt !== first.receipt).toBe(true)
    expect(w.finance.writes.length).toBe(2)
  })

  test('a refund that is booked, asked again while the ledger does not answer: "not known yet", and later the first answer', async () => {
    const { invoiceId, caseId } = fresh()
    const call = { tool: 'book-refund', input: refund(invoiceId, '120.00'), caseId }
    const first = await door.call(CLERK, call)
    expect(first).toMatchObject({ state: 'done' })
    w.broken.add('ledger')
    const again = await door.call(CLERK, call)
    // "refused" and "failed" tell the agent that nothing happened, and the money has left
    expect(again).toEqual({ state: 'not_known_yet', code: 'unavailable', message: `${NOT_CHECKED} ${MAY_HAVE_HAPPENED}` })
    w.broken.clear()
    expect(await door.call(CLERK, call)).toEqual(first)
    expect(w.finance.writes.length).toBe(1)
    // the run of the case is open through all of it
    expect((await doorRuns(caseId)).map(({ state }) => state)).toEqual(['running'])
  })

  test('the same without a case id: the run of the call ends, and the same call later hears that it is done', async () => {
    const { invoiceId } = fresh()
    const call = { tool: 'book-refund', input: refund(invoiceId, '120.00'), caseId: null }
    const first = await door.call(CLERK, call)
    expect(first).toMatchObject({ state: 'done', output: { refundId: `rf-${invoiceId}` } })
    w.broken.add('ledger')
    expect(await door.call(CLERK, call)).toEqual({ state: 'not_known_yet', code: 'unavailable', message: `${NOT_CHECKED} ${MAY_HAVE_HAPPENED}` })
    expect((await doorRuns('call %')).at(-1)!.state).not.toBe('running')
    w.broken.clear()
    expect(await door.call(CLERK, call)).toMatchObject({ state: 'done', output: { refundId: `rf-${invoiceId}` } })
    expect(w.finance.writes.length).toBe(1)
  })

  test('the ledger does not answer at the first call: nothing leaves, and the same call later books once', async () => {
    const { invoiceId, caseId } = fresh()
    const call = { tool: 'book-refund', input: refund(invoiceId, '120.00'), caseId }
    w.broken.add('ledger')
    expect(await door.call(CLERK, call)).toMatchObject({ state: 'not_known_yet', code: 'unavailable' })
    expect(w.finance.writes.length).toBe(0)
    w.broken.clear()
    expect(await door.call(CLERK, call)).toMatchObject({ state: 'done' })
    expect(w.finance.writes.length).toBe(1)
  })

  test('the answer of the business system is lost: "unknown" says how to hear the end, the same call again sends nothing, and after a person looked it says done', async () => {
    const { invoiceId, caseId } = fresh()
    const call = { tool: 'book-refund', input: refund(invoiceId, '120.00'), caseId }
    // the refund is booked, and from then on the finance system is silent: the gateway cannot read whether it is there
    w.finance.onWrite = () => void (w.finance.readsFail = { kind: 'not_known', code: 'timeout', message: 'No answer.' })
    const first = await door.call(CLERK, call)
    expect(first).toEqual({ state: 'unknown', message: 'Nobody can say yet whether this happened. A person looks at it. Do not ask for it in another way. Ask for the same again later to hear how it ended: nothing is sent a second time.' })
    // the agent does what the words say
    expect(await door.call(CLERK, call)).toEqual(first)
    expect(w.finance.writes.length).toBe(1)
    // an operator looks into the finance system and says what they saw
    w.finance.readsFail = null
    const run = (await doorRuns(caseId)).at(-1)!
    const [attempt] = (await w.people.sql`select id from action_attempts where area_id = 'finance' and run_id = ${run.id} and state = 'unknown'`) as Array<{ id: string }>
    await w.parts.ledger.answer('finance', attempt!.id, { person: 'otto', saw: 'happened', where: 'the list of refunds', words: 'It is there.' })
    expect(await door.call(CLERK, call)).toEqual({ state: 'done', output: { refundId: `rf-${invoiceId}` }, receipt: attempt!.id })
    expect(w.finance.writes.length).toBe(1)
    expect(await eventsOf(run.id)).toEqual(['run.started', 'action.asked', 'action.unknown', 'action.done'])
  })
})

describe('a call that takes longer than a kit waits', () => {
  const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'by-hand', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} }
  /** The door as a client of the protocol reaches it, with a wait of 300 milliseconds in place of the 25 seconds. */
  function served(): { errors: Error[]; ask(caseId: string, name: string, input: JsonObject): Promise<DoorAnswer> } {
    const errors: Error[] = []
    const handler = createDoorHandler(door, { version: '0.0.0-test', answerWithinMs: 300, onError: (error) => void errors.push(error) })
    return {
      errors,
      async ask(caseId, name, input) {
        const request = new Request('http://door.test/mcp', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': name, [CASE_HEADER]: caseId },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input, _meta: META } }),
        })
        const answer = await handler.fetch(request, CLERK)
        expect(answer.status).toBe(200)
        return ((await answer.json()) as { result: { structuredContent: DoorAnswer } }).result.structuredContent
      },
    }
  }
  const attemptsOf = async (caseId: string): Promise<string[]> => {
    const run = (await doorRuns(caseId)).at(-1)!
    return ((await w.people.sql`select state from action_attempts where area_id = 'finance' and run_id = ${run.id} order by claimed_at`) as Array<{ state: string }>).map(({ state }) => state)
  }

  test('the finance system books and answers late: the door says "not known yet" in time, the same call again looks itself and finds the refund, and the late answer changes nothing', async () => {
    const { invoiceId, caseId } = fresh()
    const { errors, ask } = served()
    w.finance.next = ['held']
    const began = Date.now()
    expect(await ask(caseId, 'book-refund', refund(invoiceId, '120.00'))).toEqual({ state: 'not_known_yet', code: 'takes_long', message: TAKES_LONG })
    expect(Date.now() - began).toBeLessThan(3_000)
    // the call is out, and the ledger knows that it is
    expect(w.finance.writes.length).toBe(1)
    expect(await attemptsOf(caseId)).toEqual(['sent'])
    // the agent does what the words say. The gateway sends nothing: it reads the finance system, and the refund is there
    const found = await ask(caseId, 'book-refund', refund(invoiceId, '120.00'))
    expect(found).toMatchObject({ state: 'done', output: { refundId: `rf-${invoiceId}` } })
    expect(w.finance.writes.length).toBe(1)
    // the finance system answers the first call when nobody waits for it any more
    w.finance.release()
    await until('the first call has ended', async () => w.trace.filter((name) => name === 'ledger.saw').length >= 2, 10_000)
    expect(await ask(caseId, 'book-refund', refund(invoiceId, '120.00'))).toEqual(found)
    expect(w.finance.writes.length).toBe(1)
    expect(await attemptsOf(caseId)).toEqual(['done'])
    const run = (await doorRuns(caseId)).at(-1)!
    expect(await eventsOf(run.id)).toEqual(['run.started', 'action.asked', 'action.done'])
    // a call that takes long is no error for the log
    expect(errors).toEqual([])
  })
})

describe('what the second look at slice 2 found (#1473)', () => {
  /** Who asked what in a run, as its record says: the type of each event with the access key of its call. */
  const keysInRecord = async (runId: string): Promise<string[]> =>
    (await w.record.read({ areaId: 'finance', runId, after: 0, limit: 200 })).map(({ event, actor }) => `${event.type} ${actor.kind === 'agent' ? (actor.key ?? 'no key') : actor.kind}`)
  const keysOf = async (runId: string): Promise<string[] | null> => {
    const [row] = (await w.people.sql`select door_keys::text as keys from runs where id = ${runId}`) as [{ keys: string | null }]
    return row.keys === null ? null : (JSON.parse(row.keys) as string[])
  }
  /** The agent reads an invoice that the finance system has. */
  const read = (agent: OutsideAgent, invoiceId: string, caseId: string | null): Promise<DoorAnswer> => {
    w.finance.invoices.set(invoiceId, { invoiceId, amount: '900.00' })
    return door.call(agent, { tool: 'get-invoice', input: { invoiceId }, caseId })
  }
  const decide = async (approvalId: string, person: string): Promise<string> => (await w.people.approvals.decide({ areaId: 'finance', approvalId, person, answer: 'yes', reason: null })).kind
  /** Otto and Cora may approve refunds in these tests, as Ben does. */
  const withLeads = async (work: () => Promise<void>): Promise<void> => {
    await w.people.give('otto', 'finance-lead')
    await w.people.give('cora', 'finance-lead')
    try {
      await work()
    } finally {
      await w.people.take('otto', 'finance-lead')
      await w.people.take('cora', 'finance-lead')
    }
  }

  test('a second key of the agent asks in a case that the first key began: the makers of both keys cannot approve it, and the record names the key of each call', () =>
    withLeads(async () => {
      const { invoiceId, caseId } = fresh()
      expect((await read(CLERK, invoiceId, caseId)).state).toBe('done')
      const [run] = await doorRuns(caseId)
      expect([run!.by, await keysOf(run!.id)]).toEqual(['api:key-clerk', ['key-clerk']])

      const approvalId = idOf(await door.call(NEW_KEY, { tool: 'book-refund', input: refund(invoiceId, '700.00'), caseId }))
      expect((await doorRuns(caseId)).map(({ id }) => id)).toEqual([run!.id])
      expect(await keysOf(run!.id)).toEqual(['key-clerk', 'key-new'])
      expect((await w.people.approvals.get('finance', approvalId))!.request.excluded.toSorted()).toEqual(['cora', 'otto'])
      // the one who made the second key, and the one who made the first
      expect(await decide(approvalId, 'otto')).toBe('refused')
      expect(await decide(approvalId, 'cora')).toBe('refused')
      expect((await door.approval(NEW_KEY, approvalId)).state).toBe('waits_for_approval')
      expect(w.finance.writes).toEqual([])

      // somebody who made neither key decides, and then it is done once
      expect(await decide(approvalId, 'ben')).toBe('taken')
      expect(await door.approval(NEW_KEY, approvalId)).toEqual({ state: 'done', output: { refundId: `rf-${invoiceId}` }, receipt: expect.any(String) })
      expect(w.finance.writes.map(({ input }) => input)).toEqual([refund(invoiceId, '700.00')])

      expect(await keysInRecord(run!.id)).toEqual(['run.started system', 'action.asked key-clerk', 'action.done key-clerk', 'action.asked key-new', 'approval.asked system', 'approval.said person', 'approval.decided person', 'action.done key-new'])
      // the key is part of what the chain of the record holds: whoever writes another key into the table is found out
      expect(await verifyRecord({ store: w.people.t.store }, { areaId: 'finance', runId: run!.id })).toMatchObject({ events: 8, problem: null })
      await w.people.sql`update run_events set actor_key = 'key-clerk' where run_id = ${run!.id} and number = 4`
      expect(await verifyRecord({ store: w.people.t.store }, { areaId: 'finance', runId: run!.id })).toMatchObject({ problem: { code: 'changed', number: 4 } })
      await w.people.sql`update run_events set actor_key = 'key-new' where run_id = ${run!.id} and number = 4`
      expect((await verifyRecord({ store: w.people.t.store }, { areaId: 'finance', runId: run!.id })).problem).toBeNull()
    }))

  test('the same the other way round, and with three keys: whoever made a key that asked before cannot approve what a later key asks for', () =>
    withLeads(async () => {
      const { invoiceId, caseId } = fresh()
      await read(NEW_KEY, invoiceId, caseId)
      await read(THIRD_KEY, `${invoiceId}-b`, caseId)
      const approvalId = idOf(await door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '700.00'), caseId }))
      const [run] = await doorRuns(caseId)
      expect([run!.by, await keysOf(run!.id)]).toEqual(['api:key-new', ['key-new', 'key-third', 'key-clerk']])
      expect((await w.people.approvals.get('finance', approvalId))!.request.excluded.toSorted()).toEqual(['cora', 'nils', 'otto'])
      for (const person of ['otto', 'cora']) expect([person, await decide(approvalId, person)]).toEqual([person, 'refused'])
      expect(w.finance.writes).toEqual([])
    }))

  test('a key that only asks how an approval stands has asked for nothing: its maker can still approve, and the record says which key fetched the yes', () =>
    withLeads(async () => {
      const { invoiceId, caseId } = fresh()
      const approvalId = idOf(await door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '700.00'), caseId }))
      expect((await door.approval(NEW_KEY, approvalId)).state).toBe('waits_for_approval')
      const [run] = await doorRuns(caseId)
      expect(await keysOf(run!.id)).toEqual(['key-clerk'])
      expect((await w.people.approvals.get('finance', approvalId))!.request.excluded).toEqual(['cora'])
      expect(await decide(approvalId, 'otto')).toBe('taken')
      expect((await door.approval(NEW_KEY, approvalId)).state).toBe('done')
      expect((await keysInRecord(run!.id)).filter((line) => line.startsWith('action.'))).toEqual(['action.asked key-clerk', 'action.done key-new'])
    }))

  test('each key is kept once, however often and however many at once it asks, and a call that the door refuses before the gateway keeps none', async () => {
    const { invoiceId, caseId } = fresh()
    await read(CLERK, invoiceId, caseId)
    const [run] = await doorRuns(caseId)
    // 30 calls at once, with two keys that are new to the run
    const answers = await Promise.all(Array.from({ length: 30 }, (_, index) => door.call(index % 2 === 0 ? NEW_KEY : THIRD_KEY, { tool: 'book-refund', input: refund(invoiceId, '10.00'), caseId })))
    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1)
    expect(answers[0]!.state).toBe('done')
    expect(w.finance.writes.length).toBe(1)
    expect((await keysOf(run!.id))!.toSorted()).toEqual(['key-clerk', 'key-new', 'key-third'])
    for (const agent of [CLERK, NEW_KEY, THIRD_KEY, NEW_KEY]) await read(agent, invoiceId, caseId)
    expect((await keysOf(run!.id))!.length).toBe(3)

    // a tool that is not there for the agent: no run is touched
    const other = fresh()
    await read(CLERK, other.invoiceId, other.caseId)
    expect(await door.call(NEW_KEY, { tool: 'close-month', input: {}, caseId: other.caseId })).toMatchObject({ state: 'refused', code: 'not_named' })
    expect(await keysOf((await doorRuns(other.caseId))[0]!.id)).toEqual(['key-clerk'])
  })

  test('a second key asks in a case while the work of the first call holds the run and then its case: neither waits for the other', async () => {
    const { invoiceId, caseId } = fresh()
    expect((await read(CLERK, invoiceId, caseId)).state).toBe('done')
    const [run] = await doorRuns(caseId)
    const [reached, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    // as every step does it that is the first to keep something personal of the case
    const work = w.people.sql.begin(async (sql) => {
      await sql`select 1 from runs where id = ${run!.id} for no key update`
      reached.resolve()
      await goOn.promise
      return await sql`update cases set data_key = data_key where id = (select case_id from runs where id = ${run!.id}) returning id`
    })
    await reached.promise
    const asked = read(NEW_KEY, invoiceId, caseId)
    while ((await w.people.sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length === 0) await Bun.sleep(2)
    goOn.resolve()
    expect([(await work).length, (await asked).state]).toEqual([1, 'done'])
    expect(await keysOf(run!.id)).toEqual(['key-clerk', 'key-new'])
  }, 20_000)

  test('a run from before the keys were kept knows the key that began it: a second key is added to it, and both makers are left out', () =>
    withLeads(async () => {
      const { invoiceId, caseId } = fresh()
      await read(CLERK, invoiceId, caseId)
      const [run] = await doorRuns(caseId)
      await w.people.sql`update runs set door_keys = null where id = ${run!.id}`
      // the key that began it asks again: nothing to add
      const own = idOf(await door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '700.00'), caseId }))
      expect(await keysOf(run!.id)).toBeNull()
      expect((await w.people.approvals.get('finance', own))!.request.excluded).toEqual(['cora'])
      const approvalId = idOf(await door.call(NEW_KEY, { tool: 'book-refund', input: refund(`${invoiceId}-b`, '700.00'), caseId }))
      expect(await keysOf(run!.id)).toEqual(['key-clerk', 'key-new'])
      expect((await w.people.approvals.get('finance', approvalId))!.request.excluded.toSorted()).toEqual(['cora', 'otto'])
      expect(await decide(approvalId, 'otto')).toBe('refused')
    }))

  test('a call without a case with a key of its own maker: the maker cannot approve it, whoever made the other keys', () =>
    withLeads(async () => {
      const { invoiceId } = fresh()
      const approvalId = idOf(await door.call(NEW_KEY, { tool: 'book-refund', input: refund(invoiceId, '700.00'), caseId: null }))
      expect((await w.people.approvals.get('finance', approvalId))!.request.excluded).toEqual(['otto'])
      expect(await decide(approvalId, 'otto')).toBe('refused')
      expect(await decide(approvalId, 'cora')).toBe('taken')
      expect((await door.approval(NEW_KEY, approvalId)).state).toBe('done')
    }))

  test('a yes that came in time is not used after the time of the case is over, also when nothing has ended the run yet', async () => {
    const [given, open] = [fresh(), fresh()]
    const yes = idOf(await door.call(CLERK, { tool: 'book-refund', input: refund(given.invoiceId, '700.00'), caseId: given.caseId }))
    const notDecided = idOf(await door.call(CLERK, { tool: 'book-refund', input: refund(open.invoiceId, '700.00'), caseId: open.caseId }))
    await approve(yes)
    const [run] = await doorRuns(given.caseId)
    const [{ deadline }] = (await w.people.sql`select deadline_at as deadline from runs where id = ${run!.id}`) as [{ deadline: Date }]

    // one millisecond before the end the yes would still count: the run is open, and nothing has been asked yet
    w.people.clock.at = deadline.getTime() - 1
    expect((await doorRuns(given.caseId)).map(({ state }) => state)).toEqual(['running'])
    // at the end, without the look of each minute
    w.people.clock.at = deadline.getTime()
    expect(await door.approval(CLERK, yes)).toMatchObject({ state: 'refused', code: 'approval_refused' })
    expect(w.finance.writes).toEqual([])
    expect((await doorRuns(given.caseId)).map(({ state }) => state)).toEqual(['overdue'])
    expect((await w.people.approvals.get('finance', yes))!.state).toBe('withdrawn')
    // the run ended as overdue, and the refusal of the late question stands after its end
    expect((await eventsOf(run!.id)).slice(-2)).toEqual(['run.finished', 'action.refused'])
    // asked again, and after the look of each minute: the same, and nothing is booked
    expect(await door.approval(CLERK, yes)).toMatchObject({ state: 'refused', code: 'approval_refused' })

    // an approval that nobody decided: the agent does not hear "nobody has decided yet" for a case that is over
    expect(await door.approval(CLERK, notDecided)).toMatchObject({ state: 'refused', code: 'approval_refused' })
    expect((await w.people.approvals.get('finance', notDecided))!.state).toBe('withdrawn')
    await stored.endOverdue('finance')
    expect(w.finance.writes).toEqual([])
  })

  test('a yes one millisecond before the end of the time is used', async () => {
    const { invoiceId, caseId } = fresh()
    const approvalId = idOf(await door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '700.00'), caseId }))
    await approve(approvalId)
    const [{ deadline }] = (await w.people.sql`select deadline_at as deadline from runs where id = ${(await doorRuns(caseId))[0]!.id}`) as [{ deadline: Date }]
    w.people.clock.at = deadline.getTime() - 1
    expect((await door.approval(CLERK, approvalId)).state).toBe('done')
    expect(w.finance.writes.length).toBe(1)
  })

  test('after a new release an open case sees and uses the tools of its own release, and a new case and a call without a case those of the new one', async () => {
    const { store } = w.people.t
    const newerId = await addTestRelease(store, 'finance', '2.0.0')
    // the next release: a refund wants to know why
    const [older, newer] = [refundsPackage(), refundsPackage()]
    const wants = newer.actions['book-refund']!.input as unknown as { properties: Record<string, unknown>; required: string[] }
    wants.properties.reason = { type: 'string' }
    wants.required = [...wants.required, 'reason']
    // and the step of the workflow that books gives it too, as a release that passed its checks would
    const books = newer.workflows.refund!.steps.find((step) => step.id === 'book') as unknown as { with: Record<string, string> }
    books.with.reason = 'as asked'
    const packages = new Map([[sha256('refunds 1.0.0'), older], [sha256('refunds 2.0.0'), newer]])
    const load = async (_area: string, digest: string) => packages.get(digest) ?? null
    const parts = w.parts as { packages: unknown }
    const kept = parts.packages
    const serve = (): void => {
      parts.packages = { load }
      w.restart()
      stored = createStoredDoor({ store, gateway: w.gateway, approvals: w.people.approvals, journal, releases: { load }, keys: w.keys, hidesInName, clock: w.people.clock })
      door = stored.door
    }
    const fieldsOf = async (caseId: string | null): Promise<string[]> => Object.keys(((await door.tools(CLERK, caseId)).find(({ name }) => name === 'book-refund')!.input as { properties: object }).properties)
    const why = (invoiceId: string): JsonObject => ({ ...refund(invoiceId, '10.00'), reason: 'broken' })
    const versions = async (caseId: string): Promise<string[]> =>
      ((await w.people.sql`select l.version from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id join releases l on l.area_id = r.area_id and l.id = r.release_id where c.key = ${caseId} order by r.created_at, r.id`) as Array<{ version: string }>).map(({ version }) => version)
    const activate = (releaseId: string, instead: string) => store.inArea('finance', (tx) => activateRelease(tx, { releaseId, instead, by: 'otto', reason: 'For a test', at: w.people.clock.now() }))
    serve()
    try {
      const [open, next, late] = [fresh(), fresh(), fresh()]
      expect((await read(CLERK, open.invoiceId, open.caseId)).state).toBe('done')
      expect((await read(CLERK, late.invoiceId, late.caseId)).state).toBe('done')
      expect(await fieldsOf(open.caseId)).toEqual(['invoiceId', 'amount', 'note'])
      // an agent that asks at this very moment waits for its end, and is not told that it has no access
      const changed = Promise.withResolvers<void>()
      const activated = store.inArea('finance', async (tx) => {
        const result = await activateRelease(tx, { releaseId: newerId, instead: RELEASE_ID, by: 'otto', reason: 'For a test', at: w.people.clock.now() })
        changed.resolve()
        while ((await w.people.sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length === 0) await Bun.sleep(2)
        return result
      })
      await changed.promise
      expect(await Promise.all([door.tools(CLERK).then((tools) => tools.length), activated])).toEqual([5, { isActive: true }])

      // the list: the open case has the fields of its release, everything new has those of the new one
      expect(await fieldsOf(open.caseId)).toEqual(['invoiceId', 'amount', 'note'])
      expect(await fieldsOf(next.caseId)).toEqual(['invoiceId', 'amount', 'note', 'reason'])
      expect(await fieldsOf(null)).toEqual(['invoiceId', 'amount', 'note', 'reason'])

      // the open case, as its list says: done. With the field of the new release its own release says no, as its list said it would
      expect((await door.call(CLERK, { tool: 'book-refund', input: refund(open.invoiceId, '10.00'), caseId: open.caseId })).state).toBe('done')
      expect(await door.call(CLERK, { tool: 'book-refund', input: why(`${open.invoiceId}-b`), caseId: open.caseId })).toMatchObject({ state: 'refused', code: 'bad_input' })
      // a new case, and a call without a case, as their list says: done. Without the new field: no
      expect((await door.call(CLERK, { tool: 'book-refund', input: why(next.invoiceId), caseId: next.caseId })).state).toBe('done')
      expect(await door.call(CLERK, { tool: 'book-refund', input: refund(`${next.invoiceId}-b`, '10.00'), caseId: next.caseId })).toMatchObject({ state: 'refused', code: 'bad_input' })
      expect((await door.call(CLERK, { tool: 'book-refund', input: why(`${next.invoiceId}-c`), caseId: null })).state).toBe('done')
      expect(w.finance.writes.map(({ input }) => input.invoiceId)).toEqual([open.invoiceId, next.invoiceId, `${next.invoiceId}-c`])
      expect([await versions(open.caseId), await versions(next.caseId)]).toEqual([['1.0.0'], ['2.0.0']])

      // the agent closes the open case: its next run is of the new release, and the list says so before the first call
      expect((await door.closeCase(CLERK, open.caseId)).state).toBe('done')
      expect(await fieldsOf(open.caseId)).toEqual(['invoiceId', 'amount', 'note', 'reason'])
      expect((await door.call(CLERK, { tool: 'book-refund', input: why(`${open.invoiceId}-c`), caseId: open.caseId })).state).toBe('done')
      expect(await versions(open.caseId)).toEqual(['1.0.0', '2.0.0'])

      // a case whose time is over and that nothing has ended yet: the next call begins a new run, so the list is the new one already
      expect(await fieldsOf(late.caseId)).toEqual(['invoiceId', 'amount', 'note'])
      const [{ deadline }] = (await w.people.sql`select max(r.deadline_at) as deadline from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where c.key = ${late.caseId}`) as [{ deadline: Date }]
      w.people.clock.at = deadline.getTime()
      expect(await fieldsOf(late.caseId)).toEqual(['invoiceId', 'amount', 'note', 'reason'])
      expect((await door.call(CLERK, { tool: 'book-refund', input: why(late.invoiceId), caseId: late.caseId })).state).toBe('done')
      expect(await versions(late.caseId)).toEqual(['1.0.0', '2.0.0'])
    } finally {
      await activate(RELEASE_ID, newerId)
      parts.packages = kept
    }
  })

  test('a workflow that this Runtime cannot run: the agent has no door and hears so, and is not told to take another case id', async () => {
    const before = (await doorRuns()).length
    for (const broken of ['soon', undefined]) {
      w.package = refundsPackage()
      if (broken === undefined) delete (w.package.workflows as Record<string, unknown>).refund
      else (w.package.workflows.refund as { deadline: string }).deadline = broken
      w.restart()
      openDoor()
      expect(await door.tools(CLERK)).toEqual([])
      for (const caseId of ['one id', 'another id', null]) {
        expect(await read(CLERK, 'inv-of-no-door', caseId)).toEqual({ state: 'refused', code: 'not_valid', message: 'This agent has no access here now.' })
      }
    }
    expect((await doorRuns()).length).toBe(before)
    expect(w.finance.reads).toEqual([])
  })
})

describe('what the active release takes away while an approval waits (#1497)', () => {
  /** A newer release is active in which `change` was made. Afterwards the older one is active again. */
  async function withNewer(change: (pkg: ReturnType<typeof refundsPackage>) => void, work: (activate: (which: 'older' | 'newer' | null) => Promise<void>) => Promise<void>): Promise<void> {
    const { store } = w.people.t
    const newerId = await addTestRelease(store, 'finance', `3.0.${++count}`)
    const newer = refundsPackage()
    change(newer)
    const newerDigest = sha256(`refunds 3.0.${count}`)
    const load = async (_area: string, digest: string) => (digest === newerDigest ? newer : refundsPackage())
    const parts = w.parts as { packages: unknown }
    const kept = parts.packages
    parts.packages = { load }
    w.restart()
    stored = createStoredDoor({ store, gateway: w.gateway, approvals: w.people.approvals, journal, releases: { load }, keys: w.keys, hidesInName, clock: w.people.clock })
    door = stored.door
    let active: string | null = RELEASE_ID
    const activate = async (which: 'older' | 'newer' | null): Promise<void> => {
      const next = which === null ? null : which === 'older' ? RELEASE_ID : newerId
      if (next === active) return
      await store.inArea('finance', async (tx): Promise<unknown> =>
        next === null ? deactivateRelease(tx, active!) : activateRelease(tx, { releaseId: next, instead: active, by: 'otto', reason: 'For a test', at: w.people.clock.now() }))
      active = next
    }
    try {
      await work(activate)
    } finally {
      await activate('older')
      parts.packages = kept
    }
  }
  /** Two refunds that wait, in cases of their own: a person says yes to the first. */
  async function twoThatWait() {
    const [yes, open] = [fresh(), fresh()].map((one) => ({ ...one, call: { tool: 'book-refund', input: refund(one.invoiceId, '500.00'), caseId: one.caseId } })) as [Waiting, Waiting]
    for (const one of [yes, open]) one.approvalId = idOf(await door.call(CLERK, one.call))
    await approve(yes.approvalId)
    return { yes, open }
  }
  interface Waiting { invoiceId: string; caseId: string; approvalId: string; call: { tool: string; input: JsonObject; caseId: string } }

  const NOT_NAMED = { state: 'refused', code: 'not_named', message: 'There is no tool "book-refund" for you.' } as const
  const NO_DOOR = { state: 'refused', code: 'not_valid', message: 'This agent has no access here now.' } as const
  const takeTool = (pkg: ReturnType<typeof refundsPackage>): void => {
    const agent = pkg.agents['refund-agent'] as { tools: string[] }
    agent.tools = agent.tools.filter((tool) => tool !== 'action:book-refund')
  }

  for (const [what, change, which, said] of [
    ['takes the action away from the agent', takeTool, 'newer', NOT_NAMED],
    // its step is gone from the workflow too, as in a release that passed its checks
    ['does not have the agent any more', (pkg) => {
      delete (pkg.agents as Record<string, unknown>)['refund-agent']
      const workflow = pkg.workflows.refund as unknown as { steps: Array<{ id: string }> }
      workflow.steps = workflow.steps.filter(({ id }) => id !== 'work')
    }, 'newer', NOT_NAMED],
    ['does not have the workflow any more', (pkg) => void delete (pkg.workflows as Record<string, unknown>).refund, 'newer', NO_DOOR],
    ['is not there: the package was switched off', () => {}, null, NO_DOOR],
  ] as Array<[string, (pkg: ReturnType<typeof refundsPackage>) => void, 'newer' | null, DoorAnswer]>) {
    test(`the active release ${what}: the state of an approval answers like the same call and books nothing, and the yes counts when the action is back`, () =>
      withNewer(change, async (activate) => {
        const { yes, open } = await twoThatWait()
        await activate(which)
        for (const one of [yes, open]) {
          expect(await door.call(CLERK, one.call)).toEqual(said)
          expect(await door.approval(CLERK, one.approvalId)).toEqual(said)
        }
        expect(w.finance.writes).toEqual([])
        expect((await w.people.approvals.get('finance', yes.approvalId))!.state).toBe('given')
        expect((await w.people.approvals.get('finance', open.approvalId))!.state).toBe('open')
        // whose approval it is comes first: another agent does not learn that there is one
        expect(await door.approval(SECOND, yes.approvalId)).toMatchObject({ message: 'There is no such approval for you.' })

        await activate('older')
        expect((await door.approval(CLERK, open.approvalId)).state).toBe('waits_for_approval')
        const done = await door.approval(CLERK, yes.approvalId)
        expect(done).toMatchObject({ state: 'done', output: { refundId: `rf-${yes.invoiceId}` } })
        expect(await door.approval(CLERK, yes.approvalId)).toEqual(done)
        expect(w.finance.writes.length).toBe(1)
      }))
  }

  test('a new release that still names the action changes nothing for an open case: the yes is used by the release of the case', () =>
    withNewer((pkg) => void ((pkg.actions['book-refund'] as { title: string }).title = 'Pay it back'), async (activate) => {
      const { yes, open } = await twoThatWait()
      await activate('newer')
      expect((await door.approval(CLERK, open.approvalId)).state).toBe('waits_for_approval')
      expect(await door.approval(CLERK, yes.approvalId)).toMatchObject({ state: 'done', output: { refundId: `rf-${yes.invoiceId}` } })
      expect(w.finance.writes.length).toBe(1)
    }))
})

describe('what "refused" says about an earlier call', () => {
  test('with a case id the same call again gets the first result, also while a stop holds; without one it is refused like a new call, and nothing leaves twice', async () => {
    const [named, bare] = [fresh(), fresh()]
    const inCase = { tool: 'book-refund', input: refund(named.invoiceId, '120.00'), caseId: named.caseId }
    const alone = { tool: 'book-refund', input: refund(bare.invoiceId, '120.00'), caseId: null }
    const first = await door.call(CLERK, inCase)
    expect(first).toMatchObject({ state: 'done' })
    expect(await door.call(CLERK, alone)).toMatchObject({ state: 'done' })
    w.stop = () => STOP
    expect(await door.call(CLERK, inCase)).toEqual(first)
    // the guide says so: "refused" is about this call, and this call did nothing
    expect(await door.call(CLERK, alone)).toMatchObject({ state: 'refused', code: 'stopped' })
    w.stop = () => null
    expect(await door.call(CLERK, alone)).toMatchObject({ state: 'done', output: { refundId: `rf-${bare.invoiceId}` } })
    expect(w.finance.writes.length).toBe(2)
  })
})

describe('what ends a run from outside', () => {
  test('a stop holds at the next call, also for the state of an approval that was given before', async () => {
    const { invoiceId, caseId } = fresh()
    const approvalId = idOf(await door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '700.00'), caseId }))
    await approve(approvalId)
    w.stop = () => STOP
    expect(await door.call(CLERK, { tool: 'get-invoice', input: { invoiceId }, caseId })).toMatchObject({ state: 'refused', code: 'stopped' })
    expect(await door.approval(CLERK, approvalId)).toMatchObject({ state: 'refused', code: 'stopped' })
    expect(w.finance.writes).toEqual([])
    expect(w.finance.reads).toEqual([])
    w.stop = () => null
    expect((await door.approval(CLERK, approvalId)).state).toBe('done')
  })

  test('the time of the workflow is over: the run ends as overdue, what waited is taken back, and the next call begins a new run', async () => {
    // the runs of the tests before, which are days old by now
    await stored.endOverdue('finance')
    const [swept, late] = [fresh(), fresh()]
    const first = idOf(await door.call(CLERK, { tool: 'book-refund', input: refund(swept.invoiceId, '700.00'), caseId: swept.caseId }))
    await door.call(CLERK, { tool: 'book-refund', input: refund(late.invoiceId, '10.00'), caseId: late.caseId })
    expect(await stored.endOverdue('finance')).toBe(0)
    const [{ deadline }] = (await w.people.sql`select max(deadline_at) as deadline from runs where door_agent is not null`) as [{ deadline: Date }]
    w.people.clock.at = deadline.getTime()

    // the call that comes after the time does not go into the old run
    expect((await door.call(CLERK, { tool: 'book-refund', input: refund(`${late.invoiceId}-b`, '10.00'), caseId: late.caseId })).state).toBe('done')
    expect((await doorRuns(late.caseId)).map(({ state }) => state)).toEqual(['overdue', 'running'])

    // and the program ends the others every minute
    expect(await stored.endOverdue('finance')).toBeGreaterThanOrEqual(1)
    expect(await stored.endOverdue('finance')).toBe(0)
    const [run] = await doorRuns(swept.caseId)
    expect(run!.state).toBe('overdue')
    expect((await eventsOf(run!.id)).at(-1)).toBe('run.finished')
    expect((await w.people.approvals.get('finance', first))!.state).toBe('withdrawn')
    expect(await stored.endOverdue('sales')).toBe(0)
  })

  test('an operator ended the run of a case: the next call of the agent begins a new run of that case', async () => {
    const { invoiceId, caseId } = fresh()
    await door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '10.00'), caseId })
    const [run] = await doorRuns(caseId)
    expect(await journal.runIsCanceled('finance', run!.id, { code: 'canceled', message: 'An operator ended it.' })).toBe(true)
    expect((await door.call(CLERK, { tool: 'book-refund', input: refund(`${invoiceId}-b`, '10.00'), caseId })).state).toBe('done')
    expect((await doorRuns(caseId)).map(({ state, caseId: id }) => [state, id === run!.caseId])).toEqual([['canceled', true], ['running', true]])
  })

  test('the process stopped after the run was made and before its record began: the next call writes the beginning once', async () => {
    const { invoiceId, caseId } = fresh()
    const { store } = w.people.t
    await store.inArea('finance', (tx) => openDoorRun(tx, { package: 'refunds', agent: 'refund-agent', workflow: 'refund', key: caseId, runId: Bun.randomUUIDv7(), caseId: Bun.randomUUIDv7(), releaseId: RELEASE_ID, accessKey: 'key-clerk', at: w.people.clock.now(), deadlineAt: null }))
    expect((await doorRuns(caseId)).map(({ state }) => state)).toEqual(['queued'])
    await door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '10.00'), caseId })
    await door.call(CLERK, { tool: 'book-refund', input: refund(`${invoiceId}-b`, '10.00'), caseId })
    const [run] = await doorRuns(caseId)
    expect(run!.state).toBe('running')
    expect((await eventsOf(run!.id)).filter((type) => type === 'run.started')).toEqual(['run.started'])
  })
})

describe('another area', () => {
  test('an agent of one area gets nothing of another: no run, no approval, no case', async () => {
    const { invoiceId, caseId } = fresh()
    const approvalId = idOf(await door.call(CLERK, { tool: 'book-refund', input: refund(invoiceId, '700.00'), caseId }))
    await approve(approvalId)
    const other: OutsideAgent = { ...CLERK, areaId: 'sales' }
    expect(await door.approval(other, approvalId)).toEqual({ state: 'refused', code: 'not_valid', message: 'There is no such approval for you.' })
    expect(await door.approval(SECOND, approvalId)).toEqual({ state: 'refused', code: 'not_valid', message: 'There is no such approval for you.' })
    expect((await door.closeCase(other, caseId)).state).toBe('refused')
    expect(w.finance.writes).toEqual([])
    expect((await w.people.sql`select count(*)::int as n from runs where area_id = 'sales' and door_agent is not null`) as Array<{ n: number }>).toEqual([{ n: 0 }])
    // and the approval of a run that the Runtime itself works on, in the same area
    expect((await door.approval(CLERK, 'no-such-approval')).state).toBe('refused')
  })
})
