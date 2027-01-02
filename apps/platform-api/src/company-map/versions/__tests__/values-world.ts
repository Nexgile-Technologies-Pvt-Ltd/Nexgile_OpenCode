/** A company map over a real database with made-up invoices, whose numbers a test can count by hand (CMP-7). */
import { expect } from 'bun:test'
import { CompanyMapDecided, CompanyMapEntry, CompanyMapValues, type CompanyMapValuesAsk } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { dataWorld, openShop } from '../../../data-connections/__tests__/data-world.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { companyMapHandlers } from '../../routes.ts'
import { takeInWhatIsNew } from '../../sources/jobs.ts'
import { COMPANY_MAP_FLAG, sourcesEnv } from '../../sources/env.ts'
import type { NumberEnv } from '../../numbers/value.ts'
import { companyMapValueHandlers, companyMapVersionHandlers, numberEnv } from '../routes.ts'

export interface Invoice {
  amount: string
  state: 'paid' | 'open' | 'cancelled'
  /** With its time zone. */
  paidAt: string
  country: string
}
/** What is asked is asked on this day of March 2027. Who is signed in goes by the clock of the other tests. */
export const NOW = Date.parse('2027-03-10T09:00:00Z')
export const INVOICES: Invoice[] = [
  { amount: '100.10', state: 'paid', paidAt: '2027-02-01 00:00:00+01', country: 'DE' },
  // still January in Greenwich, and February in Berlin
  { amount: '20.02', state: 'paid', paidAt: '2027-01-31 23:30:00+00', country: 'DE' },
  { amount: '3.003', state: 'open', paidAt: '2027-02-14 12:00:00+00', country: 'AT' },
  { amount: '400.40', state: 'cancelled', paidAt: '2027-02-28 22:59:59+00', country: 'AT' },
  // the first moment of March in Berlin
  { amount: '5000.5', state: 'paid', paidAt: '2027-02-28 23:00:00+00', country: 'DE' },
  { amount: '60000.06', state: 'paid', paidAt: '2026-01-01 00:00:00+01', country: 'DE' },
  { amount: '700000.7', state: 'cancelled', paidAt: '2026-12-31 22:59:59+00', country: 'DE' },
  { amount: '8000000.08', state: 'paid', paidAt: '2025-12-31 22:59:59+00', country: 'DE' },
]

