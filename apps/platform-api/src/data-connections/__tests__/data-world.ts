/** The service with databases that chats can ask: people of two organisations, a shop on a real PostgreSQL with accounts that can only read or more, and the jobs, which run when a test says so. */
import { randomBytes } from 'node:crypto'
import { createJobQueue } from '@nexgile/db'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import type { DataConnection, DataConnectionBody, DataConnectionPatch, OrgRole } from '@nexgile/platform-client'
import pg from 'pg'
import { orgsWorld, twoOrgs, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { guardedValue } from '../../../test/helpers/secret-guard.ts'
import type { PlatformConfig } from '../../config.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { CHECK_JOB } from '../check.ts'
import { DATA_FLAG, type DataEnv, dataEnv } from '../env.ts'
import { dataHandlers } from '../handlers.ts'
import { DATA_DUE_JOB, registerDataJobs } from '../jobs.ts'

/** The world looks for it in every log, answer, job and audit row when it closes. */
export const PASSWORD = guardedValue()
export const HERE = ['127.0.0.0/8', '::1/128']

export async function openShop() {
  const database = await createTestDatabase({ migrate: false, report: false })
  const admin = new pg.Client({ connectionString: database.url })
  await admin.connect()
  const end = randomBytes(4).toString('hex')
  const [reader, writer] = [`data_reader_${end}`, `data_writer_${end}`]
  await admin.query(`
    create role ${reader} login password '${PASSWORD}'; create role ${writer} login password '${PASSWORD}';
    create schema sales; create schema hr;
    create table sales.customers (id int primary key, name text not null, email text, phone text, city text, email_host text generated always as (split_part(email, '@', 2)) stored);
    insert into sales.customers (id, name, email, phone, city) select n, 'Customer ' || n, 'hidden-' || n || '@acme.test', '+49 30 5550' || lpad(n::text, 4, '0'), case when n % 2 = 0 then 'Berlin' else 'Köln' end from generate_series(1, 200) n;
    create table sales.orders (id int primary key, customer_id int, total numeric(38, 2), paid_at timestamptz, "order" text, tags text[]);
    insert into sales.orders select n, 1 + n % 200, n * 1.5, timestamptz '2026-12-01 00:00Z' + n * interval '1 hour', case when n % 3 = 0 then null else 'o' || n end, array['a', 'b'] from generate_series(1, 5000) n;
    comment on table sales.orders is 'One row for each order. Paid ones have a date.'; comment on column sales.orders.total is 'In euros, with tax.';
    create view sales.contact_list as select id, email as contact, city from sales.customers;
    create view sales.totals as select customer_id, sum(total) as total from sales.orders group by customer_id;
    create table hr.people (id int primary key, name text, salary int);
    insert into hr.people values (1, 'Hidden Person', 4711);
    create table sales.big as select n, repeat('x', 500) as filler from generate_series(1, 20000) n;
    grant usage on schema sales, hr to ${reader}, ${writer}; grant select on all tables in schema sales, hr to ${reader}, ${writer}; grant insert on sales.orders to ${writer};
    analyze;`)
  const url = new URL(database.url)
  const settings = (user = reader) => ({ host: url.hostname, port: Number(url.port), database: database.name, user, tls: 'off' })
  return {
    admin, reader, writer, settings, name: database.name, body: (over: Partial<DataConnectionBody> = {}): DataConnectionBody => ({ name: `sales ${++count}`, system: 'postgresql', way: 'password', settings: settings(), secret: { password: PASSWORD }, ...over }),
    close: async () => {
      await admin.query(`drop owned by ${reader}, ${writer}`).catch(() => undefined)
      await admin.end()
      await database.drop()
      const over = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL })
      await over.connect()
      await over.query(`drop role if exists ${reader}, ${writer}`).catch(() => undefined)
      await over.end()
    },
  }
}
let count = 0

