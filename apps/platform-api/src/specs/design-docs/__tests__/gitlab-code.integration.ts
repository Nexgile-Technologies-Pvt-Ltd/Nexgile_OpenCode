/**
 * RPO-2.1 on PostgreSQL, OPS-01's fake GitHub and PLT-06's fake GitLab with a real repository (the connection made by its
 * route, its token encrypted, every call through `safeFetch`): link checks, the path search, code coverage, code folders
 * and the look into other repositories for a GitLab repository, alone and beside a GitHub one.
 *
 * - The same files and documents give the same statuses, counts, folders and search results on both hosts, and on Azure DevOps
 *   (RPO-3.2) and Bitbucket (RPO-4); what is their own is in `azure-code` and `bitbucket-code.integration.ts`.
 * - A mixed project shows both; a path that is missing in the one is found in the other.
 * - A push: one comparison instead of the whole list, the lines of a changed file counted again, a moved file suggested.
 * - The first list of a large repository takes a while: the page says so, and the checks run when it is there.
 * - GitLab's limits, a refused token, a token without `read_api`, a removed repository and the kill switch: no link becomes
 *   `missing`, and each says its own reason.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { CodeCoverage, CodeRules, CoverageLeftOutFiles, DocumentLinkList, LinksElsewhere, RepositoryPathList, SuggestionList } from '@nexgile/platform-client'
import { signAppJwt } from '../../../../../../infra/dev/fake-github/keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { createFakeGitLab, type FakeGitLab } from '../../../../test/fakes/fake-gitlab.ts'
import { azureDevOpsWorld, type AzureDevOpsWorld } from '../../../../test/helpers/azure-devops.ts'
import { bitbucketWorld, type BitbucketWorld } from '../../../../test/helpers/bitbucket.ts'
import { API_HOST, WEB_HOST } from '../../../../test/fakes/fake-bitbucket-cloud.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { materializeInTx, runMaterializedHandlers } from '../../collab/materialize.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { projectLastChanges } from '../coverage.ts'
import { startDesignDocs } from '../index.ts'
import { LINK_CHECK_JOB, registerLinkCheckJobs } from '../jobs.ts'
import { sharedTrees } from '../link-check.ts'
import { coverageEnv, linkCheckEnv, treeReadDeps } from '../routes.ts'
import { registerTreeReadJobs, TREE_READ_JOB } from '../tree-store.ts'

setDefaultTimeout(60_000)

const GITHUB = 'octo-org/shop'
const GITLAB = 'acme/platform/shop'
const GITLAB_PROJECT = 9700
const FILES: Record<string, string> = {
  'README.md': '# Shop\n',
  'src/orders.ts': 'export const orders = 1\n'.repeat(40),
  'src/billing/invoice.ts': 'export const invoice = 1\n'.repeat(12),
  'src/billing/tax.ts': 'export const tax = 1\n',
  'src/auth/login.ts': 'export const login = 1\n',
  'src/api/client.gen.ts': 'export const client = 1\n',
  'libs/copied/index.js': 'module.exports = 1\n',
  'assets/logo.png': 'not really a picture',
  'rules/prices.xyz': 'rule\n',
  'docs/ältere notiz.md': '# Notiz\n',
  '.gitattributes': '*.gen.ts linguist-generated\nlibs/** linguist-vendored\n',
  'node_modules/left-pad/index.js': 'module.exports = 1\n',
}

let gh: FakeGitHub
let gitlab: FakeGitLab
let az: AzureDevOpsWorld
let bb: BitbucketWorld
let w: OrgsWorld
let app: WorldApp
let noGitHub: WorldApp
let off: WorldApp
let deps: AppDeps
let queue: JobQueue
let collab: CollabService
let stopLinks: () => void
let sctx: SpecsContext
let A = ''
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'outsider', Person>
const git = { github: '', gitlab: '', azure_devops: '', bitbucket: '' }
/** Their names; Azure DevOps' has its organisation, project and repository. */
const names = { github: GITHUB, gitlab: GITLAB, azure_devops: '', bitbucket: '' }
let token = ''
const secrets: string[] = []
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const org = () => `/api/v1/orgs/${A}`

