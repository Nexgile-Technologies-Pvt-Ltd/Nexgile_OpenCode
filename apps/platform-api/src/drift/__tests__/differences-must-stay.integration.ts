/**
 * MAP-5: "not a difference, it must stay" (drift/differences/must-stay.ts), through the routes on PostgreSQL with the fake GitHub.
 *
 * The answer makes a "do not touch" at the lines of the difference, or takes the one that is there; the same difference is not found
 * again while its sides say what they said, also not by a pull request; and nothing is kept when the answer is refused.
 *
 * What a check says of a pull request that changes such lines: drift.integration.ts and do-not-touch.test.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { DesignMarks, OpenPointDetail, OpenPointList, type OpenPoint } from '@nexgile/platform-client'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { startDifferenceWork } from '../differences/index.ts'
import {
  A,
  app,
  audited,
  basket,
  byAutomation,
  byPullRequest,
  code,
  CODE,
  commit,
  decide,
  deps,
  design,
  failure,
  list,
  nextTest,
  off,
  one,
  org,
  P,
  path,
  push,
  record,
  reopen,
  requirement,
  scene,
  startWorld,
  stopWorld,
  told,
  w,
  withBasket,
  type Scene,
} from './differences-world.ts'

const TITLE = 'Baskets are kept for 60 days'
const REASON = 'The wombat shops plan their letters with it'
const stays = (more: Record<string, unknown> = {}, reason = REASON) => ({ answer: 'not_a_difference', reason, mustStay: { title: TITLE, ...more } })

const pointsPath = (s: Scene, rest = '') => `${org()}/spec-projects/${s.projectId}/open-points${rest}`
const points = async (s: Scene): Promise<OpenPoint[]> => {
  const res = await app.call(P.owner, 'GET', pointsPath(s, '?state=all'))
  expect([res.status, res.status === 200 ? null : res.body]).toEqual([200, null])
  return OpenPointList.parse(res.body).items
}
const pointOf = async (s: Scene, number: number) => {
  const res = await app.call(P.owner, 'GET', pointsPath(s, `/${number}`))
  expect(res.status).toBe(200)
  return OpenPointDetail.parse(res.body)
}
/** An oddity that somebody wrote down before anybody answered. */
async function oddity(s: Scene, more: Record<string, unknown> = {}): Promise<OpenPoint> {
  const res = await app.call(P.editor, 'POST', pointsPath(s), { kind: 'oddity', title: 'The night job counts sixty days', sides: [], code: [{ path: s.file, lineFrom: 6, lineTo: 6 }], ...more })
  expect([res.status, res.body?.error ?? null]).toEqual([201, null])
  return OpenPointDetail.parse(res.body).point
}
const decidePoint = async (s: Scene, point: OpenPoint, body: Record<string, unknown>) => {
  const res = await app.call(P.editor, 'POST', pointsPath(s, `/${point.number}/decisions`), { updatedAt: point.updatedAt, ...body })
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
}

let stop: () => void
beforeAll(async () => {
  await startWorld('map5')
  stop = startDifferenceWork(deps)
}, 90_000)
afterAll(async () => {
  stop?.()
  const lines = w.lines.join('\n')
  await stopWorld()
  for (const word of ['wombat', TITLE]) expect([word, lines.includes(word)]).toEqual([word, false])
}, 60_000)
beforeEach(nextTest)

