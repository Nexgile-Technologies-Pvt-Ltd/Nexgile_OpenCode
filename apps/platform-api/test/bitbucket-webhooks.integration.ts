/**
 * Bitbucket Cloud's webhooks against PostgreSQL and the made-up Bitbucket (RPO-4, #973): the setup route (a secret shown
 * once, stored encrypted, again replaces it; roles, another organisation, the kill switch), events through the real route and
 * the `bitbucket.webhook` job on a worker (published on the Git event bus with `provider: 'bitbucket'`, a pull request's with
 * the whole ids of its commits), and every refusal: a signature of another secret or another body, none, the secret itself in a
 * header, a secret replaced by a second setup, an unknown connection (401, nothing stored or published, one
 * `git.webhook.rejected` a minute), a body over the limit (413), no id or a body that is not JSON (400), the 21st event of a
 * second (202 and dropped); the same event twice, and once more as a retry of Bitbucket's; a push of 60 branches and tags;
 * events of other repositories and other events; the switch; and no secret, name, title or message of an event in any answer,
 * log, audit row, job or delivery. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { BITBUCKET_WEBHOOK_MAX_BYTES, ROUTES } from '@nexgile/platform-client'
import { createAuditSink } from '../src/audit/sink.ts'
import { testConfig } from '../src/config.ts'
import { JobRegistry } from '../src/jobs/registry.ts'
import { startWorker, type WorkerHandle } from '../src/jobs/worker.ts'
import { Lifecycle } from '../src/lifecycle.ts'
import { registerBitbucketWebhookJob } from '../src/modules/git/bitbucket/webhooks.ts'
import { InMemoryGitEventBus, type GitEvent } from '../src/modules/git/event-bus.ts'
import { REFS_MAX } from '../src/modules/git/ref-updates.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { wholeCommitOf } from '../src/specs/repo-sync/hosts.ts'
import { bitbucketDelivery, type BitbucketDelivery } from './fakes/bitbucket-webhook.ts'
import type { FakeRefChange } from './fakes/fake-bitbucket-cloud.ts'
import { bitbucketWorld, type BitbucketWorld, type ConnectedBitbucketRepository } from './helpers/bitbucket.ts'
import { addMember, BASE, createOrg, orgsWorld, uniqueEmail, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let bb: BitbucketWorld
let worker: WorkerHandle
let app: WorldApp
const capture = createCapturingLogger({ level: 'debug' })
const bus = new InMemoryGitEventBus()
const published: GitEvent[] = []
/** The webhooks' secrets; the connections' tokens are in `bb.secrets`. */
const secrets: string[] = []
const seen: string[] = []

beforeAll(async () => {
  w = await orgsWorld()
  bb = await bitbucketWorld(w, { auditSink: createAuditSink({ db: w.t.db, env: 'test' }), logger: capture.logger })
  bus.subscribe('test', { provider: 'bitbucket' }, async (e) => void published.push(e))
  app = w.app({ deps: { gitTokens: bb.gitTokens } })
  const registry = new JobRegistry()
  registerBitbucketWebhookJob(registry, () => ({ ...bb.gitTokens, enabled: () => bb.enabled.on, wholeCommit: wholeCommitOf({ db: w.t.db, gitTokens: bb.gitTokens }) }), () => bus)
  worker = startWorker({ logger: capture.logger, lifecycle: new Lifecycle(), db: w.t.db, jobs: { pollMs: 25, concurrency: 2, lockSeconds: 30 }, registry })
}, 120_000)
afterAll(async () => {
  await worker?.stop()
  await bb?.stop()
  if (!w) return
  const texts = [
    ...seen,
    ...capture.lines,
    ...app.logs().map((e) => JSON.stringify(e)),
    JSON.stringify(published),
    JSON.stringify(await w.t.admin`select details from audit_events`),
    JSON.stringify(await w.t.admin`select payload from jobs`),
    JSON.stringify(await w.t.admin`select payload, last_error from webhook_deliveries`),
  ].join('\n')
  await w.close()
  for (const s of [...secrets, ...bb.secrets]) expect(texts.includes(s)).toBe(false)
  expect(secrets.length).toBeGreaterThan(8)
  // what an event says of people and their work is not kept anywhere
  for (const word of ['Paula', 'paula.pusher', 'secret plan', 'secret title', 'secret description']) expect(texts).not.toContain(word)
})

