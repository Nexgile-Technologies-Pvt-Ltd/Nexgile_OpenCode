/**
 * BRN-2.1 on PostgreSQL and OPS-01's fake GitHub: the code coverage route (`specs.designDocs.coverage`) and MCP's
 * `get_code_coverage`, through PLT-05's `spec_link_check` tokens.
 *
 * - `octo-org/alpha` holds `specs-demo` plus `src/billing`, `src/auth`, `src/catalog`, an image and a system design
 *   document's own file; `octo-org/beta` holds `hello-world` (5 code files). A service design links the folder `src/billing` and the
 *   file `src/auth/login.ts`, a product document `README.md`; a deleted document and a document of a deleted spec link
 *   `src/catalog` (not counted); a design bound to beta links `src/greet.ts` and a path that is not there. The numbers
 *   per repository, the folders, the uncovered folder by name and the totals are exact.
 * - Every project role reads the same answer; an organisation member without a role on the private project, a person
 *   of another organisation and a project of another organisation answer 404; signed out 401. The MCP tool answers the
 *   same numbers as the route for the owner and a Viewer, and `not_found` for those who cannot open the project.
 * - The kill switch off: `paused`, no GitHub call. GitHub failing for one repository: it says why
 *   (`github_unavailable`), the other is still counted. A removed repository: `repository_removed`, no GitHub call.
 *   CIX-1: the files that are not counted are counted by reason, each with its names on demand (the left-out route), for
 *   whoever may see the coverage and nobody else; the tool answers the same counts and says them.
 *   A project with no repository: no repositories, zeros. A second read within 30 seconds asks GitHub nothing. The 31st
 *   read of a minute is 429 with Retry-After. No path is ever in a log line.
 * - The epic BRN (#615): `propose_document`'s answer to a system design names the code links that are no file or folder
 *   of the default branch of the project's first repository (a monorepo's path, a path behind the repository's name, a
 *   file not there, a link out of the repository), at most eight of them; nothing for a design whose links are all
 *   there, for another type of document, with repository sync off, with no repository, or (BRN-4) when the agent may
 *   not read the repository for the person. A second proposal within 30 seconds reads the tree from the cache.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { CodeCoverage, CoverageLeftOutFiles, coveredPercent } from '@nexgile/platform-client'
import { signAppJwt } from '../../../../../../infra/dev/fake-github/keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { materializeInTx, runMaterializedHandlers } from '../../collab/materialize.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { startDesignDocs } from '../index.ts'
import { sharedTrees } from '../link-check.ts'

setDefaultTimeout(60_000)

const ALPHA = 'octo-org/alpha'
const BETA = 'octo-org/beta'
const PERMISSIONS = { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }

let gh: FakeGitHub
let w: OrgsWorld
let c: TwoOrgContext
let off: WorldApp
let sctx: SpecsContext
let stopLinks: () => void
let A = ''
const git = { alpha: '', beta: '' }
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'stranger' | 'outsider', Person>
const log = createCapturingLogger({ env: 'test', version: 'test' })
const org = (orgId = A) => `/api/v1/orgs/${orgId}`

/** A commit of `files` on main of `repo` on the fake, as a push would leave it. */
async function pushFiles(repo: string, files: Record<string, string>): Promise<string> {
  const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
  const t = await fetch(`${gh.apiUrl}/app/installations/42/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })
  const token = ((await t.json()) as { token: string }).token
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${gh.apiUrl}/repos/${repo}${path}`, { method, headers: { authorization: `token ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    expect(res.status).toBeLessThan(300)
    return (await res.json()) as { sha: string; commit: { sha: string; commit: { tree: { sha: string } } } }
  }
  const head = await api('GET', '/branches/main')
  const tree = await api('POST', '/git/trees', { base_tree: head.commit.commit.tree.sha, tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) })
  const commit = await api('POST', '/git/commits', { message: 'areas', tree: tree.sha, parents: [head.commit.sha] })
  await api('PATCH', '/git/refs/heads/main', { sha: commit.sha })
  return commit.sha
}

const githubCalls = () => gh.requests.filter((r) => /\/repos\/octo-org\//.test(r.path)).length

beforeAll(async () => {
  const fixtures = testFixtures()
  fixtures.repositories = fixtures.repositories.map((r) =>
    r.fullName === ALPHA ? { ...r, source: 'infra/dev/fixtures/specs-demo' } : r.fullName === BETA ? { ...r, source: 'infra/dev/fixtures/hello-world' } : r,
  )
  gh = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  c = await twoOrgs(w, 'cov')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  // an organisation member with no role on the (private) project
  P.stranger = await w.signIn(`cov-stranger-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.stranger, 'editor')
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.repo_sync', { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  off = w.app({ deps: { flags } })
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  stopLinks = startDesignDocs({ db: w.t.db, logger: log.logger, now: () => w.clock.now })

  const now = new Date()
  const installation = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${PERMISSIONS}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  for (const [key, fullName, external] of [['alpha', ALPHA, '50001'], ['beta', BETA, '50002']] as const) {
    git[key] = Bun.randomUUIDv7()
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${git[key]}, ${A}, ${installation}, 'github', ${external}, ${fullName}, 'main', true, ${`${gh.webUrl}/${fullName}`}, ${`${gh.webUrl}/${fullName}.git`}, ${now})`
  }
  // three areas, an image, and the file of a system design document whose export path is under docs/
  await pushFiles(ALPHA, {
    'src/billing/invoice.ts': 'export const invoice = 1\n',
    'src/billing/tax.ts': 'export const tax = 1\n',
    'src/auth/login.ts': 'export const login = 1\n',
    'src/catalog/items.ts': 'export const items = 1\n',
    'assets/logo.png': 'not really a picture',
    'docs/design-overview.md': '# Overview\n',
    'rules/prices.xyz': 'rule\n',
    'rules/日本語-🙂.xyz': 'rule\n',
    'bin/run': '#!/bin/sh\n',
    'node_modules/left-pad/index.js': 'module.exports = 1\n',
  })
}, 120_000)

afterAll(async () => {
  stopLinks?.()
  // no repository path is ever in a log line
  const lines = [...log.lines, ...w.logs().map((e) => JSON.stringify(e))].join('\n')
  expect(lines).not.toContain('src/billing')
  expect(lines).not.toContain('src/catalog')
  await w?.close()
  await gh?.stop()
}, 60_000)

beforeEach(() => {
  gh.clearFaults()
  sharedTrees.clear()
  // a fresh minute of rate limits for each test
  w.clock.now += 61_000
})

let n = 0

/** A private project of A connected to alpha then beta (or `repos`), with the editor and the viewer as members. */
async function aProject(repos: readonly string[] = [git.alpha, git.beta]): Promise<{ projectId: string; key: string; connections: string[] }> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const key = `CV${++n}`
      const project = await createProject(tx, sctx, owner, { name: 'Coverage', key, description: 'BRN-2', visibility: 'private' })
      await putMember(tx, sctx, owner, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, project.id, P.viewer.userId, 'viewer')
      const connections: string[] = []
      for (const gitRepositoryId of repos) connections.push((await connectRepository(tx, sctx, owner, project.id, { gitRepositoryId })).id)
      return { projectId: project.id, key, connections }
    },
    { userId: P.owner.userId },
  )
}

/** Writes a document's Markdown as the co-editing service does, then runs the materialization handlers (its links). */
async function write(documentId: string, markdown: string): Promise<void> {
  const out = await w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId, markdown, actorUserId: P.editor.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }), {
    userId: P.editor.userId,
  })
  if (out.status !== 'changed') throw new Error(`not written: ${out.status}`)
  await runMaterializedHandlers(out.event, log.logger)
}

/** `as`: a person makes at most 30 documents an hour, and the editor makes the ones of the tests before. */
async function projectDoc(projectId: string, body: Record<string, unknown>, markdown: string, as = P.editor): Promise<string> {
  const res = await w.call(as, 'POST', `${org()}/spec-projects/${projectId}/documents`, body)
  expect(res.status).toBe(201)
  await write(res.body.id, markdown)
  return res.body.id as string
}

/** The documents of the main case (see the file comment). */
async function documents(m: { projectId: string; connections: string[] }): Promise<void> {
  await projectDoc(m.projectId, { kind: 'system_design', name: `billing-${n}`, title: 'Billing', scope: 'service' }, '# Billing\n\nThe code: #[[folder:src/billing]] and #[[file:src/auth/login.ts]].\n')
  await projectDoc(m.projectId, { kind: 'product', name: `product-${n}`, title: 'Product' }, '# Product\n\nStart with #[[file:README.md]].\n')
  await projectDoc(m.projectId, { kind: 'system_design', name: `overview-${n}`, title: 'Overview', scope: 'overview', exportPath: 'docs/design-overview.md' }, '# Overview\n\nNo code links.\n')
  await projectDoc(m.projectId, { kind: 'system_design', name: `greeter-${n}`, title: 'Greeter', scope: 'module', repositoryId: m.connections[1] }, '# Greeter\n\n#[[file:src/greet.ts]], and #[[file:src/nope.ts]].\n')
  // a deleted document and a document of a deleted spec link the catalog: neither counts
  const gone = await projectDoc(m.projectId, { kind: 'system_design', name: `old-${n}`, title: 'Old', scope: 'module' }, '# Old\n\n#[[folder:src/catalog]]\n')
  await w.t.admin`update spec_documents set deleted_at = now() where id = ${gone}`
  const { spec, documents: specDocs } = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, m.projectId, { name: `Catalog ${n}`, type: 'feature', flow: 'requirements-first' }), { userId: P.owner.userId })
  await write(specDocs.find((d) => d.kind === 'requirements')!.id, '# Catalog\n\n#[[folder:src/catalog]]\n')
  await w.t.admin`update specs set deleted_at = now() where id = ${spec.id}`
}

async function coverage(who: Person | null, projectId: string, via: WorldApp = w) {
  const res = await via.call(who, 'GET', `${org()}/spec-projects/${projectId}/code-coverage`)
  return { status: res.status, body: res.status === 200 ? CodeCoverage.parse(res.body) : res.body, headers: res.headers }
}

describe('the route', () => {
  test('the numbers per repository: folder and file links, the documents that count, and what is not code', async () => {
    const m = await aProject()
    await documents(m)
    const { status, body } = await coverage(P.viewer, m.projectId)
    expect(status).toBe(200)
    const cov = body as CodeCoverage
    expect(cov.paused).toBe(false)
    const [alpha, beta] = cov.repositories
    // alpha: README.md, package.json, src/todo.ts and the four files pushed (the image, .nexgile/ and the overview's file are not counted)
    expect(alpha).toMatchObject({ repositoryId: m.connections[0], fullName: ALPHA, defaultBranch: 'main', files: 7, covered: 4, documents: 2, links: 3, error: null, truncated: false })
    expect(alpha!.commitSha).toMatch(/^[0-9a-f]{40}$/)
    expect(alpha!.rootFiles).toEqual({ files: 2, covered: 1 })
    expect(alpha!.folders).toEqual([
      { path: 'src', depth: 1, files: 5, covered: 3 },
      { path: 'src/auth', depth: 2, files: 1, covered: 1 },
      { path: 'src/billing', depth: 2, files: 2, covered: 2 },
      { path: 'src/catalog', depth: 2, files: 1, covered: 0 },
    ])
    expect(alpha!.uncovered).toEqual(['src/catalog'])
    // beta: README.md, package.json, tsconfig.json and src/greet.ts, not its test (DBR-7); the greeter covers src/greet.ts, its other link nothing
    expect(beta).toMatchObject({ repositoryId: m.connections[1], fullName: BETA, files: 4, covered: 1, documents: 1, links: 2, rootFiles: { files: 3, covered: 0 }, uncovered: [], error: null })
    expect(beta!.leftOut!.groups).toContainEqual({ reason: 'tests', label: null, files: 1 })
    expect(beta!.folders).toEqual([{ path: 'src', depth: 1, files: 1, covered: 1 }])
    expect(cov.totals).toEqual({ files: 11, covered: 5, documents: 3 })
    expect(coveredPercent(alpha!.covered!, alpha!.files!)).toBe(57)
  })

  test('every project role reads the same answer; no role, another organisation and signed out cannot', async () => {
    const m = await aProject()
    await documents(m)
    const answers = []
    for (const who of [P.owner, P.admin, P.editor, P.viewer]) {
      const out = await coverage(who, m.projectId)
      expect(out.status).toBe(200)
      answers.push(out.body)
    }
    for (const a of answers) expect(a).toEqual(answers[0]!)
    expect((await coverage(P.stranger, m.projectId)).status).toBe(404)
    expect((await coverage(P.outsider, m.projectId)).status).toBe(404)
    const crossOrg = await w.call(P.outsider, 'GET', `${org(c.orgB.id)}/spec-projects/${m.projectId}/code-coverage`)
    expect(crossOrg.status).toBe(404)
    expect((await coverage(null, m.projectId)).status).toBe(401)
    expect((await coverage(P.owner, crypto.randomUUID())).status).toBe(404)
  })

  test('a project with no repository: no repositories and zeros, without GitHub', async () => {
    const m = await aProject([])
    const before = githubCalls()
    const { status, body } = await coverage(P.owner, m.projectId)
    expect([status, body]).toEqual([200, { repositories: [], totals: { files: 0, covered: 0, documents: 0 }, paused: false }])
    expect(githubCalls()).toBe(before)
  })

  test('the kill switch off: every repository is paused, with its links counted and nothing asked of GitHub', async () => {
    const m = await aProject()
    await documents(m)
    const before = githubCalls()
    const { status, body } = await coverage(P.viewer, m.projectId, off)
    expect(status).toBe(200)
    const cov = body as CodeCoverage
    expect(cov.paused).toBe(true)
    expect(cov.repositories.map((r) => [r.error, r.files, r.covered, r.links])).toEqual([
      ['paused', null, null, 3],
      ['paused', null, null, 2],
    ])
    expect(cov.totals).toEqual({ files: 0, covered: 0, documents: 0 })
    expect(githubCalls()).toBe(before)
  })

  test('GitHub failing for one repository: it says why, the other is still counted; a removed repository asks GitHub nothing', async () => {
    const m = await aProject()
    await documents(m)
    gh.fault({ path: /\/repos\/octo-org\/beta\/(branches|git\/trees)\//, status: 500, body: { message: 'Server Error' } })
    const failing = (await coverage(P.owner, m.projectId)).body as CodeCoverage
    expect(failing.repositories.map((r) => [r.fullName, r.error, r.files])).toEqual([
      [ALPHA, null, 7],
      [BETA, 'github_unavailable', null],
    ])
    expect(failing.totals).toEqual({ files: 7, covered: 4, documents: 2 })
    expect(w.logs().filter((e) => e.event === 'specs.coverage.repository_failed').at(-1)).toMatchObject({ repository_id: m.connections[1], error: { message: 'github_unavailable' }, github_status: 500 })
    gh.clearFaults()
    sharedTrees.clear()
    await w.t.admin`update repositories set removed_at = now() where id = ${git.beta}`
    try {
      const before = gh.requests.filter((r) => r.path.includes('/octo-org/beta/')).length
      const removed = (await coverage(P.owner, m.projectId)).body as CodeCoverage
      expect(removed.repositories.map((r) => r.error)).toEqual([null, 'repository_removed'])
      expect(gh.requests.filter((r) => r.path.includes('/octo-org/beta/')).length).toBe(before)
    } finally {
      await w.t.admin`update repositories set removed_at = null where id = ${git.beta}`
    }
  })

  test('a second read within 30 seconds asks GitHub nothing; the 31st read of a minute is 429 with Retry-After', async () => {
    const m = await aProject([git.alpha])
    expect((await coverage(P.editor, m.projectId)).status).toBe(200)
    const before = githubCalls()
    for (let i = 0; i < 29; i++) expect((await coverage(P.editor, m.projectId)).status).toBe(200)
    expect(githubCalls()).toBe(before)
    const limited = await coverage(P.editor, m.projectId)
    expect([limited.status, (limited.body as { error?: { code?: string } }).error?.code]).toEqual([429, 'rate_limited'])
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
    // another person has their own minute
    expect((await coverage(P.viewer, m.projectId)).status).toBe(200)
  })
})

// ---- what is not counted (CIX-1) ----

async function leftOut(who: Person | null, projectId: string, query: Record<string, string>, via: WorldApp = w) {
  const res = await via.call(who, 'GET', `${org()}/spec-projects/${projectId}/code-coverage/left-out?${new URLSearchParams(query)}`)
  return { status: res.status, body: res.status === 200 ? CoverageLeftOutFiles.parse(res.body) : res.body, headers: res.headers }
}

describe('the files that are not counted', () => {
  test('each has one reason; every row names exactly the files it counts', async () => {
    const m = await aProject()
    await documents(m)
    const [alpha, beta] = ((await coverage(P.viewer, m.projectId)).body as CodeCoverage).repositories
    const groups = alpha!.leftOut!.groups
    expect(groups).toContainEqual({ reason: 'unknown_type', label: '.xyz', files: 2 })
    expect(groups).toContainEqual({ reason: 'unknown_type', label: '', files: 1 })
    expect(groups).toContainEqual({ reason: 'dependency', label: 'node_modules', files: 1 })
    expect(groups).toContainEqual({ reason: 'binary', label: null, files: 1 })
    expect(groups.find((g) => g.reason === 'project_document')!.files).toBeGreaterThan(0)
    expect(groups.reduce((sum, g) => sum + g.files, 0)).toBe(alpha!.leftOut!.files)
    // 3 of unknown type among 7 counted and those left out: more than 5 %
    expect(alpha!.leftOut!.manyUnknown).toBe(true)
    expect(beta!.leftOut!.manyUnknown).toBe(false)

    const names: string[] = []
    for (const g of groups) {
      const { status, body, headers } = await leftOut(P.viewer, m.projectId, { repositoryId: m.connections[0]!, reason: g.reason, ...(g.label === null ? {} : { label: g.label }) })
      expect([g.reason, g.label, status]).toEqual([g.reason, g.label, 200])
      expect(headers.get('cache-control')).toBe('no-store')
      const found = body as CoverageLeftOutFiles
      expect(found.commitSha).toBe(alpha!.commitSha!)
      expect([g.reason, g.label, found.files]).toEqual([g.reason, g.label, g.files])
      names.push(...found.items.map((f) => f.path))
    }
    expect(new Set(names).size).toBe(alpha!.leftOut!.files)
    expect(names).toContain('rules/日本語-🙂.xyz')
    expect(names).toContain('docs/design-overview.md')
    // what is counted is in no row
    expect(names).not.toContain('src/billing/invoice.ts')
  })

  test('names are for whoever may see the coverage: every project role; no role, another organisation and signed out get nothing', async () => {
    const m = await aProject([git.alpha])
    const query = { repositoryId: m.connections[0]!, reason: 'unknown_type', label: '.xyz' }
    for (const who of [P.owner, P.admin, P.editor, P.viewer]) expect((await leftOut(who, m.projectId, query)).status).toBe(200)
    for (const who of [P.stranger, P.outsider]) {
      const out = await leftOut(who, m.projectId, query)
      expect(out.status).toBe(404)
      expect(JSON.stringify(out.body)).not.toContain('prices')
    }
    expect((await leftOut(null, m.projectId, query)).status).toBe(401)
    expect((await w.call(P.outsider, 'GET', `${org(c.orgB.id)}/spec-projects/${m.projectId}/code-coverage/left-out?${new URLSearchParams(query)}`)).status).toBe(404)
    // a connection of another project of the same organisation is not this project's
    const other = await aProject([git.beta])
    expect((await leftOut(P.owner, m.projectId, { ...query, repositoryId: other.connections[0]! })).status).toBe(404)
  })

  test('a row that is not there names nothing; a query the route does not know is 400', async () => {
    const m = await aProject([git.alpha])
    const repositoryId = m.connections[0]!
    expect((await leftOut(P.owner, m.projectId, { repositoryId, reason: 'over_limit' })).body).toMatchObject({ items: [], files: 0 })
    expect((await leftOut(P.owner, m.projectId, { repositoryId, reason: 'unknown_type', label: '.nothing' })).body).toMatchObject({ items: [], files: 0 })
    for (const query of [{ repositoryId, reason: 'nope' }, { repositoryId: 'x', reason: 'binary' }, { reason: 'binary' }, { repositoryId }, { repositoryId, reason: 'binary', label: 'y'.repeat(101) }, { repositoryId, reason: 'binary', path: '/' }]) {
      expect((await leftOut(P.owner, m.projectId, query as unknown as Record<string, string>)).status).toBe(400)
    }
  })

  test('the kill switch off is 403 without GitHub; GitHub failing is 503; a removed repository is 404', async () => {
    const m = await aProject()
    const query = { repositoryId: m.connections[1]!, reason: 'binary' }
    const before = githubCalls()
    const refused = await leftOut(P.owner, m.projectId, query, off)
    expect([refused.status, (refused.body as { error?: { code?: string } }).error?.code]).toEqual([403, 'feature_disabled'])
    expect(githubCalls()).toBe(before)
    gh.fault({ path: /\/repos\/octo-org\/beta\/(branches|git\/trees)\//, status: 500, body: { message: 'Server Error' } })
    expect((await leftOut(P.owner, m.projectId, query)).status).toBe(503)
    gh.clearFaults()
    await w.t.admin`update repositories set removed_at = now() where id = ${git.beta}`
    try {
      expect((await leftOut(P.owner, m.projectId, query)).status).toBe(404)
    } finally {
      await w.t.admin`update repositories set removed_at = null where id = ${git.beta}`
    }
  })
})

// ---- the MCP tool ----

interface ToolAnswer {
  isError?: boolean
  structuredContent?: Record<string, unknown>
  content: Array<{ type: string; text: string }>
}

async function callTool(who: Person, args: Record<string, unknown>): Promise<ToolAnswer> {
  const grant = await issueTestGrant({ db: w.t.db, userId: who.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
  const client = new Client({ name: 'Coverage test', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
  try {
    return (await client.callTool({ name: 'get_code_coverage', arguments: args })) as ToolAnswer
  } finally {
    await client.close()
  }
}

describe('get_code_coverage', () => {
  test("the route's numbers for the owner and a Viewer, by key or id, with the Design page's address", async () => {
    const m = await aProject()
    await documents(m)
    const route = (await coverage(P.owner, m.projectId)).body as CodeCoverage
    for (const [who, project] of [
      [P.owner, m.key],
      [P.viewer, m.projectId],
    ] as const) {
      const out = await callTool(who, { project })
      expect(out.isError).toBeUndefined()
      const { project: named, url, ...rest } = out.structuredContent as { project: { key: string }; url: string; newCode: unknown } & CodeCoverage
      expect(named.key).toBe(m.key)
      expect(url).toEndWith(`/o/${c.orgA.slug}/specs/${m.key}/design?view=text`)
      // RPO-8: and the list of new code, which the Design page reads from a route of its own
      expect(rest).toEqual({ ...route, newCode: { folders: [], more: 0 } })
      const text = out.content[0]!.text
      expect(text).toContain(`- ${ALPHA} (main at ${route.repositories[0]!.commitSha!.slice(0, 7)}): 4 of 7 files covered (57%) by 2 documents.`)
      expect(text).toContain('Not covered: `src/catalog`.')
      // CIX-1: what is not counted, with the route's numbers
      const left = route.repositories[0]!.leftOut!
      expect(text).toContain(`${left.files} files are not counted: `)
      expect(text).toContain('2 `.xyz` (unknown type)')
      expect(text).toContain('Many files of this repository are of a type the code index does not read')
      expect(text).toContain('In all: 5 of 11 files covered by 3 documents.')
      // BRN-2.2: the page's address, as the structured answer gives it, ends the coverage (a run's report quotes it); RPO-8's list comes after it
      expect(text.split('\n').at(-2)).toBe(`The Code coverage page (on the project's Design page): ${url}`)
      expect(text.split('\n').at(-1)).toBe('New code without a document: none.')
    }
  })

  test('RPL-4: with lastChanged it says when each folder was last changed, in the first repository that has it or the one named; a path nowhere says so; paths stay out of the logs', async () => {
    const m = await aProject()
    // one more commit changes the billing folder alone
    await pushFiles(ALPHA, { 'src/billing/rates.md': 'rates\n' })
    sharedTrees.clear()
    w.clock.now += 61_000
    const asked = ['src/billing', 'src/auth/', 'src/greet.ts', `${BETA}//README.md`, `${ALPHA}//src/greet.ts`, 'src/nowhere', '../etc', '.']
    const before = githubCalls()
    const out = await callTool(P.viewer, { project: m.key, lastChanged: asked })
    expect(out.isError).toBeUndefined()
    const { lastChanges } = out.structuredContent as { lastChanges: Array<{ path: string; repository: string | null; changedAt: string | null }> }
    expect(lastChanges.map((l) => [l.path, l.repository])).toEqual([
      ['src/billing', ALPHA],
      ['src/auth/', ALPHA],
      ['src/greet.ts', BETA],
      [`${BETA}//README.md`, BETA],
      [`${ALPHA}//src/greet.ts`, null],
      ['src/nowhere', null],
      ['../etc', null],
      ['.', null],
    ])
    for (const l of lastChanges) expect(l.changedAt === null).toBe(l.repository === null)
    const days = lastChanges.map((l) => l.changedAt?.slice(0, 10))
    // one read of the commits for each path a repository has, none for the others
    const commitReads = gh.requests.filter((r) => /\/repos\/octo-org\/[a-z]+\/commits$/.test(r.path))
    expect(commitReads).toHaveLength(4)
    expect(githubCalls()).toBeGreaterThan(before)
    const text = out.content[0]!.text
    expect(text).toContain('Last changes (at each default branch head):')
    expect(text).toContain(`- \`src/billing\`: last changed on ${days[0]}.`)
    expect(text).toContain('- `src/nowhere`: not found in a connected repository that is read.')
    // without lastChanged nothing is said and nothing more is read
    const plain = await callTool(P.viewer, { project: m.key })
    expect(plain.structuredContent).not.toHaveProperty('lastChanges')
    expect(plain.content[0]!.text).not.toContain('Last changes')
    expect(gh.requests.filter((r) => /\/repos\/octo-org\/[a-z]+\/commits$/.test(r.path))).toHaveLength(4)
    // at most 15, none twice, one line each
    for (const lastChanged of [[], ['a', 'a'], Array.from({ length: 16 }, (_, i) => `f${i}`), ['a\nb'], ['']]) {
      expect((await callTool(P.viewer, { project: m.key, lastChanged }).catch(() => ({ isError: true }) as ToolAnswer)).isError).toBe(true)
    }
  })

  test('RPL-4: GitHub failing for the commits leaves the day out and the rest of the answer in', async () => {
    const m = await aProject([git.alpha])
    await coverage(P.owner, m.projectId)
    gh.fault({ path: /\/repos\/octo-org\/alpha\/commits$/, status: 500, body: { message: 'Server Error' } })
    const out = await callTool(P.owner, { project: m.key, lastChanged: ['src/auth'] })
    expect(out.isError).toBeUndefined()
    expect(out.structuredContent).toMatchObject({ lastChanges: [{ path: 'src/auth', repository: ALPHA, changedAt: null }] })
    expect(out.content[0]!.text).toContain('- `src/auth`: the day of its last change is not known.')
    gh.clearFaults()
    // the kill switch off: nothing is read
    expect((await coverage(P.owner, m.projectId, off)).body).toMatchObject({ paused: true })
  })

  test('a person who cannot open the project gets not_found', async () => {
    const m = await aProject([git.alpha])
    for (const who of [P.stranger, P.outsider]) {
      const out = await callTool(who, { project: m.key })
      expect(out.isError).toBe(true)
      expect(out.structuredContent).toMatchObject({ code: 'not_found' })
    }
  })
})

