/**
 * DFT-4 on PostgreSQL, through the routes, with live documents and a scripted agent: what follows when a requirement is right and both the code
 * and other documents say the old thing (QAL-2). The bug is for the code; the documents get suggestions beside it, and the difference
 * ends when all of them say the same. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { TestCase, WorkItemDetail } from '@nexgile/platform-client'
import { answeredOrWaiting } from '../../../test/helpers/at-once.ts'
import { configureAgentJobs } from '../../specs/agent-jobs/service.ts'
import { applyServerChange } from '../../specs/collab/index.ts'
import { A, app, basket, byPullRequest, code, CODE, decide, design, failure, nextTest, one, org, P, path, push, record, reopen, requirement, scene, w, type Diff, type Scene } from './differences-world.ts'
import { agent, agentWorks, answered, follows, jobsEnv, later, placeIn, placesIn, settleSuggestion, startWorkWorld, stopWorkWorld, stored, suggestions, textOf, type Script } from './differences-work-world.ts'

setDefaultTimeout(60_000)

beforeAll(() => startWorkWorld('dfb'), 120_000)
afterAll(stopWorkWorld, 60_000)
beforeEach(() => nextTest())

/** A meeting decided 60 days, and 2.2 says so. 2.3, the design, the test and the code still say 90. */
const REQ = `# Requirements

## Requirement 2: Saved basket

### Acceptance criteria

2.1 WHEN a shopper leaves THEN the shop SHALL keep the basket.
2.2 The shop SHALL keep a saved basket for 60 days.
2.3 WHEN a saved basket is older than ninety days THEN the shop SHALL say so before it deletes the basket.
`
const DES = `# Design

## Clean-up of baskets

The job clear-baskets runs every night. It deletes baskets that nobody opened for 90 days.
`
const SAYS = 'The shop SHALL keep a saved basket for 60 days.'
const found = (s: Scene) => basket(s, { passages: [requirement(s, '2.2', { value: '60 days', says: SAYS }), design(s)], code: [code(s, { value: '90 days' })], opinion: { side: 'code', reason: 'The handbook says 90 days.' } })

