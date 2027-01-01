/**
 * A knowledge base that writes its vectors into a store of the company (KBS-7), on a real PostgreSQL: a search there finds exactly what our own
 * database finds, for every reader, version and condition, whatever happens to the store. The store is made up; the real ones are asked in
 * `connectors/company-index/__tests__/programs.integration.ts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { DocumentSearch, OwnIndexSearch, type OwnIndexPlace, OwnIndexWriter, type OwnWriterParts, type SearchQuestion } from '../../search/index.ts'
import { MadeUpOwn, placesOf } from '../../search/__tests__/made-up-own.ts'
import { IndexAway } from '../../search/stores/index.ts'
import { fillOwnIndexesAgain, listOwnIndexes, listTroubles, setOwnIndexState } from '../../store/index.ts'
import { madeUpModels, madeUpVectorModel, randomFrom } from '../../testing/index.ts'
import type { GivenDocument } from '../index.ts'
import { ADA, AREA, type BasesWorld, basesWorld, DAY, EDDIE, OLGA, RULES } from './world.ts'

const signal = new AbortController().signal
const first = madeUpVectorModel({ least: null })
const models = madeUpModels(first)
const CLERK = ['role:clerk']
const HEAD = ['role:finance-head']

let w: BasesWorld
let made: MadeUpOwn
let places: Map<string, OwnIndexPlace>
let writer: OwnIndexWriter
let own: OwnIndexSearch
let search: DocumentSearch
let base = ''
let count = 0
const held = new Set<string>()

const write = (more: Partial<OwnWriterParts> = {}) =>
  new OwnIndexWriter({ store: w.t.store, clock: w.clock, places: placesOf(places), areas: () => [AREA], isStopped: async (area) => w.stopped.has(area), isHeld: async (_, connection) => held.has(connection), mayLeave: (_, value) => Promise.resolve(value), log: { info: () => {}, warn: () => {} }, ...more })

beforeAll(async () => {
  w = await basesWorld({ models })
})
afterAll(() => w.drop())
beforeEach(async () => {
  models.now = first
  held.clear()
  w.stopped.clear()
  base = `own-${++count}`
  made = new MadeUpOwn()
  places = new Map([[base, made.place()]])
  writer = write()
  own = new OwnIndexSearch({ store: w.t.store, clock: w.clock, places: placesOf(places), isHeld: async (_, connection) => held.has(connection), mayLeave: (_, value) => Promise.resolve(value), log: { info: () => {}, warn: () => {} }, onProblem: (area, its) => writer.notAnswering(area, its), withinMs: 1_000 })
  search = new DocumentSearch({ store: w.t.store, clock: w.clock, models, forVendor: async (_, text) => text, ownIndexes: own })
  await w.bases.make(AREA, ADA, { id: base, ...RULES })
})
/** Everything that ever stood over there is right: nobody wrote twice, or in two places at once. */
const nothingWrong = () => expect(made.mistakes).toEqual([])

