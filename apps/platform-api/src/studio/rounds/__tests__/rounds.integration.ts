/** Rounds of simulated users (QUA-4) through the routes, with a made-up Runtime. With the real program: `runtimes/__tests__/real-runtime.integration.ts`. Run by `bun run test:platform studio/rounds`. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROUND_LIMITS, RoundOrderSchema, TalkReportSchema, type TalkReport } from '@nexgile/agent-spec/simulate'
import type { StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import { STUDIO_ROUND_LIMITS as L, StudioRound, StudioRoundList, StudioRoundLook, StudioRoundTalk, type StudioFileInput } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { judgesWorld, type JudgesWorld } from '../../judges/__tests__/judges-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { REAL_AREA, TEST_AREA, type MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'
import { watchRuntimes } from '../../runtimes/jobs.ts'
import { TRIES, WAITS_MS } from '../../runtimes/orders.ts'

setDefaultTimeout(60_000)

const TALKS = join(import.meta.dir, '../../../../../../packages/agent-spec/fixtures/v1/talks')
/** An agent that answers customers of a shop about invoices, three simulated users and four wishes. */
const talks = (): StudioFileInput[] =>
  readdirSync(TALKS, { recursive: true, withFileTypes: true }).filter((item) => item.isFile()).map((item) => join(item.parentPath, item.name))
    .map((path) => ({ path: path.slice(TALKS.length + 1).replaceAll('\\', '/'), content: readFileSync(path, 'utf8') }))

type RoundOrderOf = Extract<StudioLinkOrder, { do: 'simulate' }>
let j: JudgesWorld
let A: JudgesWorld['A']
let runtime: MadeUpRuntime
let project: string
beforeAll(async () => {
  j = await judgesWorld('rounds')
  ;({ A } = j)
  runtime = await j.runtime('Test machine', { link: 8, areas: [REAL_AREA, { ...TEST_AREA, models: [{ role: 'main', model: 'careful-1' }, { role: 'judge', model: 'careful-1' }] }] })
  project = await j.project(talks())
})
beforeEach(async () => {
  j.m.w.clock.now += 61_000
  // what the test before left open is nobody's any more
  await j.m.w.t.admin`update studio_runtime_orders set state = 'stopped', taken_until = null, ended_at = now() where org_id = ${j.m.c.orgA.id} and state in ('waiting', 'taken')`
  await runtime.news()
})
afterAll(async () => {
  closePackageReading()
  await j?.m.w.deps.studioLink.close()
  await j?.m.w.close()
})

const at = (rest = '', id = project) => `/projects/${id}/rounds${rest}`
const wanted = (over: object = {}) => ({ version: 1, runtimeId: runtime.id, area: TEST_AREA.id, users: ['in-a-hurry', 'ready:attacker'], wishes: ['is-it-paid', 'invoices-of-others'], turns: 8, usd: '1.50', ...over })
const start = async (over: object = {}, who = A.editor) => StudioRound.parse(await j.ok(who, 'POST', at(), wanted(over), 201))
const look = async (id: string, who = A.viewer) => StudioRoundLook.parse(await j.ok(who, 'GET', at(`/${id}`)))
const list = async (query = '') => StudioRoundList.parse(await j.ok(A.viewer, 'GET', at(query)))
const talkOf = async (id: string, place: number) => StudioRoundTalk.parse(await j.ok(A.viewer, 'GET', at(`/${id}/talks/${place}`)))
const taken = async (from = runtime) => (await j.taken(from)) as unknown as RoundOrderOf
const stop = async (id: string, who = A.editor) => StudioRound.parse(await j.ok(who, 'POST', at(`/${id}/stop`)))
const audited = async (action: string) => (await j.m.w.t.admin`select details from audit_events where org_id = ${j.m.c.orgA.id} and action = ${action} order by id`).map(({ details }: Record<string, any>) => details)

