/**
 * What is new in a document system is in the answers within minutes (KNW-7, #2161), on a real PostgreSQL against the made-up systems of `infra/dev`, which send notices as the real
 * ones do: how they are asked for, what one does, how they end, and what happens without them.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { FakeNotice } from '../../../../../infra/dev/webhooks.ts'
import { createSealer } from '../../content-checks/seal.ts'
import { KEYS, RULES } from '../../knowledge-bases/__tests__/world.ts'
import type { Asker } from '../../knowledge-bases/index.ts'
import { dropChannel, endReading, openReading } from '../../store/index.ts'
import { NoticeDoor } from '../index.ts'
import { ADA, AREA, arrivesAt, BASE, DAY, EDDIE, HOUR, type Library, OLGA, RUNTIME, type Site, SVEN, type ThereWorld, thereWorld } from './there-world.ts'

setDefaultTimeout(60_000)
const MINUTE = 60_000
let w: ThereWorld
let site: Site
let docs: Library
beforeEach(async () => {
  w = await thereWorld({ news: true })
  // a minute past the hour, so that the schedule of an hour comes when the test says
  w.later(HOUR + MINUTE - (w.clock.now().getTime() % HOUR))
  site = w.site()
  docs = site.library('Documents')
  site.siteGroup('IT Service Visitors', [w.people.sven, w.people.eddie, w.people.olga])
  docs.addFile('VPN.md', guide('the way into the office'))
})
afterEach(() => w?.drop())

const guide = (about: string) => `# ${about}\n\nHow somebody sets up a laptop: ${about}.\n`
const library = (...folder: string[]) => w.add('microsoft', ['IT Service', 'Documents', ...folder])
const news = async (id: string) => (await w.source(id)).news!
const readings = (id: string) => w.sources.readings(AREA, OLGA, BASE, id, { limit: 100 })
const cameIn = (id: string, who: Asker = OLGA) => w.sources.cameIn(AREA, who, BASE, id, { limit: 100 })
const paths = () => w.docs.server.seen.map(({ method, path }) => `${method} ${path.split('?')[0]}`)
const subscriptions = () => w.docs.graph.notices.all()
/** Minutes in which the programs do whatever is due. */
async function pass(minutes: number): Promise<void> {
  for (let i = 0; i < minutes; i++) {
    // what has happened so far was a minute ago
    for (const { notices } of [w.docs.graph, w.docs.google]) await notices.post.settled()
    w.later(MINUTE)
    await w.settle()
  }
}
/** A word of its own for each number: the search looks for words, and `12` is in many texts. */
const word = (i: number) => `zu${[...String(i).padStart(3, '0')].map((digit) => 'bdfgklmnpr'[Number(digit)]).join('a')}`
/** The text that fits best. The search finds words that are only alike, too. */
const best = async (question: string, base = BASE) => (await w.searching.search(AREA, SVEN, base, { question, by: 'words' })).parts[0]?.text ?? ''
/** The last notice that Microsoft has sent, to be sent once more or with something else in it. */
const last = (): FakeNotice => w.docs.graph.notices.post.sent.findLast(({ body }) => body !== '')!
const changed = (notice: FakeNotice, more: object, url = notice.url): FakeNotice => ({ ...notice, url, body: JSON.stringify({ value: (JSON.parse(notice.body) as { value: object[] }).value.map((one) => ({ ...one, ...more })) }) })

