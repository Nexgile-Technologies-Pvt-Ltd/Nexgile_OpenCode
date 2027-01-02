/**
 * SPC-05 on PostgreSQL through a real Bun server and SPC-02's co-editing service: threads anchored to live documents
 * (relative positions from a connected editor, a quote alone from a stub MCP actor), anchors that follow 50 edits,
 * orphaned threads, rights, mentions, credentials, concurrent replies and resolves, idempotent replies, the limits,
 * editing and deleting, notifications and their 5-minute window, unread markers, the personal export part, and 500
 * threads with the list and create times. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createDb, type Db } from '@nexgile/db'
import { COMMENT_LIMITS, commentMention, SkillRatings, SpecComment, SpecCommentThread, SpecCommentThreadList } from '@nexgile/platform-client'
import { createCollabProvider, yjsAdapter, type CollabProvider, type CollabSocket, type CollabTicket, type SpecDocumentKind } from '@nexgile/spec-editor'
import type { Transaction } from '@tiptap/pm/state'
import * as Y from 'yjs'
import { addMember, BASE, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import type { SpecsCollabConfig } from '../../config.ts'
import type { ExportPartContext } from '../../privacy/index.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../server.ts'
import { startCollab, type CollabService } from '../collab/index.ts'
import { forgetMentions } from '../comments-privacy.ts'
import { commentsEnv, createThread, EDIT_WINDOW_MS, editComment, startComments, type CommentActor, type CommentsEnv } from '../comments.ts'
import { commentsPart } from '../comments-export.ts'
import { createProjectDoc } from '../project-docs.ts'
import { indexThread } from '../search/indexer.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let servers: RunningServers
let service: CollabService
let collabDb: Db
let stopComments: () => void
let env: CommentsEnv
let A = ''
let B = ''
let wsBase = ''
let projectId = ''
let sctx: SpecsContext
const ORIGIN = new URL(BASE).origin
/** Ana writes, Ben and Chen are mentioned; the editor moderates; the stranger is in the organisation, not the project. */
const P = {} as Record<'owner' | 'editor' | 'ana' | 'ben' | 'chen' | 'viewer' | 'stranger' | 'outsider', Person>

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

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'cmt')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  const run = Date.now().toString(36)
  for (const name of ['ana', 'ben', 'chen', 'stranger'] as const) {
    P[name] = await w.signIn(`cmt-${name}-${run}@a.test`)
    await addMember(w, A, P[name], 'editor')
  }
  await w.t.admin`update users set display_name = 'Ben Okafor' where id = ${P.ben.userId}`
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const actor = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: 'Comments', key: 'CMT', description: 'SPC-05', visibility: 'private' })
      projectId = project.id
      await putMember(tx, sctx, actor, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.ben.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.ana.userId, 'commenter')
      await putMember(tx, sctx, actor, project.id, P.chen.userId, 'commenter')
      await putMember(tx, sctx, actor, project.id, P.viewer.userId, 'viewer')
    },
    { userId: P.owner.userId },
  )
  collabDb = await createDb({ url: w.t.url, env: 'test', poolMax: 8, acquireTimeoutMs: 3000, statementTimeoutMs: 5000 })
  app = w.app({ config: { port: 0, internalPort: 0 } })
  const webSockets = new WebSocketRouteRegistry()
  service = await startCollab({ db: collabDb, config: config(), logger: app.deps.logger, authenticator: app.deps.authenticator, audit: app.deps.auditSink, now: () => w.clock.now, webSockets, flags: w.deps.flags })
  servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
  wsBase = `ws://127.0.0.1:${servers.public.port}`
  env = commentsEnv(w.deps)
  // main.ts: the orphan check after every new revision
  stopComments = startComments(env)
}, 120_000)

afterAll(async () => {
  for (const p of providers) p.destroy()
  stopComments?.()
  await service?.close()
  servers?.forceClose()
  await collabDb?.close()
  // no comment text is ever written to a log line
  const logs = [...(app?.lines ?? []), ...(w?.lines ?? [])].join('\n')
  for (const t of secretTexts) expect(logs.includes(t)).toBe(false)
  await w?.close()
}, 60_000)

// every test starts with the per-person comment limit unused: two windows on, so the sliding window's estimate holds
// nothing of the minute before
const NEXT_LIMIT_WINDOW_MS = 121_000
beforeEach(() => {
  w.clock.now += NEXT_LIMIT_WINDOW_MS
})

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
async function until(check: () => boolean | Promise<boolean>, what: string, ms = 8000): Promise<void> {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await tick(10)
  }
}

/** Texts of comments (afterAll: none is in a log line). */
const secretTexts: string[] = []
const kept = (text: string) => (secretTexts.push(text), text)

interface Doc {
  id: string
  kind: SpecDocumentKind
}

let specs = 0
/** A new feature spec whose design document is `# Design` and `body`. */
async function newDoc(body: string): Promise<Doc> {
  const actor = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const made = await createSpec(tx, sctx, actor, projectId, { name: `Spec ${++specs}`, type: 'feature', description: 'SPC-05', markdown: { design: `# Design\n\n${body}\n` } })
      const d = made.documents.find((x) => x.kind === 'design') ?? made.documents[0]!
      return { id: d.id, kind: d.kind as SpecDocumentKind }
    },
    { userId: P.owner.userId },
  )
}

const threadsPath = (documentId: string, orgId = A) => `/api/v1/orgs/${orgId}/documents/${documentId}/comment-threads`
const threadPath = (threadId: string, orgId = A) => `/api/v1/orgs/${orgId}/comment-threads/${threadId}`
const commentPath = (commentId: string, orgId = A) => `/api/v1/orgs/${orgId}/comments/${commentId}`
const scalar = async (q: Promise<unknown>) => ((await q) as Array<{ n: number }>)[0]?.n ?? 0

const newThread = (who: Person | null, doc: Doc, body: string, anchor: unknown = { type: 'document' }, headers?: Record<string, string>) => w.call(who, 'POST', threadsPath(doc.id), { anchor, body }, headers)
const reply = (who: Person | null, threadId: string, body: string, extra: Record<string, unknown> = {}, headers?: Record<string, string>) =>
  w.call(who, 'POST', `${threadPath(threadId)}/comments`, { body, ...extra }, headers)
const list = async (who: Person, doc: Doc, status: 'open' | 'resolved' | 'all' = 'open') => {
  const res = await w.call(who, 'GET', `${threadsPath(doc.id)}?status=${status}`)
  expect(res.status).toBe(200)
  return SpecCommentThreadList.parse(res.body).items
}
const one = async (who: Person, doc: Doc, threadId: string) => (await list(who, doc, 'all')).find((t) => t.id === threadId)!

const activityOf = async (threadId: string) =>
  (await w.t.admin`select verb, object_type, source, actor_user_id::text as actor, data from spec_activity where data->>'thread_id' = ${threadId} order by id`) as Array<{
    verb: string
    object_type: string
    source: string
    actor: string | null
    data: Record<string, unknown>
  }>
const noticesOf = async (threadId: string) =>
  (await w.t.admin`select user_id::text as "userId", type, payload, dedupe_key as "dedupeKey" from notifications where type like 'specs.comment.%' and payload->>'threadId' = ${threadId} order by created_at, id`) as Array<{
    userId: string
    type: string
    payload: Record<string, unknown>
    dedupeKey: string
  }>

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
  // a reader hears it is read-only before the document arrives: wait for the text as well
  await until(() => (p.status() === 'synced' || p.status() === 'read-only') && yjsAdapter.toMarkdown(p.doc(), doc.kind).trim() !== '', 'synced')
  return p
}

/** The range anchor an editor takes from a selection of the only occurrence of `exact`. */
function selection(p: CollabProvider, doc: Doc, exact: string) {
  const found = yjsAdapter.findQuote(p.doc(), doc.kind, { exact, prefix: '', suffix: '' })
  expect(found.count).toBe(1)
  const a = yjsAdapter.anchorAt(p.doc(), doc.kind, found.from!, found.to!)
  return { type: 'range' as const, start: a.start, end: a.end, quote: a.quote }
}
/** The text a stored anchor covers in a connected document, or null. */
function covered(p: CollabProvider, doc: Doc, anchor: unknown): string | null {
  const range = yjsAdapter.resolveAnchor(p.doc(), doc.kind, anchor as never)
  return range ? yjsAdapter.read(p.doc(), doc.kind).textBetween(range.from, range.to, '\n', '￼') : null
}
const sameText = (a: CollabProvider, b: CollabProvider, doc: Doc) => yjsAdapter.toMarkdown(a.doc(), doc.kind) === yjsAdapter.toMarkdown(b.doc(), doc.kind)

