/**
 * JSY-2.1 (#1090) against PostgreSQL and the made-up Jiras: every way to a work item but the page's own requests
 * (`sync.integration.ts`) meets a field that the item's ticket in Jira sets.
 *
 * - An MCP client that changes the item or its status, and an agent's proposal that a person applies: the sentence of the
 *   page, and nothing changed. What Jira does not set goes through.
 * - The box of the item's line in `tasks.md`: it follows the ticket, and one that somebody ticks is put back.
 * - The list and the brief: an item says which ticket it follows when its fields are asked for.
 * - An open page hears that a ticket is gone, is back, or has a value that cannot be applied, though the item did not change.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { BASE } from '../../../../test/helpers/two-orgs.ts'
import { readLiveDocument, startCollab, applyServerChange, type CollabService } from '../../../specs/collab/index.ts'
import { createSpec, DEFAULT_SPECS_LIMITS } from '../../../specs/store.ts'
import type { WorkItemsEnv } from '../../../specs/work-items/live.ts'
import { reconcileSpec } from '../../../specs/work-items/sync.ts'
import { A, add, app, call, clear, closeWorld, cloud, connect, drain, openWorld, P, project, w } from '../../__tests__/trackers-world.ts'
import { clearItems, item, itemPath, link, patch, read, set, settleAll, untilRead } from './sync-world.ts'

setDefaultTimeout(60_000)
let collab: CollabService
beforeAll(async () => {
  await openWorld('kways')
  collab = await startCollab({ db: w.t.db, config: { ...w.config.specsCollab, groupCommitMs: 20, materializeDebounceMs: 50, materializeMaxMs: 300 }, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
}, 120_000)
afterAll(async () => {
  await collab?.close()
  await closeWorld()
})
beforeEach(async () => {
  await clear()
  await clearItems()
})

const at = (key: string) => `https://fabrikam.atlassian.net/browse/${key}`
const sentence = (key: string) => `Jira sets this field. Change it in ${key}.`

/** A Jira project with one ticket and a work item that follows it. */
async function shop() {
  const p = cloud.project('SHOP', 'Web shop')
  const ticket = p.addTicket({ title: 'Share a basket' })
  const { id } = await add(await connect(), p.id)
  await drain(id)
  const key = await item({}, at(ticket))
  await set(id, { on: true })
  await settleAll()
  return { id, ticket, key }
}

