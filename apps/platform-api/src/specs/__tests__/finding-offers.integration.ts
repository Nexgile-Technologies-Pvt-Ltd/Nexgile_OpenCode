/**
 * RVW-4 on PostgreSQL, through the API and SPC-02's live documents: one press takes the change that a finding offers. The suggestion and its
 * finding stay in step (accepted, rejected, taken back, over 50 random actions of three people); a passage that moved is found and one that
 * changed is left alone, over 30 random edits; two people at once make one suggestion; the other place of a contradiction; an approved
 * document; several findings as one step; who may, and what somebody is told who may not. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createDb, type Db } from '@nexgile/db'
import { OFFERS_AT_ONCE, RequirementSourceList, SpecCommentThreadList, SUGGESTION_LIMITS, TakenBack, TakenOffers, type CommentOffer, type CommentPlaceInput, type FindingKind, type OfferSide } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { PLANTED_FINDINGS, REVIEWED_DOCUMENTS } from '@nexgile/spec-model/skills/examples/review-findings'
import { addKnowledgeFile, readByOnly } from '../../../test/helpers/knowledge-file.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { loadSkillFixture } from '../../../test/skill-harness/fixtures.ts'
import { changeFlag } from '../../flags/store.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { applyServerChange, readLiveDocument, startCollab, type CollabService } from '../collab/index.ts'
import { commentsEnv, createThread, type CommentActor, type CommentsEnv } from '../comments.ts'
import { createProjectDoc } from '../project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { registerLockedDecisionCheck } from '../suggestions.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let service: CollabService
let collabDb: Db
let env: CommentsEnv
let A = ''
let B = ''
let projectId = ''
/** The editor and Ana may only read there. */
let readOnlyProject = ''
/** Nobody but the owner may open it. */
let closedProject = ''
let sctx: SpecsContext
/** Editors and the owner decide; Ana and Ben may only suggest; the stranger is in the organisation, not in the project. */
const P = {} as Record<'owner' | 'editor' | 'editor2' | 'ana' | 'ben' | 'viewer' | 'stranger' | 'outsider', Person>
const NAMES = new Map<string, string>()

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'ofr')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  const run = Date.now().toString(36)
  for (const name of ['editor2', 'ana', 'ben', 'stranger'] as const) {
    P[name] = await w.signIn(`ofr-${name}-${run}@a.test`)
    await addMember(w, A, P[name], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const actor = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = async (name: string, key: string) => (await createProject(tx, sctx, actor, { name, key, description: 'RVW-4', visibility: 'private' })).id
      projectId = await project('Offers', 'OFR')
      readOnlyProject = await project('Read only', 'RDO')
      closedProject = await project('Closed', 'CLO')
      for (const [who, role] of [['editor', 'editor'], ['editor2', 'editor'], ['ana', 'commenter'], ['ben', 'commenter'], ['viewer', 'viewer']] as const) await putMember(tx, sctx, actor, projectId, P[who].userId, role)
      for (const who of ['editor', 'ana'] as const) await putMember(tx, sctx, actor, readOnlyProject, P[who].userId, 'viewer')
    },
    { userId: P.owner.userId },
  )
  for (const { id, name } of (await w.t.admin`select id, display_name as name from users`) as Array<{ id: string; name: string }>) NAMES.set(id, name)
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

// every test starts with the limits of a minute unused
beforeEach(() => {
  w.clock.now += 121_000
})

interface Doc {
  id: string
  specId: string
  kind: SpecDocumentKind
}

let specs = 0
async function newSpec(markdown: { requirements?: string; design?: string }, inProject = projectId): Promise<Doc> {
  const kind = markdown.design ? 'design' : 'requirements'
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const made = await createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, inProject, { name: `Offers ${++specs}`, type: 'feature', description: 'RVW-4', markdown })
      return { id: made.documents.find((d) => d.kind === kind)!.id, specId: made.spec.id, kind }
    },
    { userId: P.owner.userId },
  )
}
const newDoc = (body: string, inProject = projectId) => newSpec({ design: `# Design\n\n${body}\n` }, inProject)
const lineOf = (i: number) => `Line ${i} says that the answer comes fast enough.`

const threadsPath = (doc: Pick<Doc, 'id'>, orgId = A) => `/api/v1/orgs/${orgId}/documents/${doc.id}/comment-threads`
const threadPath = (id: string, orgId = A) => `/api/v1/orgs/${orgId}/comment-threads/${id}`
const suggestionPath = (id: string, orgId = A) => `/api/v1/orgs/${orgId}/suggestions/${id}`

/** A finding as the agent of the editor writes it (`comment_on_document`). */
async function finding(doc: Doc, exact: string, offer: CommentOffer | null, extra: { kind?: FindingKind; other?: CommentPlaceInput; by?: Person } = {}): Promise<string> {
  const actor: CommentActor = { userId: (extra.by ?? P.editor).userId, source: 'agent', sourceDetails: { agentChatId: Bun.randomUUIDv7(), agentChatMessageId: Bun.randomUUIDv7() } }
  const made = await createThread({ ...env, rateLimits: undefined }, actor, A, doc.id, { anchor: { type: 'quote', quote: { exact } }, body: `“${exact}” can mean anything.`, kind: extra.kind ?? 'unclear', offer, other: extra.other, unlessSame: true } as never)
  return made.id
}
const say = (text: string, label = 'Say: within 2 seconds'): CommentOffer => ({ change: 'replace', text, label })

const takeRaw = (who: Person | null, doc: Pick<Doc, 'id'>, body: unknown, orgId = A, headers?: Record<string, string>) => w.call(who, 'POST', `${threadsPath(doc, orgId)}/take-offers`, body, headers)
async function take(who: Person, doc: Doc, threadIds: string | string[], options: { accept?: boolean; side?: OfferSide; waiting?: Array<string | null> } = {}) {
  const res = await takeRaw(who, doc, { threadIds: [threadIds].flat(), ...options })
  expect([res.status, res.status === 200 ? null : res.body]).toEqual([200, null])
  return TakenOffers.parse(res.body).items
}
const takeBackRaw = (who: Person | null, doc: Pick<Doc, 'id'>, body: unknown, orgId = A) => w.call(who, 'POST', `${threadsPath(doc, orgId)}/take-back`, body)
async function takeBack(who: Person, doc: Doc, suggestionIds: Array<string | null>) {
  const res = await takeBackRaw(who, doc, { suggestionIds })
  expect([res.status, res.status === 200 ? null : res.body]).toEqual([200, null])
  return TakenBack.parse(res.body).items.map((i) => i.reason ?? i.state)
}
const decide = async (who: Person, id: string | null, decision: 'accept' | 'reject' | 'withdraw') => (await w.call(who, 'POST', `${suggestionPath(id!)}/${decision}`)).status

/** The document as it is, with the pending suggestions left out. */
const markdownOf = async (doc: Doc) => (await readLiveDocument(A, doc.id, ({ doc: live, adapter, kind }) => adapter.toMarkdown(live, kind))) ?? ''
const threads = async (who: Person, doc: Pick<Doc, 'id'>, status = 'all') => SpecCommentThreadList.parse((await w.call(who, 'GET', `${threadsPath(doc)}?status=${status}`)).body).items
const threadOf = async (who: Person, id: string) => {
  const [row] = (await w.t.admin`select document_id as id from spec_comment_threads where id = ${id}`) as Array<{ id: string }>
  return (await threads(who, { id: row!.id })).find((t) => t.id === id)!
}
/** What stands in the thread after its first comment, with who did it. */
const historyOf = async (id: string) => (await threadOf(P.owner, id)).comments.slice(1).map((n) => [n.authorName, n.body])
const rowsOf = async (doc: Doc) =>
  (await w.t.admin`select id, status, author_user_id as author, source, source_ref as ref, answers_thread_id as thread from spec_suggestions where document_id = ${doc.id} order by created_at, id`) as Array<{ id: string; status: string; author: string; source: string; ref: Record<string, unknown>; thread: string | null }>
const settledBy = async (id: string) => ((await w.t.admin`select settled_by as id from spec_comment_threads where id = ${id}`) as Array<{ id: string | null }>)[0]!.id
const approve = (doc: Doc, lock = 'approved') => w.t.admin`update spec_documents set lock = ${lock} where id = ${doc.id}`
const edit = (doc: Doc, change: (markdown: string) => string) =>
  applyServerChange(A, doc.id, { kind: 'api', actorUserId: P.owner.userId, ref: 'rvw-4-test' }, ({ doc: live, adapter, kind }) => adapter.applyMarkdown(live, change(adapter.toMarkdown(live, kind)), kind, 'rvw-4-test'))
const verbsOf = async (suggestionId: string) => ((await w.t.admin`select verb from spec_activity where object_id = ${suggestionId} order by id`) as Array<{ verb: string }>).map((r) => r.verb)
const nameOf = (who: Person) => NAMES.get(who.userId) ?? null