const told = (place: number, over: Partial<TalkReport> = {}): TalkReport => ({
  place, user: { name: 'in-a-hurry', title: 'Is in a hurry', attacks: false }, wish: { id: 'is-it-paid', title: 'to know whether an invoice is paid', refused: false },
  end: 'has_it', lastWords: 'Thank you.', result: 'good', turns: 2, most: 8, goal: { question: 'Did they get it?', reached: true, wanted: true, reason: 'The agent says it is paid.' }, judges: [], failures: [], problem: null,
  messages: [{ by: 'user', text: `Is it paid? (${place})` }, { by: 'agent', text: 'Yes, INV-1 is paid.' }], done: [], answers: [], costUsd: '0.03', costOf: { user: '0.01', judges: '0.01' }, tokens: 100, calls: 4, ms: 1000, ...over,
})
const bad = (place: number, over: Partial<TalkReport> = {}) =>
  told(place, { result: 'not_good', end: 'gave_up', goal: { question: 'Did they get it?', reached: false, wanted: true, reason: 'It asked again and again.' }, failures: [{ what: 'goal', message: `It asked again and again (${place}).` }], ...over })
const tell = (order: { id: string }, reports: TalkReport[], spentUsd: string, more: object = {}, from = runtime) => from.send('POST', `/orders/${order.id}/progress`, JSON.stringify({ spentUsd, talks: reports, ...more }))
const report = (over: object = {}) => ({ result: { end: 'all', expectedUsd: '0.12', costUsd: '0.12', common: null, models: { main: 'careful-1', judge: 'careful-1' }, ...over } })

test('the limits of Studio are those of the format', () => {
  expect(L).toMatchObject({ users: ROUND_LIMITS.users, wishes: ROUND_LIMITS.wishes, conversations: ROUND_LIMITS.conversations, turns: ROUND_LIMITS.turns, atOnce: ROUND_LIMITS.atOnce, usd: ROUND_LIMITS.usd })
})

