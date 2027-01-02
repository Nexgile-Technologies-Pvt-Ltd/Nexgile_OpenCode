/**
 * TRC-5 against PostgreSQL, through the routes: a question about what a source of a requirement says, sent to the person who
 * keeps its file, and their answer as a source.
 *
 * - **Whom it goes to**: the owner; else, with the reason, who looks after the document: the owner has no account here, may
 *   not read the project, is not known, or left.
 * - **Asked**: a comment on the requirement that mentions them, without the passage; once at a time, also by two people at
 *   the same moment; what each role may do.
 * - **Answered**: a person's reply, never an agent's; one click makes it a source with who said it and when, which stays when
 *   the reply is changed or deleted.
 * - **Waiting for an answer**: the list and its counts, page by page; who sees a file's name; reminders with a fake clock.
 * - The kill switch, a document that was shared, and that no question, passage or name is in a log line, an audit row, the
 *   activity or a notification.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { RequirementSource, SourceQuestionTo, SpecCommentThread, SpecCommentThreadList, WaitingSourceQuestions } from '@nexgile/platform-client'
import { addKnowledgeFile, readByOnly } from '../../../../test/helpers/knowledge-file.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { chunkMarkdown } from '../../../knowledge/chunker.ts'
import { replaceChunks } from '../../../knowledge/ingest.ts'
import { useOwnersSwitch } from '../../../knowledge/owners/switch.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { startComments, commentsEnv } from '../../comments.ts'
import { checkSourceTarget, insertSources } from '../../requirement-sources.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, removeMember, type SpecsContext } from '../../store.ts'
import { questionRemindersEnv, remindSourceQuestions } from '../reminders.ts'

setDefaultTimeout(60_000)

type Who = 'owner' | 'editor' | 'commenter' | 'viewer' | 'keeper' | 'apart' | 'outsider'
let w: OrgsWorld
let c: TwoOrgContext
let service: CollabService
let sctx: SpecsContext
let stop: () => void = () => {}
let A = ''
let isOn = true
const P = {} as Record<Who, Person>
const NAMES: Partial<Record<Who, string>> = { owner: 'Olga Owner', editor: 'Eve Editor', commenter: 'Cem Commenter', keeper: 'Kim Keeper', apart: 'Ada Apart' }

const LIMIT = 'Buyers may ask for a refund within 14 days of the purchase.'
const QUESTION = 'Do weekends count as quokka days?'
const ANSWER = 'Yes, weekends count, but not public quokka holidays.'

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'sq')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'commenter', 'viewer', 'keeper', 'apart'] as const) {
    P[who] = await w.signIn(`sq-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  for (const [who, name] of Object.entries(NAMES)) await w.t.admin`update users set display_name = ${name} where id = ${P[who as Who].userId}`
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  service = await startCollab({
    db: w.t.db,
    config: { ...w.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: w.deps.logger,
    authenticator: w.deps.authenticator,
    audit: w.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
  stop = startComments(commentsEnv(w.deps))
}, 120_000)

afterAll(async () => {
  stop()
  await service?.close()
  const logs = (w?.lines ?? []).join('\n')
  const rows = async (q: Promise<unknown>) => JSON.stringify(await q)
  const audits = await rows(w.t.admin`select details from audit_events where org_id = ${A}`)
  const activity = await rows(w.t.admin`select data from spec_activity where org_id = ${A}`)
  const notices = await rows(w.t.admin`select payload from notifications`)
  const has = (texts: string[], places: Record<string, string>) => texts.flatMap((text) => Object.entries(places).flatMap(([name, place]) => (place.includes(text) ? [`${text} in ${name}`] : [])))
  expect(has(['quokka', LIMIT, 'Head of Billing', P.keeper.email], { logs, audits, activity, notices })).toEqual([])
  // a notification of a reply says who replied, as of any comment
  expect(has(['Kim Keeper'], { logs, audits, activity })).toEqual([])
  await w?.close()
}, 60_000)

beforeEach(() => {
  w.clock.now += 61_000
  isOn = true
  useOwnersSwitch(() => isOn)
})

const inA = <T>(work: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, work, { userId: P.owner.userId })
const person = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const orgPath = (rest: string, orgId = A) => `/api/v1/orgs/${orgId}${rest}`

let n = 0
interface World {
  projectId: string
  key: string
  documentId: string
  specId: string
  fileId: string
  sourceId: string
}
interface FileOptions {
  owner?: Who | string | null
  /** A file of the whole organisation. */
  orgWide?: boolean
}
async function aFile(projectId: string, { owner = 'keeper', orgWide = false }: FileOptions = {}): Promise<string> {
  const at = orgWide ? null : projectId
  const id = await addKnowledgeFile(w.t.admin, { orgId: A, projectId: at, name: `Refund policy ${++n}.md`, createdBy: P.owner.userId, chunks: [] })
  await inA((tx) => replaceChunks(tx, { fileId: id, version: 1, projectId: at, chunks: chunkMarkdown(`# Refunds\n\n${LIMIT}`) }))
  const user = owner && owner in P ? P[owner as Who].userId : null
  await w.t.admin`update knowledge_files set status = 'ready', owner_user_id = ${user}, owner_label = ${user ? null : owner} where id = ${id}`
  return id
}
const rest = (at: { projectId: string; documentId: string }, fileId: string, criterion = 1): Promise<string> =>
  inA(async (tx) => {
    const checked = await checkSourceTarget(tx, { userId: P.owner.userId }, at.projectId, { kind: 'knowledge', fileId, quote: LIMIT })
    const [made] = await insertSources(tx, person(P.owner), { id: at.documentId, projectId: at.projectId }, [{ anchor: { kind: 'criterion', id: `1.${criterion}`, text: `WHEN case ${criterion} is open THE SYSTEM SHALL close it.`, line: criterion, endLine: criterion }, checked, suggestionId: null }], new Date(w.clock.now))
    if (!made || 'problem' in made) throw new Error(made?.problem)
    return made.id
  })