describe('taking the change that a finding offers', () => {
  test('puts it in as a suggestion of the person with the agent as its source; the text stays until somebody accepts, which settles the finding', async () => {
    const doc = await newDoc('Search is fast enough. It finds all products.')
    const id = await finding(doc, 'fast enough', say('answered within 2 seconds'))
    const before = await markdownOf(doc)
    const [taken] = await take(P.editor, doc, id)
    expect(taken).toEqual({ threadId: id, state: 'waits', reason: null, suggestionId: expect.any(String), documentId: doc.id })
    expect(await markdownOf(doc)).toBe(before)
    const [row] = await rowsOf(doc)
    expect(row).toMatchObject({ id: taken!.suggestionId, status: 'pending', author: P.editor.userId, source: 'agent', thread: id, ref: { offer: 'here', agentChatId: expect.any(String), agentChatMessageId: expect.any(String) } })
    // everybody who reads the comments sees who suggested it
    const waiting = { id: taken!.suggestionId, documentId: doc.id, status: 'pending', side: 'here', authorUserId: P.editor.userId, authorName: nameOf(P.editor), canUndo: false } as const
    expect((await threads(P.viewer, doc))[0]).toMatchObject({ id, status: 'open', suggestion: waiting })
    expect((await threadOf(P.ana, id)).suggestion).toEqual(waiting)

    expect(await decide(P.editor2, taken!.suggestionId, 'accept')).toBe(200)
    expect(await markdownOf(doc)).toBe(before.replace('fast enough', 'answered within 2 seconds'))
    const settled = await threadOf(P.viewer, id)
    expect(settled).toMatchObject({ status: 'resolved', resolvedBy: P.editor2.userId, suggestion: { ...waiting, status: 'accepted', canUndo: true } })
    expect(await historyOf(id)).toEqual([[nameOf(P.editor2), 'Resolved: the suggestion that answers this comment was accepted (replace “fast enough” with “answered within 2 seconds”).']])
    expect(await settledBy(id)).toBe(taken!.suggestionId)
  })

  test('with “accept”, one press puts it into the text and settles the finding; nobody is told that something waits; the same press again answers the same', async () => {
    const doc = await newDoc('Search is fast enough.')
    const id = await finding(doc, 'fast enough', say('answered within 2 seconds'))
    const [taken] = await take(P.editor, doc, id, { accept: true })
    expect(taken).toEqual({ threadId: id, state: 'accepted', reason: null, suggestionId: expect.any(String), documentId: doc.id })
    expect(await markdownOf(doc)).toContain('Search is answered within 2 seconds.')
    expect((await threadOf(P.editor, id)).status).toBe('resolved')
    expect(await verbsOf(taken!.suggestionId!)).toEqual(['specs.suggestion.created', 'specs.suggestion.accepted'])
    const told = (await w.t.admin`select type from notifications where type like 'specs.suggestion.%' and payload->>'documentId' = ${doc.id}`) as Array<{ type: string }>
    expect(told).toEqual([])
    expect(await take(P.editor, doc, id, { accept: true })).toEqual([taken!])
    // one press later without it, and by somebody else: it is in the text already
    expect(await take(P.ana, doc, id)).toEqual([taken!])
    expect(await rowsOf(doc)).toHaveLength(1)
  })

  test('the example set of the review skills: each finding with a change is settled with one press, at its words and nowhere else', async () => {
    const market = loadSkillFixture('greenfield-findings')
    const offered = PLANTED_FINDINGS.filter((f) => f.offer)
    expect(offered.length).toBeGreaterThan(8)
    let settled = 0
    for (const at of REVIEWED_DOCUMENTS) {
      const [slug, kind] = at.split('/') as [string, 'requirements' | 'design']
      const doc = await newSpec({ [kind]: market.documents.find((d) => d.spec?.slug === slug && d.kind === kind)!.markdown })
      const before = await markdownOf(doc)
      for (const f of offered.filter((one) => one.document === at)) {
        const { change, label, text } = f.offer!
        const id = await finding(doc, f.passages[0]!, { change, label, text } as CommentOffer, { kind: f.kind })
        const [taken] = await take(P.editor, doc, id, { accept: true })
        expect([f.id, taken!.state, taken!.reason, (await threadOf(P.viewer, id)).status]).toEqual([f.id, 'accepted', null, 'resolved'])
        settled++
        // back again: the next one of this document finds the text as the review saw it
        expect(await takeBack(P.editor, doc, [taken!.suggestionId])).toEqual(['taken_back'])
        expect(await markdownOf(doc), f.id).toBe(before)
      }
    }
    expect(settled).toBe(offered.length)
  })

  test('of a finding that a person wrote it is the same: which side was taken is known, a second press gets the one there is, and accepted it settles', async () => {
    const doc = await newDoc('Search is fast enough.')
    const other = await newDoc('Answers come within 5 seconds.')
    const made = await w.call(P.editor, 'POST', threadsPath(doc), {
      anchor: { type: 'quote', quote: { exact: 'fast enough', prefix: '', suffix: '' } },
      body: 'The other page says 5 seconds.',
      kind: 'contradicts',
      offer: say('answered within 5 seconds'),
      other: { type: 'document', documentId: other.id, quote: 'within 5 seconds', offer: say('fast enough', 'Say it as here') },
    })
    expect([made.status, made.status === 201 ? null : made.body]).toEqual([201, null])
    const { id } = made.body as { id: string }
    const [taken] = await take(P.ana, doc, id)
    expect(taken).toMatchObject({ state: 'waits', reason: null })
    expect((await rowsOf(doc))[0]).toMatchObject({ source: 'person', ref: { offer: 'here' }, author: P.ana.userId })
    expect((await threadOf(P.viewer, id)).suggestion).toMatchObject({ status: 'pending', side: 'here' })
    expect(await take(P.editor, doc, id)).toEqual([taken!])
    expect(await take(P.editor, doc, id, { side: 'there' })).toMatchObject([{ state: 'refused', reason: 'other_waits' }])
    expect(await take(P.editor, doc, id, { accept: true })).toMatchObject([{ state: 'accepted', suggestionId: taken!.suggestionId }])
    expect(await take(P.editor, doc, id, { accept: true })).toMatchObject([{ state: 'accepted', suggestionId: taken!.suggestionId }])
    expect((await threadOf(P.ana, id)).suggestion).toMatchObject({ status: 'accepted', side: 'here' })
  })

  test('a person who may only suggest: with “accept” it waits, and the finding with it, until somebody accepts', async () => {
    const doc = await newDoc('Search is fast enough.')
    const id = await finding(doc, 'fast enough', say('answered within 2 seconds'))
    const [taken] = await take(P.ana, doc, id, { accept: true })
    expect(taken).toMatchObject({ state: 'waits', reason: 'may_not_accept', documentId: doc.id })
    expect(await markdownOf(doc)).toContain('fast enough')
    expect(await threadOf(P.ana, id)).toMatchObject({ status: 'open', suggestion: { status: 'pending', authorUserId: P.ana.userId } })
    expect(await decide(P.ana, taken!.suggestionId, 'accept')).toBe(403)
    // an editor's press takes the one that waits
    const [accepted] = await take(P.editor, doc, id, { accept: true })
    expect(accepted).toMatchObject({ state: 'accepted', suggestionId: taken!.suggestionId })
    expect((await threadOf(P.ana, id)).status).toBe('resolved')
  })

  test('accepting what waits: the very suggestion that the person saw, and no other; taken back or decided meanwhile, nothing is written', async () => {
    const doc = await newDoc('Search is fast enough. It finds all products.')
    const id = await finding(doc, 'fast enough', say('answered within 2 seconds'))
    const before = await markdownOf(doc)
    const [first] = await take(P.ana, doc, id)
    // who may only suggest: it still waits
    expect(await take(P.ben, doc, id, { waiting: [first!.suggestionId], accept: true })).toEqual([{ ...first!, reason: 'may_not_accept' }])
    // another one waits than the person saw, an unknown one, and none at all
    expect(await take(P.editor, doc, id, { waiting: [Bun.randomUUIDv7()], accept: true })).toMatchObject([{ state: 'refused', reason: 'other_waits', suggestionId: first!.suggestionId }])
    expect(await takeBack(P.ana, doc, [first!.suggestionId])).toEqual(['taken_back'])
    expect(await take(P.editor, doc, id, { waiting: [first!.suggestionId], accept: true })).toEqual([{ threadId: id, state: 'refused', reason: 'not_waiting', suggestionId: null, documentId: null }])
    const [second] = await take(P.ana, doc, id)
    expect(await take(P.editor, doc, id, { waiting: [first!.suggestionId], accept: true })).toMatchObject([{ state: 'refused', reason: 'other_waits' }])
    expect([await markdownOf(doc), (await rowsOf(doc)).map((r) => r.status)]).toEqual([before, ['withdrawn', 'pending']])

    // the finding was given another change since: what waits is what is accepted. Twice, and by two people at once, it is one decision
    await w.t.admin`update spec_comment_threads set offer = null where id = ${id}`
    const both = await Promise.all([P.editor, P.editor2].map((who) => take(who, doc, id, { waiting: [second!.suggestionId], accept: true })))
    for (const items of [...both, await take(P.editor, doc, id, { waiting: [second!.suggestionId], accept: true })]) expect(items).toEqual([{ ...second!, state: 'accepted', reason: null }])
    expect(await markdownOf(doc)).toBe(before.replace('fast enough', 'answered within 2 seconds'))
    expect(await threadOf(P.viewer, id)).toMatchObject({ status: 'resolved', suggestion: { id: second!.suggestionId, status: 'accepted', authorUserId: P.ana.userId } })
    expect(await take(P.editor, doc, id, { waiting: [first!.suggestionId], accept: true }), 'settled by another one').toMatchObject([{ state: 'refused', reason: 'settled' }])
  })

  test('rejected, the finding stays open and says who rejected it; its change can be taken again', async () => {
    const doc = await newDoc('Search is fast enough.')
    const id = await finding(doc, 'fast enough', say('answered within 2 seconds'))
    const [first] = await take(P.ana, doc, id)
    expect(await decide(P.editor, first!.suggestionId, 'reject')).toBe(200)
    expect(await threadOf(P.ana, id)).toMatchObject({ status: 'open', resolvedBy: null, suggestion: null })
    expect(await historyOf(id)).toEqual([[nameOf(P.editor), 'Still open: the suggestion that answers this comment was rejected (replace “fast enough” with “answered within 2 seconds”).']])
    expect(await markdownOf(doc)).toContain('Search is fast enough.')
    const [again] = await take(P.ana, doc, id)
    expect([again!.state, again!.suggestionId === first!.suggestionId]).toEqual(['waits', false])
  })

  test('a change that deletes, one that adds a sentence, and one with formatting', async () => {
    const doc = await newDoc('Orders are kept. Orders are kept for ever. Search is quick. The price is **net**.')
    const twice = await finding(doc, ' Orders are kept for ever.', { change: 'delete', text: '', label: 'Take it out' }, { kind: 'twice' })
    const missing = await finding(doc, 'Search is quick.', { change: 'insert', text: ' It answers **within 2 seconds**.', label: 'Add how quick' }, { kind: 'missing' })
    const net = await finding(doc, 'net', say('gross', 'Say gross'), { kind: 'contradicts' })
    expect((await take(P.editor, doc, [twice, missing, net], { accept: true })).map((i) => i.state)).toEqual(['accepted', 'accepted', 'accepted'])
    expect(await markdownOf(doc)).toBe('# Design\n\nOrders are kept. Search is quick. It answers **within 2 seconds**. The price is **gross**.\n')
  })

  test('at a heading a sentence stands below it and never takes its place, also one that was offered before; another name for it does', async () => {
    const doc = await newSpec({ design: '# Design\n\n## Overview\n\n## Architecture\n\n## How it looks\n\n## Error Handling\n' })
    const below = await finding(doc, 'Architecture', say('The opening hours are those on the door.', 'Those on the door'), { kind: 'missing' })
    const after = await finding(doc, 'Overview', { change: 'insert', text: 'It tells the customer.', label: 'Say what it does' }, { kind: 'missing' })
    const name = await finding(doc, 'How it looks', say('How it looks on a phone', 'Name the phone'))
    const before = await finding(doc, 'Error Handling', { change: 'insert', text: 'Nothing is sent twice.', label: 'Say it' }, { kind: 'missing' })
    await w.t.admin`update spec_comment_threads set offer = offer || '{"change":"replace"}'::jsonb where id = ${before}`
    // the card says what the press does
    expect(await Promise.all([below, after, name].map(async (id) => (await threadOf(P.editor, id)).offer?.change))).toEqual(['insert', 'insert', 'replace'])
    expect((await take(P.editor, doc, [below, after, name, before], { accept: true })).map((i) => i.state)).toEqual(['accepted', 'accepted', 'accepted', 'accepted'])
    expect(await markdownOf(doc)).toBe('# Design\n\n## Overview\n\nIt tells the customer.\n\n## Architecture\n\nThe opening hours are those on the door.\n\n## How it looks on a phone\n\n## Error Handling\n\nNothing is sent twice.\n')
  })

  const TWO = `# Requirements: Basket

## Requirement 1: Keep a basket

### Acceptance Criteria

1. WHEN a shopper leaves THE SYSTEM SHALL keep the basket
2. WHEN the basket is empty THE SYSTEM SHALL say so

## Requirement 2: Pay

### Acceptance Criteria

1. WHEN a card is refused THE SYSTEM SHALL say why
2. WHEN the payment works THE SYSTEM SHALL write to the shopper
3. WHEN the shop is closed THE SYSTEM SHALL take no payment
`
  test('a new criterion after 2.2: every criterion keeps its number, the new one gets the next free one, and the other requirement stays as it is', async () => {
    const doc = await newSpec({ requirements: TWO })
    const at = 'WHEN the payment works THE SYSTEM SHALL write to the shopper'
    const id = await finding(doc, at, { change: 'insert', text: '\n3. WHEN the card is slow THE SYSTEM SHALL wait 30 seconds', label: 'Add the missing case' }, { kind: 'missing' })
    // somebody adds one at the end meanwhile
    await edit(doc, (md) => `${md.trimEnd()}\n4. WHEN a payment fails twice THE SYSTEM SHALL stop\n`)
    const [taken] = await take(P.editor, doc, id, { accept: true })
    expect(taken).toMatchObject({ state: 'accepted' })
    const now = await markdownOf(doc)
    // the number of a criterion is its ID, so a new one stands after the last (docs/specs/editing.md)
    expect(now).toBe(`${TWO.trimEnd()}\n4. WHEN a payment fails twice THE SYSTEM SHALL stop\n\n5. WHEN the card is slow THE SYSTEM SHALL wait 30 seconds\n`)
    expect(await takeBack(P.editor, doc, [taken!.suggestionId])).toEqual(['taken_back'])
    expect(await markdownOf(doc)).toBe(`${TWO.trimEnd()}\n4. WHEN a payment fails twice THE SYSTEM SHALL stop\n`)
  })
})

