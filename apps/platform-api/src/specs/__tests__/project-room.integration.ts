/**
 * BIG-1 on PostgreSQL, through the real routes: a project with 1,000 features and 1,000 designs (docs/specs/features.md, "Limits").
 *
 * - The lists of a full project come whole, with as many statements as those of a small one.
 * - How much room is left: said from nine tenths on, to those who see the whole project; retired and deleted ones take none.
 * - Number 1,001 is refused on every way in, with what helps, and what is there stays.
 * - What can go, each with its reason; and a part of the product that goes into a second project, and is deleted here.
 *
 * How the pages look and how quick they are in a browser: apps/web/e2e/specs/specs-large-project.e2e.ts.
 * Run by `bun run test:platform project-room` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { DeletedFeatures, DesignMap, FeatureTree, MayGoList, ROOM_LIMITS, SpecContents, type MayGoReason, type ProjectDocumentSummary } from '@nexgile/platform-client'
import { MAX_FEATURES_PER_PROJECT, newFeatureMarkdown } from '@nexgile/spec-model/features'
import { MAX_DESIGN_DOCS_PER_PROJECT } from '@nexgile/spec-model/project-docs'
import { setFullDepth } from '../../../test/helpers/full-depth.ts'
import { readAllRules } from '../../../test/helpers/skills-read.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../modules/oauth/internal-agent.ts'
import { EMPTY_AFTER_DAYS, QUIET_AFTER_DAYS } from '../may-go.ts'
import { moveFeature } from '../feature-tree.ts'
import { createProjectDoc } from '../project-docs.ts'
import { projectRoom, runRoom } from '../project-room.ts'
import { seedLargeProduct } from '../seed-large-product.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(120_000)

const DAY = 86_400_000
const SHORT_FROM = 900
let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'guest' | 'outsider', Person>
/** Every statement since the last look, by its name. */
let statements: string[] = []
const org = (orgId = A) => `/api/v1/orgs/${orgId}`

