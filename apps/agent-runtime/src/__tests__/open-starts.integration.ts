/**
 * Starts that a package opens to a role of its own (`open_to`, RTM-7, #1617): people who are no operators start them in their own name, and see
 * their own runs and nobody else's. Over the API of the running program, with the real engine, to the end of the runs.
 */
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import { madeFor, takeRole } from '@nexgile/agent-runtime/store'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { askApproval, askQuestion } from './inbox-things.ts'
import { activate } from './orders.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const OPEN = '- { id: desk, kind: manual, title: At the desk, open_to: [role:employee, role:driver], limit: { at_once: 50 } }'
const CLOSED = `- { id: office, kind: manual }
  - { id: from-shop, kind: api }`
/** `returns` has a start for employees and two for others, `letters` has none for them, and `trips` starts a run of its own for each of its runs. */
const files = (returns = `${OPEN}\n  ${CLOSED}`): Record<string, string> => ({
  ...workflow({ triggers: returns }),
  ...workflow({ id: 'letters', triggers: CLOSED }),
  'workflows/trips.yaml': workflow({ id: 'trips', triggers: '- { id: desk, kind: manual, open_to: [role:employee] }' })['workflows/trips.yaml']!
    .replace('steps:\n', 'steps:\n  - { id: leg, title: Its first leg, kind: workflow, workflow: legs, with: { order: "${input.order}" } }\n'),
  'workflows/legs.yaml': workflow({ id: 'legs', triggers: '' })['workflows/legs.yaml']!.replace(/triggers:\n\s*\n/, 'triggers: []\n'),
})

let t: TestInstallation
let program: Program
/** Employees, who have this role and no other. */
let emma: TestCaller
let emil: TestCaller
let olga: TestCaller
/** An approver who is an employee too. */
let anna: TestCaller

beforeAll(async () => {
  t = await createInstallation(undefined, undefined, { off: ['alerts', 'knowledge'] })
  program = await t.start()
  emma = await addPerson(program, 'Emma', { finance: ['employee'] })
  emil = await addPerson(program, 'Emil', { finance: ['employee'] })
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  anna = await addPerson(program, 'Anna', { finance: ['approver', 'employee'] })
  await activate(program, files())
}, 30_000)
afterAll(() => t?.drop())

type Body = Record<string, unknown>
const get = (caller: TestCaller, path: string) => call(program, caller, 'GET', `${AREA}${path}`)
const start = (caller: TestCaller, order: string, { workflow: name = 'returns', key, ...more }: { workflow?: string; key?: string } & Body = {}) =>
  call(program, caller, 'POST', `${AREA}/workflows/${name}/runs`, { input: { order }, ...more }, key === undefined ? {} : { 'idempotency-key': key })
/** The run of a case that is over. */
async function done(caller: TestCaller, order: string, more: Parameters<typeof start>[2] = {}): Promise<string> {
  const { status, body } = await start(caller, order, more)
  if (status !== 201) throw new Error(`${status}: ${JSON.stringify(body)}`)
  await until(`the end of ${order}`, async () => (await get(olga, `/runs/${body.runId}`)).body.state === 'done')
  return body.runId as string
}
/** The run works in the name and with the rights of this person. */
const isFor = async (runId: string, { id }: TestCaller): Promise<boolean> => (await program.runtime.store.inArea('finance', (tx) => madeFor(tx, runId, id))) !== null
const cases = async (caller: TestCaller, query = ''): Promise<string[]> => ((await get(caller, `/runs${query}`)).body.runs as Array<{ caseKey: string }>).map(({ caseKey }) => caseKey).sort()
const ids = (body: { starts: Array<{ name: string; workflow: string; isForYou: boolean }> }) => body.starts.map((one) => `${one.workflow}.${one.name}${one.isForYou ? '' : ' (not for you)'}`)

