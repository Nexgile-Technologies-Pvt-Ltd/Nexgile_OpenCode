/** CNS-3: runs are found by the key of the case and by a number in another system, also among 100,000; whom they wait for, and what is known of one before its events. */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  addAccessKey, addAttempt, addDecision, addQuestion, addRun, addApproval, addStart, appendRunEvent, beginTalk, destroyCaseKey, endApproval, endStep, getRun, getRunFacts, listRuns, listStartedOf, listWaitsFor, listWaitsForMorning, moveApproval, moveRun, moveStep, namesOfIds, putEventWait, putPage, putPageWait, putPerson, searchRuns, setReleaseState, startStep, takeCase, takePage,
  type InboxTimes, type RunSearch, talkBecame, waitForTalk,
} from '../index.ts'
import { addTestRelease, createTestStore, type TestStore } from '../testing/index.ts'

let t: TestStore
let owner: SQL
let releaseId: string
const at = new Date('2026-12-04T10:00:00Z')
const minute = (n: number): Date => new Date(at.getTime() + n * 60_000)

beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
  releaseId = await addTestRelease(t.store, 'finance')
})
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

async function run(id: string, key: string, more: { at?: Date; workflow?: string; parentRunId?: string; until?: Date; subject?: string } = {}): Promise<void> {
  const when = more.at ?? at
  const workflow = more.workflow ?? 'refund'
  await t.store.inArea('finance', async (tx) => {
    const { caseId } = await takeCase(tx, { package: 'refunds', workflow, key, caseId: `case of ${id}`, runId: id, until: more.until ?? when, at: when })
    await addRun(tx, { id, caseId, releaseId, package: 'refunds', workflow, state: 'running', startedBy: { kind: 'person', id: 'p' }, input: { inline: {} }, at: when, ...(more.parentRunId && { parentRunId: more.parentRunId }), ...(more.subject && { subject: more.subject }) })
  })
}
const receipt = async (runId: string, text: string): Promise<void> => {
  await t.store.inArea('finance', (tx) => addAttempt(tx, { id: `attempt ${text}`, runId, caseId: 'c', releaseDigest: 'x', requestKey: 'refund/1', action: 'book-refund', key: text, keyFields: [], input: { inline: {} }, inputDigest: 'x', keyIsSent: true, at }))
  await owner`update action_attempts set output = jsonb_build_object('receipt', ${text}::text) where id = ${`attempt ${text}`}`
}
const find = (text: string, more: Omit<RunSearch, 'text'> = {}): Promise<string[]> => t.store.inArea('finance', (tx) => searchRuns(tx, { text, ...more }))

