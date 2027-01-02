/** What is special about Neo4j: its versions, a graph that nobody made for us, vectors that cannot be compared, a cluster, and what its line does when something goes wrong. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import neo4jDriver from 'neo4j-driver-lite'
import { type Neo4jFake, startNeo4j } from '../../../../../../infra/dev/fake-indexes/index.ts'
import { type Filter, filterOf, type GraphLine, type IndexFields, type IndexHit, type IndexPlace, type IndexStore, NO_END, type OwnPart, readBy } from '../../../search/stores/index.ts'
import { type Around, CompanyIndexLines, type CompanyIndexSettings, IndexAway } from '../index.ts'
import { vectorAt } from './handbook.ts'

type Work<T> = (store: IndexStore<GraphLine>, line: GraphLine, signal: AbortSignal) => Promise<T>
const caught = (work: Promise<unknown>): Promise<unknown> => work.then(() => 'it went well', (error: unknown) => error)
const linesTo = ({ port, host = '127.0.0.1' }: { port?: number; host?: string }, secret: () => string = () => 'made-up-word') =>
  new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings: { base: 'handbook', use: 'write', store: 'neo4j', sign_in: 'password', host, ...(port !== undefined && { port }), user: 'reader', database: 'neo4j', tls: 'off' } as CompanyIndexSettings, secret: secret() }) })
const asked = <T>(lines: CompanyIndexLines, work: Work<T>, more: Partial<Around> = {}): Promise<T> => lines.with('neo4j', { areaId: 'support', connection: 'index-handbook', timeoutMs: 10_000, mayWrite: true, ...more }, work as never)
/** What the owner of the graph does. */
async function owner(url: string, ...texts: string[]): Promise<void> {
  const { username, password, host } = new URL(url)
  const driver = neo4jDriver.driver(`bolt://${host}`, neo4jDriver.auth.basic(username, decodeURIComponent(password)), { encrypted: false, telemetryDisabled: true })
  try {
    for (const text of texts) await driver.executeQuery(`CYPHER 5 ${text}`)
  } finally {
    await driver.close()
  }
}
const partOf = (more: Partial<OwnPart> = {}): OwnPart => ({ id: crypto.randomUUID(), document: 'handbook', number: 0, vector: vectorAt(0, 8), since: 1, until: NO_END, readers: ['*'], ...more })

test.each(['4.4.41', '5.25.1'])('the version %s is refused before anything else is asked of it, and the sentence names the one that is needed', async (version) => {
  const old = await startNeo4j({ version })
  const lines = linesTo(old)
  const message = `This is Neo4j ${version.split('.').slice(0, 2).join('.')}. The version 5.26 or a later one is needed.`
  try {
    expect(await caught(asked(lines, (store, line, signal) => store.look(line, 'Part', signal)))).toMatchObject({ code: 'cannot', message })
    expect(await caught(asked(lines, ({ own }, line, signal) => own!.make(line, 'nexgile_x', 3, signal)))).toMatchObject({ code: 'cannot', message })
    expect(old.questions).toHaveLength(2)
  } finally {
    lines.close()
    await old.close()
  }
})
test('the hosted one and the newest one are taken', async () => {
  for (const version of ['5.27-aura', '5.26.0', '2026.11.0', '2027.01.0']) {
    const fake = await startNeo4j({ version })
    const lines = linesTo(fake)
    expect(await asked(lines, ({ own }, line, signal) => own!.make(line, 'nexgile_x', 3, signal))).toBe('made')
    lines.close()
    await fake.close()
  }
})