describe('the starts', () => {
  test('an employee finds those that are open to them, and an operator all of them', async () => {
    expect(ids((await get(emma, '/starts')).body)).toEqual(['returns.desk', 'trips.desk'])
    const all = ['letters.from-shop', 'letters.office', 'returns.desk', 'returns.from-shop', 'returns.office', 'trips.desk']
    const but = (mine: readonly string[]) => all.map((one) => (mine.includes(one) ? one : `${one} (not for you)`))
    expect(ids((await get(olga, '/starts')).body)).toEqual(but(['letters.office', 'returns.desk', 'returns.office', 'trips.desk']))
    expect(ids((await get(anna, '/starts')).body)).toEqual(but(['returns.desk', 'trips.desk']))
    expect(ids((await get(await addPerson(program, 'Abe', { finance: ['auditor'] }), '/starts')).body)).toEqual(but([]))
    expect(ids((await get(await addPerson(program, 'Dan', { finance: ['driver'] }), '/starts')).body)).toEqual(['returns.desk'])
    expect(ids((await get(await addPerson(program, 'Lea', { finance: ['shop-lead'] }), '/starts')).body)).toEqual([])
    // A key belongs to a program: it starts what programs start, and "open_to" is for people
    expect(ids((await get(await addKey(program, 'finance', 'builder'), '/starts')).body)).toEqual(but(['letters.from-shop', 'returns.from-shop']))
    expect(ids((await get(await addKey(program, 'finance', 'approver'), '/starts')).body)).toEqual(but([]))
  })

  test('the list names the roles, and tells an employee nothing about the line of others', async () => {
    const wanted = { id: 'orders.returns.desk', title: 'At the desk', openTo: ['employee', 'driver'], limit: { atOnce: 50, perHour: null } }
    // two runs that nobody has let in yet: one is of Emma
    await t.owner`update triggers set settings = settings || '{"atOnce": 0}' where id = 'orders.returns.desk'`
    const waiting = [await start(emma, 'line 1'), await start(olga, 'line 2', { trigger: 'desk' })].map(({ body }) => body.runId as string)
    await t.owner`update triggers set settings = settings || '{"atOnce": 50}' where id = 'orders.returns.desk'`
    const [forOlga, forEmma] = [await get(olga, '/starts'), await get(emma, '/starts')].map(({ body }) => body.starts.find(({ id }: { id: string }) => id === wanted.id))
    expect(forOlga).toMatchObject({ ...wanted, line: { waiting: 2 } })
    expect(forEmma).toMatchObject({ ...wanted, line: null })
    for (const runId of waiting) await program.runtime.workflows.cancel({ areaId: 'finance', runId, parentRunId: null, reason: 'For the test.' })
  })

  test('the form is there for whom the start is open, and for others it is not there or not for them', async () => {
    const form = async (caller: TestCaller, id: string) => {
      const { status, body } = await get(caller, `/starts/orders.${id}/form`)
      return status === 200 ? body.workflowTitle : [status, body.error.reason, body.error.message]
    }
    for (const [caller, isInYourName] of [[emma, true], [anna, true], [olga, false]] as const) {
      expect(await form(caller, 'returns.desk')).toBe('Take back an order')
      expect((await get(caller, '/starts/orders.returns.desk/form')).body).toMatchObject({ kind: 'manual', title: 'At the desk', isInYourName })
    }
    const gone = await form(emma, 'returns.nothing')
    expect(gone).toEqual([404, 'no_such_workflow', expect.any(String)])
    // in the same words, so nobody finds out what else there is
    for (const id of ['returns.office', 'returns.from-shop', 'letters.office']) expect(await form(emma, id)).toEqual(gone)
    expect(await form(anna, 'returns.office')).toEqual([403, 'not_open', expect.any(String)])
    expect(await form(await addPerson(program, 'Lea', { finance: ['shop-lead'] }), 'returns.desk')).toEqual(gone)
  })
})

