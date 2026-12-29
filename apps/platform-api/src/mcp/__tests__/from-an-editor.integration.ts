/**
 * A developer works from their own editor (#1865): what an agent outside the product is told, on PostgreSQL and over the
 * protocol. The shop of `areas/__tests__/world.ts`: Wes is an Editor of all of it, Sue of the part Shipping, Nora has no role.
 *
 * Each test is something that an agent was told too little or nothing about, so that it told its person something wrong:
 * the features of a project, a key in small letters, who may do what was refused, a part, an archived project, how much a
 * list leaves out, a repository that is not connected.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { SPECS_MCP_LIMITS, SPECS_MCP_TOOLS, type SpecsMcpToolName } from '@nexgile/platform-client/mcp-tools'
import { BASE, type Person } from '../../../test/helpers/two-orgs.ts'
import { createTheme } from '../../feedback/service.ts'
import { insertToken } from '../../modules/api-tokens/store.ts'
import { areaWorld, SECRET, traces, type AreaWorld } from '../../specs/areas/__tests__/world.ts'
import { createProjectDoc, updateProjectDoc } from '../../specs/project-docs.ts'
import { archiveProject, connectRepository, createProject, putMember, updateProject } from '../../specs/store.ts'
import { createWorkItem, updateWorkItem, type WorkItemsContext } from '../../specs/work-items/service.ts'

setDefaultTimeout(60_000)

// biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
type Answer = { ok: boolean; text: string; data: any }

let s: AreaWorld
const clients = new Map<string, Client>()

async function clientOf(person: Person, scopes = ['specs:read', 'specs:write']): Promise<Client> {
  const key = `${person.userId} ${scopes.join(' ')}`
  const have = clients.get(key)
  if (have) return have
  const at = new Date(s.w.clock.now)
  const { token } = await s.w.t.db.withOrg(s.A, (tx) =>
    insertToken(tx, { kind: 'personal', userId: person.userId, name: `Editor ${key.slice(0, 40)}`, scopes, serviceRole: null, createdBy: person.userId, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000) }),
  )
  const client = new Client({ name: 'claude-code', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => s.w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  clients.set(key, client)
  return client
}

/** A tool's answer; what succeeded has to pass the tool's own schema, as a strict client checks it. */
async function ask(person: Person, name: SpecsMcpToolName, args: Record<string, unknown> = {}): Promise<Answer> {
  const res = (await (await clientOf(person)).callTool({ name, arguments: args })) as { isError?: boolean; structuredContent?: unknown; content: Array<{ text?: string }> }
  if (!res.isError) SPECS_MCP_TOOLS[name].output.parse(res.structuredContent)
  return { ok: !res.isError, text: res.content.map((c) => c.text ?? '').join('\n'), data: res.structuredContent }
}

const lead = () => ({ userId: s.P.lead.userId, source: 'person' as const })
const as = <T>(run: Parameters<typeof s.w.t.db.withOrg<T>>[1], who: Person = s.P.lead) => s.w.t.db.withOrg(s.A, run, { userId: who.userId })
const items = (): WorkItemsContext => ({ audit: s.w.deps.auditSink, now: () => s.w.clock.now })
/** A project of its own that Wes may edit. */
const project = (name: string, key: string) =>
  as(async (tx) => {
    const p = await createProject(tx, s.sctx, { userId: s.P.owner.userId, source: 'person' }, { name, key, visibility: 'private' })
    await putMember(tx, s.sctx, { userId: s.P.owner.userId, source: 'person' }, p.id, s.P.lead.userId, 'owner')
    await putMember(tx, s.sctx, { userId: s.P.owner.userId, source: 'person' }, p.id, s.P.whole.userId, 'editor')
    return p
  }, s.P.owner)

beforeAll(async () => {
  s = await areaWorld()
}, 120_000)
afterAll(async () => {
  for (const c of clients.values()) await c.close()
  await s?.w.close()
}, 60_000)