describe('a graph that somebody else has made', () => {
  let fake: Neo4jFake
  let lines: CompanyIndexLines
  beforeAll(async () => {
    fake = await startNeo4j()
    lines = linesTo(fake)
    // names that are words of the language, or hold its signs; a rule holds a text, a document has one author, and it speaks of many places
    await owner(fake.url,
      "CREATE CONSTRAINT rule_n FOR (r:`MATCH`) REQUIRE r.n IS UNIQUE", 'CREATE VECTOR INDEX rules_near FOR (r:`MATCH`) ON (r.v) OPTIONS { indexConfig: { `vector.dimensions`: 4, `vector.similarity_function`: \'euclidean\' } }', 'CREATE FULLTEXT INDEX rules_words FOR (r:`MATCH`) ON EACH [r.`RETURN`, r.other]', 'CREATE INDEX rules_from FOR (r:`MATCH`) ON (r.`fr``om`)',
      "CREATE (d:Doc { title: 'Travel', `who may`: ['a', 'b'] }), (e:Doc { title: 'Hotels', `who may`: ['b'] }), (h:Place { name: 'Halle' }), (k:Place { name: 'Kiel' }), (a:`MATCH` { n: 1, `RETURN`: 'the travel rule', `fr``om`: 'Legal', day: date('2026-01-05'), at: localdatetime('2026-01-05T08:00:00'), v: [1.0, 0.0, 0.0, 0.0] })-[:`IS IN`]->(d), (a)-[:NAMES]->(h), (a)-[:NAMES]->(k), (b:`MATCH` { n: 2, `RETURN`: 'the hotel rule', `fr``om`: 'legal', day: date('2026-02-05'), at: localdatetime('2026-02-05T08:00:00'), v: [2.0, 2.0, 0.0, 0.0] })-[:`IS IN`]->(e), (b)-[:NAMES]->(h)",
      // one without a vector, one whose vector has no length, one of another model, and one with something else in its place
      "CREATE (:`MATCH` { n: 3, `RETURN`: 'a rule without a vector', `fr``om`: 'legal ' }), (:`MATCH` { n: 4, `RETURN`: 'a rule without a length', v: [0.0, 0.0, 0.0, 0.0] }), (:`MATCH` { n: 5, `RETURN`: 'a rule of another model', v: [1.0, 0.0] }), (:`MATCH` { n: 6, `RETURN`: 'a rule with a text', v: 'none' }), (:Loose { text: 'a part without a key', v: [1.0, 0.0] })")
  })
  afterAll(async () => {
    lines.close()
    await fake.close()
  })
  const placeOf = async (fields: IndexFields, index = 'MATCH'): Promise<IndexPlace> => ({ index, fields, also: ['IS IN.title'], look: await asked(lines, (store, line, signal) => store.look(line, index, signal)) })
  const near = (place: IndexPlace, filter: Filter | null = null): Promise<IndexHit[]> => asked(lines, (store, line, signal) => store.byMeaning(line, place, { vector: [1, 0.1, 0, 0], most: 9, filter, signal }))
  const textsOf = (hits: readonly IndexHit[]): unknown[] => hits.map(({ values }) => values.RETURN)

  test('its fields are those of the parts and of the one document that each leads to, and not of the many places that they name', async () => {
    const { look } = await placeOf({ text: 'RETURN' })
    expect(look).toMatchObject({ parts: 6, key: 'n', isWhole: false })
    expect(look.fields.map(({ name, kind, words, filters }) => [name, kind, words, filters])).toEqual([
      ['RETURN', 'text', true, true], ['at', 'day', false, true], ['day', 'day', false, true], ['fr`om', 'text', false, true], ['n', 'number', false, true], ['v', 'vector', false, false], ['IS IN.title', 'text', false, true], ['IS IN.who may', 'texts', false, true],
    ])
    expect(look.fields.find(({ name }) => name === 'v')).toMatchObject({ size: 4, measure: 'euclid' })
    expect(await caught(placeOf({ text: 'x' }, 'Match'))).toMatchObject({ code: 'no_index', message: 'Neo4j has no nodes with the label "Match", or this account may not see them.' })
  })
  test('the likeness is the angle between two vectors, and what cannot be compared is left out and ends no question', async () => {
    const place = await placeOf({ text: 'RETURN', vector: 'v' })
    const hits = await near(place)
    expect(textsOf(hits)).toEqual(['the travel rule', 'the hotel rule'])
    expect(hits[0]!.likeness).toBeCloseTo(0.995, 3)
    expect(hits[0]!.values).toMatchObject({ 'IS IN.title': 'Travel' })
    // by the index, which measures the way between two of them
    const more = { ...place, look: { ...place.look, parts: 100_000 } }
    expect(textsOf(await near(more))).toEqual(['the travel rule', 'the hotel rule'])
    expect((await near(more))[0]!.likeness).toBeCloseTo(0.995, 3)
    // while it is still being built, all are compared
    fake.building('rules_near', true)
    const before = fake.questions.length
    expect(textsOf(await near(await placeOf({ text: 'RETURN', vector: 'v' })))).toEqual(['the travel rule', 'the hotel rule'])
    expect(fake.questions.slice(before).filter((text) => text.includes('vector.queryNodes'))).toEqual([])
    fake.building('rules_near', false)
    expect(await caught(asked(lines, (store, line, signal) => store.byMeaning(line, more, { vector: [1, 0], most: 3, filter: null, signal })))).toMatchObject({ code: 'cannot', message: 'Neo4j cannot compare the vector: the ones in the index have another number of numbers.' })
  })
  test('who may read a part can stand at its document, and "legal" is neither "Legal" nor "legal "', async () => {
    const [atDocument, atPart] = [await placeOf({ text: 'RETURN', vector: 'v', rights: 'IS IN.who may' }), await placeOf({ text: 'RETURN', rights: 'fr`om' })]
    const texts = async (groups: string[]) => textsOf(await near(atDocument, readBy('IS IN.who may', groups, atDocument.look)))
    expect(await texts(['a'])).toEqual(['the travel rule'])
    expect(await texts(['b', 'c'])).toEqual(['the travel rule', 'the hotel rule'])
    expect(await texts(['c'])).toEqual([])
    const said = async (groups: string[]) => textsOf(await asked(lines, (store, line, signal) => store.byWords(line, atPart, { words: ['rule', 'zebra"\\'], most: 9, filter: readBy('fr`om', groups, atPart.look), signal })))
    expect(await said(['legal'])).toEqual(['the hotel rule'])
    expect((await said(['Legal', 'legal '])).sort()).toEqual(['a rule without a vector', 'the travel rule'])
  })
  test('a day is compared in the form that the field has, and one part is found by a key that is a number', async () => {
    const place = await placeOf({ text: 'RETURN', vector: 'v' })
    for (const field of ['day', 'at']) {
      expect(textsOf(await near(place, filterOf([{ field, is: 'at_least', values: ['2026-02-01'], orEmpty: false }], place.look)))).toEqual(['the hotel rule'])
      expect(textsOf(await near(place, filterOf([{ field, is: 'less', values: ['2026-02-01'], orEmpty: false }], place.look)))).toEqual(['the travel rule'])
    }
    const one = (id: string, at = place) => asked(lines, (store, line, signal) => store.one(line, at, id, signal))
    expect(await one('2')).toMatchObject({ id: '2', values: { RETURN: 'the hotel rule' } })
    for (const id of ['7', '2.0', 'two', '', '99999999999999999999']) expect(await one(id)).toBeNull()
  })
  test('without a key, a part is known by the id that the database gives it', async () => {
    const place = await placeOf({ text: 'text' }, 'Loose')
    expect([place.look.key, place.look.fields.map(({ name, kind, words }) => [name, kind, words])]).toEqual([undefined, [['text', 'text', false], ['v', 'other', false]]])
    const [some] = await asked(lines, (store, line, signal) => store.some(line, place, 5, signal))
    expect(some!.id).toMatch(/^4:.+:\d+$/)
    const one = (id: string) => asked(lines, (store, line, signal) => store.one(line, place, id, signal))
    expect(await one(some!.id)).toMatchObject({ id: some!.id, values: { text: 'a part without a key' } })
    expect(await one("4:' OR true //:1")).toBeNull()
  })
  test('a field that has gone, an index that has gone, and an account that may not do it', async () => {
    const place = await placeOf({ text: 'RETURN', vector: 'v' })
    const more = { ...place, look: { ...place.look, parts: 100_000, fields: place.look.fields.map((one) => (one.by === undefined ? one : { ...one, by: one.by.replace('rules_near', 'rules_gone').replace('rules_words', 'words_gone') })) } }
    expect(await caught(near(more))).toMatchObject({ code: 'no_index', message: 'Neo4j has no such index, or it has gone.' })
    expect(await caught(asked(lines, (store, line, signal) => store.byWords(line, more, { words: ['rule'], most: 3, filter: null, signal })))).toMatchObject({ code: 'no_index' })
    fake.fail('Neo.ClientError.Security.Forbidden')
    expect(await caught(near(place))).toMatchObject({ code: 'strange', message: 'The account may not do this in Neo4j. To read it needs the role "reader", and to write the role "architect", each for its database.' })
  })
  test('the line of a connection that only reads refuses a change, and so does the database', async () => {
    const change = asked(lines, (_, line, signal) => line.rows("CYPHER 5 CREATE (:`MATCH` { n: 99 })", {}, signal, true), { mayWrite: undefined })
    expect(await caught(change)).toMatchObject({ code: 'read_only' })
    // a question that says of itself that it only reads
    expect(await caught(asked(lines, (_, line, signal) => line.rows("CYPHER 5 MATCH (r:`MATCH`) SET r.n = 0", {}, signal)))).toMatchObject({ code: 'read_only' })
  })
})

