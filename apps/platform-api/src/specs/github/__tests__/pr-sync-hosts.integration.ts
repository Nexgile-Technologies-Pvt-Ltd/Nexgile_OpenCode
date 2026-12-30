/**
 * SPC-12 on PostgreSQL for GitLab, Azure DevOps, Bitbucket Cloud and Bitbucket Data Center: their merge requests and pull requests
 * move the work items they name, as GitHub's do (`pr-sync.integration.ts`). Each host is a fake with a real Git repository
 * behind it, connected through the product's route; its events go through the signed webhook route and the host's job onto the Git
 * event bus. The same tests run on all four.
 *
 * Covered: a key in the title links the pull request and moves the item, with the host and the pull request in the item's history; the
 * end of a build, which no host tells of, found by the reads that follow; an approval; the merge; a draft; a pull request that names
 * nothing, read once and not asked for its checks; the one of an export, whose description lists work items; links made by address,
 * and one that a person removed; a repository without a webhook: its backfill, then the hourly look; the comment, one of them, edited;
 * a connection that stopped working, and works again; the host's switch; a repository of another host with the same name; the
 * settings and the re-scan.
 *
 * Run by `bun run test:platform pr-sync-hosts` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { ProjectSettings, WorkItemDetail, WorkItemEvent, type PullRequestHost, type WorkItemLink } from '@nexgile/platform-client'
import { azurePullRequestEvent } from '../../../../test/fakes/azure-webhook.ts'
import { API_HOST, WEB_HOST } from '../../../../test/fakes/fake-bitbucket-cloud.ts'
import { createFakeGitLab, gitlabWebhook, newSigningToken, type FakeGitLab } from '../../../../test/fakes/fake-gitlab.ts'
import { azureDevOpsWorld, type AzureDevOpsWorld } from '../../../../test/helpers/azure-devops.ts'
import { bitbucketWorld, type BitbucketWorld } from '../../../../test/helpers/bitbucket.ts'
import { azureRequests, bitbucketCloudRequests, bitbucketServerRequests, gitlabRequests, type RequestDriver } from '../../../../test/helpers/requests.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../../jobs/registry.ts'
import { AZURE_WEBHOOK_JOB, registerAzureWebhookJob } from '../../../modules/git/azure-devops/webhooks.ts'
import { BITBUCKET_WEBHOOK_JOB, registerBitbucketWebhookJob } from '../../../modules/git/bitbucket/webhooks.ts'
import { GITLAB_WEBHOOK_JOB, registerGitLabWebhookJob } from '../../../modules/git/gitlab-webhooks.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../../activity.ts'
import { pullRequestsHost, wholeCommitOf } from '../../repo-sync/hosts.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import type { WorkItemsContext } from '../../work-items/service.ts'
import { startWorkItems, workItemsEnv } from '../../work-items/sync.ts'
import { MARKER } from '../comment.ts'
import { BACKFILL_JOB, CHECKS_AGAIN_MINUTES, COMMENT_JOB, LOOK_JOB, lookSweep, READ_JOB, reconcile, registerPrSyncJobs, startPrSync, type PrSyncEnv } from '../pr-sync.ts'

setDefaultTimeout(60_000)

type Said = 'opened' | 'changed' | 'merged' | 'closed' | 'approved'

/** A repository of a host that is connected to the organisation. */
interface Connected {
  provider: PullRequestHost
  installationId: string
  gitRepositoryId: string
  fullName: string
  requests: RequestDriver
  /** The address of a pull request, as a person copies it. */
  addressOf(number: number): string
  /** What people call it: `acme/shop!4`. */
  nameOf(number: number): string
  /** Sets the webhook up; the answer sends what the host sends of a pull request. */
  hook(): Promise<(number: number, what: Said) => Promise<void>>
  /** The texts of the comments on it. */
  comments(number: number): string[]
  /** The requests to the host since the last call. */
  asked(): string[]
}

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let gitlab: FakeGitLab
let az: AzureDevOpsWorld
let bb: BitbucketWorld
let queue: JobQueue
let env: PrSyncEnv
let stops: Array<() => void> = []
let sctx: SpecsContext
let wctx: WorkItemsContext
let A = ''
const P = {} as Record<'owner' | 'editor' | 'viewer', Person>
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const off = new Set<PullRequestHost>()
const reads: string[] = []
const secrets: string[] = []

const org = () => `/api/v1/orgs/${A}`
const person = () => ({ userId: P.owner.userId, source: 'person' as const })
let made = 0

// ── the hosts ───────────────────────────────────────────────────────────────

