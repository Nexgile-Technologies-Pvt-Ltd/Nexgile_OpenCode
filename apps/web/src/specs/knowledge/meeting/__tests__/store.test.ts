/** KNW-4: what the panel knows while its requests are on their way, late, refused, or crossed by those of somebody else. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type MeetingPoint, type MeetingPoints, type PlatformErrorCode } from '@nexgile/platform-client'
import { createMeetingStore, TAKE_AT_ONCE, type MeetingClient } from '../store'
import { criterion, deep, FILE, meeting, ORG, page, point, PROJECT, question, reading } from './fixtures'

interface Call { id: string; input: { params: Record<string, string>; body?: unknown }; answer(value: unknown): void; refuse(error: unknown): void }
function setup() {
  const calls: Call[] = []
  const client = { call: (id: string, input: Call['input']) => new Promise((answer, refuse) => calls.push({ id, input, answer, refuse })) } as unknown as MeetingClient
  const store = createMeetingStore(client, { orgId: ORG, projectId: PROJECT, fileId: FILE })
  return { calls, store, ids: () => calls.map((c) => c.id.replace('specs.', '')) }
}
const settle = () => new Promise((done) => setTimeout(done, 0))
const refusal = (status: number, code: PlatformErrorCode, details?: Record<string, unknown>) => new PlatformApiError({ status, code, message: code, routeId: 'specs.meetings.get', ...(details && { details }) })
const [a, b] = [point({ short: 'a' }), point({ short: 'b' })]
async function ready(points: MeetingPoint[] = [a, b], over: Partial<MeetingPoints> = {}) {
  const all = setup()
  void all.store.load()
  all.calls[0]!.answer(meeting(points, over))
  await settle()
  return all
}
const ticks = (store: ReturnType<typeof setup>['store']) => store.snapshot().meeting!.points.map((p) => p.ticked)

describe('the store of a meeting', () => {
  test('is loading, then ready; a second read that fails keeps what is there', async () => {
    const { calls, store } = await ready()
    expect(store.snapshot()).toMatchObject({ status: 'ready', busy: null, problem: null })
    void store.load()
    calls[1]!.refuse(refusal(500, 'internal'))
    await settle()
    expect(store.snapshot()).toMatchObject({ status: 'ready', problem: null })
  })
  test('the first read that fails says why, and the next one can work', async () => {
    const { calls, store } = setup()
    expect(store.snapshot().status).toBe('loading')
    void store.load()
    calls[0]!.refuse(refusal(404, 'not_found'))
    await settle()
    expect(store.snapshot()).toMatchObject({ status: 'failed', meeting: null, problem: { gone: true } })
    void store.load()
    calls[1]!.answer(meeting([a]))
    await settle()
    expect(store.snapshot().status).toBe('ready')
  })
  test('of two reads the later one counts, in whatever order they answer', async () => {
    const { calls, store } = setup()
    void store.load()
    void store.load()
    calls[1]!.answer(meeting([b]))
    await settle()
    calls[0]!.answer(meeting([a]))
    await settle()
    expect(store.snapshot().meeting!.points.map((p) => p.short)).toEqual(['b'])
  })

  test('ticks show at once, go one after the other, and are never thrown back by an older answer', async () => {
    const { calls, store, ids } = await ready()
    void store.load()
    void store.tick(a.id, false)
    void store.tick(b.id, false)
    expect(ticks(store)).toEqual([false, false])
    calls[1]!.answer(meeting([a, b]))
    await settle()
    expect(ticks(store)).toEqual([false, false])
    // one request at a time
    expect(ids()).toEqual(['meetings.get', 'meetings.get', 'meetings.update'])
    calls[2]!.answer(meeting([{ ...a, ticked: false }, b]))
    await settle()
    expect(calls[3]!.input).toEqual({ params: { orgId: ORG, projectId: PROJECT, fileId: FILE, pointId: b.id }, body: { ticked: false } })
    calls[3]!.answer(null)
    await settle()
    // the truth is read once, after the last one
    expect(ids().slice(4)).toEqual(['meetings.get'])
    calls[4]!.answer(meeting([{ ...a, ticked: false }, { ...b, ticked: false }]))
    await settle()
    expect(ticks(store)).toEqual([false, false])
  })
  test('a tick that is refused goes back and says why', async () => {
    const { calls, store } = await ready()
    void store.tick(a.id, false)
    await settle()
    calls[1]!.refuse(refusal(403, 'forbidden'))
    await settle()
    expect(ticks(store)).toEqual([true, true])
    expect(store.snapshot().problem).not.toBeNull()
  })

  test('a press waits for the ticks, goes once however often it is pressed, and tells which cards it took', async () => {
    const { calls, store, ids } = await ready()
    void store.tick(b.id, false)
    const first = store.suggest([a.id])
    const second = store.suggest([a.id])
    // the button says so at once
    expect(store.snapshot().busy).toBe('suggest')
    await settle()
    expect(ids()).toEqual(['meetings.get', 'meetings.update'])
    calls[1]!.answer(null)
    await settle()
    const presses = calls.filter((c) => c.id === 'specs.meetings.suggest')
    expect(presses.map((c) => c.input.body)).toEqual([{ points: [a.id] }])
    presses[0]!.answer(meeting([{ ...a, state: 'done' }, b]))
    expect(await first).toBe(true)
    expect(await second).toBe(false)
    expect(store.snapshot()).toMatchObject({ busy: null, taken: [a.id] })
  })
  test('a tick that is set while a press is on its way is newer than its answer, and the press still ends', async () => {
    const { calls, store, ids } = await ready()
    const press = store.suggest([a.id])
    await settle()
    void store.tick(b.id, false)
    await settle()
    calls[1]!.answer(meeting([{ ...a, state: 'done' }, b]))
    expect(await press).toBe(true)
    expect([store.snapshot().busy, ...ticks(store)]).toEqual([null, true, false])
    calls[2]!.answer(null)
    await settle()
    expect(ids().at(-1)).toBe('meetings.get')
  })
  test('a press that is refused keeps the cards, says why and reads again', async () => {
    const { calls, store, ids } = await ready()
    const press = store.suggest([a.id])
    await settle()
    calls[1]!.refuse(refusal(429, 'rate_limited'))
    expect(await press).toBe(false)
    expect(store.snapshot()).toMatchObject({ busy: null, taken: [], problem: { key: expect.any(String) } })
    expect(ids().at(-1)).toBe('meetings.get')
    expect(store.snapshot().meeting!.points).toHaveLength(2)
    store.clearProblem()
    expect(store.snapshot().problem).toBeNull()
  })
  test('another place sets the tick with it', async () => {
    const { calls, store } = await ready()
    const place = store.place(a.id, { type: 'new', title: 'Returns', folder: ['Shop'] })
    expect(store.snapshot().busy).toEqual({ place: a.id })
    expect(calls[1]!.input.body).toEqual({ place: { type: 'new', title: 'Returns', folder: ['Shop'] }, ticked: true })
    calls[1]!.answer(meeting([{ ...a, place: page('Returns', ['Shop']) }, b]))
    expect(await place).toBe(true)
  })

  test('a missing AI connection is told apart from every other refusal', async () => {
    for (const [error, isSetup] of [[refusal(409, 'agent_not_ready', { reason: 'no_connection' }), true], [refusal(429, 'quota_exceeded'), undefined], [refusal(409, 'conflict', { reason: 'no_text' }), undefined]] as const) {
      const { calls, store } = await ready([], { reading: null })
      const press = store.read(false)
      expect(store.snapshot().busy).toBe('read')
      expect(calls[1]!.input.body).toEqual({ again: false })
      calls[1]!.refuse(error)
      expect(await press).toBe(false)
      expect(store.snapshot().problem?.isSetup).toBe(isSetup)
    }
  })
  test('stopping cancels the job of the agent and reads what is there', async () => {
    const { calls, store, ids } = await ready([a], { reading: reading({ state: 'reading', jobId: FILE }) })
    void store.stop(FILE)
    expect(store.snapshot().busy).toBe('stop')
    expect(calls[1]).toMatchObject({ id: 'specs.agentJobs.cancel', input: { params: { orgId: ORG, jobId: FILE } } })
    calls[1]!.answer({})
    await settle()
    expect(ids().at(-1)).toBe('meetings.get')
    // it was done already: the page says so, and reads what there is
    void store.stop(FILE)
    calls.at(-1)!.refuse(refusal(409, 'conflict'))
    await settle()
    expect(store.snapshot()).toMatchObject({ busy: null, problem: { key: expect.any(String) } })
  })
  test('whoever stopped listening hears nothing', async () => {
    const { store } = await ready()
    let heard = 0
    const stop = store.subscribe(() => heard++)
    store.clearProblem()
    stop()
    store.clearProblem()
    expect(heard).toBe(1)
  })
})

describe('decisions with everything they need (SOU-4)', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => deep({ short: `d${i}`, criteria: [criterion()] }))
  const done = (p: MeetingPoint): MeetingPoint => ({ ...p, state: 'done', criteria: p.criteria.map((c) => ({ ...c, state: 'done' as const })) })

  test('many go a few at a time, and how far it is stands there; what was said to be done is what was sent', async () => {
    const points = many(TAKE_AT_ONCE + 2)
    const { calls, store, ids } = await ready(points)
    const press = store.suggest(points.map((p) => p.id))
    await settle()
    expect(store.snapshot()).toMatchObject({ busy: 'suggest', far: { done: 0, of: points.length } })
    expect((calls[1]!.input.body as { points: string[] }).points).toEqual(points.slice(0, TAKE_AT_ONCE).map((p) => p.id))
    // a second press while it works sends nothing
    expect(await store.suggest([points[0]!.id])).toBe(false)
    calls[1]!.answer(meeting(points.map((p, i) => (i < TAKE_AT_ONCE ? done(p) : p))))
    await settle()
    expect(store.snapshot()).toMatchObject({ busy: 'suggest', far: { done: TAKE_AT_ONCE, of: points.length } })
    calls[2]!.answer(meeting(points.map(done)))
    expect(await press).toBe(true)
    expect(ids()).toEqual(['meetings.get', 'meetings.suggest', 'meetings.suggest'])
    expect(store.snapshot()).toMatchObject({ busy: null, far: null, taken: points.flatMap((p) => [p.id, p.criteria[0]!.id]) })
  })
  test('it breaks off in the middle: what came before is said, and why the rest did not go', async () => {
    const points = many(TAKE_AT_ONCE + 2)
    const { calls, store } = await ready(points)
    const press = store.suggest(points.map((p) => p.id))
    await settle()
    calls[1]!.answer(meeting(points.map((p, i) => (i < TAKE_AT_ONCE ? done(p) : p))))
    await settle()
    calls[2]!.refuse(refusal(500, 'internal'))
    expect(await press).toBe(false)
    expect(store.snapshot()).toMatchObject({ busy: null, far: null, problem: { retryable: true } })
    expect(store.snapshot().taken).toHaveLength(TAKE_AT_ONCE * 2)
  })
  test('without criteria it is one request, as before', async () => {
    const points = Array.from({ length: 40 }, (_, i) => point({ short: `p${i}` }))
    const { calls, store } = await ready(points)
    void store.suggest(points.map((p) => p.id))
    await settle()
    expect((calls[1]!.input.body as { points: string[] }).points).toHaveLength(40)
    expect(store.snapshot().far).toBeNull()
  })
  test('the tick of a criterion shows at once, and is thrown back when it is refused', async () => {
    const [p] = many(1)
    const { calls, store } = await ready([p!])
    const on = () => store.snapshot().meeting!.points[0]!.criteria[0]!.ticked
    void store.tick(p!.criteria[0]!.id, false)
    expect(on()).toBe(false)
    await settle()
    expect(calls[1]!.input).toMatchObject({ params: { pointId: p!.criteria[0]!.id }, body: { ticked: false } })
    calls[1]!.refuse(refusal(500, 'internal'))
    await settle()
    expect(on()).toBe(true)
  })
  test('an answer, the cases and the questions to people: each once, and a refusal keeps what is there', async () => {
    const q = question()
    const { calls, store, ids } = await ready([deep({ questions: [q] })])
    void store.answer(q.id, { answer: 'chosen', choice: 1 })
    expect(store.snapshot().busy).toEqual({ question: q.id })
    expect(await store.answer(q.id, { answer: 'skip' })).toBe(false)
    expect(calls[1]!.input).toEqual({ params: { orgId: ORG, projectId: PROJECT, fileId: FILE, questionId: q.id }, body: { answer: 'chosen', choice: 1 } })
    calls[1]!.refuse(refusal(409, 'conflict', { reason: 'point_taken' }))
    await settle()
    expect(store.snapshot().busy).toBeNull()
    expect(store.snapshot().problem).not.toBeNull()
    calls[2]!.answer(meeting([deep({ questions: [q] })]))
    await settle()
    void store.askPeople([q.id])
    void store.findCases()
    expect(ids().slice(3)).toEqual(['meetings.ask'])
    calls[3]!.answer(meeting([]))
    await settle()
    void store.findCases()
    calls[4]!.refuse(refusal(409, 'agent_not_ready' as PlatformErrorCode))
    await settle()
    expect(store.snapshot().problem).toMatchObject({ isSetup: true })
  })
})