/** A project with its people, a document of the editor's, and a source of its first criterion. */
async function world(file: FileOptions = {}): Promise<World> {
  const key = `Q${(++n).toString(36).toUpperCase().padStart(3, 'A')}`
  const at = await inA(async (tx) => {
    const project = await createProject(tx, sctx, person(P.owner), { name: `Questions ${n}`, key, description: 'TRC-5', visibility: 'private' })
    for (const [who, role] of [['editor', 'editor'], ['commenter', 'commenter'], ['viewer', 'viewer'], ['keeper', 'commenter']] as const) await putMember(tx, sctx, person(P.owner), project.id, P[who].userId, role)
    const criteria = [1, 2, 3, 4].map((i) => `${i}. WHEN case ${i} is open THE SYSTEM SHALL close it.`).join('\n')
    const spec = await createSpec(tx, sctx, person(P.editor), project.id, {
      name: `Refunds ${n}`, type: 'feature', description: '', markdown: { requirements: `# Requirements: Refunds\n\n## Requirements\n\n### Requirement 1: Close\n\n**User Story:** As a buyer, I want my money back.\n\n#### Acceptance Criteria\n\n${criteria}` },
    })
    return { projectId: project.id, key, documentId: spec.documents.find((d) => d.kind === 'requirements')!.id, specId: spec.spec.id }
  })
  const fileId = await aFile(at.projectId, file)
  return { ...at, fileId, sourceId: await rest(at, fileId) }
}

