/**
 * END-5: a coding tool of one person who works for two customers, whose projects even have the same key. It signs in once for both (OAuth),
 * so every key it names can mean either.
 *
 * - Both open: it is asked which one, for reading and for changing, and nothing changes before.
 * - The one refuses for now (suspended, no AI, other addresses only): the key does not quietly become the other's. Who has no role on the
 *   project there is not told that it exists.
 * - What goes over all organisations says with each row whose it is, and which organisation it left out.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { SpecsMcpToolName } from '@nexgile/platform-client/mcp-tools'
import { issueTestGrant } from '../../../test/helpers/oauth.ts'
import { addMember, BASE, createOrg, orgsWorld, uniqueEmail, type OrgsWorld, type Person } from '../../../test/helpers/two-orgs.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../specs/store.ts'
import { reindexSearch } from '../../specs/search/reindex.ts'
import { createWorkItem } from '../../specs/work-items/service.ts'

setDefaultTimeout(60_000)

interface Customer { id: string; slug: string; project: string; item: string }

let w: OrgsWorld
let consultant: Person
let owner: Person
let client: Client
let [amber, birch] = [] as unknown as [Customer, Customer]

async function customer(name: string): Promise<Customer> {
  const org = await createOrg(w, owner, name, `${name.toLowerCase()}-${Date.now().toString(36)}`)
  await addMember(w, org.id, consultant, 'editor')
  const made = await w.t.db.withOrg(org.id, async (tx) => {
    const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
    const as = { userId: owner.userId, source: 'person' as const }
    const project = await createProject(tx, sctx, as, { name: `${name} shop`, key: 'SHOP', visibility: 'private' })
    await putMember(tx, sctx, as, project.id, consultant.userId, 'editor')
    const item = await createWorkItem(tx, sctx, as, project.id, { title: `${name} checkout` })
    return { id: org.id, slug: org.slug, project: project.id, item: item.id }
  }, { userId: owner.userId })
  await reindexSearch({ db: w.t.db, auditSink: w.deps.auditSink }, { projectId: made.project })
  return made
}

async function ask(name: SpecsMcpToolName, args: Record<string, unknown>) {
  const res = (await client.callTool({ name, arguments: args })) as { isError?: boolean; structuredContent?: unknown; content: Array<{ text?: string }> }
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  return { ok: !res.isError, text: res.content.map((c) => c.text ?? '').join('\n'), data: res.structuredContent as any }
}
const statusIn = async (one: Customer) => ((await w.t.admin`select status from work_items where id = ${one.item}`) as Array<{ status: string }>)[0]!.status

beforeAll(async () => {
  w = await orgsWorld({ closed: ['cloud.company_map'] })
  ;[owner, consultant] = [await w.signIn(uniqueEmail('owner')), await w.signIn(uniqueEmail('consultant'))]
  ;[amber, birch] = [await customer('Amber'), await customer('Birch')]
  const { accessToken } = await issueTestGrant({ db: w.t.db, userId: consultant.userId, scopes: ['specs:read', 'specs:write'], resources: ['/mcp'], now: new Date(w.clock.now) })
  client = new Client({ name: 'claude-code', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } }))
}, 120_000)
afterAll(async () => {
  await client?.close()
  await w?.close()
}, 60_000)

describe('one key at two customers', () => {
  test('both open: it is asked which one is meant, nothing changes before, and with the organisation it works', async () => {
    for (const [name, args] of [['get_work_item', { item: 'SHOP-1' }], ['update_work_item_status', { item: 'SHOP-1', status: 'in_progress' }], ['list_spec_documents', { project: 'SHOP' }]] as const) {
      const answer = await ask(name, args)
      expect(answer).toMatchObject({ ok: false, data: { code: 'ambiguous_item', details: { organisations: [amber.slug, birch.slug] } } })
    }
    expect([await statusIn(amber), await statusIn(birch)]).toEqual(['backlog', 'backlog'])
    expect((await ask('get_work_item', { item: 'SHOP-1', organisation: amber.slug })).data.title).toBe('Amber checkout')
  })

  const SHUT = [
    ['is suspended', () => w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'a test', suspended_by = 'test' where id = ${amber.id}`, () => w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${amber.id}`],
  ] as const
  for (const [state, shut, open] of SHUT) {
    test(`the one ${state}: its key does not quietly become the other's`, async () => {
      await shut()
      try {
        for (const [name, args] of [['get_work_item', { item: 'SHOP-1' }], ['update_work_item_status', { item: 'SHOP-1', status: 'in_progress' }]] as const) {
          const answer = await ask(name, args)
          expect(answer).toMatchObject({ ok: false, data: { code: 'ambiguous_item' } })
          expect(answer.data.details.organisations.sort()).toEqual([amber.slug, birch.slug])
          expect(answer.text).toContain(`exists in ${birch.slug}, and in ${amber.slug} too, which refuses now`)
          expect(answer.text).not.toContain('Amber checkout')
        }
        expect(await statusIn(birch)).toBe('backlog')
        // named, it goes on
        expect((await ask('get_work_item', { item: 'SHOP-1', organisation: birch.slug })).data.title).toBe('Birch checkout')
        // without a role on the project there, nothing says that there is one
        await w.t.admin`delete from spec_project_members where project_id = ${amber.project} and user_id = ${consultant.userId}`
        const answer = await ask('get_work_item', { item: 'SHOP-1' })
        expect(answer.data.title).toBe('Birch checkout')
        expect(answer.text).not.toContain(amber.slug)
      } finally {
        await w.t.admin`insert into spec_project_members (org_id, project_id, user_id, role, added_by) values (${amber.id}, ${amber.project}, ${consultant.userId}, 'editor', ${owner.userId}) on conflict do nothing`
        await open()
      }
    })
  }

  test('what goes over all of them says whose each row is, and whom it left out', async () => {
    const projects = (await ask('list_projects', {})).data.projects as Array<{ organisation: string; name: string }>
    expect(projects.map((p) => [p.organisation, p.name]).sort()).toEqual([[amber.slug, 'Amber shop'], [birch.slug, 'Birch shop']])
    const items = await ask('list_work_items', { assignee: 'anyone' })
    expect(items.text).toContain(`**SHOP-1** of ${amber.slug} Amber checkout`)
    expect(items.text).toContain(`**SHOP-1** of ${birch.slug} Birch checkout`)
    const found = (await ask('search_specs', { query: 'checkout' })).text
    for (const [one, title] of [[amber, 'Amber checkout'], [birch, 'Birch checkout']] as const) expect(found.split('\n')[found.split('\n').indexOf(`In ${one.slug}:`) + 1]).toContain(title)
    // a full list says whom it did not ask
    const one = (await ask('search_specs', { query: 'checkout', limit: 1 })).text
    expect(one).toMatch(new RegExp(`The list was full before (${amber.slug}|${birch.slug}) was looked into`))
    await SHUT[0][1]()
    try {
      for (const [name, args] of [['list_projects', {}], ['list_work_items', { assignee: 'anyone' }], ['search_specs', { query: 'checkout' }]] as const) {
        const answer = await ask(name, args)
        expect([name, answer.ok, answer.text.includes('Birch'), answer.text.includes('Amber')]).toEqual([name, true, true, false])
        expect(answer.text).toContain(`Left out:\n- The organisation ${amber.slug} is suspended.`)
      }
    } finally {
      await SHUT[0][2]()
    }
  })
})