describe('a search', () => {
  beforeAll(async () => {
    await run('run-1', 'INV-100', { at: minute(1) })
    await run('run-2', 'INV-1007', { at: minute(2), workflow: 'letters' })
    await run('run-3', 'inv-200', { at: minute(3) })
    await run('run-4', '100%_off\\', { at: minute(4) })
    await run('run-5', 'Größe Ü', { at: minute(5) })
    // the same case a second time, after its key was free again
    await run('run-6', 'INV-100', { at: minute(6) })
    await receipt('run-3', 'R-7')
    await receipt('run-2', 'INV-200') // looks like the key of a case
  })

  test('finds the beginning of a key in any letters, the newest first, and nothing in the middle of one', async () => {
    expect(await find('INV-100')).toEqual(['run-6', 'run-2', 'run-1'])
    expect(await find('inv-1007')).toEqual(['run-2'])
    expect(await find('größe ü')).toEqual(['run-5'])
    expect(await find('100')).toEqual(['run-4'])
    expect(await find('nothing')).toEqual([])
  })

  test('finds what a run is about that another one has started, beside the key of the case that it stands in', async () => {
    await run('run-7', 'morning round', { at: minute(7), parentRunId: 'run-1', subject: 'Größe-31' })
    await run('run-8', 'morning round', { at: minute(8), parentRunId: 'run-1', subject: 'größe-32' })
    expect(await find('GRÖSSE')).toEqual([])
    expect(await find('GRÖßE-3')).toEqual(['run-8', 'run-7'])
    expect(await find('größe-31')).toEqual(['run-7'])
    // copied out of a PDF: the letter in two signs, and a blank of another width
    expect(await find('gro\u0308ße-31')).toEqual(['run-7'])
    expect(await find('GRO\u0308ßE\u00a0Ü')).toEqual(['run-5'])
    expect(await find('größe')).toEqual(['run-8', 'run-7', 'run-5'])
    expect(await find('morning')).toEqual(['run-8', 'run-7'])
    expect(await find('morning', { limit: 1 })).toEqual(['run-8'])
    expect(await find('31')).toEqual([])
    expect(await find('größe-3', { workflow: 'letters' })).toEqual([])
    expect(await t.store.inArea('sales', (tx) => searchRuns(tx, { text: 'größe-31' }))).toEqual([])
    const rows = await t.store.inArea('finance', (tx) => listRuns(tx, { ids: ['run-7', 'run-1'] }))
    expect(rows.map(({ id, caseKey, subject }) => [id, caseKey, subject])).toEqual([['run-7', 'morning round', 'Größe-31'], ['run-1', 'INV-100', null]])
  })

  test('takes no letter for a pattern', async () => {
    expect(await find('100%')).toEqual(['run-4'])
    expect(await find('%')).toEqual([])
    expect(await find('INV_100')).toEqual([])
    expect(await find("' or true --")).toEqual([])
    expect(await find('100%_off\\')).toEqual(['run-4'])
  })

  test('finds a number of an action, but only the whole one, and the id of a run', async () => {
    expect(await find('R-7')).toEqual(['run-3'])
    expect(await find(' r\u200b-7 ')).toEqual(['run-3'])
    expect(await find('R-')).toEqual([])
    expect(await find('INV-200')).toEqual(['run-3', 'run-2'])
    expect(await find('run-5')).toEqual(['run-5'])
  })

  test('goes with the filters and page by page', async () => {
    expect(await find('INV', { workflow: 'letters' })).toEqual(['run-2'])
    expect(await find('INV', { states: ['done'] })).toEqual([])
    expect(await find('INV', { states: ['done', 'running'], package: 'refunds' })).toEqual(['run-6', 'run-3', 'run-2', 'run-1'])
    expect(await find('INV', { limit: 2 })).toEqual(['run-6', 'run-3'])
    expect(await find('INV', { limit: 2, before: { createdAt: minute(3), id: 'run-3' } })).toEqual(['run-2', 'run-1'])
    expect((await t.store.inArea('finance', (tx) => listRuns(tx, { ids: ['run-1', 'run-3', 'not there'] }))).map(({ id, caseKey }) => [id, caseKey])).toEqual([['run-3', 'inv-200'], ['run-1', 'INV-100']])
    expect(await t.store.inArea('finance', (tx) => listRuns(tx, { ids: [] }))).toEqual([])
  })
})

const times = (more: Partial<InboxTimes> = {}): InboxTimes => ({ askedAt: at, remindAt: minute(1), deadlineAt: minute(2), remindStandInAt: null, endsAt: minute(3), lastStep: null, standInAskedAt: null, ...more })

test('the runs in the name of one person: with those that these have started, and none of others or in nobody\'s name', async () => {
  await owner`insert into triggers (area_id, id, package, workflow, kind, settings, created_at) values ('finance', 'refunds.own.desk', 'refunds', 'own', 'manual', '{}', now()) on conflict do nothing`
  const begun = async (id: string, forPerson: string | null, n: number, state?: 'done') => {
    await run(id, `OWN-${id}`, { at: minute(n), workflow: 'own' })
    await t.store.inArea('finance', (tx) => addStart(tx, { runId: id, triggerId: 'refunds.own.desk', forPerson, accessKey: null, content: null, at: minute(n), waits: false }))
    if (state) await t.store.inArea('finance', (tx) => moveRun(tx, id, { from: ['running'], to: state, at: minute(n + 1) }))
  }
  const inside = (id: string, parentRunId: string, n: number) => run(id, `OWN-${id}`, { at: minute(n), workflow: 'inside', parentRunId })
  await begun('own-1', 'ella', 200)
  await begun('own-2', 'ben', 201)
  await begun('own-3', null, 202)
  await begun('own-4', 'ella', 203, 'done')
  await inside('own-1a', 'own-1', 204)
  await inside('own-1b', 'own-1a', 205)
  await inside('own-2a', 'own-2', 206)
  await inside('own-3a', 'own-3', 207)
  const list = (forPerson: string, more: Omit<Parameters<typeof listRuns>[1] & object, 'forPerson'> = {}) => t.store.inArea('finance', async (tx) => (await listRuns(tx, { ...more, forPerson })).map(({ id }) => id))
  expect(await list('ella')).toEqual(['own-1b', 'own-1a', 'own-4', 'own-1'])
  expect(await list('ben')).toEqual(['own-2a', 'own-2'])
  expect(await list('ina')).toEqual([])
  expect(await list('ella', { limit: 2, before: { createdAt: minute(205), id: 'own-1b' } })).toEqual(['own-1a', 'own-4'])
  expect(await list('ella', { workflow: 'inside' })).toEqual(['own-1b', 'own-1a'])
  expect(await list('ella', { states: ['done'] })).toEqual(['own-4'])
  expect(await list('ella', { ids: ['own-2', 'own-2a', 'own-3', 'own-3a', 'own-1a'] })).toEqual(['own-1a'])
  expect(await find('own-', { forPerson: 'ella' })).toEqual(['own-1b', 'own-1a', 'own-4', 'own-1'])
  for (const id of ['own-2', 'own-2a', 'own-3', 'own-3a']) expect(await find(id, { forPerson: 'ella' })).toEqual([])
  // the same person in another area has other runs
  expect(await t.store.inArea('sales', async (tx) => (await listRuns(tx, { forPerson: 'ella' })).length)).toBe(0)
})

