/**
 * The key rules of the map (CMP-2) on real servers: for each rule the database makes of 2,000 keys exactly what our own process makes of them.
 * `TEST_KEY_SEED=7` tries other keys and other rules, `TEST_KEY_RULES=500` more rules.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { checkMap } from '@nexgile/agent-ontology/checks'
import type { EntryContent, MapEntry } from '@nexgile/agent-ontology/entry'
import type { AskedEngine, ColumnDescription, SqlEngine } from '@nexgile/agent-ontology/from-sql'
import { commonKeySql, keyIsNear, keyIsOneOf, QUESTION_SQL, type KeyColumn } from '@nexgile/agent-ontology/questions'
import { commonKeyMaker, type KeyReading, type KeyValue } from '@nexgile/agent-spec/key-rules'
import { keyRules, keyTexts, randomFrom, tableOf } from '@nexgile/agent-spec/testing'
import { openDatabase } from '../../connectors/sql/index.ts'
import type { OpenedDatabase } from '../../sql-reader/index.ts'
import type { MeaningsServer } from './meanings-tests.ts'

interface Types { text: string; short: string; fixed: string; long: string; whole: string; exact: string; free: string; float: string; single: string; day: string; id?: string }
const POSTGRES: Types = { text: 'varchar(400)', short: 'varchar(40)', fixed: 'char(12)', long: 'text', whole: 'bigint', exact: 'numeric(20, 4)', free: 'numeric', float: 'double precision', single: 'real', day: 'date', id: 'uuid' }
const MYSQL: Types = { ...POSTGRES, long: 'longtext', whole: 'bigint(20) zerofill', exact: 'decimal(20, 4)', free: 'decimal(38, 0)', float: 'double', single: 'float', id: undefined }
const TYPES: Record<SqlEngine | 'dynamics', Types> = {
  postgresql: POSTGRES, mysql: MYSQL, mariadb: MYSQL,
  sqlserver: { ...POSTGRES, text: 'nvarchar(400)', short: 'nvarchar(40) collate Latin1_General_100_CS_AS_KS_WS', fixed: 'nchar(20)', long: 'nvarchar(max)', exact: 'money', free: 'decimal(38, 0)', float: 'float', id: 'uniqueidentifier' },
  oracle: { text: 'nvarchar2(400)', short: 'varchar2(40 char)', fixed: 'char(12 char)', long: 'nclob', whole: 'number(18)', exact: 'number(20, 4)', free: 'number', float: 'binary_double', single: 'binary_float', day: 'date' },
  snowflake: { ...POSTGRES, fixed: 'char(12)', long: 'varchar', exact: 'number(20, 4)', free: 'number(38, 0)', float: 'float', single: 'float', id: undefined },
  databricks: { ...POSTGRES, text: 'string', short: 'varchar(40)', long: 'string', exact: 'decimal(20, 4)', free: 'decimal(38, 0)', float: 'double', single: 'float', id: undefined },
  bigquery: { text: 'string', short: 'string(40)', fixed: 'string(12)', long: 'string', whole: 'int64', exact: 'numeric', free: 'bignumeric', float: 'float64', single: 'float64', day: 'date' },
  redshift: { ...POSTGRES, text: 'varchar(1600)', short: 'varchar(160)', long: 'varchar(65535)', free: 'numeric(38, 0)', id: undefined },
  // capitals do not count in a column of it, and in a key they do
  dynamics: { ...POSTGRES, text: 'varchar collate nocase', short: 'varchar collate nocase', long: 'varchar', free: 'decimal(38, 0)', float: 'double', single: 'double' },
}
/** There a backslash in a text is written twice. */
const DOUBLED: ReadonlySet<AskedEngine> = new Set(['mysql', 'mariadb', 'databricks', 'bigquery', 'snowflake', 'redshift'])
/** A text with the sign 0 in it, where a system can have one. */
const WITH_NOTHING: Partial<Record<AskedEngine, string>> = { mysql: "concat('47', char(0 using utf8mb4), '11')", mariadb: "concat('47', char(0 using utf8mb4), '11')", sqlserver: "N'47' + nchar(0) + N'11'", oracle: "unistr('47\\000011')" }
const KEYS = 2_000
const SEED = Number(process.env.TEST_KEY_SEED ?? 1)
const RULES = Number(process.env.TEST_KEY_RULES ?? 60)

