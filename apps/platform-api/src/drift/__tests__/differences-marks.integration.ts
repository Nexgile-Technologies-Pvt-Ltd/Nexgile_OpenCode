/**
 * DFT-2 on PostgreSQL, with SPC-02's live documents and the fake GitHub: the mark of a difference on each document that it is about, as people
 * read it through the API. When there is one and when it is resolved, what it says and what it never says, one for each passage
 * however often it is asked for, who wrote it, and what becomes of it when its words, its document or its person went. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createDb, type Db } from '@nexgile/db'
import { ProjectFindingCounts, SpecCommentThread, SpecCommentThreadList } from '@nexgile/platform-client'
import { guestRows } from '../../../test/helpers/guests.ts'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../../specs/collab/index.ts'
import { commentsEnv } from '../../specs/comments.ts'
import { recordDifferences, settlePullRequest } from '../differences/index.ts'
import { keepMarks, type MarksEnv } from '../differences/marks.ts'
import { DIFFERENCES_MARKS_JOB } from '../differences/queue.ts'
import { A, app, basket, byAutomation, byPullRequest, code, CODE, decide, deps, design, DESIGN, env, git, headOf, log, nextTest, on, one, org, P, path, pr, push, record, reopen, requirement, REQUIREMENTS, run, scene, startWorld, stopWorld, w, type Scene } from './differences-world.ts'

setDefaultTimeout(60_000)

let service: CollabService
let collabDb: Db
let marks: MarksEnv

beforeAll(async () => {
  await startWorld('dfm')
  collabDb = await createDb({ url: w.t.url, env: 'test', poolMax: 8, acquireTimeoutMs: 3000, statementTimeoutMs: 5000 })
  service = await startCollab({
    db: collabDb,
    config: { ...deps.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: deps.logger,
    authenticator: deps.authenticator,
    audit: deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: deps.flags,
  })
  marks = { differences: env, comments: commentsEnv(deps), publicUrl: deps.config.publicUrl }
}, 120_000)
afterAll(async () => {
  await service?.close()
  await collabDb?.close()
  await stopWorld()
}, 60_000)
beforeEach(async () => {
  await nextTest()
  await w.t.admin`delete from notifications where org_id = ${A}`
})

/** Runs what the changes of the differences queued. */
const marked = async () => expect((await run(DIFFERENCES_MARKS_JOB)).filter(Boolean)).toEqual([])
type Doc = 'requirements' | 'design'
const threads = async (s: Scene, on: Doc, who: Person = P.viewer, status = 'all') => {
  const res = await app.call(who, 'GET', `${org()}/documents/${s[on]}/comment-threads?status=${status}`)
  expect(res.status).toBe(200)
  return SpecCommentThreadList.parse(res.body).items
}
const both = async (s: Scene) => [...(await threads(s, 'requirements')), ...(await threads(s, 'design'))]
const findings = async (s: Scene) => ProjectFindingCounts.parse((await app.call(P.viewer, 'GET', `${org()}/spec-projects/${s.projectId}/comment-counts`)).body).total.differs
const url = (s: Scene, number = 1) => `${deps.config.publicUrl}/o/${orgSlug}/specs/${keyOf(s)}/differences/${number}`
let orgSlug = ''
const keys = new Map<string, string>()
const keyOf = (s: Scene) => keys.get(s.projectId)!
/** A project with documents that the co-editing service has. */
async function live(o: Parameters<typeof scene>[0] = {}): Promise<Scene> {
  const s = await scene({ live: true, ...o })
  const [row] = (await w.t.admin`select o.slug, p.key from spec_projects p join organizations o on o.id = p.org_id where p.id = ${s.projectId}`) as Array<{ slug: string; key: string }>
  orgSlug = row!.slug
  keys.set(s.projectId, row!.key)
  return s
}
/** The plan's example, found after the merge and marked. */
async function withMarks(o: Parameters<typeof scene>[0] = {}): Promise<Scene> {
  const s = await live(o)
  expect(await record(s, byAutomation(s), basket(s))).toMatchObject([{ is: 'new', number: 1 }])
  await marked()
  return s
}
const says = (t: { comments: Array<{ body: string }> }) => t.comments.map((c) => c.body)
/** Changes a live document as somebody types in it, and waits until its text is stored. */
async function type(documentId: string, change: (markdown: string) => string): Promise<void> {
  const revision = async () => ((await w.t.admin`select revision::int as r from spec_documents where id = ${documentId}`) as Array<{ r: number }>)[0]!.r
  const before = await revision()
  await applyServerChange(A, documentId, { kind: 'api', actorUserId: P.editor.userId, ref: 'dft-2-test' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, change(adapter.toMarkdown(doc, kind)), kind, 'dft-2-test'))
  for (let i = 0; i < 100 && (await revision()) === before; i++) await Bun.sleep(50)
  expect(await revision()).toBeGreaterThan(before)
}

