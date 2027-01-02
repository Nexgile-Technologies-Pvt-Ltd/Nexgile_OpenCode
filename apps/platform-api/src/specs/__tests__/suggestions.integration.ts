/**
 * SPC-04 M1 on PostgreSQL through a real Bun server and SPC-02's co-editing service: suggestions created over HTTP and
 * by stub program sources (an API token, an MCP client, an agent), their marks seen by a connected reader, the
 * Markdown copy (the text as if every pending suggestion were rejected), accept and reject byte for byte, two deciders
 * at once, outdated suggestions, withdraw, an approved document, a writer's registered suggestion, the refusals and
 * limits of the routes, and a decision whose persistence step loses its database connection (M1); bulk decisions,
 * notifications, the per-program minute, the hourly pause, 500 pending suggestions with the create and bulk-accept times,
 * and two instances (M3). Run by `bun run test:platform` with TEST_DATABASE_URL.
 *
 * The co-editing service runs on its own pool behind a TCP proxy (`@nexgile/db`'s `startTcpProxy`), so a test can
 * drop its connections exactly when a server change is stored.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import { peopleToTell } from '../authz.ts'
import { createDb, type Db } from '@nexgile/db'
import { startTcpProxy, type TcpProxy } from '@nexgile/db/src/testing.ts'
import { Suggestion, SuggestionList, SUGGESTION_LIMITS } from '@nexgile/platform-client'
import { createCollabProvider, proposeBlockSuggestion, proposeSuggestion, SPEC_COLLAB_FIELD, suggestionsIn, yjsAdapter, type CollabProvider, type CollabSocket, type CollabTicket, type SpecDocumentKind } from '@nexgile/spec-editor'
import { suggestionSteps } from '@nexgile/spec-editor/suggestion-steps'
import * as Y from 'yjs'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import type { SpecsCollabConfig } from '../../config.ts'
import { changeFlag } from '../../flags/store.ts'
import { createEmailSender } from '../../notifications/email/sender.ts'
import { MemoryEmailProvider } from '../../notifications/email/providers/memory.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../server.ts'
import { applyServerChange, ServerChangeStoredError, startCollab, type CollabService } from '../collab/index.ts'
import { setActiveCollabService } from '../collab/service.ts'
import { createProject, createSpec, deleteSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { answeredNote, createSuggestion, decideSuggestion, makeSuggestion, PAUSE_WINDOW_MS, registerLockedDecisionCheck, startSuggestions, suggestionsEnv, type SuggestionActor, type SuggestionsEnv } from '../suggestions.ts'
import { commentsEnv, createThread, deleteComment } from '../comments.ts'
import { createProjectDoc } from '../project-docs.ts'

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

describe('what a person types in the text, who may only suggest (typed)', () => {
  /** Where `exact` stands in what a reader has open, with what is suggested in it. */
  const placeIn = (p: CollabProvider, kind: SpecDocumentKind, exact: string) => {
    let found: { from: number; to: number } | null = null
    yjsAdapter.read(p.doc(), kind).descendants((node, pos) => {
      const at = node.isTextblock && !found ? node.textContent.indexOf(exact) : -1
      if (at >= 0) found = { from: pos + 1 + at, to: pos + 1 + at + exact.length }
      return !node.isTextblock
    })
    if (!found) throw new Error(`no "${exact}"`)
    return found as { from: number; to: number }
  }
  const relative = (p: CollabProvider, kind: SpecDocumentKind, from: number, to: number) => {
    const { start, end } = yjsAdapter.anchorAt(p.doc(), kind, from, to)
    return { relative: { start, end } }
  }
  /** Types `text` over `exact` (or behind it), as `who`. */
  const type = async (who: Person, p: CollabProvider, doc: Doc, exact: string, text: string, behind = false) => {
    const { from, to } = placeIn(p, doc.kind, exact)
    const kind = behind ? 'insert' : text ? 'replace' : 'delete'
    const res = await create(who, doc, { kind, anchor: relative(p, doc.kind, behind ? to : from, to), ...(text ? { text: text.length > 5 ? kept(text) : text } : {}), typed: true })
    expect(res.status).toBe(201)
    await until(() => (marksIn(p, doc.kind).get(res.body.id)?.inserted ?? '') === res.body.afterText || res.body.status !== 'pending', 'the reader has the marks')
    return Suggestion.parse(res.body)
  }
  const waiting = async (doc: Doc) => SuggestionList.parse((await w.call(P.viewer, 'GET', `${listPath(doc.id)}?status=pending`)).body).items.map((s) => [s.kind, s.beforeText, s.afterText])

  test('a correction of their own suggestion changes it: one record, with the words of now at once; an Editor accepts it in one go', async () => {
    const doc = await newDoc('The session expires after 15 minutes of inactivity.')
    const page = await connect(P.commenter, doc)
    const before = await markdownOf(doc.id)
    const first = await type(P.commenter, page, doc, '15 minutes', '30 minuts')
    const mended = await type(P.commenter, page, doc, 'uts', 'utes')
    expect(mended).toMatchObject({ id: first.id, status: 'pending', kind: 'replace', beforeText: '15 minutes', afterText: '30 minutes' })
    const longer = await type(P.commenter, page, doc, '30 minutes', ' or an hour', true)
    expect(longer).toMatchObject({ id: first.id, afterText: '30 minutes or an hour' })
    expect(await waiting(doc)).toEqual([['replace', '15 minutes', '30 minutes or an hour']])
    expect(await markdownOf(doc.id)).toBe(before)
    expect((await activityOf(first.id)).map((r) => r.verb)).toEqual(['specs.suggestion.created'])
    expect((await decide(P.owner, first.id, 'accept')).status).toBe(200)
    expect(await markdownOf(doc.id)).toContain('expires after 30 minutes or an hour of inactivity')
  })

  test('all of its words taken back: it is withdrawn, the text is as before, and nobody can decide about it', async () => {
    const doc = await newDoc('Take the words back.')
    const page = await connect(P.commenter, doc)
    const before = await markdownOf(doc.id)
    const made = await type(P.commenter, page, doc, 'back.', ' And again.', true)
    const gone = await type(P.commenter, page, doc, ' And again.', '')
    expect(gone).toMatchObject({ id: made.id, status: 'withdrawn', decidedBy: P.commenter.userId })
    await until(() => marksIn(page, doc.kind).size === 0, 'the marks are gone')
    expect(yjsAdapter.toMarkdown(page.doc(), doc.kind)).toBe(before)
    expect((await activityOf(made.id)).map((r) => r.verb)).toEqual(['specs.suggestion.created', 'specs.suggestion.withdrawn'])
    expect((await decide(P.owner, made.id, 'accept')).body.error).toMatchObject({ code: 'already_decided', details: { status: 'withdrawn' } })
    await tick(400)
    expect(await statusOf(made.id)).toBe('withdrawn')
  })

  test('after half a minute what is typed behind it is a suggestion of its own; a word in the middle still belongs to it', async () => {
    const doc = await newDoc('Two thoughts.')
    const page = await connect(P.commenter, doc)
    const first = await type(P.commenter, page, doc, 'thoughts.', ' One is short.', true)
    await tick(300)
    w.clock.now += 31_000
    const second = await type(P.commenter, page, doc, ' One is short.', ' One is long.', true)
    expect(second.id).not.toBe(first.id)
    w.clock.now += 3_600_000
    expect((await type(P.commenter, page, doc, ' One is', ' very', true)).id).toBe(first.id)
    expect(await waiting(doc)).toEqual([['insert', '', ' One is very short.'], ['insert', '', ' One is long.']])
  })

  test('nobody changes the suggestion of somebody else: another Commenter’s words, and those of the agent for the same person, are struck by a new one', async () => {
    const doc = await newDoc('Mine and yours.')
    const page = await connect(P.editor, doc)
    const theirs = await type(P.commenter, page, doc, 'yours.', ' Their words.', true)
    const agents = await createSuggestion(env, { userId: P.editor.userId, source: 'agent', sourceDetails: { agentRunId: Bun.randomUUIDv7() } } as SuggestionActor, A, doc.id, { kind: 'insert', anchor: { quote: { exact: 'Mine' } }, text: kept(' of the agent') })
    await until(() => marksIn(page, doc.kind).has(agents.id), 'the marks of the agent')
    const [one, two] = [await type(P.editor, page, doc, ' words', ''), await type(P.editor, page, doc, ' agent', '')]
    expect(new Set([theirs.id, agents.id, one.id, two.id]).size).toBe(4)
    expect([await statusOf(theirs.id), await statusOf(agents.id)]).toEqual(['pending', 'pending'])
    expect(marksIn(page, doc.kind).get(theirs.id)?.inserted).toBe(' Their words.')
  })

  test('without `typed`, and for a program, it is a new suggestion as before; words of the text and their own in one selection are both right', async () => {
    const doc = await newDoc('Links are sent.')
    const page = await connect(P.commenter, doc)
    const made = await type(P.commenter, page, doc, 'sent.', ' And short.', true)
    const at = placeIn(page, doc.kind, 'short')
    const plain = await create(P.commenter, doc, { kind: 'replace', anchor: relative(page, doc.kind, at.from, at.to), text: 'long' })
    expect(plain.body.id).not.toBe(made.id)
    expect((await decide(P.commenter, plain.body.id, 'withdraw')).status).toBe(200)
    await until(() => !marksIn(page, doc.kind).has(plain.body.id), 'the marks are gone')
    const both = await type(P.commenter, page, doc, 'sent. And', 'mailed.')
    expect(both).toMatchObject({ id: made.id, kind: 'replace', beforeText: 'sent.', afterText: 'mailed. short.' })
    expect(await waiting(doc)).toEqual([['replace', 'sent.', 'mailed. short.']])
  })

  test('a line below a criterion is a criterion of its own once it is accepted, alone or with others, and waits again as it was; a program’s line break is one of Markdown', async () => {
    w.clock.now += 61_000
    const list = '1. WHEN a guest rings THE SYSTEM SHALL open\n2. WHEN nobody rings THE SYSTEM SHALL wait'
    const doc = await newDoc(list)
    const page = await connect(P.commenter, doc)
    const first = await type(P.commenter, page, doc, 'SHALL wait', '\nWHEN it is late THE SYSTEM SHALL ring softly', true)
    const between = await type(P.editor, page, doc, 'SHALL open', '\nThe door closes again.', true)
    expect(await markdownOf(doc.id)).toContain(list)
    expect((await decide(P.owner, first.id, 'accept')).status).toBe(200)
    expect(await markdownOf(doc.id)).toContain(`${list}\n3. WHEN it is late THE SYSTEM SHALL ring softly\n`)
    // undone: the page has the suggestion back as it was, below criterion 2
    expect((await w.call(P.owner, 'POST', `${listPath(doc.id)}/undo`, { ids: [first.id] })).body.undone).toMatchObject([{ id: first.id, status: 'pending' }])
    expect(await markdownOf(doc.id)).toContain(`${list}\n`)
    await until(() => marksIn(page, doc.kind).get(first.id)?.inserted === '\nWHEN it is late THE SYSTEM SHALL ring softly', 'it waits again')
    const all = await w.call(P.owner, 'POST', `${listPath(doc.id)}/decide`, { decision: 'accept', ids: [first.id, between.id] })
    expect([all.status, all.body.skipped]).toEqual([200, []])
    const lines = (await markdownOf(doc.id)).split('\n').filter((line) => /^\d+\. /.test(line))
    expect(lines.map((line) => line.replace(/^\d+\. /, ''))).toEqual(['WHEN a guest rings THE SYSTEM SHALL open', 'The door closes again.', 'WHEN nobody rings THE SYSTEM SHALL wait', 'WHEN it is late THE SYSTEM SHALL ring softly'])
    // the two that were there keep their numbers, and each new one has its own
    expect(lines.map((line) => Number.parseInt(line, 10)).toSorted()).toEqual([1, 2, 3, 4])
    expect([lines[0], lines[2]]).toEqual(list.split('\n'))
    const agent: SuggestionActor = { userId: P.owner.userId, source: 'agent', sourceRef: 'run_2', sourceDetails: { agentRunId: 'run_2', model: 'test-model' } }
    const wrapped = await createSuggestion({ ...env, flagEnabled: () => true }, agent, A, doc.id, { kind: 'insert', anchor: { quote: { exact: 'ring softly' } }, text: '\nfor a while' })
    expect((await decide(P.owner, wrapped.id, 'accept')).status).toBe(200)
    expect(await markdownOf(doc.id)).toMatch(/SHALL ring softly\n +for a while/)
    page.destroy()
  })

  test('somebody accepts it while its author corrects it: either the correction is in it, or it is a suggestion of its own; no word is lost (12 times)', async () => {
    // a minute of its own for the limit of one person
    w.clock.now += 61_000
    for (let i = 0; i < 12; i++) {
      const doc = await newDoc('Expires after 15 minutes.')
      const page = await connect(P.commenter, doc)
      const made = await type(P.commenter, page, doc, '15', '30')
      const at = placeIn(page, doc.kind, '30')
      const [mended, accepted] = await Promise.all([
        create(P.commenter, doc, { kind: 'replace', anchor: relative(page, doc.kind, at.from, at.to), text: '45', typed: true }),
        tick(i % 5).then(() => decide(P.owner, made.id, 'accept')),
      ])
      expect([mended.status, accepted.status]).toEqual([201, 200])
      const markdown = await markdownOf(doc.id)
      if (mended.body.id === made.id) expect(markdown).toContain('after 45 minutes')
      else {
        expect(markdown).toContain('after 30 minutes')
        expect(await waiting(doc)).toEqual([['replace', '30', '45']])
      }
      page.destroy()
    }
    w.clock.now += 61_000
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
    // outdated is said of the page as it is now: this can come before its next copy is stored
    await until(async () => !(await markdownOf(doc.id)).includes('Remove this'), 'the copy of the page without the paragraph', 5000)
  })

  test('#1116: an outdated suggestion waits again when an undo brings its text back, and can be accepted', async () => {
    const doc = await newDoc('Keep this line.\n\nRemove this sentence entirely.')
    const editor = await connect(P.editor, doc)
    const made = await create(P.commenter, doc, { kind: 'replace', anchor: { quote: { exact: 'sentence' } }, text: 'line' })
    await until(() => marksIn(editor, doc.kind).has(made.body.id), 'the editor sees the marks')
    const undo = new Y.UndoManager(editor.doc().getXmlFragment(SPEC_COLLAB_FIELD), { trackedOrigins: new Set(['editor']) })
    yjsAdapter.edit(editor.doc(), doc.kind, (tr) => tr.delete(tr.doc.child(0).nodeSize, tr.doc.content.size), 'editor')
    const status = async () => (await w.call(P.viewer, 'GET', onePath(made.body.id))).body.status
    await until(async () => (await status()) === 'outdated', 'outdated', 5000)
    undo.undo()
    expect(marksIn(editor, doc.kind).has(made.body.id)).toBe(true)
    await until(async () => (await status()) === 'pending', 'waiting again', 5000)
    expect((await decide(P.owner, made.body.id, 'accept')).status).toBe(200)
    await until(async () => (await markdownOf(doc.id)).includes('Remove this line entirely.'), 'the accepted text')
    expect(marksIn(editor, doc.kind).has(made.body.id)).toBe(false)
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

  test('registering the id of another organisation’s suggestion makes the caller’s own, as an unused id does; the other stays as it was (OPS-12’s finding)', async () => {
    const doc = await newDoc('Ids of another organisation.')
    const theirs = await create(P.commenter, doc, { kind: 'delete', anchor: { quote: { exact: ' of another organisation' } } })
    expect(theirs.status).toBe(201)
    // a document of B's, where B's owner writes
    const B = c.orgB.id
    const bActor = { userId: P.outsider.userId, source: 'person' as const }
    const bDoc = await w.t.db.withOrg(
      B,
      async (tx) => {
        const project = await createProject(tx, sctx, bActor, { name: 'Other suggestions', key: 'SUGB', description: 'SPC-04', visibility: 'private' })
        const made = await createSpec(tx, sctx, bActor, project.id, { name: 'B spec', type: 'feature', description: 'SPC-04', markdown: { design: '# Design\n\nB writes here.\n' } })
        return (made.documents.find((x) => x.kind === 'design') ?? made.documents[0]!).id
      },
      { userId: P.outsider.userId },
    )
    const register = (id: string) => w.call(P.outsider, 'POST', `${listPath(bDoc, B)}/register`, { id, kind: 'insert', anchor: { quote: { exact: 'writes' } } })
    const taken = await register(theirs.body.id)
    const unused = await register(Bun.randomUUIDv7())
    expect([taken.status, unused.status]).toEqual([200, 200])
    expect(Suggestion.parse(taken.body)).toMatchObject({ id: theirs.body.id, documentId: bDoc, authorUserId: P.outsider.userId, source: 'person', status: 'pending' })
    // retried, it is the same record
    expect((await register(theirs.body.id)).body).toEqual(taken.body)
    // A's is untouched, and each organisation reads its own
    const own = await w.call(P.owner, 'GET', onePath(theirs.body.id))
    expect(own.body).toMatchObject({ id: theirs.body.id, documentId: doc.id, authorUserId: P.commenter.userId, kind: 'delete', status: 'pending' })
    expect((await w.call(P.outsider, 'GET', onePath(theirs.body.id, B))).body).toMatchObject({ documentId: bDoc })
    expect(await scalar(w.t.admin`select count(*)::int as n from spec_suggestions where id = ${theirs.body.id}`)).toBe(2)
    // deciding one leaves the other pending
    expect((await decide(P.owner, theirs.body.id, 'reject')).status).toBe(200)
    expect((await w.call(P.outsider, 'GET', onePath(theirs.body.id, B))).body.status).toBe('pending')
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

  test('words that are in the document before their record is made fill it, though no revision follows', async () => {
    const doc = await newDoc('The first words, and the other words.')
    const editor = await connect(P.editor, doc)
    const id = Bun.randomUUIDv7()
    const range = yjsAdapter.findQuote(editor.doc(), doc.kind, { exact: 'first words', prefix: '', suffix: '' })
    yjsAdapter.edit(editor.doc(), doc.kind, (tr) => proposeSuggestion(tr, { id, kind: 'replace', from: range.from!, to: range.to!, text: kept('new words') }), 'editor')
    const reader = await connect(P.viewer, doc)
    await until(() => marksIn(reader, doc.kind).size === 1, 'the server has the marks')
    // somebody else's change writes the revision at once, while the record of the first one is still on its way
    expect((await create(P.commenter, doc, { kind: 'delete', anchor: { quote: { exact: 'other ' } } })).status).toBe(201)
    await tick(300)
    expect((await w.call(P.editor, 'POST', `${listPath(doc.id)}/register`, { id, kind: 'insert', anchor: { quote: { exact: 'first words' } } })).status).toBe(200)
    expect((await w.call(P.viewer, 'GET', onePath(id))).body).toMatchObject({ kind: 'replace', beforeText: 'first words', afterText: 'new words' })
  })

  test('a writer’s suggestion decided before the next revision filled its record keeps its kind and texts (one and bulk)', async () => {
    // no reconcile runs here: the decision is the first to read the marks
    stopSuggestions()
    try {
      const doc = await newDoc('Decide early here, and bulk early there.')
      const editor = await connect(P.editor, doc)
      const reader = await connect(P.viewer, doc)
      const one = Bun.randomUUIDv7()
      const two = Bun.randomUUIDv7()
      for (const [id, exact] of [
        [one, 'early here'],
        [two, 'early there'],
      ] as const) {
        expect((await w.call(P.editor, 'POST', `${listPath(doc.id)}/register`, { id, kind: 'insert', anchor: { quote: { exact } } })).status).toBe(200)
        const range = yjsAdapter.findQuote(editor.doc(), doc.kind, { exact, prefix: '', suffix: '' })
        yjsAdapter.edit(editor.doc(), doc.kind, (tr) => proposeSuggestion(tr, { id, kind: 'replace', from: range.from!, to: range.to!, text: kept(`${exact.replace('early', 'filled')}`) }), 'editor')
      }
      await until(() => marksIn(reader, doc.kind).size === 2, 'the server has both marks')
      expect((await w.call(P.viewer, 'GET', onePath(one))).body).toMatchObject({ kind: 'insert', beforeText: '', afterText: '' })
      const rejected = await decide(P.owner, one, 'reject')
      expect(rejected.status).toBe(200)
      expect(rejected.body).toMatchObject({ status: 'rejected', kind: 'replace', beforeText: 'early here', afterText: 'filled here' })
      const accepted = await bulk(P.owner, doc, { decision: 'accept', ids: [two] })
      expect(accepted.status).toBe(200)
      expect(accepted.body.decided).toMatchObject([{ id: two, status: 'accepted', kind: 'replace', beforeText: 'early there', afterText: 'filled there' }])
      expect((await activityOf(two)).at(-1)!.data).toMatchObject({ kind: 'replace', before_bytes: 11, after_bytes: 12 })
      expect(await markdownOf(doc.id)).toContain('Decide early here, and bulk filled there.')
    } finally {
      stopSuggestions = startSuggestions(env)
    }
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

describe('a suggestion that the app wrote as a whole (written), where nobody may write', () => {
  /** What a dialog makes on the document as the reader has it: a word of it changed, and a block behind it, as one suggestion. */
  const written = (reader: Awaited<ReturnType<typeof connect>>, doc: Doc, id: string, more?: (tr: Transaction) => void) => {
    const { tr } = EditorState.create({ doc: yjsAdapter.read(reader.doc(), doc.kind) })
    const at = tr.doc.content.size
    proposeBlockSuggestion(tr, { id, from: at, to: at, blocks: [tr.doc.type.schema.nodes.paragraph!.create(null, tr.doc.type.schema.text(kept('Only for one town.')))] })
    more?.(tr)
    return { id, ...suggestionSteps(tr) }
  }
  const approve = (doc: Doc) => w.t.admin`update spec_documents set lock = 'approved' where id = ${doc.id}`

  test('in an approved document it waits for everybody to see and the text stays; sent again it is the same one; accepted, it is in the text', async () => {
    const doc = await newDoc('Whole suggestion.')
    const reader = await connect(P.viewer, doc)
    await until(() => yjsAdapter.toMarkdown(reader.doc(), doc.kind).includes('Whole suggestion.'), 'the reader has the text')
    await approve(doc)
    const before = await markdownOf(doc.id)
    const id = Bun.randomUUIDv7()
    const body = written(reader, doc, id)
    const path = `${listPath(doc.id)}/written`
    const made = await w.call(P.editor, 'POST', path, body)
    expect(made.status).toBe(200)
    expect(Suggestion.parse(made.body)).toMatchObject({ id, source: 'person', authorUserId: P.editor.userId, kind: 'insert', status: 'pending', beforeText: '', afterText: 'Only for one town.' })
    await until(() => marksIn(reader, doc.kind).has(id), 'the reader sees it')
    expect(await markdownOf(doc.id)).toBe(before)
    const again = await w.call(P.editor, 'POST', path, body)
    expect([again.status, again.body]).toEqual([200, made.body])
    expect((await w.call(P.editor2, 'POST', path, body)).body.error.code).toBe('suggestion_id_taken')
    expect((await activityOf(id)).map((r) => r.verb)).toEqual(['specs.suggestion.created'])
    await w.t.admin`update spec_documents set lock = 'none' where id = ${doc.id}`
    expect((await decide(P.owner, id, 'accept')).status).toBe(200)
    expect(await markdownOf(doc.id)).toBe(`${before}\nOnly for one town.\n`)
  })

  test('steps that change the text, or that were made on another text, write nothing; a Viewer may not, another organisation finds nothing, a Commenter suggests as an Editor does', async () => {
    const doc = await newDoc('Guarded text.')
    const reader = await connect(P.viewer, doc)
    await until(() => yjsAdapter.toMarkdown(reader.doc(), doc.kind).includes('Guarded text.'), 'the reader has the text')
    await approve(doc)
    const before = await markdownOf(doc.id)
    const updates = await storedUpdates(doc.id)
    const path = `${listPath(doc.id)}/written`
    const send = (person: typeof P.editor, body: unknown) => w.call(person, 'POST', path, body)
    const good = written(reader, doc, Bun.randomUUIDv7())
    expect([(await send(P.viewer, good)).status, (await send(P.outsider, good)).status]).toEqual([403, 404])
    const hidden = await send(P.editor, written(reader, doc, Bun.randomUUIDv7(), (tr) => tr.insertText('not ', 1)))
    expect([hidden.status, hidden.body.error.code, hidden.body.error.details[0].path]).toEqual([400, 'validation_failed', 'body.steps'])
    const moved = await send(P.editor, { ...good, on: '1.1' })
    expect([moved.status, moved.body.error.code, moved.body.error.details]).toEqual([409, 'conflict', { reason: 'document_changed' }])
    expect([await markdownOf(doc.id), await storedUpdates(doc.id), marksIn(reader, doc.kind).size]).toEqual([before, updates, 0])
    expect((await send(P.commenter, good)).status).toBe(200)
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

// M3: bulk decisions, notifications, limits and pauses

const agentOf = (run: string, userId = P.owner.userId): SuggestionActor => ({ userId, source: 'agent', sourceRef: run, sourceDetails: { agentRunId: run, model: 'test-model' } })
/** `specs.agent_drafting` on (agents' suggestions are refused without it). */
const agentEnv = (): SuggestionsEnv => ({ ...env, flagEnabled: () => true })
const bulk = (who: Person | null, doc: Doc, body: unknown) => w.call(who, 'POST', `${listPath(doc.id)}/decide`, body)
const notificationsOf = async (type: string, documentId: string) =>
  (await w.t.admin`select user_id::text as "userId", payload from notifications where type = ${type} and payload->>'documentId' = ${documentId} order by created_at, id`) as Array<{
    userId: string
    payload: Record<string, unknown>
  }>
/** `count` sentences `Item 000.` … that each occur once. */
const items = (count: number) => Array.from({ length: count }, (_, i) => `Item ${String(i).padStart(3, '0')}.`)
const statusCounts = async (documentId: string) =>
  Object.fromEntries(((await w.t.admin`select status, count(*)::int as n from spec_suggestions where document_id = ${documentId} group by status`) as Array<{ status: string; n: number }>).map((r) => [r.status, r.n]))
/** Stored changes made by the server (an editor's own updates may still be on their way). */
const serverUpdates = (documentId: string) => scalar(w.t.admin`select count(*)::int as n from spec_document_updates where document_id = ${documentId} and source = 'server'`)
const p95 = (ms: number[]) => [...ms].sort((a, b) => a - b)[Math.ceil(ms.length * 0.95) - 1]!

describe('bulk decisions', () => {
  test('“Accept all from” the spec agent accepts only its pending suggestions, in one stored change; the others stay pending (AC8)', async () => {
    const doc = await newDoc('Alpha one. Beta two. Gamma three. Delta four.')
    const reader = await connect(P.viewer, doc)
    const a1 = await createSuggestion(agentEnv(), agentOf('run_bulk_1'), A, doc.id, { kind: 'replace', anchor: { quote: { exact: 'one' } }, text: kept('uno-bulk') })
    const a2 = await createSuggestion(agentEnv(), agentOf('run_bulk_2'), A, doc.id, { kind: 'insert', anchor: { quote: { exact: 'Beta' } }, text: kept(' prime-bulk') })
    const person = await create(P.commenter, doc, { kind: 'replace', anchor: { quote: { exact: 'three' } }, text: kept('tres-bulk') })
    const mcp: SuggestionActor = { userId: P.editor.userId, source: 'mcp', sourceRef: 'Bulk client', sourceDetails: { clientName: 'Bulk client', clientVersion: '2.0' } }
    const fromMcp = await createSuggestion(env, mcp, A, doc.id, { kind: 'delete', anchor: { quote: { exact: ' Delta four.' } } })
    await until(() => marksIn(reader, doc.kind).size === 4, 'four suggestions seen')
    const updates = await storedUpdates(doc.id)
    const decided = w.deps.metrics.specsSuggestionsDecided.get({ decision: 'accept' })
    const res = await bulk(P.owner, doc, { decision: 'accept', source: 'agent' })
    expect(res.status).toBe(200)
    expect({ decided: res.body.decided.map((s: { id: string }) => s.id).sort(), skipped: res.body.skipped }).toEqual({ decided: [a1.id, a2.id].sort(), skipped: [] })
    for (const s of res.body.decided) expect(Suggestion.parse(s)).toMatchObject({ status: 'accepted', decidedBy: P.owner.userId, source: 'agent' })
    expect(await storedUpdates(doc.id)).toBe(updates + 1)
    expect(w.deps.metrics.specsSuggestionsDecided.get({ decision: 'accept' })).toBe(decided + 2)
    expect({ person: await statusOf(person.body.id), mcp: await statusOf(fromMcp.id) }).toEqual({ person: 'pending', mcp: 'pending' })
    // the stored Markdown has the agent's texts and still none of the others
    const markdown = await markdownOf(doc.id)
    expect(markdown).toContain('Alpha uno-bulk. Beta prime-bulk two. Gamma three. Delta four.')
    for (const id of [a1.id, a2.id]) expect((await activityOf(id)).map((r) => r.verb)).toEqual(['specs.suggestion.created', 'specs.suggestion.accepted'])
    await until(() => [...marksIn(reader, doc.kind).keys()].sort().join() === [person.body.id, fromMcp.id].sort().join(), 'the reader keeps only the others')
    // by author: the commenter's alone, rejected
    const byAuthor = await bulk(P.owner, doc, { decision: 'reject', authorUserId: P.commenter.userId })
    expect(byAuthor.status).toBe(200)
    expect(byAuthor.body.decided.map((s: { id: string }) => s.id)).toEqual([person.body.id])
    expect(await statusOf(fromMcp.id)).toBe('pending')
  })

  test('a bulk accept skips an agent suggestion an Editor typed into after it was proposed (changed_after_proposal); it can then be accepted alone (AC13)', async () => {
    const doc = await newDoc('Deploy the service. Rotate the keys.')
    const editor = await connect(P.editor, doc)
    const typedIn = await createSuggestion(agentEnv(), agentOf('run_typed'), A, doc.id, { kind: 'insert', anchor: { quote: { exact: 'Deploy' } }, text: kept(' and verify') })
    const untouched = await createSuggestion(agentEnv(), agentOf('run_typed'), A, doc.id, { kind: 'replace', anchor: { quote: { exact: 'keys' } }, text: kept('vault-held secrets') })
    await until(() => marksIn(editor, doc.kind).has(typedIn.id) && marksIn(editor, doc.kind).has(untouched.id), 'marks seen')
    // the Editor types a word inside the agent's insertion: the text it carries is no longer what was proposed
    const insertion = marksIn(editor, doc.kind).get(typedIn.id)!.parts.find((p) => p.kind === 'insert')!
    yjsAdapter.edit(editor.doc(), doc.kind, (tr) => tr.insertText('carefully ', insertion.from + ' and '.length), 'editor')
    const reader = await connect(P.viewer, doc)
    await until(() => marksIn(reader, doc.kind).get(typedIn.id)?.inserted === ' and carefully verify', 'the typed word reached the server')
    const updates = await serverUpdates(doc.id)
    const res = await bulk(P.owner, doc, { decision: 'accept', source: 'agent' })
    expect(res.status).toBe(200)
    expect(res.body.decided.map((s: { id: string }) => s.id)).toEqual([untouched.id])
    expect(res.body.skipped).toEqual([{ id: typedIn.id, reason: 'changed_after_proposal' }])
    expect(await serverUpdates(doc.id)).toBe(updates + 1)
    expect(await statusOf(typedIn.id)).toBe('pending')
    // on its own it may be accepted, with the words typed into it
    const alone = await decide(P.owner, typedIn.id, 'accept')
    expect(alone.status).toBe(200)
    // the record has what was accepted beside what the agent proposed; of the one that nobody changed it says nothing
    expect(alone.body).toMatchObject({ status: 'accepted', afterText: ' and verify', acceptedText: ' and carefully verify' })
    expect(res.body.decided[0]).not.toHaveProperty('acceptedText')
    expect(await markdownOf(doc.id)).toContain('Deploy and carefully verify the service. Rotate the vault-held secrets.')
    // undone, it waits with the typed word in it, and is still known as changed; accepted once more, it says the same
    expect((await w.call(P.owner, 'POST', `${listPath(doc.id)}/undo`, { ids: [typedIn.id] })).body.undone).toMatchObject([{ id: typedIn.id, status: 'pending' }])
    expect((await w.t.admin`select accepted_text as words from spec_suggestions where id = ${typedIn.id}`)[0]).toEqual({ words: null })
    expect((await bulk(P.editor, doc, { decision: 'accept', source: 'agent' })).body.skipped).toEqual([{ id: typedIn.id, reason: 'changed_after_proposal' }])
    expect((await decide(P.owner, typedIn.id, 'accept')).body).toMatchObject({ acceptedText: ' and carefully verify' })
    // a bulk reject does not skip it (rejecting takes the typed word away with it)
    const again = await createSuggestion(agentEnv(), agentOf('run_typed'), A, doc.id, { kind: 'insert', anchor: { quote: { exact: 'Rotate' } }, text: ' now' })
    await until(() => marksIn(editor, doc.kind).has(again.id), 'marks seen')
    const part = marksIn(editor, doc.kind).get(again.id)!.parts.find((p) => p.kind === 'insert')!
    yjsAdapter.edit(editor.doc(), doc.kind, (tr) => tr.insertText('right', part.from + 1), 'editor')
    await until(() => marksIn(reader, doc.kind).get(again.id)?.inserted === ' rightnow', 'typed')
    const rejected = await bulk(P.owner, doc, { decision: 'reject', source: 'agent' })
    expect(rejected.body).toMatchObject({ skipped: [] })
    expect(rejected.body.decided.map((s: { id: string }) => s.id)).toEqual([again.id])
  })

  // #1954: she put one word of the agent's text right herself, and "Accept all" left just that text behind
  test('a bulk accept takes a suggestion that only the person who accepts typed in; it leaves it when anybody else wrote in the document since', async () => {
    // what is typed is stored with the time of the wall, and the tests before this one moved the clock of the suggestions
    const now = { ...agentEnv(), now: () => Date.now() }
    for (const others of ['nobody', 'somewhere else in the document', 'in the same suggestion']) {
      const doc = await newDoc('Deploy the service. Rotate the keys.')
      const [owner, editor] = [await connect(P.owner, doc), await connect(P.editor, doc)]
      const typedIn = await createSuggestion(now, agentOf('run_own'), A, doc.id, { kind: 'insert', anchor: { quote: { exact: 'Deploy' } }, text: kept(' and verify') })
      const untouched = await createSuggestion(now, agentOf('run_own'), A, doc.id, { kind: 'replace', anchor: { quote: { exact: 'keys' } }, text: kept('vault-held secrets') })
      const part = async (who: typeof owner) => {
        await until(() => marksIn(who, doc.kind).has(typedIn.id) && marksIn(who, doc.kind).has(untouched.id), 'marks seen')
        return marksIn(who, doc.kind).get(typedIn.id)!.parts.find((p) => p.kind === 'insert')!
      }
      if (others !== 'nobody') {
        const { from } = await part(editor)
        yjsAdapter.edit(editor.doc(), doc.kind, (tr) => tr.insertText(others.startsWith('in') ? 'soon ' : 'Now: ', others.startsWith('in') ? from + ' and '.length : 1), 'editor')
        await until(() => yjsAdapter.read(owner.doc(), doc.kind).textContent.includes(others.startsWith('in') ? 'soon' : 'Now: '), `the word ${others}`)
      }
      const { from } = await part(owner)
      yjsAdapter.edit(owner.doc(), doc.kind, (tr) => tr.insertText('carefully ', from + ' and '.length), 'editor')
      await until(() => marksIn(editor, doc.kind).get(typedIn.id)!.inserted.includes('carefully'), 'the typed word reached the server')

      const res = await bulk(P.owner, doc, { decision: 'accept', source: 'agent' })
      expect(res.status, others).toBe(200)
      expect(res.body.skipped, others).toEqual(others === 'nobody' ? [] : [{ id: typedIn.id, reason: 'changed_after_proposal' }])
      expect(await statusOf(typedIn.id), others).toBe(others === 'nobody' ? 'accepted' : 'pending')
      expect(await statusOf(untouched.id), others).toBe('accepted')
      if (others !== 'nobody') continue
      expect(await markdownOf(doc.id)).toContain('Deploy and carefully verify the service. Rotate the vault-held secrets.')
      expect(res.body.decided.map((s: { id: string; acceptedText?: string }) => [s.id, s.acceptedText ?? null])).toEqual([[typedIn.id, ' and carefully verify'], [untouched.id, null]])
    }
  })

  // #1121: Get started wrote the requirements of a spec, then changed them itself; Accept all left its first text pending
  test('a bulk accept takes an agent suggestion that other suggestions changed, waiting or accepted, and still leaves one somebody typed in', async () => {
    const doc = await newDoc('Deploy the service.')
    const editor = await connect(P.editor, doc)
    const agent = agentOf('run_nested')
    const first = await createSuggestion(agentEnv(), agent, A, doc.id, { kind: 'insert', anchor: { quote: { exact: 'service.' } }, text: kept(' Wait for 25 minutes. Then rotate the keys.') })
    const waiting = await createSuggestion(agentEnv(), agent, A, doc.id, { kind: 'replace', anchor: { quote: { exact: '25 minutes' } }, text: kept('20 minutes') })
    const accepted = await createSuggestion(agentEnv(), agent, A, doc.id, { kind: 'replace', anchor: { quote: { exact: 'the keys' } }, text: kept('all keys') })
    expect((await decide(P.owner, accepted.id, 'accept')).status).toBe(200)
    const read = async (id: string) => ((await w.t.admin`select status, after_text as "afterText" from spec_suggestions where id = ${id}`) as Array<{ status: string; afterText: string }>)[0]!
    expect((await read(first.id)).afterText).toContain('Then rotate all keys.')
    const all = await bulk(P.owner, doc, { decision: 'accept', source: 'agent' })
    expect([all.status, all.body.skipped, all.body.decided.map((s: { id: string }) => s.id).sort()]).toEqual([200, [], [first.id, waiting.id].sort()])
    expect(await markdownOf(doc.id)).toContain('Wait for 20 minutes. Then rotate all keys.')

    // typed in before another suggestion of it was accepted: that decision does not hide what was typed
    const second = await createSuggestion(agentEnv(), agent, A, doc.id, { kind: 'insert', anchor: { quote: { exact: 'all keys.' } }, text: kept(' Tell the team by mail.') })
    await until(() => marksIn(editor, doc.kind).has(second.id), 'marks seen')
    const part = marksIn(editor, doc.kind).get(second.id)!.parts.find((p) => p.kind === 'insert')!
    yjsAdapter.edit(editor.doc(), doc.kind, (tr) => tr.insertText('whole ', part.from + ' Tell the '.length), 'editor')
    const reader = await connect(P.viewer, doc)
    await until(() => marksIn(reader, doc.kind).get(second.id)?.inserted === ' Tell the whole team by mail.', 'the typed word reached the server')
    const inside = await createSuggestion(agentEnv(), agent, A, doc.id, { kind: 'replace', anchor: { quote: { exact: 'mail' } }, text: kept('handwritten letter') })
    expect((await decide(P.owner, inside.id, 'accept')).status).toBe(200)
    expect((await bulk(P.owner, doc, { decision: 'accept', source: 'agent' })).body).toMatchObject({ decided: [], skipped: [{ id: second.id, reason: 'changed_after_proposal' }] })
  })

  // #1345: "Accept all" took both of two texts for one line, so the line stood there twice
  test('two suggestions that write other words for the same text: a bulk accept takes neither (same_text); accepting one takes the other’s words away', async () => {
    const doc = await newDoc('Send the mail at seven. Log every mail.')
    const reader = await connect(P.viewer, doc)
    const agent = await createSuggestion(agentEnv(), agentOf('run_rival'), A, doc.id, { kind: 'replace', anchor: { quote: { exact: 'Send the mail at seven.' } }, text: kept('Send the mail at eight.') })
    const person = await create(P.commenter, doc, { kind: 'replace', anchor: { quote: { exact: 'seven' } }, text: kept('half past nine') })
    const other = await create(P.commenter, doc, { kind: 'replace', anchor: { quote: { exact: 'every mail' } }, text: kept('each mail') })
    const all = await bulk(P.owner, doc, { decision: 'accept' })
    expect([all.status, all.body.decided.map((s: { id: string }) => s.id)]).toEqual([200, [other.body.id]])
    expect([...all.body.skipped].sort((x, y) => (x.id < y.id ? -1 : 1))).toEqual([agent.id, person.body.id].sort().map((id) => ({ id, reason: 'same_text' })))
    expect([await statusOf(agent.id), await statusOf(person.body.id)]).toEqual(['pending', 'pending'])
    expect(await markdownOf(doc.id)).toContain('Send the mail at seven. Log each mail.')
    expect((await decide(P.owner, agent.id, 'accept')).status).toBe(200)
    expect(await markdownOf(doc.id)).toContain('Send the mail at eight. Log each mail.')
    expect(await statusOf(person.body.id)).toBe('outdated')
    expect((await activityOf(person.body.id)).map((r) => r.verb)).toEqual(['specs.suggestion.created', 'specs.suggestion.outdated'])
    await until(() => marksIn(reader, doc.kind).size === 0, 'no words of the other one stay in the open document')
    expect((await decide(P.owner, person.body.id, 'accept')).body).toMatchObject({ error: { code: 'suggestion_outdated' } })
  })

  // "Accepted 2 suggestions" was said of words that went with the line they were typed into
  test('words suggested inside a line that another suggestion takes away: a bulk accept takes neither; after the line’s they wait on', async () => {
    const doc = await newDoc('Send the mail at seven. Log every mail.')
    const agent = await createSuggestion(agentEnv(), agentOf('run_around'), A, doc.id, { kind: 'replace', anchor: { quote: { exact: 'Send the mail at seven.' } }, text: kept('Send the mail at eight.') })
    const person = await create(P.commenter, doc, { kind: 'insert', anchor: { quote: { exact: 'seven' } }, text: ' sharp' })
    const all = await bulk(P.owner, doc, { decision: 'accept' })
    expect([all.status, all.body.decided]).toEqual([200, []])
    expect([...all.body.skipped].sort((x, y) => (x.id < y.id ? -1 : 1))).toEqual([agent.id, person.body.id].sort().map((id) => ({ id, reason: 'same_text' })))
    expect(await markdownOf(doc.id)).toContain('Send the mail at seven. Log every mail.')
    expect((await decide(P.owner, agent.id, 'accept')).status).toBe(200)
    expect(await markdownOf(doc.id)).toContain('Send the mail at eight. Log every mail.')
    expect(await statusOf(person.body.id)).toBe('pending')
  })

  test('a chat of the agent that writes other words for the text of its own pending suggestion takes that one’s place; another chat’s stays', async () => {
    const doc = await newDoc('Name the totals. Add the date.')
    const chat = (agentChatId: string): SuggestionActor => ({ userId: P.editor.userId, source: 'agent', sourceRef: `chat:${agentChatId}`, sourceDetails: { agentChatId, model: 'test-model' } })
    const [mine, others] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const suggested = async (chatId: string, exact: string, text: string) => makeSuggestion(agentEnv(), chat(chatId), A, doc.id, { kind: 'replace', anchor: { quote: { exact } }, text: kept(text) })
    const first = await suggested(mine, 'Name the totals.', 'Write the sums in each language, as six.')
    const beside = await suggested(mine, 'date', 'calendar day')
    const foreign = await suggested(others, 'totals', 'grand totals')
    const second = await suggested(mine, 'Name the totals.', 'Write the sums in each language, as two.')
    expect([first.superseded, beside.superseded, foreign.superseded, second.superseded]).toEqual([[], [], [], [first.row.id]])
    expect([await statusOf(first.row.id), await statusOf(beside.row.id), await statusOf(foreign.row.id)]).toEqual(['withdrawn', 'pending', 'pending'])
    expect((await bulk(P.owner, doc, { decision: 'reject', ids: [foreign.row.id] })).status).toBe(200)
    expect((await bulk(P.owner, doc, { decision: 'accept', source: 'agent' })).body).toMatchObject({ skipped: [] })
    expect(await markdownOf(doc.id)).toContain('Write the sums in each language, as two. Add the calendar day.')
  })

  test('ids of another document 404 and over 500 ids 400, deciding nothing; decided and outdated ids are skipped; Commenter and Viewer 403 (C26)', async () => {
    const doc = await newDoc('First document text. Removed soon.')
    const other = await newDoc('Second document text.')
    const editor = await connect(P.editor, doc)
    const mine = await create(P.commenter, doc, { kind: 'replace', anchor: { quote: { exact: 'First' } }, text: 'Initial' })
    const theirs = await create(P.commenter, other, { kind: 'replace', anchor: { quote: { exact: 'Second' } }, text: 'Next' })
    const updates = await storedUpdates(doc.id)
    const crossed = await bulk(P.owner, doc, { decision: 'accept', ids: [mine.body.id, theirs.body.id] })
    expect(crossed.status).toBe(404)
    const unknown = await bulk(P.owner, doc, { decision: 'accept', ids: [Bun.randomUUIDv7()] })
    expect(unknown.status).toBe(404)
    const tooMany = await bulk(P.owner, doc, { decision: 'accept', ids: Array.from({ length: SUGGESTION_LIMITS.bulkMax + 1 }, () => Bun.randomUUIDv7()) })
    expect(tooMany.status).toBe(400)
    expect(tooMany.body.error.code).toBe('validation_failed')
    expect((await bulk(P.owner, doc, { decision: 'withdraw' })).status).toBe(400)
    expect((await bulk(P.commenter, doc, { decision: 'accept' })).status).toBe(403)
    expect((await bulk(P.viewer, doc, { decision: 'accept' })).status).toBe(403)
    expect((await bulk(P.outsider, doc, { decision: 'accept' })).status).toBe(404)
    expect((await bulk(null, doc, { decision: 'accept' })).status).toBe(401)
    expect({ mine: await statusOf(mine.body.id), theirs: await statusOf(theirs.body.id), updates: await storedUpdates(doc.id) }).toEqual({ mine: 'pending', theirs: 'pending', updates })
    // one decided, one whose text is gone: both skipped, nothing changed
    const gone = await create(P.commenter, doc, { kind: 'replace', anchor: { quote: { exact: 'Removed' } }, text: 'Deleted' })
    await until(() => marksIn(editor, doc.kind).has(gone.body.id), 'marks seen')
    expect((await decide(P.owner, mine.body.id, 'accept')).status).toBe(200)
    const part = marksIn(editor, doc.kind).get(gone.body.id)!
    yjsAdapter.edit(editor.doc(), doc.kind, (tr) => tr.delete(part.from, part.to), 'editor')
    await until(async () => (await markdownOf(doc.id)).includes('Initial document text.') && !(await markdownOf(doc.id)).includes('Removed'), 'the text is gone')
    const before = await storedUpdates(doc.id)
    const skipped = await bulk(P.owner, doc, { decision: 'reject', ids: [mine.body.id, gone.body.id] })
    expect(skipped.status).toBe(200)
    expect(skipped.body).toEqual({ decided: [], skipped: expect.arrayContaining([{ id: mine.body.id, reason: 'already_decided' }, { id: gone.body.id, reason: 'outdated' }]) })
    expect(skipped.body.skipped).toHaveLength(2)
    expect(await storedUpdates(doc.id)).toBe(before)
    expect(await statusOf(gone.body.id)).toBe('outdated')
    // nothing pending: an empty answer
    expect((await bulk(P.owner, doc, { decision: 'accept' })).body).toEqual({ decided: [], skipped: [] })
  })

  test('an approved document: without a check 409 document_locked; reopen_then_decide decides', async () => {
    const doc = await newDoc('Locked bulk text.')
    const s = await create(P.commenter, doc, { kind: 'replace', anchor: { quote: { exact: 'bulk' } }, text: 'many' })
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${doc.id}`
    try {
      const locked = await bulk(P.owner, doc, { decision: 'accept' })
      expect(locked.status).toBe(409)
      expect(locked.body.error.code).toBe('document_locked')
      const asked: string[] = []
      const off = registerLockedDecisionCheck(async (_tx, actor, row) => (asked.push(`${actor.userId}:${row.id}`), 'reopen_then_decide'))
      try {
        const res = await bulk(P.owner, doc, { decision: 'accept' })
        expect(res.status).toBe(200)
        expect(asked).toEqual([`${P.owner.userId}:${s.body.id}`])
      } finally {
        off()
      }
    } finally {
      await w.t.admin`update spec_documents set lock = 'none' where id = ${doc.id}`
    }
  })
})

describe('notifications', () => {
  test('the author is told once of a decision on their suggestion, with ids only; one bulk call is one notification with its count; deciding one’s own tells nobody (AC5)', async () => {
    const doc = await newDoc('Notify one. Notify two. Notify three. Notify four. Own words.')
    const ones = []
    for (const word of ['one', 'two', 'three']) ones.push(await create(P.commenter, doc, { kind: 'replace', anchor: { quote: { exact: word } }, text: kept(`${word}!`) }))
    const single = await create(P.editor, doc, { kind: 'delete', anchor: { quote: { exact: ' four' } } })
    const own = await create(P.owner, doc, { kind: 'replace', anchor: { quote: { exact: 'Own' } }, text: 'My' })
    expect((await decide(P.owner, single.body.id, 'accept')).status).toBe(200)
    expect((await decide(P.owner, own.body.id, 'accept')).status).toBe(200)
    expect((await bulk(P.owner, doc, { decision: 'reject', authorUserId: P.commenter.userId })).body.decided).toHaveLength(3)
    const rows = await notificationsOf('specs.suggestion.decided', doc.id)
    const [link] = (await w.t.admin`select p.key as "projectKey", s.slug as "specSlug" from spec_projects p join specs s on s.project_id = p.id where s.id = ${doc.specId}`) as Array<{ projectKey: string; specSlug: string }>
    const [owner] = (await w.t.admin`select display_name as name from users where id = ${P.owner.userId}`) as Array<{ name: string | null }>
    const base = { projectKey: link!.projectKey, specSlug: link!.specSlug, documentKind: doc.kind, documentId: doc.id, deciderName: owner!.name }
    expect(rows).toEqual([
      { userId: P.editor.userId, payload: { ...base, suggestionId: single.body.id, decision: 'accepted', count: 1 } },
      { userId: P.commenter.userId, payload: { ...base, suggestionId: ones[0]!.body.id, decision: 'rejected', count: 3 } },
    ])
    // no text of a suggestion is in a payload or an email of the outbox
    const outbox = JSON.stringify(await w.t.admin`select data from email_outbox where template = 'specs.suggestion.decided' and data::text like ${`%${doc.id}%`}`)
    for (const t of ['one!', 'two!', 'three!']) expect(JSON.stringify(rows).includes(t) || outbox.includes(t)).toBe(false)
  })

  test('whose suggestion goes with an accepted one is told that; not of their own two, not when it is rejected, and not who decided', async () => {
    const told = async (doc: { id: string }) => (await notificationsOf('specs.suggestion.decided', doc.id)).map((n) => [n.userId, n.payload.decision, n.payload.count, n.payload.suggestionId])
    const replace = (who: Person, doc: Doc, exact: string, text: string) => create(who, doc, { kind: 'replace', anchor: { quote: { exact } }, text })

    // a deletion takes the words with it that somebody else suggested inside
    const doc = await newDoc('A link lasts. Nobody else opens it.')
    const inside = await replace(P.commenter, doc, 'Nobody else', 'No other person')
    const all = await create(P.editor, doc, { kind: 'delete', anchor: { quote: { exact: ' Nobody else opens it.' } } })
    expect((await decide(P.owner, all.body.id, 'accept')).status).toBe(200)
    expect(await statusOf(inside.body.id)).toBe('outdated')
    expect(await told(doc)).toEqual(expect.arrayContaining([
      [P.editor.userId, 'accepted', 1, all.body.id],
      [P.commenter.userId, 'overtaken', 1, inside.body.id],
    ]))
    expect(await told(doc)).toHaveLength(2)

    // rejected, it takes nothing with it
    const kept = await newDoc('A link lasts. Nobody else opens it.')
    const waits = await replace(P.commenter, kept, 'Nobody else', 'No other person')
    const not = await create(P.editor, kept, { kind: 'delete', anchor: { quote: { exact: ' Nobody else opens it.' } } })
    expect((await decide(P.owner, not.body.id, 'reject')).status).toBe(200)
    expect(await statusOf(waits.body.id)).toBe('pending')
    expect(await told(kept)).toEqual([[P.editor.userId, 'rejected', 1, not.body.id]])

    // both of one author: the notice of the accepted one says enough
    const own = await newDoc('A link lasts. Nobody else opens it.')
    const first = await replace(P.commenter, own, 'Nobody else', 'No other person')
    const second = await create(P.commenter, own, { kind: 'delete', anchor: { quote: { exact: ' Nobody else opens it.' } } })
    expect((await decide(P.owner, second.body.id, 'accept')).status).toBe(200)
    expect(await statusOf(first.body.id)).toBe('outdated')
    expect(await told(own)).toEqual([[P.commenter.userId, 'accepted', 1, second.body.id]])

    // one call that accepts one of an author and takes another one of theirs away: two notices, not one; the decider's own tells nobody
    const many = await newDoc('Price ten. A link lasts. Nobody else opens it.')
    const price = await replace(P.commenter, many, 'ten', 'twelve')
    const theirs = await replace(P.commenter, many, 'Nobody', 'No one')
    const mine = await replace(P.owner, many, 'opens', 'reads')
    const cut = await create(P.editor, many, { kind: 'delete', anchor: { quote: { exact: ' Nobody else opens it.' } } })
    expect((await bulk(P.owner, many, { decision: 'accept', ids: [price.body.id, cut.body.id] })).body.decided).toHaveLength(2)
    expect([await statusOf(theirs.body.id), await statusOf(mine.body.id)]).toEqual(['outdated', 'outdated'])
    const after = await told(many)
    expect(after).toEqual(expect.arrayContaining([
      [P.commenter.userId, 'accepted', 1, price.body.id],
      [P.commenter.userId, 'overtaken', 1, theirs.body.id],
      [P.editor.userId, 'accepted', 1, cut.body.id],
    ]))
    expect(after).toHaveLength(3)
  })

  test('a rejection with a reason says that there is one, and never the reason; a blank one, and an accepted one with a note, do not', async () => {
    const doc = await newDoc('Reason one. Reason two. Reason three.')
    const [one, two, three] = [
      await create(P.commenter, doc, { kind: 'replace', anchor: { quote: { exact: 'one' } }, text: 'eins' }),
      await create(P.commenter, doc, { kind: 'replace', anchor: { quote: { exact: 'two' } }, text: 'zwei' }),
      await create(P.commenter, doc, { kind: 'replace', anchor: { quote: { exact: 'three' } }, text: 'drei' }),
    ]
    const reason = 'Legal wants the word as it is.\nAsk again in May.'
    const rejected = await decide(P.owner, one.body.id, 'reject', { note: reason })
    expect(rejected.body).toMatchObject({ status: 'rejected', decisionNote: reason })
    await decide(P.owner, two.body.id, 'reject', { note: '  ' })
    await decide(P.owner, three.body.id, 'accept', { note: 'Agreed' })
    const rows = await notificationsOf('specs.suggestion.decided', doc.id)
    expect(rows.map((n) => [n.payload.suggestionId, n.payload.decision, n.payload.hasReason])).toEqual([
      [one.body.id, 'rejected', true],
      [two.body.id, 'rejected', undefined],
      [three.body.id, 'accepted', undefined],
    ])
    const outbox = JSON.stringify(await w.t.admin`select data from email_outbox where template = 'specs.suggestion.decided' and data::text like ${`%${doc.id}%`}`)
    expect(JSON.stringify(rows) + outbox).not.toContain('Legal')
    // whoever suggested it reads the reason with it
    expect((await w.call(P.commenter, 'GET', onePath(one.body.id))).body.decisionNote).toBe(reason)
  })

  test('people who may decide are told of an agent’s suggestions once per document in 10 minutes; Commenters and Viewers are not', async () => {
    const doc = await newDoc(items(4).join(' '))
    for (const i of [0, 1, 2]) await createSuggestion(agentEnv(), agentOf('run_notify'), A, doc.id, { kind: 'delete', anchor: { quote: { exact: `Item 00${i}.` } } })
    const rows = await notificationsOf('specs.suggestion.proposed', doc.id)
    const told = rows.map((r) => r.userId)
    expect(new Set(told).size).toBe(told.length)
    expect(told).toEqual(expect.arrayContaining([P.editor.userId, P.editor2.userId]))
    for (const nobody of [P.owner, P.commenter, P.viewer, P.outsider]) expect(told).not.toContain(nobody.userId)
    expect(rows[0]!.payload).toMatchObject({ source: 'agent', reason: 'proposed', documentId: doc.id })
    // the next window: told again
    w.clock.now += 10 * 60_000
    await createSuggestion(agentEnv(), agentOf('run_notify'), A, doc.id, { kind: 'delete', anchor: { quote: { exact: 'Item 003.' } } })
    expect(await notificationsOf('specs.suggestion.proposed', doc.id)).toHaveLength(rows.length * 2)
  })

  test('END-5: whom they go to is asked for in one go, and leaves out nobody who may decide, in an open project and in a closed one', async () => {
    const doc = await newDoc('A text with a word in it.')
    const members = ((await w.t.admin`select user_id::text as id from memberships where org_id = ${A}`) as Array<{ id: string }>).map((m) => m.id)
    expect(members.length).toBeGreaterThan(5)
    const [{ id: projectId, visibility }] = (await w.t.admin`select p.id, p.visibility from spec_projects p join spec_documents d on d.project_id = p.id where d.id = ${doc.id}`) as [{ id: string; visibility: string }]
    try {
      for (const now of ['organisation', 'private']) {
        await w.t.admin`update spec_projects set visibility = ${now} where id = ${projectId}`
        const { told, may } = await w.t.db.withOrg(A, async (tx) => {
          const may: string[] = []
          for (const userId of members) if ((await w.deps.authorizer.check(tx, { kind: 'user', userId, sessionId: '' } as never, 'specs.suggestion.decide', { orgId: A, resource: { type: 'spec_document', id: doc.id, orgId: A } })).allow) may.push(userId)
          return { told: await peopleToTell(tx, projectId, 'suggestion.decide'), may }
        })
        expect(may.length).toBeGreaterThan(2)
        expect(may.length).toBeLessThan(members.length)
        expect([now, told.toSorted()]).toEqual([now, may.toSorted()])
      }
    } finally {
      await w.t.admin`update spec_projects set visibility = ${visibility} where id = ${projectId}`
    }
  })

  test('the email about them goes out ten minutes later, and not once every one of them was decided (QAL-1)', async () => {
    const mailbox = new MemoryEmailProvider()
    const due = new Date(w.clock.now + 11 * 60_000)
    const send = () =>
      createEmailSender({
        db: w.t.db, provider: mailbox, authorizer: w.deps.authorizer, decryptForOrg: (tx, x, v) => w.deps.keys.decryptForOrg(tx, x, v), auditSink: w.deps.auditSink, log: w.deps.logger,
        from: 'Nexgile <no-reply@nexgile.test>', replyTo: null, publicUrl: w.config.publicUrl, maxPerMinute: 6000, now: () => due,
      }).run()
    const outcome = async (documentId: string) =>
      [...((await w.t.admin`select o.status, o.last_error as reason from email_outbox o join notifications n on n.id = any(o.notification_ids) where o.template = 'specs.suggestion.proposed' and n.payload ->> 'documentId' = ${documentId}`) as Array<{ status: string; reason: string | null }>)]
    const suggest = (documentId: string, exact: string) => createSuggestion(agentEnv(), agentOf('run_mail'), A, documentId, { kind: 'delete', anchor: { quote: { exact } } })
    const person: SuggestionActor = { userId: P.owner.userId, source: 'person' }
    await w.t.admin`update email_outbox set status = 'cancelled' where status = 'pending'`
    const [settled, open] = [await newDoc(items(3).join(' ')), await newDoc(items(3).join(' '))]
    for (const doc of [settled, open]) {
      const made = [await suggest(doc.id, 'Item 000.'), await suggest(doc.id, 'Item 001.')]
      await decideSuggestion(env, person, A, made[0]!.id, 'accept')
      if (doc === settled) await decideSuggestion(env, person, A, made[1]!.id, 'reject')
      // one of a colleague is no reason for the email about the agent's
      await createSuggestion(env, { userId: P.commenter.userId, source: 'person' }, A, doc.id, { kind: 'delete', anchor: { quote: { exact: 'Item 002.' } } })
    }
    await w.t.admin`update email_outbox set created_at = ${new Date(w.clock.now)} where status = 'pending'`
    // a person's first one that is dropped lets the others of its digest wait for the next run of the job
    for (let run = 0; run < 3; run++) await send()
    const [decided, waits] = [await outcome(settled.id), await outcome(open.id)]
    expect(decided.length).toBeGreaterThan(0)
    expect(new Set(decided.map((one) => `${one.status} ${one.reason}`))).toEqual(new Set(['cancelled suggestions_decided']))
    expect(waits.length).toBe(decided.length)
    expect(new Set(waits.map((one) => one.status))).toEqual(new Set(['sent']))
  })
})

describe('limits and pauses', () => {
  test('the 31st creation in a minute from one API token answers 429 with Retry-After; other tokens and MCP clients have their own minute (AC10)', async () => {
    const doc = await newDoc(items(40).join(' '))
    const token = `tok_${Bun.randomUUIDv7().slice(-12)}`
    const api: SuggestionActor = { userId: P.owner.userId, source: 'api', sourceRef: token, sourceDetails: { tokenId: token, tokenName: 'CI token' } }
    for (let i = 0; i < SUGGESTION_LIMITS.programPerMinute; i++) {
      await createSuggestion(env, api, A, doc.id, { kind: 'delete', anchor: { quote: { exact: `Item ${String(i).padStart(3, '0')}.` } } })
    }
    const refused = await createSuggestion(env, api, A, doc.id, { kind: 'delete', anchor: { quote: { exact: 'Item 030.' } } }).catch((e: unknown) => e)
    expect(refused).toMatchObject({ code: 'rate_limited', status: 429 })
    const seconds = Number((refused as { headers: Record<string, string> }).headers['Retry-After'])
    expect(seconds).toBeGreaterThanOrEqual(1)
    // the window slides: 30 creations right after it started count until 2 s (60 s / 30) into the next one
    expect(seconds).toBeLessThanOrEqual(62)
    expect(await statusCounts(doc.id)).toEqual({ pending: 30 })
    const other: SuggestionActor = { ...api, sourceRef: `${token}_2`, sourceDetails: { tokenId: `${token}_2`, tokenName: 'Other token' } }
    expect((await createSuggestion(env, other, A, doc.id, { kind: 'delete', anchor: { quote: { exact: 'Item 030.' } } })).source).toBe('api')
    const mcp: SuggestionActor = { userId: P.owner.userId, source: 'mcp', sourceRef: token, sourceDetails: { clientName: token, clientVersion: '1.0' } }
    expect((await createSuggestion(env, mcp, A, doc.id, { kind: 'delete', anchor: { quote: { exact: 'Item 031.' } } })).source).toBe('mcp')
    // after the time it was told, the token may again
    w.clock.now += seconds * 1000
    expect((await createSuggestion(env, api, A, doc.id, { kind: 'delete', anchor: { quote: { exact: 'Item 032.' } } })).sourceKey).toBe(`api:${token}`)
  })

  test('the 201st suggestion of one agent run in a document within an hour answers 429 suggestions_paused; deciders are told once; after the hour it may again (AC14)', async () => {
    const doc = await newDoc(items(205).join(' '))
    const elsewhere = await newDoc('Another document for the paused run.')
    const run = agentOf(`run_pause_${Bun.randomUUIDv7().slice(-8)}`)
    const quote = (i: number) => ({ quote: { exact: `Item ${String(i).padStart(3, '0')}.` } })
    for (let i = 0; i < SUGGESTION_LIMITS.perSourceHourly; i++) await createSuggestion(agentEnv(), run, A, doc.id, { kind: 'delete', anchor: quote(i) })
    const paused = w.deps.metrics.specsSuggestionsPaused.get({ source: 'agent' })
    const updates = await storedUpdates(doc.id)
    for (const attempt of [1, 2, 3]) {
      const refused = await createSuggestion(agentEnv(), run, A, doc.id, { kind: 'delete', anchor: quote(200) }).catch((e: unknown) => e)
      expect({ attempt, refused }).toMatchObject({ attempt, refused: { code: 'suggestions_paused', status: 429, headers: { 'Retry-After': '3600' } } })
    }
    expect(await statusCounts(doc.id)).toEqual({ pending: 200 })
    expect(await storedUpdates(doc.id)).toBe(updates)
    expect(w.deps.metrics.specsSuggestionsPaused.get({ source: 'agent' })).toBe(paused + 3)
    // one pause notification for each person who may decide (the person the run acts for is not told of their own run)
    const notes = (await notificationsOf('specs.suggestion.proposed', doc.id)).filter((n) => n.payload.reason === 'paused')
    const told = notes.map((n) => n.userId)
    expect(new Set(told).size).toBe(told.length)
    expect(told).toEqual(expect.arrayContaining([P.editor.userId, P.editor2.userId]))
    for (const nobody of [P.owner, P.commenter, P.viewer]) expect(told).not.toContain(nobody.userId)
    expect(await scalar(w.t.admin`select count(*)::int as n from spec_suggestions where id = ${String(notes[0]!.payload.suggestionId)} and document_id = ${doc.id}`)).toBe(1)
    // the log line names the source by a digest only
    const logged = [...w.lines, ...app.lines].filter((l) => l.includes('specs.suggestion.paused') && l.includes(doc.id))
    expect(logged.length).toBe(3)
    for (const l of logged) expect(l.includes(run.sourceRef!)).toBe(false)
    // other runs here, and this run elsewhere, are not paused
    expect((await createSuggestion(agentEnv(), agentOf('run_pause_other'), A, doc.id, { kind: 'delete', anchor: quote(201) })).status).toBe('pending')
    expect((await createSuggestion(agentEnv(), run, A, elsewhere.id, { kind: 'delete', anchor: { quote: { exact: 'Another' } } })).status).toBe('pending')
    // an hour after its suggestions, the run may suggest here again (this environment's clock only)
    const later: SuggestionsEnv = { ...agentEnv(), now: () => w.clock.now + PAUSE_WINDOW_MS + 1000 }
    expect((await createSuggestion(later, run, A, doc.id, { kind: 'delete', anchor: quote(202) })).status).toBe('pending')
  }, 120_000)
})

describe('500 pending suggestions', () => {
  test('creating with up to 500 pending is fast (p95 under 300 ms); the 501st answers 422 limit_reached; register too (AC16, E4)', async () => {
    const doc = await newDoc(items(SUGGESTION_LIMITS.pendingPerDocument + 1).join('\n\n'))
    big = doc
    const quote = (i: number) => ({ quote: { exact: `Item ${String(i).padStart(3, '0')}.` } })
    const commenter: SuggestionActor = { userId: P.commenter.userId, source: 'person' }
    for (let i = 0; i < 450; i++) await createSuggestion(env, commenter, A, doc.id, { kind: 'replace', anchor: quote(i), text: `Point ${i}.` })
    // the last 50 over HTTP, timed (a fresh minute for the person's rate limit)
    w.clock.now += 61_000
    const times: number[] = []
    for (let i = 450; i < 500; i++) {
      const started = performance.now()
      const res = await create(P.editor2, doc, { kind: 'replace', anchor: quote(i), text: `Point ${i}.` })
      times.push(performance.now() - started)
      expect(res.status).toBe(201)
    }
    measured.createP95 = p95(times)
    expect(measured.createP95).toBeLessThan(300)
    const full = await create(P.editor2, doc, { kind: 'replace', anchor: quote(500), text: 'Point 500.' })
    expect(full.status).toBe(422)
    expect(full.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'pending_suggestions', max: 500 } })
    const registered = await w.call(P.editor, 'POST', `${listPath(doc.id)}/register`, { id: Bun.randomUUIDv7(), kind: 'insert', anchor: quote(500) })
    expect(registered.status).toBe(422)
    expect(await statusCounts(doc.id)).toEqual({ pending: 500 })
  }, 180_000)

  test('a bulk accept of 500 whose persistence step loses its connection leaves all 500 pending; the retry accepts all 500 once, in under 2 s (AC15, E4)', async () => {
    const doc = big!
    const reader = await connect(P.viewer, doc)
    await until(() => marksIn(reader, doc.kind).size === 500, 'all 500 seen', 20_000)
    const before = await markdownOf(doc.id)
    const updates = await storedUpdates(doc.id)
    const applyFailures = w.deps.metrics.specsSuggestionsApplyFailures.get()
    fault.persist = true
    const failed = await bulk(P.owner, doc, { decision: 'accept' }).finally(() => proxy.up())
    expect(failed.status).toBe(503)
    expect(failed.body.error.code).toBe('unavailable')
    expect(fault.persist).toBe(false)
    expect(w.deps.metrics.specsSuggestionsApplyFailures.get()).toBe(applyFailures + 1)
    expect(await statusCounts(doc.id)).toEqual({ pending: 500 })
    expect(await storedUpdates(doc.id)).toBe(updates)
    expect(await markdownOf(doc.id)).toBe(before)
    await tick(200)
    expect(marksIn(reader, doc.kind).size).toBe(500)
    // the retry after the fault: all 500 at once, timed
    let took = 0
    await until(async () => {
      const started = performance.now()
      const again = await bulk(P.owner, doc, { decision: 'accept' })
      if (again.status === 503) return false
      took = performance.now() - started
      expect(again.status).toBe(200)
      expect({ decided: again.body.decided.length, skipped: again.body.skipped }).toEqual({ decided: 500, skipped: [] })
      return true
    }, 'the retry accepted', 30_000)
    measured.bulkAcceptMs = took
    expect(took).toBeLessThan(2000)
    expect(await statusCounts(doc.id)).toEqual({ accepted: 500 })
    expect(await storedUpdates(doc.id)).toBe(updates + 1)
    const after = await markdownOf(doc.id)
    for (const i of [0, 249, 499]) expect(after).toContain(`Point ${i}.`)
    expect(after).toContain('Item 500.')
    expect(after).not.toContain('Item 499.')
    expect(await scalar(w.t.admin`select count(*)::int as n from spec_activity where object_type = 'spec_suggestion' and verb = 'specs.suggestion.accepted' and data->>'document_id' = ${doc.id}`)).toBe(500)
    // each author is told once, with their count
    const told = (await notificationsOf('specs.suggestion.decided', doc.id)).map((n) => [n.userId, n.payload.count])
    expect(told.sort()).toEqual(
      [
        [P.commenter.userId, 450],
        [P.editor2.userId, 50],
      ].sort(),
    )
    await until(() => marksIn(reader, doc.kind).size === 0, 'the reader has the accepted text', 20_000)
    console.log(`[SPC-04 E4] create p95 with up to 500 pending: ${measured.createP95?.toFixed(1)} ms; bulk accept of 500: ${measured.bulkAcceptMs?.toFixed(1)} ms`)
  }, 180_000)
})

let big: Doc | null = null
const measured: { createP95?: number; bulkAcceptMs?: number } = {}

describe('two instances', () => {
  let db2: Db
  let app2: WorldApp
  let servers2: RunningServers
  let service2: CollabService
  let wsBase2 = ''

  beforeAll(async () => {
    db2 = await createDb({ url: w.t.url, env: 'test', poolMax: 6 })
    app2 = w.app({ config: { port: 0, internalPort: 0 } })
    const webSockets = new WebSocketRouteRegistry()
    service2 = await startCollab({ db: db2, config: config(), logger: app2.deps.logger, authenticator: app2.deps.authenticator, audit: app2.deps.auditSink, now: () => w.clock.now, webSockets, flags: w.deps.flags })
    // applyServerChange of this process stays instance one's
    setActiveCollabService(service)
    servers2 = startServers({ deps: app2.deps, publicApp: app2.publicApp, internalApp: app2.internalApp, webSockets })
    wsBase2 = `ws://127.0.0.1:${servers2.public.port}`
  }, 60_000)

  afterAll(async () => {
    await service2?.close()
    servers2?.forceClose()
    await db2?.close()
  })

  test('a suggestion made on one instance is seen by a reader on the other; accepted on the other, the first instance’s reader has the text (C33)', async () => {
    const doc = await newDoc('Two instances share this text.')
    const one = await connect(P.viewer, doc)
    const two = createCollabProvider({
      documentId: doc.id,
      doc: new Y.Doc(),
      kind: doc.kind,
      getTicket: () => ticketFor(P.editor, doc.id),
      createSocket: (url) => new WebSocket(url.replace('ws://localhost:8080', wsBase2), { headers: { origin: ORIGIN, cookie: P.editor.cookie } } as unknown as string[]) as unknown as CollabSocket,
      backoff: { minMs: 50, maxMs: 200 },
    })
    providers.push(two)
    await until(() => two.status() === 'synced', 'synced on instance two')
    expect(await service2.roomOf(doc.id)).not.toBeNull()
    const made = await create(P.commenter, doc, { kind: 'replace', anchor: { quote: { exact: 'share' } }, text: 'keep' })
    expect(made.status).toBe(201)
    await until(() => marksIn(two, doc.kind).get(made.body.id)?.inserted === 'keep', 'seen on instance two', 3000)
    const onTwo: SuggestionsEnv = { ...env, applyServerChange: service2.applyServerChange.bind(service2) as typeof applyServerChange }
    const owner: SuggestionActor = { userId: P.owner.userId, source: 'person' }
    expect((await decideSuggestion(onTwo, owner, A, made.body.id, 'accept')).status).toBe('accepted')
    await until(() => yjsAdapter.toMarkdown(one.doc(), doc.kind).includes('Two instances keep this text.') && marksIn(one, doc.kind).size === 0, 'accepted on instance one', 3000)
    await until(() => marksIn(two, doc.kind).size === 0, 'accepted on instance two', 3000)
    expect(await markdownOf(doc.id)).toContain('Two instances keep this text.')
  })
})

describe('listing', () => {
  test('order=desc lists newest first, page by page, with the same records as the default order', async () => {
    const doc = await newDoc(items(5).join(' '))
    const made: string[] = []
    for (let i = 0; i < 5; i++) {
      w.clock.now += 1000
      made.push((await create(P.commenter, doc, { kind: 'delete', anchor: { quote: { exact: `Item ${String(i).padStart(3, '0')}.` } } })).body.id)
    }
    for (const id of made.slice(0, 3)) expect((await decide(P.owner, id, 'reject')).status).toBe(200)
    const pages: string[] = []
    let cursor: string | null = null
    do {
      const res = await w.call(P.viewer, 'GET', `${listPath(doc.id)}?status=decided&limit=2&order=desc${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
      expect(res.status).toBe(200)
      const page = SuggestionList.parse(res.body)
      pages.push(...page.items.map((s) => s.id))
      cursor = page.nextCursor
    } while (cursor)
    expect(pages).toEqual(made.slice(0, 3).reverse())
    const asc = SuggestionList.parse((await w.call(P.viewer, 'GET', `${listPath(doc.id)}?status=all`)).body).items.map((s) => s.id)
    expect(asc).toEqual(made)
    expect((await w.call(P.viewer, 'GET', `${listPath(doc.id)}?order=sideways`)).status).toBe(400)
  })
})

describe('editing alongside, and what is deleted', () => {
  test('accept and reject while an Editor types in the same paragraph keep both; every copy ends the same (C1)', async () => {
    const doc = await newDoc('Shared line with old text inside and spare words here.')
    const editor = await connect(P.editor, doc)
    const reader = await connect(P.viewer, doc)
    const accepted = await create(P.commenter, doc, { kind: 'replace', anchor: { quote: { exact: 'old text' } }, text: kept('fresh text') })
    const rejected = await create(P.commenter, doc, { kind: 'delete', anchor: { quote: { exact: ' spare words' } } })
    expect([accepted.status, rejected.status]).toEqual([201, 201])
    await until(() => marksIn(editor, doc.kind).size === 2, 'the editor has both marks')
    // the Editor types at the end of the paragraph while each decision is on its way
    const typeAfter = (exact: string, words: string) => {
      const range = yjsAdapter.findQuote(editor.doc(), doc.kind, { exact, prefix: '', suffix: '' })
      yjsAdapter.edit(editor.doc(), doc.kind, (tr) => tr.insertText(words, range.to!), 'editor')
    }
    const [one] = await Promise.all([decide(P.owner, accepted.body.id, 'accept'), tick(1).then(() => typeAfter('here.', ' Typed first.'))])
    const [two] = await Promise.all([decide(P.owner, rejected.body.id, 'reject'), tick(1).then(() => typeAfter('Typed first.', ' Typed second.'))])
    expect([one.status, two.status]).toEqual([200, 200])
    const expected = 'Shared line with fresh text inside and spare words here. Typed first. Typed second.'
    await until(async () => (await markdownOf(doc.id)).includes(expected), 'the stored Markdown has both decisions and the typing')
    for (const p of [editor, reader]) {
      await until(() => yjsAdapter.toMarkdown(p.doc(), doc.kind).includes(expected) && marksIn(p, doc.kind).size === 0, 'every copy ends the same')
    }
    expect(yjsAdapter.toMarkdown(editor.doc(), doc.kind)).toBe(yjsAdapter.toMarkdown(reader.doc(), doc.kind))
  })

  test('a deleted person leaves their suggestions with no author or decider; a removed document takes its suggestions with it (C30)', async () => {
    const doc = await newDoc('Gone people and gone documents.')
    const made = await create(P.commenter, doc, { kind: 'delete', anchor: { quote: { exact: ' and gone documents' } } })
    expect(made.status).toBe(201)
    expect((await decide(P.owner, made.body.id, 'reject')).status).toBe(200)
    // a person who is then deleted (a row of their own, so the world's people stay)
    const gone = Bun.randomUUIDv7()
    await w.t.admin`insert into users (id, display_name) values (${gone}, 'Leaving Person')`
    await w.t.admin`update spec_suggestions set author_user_id = ${gone}, decided_by = ${gone} where id = ${made.body.id}`
    await w.t.admin`delete from users where id = ${gone}`
    const after = await w.call(P.viewer, 'GET', onePath(made.body.id))
    expect(after.status).toBe(200)
    expect(Suggestion.parse(after.body)).toMatchObject({ authorUserId: null, authorName: null, decidedBy: null, decidedByName: null, status: 'rejected' })
    // the document's row removed (as a purge does): its suggestions go with it
    const pendingOne = await create(P.commenter, doc, { kind: 'delete', anchor: { quote: { exact: 'Gone ' } } })
    expect(pendingOne.status).toBe(201)
    await w.t.admin`delete from spec_documents where id = ${doc.id}`
    expect(await scalar(w.t.admin`select count(*)::int as n from spec_suggestions where document_id = ${doc.id}`)).toBe(0)
  })
})

describe("EDT-2: the documents with pending suggestions (the review bar's Next document)", () => {
  interface Listed {
    documentId: string
    specSlug: string | null
    kind: string
    name: string | null
    title: string
    locked: boolean
    pending: number
  }
  const CHAT = '018f3c1e-7b2a-7c00-9a00-00000000c0a1'
  const OTHER_CHAT = '018f3c1e-7b2a-7c00-9a00-00000000c0a2'
  const DRIFT = '018f3c1e-7b2a-7c00-9a00-00000000d0a1'
  let review = ''
  const docs = {} as Record<'s1Requirements' | 's1Design' | 's1Tasks' | 's2Design' | 'tech', string>
  let s2 = ''
  let chatThread = ''
  const pendingPath = (query = '', project = review, orgId = A) => `/api/v1/orgs/${orgId}/spec-projects/${project}/pending-suggestions${query ? `?${query}` : ''}`
  const list = async (query = '', who: Person = P.viewer) => {
    const res = await w.call(who, 'GET', pendingPath(query))
    expect(res.status).toBe(200)
    return res.body as { documents: Listed[]; total: number; place: { position: number; documents: number } | null; waiting: { documents: number; suggestions: number } }
  }
  const ids = (r: { documents: Listed[] }) => r.documents.map((d) => d.documentId)
  const chatAgent: SuggestionActor = { userId: P.owner?.userId ?? '', source: 'agent', sourceRef: `chat:${CHAT}`, sourceDetails: { agentChatId: CHAT, model: 'test-model' } }
  const step = () => (w.clock.now += 1000)

  beforeAll(async () => {
    const actor = { userId: P.owner.userId, source: 'person' as const }
    chatAgent.userId = P.owner.userId
    // a project of its own, so the order is the one these tests make
    const made = await w.t.db.withOrg(
      A,
      async (tx) => {
        const project = await createProject(tx, sctx, actor, { name: 'Review', key: 'REV', description: 'EDT-2', visibility: 'private' })
        await putMember(tx, sctx, actor, project.id, P.viewer.userId, 'viewer')
        await putMember(tx, sctx, actor, project.id, P.commenter.userId, 'commenter')
        await putMember(tx, sctx, actor, project.id, P.editor.userId, 'editor')
        const one = await createSpec(tx, sctx, actor, project.id, { name: 'Review one', type: 'feature', description: 'EDT-2', markdown: { requirements: '# Requirements\n\nFirst requirement line.\n', design: '# Design\n\nFirst design line.\n', tasks: '# Tasks\n\n- [ ] First task line\n' } })
        step()
        const two = await createSpec(tx, sctx, actor, project.id, { name: 'Review two', type: 'feature', description: 'EDT-2', markdown: { design: '# Design\n\nSecond design line with words.\n' } })
        const tech = await createProjectDoc(tx, sctx, actor, project.id, { kind: 'steering', name: 'tech', title: 'Tech review' })
        return { project: project.id, one, two, tech }
      },
      { userId: P.owner.userId },
    )
    review = made.project
    const byKind = (m: typeof made.one, kind: string) => m.documents.find((d) => d.kind === kind)!.id
    docs.s1Requirements = byKind(made.one, 'requirements')
    docs.s1Design = byKind(made.one, 'design')
    docs.s1Tasks = byKind(made.one, 'tasks')
    docs.s2Design = byKind(made.two, 'design')
    docs.tech = made.tech.id
    s2 = made.two.spec.id
    const techWord = /^#\s+(.+)$/m.exec(made.tech.markdown)?.[1]?.trim() ?? 'Tech review'
    const doc = (id: string, kind: SpecDocumentKind): Doc => ({ id, kind, specId: '' })
    const comments = commentsEnv(w.deps)
    // the chat comments in the second spec's design first (its first change there), then the suggestions
    step()
    const thread = await createThread(comments, chatAgent, A, docs.s2Design, { anchor: { type: 'document' }, body: 'A note from the chat' })
    chatThread = thread.comments[0]!.id
    step()
    await createSuggestion(agentEnv(), agentOf('run_review'), A, docs.s1Requirements, { kind: 'replace', anchor: { quote: { exact: 'First' } }, text: 'Primary' })
    step()
    const drift: SuggestionActor = { userId: P.owner.userId, source: 'automation', sourceRef: `drift:${DRIFT}`, sourceDetails: { driftCheckId: DRIFT, prNumber: '12', automationName: 'Drift check' } }
    await createSuggestion(agentEnv(), drift, A, docs.s1Requirements, { kind: 'delete', anchor: { quote: { exact: ' line' } } })
    step()
    expect((await create(P.commenter, doc(docs.s1Tasks, 'tasks'), { kind: 'insert', anchor: { quote: { exact: 'task' } }, text: ' review' })).status).toBe(201)
    step()
    const mcp: SuggestionActor = { userId: P.editor.userId, source: 'mcp', sourceRef: 'Review client', sourceDetails: { clientName: 'Review client' } }
    await createSuggestion(env, mcp, A, docs.tech, { kind: 'insert', anchor: { quote: { exact: techWord } }, text: ' (mcp)' })
    step()
    await createSuggestion(agentEnv(), chatAgent, A, docs.tech, { kind: 'insert', anchor: { quote: { exact: techWord } }, text: ' (chat)', baseRevision: undefined })
    step()
    await createSuggestion(agentEnv(), chatAgent, A, docs.s2Design, { kind: 'replace', anchor: { quote: { exact: 'Second' } }, text: '2nd' })
    await createSuggestion(agentEnv(), chatAgent, A, docs.s2Design, { kind: 'delete', anchor: { quote: { exact: ' with words' } } })
    step()
    // decided ones do not count: the first spec's design has none pending
    const rejected = await create(P.commenter, doc(docs.s1Design, 'design'), { kind: 'delete', anchor: { quote: { exact: 'First ' } } })
    expect((await decide(P.owner, rejected.body.id, 'reject')).status).toBe(200)
  })

  test("the project's order: its specs oldest first, each one's documents in workflow order, then its own documents; with counts (AC3)", async () => {
    const all = await list()
    expect(all.total).toBe(4)
    expect(all.documents.map((d) => ({ id: d.documentId, pending: d.pending }))).toEqual([
      { id: docs.s1Requirements, pending: 2 },
      { id: docs.s1Tasks, pending: 1 },
      { id: docs.s2Design, pending: 2 },
      { id: docs.tech, pending: 2 },
    ])
    expect(all.documents[0]).toMatchObject({ specSlug: expect.any(String), kind: 'requirements', name: null, title: 'Requirements', locked: false })
    expect(all.documents[3]).toMatchObject({ specSlug: null, specName: null, kind: 'steering', name: 'tech', title: 'Tech review' })
  })

  test('after the document open now: the ones after it, then from the start; it is left out, also from the total', async () => {
    // the open document has none pending: the next after it in the order
    expect(ids(await list(`after=${docs.s1Design}`))).toEqual([docs.s1Tasks, docs.s2Design, docs.tech, docs.s1Requirements])
    const fromS2 = await list(`after=${docs.s2Design}`)
    expect({ ids: ids(fromS2), total: fromS2.total }).toEqual({ ids: [docs.tech, docs.s1Requirements, docs.s1Tasks], total: 3 })
    // the last wraps to the first
    expect(ids(await list(`after=${docs.tech}`))).toEqual([docs.s1Requirements, docs.s1Tasks, docs.s2Design])
    // limit: the next one alone, and how many there are
    const one = await list(`after=${docs.s2Design}&limit=1`)
    expect({ ids: ids(one), total: one.total }).toEqual({ ids: [docs.tech], total: 3 })
    // what one decision on all of them would take counts the open one and those past the limit too
    expect([one.waiting, (await list()).waiting]).toEqual([{ documents: 4, suggestions: 7 }, { documents: 4, suggestions: 7 }])
    expect((await list(`author=${P.commenter.userId}&after=${docs.s1Tasks}`)).waiting).toEqual({ documents: 1, suggestions: 1 })
    // a document of another project, or none: from the start
    const elsewhere = await newDoc('Another project')
    expect(ids(await list(`after=${elsewhere.id}`))).toEqual([docs.s1Requirements, docs.s1Tasks, docs.s2Design, docs.tech])
    expect(ids(await list(`after=${crypto.randomUUID()}`))).toEqual([docs.s1Requirements, docs.s1Tasks, docs.s2Design, docs.tech])
  })

  test('the filter of the bar: a source, an author, a drift check, both together; nothing matches is an empty list', async () => {
    const agent = await list('source=agent')
    expect(agent.documents.map((d) => [d.documentId, d.pending])).toEqual([
      [docs.s1Requirements, 1],
      [docs.s2Design, 2],
      [docs.tech, 1],
    ])
    expect(ids(await list('source=automation'))).toEqual([docs.s1Requirements])
    expect(ids(await list(`drift=${DRIFT}`))).toEqual([docs.s1Requirements])
    expect(ids(await list(`author=${P.commenter.userId}`))).toEqual([docs.s1Tasks])
    expect(ids(await list(`author=${P.editor.userId}&source=mcp`))).toEqual([docs.tech])
    expect(ids(await list(`author=${P.editor.userId}&source=agent`))).toEqual([])
    expect(await list(`drift=${crypto.randomUUID()}`)).toEqual({ documents: [], total: 0, place: null, waiting: { documents: 0, suggestions: 0 } })
    expect(ids(await list(`source=agent&after=${docs.s2Design}`))).toEqual([docs.tech, docs.s1Requirements])
  })

  test("an agent chat's documents in the chat's order (the first it changed first, a comment too), as its Agent changes box lists them", async () => {
    const chat = await list(`chat=${CHAT}`)
    // the chat commented in the second spec's design before it suggested in the steering document
    expect(chat.documents.map((d) => [d.documentId, d.pending])).toEqual([
      [docs.s2Design, 2],
      [docs.tech, 1],
    ])
    expect(ids(await list(`chat=${CHAT}&after=${docs.s2Design}`))).toEqual([docs.tech])
    expect(ids(await list(`chat=${CHAT}&after=${docs.tech}`))).toEqual([docs.s2Design])
    // the upper-case id is the same chat
    expect(ids(await list(`chat=${CHAT.toUpperCase()}`))).toEqual([docs.s2Design, docs.tech])
    // a document the chat never changed: from the chat's first
    expect(ids(await list(`chat=${CHAT}&after=${docs.s1Tasks}`))).toEqual([docs.s2Design, docs.tech])
    expect(await list(`chat=${OTHER_CHAT}`)).toEqual({ documents: [], total: 0, place: null, waiting: { documents: 0, suggestions: 0 } })
    // with its comment deleted, the steering document was changed first
    await deleteComment(commentsEnv(w.deps), chatAgent, A, chatThread)
    expect(ids(await list(`chat=${CHAT}`))).toEqual([docs.tech, docs.s2Design])
  })

  test('LIV-5: which one of them the open document is; without a chat only those where something waits, and itself', async () => {
    const place = async (query: string) => (await list(query)).place
    expect(await place('')).toBeNull()
    // the order: the first spec's requirements, its tasks, the second spec's design, the steering document
    expect(await place(`after=${docs.s1Requirements}`)).toEqual({ position: 1, documents: 4 })
    expect(await place(`after=${docs.tech}&limit=1`)).toEqual({ position: 4, documents: 4 })
    // nothing waits in the first spec's design: it is counted while it is open
    expect(await place(`after=${docs.s1Design}`)).toEqual({ position: 2, documents: 5 })
    // under a filter, only what it lets through
    expect(await place(`author=${P.commenter.userId}&after=${docs.s1Tasks}`)).toEqual({ position: 1, documents: 1 })
    expect(await place(`source=agent&after=${docs.s2Design}`)).toEqual({ position: 2, documents: 3 })
    // another project's document, and one that is not there, have no place
    expect(await place(`after=${(await newDoc('Another project')).id}`)).toBeNull()
    expect(await place(`after=${crypto.randomUUID()}`)).toBeNull()
  })

  test("LIV-5: of a chat every document it suggested in has its place, also once all is decided there; one it only commented in, or took everything back in, has none", async () => {
    const place = async (after: string) => (await list(`chat=${CHAT}&after=${after}`)).place
    // the steering document was changed first (the chat's comment in the design is deleted)
    expect([await place(docs.tech), await place(docs.s2Design)]).toEqual([{ position: 1, documents: 2 }, { position: 2, documents: 2 }])
    // it only commented here, and suggested nothing there
    const thread = await createThread(commentsEnv(w.deps), chatAgent, A, docs.s1Tasks, { anchor: { type: 'document' }, body: 'Another note' })
    expect([await place(docs.s1Tasks), await place(docs.s1Design), await place(docs.tech)]).toEqual([null, null, { position: 1, documents: 2 }])
    await deleteComment(commentsEnv(w.deps), chatAgent, A, thread.comments[0]!.id)

    const mine = (await w.t.admin`select id, status from spec_suggestions where document_id = ${docs.tech} and source_ref->>'agentChatId' = ${CHAT}`) as Array<{ id: string; status: string }>
    expect(mine).toHaveLength(1)
    const as = (status: string) => w.t.admin`update spec_suggestions set status = ${status}, decided_at = ${status === 'pending' ? null : new Date()} where id = ${mine[0]!.id}`
    for (const status of ['accepted', 'rejected']) {
      await as(status)
      const left = await list(`chat=${CHAT}&after=${docs.s2Design}`)
      expect({ status, ids: ids(left), total: left.total, place: left.place }).toEqual({ status, ids: [], total: 0, place: { position: 2, documents: 2 } })
      // and the next after the decided one is the other
      expect(ids(await list(`chat=${CHAT}&after=${docs.tech}`))).toEqual([docs.s2Design])
    }
    await as('withdrawn')
    expect([await place(docs.tech), await place(docs.s2Design)]).toEqual([null, { position: 1, documents: 1 }])
    await as('pending')
  })

  test('approved documents say so; a deleted spec or document leaves the list', async () => {
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${docs.s1Tasks}`
    expect((await list()).documents.find((d) => d.documentId === docs.s1Tasks)?.locked).toBe(true)
    await w.t.admin`update spec_documents set lock = 'none' where id = ${docs.s1Tasks}`
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${docs.tech}`
    expect(ids(await list())).toEqual([docs.s1Requirements, docs.s1Tasks, docs.s2Design])
    await w.t.admin`update spec_documents set deleted_at = null where id = ${docs.tech}`
    await w.t.db.withOrg(A, (tx) => deleteSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, s2), { userId: P.owner.userId })
    const left = await list()
    expect({ ids: ids(left), total: left.total }).toEqual({ ids: [docs.s1Requirements, docs.s1Tasks, docs.tech], total: 3 })
  })

  test('who may read it: every project role; another organisation and someone outside the project 404, signed out 401; a bad filter 400', async () => {
    for (const who of [P.owner, P.editor, P.commenter, P.viewer]) expect((await w.call(who, 'GET', pendingPath())).status).toBe(200)
    const notInProject = await w.signIn(`sug-review-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, notInProject, 'editor')
    expect((await w.call(notInProject, 'GET', pendingPath())).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', pendingPath())).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', pendingPath('', review, c.orgB.id))).status).toBe(404)
    expect((await w.call(null, 'GET', pendingPath())).status).toBe(401)
    for (const bad of ['source=robot', 'author=ann', 'chat=x', `after=${docs.tech}/..`, 'limit=0', 'limit=51', 'status=decided']) {
      const res = await w.call(P.viewer, 'GET', pendingPath(bad))
      expect({ bad, status: res.status, code: res.body?.error?.code }).toEqual({ bad, status: 400, code: 'validation_failed' })
    }
  })
})

describe('SYNC-4: a suggestion that answers a comment thread', () => {
  const threadsPath = (documentId: string, orgId = A) => `/api/v1/orgs/${orgId}/documents/${documentId}/comment-threads`
  /** A thread on `exact` by `who`, over HTTP: its id. */
  async function threadOn(doc: Doc, exact: string, body: string, who: Person = P.commenter): Promise<string> {
    const res = await w.call(who, 'POST', threadsPath(doc.id), { anchor: { type: 'quote', quote: { exact } }, body })
    expect({ status: res.status, error: res.body?.error }).toEqual({ status: 201, error: undefined })
    return res.body.id as string
  }
  const threadOf = async (id: string) =>
    ((await w.t.admin`select status, resolved_by::text as "resolvedBy" from spec_comment_threads where id = ${id}`) as Array<{ status: string; resolvedBy: string | null }>)[0]
  const commentsOf = async (id: string) =>
    (await w.t.admin`select author_user_id::text as author, source, body from spec_comments where thread_id = ${id} order by seq`) as Array<{ author: string | null; source: string; body: string }>
  const answering = (doc: Doc, thread: string, exact: string, text: string, who: Person = P.commenter) =>
    create(who, doc, { kind: 'replace', anchor: { quote: { exact } }, text, note: 'Matches the code', answersThreadId: thread })
  const refusal = (res: { status: number; body: { error?: { code: string; details?: unknown } } }) => ({ status: res.status, code: res.body?.error?.code, details: res.body?.error?.details })
  async function setFlag(on: boolean): Promise<void> {
    await changeFlag(
      w.t.db,
      'specs.suggestion_answers',
      (before) => {
        const { denyOrgs, enabled: _enabled, ...rest } = before ?? { enabled: true }
        const deny = (denyOrgs ?? []).filter((id) => id !== A)
        if (!on) deny.push(A)
        return { ...rest, enabled: true, ...(deny.length > 0 ? { denyOrgs: deny } : {}) }
      },
      { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `SYNC-4 test: specs.suggestion_answers ${on ? 'on' : 'off'}` },
    )
    await w.deps.flags.refresh()
  }

  test('two drift comments, two suggestions: accepting one resolves its thread with a note naming the suggestion; rejecting the other leaves its thread open (AC1, AC2)', async () => {
    const doc = await newDoc('Each client may make 60 requests a minute. A refusal says `Retry-After: 60`.')
    const rate = await threadOn(doc, '60 requests a minute', 'The code allows 120 requests a minute now.\n\nSource: commit 1a2b3c4, src/rate-limit.ts')
    const retry = await threadOn(doc, 'Retry-After: 60', 'The code waits 30 seconds now.\n\nSource: src/rate-limit.ts', P.editor2)
    const first = await answering(doc, rate, '60 requests', '120 requests')
    const second = await answering(doc, retry, 'Retry-After: 60', 'Retry-After: 30')
    expect([first.status, second.status]).toEqual([201, 201])
    // the record names the thread it answers, in the answer, GET and the list
    expect(Suggestion.parse(first.body).answersThreadId).toBe(rate)
    expect((await w.call(P.viewer, 'GET', onePath(first.body.id))).body.answersThreadId).toBe(rate)
    expect((await w.call(P.viewer, 'GET', listPath(doc.id))).body.items.map((i: { answersThreadId: string }) => i.answersThreadId)).toEqual([rate, retry])
    // creating it changes nothing in the thread
    expect(await threadOf(rate)).toEqual({ status: 'open', resolvedBy: null })
    expect(await commentsOf(rate)).toHaveLength(1)

    const accepted = await decide(P.editor, first.body.id, 'accept')
    expect(accepted.status).toBe(200)
    expect(accepted.body).toMatchObject({ status: 'accepted', answersThreadId: rate })
    expect(await markdownOf(doc.id)).toContain('Each client may make 120 requests a minute.')
    expect(await threadOf(rate)).toEqual({ status: 'resolved', resolvedBy: P.editor.userId })
    const notes = await commentsOf(rate)
    expect(notes).toHaveLength(2)
    expect(notes[1]).toEqual({ author: P.editor.userId, source: 'person', body: 'Resolved: the suggestion that answers this comment was accepted (replace “60 requests” with “120 requests”).' })
    // one reply and one resolve in the activity, by the person who accepted
    const verbs = (await w.t.admin`select verb, actor_user_id::text as actor from spec_activity where data->>'thread_id' = ${rate} order by id`) as Array<{ verb: string; actor: string }>
    expect(verbs.filter((v) => v.verb !== 'specs.comment.thread_created')).toEqual([
      { verb: 'specs.comment.replied', actor: P.editor.userId },
      { verb: 'specs.comment.resolved', actor: P.editor.userId },
    ])
    // the comment's starter is told it was resolved, as with a resolve by hand
    const told = await notificationsOf('specs.comment.resolved', doc.id)
    expect(told.map((n) => ({ userId: n.userId, threadId: n.payload.threadId }))).toEqual([{ userId: P.commenter.userId, threadId: rate }])

    const rejected = await decide(P.editor, second.body.id, 'reject')
    expect(rejected.status).toBe(200)
    expect(await threadOf(retry)).toEqual({ status: 'open', resolvedBy: null })
    // RVW-4: the thread says that its change was rejected, by whom
    expect((await commentsOf(retry)).slice(1)).toEqual([{ author: P.editor.userId, source: 'person', body: 'Still open: the suggestion that answers this comment was rejected (replace “Retry-After: 60” with “Retry-After: 30”).' }])
    // a withdrawn suggestion leaves its thread open too
    const third = await answering(doc, retry, 'Retry-After: 60', 'Retry-After: 45')
    expect((await decide(P.commenter, third.body.id, 'withdraw')).status).toBe(200)
    expect(await threadOf(retry)).toEqual({ status: 'open', resolvedBy: null })
  })

  test('a bulk accept resolves each thread its suggestions answer; a bulk reject resolves none', async () => {
    const doc = await newDoc('Bulk one. Bulk two. Bulk three.')
    const t1 = await threadOn(doc, 'one', 'Drift one.\n\nSource: a.ts')
    const t2 = await threadOn(doc, 'two', 'Drift two.\n\nSource: b.ts', P.editor2)
    const t3 = await threadOn(doc, 'three', 'Drift three.\n\nSource: c.ts', P.owner)
    const s1 = await answering(doc, t1, 'one', 'uno')
    const s2 = await answering(doc, t2, 'two', 'dos')
    const s3 = await answering(doc, t3, 'three', 'tres')
    const accepted = await bulk(P.owner, doc, { decision: 'accept', ids: [s1.body.id, s2.body.id] })
    expect(accepted.status).toBe(200)
    expect(accepted.body.decided.map((s: { answersThreadId: string }) => s.answersThreadId).sort()).toEqual([t1, t2].sort())
    expect({ t1: await threadOf(t1), t2: await threadOf(t2), t3: await threadOf(t3) }).toEqual({
      t1: { status: 'resolved', resolvedBy: P.owner.userId },
      t2: { status: 'resolved', resolvedBy: P.owner.userId },
      t3: { status: 'open', resolvedBy: null },
    })
    expect((await commentsOf(t2))[1]?.body).toBe('Resolved: the suggestion that answers this comment was accepted (replace “two” with “dos”).')
    expect((await bulk(P.owner, doc, { decision: 'reject', ids: [s3.body.id] })).status).toBe(200)
    expect(await threadOf(t3)).toEqual({ status: 'open', resolvedBy: null })
    expect((await commentsOf(t3)).map((n) => n.body)).toEqual(['Drift three.\n\nSource: c.ts', 'Still open: the suggestion that answers this comment was rejected (replace “three” with “tres”).'])
  })

  test('the thread must be an open thread of the same document: another document, a resolved thread, an unknown id, another organisation, not an id: 400 and nothing written', async () => {
    const doc = await newDoc('Only open threads here.')
    const other = await newDoc('Another document.')
    const elsewhere = await threadOn(other, 'Another', 'On the other document.')
    const done = await threadOn(doc, 'open', 'Resolved already.')
    expect((await w.call(P.commenter, 'POST', `/api/v1/orgs/${A}/comment-threads/${done}/resolve`, {})).status).toBe(200)
    // a thread of the other organisation, on its own project's document
    const B = c.orgB.id
    const bOwner = { userId: P.outsider.userId, source: 'person' as const }
    const bDoc = await w.t.db.withOrg(
      B,
      async (tx) => {
        const project = await createProject(tx, sctx, bOwner, { name: 'Other org drift', key: 'SUGD', description: 'SYNC-4', visibility: 'private' })
        const made = await createSpec(tx, sctx, bOwner, project.id, { name: 'B spec', type: 'feature', description: 'SYNC-4', markdown: { design: '# Design\n\nTheirs only.\n' } })
        return (made.documents.find((x) => x.kind === 'design') ?? made.documents[0]!).id
      },
      { userId: P.outsider.userId },
    )
    const theirs = await w.call(P.outsider, 'POST', threadsPath(bDoc, B), { anchor: { type: 'quote', quote: { exact: 'Theirs' } }, body: 'Not yours.' })
    expect(theirs.status).toBe(201)
    const cases: Array<[string, string, string]> = [
      ['another document', elsewhere, 'is not a comment thread of this document'],
      ['a resolved thread', done, 'is a resolved thread: only an open thread can be answered'],
      ['an unknown id', Bun.randomUUIDv7(), 'is not a comment thread of this document'],
      ['another organisation', theirs.body.id, 'is not a comment thread of this document'],
    ]
    for (const [what, thread, message] of cases) {
      const res = await answering(doc, thread, 'Only', 'Just')
      expect({ what, ...refusal(res) }).toEqual({ what, status: 400, code: 'validation_failed', details: [{ path: 'body.answersThreadId', message }] })
    }
    const notId = await answering(doc, 'not-an-id', 'Only', 'Just')
    expect({ status: notId.status, code: notId.body.error.code }).toEqual({ status: 400, code: 'validation_failed' })
    expect(JSON.stringify(notId.body.error.details)).toContain('answersThreadId')
    expect(await scalar(w.t.admin`select count(*)::int as n from spec_suggestions where document_id = ${doc.id}`)).toBe(0)
    // the other organisation's thread is as it was
    expect(await threadOf(theirs.body.id)).toEqual({ status: 'open', resolvedBy: null })
  })

  test('who may: a Viewer 403 and someone of another organisation 404 with a thread id; a Commenter may suggest it but not accept it', async () => {
    const doc = await newDoc('Roles decide this.')
    const thread = await threadOn(doc, 'Roles', 'Drift.\n\nSource: roles.ts')
    expect(refusal(await answering(doc, thread, 'Roles', 'People', P.viewer))).toMatchObject({ status: 403, code: 'forbidden' })
    expect((await answering(doc, thread, 'Roles', 'People', P.outsider)).status).toBe(404)
    expect((await w.call(null, 'POST', listPath(doc.id), { kind: 'replace', anchor: { quote: { exact: 'Roles' } }, text: 'People', answersThreadId: thread })).status).toBe(401)
    const mine = await answering(doc, thread, 'Roles', 'People')
    expect(mine.status).toBe(201)
    expect(refusal(await decide(P.commenter, mine.body.id, 'accept'))).toMatchObject({ status: 403, code: 'forbidden' })
    expect(refusal(await decide(P.viewer, mine.body.id, 'accept'))).toMatchObject({ status: 403, code: 'forbidden' })
    expect(await threadOf(thread)).toEqual({ status: 'open', resolvedBy: null })
    // an Editor, who is neither the thread's author nor a moderator of comments, resolves it by accepting
    expect((await decide(P.editor2, mine.body.id, 'accept')).status).toBe(200)
    expect(await threadOf(thread)).toEqual({ status: 'resolved', resolvedBy: P.editor2.userId })
  })

  test('a thread resolved by hand meanwhile, or by another suggestion, keeps its resolver and gets no second note; two accepts at once write one note', async () => {
    const doc = await newDoc('First drift. Second drift. Third drift.')
    const byHand = await threadOn(doc, 'First', 'Drift.\n\nSource: one.ts')
    const s = await answering(doc, byHand, 'First', 'Initial')
    expect((await w.call(P.commenter, 'POST', `/api/v1/orgs/${A}/comment-threads/${byHand}/resolve`, {})).status).toBe(200)
    expect((await decide(P.editor, s.body.id, 'accept')).status).toBe(200)
    expect(await threadOf(byHand)).toEqual({ status: 'resolved', resolvedBy: P.commenter.userId })
    expect(await commentsOf(byHand)).toHaveLength(1)
    // two suggestions for one thread: the first accepted resolves it; the second accepted adds nothing
    const shared = await threadOn(doc, 'Second', 'Drift.\n\nSource: two.ts')
    const a = await answering(doc, shared, 'Second', 'Next')
    const b = await answering(doc, shared, 'drift. Third', 'drift! Third')
    expect((await decide(P.editor, a.body.id, 'accept')).status).toBe(200)
    expect((await decide(P.owner, b.body.id, 'accept')).status).toBe(200)
    expect(await threadOf(shared)).toEqual({ status: 'resolved', resolvedBy: P.editor.userId })
    expect(await commentsOf(shared)).toHaveLength(2)
    // two people accepting the same suggestion at once: one 200, one 409, one note
    const race = await threadOn(doc, 'Third', 'Drift.\n\nSource: three.ts')
    const r = await answering(doc, race, 'Third', 'Last')
    const both = await Promise.all([decide(P.editor, r.body.id, 'accept'), decide(P.owner, r.body.id, 'accept')])
    expect(both.map((x) => x.status).sort()).toEqual([200, 409])
    expect(await threadOf(race)).toMatchObject({ status: 'resolved' })
    expect(await commentsOf(race)).toHaveLength(2)
  })

  test('a thread deleted meanwhile leaves the suggestion with no thread; accepting it then works and writes no comment', async () => {
    const doc = await newDoc('Deleted thread here.')
    const thread = await threadOn(doc, 'Deleted', 'Drift.\n\nSource: gone.ts')
    const s = await answering(doc, thread, 'Deleted', 'Removed')
    await w.t.admin`delete from spec_comment_threads where id = ${thread}`
    expect((await w.call(P.viewer, 'GET', onePath(s.body.id))).body.answersThreadId).toBeNull()
    const accepted = await decide(P.editor, s.body.id, 'accept')
    expect(accepted.status).toBe(200)
    expect(accepted.body).toMatchObject({ status: 'accepted', answersThreadId: null })
    expect(await scalar(w.t.admin`select count(*)::int as n from spec_comments where thread_id = ${thread}`)).toBe(0)
  })

  test('the kill switch: off, a thread id is refused 403 feature_disabled and a plain suggestion is not; one made before is accepted without resolving its thread', async () => {
    const doc = await newDoc('Kill switch one. Kill switch two.')
    const thread = await threadOn(doc, 'one', 'Drift.\n\nSource: ks.ts')
    const before = await answering(doc, thread, 'one', 'uno')
    expect(before.status).toBe(201)
    await setFlag(false)
    try {
      const refused = await answering(doc, thread, 'two', 'dos')
      expect(refusal(refused)).toEqual({ status: 403, code: 'feature_disabled', details: { flag: 'specs.suggestion_answers' } })
      expect((await create(P.commenter, doc, { kind: 'replace', anchor: { quote: { exact: 'two' } }, text: 'dos' })).status).toBe(201)
      expect((await decide(P.editor, before.body.id, 'accept')).status).toBe(200)
      expect(await threadOf(thread)).toEqual({ status: 'open', resolvedBy: null })
      expect(await commentsOf(thread)).toHaveLength(1)
    } finally {
      await setFlag(true)
    }
    // on again: a new answer to the still open thread resolves it when accepted
    const after = await answering(doc, thread, 'switch uno', 'switch eins')
    expect(after.status).toBe(201)
    expect((await decide(P.editor, after.body.id, 'accept')).status).toBe(200)
    expect(await threadOf(thread)).toEqual({ status: 'resolved', resolvedBy: P.editor.userId })
  })

  test('long texts in other scripts and emoji: the note quotes each text whitespace-collapsed and cut at 120 characters', async () => {
    const long = `${'日本語の説明 👩‍👩‍👧 '.repeat(20)}end`
    const doc = await newDoc('Short שלום text.')
    const thread = await threadOn(doc, 'שלום', 'Drift in another script.\n\nSource: i18n.ts')
    const s = await answering(doc, thread, 'שלום', long)
    expect((await decide(P.editor, s.body.id, 'accept')).status).toBe(200)
    const note = (await commentsOf(thread))[1]!.body
    expect(note).toBe(answeredNote({ kind: 'replace', beforeText: 'שלום', afterText: long }))
    expect(note.startsWith('Resolved: the suggestion that answers this comment was accepted (replace “שלום” with “日本語の説明 👩‍👩‍👧')).toBe(true)
    expect(note.endsWith('…”).')).toBe(true)
    // the note is a comment people see in the thread, over HTTP
    const listed = await w.call(P.viewer, 'GET', `${threadsPath(doc.id)}?status=resolved`)
    expect(listed.status).toBe(200)
    const shown = (listed.body.items as Array<{ id: string; comments: Array<{ body: string }> }>).find((t) => t.id === thread)
    expect(shown?.comments.map((c) => c.body)).toEqual(['Drift in another script.\n\nSource: i18n.ts', note])
  })
})
