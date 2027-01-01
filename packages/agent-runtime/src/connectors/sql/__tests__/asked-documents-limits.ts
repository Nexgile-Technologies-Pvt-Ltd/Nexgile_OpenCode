/** What a question to documents may take, and documents that nobody would have thought of (KNW-6). Real servers are asked, because each version has its own mind about them. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Binary, BSONRegExp, Decimal128, Double, Int32, Long, MinKey, ObjectId, Timestamp, type Document } from 'mongodb'
import type { JsonObject, ToolOutcome } from '../../../contracts/index.ts'
import { askableFor, askedOperation, type Asks } from '../../../gateway/asked.ts'
import type { TestMongo } from '../../../testing/mongo.ts'
import { ATTACKS } from './attacks.ts'
import { type MongoShop, openMongoShop } from './mongo-world.ts'
import { callOf } from './world.ts'

type Field = Record<string, unknown>
const text = (column?: string): Field => ({ type: 'string', nullable: true, agents_may: ['show', 'group', 'join'], ...(column && { column }) })
const whole = (column?: string): Field => ({ type: 'integer', nullable: true, agents_may: ['show', 'group', 'add_up'], ...(column && { column }) })
const decimal = (column?: string): Field => ({ type: 'string', format: 'decimal', nullable: true, agents_may: ['show', 'add_up'], ...(column && { column }) })
const time = (column?: string): Field => ({ type: 'string', format: 'date-time', nullable: true, agents_may: ['show', 'group'], ...(column && { column }) })
const object = (table: string, key: string[], fields: Record<string, Field>, zone = 'UTC', rows: object[] = []) => ({ title: table, table, key, fields, questions: { connection: 'warehouse', time_zone: zone, rows: [{ who: 'role:all', all: true }, ...rows] } })

const MAP = {
  objects: {
    event: object('events', ['id'], { id: whole('_id'), kind: text(), at: time(), person: text(), size: whole(), mail: text() }, 'UTC', [{ who: 'role:own', where: 'mail == ${person.email}' }]),
    'late-event': object('late_events', ['id'], { id: whole('_id'), kind: text() }),
    person: object('people', ['no'], { no: text('_id'), team: text() }),
    visit: object('visits', ['id'], { id: whole('_id'), person: text() }),
    odd: object('odd', ['id'], { id: text('_id'), n: decimal(), whole: whole(), at: time(), name: text('na me'), city: text('address.city') }, 'America/New_York'),
    'odd-berlin': object('odd', ['id'], { id: text('_id'), at: time() }, 'Europe/Berlin'),
    rare: object('rare', ['id'], { id: whole('_id'), city: text() }),
    word: object('words', ['id'], { id: whole('_id'), word: text() }),
    'odd-part': object('odd.lists[].parts[]', ['id', 'no'], { id: text('_id'), list: text('lists[].name'), no: whole('lists[].parts[].no') }),
  },
  links: { 'event-person': { title: 'Who did it', from: { object: 'event', fields: ['person'] }, to: { object: 'person', fields: ['no'] }, many: 'from' }, 'visit-person': { title: 'Who came', from: { object: 'visit', fields: ['person'] }, to: { object: 'person', fields: ['no'] }, many: 'from' } },
  numbers: {}, examples: {},
}
const IDS = Object.keys(MAP.objects)
const EVENTS = 200_000
const VISITS = 25_000

export function askedLimitsTests(server: () => TestMongo): void {
  let shop: MongoShop
  const asks: Asks = { map: MAP as never, ids: IDS, limit: 1000, given: null, others: {}, entries: [] }
  /** `own`: somebody with this address, who sees their own rows and no others. */
  const ask = (query: string, { connection = 'warehouse', signal, own, ...more }: { connection?: string; timeoutMs?: number; signal?: AbortSignal; own?: string } = {}): Promise<ToolOutcome> => {
    const roles = own === undefined ? ['all'] : ['own']
    const made = askedOperation(asks, askableFor(asks, new Set(), roles, '2027-06-01'), { true: query, shown: query }, { id: 'u-7', email: own ?? null, roles }, () => '2027-06-15')
    if (!made.ok) throw new Error(made.message)
    return shop.connector.read({ ...callOf(made.operation as unknown as JsonObject, { query }, { outputSchema: null }), connection, ...more }, signal)
  }
  const linesOf = async (query: string, connection?: string): Promise<Array<Array<string | null>>> => {
    const outcome = await ask(query, { ...(connection && { connection }) })
    if (outcome.kind !== 'done') throw new Error(`${outcome.kind} ${outcome.code}: ${outcome.message}`)
    return (outcome.output as { rows: Array<Array<string | null>> }).rows
  }
  /** The questions that the database has worked on since. */
  const pipelinesSince = async (at: Date): Promise<number> => shop.db.collection('system.profile').countDocuments({ ts: { $gte: at }, 'command.aggregate': 'events', 'command.pipeline.0.$collStats': { $exists: false } })

  describe('a question to documents and what it may take', () => {
    beforeAll(async () => {
      shop = await openMongoShop(server())
      const generator = { $project: { all: { $range: [0, 1_000] } } }
      await shop.db.collection<Document>('seeds').insertMany(Array.from({ length: EVENTS / 1_000 }, (_, _id) => ({ _id })) as Document[])
      await shop.db.collection('seeds').aggregate([
        generator, { $unwind: '$all' }, { $project: { _id: { $add: [{ $multiply: ['$_id', 1_000] }, '$all'] } } },
        { $project: { kind: { $concat: ['k', { $toString: { $mod: ['$_id', 100] } }] }, person: { $concat: ['P-', { $toString: { $mod: ['$_id', 5_000] } }] }, at: { $add: [new Date('2026-01-01'), { $multiply: ['$_id', 60_000] }] }, size: { $mod: ['$_id', 7] }, mail: { $concat: [{ $arrayElemAt: [['Rep', 'rep', 'REP'], { $mod: ['$_id', 3] }] }, '.', { $toString: { $mod: ['$_id', 5_000] } }, '@Acme.test'] }, filling: { $literal: 'x'.repeat(100) } } },
        { $out: 'events' },
      ]).toArray()
      await shop.db.collection('events').createIndex({ kind: 1 })
      await shop.db.collection('events').createIndex({ mail: 1 })
      await shop.db.createCollection('late_events', { viewOn: 'events', pipeline: [{ $match: { _id: { $gte: EVENTS - 10 } } }] })
      // somebody who came ten times, long ago
      await shop.db.collection('events').aggregate([{ $match: { _id: { $lt: VISITS } } }, { $project: { person: { $cond: [{ $lt: ['$_id', 10] }, 'P-old', '$person'] } } }, { $out: 'visits' }]).toArray()
      await shop.db.collection<Document>('people').insertOne({ _id: 'P-old', team: 'T-old', badge: -1 } as Document)
      await shop.db.collection<Document>('people').insertMany(Array.from({ length: 5_000 }, (_, at) => ({ _id: `P-${at}`, team: `T-${at % 3}`, badge: at })) as Document[])
      await shop.db.command({ profile: 2 })
      shop.connections.small = { settings: { ...shop.settings, most_megabytes: 1 }, password: shop.secret }
    }, 100_000)
    afterAll(() => shop?.close(), 30_000)

    test('more than the connection allows is not asked, and the sentence says how to make it smaller; an index makes a question small', async () => {
      const begin = new Date()
      const outcome = await ask('select count(*) from event where size = 3', { connection: 'small' })
      expect(outcome).toMatchObject({ kind: 'refused', code: 'too_expensive' })
      expect((outcome as { message: string }).message).toMatch(/^MongoDB says that this question would read \d+ MB, and the connection allows 1 MB for one question\. It was not asked\./)
      expect(outcome.asked).toBeUndefined()
      expect(await pipelinesSince(begin)).toBe(0)
      const narrow = await ask("select count(*) from event where kind = 'k7'", { connection: 'small' })
      expect(narrow).toMatchObject({ kind: 'done', output: { rows: [[String(EVENTS / 100)]] }, used: { documents: EVENTS / 100 } })
      expect(await pipelinesSince(begin)).toBe(1)
      // nothing stands before the limit, so the database stops there. An order needs all of them
      expect(await ask('select id, size from event limit 5', { connection: 'small' })).toMatchObject({ kind: 'done', used: { documents: 6 } })
      expect(await ask('select id, size from event order by size limit 5', { connection: 'small' })).toMatchObject({ code: 'too_expensive' })
      // the number of documents of a whole collection stands in its statistics
      expect(await ask('select count(*) from event')).toMatchObject({ kind: 'done', output: { rows: [[String(EVENTS)]] }, used: { documents: EVENTS } })
    }, 60_000)

    test('whoever sees only their own rows gets them over the index of the address, in whatever letters the documents have it', async () => {
      const rows = Array.from({ length: EVENTS / 5_000 }, (_, at) => [String(17 + at * 5_000)])
      for (const own of ['rep.17@acme.test', 'Rep.17@ACME.test']) {
        // the whole collection is far more than the connection allows for one question
        expect(await ask('select id from event order by id', { connection: 'small', own })).toMatchObject({ kind: 'done', output: { rows }, used: { documents: rows.length } })
      }
      expect(await ask('select count(*) from event', { connection: 'small', own: 'rép.17@acme.test' })).toMatchObject({ kind: 'done', output: { rows: [['0']] } })
      expect(await ask("select count(*) from event where lower(mail) in ('rep.17@acme.test', 'rep.18@acme.test')", { connection: 'small' })).toMatchObject({ kind: 'done', output: { rows: [[String(2 * rows.length)]] } })
      expect(await ask("select count(*) from event where lower(mail) like 'rep.17@%'", { connection: 'small' })).toMatchObject({ kind: 'done', output: { rows: [[String(rows.length)]] } })
    }, 60_000)

    test('a question that takes too long is stopped over there too', async () => {
      const slow = "select person, count(distinct id), sum(size) from event where lower(kind) like '%k%' group by person order by 2 desc limit 5"
      const running = async () => (await server().admin.db('admin').aggregate([{ $currentOp: {} }, { $match: { ns: `${shop.settings.database}.events`, active: true } }]).toArray()).length
      const outcome = await ask(slow, { timeoutMs: 60 })
      expect(outcome).toMatchObject({ code: 'timeout' })
      expect((outcome as { message: string }).message).toContain('It gets smaller with')
      await Bun.sleep(1_000)
      expect(await running()).toBe(0)
      const stop = new AbortController()
      const canceled = ask(slow, { signal: stop.signal })
      await Bun.sleep(60)
      stop.abort()
      expect(await canceled).toMatchObject({ code: 'canceled' })
      await Bun.sleep(1_000)
      expect(await running()).toBe(0)
    }, 60_000)

    test('a question that needs more memory than one gets is told so, and nothing is written to the disk for it', async () => {
      const admin = server().admin.db('admin')
      const name = 'internalDocumentSourceGroupMaxMemoryBytes'
      const { [name]: before } = await admin.command({ getParameter: 1, [name]: 1 })
      await admin.command({ setParameter: 1, [name]: 1_000_000 })
      const outcome = await ask('select id, count(*) from event group by id order by 1').finally(() => admin.command({ setParameter: 1, [name]: before }))
      expect(outcome).toMatchObject({ kind: 'refused', code: 'too_much' })
      expect((outcome as { message: string }).message).toStartWith('The database needs more memory for this question than it gives to one.')
    }, 60_000)

    test('looks into another collection only over an index of it', async () => {
      // 50,000 of the 200,000: each of them looks once, and a busy machine needs more than the five seconds of a question for all of them
      const query = 'select p.team, count(*) from event e join person p on e.person = p.no where e.id < 50000 group by p.team order by 1'
      expect(await linesOf(query)).toEqual([['T-0', '16670'], ['T-1', '16670'], ['T-2', '16660']])
      const by = MAP.objects.person.fields.no!.column
      MAP.objects.person.fields.no!.column = 'badge'
      try {
        const outcome = await ask(query)
        expect(outcome).toMatchObject({ kind: 'refused', code: 'bad_query' })
        expect((outcome as { message: string }).message).toContain('no index of that collection begins with "badge"')
      } finally {
        MAP.objects.person.fields.no!.column = by
      }
    }, 60_000)

    test('all 200,000 documents together with another collection: they are put together or in order first, and then it looks as often as it has to', async () => {
      const ids = Array.from({ length: EVENTS }, (_, id) => id)
      const team = (id: number) => `T-${(id % 5_000) % 3}`
      const teams = ['T-0', 'T-1', 'T-2'].map((name) => { const own = ids.filter((id) => team(id) === name); return [name, String(own.length), String(own.reduce((sum, id) => sum + (id % 7), 0))] })
      const newest = (own: (id: number) => boolean) => ids.filter(own).slice(-3).reverse().map((id) => [String(id), team(id)])
      expect(await linesOf('select p.team, count(*), sum(e.size) from event e join person p on e.person = p.no group by p.team order by 1')).toEqual(teams)
      expect(await linesOf('select p.team, count(distinct e.id) from event e join person p on e.person = p.no group by p.team order by 1')).toEqual(teams.map(([name, count]) => [name!, count!]))
      expect(await linesOf('select e.id, p.team from event e join person p on e.person = p.no order by p.team desc, e.id desc limit 3')).toEqual(newest((id) => team(id) === 'T-2'))
      expect(await linesOf('select e.id, p.team from event e left join person p on e.person = p.no order by e.at desc limit 3')).toEqual(newest(() => true))
      expect(await linesOf("select e.id, p.team from event e join person p on e.person = p.no where p.team = 'T-1' order by e.at desc limit 3")).toEqual(newest((id) => team(id) === 'T-1'))
    }, 60_000)

    test('what is left away by that, or has no room in the memory, is asked for in the plain way, and the record has the question that was answered', async () => {
      const old = await ask("select v.id from visit v join person p on v.person = p.no where p.team = 'T-old' order by v.id desc limit 20")
      expect(old).toMatchObject({ kind: 'done', output: { rows: Array.from({ length: 10 }, (_, at) => [String(9 - at)]) } })
      expect(old.asked!.sql).not.toContain('$limit: 20000')
      const full = await ask("select v.id from visit v join person p on v.person = p.no where p.team = 'T-old' order by v.id desc limit 9")
      expect(full).toMatchObject({ kind: 'done', output: { rows: { length: 9 } }, more: true })
      const admin = server().admin.db('admin')
      const name = 'internalDocumentSourceGroupMaxMemoryBytes'
      const { [name]: before } = await admin.command({ getParameter: 1, [name]: 1 })
      const teams = 'select p.team, count(*) from visit v join person p on v.person = p.no group by p.team order by 1'
      const usual = await ask(teams)
      await admin.command({ setParameter: 1, [name]: 400_000 })
      const narrow = await ask(teams).finally(() => admin.command({ setParameter: 1, [name]: before }))
      expect(narrow).toMatchObject({ kind: 'done', output: (usual as { output: unknown }).output })
      expect([usual, narrow].map(({ asked }) => asked!.sql.split('$group').length - 1)).toEqual([2, 1])
    }, 60_000)

    test('a view is asked like a collection, although nobody knows how large it is', async () => {
      const outcome = await ask('select count(*) from late_event')
      expect(outcome).toMatchObject({ kind: 'done', output: { rows: [['10']] }, used: { statedBytes: null } })
    })

    test('50 texts that try to become a part of the question find nothing and change nothing', async () => {
      const before = await shop.db.collection('people').countDocuments()
      const own = ["'; return true; var x = '", '{"$gt": ""}', '{$where: "1"}', '$$ROOT', '$team', '"}}, {$out: "people"}, {$match: {"', '$function', '[$ne]=1']
      expect([...ATTACKS, ...own].filter(({ length }) => length < 5_000).length).toBeGreaterThanOrEqual(50)
      for (const word of [...ATTACKS, ...own].filter(({ length }) => length < 5_000)) {
        const outcome = await ask(`select no from person where team = '${word.replaceAll("'", "''")}'`)
        expect([word, outcome.kind === 'done' ? (outcome.output as { rows: unknown[] }).rows : outcome.code]).toEqual([word, []])
      }
      expect(await shop.db.collection('people').countDocuments()).toBe(before)
      expect((await shop.db.listCollections({}, { nameOnly: true }).toArray()).map(({ name }) => name).sort()).toEqual(['countries', 'events', 'hidden', 'late_events', 'orders', 'people', 'seeds', 'system.profile', 'system.views', 'tickets', 'visits'])
    }, 60_000)
  })

  describe('documents that nobody would have thought of', () => {
    beforeAll(async () => {
      shop = await openMongoShop(server())
      const { version } = await shop.db.admin().buildInfo()
      // before 5.0 no document could have such a name
      const dollar = Number(String(version).split('.')[0]) >= 5 ? { $c: 2 } : {}
      await shop.db.collection<Document>('odd').insertMany([
        { _id: 'large', n: Decimal128.fromString('1234567890123456.78'), whole: Long.fromString('9007199254740993'), at: new Date('2026-03-29T00:30:00Z'), 'na me': 'a', address: { city: 'Wien' } },
        { _id: 'larger', n: Decimal128.fromString('0.01'), whole: Long.fromString('9007199254740993'), at: '2026-03-29T01:30:00Z', address: 'Wien' },
        { _id: 'text', n: '12.50', whole: '7', at: '2026-10-25', 'na me': '', address: [{ city: 'Graz' }, { city: 'Linz' }] },
        { _id: 'double', n: 0.1, whole: new Double(3), at: new Date('2026-10-25T01:30:00Z'), 'na me': 5, address: { city: null } },
        { _id: 'strange', n: 'much', whole: 2.5, at: 'soon', 'na me': { a: 1 }, 'a.b': 1, ...dollar, address: {} },
        { _id: 'infinite', n: new Double(Number.NaN), whole: new Double(Infinity), at: new Int32(20_260_101) },
        { _id: 'lists', lists: [{ name: 'one', parts: [{ no: 1 }, { no: 2 }, null] }, { name: 'none', parts: [] }, { name: 'missing' }, { name: 'single', parts: { no: 3 } }, 'text'] },
      ] as Document[], { ignoreUndefined: true })
    }, 60_000)
    afterAll(() => shop?.close(), 30_000)

    test('a number of 128 bits and one beyond 2^53 keep each digit, alone and in a sum', async () => {
      expect(await linesOf("select n, whole from odd where id = 'large'")).toEqual([['1234567890123456.78', '9007199254740993']])
      expect(await linesOf("select sum(n), sum(whole) from odd where id in ('large', 'larger')")).toEqual([['1234567890123456.79', '18014398509481986']])
      expect(await linesOf('select id from odd where whole > 9007199254740992 order by id')).toEqual([['large'], ['larger']])
    })

    test('a number that is a text here and none there: it counts where it is one, and is nothing where it is none', async () => {
      expect(await linesOf('select id, n from odd where n is not null order by id')).toEqual([['double', '0.1'], ['large', '1234567890123456.78'], ['larger', '0.01'], ['text', '12.5']])
      expect(await linesOf("select sum(n), count(*) from odd where id in ('text', 'double', 'strange', 'infinite')")).toEqual([['12.6', '4']])
      expect(await linesOf("select id, whole from odd where id in ('text', 'double', 'strange', 'infinite') order by id")).toEqual([['double', '3'], ['infinite', null], ['strange', '2.5'], ['text', '7']])
    })

    test('a time as a text, as a day and as a time, by two clocks, on the days on which they change', async () => {
      const day = (table: string) => linesOf(`select id, date_trunc('day', at) from ${table} where at is not null order by id`)
      expect(await day('odd')).toEqual([['double', '2026-10-24'], ['large', '2026-03-28'], ['larger', '2026-03-28'], ['text', '2026-10-24']])
      expect(await day('odd_berlin')).toEqual([['double', '2026-10-25'], ['large', '2026-03-29'], ['larger', '2026-03-29'], ['text', '2026-10-25']])
    })

    test('a name with a space, a field that is a document in one and a text in the next, and names that no question can hold', async () => {
      expect(await linesOf('select id, name, city from odd where name is not null or city is not null order by id')).toEqual([['double', '5', null], ['large', 'a', 'Wien']])
    })

    test('among thousands of texts a few that are none: a whole document, a list, a pattern and something binary are nothing in every version, and end no question', async () => {
      const none = [new Binary(Buffer.from('Wien')), { name: 'Wien' }, ['Wien'], new BSONRegExp('Wien'), new Timestamp({ t: 1, i: 1 }), new MinKey()]
      // in the middle, where the look at the first and the newest documents does not see them
      await shop.db.collection<Document>('rare').insertMany(Array.from({ length: 5_000 }, (_, _id) => ({ _id, city: none[_id - 2_500] ?? 'Graz' })) as Document[])
      expect(await linesOf('select city, count(*) from rare group by city order by 1')).toEqual([['Graz', String(5_000 - none.length)], [null, String(none.length)]])
      expect(await linesOf("select count(*) from rare where city like '%Wien%'")).toEqual([['0']])
      expect(await linesOf('select id from rare where city is null order by id')).toEqual(none.map((_, at) => [String(2_500 + at)]))
    })

    test('what somebody looks for without capitals is found whatever the document has: a text in any letters, a number, an id, a yes', async () => {
      const id = new ObjectId('65a1b2c3d4e5f60718293a4b')
      const words = ['mask', 'MASK', 'ma\u017fk', 'mas\u212a', 'Mask ', 'masks', 'Straße', 'STRASSE', 'strasse', 'Müller', 'MÜLLER', 'mu\u0308ller', '4711', '04711', 'true', 'TRUE', 'a.b*', 'A.B*', 'axb*', '', ' ', '^', '\\', 'K', '\u212a', 'İ', 'i', 'ı', 'I', '1e+21', '你好',
        4711, new Long(4711), Decimal128.fromString('4711'), 4711.5, true, false, id, id.toHexString().toUpperCase(), new Date('2026-03-29T00:30:00Z'), null, ['mask'], { a: 'mask' }, new Binary(Buffer.from('mask')), 'x'.repeat(5_000), 'X'.repeat(5_000)]
      await shop.db.collection<Document>('words').insertMany(words.map((word, _id) => ({ _id, word })) as Document[])
      const different: unknown[] = []
      for (const index of [false, true]) {
        if (index) await shop.db.collection('words').createIndex({ word: 1 })
        for (const word of new Set(words.filter((one) => one !== null && typeof one !== 'object' || one instanceof ObjectId || one instanceof Date).map((one) => (one instanceof Date ? one.toISOString() : String(one)).slice(0, 900)).filter((one) => one.trim() !== ''))) {
          for (const how of ['=', 'like']) {
            const condition = `lower(word) ${how} '${word.toLowerCase().replaceAll("'", "''")}${how === 'like' ? '%' : ''}'`
            // beside a part of which nobody can say anything in front, each document is read
            const [found, each] = [await linesOf(`select id from word where ${condition} order by id`), await linesOf(`select id from word where ${condition} or word like '%never there%' order by id`)]
            if (JSON.stringify(found) !== JSON.stringify(each)) different.push([index, condition.slice(0, 60), found, each])
          }
        }
      }
      expect(different).toEqual([])
      expect(await linesOf("select id from word where lower(word) = 'mask' order by id")).toEqual([['0'], ['1'], ['2'], ['3']])
      expect(await linesOf("select id from word where lower(word) = '4711' order by id")).toEqual([['12'], ['31'], ['32'], ['33']])
    }, 60_000)

    test('a list in a list, an empty one, and one value where the others have a list', async () => {
      expect(await linesOf('select list, no from odd_part order by no')).toEqual([['one', '1'], ['one', '2'], ['single', '3']])
      expect(await linesOf('select id, count(*) from odd_part group by id')).toEqual([['lists', '3']])
    })
  })
}
