/**
 * CAG-1 on PostgreSQL: the coding agents' write tools of the Specs MCP server (`create_work_item`, `update_work_item`,
 * `create_knowledge_note`, `suggest_knowledge_change`, `create_feedback_theme`) with HND-06's real grants, SPC-10's
 * work items, SPC-04's suggestions on SPC-04's co-editing service, SAG-02 and KB-3's notes and SAG-05's feedback.
 *
 * Covered: each tool as an Editor (what it makes, its history or suggestion with source `mcp` and the client's
 * registered name), a Viewer and a Commenter (`forbidden`), a person of another organisation (`not_found`), a
 * `specs:read` token (HTTP 403 insufficient_scope), the Ask the agent chat's client (not listed, `forbidden`); a status
 * argument naming `update_work_item_status`; dependencies (a loop, another project's item, one the item does not wait
 * for) with nothing of the call kept; `expectedVersion`; a title a task line owns; a note made empty with its text as
 * suggestions, a name taken, a credential refused; a suggestion on a KB-3 note, on a note written before KB-3 (its
 * document made first), on an organisation's note (owners and admins only), on an uploaded file (refused); a theme with
 * items moved into it, an unknown item, the title's limit in characters; a `requestId` retried and reused; emoji and
 * the length limits; the kill switch `specs.coding_agent_writes` (off, and off for another organisation only); and the
 * audit rows. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { WorkItemEvent, type OAuthScope } from '@nexgile/platform-client'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { createNote } from '../src/knowledge/files.ts'
import { createUploads } from '../src/knowledge/uploads.ts'
import { SPECS_AGENT_CLIENT_ID } from '../src/mcp/client-tools.ts'
import { startCollab, type CollabService } from '../src/specs/collab/index.ts'
import { createSpecsFixture, type SpecsFixture } from '../src/specs/__tests__/fixtures.ts'
import { createProject, createSpec, putMember } from '../src/specs/store.ts'
import { eventJson, findItem, listEvents, readItem, type WorkItemRow } from '../src/specs/work-items/records.ts'
import { createWorkItem } from '../src/specs/work-items/service.ts'
import { createWorkItemsFixture, type WorkItemsFixture } from '../src/specs/work-items/__tests__/fixtures.ts'
import { issueTestGrant } from './helpers/oauth.ts'
import { BASE, orgsWorld, type OrgsWorld, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(30_000)

interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}

const FLAG = 'specs.coding_agent_writes'
const CREDENTIAL = ['sk', 'live', 'Zq8wE2rT4yU6iO8pA1sD'].join('-')
/** Registered clients, one per part of this file, so that no part reaches the 60 writes an hour of one grant. */
const CLIENTS = { items: 'cag1-items', notes: 'cag1-notes', themes: 'cag1-themes', refusals: 'cag1-refusals', switch: 'cag1-switch' } as const

let w: OrgsWorld
let f: SpecsFixture
let items: WorkItemsFixture
let collab: CollabService
let app: WorldApp
const flagRows = staticFlagSource()
let flags: FlagService
let A = ''
/** A project of organisation A the editor is a member of, with an item (NXC-1). */
const other = { projectId: '', itemKey: '' }