test('whom a run waits for: the role, the stand-in once it was asked, or persons', async () => {
  await run('waits', 'waits')
  await run('waits not', 'waits not')
  await t.store.asAdministrator(async (tx) => {
    for (const id of ['p1', 'p2']) await putPerson(tx, { id, issuer: 'https://id.example.com', subject: id, email: null, name: `Name of ${id}`, at })
  })
  await t.store.inArea('finance', async (tx) => {
    const approval = { runId: 'waits', requestKey: 'k', rule: 'r', title: 't', effect: 'final', amount: null, request: { inline: {} }, role: 'finance-lead', standIn: 'finance-head', peopleNeeded: 1, notBy: [], ownAllowed: null, wantedBy: [], retries: 0 } as const
    await addApproval(tx, { ...approval, ...times(), id: 'a1', digest: 'a1' })
    const later = times({ askedAt: minute(1), standInAskedAt: minute(2) })
    await addApproval(tx, { ...approval, ...later, id: 'a2', digest: 'a2' })
    await moveApproval(tx, 'a2', { ...later, nextAt: minute(3), at: minute(2) })
    await addApproval(tx, { ...approval, ...times(), id: 'a3', digest: 'a3' })
    await addDecision(tx, { id: 'd', approvalId: 'a3', person: 'p1', answer: 'yes', reason: null, wanted: null, role: 'finance-lead', ownReason: null, saw: 's', seenDigest: 'x', asStandIn: false, at })
    await endApproval(tx, 'a3', { state: 'given', reason: null, at })
    await addQuestion(tx, { ...times({ askedAt: minute(2) }), id: 'q1', runId: 'waits', requestKey: 'q1', title: 't', request: { inline: {} }, role: null, toPeople: ['p1', 'p2'], standIn: null, about: { approvalId: 'a1', askedBy: 'p2' } })
  })
  const found = await t.store.inArea('finance', (tx) => listWaitsFor(tx, ['waits not', 'waits']))
  const nothing = { name: null, key: null, pages: null }
  expect(found).toEqual([
    { runId: 'waits', about: 'approval', id: 'a1', role: 'finance-lead', standIn: null, people: [], ...nothing, since: at, until: minute(3) },
    { runId: 'waits', about: 'approval', id: 'a2', role: 'finance-lead', standIn: 'finance-head', people: [], ...nothing, since: minute(1), until: minute(3) },
    { runId: 'waits', about: 'question', id: 'q1', role: null, standIn: null, people: ['p1', 'p2'], ...nothing, since: minute(2), until: minute(3) },
  ])
  expect(await t.store.inArea('finance', (tx) => listWaitsFor(tx, []))).toEqual([])
})