interface Setup extends ConnectedBitbucketRepository {
  org: OrgRef
  owner: Person
  admin: Person
  editor: Person
  viewer: Person
}

let k = 0
async function setup(): Promise<Setup> {
  const tag = `bw${++k}-${Date.now().toString(36)}`
  const [owner, admin, editor, viewer] = [await w.signIn(uniqueEmail(`owner-${tag}`)), await w.signIn(uniqueEmail(`admin-${tag}`)), await w.signIn(uniqueEmail(`editor-${tag}`)), await w.signIn(uniqueEmail(`viewer-${tag}`))]
  const org = await createOrg(w, owner, `Hooks ${tag}`, tag)
  await addMember(w, org.id, admin, 'admin')
  await addMember(w, org.id, editor, 'editor')
  await addMember(w, org.id, viewer, 'viewer')
  return { org, owner, admin, editor, viewer, ...(await bb.connect(app, owner, org.id)) }
}

/** The setup answer is the one place the secret is shown, so it is not added to `seen` (the search at the end). */
async function setupHook(s: Setup, who: Person = s.admin, body: Record<string, unknown> = {}) {
  const a = await app.call(who, 'POST', `/api/v1/orgs/${s.org.id}/git/connections/${s.installationId}/webhook`, body)
  if (a.status === 200) {
    ROUTES['git.connections.webhook'].response.parse(a.body)
    secrets.push(a.body.secretToken)
  }
  return a
}
const secretOf = async (s: Setup): Promise<string> => (await setupHook(s)).body.secretToken as string

async function deliver(s: Setup, d: BitbucketDelivery, installationId = s.installationId): Promise<{ status: number; text: string }> {
  // each event a moment after the one before, as their rows are read in that order
  w.clock.now += 1
  const res = await app.fetch(`${BASE}/api/v1/webhooks/bitbucket/${installationId}`, { method: 'POST', headers: d.headers, body: d.body })
  const text = await res.text()
  seen.push(text)
  return { status: res.status, text }
}

const [A, B, C] = ['a', 'b', 'c'].map((c) => c.repeat(40)) as [string, string, string]
const change = (over: Partial<FakeRefChange> = {}): FakeRefChange => ({ name: 'refs/heads/main', before: A, after: B, ...over })
const push = (s: Setup, over: Partial<FakeRefChange> = {}) => s.repository.event({ changes: [change(over)] })
const pushed = (s: Setup, secret: string | null, over: Partial<FakeRefChange> = {}, o: { id?: string; attempt?: number } = {}) => bitbucketDelivery(secret, 'repo:push', push(s, over), o)
interface Row { delivery_id: string; event: string; action: string | null; status: string; payload: unknown }
const deliveries = async (s: Setup) => (await w.t.admin`select delivery_id, event, action, status, payload from webhook_deliveries where provider = 'bitbucket' and installation_external_id = ${s.installationId} order by received_at, delivery_id`) as Row[]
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