const questionPath = (at: Pick<World, 'documentId' | 'sourceId'>, orgId = A) => orgPath(`/documents/${at.documentId}/sources/${at.sourceId}/question`, orgId)
async function goesTo(who: Who, at: World): Promise<SourceQuestionTo> {
  const res = await w.call(P[who], 'GET', questionPath(at))
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  return SourceQuestionTo.parse(res.body)
}
const ask = (who: Who, at: Pick<World, 'documentId' | 'sourceId'>, question: unknown = QUESTION, headers?: Record<string, string>) => w.call(P[who], 'POST', questionPath(at), { question }, headers)
async function asked(who: Who, at: Pick<World, 'documentId' | 'sourceId'>, question = QUESTION): Promise<SpecCommentThread> {
  const res = await ask(who, at, question)
  expect([res.status, res.body?.error ?? null]).toEqual([201, null])
  return SpecCommentThread.parse(res.body)
}
/** The id of the reply. */
async function reply(who: Who, threadId: string, body = ANSWER): Promise<string> {
  const res = await w.call(P[who], 'POST', orgPath(`/comment-threads/${threadId}/comments`), { body })
  expect([res.status, res.body?.error ?? null]).toEqual([201, null])
  return SpecCommentThread.parse(res.body).comments.at(-1)!.id
}
const use = (who: Who, commentId: string, headers?: Record<string, string>) => w.call(P[who], 'POST', orgPath(`/comments/${commentId}/source`), undefined, headers)
async function waiting(who: Who, at: World, query = ''): Promise<WaitingSourceQuestions> {
  const res = await w.call(P[who], 'GET', orgPath(`/spec-projects/${at.projectId}/source-questions${query}`))
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  return WaitingSourceQuestions.parse(res.body)
}
const threadOf = async (who: Person, at: World, threadId: string) => SpecCommentThreadList.parse((await w.call(who, 'GET', orgPath(`/documents/${at.documentId}/comment-threads`))).body).items.find((t) => t.id === threadId)!
const notices = async (type: string, at: World) =>
  ((await w.t.admin`select user_id::text as "userId", payload from notifications where type = ${type} and payload->>'projectKey' = ${at.key} order by created_at, id`) as Array<{ userId: string; payload: Record<string, unknown> }>)

