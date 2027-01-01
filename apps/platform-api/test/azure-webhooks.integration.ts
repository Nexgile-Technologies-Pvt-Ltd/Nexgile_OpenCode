/**
 * Azure DevOps' service hooks against PostgreSQL and the made-up Azure DevOps (RPO-3.3, #972): the setup route (a password
 * shown once, again replaces it; roles, another organisation, the kill switch), events through the real route and the
 * `azure_devops.webhook` job on a worker (published on the Git event bus with `provider: 'azure_devops'`), and every
 * refusal: a wrong password, none, another scheme, the header of our own that people could see, a password replaced by a
 * second setup, an unknown connection (401, nothing stored or published, one `git.webhook.rejected` a minute), a body over
 * 5 MiB (413), no id or a body that is not JSON (400), the 21st event of a second (202 and dropped); the same event twice; a
 * push of 60 branches and tags; events of other repositories, other events and the web page's "Test"; the switch; and no
 * secret, name, title or message of an event in any answer, log, audit row, job or delivery.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes, randomUUID } from 'node:crypto'
import { ROUTES } from '@nexgile/platform-client'
import { createAuditSink } from '../src/audit/sink.ts'
import { testConfig } from '../src/config.ts'
import { JobRegistry } from '../src/jobs/registry.ts'
import { startWorker, type WorkerHandle } from '../src/jobs/worker.ts'
import { Lifecycle } from '../src/lifecycle.ts'
import { REFS_MAX } from '../src/modules/git/ref-updates.ts'
import { registerAzureWebhookJob } from '../src/modules/git/azure-devops/webhooks.ts'
import { createGitTokenDeps, type GitTokenDeps } from '../src/modules/git/connections.ts'
import { InMemoryGitEventBus, type GitEvent } from '../src/modules/git/event-bus.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { azureDelivery, azurePullRequestEvent, azurePushEvent, type AzureDelivery } from './fakes/azure-webhook.ts'
import { createFakeAzureDevOps, DEVOPS_HOST, ENTITLEMENTS_HOST, LOGIN_HOST, type FakeAzureOrganisation, type FakeAzureRepository } from './fakes/fake-azure-devops.ts'
import { createFakeNetwork } from './fakes/fake-network.ts'
import { serveSources, type SourceServer } from './fakes/source-server.ts'
import { addMember, BASE, createOrg, orgsWorld, uniqueEmail, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

let w: OrgsWorld
const capture = createCapturingLogger({ level: 'debug' })
const bus = new InMemoryGitEventBus()
const published: GitEvent[] = []
const secrets: string[] = []
const seen: string[] = []
const apps: WorldApp[] = []
const servers: SourceServer[] = []
/** Organisations whose kill switch is off. */
const off = new Set<string>()
let worker: WorkerHandle | null = null

beforeAll(async () => {
  w = await orgsWorld()
  bus.subscribe('test', { provider: 'azure_devops' }, async (e) => void published.push(e))
})
afterAll(async () => {
  await worker?.stop()
  for (const s of servers) await s.stop()
  if (!w) return
  const texts = [
    ...seen,
    ...capture.lines,
    ...apps.flatMap((a) => a.logs().map((e) => JSON.stringify(e))),
    JSON.stringify(published),
    JSON.stringify(await w.t.admin`select details from audit_events`),
    JSON.stringify(await w.t.admin`select payload from jobs`),
    JSON.stringify(await w.t.admin`select payload, last_error from webhook_deliveries`),
  ].join('\n')
  await w.close()
  for (const s of secrets) expect(texts.includes(s)).toBe(false)
  expect(secrets.length).toBeGreaterThan(8)
  // what an event says of people and their work is not kept anywhere
  for (const word of ['Paula', 'paula.pusher', 'secret plan', 'secret title', 'secret description']) expect(texts).not.toContain(word)
})

