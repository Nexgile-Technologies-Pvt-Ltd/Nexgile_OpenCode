/**
 * EDT-1.1 on PostgreSQL: an Ask the agent chat's changes across documents (`GET …/agent-chats/:chatId/changes`) and
 * one decision on all of them (`POST …/changes/decide`), through the routes of a real app, with SPC-02's co-editing
 * service applying the decisions.
 *
 * The chat's agent makes suggestions and comments as AGT-2's tools do (source `agent`, `sourceRef.agentChatId`); a
 * suggestion of another chat, an agent run's and a person's sit in the same documents and are never counted or decided.
 *
 * Covers the test plan of #719 for the routes: the counts per document (three documents, a project document, comments,
 * deleted comments and documents left out, the first changed first); accept all across the three, with a suggestion
 * someone typed in left pending and reported; reject of named documents and a name the chat did not change; a
 * Commenter's and a Viewer's refusal for each document with nothing changed; an approved document refused while the
 * others are decided, also through SPC-07's check for a person who may not reopen it; a document whose change cannot be
 * stored failing alone, its suggestions still pending; the counts following a decision made in a document's own panel;
 * another person's chat, another organisation and signed out.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { AgentChatChanges, DecideAgentChatChangesResult, type AgentChatChangedDocument } from '@nexgile/platform-client'
import { createCollabProvider, suggestionsIn, yjsAdapter, type CollabProvider, type CollabSocket, type CollabTicket, type SpecDocumentKind } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { SpecsCollabConfig } from '../../../config.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../../server.ts'
import { approvalsEnv, lockedDecisionCheck } from '../../approvals.ts'
import { specsCheckOf } from '../../authz.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { commentsEnv, createThread, deleteComment } from '../../comments.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { createSuggestion, decideSuggestion, registerLockedDecisionCheck, suggestionsEnv, withdrawOwn, type SuggestionActor, type SuggestionsEnv } from '../../suggestions.ts'
import { decideChatChanges } from '../changes.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let servers: RunningServers
let service: CollabService
let env: SuggestionsEnv
let sctx: SpecsContext
let A = ''
let B = ''
let wsBase = ''
let projectId = ''
const ORIGIN = new URL(BASE).origin
const P = {} as Record<'owner' | 'editor' | 'editor2' | 'commenter' | 'viewer' | 'outsider', Person>

const collabConfig = (): SpecsCollabConfig => ({
  ...app.config.specsCollab,
  allowedOrigins: [ORIGIN],
  groupCommitMs: 20,
  roomUnloadMs: 200,
  materializeDebounceMs: 50,
  materializeMaxMs: 300,
  versionsAutoIdleSeconds: 3600,
  versionsAutoMaxSeconds: 3600,
})

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'chg')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.commenter = await w.signIn(`chg-commenter-${Date.now().toString(36)}@a.test`)
  P.editor2 = await w.signIn(`chg-editor2-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.commenter, 'editor')
  await addMember(w, A, P.editor2, 'editor')
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const actor = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: 'Chat changes', key: 'CHG', description: 'EDT-1', visibility: 'private' })
      projectId = project.id
      await putMember(tx, sctx, actor, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.editor2.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.viewer.userId, 'viewer')
      await putMember(tx, sctx, actor, project.id, P.commenter.userId, 'commenter')
    },
    { userId: P.owner.userId },
  )
  app = w.app({ config: { port: 0, internalPort: 0 } })
  const webSockets = new WebSocketRouteRegistry()
  service = await startCollab({ db: w.t.db, config: collabConfig(), logger: app.deps.logger, authenticator: app.deps.authenticator, audit: app.deps.auditSink, now: () => w.clock.now, webSockets, flags: w.deps.flags })
  servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
  wsBase = `ws://127.0.0.1:${servers.public.port}`
  // `specs.agent_drafting` on: an agent's suggestions are refused without it
  env = { ...suggestionsEnv(w.deps), flagEnabled: () => true }
}, 120_000)

afterAll(async () => {
  for (const p of providers) p.destroy()
  await service?.close()
  servers?.forceClose()
  await w?.close()
}, 60_000)

// ── helpers ─────────────────────────────────────────────────────────────────

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
async function until(check: () => boolean | Promise<boolean>, what: string, ms = 8000): Promise<void> {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await tick(10)
  }
}

interface Doc {
  id: string
  kind: SpecDocumentKind
  specId: string | null
}

let specs = 0
/** A new feature spec with these documents (`requirements`, `design`, `tasks`), by kind. */
async function newSpec(bodies: Partial<Record<'requirements' | 'design' | 'tasks', string>>): Promise<{ specId: string; slug: string; docs: Record<string, Doc> }> {
  const actor = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const markdown = Object.fromEntries(Object.entries(bodies).map(([k, v]) => [k, `# ${k}\n\n${v}\n`]))
      const made = await createSpec(tx, sctx, actor, projectId, { name: `Spec ${++specs}`, type: 'feature', description: 'EDT-1', markdown })
      const docs = Object.fromEntries(made.documents.map((d) => [d.kind, { id: d.id, kind: d.kind as SpecDocumentKind, specId: made.spec.id }]))
      return { specId: made.spec.id, slug: made.spec.slug, docs }
    },
    { userId: P.owner.userId },
  )
}