async function pushToGitHub(files: Record<string, string | null>): Promise<void> {
  const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
  const t = await fetch(`${gh.apiUrl}/app/installations/42/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })
  const auth = ((await t.json()) as { token: string }).token
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${gh.apiUrl}/repos/${GITHUB}${path}`, { method, headers: { authorization: `token ${auth}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    expect(res.status).toBeLessThan(300)
    return (await res.json()) as { sha: string; commit: { sha: string; commit: { tree: { sha: string } } } }
  }
  const head = await api('GET', '/branches/main')
  const tree = await api('POST', '/git/trees', { base_tree: head.commit.commit.tree.sha, tree: Object.entries(files).map(([path, content]) => (content === null ? { path, mode: '100644', type: 'blob', sha: null } : { path, mode: '100644', type: 'blob', content })) })
  const commit = await api('POST', '/git/commits', { message: 'a push', tree: tree.sha, parents: [head.commit.sha] })
  await api('PATCH', '/git/refs/heads/main', { sha: commit.sha })
}

/** Runs the queued jobs of a kind that are due; the error of each that failed, or null. */
async function run(kind: string, o: { now?: boolean } = {}): Promise<Array<Error | null>> {
  if (o.now !== false) await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  const def = registry.get(kind)!
  const out: Array<Error | null> = []
  for (const job of await queue.claim('gitlab-code-test', [kind], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date() }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'gitlab-code-test')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'gitlab-code-test', err)
      out.push(err as Error)
    }
  }
  return out
}

/** A GitLab project with these files and its connection; its Git repository's id. */
async function gitlabRepository(id: number, path: string, groupId: number, files: Record<string, string>, scopes = ['read_api', 'read_repository']): Promise<{ gitRepositoryId: string; token: string }> {
  gitlab.addProject({ id, path, groupId })
  gitlab.seedRepository(id, files)
  const t = `glpat-${randomBytes(15).toString('base64url')}`
  secrets.push(t)
  gitlab.addToken(t, { kind: 'project', targetId: id, scopes })
  const created = await app.call(P.owner, 'POST', `${org()}/git/connections`, { provider: 'gitlab', baseUrl: 'https://gitlab.test', token: t, label: path })
  if (created.status !== 201) throw new Error(`the connection answered ${created.status} ${created.text}`)
  return { gitRepositoryId: created.body.repositories[0].id as string, token: t }
}

beforeAll(async () => {
  const fixtures = testFixtures()
  fixtures.repositories = [{ fullName: GITHUB, id: 52_000, private: true, defaultBranch: 'main' }]
  fixtures.installations = [{ id: 42, account: 'octo-org', repositorySelection: 'selected', repositories: [GITHUB], users: ['octo-owner'] }]
  gh = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true })
  gitlab = createFakeGitLab({ baseUrl: 'https://gitlab.test' })
  gitlab.addGroup({ id: 77, fullPath: 'acme' })
  gitlab.addGroup({ id: 78, fullPath: 'acme/platform', parentId: 77 })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  const c = await twoOrgs(w, 'glcode')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  az = await azureDevOpsWorld(w, { auditSink: w.deps.auditSink, logger: log.logger })
  az.net.route('gitlab.test', { addresses: ['93.184.215.14'], port: gitlab.port })
  bb = await bitbucketWorld(w, { auditSink: w.deps.auditSink, logger: log.logger })
  for (const host of [API_HOST, WEB_HOST]) az.net.route(host, { addresses: ['104.192.142.25'], port: bb.server.port })
  const { gitTokens } = az
  const hostsOn = new FlagService({ env: 'test', source: staticFlagSource(new Map(['cloud.azure_devops', 'cloud.bitbucket'].map((f) => [f, { enabled: true, percent: 100 }]))), logger: w.deps.logger })
  await hostsOn.start()
  deps = { ...w.deps, gitTokens, flags: hostsOn, logger: log.logger, now: () => w.clock.now }
  app = w.app({ deps: { gitTokens, flags: hostsOn } })
  noGitHub = w.app({ deps: { gitTokens, git: { ...w.deps.git, app: null } as AppDeps['git'] } })
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.gitlab_code', { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  off = w.app({ deps: { gitTokens, flags } })
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)
  registerLinkCheckJobs(registry, { env: () => linkCheckEnv(deps), enabled: () => true })
  registerTreeReadJobs(registry, treeReadDeps(deps))
  stopLinks = startDesignDocs({ db: w.t.db, logger: log.logger, now: () => w.clock.now })
  const collabConfig = { ...w.deps.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300 }
  collab = await startCollab({ db: w.t.db, config: collabConfig, logger: log.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now, flags: w.deps.flags })
  const now = new Date()
  const installation = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${{ contents: 'write', metadata: 'read', pull_requests: 'write' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  git.github = Bun.randomUUIDv7()
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${git.github}, ${A}, ${installation}, 'github', '52000', ${GITHUB}, 'main', true, ${`${gh.webUrl}/${GITHUB}`}, ${`${gh.webUrl}/${GITHUB}.git`}, ${now})`
  await pushToGitHub(FILES)
  const made = await gitlabRepository(GITLAB_PROJECT, 'shop', 78, FILES)
  git.gitlab = made.gitRepositoryId
  token = made.token
  const azure = await az.connect(app, P.owner, A, { files: FILES })
  git.azure_devops = azure.gitRepositoryId
  names.azure_devops = azure.fullName
  const bitbucket = await bb.connect(app, P.owner, A, { files: FILES })
  git.bitbucket = bitbucket.gitRepositoryId
  names.bitbucket = bitbucket.fullName
}, 120_000)

afterAll(async () => {
  stopLinks?.()
  await collab?.close()
  gitlab?.stop()
  await az?.stop()
  await bb?.stop()
  if (w) {
    const lines = [...log.lines, ...app.logs().map((e) => JSON.stringify(e))].join('\n')
    // no token and no path in a log line
    for (const word of [...secrets, ...az.secrets, ...bb.secrets, 'src/orders', 'src/billing', 'part-0']) expect(lines.includes(word)).toBe(false)
    await w.close()
  }
  await gh?.stop()
}, 60_000)

beforeEach(async () => {
  gh.clearFaults()
  sharedTrees.clear()
  w.clock.now += 3_601_000
})

let n = 0
type Host = keyof typeof git

/** A private project connected to `repositories` in that order, with the editor and the viewer. */
async function aProject(repositories: readonly string[]): Promise<{ projectId: string; at: string[] }> {
  const actor = { userId: P.owner.userId, source: 'person' as const }
  const projectId = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: 'GitLab code', key: `GC${++n}`, description: 'RPO-2.1', visibility: 'private' })
      await putMember(tx, sctx, actor, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.viewer.userId, 'viewer')
      return project.id
    },
    { userId: P.owner.userId },
  )
  const at: string[] = []
  for (const gitRepositoryId of repositories) {
    w.clock.now += 61_000
    const res = await app.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/repositories`, { gitRepositoryId })
    expect(res.status).toBe(201)
    at.push(res.body.id)
  }
  return { projectId, at }
}

async function write(documentId: string, markdown: string): Promise<void> {
  w.clock.now += 61_000
  const out = await w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId, markdown, actorUserId: P.editor.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }), { userId: P.editor.userId })
  if (out.status !== 'changed') throw new Error(`not written: ${out.status}`)
  await runMaterializedHandlers(out.event, log.logger)
}

async function aDesign(projectId: string, markdown: string): Promise<string> {
  const res = await app.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'system_design', name: `design-${++n}`, title: `Design ${n}`, scope: 'service' })
  expect(res.status).toBe(201)
  await write(res.body.id, markdown)
  return res.body.id
}

/** "Check again" as a person presses it, then its job. */
async function checkAgain(documentId: string, via: WorldApp = app): Promise<Array<Error | null>> {
  w.clock.now += 61_000
  const res = await via.call(P.editor, 'POST', `${org()}/documents/${documentId}/links/check`)
  expect(res.status).toBe(202)
  return run(LINK_CHECK_JOB)
}

const links = async (documentId: string, who: Person = P.viewer) => {
  const out = await app.call(who, 'GET', `${org()}/documents/${documentId}/links`)
  expect(out.status).toBe(200)
  return DocumentLinkList.parse(out.body)
}
const statuses = (l: DocumentLinkList) => Object.fromEntries(l.items.filter((i) => i.kind === 'code').map((i) => [i.href.replace(/^#\[\[(?:file|folder):(.*)\]\]$/, '$1'), i.status]))
async function coverage(projectId: string, via: WorldApp = app): Promise<CodeCoverage> {
  w.clock.now += 61_000
  const res = await via.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/code-coverage`)
  expect(res.status).toBe(200)
  return CodeCoverage.parse(res.body)
}
const search = (projectId: string, repositoryId: string, q: string, via: WorldApp = app) => via.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/repositories/${repositoryId}/paths?q=${encodeURIComponent(q)}`)
const gitlabCalls = () => gitlab.requests.filter((r) => /\/repository\//.test(r))

const DESIGN = `# Shop