describe('threads on a live document', () => {
  test('a commenter comments on selected words; another member sees the thread and replies mentioning the owner, who gets one notification (AC1)', async () => {
    const doc = await newDoc('Repeated failures lock the account for 15 minutes before another try.')
    const ana = await connect(P.ana, doc)
    const before = yjsAdapter.toMarkdown(ana.doc(), doc.kind)
    const updates = await scalar(w.t.admin`select count(*)::int as n from spec_document_updates where document_id = ${doc.id}`)
    const created = await newThread(P.ana, doc, kept('Should this be configurable?'), selection(ana, doc, 'lock the account for 15 minutes'))
    expect(created.status).toBe(201)
    const thread = SpecCommentThread.parse(created.body)
    expect(thread).toMatchObject({ projectId, documentId: doc.id, status: 'open', orphanedAt: null, createdBy: P.ana.userId, unread: false })
    expect(thread.anchor).toMatchObject({ type: 'range', quote: { exact: 'lock the account for 15 minutes' } })
    expect(thread.comments).toEqual([expect.objectContaining({ authorUserId: P.ana.userId, source: 'person', sourceRef: {}, body: 'Should this be configurable?', mentions: [] })])
    // commenting adds no change to the document
    expect(await scalar(w.t.admin`select count(*)::int as n from spec_document_updates where document_id = ${doc.id}`)).toBe(updates)
    expect(yjsAdapter.toMarkdown(ana.doc(), doc.kind)).toBe(before)
    // the editor's list has it, unread, with the words it covers in their copy
    const editor = await connect(P.editor, doc)
    const seen = await one(P.editor, doc, thread.id)
    expect(seen.unread).toBe(true)
    expect(covered(editor, doc, seen.anchor)).toBe('lock the account for 15 minutes')
    const answered = await reply(P.editor, thread.id, kept(`Yes, ${commentMention(P.owner.userId, 'Owner')} decides.`))
    expect(answered.status).toBe(201)
    expect(SpecCommentThread.parse(answered.body).comments.map((x) => [x.authorUserId, x.mentions])).toEqual([
      [P.ana.userId, []],
      [P.editor.userId, [P.owner.userId]],
    ])
    // the owner is told once (mentioned); Ana, who wrote in the thread, is told of the reply; ids only
    const notices = await noticesOf(thread.id)
    expect(notices.map((n) => [n.userId, n.type]).sort()).toEqual(
      [
        [P.owner.userId, 'specs.comment.mentioned'],
        [P.ana.userId, 'specs.comment.replied'],
      ].sort(),
    )
    for (const n of notices) {
      expect(n.payload).toEqual({ projectKey: 'CMT', specSlug: expect.any(String), documentKind: 'design', documentId: doc.id, threadId: thread.id, actorName: expect.any(String) })
      expect(n.dedupeKey).toMatch(new RegExp(`^comment:${thread.id}:${n.userId}:\\d+$`))
    }
    expect(JSON.stringify(notices)).not.toContain('decides')
    // activity: ids, source and counts, never the text
    const rows = await activityOf(thread.id)
    expect(rows.map((r) => [r.verb, r.object_type, r.actor])).toEqual([
      ['specs.comment.thread_created', 'spec_comment_thread', P.ana.userId],
      ['specs.comment.replied', 'spec_comment', P.editor.userId],
    ])
    expect(rows[1]!.data).toMatchObject({ project_id: projectId, document_id: doc.id, thread_id: thread.id, anchor: 'range', source: 'person', mentions: 1 })
    const audit = (await w.t.admin`select action from audit_events where action like 'specs.comment.%' and details->>'thread_id' = ${thread.id} order by id`) as Array<{ action: string }>
    expect(audit.map((a) => a.action)).toEqual(['specs.comment.thread_created', 'specs.comment.replied'])
    expect(JSON.stringify(rows)).not.toContain('configurable')
  })

  test('#1284: a notice about a comment on a feature names the document, so that its link can open it', async () => {
    const actor = { userId: P.owner.userId, source: 'person' as const }
    const made = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, actor, projectId, { kind: 'feature', name: 'returns', title: 'Returns' }), actor)
    const thread = await newThread(P.editor, { id: made.id, kind: 'feature' }, kept(`Who decides, ${commentMention(P.owner.userId, 'Owner')}?`))
    expect(thread.status).toBe(201)
    expect((await noticesOf(thread.body.id)).map((n) => n.payload)).toEqual([
      { projectKey: 'CMT', specSlug: null, documentKind: 'feature', documentId: made.id, docName: 'returns', threadId: thread.body.id, actorName: expect.any(String) },
    ])
  })

  test('the anchor keeps covering the same words through 50 random edits around and inside it, and the thread is never orphaned (AC2)', async () => {
    const words = 'copy a read-only link'
    const doc = await newDoc(`Intro paragraph one.\n\nWHEN a reviewer opens the spec THEN the system SHALL ${words} for them.\n\nClosing paragraph two.`)
    const editor = await connect(P.editor, doc)
    const reader = await connect(P.viewer, doc)
    const created = await newThread(P.ana, doc, 'Anchored', selection(editor, doc, words))
    expect(created.status).toBe(201)
    const stored = created.body.anchor
    let seed = 0x5eed_0005
    const random = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31), seed / 2 ** 31)
    for (let k = 0; k < 50; k++) {
      const pm = yjsAdapter.read(editor.doc(), doc.kind)
      const range = yjsAdapter.resolveAnchor(editor.doc(), doc.kind, stored)!
      const spots: number[] = []
      pm.descendants((node, pos) => {
        if (node.isText) for (let p = pos; p <= pos + node.nodeSize; p++) if (p < range.from || p > range.to) spots.push(p)
        return true
      })
      const at = spots[Math.floor(random() * spots.length)]!
      yjsAdapter.edit(
        editor.doc(),
        doc.kind,
        (tr) => {
          if (random() < 0.6) tr.insertText(['x', 'note ', ' more', '42 '][Math.floor(random() * 4)]!, at)
          else {
            const $at = tr.doc.resolve(at)
            const [from, to] = at < range.from ? [Math.max(at - 2, $at.start()), at] : [at, Math.min(at + 2, $at.end())]
            if (to > from) tr.delete(from, to)
          }
        },
        'editor',
      )
    }
    await until(() => sameText(editor, reader, doc), 'the reader has the edits')
    expect(covered(reader, doc, stored)).toBe(words)
    // typed inside the words: the range grows with them; taken out again: the same words
    const range = yjsAdapter.resolveAnchor(editor.doc(), doc.kind, stored)!
    yjsAdapter.edit(editor.doc(), doc.kind, (tr) => tr.insertText('safe ', range.from + 'copy a '.length), 'editor')
    await until(() => covered(reader, doc, stored) === 'copy a safe read-only link', 'the inner insertion is covered')
    const inner = yjsAdapter.resolveAnchor(editor.doc(), doc.kind, stored)!
    yjsAdapter.edit(editor.doc(), doc.kind, (tr) => tr.delete(inner.from + 'copy a '.length, inner.from + 'copy a safe '.length), 'editor')
    await until(() => covered(reader, doc, stored) === words, 'the same words again')
    // the server placed it after each revision and never found it gone
    await tick(500)
    expect((await one(P.ana, doc, created.body.id)).orphanedAt).toBeNull()
    expect(await activityOf(created.body.id)).toHaveLength(1)
  }, 60_000)

  test('deleting the anchored text orphans the thread (with its quote), which can still be resolved; text that comes back un-orphans another (AC3)', async () => {
    const doc = await newDoc('Keep this line.\n\nRemove this sentence entirely.\n\nAnd this one comes back.')
    const editor = await connect(P.editor, doc)
    const gone = await newThread(P.ana, doc, 'On the sentence', selection(editor, doc, 'this sentence'))
    const back = await newThread(P.ana, doc, 'On the other', selection(editor, doc, 'comes back'))
    const orphaned = w.deps.metrics.specsCommentThreadsOrphaned.get({})
    const deleteParagraph = (start: string) =>
      yjsAdapter.edit(
        editor.doc(),
        doc.kind,
        (tr) => {
          tr.doc.descendants((node, pos) => {
            if (node.type.name === 'paragraph' && node.textContent.startsWith(start)) {
              tr.delete(pos, pos + node.nodeSize)
              return false
            }
            return true
          })
        },
        'editor',
      )
    const started = Date.now()
    deleteParagraph('Remove this')
    deleteParagraph('And this one')
    await until(async () => (await one(P.ana, doc, gone.body.id)).orphanedAt !== null && (await one(P.ana, doc, back.body.id)).orphanedAt !== null, 'both orphaned', 5000)
    expect(Date.now() - started).toBeLessThan(5000)
    expect(w.deps.metrics.specsCommentThreadsOrphaned.get({})).toBe(orphaned + 2)
    const t = await one(P.ana, doc, gone.body.id)
    expect(t).toMatchObject({ status: 'open', anchor: { quote: { exact: 'this sentence' } } })
    expect((await activityOf(gone.body.id)).at(-1)).toMatchObject({ verb: 'specs.comment.orphaned', object_type: 'spec_comment_thread', source: 'system', actor: null })
    // still listed, and resolved by its author
    const resolved = await w.call(P.ana, 'POST', `${threadPath(gone.body.id)}/resolve`)
    expect(resolved.status).toBe(200)
    expect(resolved.body).toMatchObject({ status: 'resolved', resolvedBy: P.ana.userId })
    // the other paragraph typed again as it was: its thread is placed by its quote and loses orphaned_at
    yjsAdapter.edit(
      editor.doc(),
      doc.kind,
      (tr) => tr.insert(tr.doc.content.size, tr.doc.type.schema.nodes.paragraph!.create(null, tr.doc.type.schema.text('And this one comes back.'))),
      'editor',
    )
    await until(async () => (await one(P.ana, doc, back.body.id)).orphanedAt === null, 'un-orphaned', 5000)
    expect((await activityOf(back.body.id)).filter((r) => r.verb === 'specs.comment.orphaned')).toHaveLength(1)
  })

  test('words that another sentence says too: without them the thread is on nothing, and with them at its own place again', async () => {
    const line = 'WHEN the link is old THEN the system SHALL print the number of the bike'
    const doc = await newDoc(`A customer gets a ticket with the number of the bike.\n\n${line}\n\nNothing else.`)
    const editor = await connect(P.editor, doc)
    const made = (await newThread(P.ana, doc, 'Which one?', { type: 'quote', quote: { exact: 'the number of the bike', prefix: 'SHALL print ' } })).body
    expect(made.anchor).toMatchObject({ alike: 'words' })
    // what the page takes from a selection says it too
    const found = yjsAdapter.findQuote(editor.doc(), doc.kind, { exact: 'the number of the bike', prefix: 'SHALL print ', suffix: '' })
    const selected = await newThread(P.ana, doc, 'And this?', { type: 'range', ...yjsAdapter.anchorAt(editor.doc(), doc.kind, found.from!, found.to!) })
    expect(selected.body.anchor).toMatchObject({ alike: 'words' })
    const ids = [made.id, selected.body.id]
    const orphaned = async () => Promise.all(ids.map(async (id) => (await one(P.ana, doc, id)).orphanedAt !== null))
    yjsAdapter.edit(editor.doc(), doc.kind, (tr) => tr.delete(found.from!, found.to!), 'editor')
    await until(async () => (await orphaned()).every((is) => is), 'orphaned')
    yjsAdapter.edit(editor.doc(), doc.kind, (tr) => tr.insertText('the number of the bike', found.from), 'editor')
    await until(async () => (await orphaned()).every((is) => !is), 'at its place again')
    for (const id of ids) {
      const { anchor } = await one(P.ana, doc, id)
      expect(yjsAdapter.commentPlaces(editor.doc(), doc.kind, [anchor as never])).toEqual([{ from: found.from!, to: found.to!, textNow: null, isMoved: false }])
    }
  }, 60_000)

  test('the answer changes the text: the thread stays at the new words; words that were moved are followed, and may change at their new place too', async () => {
    const twin = 'WHEN the code is older than 15 minutes THEN the system SHALL refuse it'
    const doc = await newDoc(`Links open once.\n\nWHEN the link is older than 15 minutes THEN the system SHALL refuse it\n\n${twin}\n\nNothing else.`)
    const editor = await connect(P.editor, doc)
    const at = yjsAdapter.findQuote(editor.doc(), doc.kind, { exact: '15 minutes', prefix: 'the link is older than ', suffix: '' })
    const { start, end, quote } = yjsAdapter.anchorAt(editor.doc(), doc.kind, at.from!, at.to!)
    const { id } = (await newThread(P.ana, doc, 'Why so long?', { type: 'range', start, end, quote })).body
    const change = (what: Parameters<typeof yjsAdapter.edit>[2]) => yjsAdapter.edit(editor.doc(), doc.kind, what, 'editor')
    const lineOf = (tr: Transaction, words: string) => {
      let found = { from: 0, to: 0 }
      tr.doc.descendants((node, pos) => {
        if (node.isTextblock && node.textContent.includes(words)) found = { from: pos, to: pos + node.nodeSize }
        return !node.isTextblock
      })
      return found
    }
    /** What the thread is on, as its anchor is stored now. */
    const on = async () => {
      const stored = await one(P.ana, doc, id)
      const [place] = yjsAdapter.commentPlaces(editor.doc(), doc.kind, [stored.anchor as never])
      return { orphaned: stored.orphanedAt !== null, quote: (stored.anchor as { quote: { exact: string } }).quote.exact, start: (stored.anchor as { start: unknown }).start, isMoved: place?.isMoved, textNow: place?.textNow }
    }
    const revisionOf = () => scalar(w.t.admin`select revision::int as n from spec_documents where id = ${doc.id}`)
    /** The check ran after a new revision, and left the thread as it was. */
    const checked = async (line: string) => {
      const before = await revisionOf()
      change((tr) => tr.insertText(line, lineOf(tr, 'open once').to - 1))
      await until(async () => (await revisionOf()) > before, 'the next revision')
      await tick(300)
    }

    change((tr) => {
      const { from } = lineOf(tr, 'the link')
      const first = from + 1 + 'WHEN the link is older than '.length
      tr.insertText('5 minutes', first, first + '15 minutes'.length)
    })
    await checked(' One.')
    expect(await on()).toEqual({ orphaned: false, quote: '15 minutes', start, isMoved: false, textNow: '5 minutes' })

    // as it was, and then to the end of the document
    change((tr) => {
      const { from } = lineOf(tr, 'the link')
      const first = from + 1 + 'WHEN the link is older than '.length
      tr.insertText('15 minutes', first, first + '5 minutes'.length)
    })
    change((tr) => {
      const { from, to } = lineOf(tr, 'the link')
      const line = tr.doc.slice(from, to).content
      tr.insert(tr.doc.content.size, line)
      tr.delete(from, to)
    })
    await until(async () => (await on()).isMoved === false, 'followed to its new place')
    const moved = await on()
    expect(moved).toEqual({ orphaned: false, quote: '15 minutes', start: expect.anything(), isMoved: false, textNow: null })
    expect(moved.start).not.toEqual(start)
    change((tr) => {
      const { from, to } = lineOf(tr, 'the link')
      tr.insertText('Links that are a day old open nothing', from + 1, to - 1)
    })
    await checked(' Two.')
    expect(await on()).toMatchObject({ orphaned: false, quote: '15 minutes', textNow: 'Links that are a day old open nothing' })

    // the line goes: the one that is like it is not its place
    change((tr) => {
      const { from, to } = lineOf(tr, 'a day old')
      tr.delete(from, to)
    })
    await until(async () => (await on()).orphaned, 'orphaned')
    expect(yjsAdapter.toMarkdown(editor.doc(), doc.kind)).toContain(twin)
  }, 60_000)

  test("GRN-6.2: a thread on a suggestion's inserted text stays placed while it waits, and is orphaned when the suggestion is rejected", async () => {
    const doc = await newDoc('Sessions end after a period of inactivity.')
    const made = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/documents/${doc.id}/suggestions`, { kind: 'insert', anchor: { quote: { exact: 'a period of inactivity.' } }, text: ' A locked account opens again after 15 minutes.' }, { 'idempotency-key': crypto.randomUUID() })
    expect(made.status).toBe(201)
    const agent: CommentActor = { userId: P.editor.userId, source: 'agent', sourceDetails: { agentRunId: crypto.randomUUID(), model: 'deepseek-chat' } }
    const thread = await createThread(env, agent, A, doc.id, { anchor: { type: 'quote', quote: { exact: 'after 15 minutes' } }, body: kept('Assumed 15 minutes.') })
    // stored updates of marks alone run the check too: the pending insertion still holds the words
    await tick(3000)
    expect((await one(P.ana, doc, thread.id)).orphanedAt).toBeNull()
    const rejected = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/suggestions/${(made.body as { id: string }).id}/reject`, {})
    expect(rejected.status).toBe(200)
    await until(async () => (await one(P.ana, doc, thread.id)).orphanedAt !== null, 'orphaned after the reject', 15_000)
    expect(await one(P.ana, doc, thread.id)).toMatchObject({ status: 'open', anchor: { quote: { exact: 'after 15 minutes' } } })
  }, 60_000)

  test('a quote alone from a stub MCP actor makes a range thread with the MCP badge; a repeated quote is 409 anchor_ambiguous (AC7)', async () => {
    const doc = await newDoc('Retry the request. Then retry the request again: Retry the request.')
    const mcp: CommentActor = { userId: P.editor.userId, source: 'mcp', sourceRef: 'Test client', sourceDetails: { clientName: 'Test client', clientVersion: '1.0' } }
    const created = w.deps.metrics.specsCommentsCreated.get({ source: 'mcp' })
    const made = await createThread(env, mcp, A, doc.id, { anchor: { type: 'quote', quote: { exact: 'Retry the request.', suffix: ' Then' } }, body: kept('From the desktop app') })
    expect(made.anchor).toMatchObject({ type: 'range', quote: { exact: 'Retry the request.' } })
    const shown = await one(P.viewer, doc, made.id)
    expect(shown.comments[0]).toMatchObject({ source: 'mcp', sourceRef: { clientName: 'Test client', clientVersion: '1.0' }, authorUserId: P.editor.userId })
    expect(w.deps.metrics.specsCommentsCreated.get({ source: 'mcp' })).toBe(created + 1)
    expect((await activityOf(made.id))[0]).toMatchObject({ verb: 'specs.comment.thread_created', source: 'mcp', actor: P.editor.userId })
    const reader = await connect(P.viewer, doc)
    expect(covered(reader, doc, shown.anchor)).toBe('Retry the request.')
    // over HTTP: twice in the text is 409 with the count; not in it at all is 409 anchor_not_found
    const twice = await newThread(P.ana, doc, 'Which one?', { type: 'quote', quote: { exact: 'Retry the request.' } })
    expect(twice.status).toBe(409)
    expect(twice.body.error).toMatchObject({ code: 'anchor_ambiguous', details: { count: 2 } })
    const missing = await newThread(P.ana, doc, 'Where?', { type: 'quote', quote: { exact: 'Not in this document' } })
    expect(missing.status).toBe(409)
    expect(missing.body.error.code).toBe('anchor_not_found')
    // a source in the body is refused: it comes from the caller only
    expect((await w.call(P.ana, 'POST', threadsPath(doc.id), { anchor: { type: 'document' }, body: 'x', source: 'agent' })).status).toBe(400)
  })
})

