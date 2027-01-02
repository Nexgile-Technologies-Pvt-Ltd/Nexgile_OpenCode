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
import { dbAuthorizer, ResourceGrantRegistry } from '../../authz/authorize.ts'
import type { RunnerPrincipal } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { workspaceGrantResolver } from '../../modules/runners/access.ts'
import type { RunnerControl } from '../../modules/runners/control.ts'
import { dataHandlers } from '../handlers.ts'
import { DATA_DUE_JOB, registerDataJobs } from '../jobs.ts'
import { rowsLeftIn, rowsLeftInLog } from '../../../test/helpers/planted.ts'
import { dataRunnerHandlers } from '../runner-routes.ts'

/** The world looks for it in every log, answer, job and audit row when it closes. */
export const PASSWORD = guardedValue()
export const HERE = ['127.0.0.0/8', '::1/128']

/** `encoding`: it is not kept in UTF-8. */
export async function openShop({ encoding }: { encoding?: string } = {}) {
  const database = await createTestDatabase({ migrate: false, report: false, encoding })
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
    /** The reader has another password meanwhile: one that a test may send to the server as something else, where the log guard looks for `PASSWORD`. */
    async withPassword(word: string, run: () => Promise<void>) {
      await admin.query(`alter role ${reader} password '${word}'`)
      await run().finally(() => admin.query(`alter role ${reader} password '${PASSWORD}'`))
    },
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

/** Runners sign in as `runner-session:<orgId>:<workspaceId>`. Their real credential is tried in the tests of the runner's routes. */
const runnersAs = (control: RunnerControl): RunnerControl => new Proxy(control, {
  get(target, key) {
    if (key !== 'authenticator') return Reflect.get(target, key)
    return {
      async authenticate({ request }: { request: Request }) {
        const m = /^Bearer runner-session:([0-9a-f-]{36}):([0-9a-f-]{36})$/.exec(request.headers.get('authorization') ?? '')
        if (!m) throw new ApiError('unauthenticated', 'The runner credential was refused.', { details: { reason: 'token_invalid' } })
        return { kind: 'runner', runnerInstanceId: m[2]!, orgId: m[1]!, workspaceId: m[2]!, homeWorkspaceId: m[2]!, credentialId: `c-${m[2]}`, credential: 'session' } satisfies RunnerPrincipal
      },
    }
  },
})

/** `more`: routes beside those of the databases, which a test of another part needs. */
export async function dataWorld(config: Partial<PlatformConfig> = {}, more: (deps: AppDeps, env: DataEnv) => Record<string, unknown> = () => ({})) {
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
  const grants = new ResourceGrantRegistry()
  grants.register(workspaceGrantResolver)
  /** Another copy of the service on the same database, with open connections of its own. */
  const makeApp = (over: Partial<DataEnv> = {}): { app: WorldApp; env: DataEnv } => {
    const { deps } = w.app({ deps: { flags: w.deps.flags }, handlers: {} })
    const env = Object.assign(dataEnv(deps), { seenEveryMs: 250 }, over)
    envs.push(env)
    const all = { ...deps, flags: w.deps.flags, runnerControl: runnersAs(deps.runnerControl), authorizer: dbAuthorizer(w.t.db, { grants }) }
    return { env, app: w.app({ deps: all, handlers: { ...dataHandlers(all, env), ...dataRunnerHandlers(all, env), ...more(all, env) } }) }
  }
  const { app: api, env } = makeApp()

  // ── jobs, by hand ──
  const registry = new JobRegistry()
  /** What the service does after a check, for a test that needs it. */
  const hooks: { afterCheck?: (orgId: string, connectionId: string) => Promise<unknown> } = {}
  registerDataJobs(registry, () => env, async (orgId, connectionId) => hooks.afterCheck?.(orgId, connectionId))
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
  /** A workspace, of the editor when nothing else is said. */
  async function workspace(owner: Person = P.editor, orgId = A): Promise<string> {
    const id = Bun.randomUUIDv7()
    const now = new Date(w.clock.now)
    await w.t.admin`
      insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
      values (${id}, ${orgId}, ${`data-${++count}`}, ${owner.userId}, 'interactive', 'running', 'running', ${now}, 'fake', ${now})`
    await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role) values (${id}, ${orgId}, ${owner.userId}, 'owner')`
    return id
  }
  /** As the runner of a workspace. */
  const runner = (workspaceId: string, { orgId = A, app = api, signal }: { orgId?: string; app?: WorldApp; signal?: AbortSignal } = {}) => (path: 'data' | 'data/ask' | 'data/note' | 'data/map' | 'data/map-words' | 'data/ask-across' | 'data/map-numbers' | 'data/number', body: unknown) =>
    app.request(`/internal/v1/runner/${path}`, { listener: 'internal', method: 'POST', headers: { authorization: `Bearer runner-session:${orgId}:${workspaceId}`, 'content-type': 'application/json' }, body: JSON.stringify(body), ...(signal ? { signal } : {}) })
  const audits = async (id: string) => ((await w.t.admin`select action, actor_type as actor, outcome, details from audit_events where target_id = ${id} and action like 'data.%' order by occurred_at, id`) as Array<{ action: string; actor: string; outcome: string; details: Record<string, unknown> }>).map((row) => ({ ...row }))
  /** A source that gave no answer is tried once in half a minute (ACR-9), by the clock of the database, which does not go with the one of the tests. This lets that time pass at all sources. */
  const halfAMinute = () => w.t.admin`update data_source_load set tried_at = tried_at - interval '31 seconds'`
  /** Places, `table.column`, in which the test itself wrote a value of a row, such as a question that names it. All others are searched for one when the world closes. */
  const wrote: string[] = []
  return {
    wrote,
    w, c, A, P, api, env, makeApp, flag, hooks, work, at, call, get, change, connected, ask, audits, workspace, runner, halfAMinute, due: () => runJob(DATA_DUE_JOB, null, {}), runJob, outsider: c.members.B.owner,
    close: async () => {
      for (const { sessions } of envs) sessions.close()
      const left = [...rowsLeftInLog([...w.logs(), ...api.logs()]), ...(await rowsLeftIn(w.t.admin, wrote))]
      await w.close()
      if (left.length > 0) throw new Error(`something of a customer's row was kept: ${left.join('; ')}`)
    },
  }
}
export type DataWorld = Awaited<ReturnType<typeof dataWorld>>