const vectors = async (id = base) => {
  for (let i = 0; i < 20; i++) {
    await w.indexer.round(AREA, signal)
    await w.read()
    if ((await w.bases.get(AREA, ADA, id)).waiting === 0) return
  }
}
async function bring(put: GivenDocument[], remove: string[] = []): Promise<void> {
  await w.bases.change(AREA, EDDIE, base, { put, ...(remove.length > 0 && { remove }) })
  await w.read()
  await vectors()
}
const HANDBOOK: GivenDocument[] = [
  { key: 'refund', text: '# Refund\n\nWe reimburse at most 80 euros a night.\n\n## Time\n\nThe money is there after 14 days.', fields: { country: ['DE'] } },
  { key: 'legal', text: '# Refund of groups\n\nA large group gets 900 euros.', readers: HEAD, fields: { country: ['DE'] } },
  { key: 'clerks', text: '# Refund at the desk\n\nThe desk pays 20 euros at once.', readers: CLERK, fields: { country: ['AT'] } },
  { key: 'absence', text: '# Absence\n\nEveryone has 25 days of annual leave.' },
  { key: 'pump', text: '# Pump\n\nThe pump P-20 has a warranty of two years.', fields: { country: ['CH'] } },
]
/** Each part under a heading of its own. */
const many = (documents: number, parts: number): GivenDocument[] => Array.from({ length: documents }, (_, n) => ({ key: `doc-${n}`, text: Array.from({ length: parts }, (_, i) => `## Rule ${n}.${i}\n\nNumber ${i} of the rules in chapter ${n} says what holds there.`).join('\n\n') }))
const asked = (more: Partial<SearchQuestion> = {}): SearchQuestion => ({ areaId: AREA, shelf: { kind: 'base', owner: base }, edition: 1, question: 'How much is the refund for a night?', by: 'meaning', limit: 10, ...more })
const plain = (answer: Awaited<ReturnType<DocumentSearch['ask']>>) => answer && { ...answer, ms: 0, savedMs: 0, parts: answer.parts.map(({ of, number, likeness, text }) => ({ name: of.name, number, likeness: likeness!.toFixed(4), text })) }
/** Of parts that say the same as much, any one can stand first, and at the end of the answer any one of them can be left out. */
const inOrder = (answer: ReturnType<typeof plain>) => {
  if (!answer) return answer
  const last = answer.more ? answer.parts.at(-1)?.likeness : undefined
  return { ...answer, parts: answer.parts.map((one) => (one.likeness === last ? { likeness: last } : one)).sort((a, b) => Number(b.likeness) - Number(a.likeness) || (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)) }
}
/** The same as our own database, and it was the store that was asked. */
async function same(more: Partial<SearchQuestion> = {}): Promise<string[]> {
  const before = made.calls.near
  const there = plain(await search.ask(asked(more)))
  expect({ asking: more, ...inOrder(there) }).toEqual({ asking: more, ...inOrder(plain(await w.search.ask(asked(more))))! })
  expect(made.calls.near).toBeGreaterThan(before)
  return there!.parts.map(({ name }) => name)
}
const rows = () => w.t.store.inArea(AREA, (tx) => listOwnIndexes(tx, base))
const over = () => [...made.indexes.values()].flatMap(({ parts }) => [...parts.values()])
const troubles = async () => (await w.t.store.inArea(AREA, (tx) => listTroubles(tx))).filter(({ code }) => code.startsWith('index.own_')).map(({ code, about, message }) => ({ code, about, message })).filter(({ about }) => about.base === base)

describe('What is written over there', () => {
  test('is every part with its versions, and nobody learns a word, a role or a name of a document from it', async () => {
    await bring(HANDBOOK)
    await writer.round(AREA, signal)
    expect(await rows()).toMatchObject([{ base, state: 'ready', wholeTo: 1, size: 384, model: 'made-up@1:384', failures: 0, problem: null }])
    expect(await writer.now(AREA, base)).toMatchObject({ state: 'ready', documents: 5, parts: over().length, waiting: 0, problem: null })
    expect([...made.indexes.keys()][0]).toMatch(new RegExp(`^nexgile-finance-${base}-[a-z0-9]{10}$`))
    expect(over().length).toBeGreaterThan(5)
    const there = JSON.stringify(over().map(({ vector: _, ...one }) => one))
    // the short one as a value only: the readers are letters by chance
    for (const word of ['refund', 'euros', 'clerk', 'finance-head', 'pump', '"DE"']) expect([word, there.includes(word)]).toEqual([word, false])
    expect(new Set(over().map(({ readers }) => readers.join())).size).toBe(3)
    nothingWrong()
  })

  test('is written once: nothing is asked of the store when nothing is new', async () => {
    await bring(HANDBOOK)
    await writer.round(AREA, signal)
    const before = { ...made.calls }
    for (let i = 0; i < 3; i++) await writer.round(AREA, signal)
    expect(made.calls).toEqual(before)
    // another program looks once, and writes nothing either
    await write().round(AREA, signal)
    expect(made.calls).toEqual(before)
  })

  test('is nothing at all for a base without a document, and its index comes with the first one', async () => {
    await writer.round(AREA, signal)
    expect([await rows(), await writer.now(AREA, base)]).toEqual([[], { state: 'empty', name: null, since: null, problem: null, documents: 0, parts: 0, waiting: 0 }])
    expect(plain(await search.ask(asked()))?.parts ?? []).toEqual([])
    await bring(HANDBOOK.slice(0, 1))
    // its document has vectors, so nobody reads any more that there is nothing to write
    expect(await writer.now(AREA, base)).toMatchObject({ state: 'begins', name: null, documents: 0 })
    await writer.round(AREA, signal)
    expect(await same()).toEqual(['refund', 'refund'])
    expect(await writer.now(AREA, 'another-base')).toBeNull()
  })
})