describe('a mark on each document', () => {
  test('the passage, what the code says, the question, the link, and the code as its other place', async () => {
    const s = await withMarks()
    const short = s.commit.slice(0, 7)
    const [onRequirement, ...restOfRequirements] = await threads(s, 'requirements')
    const [onDesign, ...restOfDesign] = await threads(s, 'design')
    expect([restOfRequirements, restOfDesign]).toEqual([[], []])
    const body = `The code says something else: \`60 days\`.\n\n[Difference 1](${url(s)}): How long is a basket kept?\n\nSource: commit ${short}, ${s.file}`
    for (const t of [onRequirement!, onDesign!]) {
      expect(t).toMatchObject({ kind: 'differs', status: 'open', byAgent: false, offer: null, difference: { projectKey: keyOf(s), number: 1, state: 'open' }, orphanedAt: null })
      expect(t.other).toMatchObject({ readable: true, type: 'code', name: 'clear-baskets.ts', code: { repository: 'octo-org/shop', path: s.file, line: 6, endLine: 6 } })
      expect(t.comments).toMatchObject([{ body, source: 'automation', authorUserId: P.owner.userId, mentions: [] }])
    }
    expect(onRequirement!.anchor).toMatchObject({ type: 'range', quote: { exact: 'The shop SHALL keep a saved basket for 90 days.' } })
    expect(onDesign!.anchor).toMatchObject({ type: 'range', quote: { exact: 'It deletes baskets that nobody opened for 90 days.' } })
    expect(await findings(s)).toBe(2)
    // nobody hears of a mark: the difference tells whom it waits for
    expect(await w.t.admin`select type from notifications where org_id = ${A} and type like 'specs.comment.%'`).toHaveLength(0)
  })

  test('not before the merge of its pull request, and not when that is closed without a merge', async () => {
    const s = await live()
    await record(s, byPullRequest(s, { merged: false }), basket(s))
    await marked()
    expect(await both(s)).toEqual([])
    await settlePullRequest(env, A, s.projectId, { ...pr(s, 214, false), mergedAt: null })
    await marked()
    expect(await both(s)).toEqual([])
    await settlePullRequest(env, A, s.projectId, { ...pr(s, 214, false), mergedAt: null, isOpen: true })
    await marked()
    expect(await both(s)).toEqual([])
    await settlePullRequest(env, A, s.projectId, pr(s))
    await marked()
    expect((await both(s)).map((t) => t.status)).toEqual(['open', 'open'])
  })

  test('two documents that say different things, without any code: each names the other', async () => {
    const s = await live({ markdown: { requirements: REQUIREMENTS('60 days'), design: DESIGN() } })
    await record(s, byAutomation(s), { ...basket(s), code: [], passages: [requirement(s, '2.2', { value: '60 days' }), design(s)] })
    await marked()
    const [r] = await threads(s, 'requirements')
    const [d] = await threads(s, 'design')
    expect(says(r!)).toEqual([`The design says something else.\n\n[Difference 1](${url(s)}): How long is a basket kept?`])
    expect(says(d!)).toEqual([`The requirement says something else.\n\n[Difference 1](${url(s)}): How long is a basket kept?`])
    expect(r!.other).toMatchObject({ type: 'document', readable: true, document: { id: s.design }, quote: 'It deletes baskets that nobody opened for 90 days.' })
    expect(d!.other).toMatchObject({ type: 'document', readable: true, document: { id: s.requirements }, quote: 'The shop SHALL keep a saved basket for 60 days.' })
  })

  test('the requirement, the design and the code all differ; a document that agrees with the code is told of the other one only', async () => {
    const s = await live({ markdown: { requirements: REQUIREMENTS(), design: DESIGN('60 days') } })
    await record(s, byAutomation(s), basket(s, { passages: [requirement(s), design(s, { says: 'It deletes baskets that nobody opened for 60 days.', value: '60 days' })] }))
    await marked()
    expect(says((await threads(s, 'requirements'))[0]!)[0]).toStartWith('The code and the design say something else (the code: `60 days`).\n\n[Difference 1](')
    expect(says((await threads(s, 'design'))[0]!)[0]).toBe(`The requirement says something else.\n\n[Difference 1](${url(s)}): How long is a basket kept?`)
  })

  test('a passage that another check adds later gets its own', async () => {
    const s = await live()
    await record(s, byAutomation(s), basket(s, { passages: [requirement(s)] }))
    await marked()
    expect([(await threads(s, 'requirements')).length, (await threads(s, 'design')).length]).toEqual([1, 0])
    await record(s, byAutomation(s), basket(s))
    await marked()
    expect([(await threads(s, 'requirements')).length, (await threads(s, 'design')).length]).toEqual([1, 1])
  })

  test('a document that says nothing about it has none', async () => {
    const s = await live()
    await record(s, byAutomation(s), basket(s, { passages: [requirement(s), design(s, { anchor: 'Overview', says: null, value: null })] }))
    await marked()
    expect([(await threads(s, 'requirements')).length, (await threads(s, 'design')).length]).toEqual([1, 0])
  })
})