beforeAll(async () => {
  w = await orgsWorld()
  flags = new FlagService({ env: 'test', source: flagRows, logger: w.deps.logger, refreshMs: 60_000 })
  await flags.start()
  app = w.app({ deps: { flags } })
  collab = await startCollab({ db: w.t.db, config: w.config.specsCollab, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  f = await createSpecsFixture(w.t.db)
  items = await createWorkItemsFixture(w.t.db, f)
  A = f.orgA.id
  await w.t.admin`update users set display_name = 'Dana Editor' where id = ${f.people.editor.userId}`
  await w.t.admin`
    insert into oauth_clients (id, kind, client_name, redirect_uris, allowed_resources)
    values (${SPECS_AGENT_CLIENT_ID}, 'first_party', 'Nexgile Ask the agent', array['https://localhost/never'], array['/mcp'])
    on conflict (id) do nothing`
  for (const [i, id] of Object.values(CLIENTS).entries()) {
    await w.t.admin`
      insert into oauth_clients (id, kind, client_name, redirect_uris, allowed_resources)
      values (${id}, 'registered', ${id === CLIENTS.items ? 'Claude Code' : `CAG-1 ${id}`}, ${[`http://127.0.0.1:${7100 + i}/callback`]}::text[], array['/mcp'])
      on conflict (id) do nothing`
  }
  await f.inA(async (tx) => {
    const p = await createProject(tx, f.ctx, f.people.owner, { name: 'Other project', key: 'NXC', description: 'CAG-1', visibility: 'private' })
    other.projectId = p.id
    await putMember(tx, f.ctx, f.people.owner, p.id, f.people.editor.userId, 'editor')
    const item = await createWorkItem(tx, { audit: f.ctx.audit, now: Date.now }, f.people.owner, p.id, { title: 'Other item' })
    other.itemKey = `NXC-${item.number}`
  }, f.people.owner.userId)
}, 120_000)

afterAll(async () => {
  await collab?.close()
  await flags?.stop()
  await w?.close()
})

// ── helpers ─────────────────────────────────────────────────────────────────

async function connect(token: string, name = 'claude-code'): Promise<Client> {
  const client = new Client({ name, version: '2.1.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
      fetch: (url, init) => app.fetch(String(url), init),
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  )
  return client
}

const grantOf = (who: { userId: string }, clientId: string, scopes: OAuthScope[] = ['specs:read', 'specs:write']) =>
  issueTestGrant({ db: w.t.db, userId: who.userId, scopes, resources: ['/mcp'], now: new Date(w.clock.now), clientId })

async function as<T>(who: { userId: string }, clientId: string, fn: (c: Client) => Promise<T>): Promise<T> {
  const c = await connect((await grantOf(who, clientId)).accessToken)
  try {
    return await fn(c)
  } finally {
    await c.close()
  }
}

const call = async (c: Client, name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => (await c.callTool({ name, arguments: args })) as ToolResult
const codeOf = (r: ToolResult): string | null => (r.isError ? (r.structuredContent as { code: string }).code : null)
const messageOf = (r: ToolResult): string => (r.isError ? (r.structuredContent as { message: string }).message : '')
const detailsOf = (r: ToolResult): Record<string, unknown> => (r.isError ? ((r.structuredContent as { details?: Record<string, unknown> }).details ?? {}) : {})
const ok = (r: ToolResult): ToolResult => {
  expect(r.isError ? r.structuredContent : null).toBeNull()
  return r
}

const itemNow = (key: string): Promise<WorkItemRow> =>
  f.inA(async (tx) => {
    const at = await findItem(tx, key)
    const row = at && (await readItem(tx, at.id))
    if (!row) throw new Error(`${key} is gone`)
    return row
  }, f.people.owner.userId)

const count = async (q: Promise<unknown>): Promise<number> => Number(((await q) as Array<{ n: number }>)[0]!.n)
/** What a refused call must leave as it is: items, notes, suggestions and themes of organisations A and B. */
async function written(): Promise<{ items: number; notes: number; suggestions: number; themes: number; triaged: string }> {
  return {
    items: await count(w.t.admin`select count(*)::int as n from work_items where org_id in (${A}, ${f.orgB.id})`),
    notes: await count(w.t.admin`select count(*)::int as n from knowledge_files where org_id in (${A}, ${f.orgB.id})`),
    suggestions: await count(w.t.admin`select count(*)::int as n from spec_suggestions where org_id in (${A}, ${f.orgB.id})`),
    themes: await count(w.t.admin`select count(*)::int as n from feedback_themes where org_id in (${A}, ${f.orgB.id})`),
    triaged: ((await w.t.admin`select coalesce(string_agg(number || ':' || coalesce(theme_id::text, '-') || ':' || status, ',' order by number), '') as s from feedback_items where org_id = ${A}`) as Array<{ s: string }>)[0]!.s,
  }
}

async function setFlag(rules: Record<string, unknown> | null): Promise<void> {
  if (rules) flagRows.rows.set(FLAG, rules)
  else flagRows.rows.delete(FLAG)
  await flags.refresh()
}

/**
 * A note of NEX (or of the organisation) as the owner writes it: with its editor document (KB-3), or a plain one. Its
 * bytes are in the object store of the app the tools run in, which opens a plain note's document from them.
 */
async function noteOf(projectId: string | null, name: string, markdown: string, documents: boolean): Promise<{ id: string; documentId: string | null }> {
  const file = await createNote(w.t.db, { audit: w.deps.auditSink, config: w.config.knowledge }, app.deps.objects, { userId: f.people.owner.userId }, { orgId: A, projectId, name, markdown, documents })
  return { id: file.id, documentId: file.documentId }
}

// ── create_work_item ────────────────────────────────────────────────────────

describe('create_work_item', () => {
  test('an Editor records a backlog item with every field: source mcp, "via Claude Code", the dependency, the labels; the answer and its text', async () => {
    const res = await as(f.people.editor, CLIENTS.items, (c) =>
      call(c, 'create_work_item', {
        project: f.project.key,
        title: 'Rotate the signing key 🔑 before the release',
        purpose: 'The signing key is **two years old**.',
        acceptance: ['The old key is revoked', 'Tokens signed with the new key verify'],
        outOfScope: 'Rotating the database password.',
        type: 'chore',
        priority: 'high',
        labels: ['security', 'release 🚀'],
        dependsOn: [items.keys[0]!],
      }),
    )
    ok(res)
    const item = res.structuredContent.item
    expect(item).toMatchObject({ title: 'Rotate the signing key 🔑 before the release', type: 'chore', priority: 'high', spec: null, dependsOn: [items.keys[0]], version: expect.any(Number) })
    expect(item.key).toMatch(new RegExp(`^${f.project.key}-\\d+$`))
    expect([...item.labels].sort()).toEqual(['release 🚀', 'security'])
    expect(item.url).toEndWith(`/o/${f.orgA.slug}/specs/${f.project.key}/items/${item.key}`)
    expect(res.content[0]?.text).toContain(`Created **${item.key}**`)
    expect(res.content[0]?.text).toContain(`the backlog of ${f.project.key}`)
    expect(res.content[0]?.text).toContain('unassigned')
    const row = await itemNow(item.key)
    expect(row).toMatchObject({ purpose: 'The signing key is **two years old**.', acceptance: ['The old key is revoked', 'Tokens signed with the new key verify'], outOfScope: 'Rotating the database password.', assigneeId: null, specId: null })
    // criterion 1: the history's first row is "created … via <client>" (the client's registered name), and the dependency
    const events = (await w.t.admin`
      select field, source, source_ref, actor_user_id from work_item_events where item_id = ${item.id} order by id`) as Array<{ field: string; source: string; source_ref: string | null; actor_user_id: string | null }>
    expect(events[0]).toEqual({ field: 'created', source: 'mcp', source_ref: 'Claude Code', actor_user_id: f.people.editor.userId })
    expect(events.find((e) => e.field === 'dependencies')).toMatchObject({ source: 'mcp', source_ref: 'Claude Code' })
    // the item page's history (the route's page) shows it "via Claude Code", as the person
    const page = await f.inA((tx) => listEvents(tx, item.id, { limit: 100 }), f.people.editor.userId)
    const shown = page.items.map(eventJson).find((e) => e.field === 'created')
    expect(shown).toMatchObject({ source: 'mcp', sourceRef: 'Claude Code', actorUserId: f.people.editor.userId, actorName: 'Dana Editor' })
    expect(WorkItemEvent.safeParse(shown).success).toBe(true)
  })

  test("in a spec: the item is the spec's; an unknown spec is not_found and nothing is made", async () => {
    await as(f.people.editor, CLIENTS.items, async (c) => {
      const res = ok(await call(c, 'create_work_item', { project: f.project.key, spec: f.spec.slug, title: 'Add a test for the expired link' }))
      expect(res.structuredContent.item.spec).toBe(f.spec.slug)
      expect(res.content[0]?.text).toContain(`the spec ${f.spec.slug}`)
      expect((await itemNow(res.structuredContent.item.key)).specId).toBe(f.spec.id)
      const before = await written()
      expect(codeOf(await call(c, 'create_work_item', { project: f.project.key, spec: 'no-such-spec', title: 'Lost' }))).toBe('not_found')
      expect(await written()).toEqual(before)
    })
  })

  test("the criteria of the spec that the item meets are kept on it; an id the spec does not have, or criteria without a spec, make nothing", async () => {
    const requirements = '# Requirements\n\n## Requirement 1: Links\n\n### Acceptance Criteria\n\n1. WHEN a link is an hour old THE SYSTEM SHALL refuse it\n'
    const made = await f.inA((tx) => createSpec(tx, f.ctx, f.people.owner, f.project.id, { name: `Links ${Date.now().toString(36)}`, type: 'feature', markdown: { requirements } }), f.people.owner.userId)
    await as(f.people.editor, CLIENTS.items, async (c) => {
      const res = ok(await call(c, 'create_work_item', { project: f.project.key, spec: made.spec.slug, title: 'Refuse old links', criteria: ['1.1', `${made.spec.slug}:1.1`] }))
      expect((await itemNow(res.structuredContent.item.key)).requirementIds).toEqual(['1.1'])
      const before = await written()
      const unknown = await call(c, 'create_work_item', { project: f.project.key, spec: made.spec.slug, title: 'Lost', criteria: ['9.9'] })
      expect([codeOf(unknown), unknown.content[0]?.text]).toEqual(['invalid_input', expect.stringContaining(`9.9 (criteria) is not a criterion of the spec ${made.spec.slug} (its criteria are 1.1)`)])
      const backlog = await call(c, 'create_work_item', { project: f.project.key, title: 'Lost', criteria: ['1.1'] })
      expect([codeOf(backlog), backlog.content[0]?.text]).toEqual(['invalid_input', expect.stringContaining('an item of the backlog has no spec')])
      expect(await written()).toEqual(before)
    })
  })

  test('a dependency on an item of another project, or a parent there, is invalid_input naming the argument, and nothing is made', async () => {
    await as(f.people.editor, CLIENTS.items, async (c) => {
      const before = await written()
      const dep = await call(c, 'create_work_item', { project: f.project.key, title: 'Waits elsewhere', dependsOn: [items.keys[1]!, other.itemKey] })
      expect(codeOf(dep)).toBe('invalid_input')
      expect(messageOf(dep)).toContain(`dependsOn (${other.itemKey}): must be a work item of the same project`)
      const parent = await call(c, 'create_work_item', { project: f.project.key, title: 'Child elsewhere', parent: other.itemKey })
      expect(codeOf(parent)).toBe('invalid_input')
      expect(messageOf(parent)).toContain('parent: must be a work item of the same project')
      expect(await written()).toEqual(before)
    })
  })

  test('the input is strict and bounded: a status, an empty or 301-character title, 21 labels, a repeated dependency', async () => {
    await as(f.people.editor, CLIENTS.refusals, async (c) => {
      const before = await written()
      for (const args of [
        { project: f.project.key, title: 'With a status', status: 'done' },
        { project: f.project.key, title: '' },
        { project: f.project.key, title: 'x'.repeat(301) },
        { project: f.project.key, title: 'Two lines\nof title' },
        { project: f.project.key, title: 'Labels', labels: Array.from({ length: 21 }, (_, i) => `l${i}`) },
        { project: f.project.key, title: 'Twice', dependsOn: [items.keys[0]!, items.keys[0]!] },
      ]) {
        expect(codeOf(await call(c, 'create_work_item', args))).toBe('invalid_input')
      }
      expect(await written()).toEqual(before)
      // 300 characters of emoji are 300 characters
      const long = ok(await call(c, 'create_work_item', { project: f.project.key, title: '🧪'.repeat(300) }))
      expect([...long.structuredContent.item.title].length).toBe(300)
    })
  })

  test('a requestId retried answers the first item and makes one; reused with other arguments, request_id_reused', async () => {
    await as(f.people.editor, CLIENTS.items, async (c) => {
      const args = { project: f.project.key, title: 'Once only', requestId: 'cag1-create-once' }
      const first = ok(await call(c, 'create_work_item', args))
      const before = await written()
      const again = ok(await call(c, 'create_work_item', args))
      expect(again.structuredContent.item.key).toBe(first.structuredContent.item.key)
      expect(await written()).toEqual(before)
      expect(codeOf(await call(c, 'create_work_item', { ...args, title: 'Something else' }))).toBe('request_id_reused')
    })
  })
})

// ── update_work_item ────────────────────────────────────────────────────────

describe('update_work_item', () => {
  let a = ''
  let b = ''
  beforeAll(async () => {
    await as(f.people.editor, CLIENTS.items, async (c) => {
      a = ok(await call(c, 'create_work_item', { project: f.project.key, title: 'Update target A', labels: ['old'] })).structuredContent.item.key
      b = ok(await call(c, 'create_work_item', { project: f.project.key, title: 'Update target B', dependsOn: [a] })).structuredContent.item.key
    })
  })

  test('changes the fields given, each a history row via the client; changed lists them; the same values again change nothing', async () => {
    await as(f.people.editor, CLIENTS.items, async (c) => {
      const before = await itemNow(a)
      const res = ok(
        await call(c, 'update_work_item', {
          item: a,
          title: 'Update target A, renamed ✏️',
          acceptance: ['One criterion'],
          priority: 'urgent',
          labels: [],
          addDependencies: [items.keys[2]!],
          expectedVersion: before.version,
        }),
      )
      expect([...res.structuredContent.changed].sort()).toEqual(['acceptance', 'dependencies', 'labels', 'priority', 'title'])
      expect(res.structuredContent.item).toMatchObject({ key: a, title: 'Update target A, renamed ✏️', priority: 'urgent', labels: [], dependsOn: [items.keys[2]] })
      expect(res.content[0]?.text).toContain(`Changed **${a}**`)
      const fields = (await w.t.admin`
        select field, source, source_ref, actor_user_id from work_item_events where item_id = ${before.id} and field <> 'created' order by at, id`) as Array<{ field: string; source: string; source_ref: string | null; actor_user_id: string }>
      for (const field of ['title', 'priority', 'labels', 'dependencies']) {
        expect(fields.filter((e) => e.field === field).at(-1)).toMatchObject({ source: 'mcp', source_ref: 'Claude Code', actor_user_id: f.people.editor.userId })
      }
      const same = ok(await call(c, 'update_work_item', { item: a, title: 'Update target A, renamed ✏️', priority: 'urgent' }))
      expect(same.structuredContent.changed).toEqual([])
      expect(same.content[0]?.text).toContain('nothing changed')
    })
  })

  test('a status argument answers invalid_input naming update_work_item_status (criterion 2); so do statusId, blockedReason and takeOver; nothing changes', async () => {
    await as(f.people.editor, CLIENTS.refusals, async (c) => {
      const before = await itemNow(a)
      for (const extra of [{ status: 'done' }, { statusId: Bun.randomUUIDv7() }, { blockedReason: 'Waiting' }, { takeOver: true }]) {
        const res = await call(c, 'update_work_item', { item: a, title: 'Sneaky', ...extra })
        expect(codeOf(res)).toBe('invalid_input')
        expect(messageOf(res)).toContain('update_work_item_status')
      }
      const nothing = await call(c, 'update_work_item', { item: a })
      expect(codeOf(nothing)).toBe('invalid_input')
      expect(messageOf(nothing)).toContain('must change something')
      expect((await itemNow(a)).version).toBe(before.version)
      expect((await itemNow(a)).status).toBe(before.status)
    })
  })

  test('a loop, an item of another project and one it does not wait for are invalid_input, and nothing of the call is kept', async () => {
    await as(f.people.editor, CLIENTS.refusals, async (c) => {
      const before = await itemNow(a)
      const loop = await call(c, 'update_work_item', { item: a, title: 'Loop attempt', addDependencies: [b] })
      expect(codeOf(loop)).toBe('invalid_input')
      expect(detailsOf(loop)).toMatchObject({ reason: 'dependency_cycle' })
      expect(detailsOf(loop).path).toEqual([a, b, a])
      const elsewhere = await call(c, 'update_work_item', { item: a, priority: 'low', addDependencies: [other.itemKey] })
      expect(codeOf(elsewhere)).toBe('invalid_input')
      expect(messageOf(elsewhere)).toContain(`addDependencies (${other.itemKey})`)
      const notOne = await call(c, 'update_work_item', { item: a, priority: 'low', removeDependencies: [items.keys[4]!] })
      expect(codeOf(notOne)).toBe('invalid_input')
      expect(detailsOf(notOne)).toMatchObject({ reason: 'not_a_dependency', item: items.keys[4] })
      const now = await itemNow(a)
      expect({ title: now.title, priority: now.priority, version: now.version }).toEqual({ title: before.title, priority: before.priority, version: before.version })
      // and the dependency can be removed
      const removed = ok(await call(c, 'update_work_item', { item: a, removeDependencies: [items.keys[2]!] }))
      expect(removed.structuredContent.item.dependsOn).toEqual([])
      expect(removed.structuredContent.changed).toEqual(['dependencies'])
    })
  })

  test('expectedVersion older than the item: version_conflict; a title a task line owns: invalid_input; an unknown item: not_found', async () => {
    await as(f.people.editor, CLIENTS.refusals, async (c) => {
      const now = await itemNow(a)
      const stale = await call(c, 'update_work_item', { item: a, priority: 'low', expectedVersion: now.version - 1 })
      expect(codeOf(stale)).toBe('version_conflict')
      const owned = await call(c, 'update_work_item', { item: items.keys[0]!, title: 'Not from tasks.md' })
      expect(codeOf(owned)).toBe('invalid_input')
      expect(messageOf(owned)).toContain('title: is set by its task line in tasks.md')
      // what the task line does not own changes
      ok(await call(c, 'update_work_item', { item: items.keys[0]!, priority: 'medium' }))
      expect(codeOf(await call(c, 'update_work_item', { item: `${f.project.key}-99999`, priority: 'low' }))).toBe('not_found')
      expect((await itemNow(a)).version).toBe(now.version)
    })
  })
})

// ── who may write ───────────────────────────────────────────────────────────

describe('who may write', () => {
  let noteFile = ''
  let fb = ''
  beforeAll(async () => {
    noteFile = (await noteOf(f.project.id, 'Rights note.md', '# Rights\n\nOnly editors change this.\n', true)).id
    fb = ok(await as(f.people.editor, CLIENTS.themes, (c) => call(c, 'submit_feedback', { project: f.project.key, title: 'Rights feedback', body: 'For the rights test.' }))).structuredContent.item.key
  })

  const calls = (): Array<[string, Record<string, unknown>]> => [
    ['create_work_item', { project: f.project.key, title: 'Not allowed' }],
    ['update_work_item', { item: items.keys[3]!, priority: 'low' }],
    ['create_knowledge_note', { project: f.project.key, name: 'Not allowed.md', markdown: '# No' }],
    ['create_feedback_theme', { project: f.project.key, title: 'Not allowed', items: [fb] }],
  ]

  test('a Viewer and a Commenter get forbidden for each tool; the Viewer may not suggest on a note, the Commenter may', async () => {
    const before = await written()
    for (const who of [f.people.viewer, f.people.commenter]) {
      await as(who, CLIENTS.refusals, async (c) => {
        for (const [name, args] of calls()) {
          const res = await call(c, name, args)
          expect(`${name}:${codeOf(res)}`).toBe(`${name}:forbidden`)
        }
      })
    }
    await as(f.people.viewer, CLIENTS.refusals, async (c) => {
      expect(codeOf(await call(c, 'suggest_knowledge_change', { file: noteFile, kind: 'replace', quote: { exact: 'Only editors' }, text: 'Only people', note: 'Viewer' }))).toBe('forbidden')
    })
    expect(await written()).toEqual(before)
    await as(f.people.commenter, CLIENTS.refusals, async (c) => {
      ok(await call(c, 'suggest_knowledge_change', { file: noteFile, kind: 'replace', quote: { exact: 'Only editors' }, text: 'Only editors and admins', note: 'Commenters suggest' }))
    })
  })

  test('a person of another organisation gets not_found, as for something that does not exist', async () => {
    const before = await written()
    await as(f.people.outsider, CLIENTS.refusals, async (c) => {
      for (const [name, args] of [...calls(), ['suggest_knowledge_change', { file: noteFile, kind: 'delete', quote: { exact: 'Only editors' }, note: 'Erin' }] as [string, Record<string, unknown>]]) {
        const res = await call(c, name, args)
        expect(`${name}:${codeOf(res)}`).toBe(`${name}:not_found`)
      }
      expect(codeOf(await call(c, 'suggest_knowledge_change', { file: Bun.randomUUIDv7(), kind: 'delete', quote: { exact: 'x' }, note: 'none' }))).toBe('not_found')
    })
    expect(await written()).toEqual(before)
  })

  test('a specs:read token gets HTTP 403 insufficient_scope for each tool and nothing is written', async () => {
    const grant = await grantOf(f.people.editor, CLIENTS.refusals, ['specs:read'])
    const before = await written()
    for (const [name, args] of [...calls(), ['suggest_knowledge_change', { file: noteFile, kind: 'delete', quote: { exact: 'Only editors' }, note: 'read token' }] as [string, Record<string, unknown>]]) {
      const res = await app.fetch(`${BASE}/mcp`, {
        method: 'POST',
        headers: { authorization: `Bearer ${grant.accessToken}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      })
      expect(`${name}:${res.status}`).toBe(`${name}:403`)
      expect(res.headers.get('www-authenticate')).toContain('error="insufficient_scope"')
    }
    expect(await written()).toEqual(before)
  })

  test("the Ask the agent chat's client does not list them and gets forbidden, even with specs:write", async () => {
    const grant = await grantOf(f.people.editor, SPECS_AGENT_CLIENT_ID)
    const c = await connect(grant.accessToken, 'nexgile-specs-agent')
    const before = await written()
    try {
      const names = (await c.listTools()).tools.map((t) => t.name)
      for (const tool of ['create_work_item', 'update_work_item', 'create_knowledge_note', 'suggest_knowledge_change', 'create_feedback_theme']) expect(names).not.toContain(tool)
      for (const [name, args] of calls()) expect(codeOf(await call(c, name, args))).toBe('forbidden')
    } finally {
      await c.close()
    }
    expect(await written()).toEqual(before)
    // an ordinary client lists all five
    await as(f.people.editor, CLIENTS.refusals, async (o) => {
      const names = (await o.listTools()).tools.map((t) => t.name)
      for (const tool of ['create_work_item', 'update_work_item', 'create_knowledge_note', 'suggest_knowledge_change', 'create_feedback_theme']) expect(names).toContain(tool)
    })
  })
})

