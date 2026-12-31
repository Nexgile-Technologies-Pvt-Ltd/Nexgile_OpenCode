/**
 * Other programs follow runs and are called (OPN-2), over HTTP: two programs with one database, one of which works while the other is asked. What is
 * sent, when it is tried again and what an address may be is tested in packages/agent-runtime/src/programs; here stands what only the program can
 * show: the streams, who may read which run, and the address that the start of a run names.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { isSigned } from '@nexgile/agent-runtime/programs/testing'
import { deleteOldRunNews, listAreaEvents, listRunWebhooks, revokeAccessKey, takeRole } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { doubles, EventReader } from './event-reader.ts'
import { activate } from './orders.ts'
import { calls, type CallingWorld, callingWorld, FOLLOWS, STARTS, WORKFLOWS } from './programs-world.ts'
import { recordedRun } from './recorded-run.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

let w: CallingWorld
/** It works. */
let works: Program
/** It only answers: whatever it tells came through the database. */
let shows: Program
let shop: TestCaller
let lead: TestCaller
let olga: TestCaller
const readers = new Set<EventReader>()

beforeAll(async () => {
  w = await callingWorld((text) => text.replace('areas:\n  finance:\n', '$&    content: { own: [{ name: Code names, words: [Bluebird], then: hide }] }\n'))
  works = await w.t.start({ fetch: undefined })
  shows = await w.t.start({ fetch: undefined, parts: ({ programs }) => [programs] })
  await activate(works, WORKFLOWS)
  shop = await addKey(works, 'finance', 'operator')
  lead = await addPerson(works, 'Lena', { finance: ['finance-lead'] })
  olga = await addPerson(works, 'Olga', { finance: ['operator'] })
})
afterAll(async () => {
  await w?.t.drop()
  await w?.receiver.stop()
})
afterEach(async () => {
  for (const one of readers) one.close()
  readers.clear()
  await until('nobody has a stream', () => works.runtime.streams.count + shows.runtime.streams.count === 0)
})

const reader = (path: string, { who = shop, at = () => shows, last = null, ...more }: { who?: TestCaller; at?: () => Pick<Program, 'url'>; last?: string | null; keepsText?: boolean; pauseMs?: number } = {}): EventReader => {
  const one = new EventReader(at, who, path, more)
  one.last = last
  readers.add(one)
  return one
}
const eventsOf = (run: string) => `/api/v1/areas/finance/runs/${run}/events`
let orders = 0
async function start({ who = shop, workflow = 'returns', order = `A-${++orders}`, ...more }: { who?: TestCaller; workflow?: string; order?: string; webhook?: object; inMyName?: boolean } = {}): Promise<{ status: number; body: any; run: string }> {
  const answer = await call(works, who, 'POST', STARTS(workflow), { input: { order }, ...more })
  return { ...answer, run: answer.body.runId }
}
const questionOf = async (run: string): Promise<string> => {
  let id: string | undefined
  await until('somebody is asked', async () => (id = (await call(works, lead, 'GET', '/api/v1/areas/finance/inbox')).body.entries.find((one: any) => one.run === run)?.id) !== undefined)
  return id!
}
const answer = async (run: string) => expect((await call(works, lead, 'POST', `/api/v1/areas/finance/questions/${await questionOf(run)}/answer`, { answer: { note: 'It is broken.' } })).status).toBe(200)

/** Everything that has happened has its number: what a test sees from now on is its own. */
const quiet = async (): Promise<void> => {
  await until('all have a number', async () => ((await w.t.owner`select 1 from run_news_unnumbered limit 1`) as unknown[]).length === 0)
}