describe('the documents of the project itself', () => {
  test('they stand in the list after the specs, and the index of the specification says where the features are', async () => {
    const all = await ask(s.P.whole, 'list_spec_documents', { project: 'SHOP' })
    expect(all.data).toMatchObject({ total: { specs: 4, documents: 5 }, nextCursor: null })
    expect(all.data.documents.find((d: { name: string }) => d.name === 'parcels')).toMatchObject({ id: s.features.parcels, kind: 'feature', parent: s.features.shipping })
    expect((await ask(s.P.whole, 'read_spec_index', { project: 'SHOP' })).text).toContain('4 feature documents say what the product does today: list_spec_documents with kind feature names them.')
  })

  test('one is read by its name, also by the one it had before; a wrong name says where the right ones are', async () => {
    const { id } = await as((tx) => createProjectDoc(tx, s.sctx, lead(), s.project.id, { kind: 'system_design', name: 'label-printer', title: 'Label printer', scope: 'overview' }))
    await as((tx) => updateProjectDoc(tx, s.sctx, lead(), id, { name: 'label-service' }))
    for (const spec of ['label-service', 'label-printer']) expect((await ask(s.P.whole, 'read_spec_document', { project: 'shop', kind: 'system_design', spec })).data).toMatchObject({ id, kind: 'system_design' })
    // another one takes the name of before
    const next = await as((tx) => createProjectDoc(tx, s.sctx, lead(), s.project.id, { kind: 'system_design', name: 'label-printer', title: 'Label printer 2', scope: 'overview', exportPath: '.nexgile/steering/design-label-printer-2.md' }))
    expect((await ask(s.P.whole, 'read_spec_document', { project: 'SHOP', kind: 'system_design', spec: 'label-printer' })).data.id).toBe(next.id)
    const wrong = await ask(s.P.whole, 'read_spec_document', { project: 'SHOP', kind: 'system_design', spec: 'labelprinter' })
    expect(wrong).toMatchObject({ ok: false, data: { code: 'not_found' } })
    expect(wrong.text).toContain('list_spec_documents with kind system_design has the names.')
  })

  test('the same name in two projects asks for the project', async () => {
    const other = await project('Second shop', 'SECND')
    await as((tx) => createProjectDoc(tx, s.sctx, lead(), other.id, { kind: 'feature', name: 'pricing', title: 'Pricing' }))
    const both = await ask(s.P.whole, 'read_spec_document', { kind: 'feature', spec: 'pricing' })
    expect(both).toMatchObject({ ok: false, data: { code: 'ambiguous_item' } })
    expect([...both.data.details.projects].sort()).toEqual(['SECND', 'SHOP'])
    expect((await ask(s.P.whole, 'read_spec_document', { kind: 'feature', spec: 'pricing', project: 'secnd' })).ok).toBe(true)
  })
})

describe('a list of a big project', () => {
  test('feedback themes come 50 at a time in the order that was asked for', async () => {
    const p = await project('Many wishes', 'WISH')
    const env = { ...s.w.deps, audit: s.w.deps.auditSink, now: () => s.w.clock.now } as unknown as Parameters<typeof createTheme>[1]
    await as(async (tx) => {
      for (let n = 1; n <= 60; n++) await createTheme(tx, env, { userId: s.P.lead.userId }, p.id, { title: `Wish ${n}` })
    })
    const first = await ask(s.P.whole, 'list_feedback_themes', { project: 'WISH' })
    expect(first.data).toMatchObject({ total: 60, nextCursor: String(SPECS_MCP_LIMITS.themes) })
    expect(first.text).toStartWith('Feedback themes of WISH (1 to 50 of 60):')
    expect(first.text).toEndWith('More follow: call again with cursor 50.')
    const second = await ask(s.P.whole, 'list_feedback_themes', { project: 'WISH', cursor: '50' })
    expect(second.data).toMatchObject({ total: 60, nextCursor: null })
    expect([...first.data.themes, ...second.data.themes].map((t: { key: string }) => t.key)).toEqual(Array.from({ length: 60 }, (_, i) => `THM-${i + 1}`))
    expect((await ask(s.P.whole, 'list_feedback_themes', { project: 'WISH', cursor: '60' })).text).toBe('WISH has 60 of these themes: none is left after 60.')
    expect((await ask(s.P.whole, 'list_feedback_themes', { project: 'WISH', status: 'shipped' })).text).toBe('WISH has no feedback themes with status shipped.')
  })
})

