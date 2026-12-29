/**
 * EDT-7 on PostgreSQL through a real Bun server and SPC-02's co-editing service: one document shared with one member
 * of the organisation whose project role does not cover it. Who may share; what a share opens (the document, its
 * Markdown, its comments, suggestions, versions, images and its live editing, read-only) and what it never opens (the
 * project, its other documents, the routes that read across documents); Viewer and Commenter; an organisation viewer
 * capped at Viewer; a share on top of a project role; "Shared with me"; a deleted spec, an archived project, a person
 * who left the organisation; the per-document limit; activity and audit; and taking a share back, which closes the
 * person's open connection within 2 s. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createDb, type Db } from '@nexgile/db'
import { SPECS_SHARE_LIMITS, SharedDocumentDetail, SharedDocumentsPage, SpecDocumentShare, SpecDocumentSharesList } from '@nexgile/platform-client'
import { createCollabProvider, yjsAdapter, type CollabProvider, type CollabSocket, type CollabTicket, type SpecDocumentKind } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import type { SpecsCollabConfig } from '../../config.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../server.ts'
import { documentAccess, documentActions } from '../authz.ts'
import { startCollab, type CollabService } from '../collab/index.ts'
import { archiveProject, createProject, createSpec, deleteSpec, DEFAULT_SPECS_LIMITS, putMember, restoreSpec, type SpecsContext } from '../store.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let servers: RunningServers
let service: CollabService
let collabDb: Db
let A = ''
let B = ''
let wsBase = ''
let sctx: SpecsContext
const ORIGIN = new URL(BASE).origin
/**
 * `admin` is the project's admin (an organisation editor), `editor` and `commenter` its members; `sam` and `tess` are
 * organisation editors outside the project (the people documents are shared with); `vic` is the organisation's
 * view-only member outside it; `outsider` is organisation B's owner.
 */
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'sam' | 'tess' | 'vic' | 'outsider', Person>

interface Doc {
  id: string
  kind: SpecDocumentKind
}
interface Project {
  id: string
  key: string
  specId: string
  /** requirements, design, tasks of the first spec */
  docs: Doc[]
  /** a document of a second spec */
  other: Doc
}

const config = (): SpecsCollabConfig => ({
  ...app.config.specsCollab,
  allowedOrigins: [ORIGIN],
  groupCommitMs: 20,
  roomUnloadMs: 200,
  materializeDebounceMs: 50,
  materializeMaxMs: 300,
  versionsAutoIdleSeconds: 3600,
  versionsAutoMaxSeconds: 3600,
})

let keys = 0
const nextKey = () => `SH${(++keys).toString(36).toUpperCase()}`

/** A new private project of A with the admin, editor and commenter as members, two specs. */
async function newProject(visibility: 'private' | 'organisation' = 'private'): Promise<Project> {
  const actor = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const key = nextKey()
      const project = await createProject(tx, sctx, actor, { name: `Shared ${key}`, key, description: 'EDT-7', visibility })
      await putMember(tx, sctx, actor, project.id, P.admin.userId, 'admin')
      await putMember(tx, sctx, actor, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.commenter.userId, 'commenter')
      const one = await createSpec(tx, sctx, actor, project.id, { name: 'Checkout', type: 'feature', description: 'Pay by card' })
      const two = await createSpec(tx, sctx, actor, project.id, { name: 'Refunds', type: 'feature', description: 'Give money back' })
      const doc = (d: { id: string; kind: string }): Doc => ({ id: d.id, kind: d.kind as SpecDocumentKind })
      return { id: project.id, key, specId: one.spec.id, docs: one.documents.map(doc), other: doc(two.documents[0]!) }
    },
    { userId: P.owner.userId },
  )
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'shr')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  const run = Date.now().toString(36)
  for (const name of ['admin', 'editor', 'commenter', 'sam', 'tess'] as const) {
    P[name] = await w.signIn(`shr-${name}-${run}@a.test`)
    await addMember(w, A, P[name], 'editor')
  }
  P.vic = await w.signIn(`shr-vic-${run}@a.test`)
  await addMember(w, A, P.vic, 'viewer')
  await w.t.admin`update users set display_name = 'Sam Shared' where id = ${P.sam.userId}`
  await w.t.admin`update users set display_name = 'Ada Admin' where id = ${P.admin.userId}`
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  collabDb = await createDb({ url: w.t.url, env: 'test', poolMax: 8, acquireTimeoutMs: 3000, statementTimeoutMs: 5000 })
  app = w.app({ config: { port: 0, internalPort: 0 } })
  const webSockets = new WebSocketRouteRegistry()
  service = await startCollab({ db: collabDb, config: config(), logger: app.deps.logger, authenticator: app.deps.authenticator, audit: app.deps.auditSink, now: () => w.clock.now, webSockets, flags: w.deps.flags })
  servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
  wsBase = `ws://127.0.0.1:${servers.public.port}`
}, 120_000)