The code: #[[folder:src/billing]], #[[file:src/orders.ts]], [a line](../../src/orders.ts#L40), [past the end](../../src/orders.ts#L41-L42),
[a line of a folder](../../src/billing#L2), #[[file:src/nope.ts]], #[[folder:src/none]], [outside](../../../../etc/passwd),
#[[file:docs/ältere notiz.md]] and #[[file:node_modules/left-pad/index.js]].
`

describe('the same repository on GitHub, GitLab, Azure DevOps and Bitbucket', () => {
  test('link statuses, coverage, what is not counted, code folders and the path search are the same', async () => {
    const answers = {} as Record<Host, unknown[]>
    for (const host of ['github', 'gitlab', 'azure_devops', 'bitbucket'] as const) {
      const m = await aProject([git[host]])
      const doc = await aDesign(m.projectId, DESIGN)
      expect(await run(LINK_CHECK_JOB)).toEqual([null])
      const l = await links(doc)
      expect(l.check).toMatchObject({ error: null })
      const c = await coverage(m.projectId)
      const [repo] = c.repositories
      expect(repo!.provider).toBe(host === 'github' ? undefined : host)
      expect(repo!.commitSha).toMatch(/^[0-9a-f]{40}$/)
      const { repositoryId: _id, fullName, commitSha: _commit, provider: _provider, ...counts } = repo!
      expect(fullName).toBe(names[host])
      const left = []
      for (const g of repo!.leftOut!.groups) {
        const q = new URLSearchParams({ repositoryId: m.at[0]!, reason: g.reason, ...(g.label === null ? {} : { label: g.label }) })
        const res = await app.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/code-coverage/left-out?${q}`)
        expect(res.status).toBe(200)
        // the one difference: the lists of GitLab and Bitbucket do not tell the files' sizes
        left.push(CoverageLeftOutFiles.parse(res.body).items.map((i) => ({ path: i.path, sizeKnown: host === 'gitlab' || host === 'bitbucket' ? i.size === null : i.size !== null })))
      }
      const folders = await app.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/repositories/${m.at[0]}/code-rules`)
      const paths = []
      for (const q of ['inv', 'billing tax', 'notiz', 'zzz']) paths.push(RepositoryPathList.parse((await search(m.projectId, m.at[0]!, q)).body).items)
      answers[host] = [statuses(l), counts, c.totals, left, CodeRules.parse(folders.body).folders, paths]
    }
    expect(answers.gitlab).toEqual(answers.github)
    expect(answers.azure_devops).toEqual(answers.github)
    expect(answers.bitbucket).toEqual(answers.github)
    expect(answers.gitlab[0]).toMatchObject({ 'src/orders.ts': 'ok', '../../src/orders.ts#L40': 'ok', '../../src/orders.ts#L41-L42': 'missing', 'src/nope.ts': 'missing', 'docs/ältere notiz.md': 'ok' })
    expect(answers.gitlab[1]).toMatchObject({ files: 6, covered: 4, documents: 1, truncated: false, error: null })
  })

  test('the lists are read once for a commit: a second project, a restart and another person ask for the branch only', async () => {
    const m = await aProject([git.gitlab])
    await aDesign(m.projectId, DESIGN)
    sharedTrees.clear()
    const before = gitlabCalls().length
    expect(await run(LINK_CHECK_JOB)).toEqual([null])
    await coverage(m.projectId)
    await search(m.projectId, m.at[0]!, 'orders')
    const asked = gitlabCalls().slice(before)
    expect(asked.filter((r) => r.endsWith('/tree'))).toEqual([])
    expect(asked.filter((r) => r.includes('/branches/')).length).toBeLessThanOrEqual(2)
  })
})

describe('a project with both', () => {
  test('links into each are checked against it; the coverage shows both; a name of groups in groups is read whole', async () => {
    const m = await aProject([git.github, git.gitlab])
    const doc = await aDesign(m.projectId, `# Both\n\n#[[file:src/orders.ts]] #[[file:${GITLAB}//src/billing/tax.ts]] #[[file:${GITLAB}//src/orders.ts#L41]] #[[folder:${GITLAB}//src/none]]\n`)
    expect(await run(LINK_CHECK_JOB)).toEqual([null])
    const l = await links(doc)
    expect(statuses(l)).toEqual({ 'src/orders.ts': 'ok', [`${GITLAB}//src/billing/tax.ts`]: 'ok', [`${GITLAB}//src/orders.ts#L41`]: 'missing', [`${GITLAB}//src/none`]: 'missing' })
    const c = await coverage(m.projectId)
    expect(c.repositories.map((r) => [r.fullName, r.provider ?? 'github', r.files, r.covered, r.error])).toEqual([
      [GITHUB, 'github', 6, 1, null],
      [GITLAB, 'gitlab', 6, 2, null],
    ])
    expect(c.totals).toMatchObject({ files: 12, covered: 3 })
  })

  test('a feature with links into repositories on GitHub, GitLab, Azure DevOps and Bitbucket: each link is checked on its own server (epic RPO, #857)', async () => {
    const hosts = ['github', 'gitlab', 'azure_devops', 'bitbucket'] as const
    const m = await aProject(hosts.map((h) => git[h]))
    const made = await app.call(P.owner, 'POST', `${org()}/spec-projects/${m.projectId}/documents`, { kind: 'feature', name: `feature-${++n}`, title: 'Pay an invoice' })
    expect(made.status).toBe(201)
    // in each one a file with its line, a folder, a file that is not there and a line past the end
    const inEach = hosts.map((h) => `- ${h}: #[[file:${names[h]}//src/billing/invoice.ts#L12]] #[[folder:${names[h]}//src/billing]] #[[file:${names[h]}//src/billing/gone.ts]] #[[file:${names[h]}//src/billing/invoice.ts#L13]]`)
    await write(made.body.id, `# Pay an invoice\n\n## Overview\n\n${inEach.join('\n')}\n`)
    expect((await run(LINK_CHECK_JOB)).filter(Boolean)).toEqual([])

    const l = await links(made.body.id)
    expect(statuses(l)).toEqual(
      Object.fromEntries(
        hosts.flatMap((h) => [
          [`${names[h]}//src/billing/invoice.ts#L12`, 'ok'],
          [`${names[h]}//src/billing`, 'ok'],
          [`${names[h]}//src/billing/gone.ts`, 'missing'],
          [`${names[h]}//src/billing/invoice.ts#L13`, 'missing'],
        ]),
      ),
    )
    // each repository was read at a commit of its own, without a problem
    expect(l.items.map((i) => i.repository?.id)).toEqual(m.at.flatMap((id) => [id, id, id, id]))
    expect(l.items.filter((i) => !/^[0-9a-f]{40}$/.test(i.checkedCommitSha ?? ''))).toEqual([])
    expect(l.check).toMatchObject({ repositoryId: m.at[0], error: null })
    expect(l.check.others!.map((o) => [o.repositoryId, o.error]).sort()).toEqual(m.at.slice(1).map((id) => [id, null]).sort())
    // and its files count as covered there
    const c = await coverage(m.projectId)
    expect(c.repositories.map((r) => [r.fullName, r.covered, r.error])).toEqual(hosts.map((h) => [names[h], 2, null]))
  })

  test('a path that is missing in the GitHub repository is looked up in the GitLab one, with its groups in the suggestion', async () => {
    gitlab.commitFiles(GITLAB_PROJECT, 'main', { 'mobile/pay.ts': 'export {}\n' }, 'Pay on phones')
    const m = await aProject([git.github, git.gitlab])
    const doc = await aDesign(m.projectId, '# Pay\n\nThe code: #[[file:mobile/pay.ts]].\n')
    await run(LINK_CHECK_JOB)
    expect(statuses(await links(doc))).toEqual({ 'mobile/pay.ts': 'missing' })
    const res = await app.call(P.editor, 'POST', `${org()}/spec-projects/${m.projectId}/links/elsewhere`)
    expect(res.status).toBe(200)
    expect(LinksElsewhere.parse(res.body)).toMatchObject({ found: 1, notRead: [] })
    const suggestions = SuggestionList.parse((await app.call(P.viewer, 'GET', `${org()}/documents/${doc}/suggestions`)).body)
    expect(JSON.stringify(suggestions.items)).toContain(`${GITLAB}//mobile/pay.ts`)
    gitlab.commitFiles(GITLAB_PROJECT, 'main', { 'mobile/pay.ts': null }, 'Not yet')
  })

  test('RPL-4: the day the code of a folder was last changed is known for both hosts, and for GitLab without a GitHub App', async () => {
    const m = await aProject([git.github, git.gitlab])
    const asked = ['src/billing', `${GITLAB}//src/billing/`, `${GITLAB}//src/none`]
    const day = expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/)
    const env = coverageEnv(deps)
    expect(await projectLastChanges(env, A, m.projectId, asked)).toEqual([
      { path: 'src/billing', repository: GITHUB, changedAt: day },
      { path: `${GITLAB}//src/billing/`, repository: GITLAB, changedAt: day },
      { path: `${GITLAB}//src/none`, repository: null, changedAt: null },
    ])
    expect((await projectLastChanges({ ...env, githubConfigured: false }, A, m.projectId, asked)).map((l) => l.repository)).toEqual([GITLAB, GITLAB, null])
    // with the switch off nothing of GitLab is said
    expect((await projectLastChanges({ ...env, hostOn: (_org, provider) => provider !== 'gitlab' }, A, m.projectId, asked)).map((l) => l.repository)).toEqual([GITHUB, null, null])
  })

  test('without a GitHub App the GitLab repository is read all the same', async () => {
    const m = await aProject([git.gitlab])
    const doc = await aDesign(m.projectId, '# One\n\n#[[file:src/orders.ts]]\n')
    expect((await checkAgain(doc, noGitHub)).filter(Boolean)).toEqual([])
    expect((await search(m.projectId, m.at[0]!, 'orders', noGitHub)).status).toBe(200)
    expect((await coverage(m.projectId, noGitHub)).repositories[0]).toMatchObject({ files: 6, covered: 1, error: null })
    const mixed = await aProject([git.github, git.gitlab])
    expect((await coverage(mixed.projectId, noGitHub)).repositories.map((r) => r.error)).toEqual(['github_unavailable', null])
    expect((await search(mixed.projectId, mixed.at[0]!, 'orders', noGitHub)).status).toBe(503)
  })
})

