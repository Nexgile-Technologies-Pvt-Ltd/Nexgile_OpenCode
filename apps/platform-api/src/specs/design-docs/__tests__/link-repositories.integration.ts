/**
 * RPO-1 on PostgreSQL and OPS-01's fake GitHub: code links that name the repository their path is in
 * (`#[[file:owner/name//path]]`), in a project connected to several repositories.
 *
 * - The same path in two repositories: each link has its own status, target document, backlink, linked document,
 *   coverage and drift cover, so no query finds a link by its path alone.
 * - A document with links into five repositories reads each repository's tree once per commit.
 * - A repository GitHub cannot read is recorded beside the others' results, and the job tries again.
 * - A repository the project is not connected to: `unchecked`, no request; connected later it is checked, disconnected
 *   again the link stays readable; one renamed on GitHub keeps its links.
 * - Rows from before the migration keep their status, and a new revision with the same links does not check them again.
 * - A push to the second repository that moves or deletes a linked file: a suggestion with the new path and the same
 *   repository, a comment that names it; the same path of the first repository is left alone.
 * - Links that are missing in the document's own repository are looked up in the others when a person asks
 *   (`specs.designDocs.elsewhere`): a suggestion for a path in exactly one of them, only a count for the others.
 * - RPO-11: a link into a submodule is checked in the repository that the submodule is, once the project is connected to
 *   it, and counts there; before that it is `unchecked`, nothing is asked of that repository, and the coverage names it.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { BacklinkList, CodeCoverage, DesignDocumentList, DocumentLinkList, ELSEWHERE_LIMITS, LinksElsewhere, SpecCommentThreadList, SuggestionList } from '@nexgile/platform-client'
import { signAppJwt } from '../../../../../../infra/dev/fake-github/keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { answeredOrWaiting } from '../../../../test/helpers/at-once.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person } from '../../../../test/helpers/two-orgs.ts'
import { coverageLinksOf, isCovered } from '../../../drift/uncovered.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { materializeInTx, runMaterializedHandlers } from '../../collab/materialize.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { startDesignDocs } from '../index.ts'
import { LINK_CHECK_JOB, registerLinkCheckJobs } from '../jobs.ts'
import { sharedTrees, type LinkCheckEnv } from '../link-check.ts'
import { allCodeLinks, anyDocumentLinks, documentsWithCodeLinksByRepository, linksCovering } from '../linking.ts'
import { documentsLinkingInto, runLinkRecheck } from '../push-rechecks.ts'
import { followMissingLinks } from '../moved-links.ts'
import { linkCheckEnv, movedLinksEnv } from '../routes.ts'

setDefaultTimeout(60_000)

const NAMES = ['web', 'api', 'mobile', 'infra', 'docs', 'late'] as const
type Name = (typeof NAMES)[number]
const full = (name: Name) => `octo-org/${name}`
const PERMISSIONS = { contents: 'write', metadata: 'read', pull_requests: 'write' }

let gh: FakeGitHub
let w: OrgsWorld
let queue: JobQueue
let stopLinks: () => void
let sctx: SpecsContext
let collab: CollabService
let A = ''
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'outsider', Person>
const git = {} as Record<Name, string>
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const org = () => `/api/v1/orgs/${A}`

const checkEnv = (): LinkCheckEnv => ({ ...linkCheckEnv(w.deps), logger: log.logger, follow: (input) => followMissingLinks({ ...movedLinksEnv(w.deps), logger: log.logger }, input) })

/** Runs the queued jobs of a kind now; the error of each that failed, or null. */
async function run(kind: string): Promise<Array<Error | null>> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  const def = registry.get(kind)!
  const out: Array<Error | null> = []
  for (const job of await queue.claim('link-repositories-test', [kind], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date() }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'link-repositories-test')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'link-repositories-test', err)
      out.push(err as Error)
    }
  }
  return out
}

const runChecks = async () => expect((await run(LINK_CHECK_JOB)).filter(Boolean)).toEqual([])