afterAll(async () => {
  for (const p of providers) p.destroy()
  await service?.close()
  servers?.forceClose()
  await collabDb?.close()
  await w?.close()
}, 60_000)

// every test starts with the per-person write limits unused
beforeEach(() => {
  w.clock.now += 121_000
})

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
async function until(check: () => boolean | Promise<boolean>, what: string, ms = 8000): Promise<void> {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await tick(10)
  }
}

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const sharesPath = (documentId: string, orgId = A) => `${org(orgId)}/documents/${documentId}/shares`
const share = (who: Person, documentId: string, userId: string, role: string, orgId = A) => w.call(who, 'PUT', `${sharesPath(documentId, orgId)}/${userId}`, { role })
const unshare = (who: Person, documentId: string, userId: string, orgId = A) => w.call(who, 'DELETE', `${sharesPath(documentId, orgId)}/${userId}`)
const mine = async (who: Person, query = '') => {
  const res = await w.call(who, 'GET', `${org()}/shared-documents${query}`)
  expect(res.status).toBe(200)
  return SharedDocumentsPage.parse(res.body)
}
const newThread = (who: Person, documentId: string, body: string) => w.call(who, 'POST', `${org()}/documents/${documentId}/comment-threads`, { anchor: { type: 'document' }, body })
const status = async (who: Person, method: string, path: string, body?: unknown) => (await w.call(who, method, path, body)).status

/** What `who` gets from the routes of one document's content (the ones a share opens). */
async function contentStatuses(who: Person, documentId: string) {
  return {
    get: await status(who, 'GET', `${org()}/documents/${documentId}`),
    markdown: await status(who, 'GET', `${org()}/documents/${documentId}/markdown`),
    threads: await status(who, 'GET', `${org()}/documents/${documentId}/comment-threads?status=all`),
    suggestions: await status(who, 'GET', `${org()}/documents/${documentId}/suggestions`),
    versions: await status(who, 'GET', `${org()}/documents/${documentId}/versions`),
    ticket: await status(who, 'POST', `${org()}/documents/${documentId}/collab-ticket`),
  }
}
const ALL = (code: number) => ({ get: code, markdown: code, threads: code, suggestions: code, versions: code, ticket: code === 200 ? 201 : code })

/** What `who` gets from the routes of the project and of reads across documents (never opened by a share). */
async function projectStatuses(who: Person, p: Project, documentId: string) {
  return {
    project: await status(who, 'GET', `${org()}/spec-projects/${p.id}`),
    byKey: await status(who, 'GET', `${org()}/spec-projects/by-key/${p.key}`),
    members: await status(who, 'GET', `${org()}/spec-projects/${p.id}/members`),
    specs: await status(who, 'GET', `${org()}/spec-projects/${p.id}/specs`),
    spec: await status(who, 'GET', `${org()}/specs/${p.specId}`),
    activity: await status(who, 'GET', `${org()}/spec-projects/${p.id}/activity`),
    events: await status(who, 'GET', `${org()}/spec-projects/${p.id}/events`),
    links: await status(who, 'GET', `${org()}/documents/${documentId}/links`),
    backlinks: await status(who, 'GET', `${org()}/documents/${documentId}/backlinks`),
    checks: await status(who, 'GET', `${org()}/documents/${documentId}/checks`),
    knowledge: await status(who, 'GET', `${org()}/documents/${documentId}/knowledge-links`),
    shares: await status(who, 'GET', sharesPath(documentId)),
  }
}

const activityOf = async (documentId: string) =>
  (await w.t.admin`select verb, object_type, object_id::text as "objectId", actor_user_id::text as actor, data from spec_activity where document_id = ${documentId} and verb like 'specs.document.%share%' order by id`) as Array<{
    verb: string
    object_type: string
    objectId: string
    actor: string
    data: Record<string, unknown>
  }>