describe('a push to the GitLab repository', () => {
  test('one comparison; the lines of a changed file are counted again; a moved file is suggested; another commit has its own list', async () => {
    const own = await gitlabRepository(9701, 'moves', 78, { 'src/a.ts': 'one\n'.repeat(5), 'src/old/name.ts': 'export const thing = 1\n'.repeat(20), 'README.md': '#\n' })
    const m = await aProject([own.gitRepositoryId])
    const doc = await aDesign(m.projectId, '# Moves\n\n[lines](../../src/a.ts#L5) and #[[file:src/old/name.ts]].\n')
    expect(await run(LINK_CHECK_JOB)).toEqual([null])
    expect(statuses(await links(doc))).toEqual({ '../../src/a.ts#L5': 'ok', 'src/old/name.ts': 'ok' })
    const before = gitlab.requests.length
    gitlab.commitFiles(9701, 'main', { 'src/a.ts': 'one\n'.repeat(3), 'src/old/name.ts': null, 'src/new/name.ts': 'export const thing = 1\n'.repeat(20) }, 'Move it')
    expect(await checkAgain(doc)).toEqual([null])
    const asked = gitlab.requests.slice(before).filter((r) => r.includes('/9701/repository/'))
    expect(asked.filter((r) => r.endsWith('/tree'))).toEqual([])
    expect(asked.filter((r) => r.endsWith('/compare')).length).toBeGreaterThan(0)
    expect(statuses(await links(doc))).toEqual({ '../../src/a.ts#L5': 'missing', 'src/old/name.ts': 'missing' })
    const suggestions = SuggestionList.parse((await app.call(P.viewer, 'GET', `${org()}/documents/${doc}/suggestions`)).body)
    expect(JSON.stringify(suggestions.items)).toContain('src/new/name.ts')
  })

  test('a change of the rule files alone is read, and changes what counts', async () => {
    const own = await gitlabRepository(9702, 'rules', 78, { 'src/a.ts': 'a\n', 'copied/lib.ts': 'b\n' })
    const m = await aProject([own.gitRepositoryId])
    expect((await coverage(m.projectId)).repositories[0]).toMatchObject({ files: 2 })
    gitlab.commitFiles(9702, 'main', { '.gitattributes': 'copied/** linguist-vendored\n' }, 'The library is copied')
    // the branch's head is kept 30 seconds by the real clock
    sharedTrees.clear()
    expect((await coverage(m.projectId)).repositories[0]).toMatchObject({ files: 1 })
  })
})

