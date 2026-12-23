/**
 * Connections to Bitbucket Data Center against PostgreSQL and the made-up server (RPO-4, #973), as `bitbucket.integration.ts`
 * has them for Bitbucket Cloud: the server, a project and one repository, by their addresses below a path of the host; each
 * thing that can be missing, named, audited and with nothing stored; default branches, which a server gives one by one, for
 * many repositories; the server's rate limit; renamed, moved and removed repositories; a new token; the daily check; a
 * webhook through the real route and the worker's job; what a workspace gets; detaching; and a search for the tokens.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomBytes, randomUUID } from 'node:crypto'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { ROUTES } from '@nexgile/platform-client'
import { createAuditSink } from '../src/audit/sink.ts'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { BITBUCKET_WEBHOOK_JOB, registerBitbucketWebhookJob } from '../src/modules/git/bitbucket/webhooks.ts'
import { syncConnection } from '../src/modules/git/connections.ts'
import { InMemoryGitEventBus, type GitEvent } from '../src/modules/git/event-bus.ts'
import { fetchAdvertisement } from '../src/modules/git/smart-http.ts'
import { tokenCredential, workspaceTokenHosts } from '../src/modules/git/token-credentials.ts'
import { registerTokenJobs, TOKEN_SYNC_JOB } from '../src/modules/git/token-jobs.ts'
import { validateConnection } from '../src/modules/git/token-validate.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { wholeCommitOf } from '../src/specs/repo-sync/hosts.ts'
import type { FakeServerToken } from './fakes/fake-bitbucket-server.ts'
import { bitbucketWorld, type BitbucketWorld } from './helpers/bitbucket.ts'
import { addMember, createOrg, orgsWorld, uniqueEmail, type Answer, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(90_000)

const DAY = 86_400_000
const HOST = 'bitbucket.contoso.test'
const ROOT = `https://${HOST}/git`

let w: OrgsWorld
let bb: BitbucketWorld
let app: WorldApp
let queue: JobQueue
const registry = new JobRegistry()
const capture = createCapturingLogger({ level: 'debug' })
const seen: string[] = []
const bus = new InMemoryGitEventBus()
const published: GitEvent[] = []

beforeAll(async () => {
  w = await orgsWorld()
  bb = await bitbucketWorld(w, { auditSink: createAuditSink({ db: w.t.db, env: 'test' }), logger: capture.logger })
  bb.gitTokens.notifier = w.deps.notifier
  app = w.app({ deps: { gitTokens: bb.gitTokens } })
  queue = createJobQueue(w.t.db)
  bus.subscribe('test', { provider: 'bitbucket' }, async (e) => void published.push(e))
  registerTokenJobs(registry, () => bb.gitTokens)
  registerBitbucketWebhookJob(registry, () => ({ ...bb.gitTokens, enabled: () => bb.enabled.on, wholeCommit: wholeCommitOf({ db: w.t.db, gitTokens: bb.gitTokens }) }), () => bus)
}, 120_000)
afterAll(async () => {
  await bb?.stop()
  await w?.close()
})

/** Claims and runs the due jobs of a kind once, as the worker does. */
async function run(kind: string, orgId: string): Promise<Array<Error | null>> {
  const out: Array<Error | null> = []
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  for (const job of await queue.claim('bitbucket-server-test', [kind], 200, 60)) {
    if (job.orgId !== orgId) {
      await queue.complete(job.id, 'bitbucket-server-test')
      continue
    }
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: capture.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    try {
      await registry.get(kind)!.handler(job.payload, ctx)
      await queue.complete(job.id, 'bitbucket-server-test')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'bitbucket-server-test', err)
      out.push(err as Error)
    }
  }
  return out
}

interface Setup {
  org: OrgRef
  owner: Person
  admin: Person
  viewer: Person
  /** A project of the server for this test alone, with `web`. */
  key: string
  token: string
}

const newToken = (token: Partial<FakeServerToken> & { target: string }) => {
  const value = randomBytes(33).toString('base64')
  bb.secrets.push(value)
  bb.dataCenter.token(value, { kind: 'project', permission: 'write', ...token })
  return value
}