describe('a start', () => {
  test.each<[string, Body]>([['without a word about their name', {}], ['also when they say that it is not', { inMyName: false }], ['and when they say that it is', { inMyName: true }]])('works in the name of the employee, %s', async (_, more) => {
    const order = `name ${JSON.stringify(more)}`
    const runId = await done(emma, order, more)
    expect((await get(emma, `/runs/${runId}`)).body).toMatchObject({ caseKey: order, startedBy: { kind: 'person', id: emma.id, name: 'Emma' }, values: 'own' })
    expect(await isFor(runId, emma)).toBe(true)
    const { events } = (await get(emma, `/runs/${runId}/events`)).body
    expect(events[0]).toMatchObject({ values: 'shown', event: { type: 'run.started', input: { order } } })
  })

  test('the same holds for an approver who may use it because they are an employee, and for an operator only on request', async () => {
    expect(await isFor(await done(anna, 'of Anna'), anna)).toBe(true)
    expect(await isFor(await done(olga, 'of Olga', { trigger: 'desk' }), olga)).toBe(false)
    expect(await isFor(await done(olga, 'for Olga', { trigger: 'desk', inMyName: true }), olga)).toBe(true)
  })

  test('what is not open to them is not there for an employee, and not for them for others', async () => {
    const said = async (caller: TestCaller, more: Parameters<typeof start>[2]) => {
      const { status, body } = await start(caller, 'X-1', more)
      return [status, body.error.reason, (body.error.message as string).replace(more!.workflow!, '…')]
    }
    const lea = await addPerson(program, 'Lea', { finance: ['shop-lead'] })
    const gone = await said(emma, { workflow: 'nothing' })
    expect(gone).toEqual([404, 'no_such_workflow', expect.any(String)])
    for (const [caller, more] of [[emma, { workflow: 'letters' }], [emma, { workflow: 'letters', trigger: 'office' }], [emma, { workflow: 'legs' }], [lea, { workflow: 'returns' }], [lea, { workflow: 'returns', trigger: 'desk' }]] as const) {
      expect(await said(caller, more)).toEqual(gone)
    }
    // the workflow is known to her, and this start of it is as one that is not there
    const [office, nothing] = [await said(emma, { workflow: 'returns', trigger: 'office' }), await said(emma, { workflow: 'returns', trigger: 'nothing' })]
    expect(office).toEqual([409, 'not_started_this_way', expect.any(String)])
    expect(String(office[2]).replace('office', 'nothing')).toBe(String(nothing[2]))
    expect((await said(anna, { workflow: 'letters' })).slice(0, 2)).toEqual([403, 'not_open'])
    for (const role of ['approver', 'auditor', 'administrator']) expect((await said(await addPerson(program, role, { finance: [role] }), { workflow: 'returns' })).slice(0, 2)).toEqual([403, 'not_open'])
    for (const role of ['approver', 'auditor', 'administrator'] as const) expect((await start(await addKey(program, 'finance', role), 'X-1')).status).toBe(403)
    // a trial undoes what protects from a second start
    expect((await start(emma, 'X-1', { trial: true })).status).toBe(403)
    expect(await cases(olga, '?search=X-1')).toEqual([])
  })

  test('an employee needs no "trigger" when one start of the workflow is open to them, and an operator does', async () => {
    expect((await start(emma, 'which 1')).status).toBe(201)
    expect((await start(olga, 'which 2')).body.error).toMatchObject({ reason: 'say_which' })
  })
})

