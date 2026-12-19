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
 *   A project with no repository: no repositories, zeros. A second read within 30 seconds asks GitHub nothing. The 31st
 *   read of a minute is 429 with Retry-After. No path is ever in a log line.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { CodeCoverage, coveredPercent } from '@nexgile/platform-client'
import { signAppJwt } from '../../../../../../infra/dev/fake-github/keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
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

async function projectDoc(projectId: string, body: Record<string, unknown>, markdown: string): Promise<string> {
  const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/documents`, body)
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
    // beta: README.md, package.json, tsconfig.json, src/greet.ts and src/greet.test.ts; the greeter covers src/greet.ts, its other link nothing
    expect(beta).toMatchObject({ repositoryId: m.connections[1], fullName: BETA, files: 5, covered: 1, documents: 1, links: 2, rootFiles: { files: 3, covered: 0 }, uncovered: [], error: null })
    expect(beta!.folders).toEqual([{ path: 'src', depth: 1, files: 2, covered: 1 }])
    expect(cov.totals).toEqual({ files: 12, covered: 5, documents: 3 })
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
      const { project: named, url, ...rest } = out.structuredContent as { project: { key: string }; url: string } & CodeCoverage
      expect(named.key).toBe(m.key)
      expect(url).toEndWith(`/o/${c.orgA.slug}/specs/${m.key}/design`)
      expect(rest).toEqual(route)
      const text = out.content[0]!.text
      expect(text).toContain(`- ${ALPHA} (main at ${route.repositories[0]!.commitSha!.slice(0, 7)}): 4 of 7 files covered (57%) by 2 documents.`)
      expect(text).toContain('Not covered: `src/catalog`.')
      expect(text).toContain('In all: 5 of 12 files covered by 3 documents.')
      // BRN-2.2: the page's address, as the structured answer gives it, ends the text (a run's report quotes it)
      expect(text.split('\n').at(-1)).toBe(`The Code coverage page (on the project's Design page): ${url}`)
    }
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
