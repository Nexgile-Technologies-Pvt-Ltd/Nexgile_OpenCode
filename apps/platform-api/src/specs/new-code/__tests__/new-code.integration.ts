/**
 * RPO-8 on PostgreSQL, OPS-01's fake GitHub and PLT-06's fake GitLab with real repositories: a push on the Git event bus,
 * its job, the rows, the routes and the notices. The same cases run on both hosts:
 *
 * - a push that adds a folder lists it with its commit; tests, generated files, texts and what a document links are not
 *   listed; a push told twice, out of order or after a pause of the switch is told right;
 * - a folder leaves the list when a document links it, when its files go and when a person leaves it out, and one that was
 *   left out stays out when files are added;
 * - moved files are not new, whatever their number; a forced push and the first push of a branch;
 * - a project whose documents link no code has no list, and nothing is read from its host;
 * - Link to a document writes the link: at once for an Editor, as a suggestion for a Commenter and in an approved document;
 * - the weekly summary and the notice about folders that wait.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { LinkedNewCode, NewCode, type NewCodeFolder } from '@nexgile/platform-client'
import { signAppJwt } from '../../../../../../infra/dev/fake-github/keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { createFakeGitLab, type FakeGitLab } from '../../../../test/fakes/fake-gitlab.ts'
import { createFakeNetwork } from '../../../../test/fakes/fake-network.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { newCodeFolder } from '../../../../test/helpers/new-code.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../../jobs/registry.ts'
import type { GitEvent } from '../../../modules/git/event-bus.ts'
import { pushKey } from '../../../modules/git/push.ts'
import { createGitTokenDeps } from '../../../modules/git/connections.ts'
import { createSpecsNotifier } from '../../../notifications/producers.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { MetricsRegistry } from '../../../observability/metrics.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { sharedTrees } from '../../design-docs/link-check.ts'
import { coverageEnv, treeReadDeps } from '../../design-docs/routes.ts'
import { rebuildDocumentLinks } from '../../design-docs/store.ts'
import { registerTreeReadJobs, TREE_READ_JOB } from '../../design-docs/tree-store.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { tellOfNewCode, type NoticesEnv } from '../notices.ts'
import { NEW_CODE_JOB, newCodeDedupeKey, registerNewCodeJobs, registerNewCodePushes, runNewCodeLook } from '../pushes.ts'

setDefaultTimeout(90_000)

type Host = 'github' | 'gitlab'
type Files = Record<string, string | null>
const GITHUB = 'octo-org/shop'
const GITLAB = 'acme/platform/shop'
const GITLAB_PROJECT = 9700
const HOSTS = ['github', 'gitlab'] as const

let gh: FakeGitHub
let gitlab: FakeGitLab
let w: OrgsWorld
let app: WorldApp
let off: WorldApp
let deps: AppDeps
let queue: JobQueue
let collab: CollabService
let stopPushes: () => void
let sctx: SpecsContext
let A = ''
let enabled = true
const P = {} as Record<'owner' | 'editor' | 'commenter' | 'viewer' | 'outsider', Person>
const git: Record<Host, string> = { github: '', gitlab: '' }
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const org = () => `/api/v1/orgs/${A}`

let ghToken = ''
/** One call of the fake GitHub's API as its App. */
async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (!ghToken) {
    const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
    ghToken = ((await (await fetch(`${gh.apiUrl}/app/installations/42/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })).json()) as { token: string }).token
  }
  const res = await fetch(`${gh.apiUrl}/repos/${GITHUB}${path}`, { method, headers: { authorization: `token ${ghToken}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (res.status >= 300) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`)
  return (await res.json()) as T
}

const headOf = async (host: Host): Promise<string> =>
  host === 'github' ? (await api<{ commit: { sha: string } }>('GET', '/branches/main')).commit.sha : Bun.spawnSync(['git', '-C', gitlab.repositoryPath(GITLAB_PROJECT), 'rev-parse', 'refs/heads/main']).stdout.toString().trim()

/** Commits files on main (null takes one away; none: no commit); `onto`: the commit main is moved to first, as a forced push does. */
async function commit(host: Host, files: Files, onto?: string): Promise<string> {
  if (host === 'gitlab') {
    if (onto) gitlab.resetBranch(GITLAB_PROJECT, 'main', onto)
    return Object.keys(files).length === 0 ? headOf(host) : gitlab.commitFiles(GITLAB_PROJECT, 'main', files, 'a push')
  }
  const parent = onto ?? (await headOf(host))
  let sha = parent
  if (Object.keys(files).length > 0) {
    const base = await api<{ tree: { sha: string } }>('GET', `/git/commits/${parent}`)
    const tree = await api<{ sha: string }>('POST', '/git/trees', { base_tree: base.tree.sha, tree: Object.entries(files).map(([path, content]) => (content === null ? { path, mode: '100644', type: 'blob', sha: null } : { path, mode: '100644', type: 'blob', content })) })
    sha = (await api<{ sha: string }>('POST', '/git/commits', { message: 'a push', tree: tree.sha, parents: [parent] })).sha
  }
  await api('PATCH', '/git/refs/heads/main', { sha, ...(onto ? { force: true } : {}) })
  return sha
}

let deliveries = 0
/** The host's event of a push, as its webhook brings it to the bus. */
const pushEvent = (host: Host, after: string, before: string | null, ref = 'refs/heads/main'): GitEvent =>
  ({
    provider: host,
    orgId: A,
    repositoryId: git[host],
    event: host === 'github' ? 'push' : 'Push Hook',
    action: null,
    deliveryId: `d-${++deliveries}`,
    payload: { ref, before: before ?? '0'.repeat(40), after, ...(host === 'github' ? { repository: { default_branch: 'main' } } : { object_kind: 'push', project: { default_branch: 'main' } }) },
  }) as unknown as GitEvent

const publish = (e: GitEvent) => deps.git.bus.publish(e)

/** Runs the queued jobs of a kind; what each failed with, or null. */
async function run(kind = NEW_CODE_JOB): Promise<Array<Error | null>> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  const out: Array<Error | null> = []
  for (const job of await queue.claim('new-code-test', [kind], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    const failed = await registry.get(job.kind)!.handler(job.payload, ctx).then(
      () => null,
      (err: unknown) => err as Error,
    )
    await (failed ? queue.fail(job.id, 'new-code-test', failed) : queue.complete(job.id, 'new-code-test'))
    out.push(failed)
  }
  return out
}

/** A push with its event and its jobs: the new head. */
async function push(host: Host, files: Files, onto?: string): Promise<string> {
  const before = await headOf(host)
  const after = await commit(host, files, onto)
  await publish(pushEvent(host, after, before))
  expect((await run()).filter(Boolean)).toEqual([])
  return after
}

beforeAll(async () => {
  const fixtures = testFixtures()
  fixtures.repositories = [{ fullName: GITHUB, id: 52_000, private: true, defaultBranch: 'main' }]
  fixtures.installations = [{ id: 42, account: 'octo-org', repositorySelection: 'selected', repositories: [GITHUB], users: ['octo-owner'] }]
  gh = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true })
  gitlab = createFakeGitLab({ baseUrl: 'https://gitlab.test' })
  gitlab.addGroup({ id: 77, fullPath: 'acme' })
  gitlab.addGroup({ id: 78, fullPath: 'acme/platform', parentId: 77 })
  gitlab.addProject({ id: GITLAB_PROJECT, path: 'shop', groupId: 78 })
  gitlab.seedRepository(GITLAB_PROJECT, { 'README.md': '# Shop\n' })
  const net = createFakeNetwork()
  net.route('gitlab.test', { addresses: ['93.184.215.14'], port: gitlab.port })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  const c = await twoOrgs(w, 'newcode')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.commenter = await w.signIn('newcode-commenter@a.test')
  await addMember(w, A, P.commenter, 'editor')
  P.outsider = c.members.B.owner
  const gitTokens = {
    ...createGitTokenDeps({ db: w.t.db, config: w.config, auditSink: w.deps.auditSink, logger: log.logger, keys: w.deps.keys, registry: new MetricsRegistry(), now: () => w.clock.now }),
    fetchRules: { resolve: net.resolve, fetch: net.fetch },
  }
  deps = { ...w.deps, gitTokens, logger: log.logger, now: () => w.clock.now }
  app = w.app({ deps: { gitTokens } })
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.new_code', { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  off = w.app({ deps: { gitTokens, flags } })
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)
  registerNewCodeJobs(registry, { env: () => coverageEnv(deps), enabled: () => enabled })
  registerTreeReadJobs(registry, treeReadDeps(deps))
  stopPushes = registerNewCodePushes({ bus: deps.git.bus, db: w.t.db, logger: log.logger, enabled: () => enabled })
  const collabConfig = { ...w.deps.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 }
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
  const token = `glpat-${randomBytes(15).toString('base64url')}`
  gitlab.addToken(token, { kind: 'project', targetId: GITLAB_PROJECT, scopes: ['read_api', 'read_repository'] })
  const connected = await app.call(P.owner, 'POST', `${org()}/git/connections`, { provider: 'gitlab', baseUrl: 'https://gitlab.test', token, label: 'shop' })
  expect(connected.status).toBe(201)
  git.gitlab = connected.body.repositories[0].id
}, 120_000)

afterAll(async () => {
  stopPushes?.()
  await collab?.close()
  gitlab?.stop()
  if (w) {
    const lines = [...log.lines, ...w.lines].join('\n')
    // no folder, no file and no reason in a log line
    for (const word of ['refunds', 'src/case-', 'made by another team']) expect(lines.includes(word)).toBe(false)
    await w.close()
  }
  await gh?.stop()
}, 60_000)

beforeEach(async () => {
  gh.clearFaults()
  gitlab.set({ compareMaxFiles: 1000, compareCollapseAfter: 100 })
  enabled = true
  sharedTrees.clear()
  // the pushes of this test are not looked at for the projects of earlier ones
  await w.t.admin`update spec_projects set archived_at = now() where org_id = ${A} and archived_at is null`
  await run()
  w.clock.now += 3_601_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

let n = 0
interface Scene {
  projectId: string
  /** The connections, in the order they were made. */
  at: string[]
  designId: string
  /** A folder of its own in the repository; `known` in it is linked by the design. */
  dir: string
}

/** A project connected to the repositories of `hosts`, with a system design that links `<dir>/known` unless told otherwise. */
async function scene(hosts: Host | readonly Host[], o: { links?: string } = {}): Promise<Scene> {
  const actor = { userId: P.owner.userId, source: 'person' as const }
  const projectId = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: 'New code', key: `NC${++n}`, description: 'RPO-8', visibility: 'private' })
      await putMember(tx, sctx, actor, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.viewer.userId, 'viewer')
      await putMember(tx, sctx, actor, project.id, P.commenter.userId, 'commenter')
      return project.id
    },
    { userId: P.owner.userId },
  )
  const at: string[] = []
  for (const host of [hosts].flat() as Host[]) {
    w.clock.now += 1_000
    const connection = await app.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/repositories`, { gitRepositoryId: git[host] })
    expect(connection.status).toBe(201)
    at.push(connection.body.id)
  }
  const dir = `src/case-${n}`
  // the folder is there, so what comes into it is a folder of its own
  for (const host of [hosts].flat() as Host[]) await commit(host, { [`${dir}/index.ts`]: code('index') })
  const designId = await aDesign(projectId, o.links ?? `#[[folder:${dir}/known]]`)
  return { projectId, at, designId, dir }
}

async function aDesign(projectId: string, links: string): Promise<string> {
  const res = await app.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'system_design', name: `design-${Bun.randomUUIDv7().slice(-8)}`, title: 'Refunds', scope: 'service' })
  expect(res.status).toBe(201)
  await write(res.body.id, `# Refunds\n\n${links}\n`)
  return res.body.id
}