/** A chat of `who` in the project (its rows as SAG-09 writes them; no turn runs here). */
async function newChat(who: Person, project = projectId, orgId = A): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id, title) values (${id}, ${orgId}, ${project}, ${who.userId}, 'EDT-1 chat')`
  return id
}

/** The chat's agent, as AGT-2's tools act: for the chat's owner, with the chat and its answer on the badge. */
const chatAgent = (chatId: string, who: Person, messageId = Bun.randomUUIDv7()): SuggestionActor => ({
  userId: who.userId,
  source: 'agent',
  sourceRef: `agent-chat:${chatId}`,
  sourceDetails: { agentChatId: chatId, agentChatMessageId: messageId },
})

const suggest = (actor: SuggestionActor, doc: Doc, exact: string, text: string) => createSuggestion(env, actor, A, doc.id, { kind: 'replace', anchor: { quote: { exact } }, text })
const comment = (actor: SuggestionActor, doc: Doc, body: string) => createThread(commentsEnv(w.deps), actor, A, doc.id, { anchor: { type: 'document' }, body })

const changesPath = (chatId: string, orgId = A) => `/api/v1/orgs/${orgId}/agent-chats/${chatId}/changes`
async function changes(who: Person, chatId: string): Promise<AgentChatChanges> {
  const res = await w.call(who, 'GET', changesPath(chatId))
  if (res.status !== 200) throw new Error(`changes answered ${res.status} ${res.text}`)
  return AgentChatChanges.parse(res.body)
}
const decide = (who: Person | null, chatId: string, body: unknown, orgId = A) => w.call(who, 'POST', `${changesPath(chatId, orgId)}/decide`, body)

const statusOf = async (id: string) => ((await w.t.admin`select status from spec_suggestions where id = ${id}`) as Array<{ status: string }>)[0]?.status
const counts = (d: AgentChatChangedDocument | undefined) => (d ? { ...d.suggestions, comments: d.comments } : null)
const none = { pending: 0, accepted: 0, rejected: 0, withdrawn: 0, outdated: 0 }
const markdownOf = async (documentId: string) => {
  const res = await w.call(P.owner, 'GET', `/api/v1/orgs/${A}/documents/${documentId}/markdown`)
  expect(res.status).toBe(200)
  return res.text
}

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
  await until(() => p.status() === 'synced' || p.status() === 'read-only', 'synced')
  return p
}
const marksIn = (p: CollabProvider, kind: SpecDocumentKind) => suggestionsIn(yjsAdapter.read(p.doc(), kind))

// ── the list ────────────────────────────────────────────────────────────────

describe('a chat\'s changes', () => {
  test('a turn that suggests in three documents: the three listed, the first changed first, with their counts and comments; other sources never counted', async () => {
    const spec = await newSpec({ requirements: 'Sign-in takes one step. Codes expire.', design: 'One server. One queue.', tasks: 'Build it. Ship it.' })
    const chatId = await newChat(P.editor)
    const agent = chatAgent(chatId, P.editor)
    const r1 = await suggest(agent, spec.docs.requirements!, 'one step', 'two steps')
    const r2 = await suggest(agent, spec.docs.requirements!, 'Codes expire.', 'Codes expire after 5 minutes.')
    w.clock.now += 1000
    await suggest(agent, spec.docs.design!, 'One queue.', 'Two queues.')
    await comment(agent, spec.docs.design!, 'Is one server enough?')
    w.clock.now += 1000
    await suggest(agent, spec.docs.tasks!, 'Ship it.', 'Ship it behind a flag.')
    const gone = await comment(agent, spec.docs.tasks!, 'A comment taken back.')
    await deleteComment(commentsEnv(w.deps), { userId: P.editor.userId, source: 'person' }, A, gone.comments[0]!.id)
    // another chat's, an agent run's and a person's suggestions in the same documents
    const otherChat = await newChat(P.editor)
    await suggest(chatAgent(otherChat, P.editor), spec.docs.requirements!, 'Sign-in', 'Signing in')
    await suggest({ userId: P.owner.userId, source: 'agent', sourceRef: 'run_x', sourceDetails: { agentRunId: 'run_x' } }, spec.docs.design!, 'One server.', 'Two servers.')
    await suggest({ userId: P.editor2.userId, source: 'person' }, spec.docs.tasks!, 'Build it.', 'Build it well.')

    const got = await changes(P.editor, chatId)
    expect(got).toMatchObject({ chatId, truncated: false, canDecide: true })
    expect(got.documents.map((d) => d.documentId)).toEqual([spec.docs.requirements!.id, spec.docs.design!.id, spec.docs.tasks!.id])
    expect(got.documents.map(counts)).toEqual([
      { ...none, pending: 2, comments: 0 },
      { ...none, pending: 1, comments: 1 },
      { ...none, pending: 1, comments: 0 },
    ])
    expect(got.documents.map((d) => [d.adds, d.takes])).toEqual([[0, 2], [0, 1], [0, 1]])
    expect(got.documents[0]).toMatchObject({ specId: spec.specId, specSlug: spec.slug, specName: expect.stringMatching(/^Spec \d+$/), kind: 'requirements', name: null, title: expect.any(String), locked: false })
    expect(Date.parse(got.documents[0]!.firstChangeAt)).toBeLessThan(Date.parse(got.documents[2]!.firstChangeAt))
    // the other chat lists only its own
    expect((await changes(P.editor, otherChat)).documents.map((d) => [d.documentId, d.suggestions.pending])).toEqual([[spec.docs.requirements!.id, 1]])
    // a chat that changed nothing lists nothing
    expect(await changes(P.editor, await newChat(P.editor))).toMatchObject({ documents: [], truncated: false })
    expect([await statusOf(r1.id), await statusOf(r2.id)]).toEqual(['pending', 'pending'])
  })

  test('a comment alone lists its document; a deleted document or spec is left out', async () => {
    const spec = await newSpec({ requirements: 'Alpha. Beta.', design: 'Gamma. Delta.' })
    const chatId = await newChat(P.editor)
    const agent = chatAgent(chatId, P.editor)
    await comment(agent, spec.docs.requirements!, 'Only a comment here.')
    await suggest(agent, spec.docs.design!, 'Gamma.', 'Gamma prime.')
    expect((await changes(P.editor, chatId)).documents.map((d) => [d.kind, counts(d)])).toEqual([
      ['requirements', { ...none, comments: 1 }],
      ['design', { ...none, pending: 1, comments: 0 }],
    ])
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${spec.docs.design!.id}`
    expect((await changes(P.editor, chatId)).documents.map((d) => d.kind)).toEqual(['requirements'])
    await w.t.admin`update specs set deleted_at = now() where id = ${spec.specId}`
    expect((await changes(P.editor, chatId)).documents).toEqual([])
    // and a decision finds nothing to do
    const res = await decide(P.editor, chatId, { decision: 'accept' })
    expect([res.status, res.body]).toEqual([200, { decision: 'accept', documents: [] }])
  })

  test('LIV-5: read while the answer is written, each change is there at once: how many only add, how many take something away, and a person who decides meanwhile is counted', async () => {
    const spec = await newSpec({ requirements: 'Sign-in takes one step. Codes expire. Nobody is asked twice.', design: 'One server. One queue.' })
    const chatId = await newChat(P.editor)
    const agent = chatAgent(chatId, P.editor)
    const insert = (doc: Doc, exact: string, text: string) => createSuggestion(env, agent, A, doc.id, { kind: 'insert', anchor: { quote: { exact } }, text })
    /** What the box shows: "+3 −1", and what is decided. */
    const box = async () => (await changes(P.editor, chatId)).documents.map((d) => [d.kind, d.adds, d.takes, d.suggestions.pending, d.suggestions.accepted, d.suggestions.rejected, d.suggestions.withdrawn])
    expect(await box()).toEqual([])
    const [requirements, design] = [spec.docs.requirements!, spec.docs.design!]
    const first = await insert(requirements, 'one step.', ' It takes a minute.')
    expect(await box()).toEqual([['requirements', 1, 0, 1, 0, 0, 0]])
    w.clock.now += 1000
    const second = await suggest(agent, requirements, 'Codes expire.', 'Codes expire after 5 minutes.')
    expect(await box()).toEqual([['requirements', 1, 1, 2, 0, 0, 0]])
    // a person decides here while the agent goes on in the design
    const editor: SuggestionActor = { userId: P.editor.userId, source: 'person' }
    w.clock.now += 1000
    const [, third] = await Promise.all([decideSuggestion(env, editor, A, first.id, 'accept'), createSuggestion(env, agent, A, design.id, { kind: 'delete', anchor: { quote: { exact: ' One queue.' } } })])
    expect(await box()).toEqual([
      ['requirements', 0, 1, 1, 1, 0, 0],
      ['design', 0, 1, 1, 0, 0, 0],
    ])
    // and in another place of the document the agent is in
    w.clock.now += 1000
    const [, fourth] = await Promise.all([decideSuggestion(env, editor, A, third.id, 'reject'), insert(design, 'One server.', ' It has a twin.')])
    expect(await box()).toEqual([
      ['requirements', 0, 1, 1, 1, 0, 0],
      ['design', 1, 0, 1, 0, 1, 0],
    ])
    // the agent takes one back: it waits no more
    expect(await withdrawOwn(env, agent, A, requirements.id, [second.id])).toEqual({ withdrawn: [second.id] })
    expect(await box()).toEqual([
      ['requirements', 0, 0, 0, 1, 0, 1],
      ['design', 1, 0, 1, 0, 1, 0],
    ])
    // the numbers of the box and what stands in the text are the same
    const reader = await connect(P.viewer, design)
    await until(() => marksIn(reader, 'design').size > 0, 'the text with its marks')
    expect([...marksIn(reader, 'design').keys()]).toEqual([fourth.id])
    expect((await decide(P.editor, chatId, { decision: 'accept' })).body.documents.map((d: { decided: string[] }) => d.decided)).toEqual([[fourth.id]])
    expect(await box()).toEqual([
      ['requirements', 0, 0, 0, 1, 0, 1],
      ['design', 0, 0, 0, 1, 1, 0],
    ])
  })

  test('only the chat\'s owner: another member, the organisation\'s owner and another organisation get 404, signed out 401', async () => {
    const spec = await newSpec({ requirements: 'Private changes.' })
    const chatId = await newChat(P.editor)
    const s = await suggest(chatAgent(chatId, P.editor), spec.docs.requirements!, 'Private', 'Personal')
    for (const who of [P.editor2, P.owner, P.viewer, P.commenter]) {
      expect((await w.call(who, 'GET', changesPath(chatId))).status).toBe(404)
      expect((await decide(who, chatId, { decision: 'accept' })).status).toBe(404)
    }
    for (const orgId of [A, B]) {
      expect((await w.call(P.outsider, 'GET', changesPath(chatId, orgId))).status).toBe(404)
      expect((await decide(P.outsider, chatId, { decision: 'reject' }, orgId)).status).toBe(404)
    }
    expect((await w.call(null, 'GET', changesPath(chatId))).status).toBe(401)
    expect((await decide(null, chatId, { decision: 'accept' })).status).toBe(401)
    // a deleted chat and one that is not there look the same
    await w.t.admin`update spec_agent_chats set deleted_at = now() where id = ${chatId}`
    expect((await w.call(P.editor, 'GET', changesPath(chatId))).status).toBe(404)
    expect((await decide(P.editor, chatId, { decision: 'accept' })).status).toBe(404)
    expect((await w.call(P.editor, 'GET', changesPath(Bun.randomUUIDv7()))).status).toBe(404)
    expect(await statusOf(s.id)).toBe('pending')
  })

  test('a body that is not a decision is 400; more than 200 documents is 400', async () => {
    const chatId = await newChat(P.editor)
    for (const body of [{}, { decision: 'approve' }, { decision: 'accept', documentIds: [] }, { decision: 'accept', documentIds: ['not-an-id'] }, { decision: 'accept', extra: true }]) {
      expect((await decide(P.editor, chatId, body)).status).toBe(400)
    }
    const many = Array.from({ length: 201 }, () => Bun.randomUUIDv7())
    expect((await decide(P.editor, chatId, { decision: 'accept', documentIds: many })).status).toBe(400)
  })
})