// ---- the epic BRN (#615): a proposed design's links off the default branch ----

/** A streaming answer of the editor's chat in `projectId`, with the project's skills read, and its turn token. */
async function turnToken(projectId: string): Promise<string> {
  await ensureInternalAgentClient(w.t.db)
  const chatId = Bun.randomUUIDv7()
  const messageId = Bun.randomUUIDv7()
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${projectId}, ${P.editor.userId})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5)`
  // SSK-2.2: the writing rules count as read
  await w.t.admin`
    update spec_agent_chat_messages set skill_reads = (
      select coalesce(jsonb_object_agg(d.id, d.revision), '{}'::jsonb) from spec_documents d
      where d.project_id = ${projectId} and d.kind = 'skill' and d.deleted_at is null)
    where id = ${messageId}`
  const issued = await issueInternalAgentToken(w.t.db, { userId: P.editor.userId, orgId: A, projectId, scopes: ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
  return issued.accessToken
}

/** A tool's answer as the turn of `token`, through `via`. */
async function turnTool(token: string, name: string, args: Record<string, unknown>, via: WorldApp = w): Promise<ToolAnswer> {
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => via.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  try {
    return (await client.callTool({ name, arguments: args })) as ToolAnswer
  } finally {
    await client.close()
  }
}

/** `propose_document` as the turn of `token`, through `via`; the answer's text. */
async function propose(token: string, args: Record<string, unknown>, via: WorldApp = w): Promise<string> {
  const out = await turnTool(token, 'propose_document', { summary: 'From the code', ...args }, via)
  expect(out.isError).toBeUndefined()
  return out.content[0]!.text
}

const OFF_MARKDOWN = [
  '## Overview',
  '',
  'The module is #[[folder:src/billing]]; its main file is #[[file:src/billing/invoice.ts]], next to #[[file:src/auth/login.ts]].',
  'From the monorepo: #[[folder:apps/platform-api/src]]; behind the name: #[[file:octo-org/alpha/src/billing/tax.ts]].',
  'Not there: #[[file:src/billing/rounding.ts]]; out of the repository: #[[file:../shared/util.ts]]. See [GitHub](https://github.com/octo-org/alpha).',
  '',
].join('\n')
const NOTE = "code links of the design are no file or folder of"

describe('propose_document: the links of a design off the default branch (the epic BRN, #615)', () => {
  test("names each link that is no file or folder of the first repository's default branch, once a head commit", async () => {
    const m = await aProject()
    const token = await turnToken(m.projectId)
    const before = githubCalls()
    const text = await propose(token, { type: 'system_design', scope: 'module', title: 'Billing design', name: `billing-design-${n}`, markdown: OFF_MARKDOWN })
    expect(text).toContain(
      ` Note: 4 code links of the design are no file or folder of ${ALPHA}'s default branch: \`apps/platform-api/src\`, \`octo-org/alpha/src/billing/tax.ts\`, \`src/billing/rounding.ts\`, \`../shared/util.ts\`. A link's path is from the repository's root`,
    )
    expect(text).toEndWith('propose the design again under the same name in this answer: it replaces this one, so say nothing in its text of a correction.')
    expect(githubCalls()).toBeGreaterThan(before)
    // corrected: no note, and the tree of the same head comes from the cache
    const calls = githubCalls()
    const fixed = await propose(token, { type: 'system_design', scope: 'module', title: 'Billing design', name: `billing-design-${n}`, markdown: '## Overview\n\nThe module is #[[folder:src/billing]]; its main file is #[[file:src/billing/invoice.ts]], and [the readme](/README.md).\n' })
    expect(fixed).not.toContain(NOTE)
    expect(fixed).not.toContain('Note: one code link')
    expect(githubCalls()).toBe(calls)
  })

  test('a design bound to the second repository is still read against the first; at most eight paths are named', async () => {
    const m = await aProject([git.beta, git.alpha])
    const token = await turnToken(m.projectId)
    const many = Array.from({ length: 10 }, (_, i) => `#[[file:lib/f${i}.ts]]`).join(', ')
    const text = await propose(token, { type: 'system_design', scope: 'module', title: 'Greeter design', markdown: `## Overview\n\n#[[file:src/greet.ts]], ${many}.\n` })
    expect(text).toContain(` Note: 10 ${NOTE} ${BETA}'s default branch: \`lib/f0.ts\`, `)
    expect(text).toContain('`lib/f7.ts`, and 2 more. ')
    expect(text).not.toContain('src/greet.ts`')
  })

  test('nothing is said for another type, with repository sync off, with no repository, or when the agent may not read it', async () => {
    const m = await aProject([git.alpha])
    const token = await turnToken(m.projectId)
    const before = githubCalls()
    const feature = await propose(token, { type: 'feature', title: `Billing ${n}`, markdown: OFF_MARKDOWN })
    expect(feature).not.toContain(NOTE)
    const paused = await propose(token, { type: 'system_design', scope: 'module', title: 'Paused design', markdown: OFF_MARKDOWN }, off)
    expect(paused).not.toContain(NOTE)
    const none = await aProject([])
    const alone = await propose(await turnToken(none.projectId), { type: 'system_design', scope: 'module', title: 'Lonely design', markdown: OFF_MARKDOWN })
    expect(alone).not.toContain(NOTE)
    expect(githubCalls()).toBe(before)
    // the same design, with sync on and the repository readable, is told
    expect(await propose(token, { type: 'system_design', scope: 'module', title: 'Told design', markdown: OFF_MARKDOWN })).toContain(` Note: 4 ${NOTE} ${ALPHA}'s`)
    // BRN-4: agents read with the person's access, and the editor has no GitHub identity linked
    await w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access, updated_by, updated_at) values (${A}, true, ${P.owner.userId}, now())
      on conflict (org_id) do update set agent_reads_person_access = true`
    try {
      const unread = await propose(token, { type: 'system_design', scope: 'module', title: 'Unread design', markdown: OFF_MARKDOWN })
      expect(unread).not.toContain(NOTE)
    } finally {
      await w.t.admin`update org_git_settings set agent_reads_person_access = false where org_id = ${A}`
    }
  })

  test('RPO-1.2: links that name a repository are read against it; a path of another one gets the link to write; a wrong name is named with the connected ones', async () => {
    const m = await aProject([git.alpha, git.beta])
    const token = await turnToken(m.projectId)
    const good = await propose(token, { type: 'system_design', scope: 'module', title: 'Two good design', markdown: `## Overview\n\n#[[file:src/billing/invoice.ts]], #[[file:${BETA}//src/greet.ts]], #[[folder:Octo-Org/Alpha//src/billing]].\n` })
    expect(good).not.toContain('Note:')
    const text = await propose(token, {
      type: 'system_design',
      scope: 'module',
      title: 'Two design',
      markdown: `## Overview\n\n#[[file:src/greet.ts]], #[[file:${BETA}/src/greet.ts]], #[[file:${BETA}//src/nope.ts]], #[[file:octo-org/betta//src/greet.ts]].\n`,
    })
    expect(text).toContain(` Note: 2 ${NOTE} ${ALPHA}'s default branch: \`src/greet.ts\`, \`${BETA}/src/greet.ts\`. \`src/greet.ts\` is in ${BETA}: write #[[file:${BETA}//src/greet.ts]]. \`${BETA}/src/greet.ts\` is in ${BETA}: write #[[file:${BETA}//src/greet.ts]].`)
    expect(text).toContain(`one code link of the design is no file or folder of ${BETA}'s default branch: \`${BETA}//src/nope.ts\`.`)
    expect(text).toContain(`\`octo-org/betta\` is no repository connected to this project (connected: \`${ALPHA}\`, \`${BETA}\`)`)

    // another document: only the name is told, also with repository sync off
    for (const via of [w, off]) {
      const feature = await propose(token, { type: 'feature', title: `Greeting ${++n}`, markdown: '## Overview\n\n#[[file:octo-org/betta//src/greet.ts]] #[[file:src/nope.ts]]\n' }, via)
      expect(feature).toContain('Note: `octo-org/betta` is no repository connected to this project')
      expect(feature).not.toContain(NOTE)
    }
  })

  test('QAL (#1865): a project with 121 repositories: the last one is as well known as the first; coverage counts 50 and says how many it did not', async () => {
    // 119 that are gone from GitHub between the two that are there: known by name, and nothing is asked about them
    const many = await w.t.admin<{ id: string }[]>`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at, removed_at)
      select gen_random_uuid(), ${A}, (select id from git_installations where org_id = ${A} limit 1), 'github', 'cov-many-' || i, 'many/cov-' || i, 'main', true, 'https://github.com/many/cov-' || i, 'https://github.com/many/cov-' || i || '.git', now(), now()
      from generate_series(1, 119) i returning id::text`
    const m = await aProject([git.alpha])
    await w.t.admin`
      insert into spec_project_repositories (id, org_id, project_id, git_repository_id, specs_root, steering_root, created_by, created_at, updated_at)
      select gen_random_uuid(), ${A}, ${m.projectId}, r.id, '.nexgile/specs', '.nexgile/steering', ${P.owner.userId}, now(), now() from repositories r where r.id in ${w.t.admin(many.map((r) => r.id))}`
    const owner = { userId: P.owner.userId, source: 'person' as const }
    await w.t.db.withOrg(A, (tx) => connectRepository(tx, sctx, owner, m.projectId, { gitRepositoryId: git.beta }), { userId: P.owner.userId })
    // the first connected, and the last one
    await w.t.admin`update spec_project_repositories set created_at = now() + (case when git_repository_id = ${git.beta} then 1 else -1 end) * interval '1 day' where project_id = ${m.projectId} and git_repository_id in (${git.alpha}, ${git.beta})`

    // the agent: a link into the 121st is right, a path of it gets the link to write, and its name is no wrong name
    const token = await turnToken(m.projectId)
    const good = await propose(token, { type: 'system_design', scope: 'module', title: 'Many good', markdown: `## Overview\n\n#[[file:src/billing/invoice.ts]], #[[file:${BETA}//src/greet.ts]].\n` })
    expect(good).not.toContain('Note:')
    const text = await propose(token, { type: 'system_design', scope: 'module', title: 'Many', markdown: `## Overview\n\n#[[file:src/greet.ts]], #[[file:${BETA}//src/nope.ts]].\n` })
    expect(text).toContain(`\`src/greet.ts\` is in ${BETA}: write #[[file:${BETA}//src/greet.ts]].`)
    expect(text).toContain(`one code link of the design is no file or folder of ${BETA}'s default branch: \`${BETA}//src/nope.ts\`.`)
    expect(text).not.toContain('is no repository connected to this project')

    const cov = (await coverage(P.owner, m.projectId)).body as CodeCoverage
    expect([cov.repositories.length, cov.repositories[0]!.fullName, cov.notCounted]).toEqual([50, ALPHA, 71])
    const tool = await callTool(P.owner, { project: m.key })
    expect(tool.structuredContent).toMatchObject({ notCounted: 71 })
    expect(tool.content[0]!.text).toContain('Not counted: 71 more connected repositories')
    // a project whose repositories are all counted says nothing about it
    const two = await aProject()
    expect((await coverage(P.owner, two.projectId)).body).not.toHaveProperty('notCounted')
  })

  test('RPO-1.2: suggest_spec_change refuses a repository that is not connected, before anything is written; a name the text had may stay', async () => {
    const m = await aProject([git.alpha, git.beta])
    const id = await projectDoc(m.projectId, { kind: 'system_design', name: `named-${n}`, title: 'Named', scope: 'module' }, '# Named\n\nThe greeting is old.\n\nGone: #[[file:octo-org/gone//a.ts]].\n', P.owner)
    const token = await turnToken(m.projectId)
    const suggest = (kind: string, exact: string, text: string) => turnTool(token, 'suggest_spec_change', { document: id, kind, quote: { exact }, text, note: 'From the code' })
    const refused = await suggest('replace', 'The greeting is old.', 'The greeting is in #[[file:octo-org/betta//src/greet.ts]].')
    expect(refused.isError).toBe(true)
    expect(refused.content[0]!.text).toContain(`\`octo-org/betta\` is no repository connected to this project (connected: \`${ALPHA}\`, \`${BETA}\`), so nothing checks or counts the links that name it. Nothing was suggested.`)
    expect(await w.t.admin`select 1 from spec_suggestions where document_id = ${id}`).toHaveLength(0)
    const taken = await suggest('replace', 'The greeting is old.', `The greeting is in #[[file:${BETA}//src/greet.ts]].`)
    const kept = await suggest('insert', 'Gone:', ' (before #[[file:octo-org/gone//b.ts]])')
    // both names pass; this world has no co-editing service, which is what writes a suggestion (or one another file of the run shut down)
    for (const out of [taken, kept]) expect(out.content[0]!.text).toMatch(/^unavailable: (Live documents cannot be (?:read|changed) from this process|The co-editing service is shutting down)\.$/)
  })
})
