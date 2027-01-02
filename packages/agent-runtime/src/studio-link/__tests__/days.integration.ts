/** The numbers of each day (STU-12): each event counts once, on the day of its area, whatever stops, starts again or is deleted meanwhile. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { StudioLinkAgents } from '@nexgile/agent-spec/studio-link'
import { type Actor, type Clock, GOES_ON_AS_NEW, type Json, type RunEvent, type RunScope } from '../../contracts/index.ts'
import { type RecordWorld, recordWorld } from '../../record/__tests__/db.ts'
import { addSignCost, addStudioLink, addStudioScore, deleteOldAgentDays, deleteOldStudioDays, deleteStudioLink, holdDueSign, listAgentSigns, listUntoldAgentDays, listUntoldDays, markAgentDaysTold, markDaysTold, putReceivers, type StudioDay } from '../../store/index.ts'
import { Follower } from '../../telemetry/index.ts'
import { dayCounter } from '../days.ts'

let w: RecordWorld
beforeAll(async () => {
  w = await recordWorld()
})
afterAll(() => w?.drop())
beforeEach(async () => {
  const put = (names: Array<'studio' | 'record'>) => w.t.store.asAdministrator((tx) => putReceivers(tx, names, w.clock.now()))
  await put([])
  await put(['studio'])
  await w.t.store.asAdministrator(async (tx) => {
    await deleteOldStudioDays(tx, '2100-01-01')
    await deleteOldAgentDays(tx, '2100-01-01')
  })
  w.clock.at = Date.UTC(2027, 0, 4, 9)
})

const counter = (program = 'one') => new Follower({ store: w.t.store, clock: w.clock as unknown as Clock, program, receiver: dayCounter(), onAway: () => {}, onBack: () => {}, onGivenUp: () => {}, onError: () => {} })
const untold = (limit = 100) => w.t.store.asAdministrator((tx) => listUntoldDays(tx, limit))
const short = ({ area, day, package: name, started, done, failed, canceled, overdue, costUsd }: StudioDay) => `${day} ${area} ${name}: ${started} started, ${done} done, ${failed} failed, ${canceled} canceled, ${overdue} overdue, $${costUsd}`
const days = async () => (await untold()).map(short)

let count = 0
async function then(run: RunScope, event: RunEvent, at = w.clock.at, key = event.type === 'run.finished' ? 'run.finished:0' : `event ${++count}`, actor: Actor = { kind: 'system' }): Promise<void> {
  w.clock.at = at
  await w.record.append({ scope: run, eventKey: key, actor, event })
}
const began: RunEvent = { type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'person', id: 'p' }, input: { customer: 'Mia Chen' } }
const ended = (result: 'done' | 'failed' | 'canceled' | 'overdue', output: Json = null): RunEvent => ({ type: 'run.finished', v: 1, result, output, problem: null, costUsd: '0' })
const model = (costUsd: string | null): RunEvent => ({ type: 'model.called', v: 1, step: 'read', role: 'reasoning', model: { connection: 'models', model: 'model-a', version: null }, usage: null, costUsd, failure: null })
const at = (text: string) => new Date(text).getTime()

test('a run counts on the day it started, on the day it ended, and its models on the day of each call, by the clock of its area', async () => {
  const berlin = await w.newRun()
  // 23:30 in Berlin, and half an hour later it is the next day there
  await then(berlin, began, at('2027-01-04T22:30:00Z'))
  await then(berlin, model('0.25'), at('2027-01-04T22:40:00Z'))
  await then(berlin, model('0.5'), at('2027-01-04T23:10:00Z'))
  await then(berlin, model(null), at('2027-01-04T23:11:00Z'))
  await then(berlin, ended('done'), at('2027-01-04T23:12:00Z'))
  const newYork = await w.newRun('sales')
  await then(newYork, began, at('2027-01-05T04:59:59Z'))
  await then(newYork, ended('failed'), at('2027-01-05T05:00:00Z'))
  // a day on which no price is known
  await then(newYork, model(null), at('2027-01-06T12:00:00Z'))
  await counter().sendAll()
  expect(await days()).toEqual([
    '2027-01-04 finance refunds: 1 started, 0 done, 0 failed, 0 canceled, 0 overdue, $0.25',
    '2027-01-04 sales refunds: 1 started, 0 done, 0 failed, 0 canceled, 0 overdue, $0',
    '2027-01-05 finance refunds: 0 started, 1 done, 0 failed, 0 canceled, 0 overdue, $0.5',
    '2027-01-05 sales refunds: 0 started, 0 done, 1 failed, 0 canceled, 0 overdue, $0',
    '2027-01-06 sales refunds: 0 started, 0 done, 0 failed, 0 canceled, 0 overdue, $0',
  ])
})

test('every end counts as what it is; a hundred calls below a cent are not nothing; the day on which the clocks change is one day', async () => {
  const day = '2027-03-28'
  for (const result of ['done', 'done', 'failed', 'canceled', 'overdue'] as const) {
    const run = await w.newRun()
    // Berlin has 23 hours on this day
    await then(run, began, at(`${day}T00:30:00Z`))
    for (let i = 0; i < 20; i++) await then(run, model('0.0000004'))
    await then(run, ended(result), at(`${day}T21:59:59Z`))
  }
  await counter().sendAll()
  expect(await days()).toEqual([`${day} finance refunds: 5 started, 2 done, 1 failed, 1 canceled, 1 overdue, $0.00004`])
})

test('a run for tests is not in them. A run that a run started is no other piece of work, and its models cost something', async () => {
  const [trial, parent, inner] = [await w.newRun(), await w.newRun(), await w.newRun()]
  await w.sql`update runs set is_test = true where id = ${trial.runId}`
  await w.sql`update runs set parent_run_id = ${parent.runId} where id = ${inner.runId}`
  for (const run of [trial, parent, inner]) {
    await then(run, began)
    await then(run, model('1'))
    await then(run, ended('done'))
  }
  await counter().sendAll()
  expect(await days()).toEqual(['2027-01-04 finance refunds: 1 started, 1 done, 0 failed, 0 canceled, 0 overdue, $2'])
})

test('work that goes on as another run began once and ends once; a run that somebody repeats is work of its own', async () => {
  const [moved, next, failed, again] = [await w.newRun(), await w.newRun(), await w.newRun(), await w.newRun()]
  const goesOn = { code: GOES_ON_AS_NEW, message: 'It goes on as a new run.' }
  await w.sql`update runs set state = 'canceled', ended_at = now(), error = ${goesOn} where id = ${moved.runId}`
  for (const [run, before] of [[next, moved], [again, failed]] as const) await w.sql`update runs set repeats_run_id = ${before.runId}, origin_run_id = ${before.runId}, origin_at = now() where id = ${run.runId}`
  for (const [run, how] of [[moved, 'canceled'], [next, 'done'], [failed, 'failed'], [again, 'done']] as const) {
    await then(run, began)
    await then(run, model('1'))
    await then(run, ended(how))
  }
  await counter().sendAll()
  expect(await days()).toEqual(['2027-01-04 finance refunds: 3 started, 2 done, 1 failed, 0 canceled, 0 overdue, $4'])
})

test('a run whose output is too large for the database counts, and an event that the record cannot name any more holds nothing up', async () => {
  const [large, empty, after] = [await w.newRun(), await w.newRun(), await w.newRun()]
  await then(large, ended('done', 'x'.repeat(200_000)))
  await then(empty, ended('done'))
  await w.sql`alter table run_events disable trigger user`
  await w.sql`update run_events set details = null where run_id = ${empty.runId}`
  await w.sql`alter table run_events enable trigger user`
  await then(after, ended('failed'))
  await counter().sendAll()
  expect(await days()).toEqual(['2027-01-04 finance refunds: 0 started, 1 done, 1 failed, 0 canceled, 0 overdue, $0'])
})

test('two programs, and one that stops in the middle: each event counts once', async () => {
  const runs = await Promise.all(Array.from({ length: 30 }, () => w.newRun()))
  for (const run of runs) await then(run, began)
  const [one, two] = [counter('one'), counter('two')]
  expect((await Promise.all([one.sendAll(), two.sendAll()])).filter(Boolean)).toHaveLength(1)
  await one.stop()
  await two.stop()
  for (const run of runs) await then(run, ended('done'))
  // the transaction of the numbers fails: the notes of the events stay, and the next look counts them
  await w.sql`alter table studio_days add constraint made_up_failure check (done = 0)`
  expect(await counter('three').sendAll().catch(() => 'failed')).toBe('failed')
  await w.sql`alter table studio_days drop constraint made_up_failure`
  const three = counter('three')
  await three.sendAll()
  await three.sendAll()
  expect(await days()).toEqual(['2027-01-04 finance refunds: 30 started, 30 done, 0 failed, 0 canceled, 0 overdue, $0'])
})

test('only the three kinds of events that count are noted, and nothing is without a Studio in the settings', async () => {
  const notes = async () => (await w.sql`select e.type, u.receiver from unsent_events u join run_events e on e.run_id = u.run_id and e.number = u.number order by u.id`).map((row: { type: string; receiver: string }) => `${row.receiver} ${row.type}`)
  const run = await w.newRun()
  await then(run, began)
  await then(run, { type: 'step.started', v: 1, step: 'read', kind: 'agent' }, undefined, 'step.started:read:0')
  await then(run, model('1'))
  await then(run, ended('done'))
  expect(await notes()).toEqual(['studio run.started', 'studio model.called', 'studio run.finished'])
  await w.t.store.asAdministrator((tx) => putReceivers(tx, ['record'], w.clock.now()))
  const other = await w.newRun()
  await then(other, began)
  await then(other, { type: 'step.started', v: 1, step: 'read', kind: 'agent' }, undefined, 'step.started:read:0')
  expect(await notes()).toEqual(['record run.started', 'record step.started'])
})

test('what was told is told again only when it changed, and all of it to a Studio that is new; old days go', async () => {
  const run = await w.newRun()
  const mark = (some: StudioDay[]) => w.t.store.asAdministrator((tx) => markDaysTold(tx, some))
  await then(run, began)
  await counter().sendAll()
  const first = await untold()
  await then(run, ended('done'))
  await counter().sendAll()
  // it was counted between the request and the note that Studio has it
  await mark(first)
  expect(await days()).toEqual(['2027-01-04 finance refunds: 1 started, 1 done, 0 failed, 0 canceled, 0 overdue, $0'])
  const now = await untold()
  await mark(now)
  // an answer that comes late takes nothing back
  await mark(first)
  expect(await untold()).toEqual([])

  const link = { runtimeId: 'r', name: 'Plant', organization: 'Acme', publicKey: 'A'.repeat(43), privateKey: new Uint8Array([1]), keyId: 'test', pairedBy: 'sam', pairedAt: w.clock.now() }
  expect(await w.t.store.asAdministrator((tx) => addStudioLink(tx, link))).toBe(true)
  expect(await untold()).toHaveLength(1)
  await mark(now)
  // there is one already: nothing changes
  expect(await w.t.store.asAdministrator((tx) => addStudioLink(tx, { ...link, publicKey: 'B'.repeat(43) }))).toBe(false)
  expect(await untold()).toEqual([])
  expect(await w.t.store.asAdministrator((tx) => deleteStudioLink(tx, 'B'.repeat(43)))).toBe(false)
  expect(await w.t.store.asAdministrator((tx) => deleteStudioLink(tx, link.publicKey))).toBe(true)
  expect(await w.t.store.asAdministrator((tx) => deleteOldStudioDays(tx, '2027-01-04'))).toBe(0)
  expect(await w.t.store.asAdministrator((tx) => deleteOldStudioDays(tx, '2027-01-05'))).toBe(1)
})

// ---------------------------------------------------------------------------------------------------------------------
// Agents

const agentDays = async () => (await w.t.store.asAdministrator((tx) => listUntoldAgentDays(tx, 100))).map(({ area, day, package: name, agent, runs, failed, costUsd }) => `${day} ${area} ${name}/${agent}: ${runs} runs, ${failed} failed, $${costUsd}`)
const by = (run: RunScope, agent: string, costUsd: string | null, time?: number, calledBy?: string) => then(run, model(costUsd), time, undefined, { kind: 'agent', id: agent, ...(calledBy && { calledBy }) })
const lastUsed = async (area = 'finance') => Object.fromEntries((await w.t.store.inArea(area, listAgentSigns)).map(({ agent, lastUsedAt }) => [agent, lastUsedAt?.toISOString()]))

test('an agent counts once in each run in which it worked, on the day on which the run ended, and its models on the day of each call', async () => {
  const run = await w.newRun()
  await then(run, began, at('2027-02-01T22:00:00Z'))
  for (const time of ['2027-02-01T22:10:00Z', '2027-02-01T22:20:00Z', '2027-02-01T23:30:00Z']) await by(run, 'reader', '0.25', at(time))
  // a helper that the reader has asked, and a model without a price
  await by(run, 'clerk', '0.0000004', at('2027-02-01T23:31:00Z'), 'reader')
  await by(run, 'judge', null, at('2027-02-01T23:32:00Z'))
  // what a workflow asks a model is no agent
  await then(run, model('5'), at('2027-02-01T23:33:00Z'))
  await counter().sendAll()
  // it is not over yet: what the models cost is known, and how it ends is not
  expect(await agentDays()).toEqual(['2027-02-01 finance refunds/reader: 0 runs, 0 failed, $0.5', '2027-02-02 finance refunds/clerk: 0 runs, 0 failed, $0', '2027-02-02 finance refunds/reader: 0 runs, 0 failed, $0.25'])
  await then(run, ended('done'), at('2027-02-02T10:00:00Z'))
  await counter().sendAll()
  expect(await agentDays()).toEqual([
    '2027-02-01 finance refunds/reader: 0 runs, 0 failed, $0.5',
    '2027-02-02 finance refunds/clerk: 1 runs, 0 failed, $0',
    '2027-02-02 finance refunds/judge: 1 runs, 0 failed, $0',
    '2027-02-02 finance refunds/reader: 1 runs, 0 failed, $0.25',
  ])
  expect(await lastUsed()).toMatchObject({ reader: '2027-02-01T23:30:00.000Z', clerk: '2027-02-01T23:31:00.000Z', judge: '2027-02-01T23:32:00.000Z' })
})

test('an agent of another package counts for its own package, together with what it does there, and one line of before holds none of the others up', async () => {
  const run = await w.newRun()
  await then(run, began, at('2027-02-10T08:00:00Z'))
  await by(run, 'reader', '0.25', at('2027-02-10T08:10:00Z'))
  await by(run, 'facts/librarian', '0.5', at('2027-02-10T08:20:00Z'), 'reader')
  await by(run, 'facts/librarian', '0.25', at('2027-02-10T08:21:00Z'), 'reader')
  await then(run, ended('failed'), at('2027-02-10T09:00:00Z'))
  await counter().sendAll()
  const now = ['2027-02-10 finance facts/librarian: 1 runs, 1 failed, $0.75', '2027-02-10 finance refunds/reader: 1 runs, 1 failed, $0.25']
  expect(await agentDays()).toEqual(now)
  const signs = await w.t.store.inArea('finance', listAgentSigns)
  expect(signs.filter(({ agent }) => agent.includes('librarian')).map(({ package: name, agent, lastUsedAt }) => [name, agent, lastUsedAt?.toISOString()])).toEqual([['facts', 'librarian', '2027-02-10T08:21:00.000Z']])
  // what an older program has written. Studio takes no such name, and it refuses the whole message for it
  await w.sql`insert into studio_agent_days (area_id, day, package, agent, runs) values ('finance', '2027-02-10', 'refunds', 'facts/librarian', 1)`
  expect(await agentDays()).toEqual(now)
  const days = await w.t.store.asAdministrator((tx) => listUntoldAgentDays(tx, 100))
  expect(StudioLinkAgents.safeParse({ days: days.map(({ version: _, ...day }) => day), areas: [] }).success).toBe(true)
})
test('a run that a person lets go on ends twice: it counts and fails once for an agent, and once more only for one that comes in after it', async () => {
  const run = await w.newRun()
  await by(run, 'reader', '0.1', at('2027-02-03T10:00:00Z'))
  await then(run, ended('failed'), at('2027-02-03T10:01:00Z'), 'run.finished:0')
  await by(run, 'reader', '0.1', at('2027-02-04T10:00:00Z'))
  await by(run, 'writer', '0.1', at('2027-02-04T10:01:00Z'))
  await then(run, ended('failed'), at('2027-02-04T10:02:00Z'), 'run.finished:1')
  await then(run, ended('done'), at('2027-02-05T10:02:00Z'), 'run.finished:2')
  await counter().sendAll()
  expect(await agentDays()).toEqual([
    '2027-02-03 finance refunds/reader: 1 runs, 1 failed, $0.1',
    '2027-02-04 finance refunds/reader: 0 runs, 0 failed, $0.1',
    '2027-02-04 finance refunds/writer: 1 runs, 1 failed, $0.1',
  ])
  // one that was canceled first did not fail before
  const second = await w.newRun()
  await by(second, 'reader', '0', at('2027-02-10T10:00:00Z'))
  await then(second, ended('canceled'), at('2027-02-10T10:01:00Z'), 'run.finished:0')
  await then(second, ended('failed'), at('2027-02-11T10:01:00Z'), 'run.finished:1')
  await counter().sendAll()
  expect((await agentDays()).slice(-2)).toEqual(['2027-02-10 finance refunds/reader: 1 runs, 0 failed, $0', '2027-02-11 finance refunds/reader: 0 runs, 1 failed, $0'])
})

test('an agent of another kit asks no model of ours: its tools say that it worked. A run for tests counts for nobody, and the run that a run started for its own agents', async () => {
  const [other, trial, parent, inner] = [await w.newRun('sales'), await w.newRun('sales'), await w.newRun('sales'), await w.newRun('sales')]
  await w.sql`update runs set is_test = true where id = ${trial.runId}`
  await w.sql`update runs set parent_run_id = ${parent.runId} where id = ${inner.runId}`
  const said: RunEvent = { type: 'content.checked', v: 2, step: 'read', requestKey: null, place: 'from_outside', verdict: 'pass', found: [], marks: [], gaps: [], raisesApproval: false }
  await then(other, said, at('2027-02-06T12:00:00Z'), undefined, { kind: 'agent', id: 'guest' })
  await by(trial, 'reader', '1')
  await by(parent, 'reader', '1')
  await by(inner, 'packer', '1')
  for (const run of [other, trial, parent, inner]) await then(run, ended('done'))
  await counter().sendAll()
  expect(await agentDays()).toEqual(['2027-02-06 sales refunds/guest: 1 runs, 0 failed, $0', '2027-02-06 sales refunds/packer: 1 runs, 0 failed, $1', '2027-02-06 sales refunds/reader: 1 runs, 0 failed, $1'])
  expect(await lastUsed('sales')).toEqual({ guest: '2027-02-06T12:00:00.000Z', packer: '2027-02-06T12:00:00.000Z', reader: '2027-02-06T12:00:00.000Z' })
})

test('the numbers of agents are told once each time that they change, and all of them to a Studio that is new', async () => {
  const list = () => w.t.store.asAdministrator((tx) => listUntoldAgentDays(tx, 100))
  const run = await w.newRun()
  await by(run, 'reader', '0.1', at('2027-02-07T12:00:00Z'))
  await counter().sendAll()
  const first = await list()
  expect(first).toHaveLength(1)
  await by(run, 'reader', '0.1')
  await counter().sendAll()
  // what came after the list was read stays to be told
  await w.t.store.asAdministrator((tx) => markAgentDaysTold(tx, first))
  expect(await agentDays()).toEqual(['2027-02-07 finance refunds/reader: 0 runs, 0 failed, $0.2'])
  await w.t.store.asAdministrator(async (tx) => markAgentDaysTold(tx, await listUntoldAgentDays(tx, 100)))
  expect(await agentDays()).toEqual([])
  const key = { runtimeId: crypto.randomUUID(), name: 'x', organization: 'x', publicKey: 'a'.repeat(43), privateKey: new Uint8Array([1]), keyId: 'k', pairedBy: 'sam', pairedAt: new Date(w.clock.at) }
  await w.t.store.asAdministrator((tx) => addStudioLink(tx, key))
  expect(await agentDays()).toHaveLength(1)
  await w.t.store.asAdministrator((tx) => deleteStudioLink(tx, key.publicKey))
  expect([await w.t.store.asAdministrator((tx) => deleteOldAgentDays(tx, '2027-02-07')), await w.t.store.asAdministrator((tx) => deleteOldAgentDays(tx, '2027-02-08'))]).toEqual([0, 1])
})

test('a program that stood still for longer than it may take counts nothing that another one has counted meanwhile', async () => {
  const noon = at('2027-02-10T12:00:00Z')
  const run = await w.newRun()
  await by(run, 'reader', '0.1', noon)
  await by(run, 'reader', '0.2', noon)
  const [read, goesOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const receiver = dayCounter()
  const slow = new Follower({
    store: w.t.store, clock: w.clock as unknown as Clock, program: 'slow', onAway: () => {}, onBack: () => {}, onGivenUp: () => {}, onError: () => {},
    receiver: { ...receiver, send: async (...given) => (read.resolve(), await goesOn.promise, await receiver.send(...given)) },
  })
  const counted = slow.sendAll()
  await read.promise
  w.clock.at = noon + 61_000
  expect(await counter('fast').sendAll()).toBe(true)
  // it is there for nobody but the one that goes on
  await by(run, 'reader', '0.4', noon + 61_000)
  goesOn.resolve()
  expect(await counted).toBe(false)
  expect([slow.isTaken, await days(), await agentDays()]).toEqual([
    false, ['2027-02-10 finance refunds: 0 started, 0 done, 0 failed, 0 canceled, 0 overdue, $0.3'], ['2027-02-10 finance refunds/reader: 0 runs, 0 failed, $0.3'],
  ])
  await counter('fast').sendAll()
  expect(await days()).toEqual(['2027-02-10 finance refunds: 0 started, 0 done, 0 failed, 0 canceled, 0 overdue, $0.7'])
})

const somebodyWaits = async () => {
  while ((await w.sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length === 0) await Bun.sleep(5)
}

test('the calls of an agent are counted while somebody pays for a question to it: one waits for the other, and nobody in a circle', async () => {
  const one = { package: 'refunds', agent: 'reader' }
  const asked = at('2027-02-09T12:00:00Z')
  await by(await w.newRun(), 'reader', '0.25', asked)
  const [holds, goesOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const pays = w.t.store.inArea('finance', async (tx) => {
    expect(await holdDueSign(tx, { ...one, now: new Date('9999-01-01') })).not.toBeNull()
    holds.resolve()
    await goesOn.promise
    await addSignCost(tx, { ...one, at: new Date(asked), costUsd: '0.5' })
  })
  await holds.promise
  const counted = counter().sendAll()
  await somebodyWaits()
  goesOn.resolve()
  await Promise.all([pays, counted])
  expect(await agentDays()).toEqual(['2027-02-09 finance refunds/reader: 0 runs, 0 failed, $0.75'])
  expect(await days()).toEqual(['2027-02-09 finance refunds: 0 started, 0 done, 0 failed, 0 canceled, 0 overdue, $0.75'])

  // and the work of the agent is judged while its day is held
  const day = '2027-02-09'
  let judged: Promise<unknown> = Promise.resolve()
  await w.sql.begin(async (theirs) => {
    await theirs`set local lock_timeout = '700ms'`
    await theirs`update studio_agent_days set version = version where area_id = 'finance' and day = ${day}::date`
    judged = w.t.store.inArea('finance', (tx) => addStudioScore(tx, { ...one, day, score: '4' }))
    await somebodyWaits()
    await theirs`update studio_days set version = version where area_id = 'finance' and day = ${day}::date`
  })
  await judged
  expect((await untold()).map(({ judged: works, scoreSum }) => [works, scoreSum])).toEqual([[1, '4']])
})
