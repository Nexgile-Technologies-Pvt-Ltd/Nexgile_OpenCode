/** The list of runs, one run, its events, the check and the export, through HTTP with the real store and the real record. `every-route` asks who may. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Actor, RunEvent } from '@nexgile/agent-runtime/contracts'
import { deletePersonalData, keepRecords, signersOf, verifyRecord } from '@nexgile/agent-runtime/record'
import { addApproval, addAttempt, FolderObjects, getRun, moveStep, putEventWait, startStep } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { addEvents, recordedRun, refundEvents, scopeOf } from './recorded-run.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

let t: TestInstallation
let program: Program
const who = {} as Record<'builder' | 'approver' | 'operator' | 'auditor' | 'administrator' | 'key', TestCaller>
let done: string
beforeAll(async () => {
  t = await createInstallation((text) => text.replace('areas:\n  finance:\n', 'record:\n  copies: { folder: ./lists }\nareas:\n  finance:\n    recordDays: 30\n'))
  // without the part that signs the record by itself, so that a test says when a list is signed
  program = await t.start({ parts: () => [] })
  for (const role of ['builder', 'approver', 'operator', 'auditor', 'administrator'] as const) who[role] = await addPerson(program, role, { finance: [role] })
  who.key = await addKey(program, 'finance', 'auditor')
  done = await recordedRun(program, { caseKey: 'INV-1', events: refundEvents({ kind: 'person', id: who.operator.id }, who.approver.id), startedBy: { kind: 'person', id: who.operator.id } })
}, 30_000)
afterAll(() => t?.drop())

const get = async (path: string, caller = who.auditor, area = 'finance') => call(program, caller, 'GET', `/api/v1/areas/${area}/runs${path}`)
const ids = (answer: { body: { runs: Array<{ id: string }> } }) => answer.body.runs.map(({ id }) => id)

describe('the list', () => {
  test('says of each run its case, its state, who started it and whom it waits for', async () => {
    const at = new Date()
    const waits = await recordedRun(program, { caseKey: 'INV-2', isOver: false, startedBy: { kind: 'api', id: who.key.id }, events: refundEvents({ kind: 'api', id: who.key.id }, 'x').slice(0, 7) })
    const until = new Date(at.getTime() + 86_400_000)
    await program.runtime.store.inArea('finance', (tx) =>
      addApproval(tx, { id: 'approval of 2', runId: waits, requestKey: 'book/1', digest: 'x', rule: 'r', title: 'Pay back 300 EUR to Ada Example', effect: 'final', amount: null, request: { inline: {} }, role: 'finance-lead', standIn: 'finance-head', peopleNeeded: 1, notBy: [], ownAllowed: null, wantedBy: [], retries: 0, askedAt: at, remindAt: until, deadlineAt: until, remindStandInAt: null, endsAt: until, lastStep: null, standInAskedAt: null }),
    )
    const { status, body } = await get('?search=INV-')
    expect(status).toBe(200)
    expect(body.next).toBeNull()
    expect(body.runs).toEqual([
      {
        id: waits, caseKey: 'INV-2', subject: null, package: 'refunds', workflow: 'refund', workflowTitle: null, state: 'running', startedBy: { kind: 'api', id: who.key.id, name: 'auditor of finance' }, isTest: false, createdAt: expect.any(String), endedAt: null, deadlineAt: null, costUsd: '0',
        waitsFor: [{ about: 'approval', id: 'approval of 2', role: 'finance-lead', people: [], name: null, key: null, since: at.toISOString(), until: until.toISOString(), pages: null }],
        // no run of an agent of another kit (ADK-7); door.integration.ts has those
        door: null,
      },
      { id: done, caseKey: 'INV-1', subject: null, package: 'refunds', workflow: 'refund', workflowTitle: null, state: 'done', startedBy: { kind: 'person', id: who.operator.id, name: 'operator' }, isTest: false, createdAt: expect.any(String), endedAt: expect.any(String), deadlineAt: null, costUsd: '0', waitsFor: [], door: null },
    ])
    // neither what came in nor the title of the approval is in the list
    expect(JSON.stringify(body)).not.toContain('Ada')
  })

  test('says for what a run waits when it is no person, and the key of an event only to who may see the values', async () => {
    const waits = await recordedRun(program, { caseKey: 'EVENT-1', isOver: false, events: [] })
    const [since, until] = [new Date(), new Date(Date.now() + 86_400_000)]
    await program.runtime.store.inArea('finance', async (tx) => {
      await putEventWait(tx, { runId: waits, step: 'money/1', event: 'invoice-paid', key: 'Ada-1', takes: null, until, at: since })
      await startStep(tx, { runId: waits, key: 'rest', step: 'rest', kind: 'wait', at: since })
      await moveStep(tx, { runId: waits, key: 'rest', to: 'waiting', until })
    })
    const [event, time] = [{ about: 'event', id: 'money/1', name: 'invoice-paid' }, { about: 'time', id: 'rest', name: null, key: null }].map((one) => ({ role: null, people: [], since: since.toISOString(), until: until.toISOString(), pages: null, ...one }))
    for (const [caller, key] of [[who.auditor, 'Ada-1'], [who.operator, 'Ada-1'], [who.approver, null], [who.builder, null]] as const) {
      const { body: list } = await get('?search=EVENT-1', caller)
      const { body: one } = await get(`/${waits}`, caller)
      const seen = one.values === 'shown'
      expect([list.runs[0].waitsFor, seen]).toEqual([[{ ...event, key: seen ? 'Ada-1' : null }, time], key !== null])
      expect(one.waitsFor).toEqual(list.runs[0].waitsFor)
    }
    const file = await get(`/${waits}/export`, who.builder)
    expect(JSON.stringify(file.body)).toContain('invoice-paid')
    expect(JSON.stringify(file.body)).not.toContain('Ada-1')
  })

  test('finds a run by its case in any letters and by a receipt', async () => {
    await program.runtime.store.inArea('finance', (tx) => addAttempt(tx, { id: 'attempt', runId: done, caseId: 'c', releaseDigest: 'x', requestKey: 'book/1', action: 'book-refund', key: 'k', keyFields: [], input: { inline: {} }, inputDigest: 'x', keyIsSent: true, at: new Date() }))
    await t.owner`update action_attempts set receipt = 'R-1' where id = 'attempt'`
    for (const text of ['inv-1', '%20INV-1%20', 'R-1', done]) expect([text, ids(await get(`?search=${text}`))]).toEqual([text, [done]])
    expect(ids(await get('?search=INV-1&state=failed,canceled'))).toEqual([])
    expect(ids(await get('?search=INV-1&state=failed,done&package=refunds&workflow=refund'))).toEqual([done])
  })

  test('goes on page by page, also when several runs began in the same millisecond', async () => {
    const at = new Date('2026-12-01T08:00:00.000Z')
    const many = await Promise.all([1, 2, 3, 4, 5].map((n) => recordedRun(program, { caseKey: `PAGE-${n}`, events: [], at })))
    for (const search of ['?search=PAGE&', '?state=done&workflow=refund&']) {
      const seen: string[] = []
      let next: string | null = null
      do {
        const { body } = await get(`${search}limit=2${next ? `&before=${encodeURIComponent(next)}` : ''}`)
        seen.push(...body.runs.map(({ id }: { id: string }) => id))
        next = body.next
      } while (next)
      expect(seen.filter((id) => many.includes(id)).sort()).toEqual([...many].sort())
      expect(new Set(seen).size).toBe(seen.length)
      // a list that ends with its page says so, and does not lead to an empty one
      expect((await get(`${search}limit=${seen.length}`)).body).toMatchObject({ next: null, runs: { length: seen.length } })
      expect((await get(`${search}limit=${seen.length - 1}`)).body.next).toBeString()
    }
  })

  test('a wrong question is an error with the name of the field', async () => {
    for (const [query, field] of [['state=over', 'state'], ['limit=0', 'limit'], ['limit=1000', 'limit'], ['before=yesterday', 'before'], ['before=2026-12-01T08:00:00.000Z~', 'before'], ['search=', 'search'], ['search=%20', 'search'], ['search=a%00', 'search'], ['package=%00', 'package'], ['before=2026-12-01T08:00:00.000Z~%00', 'before']]) {
      const { status, body } = await get(`?${query}`)
      expect({ query, status, field: body.error.fields[0].field.split('.')[0] }).toEqual({ query, status: 400, field })
    }
    for (const part of ['', '/agents', '/events', '/check', '/export']) expect((await get(`/%00${part}`)).status).toBe(400)
    expect(ids(await get("?search=' or 1=1 --"))).toEqual([])
    expect(ids(await get('?search=%25'))).toEqual([])
  })
})

describe('one run', () => {
  test('has its release, its events and its own runs', async () => {
    const child = await recordedRun(program, { parentRunId: done, events: [], caseKey: 'child' })
    const { body } = await get(`/${done}`)
    expect(body).toMatchObject({
      id: done, caseKey: 'INV-1', state: 'done', release: { version: '1.4.0', digest: expect.stringMatching(/^[0-9a-f]{64}$/), state: 'installed' }, parentRunId: null, error: null, events: 11, lastEventAt: expect.any(String), values: 'shown', recordDeleted: false,
      children: [{ id: child, package: 'refunds', workflow: 'refund', subject: null, state: 'done' }], names: { workflows: {}, steps: {} },
    })
    expect((await get(`/${child}`)).body).toMatchObject({ parentRunId: done, events: 0, lastEventAt: null })
  })

  test('that another one has started is called by what it is about, and found by it and by the case, until the personal data is deleted', async () => {
    const round = await recordedRun(program, { caseKey: 'morning round', events: [] })
    const one = await recordedRun(program, { parentRunId: round, subject: 'Bill-31', startedBy: { kind: 'workflow', id: 'refund' }, events: [] })
    const two = await recordedRun(program, { parentRunId: round, subject: 'Bill-32', startedBy: { kind: 'workflow', id: 'refund' }, events: [] })
    expect((await get(`/${round}`)).body).toMatchObject({ caseKey: 'morning round', subject: null, children: [{ id: one, subject: 'Bill-31' }, { id: two, subject: 'Bill-32' }] })
    expect((await get(`/${two}`)).body).toMatchObject({ caseKey: 'morning round', subject: 'Bill-32', parentRunId: round, children: [] })
    // as the key of a case, for each role that sees the list
    for (const caller of [who.auditor, who.builder]) expect(ids(await get('?search=bill-3', caller))).toEqual([two, one])
    expect((await get('?search=BILL-31')).body.runs).toMatchObject([{ id: one, caseKey: 'morning round', subject: 'Bill-31' }])
    expect(ids(await get('?search=morning'))).toEqual([two, one, round])
    const { store, clock, settings } = program.runtime
    const { caseId } = (await store.inArea('finance', (tx) => getRun(tx, one)))!
    await deletePersonalData({ store, clock, keys: settings.encryptionKeys }, 'finance', caseId, { actor: { kind: 'system' }, reason: 'asked for' })
    expect((await get(`/${two}`)).body).toMatchObject({ subject: null, parentRunId: round })
    expect(ids(await get('?search=bill-3'))).toEqual([])
    expect(JSON.stringify((await get('')).body)).not.toContain('Bill-3')
  })

  test('says who asked whom in it and in the runs inside, and what each agent did cost', async () => {
    const by = (id: string, calledBy?: string): Actor => ({ kind: 'agent', id, ...(calledBy && { calledBy }) })
    const model = (step: string, actor: Actor, costUsd: string): [Actor, RunEvent] => [actor, { type: 'model.called', v: 1, step, role: 'main', model: null, usage: null, costUsd, failure: null }]
    const begins = (step: string): RunEvent => ({ type: 'step.started', v: 1, step, kind: 'agent' })
    const outer = await recordedRun(program, {
      caseKey: 'ASKED', isOver: false,
      events: [begins('assess'), model('assess', by('assessor'), '0.1'), [by('assessor'), { type: 'helper.asked', v: 1, step: 'assess/credit/1', helper: 'credit', input: { name: 'Ada Example' }, handsOver: [] }], model('assess/credit/1', by('credit', 'assessor'), '0.2')],
    })
    await recordedRun(program, { parentRunId: outer, events: [begins('write'), model('write', by('writer'), '0.4')] })
    const { status, body } = await get(`/${outer}/agents`, who.builder)
    expect(status).toBe(200)
    expect(body.asked.map(({ id, askedBy, agent, open, canceled, costUsd, totalUsd }: Record<string, unknown>) => [id, askedBy, agent, open, canceled, costUsd, totalUsd])).toEqual([
      ['refund', null, null, 1, 0, '0', '0.7'],
      ['refund:assess', 'refund', 'assessor', 1, 0, '0.1', '0.3'],
      ['refund:assess/credit', 'refund:assess', 'credit', 1, 0, '0.2', '0.2'],
      ['refund>refund', 'refund', null, 0, 0, '0', '0.4'],
      ['refund>refund:write', 'refund>refund', 'writer', 0, 1, '0.4', '0.4'],
    ])
    expect(JSON.stringify(body)).not.toContain('Ada')
  })

  test('that is not there, or in another area, is not found by any of the routes', async () => {
    const theirs = await recordedRun(program, { area: 'sales' })
    for (const id of ['nothing', theirs]) for (const part of ['', '/agents', '/events', '/check', '/export']) expect([id, part, (await get(`/${id}${part}`)).status]).toEqual([id, part, 404])
  })

  test('its error comes without the words, which can quote what came in', async () => {
    const failed = await recordedRun(program, { isOver: false, events: [] })
    await t.owner`update runs set state = 'failed', ended_at = now(), error = ${{ code: 'step_failed', message: 'No account of Ada Example', step: 'book' }} where id = ${failed}`
    const { body } = await get(`/${failed}`)
    expect(body.error).toEqual({ code: 'step_failed', step: 'book' })
    expect(JSON.stringify(body)).not.toContain('Ada')
  })
})

describe('the values of the case', () => {
  const all = (caller: TestCaller) => get(`/${done}/events`, caller)

  test('go to operators and auditors, also with an access key, and to nobody else', async () => {
    for (const [role, caller] of Object.entries(who)) {
      const sees = ['operator', 'auditor', 'key'].includes(role)
      const [run, events, exported] = await Promise.all([get(`/${done}`, caller), all(caller), get(`/${done}/export`, caller)])
      expect([role, run.body.values]).toEqual([role, sees ? 'shown' : 'hidden'])
      for (const { body } of [events, exported]) expect([role, JSON.stringify(body).includes('Ada Example')]).toEqual([role, sees])
      expect([role, events.body.events.length]).toEqual([role, 11])
      const states = new Set(events.body.events.map(({ values }: { values: string }) => values))
      expect([role, [...states].sort()]).toEqual([role, sees ? ['shown'] : ['hidden', 'shown']])
    }
  })

  test('without them, the same events tell the same story', async () => {
    const [with_, without] = await Promise.all([all(who.operator), all(who.builder)])
    const asked = without.body.events[5]
    expect(asked).toEqual({ ...with_.body.events[5], values: 'hidden', event: { ...with_.body.events[5].event, input: {} } })
    expect(without.body.events[7].event).toEqual({ ...with_.body.events[7].event, reason: null, decisions: [], saw: '' })
    // who, when and by which rule stays
    expect(without.body.people).toEqual({ [who.operator.id]: 'operator', [who.approver.id]: 'approver' })
    expect(without.body.events.map(({ event }: { event: { type: string } }) => event.type)).toEqual(with_.body.events.map(({ event }: { event: { type: string } }) => event.type))
  })

  test('a person with a role in two areas has the right of each area only there', async () => {
    const both = await addPerson(program, 'both', { finance: ['builder'], sales: ['auditor'] })
    const theirs = await recordedRun(program, { area: 'sales' })
    expect((await get(`/${done}`, both)).body.values).toBe('hidden')
    expect((await get(`/${theirs}`, both, 'sales')).body.values).toBe('shown')
    expect((await get(`/${done}/events`, both)).body.events[0].event.input).toBeNull()
  })

  test('that were deleted are said to be deleted, to everybody', async () => {
    const gone = await recordedRun(program, { caseKey: 'gone' })
    const { store, clock, settings } = program.runtime
    const { caseId } = await scopeOf(program, gone)
    expect(await deletePersonalData({ store, clock, keys: settings.encryptionKeys }, 'finance', caseId, { actor: { kind: 'system' }, reason: 'asked for' })).toEqual([gone])
    for (const caller of [who.auditor, who.builder]) {
      expect((await get(`/${gone}`, caller)).body.values).toBe('deleted')
      const { body } = await get(`/${gone}/events`, caller)
      expect(body.events.map(({ values }: { values: string }) => values)).toEqual(['deleted', 'shown', 'deleted', 'deleted', 'shown', 'deleted', 'deleted', 'deleted', 'deleted', 'deleted', 'deleted'])
      expect(JSON.stringify(body)).not.toContain('Ada')
      expect((await get(`/${gone}/check`, caller)).body.problem).toBeNull()
    }
  })
})

describe('following a run', () => {
  test('each question gives what is new, and the state says when nothing comes any more', async () => {
    const events = refundEvents({ kind: 'person', id: 'p' }, 'q')
    const runId = await recordedRun(program, { isOver: false, events: events.slice(0, 3) })
    const scope = await scopeOf(program, runId)
    const after = async (number: number) => (await get(`/${runId}/events?after=${number}`)).body
    expect((await after(0)).events).toHaveLength(3)
    expect(await after(3)).toEqual({ events: [], people: {}, keys: {}, state: 'running', more: false })
    await addEvents(program, scope, events.slice(3, 5))
    expect((await after(3)).events.map(({ number }: { number: number }) => number)).toEqual([4, 5])
    await t.owner`update runs set state = 'done', ended_at = now() where id = ${runId}`
    expect(await after(5)).toMatchObject({ events: [], state: 'done' })
  })

  test('a long run comes in pages', async () => {
    const events = Array.from({ length: 12 }, (_, i) => ({ type: 'step.started', v: 1, step: `step-${i}`, kind: 'agent' }) as const)
    const runId = await recordedRun(program, { events })
    const first = (await get(`/${runId}/events?limit=5`)).body
    expect([first.events.length, first.more]).toEqual([5, true])
    const last = (await get(`/${runId}/events?limit=5&after=10`)).body
    expect([last.events.map(({ number }: { number: number }) => number), last.more]).toEqual([[11, 12], false])
  })

  /** An event with an answer of so many bytes. */
  const read = (index: number, bytes: number): RunEvent => ({ type: 'action.done', v: 1, requestKey: `read-${index}/1`, receipt: `large-${index}`, output: { rows: 'x'.repeat(bytes) }, allowedBy: [], saw: null })

  test('the values of a very large event stay out of the page, which says how large they are; alone, and in the export, they are there', async () => {
    const runId = await recordedRun(program, { events: [read(1, 1_000), read(2, 8_000_000), read(3, 1_000)] })
    for (const caller of [who.operator, who.auditor, who.key]) {
      const { body } = await get(`/${runId}/events`, caller)
      expect(body.events.map(({ values }: { values: string }) => values)).toEqual(['shown', 'too_large', 'shown'])
      expect(body.events[1]).toMatchObject({ number: 2, event: { type: 'action.done', receipt: 'large-2' } })
      expect(Math.round(body.events[1].bytes / 100_000)).toBe(80)
      expect(body.events[0].bytes).toBeUndefined()
      expect(body.more).toBe(false)
      expect(JSON.stringify(body).length).toBeLessThan(5_000)
      const { body: alone } = await get(`/${runId}/events?after=1&limit=1`, caller)
      expect(alone).toMatchObject({ more: true, events: [{ number: 2, values: 'shown' }] })
      expect(alone.events[0].event.output.rows).toHaveLength(8_000_000)
    }
    // whoever has no right to the values learns nothing about them, and gets them alone as little
    for (const path of ['', '?after=1&limit=1']) {
      const { body } = await get(`/${runId}/events${path}`, who.builder)
      const large = body.events.find(({ number }: { number: number }) => number === 2)
      expect(large).toMatchObject({ values: 'hidden', event: { output: null } })
      expect(large.bytes).toBeUndefined()
    }
    const { body: file } = await get(`/${runId}/export`)
    expect(file.record.find(({ number }: { number?: number }) => number === 2).event.output.rows).toHaveLength(8_000_000)
  }, 30_000)

  test('a page ends when it is full, and whoever goes on behind it gets everything', async () => {
    const runId = await recordedRun(program, { events: Array.from({ length: 40 }, (_, index) => read(index, 240_000)) })
    const seen: number[] = []
    for (let after = 0, more = true; more; after = seen.at(-1)!) {
      const response = await get(`/${runId}/events?after=${after}`)
      expect(JSON.stringify(response.body).length).toBeLessThan(5_500_000)
      expect(response.body.events.every(({ values, event }: { values: string; event: { output: { rows: string } } }) => values === 'shown' && event.output.rows.length === 240_000)).toBe(true)
      seen.push(...response.body.events.map(({ number }: { number: number }) => number))
      ;({ more } = response.body)
    }
    expect(seen).toEqual(Array.from({ length: 40 }, (_, index) => index + 1))
  }, 30_000)
})