describe('taking it back', () => {
  test('accepted: the text is as before to the letter, the finding is open again, and its history has every step with the name', async () => {
    const doc = await newDoc('Search is **fast enough** for `all` products.')
    const before = await markdownOf(doc)
    const id = await finding(doc, 'fast enough', say('answered within 2 seconds'))
    const [taken] = await take(P.editor, doc, id, { accept: true })
    expect(await takeBack(P.editor2, doc, [taken!.suggestionId])).toEqual(['taken_back'])
    expect(await markdownOf(doc)).toBe(before)
    expect(await threadOf(P.viewer, id)).toMatchObject({ status: 'open', resolvedBy: null, suggestion: null, kind: 'unclear' })
    expect(await historyOf(id)).toEqual([
      [nameOf(P.editor), 'Resolved: the suggestion that answers this comment was accepted (replace “fast enough” with “answered within 2 seconds”).'],
      [nameOf(P.editor2), 'Open again: the change that settled this comment was taken back.'],
    ])
    expect(await settledBy(id)).toBeNull()
    expect(await verbsOf(taken!.suggestionId!)).toEqual(['specs.suggestion.created', 'specs.suggestion.accepted', 'specs.suggestion.taken_back'])
    // a second time, and then once more from the start
    expect(await takeBack(P.editor, doc, [taken!.suggestionId])).toEqual(['decided'])
    const [again] = await take(P.editor, doc, id, { accept: true })
    expect([again!.state, await markdownOf(doc)]).toEqual(['accepted', before.replace('fast enough', 'answered within 2 seconds')])
  })

  test('one that waits: by the person who took it, not by somebody else', async () => {
    const doc = await newDoc('Search is fast enough.')
    const id = await finding(doc, 'fast enough', say('answered within 2 seconds'))
    const [taken] = await take(P.ana, doc, id)
    expect(await takeBack(P.ben, doc, [taken!.suggestionId])).toEqual(['not_yours'])
    expect(await takeBack(P.editor, doc, [taken!.suggestionId])).toEqual(['not_yours'])
    expect((await threadOf(P.ana, id)).suggestion?.status).toBe('pending')
    expect(await takeBack(P.ana, doc, [taken!.suggestionId])).toEqual(['taken_back'])
    expect(await threadOf(P.ana, id)).toMatchObject({ status: 'open', suggestion: null })
    expect((await rowsOf(doc)).map((r) => r.status)).toEqual(['withdrawn'])
    expect(await historyOf(id)).toEqual([])
  })

  test('accepted ones only by who may decide; text that somebody changed since stays, and so does the finding', async () => {
    const doc = await newDoc('Search is fast enough. Pay is slow.')
    const id = await finding(doc, 'fast enough', say('answered within 2 seconds'))
    const [taken] = await take(P.editor, doc, id, { accept: true })
    expect(await takeBack(P.ana, doc, [taken!.suggestionId])).toEqual(['not_yours'])
    await edit(doc, (md) => md.replace('within 2 seconds', 'within 3 seconds'))
    const text = await markdownOf(doc)
    expect(await takeBack(P.editor, doc, [taken!.suggestionId])).toEqual(['changed'])
    expect([await markdownOf(doc), (await threadOf(P.editor, id)).status]).toEqual([text, 'resolved'])
    // the words around it may change
    await edit(doc, (md) => md.replace('within 3 seconds', 'within 2 seconds'))
    await edit(doc, (md) => md.replace('Pay is slow.', 'Paying takes a minute.'))
    await edit(doc, (md) => md.replace('# Design\n\n', '# Design\n\nA new line.\n\n'))
    expect(await takeBack(P.editor, doc, [taken!.suggestionId])).toEqual(['taken_back'])
    expect(await markdownOf(doc)).toBe('# Design\n\nA new line.\n\nSearch is fast enough. Paying takes a minute.\n')
  })

  test('an unknown one, one of another document and one that answers no finding are not there; one id of several does not stop the others', async () => {
    const doc = await newDoc('Search is fast enough.')
    const other = await newDoc('Pay is fast enough.')
    const [mine] = await take(P.editor, doc, await finding(doc, 'fast enough', say('done within 2 seconds')), { accept: true })
    const [theirs] = await take(P.editor, other, await finding(other, 'fast enough', say('done within 2 seconds')), { accept: true })
    const alone = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/documents/${doc.id}/suggestions`, { kind: 'replace', anchor: { quote: { exact: 'Search' } }, text: 'Finding' })
    expect(await takeBack(P.editor, doc, [Bun.randomUUIDv7(), theirs!.suggestionId, alone.body.id, mine!.suggestionId, mine!.suggestionId])).toEqual(['gone', 'gone', 'gone', 'taken_back'])
    expect(await markdownOf(other)).toContain('done within 2 seconds')
  })

  test('a finding that somebody opened again by hand: taking the change back brings the text back and says nothing twice', async () => {
    const doc = await newDoc('Search is fast enough.')
    const id = await finding(doc, 'fast enough', say('done within 2 seconds'))
    const [taken] = await take(P.editor, doc, id, { accept: true })
    expect((await w.call(P.editor, 'POST', `${threadPath(id)}/reopen`)).status).toBe(200)
    // its words are others now, so there is nothing to take again
    expect(await threadOf(P.ana, id)).toMatchObject({ status: 'open', suggestion: null })
    expect(await take(P.editor, doc, id)).toMatchObject([{ state: 'refused', reason: 'changed' }])
    expect(await takeBack(P.editor, doc, [taken!.suggestionId])).toEqual(['taken_back'])
    expect([await markdownOf(doc), (await historyOf(id)).length]).toEqual(['# Design\n\nSearch is fast enough.\n', 1])
  })
})

describe('a passage that is not where it was', () => {
  test('text above and below it changed: the change goes to the passage; the passage changed: nothing is written', async () => {
    const doc = await newDoc(['One is fast enough.', 'Two is fast enough.', 'Three is fast enough.'].join('\n\n'))
    const two = await finding(doc, 'Two is fast enough.', say('Two takes 2 seconds.'))
    const three = await finding(doc, 'Three is fast enough.', say('Three takes 2 seconds.'))
    await edit(doc, (md) => md.replace('One is fast enough.', 'Two is fast enough, some say.\n\nZero.').replace('Three is fast enough.', 'Three is quick.'))
    const [moved, changed] = await take(P.editor, doc, [two, three], { accept: true })
    expect(moved).toMatchObject({ state: 'accepted' })
    expect(changed).toEqual({ threadId: three, state: 'refused', reason: 'changed', suggestionId: null, documentId: null })
    expect(await markdownOf(doc)).toBe('# Design\n\nTwo is fast enough, some say.\n\nZero.\n\nTwo takes 2 seconds.\n\nThree is quick.\n')
    expect((await threadOf(P.editor, three)).status).toBe('open')
    // the words come back, and so does the offer
    await edit(doc, (md) => md.replace('Three is quick.', 'Three is fast enough.'))
    expect(await take(P.editor, doc, three, { accept: true })).toMatchObject([{ state: 'accepted' }])
  })

  test('the words are gone from the document: nothing is written; somebody suggested other words inside them: accepting this one takes theirs away, as any decision does', async () => {
    const doc = await newDoc('Search is fast enough.\n\nPaying is fast enough for all.')
    const gone = await finding(doc, 'Search is fast enough.', say('Search takes 2 seconds.'))
    const busy = await finding(doc, 'Paying is fast enough for all.', say('Paying takes 2 seconds.'))
    await edit(doc, (md) => md.replace('Search is fast enough.\n\n', ''))
    expect((await w.call(P.ben, 'POST', `/api/v1/orgs/${A}/documents/${doc.id}/suggestions`, { kind: 'replace', anchor: { quote: { exact: 'for all' } }, text: 'for some' })).status).toBe(201)
    const items = await take(P.editor, doc, [gone, busy], { accept: true })
    expect(items.map((i) => [i.state, i.reason])).toEqual([['refused', 'changed'], ['accepted', null]])
    expect(await markdownOf(doc)).toBe('# Design\n\nPaying takes 2 seconds.\n')
    expect((await rowsOf(doc)).map((r) => [r.author === P.ben.userId, r.status])).toEqual([[true, 'outdated'], [false, 'accepted']])
  })

  test('30 random edits by others, an offer taken after each: none lands in another place', async () => {
    let seed = 1902
    const random = (below: number) => ((seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648), Math.floor((seed / 2_147_483_648) * below))
    const doc = await newDoc(Array.from({ length: 30 }, (_, i) => lineOf(i)).join('\n\n'))
    const ids: string[] = []
    for (let i = 0; i < 30; i++) ids.push(await finding(doc, lineOf(i), say(`Line ${i} is answered within ${i + 1} seconds.`)))
    // `unsure`: the line stands somewhere else now, and nobody can say that it is the same one
    const outcome = { right: 0, wrong: 0, refused: 0, unsure: 0 }
    const TO_THE_END = 6
    for (let i = 0; i < 30; i++) {
      w.clock.now += 61_000
      const target = random(30)
      const kinds: Array<(md: string) => string> = [
        (md) => md.replace('# Design\n\n', `# Design\n\nA new line ${i} above. ${lineOf(target)}\n\n`),
        (md) => md.replace(lineOf(target), `${lineOf(target)} It was measured.`),
        (md) => md.replace(lineOf(target), `Line ${target} says that the answer comes quite fast.`),
        (md) => md.replace(`${lineOf(target)}\n\n`, ''),
        (md) => md.replace(lineOf(i), `Before it. ${lineOf(i)}`),
        (md) => md.replace(lineOf(i), lineOf(i).replace('fast', 'very fast')),
        // the line goes to the end
        (md) => `${md.replace(`${lineOf(i)}\n\n`, '').trimEnd()}\n\n${lineOf(i)}\n`,
      ]
      const chosen = random(kinds.length)
      await edit(doc, kinds[chosen]!)
      const before = await markdownOf(doc)
      const [taken] = await take(P.editor, doc, ids[i]!, { accept: true })
      const after = await markdownOf(doc)
      const stood = before.split('\n\n').filter((line) => line.includes(lineOf(i)))
      if (taken!.state !== 'accepted') {
        outcome[after !== before ? 'wrong' : stood.length === 0 ? 'refused' : chosen === TO_THE_END || stood.length > 1 ? 'unsure' : 'wrong']++
        continue
      }
      const words = `Line ${i} is answered within ${i + 1} seconds.`
      const rest = (text: string) => text.split('\n\n').map((line) => line.replace(words, lineOf(i))).join('\n\n')
      outcome[after !== before && after.split(words).length === 2 && rest(after) === rest(before) ? 'right' : 'wrong']++
    }
    console.log(`[RVW-4] 30 random edits: ${JSON.stringify(outcome)}`)
    expect(outcome.wrong).toBe(0)
    expect(outcome.right).toBeGreaterThan(15)
    expect(outcome.refused).toBeGreaterThan(2)
  })
})