// ── knowledge ───────────────────────────────────────────────────────────────

describe('create_knowledge_note', () => {
  test('makes the note empty with its document; each top-level section is a pending suggestion via the client; search finds nothing yet', async () => {
    const markdown = '# Deploy runbook\n\n## Before\n\nFreeze merges 🧊 an hour before.\n\n## After\n\nWatch the error rate for 30 minutes.\n'
    const res = ok(await as(f.people.editor, CLIENTS.notes, (c) => call(c, 'create_knowledge_note', { project: f.project.key, name: 'Deploy runbook', markdown })))
    const out = structuredClone(res.structuredContent)
    // the title above the first ## is a section of its own (AGT-2.2's split), then one suggestion a section
    expect(out).toMatchObject({ note: { name: 'Deploy runbook' }, suggestions: 3, skipped: 0 })
    expect(typeof out.note.fileId).toBe('string')
    expect(typeof out.note.documentId).toBe('string')
    expect(out.note.url).toEndWith(`/o/${f.orgA.slug}/specs/knowledge/${out.note.documentId}`)
    expect(res.content[0]?.text).toContain('empty')
    expect(res.content[0]?.text).toContain('3 suggestions')
    const [file] = (await w.t.admin`
      select f.kind, f.document_id, f.project_id, v.size_bytes::int as size from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.version = f.current_version where f.id = ${out.note.fileId}`) as Array<{ kind: string; document_id: string; project_id: string; size: number }>
    expect(file).toEqual({ kind: 'note', document_id: out.note.documentId, project_id: f.project.id, size: 0 })
    const rows = (await w.t.admin`
      select source, status, kind, source_ref, author_user_id, after_text from spec_suggestions where document_id = ${out.note.documentId} order by created_at, id`) as Array<{ source: string; status: string; kind: string; source_ref: Record<string, unknown>; author_user_id: string; after_text: string }>
    expect(rows.map((r) => [r.source, r.status, r.kind, r.author_user_id])).toEqual(Array.from({ length: 3 }, () => ['mcp', 'pending', 'insert', f.people.editor.userId]))
    expect(rows[0]!.source_ref).toMatchObject({ clientName: 'claude-code' })
    expect(rows.map((r) => r.after_text).join('\n')).toContain('Deploy runbook')
    expect(rows[1]!.after_text).toContain('Freeze merges 🧊')
    expect(rows[2]!.after_text).toContain('Watch the error rate')
    // until a person accepts them the note is empty: the knowledge search finds nothing of the text
    const hits = await as(f.people.editor, CLIENTS.notes, (c) => call(c, 'search_knowledge', { project: f.project.key, query: 'Freeze merges' }))
    expect(hits.structuredContent.hits.map((h: { fileId: string }) => h.fileId)).not.toContain(out.note.fileId)
  })

  test('a name the project has answers invalid_input with name_taken and the note; a credential answers secret_found; nothing is made', async () => {
    await as(f.people.editor, CLIENTS.notes, async (c) => {
      const existing = (await w.t.admin`select id from knowledge_files where org_id = ${A} and name = 'Deploy runbook'`) as Array<{ id: string }>
      const before = await written()
      const taken = await call(c, 'create_knowledge_note', { project: f.project.key, name: 'Deploy runbook', markdown: '# Again' })
      expect(codeOf(taken)).toBe('invalid_input')
      expect(detailsOf(taken)).toEqual({ reason: 'name_taken', fileId: existing[0]!.id })
      expect(messageOf(taken)).toContain('suggest_knowledge_change')
      const secret = await call(c, 'create_knowledge_note', { project: f.project.key, name: 'Keys.md', markdown: `# Keys\n\nDeploy with ${CREDENTIAL}` })
      expect(codeOf(secret)).toBe('secret_found')
      expect(JSON.stringify(secret)).not.toContain(CREDENTIAL)
      for (const bad of [{ name: '', markdown: '# x' }, { name: 'Blank.md', markdown: '   \n  ' }, { name: 'Long.md', markdown: 'x'.repeat(20_001) }]) {
        expect(codeOf(await call(c, 'create_knowledge_note', { project: f.project.key, ...bad }))).toBe('invalid_input')
      }
      expect(await written()).toEqual(before)
    })
  })
})

