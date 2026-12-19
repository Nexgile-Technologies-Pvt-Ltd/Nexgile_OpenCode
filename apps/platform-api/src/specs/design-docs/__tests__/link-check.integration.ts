/**
 * SPC-09 M2 on PostgreSQL and OPS-01's fake GitHub: link checks and the path picker against a connected repository
 * holding the `specs-demo` fixture (`.nexgile/specs/demo/tasks.md`, `src/todo.ts`), through PLT-05's installation
 * tokens of the `spec_link_check` set.
 *
 * - A design document's links: an existing file `ok`, a deleted file `missing`, a line anchor past the end `missing`,
 *   a path outside the repository `outside_repo` with no GitHub call for it; the check is recorded with its commit.
 * - "Check again" answers 202 and queues one check (idempotent, a Viewer may ask; 6 a minute per person); the kill switch: 403
 *   `feature_disabled`, a queued check does nothing, and the links say paused.
 * - GitHub failing: a 500 on the tree keeps the statuses and records the try, the job retries and is dead after its
 *   5 attempts; a suspended installation stops at once with no GitHub call and no retry.
 * - The picker: `billing inv` gives `src/billing/invoice.ts` first; the 95th percentile of 20 searches on a
 *   20,000-file repository (tree cached) is under 300 ms; 201 characters is 400; another organisation's or another
 *   project's repository is 404; the 61st search of a minute is 429 with Retry-After.
 * - BRN-3.1, a push through the webhook route: a push to the default branch queues one `specs.links.recheck` per
 *   project connected to the repository and commit, which queues a check of each live document with a code link into
 *   it (not one into another repository, without code links, or deleted), and the statuses follow the push with no
 *   edit; the same push again queues nothing more; another branch, a tag, a deletion and a push to a branch the payload
 *   says is not the default queue nothing; with `specs.repo_sync` off a push queues nothing and a queued recheck
 *   queues no checks.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { cpus } from 'node:os'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { DocumentLinkList, LinkCheckStarted, RepositoryPathList } from '@nexgile/platform-client'
import { signAppJwt } from '../../../../../../infra/dev/fake-github/keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { sign, testFixtures } from '../../../../test/helpers/github-world.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { materializeInTx, runMaterializedHandlers } from '../../collab/materialize.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { startDesignDocs } from '../index.ts'
import { LINK_CHECK_JOB, registerLinkCheckJobs } from '../jobs.ts'
import { sharedTrees } from '../link-check.ts'
import { LINK_RECHECK_JOB, recheckDedupeKey, registerLinkRecheckJobs, registerLinkRecheckPushes, runLinkRecheck } from '../push-rechecks.ts'
import { linkCheckEnv } from '../routes.ts'
import { runWebhookJob, WEBHOOK_JOB } from '../../../modules/git/github/webhooks.ts'

setDefaultTimeout(60_000)

const REPO = 'octo-org/alpha'
const BIG = 'octo-org/beta'
const PERMISSIONS = { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }

let gh: FakeGitHub
let w: OrgsWorld
let c: TwoOrgContext
let queue: JobQueue
let stopLinks: () => void
let stopPushes: () => void
let sctx: SpecsContext
let A = ''
let B = ''
let installation = ''
let switchOn = true
let off: WorldApp
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'outsider', Person>
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const git = { alpha: '', beta: '' }
const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const doc = (documentId: string) => `${org()}/documents/${documentId}`

async function run(kind: string): Promise<Array<Error | null>> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  const def = registry.get(kind)!
  const out: Array<Error | null> = []
  for (const job of await queue.claim('link-check-test', [kind], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date() }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'link-check-test')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'link-check-test', err)
      out.push(err as Error)
    }
  }
  return out
}

/** A commit of `files` on main of `repo` on the fake (through its Git Data routes, as `git push` would leave it). */
async function pushFiles(repo: string, files: Record<string, string | null>): Promise<string> {
  const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
  const t = await fetch(`${gh.apiUrl}/app/installations/42/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })
  const token = ((await t.json()) as { token: string }).token
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${gh.apiUrl}/repos/${repo}${path}`, { method, headers: { authorization: `token ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    expect(res.status).toBeLessThan(300)
    return (await res.json()) as { sha: string; commit: { sha: string; commit: { tree: { sha: string } } }; tree: { sha: string } }
  }
  const head = await api('GET', '/branches/main')
  const tree = await api('POST', '/git/trees', {
    base_tree: head.commit.commit.tree.sha,
    tree: Object.entries(files).map(([path, content]) => (content === null ? { path, mode: '100644', type: 'blob', sha: null } : { path, mode: '100644', type: 'blob', content })),
  })
  const commit = await api('POST', '/git/commits', { message: 'a push', tree: tree.sha, parents: [head.commit.sha] })
  await api('PATCH', '/git/refs/heads/main', { sha: commit.sha })
  return commit.sha
}

const requestsTo = (pattern: RegExp) => gh.requests.filter((r) => pattern.test(r.path)).length

beforeAll(async () => {
  const fixtures = testFixtures()
  fixtures.repositories = fixtures.repositories.map((r) => (r.fullName === REPO ? { ...r, source: 'infra/dev/fixtures/specs-demo' } : r))
  gh = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  c = await twoOrgs(w, 'lchk')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'viewer'] as const) {
    P[who] = await w.signIn(`lchk-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  // the kill switch off, as OPS-16's flag service answers it: an app with those flags
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.repo_sync', { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  off = w.app({ deps: { flags } })
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)
  registerLinkCheckJobs(registry, { env: () => ({ ...linkCheckEnv(w.deps), logger: log.logger }), enabled: () => switchOn })
  stopLinks = startDesignDocs({ db: w.t.db, logger: log.logger, now: () => w.clock.now })
  // BRN-3.1, as main.ts registers them for the worker role: the webhook job publishes pushes on the bus
  registry.register(WEBHOOK_JOB, { samplePayload: { provider: 'github', deliveryId: 'd' }, maxAttempts: 3, handler: (payload, ctx) => runWebhookJob(w.deps.git, payload, ctx) })
  registerLinkRecheckJobs(registry, { enabled: () => switchOn })
  stopPushes = registerLinkRecheckPushes({ bus: w.deps.git.bus, db: w.t.db, logger: log.logger, enabled: () => switchOn })

  // PLT-05's rows for the fake's installation 42 (octo-org) and its repositories alpha and beta
  const now = new Date()
  installation = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${PERMISSIONS}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  for (const [key, fullName, external] of [['alpha', REPO, '50001'], ['beta', BIG, '50002']] as const) {
    git[key] = Bun.randomUUIDv7()
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${git[key]}, ${A}, ${installation}, 'github', ${external}, ${fullName}, 'main', true, ${`${gh.webUrl}/${fullName}`}, ${`${gh.webUrl}/${fullName}.git`}, ${now})`
  }
}, 120_000)

afterAll(async () => {
  stopLinks?.()
  stopPushes?.()
  // no file text, path or token is ever in a log line
  const lines = log.lines.join('\n')
  expect(lines).not.toContain('function todo')
  expect(lines).not.toContain('src/nope.ts')
  expect(lines).not.toMatch(/ghs_[A-Za-z0-9]{20,}/)
  await w?.close()
  await gh?.stop()
}, 60_000)

beforeEach(() => {
  switchOn = true
  gh.clearFaults()
  sharedTrees.clear()
  w.clock.now += 3_601_000
})

let n = 0
interface Made {
  projectId: string
  repositoryId: string
  designId: string
}

/** A project of A connected to `repo`, with a service design (made by the editor) whose text is `markdown`. */
async function aProject(gitRepositoryId = git.alpha): Promise<Made> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const made = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Links', key: `LC${++n}`, description: 'SPC-09', visibility: 'private' })
      await putMember(tx, sctx, owner, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, project.id, P.viewer.userId, 'viewer')
      const repositoryId = (await connectRepository(tx, sctx, owner, project.id, { gitRepositoryId })).id
      return { projectId: project.id, repositoryId }
    },
    { userId: P.owner.userId },
  )
  const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${made.projectId}/documents`, { kind: 'system_design', name: `auth-${n}`, title: 'Auth service', scope: 'service' })
  expect(res.status).toBe(201)
  return { ...made, designId: res.body.id }
}

/** Writes a document's Markdown as the co-editing service does, then runs the materialization handlers (links, check). */
async function write(documentId: string, markdown: string): Promise<void> {
  const out = await w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId, markdown, actorUserId: P.editor.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }), {
    userId: P.editor.userId,
  })
  if (out.status !== 'changed') throw new Error(`not written: ${out.status}`)
  await runMaterializedHandlers(out.event, log.logger)
}