describe('SharePoint sends notices', () => {
  test('a source is asked for, a change is found within two minutes, and nobody asks in between', async () => {
    const source = await library()
    await w.settle()
    expect(await news(source.id)).toMatchObject({ state: 'arrive', why: null, address: 'https://runtime.example.com/api/v1/notices/sharepoint', noticeAt: null, taken: 0, refused: 0, lookAt: null })
    expect(subscriptions()).toMatchObject([{ changeType: 'updated', tellsRights: true }])
    w.docs.server.forget()
    await pass(20)
    expect(paths()).toEqual([])
    docs.change('VPN.md', guide('the detour into the office'))
    await pass(1)
    expect(await w.finds(SVEN, 'detour')).toEqual(['VPN'])
    expect((await readings(source.id)).map(({ because, heard, counts }) => [because, heard, counts])).toEqual([['notice', 1, { changed: 1 }], [null, 0, { new: 1 }]])
    const now = await news(source.id)
    expect(now).toMatchObject({ state: 'arrive', taken: 1 })
    expect(w.clock.now().getTime() - now.noticeAt!.getTime()).toBeLessThan(2 * MINUTE)
    const [first] = await cameIn(source.id)
    expect(first).toMatchObject({ title: 'VPN', what: 'put', because: 'notice' })
    expect(first!.foundAfterMs).toBeLessThan(2 * MINUTE)
  })

  test('what is new, what has another name and place, and what is gone', async () => {
    docs.addFile('Guides/Printer.md', guide('the printer'))
    const source = await library()
    await w.settle()
    docs.addFile('Guides/Screen.md', guide('the screen'))
    docs.rename('Guides/Printer.md', 'Scanner.md')
    docs.move('VPN.md', 'Old')
    await pass(1)
    expect(await w.finds(SVEN, 'laptop')).toEqual(['Scanner', 'Screen', 'VPN'])
    docs.remove('Guides')
    await pass(1)
    expect(await w.finds(SVEN, 'laptop')).toEqual(['VPN'])
    expect((await cameIn(source.id)).map(({ what, because }) => [what, because])).toEqual([['remove', 'notice'], ['put', 'notice']])
  })

  test('a folder that gets another name, or goes to another place, is read as before', async () => {
    docs.addFile('Guides/Printer.md', guide('the printer'))
    const source = await library('Guides')
    await w.settle()
    docs.rename('Guides', 'Rules')
    await pass(1)
    docs.move('Rules', 'Old')
    await pass(1)
    docs.change('Old/Rules/Printer.md', guide('the printer on the second floor'))
    await pass(1)
    expect(await w.finds(SVEN, 'second floor')).toEqual(['Printer'])
    expect(await news(source.id)).toMatchObject({ state: 'arrive' })
  })

  test('whoever loses the right to a folder finds nothing of it within two minutes', async () => {
    docs.addFile('Board/Codes.md', guide('the codes'))
    const source = await library()
    await w.settle()
    expect(await w.finds(SVEN, 'codes')).toEqual(['Codes'])
    const before = (await readings(source.id)).length
    docs.permissions('Board', [{ person: w.people.olga, role: 'read' }])
    await pass(1)
    expect(await w.finds(SVEN, 'codes')).toEqual([])
    expect(await w.finds(OLGA, 'codes')).toEqual(['Codes'])
    const all = await readings(source.id)
    expect(all).toHaveLength(before + 1)
    expect(all[0]).toMatchObject({ because: 'notice', rights: 1, change: null })
    const [first] = await cameIn(source.id)
    expect(first).toMatchObject({ title: null, what: null, rights: 1 })
    const { rightsAt } = await news(source.id)
    expect(rightsAt!.getTime()).toBeWithin(all[0]!.startedAt!.getTime(), all[0]!.endedAt!.getTime() + 1)
  })

  test('what came in stays in the list, however often nothing was new after it', async () => {
    const source = await library()
    await w.settle()
    docs.change('VPN.md', guide('the detour'))
    await pass(1)
    const read = (times: number, change: number | null) =>
      w.t.store.inArea(AREA, async (tx) => {
        for (let i = 0; i < times; i++) await endReading(tx, source.id, (await openReading(tx, { id: source.id, kind: 'sharepoint', fromNew: false }, { askedBy: { kind: 'system', id: 'test' }, hosts: ['source:test'] }, w.clock.now()))!, { state: 'done', change }, w.clock.now())
      })
    await read(40, null)
    expect((await cameIn(source.id)).map(({ title }) => title)).toEqual(['VPN'])
    // and it does not grow for ever
    expect(await readings(source.id)).toHaveLength(31)
    await read(25, 1)
    await read(40, null)
    expect(await cameIn(source.id)).toHaveLength(20)
    expect(await readings(source.id)).toHaveLength(50)
  })

  test('the list of what came in tells nobody the title of a document that they may not read there', async () => {
    docs.addFile('Board/Codes.md', guide('the codes'))
    docs.permissions('Board', [{ person: w.people.olga, role: 'read' }])
    const source = await library('Board')
    await w.settle()
    // what the first reading has found was there before
    expect(await cameIn(source.id)).toEqual([])
    docs.change('Board/Codes.md', guide('the codes that are new since today'))
    await pass(1)
    expect((await cameIn(source.id)).map(({ title }) => title)).toEqual(['Codes'])
    expect((await cameIn(source.id, EDDIE)).map(({ title, what }) => [title, what])).toEqual([[null, 'put']])
  })

  test('500 changes in a minute are three readings at the most, and none is lost', async () => {
    docs.fill({ files: 500, types: ['md'] })
    const source = await library()
    await w.settle()
    const before = (await readings(source.id)).length
    const all = docs.fileIds().filter((id) => id !== docs.idOf('VPN.md'))
    const pathsOf = new Map((await allPages(source.id)).map(({ title, folder }) => [title!, folder]))
    expect(all).toHaveLength(500)
    let i = 0
    // the clock of the tests goes on by itself too: only what is missing is played, so that it is a minute on a slow machine as well
    const began = Date.now()
    let played = 0
    for (const [title, folder] of pathsOf) {
      if (title === 'VPN') continue
      docs.change(`${folder === null ? '' : `${folder.replaceAll(' / ', '/')}/`}${title}.md`, `# ${title}\n\nChanged while everybody works, ${word(++i)}.\n`)
      const missing = Math.max(0, i * 120 - (Date.now() - began) - played)
      played += missing
      w.later(missing)
      if (i % 50 === 0) await w.settle()
    }
    expect(i).toBe(500)
    await pass(2)
    const later = (await readings(source.id)).slice(0, -before)
    expect(later.length).toBeLessThanOrEqual(3)
    expect(later.reduce((sum, { heard }) => sum + heard, 0)).toBe(500)
    expect(later.reduce((sum, { counts }) => sum + (counts?.changed ?? 0), 0)).toBeGreaterThanOrEqual(500)
    for (const number of [1, 77, 250, 499, 500]) expect(await best(word(number))).toContain(word(number))
    expect(await news(source.id)).toMatchObject({ taken: 500, repeated: 0, refused: 0 })
  }, 180_000)

  test('a file that is replaced ten times in a minute is there as it was at last', async () => {
    const source = await library()
    await w.settle()
    for (let i = 1; i <= 10; i++) {
      docs.change('VPN.md', guide(`the way ${word(i)}`))
      w.later(6_000)
      await w.settle()
    }
    await pass(1)
    expect(await w.finds(SVEN, word(10))).toEqual(['VPN'])
    expect(await w.finds(SVEN, word(9))).toEqual([])
    expect((await readings(source.id)).length).toBeLessThanOrEqual(5)
  })

  test('a file that is changed while it is read, and a notice that comes in the middle of a reading', async () => {
    const source = await library()
    await w.settle()
    docs.change('VPN.md', guide('the shortcut'))
    // the text is fetched, and before the reading has ended somebody writes the file once more
    let isOnce = true
    const usual = w.docs.server.ask
    w.docs.server.ask = async (address, init) => {
      const answer = await usual(address, init)
      if (isOnce && address.includes('download.aspx')) {
        isOnce = false
        docs.change('VPN.md', guide('the detour'))
        await w.docs.graph.notices.post.settled()
      }
      return answer
    }
    await pass(2)
    expect(isOnce).toBe(false)
    expect(await w.finds(SVEN, 'detour')).toEqual(['VPN'])
    expect((await readings(source.id)).map(({ heard }) => heard)).toEqual([1, 1, 0])
  })

  test('Microsoft has forgotten where the last listing ended', async () => {
    const source = await library()
    await w.settle()
    docs.addFile('Printer.md', guide('the printer'))
    docs.remove('VPN.md')
    docs.expireMarkers()
    await pass(1)
    expect(await w.finds(SVEN, 'laptop')).toEqual(['Printer'])
    expect(await news(source.id)).toMatchObject({ state: 'arrive' })
  })

  test('lists and the pages of a site have notices too', async () => {
    const list = site.list('Prices')
    const row = list.addRow({ Title: 'Monitor' })
    const page = site.page('Welcome', { parts: [{ html: '<p>The laptop lies on your table.</p>' }] })
    const places = (await w.sources.places(AREA, ADA, BASE, { connection: 'microsoft', within: await w.placeOf('microsoft', 'IT Service') })).places
    const ofKind = (kind: string) => places.find((one) => one.kind === kind)!.id
    const [prices, pages] = [await w.sources.addSystem(AREA, ADA, BASE, { connection: 'microsoft', place: ofKind('list') }), await w.sources.addSystem(AREA, ADA, BASE, { connection: 'microsoft', place: ofKind('pages') })]
    await w.settle()
    expect(await news(prices.id)).toMatchObject({ state: 'arrive' })
    expect(await news(pages.id)).toMatchObject({ state: 'arrive' })
    const watched = subscriptions().map(({ resource }) => resource.replace(/\/sites\/[^/]+/, ''))
    expect(watched).toEqual([expect.stringMatching(/^\/lists\/[0-9a-f-]{36}$/), expect.stringMatching(/^\/lists\/[0-9a-f-]{36}$/)])
    // two of them, and which one was asked for first does not matter
    expect(new Set(watched).size).toBe(2)
    expect(watched).toContain(`/lists/${list.id}`)
    await pass(1)
    list.changeRow(row, { Title: 'Monitor with a camera' })
    page.change({ parts: [{ html: '<p>The laptop comes by post.</p>' }], publish: true })
    await pass(1)
    expect(await w.finds(SVEN, 'camera')).toEqual(['Prices'])
    expect(await w.finds(SVEN, 'post')).toEqual(['Welcome'])
    expect((await readings(prices.id))[0]).toMatchObject({ because: 'notice', heard: 1 })
    expect((await readings(pages.id))[0]).toMatchObject({ because: 'notice', heard: 1 })
  })
})