describe('the check and the export', () => {
  test('say that all is well, and the file holds the whole record', async () => {
    const { body: check } = await get(`/${done}/check`)
    expect(check).toEqual({ events: 11, notListed: 11, isDeleted: false, problem: null, checkedAt: expect.stringMatching(/Z$/) })
    const { body, headers } = await get(`/${done}/export`)
    expect(headers.get('content-disposition')).toBe(`attachment; filename="run-${done}.json"`)
    expect(headers.get('content-type')).toBe('application/json')
    expect(body).toMatchObject({ format: 'nexgile.run-record/v1', run: { id: done, caseKey: 'INV-1' }, check: { events: 11, problem: null } })
    expect(body.record.map(({ kind }: { kind: string }) => kind)).toEqual(['run', ...Array.from({ length: 11 }, () => 'run-event')])
    expect(body.record.at(-1)).toMatchObject({ number: 11, digest: expect.stringMatching(/^[0-9a-f]{64}$/), event: { type: 'run.finished' } })
    // somebody without the right gets the same lines, and each says what is left out
    const { body: without } = await get(`/${done}/export`, who.builder)
    expect(without.record.map(({ digest }: { digest: string }) => digest)).toEqual(body.record.map(({ digest }: { digest: string }) => digest))
    expect(without.record.filter(({ personalData }: { personalData?: string }) => personalData === 'left out')).toHaveLength(9)
  })

  test('an event that somebody changed in the database is found, in the check and in the export', async () => {
    const runId = await recordedRun(program, { caseKey: 'changed' })
    await t.owner`alter table run_events disable trigger all`
    await t.owner`update run_events set details = jsonb_set(details, '{row}', '"small"') where run_id = ${runId} and number = 3`
    await t.owner`alter table run_events enable trigger all`
    const { problem } = await verifyRecord({ store: program.runtime.store }, { areaId: 'finance', runId })
    expect(problem).toMatchObject({ number: 3 })
    expect((await get(`/${runId}/check`)).body.problem).toEqual({ code: problem!.code, number: 3, message: problem!.message })
    const { status, body } = await get(`/${runId}/export`)
    expect([status, body.check.problem.number]).toEqual([200, 3])
  })
})

