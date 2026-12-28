/**
 * DFT-1 on PostgreSQL, OPS-01's fake GitHub and PLT-06's fake GitLab with real repositories: what checks and people find is
 * written down as differences (record.ts), pushes and changes of documents are followed (follow-code.ts, follow-text.ts),
 * people answer through the routes, and are told once (tell.ts).
 *
 * - Never twice: twelve ways to find the same difference again are one record with their findings, two checks at one moment
 *   too; six that only look alike stay apart.
 * - The states: each way there and back, by a person, a push, a text or a check, each with its audit row.
 * - A pull request before its merge, after it, and closed without one.
 * - Readers: the other organisation, somebody who may not open the repository, the roles.
 * - What goes away: a document, a repository, a branch, a passage, a constant.
 * - Two people at once, the same request twice, input that is empty, wrong or too large, a host that fails, secrets.
 * - A project with 1,000 differences: how long the list takes.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { Difference, DifferenceCounts, DifferenceList, DIFFERENCE_LIMITS } from '@nexgile/platform-client'
import type { z } from 'zod'
import { startFakeGitHub, type FakeGitHub } from '../../../../../infra/dev/fake-github/server.ts'
import { createFakeGitLab, type FakeGitLab } from '../../../test/fakes/fake-gitlab.ts'
import { createFakeNetwork } from '../../../test/fakes/fake-network.ts'
import { FakeGitRepository, type FileContent } from '../../../test/fakes/git-repository.ts'
import { githubConfigOf } from '../../../test/helpers/github.ts'
import { testFixtures } from '../../../test/helpers/github-world.ts'
import { writeMarkdown } from '../../../test/helpers/feature-rules.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import type { AppDeps } from '../../http/deps.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../jobs/registry.ts'
import { createGitTokenDeps } from '../../modules/git/connections.ts'
import type { GitEvent } from '../../modules/git/event-bus.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { MetricsRegistry } from '../../observability/metrics.ts'
import type { ExportPartContext } from '../../privacy/index.ts'
import { materializeInTx } from '../../specs/collab/materialize.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { differencesEnv, endDifferences, recordDifferences, registerDifferences, settlePullRequest, startDifferencePushes, type DifferencesEnv, type FoundBy, type FoundDifference } from '../differences/index.ts'
import { differencesPart } from '../differences/privacy.ts'
import { DIFFERENCES_PUSH_JOB, DIFFERENCES_TELL_JOB, TELL_AFTER_MS } from '../differences/queue.ts'

setDefaultTimeout(90_000)

type Host = 'github' | 'gitlab'
type Files = Record<string, FileContent>
const GITHUB = 'octo-org/shop'
const GITLAB = 'acme/platform/shop'
const GITLAB_PROJECT = 9718

let gh: FakeGitHub
let gitlab: FakeGitLab
let w: OrgsWorld
let app: WorldApp
let off: WorldApp
let deps: AppDeps
let env: DifferencesEnv
let queue: JobQueue
let stopPushes: () => void
let sctx: SpecsContext
let A = ''
const on = { differences: true }
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'outsider', Person>
const git: Record<Host, string> = { github: '', gitlab: '' }
const repo = {} as Record<Host, FakeGitRepository>
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const org = () => `/api/v1/orgs/${A}`

let deliveries = 0
/** The host's event of a push, as its webhook brings it to the bus. */
const pushEvent = (host: Host, branch: string, before: string | null, after: string | null): GitEvent => {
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
async function run(kind: string, at?: number): Promise<Array<Error | null>> {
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
const follow = async () => expect((await run(DIFFERENCES_PUSH_JOB)).filter(Boolean)).toEqual([])
/** Two minutes later: who was told, with how many and which one. */
async function told(): Promise<Array<{ who: string; differences: number; number: number | null }>> {
  w.clock.now += TELL_AFTER_MS + 1
  expect((await run(DIFFERENCES_TELL_JOB)).filter(Boolean)).toEqual([])
  return toldNow()
}
async function toldNow() {
  const rows = (await w.t.admin`delete from notifications where org_id = ${A} and type = 'specs.drift.differences_waiting' returning user_id, payload`) as Array<{ user_id: string; payload: { differences: number; number: number | null } }>
  const name = (id: string) => Object.entries(P).find(([, p]) => p.userId === id)?.[0] ?? id
  return rows.map((r) => ({ who: name(r.user_id), differences: r.payload.differences, number: r.payload.number })).sort((a, b) => a.who.localeCompare(b.who))
}

beforeAll(async () => {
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
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  const c = await twoOrgs(w, 'differ')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.commenter = await w.signIn('differ-commenter@a.test')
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
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${{ contents: 'write', metadata: 'read', pull_requests: 'write' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  git.github = Bun.randomUUIDv7()
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${git.github}, ${A}, ${installation}, 'github', '52180', ${GITHUB}, 'main', true, ${`${gh.webUrl}/${GITHUB}`}, ${`${gh.webUrl}/${GITHUB}.git`}, ${now})`
  const token = `glpat-${randomBytes(15).toString('base64url')}`
  gitlab.addToken(token, { kind: 'project', targetId: GITLAB_PROJECT, scopes: ['read_api', 'read_repository'] })
  const connected = await app.call(P.owner, 'POST', `${org()}/git/connections`, { provider: 'gitlab', baseUrl: 'https://gitlab.test', token, label: 'shop' })
  expect(connected.status).toBe(201)
  git.gitlab = connected.body.repositories[0].id
}, 120_000)

afterAll(async () => {
  stopPushes?.()
  gitlab?.stop()
  if (w) {
    const lines = [...log.lines, ...w.lines].join('\n')
    // no path, no extract, no question and no reason in a log line
    for (const word of ['jobs/case-', 'KEEP_DAYS', 'is a basket kept', 'only the example']) expect(lines.includes(word)).toBe(false)
    await w.close()
  }
  await gh?.stop()
}, 60_000)

beforeEach(async () => {
  gh.clearFaults()
  on.differences = true
  // the pushes of this test are not looked at for the projects of earlier ones
  await w.t.admin`update spec_projects set archived_at = now() where org_id = ${A} and archived_at is null`
  await w.t.admin`delete from jobs where kind in (${DIFFERENCES_PUSH_JOB}, ${DIFFERENCES_TELL_JOB})`
  await toldNow()
  w.clock.now += 3_601_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

const REQUIREMENTS = (days = '90 days', more = '') => `# Requirements

## Requirement 1: Accounts

### Acceptance criteria

1.1 The shop SHALL sign a shopper out after 30 minutes.

## Requirement 2: Saved basket

### Acceptance criteria

2.1 WHEN a shopper leaves THEN the shop SHALL keep the basket.
2.2 The shop SHALL keep a saved basket for ${days}.
2.3 The shop SHALL delete a saved basket ${days} after the last visit.
${more}`
const DESIGN = (days = '90 days') => `# Design

## Overview

The shop has a store for baskets.

## Clean-up of baskets

The job clear-baskets runs every night. It deletes baskets that nobody opened for ${days}.

## Sign-in

A session ends after 30 minutes.
`
/** `jobs/clear-baskets.ts` with the constant on line 6, after `above` more lines. */
const CODE = (days: number | string = 60, above = 0, name = 'KEEP_DAYS') => `import { db } from '../db'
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

let n = 0
interface Scene {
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

const actor = () => ({ userId: P.owner.userId, source: 'person' as const })
let messages = 0
const headOf = (host: Host) => repo[host].head('main')
function commit(host: Host, files: Files): string {
  return repo[host].write('main', files, { parent: headOf(host)!, message: `commit ${++messages}` })!
}
/** A push of these files to the default branch, with its event and its jobs: the new head. */
async function push(s: Scene, files: Files): Promise<string> {
  const before = headOf(s.host)
  const after = commit(s.host, files)
  await deps.git.bus.publish(pushEvent(s.host, 'main', before, after))
  await follow()
  return after
}

/** A project with a spec, both documents, its repository, and the job's file that says 60. */
async function scene(o: { host?: Host; repository?: boolean } = {}): Promise<Scene> {
  const host = o.host ?? 'github'
  const key = `DF${++n}`
  const made = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor(), { name: 'Shop', key, description: 'DFT-1', visibility: 'private' })
      for (const role of ['editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, actor(), project.id, P[role].userId, role)
      const { spec, documents } = await createSpec(tx, sctx, actor(), project.id, { name: 'Baskets', type: 'feature', description: 'Baskets of the shop' })
      const of = (kind: string) => documents.find((d) => d.kind === kind)!.id
      await writeMarkdown(tx, of('requirements'), REQUIREMENTS())
      await writeMarkdown(tx, of('design'), DESIGN())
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

type Code = FoundDifference['code'][number]
/** The constant as a check reads it at a commit. */
function code(s: Scene, o: Partial<Code> & { text?: string; name?: string } = {}): Code {
  const at = o.commit ?? s.commit
  const path = o.path ?? s.file
  const text = o.text ?? Buffer.from(Bun.spawnSync(['git', '-C', repo[s.host].dir, 'show', `${at}:${path}`]).stdout).toString()
  const lines = text.split('\n')
  const line = o.lineFrom ?? lines.findIndex((l) => l.startsWith(`const ${o.name ?? 'KEEP_DAYS'} =`)) + 1
  return { repositoryId: git[s.host], commit: at, path, lineFrom: line, code: o.code ?? lines[line - 1]!, value: o.value === undefined ? '60 days' : o.value, file: lines }
}
const requirement = (s: Scene, anchor = '2.2', more: Partial<FoundDifference['passages'][number]> = {}) => ({ documentId: s.requirements, anchor, value: '90 days', ...more })
const design = (s: Scene, more: Partial<FoundDifference['passages'][number]> = {}) => ({ documentId: s.design, anchor: 'Clean-up of baskets', says: 'It deletes baskets that nobody opened for 90 days.', value: '90 days', ...more })
/** The difference of the plan: requirement 90, design 90, code 60. */
const basket = (s: Scene, o: Partial<FoundDifference> = {}): FoundDifference => ({ question: 'How long is a basket kept?', passages: [requirement(s), design(s)], code: [code(s)], opinion: { side: 'text', reason: 'The pull request says that baskets take too much space.' }, ...o })

const pr = (s: Scene, number = 214, merged = true) => ({ repositoryId: git[s.host], number, title: 'Smaller basket table', author: 'mia-member', mergedAt: merged ? new Date(w.clock.now - 60_000) : null })
let keys = 0
const byPullRequest = (s: Scene, o: { number?: number; merged?: boolean; commit?: string; key?: string } = {}): FoundBy => ({ by: 'pull_request', key: o.key ?? `check-${++keys}`, commit: o.commit ?? s.commit, pullRequest: pr(s, o.number, o.merged ?? true) })
const byAutomation = (s: Scene, o: { commit?: string; key?: string } = {}): FoundBy => ({ by: 'automation', key: o.key ?? `run-${++keys}`, commit: o.commit ?? s.commit, repositoryId: git[s.host] })
const record = (s: Scene, source: FoundBy, ...found: FoundDifference[]) => recordDifferences(env, A, s.projectId, source, found)
/** A scene with the difference of the plan, that waits. */
async function withBasket(o: Parameters<typeof scene>[0] = {}): Promise<Scene> {
  const s = await scene(o)
  expect(await record(s, byPullRequest(s), basket(s))).toEqual([{ is: 'new', id: expect.any(String), number: 1 }])
  await follow()
  return s
}

const path = (s: Scene, rest = '') => `${org()}/spec-projects/${s.projectId}/differences${rest}`
type Diff = z.infer<typeof Difference>
async function list(s: Scene, query = 'state=all', who = P.viewer): Promise<Diff[]> {
  const res = await app.call(who, 'GET', path(s, query ? `?${query}` : ''))
  expect(res.status).toBe(200)
  return DifferenceList.parse(res.body).items
}
async function one(s: Scene, number = 1, who = P.viewer): Promise<Diff> {
  const res = await app.call(who, 'GET', path(s, `/${number}`))
  expect(res.status).toBe(200)
  return Difference.parse(res.body)
}
const counts = async (s: Scene, who = P.viewer) => DifferenceCounts.parse((await app.call(who, 'GET', path(s, '/counts'))).body)
const decide = (s: Scene, who: Person, body: unknown, number = 1) => app.call(who, 'POST', path(s, `/${number}/decide`), body)
const handOver = (s: Scene, who: Person, userId: string | null, number = 1) => app.call(who, 'POST', path(s, `/${number}/hand-over`), { userId })
const reopen = (s: Scene, who: Person, number = 1) => app.call(who, 'POST', path(s, `/${number}/reopen`))
const failure = (res: { status: number; body: any }) => [res.status, res.body?.error?.code, res.body?.error?.details?.reason].filter((v) => v !== undefined)

/** The text of a document as its room writes it down. */
async function write(documentId: string, markdown: string, who = P.editor): Promise<void> {
  const out = await w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink } as never, { documentId, markdown, actorUserId: who.userId, maxBytes: 1_000_000 }), { userId: who.userId })
  expect(out.status).toBe('changed')
}

/** The audit rows of a project's differences, oldest first. */
async function audited(s: Scene): Promise<Array<{ action: string; actor: string | null; details: Record<string, unknown> }>> {
  const rows = (await w.t.admin`
    select action, actor_type, actor_id, details from audit_events where org_id = ${A} and action like 'specs.difference.%' and details ->> 'project_id' = ${s.projectId} order by id`) as Array<{ action: string; actor_type: string; actor_id: string | null; details: Record<string, unknown> }>
  return rows.map((r) => ({ action: r.action.slice('specs.difference.'.length), actor: r.actor_type === 'user' ? r.actor_id : null, details: r.details }))
}
const steps = async (s: Scene) => (await audited(s)).map((r) => r.action)

// ── the normal way ──────────────────────────────────────────────────────────

describe.each(['github', 'gitlab'] as const)('from a merge to the end on %s', (host) => {
  test('found by the check of a pull request, listed, decided, gone with the push that repairs it, and open again when it comes back', async () => {
    const s = await withBasket({ host })
    const d = await one(s)
    expect(d).toMatchObject({
      number: 1,
      question: 'How long is a basket kept?',
      state: 'open',
      waits: true,
      waitsForMe: false,
      beforeMerge: false,
      since: new Date(w.clock.now - 60_000).toISOString(),
      pullRequest: { number: 214, title: 'Smaller basket table', author: 'mia-member', mergedAt: expect.any(String), url: expect.stringContaining('214') },
      responsible: { userId: P.owner.userId, why: 'drift_settings' },
      opinion: { side: 'text', reason: 'The pull request says that baskets take too much space.' },
      asked: null,
      decision: null,
      ended: null,
      item: null,
      findings: [{ by: 'pull_request', pullRequest: 214, commit: s.commit }],
      may: { codeWrong: false, textWrong: false, notADifference: false, ask: false, handOver: false, reopen: false },
      version: 1,
    })
    expect(d.places).toMatchObject([
      { kind: 'requirement', readable: true, says: 'The shop SHALL keep a saved basket for 90 days.', value: '90 days', gone: false, anchor: '2.2', document: { id: s.requirements, specSlug: expect.any(String) }, code: null },
      { kind: 'design', readable: true, says: 'It deletes baskets that nobody opened for 90 days.', value: '90 days', heading: 'Clean-up of baskets', document: { id: s.design }, code: null },
      { kind: 'code', readable: true, says: 'const KEEP_DAYS = 60', value: '60 days', gone: false, by: { userId: null, name: 'mia-member' }, code: { repository: host === 'github' ? GITHUB : GITLAB, provider: host, path: s.file, lineFrom: 6, lineTo: 6, commit: s.commit, url: expect.stringContaining('clear-baskets.ts') } },
    ])
    expect(await list(s, '')).toEqual([d])
    expect(await counts(s, P.owner)).toEqual({ mine: 1, waiting: 1, decided: 0, gone: 0, documents: [s.requirements, s.design].sort().map((documentId) => ({ documentId, waiting: 1 })) })
    expect(await counts(s)).toMatchObject({ mine: 0, waiting: 1 })
    expect(await told()).toEqual([{ who: 'owner', differences: 1, number: 1 }])

    const decided = await decide(s, P.editor, { answer: 'code_wrong', reason: 'The requirement was agreed.', version: d.version })
    expect(decided.status).toBe(200)
    expect(decided.body).toMatchObject({ state: 'code_wrong', waits: false, decision: { by: { userId: P.editor.userId }, reason: 'The requirement was agreed.' }, may: { codeWrong: false, reopen: true, handOver: true } })
    expect(await list(s, '')).toEqual([])
    expect(await list(s, 'state=decided')).toHaveLength(1)

    // the lines above it move first
    const moved = await push(s, { [s.file]: CODE(60, 3) })
    expect((await one(s)).places[2]).toMatchObject({ code: { commit: moved, lineFrom: 9, lineTo: 9 }, value: '60 days' })
    const repaired = await push(s, { [s.file]: CODE(90, 3) })
    const gone = await one(s)
    expect(gone).toMatchObject({ state: 'gone', waits: false, ended: { why: 'agree', commit: repaired, commitUrl: expect.stringContaining(repaired), document: null, sameAs: null }, decision: { by: { userId: P.editor.userId } } })
    expect(gone.places[2]).toMatchObject({ says: 'const KEEP_DAYS = 90', value: '90 days' })
    expect(await counts(s)).toEqual({ mine: 0, waiting: 0, decided: 0, gone: 1, documents: [] })
    expect(await told()).toEqual([])

    await push(s, { [s.file]: CODE(60, 3) })
    const again = await one(s)
    expect(again).toMatchObject({ state: 'open', waits: true, ended: null, decision: null, number: 1 })
    expect(await told()).toEqual([{ who: 'owner', differences: 1, number: 1 }])
    expect(await audited(s)).toEqual([
      { action: 'found', actor: null, details: expect.objectContaining({ project_id: s.projectId, difference_id: d.id, number: 1, found_by: 'pull_request', before_merge: false }) },
      { action: 'decided', actor: P.editor.userId, details: expect.objectContaining({ was: 'open', answer: 'code_wrong' }) },
      { action: 'gone', actor: null, details: expect.objectContaining({ was: 'code_wrong', why: 'agree', commit: repaired }) },
      { action: 'reopened', actor: null, details: expect.objectContaining({ was: 'gone', by: 'code' }) },
    ])
  })
})

// ── never twice ─────────────────────────────────────────────────────────────

describe('never twice', () => {
  /** Each finds the basket again, in another way: what it finds, after what was done. */
  const AGAIN: Record<string, (s: Scene) => Promise<{ by: FoundBy; found: FoundDifference }>> = {
    'the automation after the check of the pull request': async (s) => ({ by: byAutomation(s), found: basket(s) }),
    'another pull request that touches the file': async (s) => ({ by: byPullRequest(s, { number: 215 }), found: basket(s) }),
    'other words for the question': async (s) => ({ by: byAutomation(s), found: basket(s, { question: 'After how many days is a saved basket deleted?' }) }),
    'moved lines at a new commit': async (s) => {
      const at = commit(s.host, { [s.file]: CODE(60, 12) })
      return { by: byAutomation(s, { commit: at }), found: basket(s, { code: [code(s, { commit: at })] }) }
    },
    'a renamed file': async (s) => {
      const path = `${s.dir}/delete-baskets.ts`
      const at = commit(s.host, { [s.file]: null, [path]: CODE() })
      return { by: byAutomation(s, { commit: at }), found: basket(s, { code: [code(s, { commit: at, path })] }) }
    },
    'a renamed constant': async (s) => {
      const at = commit(s.host, { [s.file]: CODE(60, 0, 'BASKET_DAYS') })
      return { by: byAutomation(s, { commit: at }), found: basket(s, { code: [code(s, { commit: at, name: 'BASKET_DAYS' })] }) }
    },
    'only the requirement and the code': async (s) => ({ by: byAutomation(s), found: basket(s, { passages: [requirement(s)] }) }),
    'only the design and the code': async (s) => ({ by: byAutomation(s), found: basket(s, { passages: [design(s)] }) }),
    'more lines of the code around it': async (s) => ({ by: byAutomation(s), found: basket(s, { code: [code(s, { lineFrom: 4, code: CODE().split('\n').slice(3, 9).join('\n') })] }) }),
    'the places written in another way, without a value': async (s) => ({ by: byAutomation(s), found: basket(s, { passages: [requirement(s, 'criterion 2.2.', { value: null }), design(s, { anchor: '#clean-up-of-baskets', value: null, says: undefined })], code: [code(s, { value: null })] }) }),
    'another value in the code by now': async (s) => {
      const at = commit(s.host, { [s.file]: CODE(45) })
      return { by: byAutomation(s, { commit: at }), found: basket(s, { code: [code(s, { commit: at, value: '45 days' })] }) }
    },
    'a requirement that got another number meanwhile': async (s) => {
      await write(s.requirements, REQUIREMENTS().replace('2.1 WHEN', '2.1 The shop SHALL show the basket.\n2.2 WHEN').replace('2.3 The', '2.4 The').replace('2.2 The shop', '2.3 The shop'))
      return { by: byAutomation(s), found: basket(s, { passages: [requirement(s, '2.3')] }) }
    },
  }

  test('there are twelve ways', () => expect(Object.keys(AGAIN)).toHaveLength(12))

  test.each(Object.keys(AGAIN))('%s: one record with two findings', async (name) => {
    const s = await withBasket()
    const { by, found } = await AGAIN[name]!(s)
    w.clock.now += 1000
    expect(await record(s, by, found)).toEqual([{ is: 'known', id: expect.any(String), number: 1 }])
    const all = await list(s)
    expect(all.map((d) => [d.number, d.state, d.findings.length])).toEqual([[1, 'open', 2]])
    // its places are those that are known now, none of them twice
    const code = all[0]!.places.filter((p) => p.kind === 'code')
    expect(code).toHaveLength(1)
    expect(code[0]!.code).toMatchObject({ commit: found.code[0]!.commit, path: found.code[0]!.path })
    expect(all[0]!.places.length).toBeLessThanOrEqual(3)
    expect(await steps(s)).toEqual(['found'])
    // nobody hears of it a second time
    expect(await told()).toEqual([{ who: 'owner', differences: 1, number: 1 }])
  })

  /** Each only looks like the basket. */
  const ALIKE: Record<string, (s: Scene) => Promise<FoundDifference>> = {
    'the same name in another file, while the first still has it': async (s) => {
      const path = `${s.dir}/clear-wishes.ts`
      const at = commit(s.host, { [path]: CODE() })
      return basket(s, { passages: [requirement(s)], code: [code(s, { commit: at, path })] })
    },
    'the same constant against another criterion': async (s) => basket(s, { question: 'When is a shopper signed out?', passages: [requirement(s, '1.1', { value: '30 minutes' })] }),
    'another constant of the same file under the same criterion': async (s) => {
      const at = commit(s.host, { [s.file]: `${CODE()}const REMIND_DAYS = 14\n` })
      return basket(s, { question: 'When is a shopper reminded of the basket?', passages: [requirement(s)], code: [code(s, { commit: at, name: 'REMIND_DAYS', value: '14 days' })] })
    },
    'two documents that differ, without any code': async (s) => basket(s, { passages: [requirement(s), design(s, { value: '80 days', says: 'It deletes baskets that nobody opened for 90 days.' })], code: [] }),
    'the same name in another repository': async (s) => {
      expect((await app.call(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/repositories`, { gitRepositoryId: git.gitlab })).status).toBe(201)
      const at = commit('gitlab', { [s.file]: CODE() })
      return basket(s, { code: [{ ...code({ ...s, host: 'gitlab' }, { commit: at }) }] })
    },
    'the code alone, with nothing written about it': async (s) => basket(s, { passages: [] }),
  }

  test('there are six that look alike', () => expect(Object.keys(ALIKE)).toHaveLength(6))

  test.each(Object.keys(ALIKE))('%s: two records', async (name) => {
    const s = await withBasket()
    const found = await ALIKE[name]!(s)
    expect(await record(s, byAutomation(s, { commit: found.code[0]?.commit ?? s.commit }), found)).toEqual([{ is: 'new', id: expect.any(String), number: 2 }])
    expect((await list(s)).map((d) => [d.number, d.findings.length])).toEqual([[2, 1], [1, 1]])
  })

  test('a check that read an older text: its places and values are those of the text of now', async () => {
    const s = await scene()
    await write(s.requirements, REQUIREMENTS('80 days').replace('2.1 WHEN', '2.1 The shop SHALL show the basket.\n2.2 WHEN').replace('2.3 The', '2.4 The').replace('2.2 The shop', '2.3 The shop'))
    const old = requirement(s, '2.2', { read: REQUIREMENTS() })
    await record(s, byAutomation(s), basket(s, { passages: [old] }))
    expect((await one(s)).places[0]).toMatchObject({ anchor: '2.3', value: '80 days', says: 'The shop SHALL keep a saved basket for 80 days.' })
    await write(s.requirements, REQUIREMENTS().replace(/2\.2 .*\n/, ''))
    expect(await record(s, byAutomation(s), basket(s, { passages: [old] }))).toEqual([{ is: 'refused', problem: 'place_not_found' }])
  })

  test('two checks at one moment: one record', async () => {
    for (let i = 0; i < 5; i++) {
      const s = await scene()
      const said = await Promise.all([record(s, byPullRequest(s), basket(s)), record(s, byAutomation(s), basket(s)), record(s, byAutomation(s), basket(s, { passages: [requirement(s)] }))])
      expect(said.flat().map((r) => r.is).sort()).toEqual(['known', 'known', 'new'])
      expect((await list(s)).map((d) => [d.number, d.findings.length])).toEqual([[1, 3]])
    }
  })

  test('two checks at one moment that find other things in other documents: each its own number', async () => {
    for (let i = 0; i < 5; i++) {
      const s = await scene()
      const at = commit(s.host, { [s.file]: 'const A_DAYS = 60\nconst B_DAYS = 60\n' })
      const said = await Promise.all([
        record(s, byPullRequest(s, { commit: at }), basket(s, { question: 'How long is A?', passages: [requirement(s)], code: [code(s, { commit: at, name: 'A_DAYS' })] })),
        record(s, byAutomation(s, { commit: at }), basket(s, { question: 'How long is B?', passages: [design(s)], code: [code(s, { commit: at, name: 'B_DAYS' })] })),
      ])
      expect(said.flat().map((r) => r.is)).toEqual(['new', 'new'])
      expect((await list(s)).map((d) => d.number).sort()).toEqual([1, 2])
    }
  })

  test('the same check twice, and one that names it twice: nothing changes', async () => {
    const s = await scene()
    const by = byPullRequest(s)
    expect((await record(s, by, basket(s), basket(s, { question: 'How long?' }))).map((r) => r.is)).toEqual(['new', 'known'])
    const first = await one(s)
    w.clock.now += 1000
    expect((await record(s, by, basket(s))).map((r) => r.is)).toEqual(['known'])
    expect(await one(s)).toEqual(first)
    expect(await told()).toEqual([{ who: 'owner', differences: 1, number: 1 }])
  })

  test('many of one merge: each its number, one message with how many', async () => {
    const s = await scene()
    const names = ['A_DAYS', 'B_DAYS', 'C_DAYS']
    const at = commit(s.host, { [s.file]: names.map((x) => `const ${x} = 60\n`).join('') })
    await record(s, byPullRequest(s, { commit: at }), ...names.map((name) => basket(s, { question: `How long is ${name[0]}?`, passages: [requirement(s)], code: [code(s, { commit: at, name })] })))
    expect((await list(s, 'limit=2')).map((d) => d.number)).toEqual([3, 2])
    const page = await app.call(P.viewer, 'GET', path(s, '?limit=2'))
    expect((await list(s, `limit=2&cursor=${page.body.nextCursor}`)).map((d) => d.number)).toEqual([1])
    expect(await told()).toEqual([{ who: 'owner', differences: 3, number: null }])

    // the next merge brings one more: its message is about that one only
    const next = commit(s.host, { [s.file]: [...names, 'D_DAYS'].map((x) => `const ${x} = 60\n`).join('') })
    await record(s, byPullRequest(s, { commit: next, number: 215 }), basket(s, { question: 'How long is D?', passages: [requirement(s)], code: [code(s, { commit: next, name: 'D_DAYS' })] }))
    expect(await told()).toEqual([{ who: 'owner', differences: 1, number: 4 }])
  })
})

// ── a pull request that is not merged ───────────────────────────────────────

describe('a pull request', () => {
  const settle = (s: Scene, o: { number?: number; merged: boolean }) => settlePullRequest(env, A, s.projectId, { ...pr(s, o.number), mergedAt: o.merged ? new Date(w.clock.now) : null })

  test('before its merge nobody waits for what was found in it; the merge counts it, once', async () => {
    const s = await scene()
    await record(s, byPullRequest(s, { merged: false }), basket(s))
    expect(await list(s, '', P.owner)).toEqual([])
    expect(await counts(s, P.owner)).toEqual({ mine: 0, waiting: 0, decided: 0, gone: 0, documents: [] })
    expect(await list(s, 'state=all&pullRequest=214')).toMatchObject([{ beforeMerge: true, waits: false, state: 'open' }])
    expect(await told()).toEqual([])
    // the next commit of the same pull request finds it again
    await record(s, byPullRequest(s, { merged: false }), basket(s))
    expect((await list(s)).map((d) => d.findings.length)).toEqual([2])
    expect(await settle(s, { merged: true })).toEqual({ counted: 1, same: 0, ended: 0 })
    expect(await settle(s, { merged: true })).toEqual({ counted: 0, same: 0, ended: 0 })
    expect(await one(s, 1, P.owner)).toMatchObject({ beforeMerge: false, waits: true, waitsForMe: true, since: new Date(w.clock.now).toISOString(), responsible: { userId: P.owner.userId } })
    expect(await told()).toEqual([{ who: 'owner', differences: 1, number: 1 }])
    expect(await steps(s)).toEqual(['found', 'merged'])
  })

  test('closed without a merge: gone, and not opened by anybody; made again with the pull request', async () => {
    const s = await scene()
    await record(s, byPullRequest(s, { merged: false }), basket(s))
    expect(await settle(s, { merged: false })).toEqual({ counted: 0, same: 0, ended: 1 })
    expect(await one(s, 1, P.editor)).toMatchObject({ state: 'gone', ended: { why: 'not_merged', commit: null }, may: { reopen: false } })
    expect(failure(await reopen(s, P.editor))).toEqual([409, 'conflict', 'gone'])
    expect(await told()).toEqual([])
    // somebody opens the pull request again: its next check finds the same one
    expect((await record(s, byPullRequest(s, { merged: false }), basket(s))).map((r) => r.is)).toEqual(['opened_again'])
    expect(await list(s)).toMatchObject([{ number: 1, beforeMerge: true, state: 'open' }])
  })

  test('what the default branch has already gets another finding, and its places stay those of the default branch', async () => {
    const s = await withBasket()
    const at = commit(s.host, { [s.file]: CODE(60, 5) })
    expect((await record(s, byPullRequest(s, { number: 300, merged: false, commit: at }), basket(s, { code: [code(s, { commit: at })] }))).map((r) => r.is)).toEqual(['known'])
    const d = await one(s)
    expect([d.places[2]!.code!.commit, d.findings.map((f) => f.pullRequest)]).toEqual([s.commit, [300, 214]])
  })

  test('two pull requests with the same difference: one when both are merged', async () => {
    const s = await scene()
    await record(s, byPullRequest(s, { number: 1, merged: false }), basket(s))
    expect((await record(s, byPullRequest(s, { number: 2, merged: false }), basket(s))).map((r) => r.is)).toEqual(['new'])
    expect(await settle(s, { number: 2, merged: true })).toEqual({ counted: 1, same: 0, ended: 0 })
    expect(await settle(s, { number: 1, merged: true })).toEqual({ counted: 0, same: 1, ended: 0 })
    expect(await one(s, 1)).toMatchObject({ state: 'gone', ended: { why: 'same', sameAs: 2 } })
    expect((await one(s, 2)).findings.map((f) => f.pullRequest).sort()).toEqual([1, 2])
    expect((await list(s, '')).map((d) => d.number)).toEqual([2])
    // the automation joins the one that counts
    expect(await record(s, byAutomation(s), basket(s))).toMatchObject([{ is: 'known', number: 2 }])
    expect(await told()).toEqual([{ who: 'owner', differences: 1, number: 2 }])
  })

  test('a check of a merged pull request after its automation run, and the other way round: one record', async () => {
    for (const order of [0, 1]) {
      const s = await scene()
      const both = [byPullRequest(s), byAutomation(s)]
      for (const by of order ? both.reverse() : both) await record(s, by, basket(s))
      expect((await list(s)).map((d) => [d.number, d.findings.map((f) => f.by).sort(), d.pullRequest?.number])).toEqual([[1, ['automation', 'pull_request'], 214]])
    }
  })
})

// ── the states ──────────────────────────────────────────────────────────────

describe('what people do', () => {
  test('each answer needs its right, and is refused to the others without a trace', async () => {
    const answers = { code_wrong: {}, text_wrong: {}, not_a_difference: { reason: 'It is only the example.' }, asked: { userId: P.owner.userId } }
    for (const [answer, more] of Object.entries(answers)) {
      const s = await withBasket()
      for (const who of [P.viewer, P.commenter]) expect(failure(await decide(s, who, { answer, ...more }))).toEqual([403, 'forbidden'])
      for (const who of [P.viewer, P.commenter]) expect([failure(await handOver(s, who, null)), failure(await reopen(s, who))]).toEqual([[403, 'forbidden'], [403, 'forbidden']])
      expect(await one(s)).toMatchObject({ state: 'open', version: 1 })
      expect((await one(s, 1, P.editor)).may).toEqual({ codeWrong: true, textWrong: true, notADifference: true, ask: true, handOver: true, reopen: false })
      const res = await decide(s, P.editor, { answer, ...more })
      expect([res.status, res.body.state, res.body.version]).toEqual([200, answer, 2])
      // the same once more changes nothing
      expect((await decide(s, P.editor, { answer, ...more })).body).toEqual(res.body)
      const open = await reopen(s, P.editor)
      expect([open.status, open.body.state, open.body.decision, open.body.asked]).toEqual([200, 'open', null, null])
      expect((await reopen(s, P.editor)).body.version).toBe(3)
      expect(await steps(s)).toEqual(['found', answer === 'asked' ? 'asked' : 'decided', 'reopened'])
    }
  })

  test('another answer after the first is refused with who decided; one to an older record too', async () => {
    const s = await withBasket()
    expect((await decide(s, P.editor, { answer: 'text_wrong' })).status).toBe(200)
    const late = await decide(s, P.owner, { answer: 'code_wrong' })
    expect(failure(late)).toEqual([409, 'conflict', 'decided'])
    expect(late.body.error.details).toMatchObject({ state: 'text_wrong', by: expect.any(String), at: expect.any(String) })
    await reopen(s, P.owner)
    expect(failure(await decide(s, P.editor, { answer: 'code_wrong', version: 1 }))).toEqual([409, 'conflict', 'changed'])
    expect((await decide(s, P.editor, { answer: 'code_wrong', version: 3 })).status).toBe(200)
  })

  test('two people at one moment: one answer stays, the other hears who was first', async () => {
    for (let i = 0; i < 5; i++) {
      const s = await withBasket()
      const said = await Promise.all([decide(s, P.editor, { answer: 'code_wrong' }), decide(s, P.owner, { answer: 'text_wrong' }), decide(s, P.editor, { answer: 'code_wrong' })])
      expect(said.map((r) => r.status).filter((c) => c === 200).length).toBeGreaterThan(0)
      expect(said.every((r) => r.status === 200 || failure(r)[2] === 'decided')).toBe(true)
      expect(await steps(s)).toEqual(['found', 'decided'])
    }
  })

  test('somebody else must say: they are told at once, it waits for them, and they answer', async () => {
    const s = await withBasket()
    await told()
    for (const userId of [P.viewer.userId, P.outsider.userId, crypto.randomUUID()]) expect(failure(await decide(s, P.owner, { answer: 'asked', userId }))).toEqual([400, 'validation_failed'])
    const res = await decide(s, P.owner, { answer: 'asked', userId: P.editor.userId, words: 'You wrote the requirement.' })
    expect(res.body).toMatchObject({ state: 'asked', waits: true, waitsForMe: false, asked: { person: { userId: P.editor.userId }, by: { userId: P.owner.userId }, words: 'You wrote the requirement.' } })
    expect(await toldNow()).toEqual([{ who: 'editor', differences: 1, number: 1 }])
    expect((await list(s, 'mine=true', P.editor)).map((d) => d.number)).toEqual([1])
    expect(await list(s, 'mine=true', P.owner)).toEqual([])
    expect((await counts(s, P.editor)).mine).toBe(1)
    // whoever was asked leaves: it is again for the one who looks after it
    await w.t.admin`delete from memberships where org_id = ${A} and user_id = ${P.editor.userId}`
    try {
      expect((await counts(s, P.owner)).mine).toBe(1)
    } finally {
      await addMember(w, A, P.editor, 'editor')
    }
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, actor(), s.projectId, P.editor.userId, 'editor'), { userId: P.owner.userId })
    expect((await decide(s, P.editor, { answer: 'text_wrong' })).body).toMatchObject({ state: 'text_wrong', asked: { words: 'You wrote the requirement.' } })
    expect(await toldNow()).toEqual([])
  })

  test('given to somebody: they look after it, and are told; nobody: it stays in the list', async () => {
    const s = await withBasket()
    await told()
    expect(failure(await handOver(s, P.owner, P.commenter.userId))).toEqual([400, 'validation_failed'])
    expect((await handOver(s, P.owner, P.editor.userId)).body).toMatchObject({ responsible: { userId: P.editor.userId, why: 'person' }, version: 2 })
    expect((await handOver(s, P.owner, P.editor.userId)).body.version).toBe(2)
    expect(await toldNow()).toEqual([{ who: 'editor', differences: 1, number: 1 }])
    // to oneself: no message
    expect((await handOver(s, P.owner, P.owner.userId)).status).toBe(200)
    expect(await toldNow()).toEqual([])
    expect((await handOver(s, P.owner, null)).body).toMatchObject({ responsible: null, waits: true })
    expect((await audited(s)).slice(1).map((r) => [r.details.from, r.details.to])).toEqual([[P.owner.userId, P.editor.userId], [P.editor.userId, P.owner.userId], [P.owner.userId, null]])
    // nobody looks after it: the project's Admins and Owners hear of it when it opens again
    await decide(s, P.editor, { answer: 'code_wrong' })
    await reopen(s, P.editor)
    expect((await told()).map((t) => t.who)).toContain('owner')
  })

  test('"no difference" stays an answer when it is found again, until a side says something else', async () => {
    const s = await withBasket()
    await decide(s, P.editor, { answer: 'not_a_difference', reason: 'It is only the example.' })
    expect((await record(s, byAutomation(s), basket(s))).map((r) => r.is)).toEqual(['known'])
    expect(await one(s)).toMatchObject({ state: 'not_a_difference', decision: { reason: 'It is only the example.' } })
    w.clock.now += 1000
    // a push that brings both to one value: a person said so already
    await push(s, { [s.file]: CODE(90) })
    expect((await one(s)).state).toBe('not_a_difference')
    const at = await push(s, { [s.file]: CODE(45) })
    expect((await one(s)).state).toBe('not_a_difference')
    w.clock.now += 1000
    expect((await record(s, byAutomation(s, { commit: at }), basket(s, { code: [code(s, { commit: at, value: '45 days' })] }))).map((r) => r.is)).toEqual(['opened_again'])
    expect(await one(s)).toMatchObject({ state: 'open', decision: null, waits: true })
    expect(await steps(s)).toEqual(['found', 'decided', 'reopened'])
  })

  test('a decided one that is found again keeps its answer; a gone one opens', async () => {
    const s = await withBasket()
    await decide(s, P.editor, { answer: 'code_wrong' })
    expect((await record(s, byAutomation(s), basket(s))).map((r) => r.is)).toEqual(['known'])
    expect((await one(s)).state).toBe('code_wrong')
    // a check of the agent says that it agrees now
    const id = (await one(s)).id
    expect(await endDifferences(env, A, s.projectId, [id], { repositoryId: git.github, commit: s.commit })).toBe(1)
    expect(await endDifferences(env, A, s.projectId, [id], { repositoryId: git.github, commit: s.commit })).toBe(0)
    expect(failure(await decide(s, P.editor, { answer: 'text_wrong' }))).toEqual([409, 'conflict', 'gone'])
    expect(failure(await handOver(s, P.editor, P.editor.userId))).toEqual([409, 'conflict', 'gone'])
    await told()
    expect((await record(s, byPullRequest(s, { number: 230 }), basket(s))).map((r) => r.is)).toEqual(['opened_again'])
    expect(await one(s)).toMatchObject({ state: 'open', pullRequest: { number: 230 } })
    expect(await told()).toEqual([{ who: 'owner', differences: 1, number: 1 }])
  })

  test('empty, wrong and too large input is refused, and nothing is stored', async () => {
    const s = await withBasket()
    const bodies: unknown[] = [undefined, {}, { answer: 'maybe' }, { answer: 'not_a_difference' }, { answer: 'not_a_difference', reason: '   ' }, { answer: 'asked' }, { answer: 'asked', userId: 'me' }, { answer: 'code_wrong', reason: 'x'.repeat(DIFFERENCE_LIMITS.reasonChars + 1) }, { answer: 'code_wrong', version: 0 }, { answer: 'code_wrong', more: 1 }]
    for (const body of bodies) expect([body, (await decide(s, P.editor, body)).status]).toEqual([body, 400])
    expect((await decide(s, P.editor, { answer: 'code_wrong', reason: 'x'.repeat(2_000_000) })).status).toBe(413)
    expect((await app.call(P.editor, 'POST', path(s, '/1/hand-over'), {})).status).toBe(400)
    for (const query of ['state=perhaps', 'limit=0', 'limit=1000', 'documentId=1', 'cursor=!', `cursor=${Buffer.from('d.1.x').toString('base64url')}`, `cursor=${Buffer.from('d.9999999999999999.1').toString('base64url')}`, 'pullRequest=-1', 'pullRequest=99999999999', 'mine=1']) expect([query, (await app.call(P.viewer, 'GET', path(s, `?${query}`))).status]).toEqual([query, 400])
    for (const number of ['0', 'x', '1.5', '9999999999']) expect([number, (await app.call(P.viewer, 'GET', path(s, `/${number}`))).status]).toEqual([number, 400])
    expect((await app.call(P.viewer, 'GET', path(s, '/2'))).status).toBe(404)
    expect(await one(s)).toMatchObject({ state: 'open', version: 1 })
    expect(await steps(s)).toEqual(['found'])
  })
})

// ── what a check may give ───────────────────────────────────────────────────

describe('what cannot be written down', () => {
  test('is refused with the reason, and the others of the same call are kept', async () => {
    const s = await scene()
    const other = await scene()
    const found: Array<[FoundDifference, string]> = [
      [basket(s, { question: ' \n ' }), 'no_question'],
      [basket(s, { passages: [], code: [] }), 'no_place'],
      [basket(s, { passages: Array.from({ length: 5 }, () => requirement(s)) }), 'too_many_places'],
      [basket(s, { passages: [requirement(other)] }), 'document_not_found'],
      [basket(s, { passages: [requirement(s, '9.9')] }), 'place_not_found'],
      [basket(s, { code: [{ ...code(s), repositoryId: git.gitlab }] }), 'repository_not_connected'],
      [basket(s, { code: [{ ...code(s), code: '  \n' }] }), 'no_code'],
      [basket(s, { code: [{ ...code(s), commit: 'main' }] }), 'no_code'],
      [basket(s, { code: [{ ...code(s), lineFrom: 0 }] }), 'no_code'],
      [basket(s, { code: [{ ...code(s), path: '' }] }), 'no_code'],
    ]
    const said = await record(s, byAutomation(s), ...found.map(([f]) => f), basket(s))
    expect(said).toEqual([...found.map(([, problem]) => ({ is: 'refused', problem })), { is: 'new', id: expect.any(String), number: 1 }] as never)
    expect(await list(s)).toHaveLength(1)
  })

  test('nothing in an archived project, or while the switch is off', async () => {
    const s = await scene()
    on.differences = false
    expect(await record(s, byAutomation(s), basket(s))).toEqual([])
    on.differences = true
    await w.t.admin`update spec_projects set archived_at = now() where id = ${s.projectId}`
    expect((await record(s, byAutomation(s), basket(s))).map((r) => r.is)).toEqual(['refused'])
    expect(await w.t.admin`select 1 from drift_differences where project_id = ${s.projectId}`).toHaveLength(0)
  })

  test('long words are cut, and a key or a password in an extract is hidden, wherever it is read', async () => {
    const s = await scene()
    const secret = ['ghp', 'R2d2C3poR2d2C3poR2d2C3poR2d2C3poR2d2'].join('_')
    const password = ['hunter', '2-Basket!'].join('')
    const text = `const password = '${password}'\nconst KEEP_DAYS = 60 // ${secret}\nconst url = 'postgres://shop:${password}@db.test/shop'\n${'const LONG = "x"\n'.repeat(60)}`
    const at = commit(s.host, { [s.file]: text })
    await write(s.design, DESIGN().replace('every night.', `every night with ${secret}.`))
    await record(s, byAutomation(s, { commit: at }), {
      question: `How long is ${secret} kept? ${'long '.repeat(100)}`,
      passages: [design(s, { says: null, value: null }), { documentId: s.design, anchor: 'Clean-up of baskets', value: '90 days' }, requirement(s)].slice(1),
      code: [{ ...code(s, { commit: at }), lineFrom: 1, code: text }],
      opinion: { side: 'unsure', reason: `Because of ${secret} ${'and '.repeat(300)}` },
    })
    const d = await one(s)
    const words = JSON.stringify(d) + JSON.stringify(await w.t.admin`select to_jsonb(d) as d, (select jsonb_agg(to_jsonb(p)) from drift_difference_places p where p.difference_id = d.id) as p from drift_differences d where d.project_id = ${s.projectId}`)
    expect([words.includes(secret), words.includes(password)]).toEqual([false, false])
    expect(d.question.length).toBeLessThanOrEqual(DIFFERENCE_LIMITS.questionChars)
    const place = d.places.find((p) => p.kind === 'code')!
    expect(place.says!.length).toBeLessThanOrEqual(DIFFERENCE_LIMITS.codeChars)
    expect(place.says).toContain('KEEP_DAYS')
    expect(place.code!.lineTo - place.code!.lineFrom).toBeLessThan(20)
    await decide(s, P.editor, { answer: 'not_a_difference', reason: `It is ${secret}` })
    expect(JSON.stringify(await one(s))).not.toContain(secret)
  })
})

// ── places ──────────────────────────────────────────────────────────────────

describe('its places', () => {
  test('three, or only the code and the requirement; two criteria for one constant end together', async () => {
    const s = await scene()
    await record(s, byAutomation(s), basket(s, { passages: [requirement(s)] }))
    expect((await one(s)).places.map((p) => p.kind)).toEqual(['requirement', 'code'])
    // the second check knows the design too
    await record(s, byAutomation(s), basket(s))
    expect((await one(s)).places.map((p) => p.kind)).toEqual(['requirement', 'code', 'design'])

    const two = await scene()
    await record(two, byAutomation(two), basket(two, { passages: [requirement(two, '2.2'), requirement(two, '2.3')] }))
    expect((await one(two)).places.map((p) => p.anchor)).toEqual(['2.2', '2.3', null])
    // one of the two changed: they still do not agree
    await write(two.requirements, REQUIREMENTS().replace('basket for 90 days', 'basket for 60 days'))
    expect(await one(two)).toMatchObject({ state: 'open', places: [{ value: '60 days' }, { value: '90 days' }, { value: '60 days' }] })
    await write(two.requirements, REQUIREMENTS('60 days'))
    expect(await one(two)).toMatchObject({ state: 'gone', ended: { why: 'agree', document: { id: two.requirements }, commit: null } })
  })

  test('since when a side says so, and who wrote it', async () => {
    const s = await scene()
    await record(s, byPullRequest(s), basket(s))
    const d = await one(s)
    expect(d.places[2]).toMatchObject({ since: d.pullRequest!.mergedAt, by: { name: 'mia-member' } })
    w.clock.now += 86_400_000
    await write(s.design, DESIGN('80 days'), P.owner)
    expect((await one(s)).places[1]).toMatchObject({ value: '80 days', says: 'It deletes baskets that nobody opened for 80 days.', by: { userId: P.owner.userId } })
  })

  test('the changed text of the documents ends it, and opens it again; the audit row has the revision', async () => {
    const s = await withBasket()
    await told()
    await write(s.requirements, REQUIREMENTS('60 days'))
    expect((await one(s)).state).toBe('open')
    await write(s.design, DESIGN('sixty days'))
    const d = await one(s)
    expect(d).toMatchObject({ state: 'gone', ended: { why: 'agree', document: { id: s.design }, revision: expect.any(Number) } })
    expect((await audited(s)).at(-1)).toMatchObject({ action: 'gone', actor: P.editor.userId, details: { document_id: s.design, revision: d.ended!.revision } })
    await write(s.requirements, REQUIREMENTS('90 days'))
    expect(await one(s)).toMatchObject({ state: 'open', waits: true })
    expect(await told()).toEqual([{ who: 'owner', differences: 1, number: 1 }])
    expect(await steps(s)).toEqual(['found', 'gone', 'reopened'])
  })

  test('text that moves, gets another number or other words around it is followed', async () => {
    const s = await withBasket()
    const v = (await one(s)).version
    await write(s.requirements, `Some words before.\n\n${REQUIREMENTS()}`)
    expect((await one(s)).version).toBe(v)
    await write(s.requirements, REQUIREMENTS().replace('2.2 The', '2.2 The shop SHALL show it.\n2.3 The').replace('2.3 The shop SHALL delete', '2.4 The shop SHALL delete'))
    expect((await one(s)).places[0]).toMatchObject({ anchor: '2.3', value: '90 days', gone: false })
    await write(s.design, DESIGN().replace('## Clean-up of baskets', '## Clean-up of old baskets'))
    expect((await one(s)).places[1]).toMatchObject({ heading: 'Clean-up of old baskets', gone: false, value: '90 days' })
  })

  test('a passage that somebody took out: two sides are left; when only one is, nobody has to answer', async () => {
    const s = await withBasket()
    await write(s.design, DESIGN().replace(/## Clean-up of baskets[\s\S]*(?=## Sign-in)/, ''))
    expect(await one(s)).toMatchObject({ state: 'open', waits: true, places: [{ gone: false }, { gone: true }, { gone: false }] })
    await write(s.requirements, REQUIREMENTS().replace(/2\.2 .*\n/, '').replace('2.3', '2.2'))
    const d = await one(s)
    expect([d.state, d.waits]).toEqual(['open', false])
    expect((await counts(s)).waiting).toBe(0)
    // it comes back
    await write(s.requirements, REQUIREMENTS())
    expect(await one(s)).toMatchObject({ waits: true })
  })
})

describe('what goes away', () => {
  test('a deleted document, a deleted spec: nobody has to answer until it comes back', async () => {
    const s = await scene()
    await record(s, byAutomation(s), basket(s, { passages: [requirement(s)] }))
    const deleted = await app.call(P.owner, 'DELETE', `${org()}/specs/${s.specId}`)
    expect(deleted.status).toBeLessThan(300)
    expect(await one(s)).toMatchObject({ state: 'open', waits: false, places: [{ kind: 'requirement', gone: true }, { gone: false }] })
    expect(await list(s, '')).toEqual([])
    expect(await counts(s)).toMatchObject({ waiting: 0, documents: [] })
    expect(await told()).toEqual([])
    // the check finds nothing to say about a document that is not there
    expect(await record(s, byAutomation(s), basket(s))).toEqual([{ is: 'refused', problem: 'document_not_found' }])
    expect((await app.call(P.owner, 'POST', `${org()}/specs/${s.specId}/restore`)).status).toBeLessThan(300)
    expect(await list(s, '')).toHaveLength(1)
    // for good: its words go with it
    await w.t.admin`delete from specs where id = ${s.specId}`
    expect(await one(s)).toMatchObject({ waits: false, places: [{ kind: 'code' }, { kind: 'requirement', gone: true, says: null, document: null }] })
  })

  test('a repository that is disconnected, and connected again', async () => {
    const s = await scene()
    await record(s, byAutomation(s), basket(s, { passages: [requirement(s)] }))
    expect((await app.call(P.owner, 'DELETE', `${org()}/spec-projects/${s.projectId}/repositories/${s.at}`)).status).toBeLessThan(300)
    expect(await one(s)).toMatchObject({ waits: false, state: 'open', places: [{ gone: false }, { gone: true, says: 'const KEEP_DAYS = 60' }] })
    // a push says nothing to this project any more
    await push(s, { [s.file]: CODE(90) })
    expect((await one(s)).state).toBe('open')
    expect((await app.call(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/repositories`, { gitRepositoryId: git.github })).status).toBe(201)
    expect((await one(s)).waits).toBe(true)
    // the next push brings what was missed
    await push(s, { [`${s.dir}/other.ts`]: 'export {}\n' })
    expect((await one(s)).state).toBe('gone')
  })

  test('two documents that differ do not need a repository', async () => {
    const s = await scene({ repository: false })
    await record(s, byAutomation(s), basket(s, { code: [], passages: [requirement(s), design(s, { value: '80 days' })] }))
    expect(await one(s)).toMatchObject({ waits: true, places: [{ kind: 'requirement' }, { kind: 'design' }] })
  })

  test('the constant is gone from its file: it says so, and stays for the next check; it moved to another file: it is followed', async () => {
    const s = await withBasket()
    const path = `${s.dir}/limits.ts`
    await push(s, { [s.file]: CODE().replace(/const KEEP_DAYS.*\n/, "import { KEEP_DAYS } from './limits'\n"), [path]: 'export const KEEP_DAYS = 60\n' })
    expect((await one(s)).places[2]).toMatchObject({ gone: false, value: '60 days', code: { path, lineFrom: 1 } })
    await push(s, { [path]: null })
    expect(await one(s)).toMatchObject({ state: 'open', waits: true, places: [{ gone: false }, { gone: false }, { gone: true }] })
    // it comes back with the right number
    await push(s, { [path]: 'export const KEEP_DAYS = 90\n' })
    expect(await one(s)).toMatchObject({ state: 'gone', places: [{}, {}, { gone: false, value: '90 days' }] })
  })

  test('a renamed file keeps it; a deleted branch and a push that dropped commits do no harm', async () => {
    const s = await withBasket()
    const path = `${s.dir}/delete-baskets.ts`
    await push(s, { [s.file]: null, [path]: CODE() })
    expect((await one(s)).places[2]).toMatchObject({ gone: false, code: { path } })
    await deps.git.bus.publish(pushEvent(s.host, 'main', headOf(s.host), null))
    await deps.git.bus.publish(pushEvent(s.host, 'feature/other', null, headOf(s.host)))
    expect(await run(DIFFERENCES_PUSH_JOB)).toEqual([])
    // the branch is put back to the commit before, and goes on from there
    Bun.spawnSync(['git', '-C', repo.github.dir, 'update-ref', 'refs/heads/main', s.commit])
    const back = commit(s.host, { [s.file]: CODE(90) })
    await deps.git.bus.publish(pushEvent(s.host, 'main', null, back))
    await follow()
    expect((await one(s)).places[2]!.code!.commit).toBe(back)
  })

  test('a host that limits calls or fails: the job runs again; the file is never read twice for nothing', async () => {
    const s = await withBasket()
    const before = headOf(s.host)
    const after = commit(s.host, { [s.file]: CODE(90) })
    await deps.git.bus.publish(pushEvent(s.host, 'main', before, after))
    const reset = Math.floor(Date.now() / 1000) + 120
    gh.fault({ method: 'GET', path: /\/compare\//, status: 403, times: 1, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }, body: { message: 'API rate limit exceeded' } })
    expect(await run(DIFFERENCES_PUSH_JOB)).toEqual([expect.any(RetryJobAt)])
    gh.fault({ method: 'GET', path: /\/contents\//, status: 502, times: 20 })
    expect(await run(DIFFERENCES_PUSH_JOB)).toEqual([expect.any(Error)])
    expect((await one(s)).state).toBe('open')
    gh.clearFaults()
    expect(await run(DIFFERENCES_PUSH_JOB)).toEqual([null])
    expect((await one(s)).state).toBe('gone')
  })

  test('a check, two pushes and a change of the text at one moment: no error, and what is there is right', async () => {
    for (let i = 0; i < 4; i++) {
      const s = await withBasket()
      const at = commit(s.host, { [s.file]: CODE(45) })
      await deps.git.bus.publish(pushEvent(s.host, 'main', s.commit, at))
      const last = commit(s.host, { [s.file]: CODE(60, 2) })
      await deps.git.bus.publish(pushEvent(s.host, 'main', at, last))
      const all = await Promise.allSettled([
        run(DIFFERENCES_PUSH_JOB),
        record(s, byAutomation(s, { commit: at }), basket(s, { passages: [requirement(s, '2.2', { read: REQUIREMENTS() })], code: [code(s, { commit: at, value: '45 days' })] })),
        write(s.design, DESIGN('60 days')),
        write(s.requirements, REQUIREMENTS('60 days')),
        decide(s, P.editor, { answer: 'text_wrong' }),
      ])
      expect(all.flatMap((r) => (r.status === 'rejected' ? [String(r.reason)] : []))).toEqual([])
      await follow()
      expect((await list(s)).map((d) => [d.state, d.places.map((p) => p.value)])).toEqual([['gone', ['60 days', '60 days', '60 days']]])
    }
  })
})

// ── who may see what ────────────────────────────────────────────────────────

describe('readers', () => {
  test('another organisation finds nothing, on every route', async () => {
    const s = await withBasket()
    const calls = [['GET', ''], ['GET', '/counts'], ['GET', '/1'], ['POST', '/1/decide', { answer: 'code_wrong' }], ['POST', '/1/hand-over', { userId: null }], ['POST', '/1/reopen']] as const
    for (const [method, rest, body] of calls) {
      const res = await app.call(P.outsider, method, path(s, rest), body)
      expect([rest, ...failure(res)]).toEqual([rest, 404, 'not_found'])
      expect(JSON.stringify(res.body)).not.toContain('basket')
      // the same project under their own organisation
      const own = await app.call(P.outsider, method, path(s, rest).replace(A, (await w.t.admin`select org_id from memberships where user_id = ${P.outsider.userId} limit 1`)[0].org_id), body)
      expect([rest, own.status]).toEqual([rest, 404])
    }
    expect(await steps(s)).toEqual(['found'])
  })

  test('who may not open the repository reads that it is in the code, without the extract', async () => {
    const s = await withBasket()
    await decide(s, P.editor, { answer: 'code_wrong' })
    const fixed = await push(s, { [s.file]: CODE(90) })
    const setting = (is: boolean) => app.call(P.owner, 'PUT', `${org()}/git/settings`, { agentReadsPersonAccess: is })
    expect((await setting(true)).status).toBe(200)
    try {
      for (const d of [await one(s), (await list(s))[0]!]) {
        expect(d.places[2]).toEqual({ kind: 'code', readable: false, says: null, value: null, gone: false, document: null, anchor: null, heading: null, code: null, since: null, by: null })
        expect(d).toMatchObject({ question: 'How long is a basket kept?', opinion: { side: 'text', reason: null }, pullRequest: { number: 214, title: null, url: null }, ended: { commit: null, commitUrl: null } })
        expect(d.places[0]).toMatchObject({ readable: true, says: 'The shop SHALL keep a saved basket for 90 days.' })
        const words = JSON.stringify(d)
        for (const hidden of ['KEEP_DAYS', s.file, fixed, s.commit, 'Smaller basket table', 'too much space']) expect([hidden, words.includes(hidden)]).toEqual([hidden, false])
      }
    } finally {
      await setting(false)
    }
    expect((await one(s)).places[2]).toMatchObject({ readable: true, says: 'const KEEP_DAYS = 90' })
  })

  test('who asked and decided is in their own export, with their words', async () => {
    const s = await withBasket()
    await decide(s, P.owner, { answer: 'asked', userId: P.editor.userId, words: 'You wrote it.' })
    await decide(s, P.editor, { answer: 'text_wrong', reason: 'It costs too much.' })
    const files: Record<string, Array<Record<string, unknown>>> = {}
    const ctx = (who: Person) => ({ userId: who.userId, db: w.t.db, archive: { addRedactedJson: (name: string, value: never) => void (files[name] = value) }, count: () => {} }) as unknown as ExportPartContext
    const mine = async (who: Person) => {
      await differencesPart(ctx(who))
      return files['differences.json']!.filter((r) => r.projectId === s.projectId).map((r) => [r.step, r.words])
    }
    expect(await mine(P.editor)).toEqual([['decided', 'It costs too much.']])
    expect(await mine(P.owner)).toEqual([['asked', 'You wrote it.']])
    expect(await mine(P.outsider)).toEqual([])
  })

  test('what somebody who leaves looked after can be passed on', async () => {
    const s = await withBasket()
    await handOver(s, P.owner, P.editor.userId)
    const res = await app.call(P.owner, 'GET', `${org()}/spec-projects/${s.projectId}/handover/${P.editor.userId}`)
    expect([res.status, JSON.stringify(res.body).includes('"kind":"difference"')]).toEqual([200, true])
  })

  test('while the switch is off every route answers 403, and nothing is lost', async () => {
    const s = await withBasket()
    for (const rest of ['', '/counts', '/1']) expect(failure(await off.call(P.viewer, 'GET', path(s, rest)))).toEqual([403, 'feature_disabled'])
    for (const [rest, body] of [['/1/decide', { answer: 'code_wrong' }], ['/1/hand-over', { userId: null }], ['/1/reopen', undefined]] as const) expect(failure(await off.call(P.owner, 'POST', path(s, rest), body))).toEqual([403, 'feature_disabled'])
    expect((await one(s)).state).toBe('open')
  })
})

// ── a large project ─────────────────────────────────────────────────────────

test('a list of 1,000 with every filter, the counts and one more check are quick', async () => {
  const s = await withBasket()
  await w.t.admin`
    insert into drift_differences (id, org_id, project_id, number, question, state, sides, since, responsible_user_id, pr_repository_id, pr_number, decided_at, decide_reason, ended_at, ended_why, created_at, updated_at)
    select gen_random_uuid(), ${A}, ${s.projectId}, i, 'Which number is right? ' || i, st, '{requirement,code}', now() - i * interval '1 minute', ${P.owner.userId}, ${git.github}, i, case when st in ('code_wrong', 'text_wrong', 'not_a_difference') then now() end,
      case when st = 'not_a_difference' then 'Only an example' end, case when st = 'gone' then now() end, case when st = 'gone' then 'agree' end, now(), now()
    from (select i, (array['open', 'open', 'open', 'code_wrong', 'text_wrong', 'not_a_difference', 'gone'])[1 + i % 7] as st from generate_series(2, 1000) as i) x`
  await w.t.admin`
    insert into drift_difference_places (org_id, project_id, difference_id, position, kind, document_id, anchor, anchor_text, says, value)
    select d.org_id, d.project_id, d.id, 1, 'requirement', ${s.requirements}, '9.' || d.number, 'A rule', 'It takes 90 days.', '90 days' from drift_differences d where d.project_id = ${s.projectId} and d.number > 1`
  await w.t.admin`
    insert into drift_difference_places (org_id, project_id, difference_id, position, kind, repository_id, commit_sha, path, line_from, line_to, names, shapes, says, value)
    select d.org_id, d.project_id, d.id, 2, 'code', ${git.github}, ${s.commit}, 'src/file-' || d.number || '.ts', 1, 1, array['name_' || d.number], '{}', 'const NAME = 60', '60 days' from drift_differences d where d.project_id = ${s.projectId} and d.number > 1`
  await w.t.admin`analyze drift_differences`
  await w.t.admin`analyze drift_difference_places`
  expect((await counts(s, P.owner)).waiting + (await counts(s)).decided + (await counts(s)).gone).toBe(1000)
  const queries = ['', 'state=all', 'mine=true', 'state=decided', 'state=gone', 'state=all&limit=100', `documentId=${s.design}`, `documentId=${s.requirements}&mine=true`, `repositoryId=${git.github}`, 'state=all&pullRequest=700']
  const slowest: Record<string, number> = {}
  for (const query of [...queries, '/counts']) {
    const times: number[] = []
    for (let i = 0; i < 9; i++) {
      const start = performance.now()
      const res = await app.call(P.owner, 'GET', path(s, query.startsWith('/') ? query : `?${query}`))
      times.push(performance.now() - start)
      expect(res.status).toBe(200)
    }
    slowest[query || 'waiting'] = Math.round(times.sort((a, b) => a - b)[4]!)
  }
  console.log('median ms of 9 with 1,000 differences:', JSON.stringify(slowest))
  for (const [query, ms] of Object.entries(slowest)) expect([query, ms < 100 * (process.env.CI ? 5 : 1)]).toEqual([query, true])
  const start = performance.now()
  expect((await record(s, byAutomation(s), basket(s))).map((r) => r.is)).toEqual(['known'])
  expect(performance.now() - start).toBeLessThan(2000)
})