/** What is not kept in UTF-8: only these signs beside those of the keyboard can stand in it. `types`: where a column has an alphabet, and not the whole database. Null: all of them, in columns of these types. */
interface KeptIn { name: string; signs: ReadonlySet<string> | null; types?: Partial<Types> }
export function keySqlTests(engine: keyof typeof TYPES, start: () => Promise<MeaningsServer>, keys = KEYS, alphabet: KeptIn | null = null): void {
  const types = { ...TYPES[engine], ...alphabet?.types }
  const q = QUESTION_SQL[engine].quoted
  describe(`the key rules of the map in ${engine}${alphabet ? `, kept in ${alphabet.name}` : ''}`, () => {
    const random = randomFrom(SEED)
    const table = `keys_${randomBytes(3).toString('hex')}`
    let [server, opened, place]: [MeaningsServer, OpenedDatabase, string] = [undefined!, undefined!, '']
    let columns = new Map<string, ColumnDescription>()
    const kept = (text: string) => (!alphabet?.signs ? text : [...text].filter((sign) => sign <= '\u007f' || alphabet.signs!.has(sign)).join(''))
    const texts = keyTexts(random, keys).map(kept)
    /** What a rule puts in the place of a key is written by the database itself, so it has to be able to. */
    const rulesOf = (count: number): KeyReading[] => keyRules(random, count).map((rule) => (alphabet && rule.values ? { ...rule, values: rule.values.map(({ from, to }) => ({ from, to: kept(to) || 'X' })) } : rule))
    const shorts = texts.map((text) => [...text].slice(0, 10).join(''))
    const number = (at: number) => (at < 9 ? [0, 1, -1, 4711, 10, 100, -4700, 2 ** 31, 999_999_999_999][at]! : random.below(10 ** (1 + random.below(9))) * (random.below(9) === 0 ? -1 : 1))
    const wholes = texts.map((_, at) => number(at))
    const unsigned = wholes.map(Math.abs)
    const exacts = wholes.map((whole, at) => (at % 3 === 0 ? `${whole}` : at % 3 === 1 ? `${whole % 1_000_000}.5000` : `${whole % 1_000_000}.0104`))
    // no whole number, one that is too large to be exact, and one that a system writes as 1e+15. The made-up Snowflake stands on a PostgreSQL, which makes 15 digits of a float
    const floats = wholes.map((whole, at) => [0.5, 2 ** 53, engine === 'snowflake' ? 999_999_999_999_999 : 2 ** 53 - 1, 1e15, 1e22, -0.25, 1e-7][at] ?? whole)
    const days = texts.map((_, at) => new Date(Date.UTC(1990, 0, 1 + at * 7)).toISOString().slice(0, 10))

    const cell = (value: string) => {
      // there a quote is not written twice, and a text of BigQuery has no end of a line in it
      if (engine === 'bigquery' || engine === 'databricks') return `'${value.replace(/[\\'\u0000-\u001f\u007f-\u009f]/g, (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`)}'`
      // an old one reads the whole statement in its own alphabet
      if (engine === 'oracle' && /[^\0-\u007f]/.test(value)) return `unistr('${value.replaceAll("'", "''").replace(/[\\\u0080-\uffff]/g, (sign) => `\\${sign.charCodeAt(0).toString(16).padStart(4, '0')}`)}')`
      return `${engine === 'sqlserver' || engine === 'oracle' ? 'N' : ''}'${(DOUBLED.has(engine) ? value.replaceAll('\\', '\\\\') : value).replaceAll("'", "''")}'`
    }
    type Of = readonly [column: string, values: readonly KeyValue[], isNumber?: boolean]
    /** What our own process makes of the keys, beside what the database makes of them. `moved`: the column with the new number of a row that got one. */
    async function both(reading: KeyReading, of: readonly Of[], moved?: Of): Promise<{ differ: unknown[]; keys: number }> {
      const values: string[] = []
      const fields = of.map(([column]) => column)
      const at = ([column]: Of): KeyColumn => ({ field: column, name: `t.${q(column)}`, sort: columns.get(column)! })
      const key = commonKeySql(engine, of.map(at), reading, (value) => QUESTION_SQL[engine].place(values.push(value)), moved && at(moved))
      const rows = (await opened.connection.query(`select t.${q('id')} as ${q('id')}, ${key} as ${q('k')} from ${place} t`, values)) as { id: unknown; k: string | null }[]
      const make = commonKeyMaker(fields, reading, new Set(of.filter(([, , isNumber]) => isNumber).map(([column]) => column)))
      const news = moved && commonKeyMaker([moved[0]], reading, new Set(moved[2] ? [moved[0]] : []))
      const theirs = new Map(rows.map(({ id, k }) => [Number(id), k]))
      const ours = texts.map((_, at) => news?.([moved![1][at]]) ?? make(of.map(([, all]) => all[at])))
      expect(theirs.size).toBe(texts.length)
      const differ = ours.flatMap((mine, at) => (mine === (theirs.get(at) ?? null) ? [] : [{ of: of.map(([, all]) => all[at]), ours: mine, theirs: theirs.get(at) }]))
      return { differ: differ.slice(0, 5), keys: ours.filter((one) => one !== null).length }
    }

    beforeAll(async () => {
      server = await start()
      place = `${q(server.schema)}.${q(table)}`
      const made: [string, string, (at: number) => string][] = [
        ['id', 'int', (at) => String(at)], ['text', types.text, (at) => cell(texts[at]!)], ['short', types.short, (at) => cell(shorts[at]!)], ['fixed', types.fixed, (at) => cell(shorts[at]!)],
        ['long', types.long, (at) => cell(texts[at]!)], ['whole', types.whole, (at) => String(engine === 'mysql' || engine === 'mariadb' ? unsigned[at] : wholes[at])], ['exact', types.exact, (at) => exacts[at]!], ['free', types.free, (at) => String(wholes[at])],
        ['float', types.float, (at) => `cast(${cell(String(floats[at]))} as ${types.float === 'double' ? 'double' : types.float})`], ['day', types.day, (at) => `${engine === 'sqlserver' ? '' : 'date '}'${days[at]}'`],
        ...(types.id ? [['uuid', types.id, (at: number) => `'5f0c${at.toString(16).padStart(4, '0')}-1b2c-4d5e-8f90-ABCDEF012345'`] as [string, string, (at: number) => string]] : []),
      ]
      await server.run(`create table ${place} (${made.map(([name, type]) => `${q(name)} ${type}`).join(', ')})`)
      const into = `insert into ${place} (${made.map(([name]) => q(name)).join(', ')})`
      for (let at = 0; at < texts.length; at += 250) {
        const rows = texts.slice(at, at + 250).map((_, next) => made.map(([, , value]) => value(at + next)).join(', '))
        await server.run(engine === 'oracle' ? `${into} ${rows.map((row) => `select ${row} from dual`).join(' union all ')}` : `${into} values ${rows.map((row) => `(${row})`).join(', ')}`)
      }
      opened = typeof server.url === 'string' ? openDatabase({ url: server.url, name: 'keys', timeoutMs: 30_000 })! : server.url()
      const { tables } = await opened.reader.describe([{ schema: server.schema, name: table }])
      columns = new Map(tables[0]!.columns.map((column) => [column.name, column]))
    }, 300_000)
    afterAll(async () => { await opened?.close(); await server?.close() }, 60_000)

    test(`${RULES} rules over ${keys} texts`, async () => {
      const wrong: unknown[] = []
      for (const rule of rulesOf(RULES)) {
        const { differ } = await both(rule, [['text', texts]])
        if (differ.length > 0) wrong.push({ rule, differ })
      }
      expect(wrong.slice(0, 5)).toEqual([])
    }, 240_000)

    if (alphabet) test('a condition finds the rows with letters that it has, and none with a letter that it does not have', async () => {
      const foreign = ['Łódź', '東京', 'Київ', '🚚'].filter((text) => kept(text) !== text)
      if (alphabet.signs) expect(foreign.length).toBeGreaterThan(0)
      const own = texts.filter((text) => /[^ -~]/.test(text) && text.trim() === text && /^[\u0020-\u{10ffff}]*$/u.test(text)).slice(0, 20)
      expect(own.length).toBeGreaterThan(5)
      for (const text of [...foreign, ...own, '4711']) {
        const values: string[] = []
        const same = QUESTION_SQL[engine].same(`t.${q('text')}`, columns.get('text')!, () => QUESTION_SQL[engine].place(values.push(text)))
        const rows = (await opened.connection.query(`select t.${q('id')} as ${q('id')} from ${place} t where ${same}`, values)) as { id: unknown }[]
        expect({ text, rows: rows.map(({ id }) => Number(id)).sort((a, b) => a - b) }).toEqual({ text, rows: texts.flatMap((one, at) => (one.replace(/ +$/, '') === text || one === text ? [at] : [])) })
      }
    })

    test('in a short column, one of a fixed length and one for long texts', async () => {
      for (const rule of [{}, { strip: 'C-', zeros: 'none' }, { capitals: true, strip_end: '.0', only: 'letters_and_digits' }, { before: '/', zeros: 10 }] satisfies KeyReading[]) {
        for (const column of ['short', 'fixed'] as const) expect({ column, rule, ...(await both(rule, [[column, shorts]])) }).toMatchObject({ differ: [] })
        expect({ rule, ...(await both(rule, [['long', texts]])) }).toMatchObject({ differ: [] })
      }
    }, 120_000)

    test('a few keys are found by a cheap condition in front, and it loses no row that has one of them', async () => {
      const whole = engine === 'mysql' || engine === 'mariadb' ? unsigned : wholes
      const all: readonly Of[] = [['text', texts], ['short', shorts], ['fixed', shorts], ['long', texts], ['whole', whole], ['exact', exacts, true], ['free', wholes], ['day', days]]
      const at = ([column]: Of): KeyColumn => ({ field: column, name: `t.${q(column)}`, sort: columns.get(column)! })
      const makerOf = ([column, , isNumber]: Of, reading: KeyReading) => commonKeyMaker([column], reading, new Set(isNumber ? [column] : []))
      let [asked, left] = [0, 0]
      const wrong: unknown[] = []
      const rules: KeyReading[] = [{ strip: 'C-', zeros: 'none' }, { zeros: 10 }, { capitals: true, strip_end: '.0' }, { after: '-', zeros: 'none' }, {}, ...rulesOf(RULES / 2)]
      for (const [n, rule] of rules.entries()) {
        const [own, moved] = [all[n % all.length]!, n % 3 === 0 ? all[(n + 1) % all.length]! : undefined]
        const [make, makeNew] = [makerOf(own, rule), moved && makerOf(moved, rule)]
        const ours = texts.map((_, row) => makeNew?.([moved![1][row]]) ?? make([own[1][row]]))
        // those that somebody typed with odd signs are the ones that could be lost
        const known = [...new Set(ours.filter((key) => key !== null))].sort((a, b) => Number(/^[ -~]*$/.test(a)) - Number(/^[ -~]*$/.test(b)))
        // and those that somebody typed on a keyboard, and that do not stand there as the key has them
        const typed = ours.flatMap((key, row) => { const text = (key !== null && makeNew?.([moved![1][row]]) === key ? moved![1] : own[1])[row]; return key !== null && typeof text === 'string' && /^[ -~]*$/.test(text) && !text.includes(key) ? [key] : [] })
        // a rule takes away what nobody sees, also between two digits, so the key does not stand in such a text in one piece
        const hidden = ours.flatMap((key, row) => { const text = own[1][row]; return key !== null && typeof text === 'string' && /^[\u0001-\u007f]*$/.test(text) && !/^[ -~]*$/.test(text) && !text.includes(key) ? [key] : [] })
        for (const keys of [...[...new Set(hidden)].filter((key) => key.length > 2).slice(0, 4).map((key) => [key]), ...[...new Set(typed)].filter((key) => key.length > 2).slice(0, 4).map((key) => [key]), [known[0]!], [known.at(-1)!], [known[random.below(known.length)]!], known.slice(0, 6), Array.from({ length: 8 }, () => known[random.below(known.length)]!)]) {
          const values: string[] = []
          const put = (value: string) => QUESTION_SQL[engine].place(values.push(value))
          const near = keyIsNear(engine, [at(own)], rule, keys, put, moved && at(moved))
          if (near === null) continue
          asked++
          const key = keyIsOneOf(engine, commonKeySql(engine, [at(own)], rule, put, moved && at(moved)), keys, put)
          const found = ((await opened.connection.query(`select t.${q('id')} as ${q('id')} from ${place} t where ${near} and ${key}`, values)) as { id: unknown }[]).map(({ id }) => Number(id)).sort((a, b) => a - b)
          const right = ours.flatMap((one, row) => (one !== null && keys.includes(one) ? [row] : []))
          if (JSON.stringify(found) !== JSON.stringify(right)) wrong.push({ rule, own: own[0], moved: moved?.[0], keys, lost: right.filter((row) => !found.includes(row)).slice(0, 3).map((row) => own[1][row]), tooMany: found.filter((row) => !right.includes(row)).length })
          left += right.length
        }
      }
      expect(wrong.slice(0, 5)).toEqual([])
      // the systems that nobody has here to try it on work out each key, as before
      expect([asked > 0, left > 0]).toEqual(Array(2).fill(['postgresql', 'mysql', 'mariadb', 'sqlserver', 'oracle'].includes(engine)))
    }, 240_000)

    test('numbers, also with digits behind the point and out of a spreadsheet, days and ids', async () => {
      const whole = engine === 'mysql' || engine === 'mariadb' ? unsigned : wholes
      for (const rule of [{}, { zeros: 10 }, { zeros: 'none', values: [{ from: '4711', to: 'the lamp' }] }, { strip: '47', before: '.' }, { only: 'digits' }] satisfies KeyReading[]) {
        expect({ rule, ...(await both(rule, [['whole', whole]])) }).toMatchObject({ differ: [] })
        expect({ rule, ...(await both(rule, [['exact', exacts, true]])) }).toMatchObject({ differ: [] })
        expect({ rule, ...(await both(rule, [['free', wholes]])) }).toMatchObject({ differ: [] })
        expect({ rule, ...(await both(rule, [['float', floats]])) }).toMatchObject({ differ: [] })
        expect({ rule, ...(await both(rule, [['day', days]])) }).toMatchObject({ differ: [], keys: days.length })
      }
      if (types.id) {
        const ids = texts.map((_, at) => `5f0c${at.toString(16).padStart(4, '0')}-1b2c-4d5e-8f90-abcdef012345`.toUpperCase())
        expect(await both({ capitals: true }, [['uuid', ids]])).toEqual({ differ: [], keys: ids.length })
      }
    }, 120_000)

    test('of a row with a new number it is the key of this number, and where the rule leaves nothing of that, its own', async () => {
      const whole = engine === 'mysql' || engine === 'mariadb' ? unsigned : wholes
      // the texts in another order, so that the two columns say different things, and hundreds of them are no number at all
      for (const rule of [{}, { strip: 'C-', zeros: 'none' }, { only: 'digits', zeros: 10 }, { capitals: true, before: '/' }] satisfies KeyReading[]) {
        for (const [own, moved] of [[['whole', whole], ['short', shorts]], [['text', texts], ['fixed', shorts]], [['short', shorts], ['long', texts]], [['long', texts], ['exact', exacts, true]], [['day', days], ['text', texts]]] as const) {
          expect({ rule, own: own[0], moved: moved[0], ...(await both(rule, [own], moved)) }).toMatchObject({ differ: [] })
        }
      }
    }, 120_000)

    test('a key of three columns, with a rule of its own for one of them, and no key where one is missing', async () => {
      const whole = engine === 'mysql' || engine === 'mariadb' ? unsigned : wholes
      const of: Parameters<typeof both>[1] = [['short', shorts], ['whole', whole], ['day', days]]
      for (const reading of [{ join: '-' }, { join: '', zeros: 'none' }, { join: "' ? || $1 \\", zeros: 6, by_field: { short: { strip: 'C-' }, whole: { zeros: 10 } } }] satisfies KeyReading[]) {
        const { differ, keys: made } = await both(reading, of)
        expect({ reading, differ }).toEqual({ reading, differ: [] })
        expect(made).toBeLessThan(texts.length)
        expect(made).toBeGreaterThan(texts.length / 2)
      }
    }, 120_000)

    test('a table of 200 values, the longest that a rule can have', async () => expect(await both(tableOf(200), [['whole', engine === 'mysql' || engine === 'mariadb' ? unsigned : wholes]])).toMatchObject({ differ: [] }), 60_000)

    test('the keys are put into groups, and capitals, accents and blanks are never one', async () => {
      const values: string[] = []
      const key = commonKeySql(engine, [{ field: 'text', name: q('text'), sort: columns.get('text')! }], { strip: 'C-' }, (value) => QUESTION_SQL[engine].place(values.push(value)))
      const rows = (await opened.connection.query(`select ${q('k')}, count(*) as ${q('n')} from (select ${key} as ${q('k')} from ${place}) g group by ${q('k')}`, values)) as { k: string | null; n: unknown }[]
      const make = commonKeyMaker(['text'], { strip: 'C-' })
      const ours = Map.groupBy(texts.map((text) => make([text])), (one) => one)
      expect(new Map(rows.map(({ k, n }) => [k, Number(n)]))).toEqual(new Map([...ours].map(([one, all]) => [one, all.length])))
    }, 60_000)

    test('the check of a thing: two keys that become one, keys of which nothing is left, and the partners in the other table', async () => {
      const [crm, erp] = [`crm_${table}`, `erp_${table}`]
      const put = async (name: string, type: string, rows: readonly (string | null)[]) => {
        const into = `${q(server.schema)}.${q(name)}`
        await server.run(`create table ${into} (${q('no')} ${type}, ${q('name')} ${types.short})`)
        const lines = rows.map((value) => `${value ?? 'null'}, ${cell('Lumina')}`)
        await server.run(engine === 'oracle' ? `insert into ${into} ${lines.map((row) => `select ${row} from dual`).join(' union all ')}` : `insert into ${into} values ${lines.map((row) => `(${row})`).join(', ')}`)
      }
      const numbers = Array.from({ length: 40 }, (_, at) => 4700 + at)
      await put(crm, types.short, [...numbers.map((one) => cell(`C-00${one}`)), cell('C-7'), null])
      await put(erp, types.short, [...numbers.slice(0, 30).map((one) => cell(String(one).padStart(10, '0'))), cell('007'), cell('7'), cell('9999'), cell('-')])
      const entry = (kind: MapEntry['kind'], content: object): MapEntry => ({ kind, content: content as EntryContent, state: 'draft', writtenBy: { kind: 'program', name: 'test' }, writtenAt: '2027-01-01T00:00:00Z' })
      const account = (id: string, name: string, ref: string, more: object = {}) => entry('object', { id, title: id, source: { kind: 'database', ref }, table: `${server.schema}.${name}`, key: ['no'], fields: { no: { type: 'string', nullable: true, ...more }, name: { type: 'string', nullable: true } } })
      const thing = (crmRule: object, erpRule: object, more: object = {}) => entry('thing', { id: 'customer', title: 'Customer', source: { kind: 'person', ref: 'person:mia@acme.test' }, in: { crm: { object: 'account', key: 'no', ...crmRule }, erp: { object: 'debtor', key: 'no', ...erpRule } }, leading: 'crm', ...more })
      const look = async (entries: MapEntry[], examples = true) => {
        const databases = new Map([['crm', { reader: opened.reader, rows: opened.rows }], ['erp', { reader: opened.reader, rows: opened.rows }]])
        const { results, thing: numbers } = (await checkMap({ map: { entries, removed: [] }, databases, today: '2027-01-02', examples, only: ({ kind }) => kind === 'thing' })).get('thing/customer')!
        return { says: results.map(({ name, outcome, note }) => `${name}: ${outcome}${note === undefined ? '' : `. ${note}`}`), numbers }
      }
      const objects = [account('account', crm, 'crm'), account('debtor', erp, 'erp')]
      const right = await look([...objects, thing({ strip: 'C-', zeros: 'none' }, { zeros: 'none', only: 'digits' })])
      expect(right.numbers).toEqual({ crm: { rows: 42, empty: 1, keys: 41, lost: 0, same: 0, asked: null, found: null }, erp: { rows: 34, empty: 0, keys: 34, lost: 1, same: 2, asked: 32, found: 31 } })
      expect(right.says[0]).toBe('common key: passed. In "crm", 1 of 42 rows has no key. Such a row belongs to nobody in an answer. In "erp", the rule makes 2 of 34 keys the same as another one: "007" and "7" both become "7". Each of them has a row of its own there. If two of them are not one and the same, the rule is the wrong one. In "erp", the rule leaves nothing of 1 of 34 keys, such as "-".')
      expect(right.says[1]).toBe('partners: passed. 1 of 32 keys (3%) of "erp" is not in "crm", such as "9999".')
      // the part that leads says which ones there are, and there no two rows are one
      expect((await look([...objects, thing({ strip: 'C-', zeros: 'none' }, { zeros: 'none' }, { leading: 'erp' })])).says[0]).toStartWith('common key: failed. ')
      // without the rule, no key of the one is in the other
      const wrong = await look([...objects, thing({}, {})])
      expect(wrong.says[1]).toStartWith('partners: failed. 34 of 34 keys (100%) of "erp" are not in "crm"')
      expect(wrong.says[1]).toEndWith('Not one key is the same, so the rule or the key is the wrong one.')
      // no key in a sentence, where nobody asked for them or where they are personal
      for (const quiet of [await look([...objects, thing({ strip: 'C-', zeros: 'none' }, { zeros: 'none' })], false), await look([objects[0]!, account('debtor', erp, 'erp', { personal: true }), thing({ strip: 'C-', zeros: 'none' }, { zeros: 'none' })])]) {
        expect(quiet.says.join(' ')).toContain('the same as another one.')
        expect(quiet.says.join(' ')).not.toMatch(/007|9999/)
      }

      // a leading table with very many keys is asked which ones it has. What stands in a key is never a part of the question
      const { tables: [described] } = await opened.reader.describe([{ schema: server.schema, name: crm }])
      const odd = ["4701' or 1=1 --", '4701"; drop table x', '\\', '$1', '?', ' 4701', '04701', 'C-004701']
      const have = async (keys: string[]) => { const answer = await opened.rows.keys!.have({ table: described!, fields: [{ field: 'no', column: 'no' }], reading: { strip: 'C-', zeros: 'none' } }, keys); return answer.ok ? [...answer.value].sort() : answer }
      expect(await have([...odd, '4701', '7', ...Array.from({ length: 480 }, (_, at) => String(4730 + at))])).toEqual(['4701', ...Array.from({ length: 10 }, (_, at) => String(4730 + at)), '7'])
      expect(await have(odd)).toEqual([])
    }, 120_000)

    if (WITH_NOTHING[engine]) {
      test('a text with the sign 0 in it', async () => {
        const values: string[] = []
        const key = commonKeySql(engine, [{ field: 'text', name: q('text'), sort: columns.get('text')! }], { capitals: true }, (value) => QUESTION_SQL[engine].place(values.push(value)))
        expect(await opened.connection.query(`select ${key} as ${q('k')} from (select ${WITH_NOTHING[engine]} as ${q('text')}${engine === 'oracle' ? ' from dual' : ''}) t`, values)).toEqual([{ k: '4711' }])
      }, 30_000)
    }
  })
}
