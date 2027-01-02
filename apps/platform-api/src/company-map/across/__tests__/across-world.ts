/**
 * Two real databases that know nothing of each other, and a company map that says what belongs together (ACR-3): a CRM with accounts and complaints, and an ERP with debtors and invoices. The
 * number of a customer is `C-000007` in one and `0000000007` in the other. What a question has to answer is worked out here from the same lists.
 */
import { expect } from 'bun:test'
import type { DataConnection, DataConnectionPatch } from '@nexgile/platform-client'
import { isKnownNote } from '@nexgile/shared/databases/answer-notes'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { dataWorld, openShop } from '../../../data-connections/__tests__/data-world.ts'
import type { DataEnv } from '../../../data-connections/env.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { companyMapHandlers } from '../../routes.ts'
import { COMPANY_MAP_FLAG, sourcesEnv } from '../../sources/env.ts'
import { takeInWhatIsNew } from '../../sources/jobs.ts'
import { acrossById, type AcrossRow } from '../asked.ts'
import { askAcross, type AskingAcross, type AskedAcross } from '../ask.ts'
import { acrossHandlers } from '../handlers.ts'
import { acrossRunnerHandlers } from '../runner-routes.ts'

export const CUSTOMERS = 400
export const accountNo = (n: number): string => `C-${String(n).padStart(6, '0')}`
export const debtorNo = (n: number): string => String(n).padStart(10, '0')
/** Every thirteenth customer has an open complaint, and some more have one that is closed. */
export const COMPLAINTS = Array.from({ length: CUSTOMERS }, (_, at) => at + 1).flatMap((n) => (n % 13 === 0 ? [{ customer: n, state: 'open' }] : n % 7 === 0 ? [{ customer: n, state: 'closed' }] : []))
/** Three for each customer, in cents, and no two of them are alike. */
export const INVOICES = Array.from({ length: CUSTOMERS * 3 }, (_, at) => ({ no: at + 1, customer: (at % CUSTOMERS) + 1, cents: 1_001 + at * 7 }))
export const regionOf = (n: number): string => (n % 2 === 0 ? 'North' : "South's")

export const TURNOVER_OF_OPEN = `select sum(i.amount) as turnover from invoice i join customer c on c.customer_no = i.customer_no where exists (select 1 from complaint t where t.account_no = c.account_no and t.state = 'open')`
export const BY_REGION = 'select c.region, sum(i.amount) as turnover from invoice i join customer c on c.customer_no = i.customer_no group by c.region order by c.region'
export const ONE_SOURCE = 'select count(*) as n from invoice'
/** As a number comes out of the sources: with all its digits and no more. */
export const euros = (cents: number): string => String(cents / 100)
export const openTurnover = (): string => { const open = new Set(COMPLAINTS.filter(({ state }) => state === 'open').map(({ customer }) => customer)); return euros(INVOICES.filter(({ customer }) => open.has(customer)).reduce((sum, { cents }) => sum + cents, 0)) }

