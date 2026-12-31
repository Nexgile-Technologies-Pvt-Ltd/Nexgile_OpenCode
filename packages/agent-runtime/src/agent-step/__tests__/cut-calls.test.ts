/** What an agent step tells about a call of its model while it is on its way, and when it is broken off (SEE-7). */
import { describe, expect, test } from 'bun:test'
import { type ModelAnswer, type RunEvent, RunCanceled } from '../../contracts/index.ts'
import { checkEvent } from '../../record/event-schemas.ts'
import { type CallAtWork, type CallsAtWork, type NamedEvent, runAgentStep } from '../index.ts'
import { calls, GOOD, nothingKept, PlayedGateway, PlayedModel, readInvoice, says, services, stepRequest, TestContext } from './support.ts'

type Told = ['begins', CallAtWork] | ['tells', string, readonly NamedEvent[]]
class NotedCalls implements CallsAtWork {
  readonly told: Told[] = []
  constructor(private readonly answers: { begins?: boolean; tells?: boolean | Error } = {}) {}
  async begins(_scope: unknown, call: CallAtWork): Promise<boolean> {
    this.told.push(['begins', call])
    return this.answers.begins ?? true
  }
  async tells(_scope: unknown, key: string, said: readonly NamedEvent[]): Promise<boolean> {
    this.told.push(['tells', key, said])
    if (this.answers.tells instanceof Error) throw this.answers.tells
    return this.answers.tells ?? true
  }
}
class NotedRoom {
  readonly ended: string[] = []
  askCall = async () => ({ kind: 'goes' as const, isCounted: true })
  endCall = async ({ callKey }: { callKey: string }) => void this.ended.push(callKey)
}
const CUT: ModelAnswer = { kind: 'failed', code: 'canceled', message: '', retryAfterMs: null, model: { connection: 'made-up', model: 'm-1', version: null }, usage: { input: 100, output: 7, cacheRead: 0, cacheWrite: 0, estimated: true }, costUsd: '0.00005', tries: [{ connection: 'made-up', model: 'm-1', failure: 'canceled' }] }

/** One step whose run is canceled as soon as its model is asked. `answer`: what the model says to that. */
async function canceled(answer: ModelAnswer | Error, atWork: NotedCalls, more: object = {}) {
  const room = new NotedRoom()
  const model = new PlayedModel([async () => (parts.ctx.cancelRun(), await Bun.sleep(1), answer instanceof Error ? Promise.reject(answer) : answer)])
  const parts = services(model, undefined, { callsAtWork: atWork, room, ...more } as never)
  await expect(runAgentStep(stepRequest(), parts)).rejects.toBeInstanceOf(RunCanceled)
  // what the step told last comes a moment after the engine has let it go
  await Bun.sleep(20)
  return { room, model, events: [...parts.record.events.values()] }
}
const valid = (events: readonly NamedEvent[]) => events.map(({ key, event }) => (checkEvent(event), { key, ...event }))

describe('before each call', () => {
  test('it is kept with the name of its event and the most that it can cost, and the record is as before', async () => {
    const atWork = new NotedCalls()
    const gateway = new PlayedGateway({ 'get-invoice': () => ({ kind: 'done', output: { status: 'open' }, receipt: 'seen' }) })
    const parts = services(new PlayedModel([says('', calls(['get-invoice', { number: 'R-1' }])), says(GOOD)]), gateway, { callsAtWork: atWork })
    await runAgentStep(stepRequest({ tools: [readInvoice] }), parts)
    const begun = atWork.told.flatMap((one) => (one[0] === 'begins' ? [one[1]] : []))
    expect(begun).toHaveLength(2)
    expect(atWork.told).toHaveLength(2)
    // the event that comes has exactly this name: with it, the call is not at work any more
    const keys = [...parts.record.events].filter(([, event]) => (event as RunEvent).type === 'model.called').map(([key]) => key)
    expect(begun.map(({ eventKey }) => eventKey)).toEqual(keys)
    for (const { key, eventKey, most } of begun) {
      expect(eventKey).toBe(`${key}/event/model.called`)
      checkEvent(most)
      expect(most).toMatchObject({ type: 'model.called', failure: 'canceled', costUsd: '0.001', usage: { estimated: true } })
    }
  })

  test('a run that is over by then asks no model, and gives its place back', async () => {
    const [atWork, room, model] = [new NotedCalls({ begins: false }), new NotedRoom(), new PlayedModel([says(GOOD)])]
    const parts = services(model, undefined, { callsAtWork: atWork, room } as never)
    await expect(runAgentStep(stepRequest(), parts)).rejects.toBeInstanceOf(RunCanceled)
    expect([model.requests.length, new Set(room.ended).size, parts.record.events.size]).toEqual([0, 1, 0])
  })
})

