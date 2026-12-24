/**
 * What the integration tests of who calls an API (IMP-4) share: the world of the contracts' tests with three made-up services
 * of one shop, each a connected repository, and a runner that reads their files as the real one does.
 */
import { createJobQueue } from '@nexgile/db'
import { ApiCallers, type ApiChangeCallers, ContractComparisonResult, SpecContract } from '@nexgile/platform-client'
import { findApiCalls } from '@nexgile/shared/codebase-index/api-calls'
import type { ApiCallsAnswer, ApiCallsRequest } from '@nexgile/shared/protocol'
import { expect } from 'bun:test'
import { SERVICES } from '../../../../../../packages/shared/src/codebase-index/api-calls/__tests__/services.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import { BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import type { RunnerCalls } from '../../../modules/runners/call-runner.ts'
import { createRunnerServices } from '../../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../../modules/runners/providers/fake.ts'
import { contractsWorld, type ContractsWorld } from '../../contracts/__tests__/world.ts'
import { connectRepository, createProject, putMember } from '../../store.ts'
import { apiLookEnv, registerApiCallerJobs } from '../index.ts'
import { API_LOOK_JOB } from '../job.ts'

export const COMMIT = 'c0de'.repeat(10)

/** The API that `shop/orders` offers. */
export const shopApi = (o: { without?: Array<'state' | 'total' | 'note'>; more?: string; list?: boolean; server?: string } = {}) => `openapi: 3.1.0
info: { title: Orders, version: 1.0.0 }
servers:
  - url: ${o.server ?? 'https://api.shop.test/v2'}
paths:${
  o.list === false
    ? ''
    : `
  /orders:
    get:
      operationId: listOrders
      parameters:
        - { name: state, in: query, schema: { type: string } }
      responses:
        "200":
          description: The orders
          content:
            application/json:
              schema: { type: array, items: { $ref: "#/components/schemas/Order" } }`
}
  /orders/{orderId}:
    get:
      operationId: getOrder
      parameters:
        - { name: orderId, in: path, required: true, schema: { type: string } }
      responses:
        "200":
          description: One order
          content:
            application/json:
              schema: { $ref: "#/components/schemas/Order" }
    delete:
      operationId: cancelOrder
      parameters:
        - { name: orderId, in: path, required: true, schema: { type: string } }
      responses:
        "204": { description: Cancelled }
components:
  schemas:
    Order:
      type: object
      required: [id, state, total]
      properties:
        id: { type: string }
${(['state', 'total', 'note'] as const).filter((f) => !o.without?.includes(f)).map((f) => `        ${f}: { type: ${f === 'total' ? 'number' : 'string'} }\n`).join('')}${o.more ?? ''}`
  .replace('required: [id, state, total]', `required: [${['id', 'state', 'total'].filter((f) => !(o.without as string[] | undefined)?.includes(f)).join(', ')}]`)