async function onGitLab(): Promise<Connected> {
  const projectId = 9_000 + ++made
  const path = `shop-${made}`
  gitlab.addProject({ id: projectId, path, groupId: 77, visibility: 'private' })
  gitlab.seedRepository(projectId)
  const token = `glpat-${randomBytes(15).toString('base64url')}`
  secrets.push(token)
  gitlab.addToken(token, { kind: 'project', targetId: projectId, scopes: ['api', 'read_repository', 'write_repository'] })
  const created = await app.call(P.owner, 'POST', `${org()}/git/connections`, { provider: 'gitlab', baseUrl: 'https://gitlab.test', token, label: path })
  expect([created.status, created.body?.error ?? null]).toEqual([201, null])
  const installationId = created.body.installation.id as string
  let read = gitlab.requests.length
  return {
    provider: 'gitlab',
    installationId,
    gitRepositoryId: created.body.repositories[0].id,
    fullName: `acme/${path}`,
    requests: gitlabRequests(gitlab, projectId),
    addressOf: (number) => `https://gitlab.test/acme/${path}/-/merge_requests/${number}`,
    nameOf: (number) => `acme/${path}!${number}`,
    async hook() {
      const signing = newSigningToken()
      expect((await app.call(P.owner, 'POST', `${org()}/git/connections/${installationId}/webhook`, { signingToken: signing.text })).status).toBe(200)
      return async (number, what) => {
        const mr = gitlab.mergeRequest(projectId, number)
        const action = { opened: 'open', changed: 'update', merged: 'merge', closed: 'close', approved: 'approved' }[what]
        const d = gitlabWebhook({
          event: 'Merge Request Hook',
          body: { object_kind: 'merge_request', project: { id: projectId, path_with_namespace: `acme/${path}`, visibility_level: 0 }, object_attributes: { iid: number, id: 90_000 + number, action, state: mr.state } },
          signingKey: signing.key,
          timestamp: Math.floor(w.clock.now / 1000),
        })
        const res = await app.fetch(`${BASE}/api/v1/webhooks/gitlab/${installationId}`, { method: 'POST', headers: d.headers, body: d.body })
        expect(res.status).toBe(202)
      }
    },
    comments: (number) => gitlab.notes(projectId, number).map((n) => n.body),
    asked() {
      const part = gitlab.requests.slice(read)
      read = gitlab.requests.length
      return [...part]
    },
  }
}

async function onAzureDevOps(): Promise<Connected> {
  const r = await az.connect(app, P.owner, A)
  return {
    provider: 'azure_devops',
    installationId: r.installationId,
    gitRepositoryId: r.gitRepositoryId,
    fullName: r.fullName,
    requests: azureRequests(r.repository),
    addressOf: (number) => `${r.url}/pullrequest/${number}`,
    nameOf: (number) => `${r.fullName}!${number}`,
    async hook() {
      const send = await az.hook(app, P.owner, A, r.installationId)
      return async (number, what) => {
        const pr = r.repository.pullRequests.find((p) => p.id === number)!
        expect(await send(azurePullRequestEvent(what === 'opened' ? 'created' : 'updated', r.repository, pr))).toBe(202)
      }
    },
    comments: (number) => r.repository.pullRequests.find((p) => p.id === number)!.threads.flatMap((t) => t.comments.map((m) => m.content)),
    asked: () => az.asked(),
  }
}

async function onBitbucket(product: 'cloud' | 'server'): Promise<Connected> {
  const cloud = product === 'cloud' ? await bb.connect(app, P.owner, A) : null
  const server = cloud ? null : await bb.connectServer(app, P.owner, A)
  const r = (cloud ?? server)!
  return {
    provider: 'bitbucket',
    installationId: r.installationId,
    gitRepositoryId: r.gitRepositoryId,
    fullName: r.fullName,
    requests: cloud ? bitbucketCloudRequests(cloud.repository, (name) => bb.fake.person(name)) : bitbucketServerRequests(server!.repository, (name) => bb.dataCenter.user(name)),
    addressOf: (number) => `${r.url}/pull-requests/${number}`,
    nameOf: (number) => `${r.fullName}#${number}`,
    async hook() {
      const send = await bb.hook(app, P.owner, A, r.installationId)
      return async (number, what) => {
        const key = cloud
          ? { opened: 'pullrequest:created', changed: 'pullrequest:updated', merged: 'pullrequest:fulfilled', closed: 'pullrequest:rejected', approved: 'pullrequest:approved' }[what]
          : { opened: 'pr:opened', changed: 'pr:modified', merged: 'pr:merged', closed: 'pr:declined', approved: 'pr:reviewer:approved' }[what]
        expect(await send(key, r.repository.event({ pullRequest: number, key }))).toBe(202)
      }
    },
    comments: (number) => (cloud ? cloud.repository.pullRequests.find((p) => p.id === number)!.comments.map((m) => m.body) : server!.repository.pullRequests.find((p) => p.id === number)!.comments.map((m) => m.text)),
    asked: () => bb.asked(),
  }
}