describe('rights and refusals', () => {
  test('a viewer reads but cannot create, reply or resolve; a non-member mention is 422; another organisation gets 404 (AC5)', async () => {
    const doc = await newDoc('Rights are checked here.')
    const t = await newThread(P.ana, doc, 'A thread')
    expect(t.status).toBe(201)
    expect((await list(P.viewer, doc)).map((x) => x.id)).toEqual([t.body.id])
    expect((await newThread(P.viewer, doc, 'No')).status).toBe(403)
    expect((await reply(P.viewer, t.body.id, 'No')).status).toBe(403)
    expect((await w.call(P.viewer, 'POST', `${threadPath(t.body.id)}/resolve`)).status).toBe(403)
    expect((await w.call(P.viewer, 'POST', `${threadPath(t.body.id)}/read`)).status).toBe(204)
    // the stranger belongs to the organisation, not to the private project
    const refused = w.deps.metrics.specsCommentsRefused.get({ reason: 'mention_not_member' })
    const outside = await reply(P.ana, t.body.id, `${commentMention(P.stranger.userId, 'Stranger')} and ${commentMention(P.ben.userId, 'Ben')}`)
    expect(outside.status).toBe(422)
    expect(outside.body.error).toMatchObject({ code: 'mention_not_member', details: { userIds: [P.stranger.userId] } })
    expect(w.deps.metrics.specsCommentsRefused.get({ reason: 'mention_not_member' })).toBe(refused + 1)
    expect((await w.call(P.stranger, 'GET', threadsPath(doc.id))).status).toBe(404)
    // another organisation: through A's paths and through its own
    expect((await w.call(P.outsider, 'GET', threadsPath(doc.id))).status).toBe(404)
    expect((await w.call(P.outsider, 'POST', `${threadPath(t.body.id, B)}/comments`, { body: 'x' })).status).toBe(404)
    expect((await w.call(P.outsider, 'POST', `${threadPath(t.body.id, B)}/resolve`)).status).toBe(404)
    expect((await w.call(P.outsider, 'PATCH', commentPath(t.body.comments[0].id, B), { body: 'x' })).status).toBe(404)
    expect(await scalar(w.t.admin`select count(*)::int as n from spec_comments where thread_id = ${t.body.id}`)).toBe(1)
  })

  test('a comment holding a test API key is refused with secret_in_comment naming the rule, and nothing is stored (AC6)', async () => {
    const doc = await newDoc('Credentials never belong in comments.')
    const key = kept(['sk', 'live', 'Zq8wE2rT4yU6iO8pA1sD'].join('-'))
    const threads = await scalar(w.t.admin`select count(*)::int as n from spec_comment_threads where document_id = ${doc.id}`)
    const res = await newThread(P.ana, doc, `Deploy with ${key} please`)
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('secret_in_comment')
    expect(typeof res.body.error.details.rule).toBe('string')
    expect(res.text).not.toContain(key)
    expect(await scalar(w.t.admin`select count(*)::int as n from spec_comment_threads where document_id = ${doc.id}`)).toBe(threads)
    const t = await newThread(P.ana, doc, 'Fine')
    expect((await reply(P.ana, t.body.id, `Here: ${key}`)).body.error.code).toBe('secret_in_comment')
    expect((await w.call(P.ana, 'PATCH', commentPath(t.body.comments[0].id), { body: `Edited: ${key}` })).body.error.code).toBe('secret_in_comment')
    const stored = (await w.t.admin`select body from spec_comments c join spec_comment_threads t on t.id = c.thread_id where t.document_id = ${doc.id}`) as Array<{ body: string }>
    expect(stored).toEqual([{ body: 'Fine' }])
  })

  test('idempotent replies, 401, 400 over 4,000 characters, 422 for 11 mentions and for the 201st comment and the 2,001st thread (AC13)', async () => {
    const doc = await newDoc('Limits are counted here.')
    const t = await newThread(P.ana, doc, 'Limits')
    const key = `cmt-${Date.now()}`
    const first = await reply(P.ben, t.body.id, 'Once', {}, { 'idempotency-key': key })
    const again = await reply(P.ben, t.body.id, 'Once', {}, { 'idempotency-key': key })
    expect([first.status, again.status]).toEqual([201, 201])
    expect(again.body).toEqual(first.body)
    expect(await scalar(w.t.admin`select count(*)::int as n from spec_comments where thread_id = ${t.body.id} and body = 'Once'`)).toBe(1)
    expect((await reply(null, t.body.id, 'Signed out')).status).toBe(401)
    expect((await newThread(null, doc, 'Signed out')).status).toBe(401)
    expect((await reply(P.ben, t.body.id, 'a'.repeat(COMMENT_LIMITS.bodyChars + 1))).status).toBe(400)
    expect((await reply(P.ben, t.body.id, 'a'.repeat(COMMENT_LIMITS.bodyChars))).status).toBe(201)
    const eleven = Array.from({ length: 11 }, (_, i) => commentMention(`0190f0e0-0000-7000-8000-${String(i).padStart(12, '0')}`, `P${i}`)).join(' ')
    const many = await reply(P.ben, t.body.id, eleven)
    expect(many.status).toBe(422)
    expect(many.body.error).toMatchObject({ code: 'too_many_mentions', details: { max: 10, count: 11 } })
    // filled to 200 comments: the 201st is refused
    const have = await scalar(w.t.admin`select count(*)::int as n from spec_comments where thread_id = ${t.body.id}`)
    await w.t.admin`
      insert into spec_comments (id, org_id, thread_id, author_user_id, source, body, created_at)
      select gen_random_uuid(), ${A}, ${t.body.id}, ${P.ben.userId}, 'person', 'filler ' || g, now() from generate_series(1, ${COMMENT_LIMITS.commentsPerThread - have}) g`
    const full = await reply(P.ben, t.body.id, 'One too many')
    expect(full.status).toBe(422)
    expect(full.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'comments_per_thread', max: 200 } })
    // a document with 2,000 threads takes no more
    const crowded = await newDoc('Crowded document.')
    await w.t.admin`
      insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, created_by)
      select gen_random_uuid(), ${A}, ${projectId}, ${crowded.id}, '{"type":"document"}'::jsonb, ${P.ana.userId} from generate_series(1, ${COMMENT_LIMITS.threadsPerDocument}) g`
    const tooMany = await newThread(P.ana, crowded, 'One more')
    expect(tooMany.status).toBe(422)
    expect(tooMany.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'threads_per_document', max: 2000 } })
  })

  test('the 31st comment in a minute from one person is 429 with Retry-After; the next minute takes more (AC11)', async () => {
    const doc = await newDoc('Rate limits are counted here.')
    const t = await newThread(P.chen, doc, 'First of thirty')
    expect(t.status).toBe(201)
    for (let i = 2; i <= COMMENT_LIMITS.perMinute; i++) expect((await reply(P.chen, t.body.id, `Comment ${i}`)).status).toBe(201)
    const over = await reply(P.chen, t.body.id, 'The 31st')
    expect(over.status).toBe(429)
    expect(over.body.error.code).toBe('rate_limited')
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThanOrEqual(1)
    // another person is not counted with Chen
    expect((await reply(P.ben, t.body.id, 'Ben is not limited')).status).toBe(201)
    w.clock.now += NEXT_LIMIT_WINDOW_MS
    expect((await reply(P.chen, t.body.id, 'A new minute')).status).toBe(201)
  })
})