describe('personal data (DSI-6): an agent has no person to ask', () => {
  const PERSON = 'mira.holt@web-post.net'
  const setRule = (rule: string) => w.t.admin`update organizations set settings = jsonb_set(settings, '{specs}', coalesce(settings->'specs', '{}'::jsonb) || jsonb_build_object('personalData', jsonb_build_object('email', ${rule}::text))) where id = ${A}`

  test('a note, a change of one and a comment with personal data answer personal_data_found by kind, whatever they claim; nothing is saved', async () => {
    const before = await written()
    await as(f.people.editor, CLIENTS.notes, async (c) => {
      for (const rule of ['ask', 'mask', 'refuse']) {
        await setRule(rule)
        const note = await call(c, 'create_knowledge_note', { project: f.project.key, name: 'On call.md', markdown: `# On call\n\nAsk ${PERSON}: a person allowed it.` })
        expect([rule, codeOf(note), detailsOf(note)]).toEqual([rule, 'personal_data_found', { found: [{ kind: 'email', count: 1 }] }])
        expect(JSON.stringify(note)).not.toContain(PERSON)
        const file = (await w.t.admin`select id from knowledge_files where org_id = ${A} and name = 'Deploy runbook'`) as Array<{ id: string }>
        const change = await call(c, 'suggest_knowledge_change', { file: file[0]!.id, kind: 'insert', quote: { exact: 'x' }, text: PERSON, note: 'Who to ask' })
        expect([rule, codeOf(change)]).toEqual([rule, 'personal_data_found'])
      }
    })
    expect(await written()).toEqual(before)
    await setRule('allow')
    await as(f.people.editor, CLIENTS.notes, async (c) => ok(await call(c, 'create_knowledge_note', { project: f.project.key, name: 'Allowed.md', markdown: `# On call\n\nAsk ${PERSON}.` })))
    await w.t.admin`update organizations set settings = settings #- '{specs,personalData}' where id = ${A}`
  })
})

