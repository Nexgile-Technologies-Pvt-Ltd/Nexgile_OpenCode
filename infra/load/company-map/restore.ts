/**
 * The backup of a platform on which the company map was used, and what somebody gets who goes on with it (PRV-4, #2479): it is dumped while the programs run, restored into a new database, checked
 * as `infra/dr/verify-db.ts` checks a real one, and a program that answers on it gives the known answers.
 */
import { SQL } from 'bun'
import { ASKERS } from '../../dev/company/questions.ts'
import { formatCheck, verifyDatabase } from '../../dr/verify-db.ts'
import { Asks } from './ask.ts'
import type { Load } from './load.ts'
import type { MapWorld } from './world.ts'

export interface Restored {
  /** Tables of the map and of the questions to sources that hold something, and their rows. */
  tables: number
  rows: number
  seconds: number
  /** What is not as before. */
  wrong: string[]
}
/** Tables of this product part. Each of them has to be in the backup, with every row. */
const OURS = ['company\\_%', 'data\\_%']
/** A test database has no subscription, no runner image and the like. */
const NOT_HERE: ReadonlySet<string> = new Set(['rows'])

interface Print { name: string; rows: number; print: string | null }
const printOf = 'md5(t::text)'
async function prints(sql: SQL): Promise<Print[]> {
  const names = await sql<Array<{ name: string }>>`
    select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
      and (c.relname like ${OURS[0]!} or c.relname like ${OURS[1]!}) order by 1`
  const found: Print[] = []
  for (const { name } of names) {
    const [one] = await sql.unsafe<Array<{ rows: number; print: string | null }>>(`select count(*)::int as rows, md5(string_agg(${printOf}, '' order by ${printOf})) as print from "${name}" t`)
    found.push({ name, ...one! })
  }
  return found
}

/** The columns in which a row is another one after the way through the backup. */
async function otherColumns(name: string, before: SQL, after: SQL): Promise<string> {
  const printsOf = async (sql: SQL) => (await sql.unsafe<Array<{ print: string }>>(`select ${printOf} as print from "${name}" t`)).map(({ print }) => print)
  const known = new Set(await printsOf(after))
  const lost = (await printsOf(before)).filter((print) => !known.has(print))
  const [was] = await before.unsafe<Array<{ row: Record<string, unknown> }>>(`select to_jsonb(t) as row from "${name}" t where ${printOf} = '${lost[0]}'`)
  if (!was) return `${lost.length} rows are not there`
  const keys = Object.entries(was.row).filter(([key]) => /(^|_)id$/.test(key)).map(([key, value]) => `to_jsonb(t) ->> '${key}' is not distinct from ${value === null ? 'null' : `'${String(value)}'`}`)
  const [is] = await after.unsafe<Array<{ row: Record<string, unknown> }>>(`select to_jsonb(t) as row from "${name}" t where ${keys.join(' and ') || 'false'} limit 1`)
  const other = Object.keys(was.row).filter((key) => JSON.stringify(was.row[key]) !== JSON.stringify(is?.row[key]))
  return `${lost.length} rows are other ones, such as one in ${is ? other.join(', ') || 'how it is written' : 'all of its columns'}`
}

/** People may go on: both sides are what the platform held at one moment. */
export async function restoreAndAsk(world: MapWorld, load: Load): Promise<Restored> {
  const began = performance.now()
  const source = new URL(world.made.inside.x.w.t.url)
  // the login of the tests may not see every row
  const at = (name: string) => { const url = new URL(world.database.url); url.pathname = `/${name}`; return url.href }
  const [from, to] = [source.pathname.slice(1), `restored_${Date.now()}`]
  const wrong: string[] = []
  const [before, after] = [new SQL(at(from), { max: 1 }), new SQL(at(to), { max: 1 })]
  let all: Print[] = []
  try {
    await before.unsafe('begin isolation level repeatable read read only')
    const [{ snapshot }] = await before.unsafe<[{ snapshot: string }]>('select pg_export_snapshot() as snapshot')
    await world.database.restored(from, to, snapshot)
    const { checks } = await verifyDatabase({ endpoint: at(to), source: at(from), smoke: false })
    wrong.push(...checks.filter(({ ok, name }) => !ok && !NOT_HERE.has(name)).map(formatCheck))
    const there = new Map((await prints(after)).map((one) => [one.name, one]))
    all = await prints(before)
    for (const one of all) {
      const now = there.get(one.name)
      if (now?.print !== one.print) wrong.push(`the table ${one.name} has ${now?.rows ?? 'no'} rows and had ${one.rows}${now ? `: ${await otherColumns(one.name, before, after)}` : ''}`)
    }
    await before.unsafe('commit')
  } finally {
    await Promise.all([before.close(), after.close()])
  }
  source.pathname = `/${to}`
  const program = await world.over(source.href)
  try {
    const asks = new Asks({ ...world, api: [program] }, new AbortController().signal)
    for (const sees of ASKERS) {
      const who = world.people.find((one) => one.mail === sees)!
      const { question, should } = load.knownFor(sees)
      const came = await asks.page(who.person, question)
      if (came.is !== should) wrong.push(`${sees} asks the restored one: ${came.end} ${came.said ?? came.is ?? ''}`.slice(0, 400))
    }
  } finally {
    await program.stop()
  }
  const filled = all.filter(({ rows }) => rows > 0)
  return { tables: filled.length, rows: filled.reduce((sum, { rows }) => sum + rows, 0), seconds: Math.round((performance.now() - began) / 1_000), wrong }
}