/** A commit of `files` (null deletes, `submodule` is a commit of another repository) on main of a repository of the fake. */
async function pushFiles(name: Name, files: Record<string, string | null | { submodule: string }>): Promise<string> {
  const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
  const t = await fetch(`${gh.apiUrl}/app/installations/42/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })
  const token = ((await t.json()) as { token: string }).token
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${gh.apiUrl}/repos/${full(name)}${path}`, { method, headers: { authorization: `token ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    expect(res.status).toBeLessThan(300)
    return (await res.json()) as { sha: string; commit: { sha: string; commit: { tree: { sha: string } } } }
  }
  const head = await api('GET', '/branches/main')
  const tree = await api('POST', '/git/trees', {
    base_tree: head.commit.commit.tree.sha,
    tree: Object.entries(files).map(([path, content]) => (content === null ? { path, mode: '100644', type: 'blob', sha: null } : typeof content === 'object' ? { path, mode: '160000', type: 'commit', sha: content.submodule } : { path, mode: '100644', type: 'blob', content })),
  })
  const commit = await api('POST', '/git/commits', { message: 'a push', tree: tree.sha, parents: [head.commit.sha] })
  await api('PATCH', '/git/refs/heads/main', { sha: commit.sha })
  return commit.sha
}

const requestsTo = (pattern: RegExp) => gh.requests.filter((r) => pattern.test(r.path)).length
const treeReads = (name: Name) => requestsTo(new RegExp(`/repos/octo-org/${name}/git/trees/`))

beforeAll(async () => {
  const fixtures = testFixtures()
  fixtures.repositories = NAMES.map((name, i) => ({ fullName: full(name), id: 51_000 + i, private: true, defaultBranch: 'main' }))
  fixtures.installations = [{ id: 42, account: 'octo-org', repositorySelection: 'selected', repositories: NAMES.map(full), users: ['octo-owner'] }]
  gh = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  const c = await twoOrgs(w, 'lrep')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'viewer'] as const) {
    P[who] = await w.signIn(`lrep-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)
  registerLinkCheckJobs(registry, { env: checkEnv, enabled: () => true })
  stopLinks = startDesignDocs({ db: w.t.db, logger: log.logger, now: () => w.clock.now })
  const collabConfig = { ...w.deps.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300 }
  collab = await startCollab({ db: w.t.db, config: collabConfig, logger: log.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now, webSockets: new WebSocketRouteRegistry(), flags: w.deps.flags })
  const now = new Date()
  const installation = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${PERMISSIONS}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  for (const [i, name] of NAMES.entries()) {
    git[name] = Bun.randomUUIDv7()
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${git[name]}, ${A}, ${installation}, 'github', ${String(51_000 + i)}, ${full(name)}, 'main', true, ${`${gh.webUrl}/${full(name)}`}, ${`${gh.webUrl}/${full(name)}.git`}, ${now})`
  }
  // the same path in web and mobile, another in each
  for (const name of NAMES) await pushFiles(name, { [`src/${name}.ts`]: `export const ${name} = 1\n`.repeat(30), 'README.md': `# ${name}\n` })
  for (const name of ['web', 'mobile'] as const) await pushFiles(name, { 'src/orders.ts': `// orders of ${name}\n`.repeat(30) })
}, 120_000)

afterAll(async () => {
  stopLinks?.()
  await collab?.close()
  // no path, repository path or file text is ever in a log line
  const lines = log.lines.join('\n')
  for (const word of ['src/orders.ts', 'orders of', '#[[']) expect(lines).not.toContain(word)
  await w?.close()
  await gh?.stop()
}, 60_000)

beforeEach(() => {
  gh.clearFaults()
  sharedTrees.clear()
  w.clock.now += 7_201_000
})

let n = 0
interface Made {
  projectId: string
  /** The project's connections by repository. */
  at: Partial<Record<Name, string>>
}

const connect = async (projectId: string, name: Name): Promise<string> => {
  w.clock.now += 61_000
  const res = await w.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/repositories`, { gitRepositoryId: git[name] })
  expect(res.status).toBe(201)
  return res.body.id
}

/** A project of A connected to `names`, in that order, through the route. */
async function aProject(names: readonly Name[]): Promise<Made> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const projectId = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Repositories', key: `RP${++n}`, description: 'RPO-1', visibility: 'private' })
      await putMember(tx, sctx, owner, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, project.id, P.viewer.userId, 'viewer')
      return project.id
    },
    { userId: P.owner.userId },
  )
  const at: Made['at'] = {}
  for (const name of names) at[name] = await connect(projectId, name)
  return { projectId, at }
}

/** Writes a document's Markdown as the co-editing service does, then runs the handlers of a new revision (a minute later: one check a minute). */
async function write(documentId: string, markdown: string): Promise<void> {
  w.clock.now += 61_000
  const out = await w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId, markdown, actorUserId: P.editor.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }), { userId: P.editor.userId })
  if (out.status !== 'changed') throw new Error(`not written: ${out.status}`)
  await runMaterializedHandlers(out.event, log.logger)
}

async function aDesign(projectId: string, markdown: string | null, body: Record<string, unknown> = {}): Promise<string> {
  const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'system_design', name: `design-${++n}`, title: `Design ${n}`, scope: 'service', ...body })
  expect(res.status).toBe(201)
  if (markdown !== null) await write(res.body.id, markdown)
  return res.body.id
}

const links = async (documentId: string, who: Person = P.viewer) => {
  const out = await w.call(who, 'GET', `${org()}/documents/${documentId}/links`)
  expect(out.status).toBe(200)
  return DocumentLinkList.parse(out.body)
}
const statusesOf = (l: DocumentLinkList) => Object.fromEntries(l.items.map((i) => [i.href, i.status]))
const inTx = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn)

describe('links into several repositories', () => {
  test('one file in each of three repositories: three ok links, each with its repository; the same path in two of them is told apart', async () => {
    const m = await aProject(['web', 'api', 'mobile'])
    const id = await aDesign(m.projectId, [
      '# Pay by card',
      '',
      'The page [orders](../../src/orders.ts), the API #[[file:octo-org/api//src/api.ts#L2-L4]], the app #[[file:Octo-Org/Mobile//src/orders.ts]].',
      // the same path is in web and mobile, not in api
      'Not there: #[[file:octo-org/api//src/orders.ts]]; past the end: #[[file:octo-org/api//src/api.ts#L900]]; outside: #[[file:octo-org/api//../web/x.ts]].',
      'A folder: #[[folder:octo-org/mobile//src]]; by its own name: #[[file:octo-org/web//src/web.ts]].',
      '',
    ].join('\n'))
    const before = await links(id)
    expect(new Set(Object.values(statusesOf(before)))).toEqual(new Set(['unchecked', 'outside_repo']))
    // until a check looked, a link opens on its repository's default branch; one that leads out of the repository opens nowhere
    const branch = (name: Name) => `${gh.webUrl}/octo-org/${name}/blob/main`
    expect(before.items.map((l) => l.url)).toEqual([
      `${branch('web')}/src/orders.ts`,
      `${branch('api')}/src/api.ts#L2-L4`,
      `${branch('mobile')}/src/orders.ts`,
      `${branch('api')}/src/orders.ts`,
      `${branch('api')}/src/api.ts#L900`,
      undefined,
      `${branch('mobile')}/src`,
      `${branch('web')}/src/web.ts`,
    ])
    await runChecks()
    const after = await links(id)
    // then at the commit it was found at, a folder on its own page; what is not there opens nowhere
    const at = (name: Name, page = 'blob') => `${gh.webUrl}/octo-org/${name}/${page}/${after.items.find((l) => l.status === 'ok' && (l.repository?.name.toLowerCase() ?? 'octo-org/web') === full(name))!.checkedCommitSha}`
    expect(after.items.map((l) => l.url)).toEqual([
      `${at('web')}/src/orders.ts`,
      `${at('api')}/src/api.ts#L2-L4`,
      `${at('mobile')}/src/orders.ts`,
      undefined,
      undefined,
      undefined,
      `${at('mobile', 'tree')}/src`,
      `${at('web')}/src/web.ts`,
    ])
    expect(statusesOf(after)).toEqual({
      '../../src/orders.ts': 'ok',
      '#[[file:octo-org/api//src/api.ts#L2-L4]]': 'ok',
      '#[[file:Octo-Org/Mobile//src/orders.ts]]': 'ok',
      '#[[file:octo-org/api//src/orders.ts]]': 'missing',
      '#[[file:octo-org/api//src/api.ts#L900]]': 'missing',
      '#[[file:octo-org/api//../web/x.ts]]': 'outside_repo',
      '#[[folder:octo-org/mobile//src]]': 'ok',
      '#[[file:octo-org/web//src/web.ts]]': 'ok',
    })
    // a link that names a repository says which, and the project's connection; one without says nothing, as before
    expect(after.items.map((l) => l.repository)).toEqual([
      undefined,
      { name: 'octo-org/api', id: m.at.api! },
      { name: 'Octo-Org/Mobile', id: m.at.mobile! },
      { name: 'octo-org/api', id: m.at.api! },
      { name: 'octo-org/api', id: m.at.api! },
      { name: 'octo-org/api', id: m.at.api! },
      { name: 'octo-org/mobile', id: m.at.mobile! },
      { name: 'octo-org/web', id: m.at.web! },
    ])
    expect(after.items[1]).toMatchObject({ targetPath: 'src/api.ts', lineFrom: 2, lineTo: 4 })
    // the check of the document's own repository, and the others beside it by name
    expect(after.check).toMatchObject({ repositoryId: m.at.web, error: null, nextCheckAt: null })
    expect(after.check.others!.map((o) => [o.repositoryId, o.fullName, o.error])).toEqual([
      [m.at.api!, 'octo-org/api', null],
      [m.at.mobile!, 'octo-org/mobile', null],
    ])
    expect(new Set([after.check.commitSha, ...after.check.others!.map((o) => o.commitSha)]).size).toBe(3)

    // each link's commit is its own repository's
    const commitOf = (href: string) => after.items.find((l) => l.href === href)!.checkedCommitSha
    expect(commitOf('#[[file:octo-org/api//src/api.ts#L2-L4]]')).toBe(after.check.others![0]!.commitSha)
    expect(commitOf('#[[file:octo-org/web//src/web.ts]]')).toBe(after.check.commitSha)

    // a link into the API gone from the text: its repository's check is forgotten with the next check
    await write(id, '# Pay by card\n\nThe app #[[file:octo-org/mobile//src/orders.ts]].\n')
    await runChecks()
    const less = await links(id)
    expect(less.check.others!.map((o) => o.fullName)).toEqual(['octo-org/mobile'])
    // nothing points into its own repository any more: it was not read, and no error is shown for it
    expect(less.check).toMatchObject({ repositoryId: m.at.web, commitSha: null, error: null })
    expect(less.check.checkedAt).not.toBeNull()
  })

  test('links into five repositories: one tree read for each repository and commit, however many links and documents', async () => {
    const m = await aProject(['web', 'api', 'mobile', 'infra', 'docs'])
    const others = ['api', 'mobile', 'infra', 'docs'] as const
    const text = (title: string) =>
      [`# ${title}`, '', 'Own: [a](../../src/web.ts) [b](../../README.md).', ...others.map((name) => `${name}: #[[file:octo-org/${name}//src/${name}.ts]] #[[file:octo-org/${name}//README.md]] #[[folder:octo-org/${name}//src]]`), ''].join('\n\n')
    const one = await aDesign(m.projectId, text('One'))
    const two = await aDesign(m.projectId, text('Two'))
    const before = Object.fromEntries(NAMES.map((name) => [name, treeReads(name)]))
    await runChecks()
    for (const id of [one, two]) {
      const out = await links(id)
      expect(out.items).toHaveLength(14)
      expect(new Set(out.items.map((l) => l.status))).toEqual(new Set(['ok']))
    }
    for (const name of ['web', ...others] as const) expect([name, treeReads(name) - before[name]!]).toEqual([name, 1])
    expect(treeReads('late') - before.late!).toBe(0)
    expect(log.entries().filter((e) => e.event === 'specs.links.checked' && e.document_id === one)).toEqual([expect.objectContaining({ ok: 14, repositories: 5, failed: 0 })])
    // a new commit of one repository: only its tree is read again
    await pushFiles('api', { 'src/new.ts': 'x\n' })
    expect(await runLinkRecheck(w.t.db, A, { projectId: m.projectId, repositoryId: m.at.api!, commit: 'f'.repeat(40) }, new Date(), log.logger, crypto.randomUUID())).toBe(2)
    await runChecks()
    for (const name of ['web', ...others] as const) expect([name, treeReads(name) - before[name]!]).toEqual([name, name === 'api' ? 2 : 1])
  })

  test("a repository GitHub cannot read is recorded beside the others' results; the job tries again and then all are read", async () => {
    const m = await aProject(['web', 'api', 'mobile'])
    const text = '# Three\n\n[own](../../src/web.ts) #[[file:octo-org/api//src/api.ts]] #[[file:octo-org/mobile//src/mobile.ts]]\n'
    const id = await aDesign(m.projectId, text)
    gh.fault({ path: /\/repos\/octo-org\/api\/(branches|git\/trees)\//, status: 500, body: { message: 'Server Error' } })
    const [err] = await run(LINK_CHECK_JOB)
    expect(err).toBeInstanceOf(Error)
    const failed = await links(id)
    expect(statusesOf(failed)).toEqual({ '../../src/web.ts': 'ok', '#[[file:octo-org/api//src/api.ts]]': 'unchecked', '#[[file:octo-org/mobile//src/mobile.ts]]': 'ok' })
    expect(failed.check).toMatchObject({ error: null, repositoryId: m.at.web })
    expect(failed.check.commitSha).not.toBeNull()
    expect(failed.check.nextCheckAt).not.toBeNull()
    expect(failed.check.others!.map((o) => [o.fullName, o.error, o.checkedAt === null, o.commitSha === null])).toEqual([
      ['octo-org/api', 'github_unavailable', true, true],
      ['octo-org/mobile', null, false, false],
    ])
    const [row] = (await w.t.admin`select github_status as status from spec_document_link_repository_checks where document_id = ${id} and repository_id = ${m.at.api!}`) as Array<{ status: number }>
    expect(row!.status).toBe(500)

    gh.clearFaults()
    await runChecks()
    const good = await links(id)
    expect(new Set(Object.values(statusesOf(good)))).toEqual(new Set(['ok']))
    expect(good.check.others!.map((o) => o.error)).toEqual([null, null])
    expect(good.check.nextCheckAt).toBeNull()

    // the document's own repository fails: its links keep their status, the others are read, and the last good check stays
    gh.fault({ path: /\/repos\/octo-org\/web\/(branches|git\/trees)\//, status: 500, body: { message: 'Server Error' } })
    sharedTrees.clear()
    expect((await w.call(P.viewer, 'POST', `${org()}/documents/${id}/links/check`)).status).toBe(202)
    expect((await run(LINK_CHECK_JOB))[0]).toBeInstanceOf(Error)
    const own = await links(id)
    expect(new Set(Object.values(statusesOf(own)))).toEqual(new Set(['ok']))
    expect(own.check).toMatchObject({ error: 'github_unavailable', commitSha: good.check.commitSha, checkedAt: good.check.checkedAt })
    expect(own.check.others!.map((o) => o.error)).toEqual([null, null])
    gh.clearFaults()
    await runChecks()
  })

  test('a suspended installation or a repository gone from GitHub stops nothing else', async () => {
    const m = await aProject(['web', 'late'])
    const id = await aDesign(m.projectId, '# Two\n\n[own](../../src/web.ts) #[[file:octo-org/late//src/late.ts]]\n')
    await w.t.admin`update repositories set removed_at = now() where id = ${git.late}`
    try {
      const calls = requestsTo(/octo-org\/late\//)
      await runChecks()
      expect(requestsTo(/octo-org\/late\//)).toBe(calls)
      const out = await links(id)
      expect(statusesOf(out)).toEqual({ '../../src/web.ts': 'ok', '#[[file:octo-org/late//src/late.ts]]': 'unchecked' })
      expect(out.check.others!.map((o) => o.error)).toEqual(['repository_removed'])
    } finally {
      await w.t.admin`update repositories set removed_at = null where id = ${git.late}`
    }
  })
})

describe('a repository that is not connected to the project', () => {
  const href = '#[[file:octo-org/late//src/late.ts]]'

  test('unchecked with no request; connected, it is checked; disconnected, the link stays with its name; connected again, checked again', async () => {
    const m = await aProject(['web'])
    const id = await aDesign(m.projectId, `# Late\n\n[own](../../src/web.ts) ${href} #[[file:nobody/nowhere//a.ts]]\n`)
    const calls = requestsTo(/octo-org\/late\/|nobody/)
    await runChecks()
    const before = await links(id)
    expect(statusesOf(before)).toEqual({ '../../src/web.ts': 'ok', [href]: 'unchecked', '#[[file:nobody/nowhere//a.ts]]': 'unchecked' })
    expect(before.items[1]).toMatchObject({ kind: 'code', repository: { name: 'octo-org/late', id: null }, targetPath: 'src/late.ts', checkedCommitSha: null })
    expect(Object.keys(before.check)).not.toContain('others')
    expect(requestsTo(/octo-org\/late\/|nobody/)).toBe(calls)

    // connected through the route: the document is checked again with no edit
    const connection = await connect(m.projectId, 'late')
    expect((await links(id)).check.nextCheckAt).not.toBeNull()
    await runChecks()
    const connected = await links(id)
    expect(connected.items[1]).toMatchObject({ status: 'ok', repository: { name: 'octo-org/late', id: connection } })
    expect(connected.items[0]).toMatchObject({ status: 'ok', checkedCommitSha: before.items[0]!.checkedCommitSha })
    expect(connected.items[2]).toMatchObject({ status: 'unchecked', repository: { name: 'nobody/nowhere', id: null } })

    // disconnected: readable, not checked, and its result forgotten; the document's own link is untouched
    expect((await w.call(P.owner, 'DELETE', `${org()}/spec-projects/${m.projectId}/repositories/${connection}`)).status).toBe(204)
    const left = await links(id)
    expect(left.items[1]).toMatchObject({ href, status: 'unchecked', targetPath: 'src/late.ts', repository: { name: 'octo-org/late', id: null }, checkedCommitSha: null, checkedAt: null })
    expect(left.items[0]!.status).toBe('ok')
    expect(Object.keys(left.check)).not.toContain('others')

    const again = await connect(m.projectId, 'late')
    await runChecks()
    expect((await links(id)).items[1]).toMatchObject({ status: 'ok', repository: { name: 'octo-org/late', id: again } })
  })

  test('disconnecting a repository of another project, or an unknown one, is 404 and changes no link', async () => {
    const m = await aProject(['web', 'late'])
    const other = await aProject(['web'])
    const id = await aDesign(m.projectId, `# Late\n\n${href}\n`)
    await runChecks()
    expect((await w.call(P.owner, 'DELETE', `${org()}/spec-projects/${other.projectId}/repositories/${m.at.late}`)).status).toBe(404)
    expect((await links(id)).items[0]).toMatchObject({ status: 'ok', repository: { id: m.at.late! } })
    // a Viewer may not disconnect, another organisation finds nothing
    expect((await w.call(P.viewer, 'DELETE', `${org()}/spec-projects/${m.projectId}/repositories/${m.at.late}`)).status).toBe(403)
    expect((await w.call(P.outsider, 'GET', `${org()}/documents/${id}/links`)).status).toBe(404)
  })

  test('disconnecting takes the project before its links, as an agent that writes pages there does: neither waits for the other', async () => {
    const m = await aProject(['web', 'late'])
    const id = await aDesign(m.projectId, `# Late\n\n${href}\n`)
    await runChecks()
    let gone: Promise<{ status: number }> | undefined
    await w.t.admin.begin(async (agent) => {
      await agent`select 1 from spec_projects where id = ${m.projectId} for no key update`
      gone = w.call(P.owner, 'DELETE', `${org()}/spec-projects/${m.projectId}/repositories/${m.at.late}`)
      expect(await answeredOrWaiting(w, gone)).toBe('waiting')
      await agent`set local lock_timeout = '2s'`
      await agent`update spec_document_links set checked_at = now() where project_id = ${m.projectId}`
    })
    expect((await gone!).status).toBe(204)
    expect((await links(id)).items[0]).toMatchObject({ status: 'unchecked', repository: { name: 'octo-org/late', id: null } })
  })

  test('a repository renamed on GitHub keeps the links that name it the old way, also after an edit; its new name works too', async () => {
    const m = await aProject(['web', 'late'])
    const id = await aDesign(m.projectId, `# Late\n\n${href}\n`)
    await runChecks()
    await w.t.admin`update repositories set full_name = 'octo-org/later' where id = ${git.late}`
    try {
      await write(id, `# Late\n\nEdited. ${href} #[[file:octo-org/later//README.md]] #[[file:octo-org/late//README.md]]\n`)
      const out = await links(id)
      expect(out.items.map((l) => [l.href, l.repository!.id, l.status])).toEqual([
        [href, m.at.late!, 'ok'],
        ['#[[file:octo-org/later//README.md]]', m.at.late!, 'unchecked'],
        ['#[[file:octo-org/late//README.md]]', m.at.late!, 'unchecked'],
      ])
    } finally {
      await w.t.admin`update repositories set full_name = ${full('late')} where id = ${git.late}`
    }
    await runChecks()
  })
})

describe('no link is found by its path alone', () => {
  test('the documents that link a file, the push re-checks, coverage and the uncovered list, with the same path in two repositories', async () => {
    const m = await aProject(['web', 'api', 'mobile'])
    const web = await aDesign(m.projectId, '# Web\n\n[orders](../../src/orders.ts)\n')
    const mobile = await aDesign(m.projectId, '# Mobile\n\n#[[file:octo-org/mobile//src/orders.ts]]\n')
    const own = await aDesign(m.projectId, '# Mobile, its own repository\n\n[orders](../../src/orders.ts) #[[folder:octo-org/web//src]]\n', { repositoryId: m.at.mobile })
    const gone = await aDesign(m.projectId, '# Not connected\n\n#[[file:octo-org/late//src/orders.ts]]\n')
    await runChecks()
    const covering = (repositoryId: string | null) => inTx(async (tx) => (await linksCovering(tx, { projectId: m.projectId, repositoryId, paths: ['src/orders.ts'] })).map((l) => [l.documentId, l.repository ?? null, l.target]))
    const byDocument = (rows: unknown[][]) => rows.map((r) => r.join(' ')).sort()
    expect(byDocument(await covering(m.at.web!))).toEqual(byDocument([[web, null, 'src/orders.ts'], [own, 'octo-org/web', 'src']]))
    expect(byDocument(await covering(m.at.mobile!))).toEqual(byDocument([[mobile, 'octo-org/mobile', 'src/orders.ts'], [own, null, 'src/orders.ts']]))
    expect(await covering(m.at.api!)).toEqual([])
    expect(await covering(null)).toHaveLength(5)
    expect(await inTx((tx) => anyDocumentLinks(tx, { projectId: m.projectId, repositoryId: m.at.api!, paths: ['src/orders.ts'] }))).toBe(false)
    expect((await inTx((tx) => allCodeLinks(tx, { projectId: m.projectId, repositoryId: m.at.mobile!, limit: 100 }))).map((l) => l.documentId).sort()).toEqual([mobile, own].sort())
    // a document with links into two repositories counts in the run of each
    const counts = await inTx((tx) => documentsWithCodeLinksByRepository(tx, { projectId: m.projectId, kinds: ['system_design'] }))
    expect(counts).toEqual([
      { repositoryId: git.web, documents: 2 },
      { repositoryId: git.mobile, documents: 2 },
    ])

    // a push to each repository checks the documents that link into it
    const into = async (name: Name) => (await inTx((tx) => documentsLinkingInto(tx, m.projectId, m.at[name]!))).sort()
    expect(await into('web')).toEqual([web, own].sort())
    expect(await into('mobile')).toEqual([mobile, own].sort())
    expect(await into('api')).toEqual([])

    // coverage: each repository's files by the links into it; a link into one not connected covers nothing
    const read = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/code-coverage`)
    const coverage = CodeCoverage.parse(read.body)
    // README.md, src/<name>.ts and, in web and mobile, src/orders.ts
    expect(coverage.repositories.map((r) => [r.fullName, r.files, r.covered, r.links, r.documents, r.uncovered])).toEqual([
      ['octo-org/web', 3, 2, 2, 2, []],
      ['octo-org/api', 3, 0, 0, 0, ['src']],
      ['octo-org/mobile', 3, 1, 2, 2, []],
    ])
    expect(coverage.totals).toEqual({ files: 9, covered: 3, documents: 3 })
    // the drift check's list of changed files no document covers reads the same links
    const targets = async (name: Name) => [...(await inTx((tx) => coverageLinksOf(tx, m.projectId, git[name])))!.targets].sort()
    expect(await targets('web')).toEqual(['src', 'src/orders.ts'])
    expect(await targets('mobile')).toEqual(['src/orders.ts'])
    expect(isCovered('src/orders.ts', new Set(await targets('api')))).toBe(false)
    expect((await links(gone)).items[0]!.status).toBe('unchecked')
  })

  test("a document's file: a link that names a repository points at the document only when its file is in that repository", async () => {
    const m = await aProject(['web', 'mobile'])
    const path = `docs/orders-${++n}.md`
    const from = await aDesign(m.projectId, `# From\n\n[short](../../${path}) #[[file:octo-org/web//${path}]] #[[file:octo-org/mobile//${path}]]\n`)
    const kinds = async () => (await links(from)).items.map((l) => [l.kind, l.targetDocumentId])
    expect(await kinds()).toEqual([['code', null], ['code', null], ['code', null]])

    // the document arrives in mobile: the link that names mobile, and the short one as before; not the one that names web
    const inMobile = await aDesign(m.projectId, null, { repositoryId: m.at.mobile, exportPath: path })
    expect(await kinds()).toEqual([['document', inMobile], ['code', null], ['document', inMobile]])
    const backlinks = async (id: string) => BacklinkList.parse((await w.call(P.viewer, 'GET', `${org()}/documents/${id}/backlinks`)).body).items.flatMap((b) => b.links.map((l) => l.href)).sort()
    expect(await backlinks(inMobile)).toEqual([`#[[file:octo-org/mobile//${path}]]`, `../../${path}`].sort())

    // another document with the same path in web, the linking document's own repository: the short link is meant for it
    const inWeb = await aDesign(m.projectId, null, { repositoryId: m.at.web, exportPath: path })
    expect(await kinds()).toEqual([['document', inWeb], ['document', inWeb], ['document', inMobile]])
    // and read again from the text it says the same
    await write(from, `# From\n\nEdited. [short](../../${path}) #[[file:octo-org/web//${path}]] #[[file:octo-org/mobile//${path}]] \n\n[more](../../src/web.ts)\n`)
    expect((await kinds()).slice(0, 3)).toEqual([['document', inWeb], ['document', inWeb], ['document', inMobile]])
    expect(await backlinks(inWeb)).toEqual([`#[[file:octo-org/web//${path}]]`, `../../${path}`].sort())
    expect(await backlinks(inMobile)).toEqual([`#[[file:octo-org/mobile//${path}]]`])

    // the one in web is deleted: its links are code links again, the other's stays
    expect((await w.call(P.owner, 'DELETE', `${org()}/documents/${inWeb}`)).status).toBeLessThan(300)
    expect((await kinds()).slice(0, 3)).toEqual([['code', null], ['code', null], ['document', inMobile]])

    // disconnecting mobile: the link that names it is a link to nothing the project knows
    expect((await w.call(P.owner, 'DELETE', `${org()}/spec-projects/${m.projectId}/repositories/${m.at.mobile}`)).status).toBe(204)
    expect((await links(from)).items[2]).toMatchObject({ kind: 'code', targetDocumentId: null, status: 'unchecked', repository: { id: null } })
    await runChecks()
  })
})

describe('links stored before the migration', () => {
  test('keep their status without a new check: the columns are null, a revision with the same links writes and queues nothing', async () => {
    const m = await aProject(['web', 'api'])
    const id = await aDesign(m.projectId, '# Old\n\n[a](../../src/web.ts) #[[file:src/nope.ts]]\n')
    await runChecks()
    const rows = () => w.t.admin`select id, href, status, checked_commit_sha, checked_at, link_repository, link_repository_id from spec_document_links where document_id = ${id} order by position`
    const before = await rows()
    expect(before.map((r: Record<string, unknown>) => [r.status, r.link_repository, r.link_repository_id])).toEqual([['ok', null, null], ['missing', null, null]])
    const calls = gh.requests.length
    await write(id, '# Old\n\nAnother word. [a](../../src/web.ts) #[[file:src/nope.ts]]\n')
    expect(await rows()).toEqual(before)
    const [queued] = (await w.t.admin`select count(*)::int as n from jobs where kind = ${LINK_CHECK_JOB} and payload->>'documentId' = ${id} and status = 'queued'`) as Array<{ n: number }>
    expect(queued!.n).toBe(0)
    expect(gh.requests.length).toBe(calls)
  })

  test('a reference that already had two slashes was stored as one long path: the next revision reads its repository', async () => {
    const m = await aProject(['web', 'api'])
    const text = '# Old\n\n#[[file:octo-org/api//src/api.ts]]\n'
    const id = await aDesign(m.projectId, text)
    // as the release before stored it
    await w.t.admin`update spec_document_links set link_repository = null, link_repository_id = null, target_path = 'octo-org/api/src/api.ts', status = 'missing' where document_id = ${id}`
    await write(id, `${text}\nAnother word.\n`)
    expect((await links(id)).items[0]).toMatchObject({ targetPath: 'src/api.ts', repository: { name: 'octo-org/api', id: m.at.api! }, status: 'unchecked' })
    await runChecks()
    expect((await links(id)).items[0]!.status).toBe('ok')
  })

  test('a line anchor of a reference without a repository was stored in the path: the next revision reads its lines', async () => {
    const m = await aProject(['web', 'api'])
    const text = '# Old\n\n#[[file:src/web.ts#L1]]\n'
    const id = await aDesign(m.projectId, text)
    expect((await links(id)).items[0]).toMatchObject({ targetPath: 'src/web.ts', lineFrom: 1 })
    // as the release before stored it
    await w.t.admin`update spec_document_links set target_path = 'src/web.ts#L1', line_from = null, status = 'missing' where document_id = ${id}`
    await write(id, `${text}\nAnother word.\n`)
    expect((await links(id)).items[0]).toMatchObject({ targetPath: 'src/web.ts', lineFrom: 1, status: 'unchecked' })
    await runChecks()
    expect((await links(id)).items[0]!.status).toBe('ok')
  })
})

describe('a push to the second repository', () => {
  const text = (name: string) => Array.from({ length: 30 }, (_, i) => `export const ${name}${i} = ${i}\n`).join('')
  const suggestionsOf = async (id: string) => SuggestionList.parse((await w.call(P.viewer, 'GET', `${org()}/documents/${id}/suggestions`)).body).items
  const threadsOf = async (id: string) => SpecCommentThreadList.parse((await w.call(P.viewer, 'GET', `${org()}/documents/${id}/comment-threads`)).body).items

  test('moves a linked file: a suggestion with the new path and the same repository; the same path of the first repository stays', async () => {
    const m = await aProject(['web', 'api'])
    const id36 = Date.now().toString(36)
    const file = `src/pay-${id36}.ts`
    const old = `src/old-${id36}.ts`
    await pushFiles('web', { [file]: text('web'), [old]: text('oldweb') })
    const c0 = await pushFiles('api', { [file]: text('api'), [old]: text('oldapi') })
    const id = await aDesign(m.projectId, [
      '# Pay', '', `The page: [pay](../../${file}).`, '', `The API: #[[file:octo-org/api//${file}#L2-L4]].`, '', `Old here: #[[file:${old}]].`, '', `Old there: #[[file:octo-org/api//${old}]].`, '',
    ].join('\n'))
    await runChecks()
    expect(new Set(Object.values(statusesOf(await links(id))))).toEqual(new Set(['ok']))

    const c1 = await pushFiles('api', { [file]: null, [`src/sales/${file.slice(4)}`]: text('api'), [old]: null })
    expect(await runLinkRecheck(w.t.db, A, { projectId: m.projectId, repositoryId: m.at.api!, commit: c1 }, new Date(), log.logger, crypto.randomUUID())).toBe(1)
    await runChecks()
    expect(statusesOf(await links(id))).toEqual({ [`../../${file}`]: 'ok', [`#[[file:octo-org/api//${file}#L2-L4]]`]: 'missing', [`#[[file:${old}]]`]: 'ok', [`#[[file:octo-org/api//${old}]]`]: 'missing' })
    const suggestions = await suggestionsOf(id)
    expect(suggestions.map((s) => [s.beforeText, s.afterText])).toEqual([[`octo-org/api//${file}`, `octo-org/api//src/sales/${file.slice(4)}`]])
    expect(suggestions[0]).toMatchObject({ source: 'agent', sourceRef: { headSha: c1 }, status: 'pending' })
    expect(suggestions[0]!.note).toBe(`Git moved a linked path of \`octo-org/api\` on \`main\` between \`${c0.slice(0, 7)}\` and \`${c1.slice(0, 7)}\`: \`${file}\` → \`src/sales/${file.slice(4)}\``)
    // the deleted one: a comment on the link into that repository
    const threads = await threadsOf(id)
    expect(threads).toHaveLength(1)
    expect(threads[0]!.anchor).toMatchObject({ type: 'range', quote: { exact: `#[[file:octo-org/api//${old}]]` } })
    expect(threads[0]!.comments[0]!.body).toStartWith(`This link points to the file \`${old}\` of \`octo-org/api\`, which was deleted from \`main\``)

    // accepted, the link is found in the same repository
    w.clock.now += 61_000
    expect((await w.call(P.editor, 'POST', `${org()}/suggestions/${suggestions[0]!.id}/accept`, {})).status).toBe(200)
    const next = `#[[file:octo-org/api//src/sales/${file.slice(4)}#L2-L4]]`
    const end = Date.now() + 8000
    while (!Object.keys(statusesOf(await links(id))).includes(next)) {
      if (Date.now() > end) throw new Error('timed out waiting for the accepted link')
      await new Promise((r) => setTimeout(r, 50))
    }
    await runChecks()
    expect(statusesOf(await links(id))[next]).toBe('ok')

    // checked again at the same commits: nothing twice
    await w.t.admin`update spec_document_links set status = 'ok', checked_commit_sha = ${c0} where document_id = ${id} and link_repository is not null and status = 'missing'`
    expect((await w.call(P.viewer, 'POST', `${org()}/documents/${id}/links/check`)).status).toBe(202)
    await runChecks()
    expect(await threadsOf(id)).toHaveLength(1)
  })
})

describe('links that are missing here, looked up in the other repositories', () => {
  const suggestionsOf = async (id: string) => SuggestionList.parse((await w.call(P.viewer, 'GET', `${org()}/documents/${id}/suggestions`)).body).items
  const missingHere = async (m: Made, who: Person = P.viewer) => {
    const out = await w.call(who, 'GET', `${org()}/spec-projects/${m.projectId}/design-documents`)
    expect(out.status).toBe(200)
    return DesignDocumentList.parse(out.body).missingHere
  }
  const elsewhere = async (m: Made, who: Person = P.editor) => {
    w.clock.now += 61_000
    const out = await w.call(who, 'POST', `${org()}/spec-projects/${m.projectId}/links/elsewhere`)
    expect(out.status).toBe(200)
    return LinksElsewhere.parse(out.body)
  }
  const NOTHING: LinksElsewhere = { suggestions: 0, documents: 0, found: 0, several: 0, nowhere: 0, waiting: 0, more: false, notRead: [] }

  test('counted with the second repository; found in one: a suggestion that names it; in several or none: only counted', async () => {
    const m = await aProject(['web'])
    const text = [
      '# Written before the second repository',
      '',
      'The API [handler](../../src/api.ts#L2-L4) and #[[file:src/api.ts]].',
      '',
      'Here: [page](../../src/web.ts). Nowhere: #[[file:src/gone.ts]]. Past the end: [x](../../src/web.ts#L900).',
      '',
      'In two: #[[file:src/two.ts]]. Named: #[[file:octo-org/api//src/nope.ts]].',
      '',
      '```',
      '#[[file:src/api.ts]]',
      '```',
      '',
    ].join('\n')
    const id = await aDesign(m.projectId, text)
    await runChecks()
    // one repository: nothing else to look in
    expect(await missingHere(m)).toBeUndefined()
    expect(await elsewhere(m)).toEqual(NOTHING)

    for (const name of ['api', 'mobile'] as const) {
      await pushFiles(name, { 'src/two.ts': `// two of ${name}\n` })
      m.at[name] = await connect(m.projectId, name)
    }
    // connecting them changed no link; the two links to src/api.ts, the ones to gone.ts and two.ts, and the one past the end
    expect(await missingHere(m)).toEqual({ links: 5, documents: 1 })
    expect(await missingHere(m, P.owner)).toEqual({ links: 5, documents: 1 })
    const before = statusesOf(await links(id))

    // the paths of one document: api.ts found, two.ts in two, gone.ts in none; the file of the line anchor is here
    expect(await elsewhere(m)).toEqual({ ...NOTHING, suggestions: 1, documents: 1, found: 1, several: 1, nowhere: 1 })
    expect(statusesOf(await links(id))).toEqual(before)
    const [suggestion, ...rest] = await suggestionsOf(id)
    expect(rest).toEqual([])
    expect(suggestion).toMatchObject({ source: 'agent', status: 'pending', afterText: 'The API handler (#[[file:octo-org/api//src/api.ts#L2-L4]]) and #[[file:octo-org/api//src/api.ts]].' })
    expect(suggestion!.note).toBe("Not on the default branch of this document's repository, but in another one of the project: `src/api.ts` is in `octo-org/api`.")

    // while it waits for a review nothing is counted or written again
    expect(await missingHere(m)).toBeUndefined()
    expect(await elsewhere(m)).toEqual({ ...NOTHING, waiting: 1 })
    expect(await suggestionsOf(id)).toHaveLength(1)

    // accepted: checked in the API's repository
    w.clock.now += 61_000
    expect((await w.call(P.editor, 'POST', `${org()}/suggestions/${suggestion!.id}/accept`, {})).status).toBe(200)
    const next = '#[[file:octo-org/api//src/api.ts#L2-L4]]'
    const end = Date.now() + 8000
    while (!Object.keys(statusesOf(await links(id))).includes(next)) {
      if (Date.now() > end) throw new Error('timed out waiting for the accepted link')
      await new Promise((r) => setTimeout(r, 50))
    }
    await runChecks()
    expect(statusesOf(await links(id))).toMatchObject({ [next]: 'ok', '#[[file:octo-org/api//src/api.ts]]': 'ok', '../../src/web.ts': 'ok', '#[[file:src/gone.ts]]': 'missing' })
    // what is left is counted again
    expect(await missingHere(m)).toEqual({ links: 3, documents: 1 })
    expect(await elsewhere(m)).toEqual({ ...NOTHING, several: 1, nowhere: 1 })
  })

  test('pressed by two people at the same moment: suggested once; again once somebody rejected it', async () => {
    const m = await aProject(['web', 'api'])
    const id = await aDesign(m.projectId, '# Pressed twice\n\nFirst: #[[file:src/api.ts]].\n\nBetween.\n\nFirst: #[[file:src/api.ts]].\n')
    await runChecks()
    w.clock.now += 61_000
    const press = (who: Person) => w.call(who, 'POST', `${org()}/spec-projects/${m.projectId}/links/elsewhere`)
    const both = await Promise.all([press(P.editor), press(P.owner)])
    expect(both.map((r) => r.status)).toEqual([200, 200])
    // the same words twice are two places
    expect(both.reduce((n, r) => n + LinksElsewhere.parse(r.body).suggestions, 0)).toBe(2)
    const made = await suggestionsOf(id)
    expect(made.map((s) => s.status)).toEqual(['pending', 'pending'])
    const [doc] = (await w.t.admin`select markdown from spec_documents where id = ${id}`) as Array<{ markdown: string }>
    expect(doc!.markdown.match(/src\/api\.ts/g)).toHaveLength(2)
    for (const s of made) expect((await w.call(P.editor, 'POST', `${org()}/suggestions/${s.id}/reject`, {})).status).toBe(200)
    expect((await elsewhere(m)).suggestions).toBe(2)
    expect((await suggestionsOf(id)).filter((s) => s.status === 'pending')).toHaveLength(2)
  })

  test('a skill of the project is no document of its design: the paths in its text are examples, counted and looked up by nobody', async () => {
    const m = await aProject(['web', 'api'])
    const id = await aDesign(m.projectId, 'For example `src/api.ts`, so #[[file:src/api.ts]] and #[[file:src/gone.ts]].\n', { kind: 'skill', scope: undefined })
    await runChecks()
    expect(Object.values(statusesOf(await links(id)))).toEqual(['missing', 'missing'])
    expect(await missingHere(m)).toBeUndefined()
    expect(await elsewhere(m)).toEqual(NOTHING)
    expect(await suggestionsOf(id)).toEqual([])
  })

  test('a repository GitHub cannot read is named and the others are looked in; asked again it is read', async () => {
    const m = await aProject(['web', 'mobile', 'infra'])
    const one = await aDesign(m.projectId, '# One\n\nSee #[[file:src/mobile.ts]].\n')
    const two = await aDesign(m.projectId, '# Two\n\nSee #[[file:src/infra.ts]].\n')
    await runChecks()
    gh.fault({ path: /\/repos\/octo-org\/infra\/(branches|git\/trees)\//, status: 500, body: { message: 'Server Error' } })
    expect(await elsewhere(m)).toEqual({ ...NOTHING, suggestions: 1, documents: 1, found: 1, nowhere: 1, notRead: [{ fullName: 'octo-org/infra', error: 'github_unavailable' }] })
    expect(await suggestionsOf(two)).toEqual([])
    gh.clearFaults()
    expect(await elsewhere(m)).toEqual({ ...NOTHING, suggestions: 1, documents: 1, found: 1, waiting: 1 })
    expect((await suggestionsOf(two)).map((s) => [s.beforeText, s.afterText])).toEqual([['src/infra.ts', 'octo-org/infra//src/infra.ts']])
    expect((await suggestionsOf(one)).map((s) => [s.beforeText, s.afterText])).toEqual([['src/mobile.ts', 'octo-org/mobile//src/mobile.ts']])
    // rejected: the person said no, and may ask again
    w.clock.now += 61_000
    expect((await w.call(P.editor, 'POST', `${org()}/suggestions/${(await suggestionsOf(one))[0]!.id}/reject`, {})).status).toBe(200)
    expect(await missingHere(m)).toEqual({ links: 1, documents: 1 })
  })

  test('a document that follows the second repository is looked up in the first, never in its own', async () => {
    const m = await aProject(['web', 'api'])
    const id = await aDesign(m.projectId, '# API\n\nSee #[[file:src/api.ts]] and #[[file:src/web.ts]].\n', { repositoryId: m.at.api! })
    await runChecks()
    expect(statusesOf(await links(id))).toEqual({ '#[[file:src/api.ts]]': 'ok', '#[[file:src/web.ts]]': 'missing' })
    expect(await elsewhere(m)).toEqual({ ...NOTHING, suggestions: 1, documents: 1, found: 1 })
    expect((await suggestionsOf(id)).map((s) => [s.beforeText, s.afterText])).toEqual([['src/web.ts', 'octo-org/web//src/web.ts']])
  })

  test('a fork counts for a file of its own, not for one that the product has too', async () => {
    const m = await aProject(['web', 'api', 'mobile'])
    await pushFiles('mobile', { 'src/api.ts': '// the same in the fork\n', 'src/own.ts': '// only in the fork\n' })
    await w.t.admin`insert into project_forks (org_id, project_id, repository_id, base_id, name, position) values (${A}, ${m.projectId}, ${m.at.mobile!}, ${m.at.api!}, 'Mobile shop', 1)`
    const id = await aDesign(m.projectId, '# Forks\n\nIn both: #[[file:src/api.ts]].\n\nIn the fork: #[[file:src/own.ts]].\n')
    await runChecks()
    expect(await elsewhere(m)).toEqual({ ...NOTHING, suggestions: 1, documents: 1, found: 2 })
    const [suggestion] = await suggestionsOf(id)
    expect(suggestion!.note).toContain('`src/api.ts` is in `octo-org/api`')
    expect(suggestion!.note).toContain('`src/own.ts` is in `octo-org/mobile`')
  })

  test('more documents than one request writes to: the rest with the next one; one with nothing to find does not stand in the way', async () => {
    const m = await aProject(['web', 'api'])
    for (let i = 0; i < ELSEWHERE_LIMITS.documents; i++) await aDesign(m.projectId, `# None ${i}\n\n#[[file:src/none-${i}.ts]]\n`)
    await runChecks()
    w.clock.now += 7_201_000
    for (let i = 0; i < ELSEWHERE_LIMITS.documents + 1; i++) await aDesign(m.projectId, `# Doc ${i}\n\nSee #[[file:src/api.ts]].\n`)
    await runChecks()
    const all = ELSEWHERE_LIMITS.documents
    expect(await elsewhere(m)).toEqual({ ...NOTHING, suggestions: all, documents: all, found: all + 1, nowhere: all, more: true })
    expect(await elsewhere(m)).toEqual({ ...NOTHING, suggestions: 1, documents: 1, found: 1, nowhere: all, waiting: all })
  })

  test('who may ask: an editor; not a viewer, nor a person of another organisation; the switch off: no note, 403', async () => {
    const m = await aProject(['web', 'api'])
    await aDesign(m.projectId, '# One\n\nSee #[[file:src/api.ts]].\n')
    await runChecks()
    const path = `${org()}/spec-projects/${m.projectId}/links/elsewhere`
    expect((await w.call(P.viewer, 'POST', path)).status).toBe(403)
    expect((await w.call(P.outsider, 'POST', path)).status).toBe(404)
    expect(await missingHere(m)).toEqual({ links: 1, documents: 1 })
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.repo_sync', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const off = w.app({ deps: { flags } })
    const refused = await off.call(P.editor, 'POST', path)
    expect([refused.status, refused.body.error.code]).toEqual([403, 'feature_disabled'])
    const list = await off.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/design-documents`)
    expect([list.status, 'missingHere' in list.body]).toEqual([200, false])
    flags.stop?.()
    expect(await elsewhere(m)).toMatchObject({ suggestions: 1 })
  })
})

describe('RPO-11: links into submodules', () => {
  const HREF = '../../libs/api/src/api.ts'
  const coverageOf = async (m: Made) => CodeCoverage.parse((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/code-coverage`)).body)
  const stored = async (id: string) =>
    (await w.t.admin`select href, submodule_repository_id as "repositoryId", submodule_path as path, status from spec_document_links where document_id = ${id} order by position`) as Array<{ href: string; repositoryId: string | null; path: string | null; status: string }>
  let pinned = ''

  beforeAll(async () => {
    pinned = await pushFiles('api', { 'src/api.ts': 'export const api = 1\n'.repeat(30) })
    // the API's default branch goes on: what the shop has is the pinned commit
    await pushFiles('api', { 'src/later.ts': 'later\n' })
    await pushFiles('docs', {
      '.gitmodules': '[submodule "api"]\n\tpath = libs/api\n\turl = ../api.git\n[submodule "x"]\n\tpath = libs/x\n\turl = /srv/git/x\n',
      'libs/api': { submodule: pinned },
      'libs/x': { submodule: 'a'.repeat(40) },
    })
  })

  test('not connected: unchecked, named by the coverage, nothing asked of it; connected: ok and counted there; disconnected: as before', async () => {
    const m = await aProject(['docs'])
    const text = `# Shop\n\n[file](${HREF}) [line](${HREF}#L3) [past](${HREF}#L300) [folder](../../libs/api/src) [later](../../libs/api/src/later.ts) [whole](../../libs/api) [x](../../libs/x/a.ts) [own](../../src/docs.ts)\n`
    const id = await aDesign(m.projectId, text)
    const asked = requestsTo(/\/repos\/octo-org\/api\//)
    await runChecks()
    const before = { [HREF]: 'unchecked', [`${HREF}#L3`]: 'unchecked', [`${HREF}#L300`]: 'unchecked', '../../libs/api/src': 'unchecked', '../../libs/api/src/later.ts': 'unchecked', '../../libs/api': 'ok', '../../libs/x/a.ts': 'unchecked', '../../src/docs.ts': 'ok' }
    expect(statusesOf(await links(id))).toEqual(before as never)
    // a check could not say whether the file is there: the link opens nowhere
    expect((await links(id)).items.slice(0, 5).map((l) => l.url)).toEqual([undefined, undefined, undefined, undefined, undefined])
    const alone = await coverageOf(m)
    const named = [
      { path: 'libs/api', repository: 'octo-org/api', host: null, state: 'not_connected' as const },
      { path: 'libs/x', repository: null, host: null, state: 'refused' as const },
    ]
    expect(alone.repositories.map((r) => [r.fullName, r.submodules])).toEqual([['octo-org/docs', named]])
    expect(requestsTo(/\/repos\/octo-org\/api\//)).toBe(asked)

    // connected: the links that could not be decided are checked again, in the submodule's repository at the pinned commit
    m.at.api = await connect(m.projectId, 'api')
    await runChecks()
    const now = { ...before, [HREF]: 'ok', [`${HREF}#L3`]: 'ok', [`${HREF}#L300`]: 'missing', '../../libs/api/src': 'ok', '../../libs/api/src/later.ts': 'missing' }
    expect(statusesOf(await links(id))).toEqual(now as never)
    // it opens in the submodule's repository, by the file's path there
    const api = `${gh.webUrl}/octo-org/api/blob/main`
    expect((await links(id)).items.slice(0, 5).map((l) => l.url)).toEqual([`${api}/src/api.ts`, `${api}/src/api.ts#L3`, undefined, `${api}/src`, undefined])
    expect((await stored(id)).map((l) => [l.href, l.repositoryId, l.path])).toEqual([
      [HREF, m.at.api, 'src/api.ts'],
      [`${HREF}#L3`, m.at.api, 'src/api.ts'],
      [`${HREF}#L300`, null, null],
      ['../../libs/api/src', m.at.api, 'src'],
      ['../../libs/api/src/later.ts', null, null],
      ['../../libs/api', m.at.api, ''],
      ['../../libs/x/a.ts', null, null],
      ['../../src/docs.ts', null, null],
    ])
    // a new revision with the same links keeps what the check found
    await write(id, `${text}\nAnd [one more](../../README.md).\n`)
    expect((await stored(id)).find((l) => l.href === HREF)).toEqual({ href: HREF, repositoryId: m.at.api, path: 'src/api.ts', status: 'ok' })
    await runChecks()

    const both = await coverageOf(m)
    const of = (name: Name) => both.repositories.find((r) => r.fullName === full(name))!
    // the link to the whole folder covers all of the API's files, on its own default branch
    expect([of('api').covered === of('api').files, of('api').links, of('api').documents]).toEqual([true, 4, 1])
    expect(of('docs').submodules).toEqual([{ ...named[0]!, state: 'read' }, named[1]!])
    expect(of('api').submodules).toBeUndefined()

    // whoever looks up a file of the API finds the document, by the API's path or as the shop has it
    const covering = (repositoryId: string | null, path: string) => inTx(async (tx) => (await linksCovering(tx, { projectId: m.projectId, repositoryId, paths: [path] })).map((l) => [l.target, l.repository ?? null]))
    expect(await covering(m.at.api!, 'src/api.ts')).toEqual([['src/api.ts', full('api')], ['src/api.ts', full('api')], ['src', full('api')], ['', full('api')]])
    expect(await covering(m.at.docs!, 'libs/api/src/api.ts')).toEqual([['libs/api/src/api.ts', null], ['libs/api/src/api.ts', null], ['libs/api/src/api.ts', null], ['libs/api/src', null], ['libs/api', null]])
    expect(await covering(m.at.docs!, 'src/api.ts')).toEqual([])
    expect((await inTx((tx) => allCodeLinks(tx, { projectId: m.projectId, repositoryId: m.at.api!, limit: 100 }))).map((l) => l.target)).toEqual(['src/api.ts', 'src/api.ts', 'src', ''])
    expect(await inTx((tx) => documentsWithCodeLinksByRepository(tx, { projectId: m.projectId, kinds: ['system_design'] }))).toEqual([{ repositoryId: git.docs, documents: 1 }, { repositoryId: git.api, documents: 1 }])
    const drift = (await inTx((tx) => coverageLinksOf(tx, m.projectId, git.api)))!
    expect(isCovered('src/anything.ts', drift.targets)).toBe(true)
    expect([...(await inTx((tx) => coverageLinksOf(tx, m.projectId, git.docs)))!.targets].sort()).toEqual(['README.md', 'libs/api/src/api.ts', 'libs/api/src/later.ts', 'libs/x/a.ts', 'src/docs.ts'])
    // a push to the shop checks them again (it may pin another commit); one to the API changes nothing here
    expect(await inTx((tx) => documentsLinkingInto(tx, m.projectId, m.at.docs!))).toEqual([id])
    expect(await inTx((tx) => documentsLinkingInto(tx, m.projectId, m.at.api!))).toEqual([])

    // the shop pins the newer commit
    const newer = await pushFiles('api', { 'src/api.ts': null })
    await pushFiles('docs', { 'libs/api': { submodule: newer } })
    expect(await runLinkRecheck(w.t.db, A, { projectId: m.projectId, repositoryId: m.at.docs!, commit: 'e'.repeat(40) }, new Date(), log.logger, crypto.randomUUID())).toBe(1)
    const compared = requestsTo(/\/compare\//)
    await runChecks()
    expect(statusesOf(await links(id))).toMatchObject({ [HREF]: 'missing', '../../libs/api/src/later.ts': 'ok', '../../libs/api/src': 'ok' })
    // the file went in another repository: the shop's history is not asked, and nobody is told that it was deleted here
    expect(requestsTo(/\/compare\//)).toBe(compared)
    expect(SpecCommentThreadList.parse((await w.call(P.viewer, 'GET', `${org()}/documents/${id}/comment-threads`)).body).items).toEqual([])
    await pushFiles('docs', { 'libs/api': { submodule: pinned } })

    // disconnected: the links are not checked, and nothing counts for a repository that is gone from the project
    w.clock.now += 61_000
    expect((await w.call(P.owner, 'DELETE', `${org()}/spec-projects/${m.projectId}/repositories/${m.at.api}`)).status).toBe(204)
    expect((await stored(id)).filter((l) => l.repositoryId !== null || l.path !== null)).toEqual([])
    expect((await stored(id)).find((l) => l.href === '../../libs/api/src')!.status).toBe('unchecked')
  })

  test('the switch off: the link is unchecked, no submodule is named or read; on again it is checked', async () => {
    const m = await aProject(['docs', 'api'])
    const id = await aDesign(m.projectId, `# Shop\n\n[file](${HREF}) [whole](../../libs/api)\n`)
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.submodules', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const off = w.app({ deps: { flags } })
    const kept = w.deps.flags
    try {
      ;(w.deps as { flags: FlagService }).flags = flags
      await runChecks()
      // the branch has the folder itself, with or without the switch
      expect(statusesOf(await links(id))).toEqual({ [HREF]: 'unchecked', '../../libs/api': 'ok' })
      const read = CodeCoverage.parse((await off.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/code-coverage`)).body)
      expect(read.repositories.map((r) => [r.fullName, r.submodules, r.covered])).toEqual([[full('docs'), undefined, 0], [full('api'), undefined, 0]])
    } finally {
      ;(w.deps as { flags: FlagService }).flags = kept
      flags.stop?.()
    }
    w.clock.now += 61_000
    expect((await w.call(P.viewer, 'POST', `${org()}/documents/${id}/links/check`)).status).toBe(202)
    await runChecks()
    expect(statusesOf(await links(id))).toEqual({ [HREF]: 'ok', '../../libs/api': 'ok' })
  })

  test("the submodule's repository does not answer: the job tries again, and the link keeps its last status", async () => {
    const m = await aProject(['docs', 'api'])
    const id = await aDesign(m.projectId, `# Shop\n\n[file](${HREF}) [own](../../src/docs.ts)\n`)
    await runChecks()
    expect(statusesOf(await links(id))).toEqual({ [HREF]: 'ok', '../../src/docs.ts': 'ok' })
    sharedTrees.clear()
    gh.fault({ path: /\/repos\/octo-org\/api\//, status: 502, body: { message: 'Bad gateway' } })
    w.clock.now += 61_000
    expect((await w.call(P.viewer, 'POST', `${org()}/documents/${id}/links/check`)).status).toBe(202)
    expect((await run(LINK_CHECK_JOB))[0]).toBeInstanceOf(Error)
    const failed = await links(id)
    expect(statusesOf(failed)).toEqual({ [HREF]: 'ok', '../../src/docs.ts': 'ok' })
    expect(failed.check.error).toBe('github_unavailable')
    // the coverage says what it knows: the shop's own files, and that the submodule could not be read now
    const read = await coverageOf(m)
    expect(read.repositories.map((r) => [r.fullName, r.error, r.submodules?.[0]?.state])).toEqual([[full('docs'), null, 'unavailable'], [full('api'), 'github_unavailable', undefined]])
    gh.clearFaults()
    await runChecks()
    expect((await links(id)).check.error).toBeNull()
  })
})
