/**
 * An answer that people read while the model writes it (#1984), over HTTP: the example "helpdesk" in two programs with one database. One of them
 * works, and the pages are connected to the other one. What an event says is tested in packages/agent-runtime/src/conversations; here stands
 * what only the programs can show: the stream itself, who may open it, how many there may be, and what happens when one of them stops.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { endSignIn } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addKey, addPerson, call } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, type Says, Talker, type Took, wordsOf } from './helpdesk.ts'
import { TalkWindow } from './talk-window.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(30_000)

const world = new HelpdeskWorld()
let t: TestInstallation
let works: Program
/** It has no engine, so it only shows. */
let shows: Program
let mia: Talker
let tom: Talker
let olga: Talker
const windows = new Set<TalkWindow>()

beforeAll(async () => {
  t = await createInstallation(world.settings)
  works = await t.start({ fetch: world.fetch })
  await helpdeskIn(works, { change: { 'agents/refunds.yaml': ['amount: "0.20"', 'amount: "1.00"'] } })
  shows = await another()
  const talker = async (name: string, ...roles: string[]) => new Talker(() => works, await addPerson(works, name, { finance: roles }))
  ;[mia, tom, olga] = await Promise.all([talker('Mia', 'employee'), talker('Tom', 'employee'), talker('Olga', 'operator')])
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  world.script = () => 'Good morning.'
})
afterEach(async () => {
  for (const one of windows) one.close()
  windows.clear()
  await until('nobody has a stream', async () => works.runtime.streams.count + shows.runtime.streams.count === 0)
  expect(t.lines.filter(({ event, level }) => level !== 'info' && String(event).startsWith('conversation')).map(({ event }) => event)).toEqual([])
})

const another = (streamTimes = {}) => t.start({ fetch: world.fetch, parts: ({ conversations }) => [conversations], streamTimes })
const pathOf = ({ conversation }: Pick<Took, 'conversation'>, more = '') => `/api/v1/areas/finance/conversations/${conversation}${more}`
function windowOn(took: Pick<Took, 'conversation'>, { at = () => shows, who = mia }: { at?: () => Pick<Program, 'url'>; who?: Talker } = {}): TalkWindow {
  const one = new TalkWindow(at, who.who, pathOf(took, '/events'))
  windows.add(one)
  return one
}
const over = (one: TalkWindow, turn = 1) => until('the answer has its end', async () => one.isOver(turn))
const stop = (took: Took, at = works, body: unknown = {}) => call(at, mia.who, 'POST', pathOf(took, '/stop'), body)
const LONG = 'The invoice INV-1 was paid on 4 January, and the money arrives within three days at the account that you gave us.'
const words = (text: string): string[] => text.match(/\S+\s*/g)!
const forever = () => new Promise(() => {})

test('the first word is there in less than a second, at the program that does not work on it, and the answer grows', async () => {
  let saidAt = 0
  world.script = () => ({ pieces: [() => void (saidAt = performance.now()), ...words(LONG)], everyMs: 60 })
  const took = await mia.begin('Is INV-1 paid?')
  const page = windowOn(took)
  expect(await page.open()).toBe(200)
  await until('the first word', async () => page.text() !== '')
  expect(performance.now() - saidAt).toBeLessThan(1_000)
  await over(page)
  const answer = await mia.answer(took)
  expect([page.text(), wordsOf(answer)]).toEqual([LONG, LONG])
  expect(page.types()).toEqual(['turn.began', 'turn.ended answered'])
  expect(page.seen.get(1)!.length).toBeGreaterThan(8)
  // the run says when the person saw it, which is long before the end of the answer (SEE-1)
  await until('the run is over', async () => (await t.owner`select first_word_ms from run_facts where run_id = ${took.run} and state = 'done'`).length === 1)
  const [seen] = await t.owner<Array<{ shown: number; answered: number; run: number }>>`
    select (extract(epoch from first_shown_at - said_at) * 1000)::float8 as shown, (extract(epoch from answered_at - said_at) * 1000)::float8 as answered, first_word_ms::float8 as run
    from conversation_turns join run_facts using (area_id, run_id) where run_id = ${took.run}`
  expect(Math.abs(seen!.run - seen!.shown)).toBeLessThanOrEqual(1)
  expect(seen!.answered - seen!.shown).toBeGreaterThan(60 * 5)
  const { headers } = page.response!
  expect(Object.fromEntries(['content-type', 'cache-control', 'x-accel-buffering', 'x-content-type-options', 'content-encoding'].map((name) => [name, headers.get(name)]))).toEqual({
    'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no', 'x-content-type-options': 'nosniff', 'content-encoding': null,
  })
  // a page that sees no event at once knows that something on the way holds them back
  expect(page.raw).toStartWith('retry: 1000\n\nevent: alive\ndata: {}\n\n')
})

