/**
 * SCP-9 on PostgreSQL, OPS-01's fake GitHub and PLT-06's fake GitLab: the organisation's repository templates and its
 * rule for the names of new repositories, and the way from a template to a repository connected to a spec project. The
 * person creates the repository on the fake host's own page (`/new`, `/projects/new`), as on the real one.
 *
 * - The list: who reads and who changes it, the same repository twice, two admins at once, the limit, what the host
 *   says about a template.
 * - GitHub and GitLab: a name that is taken, a name against the rule, a repository that is no template, an account
 *   that cannot open the template are said before the person leaves; the page's address; the page's own refusal; then
 *   connected, with branch, protection, work item, export and audit entries with the person.
 * - Not there yet, not visible to Nexgile, two tabs, a host that does not answer, a connection taken away, the switch.
 * - No token this service asked GitHub for could create a repository.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { REPOSITORY_TEMPLATE_LIMITS, SPECS_REPOSITORY_TEMPLATE_ROUTES } from '@nexgile/platform-client'
import { testConfig } from '../../config.ts'
import { createAuditSink } from '../../audit/sink.ts'
import { changeFlag } from '../../flags/store.ts'
import { createGitTokenDeps } from '../../modules/git/connections.ts'
import { clearPersonAccessCache } from '../../modules/repository-rights/person-access.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../modules/oauth/internal-agent.ts'
import { MetricsRegistry } from '../../observability/metrics.ts'
import { createFakeGitLab, type FakeGitLab } from '../../../test/fakes/fake-gitlab.ts'
import { createFakeNetwork } from '../../../test/fakes/fake-network.ts'
import { githubWorld, testFixtures, type GitHubWorld } from '../../../test/helpers/github-world.ts'
import { addMember, BASE, uniqueEmail, type Answer, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

let g: GitHubWorld
/** The world's app with a connection to the fake GitLab too. */
let app: WorldApp
let gitlab: FakeGitLab
let A = ''
let github = ''
let group = ''
let sctx: SpecsContext
let outsider: Person
const OWNER = 'octo-org'
/** GitHub's own page says who may create in an account; Nexgile only passes it on. */
const gh = (path: string, body: unknown) => fetch(`${g.fake.apiUrl}/_dev${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

beforeAll(async () => {
  const fixtures = testFixtures()
  fixtures.repositories.push({ fullName: `${OWNER}/service-template`, id: 50_010, private: true, defaultBranch: 'main', isTemplate: true })
  fixtures.installations.find((i) => i.id === 42)!.repositories.push(`${OWNER}/service-template`)
  g = await githubWorld({ fixtures })
  A = g.org.id
  sctx = { audit: g.w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => g.w.clock.now }
  outsider = await g.w.signIn(uniqueEmail('outsider', 'octo.test'))
  await g.install(g.members.admin, A, { installation: 42 })
  await g.until(10_000, async () => ((await g.w.t.admin`select 1 from repositories where org_id = ${A} and removed_at is null`) as unknown[]).length === 4, 'the repositories')
  github = ((await g.w.t.admin`select id from git_installations where org_id = ${A}`) as Array<{ id: string }>)[0]!.id

  gitlab = createFakeGitLab({ baseUrl: 'https://gitlab.test' })
  gitlab.addGroup({ id: 77, fullPath: 'acme' })
  gitlab.addGroup({ id: 78, fullPath: 'acme/shop', parentId: 77 })
  gitlab.addGroup({ id: 79, fullPath: 'elsewhere' })
  gitlab.addProject({ id: 900, path: 'starter', groupId: 77 })
  gitlab.seedRepository(900, { 'README.md': '# <name>\n' })
  const net = createFakeNetwork()
  net.route('gitlab.test', { addresses: ['93.184.215.14'], port: gitlab.port })
  const token = `glpat-${randomBytes(15).toString('base64url')}`
  gitlab.addToken(token, { kind: 'group', targetId: 77, scopes: ['api', 'read_repository', 'write_repository'] })
  const config = { ...testConfig(), gitHosts: { allowPrivateAddresses: [] } }
  const gitTokens = {
    ...createGitTokenDeps({ db: g.w.t.db, config, auditSink: createAuditSink({ db: g.w.t.db, env: 'test' }), logger: g.w.deps.logger, keys: g.w.deps.keys, registry: new MetricsRegistry(), now: () => g.w.clock.now }),
    fetchRules: { resolve: net.resolve, fetch: net.fetch },
  }
  app = g.w.app({ config: { gitHosts: config.gitHosts }, deps: { gitTokens, git: g.w.deps.git, flags: g.w.deps.flags } })
  const made = await app.call(g.members.owner, 'POST', `/api/v1/orgs/${A}/git/connections`, { provider: 'gitlab', baseUrl: 'https://gitlab.test', token, label: 'GitLab' })
  if (made.status !== 201) throw new Error(`the GitLab connection answered ${made.status} ${made.text}`)
  group = made.body.installation.id as string
}, 120_000)

afterAll(async () => {
  gitlab?.stop()
  await g?.close()
})

// spec creates and writes are counted for each hour: every test starts in a new one
beforeEach(() => {
  g.w.clock.now += 3_601_000
  clearPersonAccessCache()
})

type RouteName = keyof typeof SPECS_REPOSITORY_TEMPLATE_ROUTES
/** Calls the route and holds a good answer against its schema (the contract test cannot reach the fakes). */
async function call(who: Person | null, route: RouteName, params: Record<string, string> = {}, body?: unknown, via: WorldApp = app): Promise<Answer> {
  const r = SPECS_REPOSITORY_TEMPLATE_ROUTES[route]
  const path = r.path.replace(/:(\w+)/g, (_, k: string) => (k === 'orgId' ? (params.orgId ?? A) : params[k]!))
  const a = await via.call(who, r.method, path, body)
  if (a.status < 300 && a.status !== 204) r.response.parse(a.body)
  return a
}

const reasonOf = (a: Answer) => (a.body as { error?: { code: string; details?: { reason?: string } } }).error?.details?.reason ?? (a.body as { error?: { code: string } }).error?.code
const audits = async (action: string) =>
  (await g.w.t.admin`select actor_id, target_id, details from audit_events where org_id = ${A} and action = ${action} order by occurred_at, id`) as Array<{ actor_id: string; target_id: string; details: Record<string, unknown> }>

let n = 0
interface Made {
  projectId: string
  /** An editor of the organisation who administers the project, and one who edits it. */
  lead: Person
  editor: Person
}
async function newProject(o: { spec?: boolean } = {}): Promise<Made> {
  const i = ++n
  const actor = { userId: g.members.owner.userId, source: 'person' as const }
  const lead = await g.w.signIn(uniqueEmail(`lead-${i}`, 'octo.test'))
  await addMember(g.w, A, lead, 'editor')
  const projectId = await g.w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: `Shop ${i}`, key: `SHOP${i}`, description: 'SCP-9', visibility: 'private' })
      await putMember(tx, sctx, actor, project.id, lead.userId, 'admin')
      await putMember(tx, sctx, actor, project.id, g.members.editor.userId, 'editor')
      if (o.spec) await createSpec(tx, sctx, actor, project.id, { name: 'Login', type: 'feature', flow: 'requirements-first', markdown: { requirements: '# Requirements Document\n\n## Introduction\n\nMembers sign in.\n' } })
      return project.id
    },
    { userId: actor.userId },
  )
  return { projectId, lead, editor: g.members.editor }
}

const templateBody = (over: Record<string, unknown> = {}) => ({ installationId: github, fullName: `${OWNER}/service-template`, purpose: 'A web service with its build', usableBy: 'project_admins', ...over })
/** The templates of these tests: added once, found again later. */
async function template(over: Record<string, unknown> = {}): Promise<{ id: string; revision: number }> {
  const body = templateBody(over)
  const made = await call(g.members.admin, 'specs.repositoryTemplates.create', {}, body)
  if (made.status === 201) return made.body
  const list = await call(g.members.admin, 'specs.repositoryTemplates.list')
  const row = (list.body.items as Array<{ id: string; fullName: string; revision: number }>).find((t) => t.fullName === body.fullName)!
  await call(g.members.admin, 'specs.repositoryTemplates.update', { templateId: row.id }, { ...body, revision: row.revision })
  return row
}
const wanted = (templateId: string, name: string, over: Record<string, unknown> = {}) => ({ templateId, installationId: github, owner: OWNER, name, ...over })

/** What the person does on GitHub's page once Nexgile opened it. */
async function onGitHub(createUrl: string, o: { grant?: boolean; change?: Record<string, string> } = {}): Promise<{ status: number; text: string }> {
  const page = await (await fetch(createUrl)).text()
  const q = new URL(createUrl).searchParams
  expect(page).toContain(`value="${q.get('name')}"`)
  const form = new URLSearchParams({ template: `${q.get('template_owner')}/${q.get('template_name')}`, owner: q.get('owner')!, name: q.get('name')!, description: q.get('description') ?? '', visibility: q.get('visibility')!, ...o.change })
  if (o.grant !== false) form.set('grant', 'on')
  const res = await fetch(new URL('/new', createUrl), { method: 'POST', body: form })
  return { status: res.status, text: await res.text() }
}

describe('the list of templates', () => {
  test('owners and admins change it, every member reads it, nobody else', async () => {
    const saved = await call(g.members.admin, 'specs.repositoryTemplates.create', {}, templateBody())
    expect(saved.status).toBe(201)
    expect(saved.body).toMatchObject({ provider: 'github', fullName: `${OWNER}/service-template`, purpose: 'A web service with its build', usableBy: 'project_admins', mayUse: true, revision: 1, check: 'template', url: `${g.fake.webUrl}/${OWNER}/service-template` })
    const templateId = saved.body.id as string
    for (const role of ['owner', 'admin', 'editor', 'viewer'] as const) {
      const list = await call(g.members[role], 'specs.repositoryTemplates.list')
      expect(list.status).toBe(200)
      expect(list.body).toMatchObject({ enabled: true, nameRule: null, mayManage: role === 'owner' || role === 'admin' })
      expect(list.body.items).toHaveLength(1)
      expect(list.body.owners.map((o: { provider: string; owner: string }) => `${o.provider}:${o.owner}`)).toEqual(['gitlab:acme', 'github:octo-org'])
    }
    for (const role of ['editor', 'viewer'] as const) {
      expect((await call(g.members[role], 'specs.repositoryTemplates.create', {}, templateBody({ fullName: `${OWNER}/beta` }))).status).toBe(403)
      expect((await call(g.members[role], 'specs.repositoryTemplates.update', { templateId }, { ...templateBody(), revision: 1 })).status).toBe(403)
      expect((await call(g.members[role], 'specs.repositoryTemplates.delete', { templateId })).status).toBe(403)
      expect((await call(g.members[role], 'specs.repositoryTemplates.rule', {}, { nameRule: 'x-*' })).status).toBe(403)
    }
    for (const who of [outsider, null]) {
      const status = who ? 404 : 401
      expect((await call(who, 'specs.repositoryTemplates.list')).status).toBe(status)
      expect((await call(who, 'specs.repositoryTemplates.create', {}, templateBody())).status).toBe(status)
    }
    const [entry] = await audits('specs.repository_template.created')
    expect(entry).toMatchObject({ actor_id: g.members.admin.userId, target_id: templateId, details: { provider: 'github', usable_by: 'project_admins' } })
    expect(JSON.stringify(entry)).not.toContain('service-template')
  })

  test('the same repository twice, in other letters, is refused; a second admin who saves an old state is told', async () => {
    const t = await template()
    const again = await call(g.members.owner, 'specs.repositoryTemplates.create', {}, templateBody({ fullName: 'OCTO-Org/Service-Template' }))
    expect([again.status, reasonOf(again)]).toEqual([409, 'template_taken'])
    const now = (await call(g.members.owner, 'specs.repositoryTemplates.list')).body.items.find((x: { id: string }) => x.id === t.id)
    const first = await call(g.members.owner, 'specs.repositoryTemplates.update', { templateId: t.id }, { ...templateBody({ purpose: 'A web service, version 2' }), revision: now.revision })
    expect(first.body).toMatchObject({ purpose: 'A web service, version 2', revision: now.revision + 1 })
    const late = await call(g.members.admin, 'specs.repositoryTemplates.update', { templateId: t.id }, { ...templateBody({ purpose: 'Lost' }), revision: now.revision })
    expect([late.status, (late.body as { error: { code: string } }).error.code]).toEqual([409, 'stale_revision'])
    const other = await call(g.members.admin, 'specs.repositoryTemplates.create', {}, templateBody({ fullName: `${OWNER}/beta`, usableBy: 'org_admins' }))
    // the host is asked: beta is a repository, and no template
    expect([other.status, other.body.check]).toEqual([201, 'not_a_template'])
    const taken = await call(g.members.admin, 'specs.repositoryTemplates.update', { templateId: other.body.id }, { ...templateBody(), revision: 1 })
    expect([taken.status, reasonOf(taken)]).toEqual([409, 'template_taken'])
    expect((await call(g.members.admin, 'specs.repositoryTemplates.delete', { templateId: other.body.id })).status).toBe(204)
    expect((await call(g.members.admin, 'specs.repositoryTemplates.delete', { templateId: other.body.id })).status).toBe(404)
    expect((await call(g.members.admin, 'specs.repositoryTemplates.update', { templateId: other.body.id }, { ...templateBody(), revision: 1 })).status).toBe(404)
  })

  test('what is no repository path, no connection, no purpose or too long is refused; a repository Nexgile cannot see is kept and said', async () => {
    const refused = async (over: Record<string, unknown>) => (await call(g.members.admin, 'specs.repositoryTemplates.create', {}, templateBody(over))).status
    for (const fullName of ['', 'one', `${OWNER}/`, `${OWNER}/a/b`, `${OWNER}/..`, `${OWNER}/a b`, 'https://github.com/a/b', `${OWNER}/naïve`, `${OWNER}/${'x'.repeat(600)}`]) expect({ fullName, status: await refused({ fullName }) }).toEqual({ fullName, status: 400 })
    for (const purpose of ['', '   ', 'x'.repeat(501), 'two\nlines', 'turned \u202e round']) expect({ purpose, status: await refused({ purpose }) }).toEqual({ purpose, status: 400 })
    expect(await refused({ usableBy: 'everyone' })).toBe(400)
    expect(await refused({ installationId: crypto.randomUUID() })).toBe(400)
    // another organisation's owner with this one's connection: the same answer as for one that is nowhere
    const made = await app.call(outsider, 'POST', '/api/v1/orgs', { name: 'Elsewhere', slug: `elsewhere-${Date.now().toString(36)}` })
    const orgId = (made.body.org ?? made.body).id as string
    const answers = await Promise.all([github, crypto.randomUUID()].map((installationId) => call(outsider, 'specs.repositoryTemplates.create', { orgId }, templateBody({ installationId }))))
    expect(answers.map((x) => [x.status, x.body.error.details])).toEqual([[400, answers[1]!.body.error.details], [400, answers[1]!.body.error.details]])
    const unseen = await call(g.members.admin, 'specs.repositoryTemplates.create', {}, templateBody({ fullName: `${OWNER}/delta`, purpose: `${'日本語 🎯 '.repeat(20).trim()}` }))
    expect([unseen.status, unseen.body.check]).toEqual([201, 'not_seen'])
    await call(g.members.admin, 'specs.repositoryTemplates.delete', { templateId: unseen.body.id })
  })

  test('at most 50 of an organisation', async () => {
    const before = ((await g.w.t.admin`select count(*)::int as n from repository_templates where org_id = ${A}`) as Array<{ n: number }>)[0]!.n
    await g.w.t.admin`
      insert into repository_templates (id, org_id, installation_id, full_name, purpose, usable_by)
      select gen_random_uuid(), ${A}, ${github}, 'octo-org/filler-' || i, 'filler', 'org_admins' from generate_series(1, ${REPOSITORY_TEMPLATE_LIMITS.perOrg - before}::int) i`
    try {
      const over = await call(g.members.admin, 'specs.repositoryTemplates.create', {}, templateBody({ fullName: `${OWNER}/gamma` }))
      expect(over.status).toBe(422)
      expect(over.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'repository_templates_per_org', max: 50 } })
      expect((await call(g.members.viewer, 'specs.repositoryTemplates.list')).body.items).toHaveLength(50)
    } finally {
      await g.w.t.admin`delete from repository_templates where org_id = ${A} and purpose = 'filler'`
    }
  })
})

describe('the rule for names', () => {
  test('an admin sets it and takes it away; what is no rule is refused; the audit log says who, not which', async () => {
    const set = (nameRule: string | null, who = g.members.admin) => call(who, 'specs.repositoryTemplates.rule', {}, { nameRule })
    for (const bad of ['', '   ', 'a b', '{a', '{}', 'x'.repeat(201)]) expect({ bad, status: (await set(bad)).status }).toEqual({ bad, status: 400 })
    expect((await set('{svc,lib}-*')).body).toEqual({ nameRule: '{svc,lib}-*' })
    expect((await call(g.members.viewer, 'specs.repositoryTemplates.list')).body.nameRule).toBe('{svc,lib}-*')
    const before = (await audits('specs.repository_name_rule.updated')).length
    expect((await set('{svc,lib}-*', g.members.owner)).status).toBe(200)
    // nothing changed, nothing written
    expect((await audits('specs.repository_name_rule.updated')).length).toBe(before)
    expect((await set(null, g.members.owner)).body).toEqual({ nameRule: null })
    expect((await audits('specs.repository_name_rule.updated')).at(-1)).toMatchObject({ actor_id: g.members.owner.userId, details: { set: false } })
  })
})

describe('a repository on GitHub', () => {
  test('from the template to a connected repository: checked, opened, created by the person, connected', async () => {
    const t = await template()
    const p = await newProject({ spec: true })
    const params = { projectId: p.projectId }
    const free = await call(p.lead, 'specs.repositoryCreations.check', params, wanted(t.id, 'shop-api'))
    expect(free.body).toEqual({ fitsRule: true, name: 'not_seen', template: 'template', person: 'unknown', problem: null })

    const opened = await call(p.lead, 'specs.repositoryCreations.create', params, { ...wanted(t.id, 'shop-api'), description: 'Orders & "payments" of the shop' })
    expect(opened.status).toBe(201)
    const url = new URL(opened.body.createUrl)
    expect(`${url.origin}${url.pathname}`).toBe(`${g.fake.webUrl}/new`)
    expect(Object.fromEntries(url.searchParams)).toEqual({ template_owner: OWNER, template_name: 'service-template', owner: OWNER, name: 'shop-api', description: 'Orders & "payments" of the shop', visibility: 'private' })
    expect(opened.body).toMatchObject({ filled: true, fullName: `${OWNER}/shop-api`, url: `${g.fake.webUrl}/${OWNER}/shop-api`, templateName: `${OWNER}/service-template`, createdBy: { id: p.lead.userId } })
    // the App sees chosen repositories only here: the person is told where to add the new one
    expect(opened.body.accessUrl).toContain('/settings/installations/42')
    expect((await call(p.lead, 'specs.repositoryCreations.list', params)).body.items).toEqual([opened.body])

    const early = await call(p.lead, 'specs.repositoryCreations.connect', { ...params, creationId: opened.body.id }, {})
    expect([early.status, reasonOf(early)]).toEqual([409, 'repository_not_there'])

    expect(await onGitHub(opened.body.createUrl)).toMatchObject({ status: 201 })
    await gh(`/repos/${OWNER}/shop-api/protected-branches`, { branches: ['main'] })
    // a spec that the project has for its other code
    expect((await app.call(p.lead, 'POST', `/api/v1/orgs/${A}/spec-projects/${p.projectId}/specs`, { name: 'Refund within 14 days', type: 'feature' })).status).toBe(201)
    const connected = await call(p.lead, 'specs.repositoryCreations.connect', { ...params, creationId: opened.body.id }, {})
    expect(connected.status).toBe(200)
    expect(connected.body).toMatchObject({ repository: { fullName: `${OWNER}/shop-api` }, defaultBranch: 'main', protected: true, fromTemplate: true, export: { state: 'started' } })
    expect(connected.body.workItem.key).toBe(`SHOP${n}-1`)

    // the project has it as any other repository, with the work item; nothing waits any more
    const repositories = await app.call(p.lead, 'GET', `/api/v1/orgs/${A}/spec-projects/${p.projectId}/repositories`)
    expect(repositories.body.items).toEqual([connected.body.repository])
    const item = await app.call(p.lead, 'GET', `/api/v1/orgs/${A}/work-items/${connected.body.workItem.key}`)
    expect(item.body).toMatchObject({ title: 'Fill in what the template leaves open', type: 'chore' })
    // a project can have several such items: each says which repository it is about, and what it was made from
    expect(item.body.description.purpose).toStartWith(`The repository \`${OWNER}/shop-api\` was made from the template \`${OWNER}/service-template\`. `)
    expect((await call(p.lead, 'specs.repositoryCreations.list', params)).body.items).toEqual([])
    const [row] = (await g.w.t.admin`select state, connection_id, work_item_id, export_id from repository_creations where id = ${opened.body.id}`) as Array<Record<string, string>>
    expect(row).toEqual({ state: 'connected', connection_id: connected.body.repository.id, work_item_id: connected.body.workItem.id, export_id: connected.body.export.exportId })
    const exported = (await g.w.t.admin`select repository_id, include_project_documents as docs, cardinality(spec_ids) as specs from spec_exports where id = ${connected.body.export.exportId}`) as Array<{ repository_id: string; docs: boolean; specs: number }>
    // the project's own documents and skills go into the new repository, and no spec that was written for other code
    expect(exported[0]).toEqual({ repository_id: connected.body.repository.id, docs: true, specs: 0 })

    // the audit log has the person at both steps, and no name
    const [started] = (await audits('specs.repository.creation_started')).filter((e) => e.target_id === opened.body.id)
    const [created] = (await audits('specs.repository.created_from_template')).filter((e) => e.target_id === connected.body.repository.id)
    expect(started).toMatchObject({ actor_id: p.lead.userId, details: { project_id: p.projectId, template_id: t.id, provider: 'github' } })
    expect(created).toMatchObject({ actor_id: p.lead.userId, details: { project_id: p.projectId, template_id: t.id, provider: 'github', from_template: true } })
    expect(JSON.stringify([started, created])).not.toMatch(/shop-api|service-template|payments/)
  })

  test('before the person leaves: a name that is taken, a name against the rule, no template, an account that cannot open it', async () => {
    const t = await template()
    const p = await newProject()
    const params = { projectId: p.projectId }
    const checked = async (body: Record<string, unknown>) => (await call(p.lead, 'specs.repositoryCreations.check', params, body)).body
    const refused = async (body: Record<string, unknown>) => {
      const a = await call(p.lead, 'specs.repositoryCreations.create', params, body)
      return [a.status, reasonOf(a)]
    }
    expect((await checked(wanted(t.id, 'ALPHA'))).name).toBe('taken')
    expect(await refused(wanted(t.id, 'ALPHA'))).toEqual([409, 'repository_name_taken'])

    await call(g.members.admin, 'specs.repositoryTemplates.rule', {}, { nameRule: 'shop-*' })
    try {
      expect((await checked(wanted(t.id, 'billing'))).fitsRule).toBe(false)
      expect(await refused(wanted(t.id, 'billing'))).toEqual([409, 'repository_name_rule'])
      expect((await checked(wanted(t.id, 'shop-billing'))).fitsRule).toBe(true)
    } finally {
      await call(g.members.admin, 'specs.repositoryTemplates.rule', {}, { nameRule: null })
    }

    const plain = await template({ fullName: `${OWNER}/gamma` })
    expect((await checked(wanted(plain.id, 'shop-x'))).template).toBe('not_a_template')
    expect(await refused(wanted(plain.id, 'shop-x'))).toEqual([409, 'not_a_template'])
    await call(g.members.admin, 'specs.repositoryTemplates.delete', { templateId: plain.id })

    // the person's linked GitHub account has no role on the private template
    await g.w.t.admin`insert into user_git_identities (user_id, provider, host_user_id, login) values (${p.lead.userId}, 'github', 5002, 'octo-hidden-user')`
    expect((await checked(wanted(t.id, 'shop-y'))).person).toBe('may_not')
    expect(await refused(wanted(t.id, 'shop-y'))).toEqual([409, 'template_not_readable'])
    clearPersonAccessCache()
    await gh(`/repos/${OWNER}/service-template/collaborators`, { login: 'octo-hidden-user', role: 'read' })
    expect((await checked(wanted(t.id, 'shop-y'))).person).toBe('may')
    await gh(`/repos/${OWNER}/service-template/collaborators`, { login: 'octo-hidden-user', role: 'none' })

    for (const name of ['', 'a b', '..', 'x'.repeat(101), 'emoji-🎯', 'a/b']) expect({ name, status: (await call(p.lead, 'specs.repositoryCreations.check', params, wanted(t.id, name))).status }).toEqual({ name, status: 400 })
    expect((await call(p.lead, 'specs.repositoryCreations.check', params, wanted(t.id, 'shop-z', { owner: 'octo-big' }))).status).toBe(400)
    expect((await call(p.lead, 'specs.repositoryCreations.check', params, wanted(t.id, 'shop-z', { installationId: group, owner: 'acme' }))).status).toBe(400)
    expect((await call(p.lead, 'specs.repositoryCreations.check', params, wanted(crypto.randomUUID(), 'shop-z'))).status).toBe(404)
    expect((await call(p.lead, 'specs.repositoryCreations.create', params, { ...wanted(t.id, 'shop-z'), description: 'x'.repeat(351) })).status).toBe(400)
    expect((await call(p.lead, 'specs.repositoryCreations.list', params)).body.items).toEqual([])
  })

  test('who may: an admin of the project; not its editor, a member without it, a viewer or another organisation; a template for admins only for them', async () => {
    const t = await template()
    const p = await newProject()
    const params = { projectId: p.projectId }
    for (const [who, status] of [[p.editor, 403], [g.members.viewer, 404], [outsider, 404], [null, 401]] as const) {
      expect((await call(who, 'specs.repositoryCreations.list', params)).status).toBe(status)
      expect((await call(who, 'specs.repositoryCreations.check', params, wanted(t.id, 'nope'))).status).toBe(status)
      expect((await call(who, 'specs.repositoryCreations.create', params, wanted(t.id, 'nope'))).status).toBe(status)
      expect((await call(who, 'specs.repositoryCreations.connect', { ...params, creationId: crypto.randomUUID() }, {})).status).toBe(status)
      expect((await call(who, 'specs.repositoryCreations.cancel', { ...params, creationId: crypto.randomUUID() })).status).toBe(status)
    }
    const now = (await call(g.members.admin, 'specs.repositoryTemplates.list')).body.items.find((x: { id: string }) => x.id === t.id)
    await call(g.members.admin, 'specs.repositoryTemplates.update', { templateId: t.id }, { ...templateBody({ usableBy: 'org_admins' }), revision: now.revision })
    const list = await call(p.lead, 'specs.repositoryTemplates.list')
    expect(list.body.items.find((x: { id: string }) => x.id === t.id)).toMatchObject({ usableBy: 'org_admins', mayUse: false })
    const refused = await call(p.lead, 'specs.repositoryCreations.create', params, wanted(t.id, 'nope'))
    expect([refused.status, reasonOf(refused)]).toEqual([403, 'template_for_admins'])
    const admin = await call(g.members.admin, 'specs.repositoryCreations.create', params, wanted(t.id, 'by-an-admin'))
    expect(admin.status).toBe(201)
    // another project's creation is not there under this one
    const q = await newProject()
    expect((await call(q.lead, 'specs.repositoryCreations.connect', { projectId: q.projectId, creationId: admin.body.id }, {})).status).toBe(404)
    expect((await call(q.lead, 'specs.repositoryCreations.cancel', { projectId: q.projectId, creationId: admin.body.id })).status).toBe(404)
    expect((await call(p.lead, 'specs.repositoryCreations.cancel', { ...params, creationId: admin.body.id })).status).toBe(204)
    expect((await call(p.lead, 'specs.repositoryCreations.cancel', { ...params, creationId: admin.body.id })).status).toBe(404)
    await template()
  })

  test("the host's own refusals: a person who may not create there, a name taken meanwhile; then a repository Nexgile may not see", async () => {
    const t = await template()
    const p = await newProject()
    const params = { projectId: p.projectId }
    const opened = await call(p.lead, 'specs.repositoryCreations.create', params, wanted(t.id, 'shop-web'))
    await gh(`/accounts/${OWNER}/repository-creation`, { allowed: false })
    expect((await onGitHub(opened.body.createUrl)).text).toContain('You don’t have the permission to create repositories in octo-org.')
    await gh(`/accounts/${OWNER}/repository-creation`, { allowed: true })
    expect((await onGitHub(opened.body.createUrl, { change: { name: 'alpha' } })).text).toContain('The repository alpha already exists on this account.')
    // created without letting the App see it
    expect((await onGitHub(opened.body.createUrl, { grant: false })).status).toBe(201)
    const connect = () => call(p.lead, 'specs.repositoryCreations.connect', { ...params, creationId: opened.body.id }, {})
    const unseen = await connect()
    expect([unseen.status, reasonOf(unseen)]).toEqual([409, 'repository_not_there'])
    g.fixtures.installations.find((i) => i.id === 42)!.repositories.push(`${OWNER}/shop-web`)
    // a project without a spec has its product documents to export
    const connected = await connect()
    expect(connected.body).toMatchObject({ protected: false, fromTemplate: true, export: { state: 'started' }, workItem: { id: expect.any(String) } })
  })

  test('a repository of that name made without the template is connected, and the answer says it', async () => {
    const t = await template()
    const p = await newProject()
    const opened = await call(p.lead, 'specs.repositoryCreations.create', { projectId: p.projectId }, wanted(t.id, 'by-hand'))
    expect((await onGitHub(opened.body.createUrl, { change: { template: '' } })).status).toBe(201)
    const connected = await call(p.lead, 'specs.repositoryCreations.connect', { projectId: p.projectId, creationId: opened.body.id }, {})
    expect(connected.body.fromTemplate).toBe(false)
    // the work item does not claim the opposite
    const item = await app.call(p.lead, 'GET', `/api/v1/orgs/${A}/work-items/${connected.body.workItem.key}`)
    expect(item.body.description.purpose).toContain('but its host says that it was not made from it')
  })

  test('two tabs: one row for one name, and one connection', async () => {
    const t = await template()
    const p = await newProject()
    const params = { projectId: p.projectId }
    const both = await Promise.all([1, 2].map((i) => call(p.lead, 'specs.repositoryCreations.create', params, { ...wanted(t.id, i === 1 ? 'twice' : 'Twice'), description: `tab ${i}` })))
    expect(both.map((b) => b.status)).toEqual([201, 201])
    expect(new Set(both.map((b) => b.body.id)).size).toBe(1)
    expect((await call(p.lead, 'specs.repositoryCreations.list', params)).body.items).toHaveLength(1)
    await onGitHub(both[0]!.body.createUrl)
    const done = await Promise.all([1, 2].map(() => call(p.lead, 'specs.repositoryCreations.connect', { ...params, creationId: both[0]!.body.id }, {})))
    expect(done.map((d) => d.status).sort()).toEqual([200, 404])
    expect(((await g.w.t.admin`select count(*)::int as n from work_items where project_id = ${p.projectId}`) as Array<{ n: number }>)[0]!.n).toBe(1)
    // the name is taken from now on, also in another project
    const q = await newProject()
    expect(reasonOf(await call(q.lead, 'specs.repositoryCreations.create', { projectId: q.projectId }, wanted(t.id, 'twice')))).toBe('repository_name_taken')
  })

  test('the template is deleted meanwhile, the person starts again, at most 20 wait', async () => {
    const extra = await template({ fullName: `${OWNER}/beta` })
    await gh(`/repos/${OWNER}/beta/template`, { template: true })
    const p = await newProject()
    const params = { projectId: p.projectId }
    const opened = await call(p.lead, 'specs.repositoryCreations.create', params, wanted(extra.id, 'late'))
    await call(g.members.admin, 'specs.repositoryTemplates.delete', { templateId: extra.id })
    await onGitHub(opened.body.createUrl)
    const t = await template()
    // a second start of the same name would now be refused; the one that waits still connects
    expect(reasonOf(await call(p.lead, 'specs.repositoryCreations.create', params, wanted(t.id, 'late')))).toBe('repository_name_taken')
    expect((await call(p.lead, 'specs.repositoryCreations.connect', { ...params, creationId: opened.body.id }, {})).body.fromTemplate).toBe(true)
    await gh(`/repos/${OWNER}/beta/template`, { template: false })

    await g.w.t.admin`
      insert into repository_creations (id, org_id, project_id, template_name, installation_id, full_name)
      select gen_random_uuid(), ${A}, ${p.projectId}, 'octo-org/service-template', ${github}, 'octo-org/waits-' || i from generate_series(1, 20) i`
    const over = await call(p.lead, 'specs.repositoryCreations.create', params, wanted(t.id, 'one-more'))
    expect([over.status, over.body.error.details.limit]).toEqual([422, 'repository_creations_per_project'])
    // asked for again, a name that waits already is no new one
    expect((await call(p.lead, 'specs.repositoryCreations.create', params, wanted(t.id, 'waits-3'))).status).toBe(201)
    expect((await call(p.lead, 'specs.repositoryCreations.list', params)).body.items).toHaveLength(20)
  })

  test('GitHub does not answer: the check says so and stops nobody, connecting asks to try again', async () => {
    const t = await template()
    const p = await newProject()
    const params = { projectId: p.projectId }
    const opened = await call(p.lead, 'specs.repositoryCreations.create', params, wanted(t.id, 'patience'))
    await onGitHub(opened.body.createUrl)
    const clear = g.fake.fault({ path: /^\/repos\//, status: 503, times: 50 })
    try {
      expect((await call(p.lead, 'specs.repositoryCreations.check', params, wanted(t.id, 'other'))).body).toMatchObject({ name: 'not_asked', template: 'not_asked', problem: 'unavailable' })
      expect((await call(p.lead, 'specs.repositoryCreations.create', params, wanted(t.id, 'other'))).status).toBe(201)
      const connect = await call(p.lead, 'specs.repositoryCreations.connect', { ...params, creationId: opened.body.id }, {})
      expect([connect.status, reasonOf(connect), connect.headers.get('retry-after')]).toEqual([503, 'host_unavailable', '30'])
    } finally {
      clear()
    }
    expect((await call(p.lead, 'specs.repositoryCreations.connect', { ...params, creationId: opened.body.id }, {})).status).toBe(200)
  })

  test('the connection is suspended, then taken away: the list stays right', async () => {
    const t = await template()
    const p = await newProject()
    const params = { projectId: p.projectId }
    const opened = await call(p.lead, 'specs.repositoryCreations.create', params, wanted(t.id, 'orphan'))
    await g.w.t.admin`update git_installations set suspended_at = now() where id = ${github}`
    try {
      expect((await call(p.lead, 'specs.repositoryCreations.check', params, wanted(t.id, 'other'))).body).toMatchObject({ name: 'not_asked', problem: 'suspended' })
      const connect = await call(p.lead, 'specs.repositoryCreations.connect', { ...params, creationId: opened.body.id }, {})
      expect([connect.status, reasonOf(connect)]).toEqual([409, 'host_suspended'])
    } finally {
      await g.w.t.admin`update git_installations set suspended_at = null where id = ${github}`
    }
    await g.w.t.admin`update git_installations set removed_at = now() where id = ${github}`
    try {
      const list = await call(g.members.owner, 'specs.repositoryTemplates.list')
      expect(list.body.items.filter((x: { provider: string }) => x.provider === 'github')).toEqual([])
      expect(list.body.owners.map((o: { owner: string }) => o.owner)).toEqual(['acme'])
      expect((await call(p.lead, 'specs.repositoryCreations.list', params)).body.items).toEqual([])
      expect(reasonOf(await call(p.lead, 'specs.repositoryCreations.connect', { ...params, creationId: opened.body.id }, {}))).toBe('host_connection_removed')
      expect((await call(g.members.owner, 'specs.repositoryTemplates.delete', { templateId: t.id })).status).toBe(404)
    } finally {
      await g.w.t.admin`update git_installations set removed_at = null where id = ${github}`
    }
  })

  test('the switch is off: nobody starts, connects or changes; the list says so; giving up and deleting still work', async () => {
    const t = await template()
    const p = await newProject()
    const params = { projectId: p.projectId }
    const opened = await call(p.lead, 'specs.repositoryCreations.create', params, wanted(t.id, 'switched'))
    const flag = async (on: boolean) => {
      await changeFlag(g.w.t.db, 'specs.repository_templates', (before) => ({ ...(before ?? {}), enabled: true, denyOrgs: on ? [] : [A] }), { audit: g.w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SCP-9 test' })
      await g.w.deps.flags.refresh()
    }
    await flag(false)
    try {
      expect((await call(p.lead, 'specs.repositoryTemplates.list')).body.enabled).toBe(false)
      const off = async (who: Person, route: RouteName, prm: Record<string, string>, body: unknown) => {
        const a = await call(who, route, prm, body)
        return [a.status, a.body.error.code]
      }
      const disabled = [403, 'feature_disabled']
      expect(await off(p.lead, 'specs.repositoryCreations.check', params, wanted(t.id, 'x'))).toEqual(disabled)
      expect(await off(p.lead, 'specs.repositoryCreations.create', params, wanted(t.id, 'x'))).toEqual(disabled)
      expect(await off(p.lead, 'specs.repositoryCreations.connect', { ...params, creationId: opened.body.id }, {})).toEqual(disabled)
      expect(await off(g.members.admin, 'specs.repositoryTemplates.create', {}, templateBody({ fullName: `${OWNER}/gamma` }))).toEqual(disabled)
      expect(await off(g.members.admin, 'specs.repositoryTemplates.update', { templateId: t.id }, { ...templateBody(), revision: 1 })).toEqual(disabled)
      expect(await off(g.members.admin, 'specs.repositoryTemplates.rule', {}, { nameRule: 'x' })).toEqual(disabled)
      expect((await call(p.lead, 'specs.repositoryCreations.list', params)).body.items).toHaveLength(1)
      expect((await call(p.lead, 'specs.repositoryCreations.cancel', { ...params, creationId: opened.body.id })).status).toBe(204)
      expect((await call(g.members.admin, 'specs.repositoryTemplates.delete', { templateId: t.id })).status).toBe(204)
    } finally {
      await flag(true)
    }
  })
})

describe('a repository on GitLab', () => {
  const inGroup = (templateId: string, name: string, owner = 'acme') => ({ templateId, installationId: group, owner, name })
  const onGitLab = async (values: Record<string, string>) => {
    const res = await fetch(`http://127.0.0.1:${gitlab.port}/projects/new`, { method: 'POST', body: new URLSearchParams(values) })
    return { status: res.status, text: (await res.text()).replaceAll('&#x27;', "'") }
  }

  test('the page opens at the group, the values are typed there, and the project is connected', async () => {
    const t = await template({ installationId: group, fullName: 'acme/starter' })
    const p = await newProject({ spec: true })
    const params = { projectId: p.projectId }
    expect((await call(p.lead, 'specs.repositoryCreations.check', params, inGroup(t.id, 'Starter'))).body).toMatchObject({ name: 'taken', template: 'template', person: 'unknown' })
    expect(reasonOf(await call(p.lead, 'specs.repositoryCreations.create', params, inGroup(t.id, 'starter')))).toBe('repository_name_taken')

    const opened = await call(p.lead, 'specs.repositoryCreations.create', params, inGroup(t.id, 'web', 'acme/shop'))
    expect(opened.body).toMatchObject({ provider: 'gitlab', filled: false, accessUrl: null, fullName: 'acme/shop/web', url: 'https://gitlab.test/acme/shop/web', createUrl: 'https://gitlab.test/projects/new?namespace_id=78#create_from_template' })
    // after a reload, and for the project's other admins, the page still opens in the group
    const listed = await call(p.lead, 'specs.repositoryCreations.list', params)
    expect(listed.body.items.find((c: { id: string }) => c.id === opened.body.id)).toEqual(opened.body)

    gitlab.refuseCreation(78, true)
    expect(await onGitLab({ namespace_id: '78', name: 'web', template: 'acme/starter' })).toMatchObject({ status: 422, text: expect.stringContaining('not allowed to create projects in this namespace') })
    gitlab.refuseCreation(78, false)
    expect(await onGitLab({ namespace_id: '77', name: 'starter', template: 'acme/starter' })).toMatchObject({ status: 422, text: expect.stringContaining('has already been taken') })
    expect((await onGitLab({ namespace_id: '78', name: 'web', template: 'acme/starter' })).status).toBe(201)

    const connected = await call(p.lead, 'specs.repositoryCreations.connect', { ...params, creationId: opened.body.id }, {})
    // GitLab does not say what a project was made from
    expect(connected.body).toMatchObject({ repository: { fullName: 'acme/shop/web' }, defaultBranch: 'main', protected: true, fromTemplate: null, export: { state: 'started' } })
    expect((await audits('specs.repository.created_from_template')).at(-1)).toMatchObject({ actor_id: p.lead.userId, details: { provider: 'gitlab', from_template: null } })
  })

  test('an empty project is connected all the same: no branch, and the answer says why there is no merge request', async () => {
    const t = await template({ installationId: group, fullName: 'acme/starter' })
    const p = await newProject()
    const opened = await call(p.lead, 'specs.repositoryCreations.create', { projectId: p.projectId }, inGroup(t.id, 'empty'))
    gitlab.addProject({ id: 990, path: 'empty', groupId: 77, defaultBranch: null, branches: {} })
    const connected = await call(p.lead, 'specs.repositoryCreations.connect', { projectId: p.projectId, creationId: opened.body.id }, {})
    expect(connected.body).toMatchObject({ defaultBranch: null, protected: null, export: { state: 'not_started', reason: 'base_branch_not_found' }, workItem: { id: expect.any(String) } })
  })

  test('only the connected group and groups in it; GitLab too busy', async () => {
    const t = await template({ installationId: group, fullName: 'acme/starter' })
    const p = await newProject()
    const params = { projectId: p.projectId }
    for (const owner of ['elsewhere', 'acme-other', 'acme/../elsewhere']) expect({ owner, status: (await call(p.lead, 'specs.repositoryCreations.check', params, inGroup(t.id, 'web2', owner))).status }).toEqual({ owner, status: 400 })
    gitlab.failNext(4, 429, { path: /^\/api\/v4\/projects\// })
    expect((await call(p.lead, 'specs.repositoryCreations.check', params, inGroup(t.id, 'web2'))).body).toMatchObject({ name: 'not_asked', problem: 'rate_limited' })
  })
})

describe('list_repository_templates', () => {
  const SLUG = () => g.org.slug
  /** The tool as an agent of `who` calls it, with the chat's client and `scopes`. */
  async function tool(who: Person, args: Record<string, unknown>, o: { list?: boolean } = {}) {
    const issued = await issueInternalAgentToken(g.w.t.db, { userId: who.userId, orgId: A, projectId: args.projectId as string, scopes: ['specs:read'], ttlSeconds: 900, now: new Date(g.w.clock.now) })
    const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${issued.accessToken}` } } }))
    try {
      if (o.list) return { names: (await client.listTools()).tools.map((t) => t.name) }
      const { projectId: _, ...rest } = args
      // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields it needs
      return (await client.callTool({ name: 'list_repository_templates', arguments: rest })) as any
    } finally {
      await client.close()
    }
  }

  test('an agent reads the templates and the rule, proposes a name, and gets the form for a person; it creates nothing', async () => {
    await ensureInternalAgentClient(g.w.t.db)
    const t = await template()
    await template({ installationId: group, fullName: 'acme/starter' })
    await call(g.members.admin, 'specs.repositoryTemplates.rule', {}, { nameRule: 'shop-*' })
    const p = await newProject()
    const key = `SHOP${n}`
    try {
      const all = await tool(p.lead, { projectId: p.projectId, project: key })
      expect(all.isError).toBeFalsy()
      expect(all.structuredContent).toMatchObject({ nameRule: 'shop-*', name: null, formUrl: `${BASE}/o/${SLUG()}/specs/${key}/settings/repositories#new-repository` })
      expect(all.structuredContent.templates.map((x: { repository: string; mayUse: boolean }) => [x.repository, x.mayUse])).toEqual([['acme/starter', true], [`${OWNER}/service-template`, true]])
      const proposed = await tool(p.lead, { projectId: p.projectId, project: key, template: 'Octo-Org/service-template', name: 'shop-payments' })
      expect(proposed.structuredContent).toMatchObject({ name: { name: 'shop-payments', fitsRule: true }, formUrl: `${BASE}/o/${SLUG()}/specs/${key}/settings/repositories?template=${t.id}&name=shop-payments#new-repository` })
      expect((await tool(p.lead, { projectId: p.projectId, project: key, name: 'payments' })).structuredContent.name.fitsRule).toBe(false)
      expect((await tool(p.lead, { projectId: p.projectId, project: key, name: 'shop payments' })).structuredContent.name.fitsRule).toBe(false)
      const none = await tool(p.lead, { projectId: p.projectId, project: key, template: 'octo-org/not-one' })
      expect([none.isError, none.structuredContent.code]).toEqual([true, 'not_found'])
      // an editor of the project reads them; the form is not theirs
      const editor = await tool(p.editor, { projectId: p.projectId, project: key, template: t.id, name: 'shop-x' })
      expect(editor.structuredContent.formUrl).toBeNull()
      expect(editor.structuredContent.templates.every((x: { mayUse: boolean }) => !x.mayUse)).toBe(true)
      expect((await call(p.lead, 'specs.repositoryCreations.list', { projectId: p.projectId })).body.items).toEqual([])
    } finally {
      await call(g.members.admin, 'specs.repositoryTemplates.rule', {}, { nameRule: null })
    }
  })

  test('not listed and refused while the switch is off', async () => {
    const p = await newProject()
    const key = `SHOP${n}`
    expect((await tool(p.lead, { projectId: p.projectId }, { list: true })).names).toContain('list_repository_templates')
    // for everyone: a list has no organisation of its own
    const flag = async (on: boolean) => {
      await changeFlag(g.w.t.db, 'specs.repository_templates', () => ({ enabled: on }), { audit: g.w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SCP-9 test' })
      await g.w.deps.flags.refresh()
    }
    await flag(false)
    try {
      expect((await tool(p.lead, { projectId: p.projectId }, { list: true })).names).not.toContain('list_repository_templates')
      const off = await tool(p.lead, { projectId: p.projectId, project: key })
      expect([off.isError, off.structuredContent?.code]).toEqual([true, 'feature_disabled'])
    } finally {
      await flag(true)
    }
  })
})

test('no token of all this could create a repository, and none was asked for that', () => {
  const issued = [...g.fake.state.installationTokens.values()]
  expect(issued.length).toBeGreaterThan(0)
  for (const token of issued) {
    expect(Object.keys(token.permissions)).not.toContain('administration')
    expect(Object.keys(token.permissions)).not.toContain('workflows')
  }
  // and nothing was written on GitLab but by the person
  expect(gitlab.requests.filter((r) => /^(POST|PUT|DELETE) \/api\//.test(r))).toEqual([])
})