describe('one run', () => {
  test('is followed from its start to its end, over a program that does not work on it, and the answer ends with it', async () => {
    const { run } = await start({ workflow: 'asks' })
    const one = reader(eventsOf(run), { keepsText: true })
    expect(await one.open()).toBe(200)
    await until('it waits', () => one.types().includes('run.waits'))
    await answer(run)
    await one.end()
    expect(one.types()).toEqual(['run.started', 'step.started', 'run.waits', 'question.answered', 'step.done', 'step.started', 'step.done', 'run.done'])
    expect(one.events.map(({ id }) => id)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8'])
    const [, , waits, , sure] = one.events
    expect(waits!.data).toMatchObject({ for: 'question', id: expect.any(String), role: 'finance-lead', until: expect.any(String), run, number: 3, at: expect.any(String), event: { type: 'question.asked' } })
    expect(Object.keys(waits!.data).slice(0, 2)).toEqual(['for', 'id'])
    expect(sure!.data).toMatchObject({ step: 'sure', run, number: 5 })
    expect(one.raw).toStartWith('retry: 1000\n\nevent: alive\ndata: {}\n\nid: 1\nevent: run.started\ndata: {')
    expect(Object.fromEntries(['content-type', 'cache-control', 'x-accel-buffering', 'x-content-type-options'].map((name) => [name, one.headers.get(name)]))).toEqual({
      'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no', 'x-content-type-options': 'nosniff',
    })
    // whoever comes again with the last id hears that this was all, and a browser stops asking then
    expect([await one.open(), one.said]).toEqual([204, ''])
    // each event of the stream is what a page of events says
    const page = (await call(works, shop, 'GET', eventsOf(run))).body
    expect(one.events.map(({ data: { number, event } }) => ({ number, event }))).toEqual(page.events.map(({ number, event }: any) => ({ number, event })))
  })

  test('goes on behind the last id, wherever the line broke, and behind "after"', async () => {
    const { run } = await start({ workflow: 'asks' })
    const one = reader(eventsOf(run))
    await one.open()
    await until('it waits', () => one.types().includes('run.waits'))
    one.cut()
    await one.end()
    await answer(run)
    await until('it is over', async () => (await call(works, shop, 'GET', `/api/v1/areas/finance/runs/${run}`)).body.state === 'done')
    await one.stay()
    expect([one.events.map(({ id }) => id), one.times, one.status]).toEqual([['1', '2', '3', '4', '5', '6', '7', '8'], 3, 204])
    const behind = reader(`${eventsOf(run)}?after=6`)
    await behind.open()
    expect((await behind.end()).events.map(({ id }) => id)).toEqual(['7', '8'])
    // the header counts before the address: a browser opens the same address again
    const both = reader(`${eventsOf(run)}?after=1`, { last: '7' })
    await both.open()
    expect((await both.end()).events.map(({ id }) => id)).toEqual(['8'])
  })

  test('is not there for whoever may not see it, and a wrong id is said before anything begins', async () => {
    const { run } = await start()
    const statusFor = async (who: TestCaller, path = eventsOf(run), last: string | null = null) => await reader(path, { who, last }).open()
    expect(await statusFor(NOBODY)).toBe(401)
    expect(await statusFor(await addKey(works, 'sales', 'administrator'))).toBe(404)
    expect(await statusFor(await addPerson(works, 'Sue', { sales: ['administrator'] }))).toBe(404)
    expect(await statusFor(lead)).toBe(404)
    expect(await statusFor(shop, eventsOf('nothing'))).toBe(404)
    expect(await statusFor(shop, eventsOf(run).replace('finance', 'sales'))).toBe(404)
    for (const last of ['x', '-1', '1.5', '99999999999999999999', 'b41c.7']) expect([last, await statusFor(shop, eventsOf(run), last)]).toEqual([last, 400])
    expect(await statusFor(shop, `${eventsOf(run)}?after=x`)).toBe(400)
  })

  test('with 10,000 events comes whole to a reader who is slow, and the memory of the program stays small', async () => {
    const run = await recordedRun(works, { isOver: false, events: [{ type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'person', id: 'person-1' }, input: {} }, { type: 'step.started', v: 1, step: 'one', kind: 'rule' }] })
    // written by the database, because only the reading counts here
    await w.t.owner`insert into run_events select (jsonb_populate_record(e, jsonb_build_object('number', n, 'key', 'many/' || n))).* from run_events e, generate_series(3, 10000) n where e.run_id = ${run} and e.number = 2`
    await w.t.owner`update runs set state = 'canceled', ended_at = now() where id = ${run}`
    const one = reader(eventsOf(run), { pauseMs: 2 })
    const before = process.memoryUsage().rss
    await one.stay()
    expect(one.events.length).toBe(10_000)
    expect(one.events.every(({ id }, index) => id === String(index + 1))).toBe(true)
    expect(process.memoryUsage().rss - before).toBeLessThan(300 * 1_048_576)
  })
})