describe('it goes with the difference', () => {
  test('the document is right: resolved in the name of who decided, and open again when somebody takes that back', async () => {
    const s = await withMarks()
    expect((await decide(s, P.admin, { answer: 'code_wrong' })).status).toBe(200)
    await marked()
    for (const t of await both(s)) {
      expect(t).toMatchObject({ status: 'resolved', resolvedBy: P.admin.userId, difference: { projectKey: keyOf(s), number: 1, state: 'code_wrong' } })
      expect(t.comments).toMatchObject([{}, { body: 'This document is right, and the code has to change.', authorUserId: P.admin.userId, source: 'person' }])
    }
    expect(await findings(s)).toBe(0)
    expect((await reopen(s, P.admin)).status).toBe(200)
    await marked()
    for (const t of await both(s)) {
      expect(t).toMatchObject({ status: 'open', difference: { projectKey: keyOf(s), number: 1, state: 'open' } })
      expect(says(t).slice(1)).toEqual(['This document is right, and the code has to change.', 'The sides say different things again.'])
    }
    expect(await w.t.admin`select type from notifications where org_id = ${A} and type like 'specs.comment.%'`).toHaveLength(0)
  })

  test('no difference: resolved without the reason, which stands with the difference', async () => {
    const s = await withMarks()
    expect((await decide(s, P.admin, { answer: 'not_a_difference', reason: 'only the example of the job' })).status).toBe(200)
    await marked()
    for (const t of await both(s)) expect([t.status, says(t)[1]]).toEqual(['resolved', 'This is no difference: both are fine as they are.'])
  })

  test('the documents are wrong: it stays until the text is changed; somebody is asked: it stays too', async () => {
    const s = await withMarks()
    expect((await decide(s, P.admin, { answer: 'asked', userId: P.editor.userId })).status).toBe(200)
    expect((await decide(s, P.editor, { answer: 'text_wrong' })).status).toBe(200)
    await marked()
    for (const t of await both(s)) expect([t.status, t.comments.length, t.difference]).toEqual(['open', 1, { projectKey: keyOf(s), number: 1, state: 'text_wrong' }])
    await type(s.requirements, (md) => md.replace('keep a saved basket for 90 days', 'keep a saved basket for 60 days'))
    await type(s.design, (md) => md.replace('90 days', '60 days'))
    expect((await one(s)).state).toBe('gone')
    await marked()
    for (const t of await both(s)) expect([t.status, says(t)[1], t.comments[1]!.source, t.resolvedBy]).toEqual(['resolved', 'Both sides say the same now.', 'automation', P.owner.userId])
  })

  test('a person says which document is right: its mark is resolved with that, by them, and the other one stays until its text is changed', async () => {
    const s = await live({ markdown: { requirements: REQUIREMENTS('60 days'), design: DESIGN() } })
    await record(s, byAutomation(s), { ...basket(s), code: [], passages: [requirement(s, '2.2', { value: '60 days' }), design(s)] })
    await marked()
    expect((await decide(s, P.editor, { answer: 'text_wrong', right: 1 })).status).toBe(200)
    await marked()
    const [r] = await threads(s, 'requirements')
    expect([r!.status, says(r!)[1], r!.comments[1]!.source, r!.resolvedBy]).toEqual(['resolved', 'This document is right, and another one has to change.', 'person', P.editor.userId])
    expect((await threads(s, 'design')).map((t) => [t.status, t.comments.length])).toEqual([['open', 1]])
    expect(await findings(s)).toBe(1)
    // taken back: both may have to change again
    expect((await reopen(s, P.editor)).status).toBe(200)
    await marked()
    expect((await both(s)).map((t) => t.status)).toEqual(['open', 'open'])
    expect((await decide(s, P.editor, { answer: 'text_wrong', right: 1 })).status).toBe(200)
    await marked()
    await type(s.design, (md) => md.replace('90 days', '60 days'))
    expect((await one(s)).state).toBe('gone')
    await marked()
    expect((await both(s)).map((t) => t.status)).toEqual(['resolved', 'resolved'])
  })

  test('three things are said and the code is wrong: only the document that says what the right side says is settled', async () => {
    const s = await live({ markdown: { requirements: REQUIREMENTS(), design: DESIGN('30 days') } })
    await record(s, byAutomation(s), basket(s, { passages: [requirement(s), design(s, { says: 'It deletes baskets that nobody opened for 30 days.', value: '30 days' })] }))
    await marked()
    expect((await decide(s, P.admin, { answer: 'code_wrong', right: 1 })).status).toBe(200)
    await marked()
    expect((await threads(s, 'requirements')).map((t) => [t.status, says(t)[1]])).toEqual([['resolved', 'This document is right, and the code has to change.']])
    expect((await threads(s, 'design')).map((t) => [t.status, t.comments.length])).toEqual([['open', 1]])
    // QAL-2: the comment that stays says that its own words have to change too
    const said = { projectKey: keyOf(s), number: 1, state: 'code_wrong' as const }
    expect((await threads(s, 'requirements')).map((t) => t.difference)).toEqual([said])
    expect((await threads(s, 'design')).map((t) => t.difference)).toEqual([{ ...said, hasToChange: true }])
  })

  test('the code is right and one document says the same: only the other one stays', async () => {
    const s = await live({ markdown: { requirements: REQUIREMENTS(), design: DESIGN('60 days') } })
    await record(s, byAutomation(s), basket(s, { passages: [requirement(s), design(s, { says: 'It deletes baskets that nobody opened for 60 days.', value: '60 days' })] }))
    await marked()
    expect((await decide(s, P.admin, { answer: 'text_wrong', right: 3 })).status).toBe(200)
    await marked()
    expect((await threads(s, 'requirements')).map((t) => t.status)).toEqual(['open'])
    expect((await threads(s, 'design')).map((t) => [t.status, says(t)[1]])).toEqual([['resolved', 'This document is right, and another one has to change.']])
  })

  test('the code is put right by a push: resolved; the change is taken back: open again', async () => {
    const s = await withMarks()
    await push(s, { [s.file]: CODE(90) })
    await marked()
    expect((await both(s)).map((t) => [t.status, t.difference?.state])).toEqual([['resolved', 'gone'], ['resolved', 'gone']])
    await push(s, { [s.file]: CODE(60) })
    await marked()
    expect((await both(s)).map((t) => [t.status, t.difference?.state])).toEqual([['open', 'open'], ['open', 'open']])
  })

  test('the passage was deleted while the rest still differs: that one is resolved, the other stays', async () => {
    const s = await withMarks()
    await type(s.design, (md) => md.replace(/\nThe job clear-baskets runs every night\.[^\n]*\n/, '\n').replace('## Clean-up of baskets\n', ''))
    expect((await one(s)).places.map((p) => p.gone)).toEqual([false, true, false])
    await marked()
    expect((await threads(s, 'requirements')).map((t) => t.status)).toEqual(['open'])
    expect((await threads(s, 'design')).map((t) => [t.status, says(t)[1]])).toEqual([['resolved', 'This passage is no longer there.']])
  })

  test('a person resolves the comment by hand: nothing opens it but the difference that is opened again', async () => {
    const s = await withMarks()
    const [r] = await threads(s, 'requirements')
    expect((await app.call(P.editor, 'POST', `${org()}/comment-threads/${r!.id}/resolve`, {})).status).toBe(200)
    expect((await one(s)).state).toBe('open')
    expect((await decide(s, P.admin, { answer: 'text_wrong' })).status).toBe(200)
    await marked()
    expect((await threads(s, 'requirements')).map((t) => [t.status, t.comments.length])).toEqual([['resolved', 1]])
    expect((await reopen(s, P.admin)).status).toBe(200)
    await marked()
    expect((await threads(s, 'requirements')).map((t) => t.status)).toEqual(['open'])
  })

  test('the code changes again and still differs: the same comment says what it says now, where it stands now, and nobody is told', async () => {
    const s = await withMarks()
    const before = await both(s)
    const after = await push(s, { [s.file]: CODE(45, 3) })
    await marked()
    const now = await both(s)
    expect(now.map((t) => t.id)).toEqual(before.map((t) => t.id))
    for (const t of now) {
      expect(t).toMatchObject({ status: 'open', other: { type: 'code', code: { path: s.file, line: 9, endLine: 9 } } })
      expect(t.comments).toMatchObject([{ body: `The code says something else: \`45 days\`.\n\n[Difference 1](${url(s)}): How long is a basket kept?\n\nSource: commit ${after.slice(0, 7)}, ${s.file}`, editedAt: null }])
    }
    expect(await w.t.admin`select type from notifications where org_id = ${A} and type like 'specs.comment.%'`).toHaveLength(0)
    // other lines alone: only its place; another file of the push, or only another commit: nothing at all
    await push(s, { [s.file]: CODE(45, 5) })
    await marked()
    expect((await threads(s, 'design'))[0]).toMatchObject({ comments: [{ body: now[1]!.comments[0]!.body.replace(after.slice(0, 7), headOf(s.host)!.slice(0, 7)) }], other: { code: { line: 11 } } })
    await push(s, { [`${s.dir}/other.ts`]: 'export {}\n' })
    const id = ((await w.t.admin`select id from drift_differences where project_id = ${s.projectId}`) as Array<{ id: string }>)[0]!.id
    expect(await keepMarks(marks, A, id)).toEqual({ written: 0, renewed: 0, resolved: 0, reopened: 0 })
  })

  test('gone, and back with another number: opened again, with what the code says now', async () => {
    const s = await withMarks()
    await push(s, { [s.file]: CODE(90) })
    await marked()
    await push(s, { [s.file]: CODE(30) })
    await marked()
    for (const t of await both(s)) expect([t.status, says(t)[0]!.split('\n')[0], t.comments.length]).toEqual(['open', 'The code says something else: `30 days`.', 3])
  })

  test('one document is changed to what the code says, the other is not: each mark names who says something else now', async () => {
    const s = await withMarks()
    await type(s.requirements, (md) => md.replace('keep a saved basket for 90 days', 'keep a saved basket for 60 days'))
    expect((await one(s)).state).toBe('open')
    await marked()
    expect(says((await threads(s, 'requirements'))[0]!)[0]).toBe(`The design says something else.\n\n[Difference 1](${url(s)}): How long is a basket kept?`)
    expect((await threads(s, 'requirements'))[0]!.other).toMatchObject({ type: 'document', document: { id: s.design } })
    expect(says((await threads(s, 'design'))[0]!)[0]).toStartWith('The code and the requirement say something else (the code: `60 days`).')
  })

  test('the code cannot be found any more: the words from before stand; found by nobody before the mark was written, it says so without its lines', async () => {
    const s = await withMarks()
    const before = (await both(s)).map((t) => says(t))
    await push(s, { [s.file]: "import { db } from '../db'\n\nexport const nothing = db\n" })
    expect((await one(s)).places.map((p) => p.gone)).toEqual([false, false, true])
    await marked()
    expect((await both(s)).map((t) => [t.status, says(t)])).toEqual(before.map((words) => ['open', words]))
    const late = await live()
    await record(late, byAutomation(late), basket(late))
    await push(late, { [late.file]: "import { db } from '../db'\n\nexport const nothing = db\n" })
    await marked()
    for (const t of await both(late)) expect(says(t)[0]).toStartWith('The code says something else: `60 days`.')
  })

  test('a mark that a person wrote anew or deleted is left as it is', async () => {
    const s = await withMarks()
    const [onRequirement, onDesign] = [(await threads(s, 'requirements'))[0]!, (await threads(s, 'design'))[0]!]
    expect((await app.call(P.owner, 'PATCH', `${org()}/comments/${onRequirement.comments[0]!.id}`, { body: 'Ask Kim first.' })).status).toBe(200)
    expect((await app.call(P.owner, 'DELETE', `${org()}/comments/${onDesign.comments[0]!.id}`)).status).toBeLessThan(300)
    await push(s, { [s.file]: CODE(45) })
    await marked()
    expect((await both(s)).map((t) => [t.status, says(t)])).toEqual([['open', ['Ask Kim first.']], ['open', ['']]])
  })

  test('two differences on one sentence have a mark each; one that turns out to be the other gives its own up', async () => {
    const s = await live()
    await record(s, byAutomation(s), basket(s))
    await push(s, { [`${s.dir}/remind.ts`]: "import { mail } from '../mail'\n\nexport const REMIND_AFTER_DAYS = 30\n" })
    const remind = code(s, { path: `${s.dir}/remind.ts`, commit: headOf(s.host)!, lineFrom: 3, value: '30 days' })
    await record(s, byAutomation(s), basket(s, { question: 'When is a shopper reminded?', passages: [requirement(s)], code: [remind] }))
    await marked()
    const open = await threads(s, 'requirements')
    expect(open.map((t) => t.difference?.number).sort()).toEqual([1, 2])
    expect(new Set(open.map((t) => says(t)[0])).size).toBe(2)
  })
})