interface Setup {
  org: OrgRef
  owner: Person
  admin: Person
  editor: Person
  viewer: Person
  contoso: FakeAzureOrganisation
  app: WorldApp
  metrics: MetricsRegistry
  installationId: string
  web: FakeAzureRepository
  repositoryId: string
}

let k = 0
async function setup(): Promise<Setup> {
  const tag = `aw${++k}-${Date.now().toString(36)}`
  const [owner, admin, editor, viewer] = [await w.signIn(uniqueEmail(`owner-${tag}`)), await w.signIn(uniqueEmail(`admin-${tag}`)), await w.signIn(uniqueEmail(`editor-${tag}`)), await w.signIn(uniqueEmail(`viewer-${tag}`))]
  const org = await createOrg(w, owner, `Hooks ${tag}`, tag)
  await addMember(w, org.id, admin, 'admin')
  await addMember(w, org.id, editor, 'editor')
  await addMember(w, org.id, viewer, 'viewer')
  const net = createFakeNetwork()
  const fake = createFakeAzureDevOps({ now: () => w.clock.now })
  const server = await serveSources([fake], { now: () => w.clock.now })
  servers.push(server)
  for (const host of [DEVOPS_HOST, ENTITLEMENTS_HOST, LOGIN_HOST]) net.route(host, { addresses: ['13.107.42.20'], port: server.port })
  const contoso = fake.organisation('contoso')
  contoso.project('Rückgaben & Zahlung')
  const web = contoso.repository('Rückgaben & Zahlung', 'Web Shop')
  const token = `made-up-${randomBytes(18).toString('base64url')}`
  secrets.push(token)
  contoso.user('nexgile@contoso.test', { projects: { 'Rückgaben & Zahlung': 'contributor' } })
  contoso.token(token, { person: 'nexgile@contoso.test' })
  const metrics = new MetricsRegistry()
  const gitTokens: GitTokenDeps = {
    ...createGitTokenDeps({ db: w.t.db, config: testConfig(), auditSink: createAuditSink({ db: w.t.db, env: 'test' }), logger: capture.logger, keys: w.deps.keys, registry: metrics, now: () => w.clock.now, azureEnabled: (orgId) => !off.has(orgId) }),
    fetchRules: { resolve: net.resolve, fetch: net.fetch },
  }
  const app = w.app({ deps: { gitTokens } })
  apps.push(app)
  const created = await app.call(owner, 'POST', `/api/v1/orgs/${org.id}/git/connections`, { provider: 'azure_devops', baseUrl: 'https://dev.azure.com/contoso', signIn: { method: 'token', token }, label: 'Contoso' })
  if (created.status !== 201) throw new Error(`create answered ${created.status} ${created.text}`)
  if (!worker) {
    const registry = new JobRegistry()
    registerAzureWebhookJob(registry, () => ({ db: w.t.db, enabled: (orgId) => !off.has(orgId) }), () => bus)
    worker = startWorker({ logger: capture.logger, lifecycle: new Lifecycle(), db: w.t.db, jobs: { pollMs: 25, concurrency: 2, lockSeconds: 30 }, registry })
  }
  return { org, owner, admin, editor, viewer, contoso, app, metrics, installationId: created.body.installation.id, web, repositoryId: created.body.repositories[0].id }
}

/** The setup answer is the one place the password is shown, so it is not added to `seen` (the search at the end). */
async function setupHook(s: Setup, who: Person = s.admin, body: Record<string, unknown> = {}) {
  const a = await s.app.call(who, 'POST', `/api/v1/orgs/${s.org.id}/git/connections/${s.installationId}/webhook`, body)
  if (a.status === 200) {
    ROUTES['git.connections.webhook'].response.parse(a.body)
    secrets.push(a.body.secretToken)
  }
  return a
}
const passwordOf = async (s: Setup): Promise<string> => (await setupHook(s)).body.secretToken as string