async function decided(o: { texts?: 'agree' } = {}): Promise<Scene> {
  const s = await scene({ live: true, markdown: { requirements: REQ, design: o.texts === 'agree' ? DES.replace('90 days', '60 days') : DES } })
  s.commit = await push(s, { [s.file]: CODE(90) })
  const made = await app.call(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/test-cases`, { title: 'A basket is kept', status: 'active', steps: [{ action: 'Save a basket and wait 90 days', expected: 'The basket is there' }], criteria: ['baskets:2.2'] })
  expect(failure(made)).toEqual([201])
  const all = found(s)
  expect(await record(s, byPullRequest(s), o.texts === 'agree' ? { ...all, passages: [all.passages[0]!, design(s, { value: '60 days', says: 'It deletes baskets that nobody opened for 60 days.' })] } : all)).toMatchObject([{ is: 'new', number: 1 }])
  await follows()
  return s
}
const answer = async (s: Scene, more: object = {}, who = P.owner): Promise<Diff> => {
  const res = await decide(s, who, { answer: 'code_wrong', right: 1, ...more })
  expect(failure(res)).toEqual([200])
  return res.body
}
/** The agent writes every place that it is asked for with 60 days. */
const sixty: Script = (req) => answered({ places: placesIn(req.prompt).map((p) => ({ ...p, text: p.text.replaceAll('90 days', '60 days').replaceAll('ninety days', 'sixty days') })), left: [] })
const pending = async (s: Scene) => (await suggestions(s)).filter((x) => x.status === 'pending')
const statusOf = async (key: string, status: string) => {
  const { version } = WorkItemDetail.parse((await app.call(P.viewer, 'GET', `${org()}/work-items/${key}?include=brief`)).body)
  expect((await app.call(P.owner, 'PATCH', `${org()}/work-items/${key}`, { version, status })).status).toBe(200)
}
const work = (s: Scene, who = P.owner) => app.call(who, 'POST', path(s, '/1/work'))
const jobs = async (s: Scene) => ((await w.t.admin`select status from agent_jobs where project_id = ${s.projectId} order by id`) as Array<{ status: string }>).map((j) => j.status)

describe('the bug and the documents', () => {
  test('a bug for the code, and a suggestion in every document that says the old thing: the difference ends when all say the same', async () => {
    const s = await decided()
    const d = await answer(s)
    expect(d).toMatchObject({ state: 'code_wrong', item: { status: 'backlog' }, changes: { status: 'writing' }, may: { again: false } })
    // the requirements too: another criterion of them says ninety days
    expect(d.changes!.documents.map((x) => x.document.kind).sort()).toEqual(['design', 'requirements'])
    await agentWorks(sixty)
    const prompt = agent.requests.at(-1)!.prompt
    // what is right is the requirement that the person named, not the code
    expect(prompt).toContain('What is right: 60 days (')
    expect(prompt).toContain('2.2 in the requirements of')
    expect(placesIn(prompt).map((p) => p.text.includes('60 days'))).toEqual(placesIn(prompt).map(() => false))
    expect((await suggestions(s)).map((x) => [x.documentId === s.design ? 'design' : 'requirements', x.before, x.after, x.status])).toEqual(
      expect.arrayContaining([
        ['design', '90', '60', 'pending'],
        ['requirements', 'ninety', 'sixty', 'pending'],
      ]),
    )
    const now = await one(s, 1, P.owner)
    expect(now).toMatchObject({ state: 'code_wrong', item: { key: d.item!.key }, changes: { status: 'written', problem: null, outdated: false, waiting: 2, tests: [{ state: 'waiting' }] }, may: { again: false, takeTests: true } })
    // the test that checks the rule says the new number
    const test = now.changes!.tests[0]!
    expect(failure(await app.call(P.owner, 'POST', path(s, `/1/tests/${test.id}`)))).toEqual([200])
    expect(TestCase.parse((await app.call(P.viewer, 'GET', `${org()}/test-cases/${test.id}`)).body.testCase).steps[0]!.action).toBe('Save a basket and wait 60 days')

    for (const x of await pending(s)) await settleSuggestion(P.owner, x.id, 'accept')
    await stored()
    await follows()
    expect(await textOf(s.design)).toContain('nobody opened for 60 days')
    expect(await textOf(s.requirements)).toContain('older than sixty days')
    // the code still says 90: the bug is what is left
    await later()
    expect(await one(s)).toMatchObject({ state: 'code_wrong', item: { status: 'backlog' }, changes: { waiting: 0, accepted: 2 } })
    await push(s, { [s.file]: CODE(60) })
    await follows()
    expect(await one(s)).toMatchObject({ state: 'gone', ended: { why: 'agree' }, changes: { accepted: 2 } })
  })

  test('decided while somebody asks an agent for something else in the project: neither waits for the other (#2487)', async () => {
    const s = await decided()
    let said: ReturnType<typeof answer>
    await w.t.admin.begin(async (tx) => {
      await tx`set local lock_timeout = '500ms'`
      // as by a new agent job: the line of all of them, and then the project
      await tx`select pg_advisory_xact_lock(hashtext(${`agent-jobs:${A}`}))`
      said = answer(s)
      expect(await answeredOrWaiting(w, said)).toBe('waiting')
      await tx`select 1 from spec_projects where id = ${s.projectId} for no key update`
    })
    expect(await said!).toMatchObject({ state: 'code_wrong', item: { status: 'backlog' }, changes: { status: 'writing' } })
  })

  test('the code comes first: the difference waits for the documents, and ends with the last suggestion', async () => {
    const s = await decided()
    const d = await answer(s)
    await agentWorks(sixty)
    await push(s, { [s.file]: CODE(60) })
    await statusOf(d.item!.key, 'done')
    await follows()
    await later()
    expect(await one(s)).toMatchObject({ state: 'code_wrong', item: { status: 'done' }, changes: { waiting: 2 } })
    for (const x of await pending(s)) await settleSuggestion(P.owner, x.id, 'accept')
    await stored()
    await follows()
    await later()
    expect(await one(s)).toMatchObject({ state: 'gone', ended: { why: 'agree' } })
  })

  test('the bug is done while the agent still writes: nothing is opened again before it answered', async () => {
    const s = await decided()
    const d = await answer(s)
    await push(s, { [s.file]: CODE(60) })
    await statusOf(d.item!.key, 'done')
    await follows()
    await later()
    expect((await one(s)).state).toBe('code_wrong')
    // it finds nothing: the design says 90 still, and somebody has to look again
    await agentWorks(() => answered({ places: [], left: [] }))
    expect(await one(s)).toMatchObject({ state: 'open', openedAgain: { by: 'item' }, item: null, changes: null })
  })

  test('all documents say the same already: a bug alone, and no agent is asked', async () => {
    const s = await decided({ texts: 'agree' })
    expect(await answer(s)).toMatchObject({ state: 'code_wrong', item: { status: 'backlog' }, changes: null })
    expect(await jobs(s)).toEqual([])
  })

  test('the suggestions are rejected: the bug goes on, and once it is done the difference is open again, for the design still differs', async () => {
    const s = await decided()
    const d = await answer(s)
    await agentWorks(sixty)
    for (const x of await pending(s)) await settleSuggestion(P.owner, x.id, 'reject')
    await follows()
    await later()
    expect(await one(s)).toMatchObject({ state: 'code_wrong', item: { key: d.item!.key }, changes: { rejected: 2, waiting: 0 } })
    await push(s, { [s.file]: CODE(60) })
    await statusOf(d.item!.key, 'done')
    await follows()
    await later()
    expect(await one(s)).toMatchObject({ state: 'open', openedAgain: { by: 'item' } })
  })
})

describe('the agent cannot', () => {
  test('no agent, or it fails: the bug is made all the same, the page says why, names the documents, and it can be asked again', async () => {
    const s = await decided()
    configureAgentJobs(null)
    let d: Diff
    try {
      d = await answer(s)
    } finally {
      configureAgentJobs(jobsEnv)
    }
    expect(d).toMatchObject({ state: 'code_wrong', item: { status: 'backlog' }, changes: { status: 'failed', problem: 'feature_disabled', documents: [{ document: { kind: 'design' }, suggestions: 0 }] }, may: { again: true } })
    // that problem is about the documents: the bug is followed as ever
    await follows()
    const again = await work(s)
    expect(failure(again)).toEqual([200])
    expect(again.body).toMatchObject({ item: { key: d.item!.key }, changes: { status: 'writing' }, may: { again: false } })
    expect(failure(await work(s))).toEqual([409, 'conflict', 'at_work'])
    await agentWorks(() => ({ ok: false, error: 'boom' }) as never)
    expect(await one(s, 1, P.owner)).toMatchObject({ state: 'code_wrong', item: { key: d.item!.key }, changes: { status: 'failed' }, may: { again: true } })
    expect(failure(await work(s))).toEqual([200])
    await agentWorks(sixty)
    expect(await one(s, 1, P.owner)).toMatchObject({ changes: { status: 'written', waiting: 2 }, may: { again: false } })
    expect(failure(await work(s))).toEqual([409, 'conflict', 'nothing_to_do'])
    const items = (await w.t.admin`select count(*)::int as n from work_items where project_id = ${s.projectId}`) as Array<{ n: number }>
    expect(items[0]!.n).toBe(1)
  })

  test('the bug is canceled while the agent could suggest nothing: it is open again', async () => {
    const s = await decided()
    configureAgentJobs(null)
    let d: Diff
    try {
      d = await answer(s)
    } finally {
      configureAgentJobs(jobsEnv)
    }
    expect((await app.call(P.owner, 'DELETE', `${org()}/work-items/${d.item!.key}`)).status).toBeLessThan(300)
    await follows()
    expect(await one(s)).toMatchObject({ state: 'open', openedAgain: { by: 'item', problem: null }, item: null })
  })
})

describe('taken back, undone', () => {
  test('taken back: the bug is canceled and what waits is withdrawn; what was accepted stays', async () => {
    const s = await decided()
    const d = await answer(s)
    await agentWorks(sixty)
    const inDesign = (await pending(s)).find((x) => x.documentId === s.design)!
    await settleSuggestion(P.owner, inDesign.id, 'accept')
    await stored()
    await follows()
    expect(failure(await reopen(s, P.owner))).toEqual([200])
    await follows()
    expect(await pending(s)).toEqual([])
    expect(await textOf(s.design)).toContain('60 days')
    expect(await one(s)).toMatchObject({ state: 'open', item: null, changes: null })
    expect(WorkItemDetail.parse((await app.call(P.viewer, 'GET', `${org()}/work-items/${d.item!.key}?include=brief`)).body).status).toBe('canceled')
  })

  test('taken back while the agent writes: it is stopped, and nothing is suggested', async () => {
    const s = await decided()
    await answer(s)
    expect(failure(await reopen(s, P.owner))).toEqual([200])
    await follows()
    expect(await jobs(s)).toEqual(['canceled'])
    expect(await suggestions(s)).toEqual([])
  })

  test('the acceptance that ended it is undone: the answer that the code was wrong counts again, with its bug', async () => {
    const s = await decided()
    const d = await answer(s, { reason: 'The meeting decided 60 days.' })
    await agentWorks(sixty)
    await push(s, { [s.file]: CODE(60) })
    await follows()
    const inDesign = (await pending(s)).find((x) => x.documentId === s.design)!
    await settleSuggestion(P.owner, inDesign.id, 'accept')
    await stored()
    await follows()
    expect(await one(s)).toMatchObject({ state: 'gone' })
    expect(failure(await app.call(P.owner, 'POST', `${org()}/documents/${s.design}/suggestions/undo`, { ids: [inDesign.id] }))).toEqual([200])
    await stored()
    await follows()
    expect(await textOf(s.design)).toContain('90 days')
    expect(await one(s)).toMatchObject({ state: 'code_wrong', item: { key: d.item!.key }, decision: { reason: 'The meeting decided 60 days.', right: 1 }, changes: { status: 'written' } })
  })

  test('the rule changes once more after the suggestions were written: they are said to be out of date', async () => {
    const s = await decided()
    await answer(s)
    await agentWorks(sixty)
    await applyServerChange(A, s.requirements, { kind: 'api', actorUserId: P.editor.userId, ref: 'dft-4-test' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, REQ.replace('60 days', '45 days'), kind, 'dft-4-test'))
    await stored()
    await follows()
    expect(await one(s, 1, P.owner)).toMatchObject({ state: 'code_wrong', changes: { outdated: true }, may: { again: true } })
    expect(failure(await work(s))).toEqual([200])
    await agentWorks((req) => {
      expect(req.prompt).toContain('What is right: 45 days (')
      return answered({ places: [{ place: placeIn(req.prompt, 'nobody opened for 90 days'), text: 'The job clear-baskets runs every night. It deletes baskets that nobody opened for 45 days.' }], left: [] })
    })
    expect((await pending(s)).map((x) => x.after)).toEqual(['45'])
    expect(await one(s, 1, P.owner)).toMatchObject({ changes: { outdated: false, waiting: 1 } })
  })
})

test('answered together with others: one job for the documents, a bug for each, and a requirement that says the old thing too is named and not changed', async () => {
  const s = await decided()
  const res = await app.call(P.owner, 'POST', path(s, '/decide-together'), { answer: 'code_wrong', differences: [{ number: 1 }] })
  expect(failure(res)).toEqual([200])
  expect(res.body).toMatchObject({ done: [1], jobId: expect.any(String) })
  await agentWorks(sixty)
  expect(await jobs(s)).toEqual(['succeeded'])
  expect(await one(s, 1, P.owner)).toMatchObject({ state: 'code_wrong', item: { status: 'backlog' }, changes: { status: 'written', waiting: 1, left: [{ isRequirement: true }] } })
  // nothing to suggest for it is no reason to open it again: its bug is there
  const t = await decided()
  expect(failure(await app.call(P.owner, 'POST', path(t, '/decide-together'), { answer: 'code_wrong', differences: [{ number: 1 }] }))).toEqual([200])
  await agentWorks(() => answered({ places: [], left: [] }))
  expect(await one(t, 1, P.owner)).toMatchObject({ state: 'code_wrong', item: { status: 'backlog' }, changes: { status: 'failed', problem: 'nothing_written' }, may: { again: true } })
})