describe('keys', () => {
  test('small letters and spaces around a key name the same item and project, in every place that takes one', async () => {
    const [mine, other] = [s.shipping.itemKey, s.both.itemKey]
    expect((await ask(s.P.whole, 'get_work_item', { item: ` ${mine.toLowerCase()} ` })).data.key).toBe(mine)
    expect((await ask(s.P.whole, 'list_work_items', { project: 'shop', assignee: 'anyone' })).data.items.length).toBeGreaterThan(1)
    expect((await ask(s.P.whole, 'update_work_item', { item: mine.toLowerCase(), addDependencies: [other.toLowerCase()] })).ok).toBe(true)
    expect((await ask(s.P.whole, 'get_work_item', { item: mine })).data.dependencies).toEqual([expect.objectContaining({ key: other })])
    expect((await ask(s.P.whole, 'update_work_item', { item: mine, removeDependencies: [other] })).ok).toBe(true)
    expect(await ask(s.P.whole, 'get_work_item', { item: 'shop 1' })).toMatchObject({ ok: false, data: { code: 'invalid_input' } })
  })

  test('the key that a project had before still names it', async () => {
    const p = await project('Renamed shop', 'OLDKEY')
    await as((tx) => updateProject(tx, s.sctx, lead(), p.id, { key: 'NEWKEY' }))
    expect((await ask(s.P.whole, 'list_spec_documents', { project: 'oldkey' })).text).toStartWith('The project NEWKEY has no specs')
  })
})

describe('what somebody may not do', () => {
  test('a refusal names the roles that may, and says that nothing was changed', async () => {
    const p = await project('Roles', 'ROLES')
    const item = await as((tx) => createWorkItem(tx, items(), lead(), p.id, { title: 'Look' }))
    await as((tx) => putMember(tx, s.sctx, lead(), p.id, s.P.nora.userId, 'viewer'))
    const refused = await ask(s.P.nora, 'update_work_item_status', { item: `ROLES-${item.number}`, status: 'in_progress' })
    expect(refused).toMatchObject({ ok: false, data: { code: 'forbidden' } })
    expect([...refused.data.details.roles].sort()).toEqual(['admin', 'editor', 'owner'])
    expect(refused.text).toContain('Nothing was changed: this needs the role Editor, Admin or Owner on the whole project')
    expect((await ask(s.P.nora, 'add_comment', { item: `ROLES-${item.number}`, body: 'Hello' })).text).toContain('this needs the role Commenter, Editor, Admin or Owner')
    // in the project of a system that was switched off no role helps, so nobody is sent for one
    const [plan, closing] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await s.w.t.admin`insert into parity_plans (id, org_id, project_id, name, old_project_name) values (${plan}, ${s.A}, ${p.id}, 'The old shop', 'Roles')`
    await s.w.t.admin`insert into parity_closings (id, org_id, project_id, plan_id, read_only_project_id, switched_off_on, closed_at) values (${closing}, ${s.A}, ${p.id}, ${plan}, ${p.id}, '2026-12-01', now())`
    for (const who of [s.P.whole, s.P.nora]) {
      const off = await ask(who, 'update_work_item_status', { item: `ROLES-${item.number}`, status: 'in_progress' })
      expect(off).toMatchObject({ ok: false, data: { code: 'forbidden' } })
      expect(off.text).toMatch(/switched off/)
      expect(off.text).not.toContain('needs the role')
    }
    expect((await ask(s.P.whole, 'list_projects')).data.projects.find((x: { key: string }) => x.key === 'ROLES')).toMatchObject({ readOnly: true })
  })

  test('somebody with a part of the project is told so with every list, and nothing of the rest is named', async () => {
    const mine = (await ask(s.P.sue, 'list_projects')).data.projects.find((p: { key: string }) => p.key === 'SHOP')
    expect(mine.part).toEqual([expect.stringContaining('Shipping')])
    expect((await ask(s.P.whole, 'list_projects')).data.projects.find((p: { key: string }) => p.key === 'SHOP').part).toBeUndefined()
    for (const [tool, args] of [['list_spec_documents', {}], ['list_spec_documents', { kind: 'feature' }], ['list_spec_documents', { kind: 'product' }], ['read_spec_index', {}]] as const) {
      const part = await ask(s.P.sue, tool, { project: 'SHOP', ...args })
      expect({ tool, args, said: part.text.includes('has a part of this project') }).toEqual({ tool, args, said: true })
      expect(traces(s, JSON.stringify(part))).toEqual([])
      expect((await ask(s.P.whole, tool, { project: 'SHOP', ...args })).text).not.toContain('has a part of this project')
    }
    expect((await ask(s.P.sue, 'list_spec_documents', { project: 'SHOP' })).data).toMatchObject({ total: { specs: 2, documents: 2 } })
    // a name outside the part is not known, whether it exists or not
    const [outside, nowhere] = [await ask(s.P.sue, 'read_spec_document', { project: 'SHOP', kind: 'feature', spec: 'pricing' }), await ask(s.P.sue, 'read_spec_document', { project: 'SHOP', kind: 'feature', spec: 'nowhere' })]
    expect(outside.text.replace('pricing', 'nowhere')).toBe(nowhere.text)
    expect(outside.ok).toBe(false)
  })
})