const providers: CollabProvider[] = []
async function ticketFor(who: Person, documentId: string): Promise<CollabTicket> {
  const res = await w.call(who, 'POST', `${org()}/documents/${documentId}/collab-ticket`)
  if (res.status !== 201) throw Object.assign(new Error(`ticket ${res.status}`), { status: res.status })
  return res.body
}
function connect(who: Person, doc: Doc): CollabProvider {
  const p = createCollabProvider({
    documentId: doc.id,
    doc: new Y.Doc(),
    kind: doc.kind,
    getTicket: () => ticketFor(who, doc.id),
    createSocket: (url) => new WebSocket(url.replace('ws://localhost:8080', wsBase), { headers: { origin: ORIGIN, cookie: who.cookie } } as unknown as string[]) as unknown as CollabSocket,
    backoff: { minMs: 50, maxMs: 200 },
  })
  providers.push(p)
  return p
}

describe('who may share', () => {
  test('project owners and admins share; an editor gets 403; someone without a role, or of another organisation, 404', async () => {
    const p = await newProject()
    const doc = p.docs[0]!
    expect((await share(P.editor, doc.id, P.sam.userId, 'commenter')).status).toBe(403)
    expect((await share(P.commenter, doc.id, P.sam.userId, 'commenter')).status).toBe(403)
    expect((await share(P.tess, doc.id, P.sam.userId, 'commenter')).status).toBe(404)
    expect((await share(P.outsider, doc.id, P.sam.userId, 'commenter')).status).toBe(404)
    expect((await share(P.outsider, doc.id, P.sam.userId, 'commenter', B)).status).toBe(404)
    expect((await w.call(P.editor, 'GET', sharesPath(doc.id))).status).toBe(403)
    // the project's admin (an organisation editor) and the organisation's owner (Admin on every project)
    const made = await share(P.admin, doc.id, P.sam.userId, 'commenter')
    expect(made.status).toBe(200)
    expect(SpecDocumentShare.parse(made.body)).toMatchObject({ documentId: doc.id, userId: P.sam.userId, displayName: 'Sam Shared', role: 'commenter', sharedBy: P.admin.userId })
    expect((await share(P.owner, doc.id, P.tess.userId, 'viewer')).status).toBe(200)
    const list = SpecDocumentSharesList.parse((await w.call(P.admin, 'GET', sharesPath(doc.id))).body)
    expect(list.items.map((s) => [s.userId, s.role])).toEqual([
      [P.sam.userId, 'commenter'],
      [P.tess.userId, 'viewer'],
    ])
    // nobody else's document shares show: another document has none
    expect(SpecDocumentSharesList.parse((await w.call(P.admin, 'GET', sharesPath(p.docs[1]!.id))).body).items).toEqual([])
  })

  test('bad input: an unknown role is 400, a person outside the organisation 422 not_org_member, a document that is not there 404', async () => {
    const p = await newProject()
    const doc = p.docs[0]!
    for (const role of ['editor', 'admin', 'owner', 'Commenter', '']) expect({ role, status: (await share(P.admin, doc.id, P.sam.userId, role)).status }).toEqual({ role, status: 400 })
    const res = await share(P.admin, doc.id, P.outsider.userId, 'viewer')
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('not_org_member')
    expect((await share(P.admin, doc.id, crypto.randomUUID(), 'viewer')).status).toBe(422)
    expect((await share(P.admin, crypto.randomUUID(), P.sam.userId, 'viewer')).status).toBe(404)
    expect((await w.call(P.admin, 'PUT', `${sharesPath(doc.id)}/not-a-uuid`, { role: 'viewer' })).status).toBe(400)
    expect((await unshare(P.admin, doc.id, P.sam.userId)).status).toBe(404)
  })

  test('the same role again changes nothing; a new role is recorded; taking it back is 204, then 404', async () => {
    const p = await newProject()
    const doc = p.docs[0]!
    expect((await share(P.admin, doc.id, P.sam.userId, 'commenter')).status).toBe(200)
    expect((await share(P.admin, doc.id, P.sam.userId, 'commenter')).status).toBe(200)
    expect((await share(P.admin, doc.id, P.sam.userId, 'viewer')).body.role).toBe('viewer')
    expect((await unshare(P.admin, doc.id, P.sam.userId)).status).toBe(204)
    expect((await unshare(P.admin, doc.id, P.sam.userId)).status).toBe(404)
    // activity and audit: ids and roles only, one row per change (the repeated role wrote none)
    const rows = await activityOf(doc.id)
    expect(rows.map((r) => [r.verb, r.object_type, r.objectId, r.actor])).toEqual([
      ['specs.document.shared', 'user', P.sam.userId, P.admin.userId],
      ['specs.document.share_changed', 'user', P.sam.userId, P.admin.userId],
      ['specs.document.unshared', 'user', P.sam.userId, P.admin.userId],
    ])
    expect(rows.map((r) => r.data)).toEqual([
      { project_id: p.id, document_id: doc.id, role: 'commenter' },
      { project_id: p.id, document_id: doc.id, from: 'commenter', to: 'viewer' },
      { project_id: p.id, document_id: doc.id, role: 'viewer' },
    ])
    const audit = (await w.t.admin`select action, target_id::text as target, details from audit_events where org_id = ${A} and action like 'specs.document.%share%' and details->>'document_id' = ${doc.id} order by id`) as Array<{ action: string; target: string; details: Record<string, unknown> }>
    expect(audit.map((a) => [a.action, a.target])).toEqual([
      ['specs.document.shared', P.sam.userId],
      ['specs.document.share_changed', P.sam.userId],
      ['specs.document.unshared', P.sam.userId],
    ])
  })

  test('what somebody may do, changed on an old page, shares nothing again and changes nothing', async () => {
    const p = await newProject()
    const doc = p.docs[0]!
    const put = async (body: Record<string, unknown>) => {
      const res = await w.call(P.admin, 'PUT', `${sharesPath(doc.id)}/${P.sam.userId}`, body)
      return [res.status, res.body.error?.code ?? res.body.role, res.body.error?.details ?? null]
    }
    expect(await put({ role: 'viewer', was: null })).toEqual([200, 'viewer', null])
    expect(await put({ role: 'commenter', was: null })).toEqual([409, 'version_conflict', { role: 'viewer' }])
    expect(await put({ role: 'commenter', was: 'viewer' })).toEqual([200, 'commenter', null])
    expect((await unshare(P.admin, doc.id, P.sam.userId)).status).toBe(204)
    expect(await put({ role: 'viewer', was: 'commenter' })).toEqual([409, 'version_conflict', { role: null }])
    expect((await unshare(P.admin, doc.id, P.sam.userId)).status).toBe(404)
  })

  test(`at most ${SPECS_SHARE_LIMITS.perDocument} shares of one document: the next is 422 limit_reached; a role change of one of them still works`, async () => {
    const p = await newProject()
    const doc = p.docs[0]!
    const ids: string[] = []
    for (let i = 0; i < SPECS_SHARE_LIMITS.perDocument; i++) ids.push(Bun.randomUUIDv7())
    const run = Date.now().toString(36)
    for (const [i, id] of ids.entries()) {
      await w.t.admin`insert into users (id, primary_email, email_verified, display_name) values (${id}, ${`shr-many-${i}-${run}@a.test`}, true, ${`Person ${i}`})`
      await w.t.admin`insert into memberships (org_id, user_id, role) values (${A}, ${id}, 'editor')`
      await w.t.admin`insert into spec_document_shares (org_id, project_id, document_id, user_id, role, shared_by) values (${A}, ${p.id}, ${doc.id}, ${id}, 'viewer', ${P.admin.userId})`
    }
    const res = await share(P.admin, doc.id, P.sam.userId, 'viewer')
    expect(res.status).toBe(422)
    expect(res.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'shares_per_document', max: SPECS_SHARE_LIMITS.perDocument } })
    expect((await share(P.admin, doc.id, ids[0]!, 'commenter')).status).toBe(200)
    expect(SpecDocumentSharesList.parse((await w.call(P.admin, 'GET', sharesPath(doc.id))).body).items).toHaveLength(SPECS_SHARE_LIMITS.perDocument)
    // another document is not counted
    expect((await share(P.admin, p.docs[1]!.id, P.sam.userId, 'viewer')).status).toBe(200)
  })
})

