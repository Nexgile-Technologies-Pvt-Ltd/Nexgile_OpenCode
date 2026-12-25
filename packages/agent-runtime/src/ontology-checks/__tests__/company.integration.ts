/** The company of ONT-8 in a real PostgreSQL: every key and every link of its right map is measured, so that nobody is counted against a mistake. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { rightMap, type End } from '@nexgile/agent-ontology/bench'
import { draftFromDatabase } from '@nexgile/agent-ontology/from-sql'
import { createTestDatabase, type TestDatabase } from '@nexgile/db/src/testing.ts'
import { STOCKLY_LINKS, STOCKLY_OBJECTS, stocklyUrl } from '../../../../../infra/dev/fake-business/stockly.ts'
import { openPostgres } from '../../sql-reader/index.ts'
import { installCompany } from './company.ts'

let database: TestDatabase
let sql: SQL
beforeAll(async () => {
  database = await createTestDatabase({ migrate: false, report: false })
  await installCompany(database.url)
  sql = new SQL(database.url, { max: 1 })
}, 60_000)
afterAll(async () => { await sql?.close(); await database?.drop() })

const right = rightMap({ objects: STOCKLY_OBJECTS, links: STOCKLY_LINKS })
const inDatabase = (at: string) => !at.startsWith('finance:')
const quoted = (name: string) => (name.startsWith('"') ? name : `"${name}"`)
const say = ({ at, columns }: End) => `${at} (${columns.join(', ')})`

test('it has 40 tables, and the right map names each of them', async () => {
  const tables = (await sql.unsafe(`select format('%I.%I', nspname, relname) as at from pg_class c join pg_namespace n on n.oid = relnamespace where relkind = 'r' and nspname in ('public', 'archive', 'service')`)) as { at: string }[]
  expect(tables).toHaveLength(40)
  expect(right.objects.map(({ at }) => at).filter(inDatabase).sort()).toEqual(tables.map(({ at }) => at).sort())
})

test('each right key is different in each row, and never empty', async () => {
  const wrong: string[] = []
  for (const { at, keys } of right.objects.filter((one) => inDatabase(one.at))) for (const key of keys) {
    const columns = key.map(quoted).join(', ')
    const [row] = (await sql.unsafe(`select count(*)::int as all, (select count(*)::int from (select distinct ${columns} from ${at}) d) as different, count(*) filter (where ${key.map((name) => `${quoted(name)} is null`).join(' or ')})::int as empty from ${at}`)) as { all: number; different: number; empty: number }[]
    if (row!.all !== row!.different || row!.empty > 0) wrong.push(`${at} (${key.join(', ')}): ${JSON.stringify(row)}`)
  }
  expect(wrong).toEqual([])
})

const count = async (from: End, to: End) => {
  const same = from.columns.map((name, index) => `t.${quoted(to.columns[index]!)}::text = f.${quoted(name)}::text`).join(' and ')
  const [row] = (await sql.unsafe(`select count(*) filter (where exists (select 1 from ${to.at} t where ${same}))::int as found, count(*)::int as of from ${from.at} f where ${from.columns.map((name) => `f.${quoted(name)} is not null`).join(' and ')}`)) as { found: number; of: number }[]
  return [row!.found, row!.of]
}
test('each right link finds as many partners as it says, and is declared where it says so', async () => {
  const links = right.links.filter(({ from, to }) => inDatabase(from.at) && inDatabase(to.at))
  const measured: unknown[] = []
  for (const { from, to, or } of links) { measured.push([say(from), say(to), await count(from, to)]); if (or) expect(await count(from, or)).toEqual(await count(from, to)) }
  expect(measured).toEqual(links.map(({ from, to, found }) => [say(from), say(to), found]))
  const declared = (await sql.unsafe(`select count(*)::int as n from pg_constraint where contype = 'f' and connamespace in ('public'::regnamespace, 'archive'::regnamespace, 'service'::regnamespace)`)) as { n: number }[]
  expect(links.filter(({ key }) => key)).toHaveLength(declared[0]!.n)
})

test('what is right and not needed is mostly right in the rows too', async () => {
  const shares: [string, number][] = []
  for (const { from, to } of right.also.links.filter((one) => inDatabase(one.from.at) && inDatabase(one.to.at))) { const [found, of] = await count(from, to); shares.push([`${say(from)} → ${say(to)}`, found! / of!]) }
  // a file belongs to a request or to an inspection, as another column says
  expect(shares.filter(([, share]) => share < 0.9)).toEqual([['service.attachments (ref) → service.requests (rma)', 2 / 3], ['service.attachments (ref) → service.inspections (id)', 1 / 3]])
})

test('the account of an agent may read all of it but the pay, and change nothing', async () => {
  const reader = new SQL(stocklyUrl(database.url, 'reader', true), { max: 1 })
  try {
    expect((await reader.unsafe('select count(*)::int as n from service.requests'))[0].n).toBe(120)
    expect(await reader.unsafe('delete from service.requests').catch((error: Error) => error.message)).toContain('permission denied')
  } finally { await reader.close() }
})

test('the drafts from the database hold every right link but two, and no wrong one', async () => {
  const opened = openPostgres({ url: stocklyUrl(database.url, 'reader', true), name: 'company' })
  try {
    const drafts = await draftFromDatabase({ reader: opened.reader, tables: await opened.reader.list() })
    const plain = ({ at, columns }: End) => `${at.replaceAll('"', '')} (${[...columns].sort().join(', ')})`
    const nameOf = ({ from, to }: { from: End; to: End }) => `${plain(from)} → ${plain(to)}`
    const found = drafts.links.map(({ from, to }) => nameOf({ from: { at: `${from.schema}.${from.name}`, columns: from.columns }, to: { at: `${to.schema}.${to.name}`, columns: to.columns } }))
    const wanted = right.links.filter(({ from, to }) => inDatabase(from.at) && inDatabase(to.at))
    // The account sees no row of the moves. And six whole numbers stand in many tables, so nothing says that these old codes are the reasons of today
    expect(wanted.filter((link) => ![link, ...(link.or ? [{ from: link.from, to: link.or }] : [])].some((one) => found.includes(nameOf(one)))).map(nameOf)).toEqual(['public.stock_moves (moved_by) → public.staff (email)', 'service.RETGRUND_ALT (NEU) → service.reasons (code)'])
    const good = new Set([...wanted, ...wanted.flatMap(({ from, or }) => (or ? [{ from, to: or }] : [])), ...right.also.links].map(nameOf))
    expect(found.filter((name) => !good.has(name))).toEqual([])
  } finally { await opened.close() }
}, 60_000)