const HOSTS: Array<[string, () => Promise<Connected>]> = [
  ['GitLab', onGitLab],
  ['Azure DevOps', onAzureDevOps],
  ['Bitbucket Cloud', () => onBitbucket('cloud')],
  ['Bitbucket Data Center', () => onBitbucket('server')],
]

// ── the world ───────────────────────────────────────────────────────────────

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'prhosts')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  wctx = { audit: w.deps.auditSink, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)
  gitlab = createFakeGitLab({ baseUrl: 'https://gitlab.test' })
  gitlab.addGroup({ id: 77, fullPath: 'acme' })
  const audit = createAuditSink({ db: w.t.db, env: 'test' })
  az = await azureDevOpsWorld(w, { auditSink: audit, logger: log.logger })
  bb = await bitbucketWorld(w, { auditSink: audit, logger: log.logger })
  // one set of connections for all hosts
  az.net.route('gitlab.test', { addresses: ['93.184.215.14'], port: gitlab.port })
  for (const host of [API_HOST, WEB_HOST, new URL(bb.dataCenter.baseUrl).host]) az.net.route(host, { addresses: ['104.192.142.25'], port: bb.server.port })
  const { gitTokens } = az
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['cloud.azure_devops', { enabled: true, percent: 100 }], ['cloud.bitbucket', { enabled: true, percent: 100 }]])), logger: w.deps.logger })
  await flags.start()
  app = w.app({ deps: { gitTokens, flags } })
  registerGitLabWebhookJob(registry, () => ({ ...gitTokens, pushesEnabled: () => true }), () => w.deps.git.bus)
  registerAzureWebhookJob(registry, () => ({ ...gitTokens, enabled: () => true }), () => w.deps.git.bus)
  registerBitbucketWebhookJob(registry, () => ({ ...gitTokens, enabled: () => true, wholeCommit: wholeCommitOf({ db: w.t.db, gitTokens }) }), () => w.deps.git.bus)
  registerPrSyncJobs(registry)
  registerSpecsActivityJobs(registry)
  env = {
    db: w.t.db,
    work: wctx,
    logger: log.logger,
    enabled: (_orgId, provider) => !off.has(provider),
    github: { client: w.deps.git.client, tokens: null, botLogin: async () => null },
    host: pullRequestsHost({ db: w.t.db, gitTokens }),
    publicUrl: BASE,
    metrics: { deliveries: { inc: () => {} }, latency: { observe: () => {} }, graphqlCalls: { inc: () => {} }, corrections: { inc: () => {} }, hostReads: { inc: (labels) => void reads.push(`${labels?.provider}:${labels?.status}`) } },
    queue,
    // one window per millisecond: each test's deliveries are read when it asks
    debounceMs: 1,
  }
  stops = [startWorkItems(workItemsEnv(w.deps)), startPrSync(env, w.deps.git.bus)]
}, 120_000)

afterAll(async () => {
  for (const stop of stops) stop()
  gitlab?.stop()
  await az?.stop()
  await bb?.stop()
  if (!w) return
  const logs = [...log.lines, ...w.lines, ...(app?.lines ?? [])].join('\n')
  await w.close()
  for (const secret of [...secrets, ...(az?.secrets ?? []), ...(bb?.secrets ?? [])]) expect(logs).not.toContain(secret)
}, 60_000)

beforeEach(() => {
  off.clear()
  reads.length = 0
  w.clock.now += 60_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

/** Claims the jobs of `kind` (made due now) and runs them as the worker does; each run's error, or null. */
async function run(kind: string): Promise<Array<Error | null>> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  const def = registry.get(kind)
  if (!def) throw new Error(`${kind} is not registered`)
  const out: Array<Error | null> = []
  for (const job of await queue.claim('pr-hosts', [kind], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'pr-hosts')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'pr-hosts', err, err instanceof RetryJobAt ? { retryAt: err.retryAt } : undefined)
      out.push(err as Error)
    }
  }
  return out
}

/** The reads that wait for the end of a build are left for the test that is about them. */
const forgetWaiting = () => w.t.admin`delete from jobs where kind = ${READ_JOB} and status = 'queued' and payload->>'trigger' = 'checks'`
const waiting = async () => ((await w.t.admin`select (payload->>'step')::int as step, extract(epoch from run_at - now())::int as seconds from jobs where kind = ${READ_JOB} and status = 'queued' and payload->>'trigger' = 'checks'`) as Array<{ step: number; seconds: number }>).map((r) => ({ ...r }))