describe('all runs of a key', () => {
  test('come in one stream, and those of others do not', async () => {
    const other = await addKey(works, 'finance', 'builder')
    await quiet()
    const [mine, theirs, all] = [reader(FOLLOWS), reader(FOLLOWS, { who: other }), reader(`${FOLLOWS}?of=all`)]
    for (const one of [mine, theirs, all]) expect(await one.open()).toBe(200)
    const [a, b, c] = [await start(), await start({ who: other }), await start({ workflow: 'asks' })]
    await until('all of it is there', () => all.types().filter((type) => type === 'run.done').length >= 2 && all.types().includes('run.waits') && mine.types().includes('run.waits') && theirs.types().includes('run.done'))
    const runsOf = (one: EventReader) => new Set(one.events.map(({ data: { run } }) => run))
    expect([runsOf(mine), runsOf(theirs), runsOf(all)]).toEqual([new Set([a.run, c.run]), new Set([b.run]), new Set([a.run, b.run, c.run])])
    expect(mine.events.find(({ type }) => type === 'run.done')!.data).toMatchObject({ run: a.run, package: 'orders', workflow: 'returns', result: 'done' })
    expect([...mine.events, ...all.events].every(({ id }) => /^[A-Za-z0-9-]+\.\d+$/.test(id))).toBe(true)
    expect([doubles(mine.events), doubles(all.events)]).toEqual([[], []])
    await answer(c.run)
    // its end belongs to none of the tests after this one
    await until('it is over', () => mine.events.some(({ type, data }) => type === 'run.done' && data.run === c.run))
  })

  test('can be fewer: by package, workflow and event, and the place goes on over what does not fit', async () => {
    await quiet()
    const [ends, asks, none] = [reader(`${FOLLOWS}?events=run.done,run.failed`), reader(`${FOLLOWS}?workflow=asks&package=orders`), reader(`${FOLLOWS}?package=nothing`)]
    for (const one of [ends, asks, none]) await one.open()
    const [{ run }, asked] = [await start(), await start({ workflow: 'asks' })]
    await until('it is there', () => ends.types().includes('run.done') && asks.types().includes('run.waits'))
    expect([ends.types(), ends.events[0]!.data.run, new Set(asks.events.map(({ data }) => data.run)), none.events]).toEqual([['run.done'], run, new Set([asked.run]), []])
    await answer(asked.run)
    await until('the other end', () => ends.events.length === 2)
  })

  test('are read as pages too, with the same places, and "last" goes on', async () => {
    const from = (await call(shows, shop, 'GET', FOLLOWS)).body
    expect(from).toMatchObject({ events: [], more: false })
    const runs = [await start(), await start(), await start()].map(({ run }) => run)
    await until('they are over', async () => (await call(shows, shop, 'GET', `${FOLLOWS}?after=${from.last}&events=run.done`)).body.events.length === 3)
    const { events, last } = (await call(shows, shop, 'GET', `${FOLLOWS}?after=${from.last}`)).body
    expect(new Set(events.map(({ run }: any) => run))).toEqual(new Set(runs))
    const streamed = reader(`${FOLLOWS}?after=${from.last}`)
    await streamed.open()
    await until('the stream has as much', () => streamed.events.length === events.length)
    expect(streamed.events.map(({ id, type, data }) => ({ id, type, run: data.run, number: data.number }))).toEqual(events.map(({ id, type, run, number }: any) => ({ id, type, run, number })))
    expect((await call(shows, shop, 'GET', `${FOLLOWS}?after=${last}`)).body).toEqual({ events: [], last, more: false })
  })

  test('hold what other runs began for them, and tries only when they are asked for', async () => {
    const [mine, tries] = [reader(FOLLOWS), reader(`${FOLLOWS}?tries=yes`)]
    for (const one of [mine, tries]) await one.open()
    const by = { kind: 'api' as const, id: shop.id }
    const parent = await recordedRun(works, { startedBy: by, isOver: false })
    const child = await recordedRun(works, { startedBy: { kind: 'workflow', id: parent }, parentRunId: parent, subject: 'part 1' })
    const stranger = await recordedRun(works)
    await until('both are there', () => new Set(mine.events.map(({ data }) => data.run)).size === 2 && tries.events.length >= mine.events.length)
    expect(new Set(mine.events.map(({ data }) => data.run))).toEqual(new Set([parent, child]))
    expect(mine.events.some(({ data }) => data.run === stranger)).toBe(false)
  })

  test('are for a person with a role of a package only those in their name', async () => {
    const one = reader(`${FOLLOWS}?of=all`, { who: lead })
    expect(await one.open()).toBe(200)
    const [{ run }] = [await start({ workflow: 'asks' }), await start()]
    await until('somebody else sees it', async () => (await call(works, olga, 'GET', eventsOf(run))).body.events.length > 2)
    await Bun.sleep(300)
    expect(one.events).toEqual([])
    await answer(run)
  })

  test('begin again after a hole: a place that is too old, of another area, or of a database that came back from a backup is gone, and a wrong one is wrong', async () => {
    const { last } = (await call(works, shop, 'GET', FOLLOWS)).body
    const [series, position] = last.split('.')
    const at = async (after: string, as = 'application/json') => await call(works, shop, 'GET', `${FOLLOWS}?after=${encodeURIComponent(after)}`, undefined, { accept: as })
    for (const gone of [`other.${position}`, `${series}.${Number(position) + 1000}`]) for (const as of ['application/json', 'text/event-stream']) expect(await at(gone, as)).toMatchObject({ status: 410, body: { error: { code: 'gone', reason: 'events_gone', message: expect.stringContaining('older than 30 days') } } })
    for (const wrong of ['7', 'x', `${series}.`, `${series}.x`, '<b>.7', `${series}.99999999999999999999`]) expect([wrong, (await at(wrong)).status]).toEqual([wrong, 400])
    expect(await reader(FOLLOWS, { last: 'wrong' }).open()).toBe(400)
    // the numbers of 30 days ago are thrown away: whoever was away for as long hears it, and whoever comes with the newest goes on
    const { run } = await start()
    await until('it is over', async () => (await call(works, shop, 'GET', `${FOLLOWS}?after=${last}&events=run.done`)).body.events.some((one: any) => one.run === run))
    while ((await works.runtime.store.inArea('finance', (tx) => deleteOldRunNews(tx, new Date(Date.now() + 1000)))) > 0);
    const old = reader(FOLLOWS, { last })
    await old.stay()
    expect([old.status, old.events, JSON.parse(old.said).error.reason]).toEqual([410, [], 'events_gone'])
    expect(await reader(FOLLOWS).open()).toBe(200)
  })

  test('says no before it begins to a wrong word', async () => {
    for (const query of ['of=ours', 'events=run%20done', 'events=', 'tries=maybe', 'colour=red', `package=${'a'.repeat(500)}`]) expect([query, (await call(works, shop, 'GET', `${FOLLOWS}?${query}`)).status]).toEqual([query, 400])
  })
})

