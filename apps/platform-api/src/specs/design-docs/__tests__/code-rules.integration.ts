/**
 * CIX-5 on PostgreSQL and OPS-01's fake GitHub: which folders of a connected repository are its own code
 * (`specs.codeRules.*`), and what that does to the code coverage.
 *
 * - `octo-org/alpha` holds its own code, a shop's `src/vendor`, a Go `vendor/` with `modules.txt`, `dist/`, a client
 *   that says it is generated, a file `.gitattributes` keeps and one `.nexgileignore` leaves out.
 * - The list names each folder with its reason; **Count this folder** and **Leave this folder out** change the coverage
 *   at the next read, and taking the choice back restores it. What a runner reported is left out too.
 * - Every project role reads; owners and admins of the project choose; the others get 403, and people who cannot open the
 *   project 404. A folder that is not there, one that is never entered, one the repository's ignore file leaves out, bad
 *   paths and the 101st choice are refused. Two people's choices at once are both kept.
 * - The one-time note, the kill switch, `specs.repo_sync` off, GitHub failing, a GitLab repository.
 * - The audit entry and the log lines never name a folder.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { CODE_RULE_LIMITS, CodeCoverage, CodeRules, CoverageLeftOutFiles } from '@nexgile/platform-client'
import { signAppJwt } from '../../../../../../infra/dev/fake-github/keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { keepContentReport } from '../code-rules.ts'
import { sharedTrees } from '../link-check.ts'

setDefaultTimeout(60_000)

const ALPHA = 'octo-org/alpha'
const PERMISSIONS = { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }

let gh: FakeGitHub
let w: OrgsWorld
let c: TwoOrgContext
let sctx: SpecsContext
let A = ''
let alpha = ''
let gitlab = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'stranger' | 'outsider', Person>
const org = (orgId = A) => `/api/v1/orgs/${orgId}`

/** A commit of `files` on main of alpha on the fake, as a push would leave it; null deletes. */
async function pushFiles(files: Record<string, string | null>): Promise<string> {
  const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
  const t = await fetch(`${gh.apiUrl}/app/installations/42/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })
  const token = ((await t.json()) as { token: string }).token
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${gh.apiUrl}/repos/${ALPHA}${path}`, { method, headers: { authorization: `token ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    expect(res.status).toBeLessThan(300)
    return (await res.json()) as { sha: string; commit: { sha: string; commit: { tree: { sha: string } } } }
  }
  const head = await api('GET', '/branches/main')
  const tree = await api('POST', '/git/trees', {
    base_tree: head.commit.commit.tree.sha,
    tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', ...(content === null ? { sha: null } : { content }) })),
  })
  const commit = await api('POST', '/git/commits', { message: 'files', tree: tree.sha, parents: [head.commit.sha] })
  await api('PATCH', '/git/refs/heads/main', { sha: commit.sha })
  return commit.sha
}

const githubCalls = (part = '') => gh.requests.filter((r) => r.path.includes(`/repos/${ALPHA}`) && r.path.includes(part)).length

async function flagsOff(...keys: string[]): Promise<WorldApp> {
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map(keys.map((k) => [k, { enabled: false }]))), logger: w.deps.logger })
  await flags.start()
  return w.app({ deps: { flags } })
}

beforeAll(async () => {
  const fixtures = testFixtures()
  fixtures.repositories = fixtures.repositories.map((r) => (r.fullName === ALPHA ? { ...r, source: 'infra/dev/fixtures/specs-demo' } : r))
  gh = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  c = await twoOrgs(w, 'cix')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.stranger = await w.signIn(`cix-stranger-${Date.now().toString(36)}@a.test`)
  P.commenter = await w.signIn(`cix-commenter-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.stranger, 'editor')
  await addMember(w, A, P.commenter, 'editor')
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }

  const now = new Date()
  for (const [provider, external, fullName, repoExternal] of [['github', '42', ALPHA, '50001'], ['gitlab', '77', 'octo-group/beta', '60001']] as const) {
    const installation = Bun.randomUUIDv7()
    await w.t.admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
      values (${installation}, ${A}, ${provider}, ${external}, 'octo-org', 'organization', 'selected', ${PERMISSIONS}::jsonb, ${P.owner.userId}, ${now}, ${now})`
    const id = Bun.randomUUIDv7()
    if (provider === 'github') alpha = id
    else gitlab = id
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${id}, ${A}, ${installation}, ${provider}, ${repoExternal}, ${fullName}, 'main', true, ${`${gh.webUrl}/${fullName}`}, ${`${gh.webUrl}/${fullName}.git`}, ${now})`
  }
  // the fixture's own files go, so that every number below is of the files named here
  const jwtFiles = Object.fromEntries((await listed()).map((p) => [p, null]))
  await pushFiles({
    ...jwtFiles,
    'src/app.ts': 'export {}\n',
    'src/vendor/list.ts': 'export {}\n',
    'src/vendor/form.ts': 'export {}\n',
    'vendor/modules.txt': '# x\n',
    ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`vendor/lib/f${i}.go`, `package lib // ${i}\n`])),
    'dist/a.js': 'a\n',
    'dist/b.js': 'b\n',
    'api/client.ts': '// Code generated by protoc. DO NOT EDIT.\n',
    'api/kept.pb.go': 'package api\n',
    'old/x.ts': 'export {}\n',
    'node_modules/a/index.js': 'a\n',
    '.gitattributes': 'api/kept.pb.go linguist-generated=false\n',
    '.nexgileignore': 'old/\n',
  })
}, 120_000)