test('the index gives only what lies nearest: when too few of them fit, more are looked at, and then all', async () => {
  const fake = await startNeo4j()
  const lines = linesTo(fake)
  const parts = Array.from({ length: 2_400 }, (_, n) => partOf({ document: `document-${n}`, vector: vectorAt(n % 60, 8), readers: [n % 1_200 === 59 ? 'board' : 'staff'] }))
  try {
    await asked(lines, async ({ own }, line, signal) => {
      await own!.make(line, 'nexgile_x', 8, signal)
      await own!.put(line, 'nexgile_x', parts, signal)
    }, { timeoutMs: 60_000 })
    const near = async (readers: string[] | null, documents: string[] | null = null): Promise<[number, number]> => {
      const before = fake.questions.length
      const hits = await asked(lines, ({ own }, line, signal) => own!.near(line, 'nexgile_x', { vector: vectorAt(0, 8), most: 5, version: 1, readers, documents, signal }))
      return [hits.length, fake.questions.length - before]
    }
    expect(await near(['staff'])).toEqual([5, 1])
    // two are for the board alone, and they are the ones furthest away
    expect(await near(['board'])).toEqual([2, 3])
    expect(await near(null, [])).toEqual([0, 0])
  } finally {
    lines.close()
    await fake.close()
  }
}, 30_000)

