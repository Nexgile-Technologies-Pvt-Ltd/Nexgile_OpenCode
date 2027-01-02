/** SRC-10 (#913): a space of a made-up Confluence Data Center through the relay. How a space is read is tested in platform-api, which has the code. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { RelayReaders, type RelayItem } from '@nexgile/platform-client/schemas/relay'
import { createFakeConfluence, type ConfluencePerson, type ConfluenceSpace, type FakeConfluence } from '../../platform-api/test/fakes/fake-confluence.ts'
import { serveSources, type SourceServer } from '../../platform-api/test/fakes/source-server.ts'
import type { SourceOf } from '../src/config.ts'
import { confluenceSource } from '../src/confluence.ts'
import { hostEntryOf } from '../src/hosts.ts'
import { networkOf } from '../src/network.ts'
import type { Source } from '../src/sources.ts'

const TOKEN = 'made-up-personal-access-token'
const never = new AbortController().signal
let server: SourceServer
let wiki: FakeConfluence
let current: FakeConfluence
let ada: ConfluencePerson
let reader: ConfluencePerson
let spaces: { SHOP: ConfluenceSpace; HR: ConfluenceSpace }

beforeAll(async () => {
  server = await serveSources([{ answersFor: () => true, handle: (r) => current.handle(r), failure: (s, r) => current.failure(s, r) }])
})
afterAll(() => server.stop())
beforeEach(() => {
  server.forget()
  server.clearFaults()
  wiki = current = createFakeConfluence({ product: 'datacenter', address: `http://127.0.0.1:${server.port}/wiki` })
  ada = wiki.person('Ada Example', 'ada@example.test')
  reader = wiki.person('Relay', 'relay@example.test', { admin: true })
  wiki.token(TOKEN, { account: reader })
  spaces = { SHOP: wiki.space('SHOP', 'Shop'), HR: wiki.space('HR', 'People') }
})
const source = (over: Partial<SourceOf<'confluence'>> = {}, opts: { links?: boolean } = {}): Source =>
  confluenceSource({ kind: 'confluence', ref: 'wiki', name: 'Wiki', address: wiki.address, space: 'SHOP', token: TOKEN, ...over }, networkOf([hostEntryOf(`127.0.0.1:${server.port}`)!]), { links: opts.links ?? false, now: Date.now })
async function all(from: Source, run: string = crypto.randomUUID()): Promise<RelayItem[]> {
  const items: RelayItem[] = []
  let marker: string | null = null
  do {
    const page = await from.list(marker, run, never)
    items.push(...page.items)
    marker = page.more ? page.marker : null
  } while (marker !== null)
  return items
}
const textOf = async (from: Source, externalId: string) => new Response((await from.read({ externalId, version: null }, never)).body).text()

describe('a space', () => {
  test('is listed with its pages, their places and their files, and nothing of another space', async () => {
    const top = spaces.SHOP.addPage({ title: 'Checkout', body: '<p>How to pay</p>', by: ada })
    const below = spaces.SHOP.addPage({ title: 'Vouchers', body: '<p>Vouchers</p>', parent: top })
    wiki.attach(below, 'rates.csv', 'a,b')
    spaces.HR.addPage({ title: 'Salaries', body: '<p>secret</p>' })
    const items = await all(source())
    expect(items.map((i) => [...i.folderPath, i.name].join('/')).toSorted()).toEqual(['Checkout/Checkout.html', 'Checkout/Vouchers - rates.csv', 'Checkout/Vouchers.html'])
    expect(items.every((i) => i.url === null)).toBe(true)
    expect((await all(source({}, { links: true }))).every((i) => i.url?.startsWith(wiki.address))).toBe(true)
  })

  test("SRC-15: is listed with the labels of each page, also for the files attached to it: which of them say how confidential it is, Nexgile knows", async () => {
    const page = spaces.SHOP.addPage({ title: 'Terms', body: '<p>x</p>', labels: ['streng-vertraulich', 'release-notes'] })
    wiki.attach(page, 'limits.csv', 'five')
    const from = source()
    const plain = spaces.SHOP.addPage({ title: 'Home', body: '<p>x</p>' })
    const labels = async () => Object.fromEntries((await all(from)).map((i) => [i.name, i.labels?.toSorted()]))
    expect(await labels()).toEqual({ 'Terms.html': ['release-notes', 'streng-vertraulich'], 'Terms - limits.csv': ['release-notes', 'streng-vertraulich'], 'Home.html': [] })
    wiki.label(plain, 'confidential')
    expect((await labels())['Home.html']).toEqual(['confidential'])
    // and with its bytes, for a label that it got since it was listed
    expect((await from.read({ externalId: plain, version: null }, never)).labels).toEqual(['confidential'])
  })

  test('is found by a key in small letters', async () => {
    spaces.SHOP.addPage({ title: 'Checkout', body: '<p>x</p>' })
    expect(await all(source({ space: 'shop' }))).toHaveLength(1)
  })

  test('a list that was under way begins again after a restart of the relay, and is whole', async () => {
    for (let i = 0; i < 3; i++) spaces.SHOP.addPage({ title: `Page ${i}`, body: '<p>x</p>' })
    const run = crypto.randomUUID()
    const first = await source().list(null, run, never)
    expect(first.more).toBe(true)
    // the program was started again
    const after = source()
    const again = await after.list(first.marker, run, never)
    expect(again).toMatchObject({ items: [], more: true })
    expect(again.marker).not.toBe(first.marker)
    // and once more before the next page: never the same marker twice, which would be a list that leads to itself
    const third = await source().list(again.marker, run, never)
    expect(third.marker).not.toBe(again.marker)
    const names: string[] = []
    let marker: string | null = again.marker
    for (let more = true; more; ) {
      const page = await after.list(marker, run, never)
      names.push(...page.items.map((i) => i.name))
      ;({ marker, more } = page)
    }
    expect(names.toSorted()).toEqual(['Page 0.html', 'Page 1.html', 'Page 2.html'])
  })

  test('two lists of the same space at the same time do not disturb each other', async () => {
    const top = spaces.SHOP.addPage({ title: 'Checkout', body: '<p>x</p>' })
    for (let i = 0; i < 3; i++) spaces.SHOP.addPage({ title: `Page ${i}`, body: '<p>x</p>', parent: top })
    const from = source()
    const lists = [0, 1].map(() => ({ run: crypto.randomUUID(), marker: null as string | null, more: true, names: [] as string[], steps: 0 }))
    while (lists.some((l) => l.more)) {
      for (const list of lists.filter((l) => l.more)) {
        const page = await from.list(list.marker, list.run, never)
        list.names.push(...page.items.map((i) => [...i.folderPath, i.name].join('/')))
        list.marker = page.marker
        list.more = page.more
        if (++list.steps > 20) throw new Error('the list does not end')
      }
    }
    expect(lists[0]!.names.toSorted()).toEqual(['Checkout/Checkout.html', 'Checkout/Page 0.html', 'Checkout/Page 1.html', 'Checkout/Page 2.html'])
    expect(lists[1]!.names.toSorted()).toEqual(lists[0]!.names.toSorted())
  })
})

describe('an order for a page', () => {
  test('of this space is done; of another space it is not there, although the token opens it', async () => {
    const [mine, other] = [spaces.SHOP.addPage({ title: 'Checkout', body: '<p>How to pay</p>' }), spaces.HR.addPage({ title: 'Salaries', body: '<p>secret</p>' })]
    const file = wiki.attach(other, 'salaries.csv', 'secret')
    const from = source()
    await all(from)
    expect(await textOf(from, mine)).toContain('How to pay')
    for (const id of [other, file, `att${file.replace(/\D/g, '')}`, '../user/current', '1?x=1', '']) await expect(from.read({ externalId: id, version: null }, never)).rejects.toMatchObject({ code: 'not_found' })
    // nor without a list before, as after a restart
    expect(await textOf(source(), mine)).toContain('How to pay')
    await expect(source().read({ externalId: other, version: null }, never)).rejects.toMatchObject({ code: 'not_found' })
    const read = RelayReaders.parse(await source().readers({ items: [{ externalId: other, attachedTo: null }, { externalId: mine, attachedTo: null }], groups: [], wide: true }, never))
    expect(read.files.find((f) => f.externalId === mine)).toHaveProperty('layers')
    expect(read.files.find((f) => f.externalId === other)).not.toHaveProperty('layers')
  })
})

describe('how it is', () => {
  test('well, with who may open its pages only when the account may see that', async () => {
    expect(await source().check(never)).toEqual({ problem: null, readers: 'all' })
    const plain = wiki.person('Plain', 'plain@example.test')
    wiki.token('plain', { account: plain })
    expect(await source({ token: 'plain' }).check(never)).toEqual({ problem: null, readers: 'none' })
  })
  test('not well: the token, the space, the version, or what answers there', async () => {
    expect(await source({ token: 'wrong' }).check(never)).toMatchObject({ problem: 'credential_refused' })
    expect(await source({ space: 'NONE' }).check(never)).toMatchObject({ problem: 'places_closed' })
    wiki.hasScan = false
    expect(await source().check(never)).toMatchObject({ problem: 'version_too_old' })
    server.fail({ path: 'user/current' }, { kind: 'status', status: 200, body: '<html>Intranet</html>' })
    expect(await source().check(never)).toMatchObject({ problem: 'not_confluence' })
    server.fail({ path: 'user/current' }, { kind: 'cut' })
    expect(await source().check(never)).toMatchObject({ problem: 'unreachable' })
  })
})