async function deliver(s: Setup, d: AzureDelivery, installationId = s.installationId): Promise<{ status: number; text: string }> {
  // each event a moment after the one before, as their rows are read in that order
  w.clock.now += 1
  const res = await s.app.fetch(`${BASE}/api/v1/webhooks/azure-devops/${installationId}`, { method: 'POST', headers: d.headers, body: d.body })
  const text = await res.text()
  seen.push(text)
  return { status: res.status, text }
}

const [A, B, C] = ['a', 'b', 'c'].map((c) => c.repeat(40)) as [string, string, string]
const push = (s: Setup, over: { id?: string; before?: string; after?: string } = {}) => azurePushEvent(s.web, [{ name: 'refs/heads/main', before: over.before ?? A, after: over.after ?? B }], over.id)
interface Row { delivery_id: string; event: string; action: string | null; status: string; payload: unknown }
const deliveries = async (s: Setup) => (await w.t.admin`select delivery_id, event, action, status, payload from webhook_deliveries where provider = 'azure_devops' and installation_external_id = ${s.installationId} order by received_at, delivery_id`) as Row[]
const rejectedRows = async (s: Setup) => (await w.t.admin`select details from audit_events where org_id = ${s.org.id} and action = 'git.webhook.rejected' order by occurred_at, id`) as Array<{ details: Record<string, unknown> }>
const mine = (s: Setup) => published.filter((e) => e.orgId === s.org.id)
const finished = (rows: Row[]) => rows.length > 0 && rows.every((r) => r.status === 'done' || r.status === 'ignored')

async function until<T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 5000): Promise<T> {
  const started = performance.now()
  let v = await fn()
  while (!ok(v) && performance.now() - started < ms) {
    await Bun.sleep(25)
    v = await fn()
  }
  return v
}

describe('setting up the service hooks', () => {
  test('the address, the user name and the password, shown once and stored as a hash; again replaces it; roles, another organisation, a signing token, the switch', async () => {
    const s = await setup()
    const a = await setupHook(s)
    expect(a.status).toBe(200)
    expect(a.body).toEqual({ url: `${testConfig().publicUrl.replace(/\/+$/, '')}/api/v1/webhooks/azure-devops/${s.installationId}`, username: 'nexgile', secretToken: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) })
    expect(a.headers.get('cache-control')).toBe('no-store')
    const list = await s.app.call(s.viewer, 'GET', `/api/v1/orgs/${s.org.id}/git/installations`)
    seen.push(list.text)
    expect(list.body.items[0].connection.webhook).toBe(true)
    const [row] = (await w.t.admin`select webhook_signing_key_encrypted as key, webhook_secret_hash as hash from git_token_credentials where installation_id = ${s.installationId}`) as Array<{ key: Uint8Array | null; hash: Uint8Array }>
    expect([row!.key, row!.hash.length]).toEqual([null, 32])

    const again = await setupHook(s, s.owner)
    expect(again.body.secretToken).not.toBe(a.body.secretToken)
    expect((await deliver(s, azureDelivery(a.body.secretToken, push(s)))).status).toBe(401)
    expect((await deliver(s, azureDelivery(again.body.secretToken, push(s)))).status).toBe(202)
    const audits = (await w.t.admin`select details from audit_events where org_id = ${s.org.id} and action = 'git.connection.webhook_enabled' order by occurred_at, id`) as Array<{ details: unknown }>
    expect(audits.map((r) => r.details)).toEqual([
      { provider: 'azure_devops', host: 'dev.azure.com', method: 'secret_token', replaced: false },
      { provider: 'azure_devops', host: 'dev.azure.com', method: 'secret_token', replaced: true },
    ])

    for (const who of [s.editor, s.viewer]) expect((await setupHook(s, who)).status).toBe(403)
    const b = await setup()
    expect((await b.app.call(b.admin, 'POST', `/api/v1/orgs/${b.org.id}/git/connections/${s.installationId}/webhook`, {})).status).toBe(404)
    // GitLab's signing token is nothing to Azure DevOps
    const signing = await setupHook(s, s.admin, { signingToken: `whsec_${Buffer.alloc(32, 7).toString('base64')}` })
    expect([signing.status, signing.body.error.details[0].path]).toEqual([400, 'signingToken'])
    off.add(s.org.id)
    const refused = await setupHook(s)
    expect([refused.status, refused.body.error.code]).toEqual([403, 'feature_disabled'])
    off.delete(s.org.id)
  })
})