export async function dataWorld(config: Partial<PlatformConfig> = {}) {
  // the clock stands still: limits of a minute would count the whole file
  const w = await orgsWorld({ config: { rateLimitFactor: 1_000, dataHosts: { allowPrivateAddresses: HERE }, ...config } })
  const c = await twoOrgs(w, 'data')
  const A = c.orgA.id
  const flag = async (isOn: boolean, rule: object = {}) => {
    await w.t.admin`
      insert into feature_flags (key, rules, updated_at, updated_by) values (${DATA_FLAG}, ${{ enabled: isOn, percent: 100, ...rule }}::jsonb, now(), 'test')
      on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    await w.deps.flags.refresh()
  }
  await flag(true)
  const envs: DataEnv[] = []
  /** Another copy of the service on the same database, with open connections of its own. */
  const makeApp = (over: Partial<DataEnv> = {}): { app: WorldApp; env: DataEnv } => {
    const { deps } = w.app({ deps: { flags: w.deps.flags }, handlers: {} })
    const env = Object.assign(dataEnv(deps), { seenEveryMs: 250 }, over)
    envs.push(env)
    return { env, app: w.app({ deps: { ...deps, flags: w.deps.flags }, handlers: dataHandlers({ ...deps, flags: w.deps.flags }, env) }) }
  }
  const { app: api, env } = makeApp()

  // ── jobs, by hand ──
  const registry = new JobRegistry()
  registerDataJobs(registry, () => env)
  const queue = createJobQueue(w.t.db)
  const runJob = async (kind: string, orgId: string | null, payload: Record<string, unknown>) =>
    registry.get(kind)!.handler(payload as never, { jobId: Bun.randomUUIDv7(), kind, orgId, attempt: 1, maxAttempts: 3, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) } as JobContext)
  /** The checks that are ordered. Answers how many there were. */
  async function work(): Promise<number> {
    const jobs = (await w.t.admin`update jobs set status = 'done', finished_at = now() where kind = ${CHECK_JOB} and status = 'queued' returning org_id as "orgId", payload`) as Array<{ orgId: string; payload: Record<string, unknown> }>
    for (const { orgId, payload } of jobs) await runJob(CHECK_JOB, orgId, payload)
    return jobs.length
  }

  const at = (id = '', orgId = A) => `/api/v1/orgs/${orgId}/data-connections${id && `/${id}`}`
  const P: Record<OrgRole, Person> = c.members.A
  const call = async (who: Person, method: string, path: string, body?: unknown, status?: number) => {
    const res = await api.call(who, method, path, body)
    if (status !== undefined && res.status !== status) throw new Error(`${method} ${path} answered ${res.status} ${res.text.slice(0, 1_000)}`)
    return res.body
  }
  const get = async (id: string, who: Person = P.admin): Promise<DataConnection> => (await call(who, 'GET', at(id), undefined, 200)).connection
  const change = async (id: string, patch: Omit<DataConnectionPatch, 'expectedVersion'>, who: Person = P.admin): Promise<DataConnection> => (await call(who, 'PATCH', at(id), { expectedVersion: (await get(id)).version, ...patch }, 200)).connection
  /** Made, checked, and with what may be seen. */
  async function connected(body: DataConnectionBody, patch: Omit<DataConnectionPatch, 'expectedVersion'> = { seen: { schemas: ['sales'], tables: [] } }): Promise<DataConnection> {
    const { connection } = await call(P.admin, 'POST', at(), body, 201)
    await work()
    return change(connection.id, patch)
  }
  const ask = async (id: string, statement: string, who: Person = P.editor, more: { id?: string; title?: string } = {}) => {
    const res = await call(who, 'POST', `${at(id)}/questions`, { title: 'A question', statement, ...more }, 200)
    return { ...res.question, answer: res.answer } as import('@nexgile/platform-client').DataQuestion & { answer: import('@nexgile/platform-client').DataRows | null }
  }
  const audits = async (id: string) => ((await w.t.admin`select action, actor_type as actor, outcome, details from audit_events where target_id = ${id} and action like 'data.%' order by occurred_at, id`) as Array<{ action: string; actor: string; outcome: string; details: Record<string, unknown> }>).map((row) => ({ ...row }))
  return {
    w, c, A, P, api, env, makeApp, flag, work, at, call, get, change, connected, ask, audits, due: () => runJob(DATA_DUE_JOB, null, {}), runJob, outsider: c.members.B.owner,
    close: async () => {
      for (const { sessions } of envs) sessions.close()
      await w.close()
    },
  }
}
export type DataWorld = Awaited<ReturnType<typeof dataWorld>>