/** The files of alpha's main as the fake lists them. */
async function listed(): Promise<string[]> {
  const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
  const t = await fetch(`${gh.apiUrl}/app/installations/42/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })
  const { token } = (await t.json()) as { token: string }
  const res = await fetch(`${gh.apiUrl}/repos/${ALPHA}/git/trees/main?recursive=1`, { headers: { authorization: `token ${token}` } })
  return ((await res.json()) as { tree: Array<{ path: string; type: string }> }).tree.filter((e) => e.type === 'blob').map((e) => e.path)
}

afterAll(async () => {
  // no folder of the repository is ever in a log line or an audit row
  const lines = w.logs().map((e) => JSON.stringify(e)).join('\n')
  expect(lines).not.toMatch(/src\/vendor|dist\/|vendor\/lib|secret-folder/)
  const audit = (await w.t.admin`select details::text as t from audit_events where action like 'specs.repository.%'`) as Array<{ t: string }>
  expect(audit.map((r) => r.t).join('\n')).not.toMatch(/vendor|dist|secret-folder/)
  await w?.close()
  await gh?.stop()
}, 60_000)

beforeEach(() => {
  gh.clearFaults()
  sharedTrees.clear()
  w.clock.now += 61_000
})

let n = 0
interface Project {
  projectId: string
  connections: string[]
}
/** A private project of A with the repositories: admin, editor, commenter and viewer are members with that role. */
async function aProject(repos: readonly string[] = [alpha]): Promise<Project> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Rules', key: `CX${++n}`, description: 'CIX-5', visibility: 'private' })
      for (const role of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner, project.id, P[role].userId, role)
      const connections: string[] = []
      for (const gitRepositoryId of repos) connections.push((await connectRepository(tx, sctx, owner, project.id, { gitRepositoryId })).id)
      return { projectId: project.id, connections }
    },
    { userId: P.owner.userId },
  )
}

const url = (p: Project, i = 0) => `${org()}/spec-projects/${p.projectId}/repositories/${p.connections[i]}/code-rules`
async function rules(who: Person | null, p: Project, via: WorldApp = w, i = 0) {
  const res = await via.call(who, 'GET', url(p, i))
  return { status: res.status, body: res.status === 200 ? CodeRules.parse(res.body) : res.body }
}
async function choose(who: Person | null, p: Project, folder: string, choice: 'count' | 'leave_out' | null, via: WorldApp = w, i = 0) {
  const res = await via.call(who, 'PUT', url(p, i), { folder, choice })
  return { status: res.status, body: res.status === 200 ? CodeRules.parse(res.body) : res.body, code: res.body?.error?.code, details: res.body?.error?.details }
}
async function counted(p: Project, via: WorldApp = w) {
  const res = await via.call(P.viewer, 'GET', `${org()}/spec-projects/${p.projectId}/code-coverage`)
  expect(res.status).toBe(200)
  const r = CodeCoverage.parse(res.body).repositories[0]!
  return { files: r.files, groups: Object.fromEntries((r.leftOut?.groups ?? []).map((g) => [`${g.reason}:${g.label}`, g.files])), newly: r.newlyLeftOut, error: r.error }
}
const choicesOf = async (p: Project, i = 0) =>
  ((await w.t.admin`select code_folders as f, code_rules_note as note from spec_project_repositories where id = ${p.connections[i]!}`) as Array<{ f: unknown; note: boolean }>)[0]!

/** What counts without any choice: src/app.ts, src/vendor's two, api/client.ts and api/kept.pb.go. */
const OWN = 5

describe('the list', () => {
  test('every folder the rules speak of, with its reason; every project role reads it, nobody else', async () => {
    const p = await aProject()
    const { body } = await rules(P.owner, p)
    expect(body).toMatchObject({ repositoryId: p.connections[0], enabled: true, error: null, truncated: false, foldersTruncated: false })
    expect(body.folders).toEqual([
      { path: 'vendor', reason: 'dependency', cause: 'folder', sign: 'library_list', files: 13, code: 13, partial: false, choice: null },
      { path: 'dist', reason: 'generated', cause: 'folder', sign: 'name', files: 2, code: 2, partial: false, choice: null },
      { path: 'node_modules', reason: 'dependency', cause: 'always', sign: null, files: 1, code: 0, partial: false, choice: null },
      { path: 'old', reason: 'ignored', cause: 'ignore_file', sign: null, files: 1, code: 1, partial: false, choice: null },
    ])
    for (const who of [P.admin, P.editor, P.commenter, P.viewer]) expect(await rules(who, p)).toEqual({ status: 200, body })
    for (const who of [P.stranger, P.outsider]) expect((await rules(who, p)).status).toBe(404)
    expect((await rules(null, p)).status).toBe(401)
    // a connection of another project, and one that is not there
    const other = await aProject()
    expect((await rules(P.owner, { projectId: p.projectId, connections: other.connections })).status).toBe(404)
    expect((await rules(P.owner, { projectId: p.projectId, connections: [Bun.randomUUIDv7()] })).status).toBe(404)
  })

  test("the repository's rule files are read once for each version, and a push that changes one changes the list", async () => {
    const p = await aProject()
    await rules(P.owner, p)
    const blobs = githubCalls('/git/blobs/')
    expect((await counted(p)).files).toBe(OWN)
    await rules(P.viewer, p)
    expect(githubCalls('/git/blobs/')).toBe(blobs)

    await pushFiles({ '.gitattributes': 'api/kept.pb.go linguist-generated=false\nsrc/vendor/** linguist-vendored\n' })
    sharedTrees.clear()
    expect(await counted(p)).toMatchObject({ files: OWN - 2, groups: { 'dependency:.gitattributes': 2 } })
    expect((await rules(P.owner, p)).body.folders).toContainEqual({ path: 'src/vendor', reason: 'dependency', cause: 'attributes', sign: null, files: 2, code: 2, partial: false, choice: null })
    await pushFiles({ '.gitattributes': 'api/kept.pb.go linguist-generated=false\n' })
  })
})

describe('a choice', () => {
  test('Count this folder and Leave this folder out change the coverage at the next read; taking them back restores it', async () => {
    const p = await aProject()
    expect(await counted(p)).toMatchObject({ files: OWN, groups: { 'dependency:vendor': 13, 'generated:dist': 2, 'ignored:.nexgileignore': 1, 'dependency:node_modules': 1 } })

    const on = await choose(P.owner, p, 'vendor', 'count')
    expect(on.status).toBe(200)
    expect(on.body.folders[0]).toEqual({ path: 'vendor', reason: null, cause: 'setting', sign: null, files: 13, code: 13, partial: false, choice: 'count' })
    const after = await counted(p)
    expect(after.files).toBe(OWN + 13)
    expect(after.groups['dependency:vendor']).toBeUndefined()

    // a project's admin leaves the shop's own folder out; a deeper choice takes one library out again
    expect((await choose(P.admin, p, 'src/vendor/', 'leave_out')).status).toBe(200)
    expect((await choose(P.admin, p, './vendor/lib', 'leave_out')).status).toBe(200)
    expect(await counted(p)).toMatchObject({ files: OWN - 2 + 1, groups: { 'setting:vendor': 2, 'setting:lib': 12 } })
    const names = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${p.projectId}/code-coverage/left-out?repositoryId=${p.connections[0]}&reason=setting&label=vendor`)
    expect(CoverageLeftOutFiles.parse(names.body).items.map((i) => i.path)).toEqual(['src/vendor/form.ts', 'src/vendor/list.ts'])
    expect(await choicesOf(p)).toMatchObject({ f: [{ folder: 'vendor', choice: 'count' }, { folder: 'src/vendor', choice: 'leave_out' }, { folder: 'vendor/lib', choice: 'leave_out' }] })

    for (const folder of ['vendor', 'src/vendor', 'vendor/lib']) expect((await choose(P.owner, p, folder, null)).status).toBe(200)
    expect((await counted(p)).files).toBe(OWN)
    expect((await choicesOf(p)).f).toEqual([])
    // another project with the same repository is not touched by any of it
    expect((await counted(await aProject())).files).toBe(OWN)
  })

  test('only owners and admins of the project choose; people who cannot open it get 404', async () => {
    const p = await aProject()
    for (const who of [P.editor, P.commenter, P.viewer]) expect(await choose(who, p, 'vendor', 'count')).toMatchObject({ status: 403, code: 'forbidden' })
    for (const who of [P.stranger, P.outsider]) expect((await choose(who, p, 'vendor', 'count')).status).toBe(404)
    expect((await choose(null, p, 'vendor', 'count')).status).toBe(401)
    expect((await choicesOf(p)).f).toEqual([])
  })

  test('is audited and in the activity with its kind, once, and never with the folder', async () => {
    const p = await aProject()
    await choose(P.owner, p, 'vendor', 'count')
    await choose(P.owner, p, 'vendor', 'count')
    await choose(P.owner, p, 'vendor', null)
    await choose(P.owner, p, 'vendor', null)
    const rows = (await w.t.admin`select details as d, actor_id as actor from audit_events where action = 'specs.repository.code_rules_changed' and target_id = ${p.connections[0]!} order by occurred_at, id`) as Array<{ d: Record<string, unknown>; actor: string }>
    expect(rows.map((r) => [r.actor, r.d])).toEqual([
      [P.owner.userId, { project_id: p.projectId, git_repository_id: alpha, choice: 'count' }],
      [P.owner.userId, { project_id: p.projectId, git_repository_id: alpha, choice: 'rules' }],
    ])
    const activity = (await w.t.admin`select data from spec_activity where project_id = ${p.projectId} and verb = 'specs.repository.code_rules_changed'`) as unknown[]
    expect(activity).toHaveLength(2)
  })

  test('a choice that could not hold is refused with why, and nothing is saved', async () => {
    const p = await aProject()
    for (const folder of ['', '/', '..', 'src/.git', '../x', 'a/../../b', '.', 'a//b\u0000c', 'x'.repeat(CODE_RULE_LIMITS.folderChars + 1)]) {
      expect([folder.slice(0, 12), (await choose(P.owner, p, folder, 'count')).status]).toEqual([folder.slice(0, 12), 400])
    }
    expect((await w.call(P.owner, 'PUT', url(p), { folder: 'vendor', choice: 'maybe' })).status).toBe(400)
    expect(await choose(P.owner, p, 'secret-folder', 'leave_out')).toMatchObject({ status: 409, code: 'conflict', details: { reason: 'folder_not_found' } })
    // a file is no folder, and names are case-sensitive
    expect((await choose(P.owner, p, 'src/app.ts', 'leave_out')).details).toEqual({ reason: 'folder_not_found' })
    expect((await choose(P.owner, p, 'Vendor', 'count')).details).toEqual({ reason: 'folder_not_found' })
    for (const folder of ['node_modules', 'node_modules/a', 'src/.venv']) expect((await choose(P.owner, p, folder, 'count')).details).toEqual({ reason: 'never_counted' })
    for (const choice of ['count', 'leave_out'] as const) expect((await choose(P.owner, p, 'old', choice)).details).toEqual({ reason: 'ignore_file' })
    expect((await choicesOf(p)).f).toEqual([])
  })

  test('at most 100 choices; one that is there can still change or be taken back', async () => {
    const p = await aProject()
    const full = [{ folder: 'vendor', choice: 'count' }, ...Array.from({ length: CODE_RULE_LIMITS.choices - 1 }, (_, i) => ({ folder: `f${i}`, choice: 'leave_out' }))]
    await w.t.admin`update spec_project_repositories set code_folders = ${full}::jsonb where id = ${p.connections[0]!}`
    expect(await choose(P.owner, p, 'dist', 'count')).toMatchObject({ status: 422, code: 'limit_reached', details: { limit: 'code_folders', max: 100 } })
    expect((await choose(P.owner, p, 'vendor', 'leave_out')).status).toBe(200)
    // the list names each choice, also of folders that are gone
    expect((await rules(P.owner, p)).body.folders.filter((f: { choice: string | null }) => f.choice)).toHaveLength(100)
    expect((await choose(P.owner, p, 'f0', null)).status).toBe(200)
    expect((await choose(P.owner, p, 'dist', 'count')).status).toBe(200)
  })

  test('two people at once: both choices are kept; the same one twice is one', async () => {
    const p = await aProject()
    const all = await Promise.all([choose(P.owner, p, 'vendor', 'count'), choose(P.admin, p, 'dist', 'count'), choose(P.owner, p, 'src/vendor', 'leave_out'), choose(P.admin, p, 'vendor', 'count')])
    expect(all.map((r) => r.status)).toEqual([200, 200, 200, 200])
    expect(((await choicesOf(p)).f as Array<{ folder: string }>).map((x) => x.folder).sort()).toEqual(['dist', 'src/vendor', 'vendor'])
  })
})