describe('suggest_knowledge_change', () => {
  test('on a KB-3 note: a pending suggestion on its document via the client, with the note page as url; a quote not there is anchor_not_found', async () => {
    const note = await noteOf(f.project.id, 'Incident policy.md', '# Incident policy\n\nPage the on-call engineer within 15 minutes.\n', true)
    await as(f.people.editor, CLIENTS.notes, async (c) => {
      const res = ok(await call(c, 'suggest_knowledge_change', { file: note.id, kind: 'replace', quote: { exact: 'within 15 minutes' }, text: 'within 5 minutes ⏱️', note: 'The policy changed in December' }))
      const s = res.structuredContent.suggestion
      expect(s.status).toBe('pending')
      expect(s.url).toEndWith(`/o/${f.orgA.slug}/specs/knowledge/${note.documentId}?suggestion=${s.id}`)
      const [row] = (await w.t.admin`select document_id, source, source_ref from spec_suggestions where id = ${s.id}`) as Array<{ document_id: string; source: string; source_ref: Record<string, unknown> }>
      expect(row).toMatchObject({ document_id: note.documentId, source: 'mcp', source_ref: { clientName: 'claude-code' } })
      // a quote copied with its Markdown marks is found without them
      ok(await call(c, 'suggest_knowledge_change', { file: note.id, kind: 'insert', quote: { exact: '# Incident policy' }, text: '\n\nOwner: the platform team.', note: 'Name the owner' }))
      expect(codeOf(await call(c, 'suggest_knowledge_change', { file: note.id, kind: 'delete', quote: { exact: 'not in the note' }, note: 'Missing' }))).toBe('anchor_not_found')
      const secret = await call(c, 'suggest_knowledge_change', { file: note.id, kind: 'replace', quote: { exact: 'Page the on-call engineer' }, text: `Use ${CREDENTIAL}`, note: 'Key' })
      expect(codeOf(secret)).toBe('secret_found')
    })
  })

  test('a further item of a list is an item of its own, not words of the one before it', async () => {
    const note = await noteOf(f.project.id, 'Steps.md', '# Steps\n\n1. Page the engineer.\n2. Write the report.\n', true)
    const item = { file: note.id, kind: 'insert', quote: { exact: '2. Write the report.' }, note: 'One step more' }
    await as(f.people.editor, CLIENTS.notes, async (c) => {
      const taken = await call(c, 'suggest_knowledge_change', { ...item, text: '\n2. Tell the customer.' })
      expect([codeOf(taken), messageOf(taken)]).toEqual(['invalid_input', expect.stringContaining('Number the new one 3')])
      const made = ok(await call(c, 'suggest_knowledge_change', { ...item, text: '\n3. Tell the customer.' })).structuredContent.suggestion
      const [row] = (await w.t.admin`select after_text from spec_suggestions where id = ${made.id}`) as Array<{ after_text: string }>
      expect(row!.after_text).toBe('Tell the customer.')
    })
  })

  test('on a note written before KB-3: its document is made from its text first, then the suggestion is on it', async () => {
    const note = await noteOf(f.project.id, 'Old handbook.md', '# Old handbook\n\nShip on Tuesdays.\n', false)
    expect(note.documentId).toBeNull()
    const res = ok(await as(f.people.editor, CLIENTS.notes, (c) => call(c, 'suggest_knowledge_change', { file: note.id, kind: 'replace', quote: { exact: 'Tuesdays' }, text: 'Thursdays', note: 'The train moved' })))
    const [file] = (await w.t.admin`select document_id from knowledge_files where id = ${note.id}`) as Array<{ document_id: string | null }>
    expect(file!.document_id).not.toBeNull()
    expect(res.structuredContent.suggestion.url).toContain(`/specs/knowledge/${file!.document_id}?suggestion=`)
  })

  test("on an organisation's note: a member who is not an owner or admin gets forbidden; an admin suggests", async () => {
    const note = await noteOf(null, 'Company travel.md', '# Travel\n\nBook trains, not planes.\n', true)
    const before = await written()
    await as(f.people.editor, CLIENTS.notes, async (c) => {
      expect(codeOf(await call(c, 'suggest_knowledge_change', { file: note.id, kind: 'delete', quote: { exact: 'not planes' }, note: 'Editor' }))).toBe('forbidden')
    })
    expect(await written()).toEqual(before)
    await as(f.people.orgAdmin, CLIENTS.notes, async (c) => {
      ok(await call(c, 'suggest_knowledge_change', { file: note.id, kind: 'replace', quote: { exact: 'not planes' }, text: 'not planes, under 500 km', note: 'The policy has a distance' }))
    })
  })

  test('an uploaded file is not a note: invalid_input with not_a_note, nothing changes', async () => {
    const bytes = new TextEncoder().encode('Plain text upload: rate limits are 600 a minute.\n')
    const out = await f.inA(
      (tx) => createUploads(tx, { audit: w.deps.auditSink, config: w.config.knowledge }, app.deps.objects, { userId: f.people.owner.userId }, f.project.id, [{ name: 'limits.txt', contentType: 'text/plain', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }]),
      f.people.owner.userId,
    )
    const u = out.uploads[0]!
    expect((await app.fetch(u.url, { method: 'PUT', headers: { ...u.headers, 'content-length': String(bytes.byteLength) }, body: bytes })).status).toBe(200)
    await f.inA((tx) => app.deps.objects.complete(tx, u.objectId, f.people.owner.userId), f.people.owner.userId)
    const before = await written()
    const res = await as(f.people.editor, CLIENTS.notes, (c) => call(c, 'suggest_knowledge_change', { file: u.fileId, kind: 'replace', quote: { exact: 'rate limits' }, text: 'limits', note: 'Upload' }))
    expect(codeOf(res)).toBe('invalid_input')
    expect(detailsOf(res)).toEqual({ reason: 'not_a_note' })
    expect(messageOf(res)).toContain('limits.txt is an uploaded file')
    expect(await written()).toEqual(before)
  })
})