const HEAD = { description: 'Made up.', source: { kind: 'person', ref: 'Adam' }, owner: 'role:finance-lead', valid: { from: '2026-01-01', until: null } }
const may = (...agents_may: string[]) => ({ agents_may })
const TEXT = { type: 'string', description: 'A text.', ...may('show', 'group', 'join') }
const inSource = (connection: string) => ({ connection, time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] })
export const ENTRIES: Record<string, Record<string, unknown>> = {
  'object/account': {
    title: 'Account', table: 'sales.accounts', key: ['account_no'], questions: inSource('crm'),
    fields: { account_no: TEXT, name: TEXT, region: TEXT, email: { ...TEXT, title: 'Address' } },
  },
  'object/complaint': {
    title: 'Complaint', table: 'sales.complaints', key: ['id'], questions: inSource('crm'),
    fields: { id: { type: 'integer', description: 'Its number.', ...may('show', 'group') }, account_no: TEXT, state: TEXT },
  },
  'object/debtor': { title: 'Debtor', table: 'sales.debtors', key: ['customer_no'], questions: inSource('erp'), fields: { customer_no: TEXT, limit: { type: 'string', format: 'decimal', currency: 'EUR', description: 'His credit.', ...may('show', 'add_up') } } },
  'object/invoice': {
    title: 'Invoice', table: 'sales.invoices', key: ['no'], questions: inSource('erp'),
    fields: {
      no: { type: 'integer', description: 'Its number.', ...may('show', 'group') }, customer_no: TEXT, amount: { type: 'string', format: 'decimal', currency: 'EUR', description: 'With tax.', ...may('show', 'add_up') },
      sent_on: { type: 'string', format: 'date', description: 'When it was sent.', ...may('show', 'group') },
    },
  },
  'thing/customer': {
    title: 'Customer', in: { crm: { object: 'account', key: 'account_no', strip: 'C-', zeros: 'none' }, erp: { object: 'debtor', key: 'customer_no', zeros: 'none' } }, leading: 'crm',
    leads: {},
  },
  'link/complaint-account': { title: 'is about', from: { object: 'complaint', fields: ['account_no'] }, to: { object: 'account', fields: ['account_no'] }, many: 'from' },
  'link/invoice-debtor': { title: 'is for', from: { object: 'invoice', fields: ['customer_no'] }, to: { object: 'debtor', fields: ['customer_no'] }, many: 'from' },
  'number/turnover': { title: 'Turnover', object: 'invoice', formula: 'sum(amount)', unit: 'EUR', day: 'sent_on' },
}

/** Nobody gets a row of these tables while a test holds them. What a source would read can be asked all the same. */
const HOLD = `
  create function sales.waits() returns boolean language plpgsql volatile security definer as $$ begin perform pg_advisory_lock_shared(7); perform pg_advisory_unlock_shared(7); return true; end $$;`
const heldBack = (reader: string, ...tables: string[]): string => tables.map((table) => `alter table ${table} enable row level security; create policy waits on ${table} for select to ${reader} using (sales.waits());`).join('\n')

