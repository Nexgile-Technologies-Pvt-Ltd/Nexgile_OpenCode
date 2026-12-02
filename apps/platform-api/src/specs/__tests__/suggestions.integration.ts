/**
 * SPC-04 M1 on PostgreSQL through a real Bun server and SPC-02's co-editing service: suggestions created over HTTP and
 * by stub program sources (an API token, an MCP client, an agent), their marks seen by a connected reader, the
 * Markdown copy (the text as if every pending suggestion were rejected), accept and reject byte for byte, two deciders
 * at once, outdated suggestions, withdraw, an approved document, a writer's registered suggestion, the refusals and
 * limits of the routes, and a decision whose persistence step loses its database connection. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 *
 * The co-editing service runs on its own pool behind a TCP proxy (`@nexgile/db`'s `startTcpProxy`), so a test can
 * drop its connections exactly when a server change is stored.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createDb, type Db } from '@nexgile/db'
import { startTcpProxy, type TcpProxy } from '@nexgile/db/src/testing.ts'
import { Suggestion, SuggestionList, SUGGESTION_LIMITS } from '@nexgile/platform-client'
import { createCollabProvider, proposeSuggestion, suggestionsIn, yjsAdapter, type CollabProvider, type CollabSocket, type CollabTicket, type SpecDocumentKind } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import type { SpecsCollabConfig } from '../../config.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../server.ts'
import { applyServerChange, ServerChangeStoredError, startCollab, type CollabService } from '../collab/index.ts'
import { createProject, createSpec, deleteSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { createSuggestion, decideSuggestion, registerLockedDecisionCheck, startSuggestions, suggestionsEnv, type SuggestionActor, type SuggestionsEnv } from '../suggestions.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let servers: RunningServers
let service: CollabService
let stopSuggestions: () => void
let proxy: TcpProxy
let collabDb: Db
let env: SuggestionsEnv
let A = ''
let wsBase = ''
let projectId = ''
let sctx: SpecsContext
const ORIGIN = new URL(BASE).origin
const P = {} as Record<'owner' | 'editor' | 'editor2' | 'commenter' | 'viewer' | 'outsider', Person>
/** When set, the next storage of a server change finds its database connections dropped. */
const fault = { persist: false }

const config = (): SpecsCollabConfig => ({
  ...app.config.specsCollab,
  allowedOrigins: [ORIGIN],
  groupCommitMs: 20,
  roomUnloadMs: 200,
  materializeDebounceMs: 50,
  materializeMaxMs: 300,
  versionsAutoIdleSeconds: 3600,
  versionsAutoMaxSeconds: 3600,
  // one stored update per change stays countable
  compactAfterUpdates: 100_000,
  compactAfterBytes: 64 * 1024 * 1024,
})

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'sug')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.commenter = await w.signIn(`sug-commenter-${Date.now().toString(36)}@a.test`)
  P.editor2 = await w.signIn(`sug-editor2-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.commenter, 'editor')
  await addMember(w, A, P.editor2, 'editor')
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const actor = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: 'Suggestions', key: 'SUG', description: 'SPC-04', visibility: 'private' })
      projectId = project.id
      await putMember(tx, sctx, actor, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.editor2.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.viewer.userId, 'viewer')
      await putMember(tx, sctx, actor, project.id, P.commenter.userId, 'commenter')
    },
    { userId: P.owner.userId },
  )
  // the co-editing service on its own pool behind a proxy; the routes' own transactions use the world's pool
  const target = new URL(w.t.url)
  proxy = startTcpProxy({ host: target.hostname, port: Number(target.port) })
  const url = new URL(w.t.url)
  url.port = String(proxy.port)
  const pooled = await createDb({ url: url.toString(), env: 'test', poolMax: 8, acquireTimeoutMs: 3000, statementTimeoutMs: 5000 })
  collabDb = pooled
  const faulty = new Proxy(pooled, {
    get(t, k, r) {
      if (k === 'withOrg') {
        return (orgId: string, fn: never, options?: { name?: string }) => {
          if (fault.persist && options?.name === 'specs.collab.persist') {
            fault.persist = false
            proxy.down()
          }
          return t.withOrg(orgId, fn, options as never)
        }
      }
      const v = Reflect.get(t, k, r)
      return typeof v === 'function' ? v.bind(t) : v
    },
  }) as Db
  app = w.app({ config: { port: 0, internalPort: 0 } })
  const webSockets = new WebSocketRouteRegistry()
  service = await startCollab({ db: faulty, config: config(), logger: app.deps.logger, authenticator: app.deps.authenticator, audit: app.deps.auditSink, now: () => w.clock.now, webSockets, flags: w.deps.flags })
  servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
  wsBase = `ws://127.0.0.1:${servers.public.port}`
  env = suggestionsEnv(w.deps)
  // main.ts: the outdated check after every new revision
  stopSuggestions = startSuggestions(env)
}, 120_000)

afterAll(async () => {
  for (const p of providers) p.destroy()
  stopSuggestions?.()
  proxy?.up()
  await service?.close()
  servers?.forceClose()
  await collabDb?.close()
  proxy?.stop()
  // no suggestion text is ever written to a log line
  const logs = [...(app?.lines ?? []), ...(w?.lines ?? [])].join('\n')
  for (const t of secretTexts) expect(logs.includes(t)).toBe(false)
  await w?.close()
}, 60_000)

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
async function until(check: () => boolean | Promise<boolean>, what: string, ms = 8000): Promise<void> {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await tick(10)
  }
}

/** Texts of suggestions (afterAll: none is in a log line). */
const secretTexts: string[] = []
const kept = (text: string) => (secretTexts.push(text), text)

interface Doc {
  id: string
  kind: SpecDocumentKind
  specId: string
}

