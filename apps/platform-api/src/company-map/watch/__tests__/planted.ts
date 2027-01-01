/**
 * CMP-8 (#2440): 30 changes of 10 kinds, and 10 that hurt nobody, are made at once in a real database, and the product reads it as it does every day. Each of the 30 has to be found with what it hits,
 * and nothing else may stop. The same for every kind of database that the map can rest on: planted.integration.ts and sqlserver.container.ts.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { SECOND_LOOK_MS } from '@nexgile/agent-ontology/watch'
import { CompanyMapDecided, CompanyMapEntry, type CompanyMapSourceChanges, type DataConnection, type DataConnectionBody, type DataSystem } from '@nexgile/platform-client'
import { type DataWorld, dataWorld, HERE } from '../../../data-connections/__tests__/data-world.ts'
import { type AnyShop, bodyOf } from '../../../data-connections/__tests__/systems-tests.ts'
import { MAP_FLAG } from '../../../data-connections/env.ts'
import { sourcesEnv } from '../../sources/env.ts'
import { takeInWhatIsNew } from '../../sources/jobs.ts'
import { watchEnv } from '../env.ts'
import { lookAfterRead } from '../jobs.ts'

type Sort = 'text' | 'amount' | 'int' | 'day' | 'local' | 'moment'
export type PlantedShop = Pick<AnyShop, 'run' | 't' | 'q' | 'grant' | 'makeSchema' | 'close'> & { types: Record<Sort, string>; body(name: string): DataConnectionBody }
/** For a shop of the library's tests, which has one connection. */
export const plantedShop = (shop: AnyShop, title: string): PlantedShop => ({ ...shop, types: shop.types as PlantedShop['types'], body: (name) => bodyOf(shop.connections.warehouse!, `${title} ${name}`) })

const COLUMNS: Record<string, Sort> = { no: 'int', label: 'text', code: 'text', note: 'text', amount: 'amount', pieces: 'int', day: 'day', due: 'day', written: 'local', sent: 'local', seen: 'moment', unused: 'text' }
const FORM: Record<Sort, object> = {
  text: { type: 'string' }, int: { type: 'integer' }, amount: { type: 'string', format: 'decimal', agents_may: ['show', 'add_up'] }, day: { type: 'string', format: 'date' }, local: { type: 'string', format: 'date-time' },
  moment: { type: 'string', format: 'date-time' },
}

type Planted =
  | { do: 'rename' | 'drop' | 'move' | 'longer'; column: string; to?: string }
  | { do: 'retype'; column: string; to: Sort }
  | { do: 'add'; column: string }
  | { do: 'rename table' | 'drop table' | 'no right' | 'new table' | 'rows' }
interface Kind { title: string; each: [Planted, Planted, Planted]; code: 'gone' | 'other_sort' | 'type' | 'new' }
const retype = (column: string, to: Sort): Planted => ({ do: 'retype', column, to })
const drop = (column: string): Planted => ({ do: 'drop', column })
const rename = (column: string, to: string): Planted => ({ do: 'rename', column, to })
const three = (one: Planted): Kind['each'] => [one, one, one]
const KINDS: Kind[] = [
  { title: 'a column has another name', code: 'gone', each: [rename('label', 'full_label'), rename('amount', 'gross'), rename('day', 'booked')] },
  { title: 'a column is gone', code: 'gone', each: [drop('code'), drop('amount'), drop('seen')] },
  { title: 'a number became a text', code: 'other_sort', each: [retype('amount', 'text'), retype('pieces', 'text'), retype('no', 'text')] },
  { title: 'a text became a number', code: 'other_sort', each: [retype('code', 'int'), retype('label', 'amount'), retype('note', 'int')] },
  { title: 'a day became a moment', code: 'other_sort', each: [retype('day', 'moment'), retype('due', 'moment'), retype('due', 'local')] },
  { title: 'a moment got a time zone, or lost it', code: 'type', each: [retype('written', 'moment'), retype('sent', 'moment'), retype('seen', 'local')] },
  { title: 'a table has another name', code: 'gone', each: three({ do: 'rename table' }) },
  { title: 'a table is gone', code: 'gone', each: three({ do: 'drop table' }) },
  { title: 'the account may not read a table any more', code: 'gone', each: three({ do: 'no right' }) },
  { title: 'a table is new', code: 'new', each: three({ do: 'new table' }) },
]
const HARMLESS: Planted[] = [
  { do: 'add', column: 'more' }, { do: 'add', column: 'label_2' }, { do: 'move', column: 'note' }, { do: 'move', column: 'amount' }, { do: 'longer', column: 'label' }, { do: 'longer', column: 'code' }, drop('unused'),
  rename('unused', 'labels'), retype('unused', 'int'), { do: 'rows' },
]