describe('whom a question goes to', () => {
  test('the owner, who may comment in the project: a comment on the requirement that mentions them, told once, without the passage', async () => {
    const at = await world()
    expect(await goesTo('commenter', at)).toEqual({ to: { userId: P.keeper.userId, name: 'Kim Keeper' }, reason: 'owner', ownerName: null, open: null })
    const thread = await asked('commenter', at)
    expect(thread.anchor).toMatchObject({ type: 'range', quote: { exact: 'WHEN case 1 is open THE SYSTEM SHALL close it.' } })
    expect(thread.comments).toHaveLength(1)
    expect(thread.comments[0]).toMatchObject({ authorUserId: P.commenter.userId, source: 'person', mentions: [P.keeper.userId] })
    expect(thread.comments[0]!.body).toContain(QUESTION)
    expect(thread.comments[0]!.body).not.toContain('14 days')
    expect(thread.question).toEqual({ sourceId: at.sourceId, anchor: '1.1', askedAt: thread.createdAt, to: { userId: P.keeper.userId, name: 'Kim Keeper' }, reason: 'owner', ownerName: null, taken: [] })
    expect((await notices('specs.comment.mentioned', at)).map((x) => x.userId)).toEqual([P.keeper.userId])
    expect((await goesTo('viewer', at).catch(() => null))).toBeNull()
    expect((await goesTo('editor', at)).open).toEqual({ threadId: thread.id, askedAt: thread.createdAt, askedByName: 'Cem Commenter' })
  })

  test('to who looks after the document, and why: a role without an account, an owner who may not read here, nobody, one who left', async () => {
    const role = await world({ owner: 'Head of Billing' })
    expect(await goesTo('commenter', role)).toEqual({ to: { userId: P.editor.userId, name: 'Eve Editor' }, reason: 'no_account', ownerName: 'Head of Billing', open: null })
    expect((await asked('commenter', role)).question).toMatchObject({ to: { userId: P.editor.userId }, reason: 'no_account', ownerName: 'Head of Billing' })

    // the owner may not read the project: they hear nothing
    const closed = await world({ owner: 'apart', orgWide: true })
    expect(await goesTo('commenter', closed)).toMatchObject({ to: { userId: P.editor.userId }, reason: 'no_access', ownerName: 'Ada Apart' })
    const thread = await asked('commenter', closed)
    expect([thread.question!.reason, thread.comments[0]!.mentions]).toEqual(['no_access', [P.editor.userId]])
    expect((await notices('specs.comment.mentioned', closed)).map((x) => x.userId)).toEqual([P.editor.userId])

    const none = await world({ owner: null })
    expect(await goesTo('commenter', none)).toMatchObject({ to: { userId: P.editor.userId }, reason: 'no_owner', ownerName: null })
    // whoever looks after the document asks: it waits with them, and nobody is told
    expect((await goesTo('editor', none)).to?.userId).toBe(P.editor.userId)
    const mine = await asked('editor', none)
    expect([mine.comments[0]!.mentions, mine.comments[0]!.body, mine.question!.to?.userId]).toEqual([[], QUESTION, P.editor.userId])
    expect((await waiting('editor', none)).items).toMatchObject([{ mine: true, reason: 'no_owner' }])

    // the author left the project: one of its Owners looks after it; the owner of the file left too
    const left = await world()
    await inA((tx) => removeMember(tx, sctx, person(P.owner), left.projectId, P.editor.userId))
    await inA((tx) => removeMember(tx, sctx, person(P.owner), left.projectId, P.keeper.userId))
    expect(await goesTo('commenter', left)).toMatchObject({ to: { userId: P.owner.userId, name: 'Olga Owner' }, reason: 'no_access', ownerName: 'Kim Keeper' })
  })

  test('your own file, no file, and one that is gone have nobody to ask; one you may not open says nothing of its owner', async () => {
    const at = await world()
    const own = await ask('keeper', at)
    expect([own.status, own.body.error.details.reason]).toEqual([409, 'your_own_file'])
    const web = await w.call(P.editor, 'POST', orgPath(`/documents/${at.documentId}/sources`), { anchor: '1.2', target: { kind: 'web', url: 'https://example.com/refunds' } })
    expect(web.status).toBe(201)
    const noFile = await ask('commenter', { documentId: at.documentId, sourceId: web.body.id })
    expect([noFile.status, noFile.body.error.details.reason]).toEqual([409, 'no_file'])
    expect((await w.call(P.owner, 'DELETE', orgPath(`/knowledge/${at.fileId}`))).status).toBeLessThan(300)
    for (const answer of [await ask('commenter', at), await w.call(P.commenter, 'GET', questionPath(at))]) expect([answer.status, answer.body.error?.details?.reason ?? answer.body]).toEqual([409, 'no_file'])
  })

  test('a file that few people may open: its owner is asked only when they are among them, and the others hear nothing of who it is', async () => {
    const at = await world()
    const only = (...people: Who[]) => readByOnly(w.t.admin, { orgId: A, projectId: at.projectId, fileId: at.fileId, people: people.map((who) => P[who].userId) })
    await only('editor', 'commenter', 'keeper')
    expect(await goesTo('commenter', at)).toMatchObject({ to: { userId: P.keeper.userId }, reason: 'owner' })

    // the owner may not open it any more: they are not asked, and who asks is told why
    await only('commenter')
    expect(await goesTo('commenter', at)).toEqual({ to: { userId: P.editor.userId, name: 'Eve Editor' }, reason: 'no_access', ownerName: 'Kim Keeper', open: null })
    for (const answer of [await ask('editor', at), await w.call(P.owner, 'GET', questionPath(at))]) expect([answer.status, JSON.stringify(answer.body).includes('Kim')]).toEqual([403, false])
    const thread = await asked('commenter', at)
    expect(thread.question).toMatchObject({ reason: 'no_access', ownerName: 'Kim Keeper' })
    expect((await notices('specs.comment.mentioned', at)).map((x) => x.userId)).toEqual([P.editor.userId])
    for (const [who, name] of [['commenter', 'Kim Keeper'], ['editor', null], ['owner', null]] as const) {
      const [listed] = (await waiting(who, at)).items
      expect([who, (await threadOf(P[who], at, thread.id)).question!.ownerName, listed!.ownerName, listed!.sourceName === null]).toEqual([who, name, name, name === null])
    }
    // whoever was asked answers all the same
    await reply('editor', thread.id)
    expect((await waiting('commenter', at)).counts.all).toBe(0)
  })
})

