/**
 * What the company map notices when somebody changes a source (CMP-8): 30 changes of ten kinds and 12 that change no answer, in a real database or a made-up
 * warehouse. Everything is made, looked at once, changed, and looked at again, so a slow system has two looks and not 42.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { newTables, sourceChanges, type DatabaseNeed, type SourceChange, type SourceNow } from '@nexgile/agent-ontology/evidence'
import { writtenType, type TableDescription, type TableName } from '@nexgile/agent-ontology/from-sql'
import { openDatabase } from '../catalogue.ts'
import { addressOf, startSystem } from './system-tests.ts'
import type { Manner } from './systems-world.ts'
import type { TestSystem } from '../../../testing/databases.ts'

type Type = keyof Manner['types']
export interface ChangesGround extends Pick<Manner, 'q' | 't' | 'types' | 'retype' | 'rename'> {
  engine: SourceNow['engine']
  run(text: string): Promise<unknown>
  /** Lets the account of the connection read a table. */
  grant(table: string): Promise<unknown>
  /** Takes the right to read a table away. Without it, the table is made anew, and nobody has a right on it. */
  revoke?(table: string): Promise<unknown>
  renameColumn(table: string, from: string, to: string): string
  /** `alter table … add …` of this system. */
  addColumn(table: string, column: string, type: string): string
  makeSchema(name: string): Promise<unknown>
  /** What the account of the connection sees now. */
  look(): Promise<SourceNow>
  /** What the reader of the system says of the same tables, which asks for much more. */
  describe(tables: readonly TableName[]): Promise<TableDescription[]>
  /** It writes some names in quotes with small letters too. */
  hasSmallLetters?: boolean
  close(): Promise<unknown>
}

const COLUMNS: ReadonlyArray<[string, Type]> = [['id', 'text'], ['name', 'text'], ['country', 'short'], ['total', 'net'], ['points', 'int'], ['paid_at', 'local'], ['seen_at', 'moment'], ['due', 'day'], ['note', 'long']]
/** `note` is the one that no entry names. */
const needOf = (table: string): DatabaseNeed => ({
  kind: 'database', ref: 'shop', query: null,
  tables: [{ table, key: ['id'], columns: [{ name: 'id', shape: { type: 'string' } }, { name: 'name', shape: { type: 'string' } }, { name: 'country' }, { name: 'total', shape: { type: 'string', format: 'decimal' } }, { name: 'points', shape: { type: 'integer' } }, { name: 'paid_at' }, { name: 'seen_at' }, { name: 'due' }] }],
})

interface Told { code: SourceChange['code']; column: string | null; fits: string[]; isLikely: boolean }
type Change = (ground: ChangesGround, table: string) => Promise<unknown>
const gone = (column: string, ...fits: string[]): Told => ({ code: 'gone', column, fits, isLikely: false })
const called = (column: string, name: string): Told => ({ ...gone(column, name), isLikely: true })

/** Each table has three columns that no other one has, or all of them would fit each of them. */
const make = async ({ q, t, types, run, grant }: ChangesGround, table: string): Promise<void> => {
  await run(`create table ${t(table)} (${[...COLUMNS, ...['a', 'b', 'c'].map((end) => [`${table.split('.')[1]}_${end}`, 'int'] as const)].map(([name, type]) => `${q(name)} ${types[type]}`).join(', ')})`)
  await grant(table)
}
const drop = ({ t, run }: ChangesGround, table: string) => run(`drop table ${t(table)}`)
const renamed = (from: string, to: string): Change => (on, table) => on.run(on.renameColumn(table, from, to))
const without = (column: string): Change => (on, table) => on.run(`alter table ${on.t(table)} drop column ${on.q(column)}`)
const added = (column: string, type: Type): Change => (on, table) => on.run(on.addColumn(table, column, on.types[type]))
const retyped = (column: string, type: Type): Change => async (on, table) => { for (const one of on.retype(table, column, on.types[type]).split('; ')) await on.run(one) }
const then = (...all: Change[]): Change => async (on, table) => { for (const one of all) await one(on, table) }

const forbidden: Change = async (on, table) => {
  if (on.revoke) return on.revoke(table)
  await drop(on, table)
  await make({ ...on, grant: async () => {} }, table)
}