describe('events', () => {
  test('a push: 202, stored without a word of it, published with its push; the answer to the same event again is 200 and nothing happens twice', async () => {
    const s = await setup()
    const password = await passwordOf(s)
    const id = randomUUID()
    const d = azureDelivery(password, push(s, { id }))
    expect((await deliver(s, d)).status).toBe(202)
    expect((await deliver(s, d)).status).toBe(200)
    const done = await until(() => deliveries(s), finished)
    expect(done.map((r) => [r.delivery_id, r.event, r.status, r.payload])).toEqual([[`${s.installationId}:${id}`, 'git.push', 'done', null]])
    await Bun.sleep(150)
    expect(mine(s)).toHaveLength(1)
    expect(mine(s)[0]).toMatchObject({
      provider: 'azure_devops', orgId: s.org.id, repositoryId: s.repositoryId, event: 'git.push', deliveryId: `${s.installationId}:${id}`,
      push: { branch: 'main', tag: null, change: 'updated', before: A, after: B, forced: null, complete: false, files: [], defaultBranch: 'main' },
    })
    // any user name is taken: people type what they like
    expect((await deliver(s, azureDelivery(password, push(s, { before: B, after: C }), 'someone else'))).status).toBe(202)
    expect((await deliver(s, azureDelivery(password, push(s, { before: B, after: C }), ''))).status).toBe(202)
    expect(s.metrics.render()).toContain('git_webhooks_total{provider="azure_devops",result="accepted"} 3')
  })

  test('a pull request: its number, its state, its branch and its commits, and nothing that a person wrote', async () => {
    const s = await setup()
    const password = await passwordOf(s)
    s.web.write('main', { 'a.txt': 'one\n' })
    s.web.write('feature/returns', { 'a.txt': 'two\n' })
    const pr = s.web.pullRequest({ source: 'feature/returns' })
    await deliver(s, azureDelivery(password, azurePullRequestEvent('created', s.web, pr)))
    await until(() => deliveries(s), finished)
    s.web.complete(pr.id, { deleteSource: true })
    await deliver(s, azureDelivery(password, azurePullRequestEvent('updated', s.web, pr)))
    const rows = await until(() => deliveries(s), (r) => r.length === 2 && finished(r))
    expect(rows.map((r) => [r.event, r.action, r.status])).toEqual([['git.pullrequest.created', 'active', 'done'], ['git.pullrequest.updated', 'completed', 'done']])
    const head = pr.iterations[0]!.head
    expect(mine(s).map((e) => [e.event, e.push, (e.payload as { pullRequest: unknown }).pullRequest])).toEqual([
      ['git.pullrequest.created', undefined, { number: pr.id, state: 'active', branch: 'feature/returns', target: 'main', headSha: head, mergeCommitSha: null }],
      ['git.pullrequest.updated', undefined, { number: pr.id, state: 'completed', branch: 'feature/returns', target: 'main', headSha: head, mergeCommitSha: pr.mergeCommit! }],
    ])
  })

  test('one push that moves 60 branches and tags: one event for each, the default branch first and never cut off', async () => {
    const s = await setup()
    const password = await passwordOf(s)
    const id = randomUUID()
    const refs = [
      ...Array.from({ length: 58 }, (_, n) => ({ name: `refs/heads/team/${n}`, before: null, after: B })),
      { name: 'refs/tags/v1', before: null, after: C },
      { name: 'refs/heads/main', before: A, after: C },
      { name: 'refs/notes/commits', before: A, after: C },
    ]
    expect((await deliver(s, azureDelivery(password, azurePushEvent(s.web, refs, id)))).status).toBe(202)
    await until(() => deliveries(s), finished)
    expect(mine(s)).toHaveLength(REFS_MAX)
    expect(mine(s)[0]!.push).toMatchObject({ branch: 'main', change: 'updated' })
    expect(mine(s)[1]!.push).toMatchObject({ branch: 'team/0', change: 'created', before: null })
    expect(new Set(mine(s).map((e) => e.deliveryId)).size).toBe(REFS_MAX)
    expect(mine(s)[1]!.deliveryId).toBe(`${s.installationId}:${id}:1`)
  })

  test('a wrong password, none, another scheme, a header of our own: 401, nothing stored or published, one git.webhook.rejected a minute; an unknown and a removed connection look the same', async () => {
    const s = await setup()
    // before it is set up, no password is the right one
    expect((await deliver(s, azureDelivery('', push(s)))).status).toBe(401)
    const password = await passwordOf(s)
    const body = JSON.stringify(push(s))
    const cases: AzureDelivery[] = [
      azureDelivery(`${password}x`, body),
      azureDelivery(password.slice(0, -1), body),
      azureDelivery(null, body),
      { headers: { ...azureDelivery(null, body).headers, authorization: `Bearer ${password}` }, body },
      { headers: { ...azureDelivery(null, body).headers, authorization: 'Basic %%%' }, body },
      { headers: { ...azureDelivery(null, body).headers, authorization: `Basic ${Buffer.from(password).toString('base64')}` }, body },
      { headers: { ...azureDelivery(null, body).headers, 'x-nexgile-token': password }, body },
      // the user name is not the password
      azureDelivery('nexgile', body, password),
    ]
    for (const c of cases) {
      const r = await deliver(s, c)
      expect([r.status, r.text.includes('unauthenticated')]).toEqual([401, true])
    }
    expect(await deliveries(s)).toEqual([])
    await Bun.sleep(150)
    expect(mine(s)).toEqual([])
    expect((await rejectedRows(s)).map((r) => r.details)).toEqual([{ provider: 'azure_devops', reason: 'not_set_up' }])
    w.clock.now += 61_000
    await deliver(s, cases[0]!)
    await deliver(s, cases[2]!)
    expect((await rejectedRows(s)).map((r) => r.details.reason)).toEqual(['not_set_up', 'mismatch'])

    const unknown = await deliver(s, azureDelivery(password, body), randomUUID())
    const wrong = await deliver(s, cases[0]!)
    expect(unknown.status).toBe(401)
    const without = (text: string) => text.replace(/"requestId":"[^"]*"/, '')
    expect(without(unknown.text)).toBe(without(wrong.text))
    expect((await deliver(s, azureDelivery(password, body), 'not-an-id')).status).toBe(400)
    // a GitLab connection's address does not take it either
    expect((await s.app.fetch(`${BASE}/api/v1/webhooks/gitlab/${s.installationId}`, { method: 'POST', headers: { ...azureDelivery(password, body).headers, 'x-gitlab-token': password, 'x-gitlab-event': 'Push Hook' }, body })).status).toBe(401)
    expect((await s.app.call(s.owner, 'DELETE', `/api/v1/orgs/${s.org.id}/git/installations/${s.installationId}`, { confirm: 'contoso' })).status).toBe(200)
    expect((await deliver(s, azureDelivery(password, body))).status).toBe(401)
  })

  test('over 5 MiB 413, and 401 first without the password; not JSON, no id, an id that is none: 400; what the platform does not read: 202 and no row', async () => {
    const s = await setup()
    const password = await passwordOf(s)
    const big = JSON.stringify({ ...push(s), padding: 'x'.repeat(5_242_900) })
    expect((await deliver(s, azureDelivery('wrong', big))).status).toBe(401)
    expect((await deliver(s, azureDelivery(password, big))).status).toBe(413)
    const { id: _id, ...noId } = push(s)
    for (const body of ['not json', '[]', '"text"', '', noId, { ...noId, id: '../../etc/passwd' }, { ...push(s), eventType: 7 }, { ...push(s), eventType: 'git push' }]) expect([body, (await deliver(s, azureDelivery(password, body))).status]).toEqual([body, 400])
    const made = push(s)
    const others: object[] = [
      { ...made, eventType: 'workitem.created' },
      { ...made, eventType: 'git.pullrequest.merged' },
      // the web page's Test, or "Resource details to send: Minimal"
      { ...made, resource: { pushId: 14 } },
      { ...made, resource: null },
      { ...made, resource: { ...made.resource, refUpdates: [] } },
      { ...made, resource: { ...made.resource, refUpdates: [{ name: 'refs/heads/main', oldObjectId: '0'.repeat(40), newObjectId: '0'.repeat(40) }, null, 7] } },
    ]
    for (const body of others) expect((await deliver(s, azureDelivery(password, body))).status).toBe(202)
    expect(await deliveries(s)).toEqual([])
    expect(s.app.logs().filter((e) => e.event === 'azure_devops_webhook_not_read')).toHaveLength(others.length)
    // a push just below the limit is read
    expect((await deliver(s, azureDelivery(password, JSON.stringify({ ...push(s), padding: 'x'.repeat(5_200_000) })))).status).toBe(202)
    expect((await until(() => deliveries(s), finished)).map((r) => r.status)).toEqual(['done'])
  })

  test('a repository that is not the connection\'s, one taken out, and another organisation\'s with the same id: ignored', async () => {
    const s = await setup()
    const password = await passwordOf(s)
    const other = await setup()
    expect(other.web.id).toBe(s.web.id)
    const stranger = s.contoso.repository('Rückgaben & Zahlung', 'not listed yet')
    await deliver(s, azureDelivery(password, azurePushEvent(stranger, [{ name: 'refs/heads/main', before: A, after: B }])))
    await w.t.admin`update repositories set removed_at = now() where id = ${s.repositoryId}`
    await deliver(s, azureDelivery(password, push(s)))
    const rows = await until(() => deliveries(s), (r) => r.length === 2 && finished(r))
    expect(rows.map((r) => r.status)).toEqual(['ignored', 'ignored'])
    expect([...mine(s), ...mine(other)]).toEqual([])
  })

  test('the 21st event of a second is answered 202 and dropped; refused ones are not counted', async () => {
    const s = await setup()
    const password = await passwordOf(s)
    w.clock.now += 2000
    for (let i = 0; i < 30; i++) expect((await deliver(s, azureDelivery('wrong', push(s)))).status).toBe(401)
    const statuses: number[] = []
    for (let i = 0; i < 21; i++) statuses.push((await deliver(s, azureDelivery(password, push(s)))).status)
    expect(new Set(statuses)).toEqual(new Set([202]))
    expect(await deliveries(s)).toHaveLength(20)
    expect(s.app.logs().filter((e) => e.event === 'azure_devops_webhook_dropped')).toHaveLength(1)
    w.clock.now += 2000
    expect((await deliver(s, azureDelivery(password, push(s)))).status).toBe(202)
    expect(await deliveries(s)).toHaveLength(21)
  })

  test('while the switch is off an event is taken, so that Azure DevOps keeps the subscription, and ends ignored', async () => {
    const s = await setup()
    const password = await passwordOf(s)
    off.add(s.org.id)
    expect((await deliver(s, azureDelivery(password, push(s)))).status).toBe(202)
    expect((await until(() => deliveries(s), finished)).map((r) => r.status)).toEqual(['ignored'])
    off.delete(s.org.id)
    expect((await deliver(s, azureDelivery(password, push(s)))).status).toBe(202)
    expect((await until(() => deliveries(s), (r) => r.length === 2 && finished(r))).map((r) => r.status)).toEqual(['ignored', 'done'])
    expect(mine(s)).toHaveLength(1)
  })
})
