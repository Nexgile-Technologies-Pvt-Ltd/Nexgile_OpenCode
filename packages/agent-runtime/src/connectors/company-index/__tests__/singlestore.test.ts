/** What is special about SingleStore: its versions, the two ways in which its tables keep words, its three kinds of numbers, a table without a key, and what its line does when something goes wrong. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import mysql from 'mysql2/promise'
import { type SingleStoreFake, startSingleStore } from '../../../../../../infra/dev/fake-indexes/index.ts'
import { type Filter, type IndexFields, type IndexHit, type IndexPlace, type IndexStore, NO_END, type OwnPart, readBy, type SqlLine } from '../../../search/stores/index.ts'
import { type Around, CompanyIndexLines, type CompanyIndexSettings, IndexAway } from '../index.ts'
import { vectorAt } from './handbook.ts'

type Work<T> = (store: IndexStore<SqlLine>, line: SqlLine, signal: AbortSignal) => Promise<T>
const caught = (work: Promise<unknown>): Promise<unknown> => work.then(() => 'it went well', (error: unknown) => error)
const linesTo = ({ port }: Pick<SingleStoreFake, 'port'>, secret: () => string = () => 'made-up-word') =>
  new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings: { base: 'handbook', use: 'write', store: 'singlestore', sign_in: 'password', host: '127.0.0.1', port, user: 'reader', database: 'handbooks', tls: 'off' } as CompanyIndexSettings, secret: secret() }) })
const asked = <T>(lines: CompanyIndexLines, work: Work<T>, more: Partial<Around> = {}): Promise<T> => lines.with('singlestore', { areaId: 'support', connection: 'index-handbook', timeoutMs: 10_000, mayWrite: true, ...more }, work as never)

test.each([
  ['8.9.24', 'This is SingleStore 8.9. The version 9.0 or a later one is needed.'],
  ['', 'This is a MySQL and not a SingleStore. It has no index over vectors that the Runtime knows.'],
])('a program that cannot do it (%p) is refused before anything else is asked of it', async (version, message) => {
  const old = await startSingleStore({ version })
  const lines = linesTo(old)
  try {
    expect(await caught(asked(lines, (store, line, signal) => store.look(line, 'handbook', signal)))).toMatchObject({ code: 'cannot', message })
    expect(await caught(asked(lines, ({ own }, line, signal) => own!.make(line, 'nexgile_x', 3, signal)))).toMatchObject({ code: 'cannot', message })
    expect(old.questions).toHaveLength(2)
  } finally {
    lines.close()
    await old.close()
  }
})

describe('a table that somebody else has made', () => {
  let fake: SingleStoreFake
  let lines: CompanyIndexLines
  beforeAll(async () => {
    fake = await startSingleStore()
    lines = linesTo(fake)
    const owner = await mysql.createConnection({ uri: `${fake.url}handbooks` })
    // names that are words of the language, or hold its signs
    await owner.query("create table `select` (`order` text, `from` varchar(50), `gro``ups.a` text, `who` json, v vector(4, F32) not null, f vector(4, F64), h vector(4, F16), fulltext using version 1 (`order`), vector index near (v) index_options '{\"index_type\":\"IVF_FLAT\",\"nlist\":2,\"metric_type\":\"EUCLIDEAN_DISTANCE\"}')")
    await owner.query("insert into `select` values ('the travel rule', 'Legal', 'x', '[\"a\"]', '[1,0,0,0]', '[1,0,0,0]', '[1,0,0,0]'), ('the hotel rule', 'legal', 'y', '{\"by\":\"b\"}', '[2,2,0,0]', '[2,2,0,0]', '[2,2,0,0]'), ('nothing of it', 'legal ', null, null, '[0,0,1,0]', null, null)")
    await owner.end()
  })
  afterAll(async () => {
    lines.close()
    await fake.close()
  })
  const placeOf = async (fields: IndexFields): Promise<IndexPlace> => ({ index: 'select', fields, also: ['who'], look: await asked(lines, (store, line, signal) => store.look(line, 'select', signal)) })
  const near = (place: IndexPlace, filter: Filter | null = null): Promise<IndexHit[]> => asked(lines, (store, line, signal) => store.byMeaning(line, place, { vector: [1, 0.1, 0, 0], most: 3, filter, signal }))

  test('it is read as it is, with each kind of numbers, and the likeness is the angle between two vectors', async () => {
    const { look } = await placeOf({ text: 'order' })
    expect(look.fields.map(({ name, kind, words, measure, element }) => [name, kind, words, measure, element])).toEqual([
      ['order', 'text', true, undefined, undefined], ['from', 'text', false, undefined, undefined], ['gro`ups.a', 'text', false, undefined, undefined],
      ['v', 'vector', false, 'euclid', 'float32'], ['f', 'vector', false, 'cosine', 'float64'], ['h', 'vector', false, 'cosine', 'float16'], ['who', 'texts', false, undefined, undefined], ['who.by', 'text', false, undefined, undefined],
    ])
    for (const [vector, texts] of [['v', ['the travel rule', 'nothing of it', 'the hotel rule']], ['f', ['the travel rule', 'the hotel rule']], ['h', ['the travel rule', 'the hotel rule']]] as const) {
      const hits = await near(await placeOf({ text: 'order', vector }))
      expect(hits.map(({ values }) => values.order)).toEqual([...texts])
      expect(hits.find(({ values }) => values.order === 'the travel rule')!.likeness).toBeCloseTo(0.995, 3)
    }
  })
  test('without a key, a part is known by all that is read of it, and the older index finds its words', async () => {
    const place = await placeOf({ text: 'order', vector: 'v' })
    expect(place.look.knownBy).toBe('look')
    const [hit] = await asked(lines, (store, line, signal) => store.byWords(line, place, { words: ['hotel', 'zebra'], most: 5, filter: null, signal }))
    expect(hit).toMatchObject({ values: { order: 'the hotel rule', 'who.by': 'b' } })
    expect(await asked(lines, (store, line, signal) => store.one(line, place, hit!.id, signal))).toMatchObject({ id: hit!.id, values: { order: 'the hotel rule' } })
  })
  test('"legal" is neither "Legal" nor "legal " when it says who may read a part', async () => {
    const place = await placeOf({ text: 'order', vector: 'v', rights: 'from' })
    const texts = async (groups: string[]) => (await near(place, readBy('from', groups, place.look))).map(({ values }) => values.order).sort()
    expect(await texts(['legal'])).toEqual(['the hotel rule'])
    expect(await texts(['Legal', 'legal '])).toEqual(['nothing of it', 'the travel rule'])
    expect(await texts(['LEGAL'])).toEqual([])
  })
  test('a column that has gone, a vector of another size, and a table that this account may not read', async () => {
    const place = await placeOf({ text: 'order', vector: 'v' })
    const [from, ...others] = place.look.fields
    expect(await caught(near({ ...place, look: { ...place.look, fields: [{ ...from!, name: 'gone' }, ...others] }, fields: { ...place.fields, text: 'gone' } }))).toMatchObject({ code: 'no_field' })
    expect(await caught(asked(lines, (store, line, signal) => store.byMeaning(line, place, { vector: [1, 0], most: 3, filter: null, signal })))).toMatchObject({ code: 'cannot', message: 'SingleStore cannot compare the vector: the ones in the table have another number of numbers.' })
    fake.fail(1142)
    expect(await caught(near(place))).toMatchObject({ code: 'strange', message: 'The account may not do this with the table of SingleStore. To read it needs SELECT, and to write SELECT, INSERT, UPDATE, DELETE, CREATE and DROP on its database.' })
  })
})

test('the version 9 gives only what lies nearest and takes away from that: when too few are left, all are compared; the version 10 goes on by itself', async () => {
  const parts = Array.from({ length: 500 }, (_, n): OwnPart => ({ id: crypto.randomUUID(), document: `document-${n}`, number: 0, vector: vectorAt(n % 60, 8), since: 1, until: NO_END, readers: [n % 100 === 99 ? 'board' : '*'] }))
  for (const [version, questions] of [['9.0.23', 2], ['10.10.0', 1]] as const) {
    const fake = await startSingleStore({ version })
    const lines = linesTo(fake)
    try {
      await asked(lines, async ({ own }, line, signal) => {
        await own!.make(line, 'nexgile_x', 8, signal)
        await own!.put(line, 'nexgile_x', parts, signal)
      })
      const near = (readers: string[]) => asked(lines, ({ own }, line, signal) => own!.near(line, 'nexgile_x', { vector: vectorAt(0, 8), most: 5, version: 1, readers, documents: null, signal }))
      let before = fake.questions.length
      expect(await near(['*'])).toHaveLength(5)
      expect(fake.questions.length - before).toBe(1)
      before = fake.questions.length
      const documents = await asked(lines, ({ own }, line, signal) => own!.near(line, 'nexgile_x', { vector: vectorAt(0, 8), most: 5, version: 1, readers: null, documents: ['document-99', 'document-199', 'document-299', 'document-399', 'document-499'], signal }))
      expect(documents.map(({ document }) => document).sort()).toEqual(['document-199', 'document-299', 'document-399', 'document-499', 'document-99'])
      expect([version, fake.questions.length - before]).toEqual([version, questions])
    } finally {
      lines.close()
      await fake.close()
    }
  }
})

test('two bases have their parts in one database, and what is done to one is not done to the other', async () => {
  const fake = await startSingleStore()
  const lines = linesTo(fake)
  const near = (name: string) => asked(lines, async ({ own }, line, signal) => (await own!.near(line, name, { vector: vectorAt(0, 8), most: 5, version: 1, readers: null, documents: null, signal })).map(({ document }) => document))
  try {
    for (const name of ['nexgile_one', 'nexgile_two']) await asked(lines, async ({ own }, line, signal) => {
      await own!.make(line, name, 8, signal)
      // the same part, as when somebody copies a base
      await own!.put(line, name, [{ id: '00000000-0000-4000-8000-000000000001', document: name, number: 0, vector: vectorAt(0, 8), since: 1, until: NO_END, readers: ['*'] }], signal)
    })
    expect([await near('nexgile_one'), await near('nexgile_two')]).toEqual([['nexgile_one'], ['nexgile_two']])
    await asked(lines, ({ own }, line, signal) => own!.drop(line, 'nexgile_one', signal))
    expect(await caught(near('nexgile_one'))).toMatchObject({ code: 'no_index' })
    expect(await near('nexgile_two')).toEqual(['nexgile_two'])
  } finally {
    lines.close()
    await fake.close()
  }
})

describe('faults of its line', () => {
  const [word, other] = ['made-up:wörd@/#?', 'another-made-up-word']
  let given = word
  let fake: SingleStoreFake
  let lines: CompanyIndexLines
  beforeAll(async () => {
    fake = await startSingleStore({ password: word })
    lines = linesTo(fake, () => given)
    await asked(lines, async ({ own }, line, signal) => {
      await own!.make(line, 'nexgile_x', 8, signal)
      await own!.put(line, 'nexgile_x', [{ id: crypto.randomUUID(), document: 'handbook', number: 0, vector: vectorAt(0, 8), since: 1, until: NO_END, readers: ['*'] }], signal)
    })
  })
  afterAll(async () => {
    lines.close()
    await fake.close()
  })
  const near = (more: Partial<Around> = {}) => asked(lines, ({ own }, line, signal) => own!.near(line, 'nexgile_x', { vector: vectorAt(0, 8), most: 1, version: 1, readers: null, documents: null, signal }), more)
  const away = async (more?: Partial<Around>): Promise<[string, boolean]> => {
    const error = await caught(near(more)) as IndexAway
    expect(error).toBeInstanceOf(IndexAway)
    for (const never of [word, other, 'ordered', '127.0.0.1', 'handbook']) expect(error.message).not.toContain(never)
    expect(error.message).toMatch(/^[A-Z].*\.$/s)
    return [error.code, error.mayPass]
  }

  test('too many of them, a lock, a part of the cluster that is away, a question that it ended, a line that is cut, and no answer: each passes, and the next one works', async () => {
    for (const [fault, code] of [[1040, 'away'], [1205, 'away'], [1772, 'away'], [1317, 'timeout'], ['cut', 'connection_lost'], ['silent', 'timeout']] as const) {
      fake.fail(fault)
      expect([fault, await away({ timeoutMs: 500 })]).toEqual([fault, [code, true]])
      expect(await near()).toHaveLength(1)
    }
  })
  test('a question that nobody waits for any more is ended over there, too', async () => {
    const stop = new AbortController()
    const before = fake.questions.length
    fake.fail('silent')
    const asks = caught(near({ signal: stop.signal }))
    setTimeout(() => stop.abort(), 50)
    expect(await asks).toMatchObject({ code: 'canceled' })
    for (let tries = 0; tries < 100 && fake.questions.length === before; tries++) await Bun.sleep(10)
    expect(fake.questions.slice(before)).toEqual(['kill query 1'])
  })
  test('nobody is there for a while, and nothing of it is left afterwards', async () => {
    fake.answers(false)
    expect(await away()).toEqual(['not_reachable', true])
    fake.answers(true)
    expect(await Promise.all([1, 2, 3, 4, 5, 6, 7].map(() => near()))).toEqual(Array(7).fill([expect.objectContaining({ document: 'handbook' })]))
  })
  test('another password', async () => {
    given = other
    expect(await away()).toEqual(['sign_in_needed', false])
    given = word
    expect(await near()).toHaveLength(1)
  })
})