describe('a large repository', () => {
  test('the first list takes a while: the checks, the coverage and the search say so; when it is there the links are checked', async () => {
    const files = Object.fromEntries(Array.from({ length: 2300 }, (_, i) => [`src/part-${Math.floor(i / 100)}/f-${i}.ts`, `export const n = ${i}\n`]))
    const own = await gitlabRepository(9703, 'large', 78, files)
    const m = await aProject([own.gitRepositoryId])
    const doc = await aDesign(m.projectId, '# Large\n\n#[[file:src/part-22/f-2299.ts]] #[[file:src/part-0/none.ts]]\n')
    // not a failed job: nothing is tried again until the list is there
    expect(await run(LINK_CHECK_JOB)).toEqual([null])
    let l = await links(doc)
    expect(l.check).toMatchObject({ error: 'reading_files' })
    expect(statuses(l)).toEqual({ 'src/part-22/f-2299.ts': 'unchecked', 'src/part-0/none.ts': 'unchecked' })
    // GitLab limits the job: it goes on when the limit is over, and meanwhile nothing is asked
    gitlab.failNext(1, 429, { retryAfter: '120', path: /repository\/tree/ })
    const [limited] = await run(TREE_READ_JOB)
    expect(limited?.name).toBe('RetryJobAt')
    const asked = gitlabCalls().filter((r) => r.endsWith('/tree')).length
    expect((await coverage(m.projectId)).repositories[0]).toMatchObject({ files: null, error: 'reading_files', provider: 'gitlab' })
    const busy = await search(m.projectId, m.at[0]!, 'f-2299')
    expect(busy.status).toBe(503)
    expect(busy.body.error.details).toMatchObject({ reason: 'reading_files' })
    expect(Number(busy.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(gitlabCalls().filter((r) => r.endsWith('/tree'))).toHaveLength(asked)
    w.clock.now += 121_000
    expect((await run(TREE_READ_JOB)).filter(Boolean)).toEqual([])
    expect(await run(LINK_CHECK_JOB)).toEqual([null])
    l = await links(doc)
    expect(l.check).toMatchObject({ error: null })
    expect(statuses(l)).toEqual({ 'src/part-22/f-2299.ts': 'ok', 'src/part-0/none.ts': 'missing' })
    expect((await coverage(m.projectId)).repositories[0]).toMatchObject({ files: 2300, covered: 1, error: null })
    const found = RepositoryPathList.parse((await search(m.projectId, m.at[0]!, 'f-2299')).body)
    expect(found.items[0]).toMatchObject({ path: 'src/part-22/f-2299.ts' })
    // GitLab's own pages: 2,300 files and 24 folders, each page once
    expect(gitlabCalls().filter((r) => r.includes('/9703/') && r.endsWith('/tree'))).toHaveLength(24 + 1)
  })

  test('a comparison GitLab cut: never "nothing changed", never a wrong "missing"', async () => {
    const own = await gitlabRepository(9704, 'cut', 78, { 'src/a.ts': 'a\n', 'src/z.ts': 'z\n' })
    const m = await aProject([own.gitRepositoryId])
    const doc = await aDesign(m.projectId, '# Cut\n\n#[[file:src/z.ts]] #[[file:zz/late.ts]]\n')
    await run(LINK_CHECK_JOB)
    expect(statuses(await links(doc))).toEqual({ 'src/z.ts': 'ok', 'zz/late.ts': 'missing' })
    gitlab.set({ compareMaxFiles: 3 })
    try {
      gitlab.commitFiles(9704, 'main', { 'src/b.ts': 'b\n', 'src/c.ts': 'c\n', 'src/d.ts': 'd\n', 'src/z.ts': null, 'zz/late.ts': 'late\n' }, 'More than a comparison lists')
      expect(await checkAgain(doc)).toEqual([null])
      expect(statuses(await links(doc))).toEqual({ 'src/z.ts': 'missing', 'zz/late.ts': 'ok' })
    } finally {
      gitlab.set({ compareMaxFiles: 3000 })
    }
  })
})

describe('what GitLab refuses', () => {
  test('a limit, then no answer: every link keeps its status, the job tries again at the time GitLab said', async () => {
    const m = await aProject([git.gitlab])
    const doc = await aDesign(m.projectId, DESIGN)
    await run(LINK_CHECK_JOB)
    const known = statuses(await links(doc))
    gitlab.failNext(1, 429, { retryAfter: '90', path: /repository\/branches/ })
    const [limited] = await checkAgain(doc)
    expect(limited).toMatchObject({ name: 'RetryJobAt', retryAt: new Date(w.clock.now + 90_000) })
    let l = await links(doc)
    expect(statuses(l)).toEqual(known)
    expect(l.check).toMatchObject({ error: 'rate_limited' })
    gitlab.failNext(1, 503, { retryAfter: '20', path: /repository\/branches/ })
    const [busy] = await run(LINK_CHECK_JOB)
    expect(busy).toMatchObject({ name: 'RetryJobAt', retryAt: new Date(w.clock.now + 20_000) })
    l = await links(doc)
    expect(l.check).toMatchObject({ error: 'host_unavailable' })
    expect(statuses(l)).toEqual(known)
    expect(await run(LINK_CHECK_JOB)).toEqual([null])
    expect((await links(doc)).check).toMatchObject({ error: null })
  })

  test('a token without read_api names the scope; a revoked one says GitLab refuses it; no retry, no wrong "missing"', async () => {
    const own = await gitlabRepository(9705, 'scopes', 78, { 'src/a.ts': 'a\n' })
    const m = await aProject([own.gitRepositoryId])
    const doc = await aDesign(m.projectId, '# Scopes\n\n#[[file:src/a.ts]]\n')
    await run(LINK_CHECK_JOB)
    for (const [change, error, reason] of [
      [() => gitlab.addToken(own.token, { kind: 'project', targetId: 9705, scopes: ['read_repository'] }), 'missing_scope', 'missing_scope'],
      [() => gitlab.revoke(own.token), 'access_refused', 'gitlab_access_unavailable'],
    ] as const) {
      change()
      sharedTrees.clear()
      expect(await checkAgain(doc)).toEqual([null])
      const l = await links(doc)
      expect(l.check).toMatchObject({ error })
      expect(statuses(l)).toEqual({ 'src/a.ts': 'ok' })
      expect((await coverage(m.projectId)).repositories[0]).toMatchObject({ files: null, error })
      const res = await search(m.projectId, m.at[0]!, 'a')
      expect(res.status).toBe(409)
      expect(res.body.error.details).toMatchObject({ reason, ...(error === 'missing_scope' ? { scope: 'read_api' } : {}) })
      const folders = CodeRules.parse((await app.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/repositories/${m.at[0]}/code-rules`)).body)
      expect(folders).toMatchObject({ error, provider: 'gitlab', folders: [] })
    }
  })

  test('the kill switch off: nothing is asked of GitLab; GitHub goes on; on again, all as before', async () => {
    const m = await aProject([git.github, git.gitlab])
    await aDesign(m.projectId, `# Off\n\n#[[file:src/orders.ts]] #[[file:${GITLAB}//src/orders.ts]]\n`)
    await run(LINK_CHECK_JOB)
    const before = gitlab.requests.length
    expect((await coverage(m.projectId, off)).repositories.map((r) => [r.error, r.files])).toEqual([
      [null, 6],
      ['paused', null],
    ])
    const refused = await search(m.projectId, m.at[1]!, 'orders', off)
    expect(refused.status).toBe(409)
    expect(refused.body.error.details).toEqual({ reason: 'provider_not_supported' })
    expect((await search(m.projectId, m.at[0]!, 'orders', off)).status).toBe(200)
    expect(gitlab.requests.length).toBe(before)
    expect((await coverage(m.projectId)).repositories.map((r) => r.error)).toEqual([null, null])
  })

  test('another organisation, and a person signed out, get nothing of it', async () => {
    const m = await aProject([git.gitlab])
    expect((await app.call(P.outsider, 'GET', `${org()}/spec-projects/${m.projectId}/repositories/${m.at[0]}/paths?q=orders`)).status).toBe(404)
    expect((await app.call(null, 'GET', `${org()}/spec-projects/${m.projectId}/repositories/${m.at[0]}/paths?q=orders`)).status).toBe(401)
    expect((await app.call(P.outsider, 'GET', `${org()}/spec-projects/${m.projectId}/code-coverage`)).status).toBe(404)
    expect(token.startsWith('glpat-')).toBe(true)
  })
})