describe('whoever may no longer', () => {
  test('follow with a key that was revoked hears nothing more', async () => {
    const program = await w.t.start({ fetch: undefined, parts: ({ programs }) => [programs], streamTimes: { signEveryMs: 50, lookEveryMs: 100 } })
    const key = await addKey(works, 'finance', 'operator')
    const { run } = await start({ workflow: 'asks', who: key })
    const [ofRun, ofArea, ofShop] = [reader(eventsOf(run), { who: key, at: () => program }), reader(FOLLOWS, { who: key, at: () => program }), reader(FOLLOWS, { at: () => program })]
    for (const one of [ofRun, ofArea, ofShop]) await one.open()
    await until('it waits', () => ofRun.types().includes('run.waits') && ofArea.signs > 1)
    await works.runtime.store.inArea('finance', (tx) => revokeAccessKey(tx, key.id, { at: new Date(), by: 'test' }))
    await Promise.all([ofRun.end(), ofArea.end()])
    expect(program.runtime.streams.count).toBe(1)
    expect(await reader(FOLLOWS, { who: key, at: () => program }).open()).toBe(401)
    ofShop.close()
    await answer(run)
    await program.stop()
  })

  test.each(['the role was taken', 'the key was revoked'])('see the area, because %s, hears nothing of what happens 15 seconds later', async (why) => {
    const isKey = why === 'the key was revoked'
    const who = isKey ? await addKey(works, 'finance', 'operator') : await addPerson(works, 'Pat', { finance: ['operator'] })
    let isLater = false
    const { clock } = shows.runtime
    const now = clock.now.bind(clock)
    clock.now = () => new Date(now().getTime() + (isLater ? 20_000 : 0))
    const one = reader(`${FOLLOWS}?of=all`, { who })
    await one.open()
    await start()
    await until('they hear of it', () => one.types().includes('run.done'))
    await works.runtime.store.inArea('finance', async (tx) => void (isKey ? await revokeAccessKey(tx, who.id, { at: new Date(), by: 'test' }) : await takeRole(tx, { personId: who.id, role: 'operator' })))
    isLater = true
    const before = one.events.length
    await start()
    await one.end()
    clock.now = now
    expect(one.events.length).toBe(before)
  })
})