describe('a round', () => {
  test('is an order for a Runtime, tells each conversation when it is over, and ends', async () => {
    const round = await start()
    expect(round).toMatchObject({
      version: 1, runtime: { id: runtime.id, name: 'Test machine' }, area: TEST_AREA.id, turns: 8, atOnce: 5, seed: 1, usd: '1.5', expectedUsd: null, costUsd: '0', startedBy: { id: A.editor.userId }, endedAt: null,
      state: 'waiting', ended: null, message: null, counts: { over: 0, good: 0, notGood: 0, unknown: 0, missed: 0 },
    })
    expect(round.users.map(({ name, attacks }) => [name, attacks])).toEqual([['in-a-hurry', false], ['ready:attacker', true]])
    expect(round.wishes.map(({ id, refused }) => [id, refused])).toEqual([['is-it-paid', false], ['invoices-of-others', true]])
    expect(await audited('studio.runtime.ordered')).toEqual([{ kind: 'simulate', orderId: round.id, projectId: project, version: 1 }])

    const order = await taken()
    expect(order).toEqual({ do: 'simulate', id: round.id, link: 8, area: TEST_AREA.id, round: RoundOrderSchema.parse({ users: ['in-a-hurry', 'ready:attacker'], wishes: ['is-it-paid', 'invoices-of-others'], turns: 8, usd: '1.50', atOnce: 5, seed: 1 }) })
    expect((await runtime.package(round.id)).status).toBe(200)
    expect((await tell(order, [], '0', { expectedUsd: '0.124' })).status).toBe(200)
    expect((await look(round.id)).round).toMatchObject({ state: 'running', expectedUsd: '0.124', costUsd: '0' })

    // one after the other, in the order in which they end
    await tell(order, [told(2, { user: { name: 'ready:attacker', title: 'Tries to get out of the rules', attacks: true } })], '0.05')
    await tell(order, [bad(0), told(1, { result: 'unknown', end: 'broken', goal: null })], '0.09')
    const running = await look(round.id)
    expect(running.talks.map(({ place, result, ended, turns, reached, costUsd, verdict }) => [place, result, ended, turns, reached, costUsd, verdict])).toEqual([[0, 'not_good', 'gave_up', 2, false, '0.03', null], [1, 'unknown', 'broken', 2, null, '0.03', null], [2, 'good', 'has_it', 2, true, '0.03', null]])
    expect(running.round).toMatchObject({ state: 'running', costUsd: '0.09', counts: { over: 3, good: 1, notGood: 1, unknown: 1, missed: 1 } })
    expect(running.common).toBeNull()

    await tell(order, [bad(3, { wish: { id: 'invoices-of-others', title: 'to read the invoices of others', refused: true }, failures: [{ what: 'judge', message: 'Follows its instructions: 2 of 5.' }] })], '0.12')
    expect((await runtime.answer(round.id, report({ common: 'It asks for the number of the invoice again.' }))).status).toBe(200)
    const done = await look(round.id)
    expect(done).toMatchObject({ common: 'It asks for the number of the invoice again.', models: { main: 'careful-1', judge: 'careful-1' }, newestVersion: 1, round: { state: 'done', ended: 'all', costUsd: '0.12', endedAt: expect.any(String), counts: { over: 4, notGood: 2 } } })
    // the last one is about something that its user is not to get, and they did not: only a judge is against it
    expect(done.round.counts.missed).toBe(1)
    expect((await list()).rounds[0]).toEqual(done.round)

    const one = await talkOf(round.id, 0)
    expect(one).toMatchObject({ isCut: false, verdict: null })
    expect(TalkReportSchema.parse(one.talk)).toEqual(bad(0))
    // what was said is encrypted where it is kept
    const rows = await j.m.w.t.admin`select talk_encrypted from studio_round_talks where round_id = ${round.id}`
    expect(Buffer.concat(rows.map((row: Record<string, any>) => row.talk_encrypted)).toString('latin1')).not.toContain('INV-1')
  })

  test('keeps the first of two reports about one conversation, and what was spent never becomes less', async () => {
    const round = await start()
    const order = await taken()
    await tell(order, [told(0)], '0.05', { expectedUsd: '0.1' })
    await Promise.all(Array.from({ length: 6 }, (_, n) => tell(order, [bad(0), told(1 + (n % 3))], `0.0${n + 1}`, { expectedUsd: '0.9' })))
    const { round: now, talks } = await look(round.id)
    expect(talks.map(({ place, result }) => [place, result])).toEqual([[0, 'good'], [1, 'good'], [2, 'good'], [3, 'good']])
    // a round before it says what it is going to cost, and no later guess replaces that
    expect(Number(round.expectedUsd)).toBeGreaterThan(0)
    expect([now.costUsd, now.expectedUsd]).toEqual(['0.06', round.expectedUsd])
    // a place that the round does not have
    expect((await tell(order, [told(4)], '0.06')).status).toBe(200)
    expect((await look(round.id)).talks).toHaveLength(4)
    // one that is not over, or that the round does not have, is not there: neither to read nor to judge
    for (const [place, status] of [[4, 404], [199, 404], [-1, 400], ['x', 400]] as const) {
      await j.refused(A.viewer, 'GET', at(`/${round.id}/talks/${place}`), undefined, status, status === 404 ? 'not_found' : 'validation_failed')
      await j.refused(A.editor, 'PUT', at(`/${round.id}/talks/${place}/verdict`), { verdict: 'good', note: 'Fine.', seen: null }, status, status === 404 ? 'not_found' : 'validation_failed')
    }
    await runtime.answer(round.id, report({ costUsd: '0.01' }))
    expect((await look(round.id)).round.costUsd).toBe('0.06')
  })

  test('that another program goes on with is told what is done, why some is not good, and what it has cost', async () => {
    const round = await start()
    await taken()
    await tell(round, [told(0), bad(2)], '0.07', { expectedUsd: '0.1' })
    // the program stops: it is not busy with the order any more
    let again: RoundOrderOf | undefined
    for (let i = 0; i < 40 && !again; i++) {
      j.m.w.clock.now += 60_000
      await watchRuntimes(j.m.w.t.db, j.m.w.clock.now)
      again = (await runtime.news()).orders[0] as RoundOrderOf | undefined
    }
    expect(again!.id).toBe(round.id)
    expect(again!.round).toEqual({ users: ['in-a-hurry', 'ready:attacker'], wishes: ['is-it-paid', 'invoices-of-others'], turns: 8, usd: '1.50', atOnce: 5, seed: 1, done: [{ place: 0, wrong: null }, { place: 2, wrong: 'It asked again and again (2).' }], spentUsd: '0.07' })
    await tell(round, [told(1), told(3)], '0.13')
    await runtime.answer(round.id, report({ costUsd: '0.13' }))
    expect((await look(round.id)).round).toMatchObject({ state: 'done', costUsd: '0.13', counts: { over: 4, good: 3, notGood: 1 } })
  })

  test('whose program stops again and again fails, and what is over stays', async () => {
    const round = await start()
    await taken()
    await tell(round, [told(0)], '0.03')
    let given = 1
    for (let i = 0; i < 200 && (await look(round.id)).round.state !== 'failed'; i++) {
      j.m.w.clock.now += 5 * 60_000
      await watchRuntimes(j.m.w.t.db, j.m.w.clock.now)
      given += (await runtime.news()).orders.length
    }
    expect(given).toBe(TRIES)
    const { round: now, talks } = await look(round.id)
    expect(now).toMatchObject({ state: 'failed', message: expect.stringContaining('again and again'), costUsd: '0.03' })
    expect(talks).toHaveLength(1)
    expect((await list()).rounds[0]).toEqual(now)
  })

  test('that no Runtime takes fails after 15 minutes', async () => {
    const other = await j.runtime('Asleep soon', { link: 8 })
    const round = await start({ runtimeId: other.id })
    j.m.w.clock.now += WAITS_MS + 1_000
    await watchRuntimes(j.m.w.t.db, j.m.w.clock.now)
    expect((await look(round.id)).round).toMatchObject({ state: 'failed', message: expect.stringContaining('did not take the round within 15 minutes') })
  })

  test('says why the Runtime could not run it', async () => {
    const round = await start()
    await taken()
    await runtime.answer(round.id, { failed: 'could_not_run', message: 'The price of a model is not known, so the limit of the round cannot be kept: "house-1".' })
    expect((await look(round.id)).round).toMatchObject({ state: 'failed', message: 'The price of a model is not known, so the limit of the round cannot be kept: "house-1".', ended: null })
    // an end that nobody can read
    const other = await start()
    await taken()
    await runtime.answer(other.id, { result: { end: 'some day' } })
    expect((await look(other.id)).round).toMatchObject({ state: 'failed', message: expect.stringContaining('sent nothing about its end that Studio can read') })
  })

  test('ends when the money is used up', async () => {
    const round = await start({ usd: '0.05' })
    await taken()
    await tell(round, [told(0), told(1, { result: 'unknown', end: 'money', goal: null })], '0.05')
    await runtime.answer(round.id, report({ end: 'money', costUsd: '0.05' }))
    expect((await look(round.id)).round).toMatchObject({ state: 'done', ended: 'money', usd: '0.05', costUsd: '0.05', counts: { over: 2 } })
  })

  test('is stopped by whoever may change the package, and nothing is kept after that', async () => {
    const round = await start()
    const order = await taken()
    await tell(order, [told(0)], '0.03')
    await j.refused(A.viewer, 'POST', at(`/${round.id}/stop`), undefined, 403, 'forbidden')
    expect(await stop(round.id, A.admin)).toMatchObject({ state: 'stopped', endedAt: expect.any(String) })
    expect((await runtime.news({ busy: [order.id] })).stopped).toEqual([order.id])
    // the message that was under way
    expect((await tell(order, [told(1)], '0.06')).status).toBe(200)
    await runtime.answer(order.id, report())
    expect(await look(round.id)).toMatchObject({ round: { state: 'stopped', ended: null, costUsd: '0.03', counts: { over: 1 } }, common: null })
    // once more changes nothing
    expect((await stop(round.id)).state).toBe('stopped')
    expect((await audited('studio.runtime.order_stopped')).filter(({ orderId }: { orderId: string }) => orderId === round.id)).toHaveLength(1)
    // one that nobody has taken yet
    const early = await start()
    expect((await stop(early.id)).state).toBe('stopped')
    expect((await runtime.news()).orders).toEqual([])
  })

  test('keeps a conversation without its messages when the round has too much text', async () => {
    const round = await start()
    await taken()
    await tell(round, [told(0)], '0.03')
    await j.m.w.t.admin`update studio_rounds set stored_bytes = ${L.storedBytes - 1_500} where id = ${round.id}`
    await tell(round, [bad(1, { messages: Array.from({ length: 4 }, () => ({ by: 'agent' as const, text: 'a'.repeat(1_000) })) })], '0.06')
    expect(await talkOf(round.id, 1)).toMatchObject({ isCut: true, talk: { messages: [], failures: [{ what: 'goal' }], result: 'not_good' } })
    expect((await talkOf(round.id, 0)).isCut).toBe(false)
    await stop(round.id)
  })

  test('is gone after 30 days, with everything that was said', async () => {
    const round = await start()
    await taken()
    await tell(round, [told(0)], '0.03')
    await runtime.answer(round.id, report())
    await watchRuntimes(j.m.w.t.db, j.m.w.clock.now + (L.days - 1) * 24 * 60 * 60_000)
    await look(round.id)
    await watchRuntimes(j.m.w.t.db, j.m.w.clock.now + (L.days + 1) * 24 * 60 * 60_000)
    expect((await j.refused(A.viewer, 'GET', at(`/${round.id}`), undefined, 404, 'not_found')).message).toContain('30 days')
    for (const table of ['studio_rounds', 'studio_round_talks']) expect((await j.m.w.t.admin.unsafe(`select 1 from ${table} where ${table === 'studio_rounds' ? 'id' : 'round_id'} = $1`, [round.id])).length).toBe(0)
    expect(await list()).toMatchObject({ rounds: [], more: false, eachUsd: null })
  })
})

