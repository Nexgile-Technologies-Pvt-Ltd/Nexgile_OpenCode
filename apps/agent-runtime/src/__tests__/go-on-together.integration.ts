/** After an outage, an operator lets the runs that failed go on together (#1706): through HTTP, with real workflows and a finance system that was away. */
import { deletePersonalData } from '@nexgile/agent-runtime/record'
import { getRun } from '@nexgile/agent-runtime/store'
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { activeBookings, forBookings, type OutsideOfBookings, startOutsideOfBookings } from './agent-things.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(120_000)

let t: TestInstallation
let outside: OutsideOfBookings
let program: Program
let otto: TestCaller
let lea: TestCaller
let sara: TestCaller
beforeAll(async () => {
  outside = startOutsideOfBookings()
  t = await createInstallation(forBookings(outside.origin), undefined, { off: ['connections'] })
  program = await t.start({ env: t.env, fetch: (url, init) => fetch(url, init) })
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  lea = await addPerson(program, 'Lea', { finance: ['finance-lead'] })
  sara = await addPerson(program, 'Sara', { sales: ['operator'] })
  await activeBookings(program, { pays: true, looksOnce: true, looksTwice: true, late: '1s' })
  const lastDay = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const id of ['pay', 'list', 'peek', 'pair', 'twice']) await program.runtime.identities.put('finance', { kind: 'workflow', package: 'bookings', id, sponsor: otto.id, until: lastDay, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'mia' })
})
afterAll(async () => {
  await t?.drop()
  await outside?.stop()
})

const at = (path: string, area = 'finance') => `/api/v1/areas/${area}/${path}`
const get = async (runId: string) => (await call(program, otto, 'GET', at(`runs/${runId}`))).body
const failed = async (query = '') => (await call(program, otto, 'GET', at(`runs/failed${query}`))).body
/** The groups with the runs of this test alone. */
const groupOf = async (runs: readonly string[], query = '') => (await failed(query)).groups.find((group: { runs: Array<{ id: string }> }) => group.runs.some(({ id }) => runs.includes(id))) ?? null
const press = async (runs: readonly string[], who = otto, reason = 'The finance system answers again') => call(program, who, 'POST', at('runs/retry-steps', who === sara ? 'sales' : 'finance'), { runs, reason })
const outcomes = async (runs: readonly string[], who = otto) => (await press(runs, who)).body.results.map(({ outcome }: { outcome: string }) => outcome)
const retried = async (runId: string) => (await call(program, otto, 'GET', at(`runs/${runId}/events`))).body.events.filter(({ event }: any) => event.type === 'step.retried')

async function begin(workflow: string, input: object): Promise<string> {
  const { status, body } = await call(program, otto, 'POST', at(`workflows/${workflow}/runs`), { input })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}
const areAll = (runs: readonly string[], state: string) =>
  until(`all are ${state}`, async () => {
    const [{ n }] = (await t.owner`select count(*)::int as n from runs where state = ${state} and id = any(string_to_array(${runs.join(',')}, ','))`) as [{ n: number }]
    return n === runs.length && [...(await program.runtime.engine.standOf(runs)).values()].every((stand) => stand.state !== 'open')
  }, 90_000)
/** Runs that fail, because the finance system says nothing about their invoices. */
async function failing(names: readonly string[], workflow = 'peek', input: object = {}): Promise<string[]> {
  for (const name of names) outside.refuses.set(name, 503)
  const runs: string[] = []
  for (const invoiceId of names) runs.push(await begin(workflow, { invoiceId, ...input }))
  await areAll(runs, 'failed')
  return runs
}
const names = (start: string, count: number): string[] => Array.from({ length: count }, (_, index) => `${start}-${index + 1}`)