/** Ten kinds, three of each. */
const CHANGES: Array<[string, Change, (table: string, ground: ChangesGround) => Told]> = [
  ['a column has another name', renamed('country', 'land'), () => called('country', 'land')],
  ['the amount has another name', renamed('total', 'amount_net'), () => called('total', 'amount_net')],
  ['a column has a name with letters of another language', renamed('name', 'Größe'), () => called('name', 'Größe')],

  ['a column is gone', without('country'), () => gone('country')],
  ['the amount is gone', without('total'), () => gone('total')],
  ['the key is gone', without('id'), () => gone('id')],

  ['the amount is a text', retyped('total', 'text'), () => ({ code: 'other_sort', column: 'total', fits: [], isLikely: false })],
  ['a count is a text', retyped('points', 'text'), () => ({ code: 'other_sort', column: 'points', fits: [], isLikely: false })],
  ['a text is a count', retyped('name', 'int'), () => ({ code: 'other_sort', column: 'name', fits: [], isLikely: false })],

  ['a time has a time zone now', retyped('paid_at', 'moment'), () => ({ code: 'type', column: 'paid_at', fits: [], isLikely: false })],
  ['a time has no time zone any more', retyped('seen_at', 'local'), () => ({ code: 'type', column: 'seen_at', fits: [], isLikely: false })],
  // a day of Oracle has a time
  ['a day is a moment in a time zone', retyped('due', 'moment'), (_, { engine }) => ({ code: engine === 'oracle' ? 'type' : 'other_sort', column: 'due', fits: [], isLikely: false })],

  ...['renamed_a', 'renamed_b', 'Kunden ä'].map((name): (typeof CHANGES)[number] => [`a table is called ${name}`, (on, table) => on.run(on.rename(table, name)).then(() => on.grant(`shop.${name}`)), () => ({ code: 'gone', column: null, fits: [`shop.${name}`], isLikely: true })]),

  ...[1, 2, 3].map((n): (typeof CHANGES)[number] => [`a table is gone (${n})`, drop, () => ({ code: 'gone', column: null, fits: [], isLikely: false })]),

  ...[1, 2, 3].map((n): (typeof CHANGES)[number] => [`a table lies in another schema (${n})`, async (on, table) => { await drop(on, table); await make(on, table.replace('shop.', 'moved.')) }, (table) => ({ code: 'gone', column: null, fits: [table.replace('shop.', 'moved.')], isLikely: true })]),

  ...[1, 2, 3].map((n): (typeof CHANGES)[number] => [`the account may not read a table any more (${n})`, forbidden, () => ({ code: 'gone', column: null, fits: [], isLikely: false })]),

  ['two columns fit one that is gone', then(without('country'), added('land', 'short'), added('region', 'short')), () => gone('country', 'land', 'region')],
  ['two columns fit the amount that is gone', then(without('total'), added('net', 'net'), added('gross', 'net')), () => gone('total', 'net', 'gross')],
  ['two columns are gone, and one fits both', then(without('points'), added('score', 'int')), () => gone('points', 'score')],

  ['a column was made anew with another name', then(added('land', 'short'), without('country')), () => gone('country', 'land')],
  ['the amount was made anew with another name', then(added('amount_net', 'net'), without('total')), () => gone('total', 'amount_net')],
  ['the name was made anew, as another sort of value', then(added('name_no', 'int'), without('name')), () => gone('name')],
]
/** Nobody gets a wrong answer by these, so nothing may be stopped and nobody asked. */
const HARMLESS: Array<[string, Change]> = [
  ['nothing', async () => {}],
  ['a new column', added('extra', 'text')],
  ['three new columns', then(added('extra', 'text'), added('more', 'net'), added('most', 'day'))],
  ['a column that no entry names is gone', without('note')],
  ['a column that no entry names has another name', renamed('note', 'remark')],
  ['more room for a text', async (on, table) => { for (const one of on.retype(table, 'name', on.types.text.replace('100', '300')).split('; ')) await on.run(one) }],
  ['more digits of an amount', retyped('total', 'amount')],
  ['a count can be larger', retyped('points', 'big')],
  ['another order of the columns', then(without('country'), added('country', 'short'))],
  ['the same table, made anew', async (on, table) => { await drop(on, table); await make(on, table) }],
  ['a view over the table', (on, table) => on.run(`create view ${on.t(`${table}_view`)} as select ${on.q('id')} from ${on.t(table)}`)],
  ['a name was given and taken back', then(renamed('country', 'land'), renamed('land', 'country'))],
]

