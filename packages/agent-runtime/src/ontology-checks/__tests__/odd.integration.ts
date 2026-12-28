/** The checks of the map on tables that a careless query trips over: names with quotes, texts beside numbers, many rows, few rights, no time. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { checkMap, type EntryLook, type RowQuestions } from '@nexgile/agent-ontology/checks'
import type { EntryContent, MapEntry } from '@nexgile/agent-ontology/entry'
import { createTestDatabase, type TestDatabase } from '@nexgile/db/src/testing.ts'
import { SQL } from 'bun'
import { openPostgres, type OpenedDatabase } from '../../sql-reader/index.ts'

let database: TestDatabase
let admin: SQL
let opened: OpenedDatabase

beforeAll(async () => {
  database = await createTestDatabase({ migrate: false, report: false })
  admin = new SQL(database.url, { max: 1 })
  await admin.unsafe(`
    create table people (email text primary key, boss text, office int);
    insert into people select 'p' || n || '@example.test', case when n > 2 then 'p1@example.test' end, 1 from generate_series(1, 20) n;
    update people set boss = 'gone@example.test' where email = 'p20@example.test';
    create table "Größe ""x""" ("Nr." text, "a b" int, doc json, "leer" text);
    insert into "Größe ""x""" select n::text, 1 + n % 3, json_build_object('n', n), case when n % 2 = 0 then '  ' end from generate_series(1, 30) n;
    create table numbers (id int primary key); insert into numbers select generate_series(1, 29);
    create table parties (id int primary key, kind int not null, ref int); insert into parties select n, 1 + n % 2, case when n % 2 = 0 then n else 1000 + n end from generate_series(1, 40) n;
    create table badges (id int primary key, holder int unique, spare int); insert into badges values (1, 1, 7), (2, 2, 7), (3, null, null);
    create table codes (id text, code text collate "de-DE-x-icu"); insert into codes select 'c' || n, 'k' || n from generate_series(1, 12) n; insert into codes values ('c1', 'k1');
    create table uses (code text collate "en-US-x-icu", at timestamptz); insert into uses select 'k' || n, '2026-12-01' from generate_series(1, 12) n; insert into uses values ('K1', 'infinity');
    create table big (id bigint, half int, rare int, same_a text, same_b text, late int, changed_at timestamptz);
    insert into big select n, n / 2, case when n = 77 then 5 end, 'v' || n % 9, 'v' || n % 9, case when n < 60000 then 1 else 999 end, timestamptz '2020-01-01' from generate_series(1, 230000) n;
    update big set changed_at = '2026-12-24' where id = 4;
    create view slow as select n as id, pg_sleep(0.05)::text as nothing from generate_series(1, 1000) n;
    create view broken as select n as id, 1 / (n - 1000) as part from generate_series(1, 2000) n;
    create table small_tables (id int);
    create table seats (row_no int not null, place int, holder text, unique (row_no, place)); insert into seats values (1, 1, 'a'), (1, null, 'b'), (1, null, 'c');
    create table twins (email text, office int, note text not null, doc json, pic bytea, same_pic bytea, same_doc json, gone timestamptz, room text);
    insert into twins select 'p' || n / 2 || '@example.test', n % 2, '', json_build_object('n', n), decode(lpad(n::text, 4, '0'), 'hex'), decode(lpad(n::text, 4, '0'), 'hex'), json_build_object('n', n), '-infinity', 'east' from generate_series(1, 12) n;
    create table rare as select n as id, null::int as seldom from generate_series(1, 230000) n; insert into rare values (230001, 5); analyze`)
  opened = openPostgres({ url: database.url, name: 'odd' })
}, 60_000)
afterAll(async () => {
  await opened?.close()
  await admin?.close()
  await database?.drop()
})

const text = { type: 'string', nullable: true }
const entry = (kind: 'object' | 'link', content: EntryContent): MapEntry => ({ kind, content: { source: { kind: 'database', ref: 'odd' }, ...content }, state: 'draft', writtenBy: { kind: 'program', name: 'test' }, writtenAt: '2026-12-25T00:00:00Z' })
const object = (id: string, table: string, fields: string[] | Record<string, object>, key: string[]): MapEntry => entry('object', { id, title: id, table, key, fields: Array.isArray(fields) ? Object.fromEntries(fields.map((name) => [name, text])) : fields })
const link = (id: string, from: [string, ...string[]], to: [string, ...string[]], more: object = {}): MapEntry => entry('link', { id, title: id, from: { object: from[0], fields: from.slice(1) }, to: { object: to[0], fields: to.slice(1) }, many: 'from', ...more })
const check = async (entries: MapEntry[], more: { rows?: RowQuestions; timeoutMs?: number; from?: OpenedDatabase } = {}): Promise<Record<string, EntryLook>> => {
  const { rows, from = opened, ...options } = more
  return Object.fromEntries(await checkMap({ map: { entries, removed: [] }, databases: new Map([['odd', { reader: from.reader, rows: rows ?? from.rows }]]), today: '2026-12-25', ...options }))
}
const says = ({ results }: EntryLook = { digest: '', results: [] }) => results.map(({ name, outcome, note }) => `${name}: ${outcome}${note === undefined ? '' : `. ${note}`}`)

describe('what is personal stays in the database', () => {
  test('of a wrong row only its key is shown, and not even that when the key is an address', async () => {
    const people = object('people', 'people', ['email', 'boss', 'office'], ['email'])
    const badge = object('badge', 'badges', { id: { type: 'integer' }, holder: { type: 'integer', nullable: true, personal: true }, spare: { type: 'integer', nullable: true } }, ['id'])
    const numbers = object('number', 'numbers', ['id'], ['id'])
    const asked: Array<readonly string[]> = []
    const rows: RowQuestions = { ...opened.rows, partners: (question) => { asked.push(question.show); return opened.rows.partners(question) } }
    await admin`update badges set holder = 900 where id = 2`
    const found = await check([people, badge, numbers, link('boss', ['people', 'boss'], ['people', 'email']), link('holder', ['badge', 'holder'], ['number', 'id'])], { rows })
    await admin`update badges set holder = 2 where id = 2`
    // "boss" is no word for something personal, but the link says whose value it is
    expect(says(found['link/boss'])).toEqual(['partner: passed. 1 of 18 rows (6%) finds no partner (which ones is personal, so they are not shown here).', 'how many: passed'])
    expect(says(found['link/holder'])).toEqual(['partner: failed. 1 of 2 rows (50%) finds no partner, such as id "2".', 'how many: passed'])
    // two checks beside each other, and either may be the first to ask
    expect(asked.sort((a, b) => a.length - b.length)).toEqual([[], ['id']])
  })
})

describe('odd tables', () => {
  test('a name with quotes and points, JSON, and texts that are only blanks', async () => {
    const found = await check([object('size', 'public.Größe "x"', { nr: { type: 'string', column: 'Nr.', nullable: true }, half: { type: 'integer', column: 'a b', nullable: true }, doc: { type: 'string', nullable: true }, leer: { type: 'string' } }, ['nr'])])
    expect(says(found['object/size'])).toEqual(['table: passed', 'key: passed', 'fields: failed. "leer" is empty in all 30 rows, and this entry says that it always holds something.'])
    const twice = await check([object('size', 'public.Größe "x"', { doc: text, half: { ...text, column: 'a b' } }, ['half'])])
    expect(says(twice['object/size'])[1]).toBe('key: failed. "half" is not different in each row: 30 of 30 rows share theirs with another one, such as half "1"; half "2"; half "3".')
  })

  test('a number in a text column, and two texts with different orders of letters', async () => {
    const found = await check([
      object('size', 'public.Größe "x"', { nr: { ...text, column: 'Nr.' } }, ['nr']), object('number', 'numbers', ['id'], ['id']), link('nr', ['size', 'nr'], ['number', 'id']),
      object('code', 'codes', ['id', 'code'], ['id']), object('use', 'uses', ['code', 'at'], ['code']), link('use', ['use', 'code'], ['code', 'code'], { many: 'both' }),
    ])
    expect(says(found['link/nr'])[0]).toBe('partner: passed. 1 of 30 rows (3%) finds no partner, such as nr "30".')
    expect(found['link/use']!.link).toEqual({ rows: 13, found: 12, several: 1 })
    expect(says(found['link/use'])).toEqual(['partner: passed. 1 of 13 rows (8%) finds no partner, such as code "K1".', 'how many: passed. 1 of 13 rows finds more than one partner, such as code "k1".'])
    expect(says(found['object/code'])[1]).toBe('key: failed. "id" is not different in each row: 2 of 13 rows share theirs with another one, such as id "c1".')
    // a time without an end is no time of a row
    expect(found['object/use']!.object!.newest).toEqual({ day: '2026-12-01', in: 'at' })
  })

  test('a link that holds only for some rows, and one that says how many there are', async () => {
    const [party, number, badge] = [object('party', 'parties', ['id', 'kind', 'ref'], ['id']), object('number', 'numbers', ['id'], ['id']), object('badge', 'badges', ['id', 'holder', 'spare'], ['id'])]
    const found = await check([
      party, number, badge,
      link('all', ['party', 'ref'], ['number', 'id']), link('some', ['party', 'ref'], ['party', 'id'], { when: { field: 'kind', equals: 1 } }), link('no-row', ['party', 'ref'], ['party', 'id'], { when: { field: 'kind', equals: 3 } }),
      link('one', ['badge', 'holder'], ['number', 'id'], { many: 'none' }), link('spare', ['badge', 'spare'], ['number', 'id'], { many: 'none' }), link('many', ['number', 'id'], ['badge', 'spare'], { many: 'from' }), link('one-to-many', ['number', 'id'], ['badge', 'spare'], { many: 'to' }), link('one-each', ['number', 'id'], ['badge', 'spare'], { many: 'none' }), link('kinds', ['party', 'kind'], ['number', 'id'], { many: 'to' }), link('one-of-some', ['party', 'kind'], ['number', 'id'], { many: 'to', when: { field: 'id', equals: 5 } }),
    ])
    expect(found['link/all']!.link).toEqual({ rows: 40, found: 14, several: 0 })
    expect(says(found['link/all'])[0]).toStartWith('partner: failed. 26 of 40 rows (65%) find no partner, such as id "1", ref "1001"; ')
    expect(says(found['link/some'])).toEqual(['partner: passed', 'how many: passed'])
    expect(says(found['link/no-row'])[0]).toBe('partner: not_run. No row of "public.parties" has a value in "ref" when this link holds.')
    expect(says(found['link/one'])).toEqual(['partner: passed', 'how many: passed'])
    expect(says(found['link/spare'])).toEqual(['partner: passed', 'how many: failed. 2 of 3 rows mean the same partner as another one, such as spare "7". This entry says that there is only one.'])
    expect(says(found['link/many'])[1]).toBe('how many: failed. 1 of 29 rows finds more than one partner, such as id "7". This entry says that there is only one.')
    // the other way round it is right: one number has several badges, and each badge one number
    expect(says(found['link/one-to-many'])).toEqual(['partner: failed. 28 of 29 rows (97%) find no partner, such as id "1"; id "10"; id "11"; id "12"; id "13".', 'how many: passed. 1 of 29 rows finds more than one partner, such as id "7".'])
    expect(says(found['link/one-each'])[1]).toBe('how many: failed. 1 of 29 rows finds more than one partner, such as id "7". This entry says that there is only one.')
    expect(says(found['link/kinds'])[1]).toBe('how many: failed. 40 of 40 rows mean the same partner as another one, such as kind "1"; kind "2". This entry says that there is only one.')
    // only the rows of the condition count, and "kind" is the same in twenty of the others
    expect(says(found['link/one-of-some'])).toEqual(['partner: passed', 'how many: passed'])
  })

  test('of many rows a part is looked at, and the newest one is found all the same', async () => {
    const found = await check([object('big', 'big', ['id', 'half', 'rare', 'same_a', 'same_b', 'changed_at'], ['id']), object('half', 'big', ['half'], ['half']), object('number', 'numbers', ['id'], ['id']), link('rare', ['big', 'rare'], ['number', 'id']), object('late', 'big', ['late'], []), link('late', ['late', 'late'], ['number', 'id'])])
    expect(says(found['object/big'])[1]).toBe('key: passed. Only 50,001 rows were looked at.')
    expect(says(found['object/big'])[2]).toMatch(/^fields: passed\. "rare" is empty in (all [\d,]+|[\d,]+ of [\d,]+) rows\. "same_a" and "same_b" say the same in all [\d,]+ rows that were looked at\. Only [\d,]+ rows were looked at\.$/)
    expect(found['object/big']!.object).toMatchObject({ all: false, newest: { day: '2026-12-24', in: 'changed_at' } })
    expect(says(found['object/half'])[1]).toStartWith('key: failed. "half" is not different in each row: ')
    expect(found['link/rare']!.link).toEqual({ rows: 1, found: 1, several: 0 })
    // the first 59,999 rows are right, and the sample is from the whole table
    expect(says(found['link/late'])[0]).toMatch(/^partner: failed\. [\d,]+ of [\d,]+ rows \((?:6|7|8)\d%\) find no partner, such as late "999"; .* Only [\d,]+ rows were looked at\.$/)
  })
})

describe('a key', () => {
  test('that the database holds to be unique can still have an empty part, and then it is none', async () => {
    const found = await check([object('seat', 'seats', ['row_no', 'place', 'holder'], ['row_no', 'place'])])
    expect(says(found['object/seat'])[1]).toBe('key: failed. One of "row_no" and "place" is empty in 2 of 3 rows, and a key is never empty.')
  })

  test('with an address in it: of the rows that are there twice, only the other part is shown', async () => {
    const found = await check([object('twin', 'twins', ['email', 'office'], ['email']), object('pair', 'twins', ['email', 'room'], ['email', 'room']), link('each', ['twin', 'email', 'office'], ['twin', 'email', 'office'], { many: 'none' }), link('half', ['pair', 'email', 'room'], ['pair', 'email', 'room'], { many: 'none' })])
    expect(says(found['link/half'])[1]).toStartWith('how many: failed. 10 of 12 rows find more than one partner, such as room "east"; room "east"; ')
    expect(says(found['link/half'])[1]).not.toContain('@')
    expect(says(found['link/each'])).toEqual(['partner: passed', 'how many: passed'])
    expect(says(found['object/twin'])[1]).toBe('key: failed. "email" is not different in each row: 10 of 12 rows share theirs with another one (which ones is personal, so they are not shown here).')
    expect(says(found['object/pair'])[1]).toStartWith('key: failed. "email" and "room" together are not different in each row: 10 of 12 rows share theirs with another one, such as room "east"; room "east"; ')
  })

  test('of an empty table says nothing when no rule of the database holds it, and holds when one does', async () => {
    const [empty, declared] = [object('small', 'small_tables', ['id'], ['id']), object('number', 'numbers', ['id'], ['id'])]
    expect(says((await check([empty]))['object/small'])).toEqual(['table: passed', 'key: not_run. "public.small_tables" has no rows, so there is nothing to look at.', 'fields: not_run. "public.small_tables" has no rows, so there is nothing to look at.'])
    expect(says((await check([declared]))['object/number'])).toEqual(['table: passed', 'key: passed', 'fields: passed'])
  })
})

describe('the values of a column', () => {
  test('JSON is compared as a text, pictures are only looked for, and a column that must hold something can hold a blank text', async () => {
    const found = await check([object('twin', 'twins', { office: { type: 'integer' }, note: { type: 'string' }, doc: text, same_doc: text, pic: text, same_pic: text }, ['doc'])])
    expect(says(found['object/twin'])[1]).toBe('key: passed')
    expect(says(found['object/twin'])[2]).toBe('fields: passed. "note" is empty in all 12 rows. "doc" and "same_doc" say the same in all 12 rows that were looked at.')
    // a time without a beginning is no day either
    expect(found['object/twin']!.object).toMatchObject({ rows: 12, empty: { note: 1, pic: 0 }, newest: null })
  })

  test('that only one row of very many has is found, although no page of the sample has it', async () => {
    const found = await check([object('rare', 'rare', ['id', 'seldom'], ['id']), object('number', 'numbers', ['id'], ['id']), link('seldom', ['rare', 'seldom'], ['number', 'id'])])
    expect(found['object/rare']!.object).toMatchObject({ all: false, empty: { seldom: 1 } })
    expect(says(found['link/seldom'])).toEqual(['partner: passed', 'how many: passed'])
    expect(found['link/seldom']!.link).toEqual({ rows: 1, found: 1, several: 0 })
  })
})

describe('a check that cannot run is no pass', () => {
  test('a view that takes too long, in the database', async () => {
    const hurried = openPostgres({ url: database.url, name: 'odd', timeoutMs: 200 })
    try {
      const found = await check([object('slow', 'slow', ['id', 'nothing'], ['id'])], { from: hurried })
      expect(says(found['object/slow'])).toEqual(['table: passed', 'key: not_run. The database did not answer in time.', 'fields: not_run. The database did not answer in time.'])
    } finally {
      await hurried.close()
    }
  })

  test('one that takes longer than 30 seconds, whoever is slow', async () => {
    const never: RowQuestions = { fill: () => new Promise(() => {}), twice: () => new Promise(() => {}), partners: () => new Promise(() => {}), number: () => new Promise(() => {}) }
    const [number, party] = [object('number', 'numbers', ['id'], ['id']), object('party', 'parties', ['id', 'ref'], ['id'])]
    const start = performance.now()
    const found = await check([number, party, link('ref', ['party', 'ref'], ['number', 'id'])], { rows: never, timeoutMs: 100 })
    expect(performance.now() - start).toBeLessThan(5_000)
    expect(says(found['object/number'])).toEqual(['table: not_run. It took too long, so nobody knows.'])
    expect(says(found['link/ref'])).toEqual(['partner: not_run. It took too long, so nobody knows.'])
  })

  test('a view that the database cannot read any more', async () => {
    const found = await check([object('broken', 'broken', ['id', 'part'], ['id'])])
    expect(says(found['object/broken'])).toEqual(['table: passed', 'key: passed', 'fields: not_run. The database could not answer.'])
  })

  test('a database that goes away: what was found before stays, and nobody waits for each of the others', async () => {
    const own = openPostgres({ url: database.url, name: 'odd', connections: 1 })
    const [asked, tables] = [[] as string[], ['numbers', 'parties', 'badges', 'codes', 'uses', 'people', 'small_tables']]
    const lost = async (): Promise<never> => { throw new (await import('@nexgile/agent-ontology/from-sql')).ConnectionLost('x') }
    const rows: RowQuestions = { ...own.rows, fill: (question) => { asked.push(question.table.name); return question.table.name === 'numbers' ? own.rows.fill(question) : lost() } }
    try {
      const found = await check(tables.map((name) => object(name.replace('_', '-'), name, { [{ codes: 'code', uses: 'code', people: 'email' }[name] ?? 'id']: text }, [])), { rows, from: own })
      expect(says(found['object/numbers'])[2]).toBe('fields: passed')
      for (const name of tables.slice(1)) expect(says(found[`object/${name.replace('_', '-')}`])).toEqual(['table: not_run. The database does not answer any more.'])
      expect(asked.length).toBeLessThan(tables.length)
    } finally {
      await own.close()
    }
  })
})
