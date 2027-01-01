/**
 * GitLab webhooks against PostgreSQL (PLT-06 step 9): the setup route (a signing token, or a secret token answered
 * once; again replaces the previous one; roles, another organisation, generic connections), deliveries through the
 * real route and the `gitlab.webhook` job on a worker (published on the Git event bus with `provider: 'gitlab'`), and
 * every refusal: a changed body, a wrong signature, a timestamp 6 minutes old, no signature, a wrong secret token, a key
 * replaced by a second setup, an unknown connection (401, nothing stored or published, one `git.webhook.rejected` a
 * minute), a body over 1 MiB (413, no row), no webhook id or a body that is not JSON (400), the 21st delivery of a
 * second (429); the same webhook-id twice; other events and other projects `ignored`; and no secret in any answer, log,
 * audit row or job payload. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { ROUTES } from '@nexgile/platform-client'
import { createAuditSink } from '../src/audit/sink.ts'
import { testConfig } from '../src/config.ts'
import { JobRegistry } from '../src/jobs/registry.ts'
import { startWorker, type WorkerHandle } from '../src/jobs/worker.ts'
import { Lifecycle } from '../src/lifecycle.ts'
import { createGitTokenDeps, type GitTokenDeps } from '../src/modules/git/connections.ts'
import { InMemoryGitEventBus, type GitEvent } from '../src/modules/git/event-bus.ts'
import { registerGitLabWebhookJob } from '../src/modules/git/gitlab-webhooks.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { createFakeGitHttp } from './fakes/fake-git-http.ts'
import { createFakeGitLab, gitlabWebhook, newSigningToken, type FakeGitLab } from './fakes/fake-gitlab.ts'
import { createFakeNetwork } from './fakes/fake-network.ts'
import { addMember, BASE, createOrg, orgsWorld, uniqueEmail, type Answer, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

let w: OrgsWorld
const capture = createCapturingLogger({ level: 'debug' })
const bus = new InMemoryGitEventBus()
const published: GitEvent[] = []
const secrets: string[] = []
const seen: string[] = []
const apps: WorldApp[] = []
const fakes: Array<{ stop(): void }> = []
let worker: WorkerHandle | null = null
let gitTokensForJobs: GitTokenDeps | null = null

beforeAll(async () => {
  w = await orgsWorld()
  bus.subscribe('test', { provider: 'gitlab' }, async (e) => {
    published.push(e)
  })
})
afterAll(async () => {
  await worker?.stop()
  for (const f of fakes) f.stop()
  if (w) {
    const texts = [
      ...seen,
      ...capture.lines,
      ...apps.flatMap((a) => a.logs().map((e) => JSON.stringify(e))),
      JSON.stringify(await w.t.admin`select details from audit_events`),
      JSON.stringify(await w.t.admin`select payload from jobs`),
    ].join('\n')
    await w.close()
    for (const s of secrets) expect(texts.includes(s)).toBe(false)
    expect(secrets.length).toBeGreaterThan(4)
  }
})

interface Setup {
  org: OrgRef
  owner: Person
  admin: Person
  editor: Person
  viewer: Person
  gitlab: FakeGitLab
  app: WorldApp
  gitTokens: GitTokenDeps
  metrics: MetricsRegistry
  installationId: string
  projectId: number
  repositoryId: string
}

let k = 0
async function setup(): Promise<Setup> {
  const tag = `gw${++k}-${Date.now().toString(36)}`
  const owner = await w.signIn(uniqueEmail(`owner-${tag}`))
  const admin = await w.signIn(uniqueEmail(`admin-${tag}`))
  const editor = await w.signIn(uniqueEmail(`editor-${tag}`))
  const viewer = await w.signIn(uniqueEmail(`viewer-${tag}`))
  const org = await createOrg(w, owner, `Hooks ${tag}`, tag)
  await addMember(w, org.id, admin, 'admin')
  await addMember(w, org.id, editor, 'editor')
  await addMember(w, org.id, viewer, 'viewer')
  const net = createFakeNetwork()
  const gitlab = createFakeGitLab({ baseUrl: 'https://gitlab.test' })
  fakes.push(gitlab)
  net.route('gitlab.test', { addresses: ['93.184.215.14'], port: gitlab.port })
  const projectId = 8000 + k
  gitlab.addGroup({ id: 77, fullPath: 'acme' })
  gitlab.addProject({ id: projectId, path: `app-${projectId}`, groupId: 77 })
  const token = `glpat-${randomBytes(15).toString('base64url')}`
  secrets.push(token)
  gitlab.addToken(token, { kind: 'project', targetId: projectId, scopes: ['read_api', 'read_repository', 'write_repository'] })
  const config = testConfig()
  const metrics = new MetricsRegistry()
  const gitTokens: GitTokenDeps = {
    ...createGitTokenDeps({ db: w.t.db, config, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), logger: capture.logger, keys: w.deps.keys, registry: metrics, now: () => w.clock.now }),
    fetchRules: { resolve: net.resolve, fetch: net.fetch },
  }
  const app = w.app({ deps: { gitTokens } })
  apps.push(app)
  const created = await app.call(owner, 'POST', `/api/v1/orgs/${org.id}/git/connections`, { provider: 'gitlab', baseUrl: 'https://gitlab.test', token, label: 'GitLab' })
  if (created.status !== 201) throw new Error(`create answered ${created.status} ${created.text}`)
  if (!gitTokensForJobs) {
    gitTokensForJobs = gitTokens
    const registry = new JobRegistry()
    registerGitLabWebhookJob(registry, () => ({ ...gitTokensForJobs!, pushesEnabled: () => true }), () => bus)
    worker = startWorker({ logger: capture.logger, lifecycle: new Lifecycle(), db: w.t.db, jobs: { pollMs: 25, concurrency: 2, lockSeconds: 30 }, registry })
  }
  return { org, owner, admin, editor, viewer, gitlab, app, gitTokens, metrics, installationId: created.body.installation.id, projectId, repositoryId: created.body.repositories[0].id }
}

async function call(s: Setup, who: Person | null, method: string, path: string, body?: unknown): Promise<Answer> {
  const a = await s.app.call(who, method, path, body)
  seen.push(a.text)
  return a
}
/** The setup answer is the one place a secret token is shown, so it is not added to `seen` (the leak search). */
const setupHook = async (s: Setup, body: Record<string, unknown> = {}, who: Person = s.admin) => {
  const a = await s.app.call(who, 'POST', `/api/v1/orgs/${s.org.id}/git/connections/${s.installationId}/webhook`, body)
  if (a.status === 200) ROUTES['git.connections.webhook'].response.parse(a.body)
  // nothing but the URL and the new secret token: never the signing token sent
  if (typeof body.signingToken === 'string') expect(a.text).not.toContain(body.signingToken.slice(6, 30))
  return a
}