let specs = 0
/** A new feature spec whose design document is `# Design` and `body`. */
async function newDoc(body: string): Promise<Doc> {
  const actor = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const made = await createSpec(tx, sctx, actor, projectId, { name: `Spec ${++specs}`, type: 'feature', description: 'SPC-04', markdown: { design: `# Design\n\n${body}\n` } })
      const d = made.documents.find((x) => x.kind === 'design') ?? made.documents[0]!
      return { id: d.id, kind: d.kind as SpecDocumentKind, specId: made.spec.id }
    },
    { userId: P.owner.userId },
  )
}

const listPath = (documentId: string, orgId = A) => `/api/v1/orgs/${orgId}/documents/${documentId}/suggestions`
const onePath = (id: string, orgId = A) => `/api/v1/orgs/${orgId}/suggestions/${id}`
const markdownOf = async (documentId: string) => {
  const res = await w.call(P.owner, 'GET', `/api/v1/orgs/${A}/documents/${documentId}/markdown`)
  expect(res.status).toBe(200)
  return res.text
}
const scalar = async (q: Promise<unknown>) => ((await q) as Array<{ n: number }>)[0]?.n ?? 0
const storedUpdates = (documentId: string) => scalar(w.t.admin`select count(*)::int as n from spec_document_updates where document_id = ${documentId}`)
const activityOf = async (id: string) =>
  (await w.t.admin`select verb, source, actor_user_id::text as actor, data from spec_activity where object_type = 'spec_suggestion' and object_id = ${id} order by id`) as Array<{
    verb: string
    source: string
    actor: string | null
    data: Record<string, unknown>
  }>
const auditOf = async (id: string) => (await w.t.admin`select action, details from audit_events where target_id = ${id} and action like 'specs.suggestion.%' order by id`) as Array<{ action: string; details: Record<string, unknown> }>
const statusOf = async (id: string) => ((await w.t.admin`select status from spec_suggestions where id = ${id}`) as Array<{ status: string }>)[0]?.status

async function ticketFor(who: Person, documentId: string): Promise<CollabTicket> {
  const res = await w.call(who, 'POST', `/api/v1/orgs/${A}/documents/${documentId}/collab-ticket`)
  if (res.status !== 201) throw Object.assign(new Error(`ticket ${res.status}`), { status: res.status })
  return res.body
}

const providers: CollabProvider[] = []
async function connect(who: Person, doc: Doc): Promise<CollabProvider> {
  const p = createCollabProvider({
    documentId: doc.id,
    doc: new Y.Doc(),
    kind: doc.kind,
    getTicket: () => ticketFor(who, doc.id),
    createSocket: (url) => new WebSocket(url.replace('ws://localhost:8080', wsBase), { headers: { origin: ORIGIN, cookie: who.cookie } } as unknown as string[]) as unknown as CollabSocket,
    backoff: { minMs: 50, maxMs: 200 },
  })
  providers.push(p)
  // a reader's provider is `read-only` once synced
  await until(() => p.status() === 'synced' || p.status() === 'read-only', 'synced')
  return p
}
const marksIn = (p: CollabProvider, kind: SpecDocumentKind) => suggestionsIn(yjsAdapter.read(p.doc(), kind))

const create = (who: Person | null, doc: Doc, body: unknown, headers?: Record<string, string>) => w.call(who, 'POST', listPath(doc.id), body, headers)
const decide = (who: Person | null, id: string, decision: 'accept' | 'reject' | 'withdraw', body?: unknown) => w.call(who, 'POST', `${onePath(id)}/${decision}`, body)