describe('asking', () => {
  test('what each role may do; the longest question, one that is too long and one without words', async () => {
    const at = await world()
    expect((await ask('viewer', at)).status).toBe(403)
    expect((await w.call(P.viewer, 'GET', questionPath(at))).status).toBe(403)
    expect((await ask('apart', at)).status).toBe(404)
    expect((await ask('outsider', at)).status).toBe(404)
    expect((await w.call(P.outsider, 'POST', questionPath(at, c.orgB.id), { question: QUESTION })).status).toBe(404)
    expect((await w.call(null, 'POST', questionPath(at), { question: QUESTION })).status).toBe(401)
    // a source of another document
    const other = await world()
    expect((await ask('commenter', { documentId: at.documentId, sourceId: other.sourceId })).status).toBe(404)
    for (const bad of ['', '  \n ', 'x'.repeat(3001), 7, null]) expect([bad, (await ask('commenter', at, bad)).status]).toEqual([bad, 400])
    const long = await asked('commenter', at, '価'.repeat(3000))
    expect((await waiting('viewer', at)).items[0]!.question).toBe('価'.repeat(3000))
    expect(long.comments[0]!.mentions).toEqual([P.keeper.userId])
  })

  test('one question at a time waits for a source, also when two people ask at the same moment; sent twice, it is asked once', async () => {
    const at = await world()
    const answers = await Promise.all([ask('commenter', at), ask('editor', at, 'And on public quokka holidays?')])
    expect(answers.map((a) => a.status).sort()).toEqual([201, 409])
    const [won, lost] = [answers.find((a) => a.status === 201)!, answers.find((a) => a.status === 409)!]
    expect(lost.body.error.details).toEqual({ reason: 'question_open', threadId: won.body.id })
    // answered: the next one may be asked
    await reply('keeper', won.body.id)
    expect((await goesTo('editor', at)).open).toBeNull()
    const key = { 'Idempotency-Key': crypto.randomUUID() }
    const [first, again] = [await ask('editor', at, 'One quokka more?', key), await ask('editor', at, 'One quokka more?', key)]
    expect([first.status, again.status, again.body.id]).toEqual([201, 201, first.body.id])
    // resolved without an answer: nobody waits any more
    expect((await w.call(P.editor, 'POST', orgPath(`/comment-threads/${first.body.id}/resolve`))).status).toBe(200)
    expect((await goesTo('editor', at)).open).toBeNull()
    // deleted: the same
    const third = await asked('editor', at)
    expect((await w.call(P.editor, 'DELETE', orgPath(`/comments/${third.comments[0]!.id}`))).status).toBe(200)
    expect([(await goesTo('editor', at)).open, (await waiting('editor', at)).counts.all]).toEqual([null, 0])
  })

  test('words that are not in the document any more, or more than once, leave the comment on the whole document', async () => {
    const at = await world()
    await w.t.admin`update requirement_sources set anchor_text = 'WHEN quokkas sleep THE SYSTEM SHALL wait.' where id = ${at.sourceId}`
    expect((await asked('commenter', at)).anchor).toEqual({ type: 'document' })
  })
})