test('what a run waits for when it is no person: events with their key, the time that comes first, and a worker that is not there', async () => {
  for (const id of ['outside', 'over', 'old', 'again']) await run(id, id)
  const step = async (runId: string, key: string, until?: Date, because?: string) =>
    t.store.inArea('finance', async (tx) => {
      await startStep(tx, { runId, key, step: key.split('/')[0]!, kind: 'wait', at: minute(1) })
      await moveStep(tx, { runId, key, to: 'waiting', ...(until && { until }), ...(because !== undefined && { because }) })
    })
  const event = (runId: string, name: string, key: string, since: Date) => t.store.inArea('finance', (tx) => putEventWait(tx, { runId, step: name, event: 'invoice-paid', key, takes: null, until: minute(90), at: since }))
  /** `sleeps`: the run waits in the engine for its end. */
  const call = (id: string, state: 'wanted' | 'invited' | 'waiting' | 'begun', sleeps = false) =>
    owner`
      insert into worker_calls ${owner({
        area_id: 'finance', id, run_id: 'outside', question: id, step: 'look', connection: 'shop', function: 'get-order', version: '1', kind: 'read', state, ends_with_run: true,
        input: Buffer.alloc(0), input_key: 'k', repeat_key: id, timeout_ms: 1_000, asked_at: minute(4), signal_due: sleeps, ended_at: state === 'invited' ? minute(5) : null,
        ...(state === 'begun' ? { ticket: id, access_key: 'k', worker: 'w', given_at: minute(5), heard_at: minute(5) } : {}),
      })}`
  // many steps that wait at the same time, the one that goes on first in the middle
  for (let n = 0; n < 20; n++) await step('outside', `sleep/${n}`, minute(n === 7 ? 30 : 60 + n))
  await step('outside', 'waits for a run')
  for (let n = 0; n < 12; n++) await event('outside', `money/${String(n).padStart(2, '0')}`, n === 1 ? `sha256:${'a'.repeat(64)}` : n === 2 ? `hidden:${'a'.repeat(64)}` : `INV-${n}`, minute(2))
  await call('wanted', 'wanted')
  await call('invited', 'invited')
  // a step of code that nobody takes, one for which the run itself still waits a moment, and one that a worker has
  await call('code', 'waiting', true)
  await call('code just now', 'waiting')
  await call('code of a worker', 'begun', true)
  // a run that is over, and one from before the time was written down
  await step('over', 'sleep', minute(5))
  await event('over', 'money', 'INV-1', at)
  await owner`update runs set state = 'canceled', ended_at = now() where id = 'over'`
  await step('old', 'sleep')
  // a call that is made again, since somebody has the file open there, and another one that goes on later
  await step('again', 'save', minute(40), 'in_use')
  await step('again', 'post', minute(50), 'too_many_calls')

  const of = (id: string) => t.store.inArea('finance', (tx) => listWaitsFor(tx, [id]))
  const found = await of('outside')
  const nobody = { runId: 'outside', role: null, standIn: null, people: [], pages: null }
  expect(found[0]).toEqual({ ...nobody, about: 'time', id: 'sleep/7', name: null, key: null, since: minute(1), until: minute(30) })
  expect(found.slice(1, 11).map(({ id, name, key, until }) => [id, name, key, until])).toEqual(Array.from({ length: 10 }, (_, n) => [`money/0${n}`, 'invoice-paid', n === 1 || n === 2 ? null : `INV-${n}`, minute(90)]))
  expect(found.slice(11)).toEqual(['code', 'wanted'].map((id) => ({ ...nobody, about: 'worker' as const, id, name: 'shop', key: 'get-order', since: minute(4), until: null })))
  expect([await of('over'), await of('old')]).toEqual([[], []])
  const tried = { ...nobody, runId: 'again', about: 'time', name: null, since: minute(1) }
  expect(await of('again')).toEqual([{ ...tried, id: 'save', key: 'in_use', until: minute(40) }] as never)
  // it works again, and waits once more for a time that the package names
  const move = (more: Parameters<typeof moveStep>[1]) => t.store.inArea('finance', (tx) => moveStep(tx, more))
  await move({ runId: 'again', key: 'save', to: 'running' })
  expect(await of('again')).toEqual([{ ...tried, id: 'post', key: 'too_many_calls', until: minute(50) }] as never)
  await move({ runId: 'again', key: 'save', to: 'waiting', until: minute(45) })
  expect(await of('again')).toEqual([{ ...tried, id: 'save', key: null, until: minute(45) }] as never)

  // agents of other platforms: one that works, one whose end is known already, and one for which nobody waits
  const talk = (id: string, state: 'at_work' | 'over', isWaited: boolean) => t.store.inArea('finance', async (tx) => {
    const { talk: begun } = await beginTalk(tx, { id, connection: 'freight', skill: 'find', agent: 'Freight agent', runId: 'outside', work: id, messageId: id, address: { url: 'https://freight.test', binding: 'JSONRPC', version: '1.0', tenant: null }, callBackDigest: null, isWrite: false, endsAt: minute(99) }, minute(5))
    await talkBecame(tx, begun, { state: 'at_work', taskId: 'their', contextId: null, lookInMs: 0 }, minute(6))
    if (isWaited) await waitForTalk(tx, { id, turn: 1 }, { runId: 'outside', requestKey: id }, `wait of ${id}`)
    if (state === 'over') await talkBecame(tx, begun, { state, taskId: 'their', contextId: null }, minute(7))
  })
  await talk('t-works', 'at_work', true)
  await talk('t-over', 'over', true)
  await talk('t-alone', 'at_work', false)
  expect((await of('outside')).filter(({ about }) => about === 'agent')).toEqual([{ ...nobody, about: 'agent', id: 't-works', name: 'Freight agent', key: 'freight', since: minute(6), until: minute(99) }])

  // the pages of its files are read: of one for which two steps wait, and of one that somebody has given with an answer
  const [scan, given] = ['file-00000000-0000-4000-8000-000000000001', 'gone']
  await owner`insert into files ${owner({ area_id: 'finance', id: scan, state: 'ready', name: 'plans.pdf', type: 'application/pdf', size: 9, received: 9, given_as: 'person', given_by: 'ada', added_at: at, run_id: 'outside', case_id: 'case of outside' })}`
  await t.store.inArea('finance', async (tx) => {
    for (const [id, fileId, pages] of [['w1', scan, [1, 2, 3, 5]], ['w2', scan, [1, 2, 3, 5]], ['w3', given, [1]]] as const) await putPageWait(tx, { id, fileId, runId: 'outside', pages: [...pages], askedAt: minute(id === 'w1' ? 7 : 8) }, id)
    for (const page of [1, 2, 4, 5]) await takePage(tx, { fileId: scan, page, runId: 'outside', now: at, busyUntil: minute(9) })
    // a page that nobody wants does not count, and neither does one that is being read
    for (const page of [1, 4]) await putPage(tx, { fileId: scan, page }, { state: 'blank', at })
    await putPage(tx, { fileId: scan, page: 5 }, { state: 'failed', why: 'too_much', at })
  })
  expect((await of('outside')).filter(({ about }) => about === 'file')).toEqual([
    { ...nobody, about: 'file', id: scan, name: 'plans.pdf', key: null, since: minute(7), until: null, pages: { read: 2, of: 4 } },
    { ...nobody, about: 'file', id: given, name: null, key: null, since: minute(8), until: null, pages: { read: 0, of: 1 } },
  ])

  // the step goes on
  await t.store.inArea('finance', (tx) => endStep(tx, { runId: 'outside', key: 'sleep/7', state: 'done', at: minute(30) }))
  expect((await of('outside'))[0]).toMatchObject({ about: 'time', id: 'sleep/0', until: minute(60) })
})