/** An MCP client of the Owner. */
async function tool(name: string, args: Record<string, unknown>): Promise<{ isError?: boolean; structuredContent?: Record<string, unknown> }> {
  const { accessToken } = await issueTestGrant({ db: w.t.db, userId: P.owner.userId, scopes: ['specs:read', 'specs:write'], resources: ['/mcp'], now: new Date(w.clock.now) })
  const client = new Client({ name: 'claude-code', version: '2.1.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } }))
  try {
    return (await client.callTool({ name, arguments: args })) as { isError?: boolean; structuredContent?: Record<string, unknown> }
  } finally {
    await client.close()
  }
}

test('an MCP client: the same sentence for a field and for the status, nothing changed; what Jira does not set goes through', async () => {
  const { ticket, key } = await shop()
  const before = await read(key)
  for (const [name, args] of [
    ['update_work_item', { item: key, title: 'Mine' }],
    ['update_work_item', { item: key, priority: 'low', labels: ['mine'] }],
    ['update_work_item_status', { item: key, status: 'in_progress' }],
  ] as const) {
    const refused = await tool(name, args)
    expect([name, refused.isError, refused.structuredContent]).toEqual([name, true, expect.objectContaining({ code: 'set_in_tracker', message: sentence(ticket) })])
  }
  expect(await read(key)).toEqual(before)
  // CWK-8: it is the next one all the same. Jira says who has it and how far it is, so nobody takes it here, and no other one is given instead
  await tool('update_work_item', { item: key, acceptance: ['The other person sees the basket.'] })
  const ready = await read(key)
  const project = key.split('-')[0]!
  expect((await tool('get_next_work_item', { project })).structuredContent).toMatchObject({ item: { key } })
  const taken = await tool('start_next_work_item', { project })
  expect([taken.isError, taken.structuredContent]).toEqual([true, expect.objectContaining({ code: 'set_in_tracker', message: `${key} is the next one, and nothing was changed. ${sentence(ticket)}` })])
  expect(await read(key)).toEqual(ready)
  expect((await tool('update_work_item', { item: key, labels: ['mine'], purpose: 'Ours' })).isError).toBeUndefined()
  expect(await read(key)).toMatchObject({ title: 'Share a basket', labels: [{ name: 'mine' }], description: { purpose: 'Ours' } })
})

test('a proposal of the agent that cancels the item: the sentence when a person applies it, and nothing of the proposal is done', async () => {
  const { ticket, key, id } = await shop()
  const [other, follows] = [await read(await item({ title: 'No ticket' }, null)), await read(key)]
  const [chatId, messageId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const cancel = (i: typeof other) => ({ item: { id: i.id, key: i.key, title: i.title }, version: i.version, cancel: true, reason: 'Nobody needs it.' })
  const proposals = [{ id: 'p1', kind: 'work_item_changes', summary: 'Tidy up', changes: [cancel(other), cancel(follows)], applied: null }]
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${project}, ${P.owner.userId})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd, proposals) values (${messageId}, ${A}, ${chatId}, 'agent', 'done', 0.5, ${JSON.stringify(proposals)}::text::jsonb)`
  const apply = () => call(P.owner, 'POST', `/api/v1/orgs/${A}/agent-chats/${chatId}/messages/${messageId}/apply`, { proposalId: 'p1' })
  const refused = await apply()
  expect([refused.status, refused.body.error]).toEqual([409, expect.objectContaining({ code: 'set_in_tracker', message: sentence(ticket), details: expect.objectContaining({ item: key }) })])
  expect([(await read(other.key)).status, (await read(key)).status]).toEqual(['backlog', 'backlog'])
  // Jira gives the status back: the same proposal goes through
  await set(id, { owners: { status: 'none' } })
  expect((await apply()).status).toBe(200)
  expect([(await read(other.key)).status, (await read(key)).status]).toEqual(['canceled', 'canceled'])
})

test("the box of the item's line in tasks.md follows the ticket, and one that a person ticks is put back", async () => {
  const p = cloud.project('SHOP', 'Web shop')
  const [first, second] = [p.addTicket({ title: 'Send the email' }), p.addTicket({ title: 'Accept a link once' })]
  const { id } = await add(await connect(), p.id)
  await drain(id)
  const actor = { userId: P.owner.userId, source: 'person' as const }
  const made = await w.t.db.withOrg(A, (tx) => createSpec(tx, { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }, actor, project, { name: 'Sign-in links', type: 'feature', markdown: { tasks: '# Implementation Plan\n\n- [ ] 1. Send the email\n- [ ] 2. Accept a link once\n' } }), { userId: P.owner.userId })
  const tasks = made.documents.find((d) => d.kind === 'tasks')!
  const env: WorkItemsEnv = { db: w.t.db, work: { audit: w.deps.auditSink, now: () => w.clock.now }, logger: w.deps.logger }
  const markdown = async () => (await readLiveDocument(A, tasks.id, ({ doc, adapter, kind }) => adapter.toMarkdown(doc, kind)))!
  const generated = (await call(P.owner, 'POST', `/api/v1/orgs/${A}/specs/${made.spec.id}/work-items/generate`)).body as { created: string[] }
  const [mail, once] = generated.created as [string, string]
  await link(mail, at(first))
  await link(once, at(second))
  await set(id, { on: true })
  await settleAll()

  // the ticket moves on: so does the box
  cloud.change(first, { status: 'In Progress' })
  await untilRead(id)
  await reconcileSpec(env, A, made.spec.id)
  expect((await read(mail)).status).toBe('in_progress')
  expect(await markdown()).toContain('- [-] 1. Send the email')
  // the line sets the title, the ticket does not
  expect((await read(mail)).ticket?.sets).not.toContain('title')

  // somebody ticks both boxes in the document: Jira says that nothing is done yet
  await applyServerChange(A, tasks.id, { kind: 'api', actorUserId: P.owner.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, adapter.toMarkdown(doc, kind).replace(/- \[[ -]\] ([12])\./g, '- [x] $1.'), kind, 'test'))
  expect(await markdown()).toContain('- [x] 2. Accept a link once')
  await reconcileSpec(env, A, made.spec.id)
  expect([(await read(mail)).status, (await read(once)).status]).toEqual(['in_progress', 'backlog'])
  expect(await markdown()).toMatch(/- \[-\] 1\. Send the email[\s\S]*- \[ \] 2\. Accept a link once/)
  // Jira gives the status back: a tick counts again
  await set(id, { owners: { status: 'none' } })
  await applyServerChange(A, tasks.id, { kind: 'api', actorUserId: P.owner.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, adapter.toMarkdown(doc, kind).replace('- [ ] 2.', '- [x] 2.'), kind, 'test'))
  await reconcileSpec(env, A, made.spec.id)
  expect((await read(once)).status).toBe('done')
})

test('the list says which ticket an item follows, also when only some fields are asked for', async () => {
  const { ticket, key } = await shop()
  await item({ title: 'No ticket' }, null)
  for (const query of ['', '?fields=title', '?fields=title&fields=status']) {
    const { items } = (await call(P.owner, 'GET', `/api/v1/orgs/${A}/spec-projects/${project}/work-items${query}`)).body as { items: Array<{ key: string; ticket?: { key: string; sets: string[] } }> }
    expect([query, items.map((i) => [i.key, i.ticket?.key ?? null]).toSorted()]).toEqual([query, [[key, ticket], [expect.any(String), null]].toSorted()] as never)
  }
  expect((await patch(key, { status: 'done' })).status).toBe(409)
})

test('an open page hears of a ticket that is gone, back, or cannot be applied, though the item did not change', async () => {
  const { id, ticket, key } = await shop()
  const { id: itemId, version } = await read(key)
  const heard = async () => ((await w.t.admin`select data from spec_activity where object_id = ${itemId} and verb = 'specs.work_item.ticket_changed' order by id`) as Array<{ data: { there: boolean; problems: string[] } }>).map(({ data }) => [data.there, data.problems])
  expect(await heard()).toEqual([])
  cloud.change(ticket, { priority: 'Feueralarm' })
  await untilRead(id)
  cloud.change(ticket, { text: null })
  await untilRead(id)
  expect(await heard()).toEqual([[true, ['priority']]])
  cloud.remove(ticket)
  for (let i = 0; i < 15 && (await read(key)).ticket!.there; i++) await untilRead(id)
  expect(await heard()).toEqual([[true, ['priority']], [false, []]])
  expect((await read(key)).version).toBe(version)
  expect((await call(P.owner, 'GET', itemPath(key))).status).toBe(200)
})