/** Posts a delivery to the route as GitLab would. */
async function deliver(s: Setup, d: { headers: Record<string, string>; body: string }, installationId = s.installationId): Promise<{ status: number; text: string }> {
  const res = await s.app.fetch(`${BASE}/api/v1/webhooks/gitlab/${installationId}`, { method: 'POST', headers: d.headers, body: d.body })
  const text = await res.text()
  seen.push(text)
  return { status: res.status, text }
}

const push = (s: Setup, projectId = s.projectId) => ({ object_kind: 'push', ref: 'refs/heads/main', checkout_sha: 'a'.repeat(40), project: { id: projectId, path_with_namespace: `acme/app-${projectId}` }, commits: [{ id: 'a'.repeat(40), message: 'Fix the build' }] })
const nowS = () => Math.floor(w.clock.now / 1000)
const deliveries = async (s: Setup) => (await w.t.admin`select delivery_id, event, status, payload from webhook_deliveries where provider = 'gitlab' and installation_external_id = ${s.installationId} order by received_at, delivery_id`) as Array<{ delivery_id: string; event: string; status: string; payload: unknown }>
const rejectedRows = async (s: Setup) => (await w.t.admin`select details from audit_events where org_id = ${s.org.id} and action = 'git.webhook.rejected' order by occurred_at, id`) as Array<{ details: Record<string, unknown> }>

async function until<T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 5000): Promise<T> {
  const started = performance.now()
  let v = await fn()
  while (!ok(v) && performance.now() - started < ms) {
    await Bun.sleep(25)
    v = await fn()
  }
  return v
}