let k = 0
async function setup(): Promise<Setup> {
  const tag = `bbs${++k}-${Date.now().toString(36)}`
  const [owner, admin, viewer] = [await w.signIn(uniqueEmail(`owner-${tag}`)), await w.signIn(uniqueEmail(`admin-${tag}`)), await w.signIn(uniqueEmail(`viewer-${tag}`))]
  const org = await createOrg(w, owner, `Bitbucket ${tag}`, tag)
  await addMember(w, org.id, admin, 'admin')
  await addMember(w, org.id, viewer, 'viewer')
  const key = `TEAM${k}`
  bb.dataCenter.repository(`${key}/web`, { mainBranch: 'develop' }).write('develop', { 'README.md': '# Web\n' })
  // the server's limit is its own, and the hour's of the routes
  w.clock.now += 3_700_000
  return { org, owner, admin, viewer, key, token: newToken({ target: key }) }
}

const CHECKED = [
  ['POST', /\/git\/connections$/, 'git.connections.create'],
  ['PUT', /\/token$/, 'git.connections.rotate'],
  ['GET', /\/repositories\?/, 'repositories.list'],
  ['GET', /\/git\/installations$/, 'git.installations.list'],
] as const
async function call(s: Setup, who: Person | null, method: string, path: string, body?: unknown): Promise<Answer> {
  const a = await app.call(who, method, `/api/v1/orgs/${s.org.id}${path}`, body, method === 'POST' ? { 'Idempotency-Key': randomUUID() } : undefined)
  seen.push(a.text)
  const route = CHECKED.find(([m, re]) => m === method && re.test(path))
  if (route && a.status < 300) ROUTES[route[2]].response.parse(a.body)
  return a
}
const create = (s: Setup, extra: Record<string, unknown> = {}, who: Person | null = s.owner) => call(s, who, 'POST', '/git/connections', { provider: 'bitbucket', baseUrl: `${ROOT}/projects/${s.key}`, label: 'Our server', token: s.token, ...extra })
const rotate = (s: Setup, id: string, body: Record<string, unknown>, who = s.owner) => call(s, who, 'PUT', `/git/connections/${id}/token`, body)
const repoList = async (s: Setup) => (await call(s, s.owner, 'GET', '/repositories?limit=100')).body.items as Array<Record<string, any>>
const names = (list: ReadonlyArray<Record<string, any>>) => list.map((r) => r.fullName)
const audits = async (s: Setup, action: string) => ((await w.t.admin`select details from audit_events where org_id = ${s.org.id} and action = ${action} order by occurred_at, id`) as Array<{ details: Record<string, unknown> }>).map((a) => a.details)
const credentialRow = async (id: string) => ((await w.t.admin`select state, last_error, base_url, host, username, scopes, can_push, token_encrypted from git_token_credentials where installation_id = ${id}`) as Array<Record<string, any>>)[0]!
const problem = (a: Answer) => {
  if (a.status !== 400) return `${a.status}`
  const [d] = a.body.error.details as Array<{ path: string; reason?: string }>
  return `${a.status} ${d!.reason} at ${d!.path}`
}