describe('A search over there finds what our own database finds', () => {
  test('for every reader, and with conditions on the fields', async () => {
    await bring(HANDBOOK)
    await writer.round(AREA, signal)
    expect(new Set(await same())).toEqual(new Set(['refund', 'legal', 'clerks', 'absence', 'pump']))
    expect(await same({ reader: CLERK })).not.toContain('legal')
    expect(await same({ reader: HEAD })).not.toContain('clerks')
    expect(new Set(await same({ reader: [] }))).toEqual(new Set(['refund', 'absence', 'pump']))
    // few documents fit: they are compared here, and the store is not asked
    const before = made.calls.near
    for (const reader of [undefined, CLERK, HEAD]) for (const country of ['DE', 'AT', 'FR']) {
      const more = { ...(reader && { reader }), where: [{ field: 'country', is: 'one_of', values: [country], orEmpty: false }] } as unknown as Partial<SearchQuestion>
      expect(plain(await search.ask(asked(more)))).toEqual(plain(await w.search.ask(asked(more))))
    }
    expect(made.calls.near).toBe(before)
    nothingWrong()
  })

  test('in every version, also after somebody went back to an older one, and while a new one is not over there yet', async () => {
    await bring(HANDBOOK)
    await writer.round(AREA, signal)
    await bring([{ key: 'refund', text: '# Refund\n\nWe reimburse at most 95 euros a night.' }], ['pump'])
    // the store does not know of version 2 yet
    expect(await writer.now(AREA, base)).toMatchObject({ state: 'ready', waiting: 3 })
    for (const edition of [1, 2]) await same({ edition })
    expect(plain(await search.ask(asked({ edition: 2, limit: 1 })))!.parts[0]!.text).toContain('95 euros')
    await writer.round(AREA, signal)
    // the page counts the four documents of version 2. Those of version 1 lie there, too
    const { documents, parts } = (await writer.now(AREA, base))!
    expect([documents, parts < over().length]).toEqual([4, true])
    for (const edition of [1, 2]) await same({ edition })
    // version 3 has the documents of version 1 again: they stand in versions 1 and 3, and not in 2
    await w.bases.back(AREA, OLGA, base, 1)
    for (const edition of [1, 2, 3]) await same({ edition })
    await writer.round(AREA, signal)
    for (const edition of [1, 2, 3]) for (const reader of [undefined, CLERK, HEAD, []]) await same({ edition, ...(reader && { reader }) })
    expect(plain(await search.ask(asked({ edition: 2, limit: 1 })))!.parts[0]!.text).toContain('95 euros')
    expect(await rows()).toMatchObject([{ wholeTo: 3 }])
    nothingWrong()
  })

  test('from the moment on in which others may read a document, and in which it is erased', async () => {
    await bring(HANDBOOK)
    await writer.round(AREA, signal)
    await w.bases.setReaders(AREA, EDDIE, base, 'refund', HEAD)
    await w.bases.setReaders(AREA, EDDIE, base, 'legal', null)
    for (const reader of [CLERK, HEAD, []]) await same({ reader })
    expect(await same({ reader: CLERK })).not.toContain('refund')
    expect(await same({ reader: CLERK })).toContain('legal')
    await writer.round(AREA, signal)
    for (const reader of [CLERK, HEAD, []]) await same({ reader })
    expect(await rows()).toMatchObject([{ wholeTo: 1 }])

    const { length } = over()
    await w.bases.erase(AREA, OLGA, base, 'refund')
    expect(await same()).not.toContain('refund')
    await writer.round(AREA, signal)
    expect(over().length).toBe(length - 2)
    expect(await same()).not.toContain('refund')
    nothingWrong()
  })

  test('over many documents, versions and readers, whatever the questions are', async () => {
    const random = randomFrom(2000)
    const words = ['refund', 'invoice', 'warranty', 'night', 'pump', 'leave', 'customer', 'delivery', 'contract', 'travel', 'hotel', 'euros']
    const text = () => Array.from({ length: 4 + random.below(12) }, () => random.pick(words)).join(' ')
    const some = (change: number): GivenDocument => ({ key: `doc-${random.below(60)}`, text: `# ${random.pick(words)} ${change}\n\n${text()}\n\n## More\n\n${text()}`, readers: random.pick([['role:a'], ['role:b'], ['role:a', 'role:b'], 'all' as const]) })
    for (let change = 0; change < 8; change++) {
      const put = [...new Map(Array.from({ length: 25 }, () => some(change)).map((one) => [one.key, one])).values()]
      await bring(put)
      if (change % 2 === 0) await writer.round(AREA, signal)
      if (change === 5) await w.bases.back(AREA, OLGA, base, 2)
      const { latest } = await w.bases.get(AREA, ADA, base)
      for (let i = 0; i < 12; i++) await same({ question: `${random.pick(words)} ${random.pick(words)}`, edition: 1 + random.below(latest), limit: 1 + random.below(20), ...(random.below(4) > 0 && { reader: random.pick([['role:a'], ['role:b'], ['role:c']]) }) })
    }
    nothingWrong()
  }, 60_000)
})

