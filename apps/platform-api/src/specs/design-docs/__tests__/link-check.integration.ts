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
 * - BRN-3.2, with the fake's compare answer: a push that renames a linked file gives each document that pointed at it
 *   an agent suggestion with the new path (accepted, the link is `ok`), a folder rename too; a push that deletes a
 *   linked file or folder adds a comment on the link naming the commits; a check run again writes nothing twice; no
 *   one who may suggest, the agent switched off, a compare GitHub fails or a commit it no longer has write nothing,
 *   and the statuses still follow the push; a line anchor past the end of a file still there asks GitHub nothing.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { cpus } from 'node:os'
import { createJobQueue, type Db, type JobQueue } from '@nexgile/db'
import { DocumentLinkList, LinkCheckStarted, RepositoryPathList, SpecCommentThreadList, SuggestionList } from '@nexgile/platform-client'
import { signAppJwt } from '../../../../../../infra/dev/fake-github/keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { onMainframe } from '../../../../../../packages/shared/src/codebase-index/__tests__/on-mainframe.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { sign, testFixtures } from '../../../../test/helpers/github-world.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { pushKey } from '../../../modules/git/push.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { materializeInTx, runMaterializedHandlers } from '../../collab/materialize.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { startDesignDocs } from '../index.ts'
import { LINK_CHECK_JOB, registerLinkCheckJobs } from '../jobs.ts'
import { checkDocumentLinks, sharedTrees, type LinkCheckEnv } from '../link-check.ts'
import { LINK_RECHECK_JOB, recheckDedupeKey, registerLinkRecheckJobs, registerLinkRecheckPushes, runLinkRecheck } from '../push-rechecks.ts'
import { followMissingLinks } from '../moved-links.ts'
import { linkCheckEnv, movedLinksEnv } from '../routes.ts'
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
let collab: CollabService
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

/** A commit on main with files of any bytes, straight into the fake's Git folder. */
function pushBytes(repo: string, files: Record<string, Buffer>): void {
  const dir = gh.state.gitDir(repo)
  const parts: Buffer[] = [Buffer.from(`commit refs/heads/main\ncommitter Dev <dev@example.test> ${1_798_000_000 + ++n} +0000\ndata 5\nbytes\nfrom refs/heads/main^0\n`)]
  for (const [path, bytes] of Object.entries(files)) parts.push(Buffer.from(`M 100644 inline ${path}\ndata ${bytes.byteLength}\n`), bytes, Buffer.from('\n'))
  const run = spawnSync('git', ['fast-import', '--quiet', '--force'], { cwd: dir, input: Buffer.concat(parts), maxBuffer: 1 << 28 })
  if (run.status !== 0) throw new Error(`git fast-import: ${run.stderr.toString()}`)
}

const requestsTo = (pattern: RegExp) => gh.requests.filter((r) => pattern.test(r.path)).length