beforeAll(async () => {
  w = await orgsWorld({ observer: { onQuery: (name) => void statements.push(name) } })
  c = await twoOrgs(w, 'room')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'viewer', 'guest'] as const) {
    P[who] = await w.signIn(`room-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  await w?.close()
})

// a new hour for the limits of creates and copies
beforeEach(async () => {
  w.clock.now += 3_601_000
  await setFullDepth(w, true, A)
})

// ---- helpers ----

const by = () => ({ userId: P.owner.userId, source: 'person' as const })
const inOrg = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })
const of = (projectId: string, path = '') => `${org()}/spec-projects/${projectId}${path}`

let keys = 0
async function aProject(): Promise<string> {
  return inOrg(async (tx) => {
    const project = await createProject(tx, sctx, by(), { name: 'Shop', key: `RM${(++keys).toString(36).toUpperCase().padStart(3, '0')}`, description: 'BIG-1', visibility: 'private' })
    await putMember(tx, sctx, by(), project.id, P.editor.userId, 'editor')
    await putMember(tx, sctx, by(), project.id, P.viewer.userId, 'viewer')
    return project.id
  })
}
type Made = { kind: 'feature'; parentId?: string } | { kind: 'system_design'; scope?: 'overview' | 'feature' | 'service'; featureId?: string }
/** A document through the store, `days` old. */
async function made(projectId: string, name: string, title: string, what: Made = { kind: 'feature' }, days = 0): Promise<string> {
  const id = (await inOrg((tx) => createProjectDoc(tx, sctx, by(), projectId, what.kind === 'feature' ? { kind: 'feature', name, title } : { kind: 'system_design', name, title, scope: what.scope ?? 'service', ...(what.featureId ? { featureId: what.featureId } : {}) }))).id
  if (what.kind === 'feature' && what.parentId) {
    const { parentId } = what
    await inOrg((tx) => moveFeature(tx, sctx, by(), id, { parentId }))
  }
  if (days > 0) await aged(id, days)
  return id
}
const aged = (id: string, days: number) => w.t.admin`update spec_documents set created_at = ${new Date(w.clock.now - days * DAY)}, updated_at = ${new Date(w.clock.now - days * DAY)} where id = ${id}`
const written = async (id: string, text: string, days = 0) => {
  await w.t.admin`update spec_documents set markdown = markdown || ${text}, markdown_sha256 = encode(sha256(convert_to(markdown || ${text}, 'UTF8')), 'hex'), size_bytes = octet_length(markdown || ${text}) where id = ${id}`
  if (days > 0) await aged(id, days)
}
/** `n` more like this one, made `days` ago. */
const more = (id: string, n: number, days = 60, prefix = 'more') => w.t.admin`
  insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, revision, lock, position, design_scope, created_at, updated_at)
  select gen_random_uuid(), org_id, project_id, kind, ${prefix} || '-' || n, ${prefix} || ' ' || n, markdown, markdown_sha256, size_bytes, 1, 'none', case when position is null then null else position || lpad(n::text, 4, '0') || 'v' end, design_scope,
    ${new Date(w.clock.now - days * DAY)}, ${new Date(w.clock.now - days * DAY)}
  from spec_documents, generate_series(1, ${n}) n where id = ${id}`

const tree = async (projectId: string, who = P.viewer) => FeatureTree.parse((await w.call(who, 'GET', of(projectId, '/features/tree'))).body)
const map = async (projectId: string, who = P.viewer) => DesignMap.parse((await w.call(who, 'GET', of(projectId, '/design-map'))).body)
const onRequirements = async (projectId: string, who = P.viewer) => SpecContents.parse((await w.call(who, 'GET', of(projectId, '/contents'))).body).room
const mayGo = async (projectId: string, kind: 'feature' | 'system_design' = 'feature', who = P.viewer) => {
  const { items, count } = MayGoList.parse((await w.call(who, 'GET', of(projectId, `/may-go?kind=${kind}`))).body)
  return { count, items: items.map((i): [string, MayGoReason, string | null] => [i.title, i.reason, i.other?.title ?? null]) }
}
const create = (projectId: string, body: Record<string, unknown>, who = P.editor) => w.call(who, 'POST', of(projectId, '/documents'), body)
const live = async (projectId: string, kind = 'feature') => ((await w.t.admin`select count(*)::int as n from spec_documents where project_id = ${projectId} and kind = ${kind} and deleted_at is null and retired_at is null`) as Array<{ n: number }>)[0]!.n
const refused = (res: { status: number; body: unknown }) => {
  const { error } = res.body as { error?: { code: string; message: string; details?: { limit?: string; max?: number } } }
  return { status: res.status, code: error?.code, ...error?.details, helps: Boolean(error && /retire|[Dd]elete/.test(error.message) && error.message.includes('second project')) }
}
const FULL = { status: 422, code: 'limit_reached', limit: 'features_per_project', max: MAX_FEATURES_PER_PROJECT, helps: true }

// ---- the tests ----

describe('a project with 1,000 features and 1,000 designs', () => {
  test('its lists come whole, with as many statements as those of a small project', async () => {
    const [small, large] = [await aProject(), await aProject()]
    await seedLargeProduct(w.t.db, { orgId: A, projectId: small, ownerId: P.owner.userId, otherId: P.editor.userId, features: 20, designs: 20, specs: 5 })
    const seeded = await seedLargeProduct(w.t.db, { orgId: A, projectId: large, ownerId: P.owner.userId, otherId: P.editor.userId, features: MAX_FEATURES_PER_PROJECT, designs: MAX_DESIGN_DOCS_PER_PROJECT, specs: 100 })
    expect([seeded.featureIds.length, seeded.designIds.length, seeded.requirements, seeded.criteria]).toEqual([1_000, 1_000, 12_000, 48_000])
    const read = async (projectId: string, path: string) => {
      statements = []
      const res = await w.call(P.viewer, 'GET', of(projectId, path))
      const names = statements.toSorted()
      expect({ path, status: res.status }).toEqual({ path, status: 200 })
      return { body: res.body as { items?: unknown[]; entries?: unknown[] }, names }
    }
    const PAGES = ['/features/tree', '/documents?kind=feature', '/documents?kind=system_design', '/design-map', '/feature-designs', '/contents', '/may-go?kind=feature', '/may-go?kind=system_design', '/home']
    for (const path of PAGES) {
      await read(small, path)
      const [few, many] = [await read(small, path), await read(large, path)]
      // a statement more is one of a page that has something to say about it, never one for each document
      expect({ path, more: many.names.length - few.names.length <= 3 ? 'about as many' : { few: few.names.length, many: many.names.length } }).toEqual({ path, more: 'about as many' })
    }
    const all = await tree(large)
    expect([all.items.length, new Set(all.items.map((f) => f.id)).size]).toEqual([1_000, 1_000])
    expect(((await read(large, '/documents?kind=feature')).body.items ?? []).length).toBe(1_000)
    expect(((await read(large, '/documents?kind=system_design')).body.items ?? []).length).toBe(1_000)
    // a branch that is moved keeps everything below it, and every number in the tree is right afterwards
    const branch = all.items.find((f) => all.items.some((k) => k.parentId === f.id) && f.parentId !== null)!
    const below = (id: string): number => all.items.filter((f) => f.parentId === id).reduce((n, f) => n + 1 + below(f.id), 0)
    const kept = below(branch.id)
    const top = all.items.find((f) => f.parentId === null && f.id !== branch.parentId)!
    expect((await w.call(P.editor, 'PATCH', `${org()}/documents/${branch.id}/position`, { parentId: top.id })).status).toBeLessThan(300)
    const after = await tree(large)
    expect(after.items.length).toBe(1_000)
    expect(after.items.find((f) => f.id === branch.id)!.parentId).toBe(top.id)
    const belowNow = (id: string): number => after.items.filter((f) => f.parentId === id).reduce((n, f) => n + 1 + belowNow(f.id), 0)
    expect([belowNow(branch.id), belowNow(top.id)]).toEqual([kept, below(top.id) + 1 + kept])
    expect(after.room).toEqual({ used: 1_000, max: 1_000, weeksLeft: null })
    expect((await map(large)).room).toEqual({ used: 1_000, max: 1_000, weeksLeft: null })
  })
})

describe('how much room is left', () => {
  test('is said from 900 features on, not at 899; a retired and a deleted one take none; designs have their own', async () => {
    const projectId = await aProject()
    const till = await made(projectId, 'till', 'Till', undefined, 60)
    await more(till, SHORT_FROM - 2)
    expect([await live(projectId), (await tree(projectId)).room, await onRequirements(projectId)]).toEqual([899, undefined, undefined])
    await made(projectId, 'one-more', 'One more', undefined, 60)
    expect((await tree(projectId)).room).toEqual({ used: 900, max: 1_000, weeksLeft: null })
    // the Requirements page says the same
    expect(await onRequirements(projectId)).toEqual({ used: 900, max: 1_000, weeksLeft: null })
    // the page of the design has nothing to say about features
    expect((await map(projectId)).room).toBeUndefined()
    await w.t.admin`update spec_documents set retired_at = now() where id = ${till}`
    expect((await tree(projectId)).room).toBeUndefined()
    await w.t.admin`update spec_documents set retired_at = null where id = ${till}`
    await w.t.admin`update spec_documents set deleted_at = now() where project_id = ${projectId} and name = 'more-1'`
    expect((await tree(projectId)).room).toBeUndefined()

    const design = await made(projectId, 'till-service', 'Till service', { kind: 'system_design' }, 60)
    await more(design, SHORT_FROM - 1, 60, 'design')
    expect((await map(projectId)).room).toEqual({ used: 900, max: 1_000, weeksLeft: null })
  })

  test('says in how many weeks it is used up, by the middle of the last four weeks, not by one large import', async () => {
    const projectId = await aProject()
    const till = await made(projectId, 'till', 'Till', undefined, 60)
    await more(till, 871)
    const weeks = [[2, 20], [9, 20], [16, 20], [23, 0]] as const
    for (const [days, n] of weeks) if (n > 0) await more(till, n, days, `week-${days}`)
    // 932 of 1,000 at 20 a week
    expect((await tree(projectId)).room).toEqual({ used: 932, max: 1_000, weeksLeft: 3 })
    // the import of today adds 50, and the speed stays that of the other weeks
    await more(till, 50, 0, 'import')
    expect((await tree(projectId)).room).toEqual({ used: 982, max: 1_000, weeksLeft: 1 })
    const room = await inOrg((tx) => projectRoom(tx, projectId, w.clock.now))
    expect(room).toEqual({ features: { used: 982, max: 1_000, weeksLeft: 1 }, designs: { used: 0, max: 1_000, weeksLeft: null } })
  })

  test('somebody with a part of the project is not told, for it says how many others there are', async () => {
    const projectId = await aProject()
    const till = await made(projectId, 'till', 'Till', undefined, 60)
    await more(till, 950)
    expect((await tree(projectId)).room?.used).toBe(951)
    expect((await w.call(P.owner, 'PUT', of(projectId, `/area-members/${P.guest.userId}`), { role: 'editor', documentIds: [till] })).status).toBe(200)
    const seen = await tree(projectId, P.guest)
    expect([seen.items.map((f) => f.title), seen.room, await onRequirements(projectId, P.guest)]).toEqual([['Till'], undefined, undefined])
    for (const kind of ['feature', 'system_design']) expect((await w.call(P.guest, 'GET', of(projectId, `/may-go?kind=${kind}`))).status).toBe(404)
  })

  test('a run hears it before it starts, when what it proposes cannot all fit', async () => {
    const projectId = await aProject()
    const till = await made(projectId, 'till', 'Till', undefined, 60)
    await more(till, 959)
    const room = (areas: number, features = 0, designs = 0) => inOrg((tx) => runRoom(tx, projectId, { areas, uncreated: { features, designs } }, w.clock.now))
    expect([await room(0), await room(40), await room(30, 10, 1_000)]).toEqual([null, null, null])
    expect(await room(41)).toEqual({ features: 40, designs: 1_000, waitingFeatures: 0, waitingDesigns: 0, areas: 41 })
    expect(await room(35, 6, 3)).toEqual({ features: 40, designs: 1_000, waitingFeatures: 6, waitingDesigns: 3, areas: 35 })
    expect(await room(0, 0, 1_001)).toEqual({ features: 40, designs: 1_000, waitingFeatures: 0, waitingDesigns: 1_001, areas: 0 })
  })
})

describe('number 1,001', () => {
  test('is refused by hand, when a deleted one comes back and in a copy, with what helps; nothing that is there is changed', async () => {
    const projectId = await aProject()
    const till = await made(projectId, 'till', 'Till', undefined, 60)
    await more(till, MAX_FEATURES_PER_PROJECT - 2)
    const last = await create(projectId, { kind: 'feature', name: 'the-last', title: 'The last' })
    expect(last.status).toBe(201)
    expect(await live(projectId)).toBe(1_000)
    expect(refused(await create(projectId, { kind: 'feature', name: 'too-many', title: 'Too many' }))).toEqual(FULL)
    // two at the same moment after one was deleted: one of them fits, and the deleted one stays deleted
    expect((await w.call(P.owner, 'DELETE', `${org()}/documents/${till}`)).status).toBe(204)
    const both = await Promise.all(['a', 'b'].map((name) => create(projectId, { kind: 'feature', name, title: name })))
    expect(both.map((r) => r.status).toSorted()).toEqual([201, 422])
    expect(refused(await w.call(P.owner, 'POST', of(projectId, `/deleted-documents/${till}/restore`)))).toEqual(FULL)
    expect(await live(projectId)).toBe(1_000)
    // what is there is changed as before
    expect((await w.call(P.editor, 'PATCH', `${org()}/documents/${(last.body as ProjectDocumentSummary).id}`, { title: 'Still the last' })).status).toBe(200)
  })

  test('of the designs is refused in the same way, and features still fit', async () => {
    const projectId = await aProject()
    const design = await made(projectId, 'till-service', 'Till service', { kind: 'system_design' }, 60)
    await more(design, MAX_DESIGN_DOCS_PER_PROJECT - 1)
    expect(refused(await create(projectId, { kind: 'system_design', name: 'too-many', title: 'Too many', scope: 'service' }))).toEqual({ ...FULL, limit: 'design_documents_per_project', max: MAX_DESIGN_DOCS_PER_PROJECT })
    expect((await create(projectId, { kind: 'feature', name: 'till', title: 'Till' })).status).toBe(201)
  })
})

describe('the agent of a full project', () => {
  interface Said {
    isError?: boolean
    structuredContent?: { code?: string; message?: string; details?: Record<string, unknown> }
  }
  /** `propose_document` in an answer that is being written in a chat of the editor. */
  async function proposed(projectId: string, args: Record<string, unknown>) {
    const [chatId, messageId] = [crypto.randomUUID(), crypto.randomUUID()]
    await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${projectId}, ${P.editor.userId})`
    await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5)`
    await readAllRules(w.t.db, A, projectId, { chatId, messageId })
    const { accessToken } = await issueInternalAgentToken(w.t.db, { userId: P.editor.userId, orgId: A, projectId, scopes: ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
    const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } }))
    try {
      const said = (await client.callTool({ name: 'propose_document', arguments: { summary: 'It is missing', markdown: '## Overview\n\nWhat a cashier needs.\n', ...args } })) as Said
      return { chatId, messageId, said }
    } finally {
      await client.close()
    }
  }
  const finish = async (turn: { messageId: string }) => {
    await w.t.admin`update spec_agent_chat_messages set status = 'done', text = 'Here it is.' where id = ${turn.messageId}`
    const [row] = (await w.t.admin`select proposals from spec_agent_chat_messages where id = ${turn.messageId}`) as Array<{ proposals: Array<{ id: string }> }>
    return row!.proposals.map((p) => p.id)
  }

  test('is told that nothing more fits and what helps; a card from before cannot be created, and stays', async () => {
    await ensureInternalAgentClient(w.t.db)
    const projectId = await aProject()
    const till = await made(projectId, 'till', 'Till', undefined, 60)
    await more(till, MAX_FEATURES_PER_PROJECT - 2)
    const before = await proposed(projectId, { type: 'feature', title: 'Opening the till' })
    expect(before.said.isError ? before.said.structuredContent : 'proposed').toBe('proposed')
    const [card] = await finish(before)
    await made(projectId, 'the-last', 'The last')

    const late = await proposed(projectId, { type: 'feature', title: 'Closing the till' })
    expect(late.said.structuredContent).toMatchObject({ code: 'limit_reached', details: { limit: 'features_per_project', max: 1_000 } })
    expect(late.said.structuredContent!.message).toMatch(/Join features that say the same, retire .* second project/)
    expect(await finish(late)).toEqual([])
    // designs still fit, and so does a change of what is there
    expect((await proposed(projectId, { type: 'system_design', title: 'Till service', scope: 'service' })).said.structuredContent?.code).toBeUndefined()

    const apply = () => w.call(P.editor, 'POST', `${org()}/agent-chats/${before.chatId}/messages/${before.messageId}/apply`, { proposalId: card })
    expect(refused(await apply())).toEqual(FULL)
    expect(await live(projectId)).toBe(1_000)
    // once there is room again, the same card is created
    await w.t.admin`update spec_documents set retired_at = now() where id = ${till}`
    expect((await apply()).status).toBe(200)
    expect(await live(projectId)).toBe(1_000)
  })
})

describe('what can go', () => {
  test('names each with the clearest reason, and none that somebody works on', async () => {
    const projectId = await aProject()
    const own = '\nThe cashier opens the till in the morning.\n'
    const [oldEmpty, oldWritten] = [EMPTY_AFTER_DAYS + 5, EMPTY_AFTER_DAYS + 5]
    await made(projectId, 'nothing-yet', 'Nothing yet', undefined, 3)
    // it began with the page of today, and one from before with the sections of then
    await setFullDepth(w, false, A)
    await made(projectId, 'from-before', 'From before', undefined, oldEmpty + 1)
    await setFullDepth(w, true, A)
    await made(projectId, 'never-written', 'Never written', undefined, oldEmpty)
    // begun, with places that are still to fill in: no page that nobody wrote in
    await written(await made(projectId, 'begun', 'Begun'), own, oldWritten)
    await written(await made(projectId, 'till', 'Till'), own, oldWritten)
    await written(await made(projectId, 'till-again', ' till '), own, oldWritten - 1)
    await written(await made(projectId, 'quiet', 'Quiet'), own, QUIET_AFTER_DAYS + 5)
    // an area of the product: empty and quiet, but others stand below it
    const area = await made(projectId, 'area', 'Area', undefined, QUIET_AFTER_DAYS + 5)
    await written(await made(projectId, 'below', 'Below', { kind: 'feature', parentId: area }), own, 5)
    // an open spec changes it
    const busy = await made(projectId, 'busy', 'Busy', undefined, QUIET_AFTER_DAYS + 5)
    expect((await w.call(P.editor, 'POST', of(projectId, '/specs'), { name: 'Faster', type: 'feature', features: [busy] })).status).toBe(201)
    expect(await mayGo(projectId)).toEqual({ count: 4, items: [['From before', 'empty', null], ['Never written', 'empty', null], [' till ', 'same_title', 'Till'], ['Quiet', 'quiet', null]] })

    // designs: of a feature that is gone, whose code is gone
    const gone = await made(projectId, 'gone', 'Gone')
    await written(await made(projectId, 'gone-design', 'How gone works', { kind: 'system_design', scope: 'feature', featureId: gone }), own)
    await w.t.admin`update spec_documents set retired_at = now() where id = ${gone}`
    const lost = await made(projectId, 'lost', 'Lost code', { kind: 'system_design' })
    await written(lost, own)
    const half = await made(projectId, 'half', 'Half of the code', { kind: 'system_design' })
    await written(half, own)
    for (const [id, status, n] of [[lost, 'missing', 1], [half, 'missing', 1], [half, 'ok', 2]] as const) {
      await w.t.admin`insert into spec_document_links (id, org_id, project_id, document_id, position, kind, href, status) values (gen_random_uuid(), ${A}, ${projectId}, ${id}, ${n}, 'code', ${`src/${n}.ts`}, ${status})`
    }
    expect(await mayGo(projectId, 'system_design')).toEqual({ count: 2, items: [['How gone works', 'feature_gone', null], ['Lost code', 'code_gone', null]] })
  })

  test('holds the first 200 and says how many there are', async () => {
    const projectId = await aProject()
    const till = await made(projectId, 'till', 'Till')
    expect(((await w.t.admin`select markdown from spec_documents where id = ${till}`) as Array<{ markdown: string }>)[0]!.markdown).toBe(newFeatureMarkdown('Till'))
    await written(till, '\nText of its own.\n')
    await more(till, 300, QUIET_AFTER_DAYS + 1, 'quiet')
    const got = await mayGo(projectId)
    expect([got.count, got.items.length, new Set(got.items.map((i) => i[1]))]).toEqual([300, ROOM_LIMITS.mayGo, new Set(['quiet'])])
  })
})

describe('a part of the product goes into a second project', () => {
  const copy = (projectId: string, body: Record<string, unknown>, who = P.owner) => w.call(who, 'POST', of(projectId, '/copy'), { name: 'Billing', key: `RC${(++keys).toString(36).toUpperCase().padStart(3, '0')}`, visibility: 'private', ...body })
  const names = async (projectId: string, kind: string) => ((await w.t.admin`select name from spec_documents where project_id = ${projectId} and kind = ${kind} and deleted_at is null order by name`) as Array<{ name: string }>).map((r) => r.name)

  /** Billing with two levels below it, Delivery with one; a design for a feature of each, and one of no feature. */
  async function aShop() {
    const projectId = await aProject()
    const billing = await made(projectId, 'billing', 'Billing')
    const invoices = await made(projectId, 'invoices', 'Invoices', { kind: 'feature', parentId: billing })
    const reminders = await made(projectId, 'reminders', 'Reminders', { kind: 'feature', parentId: invoices })
    const delivery = await made(projectId, 'delivery', 'Delivery')
    const parcels = await made(projectId, 'parcels', 'Parcels', { kind: 'feature', parentId: delivery })
    await made(projectId, 'invoices-inside', 'How invoices work', { kind: 'system_design', scope: 'feature', featureId: invoices })
    await made(projectId, 'parcels-inside', 'How parcels work', { kind: 'system_design', scope: 'feature', featureId: parcels })
    await made(projectId, 'ledger', 'Ledger', { kind: 'system_design' })
    return { projectId, billing, invoices, reminders, delivery, parcels }
  }

  test('with everything below it and its designs; then it is deleted here, many at once, and can be restored', async () => {
    const shop = await aShop()
    const res = await copy(shop.projectId, { parts: ['features', 'design'], features: [shop.billing] })
    expect(res.status).toBe(201)
    const second = (res.body as { project: { id: string } }).project.id
    expect([await names(second, 'feature'), await names(second, 'system_design')]).toEqual([['billing', 'invoices', 'reminders'], ['invoices-inside', 'ledger']])
    const there = await tree(second, P.owner)
    const nameOf = new Map(there.items.map((f) => [f.id, f.name]))
    expect(there.items.map((f) => [f.name, f.parentId ? nameOf.get(f.parentId) : null])).toEqual([['billing', null], ['invoices', 'billing'], ['reminders', 'invoices']])
    // the first project has everything still
    expect(await live(shop.projectId)).toBe(5)

    const remove = (ids: string[], who = P.owner, withDesigns = true) => w.call(who, 'POST', of(shop.projectId, '/features/delete'), { ids, withDesigns })
    const ids = [shop.billing, shop.invoices, shop.reminders]
    for (const who of [P.editor, P.viewer]) expect((await remove(ids, who)).status).toBe(403)
    expect((await remove(ids, P.outsider)).status).toBe(404)
    expect(DeletedFeatures.parse((await remove(ids)).body)).toEqual({ features: 3, designs: 1 })
    expect([await names(shop.projectId, 'feature'), await names(shop.projectId, 'system_design')]).toEqual([['delivery', 'parcels'], ['ledger', 'parcels-inside']])
    // sent again, and with one of another project: nothing happens
    expect((await remove([...ids, there.items[0]!.id])).body).toEqual({ features: 0, designs: 0 })
    expect(await live(second)).toBe(3)
    // each has its own line, and comes back
    const lines = (await w.t.admin`select count(*)::int as n from spec_activity where project_id = ${shop.projectId} and verb in ('specs.project_document.deleted', 'specs.design_document.deleted')`) as Array<{ n: number }>
    expect(lines[0]!.n).toBe(4)
    expect((await w.call(P.owner, 'POST', of(shop.projectId, `/deleted-documents/${shop.billing}/restore`))).status).toBeLessThan(300)
    expect(await names(shop.projectId, 'feature')).toEqual(['billing', 'delivery', 'parcels'])
  })

  test('where features have one page each, their designs go with them and come back with them; what is counted is what went', async () => {
    const shop = await aShop()
    const res = await w.call(P.owner, 'POST', of(shop.projectId, '/features/delete'), { ids: [shop.invoices, shop.parcels] })
    expect(res.body).toEqual({ features: 2, designs: 2 })
    expect(await names(shop.projectId, 'system_design')).toEqual(['ledger'])
    expect((await w.call(P.owner, 'POST', of(shop.projectId, `/deleted-documents/${shop.invoices}/restore`))).status).toBeLessThan(300)
    expect(await names(shop.projectId, 'system_design')).toEqual(['invoices-inside', 'ledger'])
  })

  test('with specs.full_depth off designs stay when they are not to go, and a feature below one that goes stays with its own place', async () => {
    await setFullDepth(w, false, A)
    const shop = await aShop()
    const res = await w.call(P.owner, 'POST', of(shop.projectId, '/features/delete'), { ids: [shop.invoices] })
    expect(res.body).toEqual({ features: 1, designs: 0 })
    const left = await tree(shop.projectId)
    expect(left.items.find((f) => f.id === shop.reminders)!.parentId).toBe(shop.billing)
    expect(await names(shop.projectId, 'system_design')).toContain('invoices-inside')
  })

  test('refused: a feature that is not there or of another project, features without their part, none, and too many to delete', async () => {
    const [shop, other] = [await aShop(), await aShop()]
    const before = ((await w.t.admin`select count(*)::int as n from spec_projects where org_id = ${A}`) as Array<{ n: number }>)[0]!.n
    for (const features of [[crypto.randomUUID()], [other.billing], []]) expect((await copy(shop.projectId, { parts: ['features'], features })).status).toBe(400)
    expect((await copy(shop.projectId, { parts: ['design'], features: [shop.billing] })).status).toBe(400)
    expect(((await w.t.admin`select count(*)::int as n from spec_projects where org_id = ${A}`) as Array<{ n: number }>)[0]!.n).toBe(before)
    for (const ids of [[], Array.from({ length: ROOM_LIMITS.deletedAtOnce + 1 }, () => crypto.randomUUID())]) expect((await w.call(P.owner, 'POST', of(shop.projectId, '/features/delete'), { ids })).status).toBe(400)
    expect(await live(shop.projectId)).toBe(5)
  })
})