describe('what a share opens', () => {
  test('without a share a person outside a private project gets 404 for its document; shared as Commenter they read it and comment, and nothing else of the project opens', async () => {
    const p = await newProject()
    const [doc, sibling] = [p.docs[0]!, p.docs[1]!]
    expect(await contentStatuses(P.sam, doc.id)).toEqual(ALL(404))
    expect((await share(P.admin, doc.id, P.sam.userId, 'commenter')).status).toBe(200)
    expect(await contentStatuses(P.sam, doc.id)).toEqual(ALL(200))
    // the ticket is read-only: a share never edits
    expect((await ticketFor(P.sam, doc.id)).access).toBe('read')
    // the same spec's other document, another spec's document: 404 as before
    expect(await contentStatuses(P.sam, sibling.id)).toEqual(ALL(404))
    expect(await contentStatuses(P.sam, p.other.id)).toEqual(ALL(404))
    // the project and the routes that read across documents, even for the shared document: 404
    const project = await projectStatuses(P.sam, p, doc.id)
    for (const [route, code] of Object.entries(project)) expect({ route, code }).toEqual({ route, code: 404 })
    // commenting: a thread, a reply, their own edit, resolve and reopen
    const thread = await newThread(P.sam, doc.id, 'Is the card number masked here?')
    expect(thread.status).toBe(201)
    const threadId = thread.body.id as string
    expect((await w.call(P.sam, 'POST', `${org()}/comment-threads/${threadId}/comments`, { body: 'I mean on the receipt.' })).status).toBe(201)
    expect((await w.call(P.sam, 'POST', `${org()}/comment-threads/${threadId}/resolve`)).status).toBe(200)
    expect((await w.call(P.sam, 'POST', `${org()}/comment-threads/${threadId}/reopen`)).status).toBe(200)
    expect((await w.call(P.sam, 'POST', `${org()}/comment-threads/${threadId}/read`)).status).toBe(204)
    // the project's members see it, by its author
    const seen = await w.call(P.editor, 'GET', `${org()}/documents/${doc.id}/comment-threads?status=all`)
    expect(seen.body.items.map((t: { id: string; comments: Array<{ authorUserId: string }> }) => [t.id, t.comments[0]!.authorUserId])).toEqual([[threadId, P.sam.userId]])
    // a member's thread on the document: the shared person replies to it, cannot delete the member's comment
    const members = await newThread(P.editor, doc.id, 'Please review the totals.')
    expect((await w.call(P.sam, 'POST', `${org()}/comment-threads/${members.body.id}/comments`, { body: 'They add up.' })).status).toBe(201)
    expect((await w.call(P.sam, 'DELETE', `${org()}/comments/${members.body.comments[0].id}`)).status).toBe(403)
    // a Commenter suggests a change; accepting it is the editors'
    const markdown = (await w.call(P.sam, 'GET', `${org()}/documents/${doc.id}`)).body.markdown as string
    const words = markdown.match(/[A-Za-z]{6,}/g) ?? []
    const word = words.find((x) => markdown.split(x).length === 2)!
    const suggestion = await w.call(P.sam, 'POST', `${org()}/documents/${doc.id}/suggestions`, { kind: 'replace', anchor: { quote: { exact: word } }, text: 'Shared' })
    expect(suggestion.status).toBe(201)
    expect((await w.call(P.sam, 'POST', `${org()}/suggestions/${suggestion.body.id}/accept`)).status).toBe(403)
    expect((await w.call(P.sam, 'GET', `${org()}/suggestions/${suggestion.body.id}`)).status).toBe(200)
    expect((await w.call(P.sam, 'POST', `${org()}/suggestions/${suggestion.body.id}/withdraw`)).status).toBe(200)
    // and nothing on another document of the project
    expect((await newThread(P.sam, sibling.id, 'Not mine')).status).toBe(404)
  })

  test('as Viewer: read only; comments, replies and suggestions are 403', async () => {
    const p = await newProject()
    const doc = p.docs[0]!
    const thread = await newThread(P.editor, doc.id, 'A question for the team')
    expect((await share(P.admin, doc.id, P.tess.userId, 'viewer')).status).toBe(200)
    expect(await contentStatuses(P.tess, doc.id)).toEqual(ALL(200))
    expect((await newThread(P.tess, doc.id, 'Can I?')).status).toBe(403)
    expect((await w.call(P.tess, 'POST', `${org()}/comment-threads/${thread.body.id}/comments`, { body: 'Me too' })).status).toBe(403)
    expect((await w.call(P.tess, 'POST', `${org()}/comment-threads/${thread.body.id}/resolve`)).status).toBe(403)
    expect((await w.call(P.tess, 'POST', `${org()}/documents/${doc.id}/suggestions`, { kind: 'replace', anchor: { quote: { exact: 'Checkout' } }, text: 'Payment' })).status).toBe(403)
    // made Commenter: commenting works at once; made Viewer again: refused again
    expect((await share(P.admin, doc.id, P.tess.userId, 'commenter')).status).toBe(200)
    expect((await newThread(P.tess, doc.id, 'Now I can')).status).toBe(201)
    expect((await share(P.admin, doc.id, P.tess.userId, 'viewer')).status).toBe(200)
    expect((await newThread(P.tess, doc.id, 'Not any more')).status).toBe(403)
  })

  test("the organisation's view-only member shared as Commenter counts as Viewer", async () => {
    const p = await newProject()
    const doc = p.docs[0]!
    expect((await share(P.admin, doc.id, P.vic.userId, 'commenter')).status).toBe(200)
    expect(await contentStatuses(P.vic, doc.id)).toEqual(ALL(200))
    expect((await newThread(P.vic, doc.id, 'Viewers cannot comment')).status).toBe(403)
    const one = SharedDocumentDetail.parse((await w.call(P.vic, 'GET', `${org()}/shared-documents/${doc.id}`)).body)
    expect(one.role).toBe('viewer')
    expect(one.allowed).toEqual(['document.read'])
    // the admins' list keeps what was given
    expect(SpecDocumentSharesList.parse((await w.call(P.admin, 'GET', sharesPath(doc.id))).body).items[0]!.role).toBe('commenter')
  })

  test("a share adds to a project role on that document only: the project's Viewer shared as Commenter comments there, not elsewhere", async () => {
    const p = await newProject('organisation')
    const [doc, sibling] = [p.docs[0]!, p.docs[1]!]
    // an organisation-wide project: Tess is Viewer on all of it
    expect(await contentStatuses(P.tess, sibling.id)).toEqual(ALL(200))
    expect((await newThread(P.tess, doc.id, 'Before the share')).status).toBe(403)
    expect((await share(P.admin, doc.id, P.tess.userId, 'commenter')).status).toBe(200)
    expect((await newThread(P.tess, doc.id, 'After the share')).status).toBe(201)
    expect((await newThread(P.tess, sibling.id, 'Another document')).status).toBe(403)
    // still a viewer of the project: no project action comes with the share
    expect((await w.call(P.tess, 'GET', `${org()}/spec-projects/${p.id}`)).body).toMatchObject({ myRole: 'viewer' })
    expect((await w.call(P.tess, 'PUT', `${org()}/spec-projects/${p.id}/members/${P.sam.userId}`, { role: 'viewer' })).status).toBe(403)
    const detail = SharedDocumentDetail.parse((await w.call(P.tess, 'GET', `${org()}/shared-documents/${doc.id}`)).body)
    expect(detail.allowed).toEqual(['document.comment', 'document.read', 'document.suggest', 'project.view'])
  })

  test('the images and prototypes of a shared document and of its comments open; those of another document do not', async () => {
    const p = await newProject()
    const [doc, sibling] = [p.docs[0]!, p.docs[1]!]
    const image = async (documentId: string, name = 'diagram.png', contentType = 'image/png') => {
      const id = Bun.randomUUIDv7()
      // a ready file whose object is gone: the info, read and html routes answer 410 to whoever may read it, 404 to
      // anyone else
      await w.t.admin`
        insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, status, created_by, ready_at)
        values (${id}, ${A}, ${p.id}, 'document', ${documentId}, ${documentId}, ${name}, ${contentType}, 10, ${'a'.repeat(64)}, 'ready', ${P.editor.userId}, now())`
      return id
    }
    const mineImage = await image(doc.id)
    const otherImage = await image(sibling.id)
    // EDT-3's HTML prototypes are read through `/html`
    const minePrototype = await image(doc.id, 'checkout.html', 'text/html')
    const otherPrototype = await image(sibling.id, 'checkout.html', 'text/html')
    expect(await status(P.sam, 'GET', `${org()}/attachments/${mineImage}/info`)).toBe(404)
    expect(await status(P.sam, 'GET', `${org()}/attachments/${minePrototype}/html`)).toBe(404)
    expect((await share(P.admin, doc.id, P.sam.userId, 'viewer')).status).toBe(200)
    expect(await status(P.sam, 'GET', `${org()}/attachments/${mineImage}/info`)).toBe(410)
    expect(await status(P.sam, 'GET', `${org()}/attachments/${mineImage}`)).toBe(410)
    expect(await status(P.sam, 'GET', `${org()}/attachments/${minePrototype}/html`)).toBe(410)
    expect(await status(P.sam, 'GET', `${org()}/attachments/${otherImage}/info`)).toBe(404)
    expect(await status(P.sam, 'GET', `${org()}/attachments/${otherPrototype}/html`)).toBe(404)
    // the project's members are answered as before
    expect(await status(P.commenter, 'GET', `${org()}/attachments/${otherImage}/info`)).toBe(410)
    expect(await status(P.commenter, 'GET', `${org()}/attachments/${otherPrototype}/html`)).toBe(410)
    // deleting is not reading: 403 for the shared person
    expect(await status(P.sam, 'DELETE', `${org()}/attachments/${mineImage}`)).toBe(403)
  })

  test("mentions stay with the project's members: mentioning the shared person is 422 mention_not_member", async () => {
    const p = await newProject()
    const doc = p.docs[0]!
    expect((await share(P.admin, doc.id, P.sam.userId, 'commenter')).status).toBe(200)
    const res = await newThread(P.editor, doc.id, `Over to @[Sam Shared](user:${P.sam.userId})`)
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('mention_not_member')
  })

  test('documentAccess and documentActions: the share counts only when asked for', async () => {
    const p = await newProject()
    const doc = p.docs[0]!
    expect((await share(P.admin, doc.id, P.sam.userId, 'commenter')).status).toBe(200)
    await w.t.db.withOrg(A, async (tx) => {
      expect(await documentAccess(tx, { userId: P.sam.userId }, doc.id)).toBe('none')
      expect(await documentAccess(tx, { userId: P.sam.userId }, doc.id, { shares: true })).toBe('read')
      expect(await documentAccess(tx, { userId: P.sam.userId }, p.docs[1]!.id, { shares: true })).toBe('none')
      expect(await documentActions(tx, { userId: P.sam.userId }, doc.id)).toEqual(['document.comment', 'document.read', 'document.suggest'])
      expect(await documentActions(tx, { userId: P.sam.userId, scopes: ['specs.document.read'] }, doc.id)).toEqual(['document.read'])
      expect(await documentActions(tx, { userId: P.editor.userId }, doc.id)).toContain('document.edit')
      expect(await documentActions(tx, { userId: P.tess.userId }, doc.id)).toEqual([])
      expect(await documentActions(tx, { userId: P.sam.userId }, 'not-a-uuid')).toEqual([])
    })
  })
})

