/**
 * RVW-1 on PostgreSQL, through the API and SPC-02's live documents: the kind of a comment thread, the change it offers and
 * the place it contradicts; the list by kind and the counts of a project; no second finding of a kind on a passage, also when
 * the passage was moved or slightly changed; who may set a kind; what a reader without rights on the other place is told; the
 * job that reads the kinds of old threads from their labels; the migration on a database with threads; the counts of
 * 1,000 documents with 20,000 threads; and a finding that somebody calls not a problem (RVW-2). Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createDb, type Db } from '@nexgile/db'
import { FINDING_KINDS, ProjectFindingCounts, SpecCommentThread, SpecCommentThreadList, type CommentAnchor, type CreateCommentThreadBody, type FindingKind } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { guestRows } from '../../../test/helpers/guests.ts'
import { addKnowledgeFile, readByOnly } from '../../../test/helpers/knowledge-file.ts'
import { madeUpRepository } from '../../../test/helpers/tree-run.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { applyServerChange, readLiveDocument, startCollab, type CollabService } from '../collab/index.ts'
import { allFindings, kindsFromLabels, openFindingCounts, wordsAround } from '../comment-kinds.ts'
import { commentsEnv, createThread, reconcileOrphans, type CommentActor, type CommentsEnv } from '../comments.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let service: CollabService
let collabDb: Db
let env: CommentsEnv
let A = ''
let B = ''
let projectId = ''
/** A private project of A where Ana has no role. */
let closedProject = ''
let sctx: SpecsContext
/** Ana and Ben may comment; the editor moderates; the stranger is in the organisation, not the project. */
const P = {} as Record<'owner' | 'editor' | 'ana' | 'ben' | 'viewer' | 'stranger' | 'outsider', Person>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'knd')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  const run = Date.now().toString(36)
  for (const name of ['ana', 'ben', 'stranger'] as const) {
    P[name] = await w.signIn(`knd-${name}-${run}@a.test`)
    await addMember(w, A, P[name], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const actor = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      projectId = (await createProject(tx, sctx, actor, { name: 'Kinds', key: 'KND', description: 'RVW-1', visibility: 'private' })).id
      closedProject = (await createProject(tx, sctx, actor, { name: 'Closed', key: 'CLO', description: 'RVW-1', visibility: 'private' })).id
      await putMember(tx, sctx, actor, projectId, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, projectId, P.ana.userId, 'commenter')
      await putMember(tx, sctx, actor, projectId, P.ben.userId, 'commenter')
      await putMember(tx, sctx, actor, projectId, P.viewer.userId, 'viewer')
    },
    { userId: P.owner.userId },
  )
  collabDb = await createDb({ url: w.t.url, env: 'test', poolMax: 8, acquireTimeoutMs: 3000, statementTimeoutMs: 5000 })
  service = await startCollab({
    db: collabDb,
    config: { ...w.deps.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: w.deps.logger,
    authenticator: w.deps.authenticator,
    audit: w.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
  env = commentsEnv(w.deps)
}, 120_000)

afterAll(async () => {
  await service?.close()
  await collabDb?.close()
  await w?.close()
}, 60_000)

// every test starts with the comment limit of a minute unused
beforeEach(() => {
  w.clock.now += 121_000
})

interface Doc {
  id: string
  specId: string
  kind: SpecDocumentKind
}

let specs = 0
async function newSpec(markdown: { requirements?: string; design?: string }, inProject = projectId, title = `Kinds ${++specs}`): Promise<Doc> {
  const kind = markdown.design ? 'design' : 'requirements'
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const made = await createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, inProject, { name: title, type: 'feature', description: 'RVW-1', markdown })
      return { id: made.documents.find((d) => d.kind === kind)!.id, specId: made.spec.id, kind }
    },
    { userId: P.owner.userId },
  )
}
const SHOP = `# Requirements: Refunds

## Requirement 1: Ask for a refund

### Acceptance Criteria

1. WHEN a shopper asks within 30 days THE SYSTEM SHALL refund the order
2. WHEN the parcel was opened THE SYSTEM SHALL refund half of the price
3. WHEN a refund is made THE SYSTEM SHALL write to the shopper
`
const newDoc = (body: string) => newSpec({ design: `# Design\n\n${body}\n` })

const org = (id = A) => `/api/v1/orgs/${id}`
const threadsPath = (doc: Pick<Doc, 'id'>, orgId = A) => `${org(orgId)}/documents/${doc.id}/comment-threads`
const threadPath = (threadId: string, orgId = A) => `${org(orgId)}/comment-threads/${threadId}`
const countsPath = (project = projectId, orgId = A) => `${org(orgId)}/spec-projects/${project}/comment-counts`
type Extra = Partial<Pick<CreateCommentThreadBody, 'kind' | 'offer' | 'other'>>
const on = (exact: string | null) => (exact === null ? { type: 'document' as const } : { type: 'quote' as const, quote: { exact } })
const post = (who: Person | null, doc: Doc, exact: string | null, extra: Extra = {}, body = 'This cannot be right.', headers?: Record<string, string>) =>
  w.call(who, 'POST', threadsPath(doc), { anchor: on(exact), body, ...extra }, headers)
async function made(who: Person, doc: Doc, exact: string | null, extra: Extra = {}, body?: string) {
  const res = await post(who, doc, exact, extra, body)
  expect([res.status, res.status === 201 ? null : res.body]).toEqual([201, null])
  return SpecCommentThread.parse(res.body)
}
const list = async (who: Person, doc: Doc, query = '') => {
  const res = await w.call(who, 'GET', `${threadsPath(doc)}${query}`)
  expect(res.status).toBe(200)
  return SpecCommentThreadList.parse(res.body).items
}
const counts = async (who: Person, project = projectId) => {
  const res = await w.call(who, 'GET', countsPath(project))
  expect(res.status).toBe(200)
  return ProjectFindingCounts.parse(res.body)
}
const countsOf = async (doc: Doc) => (await counts(P.viewer)).documents.find((d) => d.documentId === doc.id)?.counts ?? null
const setKind = (who: Person | null, threadId: string, kind: unknown, orgId = A) => w.call(who, 'PATCH', threadPath(threadId, orgId), { kind })
const threadsIn = async (doc: Doc) => ((await w.t.admin`select count(*)::int as n from spec_comment_threads where document_id = ${doc.id}`) as Array<{ n: number }>)[0]!.n
const refused = (res: { status: number; body: { error?: { code?: string; message?: string; details?: unknown } } }) => [res.status, res.body.error?.code]
/** The first thing that is wrong with the input, as `path message`. */
const problem = (res: { body: { error?: { details?: unknown } } }) => {
  const [first] = (res.body.error?.details ?? []) as Array<{ path?: string; message?: string }>
  return `${first?.path} ${first?.message}`
}

/** The agent of a person (`comment_on_document`). */
const agent = (who: Person): CommentActor => ({ userId: who.userId, source: 'agent', sourceDetails: { agentChatId: Bun.randomUUIDv7(), agentChatMessageId: Bun.randomUUIDv7() } })
const byAgent = (doc: Doc, exact: string | null, body: string, extra: Extra = {}) => createThread({ ...env, rateLimits: undefined }, agent(P.editor), A, doc.id, { anchor: on(exact), body, unlessSame: true, ...extra } as never)

async function rewrite(doc: Doc, change: (markdown: string) => string): Promise<void> {
  await applyServerChange(A, doc.id, { kind: 'api', actorUserId: P.owner.userId, ref: 'rvw-1-test' }, ({ doc: live, adapter, kind }) => adapter.applyMarkdown(live, change(adapter.toMarkdown(live, kind)), kind, 'rvw-1-test'))
  await reconcileOrphans(env, { orgId: A, documentId: doc.id, specId: doc.specId })
}