type Shop = Awaited<ReturnType<typeof openShop>>
/** `more`: other tables in the two databases, before Cowork knows them. `routes`: further ones, such as those that a token uses. */
export async function acrossWorld(more: (shops: { crmShop: Shop; erpShop: Shop }) => Promise<void> = async () => undefined, routes: (deps: AppDeps, env: DataEnv) => object = () => ({}), /** `at`: its map is written and approved at this time. Else: now. `entries`: another map than that of these tables. */ { at, entries = ENTRIES }: { at?: string; entries?: Readonly<Record<string, Record<string, unknown>>> } = {}) {
  let deps!: AppDeps
  const [x, crmShop, erpShop] = await Promise.all([dataWorld({}, (given, env) => { deps = given; return { ...companyMapHandlers(given), ...acrossRunnerHandlers(given, env), ...acrossHandlers(given, env), ...routes(given, env) } }), openShop(), openShop()])
  if (at !== undefined) x.w.clock.now = Date.parse(at)
  await crmShop.admin.query(`
    create table sales.accounts (account_no text primary key, name text not null, region text, email text);
    create table sales.complaints (id int primary key, account_no text, state text);
    grant select on sales.accounts, sales.complaints to ${crmShop.reader};
    ${HOLD} ${heldBack(crmShop.reader, 'sales.accounts', 'sales.complaints')}`)
  await erpShop.admin.query(`
    create table sales.debtors (customer_no text primary key, "limit" numeric(20, 2));
    create table sales.invoices (no int primary key, customer_no text, amount numeric(20, 2), sent_on date);
    grant select on sales.debtors, sales.invoices to ${erpShop.reader};
    ${HOLD} ${heldBack(erpShop.reader, 'sales.invoices')}`)
  const all = Array.from({ length: CUSTOMERS }, (_, at) => at + 1)
  await crmShop.admin.query('insert into sales.accounts select * from unnest($1::text[], $2::text[], $3::text[], $4::text[])', [all.map(accountNo), all.map((n) => `Customer ${n}`), all.map(regionOf), all.map((n) => `hidden-${n}@acme.test`)])
  await crmShop.admin.query('insert into sales.complaints select * from unnest($1::int[], $2::text[], $3::text[])', [COMPLAINTS.map((_, at) => at + 1), COMPLAINTS.map(({ customer }) => accountNo(customer)), COMPLAINTS.map(({ state }) => state)])
  await erpShop.admin.query('insert into sales.debtors select no, 1000 from unnest($1::text[]) no', [all.map(debtorNo)])
  await erpShop.admin.query(`insert into sales.invoices select * from unnest($1::int[], $2::text[], $3::numeric[], $4::date[])`, [INVOICES.map(({ no }) => no), INVOICES.map(({ customer }) => debtorNo(customer)), INVOICES.map(({ cents }) => euros(cents)), INVOICES.map(({ no }) => `2026-${String(1 + (no % 12)).padStart(2, '0')}-15`)])
  await more({ crmShop, erpShop })
  await Promise.all([crmShop.admin.query('analyze'), erpShop.admin.query('analyze')])
  // `waits` is the handle of a test and keeps no row from anybody, which the database cannot know: of a table that has no other rule nothing is said
  const quiet = (env: DataEnv): DataEnv => {
    const hides = env.sessions.hides.bind(env.sessions)
    env.sessions.hides = async (open, tables, signal) => {
      const only = new Set((await Promise.all([crmShop, erpShop].map(({ admin }) => admin.query(`select tablename from pg_policies group by 1 having bool_and(policyname = 'waits')`)))).flatMap(({ rows }) => rows.map(({ tablename }) => String(tablename))))
      return (await hides(open, tables, signal)).map((there, at) => (only.has(tables[at]!.at(-1)!) ? { ...there, someRows: false } : there))
    }
    return env
  }
  quiet(x.env)
  const crm = await x.connected(crmShop.body({ name: 'CRM' }))
  const erp = await x.connected(erpShop.body({ name: 'ERP' }))
  const sql = x.w.t.admin
  const flag = async (key: string, isOn: boolean) => {
    await sql`
      insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: isOn, percent: 100 }}::jsonb, now(), 'test')
      on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    await x.w.deps.flags.refresh()
  }
  await flag(COMPANY_MAP_FLAG, true)
  await takeInWhatIsNew(sourcesEnv(deps))

  const { editor, admin } = x.P
  const map = async (who: Person, method: string, rest: string, body?: unknown, status = 200) => {
    const answer = await x.api.call(who, method, `/api/v1/orgs/${x.A}/company-map${rest}`, body)
    if (answer.status !== status) throw new Error(`${method} ${rest} answered ${answer.status} ${answer.text.slice(0, 1_500)}`)
    return answer.body
  }
  const approve = async (key: string) => { const { digest: seen, revision } = await map(admin, 'GET', `/entries/${key}`); await map(admin, 'POST', `/entries/${key}`, { decision: 'approve', seen, revision }) }
  const write = async (key: string, content: Record<string, unknown>) => { const [kind, id] = key.split('/'); await map(editor, 'POST', '/entries', { kind, content: { id, ...HEAD, ...content } }, 201) }
  for (const [key, content] of Object.entries(entries)) { await write(key, content); await approve(key) }

  const world = {
    deps, x, crmShop, erpShop, crm, erp, sql, flag, editor, admin, owner: x.P.owner, viewer: x.P.viewer, map, write, approve,
    /** For a test with sources of its own beside those of this world. */
    quiet,
    /** What is known of a person, for sources in which everybody gets their own rows. */
    async fields(who: Person, fields: Record<string, string[]>): Promise<void> {
      const path = `/api/v1/orgs/${x.A}/data-people`
      const { version } = (await x.call(admin, 'GET', `${path}?limit=100`, undefined, 200)).items.find(({ id }: { id: string }) => id === who.userId)
      await x.call(admin, 'PUT', `${path}/${who.userId}`, { expectedVersion: version, fields }, 200)
    },
    /** One more source, over a connection of its own. */
    async source(shop: typeof crmShop, name: string): Promise<DataConnection> {
      const connection = await x.connected(shop.body({ name }))
      await takeInWhatIsNew(sourcesEnv(deps))
      return connection
    },
    /** Another text of an entry, which counts from then on. */
    async change(key: string, content: Record<string, unknown>) {
      const now = await map(editor, 'GET', `/entries/${key}`)
      await map(editor, 'PUT', `/entries/${key}`, { revision: now.revision, content: { ...now.content, ...content } })
      await approve(key)
    },
    async ask(question: string, { who = editor, env = {}, signal = new AbortController().signal, ...more }: Partial<AskingAcross> & { who?: Person; env?: Partial<DataEnv>; signal?: AbortSignal } = {}): Promise<AskedAcross> {
      const asked = await askAcross({ ...x.env, ...env }, { orgId: x.A, id: Bun.randomUUIDv7(), userId: who.userId, workspaceId: null, sessionId: null, title: 'A question over two sources', question, ...more }, signal)
      // whoever reads the card gets each of them in their language (ACR-6)
      expect((asked.answer?.notes ?? []).filter((note) => !isKnownNote(note))).toEqual([])
      return asked
    },
    /** The questions that went to the sources for this one, in their order. */
    sent: async (id: string) => ((await sql`
      select part, connection_name as name, state, reason, row_count as rows, statement, title, user_id as "userId" from data_questions where across_id = ${id} order by asked_at, id`) as unknown as Array<{ part: string; name: string; state: string; reason: string | null; rows: number | null; statement: string; title: string; userId: string }>).map((row) => ({ ...row })),
    /** Its source answers nobody until this is called. */
    async hold(shop: typeof crmShop): Promise<() => Promise<void>> {
      await shop.admin.query('select pg_advisory_lock(7)')
      return async () => { await shop.admin.query('select pg_advisory_unlock_all()') }
    },
    /** Those of `sent` that the answer is made of, and not those that only count what found no partner. */
    sentForIt: async (id: string) => {
      const extra = new Set((await world.record(id))?.parts.filter(({ isExtra }) => isExtra).map((part) => part.id))
      return (await world.sent(id)).filter(({ part }) => !extra.has(part))
    },
    /** Waits until a question that the answer is made of runs in a source that is held: there, and not only in our record, where it stands while it waits for its turn, too. */
    async runsIn(id: string, name: string): Promise<void> {
      const until = Date.now() + 15_000
      const shop = name === 'ERP' ? erpShop : crmShop
      const held = async (): Promise<number> => (await shop.admin.query(`select 1 from pg_locks where locktype = 'advisory' and objid = 7 and not granted and database = (select oid from pg_database where datname = current_database())`)).rows.length
      for (;;) {
        const isRunning = ({ name: at, state }: { name: string; state: string }): boolean => at === name && state === 'running'
        // one that only counts can be held there before the one that the answer needs
        if ((await world.sentForIt(id)).some(isRunning) && (await held()) >= (await world.sent(id)).filter(isRunning).length) return
        if (Date.now() > until) throw new Error(`nothing runs in ${name}`)
        await Bun.sleep(20)
      }
    },
    record: async (id: string): Promise<AcrossRow | null> => x.env.db.withOrg(x.A, (tx) => acrossById(tx, id)),
    limits: async (one: DataConnection, limits: Partial<DataConnection['limits']>) => x.change(one.id, { limits: { ...one.limits, ...limits } }),
    set: (one: DataConnection, patch: Omit<DataConnectionPatch, 'expectedVersion'>) => x.change(one.id, patch),
    /** As it was in the beginning, whatever a test left behind. */
    async reset(): Promise<void> {
      for (const shop of [crmShop, erpShop]) await shop.admin.query('select pg_advisory_unlock_all()')
      for (const { id, audience, hidden, limits, rows } of [crm, erp]) {
        const now = await x.get(id)
        if (JSON.stringify([now.audience, now.hidden, now.limits, now.rows]) !== JSON.stringify([audience, hidden, limits, rows])) await x.change(id, { audience: { of: 'everyone', people: [] }, hidden, limits, rows })
      }
      await sql`delete from data_questions_across`
      await sql`delete from data_questions`
      // no source is taken for one that is away or slow (ACR-9)
      await sql`delete from data_source_load`
    },
    close: async () => { await x.close(); await crmShop.close(); await erpShop.close() },
  }
  return world
}
export type AcrossWorld = Awaited<ReturnType<typeof acrossWorld>>