describe('setting up the webhook', () => {
  test('the address and the secret, shown once and stored encrypted; again replaces it; roles, another organisation, a signing token, the switch', async () => {
    const s = await setup()
    const a = await setupHook(s)
    expect(a.status).toBe(200)
    // Bitbucket takes a secret of 128 characters at most
    expect(a.body).toEqual({ url: `${testConfig().publicUrl.replace(/\/+$/, '')}/api/v1/webhooks/bitbucket/${s.installationId}`, secretToken: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) })
    expect(a.headers.get('cache-control')).toBe('no-store')
    const list = await app.call(s.viewer, 'GET', `/api/v1/orgs/${s.org.id}/git/installations`)
    seen.push(list.text)
    expect(list.body.items[0].connection.webhook).toBe(true)
    const [row] = (await w.t.admin`select webhook_signing_key_encrypted as key, webhook_secret_hash as hash from git_token_credentials where installation_id = ${s.installationId}`) as Array<{ key: Uint8Array; hash: Uint8Array | null }>
    expect([row!.key.length > 43, Buffer.from(row!.key).includes(a.body.secretToken), row!.hash]).toEqual([true, false, null])

    const again = await setupHook(s, s.owner)
    expect(again.body.secretToken).not.toBe(a.body.secretToken)
    expect((await deliver(s, pushed(s, a.body.secretToken))).status).toBe(401)
    expect((await deliver(s, pushed(s, again.body.secretToken))).status).toBe(202)
    const audits = (await w.t.admin`select details from audit_events where org_id = ${s.org.id} and action = 'git.connection.webhook_enabled' order by occurred_at, id`) as Array<{ details: unknown }>
    expect(audits.map((r) => r.details)).toEqual([
      { provider: 'bitbucket', host: 'bitbucket.org', method: 'signing_token', replaced: false },
      { provider: 'bitbucket', host: 'bitbucket.org', method: 'signing_token', replaced: true },
    ])

    for (const who of [s.editor, s.viewer]) expect((await setupHook(s, who)).status).toBe(403)
    const b = await setup()
    expect((await app.call(b.admin, 'POST', `/api/v1/orgs/${b.org.id}/git/connections/${s.installationId}/webhook`, {})).status).toBe(404)
    // GitLab's signing token is nothing to Bitbucket
    const signing = await setupHook(s, s.admin, { signingToken: `whsec_${Buffer.alloc(32, 7).toString('base64')}` })
    expect([signing.status, signing.body.error.details[0].path]).toEqual([400, 'signingToken'])
    bb.enabled.on = false
    const refused = await setupHook(s)
    bb.enabled.on = true
    expect([refused.status, refused.body.error.code]).toEqual([403, 'feature_disabled'])
  })
})

