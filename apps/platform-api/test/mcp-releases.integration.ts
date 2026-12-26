/**
 * SCP-4 on PostgreSQL: `read_spec_document` with a release through the Specs MCP server (HTTP, the MCP client). "The
 * version of June" of a spec's requirements by its spec and kind (the name it had then or has now), by the document's
 * id, after it was renamed and after it was deleted, in pages; a name whatever its case; a name that no release has, a
 * document the release does not hold, a planned release, a deleted one; releases of two projects with one name; another
 * organisation, a member without a role and one the document is shared with; the kill switch. #1723: `list_work_items`
 * with a release gives the items it recorded with their status of then. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../src/modules/oauth/internal-agent.ts'
import { createSpecsFixture, type SpecsFixture } from '../src/specs/__tests__/fixtures.ts'
import { createFrozenRelease, type FreezeEnv } from '../src/specs/releases/freeze.ts'
import { freezeEnv } from '../src/specs/releases/routes.ts'
import { createRelease, deleteRelease } from '../src/specs/releases/store.ts'
import { createProject, createSpec, deleteSpec } from '../src/specs/store.ts'
import { createWorkItem } from '../src/specs/work-items/service.ts'
import { BASE, orgsWorld, type OrgsWorld, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)

interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}

let w: OrgsWorld
let f: SpecsFixture
let app: WorldApp
let flags: FlagService
let env: FreezeEnv
const flagRows = staticFlagSource()
let A = ''
const tokens: string[] = []
const JUNE = '# Requirements: Checkout\n\n## Requirement 1: Pay by card\n\n1. THE SYSTEM SHALL take a card, as agreed in June 東京 😀\n'
const NOW = '# Requirements: Checkout\n\nWritten anew in July.\n'
const spec = { id: '', slug: '', requirements: '', design: '' }

const setText = (documentId: string, markdown: string) =>
  w.t.admin`update spec_documents set markdown = ${markdown}, markdown_sha256 = ${new Bun.CryptoHasher('sha256').update(markdown).digest('hex')}, size_bytes = ${Buffer.byteLength(markdown)}, revision = revision + 1 where id = ${documentId}`
const freeze = (name: string, projectId = f.project.id) => createFrozenRelease(env, { ...f.people.owner, source: 'person' }, A, projectId, { name, kind: 'baseline' })

beforeAll(async () => {
  w = await orgsWorld()
  flags = new FlagService({ env: 'test', source: flagRows, logger: w.deps.logger, refreshMs: 60_000 })
  await flags.start()
  app = w.app({ deps: { flags } })
  env = freezeEnv(w.deps)
  f = await createSpecsFixture(w.t.db)
  A = f.orgA.id
  await ensureInternalAgentClient(w.t.db)
  const made = await f.inA((tx) => createSpec(tx, f.ctx, f.people.owner, f.project.id, { name: 'Checkout', type: 'feature', description: 'x' }), f.people.owner.userId)
  Object.assign(spec, { id: made.spec.id, slug: made.spec.slug, ...Object.fromEntries(made.documents.map((d) => [d.kind, d.id])) })
  await setText(spec.requirements, JUNE)
  await freeze('June 2026')
  await setText(spec.requirements, NOW)
}, 120_000)

afterAll(async () => {
  const logs = w?.lines.join('\n') ?? ''
  await flags?.stop()
  await w?.close()
  expect(logs.includes('as agreed in June')).toBe(false)
  expect(logs.includes('June 2026')).toBe(false)
  expect(tokens.filter((t) => logs.includes(t))).toEqual([])
})

/** A chat of `who` in the fixture's project with an answer streaming, called through a client with its token. */
async function call(who: { userId: string }, name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const chatId = Bun.randomUUIDv7()
  const messageId = Bun.randomUUIDv7()
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${f.project.id}, ${who.userId})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5)`
  const issued = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId: f.project.id, scopes: ['specs:read'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
  tokens.push(issued.accessToken)
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${issued.accessToken}` } } }),
  )
  try {
    return (await client.callTool({ name, arguments: args })) as ToolResult
  } finally {
    await client.close()
  }
}
const read = (who: { userId: string }, args: Record<string, unknown>) => call(who, 'read_spec_document', args)
const codeOf = (r: ToolResult): string | null => (r.isError ? r.structuredContent.code : null)
const textOf = (r: ToolResult) => r.content.map((x) => x.text ?? '').join('\n')