describe('what a runner found', () => {
  test('its files are left out of the coverage; the agent workspace of the project is asked before the newest other one', async () => {
    const p = await aProject()
    const at = (s: number) => new Date(w.clock.now + s * 1000)
    const workspace = async (kind: 'interactive' | 'specs_agent', generated: string[], seconds: number) => {
      const id = Bun.randomUUIDv7()
      await w.t.admin`
        insert into workspaces (id, org_id, name, kind, state, provider, owner_user_id, spec_project_id, created_at)
        values (${id}, ${A}, ${`w${++n}`}, ${kind}, 'stopped', 'fake', ${P.owner.userId}, ${kind === 'specs_agent' ? p.projectId : null}, ${at(0)})`
      await w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${A}, ${alpha}, 0)`
      const kept = await w.t.db.withOrg(A, (tx) => keepContentReport(tx, id, { repositoryId: alpha, commit: 'a'.repeat(40), generated, binary: [], tooLarge: [], cut: false }, at(seconds)), { name: 'test.report' })
      expect(kept).toBe(true)
      return id
    }
    const mine = await workspace('interactive', ['api/client.ts'], 10)
    expect(await counted(p)).toMatchObject({ files: OWN - 1, groups: { 'generated:null': 1 } })
    expect((await rules(P.owner, p)).body.folders).toContainEqual({ path: 'api', reason: 'generated', cause: 'header', sign: null, files: 1, code: 1, partial: true, choice: null })
    // api/kept.pb.go says it is generated too: .gitattributes keeps it
    const agent = await workspace('specs_agent', ['api/'], 5)
    expect((await counted(p)).files).toBe(OWN - 1)
    await w.t.admin`update workspace_repositories set index_content = '{"generated":["src/app.ts","api/client.ts"]}', index_content_at = ${at(6)} where workspace_id = ${agent}`
    expect((await counted(p)).files).toBe(OWN - 2)
    // CIX-3: a file that is no template although its name says so; the report of a runner of before has no such list
    await w.t.admin`update workspace_repositories set index_content = '{"generated":["api/client.ts"],"unknownType":["src/app.ts"]}', index_content_at = ${at(7)} where workspace_id = ${agent}`
    expect(await counted(p)).toMatchObject({ files: OWN - 2, groups: { 'unknown_type:.ts': 1 } })
    await w.t.admin`update workspace_repositories set index_content = '{"generated":["src/app.ts","api/client.ts"]}', index_content_at = ${at(8)} where workspace_id = ${agent}`
    // a choice wins over what the file says
    expect((await choose(P.owner, p, 'api', 'count')).status).toBe(200)
    expect((await counted(p)).files).toBe(OWN - 1)
    // a deleted workspace has no say
    await w.t.admin`update workspaces set state = 'deleted', deleted_at = now() where id in (${agent}, ${mine})`
    expect((await counted(p)).files).toBe(OWN)
  })
})

describe('the one-time note', () => {
  const note = (who: Person | null, p: Project) => w.call(who, 'POST', `${url(p)}/note-seen`)

  test('what a runner says about files whose names tell nothing is kept: a member counts, and assembler as read by its names (CIX-6)', async () => {
    const p = await aProject()
    const files = ['cobol/PAYROLL', 'cobol/NOTES', 'asm/ROUNDUP', 'asm/SAVEREGS.mac']
    await pushFiles(Object.fromEntries(files.map((f) => [f, `${f}\n`])))
    try {
      sharedTrees.clear()
      // before a runner has read them only `.mac` has a name that could be code
      expect(await counted(p)).toMatchObject({ files: OWN + 1, groups: { 'unknown_type:': 3 } })
      const id = Bun.randomUUIDv7()
      await w.t.admin`
        insert into workspaces (id, org_id, name, kind, state, provider, owner_user_id, spec_project_id, created_at)
        values (${id}, ${A}, 'members', 'interactive', 'stopped', 'fake', ${P.owner.userId}, null, ${new Date(w.clock.now)})`
      await w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${A}, ${alpha}, 0)`
      const report = { repositoryId: alpha, commit: 'a'.repeat(40), generated: [], binary: [], tooLarge: [], unknownType: ['cobol/NOTES'], members: ['cobol/PAYROLL'], namesOnly: ['asm/'], cut: false }
      expect(await w.t.db.withOrg(A, (tx) => keepContentReport(tx, id, report, new Date(w.clock.now)), { name: 'test.report' })).toBe(true)
      expect(await counted(p)).toMatchObject({ files: OWN + 3, groups: { 'unknown_type:': 1 } })
      const res = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${p.projectId}/code-coverage`)
      expect(CodeCoverage.parse(res.body).repositories[0]!.leftOut!.asText).toEqual([{ label: 'Assembler', files: 2 }])
      await w.t.admin`update workspaces set state = 'deleted', deleted_at = now() where id = ${id}`
    } finally {
      await pushFiles(Object.fromEntries(files.map((f) => [f, null])))
    }
  })

  test('a repository the project had before says how much is no longer counted, until an admin puts it away', async () => {
    const p = await aProject()
    expect((await choicesOf(p)).note).toBe(false)
    expect((await counted(p)).newly).toBeNull()
    await w.t.admin`update spec_project_repositories set code_rules_note = true where id = ${p.connections[0]!}`
    // vendor, dist and old; node_modules never counted
    expect((await counted(p)).newly).toEqual({ folders: 3, files: 16 })

    for (const who of [P.editor, P.viewer]) expect((await note(who, p)).status).toBe(403)
    for (const who of [P.stranger, P.outsider]) expect((await note(who, p)).status).toBe(404)
    expect((await note(null, p)).status).toBe(401)
    expect((await counted(p)).newly).not.toBeNull()
    expect((await note(P.admin, p)).status).toBe(204)
    expect((await note(P.admin, p)).status).toBe(204)
    expect((await counted(p)).newly).toBeNull()
    expect((await note(P.owner, { projectId: p.projectId, connections: [Bun.randomUUIDv7()] })).status).toBe(404)
  })

  test('a choice puts it away too; with the switch off there is none', async () => {
    const p = await aProject()
    await w.t.admin`update spec_project_repositories set code_rules_note = true where id = ${p.connections[0]!}`
    expect((await counted(p, await flagsOff('specs.code_rules'))).newly).toBeNull()
    expect((await counted(p)).newly).not.toBeNull()
    await choose(P.owner, p, 'vendor', 'count')
    expect((await counted(p)).newly).toBeNull()
  })
})

describe('switched off, and hosts that do not answer', () => {
  test('specs.code_rules off: the figures of before, no rule file read, a choice is 403 and the ones made are kept', async () => {
    const p = await aProject()
    await choose(P.owner, p, 'src/vendor', 'leave_out')
    sharedTrees.clear()
    const off = await flagsOff('specs.code_rules')
    const blobs = githubCalls('/git/blobs/')
    // everything but node_modules and the types it does not read
    expect(await counted(p, off)).toMatchObject({ files: OWN + 13 + 2 + 1, newly: null })
    expect(githubCalls('/git/blobs/')).toBe(blobs)
    const list = await rules(P.owner, p, off)
    expect(list.body).toMatchObject({ enabled: false, error: null })
    expect(list.body.folders[0]).toMatchObject({ path: 'src/vendor', choice: 'leave_out' })
    expect(await choose(P.owner, p, 'vendor', 'count', off)).toMatchObject({ status: 403, code: 'feature_disabled' })
    expect((await counted(p)).files).toBe(OWN - 2)
  })

  test('specs.repo_sync off: the choices are listed and can still change, nothing is asked of GitHub', async () => {
    const p = await aProject()
    await choose(P.owner, p, 'vendor', 'count')
    const off = await flagsOff('specs.repo_sync')
    const before = githubCalls()
    expect((await rules(P.owner, p, off)).body).toMatchObject({ error: 'paused', commitSha: null, folders: [{ path: 'vendor', choice: 'count', files: 0 }] })
    expect((await choose(P.owner, p, 'anything/here', 'leave_out', off)).body).toMatchObject({ error: 'paused', folders: [{ path: 'vendor' }, { path: 'anything/here', reason: 'setting' }] })
    expect((await choose(P.owner, p, 'node_modules', 'count', off)).details).toEqual({ reason: 'never_counted' })
    expect(githubCalls()).toBe(before)
  })

  test('GitHub failing: the list says so beside the choices; a new choice is 503 and not saved, taking one back works', async () => {
    const p = await aProject()
    await choose(P.owner, p, 'vendor', 'count')
    sharedTrees.clear()
    gh.fault({ path: /\/repos\/octo-org\/alpha\//, status: 502, body: { message: 'Bad Gateway' } })
    expect((await rules(P.owner, p)).body).toMatchObject({ error: 'github_unavailable', folders: [{ path: 'vendor', choice: 'count' }] })
    expect((await counted(p)).error).toBe('github_unavailable')
    expect((await choose(P.owner, p, 'dist', 'count')).status).toBe(503)
    expect((await choose(P.owner, p, 'vendor', null)).status).toBe(200)
    expect((await choicesOf(p)).f).toEqual([])
  })

  test('a rule file that cannot be read fails the figure of its repository, it is never counted without its rules', async () => {
    const p = await aProject()
    gh.fault({ path: /\/git\/blobs\//, status: 502, body: { message: 'Bad Gateway' } })
    expect((await counted(p)).error).toBe('github_unavailable')
    gh.clearFaults()
    expect((await counted(p)).files).toBe(OWN)
  })

  // RPO-2.1: one with a token that works is read like a GitHub repository (gitlab-code.integration.ts)
  test('a GitLab repository without a token that works: said; a folder nobody could look up is not chosen; a choice made before is kept and can be taken back', async () => {
    const p = await aProject([gitlab])
    expect((await rules(P.viewer, p)).body).toMatchObject({ provider: 'gitlab', error: 'access_refused', folders: [] })
    const no = await choose(P.owner, p, 'libs/vendor', 'leave_out')
    expect([no.status, no.details]).toEqual([409, { reason: 'gitlab_access_unavailable' }])
    await w.t.admin`update spec_project_repositories set code_folders = '[{"folder":"libs/vendor","choice":"leave_out"}]'::jsonb where git_repository_id = ${gitlab} and project_id = ${p.projectId}`
    expect((await rules(P.viewer, p)).body).toMatchObject({ error: 'access_refused', folders: [{ path: 'libs/vendor', reason: 'setting', choice: 'leave_out' }] })
    expect((await choose(P.owner, p, 'libs/vendor', null)).body).toMatchObject({ error: 'access_refused', folders: [] })
  })

  test('a repository removed from the App: said, and no new choice', async () => {
    const p = await aProject()
    await w.t.admin`update repositories set removed_at = now() where id = ${alpha}`
    try {
      expect((await rules(P.owner, p)).body).toMatchObject({ error: 'repository_removed' })
      expect((await choose(P.owner, p, 'vendor', 'count')).details).toEqual({ reason: 'repository_removed' })
    } finally {
      await w.t.admin`update repositories set removed_at = null where id = ${alpha}`
    }
  })

  test('the 31st read of a minute is 429 with Retry-After', async () => {
    const p = await aProject()
    let last = await w.call(P.viewer, 'GET', url(p))
    for (let i = 1; i < CODE_RULE_LIMITS.requestsPerMinute + 1; i++) last = await w.call(P.viewer, 'GET', url(p))
    expect([last.status, last.body.error.code]).toEqual([429, 'rate_limited'])
    expect(Number(last.headers.get('retry-after'))).toBeGreaterThan(0)
  })
})