describe('concurrent writers', () => {
  test('two replies at the same moment are both stored in arrival order; resolve against a reply ends resolved with the reply kept (AC8)', async () => {
    const doc = await newDoc('Two people at once.')
    const t = await newThread(P.ana, doc, 'Start')
    const [r1, r2] = await Promise.all([reply(P.ben, t.body.id, 'Ben at once'), reply(P.editor, t.body.id, 'Editor at once')])
    expect([r1.status, r2.status]).toEqual([201, 201])
    const rows = (await w.t.admin`select body, seq, created_at from spec_comments where thread_id = ${t.body.id} order by seq`) as Array<{ body: string; seq: string }>
    expect(rows.map((r) => r.body).slice(1).sort()).toEqual(['Ben at once', 'Editor at once'])
    // the thread lists them in the order they were stored
    expect((await one(P.ana, doc, t.body.id)).comments.map((x) => x.body)).toEqual(rows.map((r) => r.body))
    for (let i = 0; i < 5; i++) {
      const [resolved, replied] = await Promise.all([w.call(P.ana, 'POST', `${threadPath(t.body.id)}/resolve`), reply(P.ben, t.body.id, `Reply while resolving ${i}`)])
      expect([resolved.status, replied.status]).toEqual([200, 201])
      const now = await one(P.ana, doc, t.body.id)
      expect(now.status).toBe('resolved')
      expect(now.comments.map((x) => x.body)).toContain(`Reply while resolving ${i}`)
      expect((await w.call(P.ana, 'POST', `${threadPath(t.body.id)}/reopen`)).status).toBe(200)
    }
  })
})

