/**
 * SRC-16 against PostgreSQL: how much a source and a file count, who says so, and where it shows.
 *
 * - A source is working material until an Owner or Admin of the organisation says more or less; its files have its level.
 * - By hand: an Editor lowers a file, never above its source, never to or from Approved. Approved is said of a text: another
 *   version, an edited note, a corrected page or new words for a picture end it. The other levels stay.
 * - The search, the agents' tools and prompts, and a requirement's source say it.
 * - Rights, the audit log and the kill switch.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { KnowledgeFile, KnowledgeSource, type KnowledgeHit, type KnowledgeTrustLevel } from '@nexgile/platform-client'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../../specs/store.ts'
import { createAgentKnowledgeSearch } from '../../agent-context.ts'
import { chunkMarkdown } from '../../chunker.ts'
import { createDocumentIndexHandler } from '../../documents.ts'
import { replaceChunks } from '../../ingest.ts'
import { createPgKnowledgeRetriever } from '../../retrieve.ts'
import { textChanged } from '../read.ts'
import { useTrustSwitch } from '../switch.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
let script = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'member' | 'outsider', Person>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'ktrust')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.member = await w.signIn(`ktrust-member-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.member, 'editor')
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  // while the sign-in is new
  const token = await w.call(P.admin, 'POST', `/api/v1/orgs/${A}/me/api-tokens`, { name: 'Script', scopes: ['knowledge:read', 'knowledge:write'], expiresInDays: 30 })
  expect([token.status, token.body.error ?? null]).toEqual([201, null])
  script = token.body.token
}, 120_000)

afterAll(async () => {
  await w?.close()
})

// changes are 60 a minute for each person: every test starts in a new hour
beforeEach(() => {
  w.clock.now += 3_601_000
  useTrustSwitch(() => true)
})

let made = 0
/** A project of its own for each test: `editor` may change its files, `viewer` read them, `member` and `outsider` nothing. */
async function project(): Promise<string> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return inA(async (tx) => {
    const p = await createProject(tx, sctx, owner, { name: `Levels ${++made}`, key: `LVL${String.fromCharCode(64 + made)}`, description: 'SRC-16', visibility: 'private' })
    await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
    await putMember(tx, sctx, owner, p.id, P.viewer.userId, 'viewer')
    return p.id
  })
}

const inA = <T>(work: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, work, { userId: P.owner.userId })
const org = () => `/api/v1/orgs/${A}`
/** The text a converter gave a version of the file. */
const write = (fileId: string, projectId: string | null, markdown: string, version = 1) =>
  inA(async (tx) => {
    await tx.named('test.version')`update knowledge_files set current_version = ${version} where id = ${fileId} and org_id = ${tx.orgId}`
    await replaceChunks(tx, { fileId, version, projectId, chunks: chunkMarkdown(markdown) })
  })
async function add(projectId: string | null, name: string, markdown: string, sourceId?: string): Promise<string> {
  const id = await addKnowledgeFile(w.t.admin, { orgId: A, projectId, name, createdBy: P.owner.userId, chunks: [], versions: [{ version: 1 }, { version: 2 }, { version: 3 }] })
  if (sourceId) await w.t.admin`update knowledge_files set source_id = ${sourceId}, external_id = ${id} where id = ${id}`
  await write(id, projectId, markdown)
  return id
}
const source = async (projectId: string, name = `Wiki ${made}`) => KnowledgeSource.parse((await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/knowledge-sources`, { name })).body.source)
const trustOf = async (id: string) => KnowledgeFile.parse((await w.call(P.viewer, 'GET', `${org()}/knowledge/${id}`)).body.file).trust
const level = async (id: string) => (await trustOf(id))?.level
const set = async (who: Person, id: string, to: KnowledgeTrustLevel | null) => {
  const res = await w.call(who, 'PUT', `${org()}/knowledge/${id}/trust`, { level: to })
  return res.status === 200 ? KnowledgeFile.parse(res.body.file).trust : `${res.status} ${res.body.error.details?.reason ?? res.body.error.code}`
}
const setSource = async (who: Person, id: string, to: KnowledgeTrustLevel) => {
  const res = await w.call(who, 'PATCH', `${org()}/knowledge-sources/${id}`, { trust: to })
  return res.status === 200 ? KnowledgeSource.parse(res.body.source).trust : `${res.status} ${res.body.error.details?.reason ?? res.body.error.code}`
}
const search = async (projectId: string, q: string): Promise<KnowledgeHit[]> => (await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/knowledge/search?q=${encodeURIComponent(q)}`)).body.hits
const audits = async (action: string, target: string) => ((await w.t.admin`select actor_id, details from audit_events where org_id = ${A} and action = ${action} and target_id = ${target} order by occurred_at, id`) as Array<{ actor_id: string; details: Record<string, unknown> }>).map((r) => [r.actor_id, r.details])