describe('the answer', () => {
  test('makes one "do not touch" at the lines of the difference, kept for the reason of the answer', async () => {
    const s = await withBasket()
    const until = new Date(w.clock.now + 180 * 86_400_000).toISOString().slice(0, 10)
    const res = await decide(s, P.editor, stays({ reliedOnBy: 'The letters team', until }))
    expect([res.status, res.body?.error ?? null]).toEqual([200, null])
    const [point, ...others] = await points(s)
    expect(others).toEqual([])
    expect(point).toMatchObject({ kind: 'oddity', title: TITLE, state: 'decided', reliedOnBy: 'The letters team', dueOn: until })
    expect((await pointOf(s, point!.number)).point).toMatchObject({ verdict: 'keep', decision: { reason: REASON, by: P.editor.userId } })
    expect(await one(s)).toMatchObject({ state: 'not_a_difference', waits: false, mustStay: { number: point!.number, title: TITLE }, decision: { reason: REASON } })
    // at the lines that the difference has in the code, with their words
    const kept = (await w.t.admin`select path, line_from, line_to, lines from open_point_code where org_id = ${A} and project_id = ${s.projectId}`) as Array<Record<string, unknown>>
    expect(kept).toEqual([{ path: s.file, line_from: 6, line_to: 6, lines: 'const KEEP_DAYS = 60' }])
    // the audit row says that it must stay, and not with which words
    const last = (await audited(s)).at(-1)!
    expect(last).toMatchObject({ action: 'decided', actor: P.editor.userId, details: { answer: 'not_a_difference', must_stay: true } })
    expect(JSON.stringify(await audited(s))).not.toContain('wombat')
    // and it is told where the code is named
    const marks = await app.call(P.viewer, 'GET', `${org()}/spec-projects/${s.projectId}/design-map/marks?component=ClearBaskets`)
    expect([marks.status, DesignMarks.parse(marks.body).items]).toEqual([200, []])
  })

  test('without it, "no difference" writes nothing down', async () => {
    const s = await withBasket()
    expect((await decide(s, P.editor, { answer: 'not_a_difference', reason: REASON })).status).toBe(200)
    expect(await points(s)).toEqual([])
    expect((await one(s)).mustStay).toBeNull()
    expect((await audited(s)).at(-1)!.details).not.toHaveProperty('must_stay')
  })

  test('takes the one that is there for the same lines, or the same words, and decides it when nobody had', async () => {
    for (const more of [{}, { title: TITLE, code: [] }]) {
      const s = await withBasket()
      const there = await oddity(s, more)
      expect(there.state).toBe('open')
      expect((await decide(s, P.editor, stays())).status).toBe(200)
      const [point, ...others] = await points(s)
      expect([others.length, point!.number, point!.state, point!.title]).toEqual([0, there.number, 'decided', there.title])
      expect((await one(s)).mustStay).toEqual({ number: there.number, title: there.title })
    }
  })

  test('one that is kept already stays as it was decided', async () => {
    const s = await withBasket()
    const there = await oddity(s)
    await decidePoint(s, there, { outcome: 'keep', reason: 'The first reason' })
    expect((await decide(s, P.editor, stays())).status).toBe(200)
    expect((await pointOf(s, there.number)).point).toMatchObject({ decision: { reason: 'The first reason' } })
    expect((await one(s)).mustStay).toMatchObject({ number: there.number })
  })

  test('one that is to be fixed says the opposite: refused with its number, and nothing changes', async () => {
    const s = await withBasket()
    const there = await oddity(s)
    await decidePoint(s, there, { outcome: 'fix', reason: 'It is a mistake', right: 'Ninety days' })
    const res = await decide(s, P.editor, stays())
    expect([res.status, res.body.error.code, res.body.error.details]).toMatchObject([409, 'open_point_exists', { number: there.number }])
    expect(await one(s)).toMatchObject({ state: 'open', waits: true, mustStay: null, decision: null })
    expect((await pointOf(s, there.number)).point).toMatchObject({ verdict: 'fix' })
  })

  test('taken back, the difference asks again and the "do not touch" stays; answered again, it is the same one', async () => {
    const s = await withBasket()
    await decide(s, P.editor, stays())
    const [point] = await points(s)
    w.clock.now += 1000
    expect((await reopen(s, P.editor)).status).toBe(200)
    expect(await one(s)).toMatchObject({ state: 'open', mustStay: null, decision: null })
    expect((await points(s)).map((p) => [p.number, p.state])).toEqual([[point!.number, 'decided']])
    expect((await decide(s, P.editor, stays())).status).toBe(200)
    expect((await points(s)).map((p) => p.number)).toEqual([point!.number])
    // another answer afterwards has nothing of it
    await reopen(s, P.editor)
    expect((await decide(s, P.editor, { answer: 'code_wrong' })).status).toBe(200)
    expect((await one(s)).mustStay).toBeNull()
  })

  test('the same answer twice, and two people at one moment: one answer, one "do not touch"', async () => {
    const s = await withBasket()
    const all = await Promise.all([decide(s, P.editor, stays()), decide(s, P.owner, stays()), decide(s, P.editor, stays()), decide(s, P.admin, stays())])
    expect(all.filter((r) => r.status === 200).length).toBeGreaterThanOrEqual(1)
    for (const r of all) expect([200, 409]).toContain(r.status)
    expect(await points(s)).toHaveLength(1)
    expect((await audited(s)).filter((r) => r.action === 'decided')).toHaveLength(1)
  })

  test('a day long ago, too much, too little and what is no answer: refused, and nothing is written', async () => {
    const s = await withBasket()
    const wrong: unknown[] = [stays({}, ''), stays({}, '   '), stays({ title: '' }), stays({ title: '  ' }), stays({ title: 'x'.repeat(5_000) }), stays({ until: 'tomorrow' }), stays({ reliedOnBy: 'x'.repeat(5_000) }), stays({ more: 1 }), { answer: 'not_a_difference', mustStay: { title: TITLE } }, { ...stays(), answer: 'code_wrong' }]
    for (const body of wrong) expect([body, (await decide(s, P.editor, body)).status]).toEqual([body, 400])
    expect(await points(s)).toEqual([])
    expect(await one(s)).toMatchObject({ state: 'open', version: 1 })
  })

  test('two documents that differ have no code to keep', async () => {
    const s = await scene({ repository: false })
    await record(s, byAutomation(s), { ...basket(s), code: [], passages: [requirement(s, '2.2', { value: '60 days' }), design(s)] })
    const res = await decide(s, P.editor, stays())
    expect([res.status, res.body.error.details]).toEqual([400, [{ path: 'body.mustStay', message: 'needs code that is still there' }]])
    expect((await one(s, 1, P.editor)).may).toMatchObject({ notADifference: true, mustStay: false })
    expect([(await one(s)).state, await points(s)]).toEqual(['open', []])
  })
})

