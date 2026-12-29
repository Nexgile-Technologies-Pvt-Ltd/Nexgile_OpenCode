/**
 * QAL-2 against PostgreSQL, through the routes: a rule of a feature whose code somebody said is wrong, at the difference that a check found.
 *
 * - From the answer on the rule names the work item that changes the code; not before, and not once the difference is open again or gone.
 * - A rule that says something else than the side that is right has to change itself: it names no work item.
 * - Of several differences the newest; another rule with the same number is another one; nothing while differences are switched off.
 * - What the code does today stands at the rule from the moment a check found it (`codeToday`), without its value for who has only a part of the project.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { FeatureRuleList } from '@nexgile/platform-client'
import { createProjectDoc } from '../../specs/project-docs.ts'
import { useShownSourcesSwitch } from '../../specs/source-changes/switch.ts'
import { A, actor, app, byPullRequest, CODE, code, decide, nextTest, on, one, org, P, push, record, reopen, scene, sctx, startWorld, stopWorld, w, write, type Scene } from './differences-world.ts'

setDefaultTimeout(60_000)
beforeAll(() => startWorld('dfr'), 120_000)
afterAll(() => stopWorld(), 60_000)
beforeEach(async () => {
  await nextTest()
  // the world makes a second app with differences off, and the last one made says what is shown
  useShownSourcesSwitch(() => ({ sources: true, code: true, frames: true, configRows: true, measurements: true, shared: true, differences: on.differences }))
})

const RULES = `# Baskets

## Requirements

- REQ-BAS-001 The shop shall keep a saved basket for 90 days.
- REQ-BAS-002 The shop shall delete a saved basket after 30 days.
- REQ-BAS-001 The shop shall show a saved basket on every device.
`
async function feature(s: Scene): Promise<string> {
  const { id } = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, actor(), s.projectId, { kind: 'feature', name: 'baskets', title: 'Baskets' } as never), { userId: P.owner.userId })
  await write(id, RULES)
  return id
}
const passage = (documentId: string, anchor: string, value: string) => ({ documentId, anchor, value })
/** What each rule says of its code, in the order of the text. */
async function told(documentId: string, who = P.viewer) {
  const res = await app.call(who, 'GET', `${org()}/documents/${documentId}/rules`)
  expect(res.status).toBe(200)
  return FeatureRuleList.parse(res.body).items.map((r) => r.codeWrong ?? null)
}

describe('a rule whose code does something else today', () => {
  test('says so while nobody has decided, and once the code is wrong; not when it is the rule that has to change, nor when both are fine', async () => {
    const s = await scene()
    const id = await feature(s)
    const today = async (who = P.viewer) => {
      const res = await app.call(who, 'GET', `${org()}/documents/${id}/rules`)
      return FeatureRuleList.parse(res.body).items.map((r) => (r.codeToday ?? []).map((c) => [c.why, c.does, c.right, c.differences]))
    }
    expect(await today()).toEqual([[], [], []])
    await record(s, byPullRequest(s), { question: 'How long is a basket kept?', passages: [passage(id, 'REQ-BAS-001', '90 days')], code: [code(s)] })
    // the second rule with this number is another one
    expect(await today()).toEqual([[['undecided', '60 days', null, [1]]], [], []])
    expect((await decide(s, P.editor, { answer: 'code_wrong', reason: 'Ninety days were agreed.' })).status).toBe(200)
    expect(await today()).toEqual([[['code_is_wrong', '60 days', null, [1]]], [], []])
    on.differences = false
    expect(await today()).toEqual([[], [], []])
    on.differences = true
    expect((await reopen(s, P.editor)).status).toBe(200)
    expect((await decide(s, P.editor, { answer: 'not_a_difference', reason: 'The night job is switched off.' })).status).toBe(200)
    expect(await today()).toEqual([[], [], []])
  })
})

describe('a rule whose code is wrong', () => {
  test('names the work item from the answer on, until the difference is open again', async () => {
    const s = await scene()
    const id = await feature(s)
    await record(s, byPullRequest(s), { question: 'How long is a basket kept?', passages: [passage(id, 'REQ-BAS-001', '90 days')], code: [code(s)] })
    expect(await told(id)).toEqual([null, null, null])
    expect((await decide(s, P.editor, { answer: 'code_wrong', reason: 'Ninety days were agreed.' })).status).toBe(200)
    const { item } = await one(s)
    // the second rule with this number is another one
    const said = { difference: 1, item: item!.key, byName: expect.any(String), at: expect.any(String) }
    expect(await told(id)).toEqual([said, null, null])
    // who has no part in the project is told nothing of it
    expect((await app.call(P.outsider, 'GET', `${org()}/documents/${id}/rules`)).status).toBe(404)
    on.differences = false
    expect(await told(id)).toEqual([null, null, null])
    on.differences = true
    expect((await reopen(s, P.editor)).status).toBe(200)
    expect(await told(id)).toEqual([null, null, null])
  })

  test('a rule that says something else than the side that is right has to change itself', async () => {
    const s = await scene()
    const id = await feature(s)
    await record(s, byPullRequest(s), { question: 'How long is a basket kept?', passages: [passage(id, 'REQ-BAS-001', '90 days'), passage(id, 'REQ-BAS-002', '30 days')], code: [code(s)] })
    const d = await one(s)
    const right = d.places.find((p) => p.anchor === 'REQ-BAS-001')!
    const res = await decide(s, P.editor, { answer: 'code_wrong', right: right.position, reason: 'Ninety days were agreed.' })
    expect([res.status, res.body.error ?? null]).toEqual([200, null])
    expect((await told(id)).map((c) => c?.difference ?? null)).toEqual([1, null, null])
  })

  test('of two the newest; and none once the lines of code are gone', async () => {
    const s = await scene()
    const id = await feature(s)
    await record(s, byPullRequest(s), { question: 'How long is a basket kept?', passages: [passage(id, 'REQ-BAS-001', '90 days')], code: [code(s)] })
    expect((await decide(s, P.editor, { answer: 'code_wrong', reason: 'Ninety days were agreed.' })).status).toBe(200)
    const other = 'src/jobs/other-baskets.ts'
    const commit = await push(s, { [other]: CODE(45) })
    await record(s, byPullRequest(s, { commit }), { question: 'How long does the other job keep it?', passages: [passage(id, 'REQ-BAS-001', '90 days')], code: [code(s, { commit, path: other, value: '45 days' })] })
    const second = await one(s, 2)
    expect(second.state).toBe('open')
    expect((await decide(s, P.editor, { answer: 'code_wrong', reason: 'Here too.' }, 2)).status).toBe(200)
    expect((await told(id))[0]?.difference).toBe(2)
    // the other job goes: there is nothing left that could be wrong, and the first one counts again
    await push(s, { [other]: '// this job is no longer needed\n' })
    expect((await one(s, 2)).places.find((p) => p.kind === 'code')).toMatchObject({ gone: true })
    expect((await told(id))[0]?.difference).toBe(1)
    await push(s, { [s.file]: '// nor is this one\n' })
    expect(await told(id)).toEqual([null, null, null])
  })
})