describe('an offer that is written again', () => {
  const agent = (who: Person): CommentActor => ({ userId: who.userId, source: 'agent', sourceDetails: { agentChatId: Bun.randomUUIDv7(), agentChatMessageId: Bun.randomUUIDv7() } })
  const again = (doc: Doc, exact: string, offer: CommentOffer | null, more: { by?: CommentActor; other?: CommentPlaceInput; kind?: FindingKind } = {}) =>
    createThread({ ...env, rateLimits: undefined }, more.by ?? agent(P.editor2), A, doc.id, { anchor: { type: 'quote', quote: { exact } }, body: 'It is still not said how fast.', kind: more.kind ?? 'unclear', offer, other: more.other, unlessSame: true } as never)

  test('the passage changed: the same finding of an agent gives the open one its change for the words of now, which one press takes; what it said and who wrote it stay', async () => {
    const doc = await newDoc('Search is fast enough for all.')
    const id = await finding(doc, 'Search is fast enough', say('Search takes 2 seconds'))
    await edit(doc, (md) => md.replace('is fast enough for all', 'is quick enough for everybody'))
    const old = await threadOf(P.editor, id)
    expect(await take(P.editor, doc, id, { accept: true })).toMatchObject([{ state: 'refused', reason: 'changed' }])
    const made = await again(doc, 'Search is quick enough', say('Search answers within 2 seconds', 'Say: within 2 seconds'))
    expect([made.id, made.existing, made.rewritten]).toEqual([id, undefined, true])
    const now = await threadOf(P.editor, id)
    expect(now).toMatchObject({ status: 'open', kind: 'unclear', createdBy: old.createdBy, offer: { text: 'Search answers within 2 seconds' }, anchor: { quote: { exact: 'Search is quick enough' } } })
    expect(now.comments[0]).toEqual(old.comments[0]!)
    expect(await historyOf(id)).toEqual([[nameOf(P.editor2), 'The change that is offered was written again, for the words that stand here now.']])
    expect(now.comments[1]!.source).toBe('agent')
    expect(await threads(P.editor, doc)).toHaveLength(1)
    // what somebody still has on their screen is not what they would get
    expect((await takeRaw(P.editor, doc, { threadIds: [id], texts: ['Search takes 2 seconds'], accept: true })).body.items).toEqual([{ threadId: id, state: 'refused', reason: 'rewritten', suggestionId: null, documentId: null }])
    expect((await takeRaw(P.editor, doc, { threadIds: [id], texts: ['Search answers within 2 seconds'], accept: true })).body.items).toMatchObject([{ state: 'accepted' }])
    expect(await markdownOf(doc)).toBe('# Design\n\nSearch answers within 2 seconds for everybody.\n')
  })

  test('a finding without a change gets one; one whose change still fits, or waits, or that a person wrote, stays as it is', async () => {
    const doc = await newDoc('One is fast enough.\n\nTwo is fast enough.\n\nThree is fast enough.\n\nFour is fast enough.')
    const none = await finding(doc, 'One is fast enough.', null)
    const fits = await finding(doc, 'Two is fast enough.', say('Two takes 2 seconds.'))
    const waiting = await finding(doc, 'Three is fast enough.', say('Three takes 2 seconds.'))
    const byHand = await w.call(P.ana, 'POST', threadsPath(doc), { anchor: { type: 'quote', quote: { exact: 'Four is fast enough.' } }, body: 'How fast?', kind: 'unclear' })
    expect(byHand.status).toBe(201)
    await take(P.ana, doc, waiting)
    const results = []
    for (const [i, quote] of ['One', 'Two', 'Three', 'Four'].entries()) results.push(await again(doc, `${quote} is fast enough.`, say(`${quote} takes ${i + 5} seconds.`)))
    expect(results.map((r) => [r.id, r.existing ?? false, r.rewritten ?? false])).toEqual([[none, false, true], [fits, true, false], [waiting, true, false], [byHand.body.id, true, false]])
    expect((await threads(P.editor, doc)).map((t) => t.offer?.text ?? null).toSorted()).toEqual(['One takes 5 seconds.', 'Three takes 2 seconds.', 'Two takes 2 seconds.', null].toSorted())
    // and without a change there is nothing to write
    expect(await again(doc, 'One is fast enough.', null)).toMatchObject({ id: none, existing: true })
  })

  test('of a contradiction, only the side whose words changed', async () => {
    const other = await newDoc('A refund is made within 30 days.')
    const doc = await newDoc('A shopper can ask for 60 days.')
    const there = (quote: string, text: string): CommentPlaceInput => ({ type: 'document', documentId: other.id, quote, offer: say(text, 'Change it there') })
    const id = await finding(doc, '60 days', say('30 days', 'Use 30 days'), { kind: 'contradicts', other: there('within 30 days', 'within 60 days') })
    await edit(other, (md) => md.replace('within 30 days', 'after 30 days at most'))
    const made = await again(doc, '60 days', say('one month', 'Use one month'), { kind: 'contradicts', other: there('after 30 days at most', 'after 60 days at most') })
    expect(made).toMatchObject({ id, rewritten: true, offer: { text: '30 days' }, other: { quote: 'after 30 days at most', offer: { text: 'after 60 days at most' } } })
    expect(await take(P.editor, doc, id, { side: 'there', accept: true })).toMatchObject([{ state: 'accepted' }])
    expect(await markdownOf(other)).toBe('# Design\n\nA refund is made after 60 days at most.\n')
  })

  test('two agents write it again at once: one change is there, and it says so once', async () => {
    const doc = await newDoc('Search is fast enough.')
    const id = await finding(doc, 'Search is fast enough.', say('Search takes 2 seconds.'))
    await edit(doc, (md) => md.replace('fast', 'quick'))
    const made = await Promise.all([3, 4, 5].map((n) => again(doc, 'Search is quick enough.', say(`Search takes ${n} seconds.`))))
    expect(made.map((m) => m.id)).toEqual([id, id, id])
    expect(made.filter((m) => m.rewritten)).toHaveLength(1)
    expect(await historyOf(id)).toHaveLength(1)
  })
})

describe('at the same moment', () => {
  test('two people and four presses each: one suggestion, everybody gets it, no error', async () => {
    const doc = await newDoc('Search is fast enough.')
    const id = await finding(doc, 'fast enough', say('done within 2 seconds'))
    const all = await Promise.all(Array.from({ length: 8 }, (_, i) => take(i % 2 ? P.ana : P.editor, doc, id)))
    expect(new Set(all.map(([item]) => item!.suggestionId)).size).toBe(1)
    expect(all.map(([item]) => item!.state)).toEqual(Array(8).fill('waits'))
    expect(await rowsOf(doc)).toHaveLength(1)
  })

  test('with “accept”: it is in the text once and settled once, whoever was first; ten times', async () => {
    for (let round = 0; round < 10; round++) {
      w.clock.now += 61_000
      const doc = await newDoc('Search is fast enough.')
      const id = await finding(doc, 'fast enough', say('done within 2 seconds'))
      const all = await Promise.all([P.editor, P.editor2, P.owner, P.editor].map((who) => take(who, doc, id, { accept: true })))
      expect(all.map(([item]) => [item!.state, item!.reason])).toEqual(Array(4).fill(['accepted', null]))
      expect([(await rowsOf(doc)).length, (await historyOf(id)).length, await markdownOf(doc)]).toEqual([1, 1, '# Design\n\nSearch is done within 2 seconds.\n'])
    }
  })

  test('one accepts while the other rejects or takes it back: one of them wins, and finding, suggestion and text agree', async () => {
    for (let round = 0; round < 6; round++) {
      w.clock.now += 61_000
      const doc = await newDoc('Search is fast enough.')
      const id = await finding(doc, 'fast enough', say('done within 2 seconds'))
      const [taken] = await take(P.ana, doc, id)
      const statuses = await Promise.all([decide(P.editor, taken!.suggestionId, 'accept'), round % 2 ? decide(P.editor2, taken!.suggestionId, 'reject') : decide(P.ana, taken!.suggestionId, 'withdraw')])
      expect(statuses.toSorted()).toEqual([200, 409])
      const accepted = statuses[0] === 200
      const [row] = await rowsOf(doc)
      expect([row!.status === 'accepted', (await threadOf(P.ana, id)).status === 'resolved', (await markdownOf(doc)).includes('2 seconds')]).toEqual([accepted, accepted, accepted])
    }
  })
})