export function sourceChangesTests(system: string, open: () => Promise<ChangesGround>): void {
  describe(`somebody changes ${system}`, () => {
    let ground: ChangesGround
    let [before, now] = [] as unknown as [SourceNow, SourceNow]
    const changed = CHANGES.map((_, at) => `shop.changed_${at}`)
    const same = HARMLESS.map((_, at) => `shop.same_${at}`)
    beforeAll(async () => {
      ground = await open()
      await ground.makeSchema('moved')
      for (const table of [...changed, ...same]) await make(ground, table)
      before = await ground.look()
      for (const [at, [, change]] of CHANGES.entries()) await change(ground, changed[at]!)
      for (const [at, [, change]] of HARMLESS.entries()) await change(ground, same[at]!)
      await make(ground, 'shop.returns')
      now = await ground.look()
    }, 240_000)
    afterAll(() => ground?.close(), 60_000)

    test('thirty changes of ten kinds are found, each with what could be it now', () => {
      expect(CHANGES).toHaveLength(30)
      const written = (name: string) => (ground.hasSmallLetters ? name.toLowerCase() : name)
      const found = CHANGES.map(([what], at) => [what, sourceChanges(needOf(changed[at]!), before, now, 'object/x').map(({ effect, code, column, fits, isLikely }) => ({ effect, code, column, fits: fits.map((one) => written(one.column ?? `${one.table.schema}.${one.table.name}`)).sort(), isLikely }))])
      expect(found).toEqual(CHANGES.map(([what, , tell], at) => { const told = tell(changed[at]!, ground); return [what, [{ effect: 'broken', ...told, fits: told.fits.map(written).sort() }]] }))
    })
    test('without an earlier look they are found too, except for a time that says something else', () => {
      const found = CHANGES.filter((_, at) => sourceChanges(needOf(changed[at]!), null, now, 'object/x').length > 0).map(([what]) => what)
      expect(CHANGES.map(([what]) => what).filter((what) => !found.includes(what))).toEqual(['the amount is a text', 'a count is a text', 'a text is a count', 'a time has a time zone now', 'a time has no time zone any more', 'a day is a moment in a time zone'])
    })
    test('what changes no answer stops nothing', () => {
      expect(HARMLESS.map(([what], at) => [what, sourceChanges(needOf(same[at]!), before, now, 'object/x')])).toEqual(HARMLESS.map(([what]) => [what, []]))
    })
    test('the written type of a column says the same as the reader of the system', async () => {
      const tables = now.tables.filter(({ schema }) => schema === 'shop').slice(0, 20)
      const kinds = new Map<string, unknown>((await ground.describe(tables)).flatMap(({ name, columns }) => columns.map((one) => [`${name}.${one.name}`, [one.kind, one.items]] as const)))
      const said = tables.flatMap(({ name, columns }) => columns.map((one): [string, unknown] => { const { kind, items } = writtenType(one.type, now.engine); return [`${name}.${one.name}`, [kind, items]] }))
      expect(said.length).toBeGreaterThan(50)
      expect(said).toEqual(said.map(([name]) => [name, kinds.get(name)]))
    }, 60_000)
    test('a new table is named, and it hits nothing', () => {
      expect(newTables(before, now)).toContainEqual({ schema: 'shop', name: 'returns' })
      expect(newTables(before, before)).toEqual([])
    })
  })
}

/** A real MySQL, MariaDB or Oracle, whose tables only the Runtime reads. */
export const changesOn = (system: TestSystem) => async (): Promise<ChangesGround> => {
  const started = await startSystem(system)()
  const shop = await started.openShop()
  const opened = openDatabase({ url: addressOf(shop), name: 'shop' })!
  const describeAll = async (tables: readonly TableName[]) => (await opened.reader.describe(tables)).tables
  return {
    ...shop, engine: system, run: (text) => shop.run(text), grant: (table) => shop.grant(table), makeSchema: (name) => shop.makeSchema(name), describe: describeAll,
    revoke: (table) => shop.run(`revoke select on ${shop.t(table)} from ${system === 'oracle' ? shop.reader : `'${shop.reader}'@'%'`}`),
    renameColumn: (table, from, to) => `alter table ${shop.t(table)} rename column ${shop.q(from)} to ${shop.q(to)}`,
    addColumn: (table, column, type) => `alter table ${shop.t(table)} add ${shop.q(column)} ${type}`,
    async look() {
      const listed = (await opened.reader.list()).filter(({ readable }) => readable)
      return { engine: system, tables: (await describeAll(listed)).map(({ schema, name, kind, columns }) => ({ schema, name, kind, columns: columns.map(({ name: called, type }) => ({ name: called, type })) })) }
    },
    async close() { await opened.close(); await shop.close(); await started.stop() },
  }
}
