/**
 * QAL-2 on PostgreSQL, through the routes, with the fake GitHub: a rule rests on lines of code, a push changes them, and what is known of the
 * two stands at the source. A known difference is in the place of "still right", and "the code is wrong" writes one down and decides it.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { RequirementSource, SourceCodeWrong, SourcesToCheck } from '@nexgile/platform-client'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { codeCheckEnv } from '../../specs/rule-evidence/env.ts'
import { EVIDENCE_PUSH_JOB, registerEvidencePushes, registerEvidencePushJobs } from '../../specs/rule-evidence/pushes.ts'
import { useShownSourcesSwitch } from '../../specs/source-changes/switch.ts'
import { A, app, audited, basket, byAutomation, byPullRequest, code, CODE, counts, decide, deps, env, failure, nextTest, off, one, org, P, push, record, registry, REQUIREMENTS, requirement, run, scene, steps, w, write, type Scene } from './differences-world.ts'
import { follows, startWorkWorld, stopWorkWorld } from './differences-work-world.ts'

setDefaultTimeout(60_000)
const OLD = 'const KEEP_DAYS = 90'
let stop: () => void
/** One switch for the process: the app without differences, which the world made last, must not set it for all. */
const shown = (differences: boolean) => useShownSourcesSwitch(() => ({ sources: true, code: true, frames: true, configRows: true, measurements: true, shared: true, differences }))

beforeAll(async () => {
  await startWorkWorld('dfs')
  shown(true)
  registerEvidencePushJobs(registry, { env: () => codeCheckEnv(deps), enabled: () => true })
  stop = registerEvidencePushes({ bus: deps.git.bus, db: w.t.db, enabled: () => true })
}, 120_000)
afterAll(async () => {
  stop?.()
  await stopWorkWorld()
}, 60_000)
beforeEach(nextTest)

const at = (s: Scene, sourceId = '') => `${org()}/documents/${s.requirements}/sources${sourceId && `/${sourceId}`}`
/** Rule 2.2 rests on the line of the job that says 90. */
async function named(s: Scene, over: object = {}): Promise<string> {
  const res = await app.call(P.editor, 'POST', at(s), { anchor: '2.2', target: { kind: 'code', path: s.file, lineFrom: 6, lineTo: 6, ...over } })
  expect(failure(res)).toEqual([201])
  return res.body.id
}
const source = async (s: Scene, id: string, who = P.editor, via = app): Promise<RequirementSource> => {
  const res = await via.call(who, 'GET', at(s))
  expect(res.status).toBe(200)
  return (res.body.items as unknown[]).map((i) => RequirementSource.parse(i)).find((i) => i.id === id)!
}
/** The scene with code that says 90, named for the rule, and a push that makes it `days`. */
async function changed(days: number | string = 45): Promise<{ s: Scene; id: string; changedAt: string }> {
  const s = await scene()
  await push(s, { [s.file]: CODE(90) })
  const id = await named(s)
  expect((await source(s, id)).code).toMatchObject({ state: 'checked', text: OLD, now: null })
  await pushed(s, days)
  const { code } = await source(s, id)
  expect(code).toMatchObject({ state: 'changed', text: OLD, now: { text: `const KEEP_DAYS = ${days}` } })
  return { s, id, changedAt: code!.changedAt! }
}
async function pushed(s: Scene, days: number | string): Promise<string> {
  const head = await push(s, { [s.file]: CODE(days) })
  expect((await run(EVIDENCE_PUSH_JOB)).filter(Boolean)).toEqual([])
  return head
}
const stillRight = (s: Scene, id: string, changedAt: string, who: Person = P.editor, via = app) => via.call(who, 'POST', `${at(s, id)}/confirm`, { changedAt })
const codeWrong = (s: Scene, id: string, changedAt: string, who: Person | null = P.editor, via = app) => via.call(who, 'POST', `${org()}/spec-documents/${s.requirements}/sources/${id}/code-wrong`, { changedAt })
const list = async (s: Scene, who = P.editor) => SourcesToCheck.parse((await app.call(who, 'GET', `${org()}/spec-projects/${s.projectId}/sources-to-check`)).body)
const toCheck = async (s: Scene, who = P.editor) => (await list(s, who)).items
const found = (s: Scene, commit: string) => record(s, byAutomation(s, { commit }), basket(s, { passages: [requirement(s)], code: [code(s, { commit, value: '45 days' })] }))