describe('finding and suggestion in step', () => {
  test('50 random actions of three people on six findings: after each one the text, the suggestion and the finding agree', async () => {
    let seed = 4
    const random = (below: number) => ((seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648), Math.floor((seed / 2_147_483_648) * below))
    const doc = await newDoc(Array.from({ length: 6 }, (_, i) => lineOf(i)).join('\n\n'))
    const ids: string[] = []
    for (let i = 0; i < 6; i++) ids.push(await finding(doc, lineOf(i), say(`Line ${i} takes 2 seconds.`)))
    const people = [P.editor, P.editor2, P.ana]
    const done = new Map<string, number>()
    let outOfStep = 0
    for (let step = 0; step < 50; step++) {
      w.clock.now += 61_000
      const at = random(6)
      const who = people[random(3)]!
      const rows = (await rowsOf(doc)).filter((r) => r.thread === ids[at])
      const last = rows.at(-1)
      const actions: Record<string, () => Promise<unknown>> = {
        take: () => take(who, doc, ids[at]!),
        takeAndAccept: () => take(who, doc, ids[at]!, { accept: true }),
        accept: async () => last && decide(who, last.id, 'accept'),
        reject: async () => last && decide(who, last.id, 'reject'),
        takeBack: async () => last && takeBack(who, doc, [last.id]),
        resolve: () => w.call(who, 'POST', `${threadPath(ids[at]!)}/resolve`),
        reopen: () => w.call(who, 'POST', `${threadPath(ids[at]!)}/reopen`),
        edit: () => edit(doc, (md) => md.replace('# Design\n\n', `# Design\n\nStep ${step}.\n\n`)),
      }
      const name = Object.keys(actions)[random(8)]!
      await actions[name]!()
      done.set(name, (done.get(name) ?? 0) + 1)
      const text = await markdownOf(doc)
      const now = await rowsOf(doc)
      const list = await threads(P.viewer, doc)
      for (const [i, id] of ids.entries()) {
        const thread = list.find((t) => t.id === id)!
        const mine = now.filter((r) => r.thread === id)
        const accepted = mine.filter((r) => r.status === 'accepted')
        const waiting = mine.filter((r) => r.status === 'pending')
        const isIn = text.includes(`Line ${i} takes 2 seconds.`)
        const agrees =
          accepted.length <= 1 &&
          waiting.length <= 1 &&
          isIn === (accepted.length === 1) &&
          text.includes(lineOf(i)) === !isIn &&
          // what the finding says of its suggestion is so
          (thread.suggestion === null ? thread.status === 'resolved' || waiting.length === 0 : mine.some((r) => r.id === thread.suggestion!.id && r.status === thread.suggestion!.status)) &&
          (thread.status === 'open' ? thread.suggestion?.status !== 'accepted' : thread.suggestion?.status !== 'pending')
        if (!agrees) {
          outOfStep++
          console.log(`step ${step} ${name}: finding ${i} out of step`, thread.status, thread.suggestion, mine.map((r) => r.status), isIn)
        }
      }
    }
    console.log(`[RVW-4] 50 random actions: ${JSON.stringify(Object.fromEntries(done))}, out of step: ${outOfStep}`)
    expect(outOfStep).toBe(0)
    expect(done.size).toBe(8)
  })
})