test('a program that stops ends its streams at once, and whoever comes again to another one misses nothing', async () => {
  const program = await w.t.start({ fetch: undefined, parts: ({ programs }) => [programs] })
  let at = program
  const one = reader(FOLLOWS, { at: () => at })
  const stays = one.stay()
  await until('it is open', () => one.signs > 0)
  const first = await start()
  await until('the first is there', () => one.events.some(({ type, data }) => type === 'run.done' && data.run === first.run))
  const began = performance.now()
  const stopped = program.stop()
  at = shows
  const second = await start()
  await stopped
  expect(performance.now() - began).toBeLessThan(5_000)
  await until('the second is there', () => one.events.some(({ type, data }) => type === 'run.done' && data.run === second.run))
  expect(doubles(one.events)).toEqual([])
  one.close()
  await stays
})

describe('a start that names an address', () => {
  test('is refused as long as nobody has allowed its host, and says which', async () => {
    const at = async (webhook: object) => await start({ webhook })
    expect(await at({ address: 'https://erp.acme.test/agents' })).toMatchObject({ status: 400, body: { error: { code: 'bad_request', fields: [{ field: 'webhook.address', message: expect.stringContaining('the host erp.acme.test') }] } } })
    for (const [webhook, field] of [
      [{ address: 'http://erp.acme.test/agents' }, 'webhook.address'], [{ address: 'https://otto:secret@erp.acme.test/' }, 'webhook.address'], [{ address: 'nothing' }, 'webhook.address'], [{ address: '' }, 'webhook.address'],
      [{ address: w.receiver.address(), events: ['run.started'] }, 'webhook.events.0'], [{ address: w.receiver.address(), events: [] }, 'webhook.events'], [{}, 'webhook.address'], [{ address: 7 }, 'webhook.address'],
    ] as const) expect((await at(webhook)).body.error).toMatchObject({ code: 'bad_request', fields: [{ field }] })
    expect((await at({ address: w.receiver.address(), secret: 'x' })).status).toBe(400)
  })

  test('is called for this run alone, signed with the secret of the host, and tells nobody else what the case holds', async () => {
    const { secret } = await calls(works, w.receiver, { asHost: true })
    w.receiver.got.length = 0
    const { run, status, body } = await start({ workflow: 'asks', webhook: { address: w.receiver.address('for-one') }, order: 'Ada Example' })
    expect([status, body]).toEqual([201, { runId: run, isNew: true, callsWebhook: true }])
    const other = await start()
    await until('it waits', () => w.receiver.said.includes('run.waits'))
    await answer(run)
    await until('it is over', () => w.receiver.said.includes('run.done'))
    expect(w.receiver.got.map(({ path, body: { type, data } }) => [path, type, data.run, data.number])).toEqual([['/for-one', 'run.waits', run, 3], ['/for-one', 'run.done', run, 8]])
    expect(w.receiver.got.map((got) => isSigned(got, secret, new Date()))).toEqual(['right', 'right'])
    expect(w.receiver.got.map(({ text }) => text).join()).not.toContain('Ada')
    expect(w.receiver.got[1]!.body.data.link).toBe(`https://tools.example.com/agents/areas/finance/runs/${run}`)
    expect((await call(works, shop, 'GET', `/api/v1/areas/finance/runs/${other.run}`)).status).toBe(200)
    const listed = (await call(works, olga, 'GET', `/api/v1/areas/finance/webhook-calls?run=${run}`)).body.calls
    expect(listed.map(({ event, state, status: code, address }: any) => [event, state, code, address])).toEqual([['run.done', 'sent', 200, w.receiver.address('for-one')], ['run.waits', 'sent', 200, w.receiver.address('for-one')]])
  })

  test('twice at the same moment is one run with one address, and a case that has its run says that it does not call', async () => {
    const order = 'the same'
    const both = await Promise.all([1, 2, 3].map(() => start({ order, webhook: { address: w.receiver.address('same') } })))
    expect(both.map(({ status }) => status).sort()).toEqual([200, 200, 201])
    expect(new Set(both.map(({ run }) => run)).size).toBe(1)
    expect(both.every(({ body }) => body.callsWebhook)).toBe(true)
    expect(await works.runtime.store.inArea('finance', (tx) => listRunWebhooks(tx, [both[0]!.run]))).toHaveLength(1)
    expect((await start({ order, webhook: { address: w.receiver.address('another') } })).body).toEqual({ runId: both[0]!.run, isNew: false, callsWebhook: false })
    expect((await start({ order })).body).toEqual({ runId: both[0]!.run, isNew: false })
  })

  test('hears of a run that somebody cancels, or that was held back in the middle, as soon as it is over', async () => {
    const stops = '/api/v1/areas/finance/stops'
    const [canceled, held] = [await start({ workflow: 'asks', webhook: { address: w.receiver.address('stopped') } }), await start({ workflow: 'asks', webhook: { address: w.receiver.address('stopped') } })]
    const said = (run: string): unknown[] => w.receiver.got.filter(({ path, body: { data } }) => path === '/stopped' && data.run === run).map(({ body: { type, data } }) => [type, data.result ?? data.for])
    const follows = reader(eventsOf(canceled.run))
    await until('both wait', () => said(canceled.run).length + said(held.run).length === 2)
    expect((await call(works, olga, 'POST', stops, { covers: 'run', id: canceled.run, form: 'end', reason: 'It was a mistake' })).status).toBe(201)
    expect((await follows.open(), await follows.end()).events.at(-1)).toMatchObject({ type: 'run.failed', data: { result: 'canceled' } })
    await until('it is told', () => said(canceled.run).length === 2)
    expect(said(canceled.run)).toEqual([['run.waits', 'question'], ['run.failed', 'canceled']])

    // a stop holds the work back, and neither the stream nor the calls
    const { stop } = (await call(works, olga, 'POST', stops, { covers: 'area', form: 'pause', reason: 'Odd amounts' })).body
    const others = reader(eventsOf(held.run))
    await others.open()
    await until('it follows', () => others.types().includes('run.waits'))
    await answer(held.run)
    await Bun.sleep(500)
    expect([said(held.run), others.types().includes('run.done')]).toEqual([[['run.waits', 'question']], false])
    expect((await call(works, olga, 'DELETE', `${stops}/${stop.stopId}`, { reason: 'They are right' })).status).toBe(204)
    expect((await others.end()).types().at(-1)).toBe('run.done')
    await until('it is told', () => said(held.run).length === 2)
    expect(said(held.run)[1]).toEqual(['run.done', 'done'])
  })

  test('starts nothing when it is refused, or when its host is taken away in between', async () => {
    const [host] = (await works.runtime.programs.webhooks.list('finance')).filter(({ kind }) => kind === 'host')
    const { forRun } = works.runtime.programs.webhooks
    const desk = works.runtime.programs.webhooks
    desk.forRun = async (area, given) => {
      const taken = await forRun.call(desk, area, given)
      await desk.remove(area, host!.id, { reason: 'Not any more', actor: { kind: 'person', id: olga.id } })
      return taken
    }
    const refused = await start({ order: 'in between', webhook: { address: w.receiver.address() } })
    desk.forRun = forRun
    expect(refused).toMatchObject({ status: 400, body: { error: { fields: [{ field: 'webhook.address' }] } } })
    expect((await start({ order: 'in between' })).body.isNew).toBe(true)
  })
})