test('230 payments failed because the finance system did not know us any more: two presses, each is paid once, and each record says who and why', async () => {
  const { arrived } = outside
  outside.says = 401
  const runs: string[] = []
  for (const invoiceId of names('AWAY', 230)) runs.push(await begin('pay', { invoiceId, amount: '1.00' }))
  await areAll(runs, 'failed')
  expect(outside.arrived).toBe(arrived)
  const { groups, more } = await failed()
  expect([groups.length, more]).toEqual([1, false])
  const [group] = groups
  expect(group).toMatchObject({ package: 'bookings', workflow: 'pay', workflowTitle: 'Pay once', step: { id: 'pay', title: 'Pay it', isAgent: false }, isOneByOne: false, count: 230 })
  // the oldest first, and as many as one press takes
  const ended = (await t.owner`select id, ended_at from runs where workflow = 'pay' order by ended_at, id`) as Array<{ id: string; ended_at: Date }>
  expect(group.runs.map(({ id }: { id: string }) => id)).toEqual(ended.slice(0, 200).map(({ id }) => id))
  expect([group.firstAt, group.lastAt]).toEqual([ended[0]!.ended_at.toISOString(), ended.at(-1)!.ended_at.toISOString()])
  expect(group.runs[0]).toEqual({ id: ended[0]!.id, caseKey: expect.stringMatching(/^AWAY-/), subject: null, isTest: false, endedAt: ended[0]!.ended_at.toISOString(), after: null, isUnknown: false })

  outside.says = null
  const since = performance.now()
  const first = await press(group.runs.map(({ id }: { id: string }) => id))
  console.log(`one press for 200 runs: ${Math.round(performance.now() - since)} ms`)
  expect(first.status).toBe(200)
  expect(first.body.results.map(({ id }: { id: string }) => id)).toEqual(group.runs.map(({ id }: { id: string }) => id))
  expect(new Set(first.body.results.map(({ outcome }: { outcome: string }) => outcome))).toEqual(new Set(['goes_on']))
  // those that wait for a worker are not in the list any more, whatever their rows say
  const rest = await groupOf(runs)
  expect(rest.count).toBe(30)
  expect(new Set(await outcomes(rest.runs.map(({ id }: { id: string }) => id)))).toEqual(new Set(['goes_on']))
  await areAll(runs, 'done')
  expect(outside.arrived).toBe(arrived + 230)
  expect(outside.booked.size).toBe(230)
  expect(await groupOf(runs)).toBeNull()

  for (const runId of [runs[0]!, runs[115]!, runs.at(-1)!]) {
    expect(await retried(runId)).toMatchObject([{ actor: { kind: 'person', id: otto.id }, event: { step: 'pay', person: otto.id, reason: 'The finance system answers again' } }])
    expect((await call(program, otto, 'GET', at(`runs/${runId}/check`))).body).toMatchObject({ problem: null, isDeleted: false })
  }
  const [{ n }] = (await t.owner`select count(*)::int as n from run_events where type = 'step.retried' and run_id = any(string_to_array(${runs.join(',')}, ','))`) as [{ n: number }]
  expect(n).toBe(230)
  expect(JSON.stringify(t.lines)).not.toContain('answers again')
})

