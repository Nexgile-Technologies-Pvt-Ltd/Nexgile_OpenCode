/** Two databases that answer, a thing with a part in each of them, and nights that go by (CMP-8). */
import type { CompanyMapDecided, CompanyMapEntry, CompanyMapSourceChanges, DataConnection } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { openShop } from '../../../data-connections/__tests__/data-world.ts'
import { askWorld } from '../../ask/__tests__/ask-world.ts'
import { sourcesEnv } from '../../sources/env.ts'
import { takeInWhatIsNew } from '../../sources/jobs.ts'
import { countEntry, type CountOutcome } from '../count.ts'
import { watchEnv } from '../env.ts'
import { COUNT_JOB, lookAfterRead, lookAtWhatIsDue, orderCounts } from '../jobs.ts'

export const DAY = 86_400_000
/** Numbers of customers that are found in no id, no time and no count. */
export const NUMBERS = Array.from({ length: 1_000 }, (_, at) => 77_310_000 + at * 37)
export const inCrm = (n: number): string => `C-${n}`
export const inErp = (n: number): string => String(n).padStart(10, '0')

export async function partnersWorld() {
  const [x, erpShop] = await Promise.all([askWorld(), openShop()])
  const sql = x.w.t.admin
  const env = watchEnv(x.app.deps)
  /** The crm is the shop that is there already. */
  const shops = { crm: x.shop, erp: erpShop }
  type In = keyof typeof shops
  let count = 0
  /** A table of customers alone, with these keys. */
  async function fill(at: In, table: string, keys: readonly string[]): Promise<void> {
    const { admin, reader } = shops[at]
    await admin.query(`create table if not exists sales.${table} (no text, name text, primary key (no))`)
    await admin.query(`truncate sales.${table}`)
    await admin.query(`insert into sales.${table} select k, 'Somebody ' || n from jsonb_array_elements_text($1::jsonb) with ordinality as t(k, n)`, [JSON.stringify(keys)])
    await admin.query(`grant select on sales.${table} to ${reader}; analyze sales.${table}`)
  }
  const url = (rest: string) => `/api/v1/orgs/${x.A}/company-map${rest}`
  async function call<T>(who: Person, method: string, path: string, body?: unknown, status = 200): Promise<T> {
    const res = await x.app.call(who, method, url(path), body)
    if (res.status !== status) throw new Error(`${method} ${path} answered ${res.status} ${res.text.slice(0, 800)}`)
    return res.body as T
  }
  async function approved(kind: string, content: { id: string } & Record<string, unknown>, { by = x.P.editor, as = x.P.admin }: { by?: Person; as?: Person } = {}): Promise<void> {
    const { entry: made } = await call<CompanyMapDecided>(by, 'POST', '/entries', { kind, content }, 201)
    await call(as, 'POST', `/entries/${kind}/${content.id}`, { decision: 'approve', seen: made.digest, revision: made.revision })
  }
  const pass = async (ms: number): Promise<void> => {
    x.w.clock.now += ms
    const until = new Date(x.w.clock.now + 40 * DAY)
    await sql`update user_sessions set idle_expires_at = ${until}, absolute_expires_at = ${until}`
  }
  const ordered = async (): Promise<Array<{ kind: 'thing' | 'link' | 'match'; id: string }>> =>
    ((await sql`update jobs set status = 'done', finished_at = now() where kind = ${COUNT_JOB} and status = 'queued' returning payload`) as Array<{ payload: { kind: 'thing'; id: string } }>).map(({ payload }) => payload)
  /** The clock of a minute, and the orders to count that it gives. Those of other tests are left alone. */
  async function minute(of: number): Promise<Record<string, CountOutcome>> {
    await lookAtWhatIsDue(env)
    await orderCounts(env)
    const all: Record<string, CountOutcome> = {}
    for (const key of (await ordered()).filter(({ id }) => id.endsWith(`-${of}`))) all[`${key.kind}/${key.id}`] = await countEntry(env, x.A, key, AbortSignal.timeout(30_000))
    return all
  }
  /** Both databases in the map, with a table of customers each and the thing over them. */
  async function customers({ crm = NUMBERS.map(inCrm), erp = NUMBERS.slice(11).map(inErp), owner }: { crm?: string[]; erp?: string[]; owner?: Person } = {}) {
    const n = ++count
    const [left, right] = [`accounts_${n}`, `kna1_${n}`]
    await Promise.all([fill('crm', left, crm), fill('erp', right, erp)])
    const body = { seen: { schemas: ['sales'], tables: [] } }
    // each connection gives more rows in one answer than there are customers, so that all of them are counted
    const connect = async (at: In, name: string) => { const one = await x.connected(shops[at].body({ name }), body); return x.change(one.id, { limits: { ...one.limits, rows: 5_000 } }) }
    const made: Record<In, DataConnection> = { crm: await connect('crm', `CRM ${n}`), erp: await connect('erp', `ERP ${n}`) }
    await takeInWhatIsNew(sourcesEnv(x.app.deps))
    const key = { crm: `crm-${n}`, erp: `erp-${n}` }
    const responsible = owner ? { owner: `person:${owner.userId}` } : {}
    const object = (at: In, table: string) => ({
      id: `${at}-customer-${n}`, title: `Customer in ${at}`, table: `sales.${table}`, key: ['no'], source: { kind: 'database', ref: key[at], place: `sales.${table}` },
      questions: { connection: key[at], rows: [{ who: 'role:sales', all: true }] }, fields: { no: { type: 'string', title: 'Number', agents_may: ['show', 'join'] }, name: { type: 'string', title: 'Name', agents_may: ['show', 'join'] } },
    })
    await approved('object', object('crm', left))
    await approved('object', object('erp', right))
    const thing = `customer-${n}`
    await approved('thing', {
      id: thing, title: 'Customer', ...responsible, source: { kind: 'person', ref: 'The head of sales' }, leading: 'crm',
      in: { crm: { source: key.crm, object: `crm-customer-${n}`, key: 'no', strip: 'C-', zeros: 'none' }, erp: { source: key.erp, object: `erp-customer-${n}`, key: 'no', zeros: 'none' } },
    })
    for (const { id } of Object.values(made)) await lookAfterRead(env, x.A, id)
    const entry = (which = `thing/${thing}`, who = x.P.admin) => call<CompanyMapEntry>(who, 'GET', `/entries/${which}`)
    const state = async (which?: string): Promise<string> => { const one = await entry(which); return one.state === 'outdated' ? one.outdated!.reason : one.state }
    const changes = async (who = x.P.admin, source: string = key.erp): Promise<CompanyMapSourceChanges | undefined> => (await call<{ items: CompanyMapSourceChanges[] }>(who, 'GET', `/source-changes?source=${source}`)).items[0]
    const row = async (kind = 'thing', id = thing) => (await sql`select * from company_map_key_counts where org_id = ${x.A} and kind = ${kind} and entry_id = ${id}`)[0] as { pairs: Array<{ share: number; keys: number }> | null; why: string | null; tries: number; next_at: Date; counted_at: Date | null } | undefined
    /** A day later. The databases are not read in it: nothing of their tables has changed. */
    const night = async () => { await pass(DAY); return minute(n) }
    return { n, minute: () => minute(n), night, key, made, thing, name: `thing/${thing}`, tables: { crm: left, erp: right }, entry, state, changes, row, fill: (at: In, keys: readonly string[]) => fill(at, at === 'crm' ? left : right, keys) }
  }
  const grantsOf = async (connection: DataConnection, people: readonly Person[]) => x.change(connection.id, { audience: { of: 'people', people: people.map(({ userId }) => userId) } })
  return { ...x, x, sql, env, shops, call, approved, pass, ordered, customers, grantsOf, close: async () => { await x.close(); await erpShop.close() } }
}
export type PartnersWorld = Awaited<ReturnType<typeof partnersWorld>>