describe('connecting', () => {
  test('a project, one repository and the whole server: names, addresses below the path, default branches; what the token may do', async () => {
    const s = await setup()
    const open = bb.dataCenter.repository(`${s.key}/open.source`, { public: true })
    const r = await create(s, { baseUrl: `${ROOT}/projects/${s.key.toLowerCase()}/repos/` })
    expect([r.status, r.body.warnings]).toEqual([201, []])
    expect(r.body.installation).toMatchObject({
      provider: 'bitbucket', accountLogin: s.key, accountType: 'project',
      connection: { baseUrl: ROOT, host: HOST, label: 'Our server', signIn: 'token', canPush: true, credentialState: 'valid', tokenExpiresAt: null, lastError: null, webhook: false, scopes: [] },
    })
    expect(names(r.body.repositories)).toEqual([`${s.key}/open.source`, `${s.key}/web`])
    expect(r.body.repositories[0]).toMatchObject({ private: false, defaultBranch: 'main' })
    expect(r.body.repositories[1]).toMatchObject({ provider: 'bitbucket', private: true, defaultBranch: 'develop', htmlUrl: `${ROOT}/projects/${s.key}/repos/web`, cloneUrl: `${ROOT}/scm/${s.key.toLowerCase()}/web.git` })
    const row = await credentialRow(r.body.installation.id)
    expect(row).toMatchObject({ state: 'valid', username: 'x-token-auth', base_url: ROOT, host: HOST })
    expect(Buffer.from(row.token_encrypted).includes(Buffer.from(s.token))).toBe(false)
    expect(await audits(s, 'git.connection.created')).toEqual([{ provider: 'bitbucket', host: HOST, kind: 'project', scopes: [], expires_at: null, repositories: 2, validation_path: 'place' }])

    // one repository, by the address to clone from, with a token that only reads and ends
    const ends = new Date(w.clock.now + 90 * DAY).toISOString()
    const one = await create(s, { baseUrl: `https://ann@${HOST}/git/scm/${s.key.toLowerCase()}/web.git`, token: newToken({ kind: 'repository', target: `${s.key}/web`, permission: 'read' }), expiresAt: ends }, s.admin)
    expect([one.status, names(one.body.repositories), one.body.installation.accountLogin, one.body.warnings]).toEqual([201, [`${s.key}/web`], `${s.key}/web`, ['cannot_push']])
    expect(one.body.installation.connection).toMatchObject({ baseUrl: ROOT, canPush: false, tokenExpiresAt: ends })

    // everything that a person's token sees
    bb.dataCenter.repository(`MORE${k}/api`)
    const all = await create(s, { baseUrl: ROOT, token: newToken({ kind: 'person', target: `${s.key},MORE${k}` }) })
    expect([names(all.body.repositories), all.body.installation.accountLogin, all.body.installation.accountType]).toEqual([[`MORE${k}/api`, `${s.key}/open.source`, `${s.key}/web`], HOST, 'server'])
    // everybody on the server sees it
    open.public = false
  })

  test('each thing that is missing is named with its field and reason, nothing is stored, and the refusal is audited', async () => {
    const s = await setup()
    bb.dataCenter.repository(`${s.key}X/other`)
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ baseUrl: `http://${HOST}/git` }, '400 address_invalid at baseUrl'],
      [{ baseUrl: `${ROOT}/projects/no key` }, '400 address_invalid at baseUrl'],
      [{ baseUrl: `https://${HOST}/elsewhere` }, '400 not_bitbucket at baseUrl'],
      [{ baseUrl: `${ROOT}/projects/NONE` }, '400 project_unknown at baseUrl'],
      [{ baseUrl: `${ROOT}/projects/${s.key}X` }, '400 project_unknown at baseUrl'],
      [{ baseUrl: `${ROOT}/projects/${s.key}/repos/nothing` }, '400 repository_unknown at baseUrl'],
      [{ token: 'not-a-token-of-anybody' }, '400 token_refused at token'],
      [{ token: newToken({ kind: 'person', target: 'NOWHERE' }), baseUrl: ROOT }, '400 no_repository at baseUrl'],
      [{ expiresAt: new Date(w.clock.now - DAY).toISOString() }, '400 credential_expired at expiresAt'],
    ]
    const said: string[] = []
    for (const [extra] of cases) said.push(problem(await create(s, extra)))
    expect(said).toEqual(cases.map(([, expected]) => expected))
    bb.dataCenter.version = '7.21.9'
    const old = await create(s)
    bb.dataCenter.version = '9.4.2'
    expect([problem(old), old.body.error.details[0].message]).toEqual(['400 version_old at baseUrl', 'The server runs Bitbucket 7.21.9: Nexgile needs 8.19 or later.'])
    expect((await audits(s, 'git.connection.validation_failed')).map((a) => a.reason)).toEqual([...said, problem(old)].map((x) => x.split(' ')[1]!))
    expect((await w.t.admin`select 1 from git_installations where org_id = ${s.org.id}`) as unknown[]).toEqual([])
  })

  test('75 repositories: a person gets the first 30 default branches at once, the jobs after it bring the others', async () => {
    const s = await setup()
    bb.dataCenter.fill(s.key, 74)
    const r = await create(s)
    const known = async () => (await repoList(s)).filter((x) => x.defaultBranch !== null).length
    expect([r.status, r.body.repositories.length, await known()]).toEqual([201, 75, 30])
    bb.asked()
    expect(await run(TOKEN_SYNC_JOB, s.org.id)).toEqual([null])
    expect(await known()).toBe(75)
    expect(bb.asked().filter((x) => x.endsWith('/default-branch')).length).toBe(75)
    // the job came to the end: none after it
    expect(await run(TOKEN_SYNC_JOB, s.org.id)).toEqual([])
    // a server that asks to wait in the middle: the list and what was known stay, and no job runs in circles
    bb.server.fail({ path: '/default-branch' }, { kind: 'status', status: 429, retryAfter: 900 })
    expect(await syncConnection(bb.gitTokens, s.org.id, r.body.installation.id)).toMatchObject({ removed: [], total: 75 })
    expect([await known(), (await run(TOKEN_SYNC_JOB, s.org.id)).length]).toEqual([75, 0])
  })

  test('the limit of the server and an address inside our own network: said, nothing stored, not the token\'s fault', async () => {
    const s = await setup()
    bb.server.fail({ path: '/rest/api/' }, { kind: 'status', status: 429, retryAfter: 300 })
    const busy = await create(s)
    expect([problem(busy), busy.body.error.details[0].message]).toEqual(['400 too_many_requests at baseUrl', 'Bitbucket asks us to wait 300 seconds.'])
    w.clock.now += 301_000
    bb.net.route('bitbucket.inside.test', { addresses: ['10.0.0.7'], port: bb.server.port })
    bb.server.forget()
    expect(problem(await create(s, { baseUrl: 'https://bitbucket.inside.test' }))).toBe('400 address_blocked at baseUrl')
    expect(bb.server.requests).toBe(0)
    expect((await create(s, {}, s.viewer)).status).toBe(403)
    bb.enabled.on = false
    const off = await create(s)
    bb.enabled.on = true
    expect([off.status, off.body.error.details.flag, bb.server.requests]).toEqual([403, 'cloud.bitbucket', 0])
  })
})