test('each step and each kind of error is a group of its own, an item of a list too, and what cannot go on is only counted', async () => {
  const before = (await failed()).cannot
  const peeks = await failing(names('MIXED', 3))
  const gone = await failing(['GONE-1', 'GONE-2'])
  outside.refuses.set('GONE-3', 404)
  const other = await begin('peek', { invoiceId: 'GONE-3' })
  const items = await failing(['LAST-1', 'LAST-2'], 'pair', { others: [] })
  outside.refuses.set('BAD', 503)
  const inList = [await begin('pair', { invoiceId: 'GOOD', others: ['BAD'] }), await begin('pair', { invoiceId: 'GOOD-2', others: ['GOOD', 'BAD'] })]
  const refused = await begin('refuse', { invoiceId: 'NO-1' })
  // the same system is away at two steps of one workflow
  const twice = [await begin('twice', { invoiceId: 'BAD', other: 'GOOD' }), await begin('twice', { invoiceId: 'GOOD', other: 'BAD' })]
  await areAll([other, ...inList, refused, ...twice], 'failed')

  // one whose time is over, and one whose data was deleted
  const { store, clock, settings } = program.runtime
  await t.owner`update runs set deadline_at = now() - interval '1 second' where id = ${gone[0]!}`
  const { caseId } = (await store.inArea('finance', (tx) => getRun(tx, gone[1]!)))!
  await deletePersonalData({ store, clock, keys: settings.encryptionKeys }, 'finance', caseId, { actor: { kind: 'system' }, reason: 'asked for' })

  const { groups, cannot } = await failed()
  expect(cannot).toBe(before + 3)
  const found = groups.map(({ workflow, step, code, count, runs }: any) => ({ at: `${workflow} ${step.id}`, title: step.title, code, count, waits: runs.filter(({ after }: any) => after !== null).length }))
  // the largest first. The runs inside failed too, and stand with the others of their workflow
  expect(found[0]).toEqual({ at: 'peek read', title: 'Read it once', code: 'system_away', count: 5, waits: 0 })
  expect(found.slice(1).toSorted((a: any, b: any) => (a.at < b.at ? -1 : 1))).toEqual([
    { at: 'pair inside', title: 'Look in a run of its own', code: 'run_failed', count: 2, waits: 2 },
    // the run itself says that items of a list have failed
    { at: 'pair other', title: 'Read another one', code: 'system_away', count: 2, waits: 0 },
    { at: 'peek read', title: 'Read it once', code: 'not_found', count: 1, waits: 0 },
    { at: 'twice first', title: 'Read the first one', code: 'system_away', count: 1, waits: 0 },
    { at: 'twice second', title: 'Read the second one', code: 'system_away', count: 1, waits: 0 },
  ])
  expect(found.map(({ count }: { count: number }) => count)).toEqual([5, 2, 2, 1, 1, 1])

  outside.refuses.clear()
  // the runs around wait for those inside, and say for which one
  const outer = groups.find(({ step }: any) => step.id === 'inside')
  const insides = outer.runs.map(({ after }: any) => after.id)
  expect(outer.runs[0].after).toEqual({ id: insides[0], workflow: 'peek', workflowTitle: 'Look once', state: 'failed' })
  expect((await press(items)).body.results).toEqual(items.map((id) => ({ id, outcome: 'run_inside', after: { id: expect.any(String), workflow: 'peek', state: 'failed' } })))
  expect(await outcomes([...peeks, other, ...inList, ...insides, ...twice, ...gone, refused])).toEqual([...Array(10).fill('goes_on'), 'overdue', 'data_deleted', 'not_failed'])
  await areAll([...peeks, other, ...inList, ...insides, ...twice], 'done')
  expect((await groupOf(items)).runs.map(({ after }: any) => after)).toEqual([null, null])
  expect(await outcomes(items)).toEqual(['goes_on', 'goes_on'])
  await areAll(items, 'done')
  expect(await failed()).toEqual({ groups: [], cannot, more: false })
})

test('two operators press at the same moment: each run goes on once, and both hear what became of each', async () => {
  const runs = await failing(names('BOTH', 25))
  outside.refuses.clear()
  const berta = await addPerson(program, 'Berta', { finance: ['operator'] })
  const [first, second] = await Promise.all([outcomes(runs), outcomes(runs, berta)])
  runs.forEach((_, index) => expect([first[index], second[index]].toSorted()).toEqual(['goes_on', 'not_failed']))
  await areAll(runs, 'done')
  for (const runId of runs) expect(await retried(runId)).toHaveLength(1)
  // and once more, as somebody whose answer got lost
  expect(new Set(await outcomes(runs))).toEqual(new Set(['not_failed']))
  for (const runId of runs) expect(await retried(runId)).toHaveLength(1)
})

test('the system is still away: they fail again, and stand in the list again with the new time', async () => {
  const runs = await failing(names('STILL', 3))
  const { lastAt } = await groupOf(runs)
  expect(await outcomes(runs)).toEqual(['goes_on', 'goes_on', 'goes_on'])
  await until('they stand there again', async () => {
    const group = await groupOf(runs)
    return group !== null && group.count === 3 && group.firstAt > lastAt
  })
  outside.refuses.clear()
  expect(await outcomes(runs)).toEqual(['goes_on', 'goes_on', 'goes_on'])
  await areAll(runs, 'done')
  expect(await retried(runs[0]!)).toHaveLength(2)
})

test.each([['area', null], ['workflow', 'peek']] as const)('while the %s is stopped they wait, and go on after the stop', async (covers, id) => {
  const runs = await failing(names(`STOPPED-${covers}`, 3))
  outside.refuses.clear()
  const by = { kind: 'server', name: 'test' } as const
  const set = await program.runtime.switches.set('finance', { covers, id, form: 'pause', reason: 'For a test' }, by)
  if (set.kind === 'refused') throw new Error(set.message)
  expect(await outcomes(runs)).toEqual(['goes_on', 'goes_on', 'goes_on'])
  await until('they wait', async () => (await Promise.all(runs.map(get))).every(({ state }) => state === 'paused'))
  expect(await groupOf(runs)).toBeNull()
  await program.runtime.switches.lift('finance', set.stop.stopId, 'It is over', by)
  await areAll(runs, 'done')
})