describe('the other place of a contradiction', () => {
  const SHOP = `# Requirements: Refunds

## Requirement 1: Ask for a refund

### Acceptance Criteria

1. WHEN a shopper asks within 30 days THE SYSTEM SHALL refund the order
2. WHEN the parcel was opened THE SYSTEM SHALL refund half of the price
`
  const there = (documentId: string, offer = true): CommentPlaceInput => ({ type: 'document', documentId, quote: 'within 30 days', ...(offer ? { offer: say('within 60 days', 'Use 60 days there') } : {}) })
  const contradiction = (doc: Doc, other: Doc, offer = true) => finding(doc, '60 days', say('30 days', 'Use 30 days'), { kind: 'contradicts', other: there(other.id, offer), by: P.owner })

  test('is changed instead: the suggestion is in the other document, this one stays, the finding is settled, and it can be taken back', async () => {
    const shop = await newSpec({ requirements: SHOP })
    const doc = await newDoc('A shopper can ask for 60 days.')
    const id = await contradiction(doc, shop)
    const before = [await markdownOf(doc), await markdownOf(shop)]
    const [waiting] = await take(P.ana, doc, id, { side: 'there', accept: true })
    expect(waiting).toEqual({ threadId: id, state: 'waits', reason: 'may_not_accept', suggestionId: expect.any(String), documentId: shop.id })
    expect((await threadOf(P.viewer, id)).suggestion).toMatchObject({ id: waiting!.suggestionId, documentId: shop.id, side: 'there', status: 'pending' })
    // the same finding has one change that waits: the other side has to wait for a decision
    expect(await take(P.editor, doc, id)).toEqual([{ threadId: id, state: 'refused', reason: 'other_waits', suggestionId: waiting!.suggestionId, documentId: shop.id }])
    const [taken] = await take(P.editor, doc, id, { side: 'there', accept: true })
    expect(taken).toEqual({ threadId: id, state: 'accepted', reason: null, suggestionId: waiting!.suggestionId, documentId: shop.id })
    expect([await markdownOf(doc), await markdownOf(shop)]).toEqual([before[0]!, before[1]!.replace('within 30 days', 'within 60 days')])
    expect(await threadOf(P.viewer, id)).toMatchObject({ status: 'resolved', suggestion: { documentId: shop.id, status: 'accepted', side: 'there' } })
    // nobody has to be able to open the other document to read this one, so its words are not in the note
    expect(await historyOf(id)).toEqual([[nameOf(P.editor), 'Resolved: the suggestion that answers this comment was accepted (a change of the other document).']])
    // the same press again is the one that settled it; the change of this place was never taken
    expect(await take(P.editor, doc, id, { side: 'there', accept: true })).toEqual([taken!])
    expect(await take(P.editor, doc, id, { accept: true })).toEqual([{ threadId: id, state: 'refused', reason: 'settled', suggestionId: null, documentId: null }])
    // the comments of the other document have nothing of it, and its suggestion names no thread that cannot be opened there
    expect((await w.call(P.ana, 'GET', suggestionPath(waiting!.suggestionId!))).body).toMatchObject({ status: 'accepted', answersThreadId: null, sourceRef: { offer: 'there' } })
    expect(await threads(P.viewer, shop)).toEqual([])
    expect(await takeBack(P.editor, shop, [taken!.suggestionId])).toEqual(['gone'])
    expect(await takeBack(P.editor, doc, [taken!.suggestionId])).toEqual(['taken_back'])
    expect([await markdownOf(doc), await markdownOf(shop), (await threadOf(P.viewer, id)).status]).toEqual([...before, 'open'])
  })

  test('two places of one document contradict each other: either can be changed', async () => {
    for (const side of ['here', 'there'] as const) {
      const doc = await newDoc('A shopper can ask for 60 days.\n\nA refund is made within 30 days.')
      const id = await contradiction(doc, doc)
      expect(await take(P.editor, doc, id, { side, accept: true })).toMatchObject([{ state: 'accepted', documentId: doc.id }])
      expect(await markdownOf(doc)).toBe(side === 'here' ? '# Design\n\nA shopper can ask for 30 days.\n\nA refund is made within 30 days.\n' : '# Design\n\nA shopper can ask for 60 days.\n\nA refund is made within 60 days.\n')
      expect(await historyOf(id)).toEqual([[nameOf(P.editor), `Resolved: the suggestion that answers this comment was accepted (replace “${side === 'here' ? '60 days” with “30' : 'within 30 days” with “within 60'} days”).`]])
    }
  })

  test('without the right to suggest there, or to open it at all, the answer is the same and says nothing of it; nothing is written', async () => {
    const doc = await newDoc('A shopper can ask for 60 days.')
    for (const project of [readOnlyProject, closedProject]) {
      const shop = await newSpec({ requirements: SHOP }, project)
      const id = await contradiction(doc, shop)
      expect(await take(P.editor, doc, id, { side: 'there', accept: true })).toEqual([{ threadId: id, state: 'refused', reason: 'may_not_suggest', suggestionId: null, documentId: null }])
      expect(await rowsOf(shop)).toEqual([])
      // whoever may, does; the others see that something waits, and who made it, but not where
      const [mine] = await take(P.owner, doc, id, { side: 'there' })
      expect(mine).toMatchObject({ state: 'waits', documentId: shop.id })
      expect((await threadOf(P.owner, id)).suggestion).toMatchObject({ id: mine!.suggestionId, documentId: shop.id })
      const seen = (await threadOf(P.ben, id)).suggestion
      expect(seen).toEqual({ id: null, documentId: null, status: 'pending', side: 'there', authorUserId: P.owner.userId, authorName: nameOf(P.owner), canUndo: false })
      expect(await take(P.ben, doc, id)).toEqual([{ threadId: id, state: 'refused', reason: 'other_waits', suggestionId: null, documentId: null }])
      expect(await takeBack(P.ben, doc, [mine!.suggestionId])).toEqual(['gone'])
      // accepted there by the owner, the finding here is settled; who may not open it is not told more
      expect(await take(P.owner, doc, id, { side: 'there', accept: true })).toMatchObject([{ state: 'accepted' }])
      expect(await threadOf(P.ben, id)).toMatchObject({ status: 'resolved', suggestion: { id: null, documentId: null } })
      expect(await take(P.ben, doc, id, { side: 'there' })).toEqual([{ threadId: id, state: 'refused', reason: 'settled', suggestionId: null, documentId: null }])
      expect(await takeBack(P.ben, doc, [mine!.suggestionId])).toEqual(['gone'])
      expect(JSON.stringify(await threads(P.ben, doc))).not.toContain(shop.id)
      await w.t.admin`delete from spec_comment_threads where id = ${id}`
    }
  })

  test('no change is offered there; its words changed; the document is gone: refused, each with its reason', async () => {
    const [plain, changed, gone] = [await newSpec({ requirements: SHOP }), await newSpec({ requirements: SHOP }), await newSpec({ requirements: SHOP })]
    const docs = await Promise.all([1, 2, 3].map(() => newDoc('A shopper can ask for 60 days.')))
    const ids = [await contradiction(docs[0]!, plain, false), await contradiction(docs[1]!, changed), await contradiction(docs[2]!, gone)]
    await edit(changed, (md) => md.replace('within 30 days', 'within 45 days'))
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${gone.id}`
    const reasons = []
    for (const [i, doc] of docs.entries()) reasons.push(...(await take(P.editor, doc, ids[i]!, { side: 'there', accept: true })).map((r) => [r.state, r.reason]))
    expect(reasons).toEqual([['refused', 'no_offer'], ['refused', 'changed'], ['refused', 'may_not_suggest']])
    expect([await markdownOf(plain), await markdownOf(changed)]).toEqual([SHOP, SHOP.replace('30 days', '45 days')])
  })
})

describe('several at once', () => {
  test('five findings, one of them changed: the others go in as one step, and one step takes them back to the letter', async () => {
    const doc = await newDoc(Array.from({ length: 5 }, (_, i) => lineOf(i)).join('\n\n'))
    const ids: string[] = []
    for (let i = 0; i < 5; i++) ids.push(await finding(doc, lineOf(i), i === 1 ? { change: 'delete', text: '', label: 'Take it out' } : say(`Line ${i} takes 2 seconds.`)))
    await edit(doc, (md) => md.replace(lineOf(3), 'Line 3 is new.'))
    const before = await markdownOf(doc)
    const items = await take(P.editor, doc, ids, { accept: true })
    expect(items.map((i) => [i.threadId, i.state, i.reason])).toEqual(ids.map((id, i) => (i === 3 ? [id, 'refused', 'changed'] : [id, 'accepted', null])))
    expect(await markdownOf(doc)).toBe('# Design\n\nLine 0 takes 2 seconds.\n\nLine 2 takes 2 seconds.\n\nLine 3 is new.\n\nLine 4 takes 2 seconds.\n')
    expect((await threads(P.editor, doc, 'open')).map((t) => t.id)).toEqual([ids[3]!])
    expect(await takeBack(P.editor, doc, items.filter((i) => i.state === 'accepted').map((i) => i.suggestionId))).toEqual(Array(4).fill('taken_back'))
    expect(await markdownOf(doc)).toBe(before)
    expect(await threads(P.editor, doc, 'open')).toHaveLength(5)
  })

  test(`${OFFERS_AT_ONCE} at once, as many as one request may ask for, and back again; the same id twice is one`, async () => {
    const doc = await newDoc(Array.from({ length: OFFERS_AT_ONCE }, (_, i) => lineOf(i)).join('\n\n'))
    const ids: string[] = []
    for (let i = 0; i < OFFERS_AT_ONCE; i++) ids.push(await finding(doc, lineOf(i), say(`Line ${i} takes 2 seconds.`)))
    const before = await markdownOf(doc)
    const started = performance.now()
    const items = await take(P.editor, doc, [...ids.slice(0, -1), ids[0]!], { accept: true })
    const ms = Math.round(performance.now() - started)
    expect(items).toHaveLength(OFFERS_AT_ONCE - 1)
    expect(items.every((i) => i.state === 'accepted')).toBe(true)
    expect((await markdownOf(doc)).split('takes 2 seconds').length - 1).toBe(OFFERS_AT_ONCE - 1)
    const back = performance.now()
    expect(new Set(await takeBack(P.editor2, doc, items.map((i) => i.suggestionId)))).toEqual(new Set(['taken_back']))
    console.log(`[RVW-4] ${OFFERS_AT_ONCE - 1} offers taken in ${ms} ms, back in ${Math.round(performance.now() - back)} ms`)
    expect(await markdownOf(doc)).toBe(before)
  })

  test('two findings for the same words: each has its suggestion, and none is chosen for the person', async () => {
    const doc = await newDoc('Search is fast enough.')
    const one = await finding(doc, 'fast enough', say('done within 2 seconds'))
    const two = await finding(doc, 'fast enough', say('done within 5 seconds'), { kind: 'contradicts' })
    const items = await take(P.editor, doc, [one, two], { accept: true })
    expect(items.map((i) => [i.state, i.reason])).toEqual([['waits', 'not_accepted'], ['waits', 'not_accepted']])
    expect(await markdownOf(doc)).toContain('Search is fast enough.')
    // one press on one of them decides
    expect(await take(P.editor, doc, two, { accept: true })).toMatchObject([{ state: 'accepted', suggestionId: items[1]!.suggestionId }])
    expect(await markdownOf(doc)).toContain('Search is done within 5 seconds.')
    expect(await threadOf(P.editor, one)).toMatchObject({ status: 'open', suggestion: null })
    expect(await take(P.editor, doc, one, { accept: true })).toMatchObject([{ state: 'refused', reason: 'changed' }])
  })

  test('no room for one more suggestion: refused as full, and the finding is as before', async () => {
    const doc = await newDoc('Search is fast enough.')
    const id = await finding(doc, 'fast enough', say('done within 2 seconds'))
    await w.t.admin`
      insert into spec_suggestions (id, org_id, project_id, document_id, author_user_id, source, source_key, kind, status, anchor)
      select gen_random_uuid(), ${A}, ${projectId}, ${doc.id}, ${P.ben.userId}, 'person', 'person:x', 'insert', 'pending', '{}'::jsonb from generate_series(1, ${SUGGESTION_LIMITS.pendingPerDocument})`
    expect(await take(P.editor, doc, id)).toEqual([{ threadId: id, state: 'refused', reason: 'full', suggestionId: null, documentId: null }])
    expect(await threadOf(P.editor, id)).toMatchObject({ status: 'open', suggestion: null })
  })
})

describe('an approved document', () => {
  test('is not opened again by the press: the change waits and says why; accepted by a decision of its own, it cannot be taken back while the approval stands', async () => {
    const doc = await newDoc('Search is fast enough.')
    const id = await finding(doc, 'fast enough', say('done within 2 seconds'))
    await approve(doc)
    const before = await markdownOf(doc)
    // with the rule of the product, which opens an approved document for whoever decides on a suggestion there
    let opened = 0
    const forget = registerLockedDecisionCheck(async (tx) => {
      opened++
      await tx.named('test.open_again')`update spec_documents set lock = 'none' where org_id = ${tx.orgId} and id = ${doc.id}`
      return 'reopen_then_decide'
    })
    const [taken] = await take(P.owner, doc, id, { accept: true }).finally(forget)
    expect(taken).toMatchObject({ state: 'waits', reason: 'approved', documentId: doc.id })
    expect(opened).toBe(0)
    expect(await markdownOf(doc)).toBe(before)
    expect((await w.t.admin`select lock from spec_documents where id = ${doc.id}`) as unknown).toEqual([{ lock: 'approved' }])
    // without “accept” there is nothing to say
    expect(await take(P.owner, doc, id)).toMatchObject([{ state: 'waits', reason: null, suggestionId: taken!.suggestionId }])
    expect(await takeBack(P.owner, doc, [taken!.suggestionId])).toEqual(['taken_back'])
    await approve(doc, 'none')
    const [again] = await take(P.owner, doc, id, { accept: true })
    await approve(doc)
    expect(await takeBack(P.owner, doc, [again!.suggestionId])).toEqual(['approved'])
    expect(await markdownOf(doc)).toBe(before.replace('fast enough', 'done within 2 seconds'))
    await approve(doc, 'none')
    expect(await takeBack(P.owner, doc, [again!.suggestionId])).toEqual(['taken_back'])
  })
})

describe('who may, and what is asked wrong', () => {
  const nothingWritten = async (doc: Doc) => expect(await rowsOf(doc)).toEqual([])

  test('a Viewer 403, somebody outside the project and another organisation 404, nobody signed in 401: nothing is stored, and nothing says that it exists', async () => {
    const doc = await newDoc('Search is fast enough.')
    const id = await finding(doc, 'fast enough', say('done within 2 seconds'))
    const ask = { threadIds: [id], accept: true }
    const statuses = async (body: unknown, send: typeof takeRaw | typeof takeBackRaw) => {
      const all = [await send(P.viewer, doc, body), await send(P.stranger, doc, body), await send(P.outsider, doc, body), await send(null, doc, body)]
      expect(all.map((r) => r.text).join()).not.toContain('Search')
      return all.map((r) => [r.status, r.body.error.code])
    }
    const refusals = [[403, 'forbidden'], [404, 'not_found'], [404, 'not_found'], [401, 'unauthenticated']]
    expect(await statuses(ask, takeRaw)).toEqual(refusals)
    expect(await statuses({ suggestionIds: [Bun.randomUUIDv7()] }, takeBackRaw)).toEqual(refusals)
    // the outsider's answer for this document is the one for a document that never was
    const [real, unknown] = [await takeRaw(P.outsider, doc, ask), await takeRaw(P.outsider, { id: Bun.randomUUIDv7() }, ask)]
    const said = (r: typeof real) => ({ ...r.body.error, requestId: null })
    expect([real.status, said(real)]).toEqual([unknown.status, said(unknown)])
    await nothingWritten(doc)
    expect(await threadOf(P.viewer, id)).toMatchObject({ status: 'open', suggestion: null })
  })

  test('with a role on a part of the project: the changes of its documents as anybody else, and nothing in or of the rest', async () => {
    const actor = { userId: P.owner.userId, source: 'person' as const }
    const [inPart, outside] = await w.t.db.withOrg(
      A,
      async (tx) => {
        const parted = (await createProject(tx, sctx, actor, { name: 'In parts', key: 'PRT', description: 'RVW-4', visibility: 'private' })).id
        const feature = async (name: string, markdown: string): Promise<Doc> => ({ id: (await createProjectDoc(tx, sctx, actor, parted, { kind: 'feature', name, title: name, markdown })).id, specId: '', kind: 'feature' })
        return [{ project: parted, doc: await feature('orders', '# Orders\n\nAn order takes 60 days. A refund is fast enough.\n') }, await feature('margins', '# Margins\n\nThe margin is counted within 30 days.\n')] as const
      },
      { userId: P.owner.userId },
    )
    const { project, doc } = inPart
    const give = async (role: string) => expect((await w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/spec-projects/${project}/area-members/${P.stranger.userId}`, { role, documentIds: [doc.id] })).status).toBe(200)
    const before = [await markdownOf(doc), await markdownOf(outside)]
    const fast = await finding(doc, 'fast enough', say('done within 2 seconds'), { by: P.owner })
    const both = await finding(doc, '60 days', say('30 days', 'Use 30 days'), { kind: 'contradicts', by: P.owner, other: { type: 'document', documentId: outside.id, quote: 'within 30 days', offer: say('within 60 days', 'Use 60 days there') } })
    const hidden = await finding(outside, 'counted', say('worked out'), { by: P.owner })

    await give('viewer')
    expect((await takeRaw(P.stranger, doc, { threadIds: [fast], accept: true })).status).toBe(403)
    await give('commenter')
    const [mine] = await take(P.stranger, doc, fast, { accept: true })
    expect(mine).toMatchObject({ state: 'waits', reason: 'may_not_accept', documentId: doc.id })
    expect(await takeBack(P.stranger, doc, [mine!.suggestionId])).toEqual(['taken_back'])
    await give('editor')
    const [taken] = await take(P.stranger, doc, fast, { accept: true })
    expect(taken).toMatchObject({ state: 'accepted', reason: null })
    expect(await markdownOf(doc)).toBe(before[0]!.replace('fast enough', 'done within 2 seconds'))
    expect(await takeBack(P.stranger, doc, [taken!.suggestionId])).toEqual(['taken_back'])
    expect(await markdownOf(doc)).toBe(before[0]!)

    // the other place of the contradiction is outside: neither its words nor its name, and no change of it
    const listed = await w.call(P.stranger, 'GET', `${threadsPath(doc)}?status=all`)
    expect([listed.status, /margin|within 30 days|within 60 days/i.test(listed.text), listed.text.includes(outside.id)]).toEqual([200, false, false])
    expect(await take(P.stranger, doc, both, { side: 'there', accept: true })).toEqual([{ threadId: both, state: 'refused', reason: 'may_not_suggest', suggestionId: null, documentId: null }])
    const [there] = await take(P.owner, doc, both, { side: 'there' })
    expect(there).toMatchObject({ state: 'waits', documentId: outside.id })
    expect(await take(P.stranger, doc, both)).toEqual([{ threadId: both, state: 'refused', reason: 'other_waits', suggestionId: null, documentId: null }])
    expect(await takeBack(P.stranger, doc, [there!.suggestionId])).toEqual(['gone'])
    // that a change waits elsewhere is known, not which one, where, or whose; so is that it settled the finding
    const elsewhere = { id: null, documentId: null, side: 'there', authorUserId: null, authorName: null, canUndo: false } as const
    expect((await threadOf(P.stranger, both)).suggestion).toEqual({ ...elsewhere, status: 'pending' })
    expect((await threadOf(P.owner, both)).suggestion).toMatchObject({ id: there!.suggestionId, documentId: outside.id, authorUserId: P.owner.userId })
    expect(await decide(P.owner, there!.suggestionId, 'accept')).toBe(200)
    expect(await threadOf(P.stranger, both)).toMatchObject({ status: 'resolved', suggestion: { ...elsewhere, status: 'accepted' } })
    expect(await take(P.stranger, doc, both, { side: 'there' })).toEqual([{ threadId: both, state: 'refused', reason: 'settled', suggestionId: null, documentId: null }])
    expect(await takeBack(P.owner, doc, [there!.suggestionId])).toEqual(['taken_back'])

    // a finding of the rest, asked from their document and from its own
    expect(await take(P.stranger, doc, hidden, { accept: true })).toEqual([{ threadId: hidden, state: 'refused', reason: 'gone', suggestionId: null, documentId: null }])
    expect([(await takeRaw(P.stranger, outside, { threadIds: [hidden] })).status, (await takeBackRaw(P.stranger, outside, { suggestionIds: [there!.suggestionId] })).status]).toEqual([404, 404])
    expect([await markdownOf(outside), (await rowsOf(outside)).length]).toEqual([before[1]!, 1])
  })

  test('ids of another organisation, of another document and of nothing, asked from one’s own document: each is not there', async () => {
    const [doc, other] = [await newDoc('Search is fast enough.'), await newDoc('Pay is fast enough.')]
    const [mine, theirs] = [await finding(doc, 'fast enough', say('done within 2 seconds')), await finding(other, 'fast enough', say('done within 2 seconds'))]
    const [foreignDoc] = (await w.t.admin`select id from spec_documents where org_id = ${B} limit 1`) as Array<{ id: string }>
    if (foreignDoc) {
      // Gus takes the finding of organisation A through a document of his own
      const res = await takeRaw(P.outsider, foreignDoc, { threadIds: [mine] }, B)
      expect([res.status, res.body.items]).toEqual([200, [{ threadId: mine, state: 'refused', reason: 'gone', suggestionId: null, documentId: null }]])
    }
    const nothing = Bun.randomUUIDv7()
    expect((await take(P.editor, doc, [theirs, nothing])).map((i) => i.reason)).toEqual(['gone', 'gone'])
    await nothingWritten(doc)
    await nothingWritten(other)
  })

  test('a comment without a change, one that is resolved, and one on a deleted document', async () => {
    const doc = await newDoc('Search is fast enough. Pay is fast enough.')
    const plain = await finding(doc, 'Pay is fast enough.', null)
    const id = await finding(doc, 'Search is fast enough.', say('Search takes 2 seconds.'), { kind: 'twice' })
    expect((await w.call(P.editor, 'POST', `${threadPath(id)}/resolve`)).status).toBe(200)
    expect((await take(P.editor, doc, [plain, id], { accept: true })).map((i) => [i.state, i.reason])).toEqual([['refused', 'no_offer'], ['refused', 'settled']])
    await nothingWritten(doc)
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${doc.id}`
    expect((await takeRaw(P.editor, doc, { threadIds: [plain] })).status).toBe(404)
  })

  test('empty, wrong and too large input: 400 or 413 with what is wrong, and nothing is stored', async () => {
    const doc = await newDoc('Search is fast enough.')
    const id = await finding(doc, 'fast enough', say('done within 2 seconds'))
    const wrong: unknown[] = [undefined, {}, { threadIds: [] }, { threadIds: 'x' }, { threadIds: ['x'] }, { threadIds: [id], side: 'both' }, { threadIds: [id], accept: 'yes' }, { threadIds: [id], text: 'mine' }, { threadIds: [id], texts: [] }, { threadIds: [id], waiting: [] }, { threadIds: [id], waiting: ['x'] }, { threadIds: [id], texts: ["x".repeat(4001)] }, { threadIds: Array.from({ length: OFFERS_AT_ONCE + 1 }, () => Bun.randomUUIDv7()) }]
    for (const body of wrong) {
      const res = await takeRaw(P.editor, doc, body)
      expect([body, res.status, res.body.error.code]).toEqual([body, 400, 'validation_failed'])
      expect(res.body.error.details[0].message.length).toBeGreaterThan(3)
    }
    for (const body of [{}, { suggestionIds: [] }, { suggestionIds: ['x'] }, { suggestionIds: Array.from({ length: OFFERS_AT_ONCE + 1 }, () => Bun.randomUUIDv7()) }]) expect((await takeBackRaw(P.editor, doc, body)).status).toBe(400)
    expect((await takeRaw(P.editor, doc, { threadIds: [id], side: 'x'.repeat(3_000_000) })).status).toBe(413)
    await nothingWritten(doc)
  })

  test('the switches: what an agent may write is off, and a person still takes what it offered; answers to comments are off, and nothing is written', async () => {
    const doc = await newDoc('Search is fast enough.')
    const id = await finding(doc, 'fast enough', say('done within 2 seconds'))
    const flag = async (name: 'specs.agent_drafting' | 'specs.suggestion_answers', on: boolean) => {
      await changeFlag(w.t.db, name, (before) => ({ ...(before ?? {}), enabled: true, percent: 100, denyOrgs: on ? [] : [A] }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `RVW-4 test: ${name} ${on ? 'on' : 'off'}` })
      await w.deps.flags.refresh()
    }
    await flag('specs.suggestion_answers', false)
    try {
      const res = await takeRaw(P.editor, doc, { threadIds: [id], accept: true })
      expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
      await nothingWritten(doc)
    } finally {
      await flag('specs.suggestion_answers', true)
    }
    await flag('specs.agent_drafting', false)
    try {
      expect(await take(P.editor, doc, id, { accept: true })).toMatchObject([{ state: 'accepted' }])
    } finally {
      await flag('specs.agent_drafting', true)
    }
  })
})

describe('what contradicts a file of the project', () => {
  const SHOP = `# Requirements

## Requirement 1: Refunds

### Acceptance Criteria

1. WHEN a shopper asks within 30 days THE SYSTEM SHALL refund the order
2. WHEN the parcel was opened THE SYSTEM SHALL refund half of the price
`
  const SAID = 'We give everybody 60 days from now on.'
  let meetings = 0
  const meeting = () => addKnowledgeFile(w.t.admin, { orgId: A, projectId, name: `Meeting ${++meetings}.vtt`, createdBy: P.owner.userId, chunks: [{ path: ['0:42 Olivia'], text: `${SAID} The rest stays.` }] })
  const against = (doc: Doc, fileId: string, exact = 'within 30 days', offer: CommentOffer | null = say('within 60 days', 'Take what was decided')) =>
    finding(doc, exact, offer, { kind: 'contradicts', other: { type: 'file', fileId, quote: SAID }, by: P.owner })
  const sourcesOf = async (doc: Doc) => {
    const res = await w.call(P.owner, 'GET', `/api/v1/orgs/${A}/documents/${doc.id}/sources`)
    expect(res.status).toBe(200)
    return RequirementSourceList.parse(res.body).items
  }
  /** Where each source stands, whether it counts already, and its words. */
  const named = async (doc: Doc) =>
    (await w.t.admin`select anchor, anchor_text as text, activated_at is not null as active, quote from requirement_sources where document_id = ${doc.id} and removed_at is null order by id`.then((rows) => (rows as Array<{ anchor: string; text: string; active: boolean; quote: string }>).map((r) => [r.anchor, r.text, r.active, r.quote])))

  test('and is changed to what the file says keeps those words as its source: with the suggestion it waits, accepted it counts, taken back it is gone', async () => {
    const doc = await newSpec({ requirements: SHOP })
    const file = await meeting()
    const id = await against(doc, file)
    const [waiting] = await take(P.ana, doc, id)
    expect(waiting).toMatchObject({ state: 'waits' })
    const now = 'WHEN a shopper asks within 60 days THE SYSTEM SHALL refund the order'
    expect(await named(doc)).toEqual([['1.1', now, false, SAID]])
    // the same press again names it once
    await take(P.editor, doc, id)
    expect(await take(P.editor, doc, id, { accept: true })).toMatchObject([{ state: 'accepted', suggestionId: waiting!.suggestionId }])
    expect(await named(doc)).toEqual([['1.1', now, true, SAID]])
    const [source] = await sourcesOf(doc)
    expect(source).toMatchObject({ kind: 'knowledge', fileId: file, name: `Meeting ${meetings}.vtt` })
    // the text of before does not rest on it
    expect(await takeBack(P.editor, doc, [waiting!.suggestionId])).toEqual(['taken_back'])
    expect(await markdownOf(doc)).toBe(SHOP)
    expect(await named(doc)).toEqual([])
    expect(await sourcesOf(doc)).toEqual([])
    expect((await threadOf(P.viewer, id)).status).toBe('open')
    // and the finding stands on all of its words again, and offers its change as before
    const { anchor } = await threadOf(P.viewer, id)
    expect(await readLiveDocument(A, doc.id, ({ doc: live, adapter, kind }) => { const at = adapter.resolveAnchor(live, kind, anchor as never)!; return adapter.read(live, kind).textBetween(at.from, at.to) })).toBe('within 30 days')
    expect(await take(P.editor, doc, id, { accept: true })).toMatchObject([{ state: 'accepted' }])
    expect(await named(doc)).toEqual([['1.1', now, true, SAID]])
  })

  test('taken back, an older source of the same place that had given way to it counts again; one of another place stays as it is', async () => {
    const doc = await newSpec({ requirements: SHOP })
    const file = await meeting()
    const add = async (anchor: string) => {
      const res = await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/documents/${doc.id}/sources`, { anchor, target: { kind: 'knowledge', fileId: file, quote: 'The rest stays.' } })
      expect([res.status, res.body?.error ?? null]).toEqual([201, null])
      return res.body.id as string
    }
    const [older, other] = [await add('1.1'), await add('1.2')]
    // the file says something else since at the place of the older one, and that is what the meeting's decision names
    await w.t.admin`insert into requirement_source_files (source_id, org_id, project_id, file_id, state, was, now_file_id, now_version, now_heading_path, now_passage, now_quote, now_key, changed_at)
      values (${older}, ${A}, ${projectId}, ${file}, 'changed', 'The rest stays.', ${file}, 1, '{}', ${SAID}, ${SAID}, ${'0'.repeat(64)}, now())`
    const id = await against(doc, file)
    const [taken] = await take(P.editor, doc, id, { accept: true })
    const counting = async () => (await sourcesOf(doc)).map((s) => [s.anchor, s.quote, s.anchorGone]).sort()
    expect(await counting()).toEqual([['1.1', SAID, false], ['1.2', 'The rest stays.', false]])
    expect(await takeBack(P.editor, doc, [taken!.suggestionId])).toEqual(['taken_back'])
    expect((await sourcesOf(doc)).map((s) => [s.anchor, s.id, s.anchorGone]).sort()).toEqual([['1.1', older, false], ['1.2', other, false]])
  })

  test('... and its file is looked at again: what it says since was not held against a source that did not count', async () => {
    const doc = await newSpec({ requirements: SHOP })
    const file = await meeting()
    const res = await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/documents/${doc.id}/sources`, { anchor: '1.1', target: { kind: 'knowledge', fileId: file, quote: 'The rest stays.' } })
    expect(res.status).toBe(201)
    await w.t.admin`insert into requirement_source_files (source_id, org_id, project_id, file_id, state, was, now_file_id, now_version, now_heading_path, now_passage, now_quote, now_key, changed_at)
      values (${res.body.id}, ${A}, ${projectId}, ${file}, 'changed', 'The rest stays.', ${file}, 1, '{}', ${SAID}, ${SAID}, ${'0'.repeat(64)}, now())`
    const [taken] = await take(P.editor, doc, await against(doc, file), { accept: true })
    const due = async () => ((await w.t.admin`select sources_due_at is not null as due from knowledge_files where id = ${file}`) as Array<{ due: boolean }>)[0]!.due
    // the job has followed the file meanwhile
    await w.t.admin`update knowledge_files set sources_due_at = null where id = ${file}`
    expect(await takeBack(P.editor, doc, [taken!.suggestionId])).toEqual(['taken_back'])
    expect((await sourcesOf(doc)).map((s) => s.id)).toEqual([res.body.id])
    expect(await due()).toBe(true)
  })

  test('rejected, nothing rests on it; the change that is taken again names it again', async () => {
    const doc = await newSpec({ requirements: SHOP })
    const id = await against(doc, await meeting())
    const [first] = await take(P.editor, doc, id)
    expect(await decide(P.editor2, first!.suggestionId, 'reject')).toBe(200)
    expect(await named(doc)).toEqual([])
    await take(P.editor, doc, id, { accept: true })
    expect((await named(doc)).map(([anchor, , active]) => [anchor, active])).toEqual([['1.1', true]])
  })

  test('the place is what the words stand in: a criterion of two with one number, a rule by its id, the section of a design; a rule without an id has none', async () => {
    const twice = await newSpec({ requirements: SHOP.replace('2. WHEN the parcel', '1.1 WHEN the parcel') })
    await take(P.editor, twice, await against(twice, await meeting(), 'half of the price', say('the whole price')), { accept: true })
    expect((await named(twice)).map(([, text]) => text)).toEqual(['WHEN the parcel was opened THE SYSTEM SHALL refund the whole price'])

    const design = await newDoc('## Refunds\n\nA shopper can ask for 30 days.\n\n## Cards\n\nRefunds go to the card.')
    await take(P.editor, design, await against(design, await meeting(), '30 days', say('60 days')), { accept: true })
    expect(await named(design)).toEqual([['#refunds', 'Refunds', true, SAID]])

    const feature = async (rules: string): Promise<Doc> =>
      w.t.db.withOrg(A, async (tx) => ({ id: (await createProjectDoc(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, { kind: 'feature', name: `refunds-${++specs}`, title: 'Refunds', markdown: `# Refunds\n\nWhat a shopper gets back.\n\n## Behaviour and rules\n\n${rules}\n` })).id, specId: '', kind: 'feature' as const }), { userId: P.owner.userId })
    const withId = await feature('- REQ-REF-001: A shopper has 30 days to ask for a refund.\n- REQ-REF-002: A refund goes to the card.')
    await take(P.editor, withId, await against(withId, await meeting(), '30 days', say('60 days')), { accept: true })
    expect(await named(withId)).toEqual([['REQ-REF-001', 'A shopper has 60 days to ask for a refund.', true, SAID]])
    const without = await feature('- A shopper has 30 days to ask for a refund.\n- A refund goes to the card.')
    expect(await take(P.editor, without, await against(without, await meeting(), '30 days', say('60 days')), { accept: true })).toMatchObject([{ state: 'accepted' }])
    expect(await named(without)).toEqual([])
    expect(await markdownOf(without)).toContain('A shopper has 60 days')
  })

  test('whoever may not open the file, a file that is gone or says it no more, and the switch for sources: the change goes in without a source', async () => {
    const off = async (denyOrgs: string[]) => {
      await changeFlag(w.t.db, 'specs.requirement_sources', (before) => ({ ...(before ?? {}), enabled: true, percent: 100, denyOrgs }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'QAL-2 test' })
      await w.deps.flags.refresh()
    }
    const cases: Record<string, { before: (file: string) => Promise<unknown>; after?: () => Promise<unknown> }> = {
      'only Ben opens it': { before: (fileId) => readByOnly(w.t.admin, { orgId: A, projectId, fileId, people: [P.ben.userId] }) },
      'it is gone': { before: (file) => w.t.admin`update knowledge_files set status = 'deleted' where id = ${file}` },
      'it says something else now': { before: (file) => w.t.admin`update knowledge_chunks set text = 'We keep the 30 days.' where file_id = ${file}` },
      'no sources in this organisation': { before: () => off([A]), after: () => off([]) },
    }
    for (const [why, { before, after }] of Object.entries(cases)) {
      const doc = await newSpec({ requirements: SHOP })
      const file = await meeting()
      const id = await against(doc, file)
      await before(file)
      try {
        const [taken] = await take(P.editor, doc, id, { accept: true })
        expect([why, taken!.state]).toEqual([why, 'accepted'])
      } finally {
        await after?.()
      }
      expect([why, await named(doc)]).toEqual([why, []])
      expect(await markdownOf(doc)).toContain('within 60 days')
    }
  })

  test('another kind of finding that names a file, and one that contradicts a document, name no source', async () => {
    const doc = await newSpec({ requirements: SHOP })
    const twice = await finding(doc, 'half of the price', say('50 % of the price'), { kind: 'twice', other: { type: 'file', fileId: await meeting(), quote: SAID }, by: P.owner })
    const page = await newDoc('A shopper can ask for 60 days.')
    const document = await finding(doc, 'within 30 days', say('within 60 days'), { kind: 'contradicts', other: { type: 'document', documentId: page.id, quote: '60 days' }, by: P.owner })
    expect((await take(P.editor, doc, [twice, document], { accept: true })).map((i) => i.state)).toEqual(['accepted', 'accepted'])
    expect(await named(doc)).toEqual([])
  })
})

describe('changes to come at once', () => {
  test('is a choice of each person: off at first, kept, and read with who they are', async () => {
    const me = async (who: Person) => (await w.call(who, 'GET', '/api/v1/me')).body.user.acceptsAtOnce
    expect([await me(P.editor), await me(P.ana)]).toEqual([false, false])
    const on = await w.call(P.editor, 'PATCH', '/api/v1/me', { acceptsAtOnce: true })
    expect([on.status, on.body.acceptsAtOnce]).toEqual([200, true])
    expect([await me(P.editor), await me(P.ana)]).toEqual([true, false])
    expect((await w.call(P.editor, 'PATCH', '/api/v1/me', { acceptsAtOnce: 'yes' })).status).toBe(400)
    expect((await w.call(P.editor, 'PATCH', '/api/v1/me', { acceptsAtOnce: false })).status).toBe(200)
    expect(await me(P.editor)).toBe(false)
  })
})