const links = async (documentId: string, who: Person = P.viewer) => {
  const out = await w.call(who, 'GET', `${doc(documentId)}/links`)
  expect(out.status).toBe(200)
  return DocumentLinkList.parse(out.body)
}
const statusesOf = (l: DocumentLinkList) => Object.fromEntries(l.items.map((i) => [i.href, i.status]))

// The design document is exported to .nexgile/steering/design-<name>.md: ../../ is the repository root
const TEXT = [
  '# Auth service',
  '',
  'Tasks in [tasks](../../.nexgile/specs/demo/tasks.md), the code in [todo](../../src/todo.ts#L2-L4).',
  'Not there: [nope](../../src/nope.ts), past the end: [far](../../src/todo.ts#L900), outside: [passwd](../../../../etc/passwd).',
  'The source folder: #[[folder:src]]. Outside: [site](https://example.com/x).',
  '',
].join('\n')

describe('checking links', () => {
  test('an existing file ok, a missing file, an anchor past the end, a path outside the repository (never sent to GitHub)', async () => {
    const m = await aProject()
    await write(m.designId, TEXT)
    const before = await links(m.designId)
    expect(statusesOf(before)).toEqual({
      '../../.nexgile/specs/demo/tasks.md': 'unchecked',
      '../../src/todo.ts#L2-L4': 'unchecked',
      '../../src/nope.ts': 'unchecked',
      '../../src/todo.ts#L900': 'unchecked',
      '../../../../etc/passwd': 'outside_repo',
      '#[[folder:src]]': 'unchecked',
      'https://example.com/x': 'unchecked',
    })
    // the revision queued one check, for the end of its minute
    const [job] = (await w.t.admin`select dedupe_key as "dedupeKey", run_at as "runAt" from jobs where kind = ${LINK_CHECK_JOB} and payload->>'documentId' = ${m.designId}`) as Array<{ dedupeKey: string; runAt: Date }>
    expect(job!.dedupeKey).toMatch(new RegExp(`^specs-links:${m.designId}:m:\\d+$`))
    // and the links say when, so a page reads them again then, and which repository the path picker searches
    expect(before.check.nextCheckAt).toBe(job!.runAt.toISOString())
    expect(before.repositoryId).toBe(m.repositoryId)
    const treeReads = requestsTo(/\/git\/trees\//)
    expect(await run(LINK_CHECK_JOB)).toEqual([null])
    expect(requestsTo(/\/git\/trees\//)).toBe(treeReads + 1)
    expect(requestsTo(/etc\/passwd|example\.com/)).toBe(0)
    const after = await links(m.designId)
    expect(statusesOf(after)).toEqual({
      '../../.nexgile/specs/demo/tasks.md': 'ok',
      '../../src/todo.ts#L2-L4': 'ok',
      '../../src/nope.ts': 'missing',
      '../../src/todo.ts#L900': 'missing',
      '../../../../etc/passwd': 'outside_repo',
      '#[[folder:src]]': 'ok',
      'https://example.com/x': 'unchecked',
    })
    const sha = after.check.commitSha!
    expect(sha).toMatch(/^[0-9a-f]{40}$/)
    // every code link in the repository was checked at that commit; the one outside it never is
    expect(Object.fromEntries(after.items.filter((l) => l.kind === 'code').map((l) => [l.href, l.checkedCommitSha]))).toEqual({
      '../../.nexgile/specs/demo/tasks.md': sha,
      '../../src/todo.ts#L2-L4': sha,
      '../../src/nope.ts': sha,
      '../../src/todo.ts#L900': sha,
      '../../../../etc/passwd': null,
      '#[[folder:src]]': sha,
    })
    expect(after.check).toMatchObject({ repositoryId: m.repositoryId, error: null, nextCheckAt: null, paused: false })
    // the file its relative links start from (the link picker's)
    expect(after.filePath).toMatch(/^\.nexgile\/steering\/design-auth-\d+\.md$/)
    expect(log.lines.some((l) => l.includes('"event":"specs.links.checked"') && l.includes(m.designId))).toBe(true)

    // the file arrives on main: "Check again" (a Viewer may ask) finds it
    await pushFiles(REPO, { 'src/nope.ts': 'export const nope = 1\n' })
    const asked = await w.call(P.viewer, 'POST', `${doc(m.designId)}/links/check`, undefined, { 'idempotency-key': `chk-${m.designId}` })
    expect(asked.status).toBe(202)
    expect(LinkCheckStarted.parse(asked.body).check.commitSha).toBe(sha)
    const again = await w.call(P.viewer, 'POST', `${doc(m.designId)}/links/check`, undefined, { 'idempotency-key': `chk-${m.designId}` })
    expect(again.status).toBe(202)
    expect((await w.t.admin`select count(*)::int as n from jobs where kind = ${LINK_CHECK_JOB} and dedupe_key like ${`specs-links:${m.designId}:r:%`}`)[0]).toEqual({ n: 1 })
    expect(await run(LINK_CHECK_JOB)).toEqual([null])
    const now = await links(m.designId)
    expect(now.check.commitSha).not.toBe(sha)
    expect(statusesOf(now)['../../src/nope.ts']).toBe('ok')
  })

  test('another organisation answers 404, a signed-out caller 401; the kill switch: 403, a queued check does nothing, the links say paused', async () => {
    const m = await aProject()
    await write(m.designId, TEXT)
    expect((await w.call(P.outsider, 'POST', `${doc(m.designId)}/links/check`)).status).toBe(404)
    expect((await w.call(P.outsider, 'POST', `${org(B)}/documents/${m.designId}/links/check`)).status).toBe(404)
    expect((await w.call(null, 'POST', `${doc(m.designId)}/links/check`)).status).toBe(401)
    switchOn = false
    const refused = await off.call(P.editor, 'POST', `${doc(m.designId)}/links/check`)
    expect({ status: refused.status, code: refused.body.error?.code }).toEqual({ status: 403, code: 'feature_disabled' })
    const calls = gh.requests.length
    expect(await run(LINK_CHECK_JOB)).toEqual([null])
    expect(gh.requests.length).toBe(calls)
    const read = await off.call(P.viewer, 'GET', `${doc(m.designId)}/links`)
    const paused = DocumentLinkList.parse(read.body)
    expect(paused.check).toMatchObject({ paused: true, checkedAt: null })
    expect(new Set(Object.values(statusesOf(paused)))).toEqual(new Set(['unchecked', 'outside_repo']))
  })
})

test('"Check again" is 6 a minute per person: the 7th is 429 with Retry-After, and one check is queued for the minute', async () => {
  const m = await aProject()
  await write(m.designId, TEXT)
  for (let i = 0; i < 6; i++) expect((await w.call(P.owner, 'POST', `${doc(m.designId)}/links/check`)).status).toBe(202)
  const limited = await w.call(P.owner, 'POST', `${doc(m.designId)}/links/check`)
  expect([limited.status, limited.body.error?.code]).toEqual([429, 'rate_limited'])
  expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
  expect((await w.t.admin`select count(*)::int as n from jobs where kind = ${LINK_CHECK_JOB} and dedupe_key like ${`specs-links:${m.designId}:r:%`}`)[0]).toEqual({ n: 1 })
  // the revision's check and the asked one both run (and leave nothing queued for the next test)
  expect(await run(LINK_CHECK_JOB)).toEqual([null, null])
})

describe('when GitHub fails', () => {
  test('a 500 on the tree keeps the statuses and records the try; the job retries and is dead after 5 attempts', async () => {
    const m = await aProject()
    await write(m.designId, TEXT)
    expect(await run(LINK_CHECK_JOB)).toEqual([null])
    const good = await links(m.designId)
    sharedTrees.clear()
    gh.fault({ path: /\/git\/trees\//, status: 500, body: { message: 'Server Error' } })
    await w.t.admin`delete from jobs where kind = ${LINK_CHECK_JOB}`
    expect((await w.call(P.editor, 'POST', `${doc(m.designId)}/links/check`)).status).toBe(202)
    for (let attempt = 1; attempt <= 5; attempt++) {
      const [err] = await run(LINK_CHECK_JOB)
      expect(err).toBeInstanceOf(Error)
      const failed = await links(m.designId)
      expect(statusesOf(failed)).toEqual(statusesOf(good))
      expect(failed.check).toMatchObject({ checkedAt: good.check.checkedAt, commitSha: good.check.commitSha, error: 'github_unavailable' })
      // a next try while attempts are left, none after the last
      expect(failed.check.nextCheckAt === null).toBe(attempt === 5)
    }
    expect((await w.t.admin`select status, attempts from jobs where kind = ${LINK_CHECK_JOB}`)[0]).toEqual({ status: 'dead', attempts: 5 })
    const [row] = (await w.t.admin`select github_status as "githubStatus" from spec_document_link_checks where document_id = ${m.designId}`) as Array<{ githubStatus: number }>
    expect(row!.githubStatus).toBe(500)
    expect(log.lines.some((l) => l.includes('"event":"specs.links.check_failed"') && l.includes('"github_status":500'))).toBe(true)
  })

  test('a suspended installation stops at once: no GitHub call, no retry, "installation_suspended"', async () => {
    const m = await aProject()
    await write(m.designId, TEXT)
    await w.t.admin`update git_installations set suspended_at = now() where id = ${installation}`
    try {
      const calls = gh.requests.length
      expect(await run(LINK_CHECK_JOB)).toEqual([null])
      expect(gh.requests.length).toBe(calls)
      expect((await links(m.designId)).check).toMatchObject({ error: 'installation_suspended', nextCheckAt: null, checkedAt: null })
      expect((await w.t.admin`select status from jobs where kind = ${LINK_CHECK_JOB} and payload->>'documentId' = ${m.designId}`)[0]).toEqual({ status: 'done' })
    } finally {
      await w.t.admin`update git_installations set suspended_at = null where id = ${installation}`
    }
  })
})

describe('the path picker', () => {
  const paths = (m: Made, q: string, who: Person = P.viewer, orgId = A) => w.call(who, 'GET', `${org(orgId)}/spec-projects/${m.projectId}/repositories/${m.repositoryId}/paths?q=${encodeURIComponent(q)}`)

  test('`billing inv` gives src/billing/invoice.ts first; 20 searches on 20,000 files (tree cached) under 300 ms at the 95th percentile', async () => {
    const files: Record<string, string> = { 'src/billing/invoice.ts': 'export {}\n', 'src/billing/invoice.test.ts': 'test\n', 'src/billing-invoice-legacy/x.ts': 'x\n', 'docs/billing/inventory.md': '# x\n' }
    for (let i = 0; i < 20_000; i++) files[`packages/p${i % 97}/src/mod${i % 31}/file${i}.ts`] = `${i}\n`
    await pushFiles(BIG, files)
    const m = await aProject(git.beta)
    const first = await paths(m, 'billing inv')
    expect(first.status).toBe(200)
    const list = RepositoryPathList.parse(first.body)
    expect(list.items[0]).toEqual({ path: 'src/billing/invoice.ts', type: 'file' })
    expect(list.truncated).toBe(false)
    const queries = ['billing inv', 'file1999', 'mod3 file', 'p42', 'invoice', 'src', 'packages/p1/src', 'file', 'todo', 'billing', 'inv', 'mod30', 'p9 mod', 'x.ts', 'legacy', 'docs', 'inventory', 'file1', 'p0 file', 'test']
    const ms: number[] = []
    for (const q of queries) {
      const t = performance.now()
      const res = await paths(m, q)
      ms.push(performance.now() - t)
      expect(res.status).toBe(200)
    }
    ms.sort((a, b) => a - b)
    const p95 = ms[Math.ceil(ms.length * 0.95) - 1]!
    console.log(`[path-picker] 20 searches on 20,000 files: p50 ${ms[9]!.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms (${cpus()[0]?.model ?? 'unknown cpu'}, ${cpus().length} cores)`)
    expect(p95).toBeLessThan(300)
  })

  test('201 characters is 400; another organisation, another project or an unknown repository is 404; a Viewer searches; the 61st search of a minute is 429', async () => {
    const m = await aProject()
    const other = await aProject()
    expect((await paths(m, 'x'.repeat(201))).status).toBe(400)
    expect((await paths(m, '')).status).toBe(400)
    expect((await paths(m, 'todo', P.outsider)).status).toBe(404)
    expect((await paths(m, 'todo', P.outsider, B)).status).toBe(404)
    expect((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/repositories/${other.repositoryId}/paths?q=todo`)).status).toBe(404)
    expect((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/repositories/${Bun.randomUUIDv7()}/paths?q=todo`)).status).toBe(404)
    expect((await w.call(null, 'GET', `${org()}/spec-projects/${m.projectId}/repositories/${m.repositoryId}/paths?q=todo`)).status).toBe(401)
    const found = RepositoryPathList.parse((await paths(m, 'todo')).body)
    expect(found.items[0]).toEqual({ path: 'src/todo.ts', type: 'file' })
    // the limit counts per person (the Viewer searched above): the editor's 60 searches pass and the 61st is refused
    for (let i = 0; i < 60; i++) expect((await paths(m, 'todo', P.editor)).status).toBe(200)
    const limited = await paths(m, 'todo', P.editor)
    expect(limited.status).toBe(429)
    expect(limited.body.error.code).toBe('rate_limited')
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
    const refused = await off.call(P.editor, 'GET', `${org()}/spec-projects/${other.projectId}/repositories/${other.repositoryId}/paths?q=todo`)
    expect([refused.status, refused.body.error?.code]).toEqual([403, 'feature_disabled'])
  })
})

// ── BRN-3.1: a push re-checks the code links ─────────────────────────────────

const EXTERNAL = { alpha: 50001, beta: 50002 } as const
const fakeSha = () => (Bun.randomUUIDv7() + Bun.randomUUIDv7()).replaceAll('-', '').slice(0, 40)

/** A signed push delivery to the webhook route, then the webhook job (which publishes it on the bus). */
async function deliverPush(repo: 'alpha' | 'beta', ref: string, after: string, extra: Record<string, unknown> = {}, deliveryId: string = Bun.randomUUIDv7()): Promise<string> {
  const body = JSON.stringify({
    ref,
    before: '1'.repeat(40),
    after,
    installation: { id: 42 },
    repository: { id: EXTERNAL[repo], full_name: repo === 'alpha' ? REPO : BIG, private: true, default_branch: 'main' },
    ...extra,
  })
  const res = await w.fetch(`${BASE}/api/v1/webhooks/github`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-github-event': 'push', 'x-github-delivery': deliveryId, 'x-hub-signature-256': sign(gh.webhookSecret, body), 'user-agent': 'GitHub-Hookshot/test' },
    body,
  })
  await res.body?.cancel()
  expect(res.status).toBeLessThan(300)
  expect((await run(WEBHOOK_JOB)).filter(Boolean)).toEqual([])
  return deliveryId
}

/** The rechecks queued for a commit (optionally of one project), as `{ payload, dedupe }`. */
async function rechecksOf(commit: string, projectId?: string): Promise<Array<{ payload: Record<string, unknown>; dedupe: string }>> {
  const rows = (await w.t.admin`
    select payload, dedupe_key from jobs where kind = ${LINK_RECHECK_JOB} and payload->>'commit' = ${commit}
    order by payload->>'projectId', payload->>'repositoryId'`) as Array<{ payload: Record<string, unknown>; dedupe_key: string }>
  return rows.filter((r) => !projectId || r.payload.projectId === projectId).map((r) => ({ payload: r.payload, dedupe: r.dedupe_key }))
}

/** The documents a push's recheck queued a check of for `commit`. */
async function pushChecksOf(commit: string): Promise<string[]> {
  const rows = (await w.t.admin`select payload->>'documentId' as id from jobs where kind = ${LINK_CHECK_JOB} and dedupe_key like ${`specs-links:%:p:${commit}`} order by 1`) as Array<{ id: string }>
  return rows.map((r) => r.id)
}

/** Another system design document of the project (made by the editor), written with `markdown`. */
async function anotherDesign(projectId: string, markdown: string, body: Record<string, unknown> = {}): Promise<string> {
  const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'system_design', name: `more-${++n}`, title: 'More', scope: 'service', ...body })
  expect(res.status).toBe(201)
  await write(res.body.id, markdown)
  return res.body.id
}

/** Runs every queued check (rechecks of earlier tests' projects too); none fails. */
async function runChecks(): Promise<void> {
  expect((await run(LINK_CHECK_JOB)).filter(Boolean)).toEqual([])
}

describe('BRN-3.1: a push to the default branch', () => {
  test('re-checks every document with a code link into the repository, in each project connected to it, with no edit', async () => {
    const file = `src/brn31-${Date.now().toString(36)}.ts`
    const text = `# Billing\n\nThe invoice: [invoice](../../${file}), the list: [todo](../../src/todo.ts).\n`
    const one = await aProject()
    const two = await aProject()
    const other = await aProject(git.beta)
    await write(one.designId, text)
    await write(two.designId, text)
    await write(other.designId, `# Beta\n\nThe same path elsewhere: [invoice](../../${file}).\n`)
    // of one: a document with no code link, and a deleted one
    const plain = await anotherDesign(one.projectId, '# Plain\n\nOnly [a site](https://example.com/y).\n')
    const deleted = await anotherDesign(one.projectId, text)
    await runChecks()
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${deleted}`
    for (const m of [one, two]) expect(statusesOf(await links(m.designId))).toEqual({ [`../../${file}`]: 'missing', '../../src/todo.ts': 'ok' })

    const pushedAt = Date.now()
    const commit = await pushFiles(REPO, { [file]: 'export const invoice = 1\n' })
    const delivery = await deliverPush('alpha', 'refs/heads/main', commit)
    // one recheck per project connected to alpha (earlier tests' projects too), keyed by project, connection and
    // commit; beta's project gets none
    for (const m of [one, two]) {
      expect(await rechecksOf(commit, m.projectId)).toEqual([
        { payload: { projectId: m.projectId, repositoryId: m.repositoryId, commit }, dedupe: recheckDedupeKey(m.projectId, m.repositoryId, commit) },
      ])
    }
    expect(await rechecksOf(commit, other.projectId)).toEqual([])
    expect(log.entries().filter((e) => e.event === 'specs.links.recheck_requested' && e.project_id === one.projectId)).toEqual([
      expect.objectContaining({ repository_id: one.repositoryId, commit: commit.slice(0, 12), delivery_id: delivery }),
    ])

    // each recheck queues a check of the documents with a code link into alpha, to run now
    expect((await run(LINK_RECHECK_JOB)).filter(Boolean)).toEqual([])
    const queued = await pushChecksOf(commit)
    expect(queued).toContain(one.designId)
    expect(queued).toContain(two.designId)
    for (const id of [other.designId, plain, deleted]) expect(queued).not.toContain(id)
    const [due] = (await w.t.admin`select run_at from jobs where kind = ${LINK_CHECK_JOB} and dedupe_key = ${`specs-links:${one.designId}:p:${commit}`}`) as Array<{ run_at: Date }>
    expect(due!.run_at.getTime() - pushedAt).toBeLessThan(60_000)
    expect(log.entries().find((e) => e.event === 'specs.links.recheck_queued' && e.project_id === one.projectId)).toMatchObject({ documents: 1, commit: commit.slice(0, 12) })
    // an open page sees the check coming, and reads the statuses again once it ran
    expect((await links(one.designId)).check.nextCheckAt).not.toBeNull()
    await runChecks()
    for (const m of [one, two]) {
      const now = await links(m.designId)
      expect(statusesOf(now)).toEqual({ [`../../${file}`]: 'ok', '../../src/todo.ts': 'ok' })
      expect(now.check).toMatchObject({ commitSha: commit, nextCheckAt: null, error: null })
    }
    expect(statusesOf(await links(other.designId))[`../../${file}`]).toBe('missing')

    // the file is deleted on main: the next push finds it missing
    const gone = await pushFiles(REPO, { [file]: null })
    await deliverPush('alpha', 'refs/heads/main', gone)
    expect((await run(LINK_RECHECK_JOB)).filter(Boolean)).toEqual([])
    await runChecks()
    expect(statusesOf(await links(one.designId))).toEqual({ [`../../${file}`]: 'missing', '../../src/todo.ts': 'ok' })
    expect((await links(two.designId)).check.commitSha).toBe(gone)
  })

  test('the same delivery again, another delivery of the same commit and a second run of the recheck add nothing', async () => {
    const m = await aProject()
    await write(m.designId, TEXT)
    await runChecks()
    const commit = await pushFiles(REPO, { [`src/brn31-dup-${Date.now().toString(36)}.ts`]: 'x\n' })
    const delivery = await deliverPush('alpha', 'refs/heads/main', commit)
    await deliverPush('alpha', 'refs/heads/main', commit, {}, delivery)
    await deliverPush('alpha', 'refs/heads/main', commit)
    expect(await rechecksOf(commit, m.projectId)).toHaveLength(1)
    // and it is logged once, for the first delivery
    expect(log.entries().filter((e) => e.event === 'specs.links.recheck_requested' && e.project_id === m.projectId)).toEqual([expect.objectContaining({ delivery_id: delivery })])
    // a recheck that runs again (its retry after it queued the checks) queues each document's check once
    const payload = { projectId: m.projectId, repositoryId: m.repositoryId, commit }
    expect(await runLinkRecheck(w.t.db, A, payload, new Date(), log.logger)).toBe(1)
    expect(await runLinkRecheck(w.t.db, A, payload, new Date(), log.logger)).toBe(1)
    expect((await run(LINK_RECHECK_JOB)).filter(Boolean)).toEqual([])
    expect((await pushChecksOf(commit)).filter((id) => id === m.designId)).toHaveLength(1)
    await runChecks()
    expect((await links(m.designId)).check.commitSha).toBe(commit)
  })

  test("another branch, a tag, a deleted branch and a push to a branch the payload says is not the default change nothing", async () => {
    const m = await aProject()
    await write(m.designId, TEXT)
    await runChecks()
    const before = await links(m.designId)
    const shas = [fakeSha(), fakeSha(), fakeSha(), fakeSha()]
    await deliverPush('alpha', 'refs/heads/feature/x', shas[0]!)
    await deliverPush('alpha', 'refs/heads/main-old', shas[1]!)
    await deliverPush('alpha', 'refs/tags/v1.0.0', shas[2]!)
    await deliverPush('alpha', 'refs/heads/main', '0'.repeat(40), { deleted: true })
    // GitHub's payload names the default branch at the time of the push: develop, so main is another branch here
    await deliverPush('alpha', 'refs/heads/main', shas[3]!, { repository: { id: EXTERNAL.alpha, full_name: REPO, private: true, default_branch: 'develop' } })
    for (const sha of [...shas, '0'.repeat(40)]) expect(await rechecksOf(sha)).toEqual([])
    expect((await w.t.admin`select count(*)::int as n from jobs where kind = ${LINK_CHECK_JOB} and payload->>'documentId' = ${m.designId} and status = 'queued'`)[0]).toEqual({ n: 0 })
    expect(await links(m.designId)).toEqual(before)
  })

  test('a system design document of another connected repository is checked on pushes to that one only', async () => {
    const m = await aProject()
    const beta = await w.t.db.withOrg(A, async (tx) => (await connectRepository(tx, sctx, { userId: P.owner.userId, source: 'person' }, m.projectId, { gitRepositoryId: git.beta })).id, { userId: P.owner.userId })
    await write(m.designId, TEXT)
    const own = await anotherDesign(m.projectId, '# Beta service\n\nIts code: [x](../../src/x.ts).\n', { repositoryId: beta })
    expect((await links(own)).repositoryId).toBe(beta)
    await runChecks()
    const alphaPush = fakeSha()
    await deliverPush('alpha', 'refs/heads/main', alphaPush)
    const betaPush = fakeSha()
    await deliverPush('beta', 'refs/heads/main', betaPush)
    expect((await rechecksOf(alphaPush, m.projectId)).map((r) => r.payload.repositoryId)).toEqual([m.repositoryId])
    expect((await rechecksOf(betaPush, m.projectId)).map((r) => r.payload.repositoryId)).toEqual([beta])
    expect((await run(LINK_RECHECK_JOB)).filter(Boolean)).toEqual([])
    expect(await pushChecksOf(alphaPush)).toContain(m.designId)
    expect(await pushChecksOf(alphaPush)).not.toContain(own)
    // (earlier tests' projects connected to beta are checked again too)
    expect(await pushChecksOf(betaPush)).toContain(own)
    expect(await pushChecksOf(betaPush)).not.toContain(m.designId)
    await runChecks()
  })

  test('with specs.repo_sync off a push queues nothing, and a recheck queued before it was turned off queues no checks', async () => {
    const m = await aProject()
    await write(m.designId, TEXT)
    await runChecks()
    switchOn = false
    const off1 = fakeSha()
    await deliverPush('alpha', 'refs/heads/main', off1)
    expect(await rechecksOf(off1)).toEqual([])
    expect(log.entries().filter((e) => e.event === 'specs.links.recheck_skipped' && e.org_id === A && e.repository_id === git.alpha).length).toBeGreaterThan(0)

    switchOn = true
    const queuedOn = fakeSha()
    await deliverPush('alpha', 'refs/heads/main', queuedOn)
    expect(await rechecksOf(queuedOn, m.projectId)).toHaveLength(1)
    switchOn = false
    expect((await run(LINK_RECHECK_JOB)).filter(Boolean)).toEqual([])
    expect(await pushChecksOf(queuedOn)).toEqual([])
    expect((await w.t.admin`select count(*)::int as n from jobs where kind = ${LINK_CHECK_JOB} and payload->>'documentId' = ${m.designId} and status = 'queued'`)[0]).toEqual({ n: 0 })
  })
})