describe('read_spec_document with a release', () => {
  test('the version of June by spec and kind and by id, whatever the case of the name; without a release the text of today', async () => {
    const byKind = { spec: spec.slug, kind: 'requirements' }
    const today = await read(f.people.viewer, byKind)
    expect(today.structuredContent).toMatchObject({ markdown: NOW, id: spec.requirements })
    expect(today.structuredContent.release).toBeUndefined()
    for (const args of [{ ...byKind, release: 'June 2026' }, { ...byKind, release: ' june 2026 ', project: f.project.key }, { document: spec.requirements, release: 'JUNE 2026' }, { spec: spec.id, kind: 'requirements', release: 'June 2026' }]) {
      const june = await read(f.people.viewer, args)
      expect([codeOf(june), june.structuredContent.markdown]).toEqual([null, JUNE])
      expect(june.structuredContent).toMatchObject({ id: spec.requirements, kind: 'requirements', truncated: false, release: { name: 'June 2026', frozenAt: expect.stringMatching(/^\d{4}-/) } })
      expect(textOf(june)).toContain('As it was in the release "June 2026", frozen at')
    }
    // in pages, as without a release
    const page = await read(f.people.viewer, { ...byKind, release: 'June 2026', offset: 2, limit: 12 })
    expect(page.structuredContent).toMatchObject({ markdown: JUNE.slice(2, 14), offset: 2, total: JUNE.length, truncated: true })
  })

  test('a name no release has answers with the names there are; so does a planned one; a document it does not hold is not found', async () => {
    await f.inA((tx) => createRelease(tx, env, { ...f.people.owner, source: 'person' }, f.project.id, { name: 'Planned one', kind: 'release' }, { freezing: false }), f.people.owner.userId)
    for (const release of ['Yune 2026', 'Planned one']) {
      const none = await read(f.people.viewer, { spec: spec.slug, kind: 'requirements', release })
      expect(codeOf(none)).toBe('not_found')
      expect(textOf(none)).toContain('The newest releases there are: "June 2026".')
      expect(none.structuredContent.details.releases).toEqual(['June 2026'])
    }
    const later = await f.inA((tx) => createSpec(tx, f.ctx, f.people.owner, f.project.id, { name: 'Later', type: 'feature', description: 'x' }), f.people.owner.userId)
    expect(codeOf(await read(f.people.viewer, { spec: later.spec.slug, kind: 'design', release: 'June 2026' }))).toBe('not_found')
    expect(codeOf(await read(f.people.viewer, { document: Bun.randomUUIDv7(), release: 'June 2026' }))).toBe('not_found')
    for (const release of ['', 'x'.repeat(101), 'a\nb']) expect((await read(f.people.viewer, { spec: spec.slug, kind: 'design', release })).isError).toBe(true)
  })

  test('a member without a role on the project hears nothing of it, not even the names; a document shared with them opens it as it is now only', async () => {
    const who = f.people.commenter
    await w.t.admin`delete from spec_project_members where project_id = ${f.project.id} and user_id = ${who.userId}`
    await w.t.admin`update spec_projects set visibility = 'private' where id = ${f.project.id}`
    const ask = { document: spec.requirements, release: 'June 2026' }
    const without = await read(who, ask)
    expect(codeOf(without)).toBe('not_found')
    expect(textOf(without)).not.toContain('newest releases')
    await w.t.admin`insert into spec_document_shares (org_id, project_id, document_id, user_id, role, shared_by) values (${A}, ${f.project.id}, ${spec.requirements}, ${who.userId}, 'viewer', ${f.people.owner.userId})`
    const shared = await read(who, ask)
    expect(codeOf(shared)).toBe('not_found')
    expect(textOf(shared)).not.toContain('newest releases')
  })

  test('releases of two projects with one name: the spec’s own project decides, and with the same spec name the caller names the project', async () => {
    const other = await f.inA((tx) => createProject(tx, f.ctx, f.people.owner, { name: 'Other shop', key: 'OSHOP', description: '', visibility: 'organisation' }, { builtinSkills: false }), f.people.owner.userId)
    const twin = await f.inA((tx) => createSpec(tx, f.ctx, f.people.owner, other.id, { name: 'Checkout', type: 'feature', description: 'x' }), f.people.owner.userId)
    await freeze('June 2026', other.id)
    const args = { spec: 'checkout', kind: 'requirements', release: 'June 2026' }
    const both = await read(f.people.owner, args)
    expect(codeOf(both)).toBe('ambiguous_item')
    expect(both.structuredContent.details.projects.sort()).toEqual([f.project.key, 'OSHOP'].sort())
    expect((await read(f.people.owner, { ...args, project: 'OSHOP' })).structuredContent.id).toBe(twin.documents.find((d) => d.kind === 'requirements')!.id)
    expect((await read(f.people.owner, { document: spec.requirements, release: 'June 2026' })).structuredContent.markdown).toBe(JUNE)
    await w.t.admin`update spec_projects set archived_at = now() where id = ${other.id}`
  })

  test('after the spec was renamed, by both names; after it was deleted, still; once the release is deleted, no more', async () => {
    await w.t.admin`update specs set slug = 'till', title = 'Till' where id = ${spec.id}`
    for (const name of ['checkout', 'till']) expect((await read(f.people.viewer, { spec: name, kind: 'requirements', release: 'June 2026' })).structuredContent.markdown).toBe(JUNE)
    await f.inA((tx) => deleteSpec(tx, f.ctx, f.people.owner, spec.id), f.people.owner.userId)
    expect(codeOf(await read(f.people.viewer, { document: spec.requirements }))).toBe('not_found')
    for (const args of [{ spec: 'checkout', kind: 'requirements' }, { document: spec.requirements }]) expect((await read(f.people.viewer, { ...args, release: 'June 2026' })).structuredContent.markdown).toBe(JUNE)

    flagRows.rows.set('specs.releases', { enabled: false })
    await flags.refresh()
    const off = await read(f.people.viewer, { document: spec.requirements, release: 'June 2026' })
    expect([codeOf(off), off.structuredContent.details]).toEqual(['feature_disabled', { flag: 'specs.releases' }])
    flagRows.rows.delete('specs.releases')
    await flags.refresh()

    const [row] = (await w.t.admin`select id from spec_releases where project_id = ${f.project.id} and name = 'June 2026'`) as [{ id: string }]
    await f.inA((tx) => deleteRelease(tx, env, { ...f.people.owner, source: 'person' }, row.id, 'Made again'), f.people.owner.userId)
    expect(codeOf(await read(f.people.viewer, { document: spec.requirements, release: 'June 2026' }))).toBe('not_found')
  })
})