/** The document's text and its stored links, as the co-editing service leaves them. */
async function write(documentId: string, markdown: string): Promise<void> {
  await applyServerChange(A, documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'api'))
  await storeLinks(documentId)
}
const storeLinks = (documentId: string) => w.t.db.withOrg(A, (tx) => rebuildDocumentLinks(tx, documentId), { userId: P.owner.userId })
const textOf = async (documentId: string): Promise<string> => ((await w.t.admin`select markdown as text from spec_documents where id = ${documentId}`)[0] as { text: string }).text

async function list(s: Pick<Scene, 'projectId'>, who = P.viewer, through = app): Promise<NewCode> {
  const res = await through.call(who, 'GET', `${org()}/spec-projects/${s.projectId}/new-code`)
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  return NewCode.parse(res.body)
}
/** `folder: file, file` of each folder, with paths inside the scene's own folder. */
const said = (s: Scene, folders: readonly NewCodeFolder[]) =>
  folders.map((f) => `${f.folder.replace(`${s.dir}/`, '')}: ${f.names.map((p) => p.slice(f.folder ? f.folder.length + 1 : 0)).join(', ')}${f.files > f.names.length ? ` +${f.files - f.names.length}` : ''}`)
const open = async (s: Scene) => said(s, (await list(s)).folders)
const change = (s: Scene, who: Person, folderId: string, what: 'leave-out' | 'put-back' | 'link', body?: unknown, through = app) =>
  through.call(who, 'POST', `${org()}/spec-projects/${s.projectId}/new-code/${folderId}/${what}`, body)