describe('creating a suggestion', () => {
  test('a commenter’s replacement over HTTP: the server writes the marks, a connected reader sees them, the Markdown keeps the before-text (AC2, AC7)', async () => {
    const doc = await newDoc('The session expires after 15 minutes of inactivity.')
    const reader = await connect(P.viewer, doc)
    const before = await markdownOf(doc.id)
    const updates = await storedUpdates(doc.id)
    const res = await create(P.commenter, doc, { kind: 'replace', anchor: { quote: { exact: '15 minutes', prefix: 'expires after ', suffix: ' of inactivity' } }, text: kept('30 minutes'), note: 'Longer sessions' })
    expect(res.status).toBe(201)
    const s = Suggestion.parse(res.body)
    expect(s).toMatchObject({
      documentId: doc.id,
      projectId,
      authorUserId: P.commenter.userId,
      source: 'person',
      sourceRef: {},
      kind: 'replace',
      beforeText: '15 minutes',
      afterText: '30 minutes',
      truncated: false,
      note: 'Longer sessions',
      status: 'pending',
      decidedBy: null,
      decidedAt: null,
    })
    // the quote is the anchored text with the text around it in the document then
    expect(s.quote.exact).toBe('15 minutes')
    expect(s.quote.prefix.endsWith('The session expires after ')).toBe(true)
    expect(s.quote.suffix.startsWith(' of inactivity.')).toBe(true)
    // the reader sees the deletion and the insertion as marks of this suggestion
    await until(() => marksIn(reader, doc.kind).has(s.id), 'the reader sees the marks', 2000)
    expect(marksIn(reader, doc.kind).get(s.id)).toMatchObject({ kind: 'replace', deleted: '15 minutes', inserted: '30 minutes' })
    // one stored update, of the server, for the commenter (their own connection writes nothing)
    expect(await storedUpdates(doc.id)).toBe(updates + 1)
    const [last] = (await w.t.admin`select source, source_ref, actor_user_id::text as actor from spec_document_updates where document_id = ${doc.id} order by id desc limit 1`) as Array<{ source: string; source_ref: unknown; actor: string }>
    expect(last).toEqual({ source: 'server', source_ref: { kind: 'suggestions', ref: s.id }, actor: P.commenter.userId })
    // the Markdown copy and the route hold the text as if the suggestion were rejected
    expect(await markdownOf(doc.id)).toBe(before)
    expect(before).toContain('15 minutes of inactivity')
    expect(before).not.toContain('30 minutes')
    // one activity row and one audit row, with ids, source, kind and sizes, never the text
    const rows = await activityOf(s.id)
    expect(rows).toEqual([
      { verb: 'specs.suggestion.created', source: 'person', actor: P.commenter.userId, data: { project_id: projectId, document_id: doc.id, source: 'person', kind: 'replace', before_bytes: 10, after_bytes: 10 } },
    ])
    const audit = await auditOf(s.id)
    expect(audit.map((a) => a.action)).toEqual(['specs.suggestion.created'])
    expect(JSON.stringify([rows, audit])).not.toContain('30 minutes')
    // GET and the list answer the same record
    expect((await w.call(P.viewer, 'GET', onePath(s.id))).body).toEqual(res.body)
    const list = await w.call(P.viewer, 'GET', listPath(doc.id))
    expect(SuggestionList.parse(list.body).items.map((i) => i.id)).toEqual([s.id])
  })

  test('stub API and MCP sources carry their badge details; an anchor found twice is 409 anchor_ambiguous with its count (AC3)', async () => {
    const doc = await newDoc('Tokens rotate monthly. Retry the request. Then retry the request again: Retry the request.')
    const api: SuggestionActor = { userId: P.owner.userId, source: 'api', sourceRef: 'tok_ci', sourceDetails: { tokenId: 'tok_ci', tokenName: 'CI token' } }
    const fromApi = await createSuggestion(env, api, A, doc.id, { kind: 'replace', anchor: { quote: { exact: 'monthly' } }, text: kept('fortnightly') })
    const shown = await w.call(P.viewer, 'GET', onePath(fromApi.id))
    expect(shown.status).toBe(200)
    expect(shown.body).toMatchObject({ source: 'api', sourceRef: { tokenId: 'tok_ci', tokenName: 'CI token' }, authorUserId: P.owner.userId, beforeText: 'monthly', afterText: 'fortnightly' })
    expect(fromApi.sourceKey).toBe('api:tok_ci')
    const mcp: SuggestionActor = { userId: P.editor.userId, source: 'mcp', sourceRef: 'Test client', sourceDetails: { clientName: 'Test client', clientVersion: '1.0' } }
    const fromMcp = await createSuggestion(env, mcp, A, doc.id, { kind: 'insert', anchor: { quote: { exact: 'Tokens rotate' } }, text: kept(' via the vault rotator') })
    expect((await w.call(P.viewer, 'GET', onePath(fromMcp.id))).body).toMatchObject({ source: 'mcp', sourceRef: { clientName: 'Test client', clientVersion: '1.0' }, kind: 'insert', beforeText: '', afterText: ' via the vault rotator' })
    expect(fromMcp.sourceKey).toBe(`mcp:${P.editor.userId}:Test client`)
    // activity carries the source; the stored update its kind
    expect((await activityOf(fromMcp.id))[0]).toMatchObject({ verb: 'specs.suggestion.created', source: 'mcp' })
    const refs = (await w.t.admin`select source_ref from spec_document_updates where document_id = ${doc.id} and source = 'server' and source_ref ? 'ref' order by id`) as Array<{ source_ref: { kind: string; ref: string } }>
    expect(refs.map((r) => r.source_ref)).toEqual([
      { kind: 'api', ref: fromApi.id },
      { kind: 'mcp', ref: fromMcp.id },
    ])
    // the quote occurs twice (case matters): 409 with the count; prefix and suffix that make it unique: created
    const failures = w.deps.metrics.specsSuggestionsAnchorFailures
    const counted = { ambiguous: failures.get({ reason: 'ambiguous' }), notFound: failures.get({ reason: 'not_found' }), api: w.deps.metrics.specsSuggestionsCreated.get({ source: 'api' }) }
    expect(counted.api).toBeGreaterThanOrEqual(1)
    const twice = await create(P.commenter, doc, { kind: 'delete', anchor: { quote: { exact: 'Retry the request.' } } })
    expect(twice.status).toBe(409)
    expect(twice.body.error).toMatchObject({ code: 'anchor_ambiguous', details: { count: 2 } })
    const unique = await create(P.commenter, doc, { kind: 'delete', anchor: { quote: { exact: 'Retry the request.', suffix: ' Then' } } })
    expect(unique.status).toBe(201)
    expect(unique.body.beforeText).toBe('Retry the request.')
    // not in the document
    const missing = await create(P.commenter, doc, { kind: 'delete', anchor: { quote: { exact: 'Not in this document' } } })
    expect(missing.status).toBe(409)
    expect(missing.body.error.code).toBe('anchor_not_found')
    expect(failures.get({ reason: 'ambiguous' })).toBe(counted.ambiguous + 1)
    expect(failures.get({ reason: 'not_found' })).toBe(counted.notFound + 1)
    // the Markdown holds none of the pending insertions
    const markdown = await markdownOf(doc.id)
    expect(markdown).toContain('Tokens rotate monthly.')
    expect(markdown).not.toContain('fortnightly')
    expect(markdown).not.toContain('vault rotator')
  })

  test('a relative anchor from a connected editor is used before the quote; one of another document falls back to the quote (C15)', async () => {
    const doc = await newDoc('Alpha beta gamma. Alpha beta gamma.')
    const other = await newDoc('Something else entirely.')
    const editor = await connect(P.editor, doc)
    const otherEditor = await connect(P.editor, other)
    // the second "beta", as the editor's selection
    const second = yjsAdapter.findQuote(editor.doc(), doc.kind, { exact: 'beta', prefix: 'gamma. Alpha ', suffix: '' })
    expect(second.count).toBe(1)
    const anchor = yjsAdapter.anchorAt(editor.doc(), doc.kind, second.from!, second.to!)
    const res = await create(P.commenter, doc, { kind: 'replace', anchor: { relative: { start: anchor.start, end: anchor.end }, quote: { exact: 'beta' } }, text: 'BETA' })
    expect(res.status).toBe(201)
    await until(() => marksIn(editor, doc.kind).has(res.body.id), 'marks seen')
    const s = marksIn(editor, doc.kind).get(res.body.id)!
    expect(s).toMatchObject({ deleted: 'beta', inserted: 'BETA' })
    expect(s.from).toBeGreaterThanOrEqual(second.from!)
    // positions of another document resolve nowhere here: the quote decides (and "beta" alone is ambiguous now)
    const elsewhere = yjsAdapter.anchorAt(otherEditor.doc(), other.kind, 1, 5)
    const fallback = await create(P.commenter, doc, { kind: 'delete', anchor: { relative: { start: elsewhere.start, end: elsewhere.end }, quote: { exact: 'gamma', prefix: 'beta ', suffix: '. Alpha' } } })
    expect(fallback.status).toBe(201)
    expect(fallback.body.beforeText).toBe('gamma')
  })

  test('an agent’s suggestion while specs.agent_drafting is off is refused and writes nothing (C27)', async () => {
    const doc = await newDoc('Agents may draft this.')
    const updates = await storedUpdates(doc.id)
    const off: SuggestionsEnv = { ...env, flagEnabled: () => false }
    const agent: SuggestionActor = { userId: P.owner.userId, source: 'agent', sourceRef: 'run_1', sourceDetails: { agentRunId: 'run_1', model: 'test-model' } }
    await expect(createSuggestion(off, agent, A, doc.id, { kind: 'insert', anchor: { quote: { exact: 'draft' } }, text: ' freely' })).rejects.toMatchObject({ code: 'feature_disabled' })
    expect(await scalar(w.t.admin`select count(*)::int as n from spec_suggestions where document_id = ${doc.id}`)).toBe(0)
    expect(await storedUpdates(doc.id)).toBe(updates)
    // with the flag on, the agent's suggestion carries its run and model
    const on = await createSuggestion({ ...env, flagEnabled: () => true }, agent, A, doc.id, { kind: 'insert', anchor: { quote: { exact: 'draft' } }, text: ' freely' })
    expect(on).toMatchObject({ source: 'agent', sourceRef: { agentRunId: 'run_1', model: 'test-model' }, sourceKey: 'agent:run_1' })
  })

  test('the same Idempotency-Key and body give one record; the second answer is replayed (AC12, C7)', async () => {
    const doc = await newDoc('Idempotent creation.')
    const key = `sug-${Bun.randomUUIDv7()}`
    const body = { kind: 'insert', anchor: { quote: { exact: 'Idempotent' } }, text: kept(' once only, twice sent') }
    const first = await create(P.commenter, doc, body, { 'idempotency-key': key })
    expect(first.status).toBe(201)
    expect(first.headers.get('idempotent-replayed')).toBeNull()
    const again = await create(P.commenter, doc, body, { 'idempotency-key': key })
    expect(again.status).toBe(201)
    expect(again.headers.get('idempotent-replayed')).toBe('true')
    expect(again.body.id).toBe(first.body.id)
    expect(await scalar(w.t.admin`select count(*)::int as n from spec_suggestions where document_id = ${doc.id}`)).toBe(1)
  })

  test('texts over 16 KB are kept cut on the record (truncated) and whole in the document (C28)', async () => {
    const doc = await newDoc('Long text goes here.')
    const long = `${'é'.repeat(9000)}${'x'.repeat(100)}`
    expect(Buffer.byteLength(long)).toBeGreaterThan(SUGGESTION_LIMITS.displayBytes)
    const res = await create(P.commenter, doc, { kind: 'replace', anchor: { quote: { exact: 'here' } }, text: long })
    expect(res.status).toBe(201)
    expect(res.body.truncated).toBe(true)
    expect(Buffer.byteLength(res.body.afterText)).toBeLessThanOrEqual(SUGGESTION_LIMITS.displayBytes)
    expect(long.startsWith(res.body.afterText)).toBe(true)
    const [row] = (await w.t.admin`select after_sha256 from spec_suggestions where id = ${res.body.id}`) as Array<{ after_sha256: string }>
    expect(row!.after_sha256).toBe(new Bun.CryptoHasher('sha256').update(long).digest('hex'))
    // accepted, the document has all of it
    expect((await decide(P.owner, res.body.id, 'accept')).status).toBe(200)
    expect(await markdownOf(doc.id)).toContain(`Long text goes ${long}.`)
  })
})