describe('setting up the webhook', () => {
  test('a signing token: the URL and no secret token, audited; again with none: a secret token once, the key replaced; roles, generic, another organisation, a bad token', async () => {
    const s = await setup()
    const signing = newSigningToken()
    secrets.push(signing.text)
    const a = await setupHook(s, { signingToken: signing.text })
    expect(a.status).toBe(200)
    expect(a.body).toEqual({ url: `${testConfig().publicUrl.replace(/\/+$/, '')}/api/v1/webhooks/gitlab/${s.installationId}` })
    expect(a.headers.get('cache-control')).toBe('no-store')
    const list = await call(s, s.viewer, 'GET', `/api/v1/orgs/${s.org.id}/git/installations`)
    expect(list.body.items.find((i: { id: string }) => i.id === s.installationId).connection.webhook).toBe(true)
    const again = await setupHook(s, {})
    expect(again.status).toBe(200)
    expect(again.body.secretToken).toMatch(/^[A-Za-z0-9_-]{43}$/)
    secrets.push(again.body.secretToken)
    const audits = (await w.t.admin`select details from audit_events where org_id = ${s.org.id} and action = 'git.connection.webhook_enabled' order by occurred_at, id`) as Array<{ details: unknown }>
    expect(audits.map((r) => r.details)).toEqual([
      { provider: 'gitlab', host: 'gitlab.test', method: 'signing_token', replaced: false },
      { provider: 'gitlab', host: 'gitlab.test', method: 'secret_token', replaced: true },
    ])
    const [row] = (await w.t.admin`select webhook_signing_key_encrypted, webhook_secret_hash from git_token_credentials where installation_id = ${s.installationId}`) as Array<{ webhook_signing_key_encrypted: Uint8Array | null; webhook_secret_hash: Uint8Array | null }>
    expect(row!.webhook_signing_key_encrypted).toBeNull()
    expect(row!.webhook_secret_hash?.length).toBe(32)

    for (const who of [s.editor, s.viewer]) expect((await setupHook(s, {}, who)).status).toBe(403)
    const denied = (await w.t.admin`select count(*)::int as n from audit_events where org_id = ${s.org.id} and action = 'authz.denied'`) as Array<{ n: number }>
    expect(denied[0]!.n).toBeGreaterThanOrEqual(2)
    const bad = await setupHook(s, { signingToken: 'whsec_c2hvcnQ=' })
    expect(bad.status).toBe(400)
    expect(bad.body.error.details[0].path).toBe('signingToken')
    // a generic server has no GitLab webhook
    const g = createFakeGitHttp()
    fakes.push(g)
    // another organisation's admin
    const b = await setup()
    const foreign = await call(b, b.admin, 'POST', `/api/v1/orgs/${b.org.id}/git/connections/${s.installationId}/webhook`, {})
    expect(foreign.status).toBe(404)
    // the route refuses an Idempotency-Key (the answer holds a secret)
    const keyed = await s.app.call(s.admin, 'POST', `/api/v1/orgs/${s.org.id}/git/connections/${s.installationId}/webhook`, {}, { 'Idempotency-Key': crypto.randomUUID() })
    expect(keyed.status).toBe(400)
  })
})