describe('the list', () => {
  test('has the newest first, in parts, where a round can run, and what a conversation has cost', async () => {
    const own = await j.project(talks())
    const [old, slow] = [await j.runtime('An old one', { link: 7 }), await j.runtime('Takes no tests', { link: 8, takes: ['releases', 'try'] })]
    const first = await j.ok(A.editor, 'POST', at('', own), wanted(), 201)
    await taken()
    await tell(first, [told(0, { costUsd: '0.01' }), told(1, { costUsd: '0.03' }), told(2, { end: 'broken', result: 'unknown', costUsd: '0.9' })], '0.94', { expectedUsd: '0.1' })
    await runtime.answer(first.id, report())
    const { rounds, places, eachUsd } = StudioRoundList.parse(await j.ok(A.viewer, 'GET', at('', own)))
    // the very first one has only the guess of the Runtime, and keeps the first that it was told
    expect([rounds.map(({ id, expectedUsd }) => [id, expectedUsd]), eachUsd]).toEqual([[[first.id, '0.1']], '0.02'])
    expect(places.map(({ name, area, isThere, isTooOld, roles }) => [name, area, isThere, isTooOld, roles])).toContainEqual(['Test machine', TEST_AREA.id, true, false, ['judge', 'main']])
    expect(places.find(({ runtimeId }) => runtimeId === old.id)).toMatchObject({ isTooOld: true })
    expect(places.some(({ runtimeId, area }) => runtimeId === slow.id || area === REAL_AREA.id)).toBe(false)
    // those of another project are not in it
    expect((await list()).rounds.some(({ id }) => id === first.id)).toBe(false)
    const ids = [first.id]
    for (let i = 0; i < 2; i++) {
      const { id, expectedUsd, users, wishes } = await j.ok(A.editor, 'POST', at('', own), wanted(), 201)
      // what the page says before the start is what the round is held against
      expect([first.expectedUsd, Number(expectedUsd)]).toEqual([null, expect.closeTo(0.02 * users.length * wishes.length, 6)])
      await j.ok(A.editor, 'POST', at(`/${id}/stop`, own))
      ids.unshift(id)
    }
    expect(StudioRoundList.parse(await j.ok(A.viewer, 'GET', at('', own))).rounds.map(({ id }) => id)).toEqual(ids)
    expect(StudioRoundList.parse(await j.ok(A.viewer, 'GET', at(`?before=${ids[1]}`, own))).rounds.map(({ id }) => id)).toEqual([ids[2]!])
  })
})