describe('what is no notice', () => {
  test('made up, with another proof, for another area, for another channel, or too old: nothing changes, and it is counted', async () => {
    const source = await library()
    await w.settle()
    docs.change('VPN.md', guide('the detour'))
    await pass(1)
    const [good, before] = [last(), (await readings(source.id)).length]
    const { url } = good
    const { clientState } = (JSON.parse(good.body) as { value: [{ clientState: string }] }).value[0]
    const arrive = w.docs.graph.notices.post.arrives
    w.docs.server.forget()
    const other = '01950000-0000-7000-8000-0000000000aa'
    const statuses = await Promise.all([
      changed(good, { clientState: null }), changed(good, { clientState: `${clientState.slice(0, -1)}${clientState.endsWith('A') ? 'B' : 'A'}` }), changed(good, { subscriptionId: other }), { ...good, body: '{"value":[]}' }, { ...good, body: '[]' },
      changed(good, { clientState: clientState.replace(AREA, 'sales') }), changed(good, { clientState: 'finance' }, url.replace(/channel=.*/, `channel=${other}`)),
    ].map(async (notice) => (await arrive(notice))!.status))
    expect(statuses).toEqual([401, 401, 401, 401, 401, 401, 401])
    expect((await arrive({ ...good, body: 'no json' }))!.status).toBe(400)
    // the last one names a channel that is not there, so nobody can be told of it here
    expect(await news(source.id)).toMatchObject({ taken: 1, refused: 6 })
    // two proofs in one body: nothing of it is taken
    const two = JSON.parse(good.body) as { value: object[] }
    expect((await arrive({ ...good, body: JSON.stringify({ value: [...two.value, { ...two.value[0], clientState: 'other', id: 'x' }] }) }))!.status).toBe(401)
    await pass(3)
    expect(w.docs.server.seen).toEqual([])
    expect(await readings(source.id)).toHaveLength(before)
    // and one line for all of them, without a name in it
    const lines = w.lines.filter(([event]) => event === 'source_notices_refused')
    expect(lines.length).toBeLessThanOrEqual(2)
    expect(JSON.stringify(lines)).not.toContain(clientState)
  })

  test('the same notice again, and at two copies of the program at the same moment, is counted once', async () => {
    const source = await library()
    await w.settle()
    w.docs.graph.notices.post.arrives = () => Promise.resolve({ status: 202, type: '', body: '' })
    docs.change('VPN.md', guide('the detour'))
    await w.docs.graph.notices.post.settled()
    const other = new NoticeDoor({ store: w.t.store, clock: w.clock, isOn: () => true, ring: () => {}, log: { info: () => {} } })
    const both = [arrivesAt(w.door), arrivesAt(other)]
    expect((await Promise.all([...both, ...both].map((arrives) => arrives(last())))).map((answer) => answer!.status)).toEqual([202, 202, 202, 202])
    await pass(1)
    expect(await news(source.id)).toMatchObject({ taken: 1, repeated: 3, refused: 0 })
    expect((await readings(source.id))[0]).toMatchObject({ because: 'notice', heard: 1 })
    expect(await readings(source.id)).toHaveLength(2)
  })

  test('nobody learns which areas and channels there are, and the question of Microsoft is answered only for ours', async () => {
    await library()
    await w.settle()
    const asked = new URL(subscriptions()[0]!.notificationUrl)
    const [area, channel] = [asked.searchParams.get('area'), asked.searchParams.get('channel')]
    expect(await w.door.answerTo({ area, channel }, 'word')).toBe('word')
    for (const wrong of [{ area, channel: null }, { area: null, channel }, { area: 'sales', channel }, { area: 'nowhere', channel }, { area, channel: `${channel!.slice(0, -1)}${channel!.endsWith('0') ? '1' : '0'}` }, { area, channel: "' or 1=1 --" }])
      expect(await w.door.answerTo(wrong, 'word')).toBeNull()
    // the secret itself is nowhere in the database
    const secret = subscriptions()[0]!.clientState!.split('.')[2]!
    const kept = await watchesAsText()
    expect(kept).toContain(channel!)
    expect(kept).not.toContain(secret)
  })
})