const code = (name: string) => `export const ${name.replace(/\W/g, '_')} = '${name}'\n`
/** `count` files of a folder. */
const some = (folder: string, count: number, text: (i: number) => string = (i) => code(`f${folder.length}_${i}`)): Files => Object.fromEntries(Array.from({ length: count }, (_, i) => [`${folder}/file-${String(i + 1).padStart(3, '0')}.ts`, text(i)]))
const requests = (host: Host): string[] => (host === 'github' ? gh.requests.map((r) => r.path) : gitlab.requests.map((r) => (typeof r === 'string' ? r : (r as { path: string }).path)))

describe.each([...HOSTS])('pushes on %s', (host) => {
  test('a push that adds a folder lists it with its commit; tests, generated files, texts and linked folders are not listed', async () => {
    const s = await scene(host)
    const head = await push(host, {
      ...some(`${s.dir}/refunds`, 8),
      [`${s.dir}/refunds/__tests__/refund.test.ts`]: code('t'),
      [`${s.dir}/refunds/refund.spec.ts`]: code('t2'),
      [`${s.dir}/refunds/README.md`]: '# Refunds\n',
      [`${s.dir}/refunds/config.json`]: '{}\n',
      [`${s.dir}/refunds/node_modules/left-pad/index.js`]: 'module.exports = 1\n',
      [`${s.dir}/refunds/dist/bundle.min.js`]: 'x\n',
      [`${s.dir}/known/more.ts`]: code('more'),
      [`${s.dir}/known/deep/er/still.ts`]: code('still'),
    })
    const now = await list(s)
    expect(now).toMatchObject({ state: 'ready', more: 0, leftOut: [], settings: { weekly: true, alert: null } })
    expect(now.folders).toEqual([
      {
        id: expect.any(String),
        repositoryId: s.at[0]!,
        repository: host === 'github' ? GITHUB : GITLAB,
        provider: host,
        folder: `${s.dir}/refunds`,
        files: 8,
        names: Object.keys(some(`${s.dir}/refunds`, 8)),
        firstCommit: head,
        commitUrl: host === 'github' ? `${gh.webUrl}/${GITHUB}/commit/${head}` : `https://gitlab.test/${GITLAB}/-/commit/${head}`,
        firstSeenAt: new Date(w.clock.now).toISOString(),
        lastAddedAt: new Date(w.clock.now).toISOString(),
        leftOut: null,
      },
    ])

    // the next push of the folder joins it: the first commit and its age stay
    w.clock.now += 86_400_000
    const later = await push(host, { [`${s.dir}/refunds/late/fees.ts`]: code('fees'), [`${s.dir}/refunds/file-001.ts`]: null })
    expect(later).not.toBe(head)
    const [folder] = (await list(s)).folders
    expect(folder).toMatchObject({ files: 8, firstCommit: head, lastAddedAt: new Date(w.clock.now).toISOString() })
    expect(folder!.names).toContain(`${s.dir}/refunds/late/fees.ts`)
    expect(folder!.names).not.toContain(`${s.dir}/refunds/file-001.ts`)
    expect(Date.parse(folder!.firstSeenAt)).toBeLessThan(Date.parse(folder!.lastAddedAt))

    // the folder goes from the branch, and from the list
    await push(host, { ...Object.fromEntries(Object.keys(some(`${s.dir}/refunds`, 8)).slice(1).map((p) => [p, null])), [`${s.dir}/refunds/late/fees.ts`]: null })
    expect(await open(s)).toEqual([])
    expect((await w.t.admin`select count(*)::int as n from uncovered_code where project_id = ${s.projectId}`)[0]).toEqual({ n: 0 })
  })

  test('a push told twice, pushes told in another order and one that was never told: the list is what the branch has', async () => {
    const s = await scene(host)
    const start = await headOf(host)
    const one = await commit(host, { [`${s.dir}/a/one.ts`]: code('one') })
    const two = await commit(host, { [`${s.dir}/b/two.ts`]: code('two') })
    const three = await commit(host, { [`${s.dir}/c/three.ts`]: code('three') })
    // the newest first, then the oldest; the one between never came
    const newest = pushEvent(host, three, two)
    await publish(newest)
    await publish(newest)
    expect(await run()).toEqual([null])
    await publish(pushEvent(host, one, start))
    expect(await run()).toEqual([null])
    // the first look starts at the push it was told of: what came before it is not new to this project
    expect(await open(s)).toEqual(['c: three.ts'])

    // from then on each look starts where the last one ended, so a push whose message is lost is told with the next one
    await commit(host, { [`${s.dir}/d/four.ts`]: code('four') })
    await push(host, { [`${s.dir}/e/five.ts`]: code('five') })
    expect((await open(s)).sort()).toEqual(['c: three.ts', 'd: four.ts', 'e: five.ts'])
    // and the same job once more changes nothing
    const rows = async () => w.t.admin`select folder, files, first_commit, first_seen_at, last_added_at from uncovered_code where project_id = ${s.projectId} order by folder`
    const before = await rows()
    await runNewCodeLook({ enabled: () => true, env: () => coverageEnv(deps) }, { orgId: A, projectId: s.projectId, repositoryId: s.at[0]!, commit: three, before: two })
    expect(await rows()).toEqual(before)
  })

  test('two looks at once write each folder once', async () => {
    const s = await scene(host)
    const before = await headOf(host)
    const after = await commit(host, some(`${s.dir}/refunds`, 3))
    const input = { orgId: A, projectId: s.projectId, repositoryId: s.at[0]!, commit: after, before }
    await Promise.all(Array.from({ length: 4 }, () => runNewCodeLook({ enabled: () => true, env: () => coverageEnv(deps) }, input)))
    expect(await open(s)).toEqual(['refunds: file-001.ts, file-002.ts, file-003.ts'])
  })

  test('a list of files that the host cut: a file that is not on it is code by its name, one without an ending is not told (CIX-6)', async () => {
    const s = await scene(host)
    const before = await headOf(host)
    const after = await commit(host, { [`${s.dir}/refunds/a.ts`]: code('a'), [`${s.dir}/refunds/PAYROLL`]: '       IDENTIFICATION DIVISION.\n' })
    sharedTrees.putTree({ repositoryId: s.at[0]!, commitSha: after, files: new Map(), folders: new Set(), truncated: true })
    await runNewCodeLook({ enabled: () => true, env: () => coverageEnv(deps) }, { orgId: A, projectId: s.projectId, repositoryId: s.at[0]!, commit: after, before })
    // an empty list has no folders to put the file under
    expect(await open(s)).toEqual([`src: ${s.dir.slice('src/'.length)}/refunds/a.ts`])
  })

  test('500 files that move are not new, and a listed folder that moves keeps its commit and its age', async () => {
    const s = await scene(host)
    // 300 files is all GitHub's comparison names, and GitLab's is cut as well: the two lists of files tell. GitLab's list
    // of the commit before was never read here, as for a project that was connected a moment ago
    gitlab.set({ compareMaxFiles: 100, compareCollapseAfter: 50 })
    await commit(host, some(`${s.dir}/old/place`, 500, (i) => code(`moved_${s.dir}_${i}`)))
    await push(host, {
      ...Object.fromEntries(Object.keys(some(`${s.dir}/old/place`, 500)).map((p) => [p, null])),
      ...some(`${s.dir}/new/home`, 500, (i) => code(`moved_${s.dir}_${i}`)),
      [`${s.dir}/refunds/really-new.ts`]: code('really_new'),
    })
    expect(await open(s)).toEqual(['refunds: really-new.ts'])
    const [first] = (await list(s)).folders
    const about = log.lines.map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l.event === 'specs.new_code.looked').at(-1)!
    expect(about).toMatchObject({ project_id: s.projectId, result: 'looked', added: 1, moved: 500 })

    // a listed folder moves, one of its files changed on the way
    w.clock.now += 3_600_000
    await push(host, { [`${s.dir}/refunds/really-new.ts`]: null, [`${s.dir}/money/back/really-new.ts`]: code('really_new') })
    const [moved] = (await list(s)).folders
    expect(said(s, [moved!])).toEqual(['money: back/really-new.ts'])
    expect(moved).toMatchObject({ firstCommit: first!.firstCommit, firstSeenAt: first!.firstSeenAt })

    // moved into a folder a document links, it is covered
    await push(host, { [`${s.dir}/money/back/really-new.ts`]: null, [`${s.dir}/known/really-new.ts`]: code('really_new') })
    expect(await open(s)).toEqual([])
  })

  test('a forced push: what came with it is listed, what it took away goes; back to an earlier commit, the list is as it was', async () => {
    const s = await scene(host)
    const start = await headOf(host)
    const first = await push(host, { [`${s.dir}/mine/one.ts`]: code('one') })
    expect(await open(s)).toEqual(['mine: one.ts'])
    // the branch is rewritten: another commit on the old start
    await push(host, { [`${s.dir}/theirs/two.ts`]: code('two') }, start)
    expect(await open(s)).toEqual(['theirs: two.ts'])
    // and set back to the commit it had
    await push(host, {}, first)
    expect(await open(s)).toEqual(['mine: one.ts'])
    await push(host, {}, start)
    expect(await open(s)).toEqual([])
  })

  test('the first push of a branch lists nothing; other branches, tags and deletions are not looked at', async () => {
    const s = await scene(host)
    const before = await headOf(host)
    const head = await commit(host, { [`${s.dir}/there/already.ts`]: code('already') })
    for (const e of [pushEvent(host, head, before, 'refs/heads/feature/x'), pushEvent(host, head, null, 'refs/tags/v1'), pushEvent(host, '0'.repeat(40), before)]) await publish(e)
    expect(await run()).toEqual([])
    await publish(pushEvent(host, head, null))
    expect(await run()).toEqual([null])
    expect(await list(s)).toMatchObject({ state: 'ready', folders: [] })
    // from here on, new is new
    await push(host, { [`${s.dir}/after/it.ts`]: code('it') })
    expect(await open(s)).toEqual(['after: it.ts'])
  })

  test('without a code link there is no list and nothing is read; the first link starts it', async () => {
    const s = await scene(host, { links: 'Nothing is linked here yet, only https://example.com/x.' })
    const at = requests(host).length
    const before = await headOf(host)
    const head = await commit(host, some(`${s.dir}/refunds`, 3))
    const asked = requests(host).length
    await publish(pushEvent(host, head, before))
    expect(await run()).toEqual([null])
    expect(requests(host).length).toBe(asked)
    expect(at).toBeLessThanOrEqual(asked)
    expect(await list(s)).toMatchObject({ state: 'no_links', folders: [], leftOut: [] })

    await write(s.designId, `# Refunds\n\n#[[folder:${s.dir}/known]]\n`)
    expect(await list(s)).toMatchObject({ state: 'ready', folders: [] })
    await push(host, { [`${s.dir}/fees/late.ts`]: code('late') })
    expect(await open(s)).toEqual(['fees: late.ts'])

    // the last link goes: no list any more, and the next push forgets the rows
    await write(s.designId, '# Refunds\n\nWritten again.\n')
    expect(await list(s)).toMatchObject({ state: 'no_links', folders: [] })
    await push(host, { [`${s.dir}/fees/later.ts`]: code('later') })
    expect((await w.t.admin`select count(*)::int as n from uncovered_code where project_id = ${s.projectId}`)[0]).toEqual({ n: 0 })
  })

  test('the switches: nothing is queued or looked at while one is off, and the next push brings in what came meanwhile', async () => {
    const s = await scene(host)
    await push(host, { [`${s.dir}/a/one.ts`]: code('one') })
    enabled = false
    const before = await headOf(host)
    const head = await commit(host, { [`${s.dir}/b/two.ts`]: code('two') })
    await publish(pushEvent(host, head, before))
    expect(await run()).toEqual([])
    // a look that was queued before does nothing
    await runNewCodeLook({ enabled: () => false, env: () => coverageEnv(deps) }, { orgId: A, projectId: s.projectId, repositoryId: s.at[0]!, commit: head, before })
    enabled = true
    expect(await open(s)).toEqual(['a: one.ts'])

    const hidden = await list(s, P.viewer, off)
    expect(hidden).toMatchObject({ state: 'off', folders: [], leftOut: [] })
    const [folder] = (await list(s)).folders
    for (const [what, body] of [['leave-out', { reason: 'x' }], ['put-back', undefined], ['link', { documentId: s.designId }]] as const) {
      const res = await change(s, P.editor, folder!.id, what, body, off)
      expect([res.status, res.body.error?.code]).toEqual([403, 'feature_disabled'])
    }
    expect((await off.call(P.owner, 'PUT', `${org()}/spec-projects/${s.projectId}/new-code/settings`, { weekly: false, alert: null })).body.error?.code).toBe('feature_disabled')

    await push(host, { [`${s.dir}/c/three.ts`]: code('three') })
    expect((await open(s)).sort()).toEqual(['a: one.ts', 'b: two.ts', 'c: three.ts'])
  })

  test('a project whose system was switched off: no push is looked at and its host is asked nothing; opened again, the next push brings in what came meanwhile', async () => {
    const s = await scene(host)
    await push(host, { [`${s.dir}/a/one.ts`]: code('one') })
    const before = await headOf(host)
    const open = await switchOff(w.t.admin, A, s.projectId)
    const head = await commit(host, { [`${s.dir}/b/two.ts`]: code('two') })
    const asked = requests(host).length
    await publish(pushEvent(host, head, before))
    expect(await run()).toEqual([])
    // a look that was queued before that day
    await runNewCodeLook({ enabled: () => true, env: () => coverageEnv(deps) }, { orgId: A, projectId: s.projectId, repositoryId: s.at[0]!, commit: head, before })
    expect(requests(host).length).toBe(asked)
    expect(said(s, (await list(s)).folders)).toEqual(['a: one.ts'])
    await open()
    await push(host, { [`${s.dir}/c/three.ts`]: code('three') })
    expect(said(s, (await list(s)).folders).sort()).toEqual(['a: one.ts', 'b: two.ts', 'c: three.ts'])
  })

  test('a host that does not answer is asked again, one that limits calls when it says; nothing is lost', async () => {
    const s = await scene(host)
    const before = await headOf(host)
    const head = await commit(host, { [`${s.dir}/a/one.ts`]: code('one') })
    await publish(pushEvent(host, head, before))
    if (host === 'github') gh.fault({ path: /\/branches\/main/, status: 500 })
    else gitlab.failNext(1, 429, { retryAfter: '120', path: /repository\/branches/ })
    const [failed] = await run()
    expect(failed).toBeInstanceOf(Error)
    if (host === 'gitlab') expect(failed).toBeInstanceOf(RetryJobAt)
    expect(await open(s)).toEqual([])
    gh.clearFaults()
    w.clock.now += 180_000
    expect(await run()).toEqual([null])
    expect(await open(s)).toEqual(['a: one.ts'])
  })
})

