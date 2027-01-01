/**
 * What the suites of differences (DFT-1 and after) share: two organisations, a repository on OPS-01's fake GitHub and one on PLT-06's
 * fake GitLab, and a project with requirements, a design and the job of the plan's example that deletes baskets after 60 days while
 * both documents say 90. Call `startWorld`, `nextTest` and `stopWorld` in the suite's `beforeAll`, `beforeEach` and `afterAll`.
 */
import { expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { Difference, DifferenceCounts, DifferenceList } from '@nexgile/platform-client'
import type { z } from 'zod'
import { startFakeGitHub, type FakeGitHub } from '../../../../../infra/dev/fake-github/server.ts'
import { createFakeGitLab, type FakeGitLab } from '../../../test/fakes/fake-gitlab.ts'
import { createFakeNetwork } from '../../../test/fakes/fake-network.ts'
import { FakeGitRepository, type FileContent } from '../../../test/fakes/git-repository.ts'
import { githubConfigOf } from '../../../test/helpers/github.ts'
import { testFixtures } from '../../../test/helpers/github-world.ts'
import { writeMarkdown } from '../../../test/helpers/feature-rules.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import type { FlagKey } from '../../flags/registry.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import type { AppDeps } from '../../http/deps.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { createGitTokenDeps } from '../../modules/git/connections.ts'
import type { GitEvent } from '../../modules/git/event-bus.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { MetricsRegistry } from '../../observability/metrics.ts'
import { materializeInTx } from '../../specs/collab/materialize.ts'
import { gitBlobSha } from '../../specs/repo-sync/git-host.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { differencesEnv, recordDifferences, registerDifferences, startDifferencePushes, type DifferencesEnv, type FoundBy, type FoundDifference } from '../differences/index.ts'
import { DIFFERENCES_PULL_REQUEST_JOB } from '../differences/pull-request.ts'
import { DIFFERENCES_MARKS_JOB, DIFFERENCES_PUSH_JOB, DIFFERENCES_SETTLE_JOB, DIFFERENCES_TELL_JOB, DIFFERENCES_WITHDRAW_JOB, TELL_AFTER_MS } from '../differences/queue.ts'
import { DIFFERENCES_REMIND_JOB, remindOfDifferences } from '../differences/remind.ts'

export type Host = 'github' | 'gitlab'
export type Files = Record<string, FileContent>
export const GITHUB = 'octo-org/shop'
export const GITLAB = 'acme/platform/shop'
export const GITLAB_PROJECT = 9718

export let gh: FakeGitHub
export let gitlab: FakeGitLab
export let w: OrgsWorld
export let app: WorldApp
export let off: WorldApp
export let deps: AppDeps
export let env: DifferencesEnv
export let queue: JobQueue
let stopPushes: () => void
export let sctx: SpecsContext
export let A = ''
export const on = { differences: true }
export const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'outsider', Person>
export const git: Record<Host, string> = { github: '', gitlab: '' }
export const repo = {} as Record<Host, FakeGitRepository>
export const registry = new JobRegistry()
export const log = createCapturingLogger({ env: 'test', version: 'test' })
export const org = () => `/api/v1/orgs/${A}`

let deliveries = 0
/** The host's event of a push, as its webhook brings it to the bus. */
export const pushEvent = (host: Host, branch: string, before: string | null, after: string | null): GitEvent => {
  const none = '0'.repeat(40)
  const payload = { ref: `refs/heads/${branch}`, before: before ?? none, after: after ?? none, ...(after === null ? { deleted: true } : {}) }
  return {
    provider: host,
    orgId: A,
    repositoryId: git[host],
    event: host === 'github' ? 'push' : 'Push Hook',
    action: null,
    deliveryId: `dft-${++deliveries}`,
    payload: { ...payload, ...(host === 'github' ? { repository: { default_branch: 'main' } } : { object_kind: 'push', project: { default_branch: 'main' } }) },
  } as unknown as GitEvent
}

/** Runs the queued jobs of a kind that are due at `at` (all of them without it); what each failed with, or null. */
export async function run(kind: string, at?: number): Promise<Array<Error | null>> {
  if (at === undefined) await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  else await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed') and run_at <= ${new Date(at)}`
  const out: Array<Error | null> = []
  for (const job of await queue.claim('differences-test', [kind], 200, 60)) {
    const ctx: JobContext = { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    const failed = await registry.get(job.kind)!.handler(job.payload, ctx).then(
      () => null,
      (err: unknown) => err as Error,
    )
    await (failed ? queue.fail(job.id, 'differences-test', failed) : queue.complete(job.id, 'differences-test'))
    out.push(failed)
  }
  return out
}
export const follow = async () => expect((await run(DIFFERENCES_PUSH_JOB)).filter(Boolean)).toEqual([])
/** Two minutes later: who was told, with how many and which one. */
export async function told(): Promise<Told[]> {
  w.clock.now += TELL_AFTER_MS + 1
  return toldNow()
}
export interface Told {
  who: string
  differences: number
  number: number | null
  elsewhere?: number
}
export const nameOf = (id: string) => Object.entries(P).find(([, p]) => p.userId === id)?.[0] ?? id
/** The messages of the jobs that are due now. Each is taken away, so that whoever had one can have another one on the same day. */
export async function toldNow(): Promise<Told[]> {
  expect((await run(DIFFERENCES_TELL_JOB, w.clock.now)).filter(Boolean)).toEqual([])
  const rows = await messages<Omit<Told, 'who'>>('specs.drift.differences_waiting')
  await w.t.admin`delete from email_outbox where org_id = ${A} and template = 'specs.drift.differences_waiting'`
  await w.t.admin`delete from notifications where org_id = ${A} and type = 'specs.drift.differences_waiting'`
  return rows.map(({ who, payload: { differences, number, elsewhere } }) => ({ who, differences, number, ...(elsewhere === undefined ? {} : { elsewhere }) }))
}
/** The messages of a type that people have now, by name. */
export async function messages<T>(type: string): Promise<Array<{ who: string; payload: T }>> {
  const rows = (await w.t.admin`select user_id, payload from notifications where org_id = ${A} and type = ${type} order by created_at, id`) as Array<{ user_id: string; payload: T }>
  return rows.map((r) => ({ who: nameOf(r.user_id), payload: r.payload })).sort((a, b) => a.who.localeCompare(b.who))
}
/** The hourly job at this moment. */
export const remind = () => remindOfDifferences({ ...env, now: () => w.clock.now })

/** The fakes, the world of two organisations and what runs in the process. `name`: the start of the organisations' addresses. */
/** `closed` are switches that are off, as the default of each may change. */
export async function startWorld(name: string, { closed = [] }: { closed?: readonly FlagKey[] } = {}): Promise<void> {
  const fixtures = testFixtures()
  fixtures.repositories = [{ fullName: GITHUB, id: 52_180, private: true, defaultBranch: 'main' }]
  fixtures.installations = [{ id: 42, account: 'octo-org', repositorySelection: 'selected', repositories: [GITHUB], users: ['octo-owner'] }]
  gh = await startFakeGitHub({ port: 0, fixtures })
  gitlab = createFakeGitLab({ baseUrl: 'https://gitlab.test' })
  gitlab.addGroup({ id: 77, fullPath: 'acme' })
  gitlab.addGroup({ id: 78, fullPath: 'acme/platform', parentId: 77 })
  gitlab.addProject({ id: GITLAB_PROJECT, path: 'shop', groupId: 78 })
  gitlab.seedRepository(GITLAB_PROJECT, { 'README.md': '# Shop\n' })
  repo.github = new FakeGitRepository(join(gh.gitRoot, `${GITHUB}.git`))
  repo.gitlab = new FakeGitRepository(gitlab.repositoryPath(GITLAB_PROJECT))
  const net = createFakeNetwork()
  net.route('gitlab.test', { addresses: ['93.184.215.14'], port: gitlab.port })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) }, closed })
  const c = await twoOrgs(w, name)
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.commenter = await w.signIn(`${name}-commenter@a.test`)
  await addMember(w, A, P.commenter, 'editor')
  P.outsider = c.members.B.owner
  const gitTokens = {
    ...createGitTokenDeps({ db: w.t.db, config: w.config, auditSink: w.deps.auditSink, logger: log.logger, keys: w.deps.keys, registry: new MetricsRegistry(), now: () => w.clock.now }),
    fetchRules: { resolve: net.resolve, fetch: net.fetch },
  }
  deps = { ...w.deps, gitTokens, logger: log.logger, now: () => w.clock.now }
  app = w.app({ deps: { gitTokens } })
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.drift_differences', { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  off = w.app({ deps: { gitTokens, flags } })
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)
  env = { ...differencesEnv(deps), enabled: () => on.differences }
  registerDifferences(registry, deps)
  stopPushes = startDifferencePushes(deps, deps.git.bus)
  const now = new Date()
  const installation = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${{ checks: 'read', contents: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  git.github = Bun.randomUUIDv7()
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${git.github}, ${A}, ${installation}, 'github', '52180', ${GITHUB}, 'main', true, ${`${gh.webUrl}/${GITHUB}`}, ${`${gh.webUrl}/${GITHUB}.git`}, ${now})`
  const token = `glpat-${randomBytes(15).toString('base64url')}`
  gitlab.addToken(token, { kind: 'project', targetId: GITLAB_PROJECT, scopes: ['read_api', 'read_repository'] })
  const connected = await app.call(P.owner, 'POST', `${org()}/git/connections`, { provider: 'gitlab', baseUrl: 'https://gitlab.test', token, label: 'shop' })
  expect(connected.status).toBe(201)
  git.gitlab = connected.body.repositories[0].id
}

/** Ends it all; no line of a log has a path, an extract, a question or a reason of the differences. */
export async function stopWorld(): Promise<void> {
  stopPushes?.()
  gitlab?.stop()
  if (w) {
    const lines = [...log.lines, ...w.lines].join('\n')
    // no path, no extract, no question and no reason in a log line
    for (const word of ['jobs/case-', 'KEEP_DAYS', 'is a basket kept', 'only the example']) expect(lines.includes(word)).toBe(false)
    await w.close()
  }
  await gh?.stop()
}

/** Before each test: nothing of the last one is left to run. */
export async function nextTest(): Promise<void> {
  gh.clearFaults()
  on.differences = true
  // the pushes of this test are not looked at for the projects of earlier ones
  await w.t.admin`update spec_projects set archived_at = now() where org_id = ${A} and archived_at is null`
  await w.t.admin`delete from jobs where kind in (${DIFFERENCES_PUSH_JOB}, ${DIFFERENCES_TELL_JOB}, ${DIFFERENCES_PULL_REQUEST_JOB}, ${DIFFERENCES_MARKS_JOB}, ${DIFFERENCES_SETTLE_JOB}, ${DIFFERENCES_WITHDRAW_JOB}, ${DIFFERENCES_REMIND_JOB})`
  await toldNow()
  w.clock.now += 3_601_000
}

// ── helpers ─────────────────────────────────────────────────────────────────

export const REQUIREMENTS = (days = '90 days', more = '') => `# Requirements

## Requirement 1: Accounts

### Acceptance criteria

1.1 The shop SHALL sign a shopper out after 30 minutes.

## Requirement 2: Saved basket

### Acceptance criteria

2.1 WHEN a shopper leaves THEN the shop SHALL keep the basket.
2.2 The shop SHALL keep a saved basket for ${days}.
2.3 The shop SHALL delete a saved basket ${days} after the last visit.
${more}`
export const DESIGN = (days = '90 days') => `# Design

## Overview

The shop has a store for baskets.

## Clean-up of baskets

The job clear-baskets runs every night. It deletes baskets that nobody opened for ${days}.

## Sign-in

A session ends after 30 minutes.
`
/** `jobs/clear-baskets.ts` with the constant on line 6, after `above` more lines. */
export const CODE = (days: number | string = 60, above = 0, name = 'KEEP_DAYS') => `import { db } from '../db'
import { log } from '../log'

${'// more words of the job\n'.repeat(above)}const DAY_MS = 24 * 60 * 60 * 1000
/** Baskets that nobody opened for this long are deleted. */
const ${name} = ${days}

export async function clearBaskets(now: Date) {
  const before = new Date(now.getTime() - ${name} * DAY_MS)
  const count = await db.baskets.deleteOlderThan(before)
  log.info('baskets deleted', { count })
}
`

export let n = 0
export interface Scene {
  host: Host
  projectId: string
  specId: string
  /** The project's connection. */
  at: string
  requirements: string
  design: string
  /** The scene's own folder. */
  dir: string
  /** The job's file and the commit that has it. */
  file: string
  commit: string
}

export const actor = () => ({ userId: P.owner.userId, source: 'person' as const })
let commits = 0
export const headOf = (host: Host) => repo[host].head('main')
export function commit(host: Host, files: Files): string {
  return repo[host].write('main', files, { parent: headOf(host)!, message: `commit ${++commits}` })!
}
/** A push of these files to the default branch, with its event and its jobs: the new head. */
export async function push(s: Scene, files: Files): Promise<string> {
  const before = headOf(s.host)
  const after = commit(s.host, files)
  await deps.git.bus.publish(pushEvent(s.host, 'main', before, after))
  await follow()
  return after
}

/** A project with a spec, both documents, its repository, and the job's file that says 60. `live`: documents that the co-editing service can open. */
export async function scene(o: { host?: Host; repository?: boolean; live?: boolean; markdown?: { requirements: string; design: string } } = {}): Promise<Scene> {
  const host = o.host ?? 'github'
  const key = `DF${++n}`
  const made = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor(), { name: 'Shop', key, description: 'DFT-1', visibility: 'private' })
      for (const role of ['editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, actor(), project.id, P[role].userId, role)
      const { spec, documents } = await createSpec(tx, sctx, actor(), project.id, { name: 'Baskets', type: 'feature', description: 'Baskets of the shop', ...(o.live ? { markdown: o.markdown ?? { requirements: REQUIREMENTS(), design: DESIGN() } } : {}) })
      const of = (kind: string) => documents.find((d) => d.kind === kind)!.id
      if (!o.live) {
        await writeMarkdown(tx, of('requirements'), REQUIREMENTS())
        await writeMarkdown(tx, of('design'), DESIGN())
      }
      return { projectId: project.id, specId: spec.id, requirements: of('requirements'), design: of('design') }
    },
    { userId: P.owner.userId },
  )
  let at = ''
  if (o.repository !== false) {
    const connection = await app.call(P.owner, 'POST', `${org()}/spec-projects/${made.projectId}/repositories`, { gitRepositoryId: git[host] })
    expect(connection.status).toBe(201)
    at = connection.body.id
  }
  const dir = `jobs/case-${n}`
  const file = `${dir}/clear-baskets.ts`
  return { host, ...made, at, dir, file, commit: commit(host, { [file]: CODE() }) }
}

export type Code = FoundDifference['code'][number]
/** The constant as a check reads it at a commit. */
export function code(s: Scene, o: Partial<Code> & { text?: string; name?: string } = {}): Code {
  const at = o.commit ?? s.commit
  const path = o.path ?? s.file
  const text = o.text ?? Buffer.from(Bun.spawnSync(['git', '-C', repo[s.host].dir, 'show', `${at}:${path}`]).stdout).toString()
  const lines = text.split('\n')
  const line = o.lineFrom ?? lines.findIndex((l) => l.startsWith(`const ${o.name ?? 'KEEP_DAYS'} =`)) + 1
  return { repositoryId: git[s.host], commit: at, path, lineFrom: line, code: o.code ?? lines[line - 1]!, value: o.value === undefined ? '60 days' : o.value, file: lines }
}
export const requirement = (s: Scene, anchor = '2.2', more: Partial<FoundDifference['passages'][number]> = {}) => ({ documentId: s.requirements, anchor, value: '90 days', ...more })
export const design = (s: Scene, more: Partial<FoundDifference['passages'][number]> = {}) => ({ documentId: s.design, anchor: 'Clean-up of baskets', says: 'It deletes baskets that nobody opened for 90 days.', value: '90 days', ...more })
/** The difference of the plan: requirement 90, design 90, code 60. */
export const basket = (s: Scene, o: Partial<FoundDifference> = {}): FoundDifference => ({ question: 'How long is a basket kept?', passages: [requirement(s), design(s)], code: [code(s)], opinion: { side: 'text', reason: 'The pull request says that baskets take too much space.' }, ...o })

export const pr = (s: Scene, number = 214, merged = true) => ({ repositoryId: git[s.host], number, title: 'Smaller basket table', author: 'mia-member', mergedAt: merged ? new Date(w.clock.now - 60_000) : null })
let keys = 0
export const byPullRequest = (s: Scene, o: { number?: number; merged?: boolean; commit?: string; key?: string } = {}): FoundBy => ({ by: 'pull_request', key: o.key ?? `check-${++keys}`, commit: o.commit ?? s.commit, pullRequest: pr(s, o.number, o.merged ?? true) })
export const byAutomation = (s: Scene, o: { commit?: string; key?: string } = {}): FoundBy => ({ by: 'automation', key: o.key ?? `run-${++keys}`, commit: o.commit ?? s.commit, repositoryId: git[s.host] })
/** What was written down, without the state (the routes say it). */
export async function record(s: Scene, source: FoundBy, ...found: FoundDifference[]) {
  const all = await recordDifferences(env, A, s.projectId, source, found)
  return all.map((r) => (r.is === 'refused' ? r : { is: r.is, id: r.id, number: r.number }))
}
/** A scene with the difference of the plan, that waits. */
export async function withBasket(o: Parameters<typeof scene>[0] = {}): Promise<Scene> {
  const s = await scene(o)
  expect(await record(s, byPullRequest(s), basket(s))).toEqual([{ is: 'new', id: expect.any(String), number: 1 }])
  await follow()
  return s
}

export const path = (s: Scene, rest = '') => `${org()}/spec-projects/${s.projectId}/differences${rest}`
export type Diff = z.infer<typeof Difference>
export async function list(s: Scene, query = 'state=all', who = P.viewer): Promise<Diff[]> {
  const res = await app.call(who, 'GET', path(s, query ? `?${query}` : ''))
  expect(res.status).toBe(200)
  return DifferenceList.parse(res.body).items
}
export async function one(s: Scene, number = 1, who = P.viewer): Promise<Diff> {
  const res = await app.call(who, 'GET', path(s, `/${number}`))
  expect(res.status).toBe(200)
  return Difference.parse(res.body)
}
export const counts = async (s: Scene, who = P.viewer) => DifferenceCounts.parse((await app.call(who, 'GET', path(s, '/counts'))).body)
export const decide = (s: Scene, who: Person, body: unknown, number = 1) => app.call(who, 'POST', path(s, `/${number}/decide`), body)
export const handOver = (s: Scene, who: Person, userId: string | null, number = 1, words?: string) => app.call(who, 'POST', path(s, `/${number}/hand-over`), { userId, ...(words === undefined ? {} : { words }) })
export const reopen = (s: Scene, who: Person, number = 1) => app.call(who, 'POST', path(s, `/${number}/reopen`))
export const failure = (res: { status: number; body: any }) => [res.status, res.body?.error?.code, res.body?.error?.details?.reason].filter((v) => v !== undefined)

/** The text of a document as its room writes it down. */
export async function write(documentId: string, markdown: string, who = P.editor): Promise<void> {
  const out = await w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink } as never, { documentId, markdown, actorUserId: who.userId, maxBytes: 1_000_000 }), { userId: who.userId })
  expect(out.status).toBe('changed')
}

/** The document's file in the repository, as an export left it. */
export async function exported(s: Scene, documentId: string, file: string, markdown: string): Promise<void> {
  await w.t.admin`insert into spec_sync_states (org_id, document_id, repository_id, path, base_markdown, base_blob_sha, base_commit_sha)
    values (${A}, ${documentId}, ${s.at}, ${file}, ${markdown}, ${gitBlobSha(new TextEncoder().encode(markdown))}, ${'b'.repeat(40)})`
}

/** The audit rows of a project's differences, oldest first. */
export async function audited(s: Scene): Promise<Array<{ action: string; actor: string | null; details: Record<string, unknown> }>> {
  const rows = (await w.t.admin`
    select action, actor_type, actor_id, details from audit_events where org_id = ${A} and action like 'specs.difference.%' and details ->> 'project_id' = ${s.projectId} order by id`) as Array<{ action: string; actor_type: string; actor_id: string | null; details: Record<string, unknown> }>
  return rows.map((r) => ({ action: r.action.slice('specs.difference.'.length), actor: r.actor_type === 'user' ? r.actor_id : null, details: r.details }))
}
export const steps = async (s: Scene) => (await audited(s)).map((r) => r.action)