describe('the answer', () => {
  test("the owner's reply becomes a source of the requirement with one click: their words, who said them and when; twice is once", async () => {
    const at = await world()
    const thread = await asked('commenter', at)
    expect((await use('editor', thread.comments[0]!.id)).status).toBe(404)
    const commentId = await reply('keeper', thread.id, `@[Cem Commenter](user:${P.commenter.userId}) ${ANSWER}\n\nSee the calendar.`)
    for (const [who, status] of [['commenter', 403], ['viewer', 403], ['keeper', 403], ['apart', 404], ['outsider', 404]] as const) expect([who, (await use(who, commentId)).status]).toEqual([who, status])
    const [one, two] = await Promise.all([use('editor', commentId), use('owner', commentId)])
    expect([one.status, two.status].sort()).toEqual([201, 422])
    expect((one.status === 201 ? two : one).body.error.details).toMatchObject({ problem: 'already_there' })
    const made = RequirementSource.parse((one.status === 201 ? one : two).body)
    expect(made).toMatchObject({ anchor: '1.1', kind: 'statement', quote: `@Cem Commenter ${ANSWER} See the calendar.`, said: { byName: 'Kim Keeper' } })
    expect(Date.parse(made.said!.at)).toBeGreaterThan(Date.parse(thread.createdAt) - 1000)
    expect((await threadOf(P.commenter, at, thread.id)).question!.taken).toEqual([commentId])

    // what the requirement rests on stays when the reply is changed or deleted
    expect((await w.call(P.keeper, 'PATCH', orgPath(`/comments/${commentId}`), { body: 'No.' })).status).toBe(200)
    expect((await w.call(P.keeper, 'DELETE', orgPath(`/comments/${commentId}`))).status).toBe(200)
    const kept = ((await w.call(P.viewer, 'GET', orgPath(`/documents/${at.documentId}/sources`))).body.items as RequirementSource[]).find((s) => s.id === made.id)!
    expect(kept).toMatchObject({ quote: made.quote, said: made.said })
    // a deleted reply is no answer
    expect((await use('editor', commentId)).status).toBe(404)
  })

  test('what an agent writes and what the asker adds answer nothing; anybody else with the right does; an ordinary comment is no answer', async () => {
    const at = await world()
    const thread = await asked('commenter', at)
    const more = await reply('commenter', thread.id, 'I mean the quokka weekends.')
    const [agent] = (await w.t.admin`
      insert into spec_comments (id, org_id, thread_id, author_user_id, body, source, source_ref) select ${Bun.randomUUIDv7()}, org_id, thread_id, ${P.editor.userId}, 'They count.', 'agent', '{}' from spec_comments where id = ${more} returning id`) as [{ id: string }]
    expect((await waiting('editor', at)).counts.all).toBe(1)
    for (const id of [more, agent.id]) expect((await use('editor', id)).status).toBe(404)
    const answer = await reply('editor', thread.id)
    expect((await waiting('editor', at)).counts.all).toBe(0)
    expect((await use('editor', answer)).status).toBe(201)

    const plain = await w.call(P.commenter, 'POST', orgPath(`/documents/${at.documentId}/comment-threads`), { anchor: { type: 'document' }, body: 'A remark.' })
    expect((await use('editor', await reply('keeper', plain.body.id))).status).toBe(404)
    expect(SpecCommentThread.parse(plain.body).question).toBeUndefined()
  })

  test('a long answer is cut to what a source may hold; a criterion that is gone takes none', async () => {
    const at = await world()
    const thread = await asked('commenter', at)
    const long = await reply('keeper', thread.id, 'Ü'.repeat(4000))
    const made = await use('editor', long)
    expect([made.status, made.body.quote.length <= 2000, made.body.quote.endsWith('…')]).toEqual([201, true, true])
    const other = await reply('keeper', thread.id)
    await w.t.admin`update requirement_sources set anchor = '9.9' where id = ${at.sourceId}`
    const refused = await use('editor', other)
    expect([refused.status, refused.body.error.details]).toEqual([422, { problem: 'anchor_not_found' }])
  })
})