const EVENTS = [GITLAB_WEBHOOK_JOB, AZURE_WEBHOOK_JOB, BITBUCKET_WEBHOOK_JOB, ...['pr-sync.link', 'pr-sync.unlink', 'pr-sync.backfill'].map(specsActivityJobKind)]
/** The hosts' events and what people did, then the reads that they queued; every job must work. */
async function settle(): Promise<void> {
  await forgetWaiting()
  for (const kind of [...EVENTS, BACKFILL_JOB, LOOK_JOB, READ_JOB]) expect((await run(kind)).filter(Boolean)).toEqual([])
}

interface Project {
  id: string
  key: string
}

async function aProject(repo: Connected | null, prSync: Partial<{ moveItems: boolean; doneOnMerge: boolean; commentOnPr: boolean }> = {}): Promise<Project> {
  const key = `P${(++made).toString(36).toUpperCase().padStart(3, '0')}`
  const id = await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, person(), { name: `Shop ${key}`, key, description: 'SPC-12', visibility: 'organisation' })
      await putMember(tx, sctx, person(), p.id, P.editor.userId, 'editor')
      if (repo) await connectRepository(tx, sctx, person(), p.id, { gitRepositoryId: repo.gitRepositoryId })
      return p.id
    },
    { userId: P.owner.userId },
  )
  if (Object.keys(prSync).length > 0) expect((await app.call(P.owner, 'PATCH', `${org()}/spec-projects/${id}/settings`, { prSync })).status).toBe(200)
  await settle()
  await forgetWaiting()
  return { id, key }
}

async function anItem(project: Project, title = 'Lock the account'): Promise<string> {
  const res = await app.call(P.editor, 'POST', `${org()}/spec-projects/${project.id}/work-items`, { title })
  expect(res.status).toBe(201)
  return res.body.key
}

async function item(key: string): Promise<WorkItemDetail> {
  const res = await app.call(P.viewer, 'GET', `${org()}/work-items/${key}`)
  expect(res.status).toBe(200)
  return WorkItemDetail.parse(res.body)
}
const linksOf = async (key: string) => (await item(key)).links.filter((l): l is Extract<WorkItemLink, { kind: 'pull_request' }> => l.kind === 'pull_request')
/** The item's status with its one pull request. */
const shown = async (key: string) => {
  const it = await item(key)
  const [link] = it.links.filter((l) => l.kind === 'pull_request')
  return link?.kind === 'pull_request' ? { status: it.status, state: link.ref.state, checks: link.ref.checks, review: link.ref.review } : { status: it.status }
}
const branch = (name: string) => `${name}-${++made}`

// ── the tests ───────────────────────────────────────────────────────────────