describe('events', () => {
  test('a push: 202, stored without a word of it, published with its push; a retry of the same event is answered 200 and nothing happens twice', async () => {
    const s = await setup()
    const secret = await secretOf(s)
    const id = randomUUID()
    expect((await deliver(s, pushed(s, secret, {}, { id }))).status).toBe(202)
    expect((await deliver(s, pushed(s, secret, {}, { id, attempt: 2 }))).status).toBe(200)
    const done = await until(() => deliveries(s), finished)
    expect(done.map((r) => [r.delivery_id, r.event, r.status, r.payload])).toEqual([[`${s.installationId}:${id}`, 'repo:push', 'done', null]])
    await Bun.sleep(150)
    expect(mine(s)).toHaveLength(1)
    expect(mine(s)[0]).toMatchObject({
      provider: 'bitbucket', orgId: s.org.id, repositoryId: s.gitRepositoryId, event: 'repo:push', deliveryId: `${s.installationId}:${id}`,
      push: { branch: 'main', tag: null, change: 'updated', before: A, after: B, forced: false, complete: false, files: [], defaultBranch: null },
    })
    // the head of the main branch is known now, so the look for pushes leaves this one alone
    const [head] = (await w.t.admin`select head_branch as branch, head_commit as commit from repositories where id = ${s.gitRepositoryId}`) as Array<{ branch: string; commit: string }>
    expect({ ...head }).toEqual({ branch: 'main', commit: B })
    expect((await deliver(s, pushed(s, secret, { before: B, after: C, forced: true }))).status).toBe(202)
    await until(async () => mine(s), (e) => e.length === 2)
    expect(mine(s)[1]!.push).toMatchObject({ after: C, forced: true })
  })

  test('a push to a repository that was renamed: the new name counts before the push is published, and the list is refreshed', async () => {
    const s = await setup()
    const secret = await secretOf(s)
    const row = async () => ({ ...((await w.t.admin`select full_name, html_url, clone_url from repositories where id = ${s.gitRepositoryId}`) as Array<{ full_name: string; html_url: string; clone_url: string }>)[0]! })
    const syncs = async () => Number(((await w.t.admin`select count(*)::int as n from jobs where kind = 'git.tokens.sync' and payload->>'installation_id' = ${s.installationId} and dedupe_key like '%:renamed:%'`) as Array<{ n: number }>)[0]!.n)
    const before = await row()
    await deliver(s, pushed(s, secret))
    await until(async () => mine(s), (e) => e.length === 1)
    expect([await row(), await syncs()]).toEqual([before, 0])
    s.repository.slug = 'orders'
    await deliver(s, pushed(s, secret, { before: B, after: C }))
    await until(async () => mine(s), (e) => e.length === 2)
    const url = `https://bitbucket.org/${s.repository.fullName}`
    expect(url).toEndWith('/orders')
    expect([await row(), await syncs()]).toEqual([{ full_name: s.repository.fullName, html_url: url, clone_url: `${url}.git` }, 1])
  })

  test('a pull request: its number, its state, its branch and the one it goes into, the whole ids of its commits, and nothing that a person wrote', async () => {
    const s = await setup()
    const secret = await secretOf(s)
    const head = s.repository.write('feature/returns', { 'a.txt': 'two\n' })
    const pr = s.repository.pullRequest({ source: 'feature/returns', title: 'A secret title of a pull request', description: 'A secret description' })
    const about = () => s.repository.event({ pullRequest: pr.id })
    await deliver(s, bitbucketDelivery(secret, 'pullrequest:created', about()))
    await until(() => deliveries(s), finished)
    s.repository.comment(pr.id, 'A secret plan in a comment')
    bb.asked()
    await deliver(s, bitbucketDelivery(secret, 'pullrequest:comment_created', about()))
    await until(() => deliveries(s), (r) => r.length === 2 && finished(r))
    // a comment only wakes who waits for it: nothing is asked of Bitbucket for it
    expect(bb.asked()).toEqual([])
    s.repository.merge(pr.id)
    await deliver(s, bitbucketDelivery(secret, 'pullrequest:fulfilled', about()))
    const rows = await until(() => deliveries(s), (r) => r.length === 3 && finished(r))
    expect(rows.map((r) => [r.event, r.action, r.status])).toEqual([['pullrequest:created', 'open', 'done'], ['pullrequest:comment_created', 'open', 'done'], ['pullrequest:fulfilled', 'merged', 'done']])
    expect(mine(s).map((e) => [e.event, e.push, (e.payload as { pullRequest: unknown }).pullRequest])).toEqual([
      ['pullrequest:created', undefined, { number: pr.id, state: 'open', branch: 'feature/returns', target: 'main', headSha: head, mergeCommitSha: null }],
      ['pullrequest:comment_created', undefined, { number: pr.id, state: 'open', branch: 'feature/returns', target: 'main', headSha: head.slice(0, 12), mergeCommitSha: null }],
      ['pullrequest:fulfilled', undefined, { number: pr.id, state: 'merged', branch: 'feature/returns', target: 'main', headSha: null, mergeCommitSha: pr.mergeCommit! }],
    ])
  })

  test("Bitbucket does not answer when the job asks for a commit: the event is not lost, it is tried again", async () => {
    const s = await setup()
    const secret = await secretOf(s)
    const head = s.repository.write('feature/later', { 'a.txt': 'two\n' })
    const pr = s.repository.pullRequest({ source: 'feature/later' })
    bb.server.fail({ path: '/commit/', times: 20 }, { kind: 'status', status: 503 })
    await deliver(s, bitbucketDelivery(secret, 'pullrequest:created', s.repository.event({ pullRequest: pr.id })))
    expect((await until(() => deliveries(s), (r) => r[0]?.status === 'failed', 15_000)).map((r) => r.status)).toEqual(['failed'])
    expect(mine(s)).toEqual([])
    bb.server.clearFaults()
    // the delivery is marked before the worker gives the job back and sets when it runs again
    const due = () => w.t.admin`update jobs set run_at = now() - interval '1 second' where org_id = ${s.org.id} and kind = 'bitbucket.webhook' and status = 'failed' returning id`
    expect(await until(due, (rows) => rows.length > 0, 15_000)).toHaveLength(1)
    await until(() => deliveries(s), finished, 15_000)
    expect(mine(s).map((e) => (e.payload as { pullRequest: { headSha: string } }).pullRequest.headSha)).toEqual([head])
  })

  test('one push that moves 60 branches and tags: one event for each, the default branch first and never cut off', async () => {
    const s = await setup()
    const secret = await secretOf(s)
    const id = randomUUID()
    const changes = [
      ...Array.from({ length: 58 }, (_, n) => change({ name: `refs/heads/team/${n}`, before: null })),
      change({ name: 'refs/tags/v1', before: null, after: C }),
      change({ after: C }),
    ]
    expect((await deliver(s, bitbucketDelivery(secret, 'repo:push', s.repository.event({ changes }), { id }))).status).toBe(202)
    await until(() => deliveries(s), finished)
    expect(mine(s)).toHaveLength(REFS_MAX)
    expect(mine(s)[0]!.push).toMatchObject({ branch: 'main', change: 'updated' })
    expect(mine(s)[1]!.push).toMatchObject({ branch: 'team/0', change: 'created', before: null })
    expect(new Set(mine(s).map((e) => e.deliveryId)).size).toBe(REFS_MAX)
    expect(mine(s)[1]!.deliveryId).toBe(`${s.installationId}:${id}:1`)
  })

  test('a signature of another secret or of another body, none, the secret itself: 401, nothing stored or published, one git.webhook.rejected a minute; an unknown and a removed connection look the same', async () => {
    const s = await setup()
    // before it is set up, no secret is the right one
    expect((await deliver(s, pushed(s, ''))).status).toBe(401)
    const secret = await secretOf(s)
    const good = pushed(s, secret)
    const without = (over: Record<string, string>) => ({ headers: { ...pushed(s, null).headers, ...over }, body: good.body })
    const cases: BitbucketDelivery[] = [
      pushed(s, `${secret}x`),
      pushed(s, secret.slice(0, -1)),
      without({}),
      { ...good, body: good.body.replace(B, C) },
      { ...good, body: `${good.body} ` },
      without({ 'x-hub-signature': secret }),
      without({ 'x-hub-signature': good.headers['x-hub-signature']!.replace('sha256=', 'sha1=') }),
      without({ authorization: `Bearer ${secret}` }),
      without({ 'x-nexgile-token': secret, 'x-gitlab-token': secret }),
    ]
    for (const [i, c] of cases.entries()) {
      const r = await deliver(s, c)
      expect([i, r.status, r.text.includes('unauthenticated')]).toEqual([i, 401, true])
    }
    expect(await deliveries(s)).toEqual([])
    await Bun.sleep(150)
    expect(mine(s)).toEqual([])
    expect((await rejectedRows(s)).map((r) => r.details)).toEqual([{ provider: 'bitbucket', reason: 'not_set_up' }])
    w.clock.now += 61_000
    await deliver(s, cases[0]!)
    await deliver(s, cases[2]!)
    expect((await rejectedRows(s)).map((r) => r.details.reason)).toEqual(['not_set_up', 'mismatch'])

    const unknown = await deliver(s, good, randomUUID())
    const wrong = await deliver(s, cases[0]!)
    expect(unknown.status).toBe(401)
    const plain = (text: string) => text.replace(/"requestId":"[^"]*"/, '')
    expect(plain(unknown.text)).toBe(plain(wrong.text))
    expect((await deliver(s, good, 'not-an-id')).status).toBe(400)
    // the addresses of the other hosts do not take it either
    for (const [host, headers] of [['gitlab', { 'x-gitlab-token': secret, 'x-gitlab-event': 'Push Hook' }], ['azure-devops', { authorization: `Basic ${Buffer.from(`nexgile:${secret}`).toString('base64')}` }]] as const) {
      expect([host, (await app.fetch(`${BASE}/api/v1/webhooks/${host}/${s.installationId}`, { method: 'POST', headers: { ...good.headers, ...headers }, body: good.body })).status]).toEqual([host, 401])
    }
    expect((await app.call(s.owner, 'DELETE', `/api/v1/orgs/${s.org.id}/git/installations/${s.installationId}`, { confirm: s.workspace.slug })).status).toBe(200)
    expect((await deliver(s, good)).status).toBe(401)
  })

  test('over the limit 413, also without the secret; not JSON, no id, an id or an event that is none: 400; what the platform does not read: 202 and no row', async () => {
    const s = await setup()
    const secret = await secretOf(s)
    const big = JSON.stringify({ ...push(s), padding: 'x'.repeat(BITBUCKET_WEBHOOK_MAX_BYTES) })
    for (const of of [secret, 'wrong']) expect((await deliver(s, bitbucketDelivery(of, 'repo:push', big))).status).toBe(413)
    for (const body of ['not json', '[]', '"text"', '']) expect([body, (await deliver(s, bitbucketDelivery(secret, 'repo:push', body))).status]).toEqual([body, 400])
    for (const [header, value] of [['x-request-uuid', ''], ['x-request-uuid', '../../etc/passwd'], ['x-event-key', ''], ['x-event-key', 'repo push']] as const) {
      const d = pushed(s, secret)
      const headers = { ...d.headers, [header]: value }
      if (!value) delete headers[header]
      expect([header, value, (await deliver(s, { ...d, headers })).status]).toEqual([header, value, 400])
    }
    const made = push(s)
    const others: Array<[string, object]> = [
      ['repo:fork', made],
      ['repo:commit_status_updated', made],
      ['pullrequest:comment_deleted', made],
      ['repo:push', { ...made, push: { changes: [] } }],
      ['repo:push', { ...made, push: null }],
      ['repo:push', { ...made, repository: null }],
      ['pullrequest:created', made],
    ]
    for (const [event, body] of others) expect((await deliver(s, bitbucketDelivery(secret, event, body))).status).toBe(202)
    expect(await deliveries(s)).toEqual([])
    expect(app.logs().filter((e) => e.event === 'bitbucket_webhook_not_read' && e.installation_id === s.installationId)).toHaveLength(others.length)
    // a push just below the limit is read
    expect((await deliver(s, bitbucketDelivery(secret, 'repo:push', JSON.stringify({ ...push(s), padding: 'x'.repeat(BITBUCKET_WEBHOOK_MAX_BYTES - 20_000) })))).status).toBe(202)
    expect((await until(() => deliveries(s), finished)).map((r) => r.status)).toEqual(['done'])
  })

  test("a repository that is not the connection's, and one taken out: ignored", async () => {
    const s = await setup()
    const secret = await secretOf(s)
    const stranger = s.workspace.repository('not-listed-yet')
    await deliver(s, bitbucketDelivery(secret, 'repo:push', stranger.event({ changes: [change()] })))
    await w.t.admin`update repositories set removed_at = now() where id = ${s.gitRepositoryId}`
    await deliver(s, pushed(s, secret))
    const rows = await until(() => deliveries(s), (r) => r.length === 2 && finished(r))
    expect(rows.map((r) => r.status)).toEqual(['ignored', 'ignored'])
    expect(mine(s)).toEqual([])
  })

  test('the 21st event of a second is answered 202 and dropped; refused ones are not counted', async () => {
    const s = await setup()
    const secret = await secretOf(s)
    w.clock.now += 2000
    for (let i = 0; i < 30; i++) expect((await deliver(s, pushed(s, 'wrong'))).status).toBe(401)
    const statuses: number[] = []
    for (let i = 0; i < 21; i++) statuses.push((await deliver(s, pushed(s, secret))).status)
    expect(new Set(statuses)).toEqual(new Set([202]))
    expect(await deliveries(s)).toHaveLength(20)
    expect(app.logs().filter((e) => e.event === 'bitbucket_webhook_dropped' && e.installation_id === s.installationId)).toHaveLength(1)
    w.clock.now += 2000
    expect((await deliver(s, pushed(s, secret))).status).toBe(202)
    expect(await deliveries(s)).toHaveLength(21)
  })

  test('while the switch is off an event is taken, so that Bitbucket does not send it again, and ends ignored', async () => {
    const s = await setup()
    const secret = await secretOf(s)
    bb.enabled.on = false
    expect((await deliver(s, pushed(s, secret))).status).toBe(202)
    expect((await until(() => deliveries(s), finished)).map((r) => r.status)).toEqual(['ignored'])
    bb.enabled.on = true
    expect((await deliver(s, pushed(s, secret))).status).toBe(202)
    expect((await until(() => deliveries(s), (r) => r.length === 2 && finished(r))).map((r) => r.status)).toEqual(['ignored', 'done'])
    expect(mine(s)).toHaveLength(1)
  })
})