test('two bases have their parts in one database, and what is done to one is not done to the other', async () => {
  const fake = await startNeo4j()
  const lines = linesTo(fake)
  const near = (name: string) => asked(lines, async ({ own }, line, signal) => (await own!.near(line, name, { vector: vectorAt(0, 8), most: 5, version: 1, readers: null, documents: null, signal })).map(({ document }) => document))
  try {
    await owner(fake.url, "CREATE (:nexgile { id: 'of the company' }), (:nexgile_one_document { note: 'theirs' })")
    for (const name of ['nexgile_one', 'nexgile_two']) await asked(lines, async ({ own }, line, signal) => {
      await own!.make(line, name, 8, signal)
      // the same part, as when somebody copies a base
      await own!.put(line, name, [partOf({ id: '00000000-0000-4000-8000-000000000001', document: name })], signal)
    })
    expect([await near('nexgile_one'), await near('nexgile_two')]).toEqual([['nexgile_one'], ['nexgile_two']])
    await asked(lines, ({ own }, line, signal) => own!.drop(line, 'nexgile_one', signal))
    expect(await near('nexgile_two')).toEqual(['nexgile_two'])
    const left = await asked(lines, (_, line, signal) => line.rows('CYPHER 5 MATCH (n) RETURN labels(n) AS labels, n.id AS id', {}, signal))
    expect(left.map(({ id }) => id).sort()).toEqual(['00000000-0000-4000-8000-000000000001', 'nexgile_two', 'of the company'])
  } finally {
    lines.close()
    await fake.close()
  }
})
test('a vector that is too long for its index is refused with the number that it takes', async () => {
  const fake = await startNeo4j()
  const lines = linesTo(fake)
  expect(await caught(asked(lines, ({ own }, line, signal) => own!.make(line, 'nexgile_x', 4_097, signal)))).toMatchObject({ code: 'cannot', message: 'Neo4j has an index only over vectors with up to 4096 numbers, and these have 4097. Choose a model with fewer.' })
  expect(await asked(lines, ({ own }, line, signal) => own!.make(line, 'nexgile_x', 3_072, signal))).toBe('made')
  lines.close()
  await fake.close()
})