describe('waiting for an answer', () => {
  test('the oldest first, page by page, with its age; "for me" is what the reader was asked; the name of a file only for who may open it', async () => {
    const at = await world()
    const threads = [await asked('commenter', at)]
    for (const [i, owner] of (['editor', 'Head of Billing', 'apart'] as const).entries()) {
      w.clock.now += 86_400_000
      const sourceId = await rest(at, await aFile(at.projectId, owner === 'apart' ? { owner, orgWide: true } : { owner }), i + 2)
      threads.push(await asked('commenter', { documentId: at.documentId, sourceId }, `Quokka question ${i + 2}?`))
    }
    const all = await waiting('viewer', at)
    expect(all.items.map((i) => [i.threadId, i.anchor, i.days, i.reason, i.ownerName, i.to?.name, i.mine])).toEqual([
      [threads[0]!.id, '1.1', 3, 'owner', null, 'Kim Keeper', false],
      [threads[1]!.id, '1.2', 2, 'owner', null, 'Eve Editor', false],
      [threads[2]!.id, '1.3', 1, 'no_account', 'Head of Billing', 'Eve Editor', false],
      [threads[3]!.id, '1.4', 0, 'no_access', 'Ada Apart', 'Eve Editor', false],
    ])
    expect(all.items[0]).toMatchObject({ question: QUESTION, askedBy: { name: 'Cem Commenter' }, reminders: 0, sourceName: expect.stringMatching(/^Refund policy/), anchorText: 'WHEN case 1 is open THE SYSTEM SHALL close it.', document: { id: at.documentId, kind: 'requirements', specId: at.specId, approved: false } })
    expect([all.counts, all.nextCursor]).toEqual([{ all: 4, mine: 0 }, null])
    const mine = await waiting('editor', at, '?mine=true')
    expect([mine.items.map((i) => i.anchor), mine.counts, mine.items.every((i) => i.mine)]).toEqual([['1.2', '1.3', '1.4'], { all: 4, mine: 3 }, true])

    const seen: string[] = []
    let cursor: string | null = null
    do {
      const page: WaitingSourceQuestions = await waiting('viewer', at, `?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
      expect([page.items.length, page.counts.all]).toEqual([1, 4])
      seen.push(page.items[0]!.threadId)
      cursor = page.nextCursor
    } while (cursor)
    expect(seen).toEqual(threads.map((t) => t.id))
    // a day that there is not, which the database would answer with an error
    for (const bad of [`?cursor=${Buffer.from('["2026-02-30T00:00:00.000000Z","01a2273d-97a2-7000-9e62-918f72541c90"]').toString('base64url')}`, '?cursor=x', '?limit=0', '?limit=51', '?mine=yes', `?cursor=${Buffer.from('["2026-13-45T00:00:00.000000Z","a"]').toString('base64url')}`]) expect([bad, (await w.call(P.viewer, 'GET', orgPath(`/spec-projects/${at.projectId}/source-questions${bad}`))).status]).toEqual([bad, 400])
    for (const who of ['apart', 'outsider'] as const) expect((await w.call(P[who], 'GET', orgPath(`/spec-projects/${at.projectId}/source-questions`))).status).toBe(404)

    // answered by its owner: it is no longer there
    await reply('keeper', threads[0]!.id)
    expect((await waiting('viewer', at)).counts).toEqual({ all: 3, mine: 0 })
    // the spec was deleted: nobody waits for it
    await w.t.admin`update specs set deleted_at = now() where id = ${at.specId}`
    expect((await waiting('viewer', at)).counts.all).toBe(0)
  })

  test('reminded after 5 and after 10 working days, and never a third time; an answer ends it', async () => {
    const DAY = 86_400_000
    // Monday, 4 January 2027, 09:00 UTC
    const monday = Date.UTC(2027, 0, 4, 9)
    const at = await world()
    const second = await rest(at, await aFile(at.projectId), 2)
    const [one, two] = [await asked('commenter', at), await asked('commenter', { documentId: at.documentId, sourceId: second })]
    // the author asks themself: nobody is reminded of that
    const own = await rest(at, await aFile(at.projectId, { owner: null }), 3)
    const self = await asked('editor', { documentId: at.documentId, sourceId: own })
    await w.t.admin`update source_questions set asked_at = ${new Date(monday)} where project_id = ${at.projectId}`
    const run = async (day: number, hour = 9) => {
      await remindSourceQuestions({ ...questionRemindersEnv(w.deps), db: w.t.db, now: () => monday + day * DAY + (hour - 9) * 3_600_000 }, { batch: 1 })
      return (await notices('specs.source_questions.reminder', at)).map((x) => [x.userId === P.keeper.userId, x.payload.count])
    }
    // five working days are over at the end of the next Monday's morning, not at night
    expect(await run(6)).toEqual([])
    expect(await run(7, 5)).toEqual([])
    expect(await run(7)).toEqual([[true, 2]])
    expect((await notices('specs.source_questions.reminder', at))[0]!.payload).toEqual({ projectId: at.projectId, projectKey: at.key, count: 2 })
    expect((await waiting('viewer', at)).items.map((i) => i.reminders)).toEqual([1, 1, 0])
    expect(await run(8)).toHaveLength(1)
    await reply('keeper', one.id)
    expect((await run(14)).slice(1)).toEqual([[true, 1]])
    expect(await run(15)).toHaveLength(2)
    expect(await run(60)).toHaveLength(2)
    expect((await waiting('viewer', at)).items.map((i) => [i.threadId, i.reminders])).toEqual([[two.id, 2], [self.id, 0]])
  })

  test('nobody is reminded who may not answer here any more, of a question that was resolved, or while the switch is off', async () => {
    const DAY = 86_400_000
    const at = await world()
    const thread = await asked('commenter', at)
    const later = (days: number) => remindSourceQuestions({ ...questionRemindersEnv(w.deps), db: w.t.db, now: () => Math.floor(w.clock.now / DAY) * DAY + days * DAY + 9 * 3_600_000 })
    const told = async () => (await notices('specs.source_questions.reminder', at)).length
    isOn = false
    await later(10)
    expect(await told()).toBe(0)
    isOn = true
    await inA((tx) => removeMember(tx, sctx, person(P.owner), at.projectId, P.keeper.userId))
    await later(10)
    expect(await told()).toBe(0)
    await inA((tx) => putMember(tx, sctx, person(P.owner), at.projectId, P.keeper.userId, 'commenter'))
    await w.call(P.editor, 'POST', orgPath(`/comment-threads/${thread.id}/resolve`))
    await later(11)
    expect(await told()).toBe(0)
    await w.call(P.editor, 'POST', orgPath(`/comment-threads/${thread.id}/reopen`))
    await later(12)
    expect(await told()).toBe(1)
  })
})

describe('who left, who was shown it, and the switch', () => {
  test('the person who was asked left the organisation: the question may be asked again, and goes to somebody who is here', async () => {
    const leaving = await w.signIn(`sq-leaving-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, leaving, 'editor')
    const at = await world({ owner: null })
    await inA((tx) => putMember(tx, sctx, person(P.owner), at.projectId, leaving.userId, 'commenter'))
    await w.t.admin`update knowledge_files set owner_user_id = ${leaving.userId} where id = ${at.fileId}`
    const first = await asked('commenter', at)
    expect(first.question!.to!.userId).toBe(leaving.userId)
    await w.t.admin`delete from memberships where org_id = ${A} and user_id = ${leaving.userId}`
    expect(await goesTo('commenter', at)).toMatchObject({ to: { userId: P.editor.userId }, reason: 'no_owner', open: null })
    expect((await asked('commenter', at)).question!.to!.userId).toBe(P.editor.userId)
    expect((await waiting('viewer', at)).counts.all).toBe(2)
  })

  test('off, every route says so and the thread is an ordinary one; on again, it is there', async () => {
    const at = await world()
    const thread = await asked('commenter', at)
    const answer = await reply('keeper', thread.id)
    isOn = false
    const calls: Array<[Who, 'GET' | 'POST', string, unknown?]> = [
      ['commenter', 'GET', questionPath(at)],
      ['commenter', 'POST', questionPath(at), { question: QUESTION }],
      ['viewer', 'GET', orgPath(`/spec-projects/${at.projectId}/source-questions`)],
      ['editor', 'POST', orgPath(`/comments/${answer}/source`)],
    ]
    for (const [who, method, path, body] of calls) {
      const res = await w.call(P[who], method, path, body)
      expect([path, res.status, res.body.error.code]).toEqual([path, 403, 'feature_disabled'])
    }
    expect((await threadOf(P.viewer, at, thread.id)).question).toBeUndefined()
    isOn = true
    expect((await threadOf(P.viewer, at, thread.id)).question!.sourceId).toBe(at.sourceId)
    expect((await use('editor', answer)).status).toBe(201)
  })
})