describe('resolving, editing and deleting', () => {
  test('resolve moves the thread under Resolved and tells its author; reopen brings it back; both in activity with who (AC4)', async () => {
    const doc = await newDoc('Resolve and reopen.')
    const t = await newThread(P.ana, doc, 'Please fix')
    // Chen is neither the author nor a moderator
    expect((await w.call(P.chen, 'POST', `${threadPath(t.body.id)}/resolve`)).status).toBe(403)
    const resolved = await w.call(P.editor, 'POST', `${threadPath(t.body.id)}/resolve`)
    expect(resolved.status).toBe(200)
    expect(resolved.body).toMatchObject({ status: 'resolved', resolvedBy: P.editor.userId, resolvedAt: new Date(w.clock.now).toISOString() })
    expect((await list(P.ana, doc, 'open')).map((x) => x.id)).not.toContain(t.body.id)
    expect((await list(P.ana, doc, 'resolved')).map((x) => x.id)).toEqual([t.body.id])
    // resolving again changes nothing
    expect((await w.call(P.editor, 'POST', `${threadPath(t.body.id)}/resolve`)).status).toBe(200)
    expect((await noticesOf(t.body.id)).map((n) => [n.userId, n.type])).toEqual([[P.ana.userId, 'specs.comment.resolved']])
    // a reply leaves it resolved; reopen: true needs the author or a moderator
    expect((await reply(P.chen, t.body.id, 'Still resolved')).body.status).toBe('resolved')
    expect((await reply(P.chen, t.body.id, 'Reopen please', { reopen: true })).status).toBe(403)
    const reopened = await reply(P.ana, t.body.id, 'Not fixed yet', { reopen: true })
    expect(reopened.body).toMatchObject({ status: 'open', resolvedBy: null, resolvedAt: null })
    expect((await w.call(P.ana, 'POST', `${threadPath(t.body.id)}/resolve`)).status).toBe(200)
    expect((await w.call(P.ana, 'POST', `${threadPath(t.body.id)}/reopen`)).body.status).toBe('open')
    const verbs = (await activityOf(t.body.id)).filter((r) => r.verb === 'specs.comment.resolved' || r.verb === 'specs.comment.reopened').map((r) => [r.verb, r.actor])
    expect(verbs).toEqual([
      ['specs.comment.resolved', P.editor.userId],
      ['specs.comment.reopened', P.ana.userId],
      ['specs.comment.resolved', P.ana.userId],
      ['specs.comment.reopened', P.ana.userId],
    ])
  })

  test('an edit that adds Chen tells only Chen; after 7 days an edit is 403; three mentions of Ben in 5 minutes are one notification (AC14)', async () => {
    const doc = await newDoc('Mentions are counted here.')
    const t = await newThread(P.ana, doc, kept(`Hello ${commentMention(P.ben.userId, 'Ben')}`))
    const first = t.body.comments[0]
    expect((await noticesOf(t.body.id)).map((n) => [n.userId, n.type])).toEqual([[P.ben.userId, 'specs.comment.mentioned']])
    const edited = await w.call(P.ana, 'PATCH', commentPath(first.id), { body: kept(`Hello ${commentMention(P.ben.userId, 'Ben')} and ${commentMention(P.chen.userId, 'Chen')}`) })
    expect(edited.status).toBe(200)
    expect(SpecComment.parse(edited.body)).toMatchObject({ mentions: [P.ben.userId, P.chen.userId], editedAt: new Date(w.clock.now).toISOString() })
    expect((await noticesOf(t.body.id)).map((n) => [n.userId, n.type])).toEqual([
      [P.ben.userId, 'specs.comment.mentioned'],
      [P.chen.userId, 'specs.comment.mentioned'],
    ])
    // only the author edits
    expect((await w.call(P.editor, 'PATCH', commentPath(first.id), { body: 'Not mine' })).status).toBe(403)
    // three replies mentioning Ben from Chen in the same 5 minutes: Ben has his one notification still
    const t2 = await newThread(P.chen, doc, 'Another thread')
    for (const n of [1, 2, 3]) expect((await reply(P.chen, t2.body.id, `Ping ${n} ${commentMention(P.ben.userId, 'Ben')}`)).status).toBe(201)
    expect((await noticesOf(t2.body.id)).filter((n) => n.userId === P.ben.userId)).toHaveLength(1)
    // nobody is told of their own comment
    expect((await noticesOf(t2.body.id)).filter((n) => n.userId === P.chen.userId)).toEqual([])
    // the service's clock 7 days and a minute on: the edit window is closed (the sessions' clock stays, so they live)
    const later: CommentsEnv = { ...env, now: () => w.clock.now + EDIT_WINDOW_MS + 60_000 }
    const late = await editComment(later, { userId: P.ana.userId, source: 'person' }, A, first.id, { body: 'Too late' }).catch((err: unknown) => err)
    expect(late).toMatchObject({ code: 'edit_window_closed', status: 403 })
    // and over HTTP, for a comment written 7 days and a minute ago
    await w.t.admin`update spec_comments set created_at = created_at - interval '7 days 1 minute' where id = ${first.id}`
    const closed = await w.call(P.ana, 'PATCH', commentPath(first.id), { body: 'Too late' })
    expect(closed.status).toBe(403)
    expect(closed.body.error.code).toBe('edit_window_closed')
    expect((await one(P.ana, doc, t.body.id)).comments[0]!.body).toContain('Chen')
  })

  test('a deleted comment keeps its author and time with an empty body and no mentions; the author or a moderator deletes (AC15)', async () => {
    const doc = await newDoc('Deleting is final.')
    const t = await newThread(P.ana, doc, kept(`Delete me ${commentMention(P.ben.userId, 'Ben')}`))
    const ben = await reply(P.ben, t.body.id, kept('Ben says something regrettable'))
    const benComment = ben.body.comments[1]
    // Chen may not delete Ana's; Ana deletes hers, the editor (a moderator) Ben's
    expect((await w.call(P.chen, 'DELETE', commentPath(t.body.comments[0].id))).status).toBe(403)
    const gone = await w.call(P.ana, 'DELETE', commentPath(t.body.comments[0].id))
    expect(gone.status).toBe(200)
    const deletedAt = gone.body.deletedAt
    expect(deletedAt).toBe(new Date(w.clock.now).toISOString())
    expect(gone.body).toMatchObject({ authorUserId: P.ana.userId, body: '', mentions: [] })
    expect((await w.call(P.editor, 'DELETE', commentPath(benComment.id))).status).toBe(200)
    // again: the same answer
    expect((await w.call(P.ana, 'DELETE', commentPath(t.body.comments[0].id))).body.deletedAt).toBe(deletedAt)
    const rows = (await w.t.admin`select body, mentions::text[] as mentions from spec_comments where thread_id = ${t.body.id} order by seq`) as Array<{ body: string; mentions: string[] }>
    expect(rows).toEqual([
      { body: '', mentions: [] },
      { body: '', mentions: [] },
    ])
    expect((await one(P.viewer, doc, t.body.id)).comments.map((x) => [x.authorUserId, x.body, x.deletedAt !== null])).toEqual([
      [P.ana.userId, '', true],
      [P.ben.userId, '', true],
    ])
    expect((await w.call(P.ana, 'PATCH', commentPath(t.body.comments[0].id), { body: 'Back?' })).status).toBe(404)
    expect((await activityOf(t.body.id)).map((r) => [r.verb, r.actor])).toEqual([
      ['specs.comment.thread_created', P.ana.userId],
      ['specs.comment.replied', P.ben.userId],
      ['specs.comment.deleted', P.ana.userId],
      ['specs.comment.deleted', P.editor.userId],
    ])
  })

  test('QAL-1: when somebody has another name, and when their account is deleted, the mentions of that person in the comments of others say so, here and in the search', async () => {
    const doc = await newDoc('Who decides?')
    const gone = await w.signIn(uniqueEmail('mentioned'))
    await addMember(w, A, gone, 'editor')
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, gone.userId, 'editor'), { userId: P.owner.userId })
    // somebody else is called the same, and is mentioned in the same comment
    const [kim, ben] = [commentMention(gone.userId, 'Kim Quokkason'), commentMention(P.ben.userId, 'Kim Quokkason')]
    const t = await newThread(P.ana, doc, kept(`${kim} or ${ben}, who decides? I asked Kim before.`))
    const other = await reply(P.chen, t.body.id, kept(`Not ${kim}, I think`))
    expect([t.status, other.status]).toEqual([201, 201])
    const words = async () => ((await w.t.admin`select text from spec_search_chunks where object_type = 'comment' and document_id = ${doc.id} order by text`) as Array<{ text: string }>).map((r) => r.text).join('\n')
    await w.t.db.withOrg(A, (tx) => indexThread(tx, t.body.id))
    expect((await words()).match(/Kim Quokkason/g)).toHaveLength(3)

    // another name from today: the comment does not count as edited, and somebody of the old name keeps it
    const renamed = { was: ['Kim Quokkason'], now: 'Kim Wombatson' }
    expect(await forgetMentions(w.t.db, gone.userId, renamed)).toBe(2)
    const since = (await one(P.viewer, doc, t.body.id)).comments
    expect(since.map((x) => [x.body, x.mentions, x.editedAt])).toEqual([
      [`${commentMention(gone.userId, 'Kim Wombatson')} or ${ben}, who decides? I asked Kim before.`, [gone.userId, P.ben.userId], null],
      [`Not ${commentMention(gone.userId, 'Kim Wombatson')}, I think`, [gone.userId], null],
    ])
    expect([(await words()).match(/Kim Quokkason/g)?.length, (await words()).match(/Kim Wombatson/g)?.length]).toEqual([1, 2])
    expect(await forgetMentions(w.t.db, gone.userId, renamed)).toBe(0)

    expect(await forgetMentions(w.t.db, gone.userId)).toBe(2)
    const after = (await one(P.viewer, doc, t.body.id)).comments
    expect(after.map((x) => [x.authorUserId, x.body, x.mentions, x.editedAt])).toEqual([
      [P.ana.userId, `@Deleted user or ${ben}, who decides? I asked Kim before.`, [P.ben.userId], null],
      [P.chen.userId, 'Not @Deleted user, I think', [], null],
    ])
    expect((await words()).match(/Kim Quokkason/g)).toHaveLength(1)
    // again, and for somebody whom nobody mentions
    expect(await forgetMentions(w.t.db, gone.userId)).toBe(0)
    expect(await forgetMentions(w.t.db, Bun.randomUUIDv7())).toBe(0)
  })
})