test('a run that comes back for its turn at a model says so once for each run, since it waited the first time for this answer', async () => {
  for (const id of ['in line', 'answered', 'in line, and over']) await run(id, id)
  const wait = (runId: string, name: string | null, opened: number, ended: number | null = null) =>
    owner`insert into agent_engine.waits ${owner({ run_id: runId, wait_key: `${name}#${opened}`, signal_name: name, until: minute(90), opened_at: minute(opened), ...(ended !== null && { outcome: 'deadline', decided_at: minute(ended) }) })}`
  // the answer of before is there, and for the next one it comes back the third time
  await wait('in line', 'line:draft/model-1', 1, 2)
  for (const [opened, ended] of [[3, 4], [4, 5], [5, null]] as const) await wait('in line', 'line:draft/model-2', opened, ended)
  // another step, and waits that are no line: a sleep, and an answer of somebody
  await wait('in line', 'line:check/model-1', 6)
  await wait('in line', null, 2)
  await wait('in line', 'outline:draft', 2)
  await wait('answered', 'line:draft/model-1', 1, 2)
  await wait('in line, and over', 'line:draft/model-1', 1)
  await owner`update runs set state = 'canceled', ended_at = now() where id = 'in line, and over'`
  expect(await t.store.inArea('finance', (tx) => listWaitsFor(tx, ['in line', 'answered', 'in line, and over']))).toEqual([
    { runId: 'in line', about: 'model', id: 'draft/model-2', role: null, standIn: null, people: [], name: null, key: null, pages: null, since: minute(3), until: null },
  ])
  // nobody of another area hears of it
  expect(await t.store.inArea('support', (tx) => listWaitsFor(tx, ['in line']))).toEqual([])
})