describe('who may', () => {
  test('an Editor; not a Commenter, a Viewer, somebody who is signed out or another organisation', async () => {
    const s = await withBasket()
    for (const [who, status] of [[P.commenter, 403], [P.viewer, 403], [P.outsider, 404]] as const) expect((await decide(s, who, stays())).status).toBe(status)
    expect((await app.call(null, 'POST', path(s, '/1/decide'), stays())).status).toBe(401)
    // the page is told who may, and offers it to nobody else
    for (const [who, may] of [[P.editor, true], [P.commenter, false], [P.viewer, false]] as const) expect((await one(s, 1, who)).may.mustStay).toBe(may)
    expect([(await one(s)).state, await points(s)]).toEqual(['open', []])
  })

  test('while open points, or oddities, are switched off it is refused, and the plain answer still works', async () => {
    const s = await withBasket()
    for (const flag of ['specs.open_points', 'specs.oddities']) {
      const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([[flag, { enabled: false }]])), logger: w.deps.logger })
      await flags.start()
      const without = w.app({ deps: { gitTokens: deps.gitTokens, flags } })
      const res = await without.call(P.editor, 'POST', path(s, '/1/decide'), stays())
      expect([flag, res.status, res.body.error.code, res.body.error.details?.flag]).toEqual([flag, 403, 'feature_disabled', flag])
      expect((await without.call(P.editor, 'GET', path(s, '/1'))).body.may).toMatchObject({ notADifference: true, mustStay: false })
      expect([(await one(s)).state, await points(s)]).toEqual(['open', []])
    }
    expect(failure(await off.call(P.editor, 'POST', path(s, '/1/decide'), stays()))[0]).toBe(403)
  })
})

describe('found again', () => {
  test('by a run or a check of merged code: known, with the reason, and nobody is asked', async () => {
    const s = await withBasket()
    await told()
    await decide(s, P.editor, stays())
    expect((await record(s, byAutomation(s), basket(s))).map((r) => r.is)).toEqual(['known'])
    expect((await record(s, byPullRequest(s, { number: 231 }), basket(s))).map((r) => r.is)).toEqual(['known'])
    expect((await list(s)).map((d) => [d.number, d.state])).toEqual([[1, 'not_a_difference']])
    expect(await told()).toEqual([])
  })

  test('by a pull request that says the same: nothing new, and the pull request has nothing to answer', async () => {
    const s = await withBasket()
    await decide(s, P.editor, stays())
    const branch = commit(s.host, { [`${s.dir}/notes.md`]: 'another file\n' })
    expect(await record(s, byPullRequest(s, { number: 240, merged: false, commit: branch }), basket(s, { code: [code(s, { commit: branch })] }))).toEqual([expect.objectContaining({ is: 'known', number: 1 })])
    expect((await list(s)).map((d) => [d.number, d.state, d.beforeMerge])).toEqual([[1, 'not_a_difference', false]])
    expect(await list(s, 'state=all&pullRequest=240')).toEqual([])
  })

  test('by a pull request that says something else: a difference of its own, and the answer of the default branch stays', async () => {
    const s = await withBasket()
    await decide(s, P.editor, stays())
    const branch = commit(s.host, { [`${s.dir}/other.ts`]: CODE(45) })
    const found = await record(s, byPullRequest(s, { number: 241, merged: false, commit: branch }), basket(s, { code: [code(s, { commit: branch, path: s.file, text: CODE(45), value: '45 days' })] }))
    expect(found).toEqual([{ is: 'new', id: expect.any(String), number: 2 }])
    expect((await list(s)).map((d) => [d.number, d.state, d.beforeMerge]).sort()).toEqual([[1, 'not_a_difference', false], [2, 'open', true]])
  })

  test('when the code says something else it asks again, and the "do not touch" stays for whoever looks after it', async () => {
    const s = await withBasket()
    await decide(s, P.editor, stays())
    w.clock.now += 1000
    const at = await push(s, { [s.file]: CODE(45) })
    expect((await record(s, byAutomation(s, { commit: at }), basket(s, { code: [code(s, { commit: at, value: '45 days' })] }))).map((r) => r.is)).toEqual(['opened_again'])
    expect(await one(s)).toMatchObject({ state: 'open', mustStay: null })
    expect((await points(s)).map((p) => p.state)).toEqual(['decided'])
  })
})