test('a card in three pieces is in no byte that leaves the program', async () => {
  world.script = () => ({ pieces: ['It was paid with 4006 73', '46 9252 ', '3202', ' yesterday, and nobody', ' else knows it.'], everyMs: 70 })
  const took = await mia.begin('How was it paid?')
  const [page, asked] = [windowOn(took), [] as string[]]
  await page.open()
  while (!page.isOver()) {
    for (const path of ['/events?as=list', '/messages']) asked.push(JSON.stringify((await call(shows, mia.who, 'GET', pathOf(took, path))).body))
    await Bun.sleep(10)
  }
  expect(page.text()).toMatch(/^It was paid with \[card 1 [a-z]{5}\] yesterday, and nobody else knows it\.$/)
  for (const text of [page.raw, ...asked]) expect(text).not.toMatch(/4006|7346|9252|3202/)
  for (const text of page.seen.get(1)!) expect(text).not.toMatch(/\[(?!card 1 [a-z]{5}\])/)
})

test('a page that was cut off for a while goes on behind the last event that it saw, also at another program, and so does one that asks again and again', async () => {
  world.script = () => ({ pieces: words(LONG), everyMs: 80 })
  const took = await mia.begin('Is INV-1 paid?')
  let at = shows
  const page = windowOn(took, { at: () => at })
  await page.open()
  await until('some words', async () => page.text().length > 10)
  page.cut()
  await Bun.sleep(500)
  at = works
  await page.open()
  await until('more words', async () => page.text().length > 50)
  page.cut()
  at = shows
  await page.open()
  await over(page)
  expect([page.text(), page.types()]).toEqual([LONG, ['turn.began', 'turn.ended answered']])

  let [text, last] = ['', 0]
  const list = await call(shows, mia.who, 'GET', pathOf(took, `/events?as=list&after=${last}`))
  for (const { type, from, text: more } of list.body.events) if (type === 'text') text = text.slice(0, from) + more
  expect([text, list.body.last]).toEqual([LONG, (await mia.ask('GET', `/conversations/${took.conversation}/messages`)).body.events])
  last = list.body.last
  expect((await call(shows, mia.who, 'GET', pathOf(took, `/events?as=list&after=${last}`))).body).toEqual({ events: [], last })
  // what the browser sends after a cut counts before what stands in the address
  const again = new TalkWindow(() => shows, { ...mia.who, headers: { ...mia.who.headers, 'last-event-id': String(last - 1) } }, pathOf(took, '/events'))
  windows.add(again)
  await again.open('?after=0')
  await over(again)
  expect(again.events.filter(({ type }) => type !== 'state')).toEqual([{ type: 'turn.ended', number: last, turn: 1, state: 'answered' }])
})

describe('stop', () => {
  test('at the other program: the words end at once, what was shown stays, what it has cost is counted, and the next message is answered at once', async () => {
    world.script = ({ asked }) => (asked.length === 1 ? { pieces: [...words(LONG).slice(0, 7), forever] } : 'It is.')
    const took = await mia.begin('Is INV-1 paid?')
    const pages = [windowOn(took), windowOn(took, { at: () => works })]
    for (const page of pages) await page.open()
    await until('the words', async () => pages.every((page) => page.text() === 'The invoice INV-1 was paid on'))
    const began = performance.now()
    expect(await stop(took, shows)).toMatchObject({ status: 200, body: { turns: [1] } })
    await Promise.all(pages.map((page) => over(page)))
    expect(performance.now() - began).toBeLessThan(500)
    const next = await mia.send(took, 'And INV-2?')
    expect(wordsOf(await mia.answer(next))).toBe('It is.')
    expect(performance.now() - began).toBeLessThan(3_000)
    const stopped = await mia.answer(took)
    expect([stopped.state, wordsOf(stopped), stopped.canTryAgain, stopped.problem]).toEqual(['stopped', 'The invoice INV-1 was paid on', false, null])
    await until('the run is over', async () => (await mia.answer(took)).tokens > 0)
    expect(Number((await mia.answer(took)).costUsd)).toBeGreaterThan(0)
    expect(pages[0]!.types()).toEqual(['turn.began', 'turn.ended stopped', 'turn.began', 'turn.ended answered'])
    expect((await stop(took)).body).toEqual({ turns: [] })
  })

  test('for one that waits for an approval, by its number, and an approval that comes later books nothing', async () => {
    world.script = ({ answers }): Says => (answers.length === 0 ? { tool: 'get-invoice', input: { invoiceId: 'INV-2' } } : { tool: 'book-refund', input: { invoiceId: 'INV-2', amount: '10.00' } })
    const took = await mia.begin('Please pay INV-2 back.')
    const page = windowOn(took)
    await page.open()
    await until('somebody is asked', async () => page.types().includes('approval open'))
    const { id } = page.events.find(({ type }) => type === 'approval')!
    // without its number it stays: nothing works on it
    expect((await stop(took)).body).toEqual({ turns: [] })
    expect((await stop(took, works, { turn: 1 })).body).toEqual({ turns: [1] })
    await over(page)
    expect(await mia.ask('POST', `/approvals/${id}/decide`, { answer: 'yes' })).toMatchObject({ body: { approval: { state: 'withdrawn', decisions: [], endedReason: 'The person who asked has stopped the answer.' } } })
    expect(world.refunds).toEqual([])
    expect(page.types()).toEqual(['turn.began', 'tool.began', 'tool.ended done', 'tool.began', 'approval open', 'turn.ended stopped'])
  })

  test('says what is wrong with the request', async () => {
    const took = await mia.begin('One')
    for (const [body, field] of [[{ turn: 0 }, 'turn'], [{ turn: '1' }, 'turn'], [{ turn: 1.5 }, 'turn'], [{ all: true }, 'all'], [[], 'body']] as const) {
      const { status, body: answer } = await stop(took, works, body)
      expect([body, status]).toEqual([body, 400])
      expect(answer.error.message).toContain(field)
    }
    expect((await call(works, mia.who, 'GET', pathOf(took, '/events?after=-1'))).body.error.message).toContain('after')
    expect((await call(works, mia.who, 'GET', pathOf(took, '/events?as=socket'))).body.error.message).toContain('as')
    await mia.answer(took)
  })
})

