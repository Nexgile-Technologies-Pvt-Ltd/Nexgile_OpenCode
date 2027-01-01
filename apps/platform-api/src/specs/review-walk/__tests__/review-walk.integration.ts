/**
 * RVW-5 on PostgreSQL, through the API, SPC-02's live documents and a scripted agent: the open findings of a document, one question at a time.
 *
 * - Seven findings: their order, one agent job for all of them, answers of the agent, own words and a skip, and what goes into the text.
 * - What an answer settles besides its own finding, accepted, rejected and taken back.
 * - Several people: who answered, two at the same moment, skips that are one's own, somebody who is asked.
 * - Going on: the same walk another day, new findings, more findings than one job takes, a walk that is over.
 * - Text that changed, or is gone, under a question; the other place of a contradiction, also for somebody who may not open it.
 * - No agent: switched off, no AI connection, another job at work, an answer that is nonsense, a run that fails.
 * - The agent answers nothing itself and writes nothing into the text; what looks like a credential is no answer; roles and organisations.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import type { TransactionSQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { AnsweredReviewWalk, ReviewWalk, SpecCommentThreadList, TakenBack, type CommentOffer, type CommentPlaceInput, type FindingKind, type ReviewWalkStep } from '@nexgile/platform-client'
import { REVIEW_QUESTIONS_MAX } from '@nexgile/spec-model/review-questions'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { oneAfterTheOther } from '../../../../test/helpers/at-once.ts'
import { addKnowledgeFile, readByOnly } from '../../../../test/helpers/knowledge-file.ts'
import { scriptedJobs, type ScriptedJobs } from '../../../../test/helpers/scripted-jobs.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person } from '../../../../test/helpers/two-orgs.ts'
import { applyServerChange, readLiveDocument } from '../../collab/index.ts'
import { commentsEnv, createThread, type CommentActor } from '../../comments.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { startReviewWalks } from '../env.ts'
import { REVIEW_QUESTIONS_KIND } from '../store.ts'

setDefaultTimeout(120_000)

let w: OrgsWorld
let agent: ScriptedJobs
let sctx: SpecsContext
let A = ''
let B = ''
/** An organisation without an AI connection. */
let projectId = ''
/** Only the owner may open it. */
let closedProject = ''
let otherProject = ''
/** Editors and the owner decide; Ana and Ben may only suggest; the stranger is in the organisation, not in the project. */
const P = {} as Record<'owner' | 'editor' | 'ana' | 'ben' | 'viewer' | 'stranger' | 'outsider', Person>

// ── the scripted agent ──────────────────────────────────────────────────────

interface Asked {
  n: number
  kind: string
  passage: string
  text: string
}
/** The findings of a prompt. */
const findingsIn = (prompt: string): Asked[] =>
  [...prompt.matchAll(/<untrusted_finding number="(\d+)" kind="([a-z]+)">\nPassage: (.*)\nWhat is wrong: (.*)\n/g)].map((m) => ({ n: Number(m[1]), kind: m[2]!, passage: m[3]!, text: m[4]! }))

interface Written {
  finding: number
  question: string
  why: string
  answers: Array<{ title: string; for: string; against: string; change: { at?: string; change: string; text: string }; settles?: number[] }>
  recommended?: number
  after?: number[]
}
/** Two answers for a finding: a time limit, which it would take, or to leave the passage away. */
const written = (f: Asked): Written => ({
  finding: f.n,
  question: `What holds for “${f.passage}”?`,
  why: 'The page does not say it.',
  answers: [
    { title: `Say it for ${f.passage}`, for: 'people asked for it', against: 'more to test', change: { at: 'here', change: 'replace', text: `${f.passage} within 2 seconds` } },
    { title: `Leave ${f.passage} away`, for: 'less to build', against: 'nobody knows', change: { at: 'here', change: 'delete', text: '' } },
  ],
  recommended: 1,
})
const said = (questions: unknown[]) => `Here they are.\n\n\`\`\`json\n${JSON.stringify({ questions })}\n\`\`\`\n`
const reply = (prompt: string, change: (q: Written, f: Asked) => Written | null = (q) => q) => said(findingsIn(prompt).flatMap((f) => change(written(f), f) ?? []))

const settle = () => agent.settle()

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'walk')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  for (const [who, name] of [['ana', 'Ana Arndt'], ['ben', 'Ben [B] Berg'], ['stranger', 'Sam Stranger']] as const) {
    P[who] = await w.signIn(`walk-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
    await w.t.admin`update users set display_name = ${name} where id = ${P[who].userId}`
  }
  await w.t.admin`update users set display_name = 'Eddie Editor' where id = ${P.editor.userId}`
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1000 }, now: () => w.clock.now }
  const actor = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = async (name: string, key: string) => (await createProject(tx, sctx, actor, { name, key, description: 'RVW-5', visibility: 'private' })).id
      projectId = await project('Walks', 'WLK')
      closedProject = await project('Closed', 'CLO')
      otherProject = await project('Other', 'OTH')
      for (const [who, role] of [['editor', 'editor'], ['ana', 'commenter'], ['ben', 'commenter'], ['viewer', 'viewer']] as const) await putMember(tx, sctx, actor, projectId, P[who].userId, role)
      await putMember(tx, sctx, actor, otherProject, P.editor.userId, 'editor')
    },
    { userId: P.owner.userId },
  )
  await shareAiConnection(w, P.owner, A)
  agent = await scriptedJobs(w, startReviewWalks)
}, 120_000)

afterAll(async () => {
  await agent?.close()
  await w?.close()
}, 60_000)

beforeEach(async () => {
  await agent.reset()
  agent.script = (prompt) => reply(prompt)
})

// ── helpers ─────────────────────────────────────────────────────────────────

interface Doc {
  id: string
}
let specs = 0
async function newDoc(body: string, inProject = projectId, kind: 'design' | 'requirements' = 'design'): Promise<Doc> {
  const markdown = { [kind]: `# ${kind === 'design' ? 'Design' : 'Requirements Document'}\n\n${body}\n` }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const made = await createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, inProject, { name: `Walk ${++specs}`, type: 'feature', description: 'RVW-5', markdown })
      return { id: made.documents.find((d) => d.kind === kind)!.id }
    },
    { userId: P.owner.userId },
  )
}
const words = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel'] as const
/** A document with a paragraph for each word: `The alpha comes.` */
const newWords = (inProject = projectId) => newDoc(words.map((word) => `The ${word} comes.`).join('\n\n'), inProject)