export function plantedTests(title: DataSystem, open: () => Promise<PlantedShop>): void {
  describe(`planted changes in ${title}`, () => {
    /** As the catalogue has a name that somebody wrote without quotes. */
    const up = (name: string) => (title === 'snowflake' ? name.toUpperCase() : name)
    let x: DataWorld
    let shop: PlantedShop
    let sales: DataConnection
    let app: ReturnType<DataWorld['w']['app']>
    const t = (table: string) => shop.t(up(`sales.${table}`))
    const column = (name: string, type: string) => `${shop.q(up(name))} ${type}`
    const make = async (table: string, isGranted = true) => {
      await shop.run(`create table ${t(table)} (${Object.entries(COLUMNS).map(([name, sort]) => column(name, shop.types[sort])).join(', ')})`)
      if (isGranted) await shop.grant(up(`sales.${table}`))
    }
    const without = (table: string, name: string) => shop.run(`alter table ${t(table)} drop column ${shop.q(up(name))}`)
    const withOne = (table: string, name: string, type: string) => shop.run(`alter table ${t(table)} add ${title === 'sqlserver' ? '' : 'column '}${column(name, type)}`)
    const again = async (table: string, name: string, type: string) => { await without(table, name); await withOne(table, name, type) }
    const isLikeSqlServer = title === 'sqlserver'
    async function plant(table: string, one: Planted): Promise<unknown> {
      switch (one.do) {
        case 'rename': return isLikeSqlServer ? shop.run(`exec sp_rename 'sales.${table}.${one.column}', '${one.to}', 'COLUMN'`) : shop.run(`alter table ${t(table)} rename column ${shop.q(up(one.column))} to ${shop.q(up(one.to!))}`)
        case 'drop': return without(table, one.column)
        case 'move': return again(table, one.column, shop.types[COLUMNS[one.column]!])
        case 'longer': return again(table, one.column, shop.types.text.replace('100', '200'))
        case 'retype': return again(table, one.column, shop.types[one.to])
        case 'add': return withOne(table, one.column, shop.types.text)
        case 'rename table': return isLikeSqlServer ? shop.run(`exec sp_rename 'sales.${table}', '${table}_new'`) : shop.run(`alter table ${t(table)} rename to ${title === 'snowflake' || title === 'databricks' ? t(`${table}_new`) : shop.q(up(`${table}_new`))}`)
        case 'drop table': return shop.run(`drop table ${t(table)}`)
        case 'no right': await shop.run(`drop table ${t(table)}`); return make(table, false)
        case 'new table': return make(`${table}_more`)
        case 'rows': return shop.run(`insert into ${t(table)} (${shop.q(up('no'))}) values (1), (2)`)
      }
    }

    const ok = async (method: string, path: string, body?: unknown, who = x.P.admin) => {
      const res = await app.call(who, method, `/api/v1/orgs/${x.A}/company-map${path}`, body)
      if (res.status > 299) throw new Error(`${method} ${path}: ${res.status} ${res.text.slice(0, 500)}`)
      return res.body as unknown
    }
    const approved = async (kind: string, content: { id: string } & Record<string, unknown>) => {
      const { entry } = CompanyMapDecided.parse(await ok('POST', '/entries', { kind, content }, x.P.editor))
      await ok('POST', `/entries/${kind}/${content.id}`, { decision: 'approve', seen: entry.digest, revision: entry.revision })
    }
    const entry = async (key: string) => CompanyMapEntry.parse(await ok('GET', `/entries/${key}`))
    const changes = async (): Promise<CompanyMapSourceChanges> => (await ok('GET', `/source-changes?source=${sales.name.replaceAll(' ', '-')}`) as { items: CompanyMapSourceChanges[] }).items[0]!
    const readAgain = async (after = 120_000) => {
      x.w.clock.now += after
      await x.call(x.P.admin, 'POST', `${x.at(sales.id)}/check`, undefined, 202)
      await x.work()
    }
    const all = KINDS.flatMap((kind, k) => kind.each.map((one, n) => ({ kind, one, table: `t${k}_${n}`, id: `t${k}-${n}` })))
    const quiet = HARMLESS.map((one, n) => ({ one, table: `q_${n}`, id: `q-${n}` }))

    beforeAll(async () => {
      ;[x, shop] = await Promise.all([dataWorld(), open()])
      // the second look comes half an hour later, and two of the warehouses refuse a sign-in that is signed with a clock that goes before theirs
      x.w.clock.now -= 2 * SECOND_LOOK_MS
      await x.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${MAP_FLAG}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
      await x.w.deps.flags.refresh()
      app = x.w.app({ deps: { flags: x.w.deps.flags }, config: { rateLimitFactor: 1_000, dataHosts: { allowPrivateAddresses: HERE } } })
      x.hooks.afterCheck = (orgId, connectionId) => lookAfterRead(watchEnv(app.deps), orgId, connectionId)
      await shop.makeSchema(up('sales'))
      for (const { table } of [...all, ...quiet]) await make(table)
      sales = await x.connected(shop.body('planted'), { seen: { schemas: [up('sales')], tables: [] } })
      await takeInWhatIsNew(sourcesEnv(app.deps))
      const name = sales.name.replaceAll(' ', '-')
      for (const { table, id } of [...all, ...quiet]) {
        // people write a name in small letters, also where the catalogue has it in capitals
        const source = { kind: 'database', ref: name, place: `sales.${table}` }
        const fields = Object.fromEntries(Object.entries(COLUMNS).filter(([field]) => field !== 'unused').map(([field, sort]) => [field, { title: field, column: field, ...FORM[sort] }]))
        await approved('object', { id, title: id, table: `sales.${table}`, key: ['no'], source, fields, questions: { connection: name, rows: [{ who: 'role:sales', all: true }] } })
        await approved('number', { id: `n-${id}`, title: `Sum ${id}`, description: 'All amounts.', object: id, formula: 'sum(amount)', source })
      }
      await readAgain()
    }, 240_000)
    afterAll(async () => { await x?.close(); await shop?.close() }, 60_000)

    test('each of the 30 is found with what it hits, and nothing stops without a reason', async () => {
      const keys = [...all, ...quiet].flatMap(({ id }) => [`object/${id}`, `number/n-${id}`])
      // a number is right by itself and still gives no answer when the object that it is counted over gives none
      const answers = async () => new Map(await Promise.all(keys.map(async (key) => { const { state, names } = await entry(key); return [key, state === 'approved' && names.every(({ counts }) => counts)] as const })))
      expect([...(await answers()).values()]).toEqual(keys.map(() => true))
      expect((await changes()).total).toBe(0)

      for (const { table, one } of [...all, ...quiet]) await plant(table, one)
      await readAgain()
      // a whole table that is missing is believed when it is missing twice
      await readAgain(SECOND_LOOK_MS)

      const now = await changes()
      const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
      const found = all.map(({ kind, one, table, id }) => {
        if (kind.code === 'new') return now.newTables.tables.some(({ name }) => same(name, `${table}_more`))
        const change = now.changes.find((of) => same(of.table.name, table) && (of.column === null ? !('column' in one) : 'column' in one && same(of.column, one.column)))
        const hits = change?.hits.entries.map(({ kind: of, id: at }) => `${of}/${at}`) ?? []
        return change?.code === kind.code && hits.includes(`object/${id}`) && change.hits.total + change.hits.others === 2
      })
      const missed = all.filter((_, n) => !found[n])
      expect(missed.map(({ kind, one }) => [kind.title, one, now.changes.filter(({ table }) => missed.some((of) => same(table.name, of.table))).map(({ code, table, column: at, was, is, hits }) => ({ code, table: table.name, at, was, is, hits }))])).toEqual([])
      const says = await answers()
      const keysOf = (codes: Array<Kind['code']>) => all.filter(({ kind }) => codes.includes(kind.code)).flatMap(({ id }) => [`object/${id}`, `number/n-${id}`])
      // another time zone stops an entry too: each day begins at another hour
      const stops = keysOf(['gone', 'other_sort', 'type'])
      const stoppedForNothing = keys.filter((key) => !says.get(key) && !stops.includes(key))
      expect(stoppedForNothing).toEqual([])
      expect(stops.filter((key) => says.get(key))).toEqual([])
      // the tables with another name are new ones too, until somebody says what they are
      expect([now.total, now.newTables.total]).toEqual([27, 6])
      const names = all.flatMap(({ one, table }) => (one.do === 'rename' || one.do === 'rename table' ? [[table, 'to' in one ? one.to! : `${table}_new`] as const] : []))
      const offered = names.filter(([table, to]) => now.changes.find((of) => same(of.table.name, table))!.fits.some((fit) => same(fit.column ?? fit.table.name, to)))
      expect(offered).toEqual(names)
      console.info(`[cmp-8] ${title}: ${found.filter(Boolean).length} of ${all.length} planted changes of ${KINDS.length} kinds found, ${stoppedForNothing.length} of ${keys.length - stops.length} entries stopped without a reason`)
    }, 120_000)
  })
}