describe('who may open it', () => {
  test('nobody else, and they hear nothing before that', async () => {
    const took = await mia.begin('One')
    const lena = new Talker(() => works, await addPerson(works, 'Lena', { sales: ['employee'] }))
    const seen = async (who: Talker, path: string, more?: string) => {
      const page = windowOn({ conversation: path }, { who })
      return [await page.open(more), page.raw.includes('alive')]
    }
    for (const who of [tom, olga, lena]) expect(await seen(who, took.conversation)).toEqual([404, false])
    expect(await seen(mia, crypto.randomUUID())).toEqual([404, false])
    for (const who of [tom, olga, lena]) expect((await call(works, who.who, 'POST', pathOf(took, '/stop'), {})).status).toBe(404)
    const key = await addKey(works, 'finance', 'operator')
    expect((await call(works, key, 'GET', pathOf(took, '/events'))).status).toBe(403)
    expect((await call(works, { id: '', headers: {} }, 'GET', pathOf(took, '/events'))).status).toBe(401)
    // that there is an area is no news for somebody who has a role in it alone
    const [strange, unknown] = await Promise.all(['finance', 'nowhere'].map((area) => call(works, lena.who, 'GET', `/api/v1/areas/${area}/conversations/${took.conversation}/events`)))
    expect(strange!.body.error.message).toBe(unknown!.body.error.message)
    await mia.answer(took)
  })

  test('who signs out in another window hears nothing more, and who stays signed in does', async () => {
    const quick = await another({ signEveryMs: 40, lookEveryMs: 80 })
    const sam = new Talker(() => works, await addPerson(works, 'Sam', { finance: ['employee'] }))
    const [his, hers] = [windowOn(await sam.begin('One'), { at: () => quick, who: sam }), windowOn(await mia.begin('One'), { at: () => quick })]
    await Promise.all([his.open(), hers.open()])
    await until('signs of life', async () => his.signs > 5 && hers.signs > 5)
    await works.runtime.store.asAdministrator((tx) => endSignIn(tx, `sign-in-${sam.who.id}`, new Date()))
    await until('his stream is over', async () => his.response === null)
    expect(await his.open()).toBe(401)
    const { signs } = hers
    await until('hers goes on', async () => hers.signs > signs + 5)
    await quick.stop()
  })

  test('a person has so many of them at once and no more, and one that was closed makes room', async () => {
    const took = await mia.begin('One')
    const pages = Array.from({ length: 21 }, () => windowOn(took))
    const last = pages.pop()!
    for (const page of pages) expect(await page.open()).toBe(200)
    expect([await last.open(), JSON.parse(last.raw).error]).toMatchObject([429, { code: 'too_many', reason: 'too_many_streams' }])
    const theirs = windowOn(await tom.begin('One'), { who: tom })
    expect(await theirs.open()).toBe(200)
    pages[0]!.close()
    await until('it is gone', async () => shows.runtime.streams.count === 20)
    last.raw = ''
    expect(await last.open()).toBe(200)
  })

  test('a request for its head alone leaves nothing open', async () => {
    const took = await mia.begin('One')
    const response = await fetch(`${shows.url}${pathOf(took, '/events')}`, { method: 'HEAD', headers: mia.who.headers })
    expect([response.status, response.headers.get('content-type'), shows.runtime.streams.count]).toEqual([200, 'text/event-stream; charset=utf-8', 0])
  })
})