test('what an agent asks for and its system takes later stands there once, since it asked the first time, with the code and the time at which it tries again', async () => {
  for (const id of ['of an agent', 'of an agent, and over']) await run(id, id)
  const wait = (runId: string, name: string, until: number, opened: number, ended: number | null = null) =>
    owner`insert into agent_engine.waits ${owner({ run_id: runId, wait_key: `${name}#${opened}`, signal_name: name, until: minute(until), opened_at: minute(opened), ...(ended !== null && { outcome: 'deadline', decided_at: minute(ended) }) })}`
  await wait('of an agent', 'again:in_use:write/tool-1', 3, 2, 3)
  await wait('of an agent', 'again:in_use:write/tool-1', 9, 3)
  // what it asks for beside it is tried later, and something else only looks like it
  await wait('of an agent', 'again:too_many_calls:write/tool-2', 12, 1)
  await wait('of an agent', 'against:in_use:write/tool-3', 4, 1)
  await wait('of an agent, and over', 'again:in_use:write/tool-1', 9, 3)
  await owner`update runs set state = 'canceled', ended_at = now() where id = 'of an agent, and over'`
  const all = (area: string) => t.store.inArea(area, (tx) => listWaitsFor(tx, ['of an agent', 'of an agent, and over']))
  expect(await all('finance')).toEqual([{ runId: 'of an agent', about: 'time', id: 'write/tool-1', role: null, standIn: null, people: [], name: null, key: 'in_use', pages: null, since: minute(2), until: minute(9) }])
  expect(await all('support')).toEqual([])
})

test('a run that waits for the morning says it once, since it was ready the first time, with the message that goes out first', async () => {
  for (const id of ['at night', 'with two', 'at night, and over']) await run(id, id)
  const wait = (runId: string, name: string, until: number, opened: number, ended: number | null = null) =>
    owner`insert into agent_engine.waits ${owner({ run_id: runId, wait_key: `${name}#${opened}`, signal_name: name, until: minute(until), opened_at: minute(opened), ...(ended !== null && { outcome: 'deadline', decided_at: minute(ended) }) })}`
  // an administrator changed the rule once meanwhile, and the wait began anew
  await wait('at night', 'morning:text', 60, 1, 5)
  await wait('at night', 'morning:text', 80, 5)
  await wait('at night', 'mornings:text', 20, 1)
  await wait('with two', 'morning:each/0/text', 90, 2)
  await wait('with two', 'morning:each/1/text', 70, 3)
  await wait('at night, and over', 'morning:text', 60, 1)
  await owner`update runs set state = 'canceled', ended_at = now() where id = 'at night, and over'`
  const all = (area: string) => t.store.inArea(area, (tx) => listWaitsFor(tx, ['at night', 'with two', 'at night, and over']))
  const nobody = { about: 'time', role: null, standIn: null, people: [], name: null, key: 'not_at_this_hour', pages: null }
  const byRun = (found: Awaited<ReturnType<typeof all>>) => found.toSorted((a, b) => (a.runId < b.runId ? -1 : 1))
  expect(byRun(await all('finance'))).toEqual([{ ...nobody, runId: 'at night', id: 'text', since: minute(1), until: minute(80) }, { ...nobody, runId: 'with two', id: 'each/1/text', since: minute(3), until: minute(70) }] as never)
  expect(await all('support')).toEqual([])
  const mornings = (area: string, runId?: string) => t.store.inArea(area, (tx) => listWaitsForMorning(tx, runId))
  expect((await mornings('finance')).map(({ runId, requestKey }) => [runId, requestKey])).toEqual([['with two', 'each/1/text'], ['at night', 'text'], ['with two', 'each/0/text']])
  expect((await mornings('finance', 'at night')).map(({ until }) => until)).toEqual([minute(80)])
  expect(await mornings('support')).toEqual([])
})

test('what is known of a run before its events: its release, how many there are, what was deleted, and its own runs', async () => {
  await run('mother', 'mother')
  await run('child 1', 'child 1', { parentRunId: 'mother', at: minute(1) })
  await run('child 2', 'mother', { parentRunId: 'mother', at: minute(2), workflow: 'letters', subject: 'L-2' })
  const facts = (id: string) => t.store.inArea('finance', (tx) => getRunFacts(tx, id))
  const release = { version: '1.0.0', digest: expect.stringMatching(/^[0-9a-f]{64}$/), state: 'installed' }
  const children = [{ id: 'child 1', package: 'refunds', workflow: 'refund', subject: null, state: 'running', step: null }, { id: 'child 2', package: 'refunds', workflow: 'letters', subject: 'L-2', state: 'running', step: null }]
  expect(await facts('mother')).toEqual({ release, events: 0, lastEventAt: null, valuesDeleted: false, recordDeleted: false, children, moreChildren: 0 } as never)
  await t.store.inArea('finance', async (tx) => {
    await appendRunEvent(tx, 'mother', 'start', () => ({ at: minute(5), type: 'run.started', v: 1, actor: { kind: 'system' }, releaseDigest: 'x', digest: 'a'.repeat(64) }))
    await destroyCaseKey(tx, (await getRun(tx, 'mother'))!.caseId, at)
    await setReleaseState(tx, releaseId, 'revoked', 'it books twice')
  })
  expect(await facts('mother')).toEqual({ release: { ...release, state: 'revoked' }, events: 1, lastEventAt: minute(5), valuesDeleted: true, recordDeleted: false, children, moreChildren: 0 } as never)
  expect(await facts('nobody')).toBeNull()
})