/** A CSV file. */
export const csv = (...rows: Array<Array<string | number>>) => rows.map((r) => r.map((cell) => (/[",\n]/.test(String(cell)) ? `"${String(cell).replaceAll('"', '""')}"` : cell)).join(',')).join('\n')

export interface ApiWorld {
  x: ContractsWorld
  runner: FakeRunnerCalls
  /** The project, with the three repositories connected. */
  projectId: string
  /** `repositories.id` of `shop/web`, `shop/invoicing` and `shop/orders`. */
  repositories: Record<string, string>
  aSpec(name: string): Promise<{ specId: string; documents: Record<string, string> }>
  aContract(specId: string, text: string, name?: string): Promise<string>
  replace(documentId: string, text: string): Promise<void>
  approveDesign(specId: string, who?: Person): Promise<{ status: number; body: any }>
  /** The project's agent workspace, running. */
  runs(): Promise<string>
  /** Runs the waiting jobs; what each threw. */
  work(attempt?: number): Promise<Array<Error | null>>
  callers(documentId: string, who?: Person): Promise<ApiCallers>
  /** Asks, works and reads. */
  look(documentId: string, who?: Person): Promise<ApiCallers>
  importLog(documentId: string, file: string | Uint8Array, query?: Record<string, string>, who?: Person | null): Promise<{ status: number; body: any }>
  compare(documentId: string, base?: string, who?: Person): Promise<ContractComparisonResult>
  /** A spec with a contract of a name of its own: each test has an API to itself. */
  anApi(text?: string, name?: string): Promise<Api>
  /** The next spec's contract of the same API. */
  nextOf(name: string, text: string): Promise<Api>
  /** What the audit log has of a contract's callers, in order. */
  audit(documentId: string): Promise<string[]>
  /** Closes the world; no audit row, activity, job or log line of it may have one of these. */
  closeWithout(secrets: readonly string[]): Promise<void>
}
export interface Api {
  specId: string
  name: string
  /** The contract. */
  id: string
}

/** What the real runner finds in the files of the services. */
export async function readServices([, raw]: readonly unknown[]): Promise<ApiCallsAnswer> {
  const { repository, names, servers, routes, fields } = raw as ApiCallsRequest
  const files = SERVICES[repository] ?? {}
  const found = await findApiCalls({ files: Object.keys(files), generated: [], read: async (path) => files[path] ?? null, isLate: () => false }, { names, servers, routes: [...routes] }, fields)
  return { state: 'answered', commit: COMMIT, newer: false, ...found }
}

export async function apiWorld(prefix: string): Promise<ApiWorld> {
  const x = await contractsWorld(prefix)
  const { w, A, owner, editor } = x
  w.deps.runners = createRunnerServices({
    config: { ...w.config, runners: { ...w.config.runners, maxWorkspaces: 500, maxRunning: 500, maxRunningRunners: 500 } },
    db: w.t.db, logger: w.deps.logger, metrics: w.deps.metrics, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider: new FakeRunnerProvider(), inProcess: false,
  })
  const runner = createFakeRunnerCalls()
  w.deps.runnerCalls = runner.deps as RunnerCalls
  runner.onCall('workspaces:get', () => [{ id: 'engine-ws', rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('codebaseIndex:apiCalls', readServices)

  const now = new Date()
  const installation = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '77', 'shop', 'organization', 'selected', '{}'::jsonb, ${owner.userId}, ${now}, ${now})`
  const repositories: Record<string, string> = {}
  for (const [i, name] of Object.keys(SERVICES).entries()) {
    const id = (repositories[name] = Bun.randomUUIDv7())
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${id}, ${A}, ${installation}, 'github', ${`7700${i}`}, ${name}, 'main', true, ${`https://github.com/${name}`}, ${`https://github.com/${name}.git`}, ${now})`
  }
  const projectId = await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, x.sctx, x.ownerActor, { name: 'Shop', key: `S${prefix.toUpperCase()}`, description: 'IMP-4', visibility: 'private' })
      await putMember(tx, x.sctx, x.ownerActor, p.id, editor.userId, 'editor')
      for (const id of Object.values(repositories)) await connectRepository(tx, x.sctx, x.ownerActor, p.id, { gitRepositoryId: id })
      return p.id
    },
    { userId: owner.userId },
  )

  const registry = new JobRegistry()
  registerApiCallerJobs(registry, () => apiLookEnv(w.deps))
  const queue = createJobQueue(w.t.db)
  const ok = <T>(res: { status: number; body: T }, status = 200): T => {
    expect({ status: res.status, error: res.status === status ? null : res.body }).toEqual({ status, error: null })
    return res.body
  }

  let apis = 0
  const self: ApiWorld = {
    x,
    runner,
    projectId,
    repositories,
    async aSpec(name) {
      const res = ok(await x.call(owner, 'POST', `/spec-projects/${projectId}/specs`, { name, type: 'feature', flow: 'design-first' }), 201)
      const rows = (await w.t.admin`select kind, id from spec_documents where spec_id = ${res.id}`) as Array<{ kind: string; id: string }>
      return { specId: res.id as string, documents: Object.fromEntries(rows.map((r) => [r.kind, r.id])) }
    },
    async aContract(specId, text, name = 'orders.openapi.yaml') {
      return SpecContract.parse(ok(await x.call(owner, 'POST', `/specs/${specId}/contracts`, { name, text }), 201)).id
    },
    async replace(documentId, text) {
      const { revision } = (await x.call(owner, 'GET', `/documents/${documentId}`)).body
      ok(await x.call(owner, 'PUT', `/contracts/${documentId}/text`, { text, revision }))
    },
    async approveDesign(specId, who = owner) {
      const read = ok(await x.call(who, 'GET', `/specs/${specId}/approvals`)) as { phases: Array<{ phase: string; revision: number; contracts?: Array<{ documentId: string; revision: number }> }> }
      const design = read.phases.find((p) => p.phase === 'design')!
      return x.call(who, 'POST', `/specs/${specId}/phases/design/approve`, { revision: design.revision, ...(design.contracts ? { contracts: design.contracts.map(({ documentId, revision }) => ({ documentId, revision })) } : {}) })
    },
    async runs() {
      expect((await x.call(owner, 'POST', `/spec-projects/${projectId}/code-uses/start`)).status).toBe(202)
      const [row] = (await w.t.admin`select agent_workspace_id::text as id from spec_projects where id = ${projectId}`) as Array<{ id: string }>
      await w.t.admin`update workspaces set state = 'running', desired_state = 'running' where id = ${row!.id}`
      return row!.id
    },
    async work(attempt = 1) {
      await w.t.admin`update jobs set run_at = now() where kind = ${API_LOOK_JOB} and status in ('queued', 'failed')`
      const out: Array<Error | null> = []
      for (const job of await queue.claim('api-test', [API_LOOK_JOB], 100, 60)) {
        const ctx: JobContext = { jobId: job.id, kind: API_LOOK_JOB, orgId: job.orgId, attempt, maxAttempts: job.maxAttempts, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
        try {
          await registry.get(API_LOOK_JOB)!.handler(job.payload, ctx)
          await queue.complete(job.id, 'api-test')
          out.push(null)
        } catch (err) {
          await w.t.admin`update jobs set status = 'queued', locked_by = null, locked_until = null where id = ${job.id}`
          out.push(err as Error)
        }
      }
      return out
    },
    async callers(documentId, who = owner) {
      return ApiCallers.parse(ok(await x.call(who, 'GET', `/contracts/${documentId}/callers`)))
    },
    async look(documentId, who = owner) {
      // 10 a minute are allowed
      w.clock.now += 10_000
      ok(await x.call(who, 'POST', `/contracts/${documentId}/callers/look`, {}), 204)
      expect((await self.callers(documentId)).looking).toMatchObject({ state: 'queued', wake: false })
      expect(await self.work()).toEqual([null])
      return self.callers(documentId)
    },
    async importLog(documentId, file, query = {}, who = owner) {
      w.clock.now += 3000
      const res = await w.fetch(`${BASE}/api/v1/orgs/${A}/contracts/${documentId}/callers/logs?${new URLSearchParams(query)}`, {
        method: 'POST',
        headers: { ...(who ? authHeaders(who, new URL(BASE).origin) : {}), 'content-type': 'text/csv' },
        body: file as string,
      })
      return { status: res.status, body: await res.json() }
    },
    async compare(documentId, base = 'last', who = owner) {
      return ContractComparisonResult.parse(ok(await x.call(who, 'GET', `/contracts/${documentId}/compare?base=${base}`)))
    },
    async anApi(text = shopApi(), name = `orders-${++apis}.openapi.yaml`) {
      const { specId } = await self.aSpec(name)
      return { specId, name, id: await self.aContract(specId, text, name) }
    },
    async nextOf(name, text) {
      const { specId } = await self.aSpec(`${name} again ${++apis}`)
      return { specId, name, id: await self.aContract(specId, text, name) }
    },
    async audit(documentId) {
      const rows = (await w.t.admin`select action from audit_events where action like 'specs.api_callers.%' and target_id = ${documentId} order by occurred_at, id`) as Array<{ action: string }>
      return rows.map((r) => r.action.slice('specs.api_callers.'.length))
    },
    async closeWithout(secrets) {
      const kept = (
        (await w.t.admin`
          select details::text as t from audit_events where action like 'specs.api_callers.%' union all select data::text from spec_activity where verb like 'specs.api_callers.%'
          union all select payload::text from jobs where kind like 'specs.%'`) as Array<{ t: string }>
      ).map((r) => r.t)
      const logs = w.logs().map((e) => JSON.stringify(e))
      await x.close()
      expect(kept.length).toBeGreaterThan(10)
      expect(logs.length).toBeGreaterThan(0)
      const all = [...kept, ...logs].join('\n').toLowerCase()
      for (const secret of secrets) expect(all).not.toContain(secret.toLowerCase())
    },
  }
  return self
}

/** `GET /orders/{orderId}: src/api/orders.ts:2`. */
export const places = (c: Pick<ApiCallers, 'routes' | 'inside'>) => c.inside.map((i) => `${c.routes[i.route]!.id} ${i.repository} ${i.file}:${i.line}`)
export const touchedBy = (c: ApiChangeCallers | null) => c?.changes.map((t) => ({ reach: t.reach, inside: t.inside, maybe: t.maybe, outside: t.outside, calls: t.calls.map((i) => `${i.isTouched} ${i.repository}`) }))