// a machine with macOS has only one address for itself
test.if(process.platform !== 'darwin')('without a port it is a cluster, which says itself which machine takes a change', async () => {
  const fake = await startNeo4j({ host: '127.0.12.56', port: 7687 })
  const lines = linesTo({ host: '127.0.12.56' })
  const make = () => asked(lines, ({ own }, line, signal) => own!.make(line, 'nexgile_x', 8, signal))
  try {
    expect(await make()).toBe('made')
    // while another one of them takes the lead
    fake.fail('Neo.ClientError.Cluster.NotALeader')
    expect(await caught(make())).toMatchObject({ code: 'away', mayPass: true, message: 'Neo4j takes no change at the moment: another machine of the cluster takes the lead.' })
    expect(await make()).toBe('there')
    fake.answers(false)
    expect(await caught(make())).toMatchObject({ code: 'connection_lost', mayPass: true })
    expect(await caught(make())).toMatchObject({ code: 'not_reachable', mayPass: true })
    fake.answers(true)
    expect(await make()).toBe('there')
  } finally {
    lines.close()
    await fake.close()
  }
})

describe('faults of its line', () => {
  const [word, other] = ['made-up:wörd@/#?', 'another-made-up-word']
  let given = word
  let fake: Neo4jFake
  let lines: CompanyIndexLines
  beforeAll(async () => {
    fake = await startNeo4j({ password: word })
    lines = linesTo(fake, () => given)
    await asked(lines, async ({ own }, line, signal) => {
      await own!.make(line, 'nexgile_x', 8, signal)
      await own!.put(line, 'nexgile_x', [partOf()], signal)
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

  test('no memory, a lock, a machine that only reads for a while, a question that it ended, a line that is cut, and no answer: each passes, and the next one works', async () => {
    for (const [fault, code] of [
      ['Neo.TransientError.General.MemoryPoolOutOfMemoryError', 'away'], ['Neo.TransientError.Transaction.DeadlockDetected', 'away'], ['Neo.ClientError.General.ForbiddenOnReadOnlyDatabase', 'away'], ['Neo.TransientError.Database.DatabaseUnavailable', 'away'],
      ['Neo.ClientError.Transaction.TransactionTimedOut', 'timeout'], ['cut', 'connection_lost'], ['silent', 'timeout'],
    ] as const) {
      fake.fail(fault)
      expect([fault, await away({ timeoutMs: 500 })]).toEqual([fault, [code, true]])
      expect(await near()).toHaveLength(1)
    }
  })
  test('what it refuses is said without its own words, which can hold what was searched', async () => {
    fake.fail('Neo.ClientError.Statement.TypeError')
    expect(await caught(near())).toMatchObject({ code: 'strange', message: 'Neo4j refused the question (TypeError). Its own log says why.' })
  })
  test('a question that nobody waits for any more ends at once', async () => {
    const stop = new AbortController()
    fake.fail('silent')
    const asks = caught(near({ signal: stop.signal }))
    setTimeout(() => stop.abort(), 50)
    expect(await asks).toMatchObject({ code: 'canceled' })
    expect(await near()).toHaveLength(1)
  })
  test('nobody is there for a while, and nothing of it is left afterwards', async () => {
    fake.answers(false)
    const [code, isUnsure] = await away()
    // the lines that were open are gone, or a new one finds nobody: which one comes first, the system says
    expect([['connection_lost', 'not_reachable'].includes(code as string), isUnsure]).toEqual([true, true])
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

test('the settings are not right: another program, another port, and no answer to the first word each get a sentence that helps', async () => {
  const web = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('hello') })
  const lines = linesTo({ port: web.port! })
  expect(await caught(asked(lines, (store, line, signal) => store.look(line, 'Part', signal)))).toMatchObject({ code: 'not_reachable', mayPass: false, message: 'This port speaks HTTP. Write the port for Bolt, which is 7687 as long as nobody has changed it.' })
  lines.close()
  await web.stop(true)
  const fake = await startNeo4j()
  fake.answers(false)
  const others = linesTo(fake)
  expect(await caught(asked(others, (store, line, signal) => store.look(line, 'Part', signal)))).toMatchObject({ code: 'not_reachable', message: 'The database could not be reached, or it does not speak as the settings say: with encryption, or without it.' })
  others.close()
  await fake.close()
})