describe('Whatever somebody does to the store', () => {
  beforeEach(async () => {
    await bring(HANDBOOK)
    await writer.round(AREA, signal)
  })

  test('nobody sees a part that they may not see, and no answer names what is not ours', async () => {
    const all = over().map(({ document, number }) => ({ document, number, likeness: 1 }))
    made.answers = () => [...all, { document: 'x\' or 1=1', number: 1, likeness: 2 }, { document: Bun.randomUUIDv7(), number: 1, likeness: 2 }, { document: all[0]!.document, number: 999, likeness: 2 }, { document: all[0]!.document, number: 1.5, likeness: 2 }, { document: all[0]!.document, number: 2 ** 40, likeness: 2 }]
    for (const reader of [CLERK, HEAD, []]) await same({ reader })
    // an older version is not mixed in either
    await bring([{ key: 'refund', text: '# Refund\n\nWe reimburse at most 95 euros a night.' }])
    await writer.round(AREA, signal)
    const [both] = [over().map(({ document, number }) => ({ document, number, likeness: 1 }))]
    made.answers = () => both!
    await same({ edition: 1 })
    await same({ edition: 2 })
  })

  test('one that gives too little or nothing is not believed, and is filled again', async () => {
    made.answers = () => []
    expect(plain(await search.ask(asked()))).toEqual(plain(await w.search.ask(asked())))
    made.answers = (found) => found.slice(0, 1)
    expect(plain(await search.ask(asked()))).toEqual(plain(await w.search.ask(asked())))
    made.answers = null
    // somebody has emptied it
    for (const { parts } of made.indexes.values()) parts.clear()
    expect(plain(await search.ask(asked()))).toEqual(plain(await w.search.ask(asked())))
    w.later(0)
    const slow = writer.round(AREA, signal)
    for (let i = 0; i < 40; i++) {
      w.later(3_000)
      await Bun.sleep(25)
    }
    await slow
    w.later(700_000)
    await writer.round(AREA, signal)
    expect(await rows()).toMatchObject([{ state: 'ready' }])
    expect(over().length).toBeGreaterThan(5)
    await same()
  }, 60_000)

  test('an index that somebody has deleted there is made and filled once more', async () => {
    const [name] = made.indexes.keys()
    made.indexes.clear()
    expect(plain(await search.ask(asked()))).toEqual(plain(await w.search.ask(asked())))
    await writer.round(AREA, signal)
    expect(await rows()).toMatchObject([{ state: 'begins', wholeTo: 0, failures: 1, problem: expect.stringMatching(/has no index/) }])
    w.later(60_000)
    await writer.round(AREA, signal)
    expect(await rows()).toMatchObject([{ state: 'ready', name, failures: 0, problem: null }])
    await same()
    nothingWrong()
  })

  test('the database comes back from a backup and the store does not: all is written once more, and what only the store has is found by nobody', async () => {
    // since the backup, somebody has deleted the document about refunds, and brought one that this database does not know
    const [index] = made.indexes.values()
    const [ids] = (await w.sql`select array_agg(id::text) as ids from search_documents where name = 'refund'`) as unknown as [{ ids: string[] }]
    const gone = [...index!.parts.values()].filter(({ document }) => ids.ids.includes(document))
    expect(gone.length).toBeGreaterThan(0)
    for (const { id } of gone) index!.parts.delete(id)
    const [strange, id] = [crypto.randomUUID(), crypto.randomUUID()]
    index!.parts.set(id, { ...gone[0]!, id, document: strange })
    // nothing here says so, and the look at all of them compares only what is written down
    await writer.round(AREA, signal)
    expect(over().filter(({ document }) => ids.ids.includes(document))).toEqual([])

    expect(await w.t.store.asAdministrator((tx) => fillOwnIndexesAgain(tx, w.clock.now()))).toBeGreaterThan(0)
    expect(await rows()).toMatchObject([{ state: 'fills', wholeTo: 0 }])
    const before = made.calls.near
    expect(plain(await search.ask(asked()))).toEqual(plain(await w.search.ask(asked())))
    expect(made.calls.near).toBe(before)
    await writer.round(AREA, signal)
    expect(await rows()).toMatchObject([{ state: 'ready', failures: 0, problem: null }])
    expect(over().filter(({ document }) => ids.ids.includes(document))).toHaveLength(gone.length)
    expect(await same()).toContain('refund')
  })

  test('a store that is away: searches are answered here, it is left alone for a while, and somebody is told until it is back', async () => {
    made.fault = () => new IndexAway('no_answer', 'The made-up store does not answer.', true)
    const before = made.calls.near
    for (let i = 0; i < 5; i++) expect(plain(await search.ask(asked()))).toEqual(plain(await w.search.ask(asked())))
    expect(made.calls.near).toBe(before + 1)
    await bring([{ key: 'new', text: '# New\n\nThe refund of a day is 10 euros.' }])
    expect(plain(await search.ask(asked({ edition: 2 })))).toEqual(plain(await w.search.ask(asked({ edition: 2 }))))
    await writer.round(AREA, signal)
    expect([(await rows())[0]!.failures, await troubles()]).toEqual([1, []])
    // not before its time
    await writer.round(AREA, signal)
    expect((await rows())[0]!.failures).toBe(1)
    w.later(6_000)
    await writer.round(AREA, signal)
    expect(await troubles()).toMatchObject([{ code: 'index.own_away', about: { base, connection: 'vectors' }, message: expect.stringMatching(/cannot write into its index\. The made-up store does not answer\. Until it does/) }])
    expect(await writer.now(AREA, base)).toMatchObject({ state: 'ready', waiting: 1, problem: 'The made-up store does not answer.' })
    made.fault = null
    await writer.hurry(AREA, base)
    await writer.round(AREA, signal)
    expect([await troubles(), (await rows())[0]!.problem]).toEqual([[], null])
    w.later(31_000)
    await same({ edition: 2 })
  })

  test('a store that works again: it is said while most of the documents are still to be written, and not only when all of them are there', async () => {
    await bring(many(3, 1_200))
    made.fault = () => new IndexAway('no_answer', 'The made-up store does not answer.', true)
    for (const wait of [0, 6_000, 12_000]) {
      w.later(wait)
      await writer.round(AREA, signal)
    }
    expect([(await rows())[0], await troubles()]).toMatchObject([{ failures: 3, problem: 'The made-up store does not answer.' }, [{ code: 'index.own_away' }]])
    made.fault = null
    w.later(24_000)
    const seen: unknown[] = []
    // each request takes half a minute there
    made.before = async (what) => {
      if (what !== 'put') return
      seen.push((await rows())[0]!.problem)
      w.later(40_000)
    }
    await writer.round(AREA, signal)
    expect(seen.length).toBeGreaterThan(3)
    expect([seen[0], seen.at(-1)]).toEqual(['The made-up store does not answer.', null])
    made.before = null
    expect([await rows(), await troubles()]).toMatchObject([[{ state: 'ready', failures: 0, problem: null }], []])
  })

  test('somebody puts it right: what then does not work is tried again soon, as if it had never failed', async () => {
    await bring([{ key: 'new', text: '# New\n\nThe refund of a day is 10 euros.' }])
    made.fault = () => new IndexAway('no_settings', 'The connection has no secret yet.', false)
    for (const wait of [0, 6_000, 12_000, 24_000]) {
      w.later(wait)
      await writer.round(AREA, signal)
    }
    expect((await rows())[0]!.failures).toBe(4)
    await writer.hurry(AREA, base)
    await writer.round(AREA, signal)
    expect((await rows())[0]!.failures).toBe(1)
    made.fault = null
    w.later(6_000)
    await writer.round(AREA, signal)
    expect(await rows()).toMatchObject([{ state: 'ready', failures: 0, problem: null }])
  })

  test('a store that is slow: the question waits a moment, and is answered here', async () => {
    made.before = (what) => (what === 'near' ? Bun.sleep(3_000) : undefined)
    const begun = performance.now()
    expect(plain(await search.ask(asked()))).toEqual(plain(await w.search.ask(asked())))
    expect(performance.now() - begun).toBeLessThan(2_000)
    expect(plain(await search.ask(asked()))).toEqual(plain(await w.search.ask(asked())))
    expect(performance.now() - begun).toBeLessThan(2_500)
  })

  test('whoever asks can go away in the middle', async () => {
    made.before = (what) => (what === 'near' ? Bun.sleep(3_000) : undefined)
    const gone = new AbortController()
    const asking = search.ask(asked({ signal: gone.signal })).then(() => 'answered', (error: unknown) => (error as Error).name)
    await Bun.sleep(100)
    gone.abort()
    expect(await asking).toBe('AbortError')
    // the store is not blamed for that
    made.before = null
    await same()
  })
})