test('after a no of a person a run goes on from its own page only', async () => {
  const { arrived } = outside
  const asks = async (runId: string): Promise<string> => {
    const open = async () => (await t.owner`select id from approvals where run_id = ${runId} and state = 'open'`) as Array<{ id: string }>
    await until('people are asked', async () => (await open()).length === 1)
    return (await open())[0]!.id
  }
  const runs = [await begin('pay', { invoiceId: 'NO-2', amount: '600.00' }), await begin('list', { invoiceId: 'NO-3', amount: '600.00', others: ['NO-4'] })]
  for (const runId of runs) expect((await call(program, lea, 'POST', at(`approvals/${await asks(runId)}/decide`), { answer: 'no', reason: 'It is too much.' })).body.outcome).toBe('taken')
  await areAll(runs, 'failed')
  expect(await groupOf([runs[0]!])).toMatchObject({ step: { id: 'pay' }, code: 'approval_refused', isOneByOne: true, count: 1 })
  // also when it was an item of a list, of which the run itself says something else
  expect((await get(runs[1]!)).error.code).toBe('items_failed')
  expect(await groupOf([runs[1]!])).toMatchObject({ step: { id: 'one' }, code: 'approval_refused', isOneByOne: true, count: 1 })
  expect(await outcomes(runs)).toEqual(['one_by_one', 'one_by_one'])
  expect((await get(runs[0]!)).state).toBe('failed')
  expect((await call(program, otto, 'POST', at(`runs/${runs[0]}/retry-step`), { step: 'pay', reason: 'They have talked about it' })).status).toBe(204)
  await asks(runs[0]!)
  await program.runtime.engine.cancel(runs[0]!, 'end of the test')
  expect(outside.arrived).toBe(arrived)
})

test('nobody knows whether some payments have happened: these wait for a word, and then they go on with the others', async () => {
  const { arrived } = outside
  // it is away: nobody can tell whether it has taken the payment, and nobody can look
  outside.says = 503
  const runs: string[] = []
  for (const invoiceId of names('LOST', 3)) runs.push(await begin('pay', { invoiceId, amount: '1.00' }))
  await areAll(runs, 'failed')
  outside.says = null
  const waits = async () => (await groupOf(runs)).runs.map(({ id, isUnknown }: { id: string; isUnknown: boolean }) => [runs.indexOf(id), isUnknown])
  expect(await groupOf(runs)).toMatchObject({ code: 'action_unknown', isOneByOne: false, count: 3 })
  expect((await waits()).toSorted()).toEqual([[0, true], [1, true], [2, true]])
  expect(await outcomes(runs)).toEqual(['result_unknown', 'result_unknown', 'result_unknown'])

  // somebody looks at the last one, and it is the first one that goes on
  const { results } = (await call(program, otto, 'GET', at('unknown-results'))).body
  const { id } = results.find(({ caseKey }: { caseKey: string }) => caseKey === 'LOST-3')
  expect((await call(program, otto, 'POST', at(`unknown-results/${id}/answer`), { saw: 'not_happened', where: 'the list of refunds', words: 'It is not there.' })).body).toMatchObject({ outcome: 'taken', result: { state: 'failed' } })
  expect((await waits())[0]).toEqual([2, false])
  expect(await outcomes(runs)).toEqual(['result_unknown', 'result_unknown', 'goes_on'])
  await areAll([runs[2]!], 'done')
  expect(outside.arrived).toBe(arrived + 1)
})

test('another area, an unknown run, and what a request has to be', async () => {
  const runs = await failing(names('OTHER', 2))
  expect((await call(program, sara, 'GET', at('runs/failed', 'sales'))).body).toEqual({ groups: [], cannot: 0, more: false })
  expect(await outcomes([...runs, 'nobody'], sara)).toEqual(['no_such_run', 'no_such_run', 'no_such_run'])
  expect((await call(program, sara, 'GET', at('runs/failed'))).status).toBe(404)
  expect(await groupOf(runs)).toMatchObject({ count: 2 })
  for (const body of [{ runs: [], reason: 'x' }, { runs: [runs[0], runs[0]], reason: 'x' }, { runs, reason: ' ' }, { runs }, { runs: names('x', 201), reason: 'x' }, { runs, reason: 'x', person: 'ada' }]) {
    expect((await call(program, otto, 'POST', at('runs/retry-steps'), body)).status).toBe(400)
  }
  for (const hours of ['0', '721', 'x']) expect((await call(program, otto, 'GET', at(`runs/failed?endedWithinHours=${hours}`))).status).toBe(400)
  // an hour ago is not within the last hour
  await t.owner`update runs set ended_at = ended_at - interval '61 minutes' where id = ${runs[0]!}`
  expect(await groupOf(runs, '?endedWithinHours=1')).toMatchObject({ count: 1, runs: [{ id: runs[1] }] })
  expect(await groupOf(runs)).toMatchObject({ count: 2, runs: [{ id: runs[0] }, { id: runs[1] }] })
  outside.refuses.clear()
  expect(await outcomes(runs)).toEqual(['goes_on', 'goes_on'])
  await areAll(runs, 'done')
})