describe('a call that is broken off with its run', () => {
  test('says what it has used, for the end of the run, which gives its place back too', async () => {
    const atWork = new NotedCalls()
    const { room, model, events } = await canceled(CUT, atWork)
    const [begins, tells] = atWork.told as [Extract<Told, { 0: 'begins' }>, Extract<Told, { 0: 'tells' }>]
    expect(tells[1]).toBe(begins[1].key)
    expect(valid(tells[2])).toMatchObject([{ key: begins[1].eventKey, type: 'model.called', failure: 'canceled', costUsd: '0.00005', usage: { output: 7, estimated: true } }])
    expect([model.requests[0]!.tellsWhenCut, events, room.ended]).toEqual([true, [], []])
  })

  test('that says nothing counts with the most', async () => {
    const atWork = new NotedCalls()
    await canceled(new Error('It is gone.'), atWork)
    const [begins, tells] = atWork.told as [Extract<Told, { 0: 'begins' }>, Extract<Told, { 0: 'tells' }>]
    expect(tells[2]).toEqual([{ key: begins[1].eventKey, event: begins[1].most }])
  })

  test('that had not gone out is none', async () => {
    const atWork = new NotedCalls()
    await canceled({ ...CUT, usage: null, costUsd: '0', tries: [] } as ModelAnswer, atWork)
    expect(atWork.told.at(-1)).toMatchObject(['tells', expect.any(String), []])
  })

  test('whose answer was there in the same moment is told as an answer', async () => {
    const atWork = new NotedCalls()
    await canceled(says(GOOD), atWork)
    expect(valid(atWork.told.at(-1)![2] as readonly NamedEvent[])).toMatchObject([{ failure: null, costUsd: '0.0001', usage: { output: 20, estimated: false } }])
  })

  test('gives its place back itself when the end of the run has come before it, and nobody keeps calls', async () => {
    expect((await canceled(CUT, new NotedCalls({ tells: false }))).room.ended).toHaveLength(1)
    expect((await canceled(CUT, new NotedCalls(), { callsAtWork: undefined })).room.ended).toHaveLength(1)
    // nobody knows whether it was kept: then the end of the run tells it with the most, and the place is its
    expect((await canceled(CUT, new NotedCalls({ tells: new Error('The database is away.') }))).room.ended).toEqual([])
  })
})

test('a call that the time of its step ends is in the record, with its cost, and counts once', async () => {
  const atWork = new NotedCalls()
  const model = new PlayedModel([(_request, signal) => new Promise((resolve) => signal.addEventListener('abort', () => resolve(CUT), { once: true }))])
  const parts = services(model, undefined, { ctx: new TestContext(nothingKept()), callsAtWork: atWork })
  const request = stepRequest()
  const result = await runAgentStep({ ...request, agent: { ...request.agent, limits: { ...request.agent.limits, activeMs: 60 } } }, parts)
  expect(result).toMatchObject({ kind: 'failed', code: 'too_slow' })
  expect([...parts.record.events.values()].filter((event) => (event as RunEvent).type === 'model.called')).toMatchObject([{ failure: 'canceled', costUsd: '0.00005' }])
  expect(atWork.told.map(([what]) => what)).toEqual(['begins'])
})
