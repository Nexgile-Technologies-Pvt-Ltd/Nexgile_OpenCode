/**
 * CIX-9 on PostgreSQL: the EBCDIC code page a project names for the mainframe files of a repository
 * (`specs.codePage.set`).
 *
 * - Saved by the project's owners and admins, seen with the list of repositories by every project role; anything but a
 *   known page is refused. The same page twice is one change, with one entry in the audit log and in the activity.
 * - What a workspace is told: the agent workspace its project's page, another workspace a page only when the projects that
 *   named one agree.
 * - `specs.code_files` off: 403, and the choice is kept.
 *
 * The lines of such a file are counted in `link-check.integration.ts` and `rule-evidence/__tests__/code-check.integration.ts`.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { CODE_PAGES, RepositoryCodePage, SpecProjectRepository } from '@nexgile/platform-client'
import { WorkspaceInfo } from '@nexgile/platform-client/internal'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { workspaceRecord } from '../../../modules/runners/control.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let sctx: SpecsContext
let A = ''
const git: string[] = []
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'stranger' | 'outsider', Person>
const org = () => `/api/v1/orgs/${A}`

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'cix9')
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, admin: c.members.A.admin, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  for (const who of ['stranger', 'commenter'] as const) {
    P[who] = await w.signIn(`cix9-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  const installation = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', '{"contents":"read"}'::jsonb, ${P.owner.userId}, now(), now())`
  for (const [external, name] of [['50001', 'mainframe'], ['50002', 'web']] as const) {
    const id = Bun.randomUUIDv7()
    git.push(id)
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${id}, ${A}, ${installation}, 'github', ${external}, ${`octo-org/${name}`}, 'main', true, ${`https://github.test/octo-org/${name}`}, ${`https://github.test/octo-org/${name}.git`}, now())`
  }
}, 120_000)
afterAll(() => w?.close())
beforeEach(() => {
  w.clock.now += 61_000
})

let n = 0
interface Project {
  projectId: string
  connections: string[]
}
async function aProject(repos: readonly string[] = git): Promise<Project> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Pages', key: `CP${++n}`, description: 'CIX-9', visibility: 'private' })
      for (const role of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner, project.id, P[role].userId, role)
      const connections: string[] = []
      for (const gitRepositoryId of repos) connections.push((await connectRepository(tx, sctx, owner, project.id, { gitRepositoryId })).id)
      return { projectId: project.id, connections }
    },
    { userId: P.owner.userId },
  )
}
const save = async (who: Person | null, p: Project, body: unknown, via: WorldApp = w, connection = p.connections[0]) => {
  const res = await via.call(who, 'PUT', `${org()}/spec-projects/${p.projectId}/repositories/${connection}/code-page`, body)
  return { status: res.status, body: res.body, code: res.body?.error?.code }
}
const pages = async (who: Person, p: Project) => {
  const res = await w.call(who, 'GET', `${org()}/spec-projects/${p.projectId}/repositories`)
  expect(res.status).toBe(200)
  return Object.fromEntries((res.body.items as unknown[]).map((r) => SpecProjectRepository.parse(r)).map((r) => [r.fullName, r.codePage]))
}
const audited = async (p: Project) =>
  ((await w.t.admin`select details as d, actor_id as actor from audit_events where action = 'specs.repository.code_page_changed' and target_id = ${p.connections[0]!} order by occurred_at, id`) as Array<{ d: Record<string, unknown>; actor: string }>).map((r) => [r.d.code_page, r.actor])

describe('naming a code page', () => {
  test('owners and admins of the project save it, every project role sees it, nobody else finds the project', async () => {
    const p = await aProject()
    expect(await pages(P.viewer, p)).toEqual({ 'octo-org/mainframe': null, 'octo-org/web': null })
    for (const who of [P.editor, P.commenter, P.viewer]) expect(await save(who, p, { codePage: 'ibm273' })).toMatchObject({ status: 403, code: 'forbidden' })
    for (const who of [P.stranger, P.outsider]) expect((await save(who, p, { codePage: 'ibm273' })).status).toBe(404)
    expect((await save(null, p, { codePage: 'ibm273' })).status).toBe(401)
    const other = await aProject()
    expect((await save(P.owner, p, { codePage: 'ibm273' }, w, other.connections[0])).status).toBe(404)
    expect(await pages(P.owner, p)).toEqual({ 'octo-org/mainframe': null, 'octo-org/web': null })

    const saved = await save(P.owner, p, { codePage: 'ibm273' })
    expect(RepositoryCodePage.parse(saved.body)).toEqual({ repositoryId: p.connections[0]!, codePage: 'ibm273' })
    for (const who of [P.admin, P.editor, P.commenter, P.viewer]) expect(await pages(who, p)).toEqual({ 'octo-org/mainframe': 'ibm273', 'octo-org/web': null })
    // another project of the same repository has its own
    expect(await pages(P.owner, other)).toEqual({ 'octo-org/mainframe': null, 'octo-org/web': null })
    expect((await save(P.admin, p, { codePage: null })).status).toBe(200)
    expect(await audited(p)).toEqual([['ibm273', P.owner.userId], [null, P.admin.userId]])
    expect(((await w.t.admin`select data from spec_activity where project_id = ${p.projectId} and verb = 'specs.repository.code_page_changed'`) as unknown[]).length).toBe(2)
  })

  test('each known page is taken, and nothing else', async () => {
    const p = await aProject()
    for (const codePage of CODE_PAGES) expect([codePage, (await save(P.owner, p, { codePage })).status]).toEqual([codePage, 200])
    for (const bad of [{ codePage: 'ibm999' }, { codePage: 'IBM273' }, { codePage: '' }, { codePage: 273 }, {}, { codePage: 'ibm273', folder: 'x' }, []]) expect([bad, (await save(P.owner, p, bad)).code]).toEqual([bad, 'validation_failed'])
    expect(await pages(P.viewer, p)).toMatchObject({ 'octo-org/mainframe': CODE_PAGES.at(-1)! })
  })

  test('a double click is one change; two people at once leave one of the two pages', async () => {
    const p = await aProject()
    expect((await Promise.all([save(P.owner, p, { codePage: 'ibm273' }), save(P.owner, p, { codePage: 'ibm273' })])).map((r) => r.status)).toEqual([200, 200])
    expect(await audited(p)).toEqual([['ibm273', P.owner.userId]])
    expect((await Promise.all([save(P.owner, p, { codePage: 'ibm500' }), save(P.admin, p, { codePage: 'ibm037' })])).map((r) => r.status)).toEqual([200, 200])
    expect(['ibm500', 'ibm037']).toContain((await pages(P.viewer, p))['octo-org/mainframe']!)
    expect(await audited(p)).toHaveLength(3)
  })

  test('switched off: 403, and the choice is kept', async () => {
    const p = await aProject()
    await save(P.owner, p, { codePage: 'ibm273' })
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.code_files', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    expect(await save(P.owner, p, { codePage: null }, w.app({ deps: { flags } }))).toMatchObject({ status: 403, code: 'feature_disabled' })
    expect(await pages(P.viewer, p)).toMatchObject({ 'octo-org/mainframe': 'ibm273' })
  })
})

describe('what a workspace is told', () => {
  async function workspace(projectId?: string): Promise<string> {
    const id = Bun.randomUUIDv7()
    await w.t.admin`
      insert into workspaces (id, org_id, name, kind, state, provider, owner_user_id, spec_project_id, created_at)
      values (${id}, ${A}, ${`w${++n}`}, ${projectId ? 'specs_agent' : 'interactive'}, 'stopped', 'fake', ${P.owner.userId}, ${projectId ?? null}, now())`
    for (const [position, repositoryId] of git.entries()) await w.t.admin`insert into workspace_repositories (org_id, workspace_id, repository_id, position) values (${A}, ${id}, ${repositoryId}, ${position})`
    return id
  }
  const told = async (workspaceId: string) => {
    const info = (await w.t.db.withOrg(A, (tx) => workspaceRecord(tx, workspaceId, null, w.deps.config, new Date(w.clock.now))))!.info
    // what a runner reads must fit its schema
    expect(WorkspaceInfo.safeParse(info).error).toBeUndefined()
    return { version: info.repositoriesVersion, pages: info.repositories.map((r) => r.codePage) }
  }

  test("the agent workspace has its project's page; another one a page when the projects that named one agree", async () => {
    await w.t.admin`update spec_project_repositories set code_page = null where org_id = ${A}`
    const [p, q] = [await aProject(), await aProject()]
    const [agent, mine] = [await workspace(p.projectId), await workspace()]
    const before = await told(agent)
    expect(before.pages).toEqual([undefined, undefined])
    await save(P.owner, p, { codePage: 'ibm273' })
    const after = await told(agent)
    expect(after.pages).toEqual(['ibm273', undefined])
    // the runner looks again when the version changes
    expect(after.version).not.toBe(before.version)
    expect((await told(mine)).pages).toEqual(['ibm273', undefined])
    await save(P.owner, q, { codePage: 'ibm500' })
    expect([(await told(agent)).pages[0], (await told(mine)).pages[0]]).toEqual(['ibm273', undefined])
    await w.t.admin`update spec_projects set archived_at = now() where id = ${q.projectId}`
    expect((await told(mine)).pages[0]).toBe('ibm273')
  })
})