// ── deciding ────────────────────────────────────────────────────────────────

describe('deciding a chat\'s changes across documents', () => {
  test('Accept all: every pending suggestion of the chat in the three documents is accepted; one someone typed in is left pending and reported as changed; the others stay', async () => {
    const spec = await newSpec({ requirements: 'Sign-in takes one step. Codes expire.', design: 'One server. One queue.', tasks: 'Build it. Ship it.' })
    const chatId = await newChat(P.editor)
    const agent = chatAgent(chatId, P.editor)
    const r1 = await suggest(agent, spec.docs.requirements!, 'one step', 'two steps')
    const typedIn = await suggest(agent, spec.docs.requirements!, 'Codes expire.', 'Codes expire soon.')
    const d1 = await suggest(agent, spec.docs.design!, 'One queue.', 'Two queues.')
    const t1 = await suggest(agent, spec.docs.tasks!, 'Ship it.', 'Ship it behind a flag.')
    const otherChat = await suggest(chatAgent(await newChat(P.editor), P.editor), spec.docs.design!, 'One server.', 'Many servers.')
    const person = await suggest({ userId: P.editor2.userId, source: 'person' }, spec.docs.tasks!, 'Build it.', 'Build it well.')
    // an Editor types a word inside the agent's insertion: it no longer holds the text the agent proposed
    const doc = spec.docs.requirements!
    const editor = await connect(P.editor2, doc)
    await until(() => marksIn(editor, doc.kind).has(typedIn.id), 'marks seen')
    const insertion = marksIn(editor, doc.kind).get(typedIn.id)!.parts.find((p) => p.kind === 'insert')!
    yjsAdapter.edit(editor.doc(), doc.kind, (tr) => tr.insertText('very ', insertion.from + 'Codes expire '.length), 'editor')
    const reader = await connect(P.viewer, doc)
    await until(() => marksIn(reader, doc.kind).get(typedIn.id)?.inserted === 'Codes expire very soon.', 'the typed word reached the server')

    const res = await decide(P.editor, chatId, { decision: 'accept' })
    expect(res.status).toBe(200)
    const result = DecideAgentChatChangesResult.parse(res.body)
    expect(result.decision).toBe('accept')
    expect(result.documents).toEqual([
      { documentId: spec.docs.requirements!.id, outcome: 'decided', code: null, decided: [r1.id], skipped: [{ id: typedIn.id, reason: 'changed_after_proposal' }] },
      { documentId: spec.docs.design!.id, outcome: 'decided', code: null, decided: [d1.id], skipped: [] },
      { documentId: spec.docs.tasks!.id, outcome: 'decided', code: null, decided: [t1.id], skipped: [] },
    ])
    expect({ r1: await statusOf(r1.id), typedIn: await statusOf(typedIn.id), d1: await statusOf(d1.id), t1: await statusOf(t1.id), otherChat: await statusOf(otherChat.id), person: await statusOf(person.id) }).toEqual({
      r1: 'accepted',
      typedIn: 'pending',
      d1: 'accepted',
      t1: 'accepted',
      otherChat: 'pending',
      person: 'pending',
    })
    await until(async () => (await markdownOf(spec.docs.design!.id)).includes('One server. Two queues.'), 'the design document has the accepted text')
    expect(await markdownOf(spec.docs.tasks!.id)).toContain('Build it. Ship it behind a flag.')
    // the counts follow, and a second Accept all has only the changed one to report
    expect((await changes(P.editor, chatId)).documents.map(counts)).toEqual([
      { ...none, pending: 1, accepted: 1, comments: 0 },
      { ...none, accepted: 1, comments: 0 },
      { ...none, accepted: 1, comments: 0 },
    ])
    const again = DecideAgentChatChangesResult.parse((await decide(P.editor, chatId, { decision: 'accept' })).body)
    expect(again.documents).toEqual([{ documentId: spec.docs.requirements!.id, outcome: 'decided', code: null, decided: [], skipped: [{ id: typedIn.id, reason: 'changed_after_proposal' }] }])
    // a person's decision is recorded as theirs, as in the document's own panel
    const [row] = (await w.t.admin`select decided_by::text as "decidedBy" from spec_suggestions where id = ${r1.id}`) as Array<{ decidedBy: string }>
    expect(row!.decidedBy).toBe(P.editor.userId)
    const activity = (await w.t.admin`select verb from spec_activity where object_type = 'spec_suggestion' and object_id = ${d1.id} order by id`) as Array<{ verb: string }>
    expect(activity.map((a) => a.verb)).toEqual(['specs.suggestion.created', 'specs.suggestion.accepted'])
  })

  test('Reject in named documents only; a document the chat did not change is refused as not found', async () => {
    const spec = await newSpec({ requirements: 'Keep this. Drop that.', design: 'Leave me.' })
    const chatId = await newChat(P.editor)
    const agent = chatAgent(chatId, P.editor)
    const r = await suggest(agent, spec.docs.requirements!, 'Drop that.', 'Drop those.')
    const d = await suggest(agent, spec.docs.design!, 'Leave me.', 'Leave us.')
    const notChanged = (await newSpec({ requirements: 'Untouched.' })).docs.requirements!.id
    const res = await decide(P.editor, chatId, { decision: 'reject', documentIds: [notChanged, spec.docs.requirements!.id, spec.docs.requirements!.id] })
    expect(res.status).toBe(200)
    expect(DecideAgentChatChangesResult.parse(res.body).documents).toEqual([
      { documentId: spec.docs.requirements!.id, outcome: 'decided', code: null, decided: [r.id], skipped: [] },
      { documentId: notChanged, outcome: 'refused', code: 'not_found', decided: [], skipped: [] },
    ])
    expect([await statusOf(r.id), await statusOf(d.id)]).toEqual(['rejected', 'pending'])
    expect(await markdownOf(spec.docs.requirements!.id)).toContain('Keep this. Drop that.')
    // a named document with nothing pending is decided with nothing to do
    const nothing = DecideAgentChatChangesResult.parse((await decide(P.editor, chatId, { decision: 'accept', documentIds: [spec.docs.requirements!.id] })).body)
    expect(nothing.documents).toEqual([{ documentId: spec.docs.requirements!.id, outcome: 'decided', code: null, decided: [], skipped: [] }])
  })

  test('what the agent suggests while the person is asked waits on: nobody has read it', async () => {
    const spec = await newSpec({ requirements: 'One here. Two here.', design: 'Three here.' })
    const chatId = await newChat(P.editor)
    const agent = chatAgent(chatId, P.editor)
    const read = await suggest(agent, spec.docs.requirements!, 'One here.', 'One there.')
    const until = new Date(w.clock.now).toISOString()
    w.clock.now += 1000
    const later = await suggest(agent, spec.docs.requirements!, 'Two here.', 'Two there.')
    const elsewhere = await suggest(agent, spec.docs.design!, 'Three here.', 'Three there.')
    const res = await decide(P.editor, chatId, { decision: 'accept', documentIds: [spec.docs.requirements!.id, spec.docs.design!.id], until })
    expect(DecideAgentChatChangesResult.parse(res.body).documents.map((d) => [d.outcome, d.decided])).toEqual([['decided', [read.id]], ['decided', []]])
    expect([await statusOf(read.id), await statusOf(later.id), await statusOf(elsewhere.id)]).toEqual(['accepted', 'pending', 'pending'])
    expect(await markdownOf(spec.docs.requirements!.id)).toContain('One there. Two here.')
    expect((await decide(P.editor, chatId, { decision: 'accept', until: 'now' })).status).toBe(400)
  })

  test('a Commenter running Accept all is refused for each document and nothing changes; a Viewer the same', async () => {
    const spec = await newSpec({ requirements: 'Commenter text.', design: 'More commenter text.' })
    for (const who of [P.commenter, P.viewer]) {
      const chatId = await newChat(who)
      const agent = chatAgent(chatId, who)
      // the commenter's agent suggests (a Commenter may suggest); a viewer's suggestions are written here directly
      const made = who === P.commenter
        ? [await suggest(agent, spec.docs.requirements!, 'Commenter text.', 'Their text.'), await suggest(agent, spec.docs.design!, 'More commenter text.', 'Less.')].map((s) => s.id)
        : [await suggest({ ...agent, userId: P.editor.userId }, spec.docs.requirements!, 'Commenter', 'Viewer')].map((s) => s.id)
      expect((await changes(who, chatId)).canDecide).toBe(false)
      const res = await decide(who, chatId, { decision: 'accept' })
      expect(res.status).toBe(200)
      const result = DecideAgentChatChangesResult.parse(res.body)
      expect(result.documents.length).toBe(made.length)
      for (const d of result.documents) expect(d).toMatchObject({ outcome: 'refused', code: 'forbidden', decided: [], skipped: [] })
      for (const id of made) expect(await statusOf(id)).toBe('pending')
      // reject too
      const rejected = DecideAgentChatChangesResult.parse((await decide(who, chatId, { decision: 'reject' })).body)
      expect(rejected.documents.every((d) => d.code === 'forbidden')).toBe(true)
      for (const id of made) expect(await statusOf(id)).toBe('pending')
    }
  })

  test('an approved document is refused (document_locked) while the others are decided', async () => {
    const spec = await newSpec({ requirements: 'Approved words.', design: 'Open words.' })
    const chatId = await newChat(P.editor)
    const agent = chatAgent(chatId, P.editor)
    const locked = await suggest(agent, spec.docs.requirements!, 'Approved words.', 'Changed words.')
    const open = await suggest(agent, spec.docs.design!, 'Open words.', 'Accepted words.')
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${spec.docs.requirements!.id}`
    expect((await changes(P.editor, chatId)).documents.map((d) => d.locked)).toEqual([true, false])
    const result = DecideAgentChatChangesResult.parse((await decide(P.editor, chatId, { decision: 'accept' })).body)
    expect(result.documents).toEqual([
      { documentId: spec.docs.requirements!.id, outcome: 'refused', code: 'document_locked', decided: [], skipped: [] },
      { documentId: spec.docs.design!.id, outcome: 'decided', code: null, decided: [open.id], skipped: [] },
    ])
    expect([await statusOf(locked.id), await statusOf(open.id)]).toEqual(['pending', 'accepted'])
  })

  test('with SPC-07\'s check registered (as main.ts does), an approved document an Editor may not reopen is refused (document_locked), not failed', async () => {
    const spec = await newSpec({ requirements: 'Approved by the owner.', design: 'Still open.' })
    const chatId = await newChat(P.editor)
    const agent = chatAgent(chatId, P.editor)
    const locked = await suggest(agent, spec.docs.requirements!, 'Approved by the owner.', 'Changed by the agent.')
    const open = await suggest(agent, spec.docs.design!, 'Still open.', 'Decided.')
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${spec.docs.requirements!.id}`
    const off = registerLockedDecisionCheck(lockedDecisionCheck({ ...approvalsEnv(w.deps), now: () => w.clock.now }))
    try {
      const res = await decide(P.editor, chatId, { decision: 'accept' })
      expect(res.status).toBe(200)
      expect(DecideAgentChatChangesResult.parse(res.body).documents).toEqual([
        { documentId: spec.docs.requirements!.id, outcome: 'refused', code: 'document_locked', decided: [], skipped: [] },
        { documentId: spec.docs.design!.id, outcome: 'decided', code: null, decided: [open.id], skipped: [] },
      ])
    } finally {
      off()
    }
    expect([await statusOf(locked.id), await statusOf(open.id)]).toEqual(['pending', 'accepted'])
    expect(((await w.t.admin`select lock from spec_documents where id = ${spec.docs.requirements!.id}`) as Array<{ lock: string }>)[0]?.lock).toBe('approved')
  })

  test('a document whose change cannot be stored fails alone: its suggestions all stay pending, the next document is decided', async () => {
    const spec = await newSpec({ requirements: 'First doc one. First doc two.', design: 'Second doc.' })
    const chatId = await newChat(P.editor)
    const agent = chatAgent(chatId, P.editor)
    const f1 = await suggest(agent, spec.docs.requirements!, 'First doc one.', 'Changed one.')
    const f2 = await suggest(agent, spec.docs.requirements!, 'First doc two.', 'Changed two.')
    const ok = await suggest(agent, spec.docs.design!, 'Second doc.', 'Second, decided.')
    const lines: Array<{ msg: string; fields: Record<string, unknown> }> = []
    const failing: SuggestionsEnv = {
      ...env,
      applyServerChange: (async (orgId: string, documentId: string, ...rest: unknown[]) => {
        if (documentId === spec.docs.requirements!.id) throw new Error('the database went away')
        const { applyServerChange } = await import('../../collab/index.ts')
        return (applyServerChange as (...args: unknown[]) => unknown)(orgId, documentId, ...rest)
      }) as never,
    }
    const result = await decideChatChanges(
      { db: w.t.db, suggestions: failing, check: specsCheckOf(app.deps), logger: { ...app.deps.logger, warn: (msg: string, fields?: Record<string, unknown>) => void lines.push({ msg, fields: fields ?? {} }) } as never },
      { orgId: A, chatId, actor: { userId: P.editor.userId, source: 'person' }, decision: 'accept' },
    )
    expect(result.documents).toEqual([
      { documentId: spec.docs.requirements!.id, outcome: 'failed', code: 'unavailable', decided: [], skipped: [] },
      { documentId: spec.docs.design!.id, outcome: 'decided', code: null, decided: [ok.id], skipped: [] },
    ])
    expect([await statusOf(f1.id), await statusOf(f2.id), await statusOf(ok.id)]).toEqual(['pending', 'pending', 'accepted'])
    expect(await markdownOf(spec.docs.requirements!.id)).toContain('First doc one. First doc two.')
    // the log line names ids only
    expect(lines).toEqual([{ msg: 'Chat changes not decided in a document', fields: expect.objectContaining({ event: 'specs.agent_chat.changes_failed', chat_id: chatId, document_id: spec.docs.requirements!.id }) }])
  })

  test('a decision in a document\'s own panel shows in the chat\'s counts at once', async () => {
    const spec = await newSpec({ requirements: 'Panel one. Panel two.' })
    const chatId = await newChat(P.editor)
    const agent = chatAgent(chatId, P.editor)
    const one = await suggest(agent, spec.docs.requirements!, 'Panel one.', 'Panel 1.')
    const two = await suggest(agent, spec.docs.requirements!, 'Panel two.', 'Panel 2.')
    expect(counts((await changes(P.editor, chatId)).documents[0])).toEqual({ ...none, pending: 2, comments: 0 })
    expect((await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/suggestions/${one.id}/accept`)).status).toBe(200)
    expect(counts((await changes(P.editor, chatId)).documents[0])).toEqual({ ...none, pending: 1, accepted: 1, comments: 0 })
    expect((await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/suggestions/${two.id}/withdraw`)).status).toBe(200)
    expect(counts((await changes(P.editor, chatId)).documents[0])).toEqual({ ...none, accepted: 1, withdrawn: 1, comments: 0 })
  })
})