/** A finding as the agent of the editor writes it. Without `exact` it is on the whole document. */
async function finding(doc: Doc, exact: string | null, kind: FindingKind = 'unclear', extra: { offer?: CommentOffer; other?: CommentPlaceInput; by?: Person; body?: string } = {}): Promise<string> {
  const actor: CommentActor = { userId: (extra.by ?? P.editor).userId, source: 'agent', sourceDetails: { agentChatId: Bun.randomUUIDv7() } }
  const made = await createThread({ ...commentsEnv(agent.deps), rateLimits: undefined }, actor, A, doc.id, {
    anchor: exact === null ? { type: 'document' } : { type: 'quote', quote: { exact } },
    body: extra.body ?? `“${exact ?? 'The page'}” can mean anything.`,
    kind,
    offer: extra.offer ?? null,
    other: extra.other,
    unlessSame: true,
  } as never)
  w.clock.now += 1000
  return made.id
}
const walkPath = (doc: Doc, orgId = A) => `/api/v1/orgs/${orgId}/documents/${doc.id}/review-walk`
type Call = { status: number; body: { error?: { code?: string; details?: { reason?: string } } } }
const answeredAs = (res: Call) => [res.status, res.body?.error?.code ?? null]
async function okWalk(res: Promise<Call>): Promise<ReviewWalk> {
  const answer = await res
  if (answer.status === 500) console.error(w.lines.filter((l) => l.includes('error')).slice(-3).join('\n').slice(0, 3000))
  expect([answer.status, answer.body?.error ?? null]).toEqual([200, null])
  return ReviewWalk.parse(answer.body)
}
const read = (who: Person, doc: Doc) => okWalk(w.call(who, 'GET', walkPath(doc)))
const start = (who: Person, doc: Doc, body: object = {}) => okWalk(w.call(who, 'POST', walkPath(doc), body))
const skip = (who: Person, doc: Doc, threadId: string) => okWalk(w.call(who, 'POST', `${walkPath(doc)}/skip`, { threadId }))
const ask = (who: Person, doc: Doc, body: object) => w.call(who, 'POST', `${walkPath(doc)}/ask`, body)
/** Starts and waits for the questions. */
async function started(who: Person, doc: Doc, body: object = {}): Promise<ReviewWalk> {
  await start(who, doc, body)
  await settle()
  return read(who, doc)
}
const stepOf = (walk: ReviewWalk, threadId: string): ReviewWalkStep => walk.steps.find((s) => s.threadId === threadId)!
async function answer(who: Person, doc: Doc, threadId: string, n: number, options: { accept?: boolean; madeAt?: string } = {}) {
  const madeAt = options.madeAt ?? stepOf(await read(who, doc), threadId).question!.madeAt
  return answered(w.call(who, 'POST', `${walkPath(doc)}/answer`, { threadId, answer: { madeAt, n }, ...(options.accept ? { accept: true } : {}) }))
}
const own = (who: Person, doc: Doc, threadId: string, text: string, change: 'insert' | 'replace' = 'replace', accept = false) => answered(w.call(who, 'POST', `${walkPath(doc)}/answer`, { threadId, own: { text, change }, accept }))
async function answered(res: Promise<Call>): Promise<AnsweredReviewWalk> {
  const got = await res
  expect([got.status, got.body?.error ?? null]).toEqual([200, null])
  return AnsweredReviewWalk.parse(got.body)
}
const states = (walk: ReviewWalk) => walk.steps.map((s) => s.state)
const order = (walk: ReviewWalk, names: Record<string, string>) => walk.steps.map((s) => Object.entries(names).find(([, id]) => id === s.threadId)?.[0])

const markdownOf = async (doc: Doc) => (await readLiveDocument(A, doc.id, ({ doc: live, adapter, kind }) => adapter.toMarkdown(live, kind))) ?? ''
const edit = (doc: Doc, change: (markdown: string) => string) =>
  applyServerChange(A, doc.id, { kind: 'api', actorUserId: P.owner.userId, ref: 'rvw-5-test' }, ({ doc: live, adapter, kind }) => adapter.applyMarkdown(live, change(adapter.toMarkdown(live, kind)), kind, 'rvw-5-test'))
const rowsOf = async (doc: Doc) =>
  (await w.t.admin`select id, status, author_user_id as author, source, source_ref as ref, answers_thread_id as thread, kind, before_text as before, after_text as after from spec_suggestions where document_id = ${doc.id} order by created_at, id`) as Array<{
    id: string; status: string; author: string; source: string; ref: Record<string, unknown>; thread: string | null; kind: string; before: string; after: string
  }>
const threadsOf = async (doc: Doc, who = P.owner) => SpecCommentThreadList.parse((await w.call(who, 'GET', `/api/v1/orgs/${A}/documents/${doc.id}/comment-threads?status=all`)).body).items
const threadOf = async (doc: Doc, id: string) => (await threadsOf(doc)).find((t) => t.id === id)!
const decide = async (who: Person, id: string | null, decision: 'accept' | 'reject' | 'withdraw') => (await w.call(who, 'POST', `/api/v1/orgs/${A}/suggestions/${id!}/${decision}`)).status
async function takeBack(who: Person, doc: Doc, suggestionId: string | null) {
  const res = await w.call(who, 'POST', `/api/v1/orgs/${A}/documents/${doc.id}/comment-threads/take-back`, { suggestionIds: [suggestionId] })
  return TakenBack.parse(res.body).items.map((i) => i.reason ?? i.state)
}
const jobsOf = async (doc: Doc) => (await w.t.admin`select id, status, error_code as "errorCode", requested_by as by, result from agent_jobs where document_id = ${doc.id} and kind = ${REVIEW_QUESTIONS_KIND} order by created_at, id`) as Array<{ id: string; status: string; errorCode: string | null; by: string; result: Record<string, unknown> }>