test('of 5,000 runs that one has started, those that are not done are there first, and it says how many more there are', async () => {
  await run('crowd', 'crowd')
  await owner`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at)
    select 'finance', 'of-crowd-' || i, 'refunds', 'refund', 'CROWD-' || i, 'of-crowd-' || i, now(), ${at}::timestamptz + i * interval '1 second' from generate_series(1, 5000) i`
  await owner`insert into runs (area_id, id, case_id, release_id, package, workflow, state, started_by_kind, started_by, input, created_at, started_at, ended_at, parent_run_id)
    select area_id, run_id, id, ${releaseId}, 'refunds', 'refund', case when key in ('CROWD-4711', 'CROWD-4999') then 'failed' else 'done' end, 'workflow', 'crowd', '{}', created_at, created_at, created_at, 'crowd' from cases where id like 'of-crowd-%'`
  const { children, moreChildren } = (await t.store.inArea('finance', (tx) => getRunFacts(tx, 'crowd')))!
  expect([children.length, moreChildren]).toEqual([200, 4_800])
  expect(children.slice(0, 4).map(({ id, state }) => [id, state])).toEqual([['of-crowd-4711', 'failed'], ['of-crowd-4999', 'failed'], ['of-crowd-1', 'done'], ['of-crowd-2', 'done']])
  // the picture of a run leads from each of its steps to the run that it has started, also to the last one
  expect(await t.store.inArea('finance', (tx) => listStartedOf(tx, 'crowd', ['of-crowd-5000', 'of-crowd-1', 'child 1', 'nobody']))).toEqual(new Set(['of-crowd-1', 'of-crowd-5000']))
  await owner`delete from run_facts where run_id like 'of-crowd-%'`
  await owner`delete from runs where parent_run_id = 'crowd'`
  await owner`delete from cases where id like 'of-crowd-%'`
})

test('names of people and of access keys, and nothing for those that are gone', async () => {
  await t.store.inArea('finance', (tx) => addAccessKey(tx, { id: 'key-1', name: 'Mailbox', hash: 'h', start: 'nxr_', role: 'operator', by: 'p1', at, endsAt: minute(1) }))
  expect(await t.store.inArea('finance', (tx) => namesOfIds(tx, { people: ['p1', 'gone'], keys: ['key-1', 'gone'] }))).toEqual({ people: { p1: 'Name of p1' }, keys: { 'key-1': 'Mailbox' } })
  expect(await t.store.inArea('finance', (tx) => namesOfIds(tx, {}))).toEqual({ people: {}, keys: {} })
  // an address can ask for anybody, and no object has a name of its own for these
  const { people } = await t.store.inArea('finance', (tx) => namesOfIds(tx, { people: ['p1', 'constructor', '__proto__'] }))
  expect(['p1', 'constructor', '__proto__'].map((id) => people[id] ?? null)).toEqual([expect.any(String), null, null])
})