describe('a record that was signed', () => {
  const sign = () => {
    const { store, clock, settings } = program.runtime
    // no engine has these runs
    return keepRecords({ store, clock, keys: settings.encryptionKeys, engine: { forget: async () => true }, signer: signersOf(settings.encryptionKeys)[0], copies: new FolderObjects(join(t.folder, 'lists')) }, 'finance')
  }

  test('is checked against its list and the copy of the list, which nobody can change unseen', async () => {
    const runId = await recordedRun(program, { caseKey: 'signed' })
    expect((await sign()).problems.map((problem) => problem.runId)).not.toContain(runId)
    expect((await get(`/${runId}/check`)).body).toMatchObject({ events: 11, notListed: 0, problem: null })
    const folder = join(t.folder, 'lists/finance/record-lists')
    const file = join(folder, (await readdir(folder)).sort().at(-1)!)
    const copy = await readFile(file)
    await writeFile(file, `${copy.toString()} `)
    expect((await get(`/${runId}/check`)).body.problem).toMatchObject({ code: 'copy_differs', number: null })
    await writeFile(file, copy)
    expect((await get(`/${runId}/check`)).body.problem).toBeNull()
    await t.owner`alter table record_lists disable trigger all`
    await t.owner`update record_lists set signature = decode(repeat('00', 64), 'hex') where area_id = 'finance'`
    expect((await get(`/${runId}/check`)).body.problem).toMatchObject({ code: 'list_not_signed', number: null })
  })

  test('is deleted after its time, and the run says so', async () => {
    const old = await recordedRun(program, { caseKey: 'old', at: new Date(Date.now() - 40 * 86_400_000) })
    expect((await get(`/${old}`)).body).toMatchObject({ recordDeleted: false, events: 11 })
    // the database stored it a moment ago, and the settings say 30 days since the program began
    expect((await sign()).deletedRuns).toBe(0)
    await t.owner`update run_events set stored_at = now() - interval '40 days' where run_id = ${old}`
    expect((await sign()).deletedRuns).toBe(0)
    await t.owner`update area_events set stored_at = stored_at - interval '8 days' where type = 'records.days_set'`
    expect((await sign()).deletedRuns).toBe(1)
    expect((await get(`/${old}`)).body).toMatchObject({ caseKey: expect.stringMatching(/^deleted /), values: 'deleted', recordDeleted: true, lastEventAt: null })
    expect((await get(`/${old}/events`)).body).toMatchObject({ events: [], state: 'done', more: false })
    expect((await get(`/${old}/check`)).body).toMatchObject({ events: 0, isDeleted: true })
    const { status, body } = await get(`/${old}/export`)
    expect([status, body.record.map(({ kind }: { kind: string }) => kind)]).toEqual([200, ['run']])
  })
})

test('nothing of the case is in the log of the program', () => {
  expect(t.lines.length).toBeGreaterThan(20)
  expect(JSON.stringify(t.lines)).not.toContain('Ada Example')
  expect(JSON.stringify(t.lines)).not.toContain('INV-1')
})