describe('the same case again', () => {
  test('gives the run to whom it belongs, and tells nobody else which one it is', async () => {
    const runId = await done(emma, 'S-1')
    expect(await start(emma, 'S-1')).toMatchObject({ status: 200, body: { runId, isNew: false } })
    for (const key of [undefined, 'again', 'again']) {
      const { status, body } = await start(emil, 'S-1', { key })
      expect([status, body.error.reason]).toEqual([409, 'case_taken'])
      expect(JSON.stringify(body)).not.toContain(runId)
      expect(JSON.stringify(body)).not.toContain('Emma')
    }
    // whoever sees all runs gets it as before
    for (const caller of [olga, anna]) expect(await start(caller, 'S-1', { trigger: 'desk' })).toMatchObject({ status: 200, body: { runId, isNew: false } })
  })

  test('that an operator or a program has started is not theirs either, also when they were the operator', async () => {
    const shop = await addKey(program, 'finance', 'builder')
    await done(olga, 'S-2', { trigger: 'office' })
    await done(shop, 'S-3')
    for (const order of ['S-2', 'S-3']) expect((await start(emma, order)).body.error.reason).toBe('case_taken')
    const otto = await addPerson(program, 'Otto', { finance: ['operator', 'employee'] })
    const [forAll, own] = [await done(otto, 'S-4', { trigger: 'desk' }), await done(otto, 'S-5', { trigger: 'desk', inMyName: true })]
    await program.runtime.store.inArea('finance', (tx) => takeRole(tx, { personId: otto.id, role: 'operator' }))
    expect((await start(otto, 'S-4')).body.error.reason).toBe('case_taken')
    expect(await start(otto, 'S-5')).toMatchObject({ status: 200, body: { runId: own } })
    expect([(await get(otto, `/runs/${forAll}`)).status, (await get(otto, `/runs/${own}`)).status]).toEqual([404, 200])
  })

  test('of twenty at the same moment, one has the run and the others hear that it is taken, or get the same when they are the same person', async () => {
    const answers = await Promise.all(Array.from({ length: 20 }, async (_, n) => ({ n, ...(await start(n % 2 ? emma : emil, 'S-6')) })))
    const won = answers.find(({ status }) => status === 201)!
    for (const { n, status, body } of answers) {
      if (n % 2 === won.n % 2) expect([status, body.runId]).toEqual([n === won.n ? 201 : 200, won.body.runId])
      else expect([status, body.error.reason]).toEqual([409, 'case_taken'])
    }
  })
})