describe('refusals and limits', () => {
  test('viewer 403, another organisation 404, signed out 401, unknown document 404 (AC10, AC16)', async () => {
    const doc = await newDoc('Who may suggest.')
    const body = { kind: 'delete', anchor: { quote: { exact: 'may' } } }
    expect((await create(P.viewer, doc, body)).status).toBe(403)
    expect((await create(P.outsider, doc, body)).status).toBe(404)
    expect((await w.call(P.outsider, 'POST', listPath(doc.id, c.orgB.id), body)).status).toBe(404)
    expect((await create(null, doc, body)).status).toBe(401)
    expect((await create(P.commenter, { ...doc, id: Bun.randomUUIDv7() }, body)).status).toBe(404)
    const made = await create(P.editor, doc, body)
    expect(made.status).toBe(201)
    const id = made.body.id as string
    // reading: a viewer may, another organisation may not
    expect((await w.call(P.viewer, 'GET', onePath(id))).status).toBe(200)
    expect((await w.call(P.outsider, 'GET', onePath(id))).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', onePath(id, c.orgB.id))).status).toBe(404)
    expect((await w.call(null, 'GET', onePath(id))).status).toBe(401)
    // deciding: a commenter and a viewer may not; another organisation's owner finds nothing
    expect((await decide(P.commenter, id, 'accept')).status).toBe(403)
    expect((await decide(P.viewer, id, 'reject')).status).toBe(403)
    expect((await decide(P.outsider, id, 'accept')).status).toBe(404)
    expect((await decide(null, id, 'accept')).status).toBe(401)
    expect(await statusOf(id)).toBe('pending')
  })

  test('a text over 64 KB, source in the body, a note over 2,000 characters, text on a deletion: 400 (AC16, C18, C28)', async () => {
    const doc = await newDoc('Bodies are checked.')
    const anchor = { quote: { exact: 'checked' } }
    const tooLong = await create(P.commenter, doc, { kind: 'insert', anchor, text: 'é'.repeat(33_000) })
    expect(tooLong.status).toBe(400)
    expect(tooLong.body.error.code).toBe('validation_failed')
    expect((await create(P.commenter, doc, { kind: 'insert', anchor, text: 'x'.repeat(SUGGESTION_LIMITS.textBytes + 1) })).status).toBe(400)
    expect((await create(P.commenter, doc, { kind: 'insert', anchor, text: 'x', source: 'agent' })).status).toBe(400)
    expect((await create(P.commenter, doc, { kind: 'insert', anchor, text: 'x', sourceRef: { tokenName: 'forged' } })).status).toBe(400)
    expect((await create(P.commenter, doc, { kind: 'insert', anchor, text: 'x', note: 'n'.repeat(2001) })).status).toBe(400)
    expect((await create(P.commenter, doc, { kind: 'delete', anchor, text: 'x' })).status).toBe(400)
    expect((await create(P.commenter, doc, { kind: 'replace', anchor })).status).toBe(400)
    expect((await create(P.commenter, doc, { kind: 'insert', anchor: { quote: { exact: '' } }, text: 'x' })).status).toBe(400)
    expect(await scalar(w.t.admin`select count(*)::int as n from spec_suggestions where document_id = ${doc.id}`)).toBe(0)
    // a text of exactly 64 KB is accepted
    expect((await create(P.commenter, doc, { kind: 'insert', anchor, text: 'y'.repeat(SUGGESTION_LIMITS.textBytes) })).status).toBe(201)
  })

  test('a deleted document: creating, reading and deciding its suggestions answer 404 (AC16)', async () => {
    const doc = await newDoc('This spec will be deleted.')
    const made = await create(P.commenter, doc, { kind: 'delete', anchor: { quote: { exact: 'will be' } } })
    expect(made.status).toBe(201)
    await w.t.db.withOrg(A, (tx) => deleteSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, doc.specId), { userId: P.owner.userId })
    expect((await create(P.commenter, doc, { kind: 'delete', anchor: { quote: { exact: 'This' } } })).status).toBe(404)
    expect((await w.call(P.owner, 'GET', listPath(doc.id))).status).toBe(404)
    expect((await w.call(P.owner, 'GET', onePath(made.body.id))).status).toBe(404)
    expect((await decide(P.owner, made.body.id, 'accept')).status).toBe(404)
    expect((await decide(P.commenter, made.body.id, 'withdraw')).status).toBe(404)
    expect(await statusOf(made.body.id)).toBe('pending')
  })
})