describe('how notices begin, go on and end', () => {
  test('they are renewed long before they end, and nothing gets lost in between', async () => {
    const source = await library()
    await w.settle()
    const [first] = subscriptions()
    const until = first!.until
    const { renewsAt } = await news(source.id)
    expect(renewsAt!.getTime()).toBeGreaterThan(w.clock.now().getTime() + 18 * DAY)
    expect(renewsAt!.getTime()).toBeLessThan(until - 9 * DAY)
    w.docs.server.forget()
    w.later(renewsAt!.getTime() - w.clock.now().getTime() - HOUR)
    await w.settle()
    expect(paths().filter((path) => path.startsWith('PATCH'))).toEqual([])
    w.later(HOUR + MINUTE)
    await w.settle()
    expect(paths().filter((path) => path.startsWith('PATCH'))).toEqual([`PATCH /v1.0/subscriptions/${first!.id}`])
    expect(subscriptions()).toMatchObject([{ id: first!.id }])
    expect(subscriptions()[0]!.until).toBeGreaterThan(until + 18 * DAY)
    // and the next time is not at once
    w.docs.server.forget()
    await pass(3)
    expect(paths().filter((path) => path.includes('subscriptions'))).toEqual([])
    docs.change('VPN.md', guide('the detour'))
    await pass(1)
    expect(await w.finds(SVEN, 'detour')).toEqual(['VPN'])
  })

  test('they have ended over there without a word: within an hour somebody sees it and asks for new ones', async () => {
    const source = await library()
    await w.settle()
    const [first] = subscriptions()
    w.docs.graph.notices.remove(undefined, { tells: false })
    docs.change('VPN.md', guide('the detour'))
    await pass(61)
    expect(subscriptions()).toHaveLength(1)
    expect(subscriptions()[0]!.id).not.toBe(first!.id)
    expect(await news(source.id)).toMatchObject({ state: 'arrive', why: null })
    expect(await w.finds(SVEN, 'detour')).toEqual(['VPN'])
    expect(w.lines.map(([event]) => event)).toContain('source_notices_ended')
  })

  test('they have ended, and Microsoft does not reach us any more: the page says so within an hour, and the source asks every five minutes', async () => {
    const source = await library()
    await w.settle()
    w.docs.graph.notices.remove(undefined, { tells: false })
    w.docs.graph.notices.post.arrives = () => Promise.resolve(null)
    await pass(61)
    expect(await news(source.id)).toMatchObject({ state: 'looks', why: 'not_reached' })
    docs.change('VPN.md', guide('the detour'))
    await pass(6)
    expect(await w.finds(SVEN, 'detour')).toEqual(['VPN'])
    expect((await readings(source.id))[0]).toMatchObject({ because: 'look', heard: 0 })
  })

  test('Microsoft says that it has ended them, that they need a yes, or that some got lost', async () => {
    const source = await library()
    await w.settle()
    const [first] = subscriptions()
    w.docs.graph.notices.remove()
    await pass(1)
    expect(subscriptions()).toHaveLength(1)
    expect(subscriptions()[0]!.id).not.toBe(first!.id)
    w.docs.server.forget()
    w.docs.graph.notices.lifecycle('reauthorizationRequired')
    await pass(1)
    expect(paths()).toContain(`GET /v1.0/subscriptions/${subscriptions()[0]!.id}`)
    w.docs.graph.notices.post.lose = 1
    docs.change('VPN.md', guide('the detour'))
    w.docs.graph.notices.lifecycle('missed')
    await pass(1)
    expect(await w.finds(SVEN, 'detour')).toEqual(['VPN'])
    expect(await news(source.id)).toMatchObject({ state: 'arrive' })
  })

  test('a notice that got lost costs an hour and nothing more', async () => {
    const source = await library()
    await w.settle()
    w.docs.graph.notices.post.lose = 1
    docs.change('VPN.md', guide('the detour'))
    await pass(50)
    expect(await w.finds(SVEN, 'detour')).toEqual([])
    await pass(12)
    expect(await w.finds(SVEN, 'detour')).toEqual(['VPN'])
    expect((await readings(source.id))[0]).toMatchObject({ because: null })
    // the notices are still there, so all is well
    expect(await news(source.id)).toMatchObject({ state: 'arrive', why: null })
  })

  test('without an address on the internet nobody asks for notices, and the source asks every five minutes', async () => {
    for (const origin of ['http://runtime.example.com', 'http://10.0.0.5:4200', 'https://localhost:4200', 'https://127.0.0.1']) {
      const reads = w.reader({ documents: { systems: w.systems, rights: w.rights, sealer: createSealer(KEYS), origin } })
      const source = await library()
      for (let i = 0; i < 3; i++) await reads.round(AREA, new AbortController().signal)
      await w.read()
      expect(await news(source.id)).toMatchObject({ state: 'looks', why: 'no_address' })
      await w.sources.remove(AREA, ADA, BASE, source.id, 'go')
    }
    expect(subscriptions()).toEqual([])
  })

  test('the address is not reached at first. An administrator opens it, and somebody asks once more', async () => {
    const usual = w.docs.graph.notices.post.arrives
    w.docs.graph.notices.post.arrives = () => Promise.resolve(null)
    const source = await library()
    await w.settle()
    const now = await news(source.id)
    expect(now).toMatchObject({ state: 'looks', why: 'not_reached' })
    expect(now.lookAt!.getTime() - w.clock.now().getTime()).toBeLessThanOrEqual(5 * MINUTE)
    w.docs.graph.notices.post.arrives = usual
    const asked = await w.sources.askAgain(AREA, OLGA, BASE, source.id)
    expect(asked.news).toMatchObject({ state: 'asked', why: null })
    await w.settle()
    expect(await news(source.id)).toMatchObject({ state: 'arrive', why: null, lookAt: null })
  })

  test('the account may not ask for notices, or somebody else has them already: the page says why', async () => {
    w.docs.server.fail({ method: 'POST', path: '/v1.0/subscriptions' }, { kind: 'status', status: 403 })
    const source = await library()
    await w.settle()
    expect(await news(source.id)).toMatchObject({ state: 'looks', why: 'rights_missing', aboutWhy: 'accessDenied' })
    const { id } = subscriptions()[0] ?? { id: 'b7a1b1a0-0000-4000-8000-000000000001' }
    w.docs.server.fail({ method: 'POST', path: '/v1.0/subscriptions' }, { kind: 'status', status: 409, body: { error: { code: 'Conflict', message: `Subscription Id ${id} already exists for the requested combination` } } })
    await w.sources.askAgain(AREA, OLGA, BASE, source.id)
    await w.settle()
    expect(await news(source.id)).toMatchObject({ state: 'looks', why: 'taken', aboutWhy: null })
    // and an hour later somebody asks again by themselves
    await pass(62)
    expect(await news(source.id)).toMatchObject({ state: 'arrive' })
  })

  test('two sources in one library have the same notices, and the last one that goes ends them', async () => {
    docs.addFile('Guides/Printer.md', guide('the printer'))
    docs.addFile('Rules/Lunch.md', guide('lunch'))
    const [guides, rules] = [await library('Guides'), await library('Rules')]
    await w.settle()
    expect(subscriptions()).toHaveLength(1)
    docs.change('Rules/Lunch.md', guide('lunch at noon'))
    await pass(2)
    expect(await w.finds(SVEN, 'noon')).toEqual(['Lunch'])
    // Microsoft says only that something in the library is new, so both ask. One of them has nothing to read
    expect((await readings(rules.id)).map(({ because }) => because)).toEqual(['notice', null])
    expect((await readings(guides.id)).map(({ because }) => because)).toEqual([null])
    await w.sources.remove(AREA, ADA, BASE, guides.id, 'go')
    await w.settle()
    expect(subscriptions()).toHaveLength(1)
    await w.sources.pause(AREA, OLGA, BASE, rules.id, true)
    await w.settle()
    expect(subscriptions()).toEqual([])
    expect(await news(rules.id)).toMatchObject({ state: 'off', why: 'paused', lookAt: null })
    docs.change('Rules/Lunch.md', guide('lunch at midnight'))
    await pass(6)
    expect(await w.finds(SVEN, 'midnight')).toEqual([])
    await w.sources.pause(AREA, OLGA, BASE, rules.id, false)
    await pass(1)
    expect(subscriptions()).toHaveLength(1)
    // what was changed while it was paused is there at once, and not only with the next notice
    expect(await w.finds(SVEN, 'midnight')).toEqual(['Lunch'])
  })

  test('a source can be told to wait for its schedule, and one without a schedule is never asked about', async () => {
    const source = await library()
    await w.settle()
    await w.sources.set(AREA, ADA, BASE, source.id, { atOnce: false })
    await w.settle()
    expect(subscriptions()).toEqual([])
    expect(await news(source.id)).toMatchObject({ state: 'off', why: 'off' })
    docs.change('VPN.md', guide('the detour'))
    await pass(30)
    expect(await w.finds(SVEN, 'detour')).toEqual([])
    await w.sources.set(AREA, ADA, BASE, source.id, { atOnce: true })
    await pass(1)
    expect(await w.finds(SVEN, 'detour')).toEqual(['VPN'])
    await w.sources.set(AREA, ADA, BASE, source.id, { repeats: null })
    await w.settle()
    expect(subscriptions()).toEqual([])
    expect(await news(source.id)).toMatchObject({ state: 'off', why: 'off' })
  })

  test('the Runtime gets another address: the new one is told, and the old one is not used any more', async () => {
    const source = await library()
    await w.settle()
    const [first] = subscriptions()
    const reads = w.reader({ documents: { systems: w.systems, rights: w.rights, sealer: createSealer(KEYS), origin: 'https://agents.example.com/runtime' } })
    w.docs.graph.notices.post.arrives = ({ url, ...notice }) => arrivesAt(w.door)({ ...notice, url: url.replace('https://agents.example.com/runtime', RUNTIME) })
    w.later(HOUR + MINUTE)
    await reads.round(AREA, new AbortController().signal)
    expect(subscriptions()).toHaveLength(1)
    expect(subscriptions()[0]!.id).not.toBe(first!.id)
    expect(subscriptions()[0]!.notificationUrl).toStartWith('https://agents.example.com/runtime/api/v1/notices/sharepoint?area=')
    expect(await news(source.id)).toMatchObject({ state: 'arrive' })
  })

  test('the answer to the question for notices got lost: the ones that are there are found, and there are never two', async () => {
    w.docs.server.fail({ method: 'POST', path: '/v1.0/subscriptions' }, { kind: 'cut', afterBytes: 0 })
    const source = await library()
    await w.settle()
    expect(subscriptions()).toHaveLength(1)
    const [first] = subscriptions()
    await pass(12)
    expect(subscriptions()).toMatchObject([{ id: first!.id }])
    expect(await news(source.id)).toMatchObject({ state: 'arrive', why: null })
  })

  test('a database that was brought back from a copy: what it does not know any more is ended, and new ones are asked for', async () => {
    const source = await library()
    await w.settle()
    const [first] = subscriptions()
    await w.t.store.inArea(AREA, (tx) => dropChannel(tx, new URL(first!.notificationUrl).searchParams.get('channel')!))
    await w.sources.askAgain(AREA, OLGA, BASE, source.id)
    await w.settle()
    expect(subscriptions()).toHaveLength(1)
    expect(subscriptions()[0]!.id).not.toBe(first!.id)
    expect(await news(source.id)).toMatchObject({ state: 'arrive', why: null })
  })

  test('off for five days, and for six weeks: everything that was changed is read, and the notices are there again', async () => {
    const source = await library()
    await w.settle()
    for (const [days, about] of [[5, 'the detour'], [42, 'the shortcut']] as const) {
      w.docs.graph.notices.post.arrives = () => Promise.resolve(null)
      docs.change('VPN.md', guide(about))
      docs.addFile(`New after ${days}.md`, guide(word(days)))
      await w.docs.graph.notices.post.settled()
      w.later(days * DAY)
      w.docs.graph.notices.post.arrives = arrivesAt(w.door)
      await w.settle()
      await pass(1)
      expect(await w.finds(SVEN, about)).toContain('VPN')
      expect(await w.finds(SVEN, word(days))).toContain(`New after ${days}`)
      expect(subscriptions()).toHaveLength(1)
      expect(await news(source.id)).toMatchObject({ state: 'arrive' })
    }
  })

  test('the connection is deleted or refused: the page says so, and nothing goes on for ever', async () => {
    const source = await library()
    await w.settle()
    const kept = w.connections.get('microsoft')!
    w.connections.delete('microsoft')
    await pass(62)
    expect(await news(source.id)).toMatchObject({ state: 'looks', why: 'connection' })
    w.connections.set('microsoft', kept)
    await w.sources.askAgain(AREA, OLGA, BASE, source.id)
    await w.settle()
    expect(await news(source.id)).toMatchObject({ state: 'arrive' })
    w.connections.delete('microsoft')
    await w.sources.remove(AREA, ADA, BASE, source.id, 'go')
    await pass(2)
    const left = await watchesAsText()
    expect(left).toBe('[]')
  })

  test('nothing is asked while the area is stopped, and everything goes on after that', async () => {
    const source = await library()
    await w.settle()
    w.stopped.add(AREA)
    w.docs.server.forget()
    docs.change('VPN.md', guide('the detour'))
    await w.docs.graph.notices.post.settled()
    w.later(5 * MINUTE)
    await w.reads.round(AREA, new AbortController().signal)
    expect(w.docs.server.seen).toEqual([])
    w.stopped.delete(AREA)
    await pass(1)
    expect(await w.finds(SVEN, 'detour')).toEqual(['VPN'])
    expect((await readings(source.id))[0]).toMatchObject({ because: 'notice', heard: 1 })
  })

  test('40 sources in one account: each hears what is new, and one that fails holds up none of the others', async () => {
    const all = await Promise.all(Array.from({ length: 40 }, async (_, i) => {
      const library = site.library(`Library ${i}`)
      library.addFile('Guide.md', guide(`department ${i}`))
      return { i, library }
    }))
    // a base has twenty sources at the most
    const other = 'help-too'
    await w.bases.make(AREA, ADA, { ...RULES, id: other })
    const baseOf = (i: number) => (i < 20 ? BASE : other)
    const sources: Array<{ base: string; id: string }> = []
    for (const { i } of all) sources.push({ base: baseOf(i), id: (await w.sources.addSystem(AREA, ADA, baseOf(i), { connection: 'microsoft', place: await w.placeOf('microsoft', 'IT Service', `Library ${i}`) })).id })
    await pass(12)
    expect(subscriptions()).toHaveLength(40)
    // the lines to one of them are cut again and again
    w.docs.server.fail({ path: `/v1.0/drives/${all[3]!.library.id}`, times: 1_000 }, { kind: 'status', status: 503 })
    for (const { i, library } of all) library.change('Guide.md', guide(word(i)))
    await pass(4)
    for (const i of [0, 7, 19, 20, 39]) expect(await best(word(i), baseOf(i))).toContain(word(i))
    for (const [i, { base, id }] of sources.entries()) if (i !== 3) expect((await w.sources.readings(AREA, OLGA, base, id, { limit: 1 }))[0]).toMatchObject({ because: 'notice', state: 'done', counts: { changed: 1 } })
  }, 180_000)
})