test('a value that a content rule hides is in no call and in no stream, also when the call brings what the run brought out', async () => {
  await calls(works, w.receiver, { path: 'with-output', workflows: ['orders.tells'], withOutput: true })
  const all = reader(FOLLOWS, { keepsText: true })
  await all.open()
  w.receiver.got.length = 0
  const { body: { runId: run } } = await call(works, shop, 'POST', STARTS('tells'), { input: { order: 'A-hidden', note: 'It is for Bluebird.' } })
  await until('it is told', () => w.receiver.got.length === 1 && all.types().includes('run.done'))
  const [{ body, text }] = w.receiver.got as [(typeof w.receiver.got)[0]]
  expect([body.data.run, body.data.case, body.data.output]).toEqual([run, 'A-hidden', { told: expect.stringMatching(/^It is for \[.+\]\.$/) }])
  expect(`${text}${all.raw}`).not.toContain('Bluebird')
  const [{ rows }] = (await w.t.owner`select count(*)::int as rows from webhook_calls c where c::text ilike '%bluebird%'`) as [{ rows: number }]
  expect(rows).toBe(0)
})

describe('for administrators', () => {
  let ada: TestCaller
  beforeAll(async () => {
    ada = await addPerson(works, 'Ada', { finance: ['administrator'] })
  })
  const HOOKS = '/api/v1/areas/finance/webhooks'
  const ask = (method: string, path: string, body?: unknown, who = ada) => call(works, who, method, path, body)
  const WHAT = { events: ['run.done'], workflows: null, withOutput: false, reason: 'The ERP books it.' }

  test('an address is added, tested, changed, switched off and on, gets another secret, and is removed, and the record says who did it and why', async () => {
    const address = w.receiver.address('whole-way')
    const { status, body: { id, secret } } = await ask('POST', HOOKS, { address, ...WHAT, secret: null })
    expect([status, secret]).toEqual([201, expect.stringMatching(/^whsec_[A-Za-z0-9+/]{43}=$/)])
    const row = async () => (await ask('GET', HOOKS)).body.webhooks.find((one: any) => one.id === id)
    expect(await row()).toMatchObject({ kind: 'address', address, events: ['run.done'], workflows: null, withOutput: false, version: 1, addedBy: 'Ada', secret: { source: 'stored', reference: null, oldUntil: null }, off: null, waiting: 0, last: null })
    expect(JSON.stringify(await ask('GET', HOOKS))).not.toContain(secret)
    w.receiver.got.length = 0
    expect(await ask('POST', `${HOOKS}/${id}/test`, {})).toMatchObject({ status: 200, body: { taken: true, status: 200, code: null, tookMs: expect.any(Number) } })
    expect([w.receiver.said, isSigned(w.receiver.got[0]!, secret, new Date())]).toEqual([['test'], 'right'])
    w.receiver.says = 503
    expect((await ask('POST', `${HOOKS}/${id}/test`, {})).body).toMatchObject({ taken: false, status: 503, code: 'answer' })
    w.receiver.says = 200
    expect(await ask('PUT', `${HOOKS}/${id}`, { ...WHAT, events: ['run.done', 'run.failed'], workflows: ['orders.returns'], seen: 1 })).toMatchObject({ status: 200, body: { id, secret: null } })
    // somebody else has the page from before
    expect(await ask('PUT', `${HOOKS}/${id}`, { ...WHAT, seen: 1 })).toMatchObject({ status: 409, body: { error: { code: 'conflict', reason: 'changed' } } })
    const { version } = await row()
    expect((await ask('POST', `${HOOKS}/${id}/switch`, { on: false, seen: version, reason: 'The ERP moves.' })).status).toBe(200)
    expect((await row()).off).toEqual({ since: expect.any(String), why: 'person' })
    expect((await ask('POST', `${HOOKS}/${id}/switch`, { on: true, seen: (await row()).version, reason: 'It is back.' })).status).toBe(200)
    const renewed = (await ask('POST', `${HOOKS}/${id}/secret`, { secret: null, seen: (await row()).version, reason: 'Somebody left.' })).body.secret
    expect(renewed).not.toBe(secret)
    const { run } = await start()
    // a call about a run of the test before can still be on its way
    const ofRun = () => w.receiver.got.filter(({ body }) => body.data.run === run)
    await until('it is called', () => ofRun().length > 0)
    const [got] = ofRun()
    expect([got!.body.type, isSigned(got!, secret, new Date()), isSigned(got!, renewed, new Date())]).toEqual(['run.done', 'right', 'right'])
    const callOf = async () => (await ask('GET', `/api/v1/areas/finance/webhook-calls?webhook=${id}&run=${run}`)).body.calls[0]
    // the receiver has it a moment before its answer is written down
    await until('its answer is written down', async () => (await callOf()).state !== 'waits')
    const sent = await callOf()
    expect(sent).toMatchObject({ event: 'run.done', state: 'sent', status: 200, tries: 1, canSendAgain: true })
    expect((await ask('POST', `/api/v1/areas/finance/webhook-calls/${sent.id}/again`, {}, olga)).status).toBe(200)
    await until('it comes again', () => ofRun().length === 2)
    expect(ofRun()[1]!.id).toBe(got!.id)
    expect((await ask('POST', `${HOOKS}/${id}/remove`, { reason: 'The ERP is gone.' })).status).toBe(200)
    expect(await row()).toBeUndefined()
    const said = JSON.stringify(await works.runtime.store.inArea('finance', (tx) => listAreaEvents(tx)))
    for (const type of ['webhook.added', 'webhook.changed', 'webhook.switched_off', 'webhook.switched_on', 'webhook.secret_renewed', 'webhook.tested', 'webhook.sent_again', 'webhook.removed']) expect(said).toContain(type)
    expect(said).toContain('The ERP is gone.')
    expect(said).not.toContain(secret.slice(6))
  })

  test('each wrong field is named, and nothing is written', async () => {
    const wrong = async (body: object, path = HOOKS) => {
      const { status, body: { error } } = await ask('POST', path, body)
      return [status, error.fields?.[0]?.field ?? error.message]
    }
    const right = { address: 'https://erp.acme.test/agents', ...WHAT, secret: null }
    const before = (await ask('GET', HOOKS)).body.webhooks.length
    expect(await wrong({})).toEqual([400, 'address'])
    expect(await wrong({ ...right, address: 'http://erp.acme.test/' })).toEqual([400, 'address'])
    expect(await wrong({ ...right, address: 'https://127.0.0.1/' })).toEqual([400, 'address'])
    expect(await wrong({ ...right, address: 'https://169.254.169.254/latest' })).toEqual([400, 'address'])
    expect(await wrong({ ...right, address: 'https://[::1]/' })).toEqual([400, 'address'])
    expect(await wrong({ ...right, address: `https://erp.acme.test/${'a'.repeat(3000)}` })).toEqual([400, 'address'])
    expect(await wrong({ ...right, events: [] })).toEqual([400, 'events'])
    expect(await wrong({ ...right, events: ['run.ended'] })).toEqual([400, 'events.0'])
    expect(await wrong({ ...right, workflows: ['returns'] })).toEqual([400, 'workflows.0'])
    expect(await wrong({ ...right, reason: ' ' })).toEqual([400, 'reason'])
    expect(await wrong({ ...right, secret: { service: 'env', reference: 'X' } })).toEqual([400, 'secret.service'])
    expect(await wrong({ ...right, secret: 'whsec_x' })).toEqual([400, 'secret'])
    expect((await wrong({ ...right, colour: 'red' }))[0]).toBe(400)
    expect(await wrong({ host: 'https://erp.acme.test/x', secret: null, reason: 'x y' }, `${HOOKS}/hosts`)).toEqual([400, 'host'])
    expect((await ask('GET', HOOKS)).body.webhooks.length).toBe(before)
    for (const deed of ['switch', 'secret', 'remove', 'test']) expect((await ask('POST', `${HOOKS}/nothing/${deed}`, { switch: { on: true, seen: 1, reason: 'x y' }, secret: { secret: null, seen: 1, reason: 'x y' }, remove: { reason: 'x y' }, test: {} }[deed])).status).toBe(404)
    expect((await ask('POST', '/api/v1/areas/finance/webhook-calls/nothing/again', {})).status).toBe(404)
  })

  test('the same address twice at the same moment is there once', async () => {
    const all = await Promise.all([1, 2, 3].map(() => ask('POST', HOOKS, { address: w.receiver.address('double'), ...WHAT, secret: null })))
    expect(all.map(({ status }) => status).sort()).toEqual([201, 409, 409])
    expect(all.find(({ status }) => status === 409)!.body.error.reason).toBe('there_already')
  })

  test('a list of 1,000 calls comes in pages, each once', async () => {
    const { id } = await calls(works, w.receiver, { path: 'many', workflows: ['orders.nothing'] })
    const run = await recordedRun(works)
    await w.t.owner`insert into webhook_calls (area_id, id, webhook_id, run_id, number, event, created_at, since, state, ended_at, tries, status, tried_at, took_ms) select 'finance', 'call_many_' || n, ${id}, ${run}, n, 'run.done', now() - n * interval '1 second', now(), 'sent', now(), 1, 200, now(), 12 from generate_series(1, 1000) n`
    const seen: string[] = []
    let before = ''
    for (;;) {
      const began = performance.now()
      const { calls: page, next } = (await ask('GET', `/api/v1/areas/finance/webhook-calls?webhook=${id}&limit=100${before && `&before=${encodeURIComponent(before)}`}`)).body
      expect(performance.now() - began).toBeLessThan(500)
      seen.push(...page.map((one: any) => one.id))
      if (next === null) break
      before = next
    }
    expect([seen.length, new Set(seen).size, seen[0]]).toEqual([1000, 1000, 'call_many_1'])
  })
})

test('where the part is off nothing is noted, the pages of events are what they were, and a start cannot name an address', async () => {
  const off = await w.t.start({ fetch: undefined, parts: () => [] }, w.t.settings((text) => text.replaceAll('features: [programs]', 'features: []'), ['programs']))
  const { run } = await start()
  await until('it is over', async () => (await call(works, shop, 'GET', `/api/v1/areas/finance/runs/${run}`)).body.state === 'done')
  // with the words of a browser that wants a stream: it was never told one, and gets the page
  const page = await call(off, shop, 'GET', eventsOf(run), undefined, { accept: 'text/event-stream' })
  expect([page.status, page.headers.get('content-type'), page.body.events.length]).toEqual([200, 'application/json;charset=utf-8', 4])
  expect((await call(off, shop, 'GET', FOLLOWS)).status).toBe(404)
  expect(await call(off, shop, 'POST', STARTS(), { input: { order: 'off' }, webhook: { address: 'https://erp.acme.test/' } })).toMatchObject({ status: 400, body: { error: { fields: [{ field: 'webhook', message: expect.stringContaining('"programs"') }] } } })
  await off.stop()
})