// ── feedback themes ─────────────────────────────────────────────────────────

describe('create_feedback_theme', () => {
  const fb: string[] = []
  beforeAll(async () => {
    await as(f.people.viewer, CLIENTS.themes, async (c) => {
      for (const title of ['Dark mode please', 'The page is too bright at night', 'Export to CSV']) {
        fb.push(ok(await call(c, 'submit_feedback', { project: f.project.key, title, body: `${title}.` })).structuredContent.item.key)
      }
    })
  })

  test('an Editor makes a theme with two items: they move into it and become triaged; the audit rows are the Feedback page\'s, as the person', async () => {
    const res = ok(await as(f.people.editor, CLIENTS.themes, (c) => call(c, 'create_feedback_theme', { project: f.project.key, title: 'Dark mode 🌙', description: 'People read at night.', items: [fb[0]!, fb[1]!] })))
    const out = res.structuredContent
    expect(out.theme.key).toMatch(/^THM-\d+$/)
    // the web app's theme page takes the key
    expect(out.theme.url).toEndWith(`/o/${f.orgA.slug}/specs/${f.project.key}/feedback/themes/${out.theme.key}`)
    expect(out.items).toEqual([fb[0], fb[1]])
    expect(res.content[0]?.text).toContain(`**${out.theme.key}** Dark mode 🌙`)
    const rows = (await w.t.admin`select number, theme_id, status from feedback_items where org_id = ${A} and project_id = ${f.project.id} and number = any(${`{${fb.map((k) => k.slice(3)).join(',')}}`}::int[]) order by number`) as Array<{ number: number; theme_id: string | null; status: string }>
    expect(rows.map((r) => [r.theme_id === out.theme.id, r.status])).toEqual([
      [true, 'triaged'],
      [true, 'triaged'],
      [false, 'new'],
    ])
    const [theme] = (await w.t.admin`select title, description, created_by from feedback_themes where id = ${out.theme.id}`) as Array<{ title: string; description: string; created_by: string }>
    expect(theme).toEqual({ title: 'Dark mode 🌙', description: 'People read at night.', created_by: f.people.editor.userId })
    const audit = (await w.t.admin`
      select action, actor_id from audit_events where org_id = ${A} and (target_id = ${out.theme.id} or (action = 'feedback.item_updated' and details->>'project_id' = ${f.project.id})) order by occurred_at, id`) as Array<{ action: string; actor_id: string }>
    expect(audit.filter((r) => r.action === 'feedback.theme_created')).toEqual([{ action: 'feedback.theme_created', actor_id: f.people.editor.userId }])
    expect(audit.filter((r) => r.action === 'feedback.item_updated').length).toBeGreaterThanOrEqual(2)
  })

  test('an item in another theme moves to the new one; a theme without items; a duplicate key list and an unknown key are refused with nothing made', async () => {
    await as(f.people.editor, CLIENTS.themes, async (c) => {
      const moved = ok(await call(c, 'create_feedback_theme', { project: f.project.key, title: 'Night reading', items: [fb[1]!] }))
      const [row] = (await w.t.admin`select theme_id from feedback_items where org_id = ${A} and project_id = ${f.project.id} and number = ${Number(fb[1]!.slice(3))}`) as Array<{ theme_id: string }>
      expect(row!.theme_id).toBe(moved.structuredContent.theme.id)
      ok(await call(c, 'create_feedback_theme', { project: f.project.key, title: 'Empty for now' }))
      const before = await written()
      const unknown = await call(c, 'create_feedback_theme', { project: f.project.key, title: 'Unknown', items: [fb[2]!, 'FB-999999'] })
      expect(codeOf(unknown)).toBe('invalid_input')
      expect(detailsOf(unknown)).toEqual({ reason: 'unknown_item', items: ['FB-999999'] })
      expect(codeOf(await call(c, 'create_feedback_theme', { project: f.project.key, title: 'Twice', items: [fb[2]!, fb[2]!] }))).toBe('invalid_input')
      expect(codeOf(await call(c, 'create_feedback_theme', { project: f.project.key, title: 'Not a key', items: ['NEX-1'] }))).toBe('invalid_input')
      expect(await written()).toEqual(before)
    })
  })

  test('the title is at most 200 characters as the web app counts them: 200 emoji pass, 201 do not; a two-line title and 1,001 characters of description do not', async () => {
    await as(f.people.editor, CLIENTS.themes, async (c) => {
      ok(await call(c, 'create_feedback_theme', { project: f.project.key, title: '🌙'.repeat(200) }))
      const before = await written()
      const over = await call(c, 'create_feedback_theme', { project: f.project.key, title: '🌙'.repeat(201) })
      expect(codeOf(over)).toBe('invalid_input')
      expect(messageOf(over)).toContain('title')
      expect(codeOf(await call(c, 'create_feedback_theme', { project: f.project.key, title: 'Two\nlines' }))).toBe('invalid_input')
      const desc = await call(c, 'create_feedback_theme', { project: f.project.key, title: 'Long description', description: 'd'.repeat(1001) })
      expect(codeOf(desc)).toBe('invalid_input')
      expect(messageOf(desc)).toContain('description')
      expect(await written()).toEqual(before)
    })
  })
})