test('among 100,000 runs, a page of the list and each search come from an index, in under 100 milliseconds', async () => {
  await owner`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at)
    select 'finance', 'many-' || i, 'refunds', 'refund', 'ORDER-' || i, 'many-' || i, now(), '2024-12-01'::timestamptz + i * interval '10 minutes' from generate_series(1, 100000) i`
  await owner`insert into runs (area_id, id, case_id, release_id, package, workflow, state, started_by_kind, started_by, input, created_at, started_at, ended_at)
    select area_id, run_id, id, ${releaseId}, 'refunds', 'refund', 'done', 'event', 'trigger-1', '{}', created_at, created_at, created_at from cases where id like 'many-%'`
  // one of four was started by another run, for an invoice of its own
  await owner`update runs set subject = 'INV-' || i, search_subject = 'inv-' || i from generate_series(4, 100000, 4) i where id = 'many-' || i`
  await owner`alter table action_attempts disable trigger action_attempts_way`
  await owner`insert into action_attempts (area_id, id, run_id, request_key, action, key, input, input_digest, effect, state, sends, output, claimed_at, sent_at, ended_at)
    select area_id, id, run_id, 'refund/1', 'book-refund', id, '{}', 'x', 'final', 'done', 1, jsonb_build_object('receipt', 'RF-' || id, 'customerNumber', 'C-77', 'state', 'booked'), created_at, created_at, created_at from cases where id like 'many-%'`
  await owner`alter table action_attempts enable trigger action_attempts_way`
  // one of two works in the name of a person: nearly half of these for one of them, 200 for Emma, and none for Nora
  await owner`insert into triggers (area_id, id, package, workflow, kind, settings, created_at) values ('finance', 'refunds.refund.desk', 'refunds', 'refund', 'manual', '{}', now())`
  await owner`insert into starts (area_id, run_id, trigger_id, for_person, asked_at, begun_at, given_at)
    select area_id, id, 'refunds.refund.desk', case when split_part(id, '-', 2)::int % 2 = 1 then null when split_part(id, '-', 2)::int % 500 = 0 then 'emma' else 'busy' end, created_at, created_at, created_at from runs where id like 'many-%'`
  await owner`analyze`
  const asked = {
    'the newest 50': (tx) => listRuns(tx, { limit: 50 }).then((runs) => runs.length),
    'one key': (tx) => searchRuns(tx, { text: 'order-54321' }).then((ids) => ids.length),
    'a beginning that 11 have': (tx) => searchRuns(tx, { text: 'order-1234' }).then((ids) => ids.length),
    'what one is about': (tx) => searchRuns(tx, { text: 'inv-54320' }).then((ids) => ids.length),
    'a number of an action': (tx) => searchRuns(tx, { text: 'RF-many-777' }).then((ids) => ids.length),
    'a number that all actions have': (tx) => searchRuns(tx, { text: 'C-77' }).then((ids) => ids.length),
    'the id of an action': (tx) => searchRuns(tx, { text: 'many-777' }).then((ids) => ids.length),
    'nothing': (tx) => searchRuns(tx, { text: 'order-x' }).then((ids) => ids.length),
    'of one person': (tx) => listRuns(tx, { forPerson: 'emma', limit: 50 }).then((runs) => runs.length),
    'one key of one person': (tx) => searchRuns(tx, { forPerson: 'emma', text: 'order-54500' }).then((ids) => ids.length),
    'one key of somebody else': (tx) => searchRuns(tx, { forPerson: 'emma', text: 'order-54321' }).then((ids) => ids.length),
    'open ones of one person': (tx) => listRuns(tx, { forPerson: 'emma', states: ['queued', 'running', 'waiting', 'paused'] }).then((runs) => runs.length),
    'one run of one person': (tx) => listRuns(tx, { forPerson: 'emma', ids: ['many-54500'] }).then((runs) => runs.length),
    'of a person without a run': (tx) => listRuns(tx, { forPerson: 'nora', limit: 50 }).then((runs) => runs.length),
  } satisfies Record<string, (tx: Parameters<typeof listRuns>[0]) => Promise<number>>
  const found: Record<string, number> = {}
  for (const [name, ask] of Object.entries(asked)) {
    const ms: number[] = []
    for (let i = 0; i < 10; i++) {
      const from = performance.now()
      found[name] = await t.store.inArea('finance', ask)
      ms.push(performance.now() - from)
    }
    const median = ms.sort((a, b) => a - b)[5]!
    console.log(`[speed] ${name}: ${median.toFixed(1)} ms`)
    expect([name, median < 100]).toEqual([name, true])
  }
  expect(found).toEqual({ 'the newest 50': 50, 'one key': 1, 'a beginning that 11 have': 11, 'what one is about': 1, 'a number of an action': 1, 'a number that all actions have': 50, 'the id of an action': 1, nothing: 0,
    'of one person': 50, 'one key of one person': 1, 'one key of somebody else': 0, 'open ones of one person': 0, 'one run of one person': 1, 'of a person without a run': 0,
  })
  // nobody starts 50,000 runs by hand. Whoever did still gets their page
  const begun = performance.now()
  expect(await t.store.inArea('finance', (tx) => listRuns(tx, { forPerson: 'busy', limit: 50 }))).toHaveLength(50)
  console.log(`[speed] of a person with 49,800: ${(performance.now() - begun).toFixed(0)} ms`)
  expect(performance.now() - begun).toBeLessThan(1000)
  // what all of them have in common: the worst case reads and sorts everything, and is still fast enough for a person
  const from = performance.now()
  expect(await t.store.inArea('finance', (tx) => searchRuns(tx, { text: 'ORDER' }))).toHaveLength(50)
  const ms = performance.now() - from
  console.log(`[speed] a beginning that all have: ${ms.toFixed(0)} ms`)
  expect(ms).toBeLessThan(1000)
}, 120_000)