describe('a project that was archived', () => {
  test('whoever had it open is told that it was archived and until when it can come back; for others it does not exist', async () => {
    const p = await project(`Archived ${SECRET}`, 'GONE')
    const item = await as((tx) => createWorkItem(tx, items(), lead(), p.id, { title: 'Left' }))
    await as((tx) => archiveProject(tx, s.sctx, lead(), p.id))
    for (const [tool, args] of [['get_work_item', { item: `gone-${item.number}` }], ['list_spec_documents', { project: 'GONE' }], ['list_work_items', { project: p.id }]] as const) {
      const said = await ask(s.P.whole, tool, args)
      expect(said).toMatchObject({ ok: false, data: { code: 'not_found', details: { reason: 'archived', project: 'GONE' } } })
      expect(said.text).toMatch(/was archived on \d{4}-\d\d-\d\d.*restore it from Archived on the Specs home until \d{4}-\d\d-\d\d/)
      for (const who of [s.P.sue, s.P.nora]) {
        const none = await ask(who, tool, args)
        expect(none).toMatchObject({ ok: false, data: { code: 'not_found' } })
        expect(JSON.stringify(none)).not.toMatch(new RegExp(`archived|${SECRET}`))
      }
    }
  })
})

describe('what a list of work items leaves out', () => {
  test('finished dependencies are no longer waited for; the text says whose items these are, and what an empty list does not show', async () => {
    const p = await project('Order of work', 'ORDER')
    const [first, second] = await as(async (tx) => [await createWorkItem(tx, items(), lead(), p.id, { title: 'First' }), await createWorkItem(tx, items(), lead(), p.id, { title: 'Second', assigneeId: s.P.whole.userId })])
    expect((await ask(s.P.whole, 'update_work_item', { item: `ORDER-${second!.number}`, addDependencies: [`ORDER-${first!.number}`] })).ok).toBe(true)
    const before = await ask(s.P.whole, 'list_work_items', { project: 'ORDER' })
    expect(before.text).toStartWith('1 open work item of the person you work for')
    expect(before.data.items[0]).toMatchObject({ waitsFor: [`ORDER-${first!.number}`] })
    await as((tx) => updateWorkItem(tx, items(), lead(), first!.id, { status: 'done' }))
    const after = await ask(s.P.whole, 'list_work_items', { project: 'ORDER' })
    expect(after.data.items[0]).toMatchObject({ doneBefore: [`ORDER-${first!.number}`] })
    expect(after.data.items[0].waitsFor).toBeUndefined()
    expect(after.text).toContain(`after ORDER-${first!.number} (finished)`)
    // nobody gave Lena an item
    expect((await ask(s.P.lead, 'list_work_items', { project: 'ORDER' })).text).toContain('With assignee anyone or unassigned you see the others.')
  })
})

describe('a pull request of a repository that is not connected', () => {
  test('the answer names the connected ones and who can connect another', async () => {
    const p = await project('Code', 'CODE')
    const item = await as((tx) => createWorkItem(tx, items(), lead(), p.id, { title: 'Build' }))
    const url = 'https://github.com/acme/elsewhere/pull/12'
    expect((await ask(s.P.whole, 'link_pull_request', { item: `CODE-${item.number}`, url })).text).toContain('which is connected to none. An Admin or Owner of the project connects it')
    const [installation, repository, name] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), `acme-${Date.now().toString(36)}/app`]
    await s.w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by) values
      (${installation}, ${s.A}, 'github', ${String(Date.now())}, 'acme', 'organization', 'selected', ${{ contents: 'read' }}::jsonb, ${s.P.owner.userId})`
    await s.w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at) values
      (${repository}, ${s.A}, ${installation}, 'github', ${String(Date.now() + 1)}, ${name}, 'main', true, ${`https://github.com/${name}`}, ${`https://github.com/${name}.git`}, now(), now())`
    await as((tx) => connectRepository(tx, s.sctx, lead(), p.id, { gitRepositoryId: repository }))
    const refused = await ask(s.P.whole, 'link_pull_request', { item: `CODE-${item.number}`, url })
    expect(refused).toMatchObject({ ok: false, data: { code: 'repository_not_connected' } })
    expect(refused.text).toContain(name)
    expect(refused.text).toContain('add_comment')
  })
})