/** main.ts' link check environment (BRN-3.2's follow-up included), logging to this file's logger. */
const checkEnv = (): LinkCheckEnv => ({ ...linkCheckEnv(w.deps), logger: log.logger, follow: (input) => followMissingLinks({ ...movedLinksEnv(w.deps), logger: log.logger }, input) })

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
  registerLinkCheckJobs(registry, { env: checkEnv, enabled: () => switchOn })
  stopLinks = startDesignDocs({ db: w.t.db, logger: log.logger, now: () => w.clock.now })
  // BRN-3.2's suggestions and comments change and read live documents, as the worker's co-editing service does
  const collabConfig = { ...w.deps.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300 }
  collab = await startCollab({ db: w.t.db, config: collabConfig, logger: log.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now, webSockets: new WebSocketRouteRegistry(), flags: w.deps.flags })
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
  await collab?.close()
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
  test('a line of a source file of 3 MB and of one in UTF-16; of a mainframe file once the project named its code page (CIX-9)', async () => {
    const m = await aProject()
    const routines = Array.from({ length: 60_000 }, (_, i) => `int routine${i}(int a) { return a + ${i}; } // a routine\n`).join('')
    expect(routines.length).toBeGreaterThan(3 * 1024 * 1024)
    pushBytes(REPO, { 'old/Large.java': Buffer.from(routines), 'old/Wide.java': Buffer.from('\ufeffint a;\nint ਊ;\nint c;\n', 'utf16le'), 'old/MUEHLE.c': Buffer.from(onMainframe('Größe der Mühle\n'.repeat(20))) })
    await write(m.designId, '# Old\n\n[a](../../old/Large.java#L60000), [b](../../old/Large.java#L60001), [c](../../old/Wide.java#L3), [d](../../old/Wide.java#L4), [e](../../old/MUEHLE.c#L20), [f](../../old/MUEHLE.c#L21), [g](../../old/MUEHLE.c)\n')
    await run(LINK_CHECK_JOB)
    const lines = async () => Object.values(statusesOf(await links(m.designId)))
    expect(await lines()).toEqual(['ok', 'missing', 'ok', 'missing', 'unchecked', 'unchecked', 'ok'])

    const page = (codePage: string | null) => w.call(P.owner, 'PUT', `${org()}/spec-projects/${m.projectId}/repositories/${m.repositoryId}/code-page`, { codePage })
    w.clock.now += 61_000
    expect((await page('ibm273')).status).toBe(200)
    // the choice queued a check, and the page of the links knows when
    expect((await links(m.designId)).check.nextCheckAt).not.toBeNull()
    await run(LINK_CHECK_JOB)
    expect(await lines()).toEqual(['ok', 'missing', 'ok', 'missing', 'ok', 'missing', 'ok'])
    w.clock.now += 61_000
    expect((await page(null)).status).toBe(200)
    await run(LINK_CHECK_JOB)
    expect((await lines()).slice(4)).toEqual(['unchecked', 'unchecked', 'ok'])
  })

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

test('"Check again" is 6 a minute per person: the 7th is 429 with Retry-After, and one check is queued until it begins', async () => {
  const m = await aProject()
  await write(m.designId, TEXT)
  for (let i = 0; i < 6; i++) expect((await w.call(P.owner, 'POST', `${doc(m.designId)}/links/check`)).status).toBe(202)
  const limited = await w.call(P.owner, 'POST', `${doc(m.designId)}/links/check`)
  expect([limited.status, limited.body.error?.code]).toEqual([429, 'rate_limited'])
  expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
  expect((await w.t.admin`select count(*)::int as n from jobs where kind = ${LINK_CHECK_JOB} and dedupe_key like ${`specs-links:${m.designId}:r:%`}`)[0]).toEqual({ n: 1 })
  // the revision's check and the asked one both run
  expect(await run(LINK_CHECK_JOB)).toEqual([null, null])
  // #2506: whoever asks once that one has ended has the links checked again, in the same minute too
  const calls = gh.requests.length
  sharedTrees.clear()
  expect((await w.call(P.editor, 'POST', `${doc(m.designId)}/links/check`)).status).toBe(202)
  expect((await links(m.designId)).check.nextCheckAt).not.toBeNull()
  expect(await run(LINK_CHECK_JOB)).toEqual([null])
  expect(gh.requests.length).toBeGreaterThan(calls)
})

test('#2506: a link that is written while the check of the minute is at work is checked after it', async () => {
  const m = await aProject()
  await write(m.designId, 'The code in [todo](../../src/todo.ts).')
  expect(await run(LINK_CHECK_JOB)).toEqual([null])
  expect(statusesOf(await links(m.designId))).toEqual({ '../../src/todo.ts': 'ok' })
  await write(m.designId, 'The code in [todo](../../src/todo.ts), and [never](../../src/never.ts).')
  expect(statusesOf(await links(m.designId))['../../src/never.ts']).toBe('unchecked')
  expect(await run(LINK_CHECK_JOB)).toEqual([null])
  expect(statusesOf(await links(m.designId))).toEqual({ '../../src/todo.ts': 'ok', '../../src/never.ts': 'missing' })
})