describe('what it never does', () => {
  test('twice, and at the same moment: one thread for each passage', async () => {
    const s = await live()
    const [d] = await record(s, byAutomation(s), basket(s))
    const id = 'id' in d! ? d.id : ''
    const out = await Promise.all([1, 2, 3].map(() => keepMarks(marks, A, id)))
    expect(out.reduce((n, o) => n + o.written, 0)).toBe(2)
    expect(await keepMarks(marks, A, id)).toEqual({ written: 0, renewed: 0, resolved: 0, reopened: 0 })
    await marked()
    expect(await both(s)).toHaveLength(2)
  })

  test('it shows no code where people see code by their own access, and nothing to somebody who may not open the project', async () => {
    await w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access, updated_at) values (${A}, true, now()) on conflict (org_id) do update set agent_reads_person_access = true`
    try {
      const s = await withMarks()
      for (const t of await both(s)) {
        expect(says(t)).toEqual([`The code says something else.\n\n[Difference 1](${url(s)}): How long is a basket kept?`])
        expect(t.other).toBeNull()
      }
      const refused = await app.call(P.outsider, 'GET', `${org()}/documents/${s.design}/comment-threads`)
      expect([403, 404]).toContain(refused.status)
    } finally {
      await w.t.admin`update org_git_settings set agent_reads_person_access = false where org_id = ${A}`
    }
  })

  test('nor where somebody has a role on a part of the project only, who reads the comments of that part', async () => {
    const s = await live()
    await w.t.admin`insert into spec_project_area_members (org_id, project_id, user_id, role, created_at, updated_at) values (${A}, ${s.projectId}, ${P.admin.userId}, 'commenter', now(), now())`
    await record(s, byAutomation(s), basket(s))
    await marked()
    const marks = await both(s)
    expect(marks.map((t) => [says(t), t.other])).toEqual(marks.map(() => [[`The code says something else.\n\n[Difference 1](${url(s)}): How long is a basket kept?`], null]))
    expect(marks).toHaveLength(2)
  })

  test("signs of Markdown, a mention or a link in the agent's question are words", async () => {
    const s = await live()
    const question = `**Now** @[Olivia](user:${P.owner.userId}) [here](https://evil.test) <b>\`x\`</b>?`
    await record(s, byAutomation(s), basket(s, { question }))
    await marked()
    const [t] = await threads(s, 'requirements')
    expect(t!.comments[0]!.mentions).toEqual([])
    expect(says(t!)[0]).toContain(String.raw`\*\*Now\*\* @\[Olivia\](user:`)
    expect(says(t!)[0]).toContain('\\[here\\](https://evil.test) \\<b\\>\\`x\\`')
  })

  test('a document that a guest may open: members read the mark, the guest does not; shown to guests, one of the document reads its words and nothing of the difference', async () => {
    const s = await live()
    const at = Date.now()
    const ofDocument = await w.signIn(`dfm-guest-${at}@shop.test`)
    const ofProject = await w.signIn(`dfm-guest-all-${at}@shop.test`)
    const of = (guest: Person) => ({ orgId: A, projectId: s.projectId, email: guest.email, userId: guest.userId, by: P.owner.userId, now: w.clock.now })
    await guestRows(w.t.admin, { ...of(ofDocument), documentId: s.requirements })
    await guestRows(w.t.admin, of(ofProject))
    await record(s, byAutomation(s), basket(s))
    await marked()
    const [t] = await threads(s, 'requirements')
    expect(t).toMatchObject({ membersOnly: true, difference: { projectKey: keyOf(s), number: 1 } })
    for (const guest of [ofDocument, ofProject]) expect(await threads(s, 'requirements', guest)).toEqual([])
    expect((await app.call(P.editor, 'PUT', `${org()}/comment-threads/${t!.id}/audience`, { membersOnly: false })).status).toBe(200)
    const difference = async (guest: Person) => (await app.call(guest, 'GET', `${org()}/spec-projects/${s.projectId}/differences/1`)).status
    const [ofIt] = await threads(s, 'requirements', ofDocument)
    expect([ofIt!.id, 'difference' in ofIt!, await difference(ofDocument)]).toEqual([t!.id, false, 404])
    // a guest of the whole project opens its differences too
    expect((await threads(s, 'requirements', ofProject))[0]!.difference).toEqual({ projectKey: keyOf(s), number: 1, state: 'open' })
    expect(await difference(ofProject)).toBe(200)
    expect((await threads(s, 'requirements', ofDocument))[0]!.other).toEqual({ readable: false, type: 'code' })
    expect((await threads(s, 'requirements'))[0]!.difference).toEqual({ projectKey: keyOf(s), number: 1, state: 'open' })
  })

  test('somebody with whom only the document is shared reads the comment, without the difference and where the code is', async () => {
    const s = await withMarks()
    await w.t.admin`update spec_projects set visibility = 'private' where id = ${s.projectId}`
    await w.t.admin`delete from spec_project_members where project_id = ${s.projectId} and user_id = ${P.viewer.userId}`
    expect((await app.call(P.viewer, 'GET', `${org()}/documents/${s.design}/comment-threads`)).status).toBe(404)
    await w.t.admin`insert into spec_document_shares (org_id, project_id, document_id, user_id, role, shared_by) values (${A}, ${s.projectId}, ${s.design}, ${P.viewer.userId}, 'viewer', ${P.owner.userId})`
    const [t] = await threads(s, 'design')
    expect([t!.kind, 'difference' in t!, t!.other]).toEqual(['differs', false, { readable: false, type: 'code' }])
    expect((await threads(s, 'design', P.owner))[0]!.difference).toEqual({ projectKey: keyOf(s), number: 1, state: 'open' })
  })

  test('the kill switch off: no mark is written, and one that has nothing to say any more is resolved; a project that was archived is left alone', async () => {
    const before = await withMarks()
    const s = await live()
    await record(s, byAutomation(s), basket(s))
    on.differences = false
    await type(before.requirements, (md) => md.replace('keep a saved basket for 90 days', 'keep a saved basket for 60 days'))
    await type(before.design, (md) => md.replace('90 days', '60 days'))
    const idOf = async (of: Scene) => ((await w.t.admin`select id from drift_differences where project_id = ${of.projectId}`) as Array<{ id: string }>)[0]!.id
    expect(await keepMarks(marks, A, await idOf(s))).toEqual({ written: 0, renewed: 0, resolved: 0, reopened: 0 })
    expect(await both(s)).toEqual([])
    expect(await keepMarks(marks, A, await idOf(before))).toEqual({ written: 0, renewed: 0, resolved: 2, reopened: 0 })
    expect((await both(before)).map((t) => t.status)).toEqual(['resolved', 'resolved'])
    on.differences = true
    await w.t.admin`update spec_projects set archived_at = now() where id = ${s.projectId}`
    expect(await keepMarks(marks, A, await idOf(s))).toEqual({ written: 0, renewed: 0, resolved: 0, reopened: 0 })
    expect(await keepMarks(marks, A, Bun.randomUUIDv7())).toEqual({ written: 0, renewed: 0, resolved: 0, reopened: 0 })
  })
})