describe('a difference that is known', () => {
  test('stands at the source, and "still right" is refused until the two agree', async () => {
    const { s, id, changedAt } = await changed()
    expect((await source(s, id)).code!.difference).toBeUndefined()
    const [d] = await found(s, (await source(s, id)).code!.now!.commit)
    expect(d).toMatchObject({ is: 'new', number: 1 })
    const difference = { projectKey: expect.any(String), number: 1, question: 'How long is a basket kept?', state: 'open' }
    // everyone with a role on the project reads it
    for (const who of [P.owner, P.editor, P.commenter, P.viewer]) expect((await source(s, id, who)).code!.difference).toEqual(difference as never)
    const refused = await stillRight(s, id, changedAt)
    expect([...failure(refused), refused.body.error.details.difference]).toEqual([409, 'conflict', 'differs', 1])
    expect((await source(s, id)).code).toMatchObject({ state: 'changed', text: OLD })
    // on the page Sources to check the answer to give is the difference's too
    const [item] = await toCheck(s)
    expect(item!.source.code!.difference).toEqual(difference as never)
    expect(item!.allowed.filter((a) => a === 'confirm' || a === 'code_wrong')).toEqual([])

    // whoever decides that it is none: the lines may be taken
    expect(failure(await decide(s, P.editor, { answer: 'not_a_difference', reason: 'It is counted from the last visit.' }))).toEqual([200])
    expect((await source(s, id)).code!.difference).toBeUndefined()
    expect(failure(await stillRight(s, id, changedAt))).toEqual([200])
    expect((await source(s, id)).code).toMatchObject({ state: 'checked', text: 'const KEEP_DAYS = 45', now: null })
  })

  test('once somebody said which side is wrong it stays until that side is changed, and goes when the code says 90 again', async () => {
    const { s, id, changedAt } = await changed()
    await found(s, (await source(s, id)).code!.now!.commit)
    expect(failure(await decide(s, P.owner, { answer: 'code_wrong' }))).toEqual([200])
    expect((await source(s, id)).code!.difference).toMatchObject({ number: 1, state: 'code_wrong' })
    expect(failure(await stillRight(s, id, changedAt))).toEqual([409, 'conflict', 'differs'])
    // the lines were looked at: nobody is asked of them until the answer is taken back
    expect(await list(s)).toMatchObject({ items: [], counts: { all: 0 } })
    expect(failure(await app.call(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/differences/1/reopen`, {}))).toEqual([200])
    expect(await list(s)).toMatchObject({ items: [{ source: { id, code: { difference: { number: 1, state: 'open' } } } }], counts: { all: 1 } })
    expect(failure(await decide(s, P.owner, { answer: 'code_wrong' }))).toEqual([200])
    expect((await list(s)).counts.all).toBe(0)
    await pushed(s, 90)
    const { code: now } = await source(s, id)
    expect([now!.difference, now!.state, now!.text]).toEqual([undefined, 'checked', OLD])
  })

  test('the rule takes the value of the code: nothing differs, and the lines may be taken for the new words', async () => {
    const { s, id } = await changed()
    await found(s, (await source(s, id)).code!.now!.commit)
    await write(s.requirements, REQUIREMENTS('45 days'))
    const { code: now, anchorText } = await source(s, id)
    expect([now!.difference, anchorText]).toEqual([undefined, 'The shop SHALL keep a saved basket for 45 days.'])
    expect(failure(await stillRight(s, id, now!.changedAt!))).toEqual([200])
  })

  test('of a pull request that is not merged, of another rule, or in another place of the code it says nothing of these lines', async () => {
    const { s, id, changedAt } = await changed()
    const { commit } = (await source(s, id)).code!.now!
    await record(s, byPullRequest(s, { merged: false, commit }), basket(s, { passages: [requirement(s)], code: [code(s, { commit, value: '45 days' })] }))
    await record(s, byAutomation(s, { commit }), basket(s, { question: 'And after the last visit?', passages: [requirement(s, '2.3')], code: [code(s, { commit, value: '45 days' })] }))
    await record(s, byAutomation(s, { commit }), basket(s, { question: 'How long is a day?', passages: [requirement(s)], code: [code(s, { commit, lineFrom: 4, code: 'const DAY_MS = 24 * 60 * 60 * 1000', value: '24 hours' })] }))
    expect((await source(s, id)).code!.difference).toBeUndefined()
    expect(failure(await stillRight(s, id, changedAt))).toEqual([200])
  })

  test('with the switch off nothing is said, and "still right" is as before', async () => {
    const { s, id, changedAt } = await changed()
    await found(s, (await source(s, id)).code!.now!.commit)
    shown(false)
    try {
      expect((await source(s, id)).code!.difference).toBeUndefined()
      expect((await toCheck(s))[0]!.allowed).not.toContain('code_wrong')
      expect(failure(await codeWrong(s, id, changedAt, P.editor, off))).toEqual([403, 'feature_disabled'])
      expect(failure(await stillRight(s, id, changedAt))).toEqual([200])
    } finally {
      shown(true)
    }
  })
})

describe('"the code is wrong"', () => {
  test('writes the difference down with both values and decides it at once: a bug for the code, and the rule stays', async () => {
    const { s, id, changedAt } = await changed()
    expect((await toCheck(s))[0]!.allowed).toEqual(expect.arrayContaining(['confirm', 'code_wrong']))
    const res = await codeWrong(s, id, changedAt)
    expect(failure(res)).toEqual([200])
    expect(SourceCodeWrong.parse(res.body)).toEqual({ projectKey: expect.any(String), number: 1 } as never)
    await follows()
    const d = await one(s)
    expect(d).toMatchObject({ state: 'code_wrong', question: 'Does the code do what 2.2 of Baskets says?', decision: { by: { userId: P.editor.userId } }, item: { title: expect.stringContaining('The code says 45 days, not 90 days') } })
    expect(d.places.map((p) => [p.kind, p.value])).toEqual([['requirement', '90 days'], ['code', '45 days']])
    expect((await source(s, id)).code!.difference).toMatchObject({ number: 1, state: 'code_wrong' })
    expect(await steps(s)).toEqual(['found', 'decided'])
    expect((await audited(s)).map((a) => a.actor)).toEqual([P.editor.userId, P.editor.userId])
    expect((await list(s)).counts.all).toBe(0)
    // the same again, by somebody else, or pressed twice: nothing new
    for (const who of [P.editor, P.owner]) expect((await codeWrong(s, id, changedAt, who)).body).toEqual(res.body)
    expect([(await steps(s)).length, (await counts(s)).waiting]).toEqual([2, 0])
    // the bug is done: the code says 90
    await pushed(s, 90)
    expect([(await one(s)).state, (await source(s, id)).code!.state]).toEqual(['gone', 'checked'])
  })

  test('two people at one moment make one difference and one bug', async () => {
    const { s, id, changedAt } = await changed()
    const all = await Promise.all([P.editor, P.owner, P.admin].map((who) => codeWrong(s, id, changedAt, who)))
    expect(all.map((r) => failure(r))).toEqual([[200], [200], [200]])
    expect(all.map((r) => r.body.number)).toEqual([1, 1, 1])
    expect(((await w.t.admin`select count(*)::int as n from work_items where project_id = ${s.projectId}`) as Array<{ n: number }>)[0]!.n).toBe(1)
  })

  test('one that a check found and that waits is decided by it; one that somebody decided otherwise is named', async () => {
    const { s, id, changedAt } = await changed()
    await found(s, (await source(s, id)).code!.now!.commit)
    expect((await codeWrong(s, id, changedAt)).body.number).toBe(1)
    expect(await one(s)).toMatchObject({ state: 'code_wrong', question: 'How long is a basket kept?' })

    const other = await changed()
    await found(other.s, (await source(other.s, other.id)).code!.now!.commit)
    expect(failure(await decide(other.s, P.owner, { answer: 'text_wrong' }))).toEqual([200])
    const refused = await codeWrong(other.s, other.id, other.changedAt)
    expect([...failure(refused), refused.body.error.details.difference]).toEqual([409, 'conflict', 'decided', 1])
    expect((await one(other.s)).state).toBe('text_wrong')
  })

  test('words in place of a number, and lines that are quite others: the difference has no values, and is one all the same', async () => {
    const { s, id, changedAt } = await changed("Number(process.env.KEEP ?? '')")
    expect(failure(await codeWrong(s, id, changedAt))).toEqual([200])
    const d = await one(s)
    expect([d.state, d.places.map((p) => p.kind)]).toEqual(['code_wrong', ['requirement', 'code']])
  })

  test('who may not make work is refused, others find nothing, and nothing is written then', async () => {
    const { s, id, changedAt } = await changed()
    for (const [who, ...expected] of [[P.viewer, 403, 'forbidden'], [P.commenter, 403, 'forbidden'], [P.outsider, 404, 'not_found'], [null, 401, 'unauthenticated']] as const) {
      expect(failure(await codeWrong(s, id, changedAt, who))).toEqual([...expected])
    }
    expect((await toCheck(s, P.commenter))[0]!.allowed).not.toContain('code_wrong')
    // of lines that changed once more since, of ones that did not change, and of a source that is no more
    expect(failure(await codeWrong(s, id, new Date(Date.parse(changedAt) - 1000).toISOString()))).toEqual([409, 'conflict', 'changed_again'])
    expect(failure(await stillRight(s, id, changedAt))).toEqual([200])
    expect(failure(await codeWrong(s, id, changedAt))).toEqual([409, 'conflict', 'no_lines'])
    expect((await app.call(P.editor, 'DELETE', at(s, id))).status).toBe(204)
    expect(failure(await codeWrong(s, id, changedAt))).toEqual([404, 'not_found'])
    expect(await steps(s)).toEqual([])
    expect(env.enabled(A)).toBe(true)
  })
})