describe('the level of a source', () => {
  test('is working material until an Owner or Admin says something else, and its files have it', async () => {
    const at = await project()
    const wiki = await source(at)
    expect(wiki.trust).toBe('working')
    const id = await add(at, 'returns.md', '# Returns\n\nThe wombatterm is 5 days.', wiki.id)
    expect(await trustOf(id)).toEqual({ level: 'working', sourceLevel: 'working', set: null })
    expect(await setSource(P.admin, wiki.id, 'approved')).toBe('approved')
    expect(await trustOf(id)).toEqual({ level: 'approved', sourceLevel: 'approved', set: null })
    // a new version of a file of an approved source is approved: the few people who publish there wrote it
    await write(id, at, '# Returns\n\nThe wombatterm is 3 days.', 2)
    expect(await level(id)).toBe('approved')
    expect(await setSource(P.owner, wiki.id, 'conversation')).toBe('conversation')
    expect(await level(id)).toBe('conversation')
  })

  test('an Editor cannot raise it, nor lower it, and neither can a viewer, another organisation or a token', async () => {
    const at = await project()
    const wiki = await source(at)
    expect(await setSource(P.editor, wiki.id, 'approved')).toBe('403 level_needs_admin')
    expect(await setSource(P.editor, wiki.id, 'conversation')).toBe('403 level_needs_admin')
    expect(await setSource(P.viewer, wiki.id, 'approved')).toBe('403 forbidden')
    expect(await setSource(P.outsider, wiki.id, 'approved')).toBe('404 not_found')
    // the name is the Editor's to change, and with a level nothing of the request is done
    const both = await w.call(P.editor, 'PATCH', `${org()}/knowledge-sources/${wiki.id}`, { name: 'Renamed wiki', trust: 'approved' })
    expect(both.status).toBe(403)
    const byToken = (body: unknown) => w.fetch(`${BASE}${org()}/knowledge-sources/${wiki.id}`, { method: 'PATCH', headers: { Authorization: `Bearer ${script}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    expect((await byToken({ trust: 'approved' })).status).toBe(403)
    expect((await byToken({ name: wiki.name })).status).toBe(200)
    const [row] = await w.t.admin`select name, trust from knowledge_sources where id = ${wiki.id}`
    expect(row).toEqual({ name: wiki.name, trust: 'working' })
    expect(await audits('specs.knowledge.source_trust_set', wiki.id)).toEqual([])
  })

  test('each change is recorded once, with what it was before', async () => {
    const at = await project()
    const wiki = await source(at)
    await setSource(P.admin, wiki.id, 'approved')
    await setSource(P.admin, wiki.id, 'approved')
    await setSource(P.admin, wiki.id, 'working')
    expect(await audits('specs.knowledge.source_trust_set', wiki.id)).toEqual([
      [P.admin.userId, { project_id: at, level: 'approved', before: 'working' }],
      [P.admin.userId, { project_id: at, level: 'working', before: 'approved' }],
    ])
  })
})

describe('the level of one file', () => {
  test('an Editor lowers it and takes that back, never above its source and never to Approved', async () => {
    const at = await project()
    const id = await add(at, 'call.md', '# Call\n\nOne.')
    expect(await set(P.editor, id, 'conversation')).toEqual({ level: 'conversation', sourceLevel: 'working', set: { level: 'conversation', personName: expect.any(String), at: expect.any(String), holds: true } })
    expect(await set(P.editor, id, 'working')).toMatchObject({ level: 'working' })
    expect(await set(P.editor, id, null)).toEqual({ level: 'working', sourceLevel: 'working', set: null })
    expect(await set(P.editor, id, 'approved')).toBe('403 level_needs_admin')
    // of a source of messages
    const chat = await source(at)
    await setSource(P.owner, chat.id, 'conversation')
    const message = await add(at, 'message.md', '# Message\n\nOne.', chat.id)
    expect(await set(P.editor, message, 'working')).toBe('403 level_needs_admin')
    expect(await set(P.admin, message, 'working')).toMatchObject({ level: 'working', sourceLevel: 'conversation' })
    // back to what its source has
    expect(await set(P.editor, message, null)).toMatchObject({ level: 'conversation', set: null })
  })

  test('what an Admin approved an Editor does not change', async () => {
    const at = await project()
    const id = await add(at, 'policy.docx', '# Policy\n\nOne.')
    expect(await set(P.admin, id, 'approved')).toMatchObject({ level: 'approved', set: { level: 'approved', holds: true } })
    for (const to of ['conversation', 'working', null] as const) expect(await set(P.editor, id, to)).toBe('403 level_needs_admin')
    // nor one that its source makes approved
    const library = await source(at)
    await setSource(P.owner, library.id, 'approved')
    const rule = await add(at, 'rule.docx', '# Rule\n\nOne.', library.id)
    expect(await set(P.editor, rule, 'conversation')).toBe('403 level_needs_admin')
    expect(await set(P.owner, rule, 'working')).toMatchObject({ level: 'working', sourceLevel: 'approved' })
    // it is not the Editor's to make more of again
    expect(await set(P.editor, rule, null)).toBe('403 level_needs_admin')
    expect(await level(id)).toBe('approved')
  })

  test('only who may change the file; the outsider and another project’s person find nothing', async () => {
    const at = await project()
    const id = await add(at, 'rights.docx', '# Rights\n\nOne.')
    expect(await set(P.viewer, id, 'conversation')).toBe('403 forbidden')
    expect(await set(P.member, id, 'conversation')).toBe('404 not_found')
    expect(await set(P.outsider, id, 'conversation')).toBe('404 not_found')
    expect((await w.call(P.editor, 'PUT', `${org()}/knowledge/${id}/trust`, { level: 'secret' })).status).toBe(400)
    // a file of the organisation is its Owners' and Admins'
    const shared = await add(null, `shared-${made}.docx`, '# Shared\n\nOne.')
    expect(await set(P.editor, shared, 'conversation')).toBe('403 forbidden')
    expect(await set(P.admin, shared, 'approved')).toMatchObject({ level: 'approved' })
  })

  test('Approved ends with a new version; the other levels stay', async () => {
    const at = await project()
    const id = await add(at, 'terms.docx', '# Terms\n\nTwo days.')
    await set(P.admin, id, 'approved')
    await write(id, at, '# Terms\n\nFive days.', 2)
    expect(await trustOf(id)).toMatchObject({ level: 'working', sourceLevel: 'working', set: { level: 'approved', holds: false } })
    expect((await search(at, 'terms'))[0]!.trust).toBe('working')
    // an Editor may lower it now, or clear the note about it
    expect(await set(P.admin, id, 'approved')).toMatchObject({ level: 'approved', set: { holds: true } })
    await write(id, at, '# Terms\n\nSix days.', 3)
    expect(await set(P.editor, id, null)).toEqual({ level: 'working', sourceLevel: 'working', set: null })
    await set(P.editor, id, 'conversation')
    await write(id, at, '# Terms\n\nTwo days.', 1)
    expect(await level(id)).toBe('conversation')
  })

  test('Approved ends when somebody writes into a note, and not when it is only read again', async () => {
    const at = await project()
    const index = createDocumentIndexHandler(() => ({ enabled: () => true, auditSink: w.deps.auditSink }))
    const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${at}/knowledge/notes`, { name: 'refunds.md', markdown: '# Refunds\n\nWithin two days.\n' })
    expect(res.status).toBe(201)
    const id = res.body.file.id as string
    const read = () => index({ fileId: id }, { orgId: A, db: w.t.db, log: w.deps.logger, now: () => new Date(w.clock.now) })
    expect(await read()).toBe('ready')
    expect(await set(P.admin, id, 'approved')).toMatchObject({ level: 'approved' })
    await read()
    expect(await level(id)).toBe('approved')
    await w.t.admin`update spec_documents set markdown = ${'# Refunds\n\nWithin five days.\n'} where id = ${res.body.file.documentId}`
    await read()
    expect(await trustOf(id)).toMatchObject({ level: 'working', set: { level: 'approved', holds: false } })
    // the text of a file that nobody approved ends nothing
    await set(P.editor, id, 'conversation')
    await inA((tx) => textChanged(tx, id))
    expect(await trustOf(id)).toMatchObject({ level: 'conversation', set: { holds: true } })
  })

  test('each change is in the audit log with its level and version, and no name', async () => {
    const at = await project()
    const id = await add(at, 'audited.docx', '# Audited\n\nOne.')
    await set(P.editor, id, 'conversation')
    await set(P.editor, id, 'conversation')
    await set(P.admin, id, 'approved')
    await set(P.admin, id, null)
    expect(await audits('specs.knowledge.trust_set', id)).toEqual([
      [P.editor.userId, { project_id: at, level: 'conversation', before: 'working', version: 1 }],
      [P.admin.userId, { project_id: at, level: 'approved', before: 'conversation', version: 1 }],
      [P.admin.userId, { project_id: at, level: null, before: 'approved', version: 1 }],
    ])
  })
})

describe('what agents are told', () => {
  test('the search, the file, the passages of a job and a requirement’s source name the level', async () => {
    const at = await project()
    const [policy, page] = [await add(at, 'policy.docx', '# Returns\n\nThe quokkaterm is 2 days.'), await add(at, 'wiki page.md', '# Returns\n\nThe quokkaterm is 5 days.')]
    await set(P.admin, policy, 'approved')
    const hits = await search(at, 'quokkaterm')
    expect(Object.fromEntries(hits.map((h) => [h.name, h.trust]))).toEqual({ 'policy.docx': 'approved', 'wiki page.md': 'working' })
    const grant = await issueTestGrant({ db: w.t.db, userId: P.viewer.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const client = new Client({ name: 'src-16-test', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
    const ask = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as unknown as { structuredContent: Record<string, any>; content: Array<{ text: string }> }
    try {
      const found = await ask('search_knowledge', { project: at, query: 'quokkaterm' })
      expect(found.structuredContent.hits.map((h: KnowledgeHit) => [h.name, h.trust]).sort()).toEqual([['policy.docx', 'approved'], ['wiki page.md', 'working']])
      const lines = found.content[0]!.text.split('\n')
      expect(lines.find((l) => l.includes('policy.docx'))).toStartWith('- [trust: approved] **policy.docx**')
      expect(lines.find((l) => l.includes('wiki page.md'))).toStartWith('- [trust: working] **wiki page.md**')
      const read = await ask('read_knowledge_file', { fileId: page })
      expect(read.structuredContent.trust).toBe('working')
      expect(read.content[0]!.text).toStartWith('[trust: working]\n\n# Returns')
      useTrustSwitch(() => false)
      const without = await ask('read_knowledge_file', { fileId: page })
      expect(without.structuredContent.trust).toBeUndefined()
      expect(without.content[0]!.text).not.toContain('[trust:')
      expect((await ask('search_knowledge', { project: at, query: 'quokkaterm' })).content[0]!.text).not.toContain('[trust:')
      useTrustSwitch(() => true)
    } finally {
      await client.close()
    }
    const snippets = createAgentKnowledgeSearch({ retriever: createPgKnowledgeRetriever(), enabled: () => true })
    const job = await inA((tx) => snippets(tx, { projectId: at, viewerId: P.editor.userId, specName: 'quokkaterm', title: '', intro: '' }))
    expect(Object.fromEntries(job.snippets.map((s) => [s.source, s.trust]))).toEqual({ 'policy.docx': 'approved', 'wiki page.md': 'working' })
  })
})

describe('the kill switch', () => {
  test('nothing is shown or set, and what was said shows again with it', async () => {
    const at = await project()
    const wiki = await source(at)
    await setSource(P.owner, wiki.id, 'approved')
    const id = await add(at, 'switched.docx', '# Switched\n\nThe numbatword is here.', wiki.id)
    useTrustSwitch(() => false)
    expect(await trustOf(id)).toBeUndefined()
    expect((await search(at, 'numbatword'))[0]!.trust).toBeUndefined()
    expect(await setSource(P.owner, wiki.id, 'working')).toBe('403 feature_disabled')
    const { sources } = (await w.call(P.viewer, 'GET', `${org()}/spec-projects/${at}/knowledge-sources`)).body as { sources: KnowledgeSource[] }
    expect(sources[0]).not.toHaveProperty('trust')
    useTrustSwitch(() => true)
    expect(await level(id)).toBe('approved')
  })
})