describe('a comment has a kind', () => {
  test('one of each kind through the API: made, read, listed by kind and counted; resolved, the count goes down; opened again, up', async () => {
    const lines = ['The limit is 30 days.', 'Nobody says who pays.', 'It should be fast.', 'Refunds are paid back.', 'The code allows 60 days.', 'All is well here.']
    const doc = await newDoc(lines.join('\n\n'))
    const threads = {} as Record<FindingKind, string>
    for (const [i, kind] of FINDING_KINDS.entries()) {
      const t = await made(P.ana, doc, lines[i]!, { kind })
      expect([t.kind, t.offer, t.other]).toEqual([kind, null, null])
      threads[kind] = t.id
    }
    const plain = await made(P.ana, doc, lines[5]!)
    expect([plain.kind, plain.offer, plain.other]).toEqual([null, null, null])
    for (const kind of FINDING_KINDS) expect((await list(P.viewer, doc, `?kind=${kind}`)).map((t) => [t.id, t.kind])).toEqual([[threads[kind], kind]])
    expect((await list(P.viewer, doc, '?kind=none')).map((t) => t.id)).toEqual([plain.id])
    expect(await list(P.viewer, doc)).toHaveLength(6)
    expect(await countsOf(doc)).toEqual({ contradicts: 1, missing: 1, unclear: 1, twice: 1, differs: 1 })
    expect((await w.call(P.ana, 'POST', `${threadPath(threads.missing)}/resolve`)).status).toBe(200)
    expect(await countsOf(doc)).toEqual({ contradicts: 1, missing: 0, unclear: 1, twice: 1, differs: 1 })
    expect(await list(P.viewer, doc, '?kind=missing')).toEqual([])
    expect((await list(P.viewer, doc, '?kind=missing&status=resolved')).map((t) => t.id)).toEqual([threads.missing])
    expect((await w.call(P.ana, 'POST', `${threadPath(threads.missing)}/reopen`)).status).toBe(200)
    expect(await countsOf(doc)).toEqual({ contradicts: 1, missing: 1, unclear: 1, twice: 1, differs: 1 })
    // a document that was deleted alone, and then its whole spec, count nothing
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${doc.id}`
    expect(await countsOf(doc)).toBeNull()
    await w.t.admin`update spec_documents set deleted_at = null where id = ${doc.id}`
    expect(await countsOf(doc)).not.toBeNull()
    // the total is that of all documents
    const all = await counts(P.viewer)
    expect(all.total).toEqual(all.documents.reduce((sum, d) => Object.fromEntries(FINDING_KINDS.map((k) => [k, sum[k] + d.counts[k]])) as typeof sum, { contradicts: 0, missing: 0, unclear: 0, twice: 0, differs: 0 }))
    await w.t.admin`update specs set deleted_at = now() where id = ${doc.specId}`
    expect(await countsOf(doc)).toBeNull()
  })

  test('the pages of a list by kind go on where the last one ended', async () => {
    const doc = await newDoc(Array.from({ length: 6 }, (_, i) => `Line number ${i} is about something.`).join('\n\n'))
    for (let i = 0; i < 6; i++) await made(P.ana, doc, `Line number ${i}`, { kind: i % 2 === 0 ? 'unclear' : 'missing' })
    const first = SpecCommentThreadList.parse((await w.call(P.ana, 'GET', `${threadsPath(doc)}?kind=unclear&limit=2`)).body)
    const second = SpecCommentThreadList.parse((await w.call(P.ana, 'GET', `${threadsPath(doc)}?kind=unclear&limit=2&cursor=${first.nextCursor}`)).body)
    expect([first.items.length, second.items.length, second.nextCursor]).toEqual([2, 1, null])
    expect(new Set([...first.items, ...second.items].map((t) => t.id)).size).toBe(3)
  })

  test('a client that knows no kinds writes, answers, resolves and lists as before, and says the same twice as before', async () => {
    const doc = await newDoc('The limit is 30 days.')
    const one = await made(P.ana, doc, 'The limit is 30 days.', {}, 'Gap: who decides?')
    const two = await made(P.ana, doc, 'The limit is 30 days.', {}, 'Gap: who decides?')
    expect([one.kind, two.kind, two.id === one.id]).toEqual([null, null, false])
    await made(P.ben, doc, 'The limit is 30 days.', { kind: 'missing' })
    await made(P.ben, doc, 'The limit is 30 days.', {}, 'Me too.')
    expect(await threadsIn(doc)).toBe(4)
    expect((await w.call(P.ana, 'POST', `${threadPath(one.id)}/comments`, { body: 'Ben.' })).status).toBe(201)
    expect((await w.call(P.ana, 'POST', `${threadPath(one.id)}/resolve`)).body).toMatchObject({ status: 'resolved', kind: null, offer: null, other: null })
  })

  test('an unknown kind is 400 with the ones there are; so are other wrong inputs, and nothing is stored', async () => {
    const doc = await newDoc('The limit is 30 days.')
    const at = 'The limit is 30 days.'
    const offer = { change: 'replace', text: 'The limit is 60 days.', label: 'Use 60 days' }
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ kind: 'wrong' }, 'expected one of "contradicts"|"missing"|"unclear"|"twice"|"differs"'],
      [{ kind: '' }, 'expected one of'],
      [{ kind: 'none' }, 'expected one of'],
      [{ offer: { ...offer, text: 'x'.repeat(10_000) } }, '<=4000 characters'],
      [{ offer: { ...offer, text: '  ' } }, 'must have the new text'],
      [{ offer: { ...offer, change: 'delete' } }, 'must be empty'],
      [{ offer: { ...offer, change: 'rewrite' } }, 'expected one of'],
      [{ offer: { ...offer, label: '' } }, '>=1 characters'],
      [{ offer: { ...offer, label: 'x'.repeat(41) } }, '<=40 characters'],
      [{ offer: { ...offer, label: 'two\nlines' } }, 'must be one line'],
      [{ offer: { ...offer, label: 'Use \u202e03 days' } }, 'must not'],
      [{ offer: { ...offer, html: '<b>' } }, 'Unknown field "html"'],
      [{ other: { type: 'web', url: 'https://example.test' } }, 'Invalid'],
      [{ other: { type: 'document' } }, 'Invalid'],
      [{ other: { type: 'code', path: '../secrets.env', line: 1 } }, 'must be the path of a file'],
      [{ other: { type: 'code', path: 'src/a.ts', line: 0 } }, '>=1'],
      [{ other: { type: 'code', path: 'src/a.ts', line: 9, endLine: 3 } }, 'must not be before the first line'],
    ]
    for (const [extra, says] of cases) {
      const res = await post(P.ana, doc, at, extra as Extra)
      expect([extra, res.status, problem(res)]).toEqual([extra, 400, expect.stringContaining(says)])
    }
    // an offer changes a passage: the whole document is none
    const whole = await post(P.ana, doc, null, { kind: 'missing', offer: { change: 'insert', text: 'More.', label: 'Add it' } })
    expect([refused(whole), problem(whole)]).toEqual([[400, 'validation_failed'], 'body.offer needs a passage to add the text after: this comment is on the whole document'])
    expect((await w.call(P.ana, 'GET', `${threadsPath(doc)}?kind=wrong`)).status).toBe(400)
    expect(await threadsIn(doc)).toBe(0)
  })
})

describe('the change that is offered', () => {
  test('is kept as text and is not in the document; markup stays letters', async () => {
    const doc = await newDoc('The limit is 30 days. Refunds are paid back.')
    const html = '<img src=x onerror="alert(1)"><script>alert(2)</script> **60 days**'
    const t = await made(P.ana, doc, 'The limit is 30 days.', { kind: 'contradicts', offer: { change: 'replace', text: html, label: '  Use 60 days ' } })
    expect(t.offer).toEqual({ change: 'replace', text: html, label: 'Use 60 days' })
    expect((await list(P.viewer, doc))[0]!.offer).toEqual(t.offer)
    const [row] = (await w.t.admin`select markdown, (select count(*)::int from spec_suggestions s where s.document_id = d.id) as suggestions from spec_documents d where id = ${doc.id}`) as Array<{ markdown: string; suggestions: number }>
    expect([row!.markdown.includes('60 days'), row!.suggestions]).toEqual([false, 0])
    const gone = await made(P.ana, doc, 'Refunds are paid back.', { kind: 'twice', offer: { change: 'delete', text: '', label: 'Take it out' } })
    expect(gone.offer).toEqual({ change: 'delete', text: '', label: 'Take it out' })
  })

  test('is checked like the comment: a credential is refused and named by its rule only, in the text, the label and the offer for the other place', async () => {
    const doc = await newDoc('The limit is 30 days. The key is in the vault.')
    const key = `sk-ant-api03-${'a1B2'.repeat(24)}AA`
    const offers: Extra[] = [
      { offer: { change: 'replace', text: `Use ${key}`, label: 'Use it' } },
      { other: { type: 'document', documentId: doc.id, quote: 'The key is in the vault.', offer: { change: 'replace', text: key, label: 'Use it' } } },
    ]
    for (const extra of offers) {
      const res = await post(P.ana, doc, 'The limit is 30 days.', { kind: 'unclear', ...extra })
      expect([refused(res), JSON.stringify(res.body).includes(key)]).toEqual([[422, 'secret_in_comment'], false])
    }
    expect(await threadsIn(doc)).toBe(0)
  })
})

describe('the other place', () => {
  test('a criterion of another document: found by its words, named by its ID, and a link for whoever may open it', async () => {
    const shop = await newSpec({ requirements: SHOP }, projectId, 'Refunds')
    const doc = await newDoc('A shopper can ask for 60 days.')
    const t = await made(P.ana, doc, '60 days', { kind: 'contradicts', other: { type: 'document', documentId: shop.id, quote: '1. WHEN a shopper asks within 30 days', offer: { change: 'replace', text: 'WHEN a shopper asks within 60 days', label: 'Use 60 days there' } } })
    expect(t.other).toEqual({
      readable: true,
      type: 'document',
      name: 'Refunds',
      document: { id: shop.id, projectKey: 'KND', specSlug: 'refunds', kind: 'requirements', docName: null },
      anchor: '1.1',
      fileId: null,
      code: null,
      quote: 'WHEN a shopper asks within 30 days',
      offer: { change: 'replace', text: 'WHEN a shopper asks within 60 days', label: 'Use 60 days there' },
    })
    // where the words were is kept, to follow them, and is not in the answer
    const [row] = (await w.t.admin`select other from spec_comment_threads where id = ${t.id}`) as Array<{ other: Record<string, unknown> }>
    expect(row!.other).toMatchObject({ type: 'document', documentId: shop.id, range: { quote: { exact: 'WHEN a shopper asks within 30 days' } } })
    // by its ID alone, by a heading, and in the same document
    expect((await made(P.ana, doc, 'A shopper', { kind: 'twice', other: { type: 'document', documentId: shop.id, anchor: 'criterion 1.3' } })).other).toMatchObject({ anchor: '1.3', quote: null })
    expect((await made(P.ana, doc, 'can ask', { other: { type: 'document', documentId: shop.id, anchor: 'Requirement 1' } })).other).toMatchObject({ anchor: '1' })
    expect((await made(P.ana, shop, 'refund half of the price', { kind: 'contradicts', other: { type: 'document', documentId: shop.id, quote: 'SHALL refund the order' } })).other).toMatchObject({ readable: true, anchor: '1.1' })
  })

  test('words or an ID that are not there, and a change for words that stand there twice, are 400 with what is wrong', async () => {
    const shop = await newSpec({ requirements: SHOP })
    const doc = await newDoc('A shopper can ask for 60 days.')
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ quote: 'WHEN a shopper asks within 90 days' }, 'body.other.quote is not in that document'],
      [{ anchor: '7.4' }, 'body.other.anchor is not a criterion, requirement or heading of that document'],
      [{ quote: 'THE SYSTEM SHALL', offer: { change: 'replace', text: 'THE SHOP SHALL', label: 'Say shop' } }, 'body.other.quote stands more than once in that document: quote more of it, so that the change has one place'],
      [{ anchor: '1.1', offer: { change: 'replace', text: 'x', label: 'x' } }, 'body.other.quote needs the words it changes'],
    ]
    for (const [other, says] of cases) {
      const res = await post(P.ana, doc, '60 days', { kind: 'contradicts', other: { type: 'document', documentId: shop.id, ...other } as never })
      expect([other, res.status, problem(res)]).toEqual([other, 400, says])
    }
    // without a change the words may stand there twice
    expect((await made(P.ana, doc, '60 days', { other: { type: 'document', documentId: shop.id, quote: 'THE SYSTEM SHALL' } })).other).toMatchObject({ quote: 'THE SYSTEM SHALL', anchor: null })
    expect(await threadsIn(doc)).toBe(1)
  })

  test('a document the writer cannot open, one of another organisation, a deleted one and one that never was: the same answer', async () => {
    const doc = await newDoc('A shopper can ask for 60 days.')
    const closed = await newSpec({ requirements: SHOP }, closedProject)
    const deleted = await newSpec({ requirements: SHOP })
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${deleted.id}`
    const [foreign] = (await w.t.admin`select id from spec_documents where org_id = ${B} limit 1`) as Array<{ id: string }>
    const answers = []
    for (const documentId of [closed.id, deleted.id, foreign?.id ?? Bun.randomUUIDv7(), Bun.randomUUIDv7()]) {
      for (const place of [{ quote: 'WHEN a shopper asks within 30 days' }, { anchor: '1.1' }, {}]) {
        const res = await post(P.ana, doc, '60 days', { kind: 'contradicts', other: { type: 'document', documentId, ...place } })
        answers.push([res.status, res.body.error.code, res.body.error.message, res.body.error.details])
      }
    }
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1)
    expect(answers[0]).toEqual([400, 'validation_failed', expect.any(String), [{ path: 'body.other.documentId', message: 'is not a document you can open' }]])
    expect(await threadsIn(doc)).toBe(0)
  })

  test('a reader who may not open it, or after it was deleted, is told only that it is a document: not its name, words or id', async () => {
    const doc = await newDoc('A shopper can ask for 60 days.')
    const closed = await newSpec({ requirements: SHOP }, closedProject, 'Secret plan')
    const t = await made(P.owner, doc, '60 days', { kind: 'contradicts', other: { type: 'document', documentId: closed.id, quote: 'WHEN a shopper asks within 30 days', offer: { change: 'delete', text: '', label: 'Take it out there' } } })
    expect(t.other).toMatchObject({ readable: true, name: 'Secret plan' })
    const seen = await w.call(P.ana, 'GET', threadsPath(doc))
    expect(SpecCommentThreadList.parse(seen.body).items[0]!.other).toEqual({ readable: false, type: 'document' })
    for (const secret of ['Secret plan', closed.id, 'within 30 days', 'Take it out there', 'CLO']) expect(JSON.stringify(seen.body)).not.toContain(secret)
    // every answer about the thread goes the same way
    for (const res of [await w.call(P.editor, 'POST', `${threadPath(t.id)}/comments`, { body: 'Which one?' }), await setKind(P.editor, t.id, 'differs'), await w.call(P.editor, 'POST', `${threadPath(t.id)}/resolve`), await w.call(P.editor, 'POST', `${threadPath(t.id)}/reopen`)]) {
      expect(res.body.other).toEqual({ readable: false, type: 'document' })
    }
    expect((await list(P.owner, doc))[0]!.other).toMatchObject({ readable: true, name: 'Secret plan' })
    // a share of the document opens it; the end of the share closes it
    await w.t.admin`insert into spec_document_shares (org_id, project_id, document_id, user_id, role, shared_by) values (${A}, ${closedProject}, ${closed.id}, ${P.ana.userId}, 'viewer', ${P.owner.userId})`
    expect((await list(P.ana, doc))[0]!.other).toMatchObject({ readable: true, name: 'Secret plan' })
    await w.t.admin`delete from spec_document_shares where document_id = ${closed.id}`
    expect((await list(P.ana, doc))[0]!.other).toEqual({ readable: false, type: 'document' })
    await w.t.admin`update specs set deleted_at = now() where id = ${closed.specId}`
    expect((await list(P.owner, doc))[0]!.other).toEqual({ readable: false, type: 'document' })
  })

  test('a line of the notes of a meeting: its words are looked up; who may not open the file sees none of them', async () => {
    const doc = await newDoc('A shopper can ask for 60 days. Refunds go to the card.')
    const notes = await addKnowledgeFile(w.t.admin, { orgId: A, projectId, name: 'Meeting of 12 December.md', createdBy: P.owner.userId, chunks: [{ path: ['Decisions'], text: 'Refunds are possible for 30 days, not longer.' }] })
    const t = await made(P.editor, doc, '60 days', { kind: 'contradicts', other: { type: 'file', fileId: notes, quote: 'possible for  30 days' } })
    expect(t.other).toMatchObject({ readable: true, type: 'file', name: 'Meeting of 12 December.md', fileId: notes, quote: 'possible for 30 days', document: null })
    for (const [fileId, quote, reason] of [[notes, 'possible for 90 days', 'quote_not_found'], [Bun.randomUUIDv7(), 'possible', 'not_found']] as const) {
      const res = await post(P.editor, doc, 'Refunds go to the card.', { kind: 'contradicts', other: { type: 'file', fileId, quote } })
      expect([refused(res), (res.body.error.details as { problem: string }).problem]).toEqual([[422, 'source_refused'], reason])
    }
    // only Ben may open it at its source now
    await readByOnly(w.t.admin, { orgId: A, projectId, fileId: notes, people: [P.ben.userId] })
    expect((await list(P.editor, doc))[0]!.other).toEqual({ readable: false, type: 'file' })
    await w.t.admin`update knowledge_files set status = 'deleted' where id = ${notes}`
    expect((await list(P.ben, doc))[0]!.other).toEqual({ readable: false, type: 'file' })
    expect(await threadsIn(doc)).toBe(1)
  })

  test('lines of code open on the host of a repository that is connected to the project, one without a name in the only one that is', async () => {
    const at = { type: 'code' as const, path: 'src/refunds.ts', line: 14 }
    const doc = await newDoc('A shopper can ask for 60 days. Nobody pays.')
    const [named, unnamed] = [await made(P.ana, doc, '60 days', { kind: 'differs', other: { ...at, repository: 'shop/api' } }), await made(P.ana, doc, 'Nobody pays', { kind: 'differs', other: at })]
    const urls = async () => { const all = await list(P.ana, doc); return [named, unnamed].map((t) => (all.find((x) => x.id === t.id)!.other as { code: { url: string | null } }).code.url) }
    expect(await urls()).toEqual([null, null])
    const connected = async (name: string) => {
      const { id } = await madeUpRepository(w.t.admin, { orgId: A, by: P.owner.userId, name })
      const link = Bun.randomUUIDv7()
      await w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id) values (${link}, ${A}, ${projectId}, ${id})`
      return link
    }
    const links = [await connected('Shop/API')]
    const address = 'https://github.test/Shop/API/blob/main/src/refunds.ts#L14'
    expect(await urls()).toEqual([address, address])
    links.push(await connected('shop/web'))
    expect(await urls()).toEqual([address, null])
    for (const id of links) await w.t.admin`delete from spec_project_repositories where id = ${id}`
  })

  test('lines of code: for people of the project, not for a guest or somebody the document was shared with', async () => {
    const doc = await newDoc('A shopper can ask for 60 days.')
    const t = await made(P.ana, doc, '60 days', { kind: 'differs', other: { type: 'code', repository: 'shop/api', path: './src/refunds.ts', line: 14 } })
    expect(t.other).toEqual({ readable: true, type: 'code', name: 'refunds.ts', document: null, anchor: null, fileId: null, code: { repository: 'shop/api', path: 'src/refunds.ts', line: 14, endLine: 14, url: null }, quote: null, offer: null })
    await w.t.admin`insert into spec_document_shares (org_id, project_id, document_id, user_id, role, shared_by) values (${A}, ${projectId}, ${doc.id}, ${P.stranger.userId}, 'viewer', ${P.owner.userId})`
    expect((await list(P.stranger, doc)).map((x) => [x.kind, x.other])).toEqual([['differs', { readable: false, type: 'code' }]])
    const guest = await w.signIn(`knd-guest-${Date.now()}@guest.test`)
    await guestRows(w.t.admin, { orgId: A, projectId, by: P.owner.userId, userId: guest.userId, email: guest.email, documentId: doc.id, role: 'commenter', now: w.clock.now })
    const shop = await newSpec({ requirements: SHOP })
    await made(P.ana, doc, 'A shopper', { kind: 'contradicts', other: { type: 'document', documentId: shop.id, anchor: '1.1' } })
    expect((await list(guest, doc)).map((x) => [x.kind, x.other])).toEqual([
      ['differs', { readable: false, type: 'code' }],
      ['contradicts', { readable: false, type: 'document' }],
    ])
    // a guest writes a finding too, sets its kind, and cannot name a document that is not theirs
    const own = await made(guest, doc, 'can ask', { kind: 'unclear' })
    expect((await setKind(guest, own.id, 'missing')).body.kind).toBe('missing')
    expect(refused(await setKind(guest, t.id, 'missing'))).toEqual([403, 'forbidden'])
    expect(problem(await post(guest, doc, 'ask', { other: { type: 'document', documentId: shop.id, anchor: '1.1' } }))).toBe('body.other.documentId is not a document you can open')
    expect((await w.call(guest, 'GET', countsPath())).status).toBe(404)
  })
})

describe('no second finding of a kind on a passage', () => {
  test('409 with the id of the open one, and nothing is written; another kind, a normal comment, another passage and a resolved one are no doubles', async () => {
    const doc = await newDoc('The limit is 30 days. Refunds are paid back to the card.')
    const first = await made(P.ana, doc, 'The limit is 30 days.', { kind: 'unclear' })
    for (const [who, words] of [[P.ana, 'The limit is 30 days.'], [P.ben, '30 days'], [P.ben, 'is 30 days. Refunds'], [P.ben, 'days']] as const) {
      const res = await post(who, doc, words, { kind: 'unclear' }, 'Working days?')
      expect([words, res.status, res.body.error.code, res.body.error.details]).toEqual([words, 409, 'conflict', { reason: 'finding_exists', threadId: first.id }])
    }
    expect(await threadsIn(doc)).toBe(1)
    // a person means the words they chose: other words of the paragraph are another passage
    await made(P.ben, doc, 'paid back to the card', { kind: 'unclear' })
    await made(P.ben, doc, '30 days', { kind: 'missing' })
    await made(P.ben, doc, '30 days')
    expect((await w.call(P.ana, 'POST', `${threadPath(first.id)}/resolve`)).status).toBe(200)
    const again = await made(P.ben, doc, 'The limit is 30 days.', { kind: 'unclear' })
    expect(again.id).not.toBe(first.id)
    // opened again, the older one is there too: people decide which one stays
    expect((await w.call(P.ana, 'POST', `${threadPath(first.id)}/reopen`)).status).toBe(200)
    expect((await post(P.ana, doc, '30 days', { kind: 'unclear' })).body.error.details).toEqual({ reason: 'finding_exists', threadId: first.id })
  })

  test('the whole document is no passage: a second finding there is refused only when it says the same words', async () => {
    const doc = await newDoc('The limit is 30 days.')
    const first = await made(P.ana, doc, null, { kind: 'missing' }, 'Nothing about gift cards.')
    const res = await post(P.ben, doc, null, { kind: 'missing' }, 'nothing about  gift cards')
    expect([res.status, res.body.error.details]).toEqual([409, { reason: 'finding_exists', threadId: first.id }])
    await made(P.ben, doc, null, { kind: 'missing' }, 'Nothing about returns by post.')
    await made(P.ben, doc, '30 days', { kind: 'missing' }, 'Nothing about gift cards.')
  })

  test('the same request twice, and four people at the same moment: one thread, no error 500', async () => {
    const doc = await newDoc('The limit is 30 days.')
    const key = { 'Idempotency-Key': `knd-${Bun.randomUUIDv7()}` }
    const [one, two] = [await post(P.ana, doc, '30 days', { kind: 'missing' }, 'Of what?', key), await post(P.ana, doc, '30 days', { kind: 'missing' }, 'Of what?', key)]
    expect([one.status, two.status, two.body.id]).toEqual([201, 201, one.body.id])
    const results = await Promise.all([P.ana, P.ben, P.editor, P.owner].map((who, i) => post(who, doc, i % 2 ? 'The limit is 30 days.' : 'limit is 30 days', { kind: 'unclear' }, `From ${i}`)))
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409])
    const id = results.find((r) => r.status === 201)!.body.id
    for (const r of results) if (r.status === 409) expect(r.body.error.details).toEqual({ reason: 'finding_exists', threadId: id })
    expect(await threadsIn(doc)).toBe(2)
  })

  // ten ways in which a passage is somewhere else, or says it a little differently, than when the finding was written
  const list3 = (items: string[]) => `# Requirements: Shop\n\n## Requirement 1: Pay\n\n### Acceptance Criteria\n\n${items.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n`
  const PAY = 'WHEN the basket is empty THE SYSTEM SHALL switch the Pay button off'
  const GUEST = 'WHEN a guest presses Pay THE SYSTEM SHALL ask for an address first'
  const CARD = 'WHEN the card is refused THE SYSTEM SHALL say why and keep the basket'
  const before = list3([PAY, GUEST, CARD])
  const MOVED: Array<{ how: string; after: (markdown: string) => string; words: string }> = [
    { how: 'moved to the end of the list', after: () => list3([GUEST, CARD, PAY]), words: PAY },
    { how: 'moved under another requirement', after: () => `${list3([GUEST, CARD])}\n## Requirement 2: Basket\n\n### Acceptance Criteria\n\n1. ${PAY}\n`, words: PAY },
    { how: 'text written before it', after: (m) => m.replace('## Requirement 1', 'An introduction that is new, about paying.\n\n## Requirement 1'), words: PAY },
    { how: 'one word changed in place', after: (m) => m.replace('is empty', 'is still empty'), words: 'WHEN the basket is still empty THE SYSTEM SHALL switch the Pay button off' },
    { how: 'the end written anew', after: (m) => m.replace('switch the Pay button off', 'turn the Pay button off'), words: 'WHEN the basket is empty THE SYSTEM SHALL turn the Pay button off' },
    { how: 'moved and changed at once', after: () => list3([GUEST, CARD, 'WHEN the basket is completely empty THE SYSTEM SHALL switch the Pay button off']), words: 'the basket is completely empty' },
    { how: 'the whole document written anew around it', after: () => `# Requirements: Shop\n\n## Requirement 1: Basket\n\n### Acceptance Criteria\n\n1. WHEN a shopper adds a thing THE SYSTEM SHALL count it\n2. WHEN the basket is empty THE SYSTEM SHALL switch the Pay button off at once\n`, words: 'WHEN the basket is empty THE SYSTEM SHALL switch the Pay button off at once' },
    { how: 'capitals and marks', after: (m) => m.replace(PAY, 'When the basket is **empty**, the system shall switch the Pay button off.'), words: 'When the basket is empty, the system shall switch the Pay button off.' },
    { how: 'another part of the sentence quoted, after a change', after: (m) => m.replace('is empty', 'holds nothing'), words: 'switch the Pay button off' },
    { how: 'moved out of the list into a paragraph', after: () => `${list3([GUEST, CARD])}\n## Notes\n\nAs agreed: WHEN the basket is empty THE SYSTEM SHALL switch the Pay button off, on every page.\n`, words: 'the basket is empty' },
  ]
  test.each(MOVED.map((m) => [m.how, m] as const))('the passage is still the same when it was %s', async (_how, { after, words }) => {
    const doc = await newSpec({ requirements: before })
    const first = await byAgent(doc, PAY, 'What is empty?', { kind: 'unclear' })
    const other = await byAgent(doc, CARD, 'Which reasons?', { kind: 'unclear' })
    expect([first.existing, other.existing, first.id === other.id]).toEqual([undefined, undefined, false])
    await rewrite(doc, after)
    const again = await byAgent(doc, words, 'It is not said what empty means.', { kind: 'unclear' })
    expect([again.existing, again.id]).toEqual([true, first.id])
    // the same for a person, who is refused with its id; another kind is written
    const person = await post(P.ana, doc, words, { kind: 'unclear' })
    expect([person.status, person.body.error?.details]).toEqual([409, { reason: 'finding_exists', threadId: first.id }])
    expect((await byAgent(doc, words, 'And then?', { kind: 'missing' })).existing).toBeUndefined()
    // and what is on another criterion stays apart
    if ((await list(P.ana, doc)).some((t) => t.id === other.id && !t.orphanedAt)) expect((await byAgent(doc, 'WHEN the card is refused', 'Say which.', { kind: 'unclear' })).id).toBe(other.id)
  })

  test('a passage that is gone holds nothing back: neither a criterion that looks like it, nor words that are everywhere', async () => {
    const doc = await newSpec({ requirements: before })
    const gone = await byAgent(doc, PAY, 'What is empty?', { kind: 'unclear' })
    await rewrite(doc, () => list3([GUEST, CARD, 'WHEN an order is sent THE SYSTEM SHALL write to the shopper']))
    expect((await list(P.ana, doc)).find((t) => t.id === gone.id)!.orphanedAt).not.toBeNull()
    for (const words of [GUEST, CARD, 'WHEN an order is sent']) expect((await byAgent(doc, words, 'Unclear to me.', { kind: 'unclear' })).existing).toBeUndefined()
  })

  test('an agent: the label says the kind when none is given, another phrase of the criterion is the same passage, and a person who sorted it differently is not asked again', async () => {
    const doc = await newSpec({ requirements: before })
    const first = await byAgent(doc, PAY, 'Ambiguity: what is empty?')
    expect(first.kind).toBe('unclear')
    for (const [words, body, extra] of [['switch the Pay button off', 'Ambiguity: off or hidden?', {}], ['the basket is empty', 'Off or hidden?', { kind: 'unclear' }]] as const) {
      const again = await byAgent(doc, words, body, extra)
      expect([again.existing, again.id]).toEqual([true, first.id])
    }
    expect((await setKind(P.editor, first.id, 'missing')).body.kind).toBe('missing')
    for (const kind of ['unclear', 'missing'] as const) expect((await byAgent(doc, PAY, 'Off or hidden?', { kind })).id).toBe(first.id)
    expect(await threadsIn(doc)).toBe(1)
    // no kind and no label: written, as before
    expect((await byAgent(doc, PAY, 'I like this one.')).kind).toBeNull()
    // a disagreement about criterion 1.2 is another one than that about 1.3, on the whole document too
    const step = await byAgent(doc, null, '**Not designed: criterion 1.2:** the address.', { kind: 'missing' })
    expect((await byAgent(doc, null, '**Not designed: criterion 1.3:** the reason.', { kind: 'missing' })).existing).toBeUndefined()
    expect((await byAgent(doc, null, 'Not designed: criterion 1.2: an address.', { kind: 'missing' })).id).toBe(step.id)
  })
})

describe('who may set a kind', () => {
  test('the author and a moderator; not a commenter on another’s thread, nor a viewer; the same kind again changes nothing', async () => {
    const doc = await newDoc('The limit is 30 days.')
    const t = await made(P.ana, doc, '30 days')
    const at = (await list(P.ana, doc))[0]!.updatedAt
    expect(refused(await setKind(P.ben, t.id, 'missing'))).toEqual([403, 'forbidden'])
    expect(refused(await setKind(P.viewer, t.id, 'missing'))).toEqual([403, 'forbidden'])
    expect(refused(await setKind(null, t.id, 'missing'))).toEqual([401, 'unauthenticated'])
    expect((await list(P.ana, doc))[0]).toMatchObject({ kind: null, updatedAt: at })
    w.clock.now += 1000
    for (const [who, kind] of [[P.ana, 'missing'], [P.ana, 'missing'], [P.editor, 'differs'], [P.editor, null]] as const) {
      const res = await setKind(who, t.id, kind)
      expect([res.status, SpecCommentThread.parse(res.body).kind]).toEqual([200, kind])
    }
    for (const bad of ['wrong', '', undefined, 3]) expect(refused(await setKind(P.ana, t.id, bad))).toEqual([400, 'validation_failed'])
    const events = (await w.t.admin`select verb, data->>'was' as was, data->>'kind' as kind, actor_user_id::text as actor from spec_activity where data->>'thread_id' = ${t.id} order by id`) as unknown[]
    expect(events).toEqual([
      { verb: 'specs.comment.thread_created', was: null, kind: null, actor: P.ana.userId },
      { verb: 'specs.comment.kind_changed', was: 'none', kind: 'missing', actor: P.ana.userId },
      { verb: 'specs.comment.kind_changed', was: 'missing', kind: 'differs', actor: P.editor.userId },
      { verb: 'specs.comment.kind_changed', was: 'differs', kind: 'none', actor: P.editor.userId },
    ])
    const audited = (await w.t.admin`select count(*)::int as n from audit_events where action = 'specs.comment.kind_changed' and details->>'thread_id' = ${t.id}`) as Array<{ n: number }>
    expect(audited[0]!.n).toBe(3)
  })

  test('another organisation, and a member without a role on the project: 404 for the kind and the counts, whether it exists or not', async () => {
    const doc = await newDoc('The limit is 30 days.')
    const t = await made(P.ana, doc, '30 days', { kind: 'missing' })
    const nobody = Bun.randomUUIDv7()
    for (const [who, orgId] of [[P.outsider, A], [P.outsider, B], [P.stranger, A]] as const) {
      const there = [await setKind(who, t.id, 'unclear', orgId), await w.call(who, 'GET', countsPath(projectId, orgId)), await w.call(who, 'POST', threadsPath(doc, orgId), { anchor: on('30 days'), body: 'x', kind: 'missing' })]
      const never = [await setKind(who, nobody, 'unclear', orgId), await w.call(who, 'GET', countsPath(nobody, orgId)), await w.call(who, 'POST', threadsPath({ id: nobody }, orgId), { anchor: on('30 days'), body: 'x', kind: 'missing' })]
      expect(there.map(refused)).toEqual([[404, 'not_found'], [404, 'not_found'], [404, 'not_found']])
      const said = (all: Array<{ body: { error?: { message?: string; details?: unknown } } }>) => all.map((r) => [r.body.error?.message, r.body.error?.details])
      expect(said(there)).toEqual(said(never))
    }
    expect((await list(P.ana, doc))[0]!.kind).toBe('missing')
  })

  test('somebody with a role for a part of the project counts the documents of that part only', async () => {
    const supplier = await w.signIn(`knd-area-${Date.now()}@a.test`)
    await addMember(w, A, supplier, 'editor')
    const doc = await newDoc('The limit is 30 days.')
    await made(P.ana, doc, '30 days', { kind: 'missing' })
    const [feature] = (await w.t.admin`
      insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes) values (gen_random_uuid(), ${A}, ${projectId}, 'feature', 'returns', 'Returns', '# Returns', ${'0'.repeat(64)}, 9) returning id`) as Array<{ id: string }>
    await w.t.admin`insert into spec_project_area_members (org_id, project_id, user_id, role, created_at, updated_at) values (${A}, ${projectId}, ${supplier.userId}, 'editor', now(), now())`
    await w.t.admin`insert into spec_project_area_features (org_id, project_id, user_id, document_id) values (${A}, ${projectId}, ${supplier.userId}, ${feature!.id})`
    await w.t.admin`insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, status, kind) values (gen_random_uuid(), ${A}, ${projectId}, ${feature!.id}, '{"type":"document"}'::jsonb, 'open', 'unclear')`
    expect(await counts(supplier)).toEqual({ total: { contradicts: 0, missing: 0, unclear: 1, twice: 0, differs: 0 }, documents: [{ documentId: feature!.id, counts: { contradicts: 0, missing: 0, unclear: 1, twice: 0, differs: 0 } }] })
  })
})

const LIMITS = ['A refund is paid within 30 days.', 'The price of a used item is halved.', '```\nif (days > 30) refuse()\npay(order)\n```'].join('\n\n')
const noProblem = (who: Person | null, threadId: string, reason: unknown, extra: object = {}) => w.call(who, 'POST', `${threadPath(threadId)}/resolve`, { notAProblem: reason, ...extra })
const reopen = async (who: Person, threadId: string) => SpecCommentThread.parse((await w.call(who, 'POST', `${threadPath(threadId)}/reopen`)).body)
const stored = async (threadId: string) =>
  ((await w.t.admin`select status, not_a_problem as why, not_a_problem_of as of from spec_comment_threads where id = ${threadId}`) as Array<{ status: string; why: string | null; of: string | null }>)[0]!
const verbsOf = async (threadId: string) =>
  ((await w.t.admin`select verb from spec_activity where object_id = ${threadId} or data ->> 'thread_id' = ${threadId} order by id`) as Array<{ verb: string }>).map((r) => r.verb.replace('specs.comment.', ''))

describe('not a problem', () => {
  test('resolves a finding with the reason as its last comment; it is counted no more, and rated not useful when it was an agent’s; opened again, the reason holds no longer', async () => {
    const doc = await newDoc(LIMITS)
    const found = await byAgent(doc, 'within 30 days', 'Nobody says when the days begin.', { kind: 'unclear' })
    expect(await countsOf(doc)).toMatchObject({ unclear: 1 })
    const res = await noProblem(P.editor, found.id, '  They begin with the delivery, as in every shop.  ')
    expect(res.status).toBe(200)
    const thread = SpecCommentThread.parse(res.body)
    expect(thread).toMatchObject({ status: 'resolved', resolvedBy: P.editor.userId, agentRating: 'down', ratedBy: P.editor.userId, kind: 'unclear' })
    expect(thread.comments.map((c) => [c.body, c.source, c.authorUserId])).toEqual([
      ['Nobody says when the days begin.', 'agent', P.editor.userId],
      ['They begin with the delivery, as in every shop.', 'person', P.editor.userId],
    ])
    expect(thread.notAProblem).toBe(thread.comments[1]!.id)
    expect(await countsOf(doc)).toBeNull()
    expect((await list(P.viewer, doc, '?status=resolved')).map((t) => t.notAProblem)).toEqual([thread.notAProblem])
    expect(await verbsOf(found.id)).toEqual(['thread_created', 'replied', 'resolved'])
    const again = await reopen(P.editor, found.id)
    expect([again.status, again.notAProblem, again.agentRating, again.comments.length]).toEqual(['open', null, 'down', 2])
    expect(await stored(found.id)).toEqual({ status: 'open', why: null, of: null })
    expect(await countsOf(doc)).toMatchObject({ unclear: 1 })
    // resolved without a word, it is no more than resolved
    const plain = SpecCommentThread.parse((await w.call(P.editor, 'POST', `${threadPath(found.id)}/resolve`)).body)
    expect([plain.status, plain.notAProblem]).toEqual(['resolved', null])
  })

  test('a finding of a person has no rating; a rating that is given with the reason stays', async () => {
    const doc = await newDoc(LIMITS)
    const own = await made(P.ana, doc, 'within 30 days', { kind: 'missing' })
    expect(SpecCommentThread.parse((await noProblem(P.ana, own.id, 'It stands in the contract.')).body)).toMatchObject({ status: 'resolved', agentRating: null })
    const found = await byAgent(doc, 'is halved', 'Who says when it was used?', { kind: 'unclear' })
    expect(SpecCommentThread.parse((await noProblem(P.editor, found.id, 'Good question, but the law says it.', { rating: 'up' })).body)).toMatchObject({ status: 'resolved', agentRating: 'up' })
  })

  test('pressed twice, or by two people at once: one reason; on a thread that somebody had just resolved it is still written', async () => {
    const doc = await newDoc(LIMITS)
    const one = await made(P.ana, doc, 'within 30 days', { kind: 'missing' })
    const both = await Promise.all([noProblem(P.ana, one.id, 'It stands in the contract.'), noProblem(P.editor, one.id, 'We never pay later.')])
    expect(both.map((r) => r.status)).toEqual([200, 200])
    const third = SpecCommentThread.parse((await noProblem(P.ana, one.id, 'And once more.')).body)
    expect([third.comments.length, third.notAProblem]).toEqual([2, third.comments[1]!.id])
    const two = await made(P.ana, doc, 'is halved', { kind: 'unclear' })
    expect((await w.call(P.editor, 'POST', `${threadPath(two.id)}/resolve`)).status).toBe(200)
    const after = SpecCommentThread.parse((await noProblem(P.ana, two.id, 'Half is half.')).body)
    expect([after.comments.length, after.notAProblem, after.resolvedBy]).toEqual([2, after.comments[1]!.id, P.editor.userId])
  })

  test('only its author or a moderator; an empty reason, two lines, too many characters, a credential, or a full thread: refused, and it stays open', async () => {
    const doc = await newDoc(LIMITS)
    const found = await byAgent(doc, 'within 30 days', 'Nobody says when the days begin.', { kind: 'unclear' })
    expect(refused(await noProblem(P.ana, found.id, 'I think so.'))).toEqual([403, 'forbidden'])
    expect(refused(await noProblem(P.viewer, found.id, 'I think so.'))).toEqual([403, 'forbidden'])
    expect(refused(await noProblem(P.stranger, found.id, 'I think so.'))).toEqual([404, 'not_found'])
    for (const reason of ['', '   ', 'One line.\nAnother.', 'x'.repeat(201), 5, null]) expect([reason, ...refused(await noProblem(P.editor, found.id, reason))]).toEqual([reason, 400, 'validation_failed'])
    const secret = await noProblem(P.editor, found.id, `The key is AKIA${'Q7XK2M4N8P5R1S3T'}.`)
    expect(refused(secret)).toEqual([422, 'secret_in_comment'])
    expect(refused(await noProblem(P.editor, found.id, `Ask @[Somebody](user:${P.stranger.userId}).`))).toEqual([422, 'mention_not_member'])
    await w.t.admin`insert into spec_comments (id, org_id, thread_id, source, body) select gen_random_uuid(), ${A}, ${found.id}, 'agent', 'More.' from generate_series(1, 199)`
    expect(refused(await noProblem(P.editor, found.id, 'It is full.'))[1]).toBe('limit_reached')
    expect(await stored(found.id)).toEqual({ status: 'open', why: null, of: null })
  })

  test('the mark of its paragraph is the same while its words are, wherever they go, and another when they changed', async () => {
    const doc = await newDoc(LIMITS)
    const marks = async (ids: string[]) => {
      const rows = (await w.t.admin`select id, anchor from spec_comment_threads where id = any(${`{${ids.join(',')}}`}::uuid[])`) as Array<{ id: string; anchor: CommentAnchor }>
      return wordsAround(readLiveDocument, A, doc.id, ids.map((id) => rows.find((r) => r.id === id)!.anchor))
    }
    const text = await made(P.ana, doc, 'within 30 days', { kind: 'missing' })
    const code = await made(P.ana, doc, 'days > 30', { kind: 'unclear' })
    const whole = await made(P.ana, doc, null, { kind: 'missing' })
    for (const t of [text, code, whole]) expect((await noProblem(P.ana, t.id, 'It is agreed.')).status).toBe(200)
    const kept = [await stored(text.id), await stored(code.id), await stored(whole.id)].map((r) => r.of)
    expect(kept[0]).toMatch(/^[0-9a-f]{64}$/)
    expect(kept[1]).toMatch(/^[0-9a-f]{64}$/)
    expect(kept[2]).toMatch(/^[0-9a-f]{64}$/)
    expect(new Set(kept).size).toBe(3)
    const all = [text.id, code.id]
    expect(await marks([...all, whole.id])).toEqual(kept)
    kept.pop()
    // another paragraph and another line of the code
    await rewrite(doc, (m) => m.replace('halved', 'cut to a third').replace('pay(order)', 'payBack(order)'))
    expect(await marks(all)).toEqual(kept)
    // all of the document is another when any of it changed
    expect((await marks([whole.id]))[0]).not.toBe((await stored(whole.id)).of)
    await rewrite(doc, (m) => m.replace('A refund is paid within 30 days.', 'A refund is paid within 30 days, to the card.').replace('days > 30)', 'days > 30 && !used)'))
    const now = await marks(all)
    expect([now[0] === kept[0], now[1] === kept[1], now[0] === null, now[1] === null]).toEqual([false, false, false, false])
    await rewrite(doc, (m) => m.replace('A refund is paid within 30 days, to the card.', 'Nothing of it is left.'))
    expect((await marks(all))[0] === kept[0]).toBe(false)
  })
})

describe('RVW-3: what a person called not a problem does not come back', () => {
  const refusal = async (doc: Doc, exact: string | null, kind: FindingKind, extra: Extra = {}) => {
    const t = await byAgent(doc, exact, `Again, in other words (${kind}).`, { kind, ...extra })
    return t.existing ? t.id : null
  }

  test('an agent’s finding of the same kind in the same words writes nothing, also from an old copy of the skill with a label; another kind and another paragraph do; changed words bring it back', async () => {
    const doc = await newDoc(LIMITS)
    const found = await byAgent(doc, 'within 30 days', 'Nobody says when the days begin.', { kind: 'unclear' })
    await noProblem(P.editor, found.id, 'They begin with the delivery.')
    const before = await threadsIn(doc)
    expect(await refusal(doc, 'A refund is paid', 'unclear')).toBe(found.id)
    const labelled = await byAgent(doc, 'within 30 days', 'Ambiguity: when do they begin?')
    expect([labelled.existing, labelled.id, labelled.status, labelled.comments.at(-1)!.body]).toEqual([true, found.id, 'resolved', 'They begin with the delivery.'])
    // two at the same moment
    expect(await Promise.all([refusal(doc, 'within 30 days', 'unclear'), refusal(doc, 'within 30 days', 'unclear')])).toEqual([found.id, found.id])
    expect(await threadsIn(doc)).toBe(before)
    expect(await verbsOf(found.id)).toEqual(['thread_created', 'replied', 'resolved'])
    // a text elsewhere in the document says nothing of this one
    await rewrite(doc, (m) => `${m}\n\nOne more line at the end.\n`)
    expect(await refusal(doc, 'within 30 days', 'unclear')).toBe(found.id)
    expect(await refusal(doc, 'One more line', 'unclear')).toBeNull()
    // one of the other kind that was called not a problem elsewhere changes nothing for these words
    const elsewhere = await byAgent(doc, 'days > 30', 'Nobody says who counts them.', { kind: 'missing' })
    await noProblem(P.editor, elsewhere.id, 'The shop does.')
    expect(await refusal(doc, 'within 30 days', 'missing')).toBeNull()
    await rewrite(doc, (m) => m.replace('A refund is paid within 30 days.', 'A refund is paid within 30 days or so.'))
    expect(await refusal(doc, 'within 30 days or so', 'unclear')).toBeNull()
  })

  test('a person may say it again; resolved without a reason, or opened again, it holds nothing back', async () => {
    const doc = await newDoc(LIMITS)
    const found = await byAgent(doc, 'within 30 days', 'Nobody says when the days begin.', { kind: 'unclear' })
    await noProblem(P.editor, found.id, 'They begin with the delivery.')
    const own = await made(P.ana, doc, 'within 30 days', { kind: 'unclear' })
    expect(own.id).not.toBe(found.id)
    expect((await w.call(P.ana, 'POST', `${threadPath(own.id)}/resolve`)).status).toBe(200)
    await reopen(P.editor, found.id)
    expect(await refusal(doc, 'within 30 days', 'unclear')).toBe(found.id)
    expect((await w.call(P.editor, 'POST', `${threadPath(found.id)}/resolve`)).status).toBe(200)
    expect(await refusal(doc, 'within 30 days', 'unclear')).toBeNull()
  })

  test('another place that it contradicts is another finding; what the code does may have changed; the whole document counts with all of its words', async () => {
    const doc = await newDoc(LIMITS)
    const [law, plan] = [await newDoc('Money is back after 14 days.\n\nIn December after 20 days.'), await newDoc('We pay on the same day.')]
    const at = (documentId: string, quote?: string) => ({ other: { type: 'document', documentId, ...(quote ? { quote } : {}) } }) as Extra
    const clash = await byAgent(doc, 'within 30 days', 'The law says 14.', { kind: 'contradicts', ...at(law.id, 'back after 14 days') })
    await noProblem(P.editor, clash.id, 'That law is not for shops.')
    expect(await refusal(doc, 'within 30 days', 'contradicts', at(law.id, 'Money is back after 14 days.'))).toBe(clash.id)
    expect(await refusal(doc, 'within 30 days', 'contradicts', at(law.id))).toBe(clash.id)
    expect(await refusal(doc, 'within 30 days', 'contradicts')).toBe(clash.id)
    expect(await refusal(doc, 'within 30 days', 'contradicts', at(law.id, 'In December after 20 days.'))).toBeNull()
    const lines = { other: { type: 'code', path: 'src/refund.ts', line: 3 } } as Extra
    const code = await byAgent(doc, 'days > 30', 'The code allows 60.', { kind: 'differs', ...lines })
    await noProblem(P.editor, code.id, 'The next release changes it.')
    expect(await refusal(doc, 'days > 30', 'differs', lines)).toBeNull()
    // the first time it was written without its place in the code, and so is this one
    const bare = await newDoc(LIMITS)
    await noProblem(P.editor, (await byAgent(bare, 'days > 30', 'The code allows 60.', { kind: 'differs' })).id, 'The next release changes it.')
    expect(await refusal(bare, 'days > 30', 'differs')).toBeNull()

    const whole = await byAgent(plan, null, 'Nobody says who pays.', { kind: 'missing' })
    await noProblem(P.editor, whole.id, 'The shop does.')
    expect(await refusal(plan, null, 'missing')).toBe(whole.id)
    await rewrite(plan, (m) => m.replace('same day', 'next day'))
    expect(await refusal(plan, null, 'missing')).toBeNull()
  })
})

describe('the kinds of old comments', () => {
  const KIND_OF = { Ambiguity: 'unclear', Gap: 'missing', Conflict: 'contradicts', Duplicate: 'twice' } as const
  const bodyOf = (label: string, i: number) => [`${label}: number ${i} is not said.`, `**${label}:** number ${i} is not said.`, `${label.toLowerCase()} \u2014 number ${i} is not said.`, `**${label}**: number ${i} is not said.`][i % 4]!

  /** Threads as the release before wrote them: no kind, whatever their text says. */
  async function old(doc: Doc, body: string, over: { source?: string; status?: string; deleted?: boolean; kindSet?: boolean; first?: string } = {}): Promise<string> {
    const id = Bun.randomUUIDv7()
    await w.t.admin`
      insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, status, resolved_at, kind_set_at, created_at, updated_at)
      values (${id}, ${A}, ${projectId}, ${doc.id}, '{"type":"document"}'::jsonb, ${over.status ?? 'open'}, ${over.status === 'resolved' ? new Date() : null}, ${over.kindSet ? new Date() : null}, '2026-12-01', '2026-12-01')`
    if (over.first) await w.t.admin`insert into spec_comments (id, org_id, thread_id, source, body) values (gen_random_uuid(), ${A}, ${id}, 'agent', ${over.first})`
    await w.t.admin`insert into spec_comments (id, org_id, thread_id, source, body, deleted_at) values (gen_random_uuid(), ${A}, ${id}, ${over.source ?? 'agent'}, ${over.deleted ? '' : body}, ${over.deleted ? new Date() : null})`
    return id
  }
  const kindsOf = async (doc: Doc) => new Map(((await w.t.admin`select id, kind from spec_comment_threads where document_id = ${doc.id}`) as Array<{ id: string; kind: string | null }>).map((r) => [r.id, r.kind]))
  const textsOf = async (doc: Doc) =>
    JSON.stringify(await w.t.admin`select t.id, t.status, t.updated_at, t.anchor, c.body, c.seq, c.source, c.edited_at from spec_comment_threads t join spec_comments c on c.thread_id = t.id where t.document_id = ${doc.id} order by c.seq`)

  test('all 40 labelled threads of agents get the kind of their label, stopped in the middle and run again; no text changes, and nothing else gets one', async () => {
    const doc = await newDoc('Old comments.')
    const wanted = new Map<string, string>()
    for (let i = 0; i < 40; i++) {
      const label = (['Ambiguity', 'Gap', 'Conflict', 'Duplicate'] as const)[(i + Math.floor(i / 4)) % 4]!
      wanted.set(await old(doc, bodyOf(label, i), { source: ['agent', 'mcp', 'automation'][i % 3]!, status: i % 5 === 0 ? 'resolved' : 'open' }), KIND_OF[label])
    }
    const others = [
      await old(doc, 'Gap: a person wrote this.', { source: 'person' }),
      await old(doc, 'Gap: a program wrote this.', { source: 'api' }),
      await old(doc, 'Gaps: two of them.'),
      await old(doc, 'There is a Gap: here.'),
      await old(doc, 'Gap: gone.', { deleted: true }),
      await old(doc, 'Gap: a person took the kind away.', { kindSet: true }),
      await old(doc, 'Gap: a reply says this.', { first: 'What about refunds?' }),
    ]
    const texts = await textsOf(doc)
    // it stops in the middle: the third batch of ten fails
    let batches = 0
    const failing = { system: w.t.db.system, withOrg: ((...args: Parameters<typeof w.t.db.withOrg>) => (++batches === 3 ? Promise.reject(new Error('stopped')) : w.t.db.withOrg(...args))) as typeof w.t.db.withOrg }
    await expect(kindsFromLabels(failing, { batch: 10 })).rejects.toThrow('stopped')
    const half = [...(await kindsOf(doc)).values()].filter((k) => k !== null).length
    expect(half).toBeGreaterThan(0)
    expect(half).toBeLessThan(40)
    expect(await kindsFromLabels(w.t.db, { batch: 10 })).toEqual({ threads: 40 - half, set: 40 - half })
    const kinds = await kindsOf(doc)
    expect([...wanted].filter(([id, kind]) => kinds.get(id) !== kind)).toEqual([])
    expect(others.map((id) => kinds.get(id))).toEqual(others.map(() => null))
    expect(await textsOf(doc)).toBe(texts)
    // again: nothing to do, and a kind that a person changed since stays
    const [first] = wanted.keys()
    expect((await setKind(P.owner, first!, null)).status).toBe(200)
    expect(await kindsFromLabels(w.t.db)).toEqual({ threads: 0, set: 0 })
    expect((await kindsOf(doc)).get(first!)).toBeNull()
    // the review does not say again what an old comment says
    const mark = 'Old comments.'
    const thread = await byAgent(doc, mark, 'Gap: what is new?')
    await w.t.admin`update spec_comment_threads set kind = null where id = ${thread.id}`
    expect((await byAgent(doc, mark, 'And what is new?', { kind: 'missing' })).id).toBe(thread.id)
  })

  test('the migration on a database with threads: the old rows read as before, and it can run on the rows it was taken from', async () => {
    const doc = await newDoc('Rows of before.')
    const plain = await made(P.ana, doc, 'Rows of before.', {}, 'Written before the kinds.')
    const file = (name: string) => readFileSync(join(import.meta.dir, '../../../../../packages/db/migrations', name), 'utf8')
    const [kinds, index] = [file('0424_comment_kinds.sql'), file('0425_comment_kinds_index.sql')]
    await w.t.admin.unsafe('alter table spec_comment_threads drop column kind, drop column offer, drop column other, drop column kind_set_at')
    await w.t.admin.unsafe(kinds)
    for (const statement of index.split('\n').filter((l) => !l.startsWith('--')).join('\n').split(';')) if (statement.trim()) await w.t.admin.unsafe(statement)
    expect(await list(P.ana, doc)).toEqual([{ ...plain, unread: false }])
    expect((await setKind(P.ana, plain.id, 'missing')).body.kind).toBe('missing')
    expect((await countsOf(doc))!.missing).toBe(1)
    // the database refuses what the API never writes
    for (const [column, value] of [['kind', "'wrong'"], ['offer', `'{"change":"run"}'`], ['other', `'[]'`]] as const) {
      await expect(w.t.admin.unsafe(`update spec_comment_threads set ${column} = ${value} where id = '${plain.id}'`)).rejects.toThrow(/check constraint/)
    }
  })
})

describe('1,000 documents with 20,000 threads', () => {
  test('the counts of the project take under 150 ms and read an index of their own', async () => {
    const big = await w.t.db.withOrg(A, (tx) => createProject(tx, sctx, { userId: P.owner.userId, source: 'person' }, { name: 'Big', key: 'BIG', description: 'RVW-1', visibility: 'private' }), { userId: P.owner.userId })
    await w.t.admin`
      insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes)
      select gen_random_uuid(), ${A}, ${big.id}, 'feature', 'f-' || n, 'Feature ' || n, '# F', ${'0'.repeat(64)}, 3 from generate_series(1, 1000) n`
    await w.t.admin`
      insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, status, resolved_at, kind)
      select gen_random_uuid(), ${A}, ${big.id}, d.id, jsonb_build_object('type', 'document', 'pad', repeat('x', 600)), case when n % 4 = 0 then 'resolved' else 'open' end, case when n % 4 = 0 then now() end,
        (array['contradicts', 'missing', 'unclear', 'twice', 'differs', null])[n % 6 + 1]
      from spec_documents d cross join generate_series(1, 20) n where d.project_id = ${big.id} and d.kind = 'feature'`
    // the index alone answers when the pages are known to be seen by everybody. They are not while an older transaction runs, also one of a test beside this one
    for (const until = Date.now() + 30_000; ;) {
      await w.t.admin.unsafe('vacuum analyze spec_comment_threads')
      const [table] = (await w.t.admin.unsafe(`select relallvisible > relpages / 2 as "isSeen" from pg_class where oid = 'spec_comment_threads'::regclass`)) as Array<{ isSeen: boolean }>
      if (table!.isSeen || Date.now() > until) break
      await Bun.sleep(200)
    }
    await w.t.admin.unsafe('analyze spec_documents')
    const read = () => w.t.db.withOrg(A, (tx) => openFindingCounts(tx, big.id), { userId: P.owner.userId })
    const found = await read()
    // of 20 threads a document, 15 are open, and 3 of these have no kind (n = 5, 11, 17)
    expect([found.documents.length, allFindings(found.total)]).toEqual([1000, 12_000])
    const times: number[] = []
    for (let i = 0; i < 10; i++) {
      const start = performance.now()
      const res = await w.call(P.owner, 'GET', countsPath(big.id))
      times.push(performance.now() - start)
      expect([res.status, res.body.documents.length]).toEqual([200, 1000])
    }
    times.sort((a, b) => a - b)
    const plan = (await w.t.admin.unsafe(`
      explain (analyze, format json) select t.document_id, t.kind, count(*)::int as n from spec_comment_threads t
      where t.org_id = '${A}' and t.project_id = '${big.id}' and t.status = 'open' and t.kind is not null group by t.document_id, t.kind`)) as Array<{ 'QUERY PLAN': unknown }>
    const text = JSON.stringify(plan)
    console.log(`counts of 1,000 documents and 20,000 threads: median ${times[5]!.toFixed(0)} ms, slowest ${times[9]!.toFixed(0)} ms through the API; in the database ${/"Execution Time":\s*([\d.]+)/.exec(text)?.[1]} ms`)
    expect(text).toContain('spec_comment_threads_findings_idx')
    expect(text).not.toContain('Seq Scan')
    expect(times[8]!).toBeLessThan(150)
  }, 120_000)
})