describe('Shared with me', () => {
  test('lists the caller\'s shares newest first with project, spec and who shared; one share answers with what they may do; others get nothing', async () => {
    const p = await newProject()
    const before = await mine(P.sam)
    expect((await share(P.admin, p.docs[0]!.id, P.sam.userId, 'commenter')).status).toBe(200)
    w.clock.now += 1000
    expect((await share(P.admin, p.docs[2]!.id, P.sam.userId, 'viewer')).status).toBe(200)
    const page = await mine(P.sam)
    expect(page.items.length).toBe(before.items.length + 2)
    expect(page.items.slice(0, 2).map((d) => [d.documentId, d.role])).toEqual([
      [p.docs[2]!.id, 'viewer'],
      [p.docs[0]!.id, 'commenter'],
    ])
    expect(page.items[1]).toMatchObject({ projectId: p.id, projectKey: p.key, projectName: `Shared ${p.key}`, specId: p.specId, specTitle: 'Checkout', kind: p.docs[0]!.kind, sharedBy: P.admin.userId, sharedByName: 'Ada Admin', lock: 'none' })
    const detail = SharedDocumentDetail.parse((await w.call(P.sam, 'GET', `${org()}/shared-documents/${p.docs[0]!.id}`)).body)
    expect(detail.allowed).toEqual(['document.comment', 'document.read', 'document.suggest'])
    // pages of one
    const first = await mine(P.sam, '?limit=1')
    expect(first.items).toHaveLength(1)
    expect(first.nextCursor).not.toBeNull()
    const second = await mine(P.sam, `?limit=1&cursor=${first.nextCursor}`)
    expect(second.items[0]!.documentId).toBe(page.items[1]!.documentId)
    expect((await w.call(P.sam, 'GET', `${org()}/shared-documents?cursor=bogus`)).status).toBe(400)
    // someone with no share of it: 404, even a project member; another organisation: 404
    expect(await status(P.editor, 'GET', `${org()}/shared-documents/${p.docs[0]!.id}`)).toBe(404)
    expect(await status(P.tess, 'GET', `${org()}/shared-documents/${p.docs[0]!.id}`)).toBe(404)
    expect(await status(P.outsider, 'GET', `${org()}/shared-documents/${p.docs[0]!.id}`)).toBe(404)
    expect(await status(P.outsider, 'GET', `${org(B)}/shared-documents/${p.docs[0]!.id}`)).toBe(404)
    expect(await status(P.outsider, 'GET', `${org()}/shared-documents`)).toBe(404)
    expect((await mine(P.tess)).items.some((d) => d.projectId === p.id)).toBe(false)
  })

  test('a deleted spec hides its shared document until it is restored; an archived project ends it; a person who left the organisation loses it', async () => {
    const p = await newProject()
    const doc = p.docs[0]!
    expect((await share(P.admin, doc.id, P.sam.userId, 'commenter')).status).toBe(200)
    expect((await share(P.admin, doc.id, P.tess.userId, 'commenter')).status).toBe(200)
    const actor = { userId: P.owner.userId, source: 'person' as const }
    await w.t.db.withOrg(A, (tx) => deleteSpec(tx, sctx, actor, p.specId), { userId: P.owner.userId })
    expect(await contentStatuses(P.sam, doc.id)).toEqual(ALL(404))
    expect((await mine(P.sam)).items.some((d) => d.documentId === doc.id)).toBe(false)
    expect(await status(P.sam, 'GET', `${org()}/shared-documents/${doc.id}`)).toBe(404)
    expect((await share(P.admin, doc.id, P.sam.userId, 'viewer')).status).toBe(404)
    await w.t.db.withOrg(A, (tx) => restoreSpec(tx, sctx, actor, p.specId), { userId: P.owner.userId })
    expect(await contentStatuses(P.sam, doc.id)).toEqual(ALL(200))
    expect((await mine(P.sam)).items.some((d) => d.documentId === doc.id)).toBe(true)
    // the person leaves the organisation: nothing of it answers them (PLT-04), and a share of a non-member does nothing
    expect((await w.call(P.owner, 'DELETE', `${org()}/members/${P.tess.userId}`)).status).toBe(204)
    expect(await status(P.tess, 'GET', `${org()}/documents/${doc.id}`)).toBe(404)
    await w.t.db.withOrg(A, async (tx) => expect(await documentAccess(tx, { userId: P.tess.userId }, doc.id, { shares: true })).toBe('none'))
    await addMember(w, A, P.tess, 'editor')
    // the project is archived: everyone gets 404, the share is not listed
    await w.t.db.withOrg(A, (tx) => archiveProject(tx, sctx, actor, p.id), { userId: P.owner.userId })
    expect(await contentStatuses(P.sam, doc.id)).toEqual(ALL(404))
    expect((await mine(P.sam)).items.some((d) => d.projectId === p.id)).toBe(false)
  })
})