describe('what people do with a folder', () => {
  test('left out with a reason it stays out when files are added, everyone sees who and why, and put back it has them all', async () => {
    const s = await scene('github')
    await push('github', some(`${s.dir}/refunds`, 2))
    const [folder] = (await list(s)).folders
    const id = folder!.id
    // a Viewer and a Commenter may not, an outsider does not see it, and a reason is needed
    expect((await change(s, P.viewer, id, 'leave-out', { reason: 'x' })).status).toBe(403)
    expect((await change(s, P.commenter, id, 'leave-out', { reason: 'x' })).status).toBe(403)
    expect((await change(s, P.outsider, id, 'leave-out', { reason: 'x' })).status).toBe(404)
    for (const reason of ['', '   ', 'x'.repeat(501), undefined]) expect((await change(s, P.editor, id, 'leave-out', { reason })).status).toBe(400)
    const out = await change(s, P.editor, id, 'leave-out', { reason: '  Made by another team, 日本語 🧾  ' })
    expect(out.status).toBe(200)
    expect(NewCode.parse(out.body)).toMatchObject({ folders: [], leftOut: [{ id, files: 2, leftOut: { reason: 'Made by another team, 日本語 🧾', at: new Date(w.clock.now).toISOString(), by: expect.any(String) } }] })
    // a second person at the same time: the first reason stays
    const second = NewCode.parse((await change(s, P.owner, id, 'leave-out', { reason: 'Another reason' })).body)
    expect(second.leftOut[0]!.leftOut!.reason).toBe('Made by another team, 日本語 🧾')

    await push('github', { [`${s.dir}/refunds/late/more.ts`]: code('more') })
    const later = await list(s)
    expect(later.folders).toEqual([])
    expect(later.leftOut).toMatchObject([{ id, files: 3 }])

    // even when all its files go, the choice is kept for the folder
    const files = [...Object.keys(some(`${s.dir}/refunds`, 2)), `${s.dir}/refunds/late/more.ts`]
    await push('github', Object.fromEntries(files.map((p) => [p, null])))
    expect((await list(s)).leftOut).toMatchObject([{ id, files: 0, names: [] }])
    await push('github', { [`${s.dir}/refunds/again.ts`]: code('again') })
    expect((await list(s)).folders).toEqual([])

    const back = await change(s, P.editor, id, 'put-back')
    expect(back.status).toBe(200)
    expect(said(s, NewCode.parse(back.body).folders)).toEqual(['refunds: again.ts'])
    expect((await change(s, P.editor, id, 'put-back')).status).toBe(200)

    const events = (await w.t.admin`select verb, object_id as "objectId", data from spec_activity where project_id = ${s.projectId} and verb like 'specs.new_code.%' order by at, id`) as Array<{ verb: string; objectId: string; data: Record<string, unknown> }>
    expect(events).toEqual([
      { verb: 'specs.new_code.left_out', objectId: s.at[0]!, data: { project_id: s.projectId, folder_id: id, files: 2 } },
      { verb: 'specs.new_code.put_back', objectId: s.at[0]!, data: { project_id: s.projectId, folder_id: id, files: 1 } },
    ])
  })

  test('an Editor links it to a document: the link stands at its end, and the folder is off the list at once and after the next push', async () => {
    const s = await scene('github')
    await push('github', { ...some(`${s.dir}/refunds`, 2), [`${s.dir}/fees/late.ts`]: code('late') })
    const refunds = (await list(s)).folders.find((f) => f.folder.endsWith('/refunds'))!
    expect((await change(s, P.viewer, refunds.id, 'link', { documentId: s.designId })).status).toBe(403)
    const res = await change(s, P.editor, refunds.id, 'link', { documentId: s.designId })
    expect([res.status, res.body?.error ?? null]).toEqual([200, null])
    const linked = LinkedNewCode.parse(res.body)
    expect(linked).toMatchObject({ result: 'linked', documentId: s.designId })
    expect(said(s, linked.newCode.folders)).toEqual(['fees: late.ts'])
    expect(await textOf(s.designId)).toBe(`# Refunds\n\n#[[folder:${s.dir}/known]]\n\n#[[folder:${s.dir}/refunds]]`)
    await storeLinks(s.designId)
    expect(await open(s)).toEqual(['fees: late.ts'])
    // pressed twice: nothing is left to link
    const again = await change(s, P.editor, refunds.id, 'link', { documentId: s.designId })
    expect([again.status, again.body.error?.details?.reason]).toEqual([409, 'nothing_new'])

    // the next push takes the row away, and a new file there is covered
    await push('github', { [`${s.dir}/refunds/more.ts`]: code('more') })
    expect(await open(s)).toEqual(['fees: late.ts'])
    expect((await change(s, P.editor, refunds.id, 'link', { documentId: s.designId })).status).toBe(404)
    // the link is taken out of the document: only what comes from now on is new
    await write(s.designId, `# Refunds\n\n#[[folder:${s.dir}/known]]\n`)
    await push('github', { [`${s.dir}/refunds/yet-more.ts`]: code('yet') })
    expect((await open(s)).sort()).toEqual(['fees: late.ts', 'refunds: yet-more.ts'])
  })

  test('for a Commenter, and in an approved document, the link waits as a suggestion and the folder stays until it is accepted', async () => {
    const s = await scene('gitlab')
    await push('gitlab', some(`${s.dir}/refunds`, 2))
    const [folder] = (await list(s)).folders
    const res = await change(s, P.commenter, folder!.id, 'link', { documentId: s.designId })
    const linked = LinkedNewCode.parse(res.body)
    expect(linked).toMatchObject({ result: 'suggested' })
    expect(linked.newCode.folders.length).toBe(1)
    expect(await textOf(s.designId)).not.toContain('refunds')
    const accepted = await app.call(P.editor, 'POST', `${org()}/suggestions/${linked.suggestionId}/accept`, {})
    expect(accepted.status).toBe(200)
    await storeLinks(s.designId)
    expect(await open(s)).toEqual([])

    const other = await aDesign(s.projectId, 'The fees.')
    await push('gitlab', { [`${s.dir}/fees/late.ts`]: code('late') })
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${other}`
    const [fees] = (await list(s)).folders
    const waits = LinkedNewCode.parse((await change(s, P.owner, fees!.id, 'link', { documentId: other })).body)
    expect(waits.result).toBe('suggested')
    expect((await w.t.admin`select lock from spec_documents where id = ${other}`)[0]).toEqual({ lock: 'approved' })
  })

  test('a link that waits already is not suggested twice, and an Editor who links the folder accepts it (#1310)', async () => {
    const s = await scene('github')
    await push('github', some(`${s.dir}/refunds`, 2))
    const [folder] = (await list(s)).folders
    const link = async (person: typeof P.commenter) => LinkedNewCode.parse((await change(s, person, folder!.id, 'link', { documentId: s.designId })).body)
    const first = await link(P.commenter)
    expect(await link(P.commenter)).toMatchObject({ result: 'suggested', suggestionId: first.suggestionId })
    expect(await link(P.editor)).toMatchObject({ result: 'linked', suggestionId: first.suggestionId, newCode: { folders: [] } })
    const kept = (await w.t.admin`select status from spec_suggestions where document_id = ${s.designId}`) as Array<{ status: string }>
    expect(kept).toEqual([{ status: 'accepted' }])
    expect((await textOf(s.designId)).match(/refunds]]/g)?.length).toBe(1)
  })

  test('one that was rejected does not count: the link is written anew (#1310)', async () => {
    const s = await scene('github')
    await push('github', some(`${s.dir}/refunds`, 2))
    const [folder] = (await list(s)).folders
    const first = LinkedNewCode.parse((await change(s, P.commenter, folder!.id, 'link', { documentId: s.designId })).body)
    expect((await app.call(P.editor, 'POST', `${org()}/suggestions/${first.suggestionId}/reject`, {})).status).toBe(200)
    const again = LinkedNewCode.parse((await change(s, P.commenter, folder!.id, 'link', { documentId: s.designId })).body)
    expect(again.result).toBe('suggested')
    expect(again.suggestionId).not.toBe(first.suggestionId)
  })

  test('a folder of another repository gets its name in the link; files at the root are linked one by one', async () => {
    const s = await scene(['github', 'gitlab'])
    await push('gitlab', { [`${s.dir}/mobile/pay.ts`]: code('pay'), [`root-${n}-a.ts`]: code('ra'), [`root-${n}-b.ts`]: code('rb') })
    const folders = (await list(s)).folders
    expect(folders.map((f) => [f.folder, f.repository, f.files]).sort()).toEqual([
      ['', GITLAB, 2],
      [`${s.dir}/mobile`, GITLAB, 1],
    ])
    for (const f of folders) expect(LinkedNewCode.parse((await change(s, P.editor, f.id, 'link', { documentId: s.designId })).body).result).toBe('linked')
    const text = await textOf(s.designId)
    expect(text).toContain(`#[[folder:${GITLAB}//${s.dir}/mobile]]`)
    expect(text).toContain(`#[[file:${GITLAB}//root-${n}-a.ts]], #[[file:${GITLAB}//root-${n}-b.ts]]`)
    await storeLinks(s.designId)
    expect(await open(s)).toEqual([])
  })

  test('a document that is no system design of the project, or is gone, is refused; so is a folder whose name is no link', async () => {
    const s = await scene('github')
    const other = await scene('github')
    await push('github', { [`${s.dir}/refunds/a.ts`]: code('a'), [`${s.dir}/odd]]name/b.ts`]: code('b') })
    const folders = (await list(s)).folders
    const refunds = folders.find((f) => f.folder.endsWith('/refunds'))!
    const odd = folders.find((f) => f.folder.endsWith('odd]]name'))!
    const steering = await app.call(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/documents`, { kind: 'steering', name: 'tech', title: 'Tech' })
    expect(steering.status).toBe(201)
    for (const documentId of [other.designId, steering.body.id, crypto.randomUUID()]) expect((await change(s, P.editor, refunds.id, 'link', { documentId })).status).toBe(404)
    const no = await change(s, P.editor, odd.id, 'link', { documentId: s.designId })
    expect([no.status, no.body.error?.details?.reason]).toEqual([409, 'not_linkable'])
    // the folder of one project is no folder of another
    expect((await change(other, P.editor, refunds.id, 'link', { documentId: other.designId })).status).toBe(404)
    expect((await change(other, P.editor, refunds.id, 'leave-out', { reason: 'x' })).status).toBe(404)
    await app.call(P.owner, 'DELETE', `${org()}/documents/${s.designId}`)
    expect((await change(s, P.editor, refunds.id, 'link', { documentId: s.designId })).status).toBe(404)
  })

  test('who sees the list: every role of the project, nobody else', async () => {
    const s = await scene('github')
    await push('github', { [`${s.dir}/refunds/a.ts`]: code('a') })
    for (const who of [P.owner, P.editor, P.commenter, P.viewer]) expect((await list(s, who)).folders.length).toBe(1)
    const path = `${org()}/spec-projects/${s.projectId}/new-code`
    expect((await app.call(P.outsider, 'GET', path)).status).toBe(404)
    expect((await app.call(null, 'GET', path)).status).toBe(401)
    // an imported database (DBR-1.2) is no code of the project: one with nothing else has no list, not an empty one
    const [{ name }] = (await w.t.admin`select r.full_name as name from spec_project_repositories c join repositories r on r.id = c.git_repository_id where c.id = ${s.at[0]!}`) as [{ name: string }]
    const as = (provider: string, fullName: string) => w.t.admin`update repositories set provider = ${provider}, full_name = ${fullName} where id = (select git_repository_id from spec_project_repositories where id = ${s.at[0]!})`
    await as('import', 'database/new-code')
    expect(await list(s)).toMatchObject({ state: 'no_repository', folders: [] })
    // code that was uploaded (RPO-17) is; its commits have no page
    await as('import', 'upload/new-code')
    expect(await list(s)).toMatchObject({ state: 'ready', folders: [{ provider: 'import', repository: 'upload/new-code', commitUrl: null }] })
    await as('github', name)
    // its repository is not connected any more: its rows go with the connection
    expect((await app.call(P.owner, 'DELETE', `${org()}/spec-projects/${s.projectId}/repositories/${s.at[0]!}`)).status).toBeLessThan(300)
    expect(await list(s)).toMatchObject({ state: 'no_repository', folders: [] })
  })
})

describe('the notices', () => {
  const DAY = 86_400_000
  /** The notices' own clock: people's sessions do not live for weeks. */
  let at = 0
  let monday = 0
  beforeEach(() => {
    const next = new Date(w.clock.now + 2 * DAY)
    next.setUTCDate(next.getUTCDate() + ((8 - next.getUTCDay()) % 7))
    monday = next.setUTCHours(8, 0, 0, 0)
    at = monday
  })
  const env = (): NoticesEnv => ({ db: w.t.db, now: () => at, notifier: createSpecsNotifier(deps.notifier), logger: log.logger, enabled: () => enabled })
  const tell = async (when: number) => {
    at = when
    expect(await tellOfNewCode(env())).toMatchObject({ failed: 0 })
  }
  const told = async (s: Scene) =>
    (await w.t.admin`select type, user_id as "userId", payload from notifications where payload->>'projectId' = ${s.projectId} order by created_at, id`) as Array<{ type: string; userId: string; payload: Record<string, unknown> }>
  const settings = (s: Scene, who: Person, body: unknown) => app.call(who, 'PUT', `${org()}/spec-projects/${s.projectId}/new-code/settings`, body)
  /** A folder that came at `when`, as a look leaves it. */
  const came = (s: Scene, folder: string, count: number, when: number, leftOut = false) =>
    w.t.db.withOrg(
      A,
      (tx) => newCodeFolder(tx, { projectId: s.projectId, repositoryId: s.at[0]!, folder: `${s.dir}/${folder}`, files: Object.keys(some(`${s.dir}/${folder}`, count)), now: when, ...(leftOut ? { leftOut: { by: P.owner.userId, reason: 'x' } } : {}) }),
      { userId: P.owner.userId },
    )

  test('on Mondays from six the Owners hear how much is new since the last summary, once, and not when nothing is', async () => {
    const s = await scene('github')
    await came(s, 'refunds', 3, monday - 3 * DAY)
    await came(s, 'fees', 1, monday - 2 * DAY)
    await came(s, 'left', 1, monday - 2 * DAY, true)
    await tell(monday - DAY)
    await tell(monday - 3 * 3_600_000)
    expect(await told(s)).toEqual([])
    await tell(monday)
    const first = { type: 'specs.new_code.weekly', userId: P.owner.userId, payload: { projectId: s.projectId, projectKey: `NC${n}`, fresh: 2, folders: 2 } }
    expect(await told(s)).toEqual([first])
    // later the same day, with something new: nobody is told twice in a day
    await came(s, 'more', 1, monday + 1_800_000)
    await tell(monday + 3_600_000)
    expect(await told(s)).toEqual([first])
    // a week later that folder is the new one, and a week without anything new says nothing
    await tell(monday + 7 * DAY)
    expect((await told(s)).slice(1)).toEqual([{ ...first, payload: { ...first.payload, fresh: 1, folders: 3 } }])
    await tell(monday + 14 * DAY)
    expect((await told(s)).length).toBe(2)
  })

  test('two workers at once: one summary', async () => {
    const s = await scene('github')
    await came(s, 'refunds', 3, monday - DAY)
    at = monday
    await Promise.all([tellOfNewCode(env()), tellOfNewCode(env()), tellOfNewCode(env())])
    expect((await told(s)).length).toBe(1)
  })

  test('no summary for what a document links by now, for a project without code links, with the setting or the switch off', async () => {
    const covered = await scene('github')
    await came(covered, 'refunds', 1, monday - DAY)
    await write(covered.designId, `# Refunds\n\n#[[folder:${covered.dir}]]\n`)
    const unlinked = await scene('github', { links: 'No link.' })
    await came(unlinked, 'refunds', 1, monday - DAY)
    const quiet = await scene('github')
    await came(quiet, 'refunds', 1, w.clock.now - DAY)
    expect((await settings(quiet, P.editor, { weekly: false, alert: null })).status).toBe(403)
    expect((await settings(quiet, P.owner, { weekly: false, alert: null })).body).toEqual({ weekly: false, alert: null })
    const switched = await scene('github')
    await came(switched, 'refunds', 1, monday - DAY)
    enabled = false
    await tell(monday)
    expect(await told(switched)).toEqual([])
    enabled = true
    await tell(monday + 3_600_000)
    for (const s of [covered, unlinked, quiet]) expect(await told(s)).toEqual([])
    expect((await told(switched)).length).toBe(1)
    // turned on again, the summary starts now
    expect((await settings(quiet, P.owner, { weekly: true, alert: null })).status).toBe(200)
    await tell(monday + 7 * DAY)
    expect(await told(quiet)).toEqual([])
  })

  test('a folder with more files than the project allows, for as many days: each once, one notice a day', async () => {
    const s = await scene('github')
    const start = monday + DAY
    const saved = await settings(s, P.owner, { weekly: false, alert: { files: 2, days: 14 } })
    expect([saved.status, saved.body]).toEqual([200, { weekly: false, alert: { files: 2, days: 14 } }])
    for (const bad of [{ files: -1, days: 14 }, { files: 1001, days: 14 }, { files: 2, days: 0 }, { files: 2, days: 366 }, { files: 2 }, { files: 1.5, days: 14 }]) {
      expect((await settings(s, P.owner, { weekly: false, alert: bad })).status).toBe(400)
    }
    await came(s, 'big', 3, start)
    await came(s, 'small', 2, start)
    await came(s, 'left', 9, start, true)
    await came(s, 'later', 4, start + DAY)
    await tell(start + 14 * DAY - 60_000)
    expect(await told(s)).toEqual([])
    await tell(start + 14 * DAY)
    await tell(start + 14 * DAY + 3_600_000)
    const notice = { type: 'specs.new_code.waiting', userId: P.owner.userId, payload: { projectId: s.projectId, projectKey: `NC${n}`, folders: 1, files: 2, days: 14 } }
    expect(await told(s)).toEqual([notice])
    // the next one a day later, and the first is not named again
    await tell(start + 15 * DAY)
    expect(await told(s)).toEqual([notice, notice])
    await tell(start + 40 * DAY)
    expect((await told(s)).length).toBe(2)
    // another rule tells about them again
    expect((await settings(s, P.owner, { weekly: false, alert: { files: 1, days: 14 } })).status).toBe(200)
    await tell(start + 41 * DAY)
    expect((await told(s)).slice(2)).toEqual([{ ...notice, payload: { ...notice.payload, folders: 3, files: 1 } }])
    const [event] = (await w.t.admin`select data from spec_activity where project_id = ${s.projectId} and verb = 'specs.new_code.settings_changed' order by at limit 1`) as Array<{ data: unknown }>
    expect(event!.data).toEqual({ project_id: s.projectId, fields: ['weekly', 'alert'], weekly: false, alert_files: 2, alert_days: 14 })
  })
})

test('a large GitLab repository whose list is still being read is looked at when the list is there', async () => {
  const s = await scene('gitlab')
  const before = await headOf('gitlab')
  const head = await commit('gitlab', { [`${s.dir}/refunds/a.ts`]: code('a') })
  const pushed = pushEvent('gitlab', head, before)
  await publish(pushed)
  const [job] = (await w.t.admin`select dedupe_key as key from jobs where kind = ${NEW_CODE_JOB} and payload->>'projectId' = ${s.projectId}`) as Array<{ key: string }>
  expect(job!.key).toBe(newCodeDedupeKey(s.projectId, s.at[0]!, pushKey(head, pushed.deliveryId)))
  for (let i = 0; i < 5 && (await open(s)).length === 0; i++) {
    w.clock.now += 61_000
    await run(TREE_READ_JOB)
    await run()
  }
  expect(await open(s)).toEqual(['refunds: a.ts'])
})