test('#2506: a check that waited for the host while a later one read a newer commit leaves what that one wrote', async () => {
  const m = await aProject()
  const path = `src/late-${++n}.ts`
  await pushFiles(REPO, { [path]: 'one\n' })
  await write(m.designId, `The code in [late](../../${path}).`)
  await w.t.admin`delete from jobs where kind = ${LINK_CHECK_JOB}`
  const env = checkEnv()
  let newer = ''
  const withOrg = (async (...args: Parameters<Db['withOrg']>) => {
    if (args[2]?.name === 'specs.design_docs.check.write' && newer === '') {
      // this one has read the repository and writes only now; the file went meanwhile, and the check of that push is through
      newer = await pushFiles(REPO, { [path]: null })
      w.clock.now += 60_000
      sharedTrees.clear()
      expect(await checkDocumentLinks(env, A, m.designId)).toMatchObject({ result: 'checked', commitSha: newer })
    }
    return w.t.db.withOrg(...args)
  }) as Db['withOrg']
  const { commitSha: older } = (await checkDocumentLinks({ ...env, db: { ...w.t.db, withOrg } }, A, m.designId)) as { commitSha: string }
  expect(older).not.toBe(newer)
  const after = await links(m.designId)
  expect(statusesOf(after)).toEqual({ [`../../${path}`]: 'missing' })
  expect(after.check.commitSha).toBe(newer)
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
  const rows = (await w.t.admin`
    select c.payload->>'documentId' as id from jobs c join jobs r on r.kind = ${LINK_RECHECK_JOB} and r.payload->>'commit' = ${commit} and c.dedupe_key like 'specs-links:%:p:' || r.id
    where c.kind = ${LINK_CHECK_JOB} order by 1`) as Array<{ id: string }>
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
    // push; beta's project gets none
    for (const m of [one, two]) {
      expect(await rechecksOf(commit, m.projectId)).toEqual([
        { payload: { projectId: m.projectId, repositoryId: m.repositoryId, commit }, dedupe: recheckDedupeKey(m.projectId, m.repositoryId, pushKey(commit, delivery)) },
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
    const [due] = (await w.t.admin`select run_at from jobs where kind = ${LINK_CHECK_JOB} and dedupe_key like ${`specs-links:${one.designId}:p:%`} order by run_at desc limit 1`) as Array<{ run_at: Date }>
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

  test('the same delivery again and a second run of the recheck add nothing; #1265: a push back to a commit the branch had checks again', async () => {
    const m = await aProject()
    await write(m.designId, TEXT)
    await runChecks()
    const commit = await pushFiles(REPO, { [`src/brn31-dup-${Date.now().toString(36)}.ts`]: 'x\n' })
    const delivery = await deliverPush('alpha', 'refs/heads/main', commit)
    await deliverPush('alpha', 'refs/heads/main', commit, {}, delivery)
    expect(await rechecksOf(commit, m.projectId)).toHaveLength(1)
    // and it is logged once, for the first delivery
    expect(log.entries().filter((e) => e.event === 'specs.links.recheck_requested' && e.project_id === m.projectId)).toEqual([expect.objectContaining({ delivery_id: delivery })])
    // a recheck that runs again (its retry after it queued the checks) queues each document's check once
    const payload = { projectId: m.projectId, repositoryId: m.repositoryId, commit }
    const [job] = (await w.t.admin`select id from jobs where kind = ${LINK_RECHECK_JOB} and payload = ${payload}`) as Array<{ id: string }>
    expect(await runLinkRecheck(w.t.db, A, payload, new Date(), log.logger, job!.id)).toBe(1)
    expect(await runLinkRecheck(w.t.db, A, payload, new Date(), log.logger, job!.id)).toBe(1)
    expect((await run(LINK_RECHECK_JOB)).filter(Boolean)).toEqual([])
    expect((await pushChecksOf(commit)).filter((id) => id === m.designId)).toHaveLength(1)
    await runChecks()
    expect((await links(m.designId)).check.commitSha).toBe(commit)
    await deliverPush('alpha', 'refs/heads/main', commit, { forced: true })
    expect((await run(LINK_RECHECK_JOB)).filter(Boolean)).toEqual([])
    expect((await pushChecksOf(commit)).filter((id) => id === m.designId)).toHaveLength(2)
    await runChecks()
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

  test('a project whose system was switched off: no link is checked again, also not by a recheck that waited; opened again, the next push checks them', async () => {
    const m = await aProject()
    await write(m.designId, TEXT)
    await runChecks()
    const waited = fakeSha()
    await deliverPush('alpha', 'refs/heads/main', waited)
    expect(await rechecksOf(waited, m.projectId)).toHaveLength(1)
    const open = await switchOff(w.t.admin, A, m.projectId)
    expect((await run(LINK_RECHECK_JOB)).filter(Boolean)).toEqual([])
    expect(await pushChecksOf(waited)).not.toContain(m.designId)
    const meanwhile = fakeSha()
    await deliverPush('alpha', 'refs/heads/main', meanwhile)
    expect(await rechecksOf(meanwhile, m.projectId)).toEqual([])
    await open()
    const after = fakeSha()
    await deliverPush('alpha', 'refs/heads/main', after)
    expect((await run(LINK_RECHECK_JOB)).filter(Boolean)).toEqual([])
    expect(await pushChecksOf(after)).toContain(m.designId)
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

// ── BRN-3.2: renamed files get a suggestion, deleted ones a comment ──────────

const short = (sha: string) => sha.slice(0, 7)
/** A file Git tells apart from others (30 lines), so a move with it is reported as a rename. */
const fileText = (name: string) => Array.from({ length: 30 }, (_, i) => `export const ${name}${i} = ${i}\n`).join('')

async function suggestionsOf(documentId: string, who: Person = P.viewer) {
  const out = await w.call(who, 'GET', `${doc(documentId)}/suggestions`)
  expect(out.status).toBe(200)
  return SuggestionList.parse(out.body).items
}

async function threadsOf(documentId: string, who: Person = P.viewer) {
  const out = await w.call(who, 'GET', `${doc(documentId)}/comment-threads`)
  expect(out.status).toBe(200)
  return SpecCommentThreadList.parse(out.body).items
}

/** The push's delivery, its rechecks and every queued check. */
async function pushAndCheck(commit: string): Promise<void> {
  await deliverPush('alpha', 'refs/heads/main', commit)
  expect((await run(LINK_RECHECK_JOB)).filter(Boolean)).toEqual([])
  await runChecks()
}

/** As if the document's check had stopped before it wrote the statuses: its missing links found at `commit` again. */
async function asFoundAt(documentId: string, commit: string): Promise<void> {
  await w.t.admin`update spec_document_links set status = 'ok', checked_commit_sha = ${commit} where document_id = ${documentId} and kind = 'code' and status = 'missing'`
}

async function until(check: () => Promise<boolean>, what: string, ms = 8000): Promise<void> {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 50))
  }
}

/** The links of a new revision are stored first, and the look at them is queued a moment later. */
const checkWaits = async (documentId: string) => (await w.t.admin`select 1 from jobs where kind = ${LINK_CHECK_JOB} and status = 'queued' and payload ->> 'documentId' = ${documentId}`).length > 0

const followed = (documentId: string) => log.entries().filter((e) => e.event === 'specs.links.followed' && e.document_id === documentId)
const followSkipped = (documentId: string) => log.entries().filter((e) => e.event === 'specs.links.follow_skipped' && e.document_id === documentId).map((e) => e.reason)

describe('BRN-3.2: a push that moves or deletes linked files', () => {
  test('a rename of src/billing/invoice.ts gives each document that pointed at it an agent suggestion with the new path, within a minute of the push', async () => {
    const one = await aProject()
    const two = await aProject()
    const c0 = await pushFiles(REPO, { 'src/billing/invoice.ts': fileText('invoice') })
    await write(one.designId, ['# Billing', '', 'Totals in [`src/billing/invoice.ts`](../../src/billing/invoice.ts#L2-L4).', '', 'The list: [todo](../../src/todo.ts).', '', 'See also #[[file:src/billing/invoice.ts]].', ''].join('\n'))
    await write(two.designId, '# Payments\n\nIt calls [invoice.ts](/src/billing/invoice.ts) for each order.\n')
    await runChecks()
    for (const m of [one, two]) expect((await links(m.designId)).check.commitSha).toBe(c0)

    const c1 = await pushFiles(REPO, { 'src/billing/invoice.ts': null, 'src/billing/invoices.ts': fileText('invoice') })
    const pushedAt = Date.now()
    await pushAndCheck(c1)
    // the suggestions are there once the push's checks ran: well within a minute of the push event
    expect(Date.now() - pushedAt).toBeLessThan(60_000)
    expect(statusesOf(await links(one.designId))).toEqual({ '../../src/billing/invoice.ts#L2-L4': 'missing', '../../src/todo.ts': 'ok', '#[[file:src/billing/invoice.ts]]': 'missing' })

    // one: a suggestion for each block with a link to the file (the list's block is left alone); of the reference only its path
    const ones = await suggestionsOf(one.designId)
    expect(ones.map((s) => [s.beforeText, s.afterText]).sort()).toEqual([['Totals in src/billing/invoice.ts.', 'Totals in src/billing/invoices.ts.'], ['src/billing/invoice.ts', 'src/billing/invoices.ts']])
    for (const s of ones) {
      // the spec agent's, for the person who connected the repository, with the pushed commit
      expect(s).toMatchObject({ source: 'agent', sourceRef: { headSha: c1 }, authorUserId: P.owner.userId, status: 'pending' })
      expect(s.note).toBe(`Git moved a linked path on \`main\` between \`${short(c0)}\` and \`${short(c1)}\`: \`src/billing/invoice.ts\` → \`src/billing/invoices.ts\``)
    }
    expect(followed(one.designId)).toEqual([expect.objectContaining({ commit: c1.slice(0, 12), moved: 1, deleted: 0, suggestions: 2, comments: 0 })])
    // two: its rooted link, link text that named the file now names the new one
    const [twos] = await suggestionsOf(two.designId)
    expect(twos).toMatchObject({ source: 'agent', afterText: 'It calls invoices.ts for each order.', beforeText: 'It calls invoice.ts for each order.' })
    expect(await threadsOf(one.designId)).toEqual([])

    // accepted (a minute later: the clock stands still here), the document links to the new path, and its next check finds it
    w.clock.now += 61_000
    const accepted = await w.call(P.editor, 'POST', `${org()}/suggestions/${twos!.id}/accept`, {})
    expect(accepted.status).toBe(200)
    await until(async () => Object.keys(statusesOf(await links(two.designId))).includes('/src/billing/invoices.ts') && (await checkWaits(two.designId)), 'the accepted link')
    await runChecks()
    expect(statusesOf(await links(two.designId))).toEqual({ '/src/billing/invoices.ts': 'ok' })

    // a check that runs again on the same push (a retry after it followed up, before it wrote) adds nothing
    await asFoundAt(one.designId, c0)
    await checkDocumentLinks(checkEnv(), A, one.designId)
    expect((await suggestionsOf(one.designId)).map((s) => s.id).sort()).toEqual(ones.map((s) => s.id).sort())
    expect(statusesOf(await links(one.designId))['#[[file:src/billing/invoice.ts]]']).toBe('missing')
  })

  test('a folder renamed as a whole: its links and references get the new folder', async () => {
    const m = await aProject()
    const dir = `src/brn32-${Date.now().toString(36)}`
    const c0 = await pushFiles(REPO, { [`${dir}/a.ts`]: fileText('a'), [`${dir}/b.ts`]: fileText('b') })
    await write(m.designId, `# Folder\n\nThe code: [the folder](../../${dir}/) and #[[folder:${dir}]].\n`)
    await runChecks()
    const c1 = await pushFiles(REPO, { [`${dir}/a.ts`]: null, [`${dir}/b.ts`]: null, [`${dir}-v2/a.ts`]: fileText('a'), [`${dir}-v2/b.ts`]: fileText('b') })
    await pushAndCheck(c1)
    const [s] = await suggestionsOf(m.designId)
    expect(s).toMatchObject({ source: 'agent', afterText: `The code: the folder and #[[folder:${dir}-v2]].` })
    expect(s!.note).toContain(`\`${dir}\` → \`${dir}-v2\``)
    expect(s!.note).toContain(short(c0))
  })

  test('a paragraph that names many files, whose folder moves: one suggestion for it, which remembers where each was', async () => {
    const m = await aProject()
    const dir = `src/accounting/receivables/brn32-many-${Date.now().toString(36)}`
    const names = Array.from({ length: 25 }, (_, i) => `reminder-letter-${i}.ts`)
    const c0 = await pushFiles(REPO, Object.fromEntries(names.map((n, i) => [`${dir}/${n}`, fileText(`letter${i}_`)])))
    await write(m.designId, `# Reminders\n\nThe letters: ${names.map((n) => `[${n}](../../${dir}/${n})`).join(', ')}.\n`)
    await runChecks()
    const c1 = await pushFiles(REPO, Object.fromEntries(names.flatMap((n, i) => [[`${dir}/${n}`, null], [`${dir}-v2/${n}`, fileText(`letter${i}_`)]])))
    await pushAndCheck(c1)
    const [s, ...more] = await suggestionsOf(m.designId)
    expect(more).toEqual([])
    expect(s).toMatchObject({ source: 'agent', status: 'pending', sourceRef: { headSha: c1 } })
    expect(s!.sourceRef.movedPaths).toHaveLength(20)
    expect(s!.sourceRef.movedPaths).toContainEqual({ from: `${dir}/${names[0]}`, to: `${dir}-v2/${names[0]}`, base: c0 })
    // accepted a minute later, since a document is checked once a minute: the same names, at their new places
    w.clock.now += 61_000
    const accepted = await w.call(P.editor, 'POST', `${org()}/suggestions/${s!.id}/accept`, {})
    expect(accepted.status).toBe(200)
    await until(async () => Object.keys(statusesOf(await links(m.designId))).some((l) => l.includes(`${dir}-v2/`)) && (await checkWaits(m.designId)), 'the accepted links')
    await runChecks()
    expect(statusesOf(await links(m.designId))).toEqual(Object.fromEntries(names.map((n) => [`../../${dir}-v2/${n}`, 'ok'])))
  })

  test('a file renamed again before its suggestion was decided has one suggestion, to where it is now; one put back has none; one deleted then gets the comment', async () => {
    const m = await aProject()
    const at = (name: string) => `src/brn32-again-${m.projectId.slice(-8)}/${name}.ts`
    const c0 = await pushFiles(REPO, { [at('first')]: fileText('again'), [at('other')]: fileText('other') })
    await write(m.designId, `# Again\n\nIt is in [the store](../../${at('first')}).\n\nA text between them, so that each gets its own suggestion.\n\nAnd in [the other](../../${at('other')}).\n`)
    await runChecks()
    await pushAndCheck(await pushFiles(REPO, { [at('first')]: null, [at('second')]: fileText('again'), [at('other')]: null, [at('another')]: fileText('other') }))
    const before = await suggestionsOf(m.designId)
    expect(before).toHaveLength(2)

    // the first file moves on; the other suggestion still says the truth and stays as it is
    const c2 = await pushFiles(REPO, { [at('second')]: null, [at('third')]: fileText('again') })
    await pushAndCheck(c2)
    const now = await suggestionsOf(m.designId)
    const kept = before.find((s) => s.note!.includes(at('other')))!
    expect(now.filter((s) => s.id === kept.id)).toHaveLength(1)
    const [again, ...more] = now.filter((s) => s.id !== kept.id)
    expect(more).toEqual([])
    expect(again).toMatchObject({ source: 'agent', status: 'pending', sourceRef: { headSha: c2, movedPaths: [{ from: at('first'), to: at('third'), base: c0 }] }, authorUserId: P.owner.userId })
    expect(again!.note).toBe(`Git moved a linked path on \`main\` between \`${short(c0)}\` and \`${short(c2)}\`: \`${at('first')}\` → \`${at('third')}\``)
    const old = before.find((s) => s.id !== kept.id)!
    expect((await w.t.admin`select status from spec_suggestions where id = ${old.id}`)[0]).toEqual({ status: 'withdrawn' })

    // a push that changes nothing of it changes no suggestion
    await pushAndCheck(await pushFiles(REPO, { 'src/unrelated.ts': fileText(`unrelated${Date.now()}`) }))
    expect((await suggestionsOf(m.designId)).map((s) => s.id).sort()).toEqual([kept.id, again!.id].sort())

    // the rename is taken back: the link is right as it stands
    await pushAndCheck(await pushFiles(REPO, { [at('third')]: null, [at('first')]: fileText('again') }))
    expect((await suggestionsOf(m.designId)).map((s) => s.id)).toEqual([kept.id])
    expect(statusesOf(await links(m.designId))[`../../${at('first')}`]).toBe('ok')

    // the other file, moved before, is deleted where it was moved to: no suggestion any more, the comment on its link
    await pushAndCheck(await pushFiles(REPO, { [at('another')]: null }))
    expect(await suggestionsOf(m.designId)).toEqual([])
    const threads = await threadsOf(m.designId)
    expect(threads).toHaveLength(1)
    expect(threads[0]!.comments[0]!.body).toContain(at('other'))
  })

  test('a deleted linked file or folder gets a comment on the link naming the commit, once', async () => {
    const m = await aProject()
    const id = Date.now().toString(36)
    const file = `src/brn32-del-${id}.ts`
    const dir = `src/brn32-legacy-${id}`
    const c0 = await pushFiles(REPO, { [file]: fileText('helper'), [`${dir}/a.ts`]: fileText('a'), [`${dir}/b.ts`]: fileText('b') })
    await write(m.designId, ['# Helpers', '', `The old helper is [the helper](../../${file}), the one we keep is [todo](../../src/todo.ts).`, '', `Legacy code: #[[folder:${dir}]]`, '', `Again [the helper](../../${file}#L3).`, ''].join('\n'))
    await runChecks()
    const c1 = await pushFiles(REPO, { [file]: null, [`${dir}/a.ts`]: null, [`${dir}/b.ts`]: null })
    await pushAndCheck(c1)

    const threads = await threadsOf(m.designId)
    expect(threads).toHaveLength(2)
    const onFile = threads.find((t) => t.comments[0]!.body.includes(file))!
    const onFolder = threads.find((t) => t.comments[0]!.body.includes(dir))!
    // the link's text occurs twice: the thread is on the first link, told apart by the text before it
    expect(onFile.anchor).toMatchObject({ type: 'range', quote: { exact: 'the helper' } })
    expect(onFile.anchor.type === 'range' && onFile.anchor.quote.prefix).toEndWith('The old helper is ')
    expect(onFile.comments[0]).toMatchObject({
      source: 'agent',
      sourceRef: { headSha: c1 },
      authorUserId: P.owner.userId,
      body: `This link points to the file \`${file}\`, which was deleted from \`main\`: it was there at commit \`${short(c0)}\` and is gone at commit \`${short(c1)}\`. Link to what replaced it, or remove the link.`,
    })
    expect(onFolder.anchor).toMatchObject({ type: 'range', quote: { exact: `#[[folder:${dir}]]` } })
    expect(onFolder.comments[0]!.body).toStartWith(`This link points to the folder \`${dir}\`, which was deleted from \`main\``)
    expect(await suggestionsOf(m.designId)).toEqual([])
    expect(followed(m.designId)).toEqual([expect.objectContaining({ moved: 0, deleted: 2, suggestions: 0, comments: 2 })])

    // the same push checked again writes no second comment
    await asFoundAt(m.designId, c0)
    await checkDocumentLinks(checkEnv(), A, m.designId)
    expect(await threadsOf(m.designId)).toHaveLength(2)
  })

  test('no one who may suggest, the agent switched off, a compare GitHub fails or a commit it no longer has: nothing written, the statuses still follow', async () => {
    const nobody = await aProject()
    const quiet = await aProject()
    const broken = await aProject()
    const shorter = await aProject()
    const id = Date.now().toString(36)
    const path = (who: string) => `src/brn32-${who}-${id}.ts`
    const c0 = await pushFiles(REPO, { [path('nobody')]: fileText('n'), [path('quiet')]: fileText('q'), [path('broken')]: fileText('b'), [path('shorter')]: fileText('s') })
    for (const [m, who] of [[nobody, 'nobody'], [quiet, 'quiet'], [broken, 'broken']] as const) await write(m.designId, `# ${who}\n\nThe code: [code](../../${path(who)}).\n`)
    await write(shorter.designId, `# shorter\n\nLine 25: [code](../../${path('shorter')}#L25).\n`)
    await runChecks()
    // the connection's and the project's creators are a Viewer now: no one may suggest or comment
    await w.t.admin`update spec_project_repositories set created_by = ${P.viewer.userId} where id = ${nobody.repositoryId}`
    await w.t.admin`update spec_projects set created_by = ${P.viewer.userId} where id = ${nobody.projectId}`

    const c1 = await pushFiles(REPO, { [path('nobody')]: null, [`${path('nobody')}x`]: fileText('n'), [path('quiet')]: null, [`${path('quiet')}x`]: fileText('q'), [path('shorter')]: 'export {}\n' })
    await deliverPush('alpha', 'refs/heads/main', c1)
    expect((await run(LINK_RECHECK_JOB)).filter(Boolean)).toEqual([])
    // a line anchor past the end of a file that is still there: missing, and nothing to ask GitHub
    const compares = requestsTo(/\/compare\//)
    expect(await checkDocumentLinks(checkEnv(), A, shorter.designId)).toMatchObject({ result: 'checked', counts: { missing: 1 } })
    expect(requestsTo(/\/compare\//)).toBe(compares)
    expect([...followed(shorter.designId), ...followSkipped(shorter.designId)]).toEqual([])
    // quiet's check, with specs.agent_drafting off for the person
    const moved = movedLinksEnv(w.deps)
    const agentOff: LinkCheckEnv = { ...checkEnv(), follow: (input) => followMissingLinks({ ...moved, logger: log.logger, suggestions: { ...moved.suggestions, flagEnabled: () => false } }, input) }
    expect(await checkDocumentLinks(agentOff, A, quiet.designId)).toMatchObject({ result: 'checked', commitSha: c1 })
    await runChecks()
    expect(followSkipped(nobody.designId)).toEqual(['no_person'])
    expect(followSkipped(quiet.designId)).toEqual(['agent_off'])

    // GitHub's compare answers 500: logged, and the check still writes the statuses
    const stop = gh.fault({ path: /\/compare\//, status: 500, body: { message: 'Server Error' } })
    const c2 = await pushFiles(REPO, { [path('broken')]: null, [`${path('broken')}x`]: fileText('b') })
    await pushAndCheck(c2)
    stop()
    expect(log.entries().filter((e) => e.event === 'specs.links.follow_failed' && e.document_id === broken.designId)).toEqual([expect.objectContaining({ github_status: 500 })])
    // a commit GitHub no longer has (a force push took it away): nothing it can tell
    await asFoundAt(broken.designId, fakeSha())
    await checkDocumentLinks(checkEnv(), A, broken.designId)
    expect(followSkipped(broken.designId)).toEqual(['nothing_known'])

    for (const m of [nobody, quiet, broken]) {
      expect(Object.values(statusesOf(await links(m.designId)))).toEqual(['missing'])
      expect(await suggestionsOf(m.designId)).toEqual([])
      expect(await threadsOf(m.designId)).toEqual([])
    }
  })
})