async function allPages(id: string) {
  const all: Awaited<ReturnType<ThereWorld['sources']['report']>>['pages'] = []
  for (let after: string | null = null; ; ) {
    const { pages, next } = await w.sources.report(AREA, OLGA, BASE, id, { after, limit: 200 })
    all.push(...pages)
    if (next === null) return all
    after = next
  }
}
/** What the database keeps of the notices. */
describe('what happens on the way', () => {
  test('a source that the program of before has added hears what is new as well', async () => {
    const source = await library()
    await w.settle()
    // the tables of the notices came with this program
    await w.sql`delete from knowledge_source_news`
    await w.sql`delete from knowledge_source_channels`
    await w.sql`delete from knowledge_source_watches`
    expect(await watchesAsText()).toBe('[]')
    await pass(2)
    expect(await news(source.id)).toMatchObject({ state: 'arrive' })
    docs.change('VPN.md', guide('the detour'))
    await pass(1)
    expect(await w.finds(SVEN, 'detour')).toEqual(['VPN'])
    // what it does not know any more of Microsoft's side has ended there too
    expect(subscriptions()).toHaveLength(1)
  })

  test('the connection leads to another system now: the page says so, and nothing is read or lost', async () => {
    const source = await library()
    await w.settle()
    w.drive()
    w.connections.set('microsoft', w.connections.get('google')!)
    await pass(62)
    expect(await news(source.id)).toMatchObject({ state: 'looks', why: 'connection', aboutWhy: 'places_closed' })
    // and the other system is not asked about a place that it does not have
    w.docs.server.forget()
    await pass(12)
    expect(paths().filter((path) => !path.endsWith('/token'))).toEqual([])
    expect((await w.source(source.id)).last).toMatchObject({ state: 'failed', why: 'connection' })
  })

  test('the program ends while it asks for notices: the page says nothing wrong, and the next program goes on', async () => {
    const source = await library()
    await w.settle()
    const live = subscriptions().length
    w.later(21 * DAY)
    w.docs.server.forget()
    const stop = new AbortController()
    w.docs.server.fail({ path: '/subscriptions' }, { kind: 'slow', ms: 3_000 })
    const going = w.reads.round(AREA, stop.signal).then(() => 'over', (error: Error) => error.name)
    while (!w.docs.server.seen.some(({ path }) => path.includes('/subscriptions'))) await Bun.sleep(5)
    stop.abort()
    expect(await going).toBe('AbortError')
    expect(await news(source.id)).toMatchObject({ state: 'arrive', why: null })
    w.docs.server.clearFaults()
    await pass(3)
    expect(await news(source.id)).toMatchObject({ state: 'arrive' })
    expect(subscriptions()).toHaveLength(live)
  })

  test('nobody needs the notices any more when Microsoft says yes to them: they end at once', async () => {
    // Microsoft has tried the address, and its answer to the question is still on its way: another program clears up in between
    const { post } = w.docs.graph.notices
    const usual = post.arrives
    post.arrives = async (notice) => {
      const said = await usual(notice)
      if (notice.url.includes('validationToken')) await w.sql`delete from knowledge_source_channels`
      return said
    }
    const source = await library()
    await w.settle()
    post.arrives = usual
    expect(paths().filter((path) => /^DELETE .*subscriptions/.test(path))).toHaveLength(1)
    expect(subscriptions()).toEqual([])
    await pass(62)
    expect(subscriptions()).toHaveLength(1)
    expect(await news(source.id)).toMatchObject({ state: 'arrive' })
  })

  test('Microsoft is away when the last source goes: its notices are ended within an hour after it is back', async () => {
    const source = await library()
    await w.settle()
    expect(subscriptions()).toHaveLength(1)
    w.docs.server.fail({ method: 'DELETE', path: '/subscriptions', times: Number.POSITIVE_INFINITY }, { kind: 'status', status: 503 })
    await w.sources.remove(AREA, ADA, BASE, source.id, 'go')
    await pass(5)
    expect(subscriptions()).toHaveLength(1)
    expect(await watchesAsText()).not.toBe('[]')
    w.docs.server.clearFaults()
    await pass(62)
    expect(subscriptions()).toEqual([])
    expect(await watchesAsText()).toBe('[]')
  })

  test('somebody pauses the source, or deletes it, while the system is asked whether something is new: nothing is read', async () => {
    for (const isDeleted of [false, true]) {
      const source = await library()
      await w.settle()
      const before = (await readings(source.id)).length
      docs.change('VPN.md', guide(`the detour ${word(isDeleted ? 1 : 2)}`))
      await w.docs.graph.notices.post.settled()
      w.later(MINUTE)
      w.docs.server.forget()
      w.docs.server.fail({ path: '/delta' }, { kind: 'slow', ms: 500 })
      const going = w.reads.round(AREA, new AbortController().signal)
      while (!w.docs.server.seen.some(({ path }) => path.includes('/delta'))) await Bun.sleep(5)
      if (isDeleted) await w.sources.remove(AREA, ADA, BASE, source.id, 'go')
      else await w.sources.pause(AREA, OLGA, BASE, source.id, true)
      await going
      if (!isDeleted) {
        expect(await readings(source.id)).toHaveLength(before)
        await w.sources.remove(AREA, ADA, BASE, source.id, 'go')
      }
      await w.settle()
      expect(await w.sources.list(AREA, OLGA, BASE)).toEqual([])
    }
  })

  test('what Microsoft has refused is not kept, however often somebody asks', async () => {
    w.docs.server.fail({ method: 'POST', path: '/subscriptions', times: Number.POSITIVE_INFINITY }, { kind: 'status', status: 403, body: { error: { code: 'accessDenied', message: 'Access denied' } } })
    const source = await library()
    await w.settle()
    for (let i = 0; i < 3; i++) {
      await w.sources.askAgain(AREA, OLGA, BASE, source.id)
      await pass(1)
    }
    expect(await news(source.id)).toMatchObject({ state: 'looks' })
    expect(((await w.sql`select count(*)::int as count from knowledge_source_channels`) as Array<{ count: number }>)[0]!.count).toBe(0)
  })
})
const watchesAsText = async (): Promise<string> =>
  ((await w.sql`
    select coalesce(json_agg(x), '[]')::text as text from (select to_jsonb(c)::text as x from knowledge_source_channels c union all select to_jsonb(w)::text from knowledge_source_watches w) s`) as Array<{ text: string }>)[0]!.text
