/**
 * What is new in the other document systems is in the answers within minutes (KNW-7, #2161), on a real PostgreSQL against the made-up systems of `infra/dev`: Google Drive sends
 * notices, and Confluence and Notion are asked every five minutes.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { FakeNotice } from '../../../../../infra/dev/webhooks.ts'
import type { Asker } from '../../knowledge-bases/index.ts'
import { setWatchState } from '../../store/index.ts'
import { NoticeDoor } from '../index.ts'
import { ADA, AREA, arrivesAt, BASE, DAY, type Drive, HOUR, OLGA, SVEN, type ThereWorld, thereWorld } from './there-world.ts'

setDefaultTimeout(60_000)
const MINUTE = 60_000
let w: ThereWorld
beforeEach(async () => {
  w = await thereWorld({ news: true })
  // a minute past the hour, so that the schedule of an hour comes when the test says
  w.later(HOUR + MINUTE - (w.clock.now().getTime() % HOUR))
})
afterEach(() => w?.drop())

const guide = (about: string) => `# ${about}\n\nHow somebody sets up a laptop: ${about}.\n`
const news = async (id: string) => (await w.source(id)).news!
const readings = (id: string) => w.sources.readings(AREA, OLGA, BASE, id, { limit: 100 })
const cameIn = (id: string, who: Asker = OLGA) => w.sources.cameIn(AREA, who, BASE, id, { limit: 100 })
const paths = () => w.docs.server.seen.map(({ method, path }) => `${method} ${path.split('?')[0]}`)
async function pass(minutes: number): Promise<void> {
  for (let i = 0; i < minutes; i++) {
    for (const { notices } of [w.docs.graph, w.docs.google]) await notices.post.settled()
    w.later(MINUTE)
    await w.settle()
  }
}

describe('Google Drive sends notices', () => {
  let drive: Drive
  let users: Record<string, string>
  let account: ReturnType<ThereWorld['drive']>['account']
  beforeEach(() => {
    ;({ drive, users, account } = w.drive())
    for (const user of [users.sven!, users.olga!]) drive.member(user, 'reader')
    drive.addFile('Setup/VPN.md', guide('the way into the office'))
  })
  const channels = () => w.docs.google.notices.all()
  const last = (): FakeNotice => w.docs.google.notices.post.sent.at(-1)!

  test('a channel is asked for, its first word says that the address was reached, and a change is found within two minutes', async () => {
    const source = await w.add('google', ['Laptops', 'Setup'])
    await w.settle()
    await pass(3)
    expect(await news(source.id)).toMatchObject({ state: 'arrive', why: null, address: 'https://runtime.example.com/api/v1/notices/drive', taken: 0, refused: 0, repeated: 0, lookAt: null })
    expect(channels()).toHaveLength(1)
    w.docs.server.forget()
    await pass(20)
    expect(paths()).toEqual([])
    drive.change('Setup/VPN.md', guide('the detour'))
    drive.addFile('Setup/Printer.md', guide('the printer'))
    await pass(1)
    expect(await w.finds(SVEN, 'detour')).toEqual(['VPN'])
    expect(await w.finds(SVEN, 'printer')).toEqual(['Printer'])
    expect((await readings(source.id))[0]).toMatchObject({ because: 'notice', heard: 2, counts: { changed: 1, new: 1 } })
    const [first] = await cameIn(source.id)
    expect(first).toMatchObject({ what: 'put', because: 'notice' })
    expect(first!.foundAfterMs).toBeLessThan(2 * MINUTE)
    // what is changed elsewhere in the drive is nothing for this source
    const before = (await readings(source.id)).length
    drive.addFile('Other/Lunch.md', guide('lunch'))
    await pass(5)
    expect(await readings(source.id)).toHaveLength(before)
    // a folder and a file, beside the two of before
    expect(await news(source.id)).toMatchObject({ taken: 4, repeated: 0 })
  })

  test('whoever is no member any more, and whoever may not read a folder any more, finds nothing of it within two minutes', async () => {
    drive.addFile('Board/Codes.md', guide('the codes'))
    // without it Google says nothing to the account about a folder with limited access
    drive.share('Board', account, 'writer')
    const source = await w.add('google', ['Laptops'])
    await w.settle()
    expect(await w.finds(SVEN, 'codes')).toContain('Codes')
    drive.limit('Board')
    drive.share('Board', users.olga!)
    await pass(1)
    expect(await w.finds(SVEN, 'codes')).not.toContain('Codes')
    expect(await w.finds(OLGA, 'codes')).toContain('Codes')
    expect((await readings(source.id))[0]).toMatchObject({ because: 'notice', rights: 1 })
    drive.member(users.sven!, null)
    await pass(1)
    expect(await w.finds(SVEN, 'laptop')).toEqual([])
  })

  test('a notice that comes twice, with another number, with another proof or about another drive: nothing changes, and it is counted', async () => {
    const source = await w.add('google', ['Laptops'])
    await w.settle()
    await pass(3)
    drive.change('Setup/VPN.md', guide('the detour'))
    await pass(1)
    const [good, before] = [last(), (await readings(source.id)).length]
    const arrive = arrivesAt(w.door)
    const status = async (headers: Record<string, string>, url = good.url) => (await arrive({ ...good, url, headers: { ...good.headers, ...headers } }))!.status
    // "202" here, and the program answers 204: it was heard already
    expect(await status({})).toBe(202)
    expect(await status({ 'x-goog-message-number': '1' })).toBe(202)
    expect(await status({ 'x-goog-channel-token': `${good.headers['x-goog-channel-token']!.slice(0, -1)}${good.headers['x-goog-channel-token']!.endsWith('A') ? 'B' : 'A'}` })).toBe(401)
    expect(await status({ 'x-goog-channel-token': '' })).toBe(401)
    expect(await status({ 'x-goog-channel-id': '01950000-0000-7000-8000-0000000000aa' })).toBe(401)
    expect(await status({ 'x-goog-message-number': '-1' })).toBeOneOf([400, 401])
    expect(await status({ 'x-goog-message-number': '999999999999999999999' })).toBeOneOf([400, 401])
    w.docs.server.forget()
    await pass(3)
    expect(w.docs.server.seen).toEqual([])
    expect(await readings(source.id)).toHaveLength(before)
    expect(await news(source.id)).toMatchObject({ taken: 1, repeated: 2 })
    expect((await news(source.id)).refused).toBeGreaterThanOrEqual(2)
    // a change that comes with a number further on: some notices got lost
    expect(await status({ 'x-goog-message-number': '50' })).toBe(202)
    expect(await news(source.id)).toMatchObject({ taken: 2 })
  })

  test('a channel cannot be renewed: a new one begins before the old one ends, and only one is left', async () => {
    const source = await w.add('google', ['Laptops'])
    await w.settle()
    await pass(3)
    const [first] = channels()
    const { renewsAt } = await news(source.id)
    expect(renewsAt!.getTime()).toBeLessThan(first!.until - 2 * DAY)
    expect(renewsAt!.getTime()).toBeGreaterThan(w.clock.now().getTime() + 4 * DAY)
    w.later(renewsAt!.getTime() - w.clock.now().getTime() + HOUR)
    await w.settle()
    await pass(3)
    expect(channels()).toHaveLength(1)
    expect(channels()[0]!.id).not.toBe(first!.id)
    expect(await news(source.id)).toMatchObject({ state: 'arrive', why: null })
    drive.change('Setup/VPN.md', guide('the detour'))
    await pass(1)
    expect(await w.finds(SVEN, 'detour')).toContain('VPN')
    // six weeks without anybody: a new channel every five days, not more often, and always one of them
    w.docs.server.forget()
    for (let day = 0; day < 42; day++) {
      w.later(DAY / 2)
      await w.settle()
      await w.docs.google.notices.post.settled()
      w.later(DAY / 2)
      await w.settle()
      expect(channels().length).toBeGreaterThanOrEqual(1)
    }
    const asked = w.docs.server.seen.filter(({ method, path }) => method === 'POST' && path.includes('/changes/watch')).length
    expect([asked >= 7, asked <= 10, asked]).toEqual([true, true, asked])
    await pass(3)
    expect(channels()).toHaveLength(1)
    expect(await news(source.id)).toMatchObject({ state: 'arrive' })
  })

  test('Google does not reach the address: after some minutes the page says so, and the source asks every five minutes', async () => {
    const usual = w.docs.google.notices.post.arrives
    w.docs.google.notices.post.arrives = () => Promise.resolve(null)
    const source = await w.add('google', ['Laptops'])
    await w.settle()
    expect(await news(source.id)).toMatchObject({ state: 'asked' })
    // Google has two minutes, also when somebody adds another folder of the same drive in between
    await pass(1)
    const other = await w.add('google', ['Laptops', 'Setup'])
    await w.settle()
    for (const { id } of [source, other]) expect(await news(id)).toMatchObject({ state: 'asked' })
    await pass(4)
    expect(await news(source.id)).toMatchObject({ state: 'looks', why: 'not_reached' })
    drive.change('Setup/VPN.md', guide('the detour'))
    await pass(6)
    expect(await w.finds(SVEN, 'detour')).toContain('VPN')
    expect((await readings(source.id))[0]).toMatchObject({ because: 'look', heard: 0 })
    // an hour later the Runtime tries it by itself, and the page says so while it lasts
    w.later(HOUR)
    await w.settle()
    expect(await news(source.id)).toMatchObject({ state: 'asked', why: null })
    await pass(4)
    expect(await news(source.id)).toMatchObject({ state: 'looks', why: 'not_reached' })
    // the address is open now, and by itself an hour later the notices are there
    w.docs.google.notices.post.arrives = usual
    await pass(70)
    expect(await news(source.id)).toMatchObject({ state: 'arrive', why: null, lookAt: null })
    expect(channels()).toHaveLength(1)
  })

  test('somebody opens the address and asks again: the notices arrive at once, and not only with the next look an hour later', async () => {
    const usual = w.docs.google.notices.post.arrives
    w.docs.google.notices.post.arrives = () => Promise.resolve(null)
    const source = await w.add('google', ['Laptops'])
    await w.settle()
    await pass(6)
    expect(await news(source.id)).toMatchObject({ state: 'looks', why: 'not_reached' })
    // it is still closed: that is said once more, after the same two minutes, and nobody is asked twice meanwhile
    expect((await w.sources.askAgain(AREA, OLGA, BASE, source.id)).news).toMatchObject({ state: 'asked', why: null })
    await pass(1)
    const [second] = channels()
    expect(await news(source.id)).toMatchObject({ state: 'asked' })
    await w.sources.askAgain(AREA, OLGA, BASE, source.id)
    await pass(0.5)
    expect(channels().map(({ id }) => id)).toEqual([second!.id])
    await pass(3)
    expect(await news(source.id)).toMatchObject({ state: 'looks', why: 'not_reached' })
    w.docs.google.notices.post.arrives = usual
    await w.sources.askAgain(AREA, OLGA, BASE, source.id)
    await pass(0.5)
    expect(await news(source.id)).toMatchObject({ state: 'arrive', why: null })
    expect(channels()).toHaveLength(1)
    expect(channels()[0]!.id).not.toBe(second!.id)
  })

  test('the first notice is here before the answer to the question, and one comes for a channel that somebody has just ended', async () => {
    const source = await w.add('google', ['Laptops'])
    await w.settle()
    await pass(3)
    const [channel] = (await w.sql`select id::text as id, watch_id::text as watch from knowledge_source_channels`) as Array<{ id: string; watch: string }>
    // the answer comes only now. It does not say "asked" about what works already
    await w.t.store.inArea(AREA, (tx) => setWatchState(tx, channel!.watch, { state: 'asked' }, w.clock.now(), channel!.id))
    expect(await news(source.id)).toMatchObject({ state: 'arrive', taken: 0 })
    const late = { ...last(), headers: { ...last().headers, 'x-goog-message-number': '77', 'x-goog-resource-state': 'change' } }
    const { store } = w.t
    // it was there when the door looked, and is gone when its notice is written down
    const door = new NoticeDoor({
      store: Object.assign(Object.create(store) as typeof store, {
        async inArea(...asked: Parameters<typeof store.inArea>) {
          if (asked[2] === 'sources.hear') await w.sql`delete from knowledge_source_channels`
          return store.inArea(...asked)
        },
      }),
      clock: w.clock, isOn: () => true, ring: () => expect.unreachable(), log: { info: () => {} },
    })
    expect(await arrivesAt(door)(late)).toMatchObject({ status: 401 })
    expect(await news(source.id)).toMatchObject({ taken: 0 })
  })

  test('a notice from long ago is known by its number, and one that was only overtaken counts', async () => {
    const source = await w.add('google', ['Laptops'])
    await w.settle()
    await pass(3)
    const numbered = (number: number) => arrivesAt(w.door)({ ...last(), headers: { ...last().headers, 'x-goog-message-number': String(number), 'x-goog-resource-state': 'change' } })
    for (const number of [500, 450, 399, 12]) expect(await numbered(number)).toMatchObject({ status: 202 })
    expect(await news(source.id)).toMatchObject({ taken: 2, repeated: 2, refused: 0 })
  })

  test('nobody has shown Google that the address is ours: the page says what Google said', async () => {
    w.docs.google.notices.foreign.add('runtime.example.com')
    const source = await w.add('google', ['Laptops'])
    await w.settle()
    expect(await news(source.id)).toMatchObject({ state: 'looks', why: 'refused', aboutWhy: 'push.webhookUrlUnauthorized' })
    expect(channels()).toEqual([])
  })

  test('Google has lost a channel without a word: after the next change that the hourly reading finds there is a new one', async () => {
    const source = await w.add('google', ['Laptops'])
    await w.settle()
    await pass(3)
    w.docs.google.notices.remove()
    drive.change('Setup/VPN.md', guide('the detour'))
    await pass(62)
    expect(await w.finds(SVEN, 'detour')).toContain('VPN')
    await pass(4)
    expect(channels()).toHaveLength(1)
    expect(await news(source.id)).toMatchObject({ state: 'arrive', why: null })
    drive.change('Setup/VPN.md', guide('the shortcut'))
    await pass(1)
    expect(await w.finds(SVEN, 'shortcut')).toContain('VPN')
    expect((await readings(source.id))[0]).toMatchObject({ because: 'notice' })
  })
})

describe('systems that send no notices are asked every five minutes', () => {
  for (const product of ['cloud', 'datacenter'] as const)
    test(`Confluence (${product}): a page, a file on it, and what is changed in another space`, async () => {
      const { wiki, users, reader } = w.wiki(product)
      const space = wiki.space('GUIDE', 'Guides', { readers: [{ person: users.sven! }, { person: users.olga! }, { person: reader }] })
      const other = wiki.space('OTHER', 'Others', { readers: [{ person: reader }] })
      const lunch = other.addPage({ title: 'Lunch', body: '<p>Soup.</p>' })
      const top = space.addPage({ title: 'Setup', body: '<p>Set up the laptop.</p>' })
      const source = await w.add(product === 'cloud' ? 'wiki' : 'own-wiki', ['Guides'])
      await w.settle()
      const first = await news(source.id)
      expect(first).toMatchObject({ state: 'looks', why: 'no_notices', address: null })
      expect(first.lookAt!.getTime() - w.clock.now().getTime()).toBeLessThanOrEqual(5 * MINUTE)
      await pass(12)
      const quiet = (await readings(source.id)).length
      // each look is one or two short questions
      w.docs.server.forget()
      await pass(20)
      expect(await readings(source.id)).toHaveLength(quiet)
      const asked = w.docs.server.seen.length
      expect(asked).toBeGreaterThanOrEqual(4)
      expect(asked).toBeLessThanOrEqual(12)

      wiki.change(top, { body: '<p>Take the detour with the laptop.</p>' })
      await pass(6)
      expect(await w.finds(SVEN, 'detour')).toEqual(['Setup'])
      expect((await readings(source.id))[0]).toMatchObject({ because: 'look', heard: 0 })
      wiki.attach(top, 'printer.md', guide('the printer'))
      await pass(6)
      expect(await w.finds(SVEN, 'printer')).toHaveLength(1)
      const before = (await readings(source.id)).length
      wiki.change(lunch, { body: '<p>Salad.</p>' })
      wiki.attach(lunch, 'menu.md', '# Menu\n\nSalad.\n')
      await pass(6)
      expect(await readings(source.id)).toHaveLength(before)
      // nobody asks more often because somebody presses the button for notices
      expect((await w.sources.askAgain(AREA, OLGA, BASE, source.id)).news).toMatchObject({ state: 'looks', why: 'no_notices' })
    })

  test('Confluence in the cloud, with a token that may not search: files are found within an hour', async () => {
    const { wiki, users, reader } = w.wiki('cloud')
    wiki.token('made-up-token-without-search', { account: reader, scopes: ['page', 'space', 'space.permission', 'attachment', 'label', 'hierarchical-content', 'folder', 'group', 'user'].map((one) => `read:${one}:confluence`) })
    w.connections.set('wiki', { ...w.connections.get('wiki')!, secret: 'made-up-token-without-search' })
    const space = wiki.space('GUIDE', 'Guides', { readers: [{ person: users.sven! }, { person: users.olga! }, { person: reader }] })
    const top = space.addPage({ title: 'Setup', body: '<p>Set up the laptop.</p>' })
    await w.add('wiki', ['Guides'])
    await w.settle()
    await pass(10)
    wiki.attach(top, 'printer.md', guide('the printer'))
    await pass(1)
    wiki.change(top, { body: '<p>Take the detour with the laptop.</p>' })
    await pass(6)
    expect(await w.finds(SVEN, 'detour')).toEqual(['Setup'])
    wiki.attach(top, 'screen.md', guide('the screen'))
    await pass(62)
    expect(await w.finds(SVEN, 'screen')).toHaveLength(1)
  })

  test('Notion: a page below the chosen one, and one that is not of this place', async () => {
    const { notion } = w.docs
    const connection = notion.connection('Runtime')
    w.connections.set('notion', { settings: { system: 'notion', sign_in: 'token' }, secret: connection.token })
    const top = notion.page('Handbook', { text: 'How somebody sets up a laptop.' })
    const elsewhere = notion.page('Lunch', { text: 'Soup.' })
    for (const page of [top, elsewhere]) page.share(connection)
    const printer = notion.page('Printer', { in: top, text: 'The printer of the laptop.' })
    const source = await w.add('notion', ['Handbook'])
    await w.settle()
    await pass(12)
    expect(await news(source.id)).toMatchObject({ state: 'looks', why: 'no_notices' })
    const quiet = (await readings(source.id)).length
    elsewhere.write('Salad.')
    await pass(12)
    expect(await readings(source.id)).toHaveLength(quiet)
    printer.write('The printer has moved to the attic.')
    await pass(6)
    expect(await w.finds(SVEN, 'attic')).toEqual(['Printer'])
    // an edit has only a minute, so it is looked at once more, and then it is quiet again
    await pass(12)
    expect((await readings(source.id)).length).toBeLessThanOrEqual(quiet + 2)
  })

  test('a system that wants to be left alone is left alone, and one that is away is asked again later', async () => {
    const { wiki, users, reader } = w.wiki('cloud')
    const space = wiki.space('GUIDE', 'Guides', { readers: [{ person: users.sven! }, { person: reader }] })
    space.addPage({ title: 'Setup', body: '<p>Set up the laptop.</p>' })
    const source = await w.add('wiki', ['Guides'])
    await w.settle()
    await pass(7)
    const remove = w.docs.server.fail({ path: '/wiki/', times: 1_000 }, { kind: 'status', status: 429, retryAfter: 1_800 })
    w.docs.server.forget()
    await pass(25)
    const asked = w.docs.server.seen.length
    expect(asked).toBeLessThanOrEqual(8)
    remove()
    await pass(15)
    expect(await news(source.id)).toMatchObject({ state: 'looks', why: 'no_notices' })
    expect((await readings(source.id))[0]).toMatchObject({ state: 'done' })
  })
})