describe('the runs', () => {
  let ofEmma: string
  let ofEmil: string
  let trip: string
  beforeAll(async () => {
    ofEmma = await done(emma, 'R-emma')
    ofEmil = await done(emil, 'R-emil')
    trip = await done(emil, 'R-trip', { workflow: 'trips' })
  })

  test('the list and the search give an employee their own, and an operator and an approver all of them', async () => {
    for (const query of ['?search=R-', '?search=r-', '?search=R-&state=done', '?search=R-&package=orders', '?search=R-&endedWithinHours=1']) {
      expect(await cases(emma, query)).toEqual(['R-emma'])
      for (const caller of [olga, anna]) expect(await cases(caller, query)).toEqual(['R-emil', 'R-emma', 'R-trip', 'R-trip'])
    }
    expect((await cases(emil, '?limit=200')).filter((key) => key.startsWith('R-'))).toEqual(['R-emil', 'R-trip', 'R-trip'])
    expect(await cases(emma, `?search=${ofEmil}`)).toEqual([])
    expect(await cases(emma, `?search=${ofEmma}`)).toEqual(['R-emma'])
    expect(await cases(emma, '?search=R-emil')).toEqual([])
    // the list has nothing that says of others that they are there
    const { body } = await get(emma, '/runs?limit=200')
    expect(new Set(body.runs.map(({ startedBy }: { startedBy: { id: string } }) => startedBy.id))).toEqual(new Set([emma.id]))
    expect(JSON.stringify(body)).not.toContain(emil.id)
  })

  test('"own=cases" gives everybody the cases in their own name, also an operator, and no run that another one has started', async () => {
    const tour = await done(anna, 'R-anna', { trigger: 'desk' })
    for (const query of ['?own=cases', '?own=cases&search=R-', '?own=cases&search=R-&state=done']) {
      expect([query, (await cases(emil, query)).filter((key) => key.startsWith('R-')).sort()]).toEqual([query, ['R-emil', 'R-trip']])
      expect([query, (await cases(emma, query)).filter((key) => key.startsWith('R-'))]).toEqual([query, ['R-emma']])
      expect([query, (await cases(anna, query)).filter((key) => key.startsWith('R-'))]).toEqual([query, ['R-anna']])
      // whoever looks after the area has none of their own, and their own list is not the one of the area
      expect([query, (await cases(olga, query)).filter((key) => key.startsWith('R-'))]).toEqual([query, []])
    }
    expect(await cases(anna, `?own=cases&search=${ofEmma}`)).toEqual([])
    expect(await cases(anna, `?own=cases&search=${tour}`)).toEqual(['R-anna'])
    // a key is nobody, so nothing is in its name
    expect((await get(await addKey(program, 'finance', 'operator'), '/runs?own=cases')).body.runs).toEqual([])
    expect((await get(emma, '/runs?own=all')).status).toBe(400)
    expect((await get(emma, '/runs?own=')).status).toBe(400)
  })

  test('page by page, no run of others makes a page short or says that there is more', async () => {
    const ella = await addPerson(program, 'Ella', { finance: ['employee'] })
    for (const n of [1, 2, 3]) {
      await done(ella, `P-${n}`)
      await done(emil, `P-emil-${n}`)
    }
    const pages: string[][] = []
    for (let next: string | null = null, first = true; first || next !== null; first = false) {
      const { body }: { body: { runs: Array<{ caseKey: string }>; next: string | null } } = await get(ella, `/runs?limit=2${next === null ? '' : `&before=${encodeURIComponent(next)}`}`)
      pages.push(body.runs.map(({ caseKey }) => caseKey))
      next = body.next
    }
    expect(pages).toEqual([['P-3', 'P-2'], ['P-1']])
  })

  test.each(['', '/events', '/agents', '/check', '/export', '/decision', '/decision/page'])('GET /runs/:run%s of somebody else answers like one that never was', async (part) => {
    const legs = (await get(olga, `/runs/${trip}`)).body.children[0].id as string
    const said = async (id: string) => {
      const { status, body } = await get(emma, `/runs/${id}${part}`)
      return [status, { ...body.error, requestId: null }]
    }
    const never = await said(crypto.randomUUID())
    expect(never[0]).toBe(part.startsWith('/decision') ? 403 : 404)
    for (const id of [ofEmil, trip, legs]) {
      expect(await said(id)).toEqual(never)
      if (part.startsWith('/decision')) continue
      expect((await get(emil, `/runs/${id}${part}`)).status).toBe(200)
      expect((await get(anna, `/runs/${id}${part}`)).status).toBe(200)
    }
  })

  test('a run that theirs has started is theirs too, with the way back', async () => {
    const { children } = (await get(emil, `/runs/${trip}`)).body
    expect(children).toMatchObject([{ workflow: 'legs', state: 'done' }])
    expect((await get(emil, `/runs/${children[0].id}`)).body).toMatchObject({ workflow: 'legs', parentRunId: trip })
  })

  test('they read what they have started it with, on the page and in the file', async () => {
    const file = (await get(emma, `/runs/${ofEmma}/export`)).body
    expect(file).toMatchObject({ run: { id: ofEmma }, check: { problem: null } })
    expect(JSON.stringify(file)).toContain('"order":"R-emma"')
  })

  test('whoever is asked about a run hears whether they can open it', async () => {
    const [question, approval] = [await askQuestion(program, { run: ofEmma, role: 'employee' }), await askApproval(program, { run: ofEmma, role: 'employee' })]
    for (const path of [`/questions/${question}`, `/approvals/${approval}`]) {
      for (const [caller, mayOpen] of [[emma, true], [emil, false], [anna, true]] as const) expect((await get(caller, path)).body.run).toMatchObject({ id: ofEmma, caseKey: 'R-emma', mayOpen })
    }
  })

  test('of the stops they see those that hold a run of theirs, and no number about the runs of others', async () => {
    // they wait in the line of their start, so that they are open
    await t.owner`update triggers set settings = settings || '{"atOnce": 0}' where id = 'orders.returns.desk'`
    const [mine, other] = [(await start(emma, 'H-emma')).body.runId as string, (await start(emil, 'H-emil')).body.runId as string]
    const stop = async (covers: string, id: string | null): Promise<string> => {
      const { status, body } = await call(program, olga, 'POST', `${AREA}/stops`, { covers, id, form: 'pause', reason: `About ${covers}` })
      expect([covers, status]).toEqual([covers, 201])
      return (body.stop as { stopId: string }).stopId
    }
    const set = [await stop('run', mine), await stop('run', other), await stop('workflow', 'returns'), await stop('workflow', 'letters'), await stop('tool', 'no-such-tool')]
    const seen = async (caller: TestCaller) => (await get(caller, '/stops')).body.stops as Array<{ covers: string; id: string; reason: string }>
    const forEmma = await seen(emma)
    expect(forEmma.map(({ covers, id }) => [covers, id])).toEqual([['run', mine], ['workflow', 'returns']])
    for (const one of forEmma) expect(one).toMatchObject({ reason: `About ${one.covers}`, openRuns: null, waitingRuns: null, actions: null })
    expect((await seen(olga)).length).toBe(5)
    expect((await seen(anna)).find(({ id }) => id === 'returns')).toMatchObject({ openRuns: 2, waitingRuns: 0 })
    for (const stopId of set) expect(await program.runtime.switches.lift('finance', stopId, 'For the test.', { kind: 'person', id: olga.id })).toBe('lifted')
    for (const runId of [mine, other]) await program.runtime.workflows.cancel({ areaId: 'finance', runId, parentRunId: null, reason: 'For the test.' })
    await t.owner`update triggers set settings = settings || '{"atOnce": 50}' where id = 'orders.returns.desk'`
  })

  test('nothing else of the area opens for them', async () => {
    for (const path of ['', '/agents', '/releases', '/costs', '/troubles', '/runs/in-trouble', '/people']) expect([path, (await get(emma, path)).status]).toEqual([path, 403])
    for (const change of [`/runs/${ofEmma}/cancel`, `/runs/${ofEmma}/retry-step`]) expect([403, 404]).toContain((await call(program, emma, 'POST', `${AREA}${change}`, { reason: 'I want to' })).status)
  })
})