describe.each(HOSTS)('%s', (_name, connect) => {
  let repo: Connected
  let tell: (number: number, what: Said) => Promise<void>
  let project: Project

  beforeAll(async () => {
    // an organisation makes at most 10 connections an hour
    w.clock.now += 3_600_000
    repo = await connect()
    tell = await repo.hook()
    project = await aProject(repo)
  })

  test('a key in the title links it and moves the item; the end of the build, the approval and the merge follow', async () => {
    const key = await anItem(project)
    const number = repo.requests.open({ branch: branch('lockout'), title: `${key} Lock the account`, body: 'After five tries.' })
    repo.requests.build(number, 'running')
    repo.requests.needApproval(number)
    await tell(number, 'opened')
    await settle()
    expect(await shown(key)).toEqual({ status: 'in_review', state: 'open', checks: 'pending', review: 'review_required' })
    const [link] = await linksOf(key)
    expect(link).toMatchObject({ origin: 'mention', createdBy: null, ref: { provider: repo.provider, repo: repo.fullName, number, url: repo.addressOf(number), title: `${key} Lock the account`, staleSince: null } })
    const events = (await app.call(P.viewer, 'GET', `${org()}/work-items/${key}/events?limit=100`)).body.items.map((e: unknown) => WorkItemEvent.parse(e)) as WorkItemEvent[]
    expect(events.find((e) => e.field === 'status')).toMatchObject({ source: repo.provider, sourceRef: repo.nameOf(number), new: 'in_review', actorUserId: null })

    // no host tells when a build ends: it is asked after a minute, then after three
    expect(await waiting()).toEqual([{ step: 1, seconds: expect.any(Number) }])
    expect((await waiting())[0]!.seconds).toBeWithin(50, 61)
    expect((await run(READ_JOB)).filter(Boolean)).toEqual([])
    expect((await waiting())[0]).toMatchObject({ step: 2 })
    expect((await waiting())[0]!.seconds).toBeWithin(170, 181)
    repo.requests.build(number, 'passed')
    expect((await run(READ_JOB)).filter(Boolean)).toEqual([])
    expect(await shown(key)).toMatchObject({ checks: 'passing' })
    expect(await waiting()).toEqual([])

    repo.requests.review(number, 'approved')
    await tell(number, 'approved')
    await settle()
    expect(await shown(key)).toMatchObject({ status: 'in_review' })

    repo.requests.merge(number)
    await tell(number, 'merged')
    await settle()
    expect(await shown(key)).toMatchObject({ status: 'done', state: 'merged' })
    expect((await linksOf(key))[0]!.ref.mergedAt).toBeString()
    expect(await waiting()).toEqual([])
  })

  test('a draft puts the item in progress, ready puts it in review, and one that is closed leaves it where it was', async () => {
    const key = await anItem(project)
    const number = repo.requests.open({ branch: branch(key.toLowerCase()), title: 'Lock the account', draft: true })
    await tell(number, 'opened')
    await settle()
    expect(await shown(key)).toMatchObject({ status: 'in_progress', state: 'draft', checks: 'none' })
    repo.requests.edit(number, { draft: false })
    await tell(number, 'changed')
    await settle()
    expect(await shown(key)).toMatchObject({ status: 'in_review', state: 'open' })
    repo.requests.close(number)
    await tell(number, 'closed')
    await settle()
    const { status } = await item(key)
    expect(await shown(key)).toMatchObject({ state: 'closed' })
    expect(['in_progress', 'in_review']).toContain(status)
    await forgetWaiting()
  })

  test("the host's Revert button: its opening moves nothing, its merge ends Done, by the title and by the number", async () => {
    const text = { gitlab: 'This reverts merge request !N', azure_devops: 'Reverts !N', bitbucket: 'Reverts pull request #N' } as Record<string, string>
    for (const isNamed of [true, false]) {
      const key = await anItem(project)
      const number = repo.requests.open({ branch: branch('lockout'), title: isNamed ? `${key} Lock the account` : 'Lock the account' })
      if (!isNamed) expect((await app.call(P.editor, 'POST', `${org()}/work-items/${key}/links`, { kind: 'pull_request', url: repo.addressOf(number) })).status).toBe(201)
      await tell(number, 'opened')
      await settle()
      repo.requests.merge(number)
      await tell(number, 'merged')
      await settle()
      expect(await shown(key)).toMatchObject({ status: 'done', state: 'merged' })
      w.clock.now += 60_000
      const back = repo.requests.open({ branch: branch('revert-1a2b3c4d'), title: `Revert "${isNamed ? `${key} ` : ''}Lock the account"`, body: isNamed ? '' : text[repo.provider]!.replace('N', String(number)) })
      await tell(back, 'opened')
      await settle()
      expect((await item(key)).status).toBe('done')
      expect((await linksOf(key)).map((l) => [l.ref.number, l.ref.takesBack ?? false])).toEqual([[number, false], [back, true]])
      repo.requests.merge(back)
      await tell(back, 'merged')
      await settle()
      expect((await item(key)).status).toBe('in_progress')
    }
    await forgetWaiting()
  })

  test('one that names no item is read once and not asked for its checks; a key added later links it', async () => {
    const number = repo.requests.open({ branch: branch('chore'), title: 'Tidy up' })
    await tell(number, 'opened')
    for (const kind of EVENTS) expect((await run(kind)).filter(Boolean)).toEqual([])
    repo.asked()
    await settle()
    expect(repo.asked()).toHaveLength(1)
    expect(reads).toEqual([`${repo.provider}:not_found`])
    const key = await anItem(project)
    repo.requests.edit(number, { body: `Fixes ${key}` })
    await tell(number, 'changed')
    await settle()
    expect(await shown(key)).toMatchObject({ status: 'in_review' })
    await forgetWaiting()
  })

  test('the one of an export (SPC-13) lists the work items of its documents: it links none, and its merge finishes none', async () => {
    const [listed, titled] = [await anItem(project, 'Nobody began this'), await anItem(project, 'Named in the title')]
    const { status } = await item(listed)
    const head = branch('nexgile/specs/shop')
    await w.t.admin`
      insert into spec_exports (id, org_id, project_id, repository_id, base_branch, branch, status, step, finished_at)
      select ${Bun.randomUUIDv7()}, org_id, project_id, id, 'main', ${head}, 'opened', 'pull_request', now()
      from spec_project_repositories where project_id = ${project.id} and git_repository_id = ${repo.gitRepositoryId}`
    const number = repo.requests.open({ branch: head, title: `Specs for ${titled}`, body: `Work items: ${listed}, ${titled}` })
    await tell(number, 'opened')
    await settle()
    expect(await item(listed)).toMatchObject({ status, links: [] })
    expect(await shown(titled)).toMatchObject({ status: 'in_review', state: 'open' })
    repo.requests.merge(number)
    await tell(number, 'merged')
    await settle()
    expect(await item(listed)).toMatchObject({ status, links: [] })
    expect(await shown(titled)).toMatchObject({ status: 'done', state: 'merged' })
    await forgetWaiting()
  })

  test('linked by its address it is read at once; the link that a person removed does not come back', async () => {
    const key = await anItem(project)
    const number = repo.requests.open({ branch: branch('by-hand'), title: 'By hand' })
    const res = await app.call(P.editor, 'POST', `${org()}/work-items/${key}/links`, { kind: 'pull_request', url: repo.addressOf(number) })
    expect([res.status, res.body?.error ?? null]).toEqual([201, null])
    expect((await linksOf(key))[0]).toMatchObject({ origin: 'manual', ref: { provider: repo.provider, repo: repo.fullName, number, state: null } })
    await settle()
    expect(await shown(key)).toMatchObject({ status: 'in_review', state: 'open' })
    expect((await linksOf(key))[0]!.ref.title).toBe('By hand')
    const [link] = await linksOf(key)
    // the same again is the link that is there
    const again = await app.call(P.editor, 'POST', `${org()}/work-items/${key}/links`, { kind: 'pull_request', url: repo.addressOf(number) })
    expect([again.status, again.body.id]).toEqual([200, link!.id])
    expect((await app.call(P.editor, 'DELETE', `${org()}/work-items/${key}/links/${link!.id}`)).status).toBe(204)
    repo.requests.edit(number, { title: `${key} By hand` })
    await tell(number, 'changed')
    await settle()
    expect(await linksOf(key)).toEqual([])
    await forgetWaiting()
  })

  test('without a webhook: the backfill links what is there, and the hourly look finds what is new, what changed and what was merged', async () => {
    const quiet = await connect()
    const known = await aProject(null)
    const [before, merged] = [await anItem(known, 'Before'), await anItem(known, 'Merged before')]
    const first = quiet.requests.open({ branch: branch('before'), title: `${before} Before` })
    const old = quiet.requests.open({ branch: branch('old'), title: `${merged} Merged before` })
    quiet.requests.merge(old)
    quiet.requests.open({ branch: branch('other'), title: 'Something else' })
    await w.t.db.withOrg(A, (tx) => connectRepository(tx, sctx, person(), known.id, { gitRepositoryId: quiet.gitRepositoryId }), { userId: P.owner.userId })
    // as for a repository that was connected before the platform read its host's pull requests: the sweep asks for the backfill
    await w.t.admin`delete from jobs where kind = ${BACKFILL_JOB}`
    expect((await lookSweep(env)).backfills).toBeGreaterThanOrEqual(1)
    await settle()
    expect(await shown(before)).toMatchObject({ status: 'in_review', state: 'open' })
    // a merge from before it was connected is linked and closes nothing
    expect(await shown(merged)).toMatchObject({ status: 'backlog', state: 'merged' })

    const [fresh, quick] = [await anItem(known, 'Fresh'), await anItem(known, 'Quick')]
    const second = quiet.requests.open({ branch: branch('fresh'), title: `${fresh} Fresh` })
    const third = quiet.requests.open({ branch: branch('quick'), title: `${quick} Quick` })
    quiet.requests.merge(third)
    quiet.requests.merge(first)
    await w.t.admin`delete from jobs where kind = ${LOOK_JOB}`
    expect((await lookSweep(env)).looks).toBeGreaterThanOrEqual(1)
    await settle()
    expect(await shown(fresh)).toMatchObject({ status: 'in_review', state: 'open' })
    expect(await shown(quick)).toMatchObject({ status: 'done', state: 'merged' })
    expect(await shown(before)).toMatchObject({ status: 'done', state: 'merged' })
    // closed without a merge: no list has it, and its link is open
    quiet.requests.close(second)
    await w.t.admin`delete from jobs where kind = ${LOOK_JOB}`
    await lookSweep(env)
    await settle()
    expect(await shown(fresh)).toMatchObject({ state: 'closed' })
    // nothing is left to read: a look asks for the two lists only
    await w.t.admin`delete from jobs where kind = ${LOOK_JOB}`
    await lookSweep(env)
    expect((await run(LOOK_JOB)).filter(Boolean)).toEqual([])
    const queued = (await w.t.admin`select count(*)::int as n from jobs where kind = ${READ_JOB} and status = 'queued' and payload->>'repositoryId' = ${quiet.gitRepositoryId} and payload->>'trigger' = 'look'`) as Array<{ n: number }>
    expect(queued[0]!.n).toBe(0)
  })

  test('without a webhook, one that only its number says: the look finds what takes back a pull request that was linked by hand, open and merged', async () => {
    const quiet = await connect()
    const known = await aProject(quiet)
    const key = await anItem(known, 'Linked by hand')
    const number = quiet.requests.open({ branch: branch('lockout'), title: 'Lock the account' })
    expect((await app.call(P.editor, 'POST', `${org()}/work-items/${key}/links`, { kind: 'pull_request', url: quiet.addressOf(number) })).status).toBe(201)
    await settle()
    quiet.requests.merge(number)
    const lookNow = async () => {
      w.clock.now += 60_000
      await w.t.admin`delete from jobs where kind = ${LOOK_JOB}`
      expect((await lookSweep(env)).looks).toBeGreaterThanOrEqual(1)
      await settle()
    }
    await lookNow()
    expect(await shown(key)).toMatchObject({ status: 'done', state: 'merged' })
    const back = quiet.requests.open({ branch: branch('revert-1a2b3c4d'), title: 'Revert "Lock the account"', body: `Reverts ${quiet.provider === 'gitlab' || quiet.provider === 'azure_devops' ? '!' : 'pull request #'}${number}` })
    await lookNow()
    expect((await linksOf(key)).map((l) => [l.ref.number, l.ref.takesBack ?? false])).toEqual([[number, false], [back, true]])
    expect((await item(key)).status).toBe('done')
    quiet.requests.merge(back)
    await lookNow()
    expect((await item(key)).status).toBe('in_progress')
    // nothing is left to read
    await w.t.admin`delete from jobs where kind = ${LOOK_JOB}`
    await lookSweep(env)
    expect((await run(LOOK_JOB)).filter(Boolean)).toEqual([])
    const queued = (await w.t.admin`select count(*)::int as n from jobs where kind = ${READ_JOB} and status = 'queued' and payload->>'repositoryId' = ${quiet.gitRepositoryId} and payload->>'trigger' = 'look'`) as Array<{ n: number }>
    expect(queued[0]!.n).toBe(0)
  })

  test('the comment lists the items, once, and follows the links', async () => {
    const loud = await connect()
    const say = await loud.hook()
    const talks = await aProject(loud, { commentOnPr: true })
    const [one, two] = [await anItem(talks, 'Lock <b>it</b>'), await anItem(talks, 'Tell the person')]
    const number = loud.requests.open({ branch: branch('both'), title: `${one} and ${two}` })
    await say(number, 'opened')
    await settle()
    expect((await run(COMMENT_JOB)).filter(Boolean)).toEqual([])
    const ours = () => loud.comments(number).filter((text) => text.includes(`Work items linked to this ${loud.provider === 'gitlab' ? 'merge' : 'pull'} request`))
    expect(ours()).toHaveLength(1)
    expect(ours()[0]).toContain(`[${one}](${BASE}/o/`)
    expect(ours()[0]).toContain('Lock &lt;b')
    expect(ours()[0]).toContain(two)
    expect(ours()[0]!.startsWith(loud.provider === 'bitbucket' ? '[//]: # (nexgile-specs-links)' : MARKER)).toBe(true)

    // the same again writes nothing
    loud.asked()
    await say(number, 'changed')
    await settle()
    expect((await run(COMMENT_JOB)).filter(Boolean)).toEqual([])
    expect(loud.asked().filter((r) => /^(POST|PUT|PATCH) /.test(r))).toEqual([])

    const [link] = await linksOf(two)
    expect((await app.call(P.editor, 'DELETE', `${org()}/work-items/${two}/links/${link!.id}`)).status).toBe(204)
    await settle()
    expect((await run(COMMENT_JOB)).filter(Boolean)).toEqual([])
    expect(ours()).toHaveLength(1)
    expect(ours()[0]).toContain(one)
    expect(ours()[0]).not.toContain(two)
    await forgetWaiting()
  })

  test('a connection that stopped working marks the links; working again clears them', async () => {
    const key = await anItem(project)
    const number = repo.requests.open({ branch: branch('stale'), title: `${key} Stale` })
    await tell(number, 'opened')
    await settle()
    await w.t.admin`update git_token_credentials set state = 'invalid' where installation_id = ${repo.installationId}`
    await reconcile(env)
    await settle()
    expect((await linksOf(key))[0]!.ref).toMatchObject({ state: 'open', staleSince: new Date(w.clock.now).toISOString() })
    expect(reads).toContain(`${repo.provider}:refused`)
    await w.t.admin`update git_token_credentials set state = 'valid' where installation_id = ${repo.installationId}`
    await reconcile(env)
    await settle()
    expect((await linksOf(key))[0]!.ref).toMatchObject({ state: 'open', staleSince: null })
    await forgetWaiting()
  })

  test('switched off, an event is kept and nothing is read; the reconciliation catches up', async () => {
    const key = await anItem(project)
    const number = repo.requests.open({ branch: branch('switch'), title: `${key} Switch` })
    await tell(number, 'opened')
    await settle()
    repo.requests.merge(number)
    off.add(repo.provider)
    reads.length = 0
    await tell(number, 'merged')
    await settle()
    await reconcile(env)
    await settle()
    // the reconciliation reads the open ones of the other hosts, which are on
    expect(reads.filter((read) => read.startsWith(repo.provider))).toEqual([])
    expect(await shown(key)).toMatchObject({ status: 'in_review', state: 'open' })
    off.clear()
    await reconcile(env)
    await settle()
    expect(await shown(key)).toMatchObject({ status: 'done', state: 'merged' })
  })

  test('a pull request of the same name and number on GitHub is another one: its links are left alone, and an item may have both', async () => {
    const [ours, theirs, both] = [await anItem(project), await anItem(project), await anItem(project)]
    const number = repo.requests.open({ branch: branch('twin'), title: `${ours} and ${both} Twin` })
    for (const key of [theirs, both]) {
      const { id } = await item(key)
      await w.t.admin`insert into work_item_links (id, org_id, project_id, item_id, kind, ref, origin, created_at)
        values (${Bun.randomUUIDv7()}, ${A}, ${project.id}, ${id}, 'pull_request', ${JSON.stringify({ repo: repo.fullName, number, url: `https://github.com/${repo.fullName}/pull/${number}`, title: 'Of GitHub', state: 'open' })}::text::jsonb, 'manual', now())`
    }
    repo.requests.merge(number)
    await tell(number, 'merged')
    await settle()
    expect(await shown(ours)).toMatchObject({ status: 'done', state: 'merged' })
    const [link] = await linksOf(theirs)
    expect(link!.ref).toMatchObject({ title: 'Of GitHub', state: 'open' })
    expect(link!.ref.provider).toBeUndefined()
    expect((await linksOf(both)).map(({ ref }) => `${ref.provider ?? 'github'} ${ref.state}`).sort()).toEqual(['github open', `${repo.provider} merged`].sort())
    // one of them is open, so the item is not done
    expect((await item(both)).status).not.toBe('done')
  })

  test('the settings say that it may comment and when it told us, and a person reads the pull requests again', async () => {
    const read = async () => {
      const res = await app.call(P.viewer, 'GET', `${org()}/spec-projects/${project.id}/settings`)
      expect(res.status).toBe(200)
      return ProjectSettings.parse(res.body).pullRequests
    }
    const now = await read()
    expect(now.lastDeliveryAt).toBeString()
    expect(now.repositories).toEqual([expect.objectContaining({ fullName: repo.fullName, provider: repo.provider, removed: false, canComment: true, backfilledAt: expect.any(String), rescannedAt: null })])
    const key = await anItem(project)
    repo.requests.open({ branch: branch('rescan'), title: `${key} Never told` })
    const again = `${org()}/spec-projects/${project.id}/repositories/${now.repositories[0]!.id}/rescan`
    expect((await app.call(P.owner, 'POST', again, {})).status).toBe(202)
    expect((await app.call(P.owner, 'POST', again, {})).body.error.code).toBe('rescan_too_soon')
    await settle()
    expect(await shown(key)).toMatchObject({ status: 'in_review', state: 'open' })
    await w.t.admin`update git_token_credentials set state = 'expired' where installation_id = ${repo.installationId}`
    expect((await read()).repositories[0]).toMatchObject({ canComment: false })
    await w.t.admin`update git_token_credentials set state = 'valid' where installation_id = ${repo.installationId}`
    await forgetWaiting()
  })
})

test('a token that GitLab refuses marks the links, and a limit makes the read wait for its end', async () => {
  const repo = await onGitLab()
  const tell = await repo.hook()
  const project = await aProject(repo)
  const key = await anItem(project)
  const number = repo.requests.open({ branch: branch('limits'), title: `${key} Limits` })
  gitlab.failNext(1, 429, { retryAfter: '40', path: /\/merge_requests\/\d+$/ })
  await tell(number, 'opened')
  expect((await run(GITLAB_WEBHOOK_JOB)).filter(Boolean)).toEqual([])
  const [limited] = await run(READ_JOB)
  expect(limited).toBeInstanceOf(RetryJobAt)
  await settle()
  expect(await shown(key)).toMatchObject({ status: 'in_review' })
  gitlab.revoke(secrets.at(-1)!)
  await tell(number, 'changed')
  await settle()
  expect((await linksOf(key))[0]!.ref.staleSince).toBeString()
  await forgetWaiting()
})

test('the waits for the end of a build end', () => {
  expect(CHECKS_AGAIN_MINUTES.reduce((sum, m) => sum + m, 0)).toBeWithin(120, 300)
})
