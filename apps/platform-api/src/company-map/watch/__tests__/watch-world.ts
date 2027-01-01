/** The company map with sources whose tables a test changes as a check would find them (CMP-8). No database is called. */
import { DATA_FLAG } from '../../../data-connections/env.ts'
import { type WatchEnv, watchEnv } from '../env.ts'
import { lookAtWhatIsDue } from '../jobs.ts'
import { companyWorld, from } from '../../__tests__/company-world.ts'

export type Columns = Record<string, string>
export interface MadeUpTable { name: string; columns: Columns; schema?: string; kind?: 'table' | 'view'; others?: string[] }
export const INVOICES: Columns = { id: 'bigint', customer: 'varchar(20)', amount: 'numeric(12,2)', booked: 'date', paid: 'timestamp without time zone' }
export const CUSTOMERS: Columns = { number: 'varchar(20)', name: 'varchar(200)', country: 'varchar(3)' }
export const renamed = (columns: Columns, names: Record<string, string>): Columns => Object.fromEntries(Object.entries(columns).map(([name, type]) => [names[name] ?? name, type]))
export const without = (columns: Columns, ...names: string[]): Columns => Object.fromEntries(Object.entries(columns).filter(([name]) => !names.includes(name)))

const text = (title: string, more: object = {}) => ({ type: 'string', title, ...more })
export const INVOICE = (source: string, table = 'invoices') => ({
  title: 'Invoice', table: `public.${table}`, key: ['number'], source: from(source, `public.${table}`),
  fields: { number: { type: 'integer', title: 'Number', column: 'id' }, customer: text('Customer'), amount: text('Amount', { format: 'decimal', currency: 'EUR', agents_may: ['show', 'add_up'] }), day: text('Day', { format: 'date', column: 'booked', agents_may: ['show', 'group'] }), paid: text('Paid at', { format: 'date-time' }) },
})
export const CUSTOMER = (source: string, table = 'customers') => ({
  title: 'Customer', table: `public.${table}`, key: ['number'], source: from(source, `public.${table}`), fields: { number: text('Number'), name: text('Name'), country: text('Country', { agents_may: ['show', 'group'] }) },
})

export async function watchWorld(tag: string) {
  const m = await companyWorld(tag)
  const sql = m.w.t.admin
  const flag = async (key: string, isOn: boolean) => {
    await sql`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: isOn, percent: 100 }}, now(), 'test') on conflict (key) do update set rules = excluded.rules`
    await m.w.deps.flags.refresh()
  }
  await flag(DATA_FLAG, true)
  const A = m.c.orgA.id
  const env = watchEnv(m.w.deps)
  const connectionOf = async (key: string): Promise<string> => ((await sql`select id from data_connections where org_id = ${A} and replace(lower(name), ' ', '-') = ${key}`)[0] as { id: string }).id
  /** What the check of a connection has just read there. */
  async function tells(key: string, tables: readonly MadeUpTable[], { isCut = false }: { isCut?: boolean } = {}): Promise<void> {
    const id = await connectionOf(key)
    const at = new Date(m.w.clock.now)
    const rows = tables.map(({ name, columns, schema = 'public', kind = 'table', others = [] }) => ({ schema, name, kind, others, columns: Object.entries(columns).map(([column, type]) => ({ name: column, type, about: null, madeOf: null })) }))
    await sql.begin(async (tx) => {
      await tx`delete from data_tables where org_id = ${A} and connection_id = ${id}`
      await tx`
        insert into data_tables (org_id, connection_id, schema_name, name, kind, columns, others, state)
        select ${A}, ${id}, r.schema, r.name, r.kind, r.columns, r.others, 'seen' from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as r(schema text, name text, kind text, columns jsonb, others jsonb)`
      await tx`update data_connections set catalogue_at = ${at}, catalogue_is_cut = ${isCut}, proven_at = coalesce(proven_at, ${at}), check_id = null, check_until = null where id = ${id}`
    })
  }
  const pass = (ms: number): void => { m.w.clock.now += ms }
  /** The job of a minute, a moment after the source was read. */
  const look = (by: WatchEnv = env) => { pass(1_000); return lookAtWhatIsDue(by) }
  /** Whether the entries give an answer: `right`, or the reason why not. */
  async function states(...keys: string[]): Promise<Record<string, string>> {
    const all = new Map<string, string>()
    for (const key of keys) { const one = await m.entry(key); all.set(key, one.state === 'outdated' ? one.outdated!.reason : one.state) }
    return Object.fromEntries(all)
  }
  const version = async (): Promise<number> => Number((await sql`select version from company_maps where org_id = ${A}`)[0]?.version ?? 0)
  const watched = async () => (await sql`select kind || '/' || entry_id as key, source, state, until, told, cardinality(tables) as tables, answers from company_map_watched where org_id = ${A} order by 1, 2`) as unknown as Array<{ key: string; source: string; state: string | null; until: Date | null; told: string | null; tables: number; answers: unknown }>
  const checks = async () => ((await sql`select count(*)::int as n from jobs where kind = 'data.check' and org_id = ${A} and status = 'queued'`)[0] as { n: number }).n
  /** The sources of a test before are gone, and nobody's sign-in is over, although days go by in each test. */
  const clear = async () => {
    for (const table of ['company_sources_apart', 'company_source_ways', 'company_source_keys', 'company_sources', 'data_connections']) await sql`delete from ${sql(table)} where org_id = ${A}`
    await sql`delete from jobs where kind = 'data.check'`
    const until = new Date(m.w.clock.now + 40 * 86_400_000)
    await sql`update user_sessions set idle_expires_at = ${until}, absolute_expires_at = ${until}`
  }
  return { ...m, m, sql, clear, A, env, connectionOf, tells, pass, look, states, version, watched, checks, flag }
}
export type WatchWorld = Awaited<ReturnType<typeof watchWorld>>
