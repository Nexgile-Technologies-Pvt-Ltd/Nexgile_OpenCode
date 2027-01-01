/** The key rules of the map (CMP-2) in DuckDB, in which the parts of a question are put together: what it makes of 2,000 keys is what our own process makes of them. */
import { beforeAll, expect, test } from 'bun:test'
import { commonKeySql } from '@nexgile/agent-ontology/questions'
import { commonKeyMaker } from '@nexgile/agent-spec/key-rules'
import { keyRules, keyTexts, randomFrom, tableOf } from '@nexgile/agent-spec/testing'
import { type DuckDBConnection, DuckDBInstance } from '@duckdb/node-api'

const random = randomFrom(Number(process.env.TEST_KEY_SEED ?? 1))
const texts = keyTexts(random, 2_000)
const wholes = texts.map((_, at) => [0, -1, 4711, 10, 2 ** 53 - 1][at] ?? random.below(10 ** (1 + random.below(9))))
const days = texts.map((_, at) => new Date(Date.UTC(1990, 0, 1 + at * 7)).toISOString().slice(0, 10))
let connection: DuckDBConnection

beforeAll(async () => {
  connection = await (await DuckDBInstance.create(':memory:')).connect()
  await connection.run('create table made (id integer, text varchar, whole varchar, exact varchar, float varchar, day varchar)')
  const add = await connection.prepare('insert into made values ($1, $2, $3, $4, $5, $6)')
  for (const [at, text] of texts.entries()) {
    add.bind([at, text, String(wholes[at]), `${wholes[at]! % 1_000_000}.50`, at % 5 === 0 ? '0.5' : String(wholes[at]), days[at]!])
    await add.run()
  }
  await connection.run('create table keys as select id, text, whole::bigint as whole, exact::decimal(20, 4) as exact, float::double as float, day::date as day from made')
}, 30_000)

const SORTS = { text: { kind: 'text', type: 'varchar' }, whole: { kind: 'integer', type: 'bigint' }, exact: { kind: 'decimal', type: 'decimal(20,4)' }, float: { kind: 'decimal', type: 'double' }, day: { kind: 'date', type: 'date' } } as const
async function theirs(fields: (keyof typeof SORTS)[], reading: Parameters<typeof commonKeySql>[2], moved?: keyof typeof SORTS): Promise<unknown[]> {
  const at = (field: keyof typeof SORTS) => ({ field, name: `"${field}"`, sort: SORTS[field] })
  const values: string[] = []
  const key = commonKeySql('duckdb', fields.map(at), reading, (value) => `$${values.push(value)}`, moved && at(moved))
  return (await connection.runAndReadAll(`select ${key} from keys order by id`, values)).getRows().map(([one]) => one)
}

test('60 rules over 2,000 texts', async () => {
  for (const rule of keyRules(random, Number(process.env.TEST_KEY_RULES ?? 60))) {
    const make = commonKeyMaker(['text'], rule)
    expect({ rule, keys: await theirs(['text'], rule) }).toEqual({ rule, keys: texts.map((text) => make([text])) })
  }
}, 60_000)

test('numbers, days, a key of three columns and the longest table', async () => {
  for (const rule of [{}, { zeros: 10 as const }, tableOf(200)]) {
    expect(await theirs(['whole'], rule)).toEqual(wholes.map((whole) => commonKeyMaker(['whole'], rule)([whole])))
    expect(await theirs(['exact'], rule)).toEqual(wholes.map((whole) => commonKeyMaker(['exact'], rule, new Set(['exact']))([`${whole % 1_000_000}.50`])))
    expect(await theirs(['float'], rule)).toEqual(wholes.map((whole, at) => commonKeyMaker(['float'], rule)([at % 5 === 0 ? 0.5 : whole])))
  }
  const reading = { join: '-', strip: 'C-', by_field: { whole: { zeros: 10 as const } } }
  const make = commonKeyMaker(['text', 'whole', 'day'], reading)
  expect(await theirs(['text', 'whole', 'day'], reading)).toEqual(texts.map((text, at) => make([text, wholes[at]!, days[at]!])))
}, 60_000)

test('of a row with a new number it is the key of this number, and where the rule leaves nothing of that, its own', async () => {
  for (const rule of [{}, { strip: 'C-', zeros: 'none' as const }, { only: 'digits' as const }, { capitals: true as const }]) {
    const [own, news] = [commonKeyMaker(['whole'], rule), commonKeyMaker(['text'], rule)]
    const wanted = texts.map((text, at) => news([text]) ?? own([wholes[at]!]))
    expect(await theirs(['whole'], rule, 'text')).toEqual(wanted)
    expect(new Set(wanted.map((key, at) => key === own([wholes[at]!]))).size).toBe(2)
  }
}, 60_000)