describe('its place and its person', () => {
  test('the words stand twice in the document: the mark is on the whole criterion', async () => {
    const s = await live()
    await record(s, byAutomation(s), basket(s, { passages: [requirement(s, '2.2', { says: 'a saved basket' })] }))
    await marked()
    expect((await threads(s, 'requirements'))[0]!.anchor).toMatchObject({ type: 'range', quote: { exact: 'The shop SHALL keep a saved basket for 90 days.' } })
  })

  test('the words changed before the mark was written: it is on the document', async () => {
    const s = await live()
    await record(s, byAutomation(s), basket(s, { passages: [design(s)] }))
    await w.t.admin`update drift_difference_places set says = 'Words that nobody finds any more.', anchor_text = 'Not there either' where org_id = ${A} and document_id = ${s.design}`
    await marked()
    expect((await threads(s, 'design')).map((t) => [t.anchor.type, t.status])).toEqual([['document', 'open']])
  })

  test('the automation of a person writes in their name; without them who looks after it; without anybody an Admin', async () => {
    const author = async (s: Scene) => (await threads(s, 'design', P.owner))[0]!.comments[0]!.authorUserId
    const first = await live()
    await recordDifferences(env, A, first.projectId, byAutomation(first), [basket(first)], { source: 'automation', actorUserId: P.editor.userId })
    await marked()
    expect(await author(first)).toBe(P.editor.userId)
    // the person left the project before it was written
    const second = await live()
    await recordDifferences(env, A, second.projectId, byAutomation(second), [basket(second)], { source: 'automation', actorUserId: P.outsider.userId })
    await w.t.admin`update drift_differences set responsible_user_id = ${P.admin.userId} where project_id = ${second.projectId}`
    await marked()
    expect(await author(second)).toBe(P.admin.userId)
    const third = await live()
    await record(third, byAutomation(third), basket(third))
    await w.t.admin`update drift_differences set responsible_user_id = null where project_id = ${third.projectId}`
    await marked()
    expect(await author(third)).toBe(P.owner.userId)
  })

  test('a document that takes no more comments, and one that was deleted, keep no other from its mark', async () => {
    const s = await live()
    await record(s, byAutomation(s), basket(s))
    await w.t.admin`
      insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, status, created_by, created_at, updated_at)
      select gen_random_uuid(), ${A}, ${s.projectId}, ${s.requirements}, '{"type":"document"}'::jsonb, 'open', ${P.owner.userId}, now(), now() from generate_series(1, 2000)`
    await marked()
    expect((await threads(s, 'design')).map((t) => t.status)).toEqual(['open'])
    expect(log.lines.join('\n')).toContain('"error_code":"limit_reached"')
    const other = await live()
    await record(other, byAutomation(other), basket(other))
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${other.requirements}`
    await marked()
    expect((await threads(other, 'design')).map((t) => t.status)).toEqual(['open'])
    // the document of a mark that is there goes for good: the mark goes with it
    const third = await withMarks()
    await w.t.admin`delete from spec_comment_threads where document_id = ${third.design}`
    const left = (await w.t.admin`select kind, thread_id is not null as marked from drift_difference_places where project_id = ${third.projectId} order by position`) as unknown[]
    expect(left).toEqual([{ kind: 'requirement', marked: true }, { kind: 'design', marked: false }, { kind: 'code', marked: false }])
  })

  test('the difference of a comment is told to people of the project, one by one and in the list', async () => {
    const s = await withMarks()
    const [t] = await threads(s, 'design')
    const reply = await app.call(P.commenter, 'POST', `${org()}/comment-threads/${t!.id}/comments`, { body: 'I ask the shop.' })
    expect(reply.status).toBeLessThan(300)
    expect(SpecCommentThread.parse(reply.body)).toMatchObject({ difference: { projectKey: keyOf(s), number: 1, state: 'open' }, kind: 'differs' })
    const plain = await app.call(P.commenter, 'POST', `${org()}/documents/${s.design}/comment-threads`, { anchor: { type: 'document' }, body: 'Another thing.' })
    expect('difference' in plain.body).toBe(false)
    expect(git.github).toBeTruthy()
    expect(path(s)).toContain(s.projectId)
  })
})