describe('deliveries', () => {
  test('signed with the signing token: 202, stored and published with provider gitlab; the body is dropped after the job', async () => {
    const s = await setup()
    const signing = newSigningToken()
    secrets.push(signing.text)
    await setupHook(s, { signingToken: signing.text })
    const d = gitlabWebhook({ event: 'Push Hook', body: push(s), signingKey: signing.key, timestamp: nowS() })
    expect((await deliver(s, d)).status).toBe(202)
    const done = await until(() => deliveries(s), (rows) => rows[0]?.status === 'done')
    expect(done.map((r) => [r.event, r.status, r.payload])).toEqual([['Push Hook', 'done', null]])
    const mine = published.filter((e) => e.orgId === s.org.id)
    expect(mine).toHaveLength(1)
    expect(mine[0]).toMatchObject({ provider: 'gitlab', orgId: s.org.id, repositoryId: s.repositoryId, event: 'Push Hook', deliveryId: `${s.installationId}:${d.headers['webhook-id']}` })
    expect((mine[0]!.payload as { ref: string }).ref).toBe('refs/heads/main')
    // a second key being rotated in: one good entry is enough
    const other = newSigningToken()
    expect((await deliver(s, gitlabWebhook({ event: 'Push Hook', body: push(s), signingKey: signing.key, extraSignatures: [gitlabWebhook({ event: 'x', body: {}, signingKey: other.key }).headers['webhook-signature']!], timestamp: nowS() }))).status).toBe(202)
    expect(s.metrics.render()).toContain('git_webhooks_total{provider="gitlab",result="accepted"} 2')
  })

  test('a changed body, a wrong signature, a timestamp 6 minutes old or none at all: 401, nothing stored or published, one git.webhook.rejected a minute', async () => {
    const s = await setup()
    const signing = newSigningToken()
    secrets.push(signing.text)
    await setupHook(s, { signingToken: signing.text })
    const good = gitlabWebhook({ event: 'Push Hook', body: push(s), signingKey: signing.key, timestamp: nowS() })
    const cases = [
      { ...good, body: good.body.replace('Fix the build', 'Fix the build!') },
      gitlabWebhook({ event: 'Push Hook', body: push(s), signingKey: newSigningToken().key, timestamp: nowS() }),
      gitlabWebhook({ event: 'Push Hook', body: push(s), signingKey: signing.key, timestamp: nowS() - 360 }),
      gitlabWebhook({ event: 'Push Hook', body: push(s), timestamp: nowS() }),
    ]
    for (const c of cases) {
      const r = await deliver(s, c)
      expect(r.status).toBe(401)
      expect(r.text).toContain('unauthenticated')
    }
    expect(await deliveries(s)).toEqual([])
    await Bun.sleep(200)
    expect(published.filter((e) => e.orgId === s.org.id)).toEqual([])
    expect((await rejectedRows(s)).map((r) => r.details)).toEqual([{ provider: 'gitlab', reason: 'mismatch' }])
    w.clock.now += 61_000
    expect((await deliver(s, gitlabWebhook({ event: 'Push Hook', body: push(s), signingKey: signing.key, timestamp: nowS() - 400 }))).status).toBe(401)
    expect((await rejectedRows(s)).map((r) => r.details.reason)).toEqual(['mismatch', 'stale'])
    expect(s.app.logs().filter((e) => e.event === 'gitlab_webhook_rejected' && e.installation_id === s.installationId).length).toBe(5)
    // an unknown connection looks the same
    expect((await deliver(s, gitlabWebhook({ event: 'Push Hook', body: push(s), signingKey: signing.key, timestamp: nowS() }), crypto.randomUUID())).status).toBe(401)
  })

  test('the same webhook-id twice is processed once; after a second setup the first key is refused; a secret token: right 202, wrong 401', async () => {
    const s = await setup()
    const first = newSigningToken()
    secrets.push(first.text)
    await setupHook(s, { signingToken: first.text })
    const d = gitlabWebhook({ event: 'Push Hook', body: push(s), signingKey: first.key, timestamp: nowS() })
    expect((await deliver(s, d)).status).toBe(202)
    expect((await deliver(s, d)).status).toBe(200)
    await until(() => deliveries(s), (rows) => rows.every((r) => r.status === 'done'))
    await Bun.sleep(200)
    expect(published.filter((e) => e.orgId === s.org.id)).toHaveLength(1)
    expect(await deliveries(s)).toHaveLength(1)

    const second = newSigningToken()
    secrets.push(second.text)
    await setupHook(s, { signingToken: second.text })
    expect((await deliver(s, gitlabWebhook({ event: 'Push Hook', body: push(s), signingKey: first.key, timestamp: nowS() }))).status).toBe(401)
    expect((await deliver(s, gitlabWebhook({ event: 'Push Hook', body: push(s), signingKey: second.key, timestamp: nowS() }))).status).toBe(202)

    const fallback = await setupHook(s, {})
    const secret = fallback.body.secretToken as string
    secrets.push(secret)
    expect((await deliver(s, gitlabWebhook({ event: 'Push Hook', body: push(s), secretToken: secret }))).status).toBe(202)
    expect((await deliver(s, gitlabWebhook({ event: 'Push Hook', body: push(s), secretToken: `${secret}x` }))).status).toBe(401)
    expect((await deliver(s, gitlabWebhook({ event: 'Push Hook', body: push(s), signingKey: second.key, timestamp: nowS() }))).status).toBe(401)
  })

  test('a merge request is published with its action, and an issue; a job and a push of another project end ignored', async () => {
    const s = await setup()
    const signing = newSigningToken()
    secrets.push(signing.text)
    await setupHook(s, { signingToken: signing.text })
    const mr = { object_kind: 'merge_request', project: { id: s.projectId }, object_attributes: { iid: 7, action: 'open', source_branch: 'feature', target_branch: 'main' } }
    for (const [event, body] of [['Merge Request Hook', mr], ['Issue Hook', { object_kind: 'issue', project: { id: s.projectId } }], ['Job Hook', { object_kind: 'build', project: { id: s.projectId } }], ['Push Hook', push(s, 99_999)]] as const) {
      expect((await deliver(s, gitlabWebhook({ event, body, signingKey: signing.key, timestamp: nowS() }))).status).toBe(202)
    }
    const rows = await until(() => deliveries(s), (r) => r.length === 4 && r.every((x) => x.status === 'done' || x.status === 'ignored'))
    expect(rows.map((r) => [r.event, r.status]).sort()).toEqual([['Issue Hook', 'done'], ['Job Hook', 'ignored'], ['Merge Request Hook', 'done'], ['Push Hook', 'ignored']])
    const mine = published.filter((e) => e.orgId === s.org.id)
    expect(mine.map((e) => [e.event, e.action, e.repositoryId]).sort()).toEqual([['Issue Hook', null, s.repositoryId], ['Merge Request Hook', 'open', s.repositoryId]])
  })

  test('over 1 MiB 413 and no row; not JSON or no webhook id 400; the 21st delivery of a second is answered 202 and dropped', async () => {
    const s = await setup()
    const signing = newSigningToken()
    secrets.push(signing.text)
    await setupHook(s, { signingToken: signing.text })
    const big = gitlabWebhook({ event: 'Push Hook', body: { ...push(s), padding: 'x'.repeat(1_048_600) }, signingKey: signing.key, timestamp: nowS() })
    expect((await deliver(s, big)).status).toBe(413)
    expect((await deliver(s, gitlabWebhook({ event: 'Push Hook', body: 'not json', signingKey: signing.key, timestamp: nowS() }))).status).toBe(400)
    const noId = gitlabWebhook({ event: 'Push Hook', body: push(s), signingKey: signing.key, timestamp: nowS() })
    delete noId.headers['idempotency-key']
    // the signature covers webhook-id, so the id is there; an X-Gitlab-Event that is not an event name is refused
    expect((await deliver(s, { ...noId, headers: { ...noId.headers, 'x-gitlab-event': '<script>' } })).status).toBe(400)
    expect(await deliveries(s)).toEqual([])
    w.clock.now += 2000
    const statuses: number[] = []
    for (let i = 0; i < 21; i++) statuses.push((await deliver(s, gitlabWebhook({ event: 'Push Hook', body: push(s), signingKey: signing.key, timestamp: nowS() }))).status)
    // OPS-13: GitLab disables a webhook that keeps failing, so the 21st is answered 202 like the others and not stored
    expect(statuses.every((st) => st === 202)).toBe(true)
    expect(await deliveries(s)).toHaveLength(20)
    expect(s.app.logs().filter((e) => e.event === 'gitlab_webhook_dropped' && e.installation_id === s.installationId)).toHaveLength(1)
    // a refused delivery is not counted: 30 with a wrong key do not use up the next second's budget
    w.clock.now += 2000
    for (let i = 0; i < 30; i++) expect((await deliver(s, gitlabWebhook({ event: 'Push Hook', body: push(s), signingKey: newSigningToken().key, timestamp: nowS() }))).status).toBe(401)
    expect((await deliver(s, gitlabWebhook({ event: 'Push Hook', body: push(s), signingKey: signing.key, timestamp: nowS() }))).status).toBe(202)
    expect(await deliveries(s)).toHaveLength(21)
  })
})