describe('later', () => {
  test('a renamed repository keeps its row, also as the only one of its connection; one that is gone is marked removed', async () => {
    const s = await setup()
    const [api, old] = [bb.dataCenter.repository(`${s.key}/api`), bb.dataCenter.repository(`${s.key}/old`)]
    const project = (await create(s)).body.installation.id as string
    const only = await create(s, { baseUrl: `${ROOT}/projects/${s.key}/repos/api` })
    const before = new Map((await repoList(s)).map((r) => [`${r.installationId}/${r.fullName}`, r.id]))
    api.slug = 'orders-api'
    bb.dataCenter.removeRepository(old.fullName)
    expect(await syncConnection(bb.gitTokens, s.org.id, project)).toMatchObject({ removed: [before.get(`${project}/${s.key}/old`)], total: 2 })
    expect(await syncConnection(bb.gitTokens, s.org.id, only.body.installation.id)).toMatchObject({ removed: [], total: 1 })
    const after = await repoList(s)
    expect(after.filter((r) => r.fullName === `${s.key}/orders-api`).map((r) => r.id).sort()).toEqual([before.get(`${project}/${s.key}/api`)!, only.body.repositories[0].id].sort())
    expect(after.find((r) => r.fullName.endsWith('orders-api'))).toMatchObject({ cloneUrl: `${ROOT}/scm/${s.key.toLowerCase()}/orders-api.git`, defaultBranch: 'main' })
    // the daily check and a new token find it too
    expect(await validateConnection(bb.gitTokens, s.org.id, only.body.installation.id)).toMatchObject({ result: 'valid' })
    expect((await rotate(s, only.body.installation.id, { token: newToken({ target: s.key }) })).body.repositories).toMatchObject([{ id: only.body.repositories[0].id, fullName: `${s.key}/orders-api` }])
  })

  test('a new token: a refused one leaves the old one, one that reads takes the right to push; the daily check notes a revoked one and tells the owners', async () => {
    const s = await setup()
    const id = (await create(s)).body.installation.id as string
    expect(problem(await rotate(s, id, { token: 'not-a-token-of-anybody' }))).toBe('400 token_refused at token')
    expect(await credentialRow(id)).toMatchObject({ state: 'valid', can_push: true })
    expect((await rotate(s, id, { token: s.token }, s.viewer)).status).toBe(403)
    const reads = newToken({ target: s.key, permission: 'read' })
    const done = await rotate(s, id, { token: reads }, s.admin)
    expect([done.status, done.body.warnings, done.body.installation.connection.canPush]).toEqual([200, ['cannot_push'], false])
    expect(await audits(s, 'git.connection.token_rotated')).toEqual([{ provider: 'bitbucket', host: HOST, scopes: [], expires_at: null }])
    bb.dataCenter.revoke(reads)
    expect(await validateConnection(bb.gitTokens, s.org.id, id)).toEqual({ result: 'invalid', state: 'invalid' })
    const told = (await w.t.admin`select user_id, payload from notifications where org_id = ${s.org.id} and type = 'git.token_invalid'`) as Array<{ user_id: string; payload: Record<string, unknown> }>
    expect(told.map((n) => n.user_id).sort()).toEqual([s.owner.userId, s.admin.userId].sort())
    expect(told[0]!.payload).toMatchObject({ installationId: id, host: HOST, label: 'Our server' })
    // down is not refused
    expect((await rotate(s, id, { token: s.token })).body.installation.connection).toMatchObject({ credentialState: 'valid', canPush: true })
    bb.server.fail({ path: '/rest/api/' }, { kind: 'status', status: 503 })
    expect(await validateConnection(bb.gitTokens, s.org.id, id)).toEqual({ result: 'unreachable', state: 'valid' })
  })

  test('branches with Git, for anybody of the organisation; what a workspace gets: the token for the server\'s address, and the server as the only host', async () => {
    const s = await setup()
    const web = bb.dataCenter.repository(`${s.key}/web`)
    web.write('feature/Größe-1', { 'a.md': 'a\n' })
    const made = await create(s)
    const repo = made.body.repositories[0].id as string
    expect((await call(s, s.viewer, 'GET', `/repositories/${repo}/branches`)).body.items).toEqual([
      { name: 'develop', sha: web.git.head('develop'), protected: false },
      { name: 'feature/Größe-1', sha: web.git.head('feature/Größe-1'), protected: false },
    ])
    const workspace = Bun.randomUUIDv7()
    const at = new Date(w.clock.now)
    await w.t.admin`
      insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at, last_active_at)
      values (${workspace}, ${s.org.id}, 'bbs', ${s.owner.userId}, 'interactive', 'stopped', 'stopped', ${at}, 'fake', ${at}, ${at})`
    await w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${workspace}, ${s.org.id}, ${repo}, 0)`
    expect(await w.t.db.withOrg(s.org.id, (tx) => workspaceTokenHosts(tx, workspace))).toEqual([HOST])
    const got = await w.t.db.withOrg(s.org.id, (tx) => tokenCredential(bb.gitTokens, tx, made.body.installation.id, [`${s.key}/web`], { runnerInstanceId: Bun.randomUUIDv7(), requestId: null }))
    expect(got).toEqual({ provider: 'bitbucket', host: HOST, username: 'x-token-auth', token: s.token, expiresAt: null, repositories: [`${s.key}/web`], baseUrl: ROOT, scopes: [], authScheme: 'bearer' })
  })

  test('a person\'s token: Git in a workspace signs in with the name of that person, also after they got another one, and with a project\'s token with the server\'s fixed one', async () => {
    const s = await setup()
    const jose = bb.dataCenter.user('jose.müller', 'José Müller')
    const token = newToken({ kind: 'person', target: '*', user: jose })
    const made = await create(s, { token })
    expect(made.status).toBe(201)
    const id = made.body.installation.id as string
    const git = async () => {
      const got = (await w.t.db.withOrg(s.org.id, (tx) => tokenCredential(bb.gitTokens, tx, id, [`${s.key}/web`], { runnerInstanceId: Bun.randomUUIDv7(), requestId: null }))) as { username: string; token: string }
      const signedIn = await fetchAdvertisement(`${ROOT}/scm/${s.key.toLowerCase()}/web.git`, 'git-upload-pack', { username: got.username, token: got.token }, bb.net).then(() => true, () => false)
      return [got.username, signedIn]
    }
    expect(await git()).toEqual(['jose.müller', true])
    jose.name = 'jose.garcia'
    w.clock.now += DAY
    expect(await git()).toEqual(['jose.müller', false])
    expect(await validateConnection(bb.gitTokens, s.org.id, id)).toEqual({ result: 'valid', state: 'valid' })
    expect(await git()).toEqual(['jose.garcia', true])
    expect((await rotate(s, id, { token: s.token })).status).toBe(200)
    expect(await git()).toEqual(['x-token-auth', true])
  })

  test('detaching deletes the token and names the server, where it is revoked', async () => {
    const s = await setup()
    const id = (await create(s)).body.installation.id as string
    expect((await call(s, s.owner, 'DELETE', `/git/installations/${id}`, { confirm: 'other' })).status).toBe(400)
    expect((await call(s, s.owner, 'DELETE', `/git/installations/${id}`, { confirm: s.key })).body).toEqual({ uninstallUrl: ROOT, repositoriesRemoved: 1 })
    expect((await w.t.admin`select 1 from git_token_credentials where org_id = ${s.org.id}`) as unknown[]).toEqual([])
    expect(await repoList(s)).toEqual([])
  })
})

describe('the webhook', () => {
  test('a push and a pull request of the server: signed, taken once, published with whole commits; its test and other events are answered and not kept', async () => {
    const s = await setup()
    const made = await create(s)
    const id = made.body.installation.id as string
    const repo = bb.dataCenter.repository(`${s.key}/web`)
    const send = await bb.hook(app, s.owner, s.org.id, id)
    const before = repo.git.head('develop')!
    const after = repo.write('develop', { 'secret-plan.md': 'a\n' }, { message: 'secret plan' })
    const push = repo.event({ changes: [{ name: 'refs/heads/develop', before, after }] })
    const request = randomUUID()
    expect([await send('repo:refs_changed', push, request), await send('repo:refs_changed', push, request)]).toEqual([202, 200])
    repo.write('work', { 'w.md': 'w\n' })
    const pr = repo.pullRequest({ source: 'work', target: 'develop', title: 'secret title', description: 'secret description' })
    expect(await send('pr:opened', repo.event({ pullRequest: pr.id, key: 'pr:opened' }))).toBe(202)
    repo.merge(pr.id)
    expect(await send('pr:merged', repo.event({ pullRequest: pr.id, key: 'pr:merged' }))).toBe(202)
    published.length = 0
    bb.server.forget()
    expect(await run(BITBUCKET_WEBHOOK_JOB, s.org.id)).toEqual([null, null, null])
    // the server gives whole ids: nothing is asked
    expect(bb.server.requests).toBe(0)
    const about = { provider: 'bitbucket', orgId: s.org.id, repositoryId: made.body.repositories[0].id }
    expect(published.toSorted((a, b) => a.event.localeCompare(b.event))).toMatchObject([
      { ...about, event: 'pr:merged', payload: { pullRequest: { number: pr.id, state: 'merged', branch: 'work', headSha: pr.head, mergeCommitSha: repo.git.head('develop') } } },
      { ...about, event: 'pr:opened', payload: { pullRequest: { number: pr.id, state: 'open', branch: 'work', headSha: pr.head, mergeCommitSha: null } } },
      { ...about, event: 'repo:refs_changed', push: { branch: 'develop', change: 'updated', before, after, files: [], complete: false } },
    ])
    expect(JSON.stringify(published)).not.toContain('secret')
    // "Test connection" of the page, and what nobody reads
    for (const [key, body] of [['diagnostics:ping', { test: true }], ['repo:forked', { repository: { id: repo.id } }]] as const) expect([key, await send(key, body)]).toEqual([key, 202])
    expect(await run(BITBUCKET_WEBHOOK_JOB, s.org.id)).toEqual([])
    // the other product's event says nothing about this repository
    expect((await call(s, s.viewer, 'GET', '/git/installations')).body.items[0].connection.webhook).toBe(true)
  })
})

test('no token is in an answer, a log line, an audit row, a job, a delivery or a dump of the database', async () => {
  expect(bb.secrets.length).toBeGreaterThan(12)
  const dump = Bun.spawnSync(['pg_dump', '--data-only', '--no-owner', w.t.url], { stdout: 'pipe', stderr: 'pipe' })
  expect(dump.exitCode).toBe(0)
  const places = { answers: seen.join('\n'), logs: [...capture.lines, ...app.logs().map((e) => JSON.stringify(e))].join('\n'), dump: dump.stdout.toString(), addresses: bb.net.calls.join('\n') }
  expect(places.dump).toContain('git_token_credentials')
  expect(places.logs).toContain('git_connection_synced')
  for (const value of bb.secrets) {
    for (const [name, text] of Object.entries(places)) {
      // the answer of the webhook's route shows its secret, once: it is not asked through `call`
      expect(text.includes(value), name).toBe(false)
      expect(text.includes(Buffer.from(value).toString('hex')), `${name}, as hex`).toBe(false)
    }
  }
})