describe('deciding', () => {
  test('accept gives exactly the after-text, reject exactly the before-text; each is one stored update and one activity row (AC6, C19)', async () => {
    const doc = await newDoc('Family 👩‍👩‍👧 says שלום and 日本語 here.')
    const reader = await connect(P.viewer, doc)
    const original = await markdownOf(doc.id)
    const hello = await create(P.commenter, doc, { kind: 'replace', anchor: { quote: { exact: 'שלום' } }, text: kept('👨‍👩‍👦 こんにちは') })
    const lang = await create(P.commenter, doc, { kind: 'replace', anchor: { quote: { exact: '日本語' } }, text: 'English' })
    expect([hello.status, lang.status]).toEqual([201, 201])
    expect(await markdownOf(doc.id)).toBe(original)

    let updates = await storedUpdates(doc.id)
    const accepted = await decide(P.editor, hello.body.id, 'accept', { note: 'Agreed' })
    expect(accepted.status).toBe(200)
    expect(Suggestion.parse(accepted.body)).toMatchObject({ status: 'accepted', decidedBy: P.editor.userId, decisionNote: 'Agreed' })
    expect(accepted.body.decidedAt).toBe(new Date(w.clock.now).toISOString())
    const afterAccept = original.replace('שלום', '👨‍👩‍👦 こんにちは')
    expect(Buffer.from(await markdownOf(doc.id)).equals(Buffer.from(afterAccept))).toBe(true)
    expect(await storedUpdates(doc.id)).toBe(updates + 1)
    expect((await activityOf(hello.body.id)).map((r) => r.verb)).toEqual(['specs.suggestion.created', 'specs.suggestion.accepted'])
    expect((await activityOf(hello.body.id))[1]).toMatchObject({ source: 'person', actor: P.editor.userId })

    updates = await storedUpdates(doc.id)
    const rejected = await decide(P.owner, lang.body.id, 'reject')
    expect(rejected.status).toBe(200)
    expect(rejected.body).toMatchObject({ status: 'rejected', decidedBy: P.owner.userId, decisionNote: null })
    expect(Buffer.from(await markdownOf(doc.id)).equals(Buffer.from(afterAccept))).toBe(true)
    expect(await storedUpdates(doc.id)).toBe(updates + 1)
    expect((await activityOf(lang.body.id)).map((r) => r.verb)).toEqual(['specs.suggestion.created', 'specs.suggestion.rejected'])
    expect((await auditOf(lang.body.id)).map((r) => r.action)).toEqual(['specs.suggestion.created', 'specs.suggestion.rejected'])

    // the reader has the plain text, with no mark left
    await until(() => marksIn(reader, doc.kind).size === 0 && yjsAdapter.toMarkdown(reader.doc(), doc.kind) === afterAccept, 'the reader has the decided text', 2000)
    // deciding again: 409 with who and when
    const again = await decide(P.editor2, hello.body.id, 'reject')
    expect(again.status).toBe(409)
    expect(again.body.error).toMatchObject({ code: 'already_decided', details: { status: 'accepted', decidedBy: P.editor.userId, decidedAt: accepted.body.decidedAt } })
    // lists by status
    const pending = await w.call(P.viewer, 'GET', listPath(doc.id))
    expect(pending.body.items).toEqual([])
    const decided = await w.call(P.viewer, 'GET', `${listPath(doc.id)}?status=decided`)
    expect(decided.body.items.map((i: { id: string }) => i.id)).toEqual([hello.body.id, lang.body.id])
  })

  test('two people deciding the same suggestion at once: one 200, the other 409 already_decided, and the document changes once (AC4, C3; 100 times)', async () => {
    const doc = await newDoc('Anchor sentence.')
    const owner: SuggestionActor = { userId: P.owner.userId, source: 'person' }
    let expected = await markdownOf(doc.id)
    for (let i = 0; i < 100; i++) {
      const s = await createSuggestion(env, owner, A, doc.id, { kind: 'insert', anchor: { quote: { exact: 'Anchor sentence.' } }, text: ` r${i}.` })
      const updates = await storedUpdates(doc.id)
      const choices = [i & 1 ? 'accept' : 'reject', i & 2 ? 'accept' : 'reject'] as const
      const [a, b] = await Promise.all([decide(P.editor, s.id, choices[0]), decide(P.editor2, s.id, choices[1])])
      const statuses = [a.status, b.status].sort()
      expect({ i, statuses }).toEqual({ i, statuses: [200, 409] })
      const loser = a.status === 409 ? a : b
      const winner = a.status === 200 ? a : b
      const winning = a.status === 200 ? choices[0] : choices[1]
      expect(loser.body.error.code).toBe('already_decided')
      expect(winner.body.status).toBe(winning === 'accept' ? 'accepted' : 'rejected')
      expect({ i, updates: await storedUpdates(doc.id) }).toEqual({ i, updates: updates + 1 })
      if (winning === 'accept') expected = expected.replace('Anchor sentence.', `Anchor sentence. r${i}.`)
      expect({ i, markdown: await markdownOf(doc.id) }).toEqual({ i, markdown: expected })
    }
    expect(await scalar(w.t.admin`select count(*)::int as n from spec_suggestions where document_id = ${doc.id} and status = 'pending'`)).toBe(0)
  }, 120_000)

  test('a suggestion whose text was deleted is outdated within 5 s and Accept answers 409 suggestion_outdated (AC9, C4)', async () => {
    const doc = await newDoc('Keep this line.\n\nRemove this sentence entirely.')
    const editor = await connect(P.editor, doc)
    const made = await create(P.commenter, doc, { kind: 'replace', anchor: { quote: { exact: 'sentence' } }, text: 'line' })
    expect(made.status).toBe(201)
    await until(() => marksIn(editor, doc.kind).has(made.body.id), 'the editor sees the marks')
    // the editor deletes the paragraph
    const started = Date.now()
    yjsAdapter.edit(
      editor.doc(),
      doc.kind,
      (tr) => {
        tr.doc.descendants((node, pos) => {
          if (node.type.name === 'paragraph' && node.textContent.startsWith('Remove this')) {
            tr.delete(pos, pos + node.nodeSize)
            return false
          }
          return true
        })
      },
      'editor',
    )
    await until(async () => (await w.call(P.viewer, 'GET', onePath(made.body.id))).body.status === 'outdated', 'outdated', 5000)
    expect(Date.now() - started).toBeLessThan(5000)
    const accept = await decide(P.owner, made.body.id, 'accept')
    expect(accept.status).toBe(409)
    expect(accept.body.error.code).toBe('suggestion_outdated')
    expect((await w.call(P.viewer, 'GET', `${listPath(doc.id)}?status=outdated`)).body.items.map((i: { id: string }) => i.id)).toEqual([made.body.id])
    expect(await activityOf(made.body.id)).toEqual([
      expect.objectContaining({ verb: 'specs.suggestion.created' }),
      { verb: 'specs.suggestion.outdated', source: 'system', actor: null, data: expect.objectContaining({ document_id: doc.id, kind: 'replace' }) },
    ])
    expect(await markdownOf(doc.id)).not.toContain('Remove this')
  })

  test('withdraw: the author takes it back and the marks go; anyone else 403; then Accept is 409 already_decided (C21)', async () => {
    const doc = await newDoc('Withdraw me later.')
    const reader = await connect(P.viewer, doc)
    const before = await markdownOf(doc.id)
    const made = await create(P.commenter, doc, { kind: 'replace', anchor: { quote: { exact: 'later' } }, text: 'now' })
    await until(() => marksIn(reader, doc.kind).has(made.body.id), 'marks seen')
    expect((await decide(P.editor, made.body.id, 'withdraw')).status).toBe(403)
    expect((await decide(P.viewer, made.body.id, 'withdraw')).status).toBe(403)
    const withdrawn = await decide(P.commenter, made.body.id, 'withdraw')
    expect(withdrawn.status).toBe(200)
    expect(withdrawn.body).toMatchObject({ status: 'withdrawn', decidedBy: P.commenter.userId })
    await until(() => !marksIn(reader, doc.kind).has(made.body.id), 'marks gone')
    expect(await markdownOf(doc.id)).toBe(before)
    expect(yjsAdapter.toMarkdown(reader.doc(), doc.kind)).toBe(before)
    const accept = await decide(P.owner, made.body.id, 'accept')
    expect(accept.status).toBe(409)
    expect(accept.body.error).toMatchObject({ code: 'already_decided', details: { status: 'withdrawn' } })
    expect((await decide(P.commenter, made.body.id, 'withdraw')).body.error.code).toBe('already_decided')
    expect((await activityOf(made.body.id)).map((r) => r.verb)).toEqual(['specs.suggestion.created', 'specs.suggestion.withdrawn'])
  })

  test('an approved document: without a check 409 document_locked; a check that refuses 409; reopen_then_decide decides (C20)', async () => {
    const doc = await newDoc('Approved text stays.')
    const made = await create(P.commenter, doc, { kind: 'delete', anchor: { quote: { exact: 'stays' } } })
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${doc.id}`
    const locked = await decide(P.owner, made.body.id, 'accept')
    expect(locked.status).toBe(409)
    expect(locked.body.error.code).toBe('document_locked')
    expect(await statusOf(made.body.id)).toBe('pending')
    const seen: string[] = []
    let remove = registerLockedDecisionCheck(async (_tx, actor, s) => (seen.push(`${actor.userId}:${s.id}`), 'refuse'))
    try {
      expect((await decide(P.owner, made.body.id, 'reject')).body.error.code).toBe('document_locked')
    } finally {
      remove()
    }
    expect(seen).toEqual([`${P.owner.userId}:${made.body.id}`])
    remove = registerLockedDecisionCheck(async (tx, _actor, s) => {
      await tx.sql`update spec_documents set lock = 'none' where id = ${s.documentId}`
      return 'reopen_then_decide'
    })
    try {
      const res = await decide(P.owner, made.body.id, 'accept')
      expect(res.status).toBe(200)
      expect(res.body.status).toBe('accepted')
    } finally {
      remove()
    }
    expect(await markdownOf(doc.id)).toContain('Approved text .')
  })

  test('a decision whose persistence step loses its database connection leaves the suggestion pending and the document unchanged; the retry decides once (AC15, one suggestion)', async () => {
    const doc = await newDoc('Fault tolerant decision.')
    const reader = await connect(P.viewer, doc)
    const made = await create(P.commenter, doc, { kind: 'replace', anchor: { quote: { exact: 'tolerant' } }, text: 'proof' })
    await until(() => marksIn(reader, doc.kind).has(made.body.id), 'marks seen')
    const before = await markdownOf(doc.id)
    const updates = await storedUpdates(doc.id)
    const applyFailures = w.deps.metrics.specsSuggestionsApplyFailures.get()
    fault.persist = true
    const res = await decide(P.owner, made.body.id, 'accept').finally(() => proxy.up())
    expect(res.status).toBe(503)
    expect(res.body.error.code).toBe('unavailable')
    expect(fault.persist).toBe(false)
    expect(w.deps.metrics.specsSuggestionsApplyFailures.get()).toBe(applyFailures + 1)
    expect(await statusOf(made.body.id)).toBe('pending')
    expect(await storedUpdates(doc.id)).toBe(updates)
    expect(await markdownOf(doc.id)).toBe(before)
    await tick(200)
    expect(marksIn(reader, doc.kind).get(made.body.id)).toMatchObject({ deleted: 'tolerant', inserted: 'proof' })
    // after the fault, the retry accepts once
    await until(async () => {
      const again = await decide(P.owner, made.body.id, 'accept')
      if (again.status === 503) return false
      expect(again.status).toBe(200)
      return true
    }, 'the retry accepted', 15_000)
    expect(await storedUpdates(doc.id)).toBe(updates + 1)
    expect(await markdownOf(doc.id)).toBe(before.replace('tolerant', 'proof'))
    await until(() => !marksIn(reader, doc.kind).has(made.body.id) && yjsAdapter.toMarkdown(reader.doc(), doc.kind).includes('Fault proof decision.'), 'the reader has the accepted text')
  }, 60_000)
})

describe('a writer’s suggestion (register)', () => {
  test('register answers the record for its author (also when retried), 409 suggestion_id_taken for another writer, 403 without document.edit (AC12, C24)', async () => {
    const doc = await newDoc('Writer anchor text.')
    const id = Bun.randomUUIDv7()
    const body = { id, kind: 'insert', anchor: { quote: { exact: 'Writer anchor' } } }
    const path = `${listPath(doc.id)}/register`
    const first = await w.call(P.editor, 'POST', path, body)
    expect(first.status).toBe(200)
    expect(Suggestion.parse(first.body)).toMatchObject({ id, source: 'person', authorUserId: P.editor.userId, status: 'pending', beforeText: '', afterText: '' })
    const retried = await w.call(P.editor, 'POST', path, body)
    expect(retried.status).toBe(200)
    expect(retried.body).toEqual(first.body)
    const taken = await w.call(P.editor2, 'POST', path, body)
    expect(taken.status).toBe(409)
    expect(taken.body.error.code).toBe('suggestion_id_taken')
    expect((await w.call(P.commenter, 'POST', path, { ...body, id: Bun.randomUUIDv7() })).status).toBe(403)
    expect((await w.call(P.viewer, 'POST', path, { ...body, id: Bun.randomUUIDv7() })).status).toBe(403)
    expect((await w.call(P.outsider, 'POST', path, { ...body, id: Bun.randomUUIDv7() })).status).toBe(404)
    // the same id registered for another document by its author is taken too
    const other = await newDoc('Another writer document.')
    expect((await w.call(P.editor, 'POST', `${listPath(other.id)}/register`, body)).body.error.code).toBe('suggestion_id_taken')
    expect((await activityOf(id)).map((r) => r.verb)).toEqual(['specs.suggestion.created'])
  })

  test('the writer’s marks fill the record’s kind and texts after the next revision; Accept then applies them', async () => {
    const doc = await newDoc('Use the old words here.')
    const editor = await connect(P.editor, doc)
    const id = Bun.randomUUIDv7()
    const reg = await w.call(P.editor, 'POST', `${listPath(doc.id)}/register`, { id, kind: 'insert', anchor: { quote: { exact: 'old words' } } })
    expect(reg.status).toBe(200)
    // the editor writes the marks, as Suggesting mode does
    const range = yjsAdapter.findQuote(editor.doc(), doc.kind, { exact: 'old words', prefix: '', suffix: '' })
    yjsAdapter.edit(editor.doc(), doc.kind, (tr) => proposeSuggestion(tr, { id, kind: 'replace', from: range.from!, to: range.to!, text: kept('new words') }), 'editor')
    await until(async () => {
      const r = await w.call(P.viewer, 'GET', onePath(id))
      return r.body.kind === 'replace' && r.body.beforeText === 'old words' && r.body.afterText === 'new words'
    }, 'the record filled from the marks')
    const [seen] = (await w.t.admin`select marks_seen_at from spec_suggestions where id = ${id}`) as Array<{ marks_seen_at: Date | null }>
    expect(seen!.marks_seen_at).not.toBeNull()
    // the editor's own update is stored as a person's
    expect(await scalar(w.t.admin`select count(*)::int as n from spec_document_updates where document_id = ${doc.id} and source = 'person' and actor_user_id = ${P.editor.userId}`)).toBeGreaterThan(0)
    expect(await markdownOf(doc.id)).toContain('Use the old words here.')
    const accepted = await decide(P.owner, id, 'accept')
    expect(accepted.status).toBe(200)
    expect(await markdownOf(doc.id)).toContain('Use the new words here.')
    await until(() => yjsAdapter.toMarkdown(editor.doc(), doc.kind).includes('Use the new words here.') && marksIn(editor, doc.kind).size === 0, 'the editor has the accepted text')
  })

  test('a registered suggestion whose marks never arrive is outdated 10 minutes after it was registered', async () => {
    const doc = await newDoc('Marks never come.')
    const editor = await connect(P.editor, doc)
    const id = Bun.randomUUIDv7()
    expect((await w.call(P.editor, 'POST', `${listPath(doc.id)}/register`, { id, kind: 'insert', anchor: { quote: { exact: 'never' } } })).status).toBe(200)
    // a new revision within the grace time: still pending
    yjsAdapter.applyMarkdown(editor.doc(), `${yjsAdapter.toMarkdown(editor.doc(), doc.kind)}\nFirst revision.\n`, doc.kind, 'editor')
    await until(async () => (await markdownOf(doc.id)).includes('First revision.'), 'first revision')
    await tick(300)
    expect(await statusOf(id)).toBe('pending')
    // eleven minutes later, the next revision makes it outdated
    w.clock.now += 11 * 60_000
    yjsAdapter.applyMarkdown(editor.doc(), `${yjsAdapter.toMarkdown(editor.doc(), doc.kind)}\nSecond revision.\n`, doc.kind, 'editor')
    await until(async () => (await statusOf(id)) === 'outdated', 'outdated after the grace time')
  })
})

describe('the decide path on the service', () => {
  test('a change stored before its Markdown copy is written still records the suggestion and the decision', async () => {
    const doc = await newDoc('Copies may lag behind.')
    const reader = await connect(P.viewer, doc)
    // SPC-02's change, then the answer of a room whose copy another instance is ahead of
    const lagging: SuggestionsEnv = {
      ...env,
      applyServerChange: async (...a: Parameters<typeof applyServerChange>) => {
        await applyServerChange(...a)
        throw new ServerChangeStoredError()
      },
    }
    const owner: SuggestionActor = { userId: P.owner.userId, source: 'person' }
    const s = await createSuggestion(lagging, owner, A, doc.id, { kind: 'replace', anchor: { quote: { exact: 'lag behind' } }, text: 'keep up' })
    expect(s.status).toBe('pending')
    await until(() => marksIn(reader, doc.kind).has(s.id), 'marks seen')
    const decided = await decideSuggestion(lagging, owner, A, s.id, 'accept')
    expect(decided.status).toBe('accepted')
    expect(await markdownOf(doc.id)).toContain('Copies may keep up.')
    const pending = [...w.lines, ...app.lines].filter((l) => l.includes('specs.suggestion.copy_pending') && l.includes(s.id))
    expect(pending.length).toBe(2)
  })


  test('a decision on a suggestion whose record is gone is 404; a stub source decides as its person', async () => {
    const ghost: SuggestionActor = { userId: P.owner.userId, source: 'person' }
    await expect(decideSuggestion(env, ghost, A, Bun.randomUUIDv7(), 'accept')).rejects.toMatchObject({ code: 'not_found' })
    const doc = await newDoc('Service level decisions.')
    const s = await createSuggestion(env, ghost, A, doc.id, { kind: 'delete', anchor: { quote: { exact: 'level ' } } })
    const automation: SuggestionActor = { userId: P.editor.userId, source: 'automation', sourceRef: 'auto_1', sourceDetails: { automationId: 'auto_1', automationName: 'Nightly' } }
    const decided = await decideSuggestion(env, automation, A, s.id, 'accept')
    expect(decided).toMatchObject({ status: 'accepted', decidedBy: P.editor.userId })
    expect((await activityOf(s.id))[1]).toMatchObject({ verb: 'specs.suggestion.accepted', source: 'automation', actor: P.editor.userId })
    expect(await markdownOf(doc.id)).toContain('Service decisions.')
    // the stored update names the suggestion
    const [last] = (await w.t.admin`select source_ref from spec_document_updates where document_id = ${doc.id} order by id desc limit 1`) as Array<{ source_ref: unknown }>
    expect(last!.source_ref).toEqual({ kind: 'suggestions', ref: s.id })
  })
})