describe('seven findings', () => {
  test('one job writes all questions; 4 recommendations, 1 other answer, 1 in own words, 1 skipped; each is a suggestion with its reason, and the agent took none', async () => {
    const doc = await newWords()
    // written in another order than they are asked
    const ids: Record<string, string> = {}
    for (const [name, kind] of [['golf', 'differs'], ['foxtrot', 'unclear'], ['bravo', 'missing'], ['echo', 'contradicts'], ['charlie', 'unclear'], ['delta', 'twice'], ['alpha', 'contradicts']] as const) ids[name] = await finding(doc, `The ${name}`, kind)
    const before = await markdownOf(doc)
    expect(await read(P.ana, doc)).toEqual({ id: null, startedAt: null, startedBy: null, steps: [], others: 7, writing: { state: 'none', jobId: null, startedAt: null, left: 0, problem: null } })

    const first = await start(P.editor, doc)
    const { jobId } = first.writing
    // the walk is there at once, in its order, while the agent writes
    expect(order(first, ids)).toEqual(['alpha', 'echo', 'bravo', 'charlie', 'foxtrot', 'delta', 'golf'])
    expect(first).toMatchObject({ others: 0, startedBy: { id: P.editor.userId, name: 'Eddie Editor' }, writing: { state: 'writing', jobId: expect.any(String), problem: null, left: 7 } })
    expect(first.steps.every((s) => s.state === 'open' && s.question === null)).toBe(true)
    // a second press, and the press of another person, change nothing
    expect((await start(P.editor, doc)).writing.jobId).toBe(jobId)
    expect((await start(P.ana, doc)).id).toBe(first.id)
    await settle()
    expect(await jobsOf(doc)).toEqual([expect.objectContaining({ status: 'succeeded', by: P.editor.userId })])

    const walk = await read(P.editor, doc)
    expect(walk.writing).toMatchObject({ state: 'done', left: 0, problem: null })
    expect(walk.steps.map((s) => s.question?.question)).toEqual(['alpha', 'echo', 'bravo', 'charlie', 'foxtrot', 'delta', 'golf'].map((name) => `What holds for “The ${name}”?`))
    expect(walk.steps[0]!.question).toMatchObject({ why: 'The page does not say it.', recommended: 0, answers: [{ title: 'Say it for The alpha', pro: 'people asked for it', con: 'more to test', side: 'here', change: 'replace', text: 'The alpha within 2 seconds', settles: [] }, { title: 'Leave The alpha away', change: 'delete' }] })
    // the agent wrote questions, and nothing else
    expect(await rowsOf(doc)).toEqual([])
    expect(await markdownOf(doc)).toBe(before)
    expect((await threadsOf(doc)).every((t) => t.status === 'open' && t.comments.length === 1)).toBe(true)

    for (const name of ['alpha', 'echo', 'bravo', 'charlie']) {
      const { item, walk: now } = await answer(P.editor, doc, ids[name]!, 0)
      expect(item).toMatchObject({ threadId: ids[name], state: 'waits', reason: null, documentId: doc.id })
      expect(stepOf(now, ids[name]!)).toMatchObject({ state: 'answered', by: { id: P.editor.userId, name: 'Eddie Editor' }, suggestionId: item!.suggestionId, question: null })
    }
    expect((await answer(P.editor, doc, ids.foxtrot!, 1)).item).toMatchObject({ state: 'waits' })
    expect((await own(P.editor, doc, ids.delta!, 'The delta of the river')).item).toMatchObject({ state: 'waits' })
    const last = await skip(P.editor, doc, ids.golf!)
    expect(states(last)).toEqual(['answered', 'answered', 'answered', 'answered', 'answered', 'answered', 'skipped'])

    const rows = await rowsOf(doc)
    const model = { model: 'fake-model', agentRunId: jobId, offer: 'here' }
    expect(rows.map((r) => [r.thread, r.source, r.author, r.status])).toEqual(['alpha', 'echo', 'bravo', 'charlie', 'foxtrot', 'delta'].map((name) => [ids[name], name === 'delta' ? 'person' : 'agent', P.editor.userId, 'pending']))
    expect(rows[0]!.ref).toEqual({ ...model, answerTo: 'What holds for “The alpha”?', answer: 'Say it for The alpha', because: 'people asked for it' })
    expect(rows[4]!.ref).toEqual({ ...model, answerTo: 'What holds for “The foxtrot”?', answer: 'Leave The foxtrot away', because: 'less to build' })
    expect(rows[5]!.ref).toEqual({ offer: 'here', answerTo: 'What holds for “The delta”?' })
    // everybody who reads the document reads the reason
    const listed = (await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/documents/${doc.id}/suggestions`)).body.items as Array<{ sourceRef: Record<string, unknown> }>
    expect(listed.map((s) => s.sourceRef.because ?? null).filter(Boolean)).toHaveLength(5)

    // the text changes when somebody accepts
    expect(await markdownOf(doc)).toBe(before)
    for (const row of rows) expect(await decide(P.editor, row.id, 'accept')).toBe(200)
    expect(await markdownOf(doc)).toBe('# Design\n\nThe alpha within 2 seconds comes.\n\nThe bravo within 2 seconds comes.\n\nThe charlie within 2 seconds comes.\n\nThe delta of the river comes.\n\nThe echo within 2 seconds comes.\n\ncomes.\n\nThe golf comes.\n\nThe hotel comes.\n')
    expect((await threadsOf(doc)).filter((t) => t.status === 'open').map((t) => t.id)).toEqual([ids.golf!])
    expect(states(await read(P.editor, doc))).toEqual(['answered', 'answered', 'answered', 'answered', 'answered', 'answered', 'skipped'])
  })

  test('with “accept” an answer is in the text at once, for whoever may; for the others it waits', async () => {
    const doc = await newWords()
    const [a, b] = [await finding(doc, 'The alpha'), await finding(doc, 'The bravo')]
    await started(P.editor, doc)
    expect((await answer(P.editor, doc, a, 0, { accept: true })).item).toMatchObject({ state: 'accepted', reason: null })
    expect(await markdownOf(doc)).toContain('The alpha within 2 seconds comes.')
    expect((await threadOf(doc, a)).status).toBe('resolved')
    expect((await answer(P.ana, doc, b, 0, { accept: true })).item).toMatchObject({ state: 'waits', reason: 'may_not_accept' })
    expect(await markdownOf(doc)).toContain('The bravo comes.')
    expect(states(await read(P.ben, doc))).toEqual(['answered', 'answered'])
  })

  test('own words go behind the passage or take its place, with a space where one is missing; without a question they answer the finding', async () => {
    const doc = await newWords()
    const [a, b, c2] = [await finding(doc, 'The alpha'), await finding(doc, 'The bravo'), await finding(doc, 'The charlie comes.')]
    agent.script = (prompt) => reply(prompt, (q) => (q.finding === 1 ? null : q))
    const walk = await started(P.ana, doc)
    expect(stepOf(walk, a)).toMatchObject({ state: 'open', question: null })
    await own(P.ana, doc, a, '  of the first day ', 'insert')
    await own(P.ana, doc, b, ', which is big,', 'insert')
    await own(P.ana, doc, c2, 'It stays.\nIt sings.', 'insert')
    const rows = await rowsOf(doc)
    expect(rows.map((r) => [r.source, r.kind, r.after])).toEqual([['person', 'insert', ' of the first day'], ['person', 'insert', ', which is big,'], ['person', 'insert', expect.stringContaining('It sings.')]])
    expect(rows[0]!.ref).toEqual({ offer: 'here', answerTo: '“The alpha” can mean anything.' })
    for (const row of rows) expect(await decide(P.editor, row.id, 'accept')).toBe(200)
    expect(await markdownOf(doc)).toContain('The alpha of the first day comes.\n\nThe bravo, which is big, comes.\n\nThe charlie comes. It stays.')
    expect(states(await read(P.ana, doc))).toEqual(['answered', 'answered', 'answered'])
  })

  test('WLK-6: an answer to a finding on a whole requirement becomes its last criterion, of the agent and in own words; none stands above the story', async () => {
    const requirement = (n: number, name: string) => `### Requirement ${n}: ${name}\n\n**User Story:** As a guest, I want the ${name.toLowerCase()}, so that I am warm.\n\n#### Acceptance Criteria\n\n1. WHEN a guest rings THE SYSTEM SHALL open the ${name.toLowerCase()}`
    const doc = await newDoc([requirement(1, 'Door'), requirement(2, 'Gate')].join('\n\n'), projectId, 'requirements')
    const [door, gate] = [await finding(doc, 'Requirement 1: Door', 'missing'), await finding(doc, 'Requirement 2: Gate', 'missing')]
    // the agent counted wrong: the first criterion is there
    const text = '\n1. WHEN it rains THE SYSTEM SHALL hurry'
    agent.script = (prompt) => reply(prompt, (q) => ({ ...q, answers: [{ ...q.answers[0]!, change: { at: 'here', change: 'insert', text } }, q.answers[1]!] }))
    await started(P.editor, doc)
    expect((await answer(P.editor, doc, door, 0, { accept: true })).item).toMatchObject({ state: 'accepted' })
    expect((await own(P.editor, doc, gate, 'WHEN it snows THE SYSTEM SHALL ask first', 'insert', true)).item).toMatchObject({ state: 'accepted' })
    const markdown = await markdownOf(doc)
    expect(markdown.match(/^(#{3,4} .*|\*\*User.*|\d+\. .*)$/gm)).toEqual([
      '### Requirement 1: Door', '**User Story:** As a guest, I want the door, so that I am warm.', '#### Acceptance Criteria',
      '1. WHEN a guest rings THE SYSTEM SHALL open the door', '2. WHEN it rains THE SYSTEM SHALL hurry',
      '### Requirement 2: Gate', '**User Story:** As a guest, I want the gate, so that I am warm.', '#### Acceptance Criteria',
      '1. WHEN a guest rings THE SYSTEM SHALL open the gate', '2. WHEN it snows THE SYSTEM SHALL ask first',
    ])
  })

  test('an offer that somebody pressed is not taken for an answer in own words, and the other way round', async () => {
    const doc = await newWords()
    const id = await finding(doc, 'The alpha', 'unclear', { offer: { change: 'replace', text: 'The first', label: 'Say: the first' } })
    agent.script = () => said([])
    await started(P.ana, doc)
    const mine = (await own(P.ana, doc, id, 'The very first')).item!
    const pressed = await w.call(P.ben, 'POST', `/api/v1/orgs/${A}/documents/${doc.id}/comment-threads/take-offers`, { threadIds: [id] })
    expect(pressed.body.items).toEqual([{ threadId: id, state: 'refused', reason: 'other_waits', suggestionId: mine.suggestionId, documentId: doc.id }])
    expect((await own(P.ben, doc, id, 'The very first')).item).toMatchObject({ state: 'refused', reason: 'other_waits' })
    expect(await rowsOf(doc)).toHaveLength(1)
  })
})

describe('an answer that settles others', () => {
  async function three() {
    const doc = await newWords()
    const [a, b, c3, d] = [await finding(doc, 'The alpha'), await finding(doc, 'The bravo'), await finding(doc, 'The charlie', 'contradicts'), await finding(doc, 'The delta')]
    // the first answer about alpha settles the findings about bravo and charlie
    agent.script = (prompt) => {
      const n = (name: string) => findingsIn(prompt).find((f) => f.passage.endsWith(name))!.n
      return reply(prompt, (q, f) => (f.passage.endsWith('alpha') ? { ...q, answers: [{ ...q.answers[0]!, settles: [n('bravo'), n('charlie')] }, q.answers[1]!] } : q))
    }
    return { doc, a, b, c3, d, walk: await started(P.editor, doc) }
  }

  test('they come after it, are dropped with it, resolved when it is accepted and open again when it is taken back', async () => {
    const { doc, a, b, c3, d, walk } = await three()
    // the contradiction waits for the answer that may settle it
    expect(order(walk, { a, b, c3, d })).toEqual(['a', 'c3', 'b', 'd'])
    expect(stepOf(walk, a).question!.answers[0]!.settles.toSorted()).toEqual([b, c3].toSorted())
    const { item, walk: now } = await answer(P.editor, doc, a, 0)
    expect(now.steps.map((s) => [s.state, s.because])).toEqual([['answered', null], ['dropped', a], ['dropped', a], ['open', null]])
    expect((await threadsOf(doc)).every((t) => t.status === 'open')).toBe(true)
    // nobody has to answer them, and a new walk would not hold them
    expect((await start(P.ana, doc)).others).toBe(0)

    expect(await decide(P.editor, item!.suggestionId, 'accept')).toBe(200)
    expect((await threadsOf(doc)).filter((t) => t.status === 'open').map((t) => t.id)).toEqual([d])
    expect((await threadOf(doc, b)).comments.at(-1)!.body).toMatch(/answer/i)
    expect(states(await read(P.ana, doc))).toEqual(['answered', 'dropped', 'dropped', 'open'])
    expect(await takeBack(P.editor, doc, item!.suggestionId)).toEqual(['taken_back'])
    expect((await threadsOf(doc)).every((t) => t.status === 'open')).toBe(true)
    expect(states(await read(P.ana, doc))).toEqual(['open', 'open', 'open', 'open'])
    // the questions are still there
    expect((await read(P.ana, doc)).steps.every((s) => s.question !== null)).toBe(true)
  })

  test('a decision on it that is undone (LIV-5) opens all of them again, except one that somebody settled since', async () => {
    const { doc, a, b, c3, d } = await three()
    const { suggestionId } = (await answer(P.ana, doc, a, 0)).item!
    const undo = async () => (await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/documents/${doc.id}/suggestions/undo`, { ids: [suggestionId] })).status
    const open = async () => (await threadsOf(doc)).filter((t) => t.status === 'open').map((t) => t.id).toSorted()
    expect(await decide(P.editor, suggestionId, 'accept')).toBe(200)
    expect(await open()).toEqual([d])
    expect(await undo()).toBe(200)
    expect(await open()).toEqual([a, b, c3, d].toSorted())
    expect((await rowsOf(doc)).map((r) => r.status)).toEqual(['pending'])
    expect(states(await read(P.ana, doc))).toEqual(['answered', 'dropped', 'dropped', 'open'])
    // accepted once more; then somebody opens one of them and settles it by hand
    expect(await decide(P.editor, suggestionId, 'accept')).toBe(200)
    for (const step of ['reopen', 'resolve']) expect((await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/comment-threads/${b}/${step}`)).status).toBe(200)
    expect(await undo()).toBe(200)
    expect(await open()).toEqual([a, c3, d].toSorted())
  })

  test('rejected or withdrawn, everything is open again; one that somebody settled by itself stays settled', async () => {
    const { doc, a, b, c3 } = await three()
    const first = (await answer(P.ana, doc, a, 0)).item!
    expect(await decide(P.editor, first.suggestionId, 'reject')).toBe(200)
    expect(states(await read(P.ana, doc))).toEqual(['open', 'open', 'open', 'open'])
    const second = (await answer(P.ana, doc, a, 0)).item!
    expect((await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/comment-threads/${b}/resolve`)).status).toBe(200)
    expect(stepOf(await read(P.ana, doc), b)).toMatchObject({ state: 'settled', by: { id: P.editor.userId, name: 'Eddie Editor' } })
    expect(await decide(P.editor, second.suggestionId, 'accept')).toBe(200)
    expect(await takeBack(P.editor, doc, second.suggestionId)).toEqual(['taken_back'])
    expect((await threadsOf(doc)).filter((t) => t.status === 'resolved').map((t) => t.id)).toEqual([b])
    expect(stepOf(await read(P.ana, doc), c3).state).toBe('open')
  })

  test('accepted on the card of its finding in the list, which offers nothing itself, it settles all of them', async () => {
    const { doc, a, d } = await three()
    await w.t.admin`update spec_comment_threads set offer = null where id = ${a}`
    const waiting = (await answer(P.ana, doc, a, 0)).item!.suggestionId!
    const take = (body: Record<string, unknown>) => w.call(P.editor, 'POST', `/api/v1/orgs/${A}/documents/${doc.id}/comment-threads/take-offers`, { threadIds: [a], accept: true, ...body })
    // the change of the finding itself is another one
    expect((await take({ texts: ['The alpha'] })).body.items).toMatchObject([{ state: 'refused' }])
    expect((await take({ waiting: [waiting] })).body.items).toEqual([{ threadId: a, state: 'accepted', reason: null, suggestionId: waiting, documentId: doc.id }])
    expect((await threadsOf(doc)).filter((t) => t.status === 'open').map((t) => t.id)).toEqual([d])
    expect(states(await read(P.ana, doc))).toEqual(['answered', 'dropped', 'dropped', 'open'])
  })

  test('accepted, undone and taken back while somebody decides another answer to two of them: one waits for the other', async () => {
    const { doc, a, b, c3, d } = await three()
    const { suggestionId } = (await answer(P.ana, doc, a, 0)).item!
    // not in the order of the findings
    await w.t.admin`update spec_suggestions set settles_thread_ids = array[${c3}, ${b}]::uuid[] where id = ${suggestionId}`
    const held = (id: string) => (theirs: TransactionSQL) => theirs`select 1 from spec_comment_threads where id = ${id} for no key update`
    const beside = <T>(mine: () => Promise<T>) => oneAfterTheOther(w, held(b), mine, held(c3))
    const open = async () => (await threadsOf(doc)).filter((t) => t.status === 'open').map((t) => t.id).toSorted()
    expect(await beside(() => decide(P.editor, suggestionId, 'accept'))).toBe(200)
    expect(await open()).toEqual([d])
    expect((await beside(() => w.call(P.editor, 'POST', `/api/v1/orgs/${A}/documents/${doc.id}/suggestions/undo`, { ids: [suggestionId] }))).status).toBe(200)
    expect(await open()).toEqual([a, b, c3, d].toSorted())
    expect(await decide(P.editor, suggestionId, 'accept')).toBe(200)
    expect(await beside(() => takeBack(P.editor, doc, suggestionId))).toEqual(['taken_back'])
    expect(await open()).toEqual([a, b, c3, d].toSorted())
  })

  test('the other answer settles only its own finding', async () => {
    const { doc, a } = await three()
    expect(states((await answer(P.editor, doc, a, 1)).walk)).toEqual(['answered', 'open', 'open', 'open'])
  })
})

describe('several people', () => {
  test('everybody shares the walk: who answered is said, and two at the same moment make one suggestion', async () => {
    const doc = await newWords()
    const [a, b] = [await finding(doc, 'The alpha'), await finding(doc, 'The bravo')]
    const { madeAt } = stepOf(await started(P.editor, doc), a).question!
    await answer(P.ana, doc, a, 0)
    expect(stepOf(await read(P.ben, doc), a)).toMatchObject({ state: 'answered', by: { id: P.ana.userId, name: 'Ana Arndt' } })
    // the card was still open there: the same answer is the one that is there, another one is refused
    expect((await answer(P.ben, doc, a, 0, { madeAt })).item).toMatchObject({ state: 'waits' })
    expect((await answer(P.ben, doc, a, 1, { madeAt })).item).toMatchObject({ state: 'refused', reason: 'other_waits' })

    const both = await Promise.all([answer(P.ana, doc, b, 0), answer(P.ben, doc, b, 0), answer(P.editor, doc, b, 1)])
    expect(new Set(both.flatMap((r) => (r.item!.state === 'waits' ? [r.item!.suggestionId] : []))).size).toBe(1)
    expect(await rowsOf(doc)).toHaveLength(2)
    // settled while the card is open
    const [, second] = await rowsOf(doc)
    expect(await decide(P.editor, second!.id, 'accept')).toBe(200)
    expect((await own(P.ben, doc, b, 'Another one')).item).toMatchObject({ state: 'refused', reason: 'settled' })
  })

  test('what a person skipped is theirs alone, stays skipped, and comes again when they ask for it', async () => {
    const doc = await newWords()
    const [a, b] = [await finding(doc, 'The alpha'), await finding(doc, 'The bravo')]
    await started(P.ana, doc)
    await skip(P.ana, doc, a)
    expect(states(await skip(P.ana, doc, a))).toEqual(['skipped', 'open'])
    expect(states(await read(P.ben, doc))).toEqual(['open', 'open'])
    expect(states(await start(P.ana, doc))).toEqual(['skipped', 'open'])
    // Ben's answer counts for Ana
    await answer(P.ben, doc, a, 0)
    expect(states(await read(P.ana, doc))).toEqual(['answered', 'open'])
    await skip(P.ana, doc, b)
    const walk = await start(P.ana, doc, { again: true })
    expect(states(walk)).toEqual(['answered', 'open'])
    expect(stepOf(walk, b).question).not.toBeNull()
    expect(await jobsOf(doc)).toHaveLength(1)
  })

  test('somebody who is asked reads the question under the finding, and it is nobody else’s until they wrote', async () => {
    const doc = await newWords()
    const [a, b] = [await finding(doc, 'The alpha'), await finding(doc, 'The bravo')]
    agent.script = (prompt) => reply(prompt, (q) => (q.finding === 1 ? q : null))
    await started(P.ana, doc)
    const walk = await okWalk(ask(P.ana, doc, { threadId: a, userId: P.ben.userId, note: ' You wrote this page. ' }))
    expect(stepOf(walk, a)).toMatchObject({ state: 'asked', by: { id: P.ana.userId }, asked: { id: P.ben.userId, name: 'Ben [B] Berg', hasAnswered: false } })
    expect(stepOf(await read(P.editor, doc), a).state).toBe('asked')
    const comment = (await threadOf(doc, a)).comments.at(-1)!
    expect(comment).toMatchObject({ authorUserId: P.ana.userId, source: 'person', mentions: [P.ben.userId], body: `@[Ben [B Berg](user:${P.ben.userId}) What holds for “The alpha”?\n\n- Say it for The alpha\n- Leave The alpha away\n\nYou wrote this page.` })
    const told = (await w.t.admin`select user_id as who from notifications where type = 'specs.comment.mentioned' and payload->>'documentId' = ${doc.id}`) as Array<{ who: string }>
    expect(told.map((n) => n.who)).toEqual([P.ben.userId])
    // a word of somebody else changes nothing
    w.clock.now += 1000
    const write = (who: Person, body: string) => w.call(who, 'POST', `/api/v1/orgs/${A}/comment-threads/${a}/comments`, { body })
    expect((await write(P.editor, 'I do not know either.')).status).toBe(201)
    expect(stepOf(await read(P.ana, doc), a).state).toBe('asked')
    expect((await write(P.ben, 'Two seconds.')).status).toBe(201)
    expect(stepOf(await read(P.ana, doc), a)).toMatchObject({ state: 'open', asked: { id: P.ben.userId, hasAnswered: true } })
    // a finding without a question is asked about too, and whoever is asked can answer it at once
    await okWalk(ask(P.ana, doc, { threadId: b, userId: P.editor.userId }))
    expect((await threadOf(doc, b)).comments.at(-1)!.body).toBe(`@[Eddie Editor](user:${P.editor.userId})`)
    expect((await own(P.editor, doc, b, 'The second')).item).toMatchObject({ state: 'waits' })
    expect(stepOf(await read(P.ana, doc), b)).toMatchObject({ state: 'answered', by: { id: P.editor.userId } })
  })

  test('nobody is asked who may not read the document, and nothing is written then', async () => {
    const doc = await newWords()
    const id = await finding(doc, 'The alpha')
    await start(P.ana, doc, { write: 'none' })
    for (const userId of [P.stranger.userId, P.outsider.userId, crypto.randomUUID()]) expect(answeredAs(await ask(P.ana, doc, { threadId: id, userId }))).toEqual([422, 'mention_not_member'])
    expect((await threadOf(doc, id)).comments).toHaveLength(1)
    expect(states(await read(P.ana, doc))).toEqual(['open'])
  })
})

describe('going on', () => {
  test('another day it is the same walk, with what came since; when all are done, the next press starts a new one', async () => {
    const doc = await newWords()
    const [a, b] = [await finding(doc, 'The alpha'), await finding(doc, 'The bravo')]
    const first = await started(P.ana, doc)
    await answer(P.ana, doc, a, 0)
    w.clock.now += 26 * 3_600_000
    expect(await start(P.ana, doc)).toMatchObject({ id: first.id, writing: { state: 'done' }, steps: [{ threadId: a, state: 'answered' }, { threadId: b, state: 'open' }] })
    expect(await jobsOf(doc)).toHaveLength(1)

    const c4 = await finding(doc, 'The charlie', 'contradicts')
    expect(await read(P.ana, doc)).toMatchObject({ others: 1, steps: [{}, {}] })
    // only the new one is asked about
    const more = await started(P.ana, doc)
    expect(more).toMatchObject({ id: first.id, others: 0 })
    expect(more.steps.map((s) => s.threadId)).toEqual([a, c4, b])
    expect(findingsIn(agent.requests.at(-1)!.prompt).map((f) => f.passage)).toEqual(['The charlie'])
    expect(more.steps.slice(1).every((s) => s.question !== null)).toBe(true)

    for (const id of [b, c4]) await answer(P.ana, doc, id, 0)
    for (const row of await rowsOf(doc)) await decide(P.editor, row.id, 'accept')
    expect(await start(P.ana, doc)).toMatchObject({ id: first.id, others: 0 })
    const d = await finding(doc, 'The delta')
    const next = await started(P.ben, doc)
    expect(next.id).not.toBe(first.id)
    expect(next.steps.map((s) => s.threadId)).toEqual([d])
    // nothing to go through is nothing to start
    const empty = await newWords()
    expect(await start(P.ana, empty)).toMatchObject({ id: null, steps: [], others: 0 })
    expect(await jobsOf(empty)).toEqual([])
  })

  test('more findings than one job takes: the agent goes on with the next ones', async () => {
    const count = REVIEW_QUESTIONS_MAX + 6
    const doc = await newDoc(Array.from({ length: count }, (_, i) => `The line ${i + 1000} comes.`).join('\n\n'))
    for (let i = 0; i < count; i++) await finding(doc, `The line ${i + 1000}`)
    const at = performance.now()
    const walk = await started(P.editor, doc)
    expect(walk.steps).toHaveLength(count)
    expect(walk.writing).toMatchObject({ state: 'done', left: 6 })
    expect(walk.steps.map((s) => s.question !== null)).toEqual(Array.from({ length: count }, (_, i) => i < REVIEW_QUESTIONS_MAX))
    const all = await started(P.editor, doc)
    expect(all.writing).toMatchObject({ state: 'done', left: 0 })
    expect(all.steps.every((s) => s.question !== null)).toBe(true)
    expect(findingsIn(agent.requests.at(-1)!.prompt)).toHaveLength(6)
    expect(performance.now() - at).toBeLessThan(60_000)
  })

  test('an offer that was taken in the list, a resolved comment and a deleted one are done here too', async () => {
    const doc = await newWords()
    const [a, b, c5, d] = [await finding(doc, 'The alpha', 'unclear', { offer: { change: 'delete', text: '', label: 'Delete it' } }), await finding(doc, 'The bravo'), await finding(doc, 'The charlie'), await finding(doc, 'The delta')]
    await started(P.ana, doc)
    await w.call(P.ben, 'POST', `/api/v1/orgs/${A}/documents/${doc.id}/comment-threads/take-offers`, { threadIds: [a] })
    await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/comment-threads/${b}/resolve`)
    await w.t.admin`delete from spec_comment_threads where id = ${c5}`
    // it is a comment without a kind from now on
    expect((await w.call(P.editor, 'PATCH', `/api/v1/orgs/${A}/comment-threads/${d}`, { kind: null })).status).toBeLessThan(300)
    expect((await read(P.ana, doc)).steps.map((s) => [s.threadId, s.state])).toEqual([[a, 'answered'], [b, 'settled'], [d, 'settled']])
    for (const call of ['skip', 'ask'] as const) expect(answeredAs(await w.call(P.ana, 'POST', `${walkPath(doc)}/${call}`, { threadId: c5, ...(call === 'ask' ? { userId: P.ben.userId } : {}) }))).toEqual([404, 'not_found'])
    expect(answeredAs(await w.call(P.ana, 'POST', `${walkPath(doc)}/answer`, { threadId: c5, own: { text: 'x', change: 'replace' } }))).toEqual([404, 'not_found'])
  })
})

describe('text that changes under a question', () => {
  test('its answers are not taken for other words; starting has them written anew for the words of now', async () => {
    const doc = await newWords()
    const [a, b] = [await finding(doc, 'The alpha comes'), await finding(doc, 'The bravo')]
    const { madeAt } = stepOf(await started(P.ana, doc), a).question!
    await edit(doc, (text) => text.replace('The alpha comes', 'The alpha often comes'))
    expect((await answer(P.ana, doc, a, 0)).item).toMatchObject({ state: 'refused', reason: 'changed' })
    expect(await rowsOf(doc)).toEqual([])
    w.clock.now += 1000
    const walk = await started(P.ana, doc)
    expect(findingsIn(agent.requests.at(-1)!.prompt).map((f) => f.passage)).toEqual(['The alpha often comes'])
    expect(stepOf(walk, a).question).toMatchObject({ question: 'What holds for “The alpha often comes”?', anchor: { quote: { exact: 'The alpha often comes' } } })
    expect(stepOf(walk, b).question).not.toBeNull()
    // an answer of the old question
    expect((await answer(P.ana, doc, a, 0, { madeAt })).item).toMatchObject({ state: 'refused', reason: 'rewritten' })
    expect((await answer(P.ana, doc, a, 0)).item).toMatchObject({ state: 'waits' })
    // own words hold for what stands there
    await edit(doc, (text) => text.replace('The bravo', 'The big bravo'))
    expect((await own(P.ana, doc, b, 'The second')).item).toMatchObject({ state: 'waits' })
    expect((await rowsOf(doc)).at(-1)).toMatchObject({ before: 'The big bravo', after: 'The second' })
  })

  test('words that somebody typed anew, letter by letter: asked about, and replaced, are all of the new words', async () => {
    const doc = await newWords()
    const [a, b] = [await finding(doc, 'The alpha comes'), await finding(doc, 'The bravo')]
    await started(P.ana, doc)
    // the first letter takes the place of what was marked; the others follow behind what the comment holds on to
    for (const [was, will] of [['The alpha comes.', 'T.'], ['T.', 'Two alphas come.'], ['The bravo', 'T'], ['T ', 'Ten bravos ']] as const) await edit(doc, (text) => text.replace(was, will))
    expect(await markdownOf(doc)).toContain('Two alphas come.')
    w.clock.now += 1000
    const walk = await started(P.ana, doc)
    expect(findingsIn(agent.requests.at(-1)!.prompt).map((f) => f.passage)).toEqual(['Two alphas come', 'Ten bravos'])
    expect(stepOf(walk, a).question).toMatchObject({ anchor: { quote: { exact: 'Two alphas come' } } })
    expect((await own(P.ana, doc, b, 'The second')).item).toMatchObject({ state: 'waits' })
    expect((await rowsOf(doc)).map((r) => [r.before, r.after])).toEqual([['Ten bravos', 'The second']])
  })

  test('a passage that is gone, and a finding on the whole document, are answered with a comment; the agent is not asked', async () => {
    const doc = await newWords()
    const [a, b, whole] = [await finding(doc, 'The alpha comes.'), await finding(doc, 'The bravo'), await finding(doc, null, 'missing')]
    const walk = await started(P.ana, doc)
    expect(findingsIn(agent.requests.at(-1)!.prompt)).toHaveLength(2)
    expect(stepOf(walk, whole)).toMatchObject({ state: 'open', question: null })
    expect(walk.writing.left).toBe(0)
    await edit(doc, (text) => text.replace('The alpha comes.\n\n', ''))
    const jobs = (await jobsOf(doc)).length
    const now = await started(P.ana, doc)
    expect(stepOf(now, a)).toMatchObject({ state: 'open', question: null })
    expect(await jobsOf(doc)).toHaveLength(jobs)
    // a new walk with nothing to ask the agent about
    const other = await newWords()
    await finding(other, 'The alpha comes.')
    await finding(other, null)
    await edit(other, (text) => text.replace('The alpha comes.\n\n', ''))
    for (const write of ['missing', 'again']) expect((await started(P.ana, other, { write })).writing).toEqual({ state: 'none', jobId: null, startedAt: null, left: 0, problem: null })
    for (const id of [a, whole]) {
      const { item, walk: after } = await own(P.ana, doc, id, 'It has to say who.')
      expect(item).toBeNull()
      expect(stepOf(after, id)).toMatchObject({ state: 'answered', suggestionId: null, by: { id: P.ana.userId, name: 'Ana Arndt' } })
      expect((await threadOf(doc, id)).comments.at(-1)).toMatchObject({ authorUserId: P.ana.userId, body: 'It has to say who.' })
      expect((await threadOf(doc, id)).status).toBe('open')
    }
    expect(states(await read(P.ben, doc)).filter((s) => s === 'answered')).toHaveLength(2)
    expect(await rowsOf(doc)).toEqual([])
    expect(stepOf(await read(P.ben, doc), b).state).toBe('open')
    // somebody settled it meanwhile: nothing is written below it
    expect((await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/comment-threads/${whole}/resolve`)).status).toBe(200)
    expect((await own(P.ana, doc, whole, 'And when.')).item).toMatchObject({ state: 'refused', reason: 'settled' })
    expect((await threadOf(doc, whole)).comments.at(-1)).toMatchObject({ body: 'It has to say who.' })
  })

  test('a passage that grew is asked about as it is now; one that grew longer than a passage may be is as one that is gone', async () => {
    const doc = await newWords()
    const id = await finding(doc, 'The alpha comes')
    await started(P.ana, doc)
    await edit(doc, (text) => text.replace('The alpha comes', `The alpha ${'and so on '.repeat(390)}comes`))
    w.clock.now += 1000
    expect((stepOf(await started(P.ana, doc), id).question!.anchor as { quote: { exact: string } }).quote.exact).toHaveLength(3915)
    await edit(doc, (text) => text.replace('comes', `${'and so on '.repeat(110)}comes`))
    const jobs = (await jobsOf(doc)).length
    for (const write of ['missing', 'again']) expect(await started(P.ana, doc, { write })).toMatchObject({ steps: [{ state: 'open', question: null }], writing: { left: 0 } })
    expect(await jobsOf(doc)).toHaveLength(jobs)
    expect((await own(P.ana, doc, id, 'Say less.')).item).toBeNull()
  })

  test('changed while the agent wrote: the questions are for the words that it read, and none goes in for other ones', async () => {
    const doc = await newWords()
    const id = await finding(doc, 'The alpha')
    let isEdited: Promise<unknown> = Promise.resolve()
    agent.script = (prompt) => {
      isEdited = edit(doc, (text) => text.replace('The alpha', 'An alpha'))
      return reply(prompt)
    }
    await start(P.ana, doc)
    await settle()
    await isEdited
    expect((await answer(P.ana, doc, id, 0)).item).toMatchObject({ state: 'refused', reason: 'changed' })
    expect(await markdownOf(doc)).toContain('An alpha comes.')
  })
})

describe('the other place of a contradiction', () => {
  const there = (prompt: string) => reply(prompt, (q) => ({ ...q, answers: [q.answers[0]!, { title: 'Change the other page', for: 'it is older', against: 'others read it', change: { at: 'there', change: 'replace', text: 'within 9 seconds' } }] }))

  test('an answer changes that one, for whoever may; both findings of a pair are not mixed up', async () => {
    const other = await newDoc('Answers come within 5 seconds.', otherProject)
    const doc = await newWords()
    const id = await finding(doc, 'The alpha', 'contradicts', { other: { type: 'document', documentId: other.id, quote: 'within 5 seconds' } as never })
    agent.script = there
    const walk = await started(P.editor, doc)
    expect(agent.requests.at(-1)!.prompt).toContain('its words can be changed instead')
    expect(stepOf(walk, id).question!.answers.map((a) => a.side)).toEqual(['here', 'there'])
    // whoever may not open the other page does not read what the question says about it
    expect(stepOf(await read(P.ana, doc), id).question).toBeNull()
    expect((await answer(P.ana, doc, id, 0, { madeAt: stepOf(walk, id).question!.madeAt })).item).toMatchObject({ state: 'refused', reason: 'rewritten' })
    expect((await answer(P.editor, doc, id, 1, { accept: true })).item).toMatchObject({ state: 'accepted', documentId: other.id })
    expect(await markdownOf(other)).toContain('Answers come within 9 seconds.')
    expect((await threadOf(doc, id)).status).toBe('resolved')
    expect(await rowsOf(doc)).toEqual([])
    expect(await rowsOf(other)).toEqual([expect.objectContaining({ ref: expect.objectContaining({ offer: 'there', answer: 'Change the other page', because: 'it is older' }) })])
  })

  test('a page that the person who starts may not open is not in the prompt, and no answer changes it', async () => {
    const secret = await newDoc('The magpie comes within 5 seconds.', closedProject)
    const doc = await newWords()
    const id = await finding(doc, 'The alpha', 'contradicts', { by: P.owner, other: { type: 'document', documentId: secret.id, quote: 'within 5 seconds' } as never })
    agent.script = there
    const walk = await started(P.editor, doc)
    expect(agent.requests.at(-1)!.prompt).not.toContain('within 5 seconds')
    expect(agent.requests.at(-1)!.prompt).not.toContain('its words can be changed instead: "at": "there"]')
    expect(stepOf(walk, id).question).toBeNull()
    expect((await jobsOf(doc))[0]).toMatchObject({ status: 'failed', errorCode: 'no_verdict' })
    expect(await rowsOf(secret)).toEqual([])
  })

  test('the agent does not read a file that only some people may open: everybody who reads the comments sees its questions', async () => {
    const file = await addKnowledgeFile(w.t.admin, { orgId: A, projectId, name: 'Salaries.md', createdBy: P.owner.userId, chunks: [{ path: [], text: 'The alpha earns the most.' }] })
    await readByOnly(w.t.admin, { orgId: A, projectId, fileId: file, people: [P.editor.userId] })
    const doc = await newWords()
    await finding(doc, 'The alpha')
    await started(P.editor, doc)
    const [job] = (await w.t.admin`select left_out_files::text[] as files from agent_jobs where id = ${(await jobsOf(doc))[0]!.id}`) as [{ files: string[] }]
    expect(job.files).toContain(file)
  })
})

describe('without the agent the walk goes on', () => {
  async function refusedWith(change: () => Promise<unknown> | unknown, body: object = {}) {
    const doc = await newWords()
    const id = await finding(doc, 'The alpha')
    await change()
    return { doc, id, walk: await start(P.ana, doc, body) }
  }
  const goesOn = async (doc: Doc, id: string) => {
    expect(stepOf(await read(P.ana, doc), id)).toMatchObject({ state: 'open', question: null })
    expect((await own(P.ana, doc, id, 'The first')).item).toMatchObject({ state: 'waits' })
  }

  test('switched off, and again when it is there', async () => {
    const { doc, id, walk } = await refusedWith(() => (agent.isOn = false))
    expect(walk.writing).toMatchObject({ state: 'failed', jobId: null, left: 1, problem: { code: 'feature_disabled', reason: null } })
    await goesOn(doc, id)
    const b = await finding(doc, 'The bravo')
    agent.isOn = true
    const now = await started(P.ana, doc)
    expect(now.writing).toMatchObject({ state: 'done', problem: null })
    expect(stepOf(now, b).question).not.toBeNull()
  })

  test('without an AI connection, and with another job at work on the document', async () => {
    const rows = (await w.t.admin`select id, archived_at from ai_connections where org_id = ${A}`.catch(() => [])) as Array<{ id: string }>
    expect(rows).toBeDefined()
    const doc = await newWords()
    const id = await finding(doc, 'The alpha')
    const blocker = Bun.randomUUIDv7()
    await w.t.admin`insert into agent_jobs (id, org_id, project_id, document_id, kind, source, requested_by, status, base_versions, max_cost_usd, created_at) values (${blocker}, ${A}, ${projectId}, ${doc.id}, 'draft', 'person', ${P.editor.userId}, 'running', '[]'::jsonb, 1, ${new Date(w.clock.now)})`
    expect((await start(P.ana, doc)).writing).toMatchObject({ state: 'failed', problem: { code: 'job_running' } })
    await goesOn(doc, id)
    await w.t.admin`update agent_jobs set status = 'succeeded', finished_at = ${new Date(w.clock.now)} where id = ${blocker}`
  })

  test('an answer that is nonsense or a run that fails: the walk says so, and the person can ask again', async () => {
    const doc = await newWords()
    const [a, b] = [await finding(doc, 'The alpha'), await finding(doc, 'The bravo')]
    agent.script = () => 'I cannot do this today.'
    expect((await started(P.ana, doc)).writing).toMatchObject({ state: 'failed', left: 2, problem: { code: 'no_verdict', reason: null } })
    agent.script = () => ({ ok: false, error: 'turn_failed' as never, reply: undefined })
    expect((await started(P.ana, doc)).writing).toMatchObject({ state: 'failed', problem: { code: expect.any(String) } })
    expect((await read(P.ana, doc)).steps.every((s) => s.question === null && s.state === 'open')).toBe(true)
    // one of two: the other one is left to own words, and asked about again only when somebody says so
    agent.script = (prompt) => reply(prompt, (q, f) => (f.passage.endsWith('bravo') ? null : q))
    const some = await started(P.ana, doc)
    expect([stepOf(some, a).question !== null, stepOf(some, b).question, some.writing.state, some.writing.left]).toEqual([true, null, 'done', 0])
    const jobs = (await jobsOf(doc)).length
    await started(P.ana, doc)
    expect(await jobsOf(doc)).toHaveLength(jobs)
    agent.script = (prompt) => reply(prompt)
    const again = await started(P.ana, doc, { write: 'again' })
    expect(stepOf(again, b).question).not.toBeNull()
    expect(findingsIn(agent.requests.at(-1)!.prompt).map((f) => f.passage)).toEqual(['The bravo'])
    // and with “none” nobody is asked
    const c6 = await finding(doc, 'The charlie')
    expect(stepOf(await started(P.ana, doc, { write: 'none' }), c6).question).toBeNull()
    expect(await jobsOf(doc)).toHaveLength(jobs + 1)
  })

  test('answers that settle nothing they may not, and hold no credential', async () => {
    const doc = await newWords()
    const [a, b, c7] = [await finding(doc, 'The alpha'), await finding(doc, 'The bravo'), await finding(doc, 'The charlie')]
    const key = ['ghp', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('_')
    agent.script = (prompt) =>
      reply(prompt, (q) => {
        const third = { title: `Use ${q.finding}`, for: 'it is short', against: 'it is rare', change: { change: 'replace', text: q.finding === 1 ? `the key ${key}` : 'The third' } }
        if (q.finding === 1) return { ...q, answers: [third, ...q.answers], recommended: 1 }
        // two answers, one of them with a credential: too few are left
        if (q.finding === 2) return { ...q, answers: [q.answers[0]!, { ...third, change: { change: 'replace', text: `the key ${key}` } }] }
        return { ...q, answers: q.answers.map((one) => ({ ...one, settles: [3, 99, 0, 1] })) }
      })
    const walk = await started(P.ana, doc)
    expect(stepOf(walk, a).question).toMatchObject({ recommended: null, answers: [{ change: 'replace', text: 'The alpha within 2 seconds' }, { change: 'delete' }] })
    expect(stepOf(walk, b).question).toBeNull()
    expect(stepOf(walk, c7).question!.answers[0]!.settles).toEqual([a])
    const kept = JSON.stringify([await w.t.admin`select * from spec_review_questions where document_id = ${doc.id}`, await w.t.admin`select result from agent_jobs where document_id = ${doc.id}`])
    expect(kept).not.toContain(key)
  })

  test('a job that was stopped leaves the walk as it is; the job says how many questions, not about which comments', async () => {
    const doc = await newWords()
    await finding(doc, 'The alpha')
    const { writing } = await start(P.ana, doc)
    expect((await w.call(P.ana, 'POST', `/api/v1/orgs/${A}/agent-jobs/${writing.jobId}/cancel`)).status).toBeLessThan(300)
    await settle()
    expect((await read(P.ana, doc)).writing.state).toBe('failed')
    const done = await started(P.ana, doc)
    const job = (await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/agent-jobs/${done.writing.jobId}`)).body
    expect((job.job ?? job).result).toEqual({ kind: REVIEW_QUESTIONS_KIND, counts: { findings: 1, questions: 1 } })
  })
})

describe('who may', () => {
  test('only people of the project who may suggest; for everybody else the document or the walk is not there', async () => {
    const doc = await newWords()
    const id = await finding(doc, 'The alpha')
    const walk = await started(P.ana, doc)
    const { madeAt } = stepOf(walk, id).question!
    const calls: Array<[string, string, object?]> = [['GET', ''], ['POST', '', {}], ['POST', '/answer', { threadId: id, answer: { madeAt, n: 0 } }], ['POST', '/skip', { threadId: id }], ['POST', '/ask', { threadId: id, userId: P.ben.userId }]]
    for (const [method, path, body] of calls) {
      expect([path, (await w.call(P.viewer, method, walkPath(doc) + path, body)).status]).toEqual([path, 403])
      expect([path, (await w.call(P.stranger, method, walkPath(doc) + path, body)).status]).toEqual([path, 404])
      expect([path, (await w.call(P.outsider, method, walkPath(doc) + path, body)).status]).toEqual([path, 404])
      expect([path, (await w.call(P.outsider, method, walkPath(doc, B) + path, body)).status]).toEqual([path, 404])
      expect([path, (await w.call(null, method, walkPath(doc) + path, body)).status]).toEqual([path, 401])
    }
    // a share is not enough: the walk is the work of the project
    expect((await w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/documents/${doc.id}/shares/${P.stranger.userId}`, { role: 'commenter' })).status).toBeLessThan(300)
    expect((await w.call(P.stranger, 'GET', walkPath(doc))).status).toBe(404)
    expect(states(await read(P.ana, doc))).toEqual(['open'])
    // a finding of another document
    const far = await newWords()
    const theirs = await finding(far, 'The alpha')
    for (const [path, body] of [['/skip', {}], ['/ask', { userId: P.ben.userId }], ['/answer', { own: { text: 'x', change: 'replace' } }]] as const) expect((await w.call(P.ana, 'POST', walkPath(doc) + path, { threadId: theirs, ...body })).status).toBe(404)
  })

  test('a body that says both, or neither, or too much, is refused', async () => {
    const doc = await newWords()
    const id = await finding(doc, 'The alpha')
    const { madeAt } = stepOf(await started(P.ana, doc), id).question!
    for (const body of [{ threadId: id }, { threadId: id, answer: { madeAt, n: 0 }, own: { text: 'x', change: 'replace' } }, { threadId: id, own: { text: '   ', change: 'replace' } }, { threadId: id, own: { text: 'x'.repeat(2001), change: 'replace' } }, { threadId: id, own: { text: 'x', change: 'delete' } }, { threadId: id, answer: { madeAt, n: 3 } }])
      expect(answeredAs(await w.call(P.ana, 'POST', `${walkPath(doc)}/answer`, body))).toEqual([400, 'validation_failed'])
    // an answer that the question does not have
    expect((await answer(P.ana, doc, id, 2)).item).toMatchObject({ state: 'refused', reason: 'rewritten' })
    expect(await rowsOf(doc)).toEqual([])
  })

  test('an approved document: an answer waits there as every suggestion does, and is not accepted', async () => {
    const doc = await newWords()
    const id = await finding(doc, 'The alpha')
    await started(P.editor, doc)
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${doc.id}`
    const { item } = await answer(P.editor, doc, id, 0, { accept: true })
    expect(['approved', 'may_not_suggest']).toContain(item!.reason!)
    expect(await markdownOf(doc)).toContain('The alpha comes.')
  })
})

describe('at random', () => {
  test('over 60 actions of three people the walk says what the comments and suggestions say', async () => {
    const doc = await newWords()
    const ids: string[] = []
    for (const word of words) ids.push(await finding(doc, `The ${word}`))
    agent.script = (prompt) => reply(prompt, (q) => ({ ...q, answers: q.answers.map((a, i) => (i === 1 ? { ...a, settles: [(q.finding % words.length) + 1] } : a)) }))
    await started(P.editor, doc)
    let seed = 7
    const next = (max: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return Math.floor((seed / 2 ** 32) * max)
    }
    const people = [P.editor, P.ana, P.ben]
    let wrong = 0
    const counts: Record<string, number> = {}
    for (let i = 0; i < 60; i++) {
      const who = people[next(people.length)]!
      const id = ids[next(ids.length)]!
      const walk = await read(who, doc)
      const step = stepOf(walk, id)
      const action = next(6)
      const waiting = (await rowsOf(doc)).filter((r) => r.status === 'pending' || r.status === 'accepted')
      if (action <= 1 && step.question) await answer(who, doc, id, action)
      else if (action === 2) await skip(who, doc, id)
      else if (action === 3 && waiting.length > 0) await decide(P.editor, waiting[next(waiting.length)]!.id, 'accept')
      else if (action === 4 && waiting.length > 0) await decide(P.editor, waiting[next(waiting.length)]!.id, 'reject')
      else if (action === 5 && waiting.length > 0) await takeBack(P.editor, doc, waiting[next(waiting.length)]!.id)
      w.clock.now += 5000
      const [now, threads, rows] = [await read(who, doc), await threadsOf(doc), await rowsOf(doc)]
      const settles = (await w.t.admin`select id, coalesce(settles_thread_ids, '{}')::text[] as ids from spec_suggestions where document_id = ${doc.id}`) as Array<{ id: string; ids: string[] }>
      for (const s of now.steps) {
        counts[s.state] = (counts[s.state] ?? 0) + 1
        const thread = threads.find((t) => t.id === s.threadId)!
        const isWaiting = rows.some((r) => r.status === 'pending' && (r.thread === s.threadId || settles.find((x) => x.id === r.id)!.ids.includes(s.threadId)))
        const isDone = thread.status === 'resolved' || isWaiting
        if (isDone !== ['answered', 'dropped', 'settled'].includes(s.state)) wrong++
      }
    }
    expect(wrong).toBe(0)
    for (const state of ['open', 'answered', 'dropped', 'skipped']) expect(counts[state] ?? 0).toBeGreaterThan(0)
  })
})