describe('What people do', () => {
  test('Stop and a connection that is held back: nothing is written, and nothing is asked', async () => {
    await bring(HANDBOOK)
    held.add('vectors')
    await writer.round(AREA, signal)
    held.clear()
    w.stopped.add(AREA)
    await writer.round(AREA, signal)
    w.stopped.clear()
    expect(made.calls).toEqual({ make: 0, put: 0, remove: 0, drop: 0, near: 0 })
    await writer.round(AREA, signal)
    held.add('vectors')
    const before = made.calls.near
    expect(plain(await search.ask(asked()))).toEqual(plain(await w.search.ask(asked())))
    expect(made.calls.near).toBe(before)
    expect(await writer.takeAway(AREA, base, signal).catch((error: IndexAway) => error.code)).toBe('stopped')
    expect(made.indexes.size).toBe(1)
  })

  test('Stop in the middle of writing: it ends between two requests, and goes on later', async () => {
    await bring(many(8, 150))
    made.before = (what) => void (what === 'put' && made.calls.put >= 3 && w.stopped.add(AREA))
    await writer.round(AREA, signal)
    const { put } = made.calls
    expect([put >= 3, put < 12, (await rows())[0]!.state]).toEqual([true, true, 'fills'])
    made.before = null
    w.stopped.clear()
    await writer.round(AREA, signal)
    expect([(await rows())[0]!.state, over().length]).toEqual(['ready', 1_200])
    nothingWrong()
  }, 60_000)

  test('another address: the old index is named to a person until it is back or a month is over', async () => {
    await bring(HANDBOOK)
    await writer.round(AREA, signal)
    const [name] = made.indexes.keys()
    const other = new MadeUpOwn()
    places.set(base, other.place({ place: 'place-2', whose: 'The made-up store at https://other.example.test' }))
    await writer.round(AREA, signal)
    expect((await rows()).map(({ place, state }) => [place, state])).toEqual([['place-1', 'left'], ['place-2', 'ready']])
    expect([made.indexes.size, other.indexes.size]).toEqual([1, 1])
    expect(await troubles()).toMatchObject([{ code: 'index.own_left', about: { base, index: name }, message: expect.stringMatching(/made the index ".*" in The made-up store at https:\/\/vectors\.example\.test for the knowledge base .* Delete it there\./) }])
    // the first address again
    places.set(base, made.place())
    await writer.round(AREA, signal)
    expect((await rows()).map(({ place, state }) => [place, state])).toEqual([['place-1', 'ready'], ['place-2', 'left']])
    await same()
    places.clear()
    await writer.round(AREA, signal)
    expect((await rows()).map(({ state }) => state)).toEqual(['left', 'left'])
    expect((await troubles()).length).toBe(2)
    w.later(31 * DAY)
    await writer.round(AREA, signal)
    expect([await rows(), await troubles()]).toEqual([[], []])
    nothingWrong()
  })

  test('the way back: the index over there goes, and when the store is away nothing goes', async () => {
    await bring(HANDBOOK)
    await writer.round(AREA, signal)
    made.fault = (what) => (what === 'drop' ? new IndexAway('no_answer', 'The made-up store does not answer.', true) : null)
    expect(await writer.takeAway(AREA, base, signal).catch((error: Error) => error.message)).toBe('The made-up store does not answer.')
    expect((await rows()).map(({ state }) => state)).toEqual(['fills'])
    made.fault = null
    await writer.round(AREA, signal)
    await same()
    expect(await writer.takeAway(AREA, base, signal)).toEqual({ dropped: 1 })
    expect([made.indexes.size, await rows()]).toMatchObject([0, [{ isGone: true }]])
    places.clear()
    await writer.round(AREA, signal)
    expect(await rows()).toEqual([])
    expect(plain(await search.ask(asked()))).toEqual(plain(await w.search.ask(asked())))
    expect(await writer.takeAway(AREA, 'another-base', signal)).toEqual({ dropped: 0 })
    nothingWrong()
  })

  test('the way back while a program writes: it waits for the end of the request, and nothing comes after it', async () => {
    await bring(many(8, 150))
    made.before = (what) => (what === 'put' ? Bun.sleep(30) : undefined)
    const writing = writer.round(AREA, signal)
    while (made.calls.put < 2) await Bun.sleep(5)
    expect(await write().takeAway(AREA, base, signal)).toEqual({ dropped: 1 })
    places.clear()
    await writing
    await writer.round(AREA, signal)
    expect([made.indexes.size, await rows()]).toEqual([0, []])
    nothingWrong()
  }, 60_000)

  test('the way back while other programs still know the setting: none of them makes another index, which nobody could delete any more', async () => {
    await bring(HANDBOOK)
    await writer.round(AREA, signal)
    const [other, begun] = [write(), made.calls.make]
    // one looks while it is being taken away over there, twice are pressed at once, and one looks before it hears that the setting is gone
    made.before = async (what) => { if (what === 'drop') await other.round(AREA, signal) }
    expect((await Promise.all([writer.takeAway(AREA, base, signal), other.takeAway(AREA, base, signal)])).map(({ dropped }) => dropped)).toContain(1)
    made.before = null
    await other.round(AREA, signal)
    expect([made.calls.make, made.indexes.size, await troubles()]).toEqual([begun, 0, []])
    expect(plain(await search.ask(asked()))).toEqual(plain(await w.search.ask(asked())))
    // whoever connects it again gets a new one a moment later
    w.later(11_000)
    await writer.round(AREA, signal)
    expect([made.calls.make, (await rows()).map(({ state }) => state)]).toEqual([begun + 1, ['ready']])
    await same()
    nothingWrong()
  })

  test('the way back, and the program ends in the middle of it: the base keeps its index', async () => {
    await bring(HANDBOOK)
    await writer.round(AREA, signal)
    const [one] = await rows()
    await w.t.store.inArea(AREA, (tx) => setOwnIndexState(tx, one!.id, 'goes', w.clock.now()))
    await writer.round(AREA, signal)
    expect(await rows()).toMatchObject([{ id: one!.id, state: 'goes', isGone: false }])
    w.later(130_000)
    for (let i = 0; i < 2; i++) await writer.round(AREA, signal)
    expect(await rows()).toMatchObject([{ id: one!.id, state: 'ready' }])
    await same()
    nothingWrong()
  })

  test('another model for the vectors: the old index answers until the new one is whole, and then it goes', async () => {
    await bring(HANDBOOK)
    await writer.round(AREA, signal)
    models.now = madeUpVectorModel({ name: 'made-up@2:512', size: 512, least: null })
    await w.indexer.round(AREA, signal)
    await writer.round(AREA, signal)
    for (let i = 0; i < 5; i++) {
      await vectors()
      await writer.round(AREA, signal)
    }
    const left = await rows()
    expect(left.filter(({ state }) => state === 'ready').map(({ model }) => model)).toContain('made-up@2:512')
    await same()
    nothingWrong()
  })
})