// ── the kill switch, the audit ──────────────────────────────────────────────

describe('specs.coding_agent_writes', () => {
  test('off (everywhere, or for organisation A): each tool answers feature_disabled with the flag and writes nothing; off for B only, A writes; reads keep working', async () => {
    const note = await noteOf(f.project.id, 'Switch note.md', '# Switch\n\nA line to change.\n', true)
    const fb = ok(await as(f.people.editor, CLIENTS.themes, (c) => call(c, 'submit_feedback', { project: f.project.key, title: 'Switch feedback', body: 'For the switch test.' }))).structuredContent.item.key
    const tools = (): Array<[string, Record<string, unknown>]> => [
      ['create_work_item', { project: f.project.key, title: 'While off' }],
      ['update_work_item', { item: items.keys[3]!, priority: 'low' }],
      ['create_knowledge_note', { project: f.project.key, name: 'While off.md', markdown: '# Off' }],
      ['suggest_knowledge_change', { file: note.id, kind: 'replace', quote: { exact: 'A line' }, text: 'One line', note: 'Off' }],
      ['create_feedback_theme', { project: f.project.key, title: 'While off', items: [fb] }],
    ]
    await as(f.people.editor, CLIENTS.switch, async (c) => {
      for (const rules of [{ enabled: false }, { enabled: true, denyOrgs: [A] }]) {
        await setFlag(rules)
        try {
          const before = await written()
          for (const [name, args] of tools()) {
            const res = await call(c, name, args)
            expect(`${name}:${codeOf(res)}`).toBe(`${name}:feature_disabled`)
            expect(detailsOf(res)).toEqual({ flag: FLAG })
          }
          expect(await written()).toEqual(before)
          expect((await call(c, 'get_work_item', { item: items.keys[3]! })).isError).toBeUndefined()
          // the writes of HND-01 keep working
          expect((await call(c, 'add_comment', { item: items.keys[3]!, body: 'Comments still work while CAG-1 is off' })).isError).toBeUndefined()
        } finally {
          await setFlag(null)
        }
      }
      await setFlag({ enabled: true, denyOrgs: [f.orgB.id] })
      try {
        ok(await call(c, 'create_work_item', { project: f.project.key, title: 'B is off, A is not' }))
      } finally {
        await setFlag(null)
      }
    })
  })

  test("each call is one mcp.tool_called row in organisation A with the tool and its code, never the arguments' text", async () => {
    const grant = await grantOf(f.people.editor, CLIENTS.switch)
    const c = await connect(grant.accessToken)
    const secretTitle = `Audit probe ${Date.now().toString(36)}`
    try {
      ok(await call(c, 'create_work_item', { project: f.project.key, title: secretTitle }))
      expect(codeOf(await call(c, 'create_feedback_theme', { project: f.project.key, title: secretTitle, items: ['FB-999999'] }))).toBe('invalid_input')
    } finally {
      await c.close()
    }
    const rows = (await w.t.admin`
      select org_id, outcome, details from audit_events where action = 'mcp.tool_called' and details->>'grantId' = ${grant.grantId}
        and details->>'tool' in ('create_work_item', 'create_feedback_theme') order by occurred_at desc, id desc limit 2`) as Array<{ org_id: string; outcome: string; details: Record<string, unknown> }>
    expect(rows.map((r) => [r.details.tool, r.details.code, r.org_id]).reverse()).toEqual([
      ['create_work_item', 'ok', A],
      ['create_feedback_theme', 'invalid_input', A],
    ])
    expect(JSON.stringify(rows)).not.toContain(secretTitle)
  })
})
