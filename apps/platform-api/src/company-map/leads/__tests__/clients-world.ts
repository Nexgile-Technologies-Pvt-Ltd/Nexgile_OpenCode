/** Two real databases with the same clients (ONE-5), in which the differences were put by hand. Everything that a test expects is counted here from the same list. */
import { type AcrossWorld, acrossWorld } from '../../across/__tests__/across-world.ts'
import { leadsHandlers } from '../handlers.ts'
import { askFields, takeFields } from '../store.ts'
import { countFields, type FieldsOutcome } from '../count.ts'
import type { LookOptions } from '../look.ts'
import { watchEnv } from '../../watch/env.ts'

export const CLIENTS = 1_000
/** The first ones of each kind differ, and a little later come those that are only written in another way. */
export const PLANTED = { name: 50, spelling: 50, country: 12, countryEmpty: 25, inCharge: 100, newerInCrm: 70, discount: 5, onlyInCrm: 30, withoutKey: 3 } as const
export const crmNo = (n: number): string => `K-${String(n).padStart(5, '0')}`
export const erpNo = (n: number): string => String(n).padStart(10, '0')
const numbers = Array.from({ length: CLIENTS }, (_, at) => at + 1)
const { name, spelling, country, countryEmpty, inCharge, newerInCrm, onlyInCrm } = PLANTED
/** As they stand in the CRM and in the ERP: name, country, person in charge, when it was changed. */
const crmRow = (n: number) => [`Client ${n} GmbH`, 'DE', `Person ${n % 9}`, n <= newerInCrm ? '2026-06-02 08:00:00+00' : '2026-05-01 08:00:00+00'] as const
const erpRow = (n: number) => [
  n <= name ? `Other ${n} AG` : n <= name + spelling ? `CLIENT  ${n} GMBH` : `Client ${n} GmbH`, n <= country ? 'AT' : n <= country + countryEmpty ? null : 'DE', n <= inCharge ? 'Somebody else' : `Person ${n % 9}`, '2026-06-01 08:00:00',
] as const

const TEXT = (title: string) => ({ type: 'string', title, description: 'Made up.', agents_may: ['show', 'group', 'join'] })
const DISCOUNT = { type: 'string', format: 'decimal', title: 'Discount', description: 'Made up.', agents_may: ['show', 'add_up'] }
const from = (connection: string) => ({ connection, time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] })
export const IN = { crm: { object: 'crm-client', key: 'no', strip: 'K-', zeros: 'none' }, erp: { object: 'erp-client', key: 'kunnr', zeros: 'none', fields: { name: 'name1' } } }
export const MAP: Record<string, Record<string, unknown>> = {
  'object/crm-client': { title: 'Client of the CRM', table: 'sales.clients', key: ['no'], questions: from('crm'), fields: { no: TEXT('Number'), name: TEXT('Name'), country: TEXT('Country'), in_charge: TEXT('Person in charge'), phone: TEXT('Phone'), discount: DISCOUNT } },
  'object/erp-client': {
    title: 'Client of the ERP', table: 'sales.debtors_of_clients', key: ['kunnr'], questions: from('erp'),
    fields: { kunnr: TEXT('Number'), name1: TEXT('Name'), country: TEXT('Country'), in_charge: TEXT('Person in charge'), credit: { type: 'string', format: 'decimal', currency: 'EUR', title: 'Credit limit', description: 'Made up.', agents_may: ['show', 'add_up'] }, discount: DISCOUNT },
  },
  'thing/client': { title: 'Client', in: IN, leading: 'crm', leads: { name: 'crm', country: 'erp' } },
}

export async function clientsWorld() {
  const a: AcrossWorld = await acrossWorld(async ({ crmShop, erpShop }) => {
    await crmShop.admin.query(`create table sales.clients (no text, name text, country text, in_charge text, phone text, updated_at timestamptz, discount numeric(5, 2) default 2); grant select on sales.clients to ${crmShop.reader}`)
    await erpShop.admin.query(`create table sales.debtors_of_clients (kunnr text, name1 text, country text, in_charge text, credit numeric(20, 2), changed_at timestamp, discount numeric(5, 2) default 2); grant select on sales.debtors_of_clients to ${erpShop.reader}`)
    const put = (admin: typeof crmShop.admin, into: string, keys: string[], rows: ReadonlyArray<readonly (string | null)[]>, more: string) =>
      admin.query(`insert into ${into} select k, a, b, c, ${more}, d::timestamptz at time zone 'UTC' from unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[]) as r(k, a, b, c, d)`, [keys, ...[0, 1, 2, 3].map((at) => rows.map((row) => row[at] ?? null))])
    await put(crmShop.admin, 'sales.clients', numbers.map(crmNo), numbers.map(crmRow), `'+49 30 ' || right(k, 5)`)
    const inErp = numbers.filter((n) => n <= CLIENTS - onlyInCrm)
    await put(erpShop.admin, 'sales.debtors_of_clients', inErp.map(erpNo), inErp.map(erpRow), '1000')
    await erpShop.admin.query(`update sales.debtors_of_clients set discount = 3 where kunnr::int <= ${PLANTED.discount}`)
    await crmShop.admin.query(`insert into sales.clients select null, 'No number ' || n from generate_series(1, ${PLANTED.withoutKey}) n`)
  }, (given) => leadsHandlers(given))
  // who is responsible in the map: the owner of the organisation
  for (const [key, content] of Object.entries(MAP)) { await a.write(key, key === 'thing/client' ? { ...content, owner: `person:${a.owner.userId}` } : content); await a.approve(key) }
  const env = watchEnv(a.deps)
  const row = async () => (await a.sql`select * from company_map_key_counts where org_id = ${a.x.A} and kind = 'thing' and entry_id = 'client'`)[0] as unknown as Record<string, any> | undefined
  /** The sources are looked at, so that the map knows that there is something to count. */
  const { lookAfterRead } = await import('../../watch/jobs.ts')
  const look = async () => { for (const { id } of [a.crm, a.erp]) await lookAfterRead(env, a.x.A, id) }
  await look()
  return {
    a, env, row, look,
    /** As the clock has it done: one program takes the order, and does it. */
    async count(options: Pick<LookOptions, 'own' | 'most'> = {}): Promise<FieldsOutcome> {
      const at = a.x.w.clock.now
      await env.db.withOrg(a.x.A, (tx) => takeFields(tx, 'client', new Date(at), new Date(at + 3_600_000)))
      return countFields(env, a.x.A, 'client', AbortSignal.timeout(60_000), options)
    },
    /** Somebody wants new numbers. */
    ask: () => env.db.withOrg(a.x.A, (tx) => askFields(tx, 'client', new Date(a.x.w.clock.now))),
    async pass(ms: number): Promise<void> {
      a.x.w.clock.now += ms
      const until = new Date(a.x.w.clock.now + 40 * 86_400_000)
      await a.sql`update user_sessions set idle_expires_at = ${until}, absolute_expires_at = ${until}`
    },
    close: () => a.close(),
  }
}
export type ClientsWorld = Awaited<ReturnType<typeof clientsWorld>>