describe('who they are', () => {
  const seen = async (caller: TestCaller) => (await call(program, caller, 'GET', '/api/v1/me')).body.areas.map(({ id, sees }: { id: string; sees: object }) => ({ id, ...sees }))

  test('the answer about them says whether there are starts and runs for them', async () => {
    const lea = await addPerson(program, 'Lea', { finance: ['shop-lead'], sales: ['employee'] })
    expect(await seen(lea)).toEqual([{ id: 'finance', starts: false, runs: false }, { id: 'sales', starts: false, runs: false }])
    expect(await seen(await addPerson(program, 'Nele', { finance: ['employee'] }))).toEqual([{ id: 'finance', starts: true, runs: true }])
    expect(await seen(await addPerson(program, 'Abe', { sales: ['auditor'] }))).toEqual([{ id: 'sales', starts: true, runs: true }])
    expect(await seen(await addKey(program, 'finance', 'approver'))).toEqual([{ id: 'finance', starts: true, runs: true }])
  })

  test('whoever loses the role, loses the starts and the runs with it', async () => {
    const elsa = await addPerson(program, 'Elsa', { finance: ['employee', 'shop-lead'] })
    const runId = await done(elsa, 'W-1')
    await program.runtime.store.inArea('finance', (tx) => takeRole(tx, { personId: elsa.id, role: 'employee' }))
    // another role of the area is left: what works in her name stays hers to read
    expect([(await start(elsa, 'W-2')).status, (await get(elsa, `/runs/${runId}`)).status]).toEqual([404, 200])
    await program.runtime.store.inArea('finance', (tx) => takeRole(tx, { personId: elsa.id, role: 'shop-lead' }))
    expect([(await start(elsa, 'W-2')).status, (await get(elsa, `/runs/${runId}`)).status, (await get(elsa, '/runs')).status, (await get(elsa, '/starts')).status]).toEqual([404, 404, 404, 404])
  })

  // the last one: it changes the release
  test('a release that opens the start to nobody ends it at once, and the runs from before stay theirs', async () => {
    const runId = await done(emma, 'Z-1')
    await activate(program, { ...files(`- { id: desk, kind: manual }`), 'workflows/trips.yaml': workflow({ id: 'trips', triggers: '- { id: desk, kind: manual, open_to: [role:driver] }' })['workflows/trips.yaml']! })
    expect((await get(emma, '/starts')).body).toEqual({ starts: [] })
    expect((await start(emma, 'Z-2')).body.error.reason).toBe('no_such_workflow')
    expect((await get(emma, `/runs/${runId}`)).status).toBe(200)
    expect(await seen(emma)).toEqual([{ id: 'finance', starts: false, runs: true }])
    expect((await start(olga, 'Z-2')).status).toBe(201)
  })
})