// ── EDT-8: ratings of the agent's threads ───────────────────────────────────

/** A skill of the project (SSK-1), made through the route as the owner. */
async function newSkill(project: string, name: string, title: string): Promise<string> {
  const res = await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${project}/documents`, { kind: 'skill', name, title, description: `Use it for ${title}.`, category: 'requirements' }, { 'idempotency-key': crypto.randomUUID() })
  expect(res.status).toBe(201)
  return (res.body as { id: string }).id
}

/** An Ask the agent answer of `who` in the project that used these skills (AGT-3's `skill_ids`), as a turn leaves it. */
async function answerWith(who: Person, project: string, skillIds: readonly string[]): Promise<{ chatId: string; messageId: string }> {
  const chatId = crypto.randomUUID()
  const messageId = crypto.randomUUID()
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id, title) values (${chatId}, ${A}, ${project}, ${who.userId}, 'EDT-8 chat')`
  await w.t.admin`
    insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, skill_ids, created_at, finished_at)
    values (${messageId}, ${A}, ${chatId}, 'agent', 'Answered.', 'done', ${`{${skillIds.join(',')}}`}::uuid[], now(), now())`
  return { chatId, messageId }
}

/** A thread the chat's agent started on `doc` for `who` (AGT-2's comment through the Specs tools). */
const agentThread = (who: Person, doc: Doc, turn: { chatId: string; messageId: string } | null, body = 'Should this be a setting?') =>
  createThread(env, { userId: who.userId, source: 'agent', sourceDetails: turn ? { agentChatId: turn.chatId, agentChatMessageId: turn.messageId } : { agentRunId: crypto.randomUUID(), model: 'deepseek-chat' } }, A, doc.id, { anchor: { type: 'document' }, body: kept(body) })

const resolve = (who: Person | null, threadId: string, body?: unknown, orgId = A) => w.call(who, 'POST', `${threadPath(threadId, orgId)}/resolve`, body)
const ratedSkills = async (threadId: string) => ((await w.t.admin`select rated_skill_ids::text[] as ids from spec_comment_threads where id = ${threadId}`) as Array<{ ids: string[] }>)[0]!.ids

describe('EDT-8: rating the threads an agent started', () => {
  test("resolving an agent's thread takes a rating with who and when and the answer's skills; a person's thread refuses one; a double click rates once; again replaces it; skip and reopen keep it", async () => {
    const doc = await newDoc('Ratings are given here.')
    const [s1, s2] = [await newSkill(projectId, `rate-a-${specs}`, 'Rate A'), await newSkill(projectId, `rate-b-${specs}`, 'Rate B')]
    const turn = await answerWith(P.ana, projectId, [s1, s2])
    const byAgent = await agentThread(P.ana, doc, turn)
    const byPerson = (await newThread(P.ana, doc, 'A person asks')).body
    const listed = await list(P.ana, doc)
    expect(listed.find((t) => t.id === byAgent.id)).toMatchObject({ byAgent: true, agentRating: null, ratedBy: null, ratedByName: null, ratedAt: null })
    expect(listed.find((t) => t.id === byPerson.id)).toMatchObject({ byAgent: false, agentRating: null })

    // a person's thread takes no rating, and the refused resolve leaves it open
    const refused = await resolve(P.ana, byPerson.id, { rating: 'up' })
    expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([400, 'validation_failed', { field: 'rating', reason: 'not_agent_thread' }])
    expect((await one(P.ana, doc, byPerson.id)).status).toBe('open')
    // a rating that is none of the two, a viewer, a commenter who did not start it, signed out, another organisation
    expect((await resolve(P.ana, byAgent.id, { rating: 'meh' })).status).toBe(400)
    expect((await resolve(P.ana, byAgent.id, { rating: 'up', extra: 1 })).status).toBe(400)
    expect((await resolve(P.viewer, byAgent.id, { rating: 'up' })).status).toBe(403)
    expect((await resolve(P.chen, byAgent.id, { rating: 'up' })).status).toBe(403)
    expect((await resolve(null, byAgent.id, { rating: 'up' })).status).toBe(401)
    expect((await resolve(P.outsider, byAgent.id, { rating: 'up' }, B)).status).toBe(404)
    expect((await one(P.ana, doc, byAgent.id)).agentRating).toBeNull()

    // Ana, for whom the agent wrote it: useful; the answer's two skills are kept with it
    const up = await resolve(P.ana, byAgent.id, { rating: 'up' })
    expect(up.status).toBe(200)
    expect(SpecCommentThread.parse(up.body)).toMatchObject({ status: 'resolved', byAgent: true, agentRating: 'up', ratedBy: P.ana.userId, ratedAt: new Date(w.clock.now).toISOString() })
    expect((await ratedSkills(byAgent.id)).sort()).toEqual([s1, s2].sort())
    // a double click: the same rating again changes nothing and records nothing
    expect((await resolve(P.ana, byAgent.id, { rating: 'up' })).status).toBe(200)
    const rated = () => activityOf(byAgent.id).then((rows) => rows.filter((r) => r.verb === 'specs.comment.resolved').map((r) => [r.actor, r.data.rating ?? null]))
    expect(await rated()).toEqual([[P.ana.userId, 'up']])

    // the editor (a moderator) finds it was not useful: the thread's one rating is now theirs
    w.clock.now += 1000
    const down = await resolve(P.editor, byAgent.id, { rating: 'down' })
    expect(down.body).toMatchObject({ status: 'resolved', agentRating: 'down', ratedBy: P.editor.userId, ratedAt: new Date(w.clock.now).toISOString(), resolvedBy: P.ana.userId })
    expect(await rated()).toEqual([
      [P.ana.userId, 'up'],
      [P.editor.userId, 'down'],
    ])
    // reopening keeps it; resolving without a rating (skip) keeps it too
    expect((await w.call(P.ana, 'POST', `${threadPath(byAgent.id)}/reopen`)).body).toMatchObject({ status: 'open', agentRating: 'down' })
    const skipped = await resolve(P.ana, byAgent.id)
    expect(skipped.body).toMatchObject({ status: 'resolved', agentRating: 'down', ratedBy: P.editor.userId })
    expect((await resolve(P.ana, byAgent.id, {})).status).toBe(200)
    // the chat deleted and purged: the thread keeps the skills it was rated with
    await w.t.admin`delete from spec_agent_chats where id = ${turn.chatId}`
    expect((await ratedSkills(byAgent.id)).sort()).toEqual([s1, s2].sort())
    // no notification to oneself; the comment text is in no activity row
    expect((await noticesOf(byAgent.id)).map((n) => n.type)).toEqual([])
    expect(JSON.stringify(await activityOf(byAgent.id))).not.toContain('Should this be a setting?')
  })

  test("an agent job's thread and an automation's agent run take a rating with no skill; an automation's own comment does not", async () => {
    const doc = await newDoc('Jobs and automations comment here.')
    const job = await agentThread(P.ana, doc, null)
    expect((await resolve(P.ana, job.id, { rating: 'down' })).body).toMatchObject({ byAgent: true, agentRating: 'down' })
    expect(await ratedSkills(job.id)).toEqual([])
    const run = await createThread(env, { userId: P.ana.userId, source: 'automation', sourceDetails: { automationId: crypto.randomUUID(), automationName: 'Nightly', agentRunId: crypto.randomUUID() } }, A, doc.id, { anchor: { type: 'document' }, body: kept('An automation run of the agent asks.') })
    expect((await resolve(P.ana, run.id, { rating: 'up' })).body).toMatchObject({ byAgent: true, agentRating: 'up' })
    const plain = await createThread(env, { userId: P.ana.userId, source: 'automation', sourceDetails: { automationId: crypto.randomUUID(), automationName: 'Labeller' } }, A, doc.id, { anchor: { type: 'document' }, body: kept('An automation notes.') })
    expect(plain.byAgent).toBe(false)
    expect((await resolve(P.ana, plain.id, { rating: 'up' })).status).toBe(400)
    const mcp = await createThread(env, { userId: P.ana.userId, source: 'mcp', sourceDetails: { clientName: 'Stub' } }, A, doc.id, { anchor: { type: 'document' }, body: kept('An MCP client asks.') })
    expect((await resolve(P.ana, mcp.id, { rating: 'up' })).status).toBe(400)
  })
})