export async function valuesWorld({ withinMs }: { withinMs?: number } = {}) {
  let deps!: AppDeps
  let env!: NumberEnv
  const [x, shop] = await Promise.all([
    dataWorld({}, (given, data) => {
      deps = given
      env = { ...numberEnv(given), ...data, now: () => NOW }
      return { ...companyMapHandlers(given), ...companyMapVersionHandlers(given), ...companyMapValueHandlers(given, env, withinMs) }
    }), openShop(),
  ])
  await shop.admin.query(`
    create table sales.invoices (no int primary key, amount numeric(20, 4), state text, paid_at timestamptz, paid_on date, country text, secret_margin numeric, paid_then timestamp);
    grant select on sales.invoices to ${shop.reader}`)
  for (const [index, { amount, state, paidAt, country }] of INVOICES.entries()) {
    await shop.admin.query(`insert into sales.invoices values ($1, $2, $3, $4, ($4::timestamptz at time zone 'Europe/Berlin')::date, $5, 1, $4::timestamptz at time zone 'Europe/Berlin')`, [index + 1, amount, state, paidAt, country])
  }
  const db = await x.connected(shop.body({ name: 'CRM' }))
  const sql = x.w.t.admin
  const flag = async (key: string, isOn: boolean) => {
    await sql`
      insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: isOn, percent: 100 }}::jsonb, now(), 'test')
      on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    await x.w.deps.flags.refresh()
    await x.w.deps.flags.refresh()
  }
  await flag(COMPANY_MAP_FLAG, true)
  await takeInWhatIsNew(sourcesEnv(deps))

  const { editor, admin } = x.P
  const url = (rest: string, orgId = x.A) => `/api/v1/orgs/${orgId}/company-map${rest}`
  const ok = async (who: Person, method: string, rest: string, body?: unknown, status = 200): Promise<unknown> => {
    const answer = await x.api.call(who, method, url(rest), body)
    expect([answer.status, answer.text.slice(0, 600)]).toEqual([status, expect.any(String)])
    return answer.body
  }
  const entry = async (key: string, who: Person = admin) => CompanyMapEntry.parse(await ok(who, 'GET', `/entries/${key}`))
  const HEAD = { description: 'Made up.', source: { kind: 'person', ref: 'Adam' }, owner: 'role:finance-lead', valid: { from: '2026-01-01', until: null } }
  const WORDS: Record<string, (id: string) => Record<string, unknown>> = {
    object: (id) => ({
      id, title: 'Invoice', ...HEAD, table: 'sales.invoices', key: ['no'], questions: { connection: 'crm', time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] },
      fields: {
        no: { type: 'integer', description: 'Its number.', agents_may: ['show'] }, amount: { type: 'string', format: 'decimal', currency: 'EUR', description: 'With tax.', agents_may: ['show', 'add_up'] },
        state: { type: 'string', enum: ['paid', 'open', 'cancelled'], description: 'Where it stands.', agents_may: ['show'] }, paid_at: { type: 'string', format: 'date-time', description: 'When it was paid.', agents_may: ['show'] },
        country: { type: 'string', description: 'Of the customer.', agents_may: ['show'] },
      },
    }),
    number: (id) => ({ id, title: 'Turnover', ...HEAD, object: 'invoice', formula: 'sum(amount)', unit: 'EUR', day: 'paid_at' }),
    thing: (id) => ({ id, title: 'Bill', ...HEAD, in: { crm: { object: 'invoice', key: 'no' } }, leading: 'crm' }),
  }
  const world = {
    x, env, shop, db, flag, entry, ok, url, editor, admin, owner: x.P.owner, viewer: x.P.viewer, outsider: x.outsider,
    /** A new entry, `number/turnover`. */
    add: async (key: string, content: Record<string, unknown> = {}, who: Person = editor) => {
      const [kind, id] = key.split('/') as [string, string]
      return CompanyMapDecided.parse(await ok(who, 'POST', '/entries', { kind, content: { ...WORDS[kind]!(id), ...content } }, 201)).entry
    },
    /** Approves what is written. When its version was made. */
    async approve(key: string): Promise<string> {
      const { digest: seen, revision } = await entry(key)
      return CompanyMapDecided.parse(await ok(admin, 'POST', `/entries/${key}`, { decision: 'approve', seen, revision })).version!.at
    },
    /** A change that waits for approval. Its revision. */
    async change(key: string, content: Record<string, unknown>, who: Person = editor): Promise<number> {
      const now = await entry(key)
      return CompanyMapDecided.parse(await ok(who, 'PUT', `/entries/${key}`, { revision: now.revision, content: { ...now.content, ...content } })).entry.revision
    },
    send: (body: CompanyMapValuesAsk, who: Person = admin, orgId = x.A) => x.api.call(who, 'POST', url('/values', orgId), body),
    async values(body: CompanyMapValuesAsk, who: Person = admin): Promise<CompanyMapValues> {
      const answer = await world.send(body, who)
      expect([answer.status, answer.text.slice(0, 800)]).toEqual([200, expect.any(String)])
      return CompanyMapValues.parse(answer.body)
    },
    /** Each period with both values, or why there is none. */
    async short(body: CompanyMapValuesAsk, who?: Person): Promise<string[]> {
      const { periods } = await world.values(body, who)
      return periods.map(({ period, from, until, before, after }) => `${period} ${from ?? ''}..${until ?? ''}: ${[before, after].map(({ value, why }) => why ?? value ?? 'none').join(' -> ')}`)
    },
    /** How many questions this connection was asked so far. */
    asked: async () => Number(((await sql`select count(*) as n from data_questions where org_id = ${x.A}`) as unknown as Array<{ n: string }>)[0]!.n),
    close: async () => {
      await x.close()
      await shop.close()
    },
  }
  return world
}
export type ValuesWorld = Awaited<ReturnType<typeof valuesWorld>>