describe('Two programs with one database', () => {
  test('make one index and write each part once, whoever comes first', async () => {
    await bring(many(30, 10))
    made.before = () => Bun.sleep(5)
    const programs = [writer, write(), write()]
    await Promise.all(programs.map((one) => one.round(AREA, signal)))
    await Promise.all(programs.map((one) => one.round(AREA, signal)))
    expect([made.indexes.size, made.calls.make, over().length, (await rows()).length]).toEqual([1, 1, 300, 1])
    nothingWrong()
  }, 60_000)

  test('a bell that rings for each document of a large base does not make it look all the time', async () => {
    await bring(HANDBOOK)
    let looks = 0
    const all = placesOf(places)
    const stop = new AbortController()
    const it = write({ places: { ...all, all: (area) => (looks++, all.all(area)) } })
    const running = it.run(stop.signal)
    for (let ring = 0; ring < 200; ring++) {
      it.ring()
      await Bun.sleep(5)
    }
    // it did what there was, and what rang last is not lost
    expect((await rows())[0]!.state).toBe('ready')
    expect(looks).toBeGreaterThan(1)
    expect(looks).toBeLessThan(8)
    stop.abort()
    await running
  })

  test('one that is stopped gives back what it held, and a mistake of a program does not end it', async () => {
    await bring(HANDBOOK)
    made.before = () => Bun.sleep(1_000)
    const stop = new AbortController()
    const running = write().run(stop.signal)
    while (made.calls.make === 0) await Bun.sleep(5)
    stop.abort()
    await running
    made.before = null
    await writer.round(AREA, signal)
    expect((await rows())[0]!.state).toBe('ready')
    made.fault = () => new TypeError('a mistake of a program')
    await bring([{ key: 'new', text: '# New\n\nMore.' }])
    const again = new AbortController()
    const goesOn = write().run(again.signal)
    await Bun.sleep(200)
    made.fault = null
    again.abort()
    await goesOn
    await writer.round(AREA, signal)
    expect((await rows())[0]!.wholeTo).toBe(2)
  })
})