describe('an end that is none of the conversation', () => {
  test('after some minutes the stream ends, and the browser that comes back misses nothing', async () => {
    const quick = await another({ signEveryMs: 50, longestMs: 200 })
    world.script = () => ({ pieces: words(LONG), everyMs: 60 })
    const took = await mia.begin('Is INV-1 paid?')
    const page = windowOn(took, { at: () => quick })
    void page.stay()
    await over(page)
    expect([page.text(), page.types()]).toEqual([LONG, ['turn.began', 'turn.ended answered']])
    expect(page.times).toBeGreaterThan(2)
    page.close()
    await quick.stop()
  })

  test('the program that it is connected to is stopped: it goes on at the other one, and the stop does not wait for it', async () => {
    const goes = await another()
    let at = goes
    world.script = () => ({ pieces: words(LONG), everyMs: 60 })
    const took = await mia.begin('Is INV-1 paid?')
    const page = windowOn(took, { at: () => at })
    void page.stay()
    await until('some words', async () => page.text().length > 10)
    const began = performance.now()
    const stopped = goes.stop()
    // it still answers for whoever comes back to it before the way leads to another one
    await until('it was sent away', async () => page.times > 1)
    at = shows
    await stopped
    expect(performance.now() - began).toBeLessThan(2_000)
    await over(page)
    expect([page.text(), page.types()]).toEqual([LONG, ['turn.began', 'turn.ended answered']])
    page.close()
  })
})

describe('when something fails', () => {
  test('the model breaks off behind the first words: they stay, and the person lets it try again', async () => {
    let count = 0
    world.script = () => (count++ === 0 ? { pieces: words('It is paid, and the money'), everyMs: 60, breaks: true } : { pieces: words('It is paid. The money comes tomorrow.'), everyMs: 20 })
    const took = await mia.begin('Is INV-1 paid?')
    const page = windowOn(took)
    await page.open()
    await over(page)
    expect(page.events.at(-1)).toMatchObject({ type: 'turn.failed', canTryAgain: true, problem: { code: 'model_away' } })
    const failed = await mia.answer(took)
    expect([failed.state, wordsOf(failed), failed.canTryAgain, count]).toEqual(['failed', page.text(), true, 1])
    expect('It is paid, and the money').toStartWith(page.text())
    expect((await mia.ask('POST', `/conversations/${took.conversation}/again`)).status).toBe(200)
    await until('it is answered', async () => page.types().includes('turn.ended answered'))
    expect([page.text(), wordsOf(await mia.answer(took)), count]).toEqual(['It is paid. The money comes tomorrow.', 'It is paid. The money comes tomorrow.', 2])
  })

  test('somebody stops the agents of the area: the page says that it is held, and it goes on when the stop is taken away', async () => {
    world.script = ({ answers }) => (answers.length === 0 ? { pieces: ['Let me look. '], tool: { tool: 'get-invoice', input: { invoiceId: 'INV-1' } } } : { pieces: words('It is paid.'), everyMs: 20 })
    const { body: { stop: held } } = await olga.ask('POST', '/stops', { covers: 'area', form: 'pause', reason: 'For a test' })
    const took = await mia.begin('Is INV-1 paid?')
    const page = windowOn(took)
    await page.open()
    await until('it is held', async () => page.events.some(({ type, state }) => type === 'state' && state === 'held'))
    expect(page.text()).toBe('')
    expect((await olga.ask('DELETE', `/stops/${held.stopId}`, { reason: 'The test is over' })).status).toBeLessThan(300)
    await over(page)
    expect(page.text()).toBe('Let me look.\n\nIt is paid.')
    expect(page.types()).toEqual(['turn.began', 'tool.began', 'tool.ended done', 'turn.ended answered'])
  })
})

test('where nobody talks with agents there is no such address, and the program does nothing for it', async () => {
  const listens = async () => ((await t.owner`select count(*)::int as n from pg_stat_activity where application_name = 'agent-conversations' and datname = current_database()`) as [{ n: number }])[0].n
  await until('both programs listen', async () => (await listens()) === 2)
  const off = await t.start({ fetch: world.fetch, parts: ({ conversations }) => [conversations] }, t.settings((text) => text.replace(/^ *features: .*\n/gm, ''), 'as-written'))
  for (const [method, path, body] of [['GET', '/events'], ['POST', '/stop', {}]] as const) expect((await call(off, mia.who, method, pathOf({ conversation: 'any' }, path), body)).status).toBe(404)
  // it would begin to listen a moment after its start
  await Bun.sleep(500)
  expect(await listens()).toBe(2)
  await off.stop()
})
