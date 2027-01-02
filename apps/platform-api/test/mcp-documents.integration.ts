/**
 * QAL on PostgreSQL: `list_spec_documents` of the Specs MCP server for a large project (HTTP, the MCP client): the specs, then
 * the project's own documents with the features in the order of their tree, a page at a time without one twice or missing;
 * one kind, the words of a title, one spec; what is deleted or retired is not there; a person of another organisation finds
 * nothing. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { createSpecsFixture, type SpecsFixture } from '../src/specs/__tests__/fixtures.ts'
import { issueTestGrant } from './helpers/oauth.ts'
import { BASE, orgsWorld, type OrgsWorld } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)

interface Listed {
  specs: Array<{ spec: { slug: string; title: string }; documents: Array<{ id: string; kind: string }> }>
  documents: Array<{ id: string; kind: string; name: string; title: string; parent: string | null; approved: boolean }>
  total: { specs: number; documents: number }
  nextCursor: string | null
}
interface ToolResult {
  isError?: boolean
  structuredContent?: unknown
  content: Array<{ text?: string }>
}

const SPECS = 150
const FEATURES = 130
let w: OrgsWorld
let f: SpecsFixture
let client: Client
/** The fixture has documents of its own. */
let before: Listed

async function clientOf(who: { userId: string }): Promise<Client> {
  const grant = await issueTestGrant({ db: w.t.db, userId: who.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
  const c = new Client({ name: 'a coding agent', version: '1' })
  await c.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
  return c
}
const ask = async (args: Record<string, unknown> = {}, c = client) => (await c.callTool({ name: 'list_spec_documents', arguments: { project: f.project.key, ...args } })) as ToolResult
async function list(args: Record<string, unknown> = {}): Promise<Listed & { text: string }> {
  const got = await ask(args)
  if (got.isError) throw new Error(got.content[0]?.text)
  return { ...(got.structuredContent as Listed), text: got.content[0]?.text ?? '' }
}
async function pages(args: Record<string, unknown> = {}): Promise<Listed[]> {
  const out: Listed[] = []
  for (let cursor: string | null = null; out.length < 50; ) {
    const page: Listed = await list({ ...args, ...(cursor ? { cursor } : {}) })
    out.push(page)
    cursor = page.nextCursor
    if (!cursor) return out
  }
  throw new Error('the pages do not end')
}

beforeAll(async () => {
  w = await orgsWorld()
  f = await createSpecsFixture(w.t.db)
  client = await clientOf(f.people.owner)
  before = await list({ limit: 200 })
  const at = { org: f.orgA.id, project: f.project.id }
  await w.t.admin`
    insert into specs (id, org_id, project_id, slug, title, type, workflow, updated_at)
    select gen_random_uuid(), ${at.org}, ${at.project}, 'made-' || n, 'Made ' || n || case when n = 7 then ' of Straße 100%' else '' end, 'feature', w.workflow, now() + n * interval '1 minute'
    from generate_series(1, ${SPECS}) n, (select workflow from specs where id = ${f.spec.id}) w`
  await w.t.admin`
    insert into spec_documents (id, org_id, project_id, spec_id, kind, name, title, markdown, markdown_sha256, size_bytes)
    select gen_random_uuid(), org_id, project_id, id, 'requirements', null, title, '# R', repeat('0', 64), 3 from specs where project_id = ${at.project} and slug like 'made-%'`
  // the alphabet would have the deep ones first
  await w.t.admin`
    insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes)
    select gen_random_uuid(), ${at.org}, ${at.project}, 'feature', 'part-' || n, case when n <= 10 then 'Z part ' else 'A part ' end || lpad(n::text, 3, '0'), '# F', repeat('0', 64), 3 from generate_series(1, ${FEATURES}) n`
  await w.t.admin`
    update spec_documents d set parent_id = p.id from spec_documents p
    where d.project_id = ${at.project} and p.project_id = d.project_id and d.name like 'part-%' and substr(d.name, 6)::int > 10 and p.name = 'part-' || (1 + substr(d.name, 6)::int % 10)`
  for (const [kind, name, title] of [['product', 'who-buys', 'Who buys here'], ['steering', 'made-tech', 'Technology'], ['system_design', 'checkout-service', 'Checkout service']] as const) {
    await w.t.admin`
      insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, lock)
      values (gen_random_uuid(), ${at.org}, ${at.project}, ${kind}, ${name}, ${title}, '# D', repeat('0', 64), 3, ${kind === 'product' ? 'approved' : 'none'})`
  }
  await w.t.admin`
    insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, retired_at, deleted_at)
    values (gen_random_uuid(), ${at.org}, ${at.project}, 'feature', 'gone-1', 'Retired part', '# F', repeat('0', 64), 3, now(), null), (gen_random_uuid(), ${at.org}, ${at.project}, 'feature', 'gone-2', 'Deleted part', '# F', repeat('0', 64), 3, null, now())`
}, 180_000)

afterAll(async () => {
  await client?.close()
  await w?.close()
})

describe('list_spec_documents of a large project', () => {
  test('the first page says that it is one, and all pages together have each spec and document once', async () => {
    const total = { specs: before.total.specs + SPECS, documents: before.total.documents + FEATURES + 3 }
    const all = total.specs + total.documents
    const first = await list()
    expect(first.specs).toHaveLength(SPECS_MCP_LIMITS.documentsPageDefault)
    expect(first.documents).toEqual([])
    expect(first).toMatchObject({ total, nextCursor: '100' })
    expect(first.text).toContain(`This is 1 to 100 of ${all}: ${total.specs} specs and ${total.documents} documents of the project itself. Call again with cursor 100 for more, or narrow it with kind, under or query.`)
    expect(first.specs[0]!.spec.slug).toBe(`made-${SPECS}`)
    const got = await pages({ limit: 70 })
    expect(got).toHaveLength(Math.ceil(all / 70))
    expect(new Set(got.flatMap((p) => p.specs.map((s) => s.spec.slug))).size).toBe(total.specs)
    expect(got.flatMap((p) => p.specs)).toHaveLength(total.specs)
    expect(new Set(got.flatMap((p) => p.documents.map((d) => d.id))).size).toBe(total.documents)
    expect(got.flatMap((p) => p.documents)).toHaveLength(total.documents)
    // the page where the specs end goes on with the documents
    expect(got.some((p) => p.specs.length > 0 && p.documents.length > 0 && p.specs.length + p.documents.length === 70)).toBe(true)
  })

  test('the features come in the order of their tree, each with the one it sits under; retired and deleted ones do not', async () => {
    const features = (await pages({ kind: 'feature' })).flatMap((p) => p.documents)
    expect((await list({ kind: 'feature' })).total).toEqual({ specs: 0, documents: features.length })
    expect(features.every((d) => d.kind === 'feature')).toBe(true)
    expect(features.map((d) => d.title)).not.toContain('Retired part')
    expect(features.map((d) => d.title)).not.toContain('Deleted part')
    const made = features.filter((d) => d.name.startsWith('part-'))
    expect(made).toHaveLength(FEATURES)
    const seen = new Set<string>()
    for (const d of made) {
      if (d.parent) expect(seen.has(d.parent), `${d.title} after the one it sits under`).toBe(true)
      seen.add(d.id)
    }
    expect(made.filter((d) => d.parent === null)).toHaveLength(10)
  })

  test('BIG-1: the features below one, on every level, by its name or its id; nothing else with them', async () => {
    const all = (await pages({ kind: 'feature' })).flatMap((p) => p.documents)
    const idOf = (name: string) => all.find((d) => d.name === name)!.id
    const children = all.filter((d) => d.parent === idOf('part-3'))
    // one more level, so that not only the next one is named
    await w.t.admin`update spec_documents set parent_id = ${children[0]!.id} where project_id = ${f.project.id} and name = 'part-4'`
    try {
      const below = (await pages({ under: 'part-3' })).flatMap((p) => p.documents)
      const expected = new Set([...children.map((d) => d.id), idOf('part-4'), ...all.filter((d) => d.parent === idOf('part-4')).map((d) => d.id)])
      expect(new Set(below.map((d) => d.id))).toEqual(expected)
      expect(below).toHaveLength(expected.size)
      const first = await list({ under: 'PART-3', limit: 10 })
      expect(first).toMatchObject({ specs: [], total: { specs: 0, documents: expected.size }, nextCursor: '10' })
      expect(first.documents.map((d) => d.id)).toEqual(below.slice(0, 10).map((d) => d.id))
      expect((await list({ under: idOf('part-3'), kind: 'feature', query: 'part 013' })).total.documents).toBeLessThanOrEqual(1)
      const leaf = await list({ under: children.at(-1)!.name })
      expect([leaf.total.documents, leaf.text]).toEqual([0, `No feature is below ${children.at(-1)!.name}.`])
    } finally {
      await w.t.admin`update spec_documents set parent_id = null where project_id = ${f.project.id} and name = 'part-4'`
    }
    for (const under of ['no-such-feature', 'checkout-service', 'gone-1', 'gone-2', crypto.randomUUID()]) expect((await ask({ under })).structuredContent, under).toMatchObject({ code: 'not_found' })
    for (const wrong of [{ under: 'part-3', kind: 'product' }, { under: 'part-3', spec: f.spec.slug }, { under: ' ' }]) expect((await ask(wrong)).isError, JSON.stringify(wrong)).toBe(true)
  })

  test('product, steering and system design documents are found by their kind, with the address of their page', async () => {
    const design = await list({ kind: 'system_design' })
    const service = design.documents.find((d) => d.name === 'checkout-service')!
    expect(service).toMatchObject({ title: 'Checkout service', parent: null, approved: false })
    expect(design.specs).toEqual([])
    expect(design.text).toContain('`/design/<name>`')
    expect(design.text).not.toContain('Specs of')
    expect((await list({ kind: 'product' })).documents.find((d) => d.name === 'who-buys')).toMatchObject({ approved: true })
    expect((await list({ kind: 'steering' })).documents.map((d) => d.name)).toContain('made-tech')
    // the id is the one that read_spec_document takes
    const read = (await client.callTool({ name: 'read_spec_document', arguments: { document: service.id } })) as ToolResult
    expect(read.structuredContent).toMatchObject({ id: service.id, kind: 'system_design' })
  })

  test('the words of a title, in any case and order, and signs that mean something to a database', async () => {
    expect((await list({ query: 'SERVICE check' })).documents.map((d) => d.name)).toEqual(['checkout-service'])
    expect((await list({ query: 'part-12' })).documents.map((d) => d.name).sort()).toEqual(['part-12', ...Array.from({ length: 10 }, (_, i) => `part-12${i}`)].sort())
    expect((await list({ query: '100% straße' })).specs.map((s) => s.spec.slug)).toEqual(['made-7'])
    for (const query of ['%', '_', '"', '{a,b}', '\\', 'NULL', '100%"}']) {
      const got = await list({ query, limit: 200 })
      const named = [...got.specs.map((s) => `${s.spec.title} ${s.spec.slug}`), ...got.documents.map((d) => `${d.title} ${d.name}`)]
      expect(named.filter((one) => !one.toLowerCase().includes(query.toLowerCase())), query).toEqual([])
      expect(named.length, query).toBe(got.total.specs + got.total.documents)
    }
    // an apostrophe does not count (#2512): alone, nothing is typed yet
    const [alone, every] = [await list({ query: "'" }), await list({})]
    expect(alone.total).toEqual(every.total)
    const none = await list({ query: 'nobody wrote this' })
    expect(none).toMatchObject({ specs: [], documents: [], total: { specs: 0, documents: 0 }, nextCursor: null })
    expect(none.text).toBe(`The project ${f.project.key} has no such spec or document.`)
  })

  test('a kind that specs have lists those that have one, with this document only; one spec has no documents of the project', async () => {
    const bugs = await list({ kind: 'requirements', query: 'made', limit: 200 })
    expect(bugs.total).toEqual({ specs: SPECS, documents: 0 })
    expect(bugs.specs.every((s) => s.documents.length === 1 && s.documents[0]!.kind === 'requirements')).toBe(true)
    expect((await list({ kind: 'tasks', query: 'made' })).total).toEqual({ specs: 0, documents: 0 })
    const one = await list({ spec: f.spec.slug })
    expect(one.specs.map((s) => s.spec.slug)).toEqual([f.spec.slug])
    expect(one.specs[0]!.documents.map((d) => d.id).sort()).toEqual(f.documents.map((d) => d.id).sort())
    expect(one).toMatchObject({ documents: [], total: { specs: 1, documents: 0 }, nextCursor: null })
    expect((await ask({ spec: 'no-such-spec' })).structuredContent).toMatchObject({ code: 'not_found' })
  })

  test('a page behind the last one is empty and ends; what is no cursor is refused', async () => {
    const behind = await list({ cursor: '99999' })
    expect(behind).toMatchObject({ specs: [], documents: [], nextCursor: null })
    expect(behind.text).toContain('Nothing more to show.')
    for (const wrong of [{ cursor: '-1' }, { cursor: 'abc' }, { limit: 0 }, { limit: 201 }, { kind: 'knowledge' }, { query: '  ' }]) expect((await ask(wrong)).isError, JSON.stringify(wrong)).toBe(true)
  })

  test('somebody of another organisation finds no such project', async () => {
    const other = await clientOf(f.people.outsider)
    try {
      expect((await ask({}, other)).structuredContent).toMatchObject({ code: 'not_found' })
    } finally {
      await other.close()
    }
  })
})