test('the database breaks in the middle: the answer says which ones went on, and the same press once more takes the rest', async () => {
  const runs = await failing(names('BREAKS', 20))
  outside.refuses.clear()
  const { engine } = program.runtime
  const real = engine.retryStep
  let tries = 0
  const breaksAfter = (times: number) => {
    tries = 0
    engine.retryStep = async (input) => {
      if (++tries > times) throw new Error('the connection is gone')
      return real.call(engine, input)
    }
  }
  try {
    breaksAfter(0)
    expect((await press(runs)).status).toBe(500)
    breaksAfter(7)
    const answer = await press(runs)
    expect(answer.status).toBe(200)
    const counted = Object.groupBy(answer.body.results as Array<{ outcome: string }>, ({ outcome }) => outcome)
    expect([counted.goes_on?.length, counted.not_tried?.length]).toEqual([7, 13])
    // the others are not tried one after the other, each as long as it takes to hear that nobody is there
    expect(tries).toBeLessThanOrEqual(11)
    expect(t.lines.filter(({ event }) => event === 'steps_run_again_broke_off')).toMatchObject([{ level: 'error', done: 7, of: 20, error: 'Error' }])
  } finally {
    engine.retryStep = real
  }
  const second = await outcomes(runs)
  expect(second.filter((outcome: string) => outcome === 'goes_on')).toHaveLength(13)
  await areAll(runs, 'done')
  for (const runId of runs) expect(await retried(runId)).toHaveLength(1)
})

const settle = (runs: readonly string[], reason = 'Mia has looked it up by hand.') => call(program, otto, 'POST', at('runs/settled'), { runs, reason })
const has = async (runId: string, type: string): Promise<number> => (await call(program, otto, 'GET', at(`runs/${runId}/events`))).body.events.filter(({ event }: any) => event.type === type).length

test('of a run that somebody has settled no step is tried again, neither alone nor with others', async () => {
  const runs = await failing(names('HAND', 3))
  const { cannot } = await failed()
  const { step } = (await get(runs[0]!)).goesOnFrom
  expect((await settle([runs[0]!])).body).toEqual({ results: [{ id: runs[0], outcome: 'settled' }] })
  expect((await groupOf(runs)).runs.map(({ id }: { id: string }) => id)).not.toContain(runs[0])
  expect((await failed()).cannot).toBe(cannot + 1)
  expect((await get(runs[0]!)).goesOnFrom).toBeNull()
  for (const name of names('HAND', 3)) outside.refuses.delete(name)
  const alone = await call(program, otto, 'POST', at(`runs/${runs[0]}/retry-step`), { step, reason: 'Once more' })
  expect([alone.status, alone.body.error.reason]).toEqual([409, 'settled'])
  expect(await outcomes(runs)).toEqual(['settled', 'goes_on', 'goes_on'])
  await areAll(runs.slice(1), 'done')
}, 60_000)

test('one says that nothing is left to do while another one lets it go on: each run does one of the two', async () => {
  const many = names('EITHER', 12)
  const runs = await failing(many)
  for (const name of many) outside.refuses.delete(name)
  const [settled, pressed] = await Promise.all([settle(runs), outcomes(runs.toReversed())])
  const wentOn = new Map(runs.toReversed().map((id, index) => [id, pressed[index]]))
  for (const { id, outcome } of settled.body.results) {
    const told = [await has(id, 'run.settled'), await has(id, 'step.retried')]
    expect([id, told]).toEqual([id, outcome === 'settled' ? [1, 0] : [0, 1]])
    if (outcome !== 'settled') expect(wentOn.get(id)).toBe('goes_on')
  }
  await areAll(settled.body.results.flatMap(({ id, outcome }: any) => (outcome === 'settled' ? [] : [id])), 'done')
}, 90_000)