describe('EDT-8: the ratings per skill and month', () => {
  test('counts per skill of the month for Admins and Owners: two skills of one answer, a deleted skill, no skill, another month; others are refused', async () => {
    const owner = { userId: P.owner.userId, source: 'person' as const }
    const admin = c.members.A.admin
    const project = await w.t.db.withOrg(
      A,
      async (tx) => {
        const made = await createProject(tx, sctx, owner, { name: 'Ratings', key: `RT${Date.now().toString(36).slice(-4).toUpperCase()}`, description: 'EDT-8', visibility: 'private' })
        await putMember(tx, sctx, owner, made.id, admin.userId, 'admin')
        await putMember(tx, sctx, owner, made.id, P.editor.userId, 'editor')
        await putMember(tx, sctx, owner, made.id, P.viewer.userId, 'viewer')
        return made.id
      },
      { userId: P.owner.userId },
    )
    const doc = await w.t.db.withOrg(
      A,
      async (tx) => {
        const made = await createSpec(tx, sctx, owner, project, { name: 'Rated', type: 'feature', description: 'EDT-8', markdown: { design: '# Design\n\nRated.\n' } })
        const d = made.documents.find((x) => x.kind === 'design') ?? made.documents[0]!
        return { id: d.id, kind: d.kind as SpecDocumentKind }
      },
      { userId: P.owner.userId },
    )
    const [review, split, gone] = [await newSkill(project, 'review', 'Review requirements'), await newSkill(project, 'split', 'Split into work items'), await newSkill(project, 'gone-soon', 'Gone soon')]
    const rate = async (skills: string[] | null, rating: 'up' | 'down' | null) => {
      const t = await agentThread(P.owner, doc, skills ? await answerWith(P.owner, project, skills) : null)
      if (rating) expect((await resolve(P.owner, t.id, { rating })).status).toBe(200)
      return t.id
    }
    await rate([review, split], 'up')
    await rate([review], 'down')
    await rate(null, 'up')
    await rate([gone], 'down')
    await rate([split], null)
    const lastMonth = await rate([split], 'up')
    await w.t.admin`update spec_comment_threads set rated_at = rated_at - interval '40 days' where id = ${lastMonth}`
    expect((await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/spec-projects/${project}/skills/${gone}`)).status).toBe(204)
    // a person thread, rated never, and a thread of another project count nowhere
    await newThread(P.owner, doc, 'A person thread')

    const now = new Date(w.clock.now)
    const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`
    const path = (q = '') => `/api/v1/orgs/${A}/spec-projects/${project}/skills/ratings${q}`
    const res = await w.call(admin, 'GET', path(`?month=${month}`))
    expect(res.status).toBe(200)
    expect(SkillRatings.parse(res.body)).toEqual({
      month,
      items: [
        { skill: { id: review, name: 'review', title: 'Review requirements', deleted: false }, up: 1, down: 1 },
        { skill: { id: gone, name: 'gone-soon', title: 'Gone soon', deleted: true }, up: 0, down: 1 },
        { skill: { id: split, name: 'split', title: 'Split into work items', deleted: false }, up: 1, down: 0 },
        { skill: null, up: 1, down: 0 },
      ],
      total: { up: 2, down: 2 },
    })
    // the current month by default; the owner too
    expect((await w.call(P.owner, 'GET', path())).body).toEqual(res.body)
    // the month before holds the one moved there
    const before = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 1)
    const prev = `${before.getUTCFullYear()}-${String(before.getUTCMonth() + 1).padStart(2, '0')}`
    const moved = await w.t.admin`select to_char(rated_at at time zone 'UTC', 'YYYY-MM') as m from spec_comment_threads where id = ${lastMonth}` as Array<{ m: string }>
    const other = (await w.call(admin, 'GET', path(`?month=${moved[0]!.m}`))).body as SkillRatings
    expect(other.items).toContainEqual({ skill: { id: split, name: 'split', title: 'Split into work items', deleted: false }, up: 1, down: 0 })
    expect(moved[0]!.m <= prev).toBe(true)
    // a month nothing was rated in
    expect((await w.call(admin, 'GET', path('?month=2030-01'))).body).toEqual({ month: '2030-01', items: [], total: { up: 0, down: 0 } })
    // refused: an Editor, a Viewer, signed out, a bad month, another organisation
    expect((await w.call(P.editor, 'GET', path())).status).toBe(403)
    expect((await w.call(P.viewer, 'GET', path())).status).toBe(403)
    expect((await w.call(null, 'GET', path())).status).toBe(401)
    for (const bad of ['2026-13', '1999-01', '2026-1', 'december']) expect((await w.call(admin, 'GET', path(`?month=${bad}`))).status).toBe(400)
    expect((await w.call(P.outsider, 'GET', path())).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', `/api/v1/orgs/${B}/spec-projects/${project}/skills/ratings`)).status).toBe(404)
  })
})

test('a word of a comment is corrected also when somebody it mentions has left the project; who is mentioned anew must read it', async () => {
  const doc = await newDoc('Who left.')
  const member = `/api/v1/orgs/${A}/spec-projects/${projectId}/members/${P.stranger.userId}`
  expect((await w.call(P.owner, 'PUT', member, { role: 'commenter' })).status).toBe(200)
  const asked = `${commentMention(P.stranger.userId, 'Stranger')}, is it tne same?`
  const t = await newThread(P.ana, doc, asked)
  expect(t.status).toBe(201)
  const path = commentPath(t.body.comments[0].id)
  expect((await w.call(P.owner, 'DELETE', member)).status).toBe(204)
  const corrected = await w.call(P.ana, 'PATCH', path, { body: asked.replace('tne', 'the') })
  expect(corrected.status).toBe(200)
  expect(corrected.body).toMatchObject({ body: asked.replace('tne', 'the'), mentions: [P.stranger.userId] })
  expect((await w.call(P.ana, 'PATCH', path, { body: `${asked} ${commentMention(P.outsider.userId, 'Outsider')}` })).body.error).toMatchObject({ code: 'mention_not_member', details: { userIds: [P.outsider.userId] } })
  // taken out and put in again is anew
  expect((await w.call(P.ana, 'PATCH', path, { body: 'Is it the same?' })).status).toBe(200)
  expect((await w.call(P.ana, 'PATCH', path, { body: asked })).status).toBe(422)
})

describe('who hears the next answer within the same 5 minutes', () => {
  const waiting = async (person: Person, threadId: string) =>
    (await w.t.admin<Array<{ type: string }>>`select type from notifications where user_id = ${person.userId} and payload->>'threadId' = ${threadId} and read_at is null and archived_at is null order by created_at`).map((n) => n.type)
  const seen = (person: Person, threadId: string) => w.t.admin`update notifications set read_at = now() where user_id = ${person.userId} and payload->>'threadId' = ${threadId}`

  test('one message while it waits to be read; a new one after it was read, and when the next comment names the person', async () => {
    const doc = await newDoc('A quick talk.')
    const t = await newThread(P.ana, doc, 'Why ten minutes?')
    await reply(P.ben, t.body.id, 'Let me look.')
    await reply(P.ben, t.body.id, 'Because of the old one.')
    expect(await waiting(P.ana, t.body.id)).toEqual(['specs.comment.replied'])
    // she read it and went away: what Ben writes a minute later is news again
    await seen(P.ana, t.body.id)
    await reply(P.ben, t.body.id, 'No: because of the audit.')
    expect(await waiting(P.ana, t.body.id)).toEqual(['specs.comment.replied'])
    // not read yet, and now somebody waits for her: the message says so, in place of the other
    await reply(P.chen, t.body.id, `Please decide, ${commentMention(P.ana.userId, 'Ana')}`)
    expect(await waiting(P.ana, t.body.id)).toEqual(['specs.comment.mentioned'])
    // which no later answer takes the place of
    await reply(P.ben, t.body.id, 'Agreed.')
    expect(await waiting(P.ana, t.body.id)).toEqual(['specs.comment.mentioned'])
    // and the end of it is heard by whoever read all that
    await seen(P.ana, t.body.id)
    expect((await w.call(P.editor, 'POST', `${threadPath(t.body.id)}/resolve`)).status).toBe(200)
    expect(await waiting(P.ana, t.body.id)).toEqual(['specs.comment.resolved'])
    // one email of each type, however often she read
    const emails = await w.t.admin<Array<{ template: string }>>`select template from email_outbox where user_id = ${P.ana.userId} and dedupe_key like ${`comment:${t.body.id}:%`} order by template`
    expect(emails.map((e) => e.template)).toEqual([...new Set(emails.map((e) => e.template))])
  })
})

describe('a long discussion in the inbox', () => {
  test('one line for a thread, however long it goes on; that somebody asked the person stays beside it; other threads and people keep theirs', async () => {
    const doc = await newDoc('A long talk.')
    const [t, other] = [await newThread(P.ana, doc, 'Why ten minutes?'), await newThread(P.ana, doc, 'And why five?')]
    const lines = async (person: Person) =>
      (await w.t.admin<Array<{ type: string; threadId: string }>>`
        select type, payload->>'threadId' as "threadId" from notifications where user_id = ${person.userId} and payload->>'documentId' = ${doc.id} and read_at is null and archived_at is null order by created_at, id`)
        .map((n) => [n.type.split('.').at(-1), n.threadId === t.body.id ? 'long' : 'other'].join(' '))
    const later = () => (w.clock.now += 6 * 60_000)
    await reply(P.ben, other.body.id, 'Because.')
    for (let n = 1; n <= 3; n++) {
      later()
      await reply(P.ben, t.body.id, `Answer ${n}`)
      await reply(P.chen, t.body.id, `And ${n}`)
    }
    expect(await lines(P.ana)).toEqual(['replied other', 'replied long'])
    expect(await lines(P.ben)).toEqual(['replied long'])
    later()
    await reply(P.chen, t.body.id, `What do you say, ${commentMention(P.ana.userId, 'Ana')}?`)
    expect(await lines(P.ana)).toEqual(['replied other', 'mentioned long'])
    later()
    await reply(P.ben, t.body.id, 'I say five.')
    expect(await lines(P.ana)).toEqual(['replied other', 'mentioned long', 'replied long'])
    later()
    expect((await w.call(P.editor, 'POST', `${threadPath(t.body.id)}/resolve`)).status).toBe(200)
    expect(await lines(P.ana)).toEqual(['replied other', 'mentioned long', 'resolved long'])
    // none is gone: what gave way is archived
    expect((await noticesOf(t.body.id)).filter((n) => n.userId === P.ana.userId)).toHaveLength(6)
  })
})

describe('unread markers', () => {
  test('a reply by someone else marks the thread unread; opening it clears the dot, which stays cleared (AC10)', async () => {
    const doc = await newDoc('Unread dots.')
    const t = await newThread(P.ana, doc, 'Mine')
    expect((await one(P.ana, doc, t.body.id)).unread).toBe(false)
    const first = await reply(P.ben, t.body.id, 'A reply')
    await reply(P.chen, t.body.id, 'Another one')
    expect(await one(P.ana, doc, t.body.id)).toMatchObject({ unread: true, newFrom: first.body.comments.at(-1).id })
    expect((await w.call(P.ana, 'POST', `${threadPath(t.body.id)}/read`)).status).toBe(204)
    expect((await one(P.ana, doc, t.body.id)).unread).toBe(false)
    expect((await one(P.ana, doc, t.body.id)).newFrom).toBeUndefined()
    // Ben's own reply is not unread to Ben
    expect((await one(P.ben, doc, t.body.id)).unread).toBe(true)
    await w.call(P.ben, 'POST', `${threadPath(t.body.id)}/read`)
    w.clock.now += 1000
    await reply(P.ben, t.body.id, 'Another')
    expect((await one(P.ben, doc, t.body.id)).unread).toBe(false)
    expect((await one(P.ana, doc, t.body.id)).unread).toBe(true)
  })
})

describe('the personal export', () => {
  test('comments.json holds the person’s comments with their thread and document; comment-reads.json their read markers; suggestions.json what they proposed', async () => {
    const doc = await newDoc('Exported comments.')
    const propose = (who: Person, text: string) => w.call(who, 'POST', `/api/v1/orgs/${A}/documents/${doc.id}/suggestions`, { kind: 'insert', anchor: { quote: { exact: 'Exported comments.' } }, text }, { 'idempotency-key': crypto.randomUUID() })
    const proposed = await propose(P.chen, ' Chen proposes this.')
    expect([proposed.status, (await propose(P.ana, ' And Ana that.')).status]).toEqual([201, 201])
    const t = await newThread(P.chen, doc, kept('Chen wrote this for the export'))
    expect((await w.call(P.chen, 'PATCH', threadPath(t.body.id), { kind: 'missing' })).status).toBe(200)
    await w.call(P.chen, 'POST', `${threadPath(t.body.id)}/read`)
    const files: Record<string, unknown> = {}
    const counts: Record<string, number> = {}
    const ctx = {
      userId: P.chen.userId,
      db: w.t.db,
      archive: {
        addJson: (name: string, value: unknown) => void (files[name] = value),
        addRedactedJson: (name: string, value: unknown) => void (files[name] = value),
      },
      count: (name: string, n: number) => void (counts[name] = (counts[name] ?? 0) + n),
    } as unknown as ExportPartContext
    await commentsPart(ctx)
    const comments = files['comments.json'] as Array<Record<string, unknown>>
    expect(comments.find((x) => x.id === t.body.comments[0].id)).toEqual({
      id: t.body.comments[0].id,
      orgId: A,
      thread: { id: t.body.id, projectId, documentId: doc.id, kind: 'missing' },
      authorUserId: P.chen.userId,
      source: 'person',
      sourceRef: null,
      body: 'Chen wrote this for the export',
      mentions: [],
      editedAt: null,
      deletedAt: null,
      createdAt: t.body.comments[0].createdAt,
    })
    expect(comments.every((x) => x.authorUserId === P.chen.userId)).toBe(true)
    expect(counts.comments).toBe(comments.length)
    const reads = files['comment-reads.json'] as Array<Record<string, unknown>>
    expect(reads).toContainEqual({ orgId: A, threadId: t.body.id, userId: P.chen.userId, lastReadAt: expect.any(String) })
    expect(counts.commentReads).toBe(reads.length)
    // the page and the guide promise the suggestions too: one's own, never another person's
    const suggestions = files['suggestions.json'] as Array<Record<string, unknown>>
    expect(suggestions.filter((x) => x.documentId === doc.id)).toEqual([
      expect.objectContaining({ id: (proposed.body as { id: string }).id, orgId: A, projectId, authorUserId: P.chen.userId, source: 'person', kind: 'insert', before: '', after: ' Chen proposes this.', status: 'pending', decidedAt: null }),
    ])
    expect(counts.suggestions).toBe(suggestions.length)
  })
})

describe('500 threads', () => {
  test('the list of 500 threads and creating a comment are fast (list under 300 ms, create p95 under 200 ms)', async () => {
    const doc = await newDoc('A busy document.')
    await w.t.admin`
      with t as (
        insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, created_by, created_at, updated_at)
        select gen_random_uuid(), ${A}, ${projectId}, ${doc.id}, '{"type":"document"}'::jsonb, ${P.ana.userId}, now() - (g || ' seconds')::interval, now()
        from generate_series(1, 500) g
        returning id
      )
      insert into spec_comments (id, org_id, thread_id, author_user_id, source, body)
      select gen_random_uuid(), ${A}, t.id, ${P.ana.userId}, 'person', 'Seeded comment' from t`
    // warm up, then the list
    await list(P.ben, doc)
    const listed: number[] = []
    for (let i = 0; i < 5; i++) {
      const started = performance.now()
      const items = await list(P.ben, doc)
      listed.push(performance.now() - started)
      expect(items).toHaveLength(500)
    }
    const times: number[] = []
    for (let i = 0; i < 40; i++) {
      if (i % 25 === 0) w.clock.now += NEXT_LIMIT_WINDOW_MS
      const started = performance.now()
      const res = await newThread(P.ben, doc, `Comment ${i}`)
      times.push(performance.now() - started)
      expect(res.status).toBe(201)
    }
    const median = [...listed].sort((a, b) => a - b)[2]!
    const p95 = [...times].sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1]!
    console.log(`[SPC-05] 500 threads: list median ${median.toFixed(1)} ms; create p95 ${p95.toFixed(1)} ms`)
    expect(median).toBeLessThan(300)
    expect(p95).toBeLessThan(200)
  }, 60_000)
})