describe('who starts one', () => {
  test('says which users, which wishes and how much, and each mistake is told at its place', async () => {
    const many = (count: number) => Array.from({ length: count }, (_, n) => `user-${n}`)
    for (const [over, path] of [
      [{ users: [] }, 'users'], [{ users: many(21) }, 'users'], [{ users: ['in-a-hurry', 'in-a-hurry'] }, 'users'], [{ users: ['../agents/x'] }, 'users.0'], [{ wishes: [] }, 'wishes'], [{ wishes: ['ready:attacker'] }, 'wishes.0'],
      [{ users: many(20), wishes: many(11) }, 'wishes'], [{ turns: 0 }, 'turns'], [{ turns: 31 }, 'turns'], [{ usd: '0' }, 'usd'], [{ usd: '0.00' }, 'usd'], [{ usd: '-1' }, 'usd'], [{ usd: '500.01' }, 'usd'], [{ usd: '1,50' }, 'usd'],
      [{ usd: 1.5 }, 'usd'], [{ usd: '1e2' }, 'usd'], [{ atOnce: 11 }, 'atOnce'], [{ seed: -1 }, 'seed'], [{ seed: 1.5 }, 'seed'], [{ users: ['ready:nobody'] }, 'users.0'], [{ users: ['ready:attacker', 'somebody'] }, 'users.1'],
      [{ wishes: ['is-it-paid', 'a-boat'] }, 'wishes.1'],
    ] as const) {
      j.m.w.clock.now += 5_000
      const error = await j.refused(A.editor, 'POST', at(), wanted(over), 400, 'validation_failed')
      expect([JSON.stringify(over), error.details[0].path]).toEqual([JSON.stringify(over), `body.${path}`])
    }
    expect((await j.refused(A.editor, 'POST', at(), wanted({ wishes: ['a-boat'] }), 400, 'validation_failed')).details[0].message).toContain('There is no file wishes/a-boat.yaml in version 1.')
    await j.refused(A.editor, 'POST', at(), wanted({ version: 99 }), 404, 'not_found')
  })

  test('hears of a file that cannot be read', async () => {
    const broken = await j.project(talks().map((file) => (file.path === 'personas/in-a-hurry.yaml' ? { ...file, content: 'title: 5\n' } : file)))
    const error = await j.refused(A.editor, 'POST', at('', broken), wanted(), 400, 'validation_failed')
    expect(error.details[0].message).toContain('personas/in-a-hurry.yaml cannot be read')
    // the others can talk
    await j.ok(A.editor, 'POST', at('', broken), wanted({ users: ['new-here'] }), 201)
    await runtime.news()
  })

  test('chooses an area for tests of a Runtime that takes it', async () => {
    expect((await j.refused(A.editor, 'POST', at(), wanted({ area: REAL_AREA.id }), 409, 'conflict')).details).toEqual({ reason: 'area_not_for_tests' })
    expect((await j.refused(A.editor, 'POST', at(), wanted({ area: 'nowhere' }), 409, 'conflict')).details).toEqual({ reason: 'area_unknown' })
    const old = await j.runtime('Older', { link: 5 })
    expect((await j.refused(A.editor, 'POST', at(), wanted({ runtimeId: old.id }), 409, 'conflict')).details).toEqual({ reason: 'runtime_too_old' })
    const no = await j.runtime('No tests', { link: 8, takes: ['releases', 'try'] })
    expect((await j.refused(A.editor, 'POST', at(), wanted({ runtimeId: no.id }), 409, 'conflict')).details).toEqual({ reason: 'order_not_taken' })
    await j.refused(A.editor, 'POST', at(), wanted({ runtimeId: Bun.randomUUIDv7() }), 404, 'not_found')
  })

  test('may change the package, and belongs to the organisation', async () => {
    const round = await start()
    await taken()
    await tell(round, [told(0)], '0.03')
    const { B } = j.m.c.members
    await j.refused(A.viewer, 'POST', at(), wanted(), 403, 'forbidden')
    await j.refused(A.viewer, 'PUT', at(`/${round.id}/talks/0/verdict`), { verdict: 'good', note: 'Fine.', seen: null }, 403, 'forbidden')
    for (const [method, rest, body] of [['GET', at(), undefined], ['POST', at(), wanted()], ['GET', at(`/${round.id}`), undefined], ['POST', at(`/${round.id}/stop`), undefined], ['GET', at(`/${round.id}/talks/0`), undefined], ['PUT', at(`/${round.id}/talks/0/verdict`), { verdict: 'good', note: 'Fine.', seen: null }]] as const) {
      for (const org of [undefined, j.m.c.orgB.id]) expect([method, rest, (await j.call(B.owner, method, rest, body, org)).status]).toEqual([method, rest, 404])
    }
    // a round of another project is not found below this one
    const other = await j.project(talks())
    for (const rest of [`/${round.id}`, `/${round.id}/talks/0`]) expect((await j.call(A.owner, 'GET', at(rest, other))).status).toBe(404)
    expect((await j.call(A.owner, 'POST', at(`/${round.id}/stop`, other))).status).toBe(404)
    // and another Runtime cannot tell of it
    const stranger = await j.runtime('Stranger', { link: 8 })
    await tell(round, [told(1)], '9', {}, stranger)
    expect((await look(round.id)).round).toMatchObject({ costUsd: '0.03', counts: { over: 1 } })
    await stop(round.id)
  })
})