describe('list_work_items with a release', () => {
  // asked which status an item had in a release, the agent gave today's: no tool read what the release recorded
  const items = (args: Record<string, unknown>, who = f.people.viewer) => call(who, 'list_work_items', { project: f.project.key, ...args })
  const keys: Record<string, string> = {}
  let returns = { id: '', slug: '' }

  beforeAll(async () => {
    await f.inA(async (tx) => {
      const made = await createSpec(tx, f.ctx, f.people.owner, f.project.id, { name: 'Returns', type: 'feature', description: 'x' })
      returns = { id: made.spec.id, slug: made.spec.slug }
      for (const [title, body] of [['Print a label', { specId: made.spec.id }], ['Show a code 東京 <b>', { specId: made.spec.id }], ['Buy a cake', {}]] as const) {
        const item = await createWorkItem(tx, { audit: f.ctx.audit, now: Date.now }, f.people.owner, f.project.id, { title, ...body })
        keys[title] = `${f.project.key}-${item.number}`
      }
    }, f.people.owner.userId)
    await w.t.admin`update work_items set status = 'in_progress' where project_id = ${f.project.id} and title = 'Print a label'`
    await freeze('July 2026')
    await w.t.admin`update work_items set status = 'in_review' where project_id = ${f.project.id} and title = 'Print a label'`
    await w.t.admin`delete from work_items where project_id = ${f.project.id} and title = 'Buy a cake'`
  })

  test('each item as it was then, also one that moved on or was deleted since; without a release the items of today', async () => {
    const today = await items({ assignee: 'anyone' })
    expect(today.structuredContent.items.map((i: { key: string; status: string }) => [i.key, i.status])).toContainEqual([keys['Print a label'], 'in_review'])
    expect(today.structuredContent.release).toBeUndefined()
    const then = await items({ release: 'july 2026' })
    expect(codeOf(then)).toBeNull()
    const { release, items: now } = then.structuredContent
    expect([now, release.name, release.total, release.matching]).toEqual([[], 'July 2026', 3, 3])
    expect(release.items).toContainEqual({ key: keys['Print a label'], title: 'Print a label', type: 'feature', status: 'in_progress', statusName: 'In progress', spec: { slug: returns.slug, title: 'Returns' } })
    expect(release.items).toContainEqual(expect.objectContaining({ key: keys['Buy a cake'], title: 'Buy a cake', spec: null }))
    expect(textOf(then)).toContain('holds 3 work items. Each is given as it was in that moment, not as it is today:')
    expect(textOf(then)).toContain(`- **${keys['Print a label']}** Print a label (In progress, feature, spec returns)`)
  })

  test('by status and by spec, in pages; what a release does not keep is refused in words', async () => {
    const running = await items({ release: 'July 2026', status: ['in_progress'], assignee: 'anyone' })
    expect(running.structuredContent.release).toMatchObject({ total: 3, matching: 1, items: [{ key: keys['Print a label'] }] })
    expect(textOf(running)).toContain('holds 3 work items, 1 of them match.')
    for (const spec of [returns.slug, returns.id]) expect((await items({ release: 'July 2026', spec })).structuredContent.release.matching).toBe(2)
    expect((await items({ release: 'July 2026', spec: 'no-such-spec' })).structuredContent.release).toMatchObject({ total: 3, matching: 0, items: [] })
    const first = await items({ release: 'July 2026', limit: 2 })
    expect([first.structuredContent.release.items.length, first.structuredContent.nextCursor]).toEqual([2, '2'])
    const rest = await items({ release: 'July 2026', limit: 2, cursor: '2' })
    expect([rest.structuredContent.release.items.length, rest.structuredContent.nextCursor]).toEqual([1, null])
    expect(new Set([...first.structuredContent.release.items, ...rest.structuredContent.release.items].map((i: { key: string }) => i.key)).size).toBe(3)
    for (const args of [{ assignee: 'me' }, { assignee: 'unassigned' }, { document: spec.design }, { cursor: 'x1' }]) expect(codeOf(await items({ release: 'July 2026', ...args }))).toBe('invalid_input')
  })

  test('a name no release has answers with the names there are; who has no role hears none; the kill switch', async () => {
    const none = await items({ release: 'August 2026' })
    expect(codeOf(none)).toBe('not_found')
    expect(none.structuredContent.details.releases).toContain('July 2026')
    const without = await items({ release: 'July 2026' }, f.people.commenter)
    expect(codeOf(without)).toBe('not_found')
    expect(textOf(without)).not.toContain('newest releases')
    flagRows.rows.set('specs.releases', { enabled: false })
    await flags.refresh()
    expect(codeOf(await items({ release: 'July 2026' }))).toBe('feature_disabled')
    expect(codeOf(await items({ assignee: 'anyone' }))).toBeNull()
    flagRows.rows.delete('specs.releases')
    await flags.refresh()
  })
})