describe('live editing', () => {
  test('the shared person opens the document read-only; taking the share back closes their connection within 2 s, and a new ticket is 404', async () => {
    const p = await newProject()
    const doc = p.docs[0]!
    expect((await share(P.admin, doc.id, P.sam.userId, 'commenter')).status).toBe(200)
    const sam = connect(P.sam, doc)
    const editor = connect(P.editor, doc)
    await until(() => sam.status() === 'read-only' && yjsAdapter.toMarkdown(sam.doc(), doc.kind).trim() !== '', 'Sam reads the document')
    await until(() => editor.status() === 'synced', 'the editor is connected')
    // an edit of a member reaches the shared person
    yjsAdapter.edit(editor.doc(), doc.kind, (tr) => tr.insertText('Shared live line. ', 1), 'editor')
    await until(() => yjsAdapter.toMarkdown(sam.doc(), doc.kind).includes('Shared live line.'), 'the edit reached Sam')
    // Viewer now: still open, still read-only
    expect((await share(P.admin, doc.id, P.sam.userId, 'viewer')).status).toBe(200)
    await tick(500)
    expect(sam.status()).toBe('read-only')
    const started = Date.now()
    expect((await unshare(P.admin, doc.id, P.sam.userId)).status).toBe(204)
    await until(() => sam.status() === 'denied', 'Sam is closed', 3000)
    expect(Date.now() - started).toBeLessThan(2000)
    expect(editor.status()).toBe('synced')
    await expect(ticketFor(P.sam, doc.id)).rejects.toMatchObject({ status: 404 })
  })
})