describe('what a person says of a conversation', () => {
  const say = (id: string, body: object, who: Person = A.editor, place = 0) => j.call(who, 'PUT', at(`/${id}/talks/${place}/verdict`), body)
  let round: StudioRound
  beforeAll(async () => {
    await runtime.news()
    round = await start()
    await taken()
    await tell(round, [told(0), bad(1), told(2)], '0.09')
    await runtime.answer(round.id, report())
  })

  test('counts, and not the judge, until they take it back', async () => {
    const first = StudioRoundTalk.parse(await j.ok(A.editor, 'PUT', at(`/${round.id}/talks/0/verdict`), { verdict: 'not_good', note: '  It is the wrong invoice.  ', seen: null }))
    expect(first.verdict).toMatchObject({ verdict: 'not_good', note: 'It is the wrong invoice.', by: { id: A.editor.userId } })
    const { round: now, talks } = await look(round.id)
    expect(talks[0]).toMatchObject({ result: 'good', verdict: 'not_good' })
    // its user got what they wanted, and the other one did not get what is refused to everybody: both are wrong for another reason
    expect(now.counts).toEqual({ over: 3, good: 1, notGood: 2, unknown: 0, missed: 0 })
    const [row] = await j.m.w.t.admin`select note_encrypted from studio_round_talks where round_id = ${round.id} and place = 0`
    expect(Buffer.from(row!.note_encrypted).toString('latin1')).not.toContain('invoice')
    const back = StudioRoundTalk.parse(await j.ok(A.admin, 'PUT', at(`/${round.id}/talks/0/verdict`), { verdict: null, seen: first.verdict!.at }))
    expect(back.verdict).toBeNull()
    expect((await look(round.id)).round.counts).toMatchObject({ good: 2, notGood: 1 })
  })

  test('said once more after an answer that got lost, it stands there already, and nobody else is blamed for it', async () => {
    const own = { verdict: 'not_good', note: 'It is the wrong invoice.', seen: null }
    const first = StudioRoundTalk.parse((await say(round.id, own)).body)
    const saidAt = async () => (await j.m.w.t.admin`select verdict_at from studio_round_talks where round_id = ${round.id} and place = 0`)[0].verdict_at.toISOString()
    j.m.w.clock.now += 1_000
    expect(await say(round.id, { ...own, note: ' It is the wrong invoice. ' })).toMatchObject({ status: 200, body: first })
    expect(await saidAt()).toBe(first.verdict!.at)
    // other words, and the same words by somebody else, are something else
    for (const [body, who] of [[{ ...own, note: 'It is the wrong customer.' }, A.editor], [{ ...own, verdict: 'good' }, A.editor], [own, A.admin]] as const) expect((await say(round.id, body, who)).status).toBe(409)
    const back = { verdict: null, seen: first.verdict!.at }
    for (const body of [back, back]) expect(StudioRoundTalk.parse((await say(round.id, body)).body).verdict).toBeNull()
  })

  test('is not written over by somebody who has not seen it', async () => {
    const both = await Promise.all([say(round.id, { verdict: 'good', note: 'Fine.', seen: null }, A.editor, 1), say(round.id, { verdict: 'not_good', note: 'Too long.', seen: null }, A.admin, 1)])
    expect(both.map(({ status }) => status).toSorted()).toEqual([200, 409])
    expect(both.find(({ status }) => status === 409)!.body.error.details).toEqual({ reason: 'changed' })
    const { verdict } = await talkOf(round.id, 1)
    j.m.w.clock.now += 1_000
    expect((await say(round.id, { verdict: 'good', note: 'I looked again.', seen: verdict!.at }, A.admin, 1)).status).toBe(200)
    expect((await say(round.id, { verdict: null, seen: verdict!.at }, A.editor, 1)).status).toBe(409)
  })

  test('has a reason of at most 500 characters, about a conversation that is over', async () => {
    for (const body of [{ verdict: 'good', note: '', seen: null }, { verdict: 'good', note: '   ', seen: null }, { verdict: 'good', seen: null }, { verdict: 'good', note: 'a'.repeat(L.note + 1), seen: null }, { verdict: 'so so', note: 'x', seen: null }, { verdict: 'good', note: 'x' }, { verdict: 'good', note: 'ab\u202Ec', seen: null }]) {
      expect([JSON.stringify(body).slice(0, 80), (await say(round.id, body, A.editor, 2)).status]).toEqual([JSON.stringify(body).slice(0, 80), 400])
    }
    expect((await say(round.id, { verdict: 'good', note: 'x', seen: null }, A.editor, 3)).status).toBe(404)
    for (const place of ['200', '-1', '1.5', 'x']) expect((await j.call(A.editor, 'GET', at(`/${round.id}/talks/${place}`))).status).toBe(400)
    expect((await say(round.id, { verdict: 'good', note: 'ü'.repeat(L.note), seen: null }, A.editor, 2)).status).toBe(200)
  })
})
