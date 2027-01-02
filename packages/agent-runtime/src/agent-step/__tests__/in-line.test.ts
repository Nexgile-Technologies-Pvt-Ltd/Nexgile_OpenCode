/** A step whose model is at a vendor that takes only so many questions in a minute, while others stand before it (#2215). */
import { describe, expect, test } from 'bun:test'
import type { ModelAnswer, ModelClient, ModelRequest, ModelWatch, RunEvent, TellsOfLine } from '../../contracts/index.ts'
import { MemoryBudgets } from '../../testing/memory-teams.ts'
import { type AgentStepRequest, type CallsAtWork, runAgentStep } from '../index.ts'
import { failure, fails, GOOD, nothingKept, PlayedModel, says, services, stepRequest, TestContext } from './support.ts'

const MINUTE = 60_000
const inLine = (retryAfterMs: number, tries: ModelAnswer['tries'] = []): ModelAnswer => ({ ...(fails('rate_limited', { retryAfterMs }) as Extract<ModelAnswer, { kind: 'failed' }>), inLine: true, tries })
const refused = { connection: 'made-up', model: 'm-1', failure: 'rate_limited' as const }

/** A model with a line before it. `waits`: when to come back, for each time that somebody asks for that. */
class ModelWithLine extends PlayedModel {
  readonly asked: ModelRequest[] = []
  constructor(script: ConstructorParameters<typeof PlayedModel>[0], private readonly waits: number[] = []) {
    super(script)
  }
  async comesBackIn(request: ModelRequest): Promise<number | null> {
    this.asked.push(request)
    return this.waits.shift() ?? null
  }
}
const play = async (model: ModelClient, request: AgentStepRequest = stepRequest(), more: object = {}) => {
  const ctx = new TestContext(nothingKept())
  const parts = services(model as PlayedModel, undefined, { ctx, ...more } as never)
  // how long it waited, whether in the line or because something is away
  const waits: number[] = []
  const { waitFor, sleepUntil } = ctx
  ctx.sleepUntil = async (time) => (waits.push(time.getTime() - ctx.now().getTime()), await sleepUntil.call(ctx, time))
  ctx.waitFor = (async (name: string, options: { until?: Date }) => (waits.push(options.until!.getTime() - ctx.now().getTime()), names.add(name), await waitFor.call(ctx, name, options))) as typeof waitFor
  const names = new Set<string>()
  const result = await runAgentStep(request, parts)
  return { result, names: [...names], sleeps: waits, events: [...parts.record.events.values()] as RunEvent[] }
}
const inTurn = <T extends ModelAnswer>(answers: T[]) => () => answers.shift()!

test('it comes back when its turn is near, and nothing was asked, paid, counted or written down until then', async () => {
  const model = new ModelWithLine([says(GOOD)], [8 * MINUTE, 4 * MINUTE, MINUTE, 20_000])
  const without = await play(new PlayedModel([says(GOOD)]))
  const { result, sleeps, events, names } = await play(model)
  expect(sleeps).toEqual([8 * MINUTE, 4 * MINUTE, MINUTE, 20_000])
  // by it the page of the run says what it waits for
  expect(names).toEqual([`line:${stepRequest().key}/model-1`])
  expect(model.requests).toHaveLength(1)
  expect(result).toMatchObject({ kind: 'done', use: { modelCalls: 1 }, costUsd: '0.0001' })
  expect(events.map(({ type }) => type)).toEqual(without.events.map(({ type }) => type))
})

test('a day in the line is no reason to give up, and the end of the run is', async () => {
  const day = Array.from({ length: 24 * 6 }, () => 10 * MINUTE)
  expect((await play(new ModelWithLine([says(GOOD)], [...day]))).result.kind).toBe('done')
  const until = new Date(new TestContext(nothingKept()).now().getTime() + 25 * MINUTE)
  const model = new ModelWithLine([says(GOOD)], [...day])
  const { result, sleeps } = await play(model, { ...stepRequest(), until })
  expect([failure(result), sleeps, model.requests]).toEqual(['overdue', [10 * MINUTE, 10 * MINUTE, 5 * MINUTE], []])
})

test('a call that had to go back into the line gives back its place and its money, and is not written down', async () => {
  const told: string[] = []
  const callsAtWork: CallsAtWork = { begins: async (_scope, { key }) => (told.push(`begins ${key}`), true), tells: async (_scope, key, said) => (told.push(`${said.length} events of ${key}`), true) }
  const room = { askCall: async () => ({ kind: 'goes' as const, isCounted: true }), endCall: async ({ callKey }: { callKey: string }) => void told.push(`ends ${callKey}`) }
  const budgets = new MemoryBudgets({ now: () => new Date() })
  const { result, sleeps, events } = await play(new PlayedModel([inTurn([inLine(90_000), inLine(0), says(GOOD)])]), stepRequest(), { callsAtWork, room, budgets })
  expect(result).toMatchObject({ kind: 'done', use: { modelCalls: 1 }, costUsd: '0.0001' })
  expect(sleeps).toEqual([90_000, 0])
  const [first, second, third] = told.filter((one) => one.startsWith('begins ')).map((one) => one.slice(7))
  expect(told).toEqual([`begins ${first}`, `0 events of ${first}`, `ends ${first}`, `begins ${second}`, `0 events of ${second}`, `ends ${second}`, `begins ${third}`, `ends ${third}`])
  expect(events.filter(({ type }) => type === 'model.called')).toHaveLength(1)
})

test('what the vendor refused before is written down, uses up none of the tries, and no time of a vendor that is away', async () => {
  const answers = [fails('rate_limited'), ...Array.from({ length: 5 }, () => inLine(30_000, [refused])), fails('rate_limited'), fails('rate_limited'), says(GOOD)]
  const model = new PlayedModel([inTurn(answers)])
  const { result, sleeps, events } = await play(model, { ...stepRequest(), waitsForModel: true, until: new Date(new TestContext(nothingKept()).now().getTime() + 600 * MINUTE) })
  expect(result.kind).toBe('done')
  // the vendor takes some: what was away before has begun again after that
  expect(sleeps).toEqual([10_000, ...Array<number>(5).fill(30_000), 10_000, MINUTE])
  expect(events.filter(({ type }) => type === 'model.called')).toHaveLength(9)
  expect(model.requests.map(({ awaySince }) => awaySince !== undefined)).toEqual([false, true, ...Array<boolean>(5).fill(false), true, true])
})

test('a question that is refused each time, while others are taken, ends as one whose vendor is away', async () => {
  const { result, sleeps } = await play(new PlayedModel([() => inLine(30_000, [refused])]))
  expect([failure(result), sleeps]).toEqual(['model_unavailable', [...Array<number>(5).fill(30_000), 30_000, MINUTE, 5 * MINUTE]])
})

test('somebody in front of a screen stands at the front, and hears soon when there is no answer', async () => {
  const reader = { begins: async () => {}, show: async () => {}, tell: async () => {}, enough: new AbortController().signal }
  const model = new ModelWithLine([inLine(15_000)], [MINUTE])
  const { result, sleeps } = await play(model, { ...stepRequest(), isWatched: true, reader } as AgentStepRequest)
  expect(result.kind).toBe('failed')
  expect(model.asked).toEqual([])
  expect(model.requests.every(({ isWatched }) => isWatched === true)).toBe(true)
  expect(sleeps).toEqual([15_000, 15_000])
  expect((await play(new PlayedModel([says(GOOD)]))).result.kind).toBe('done')
})

describe('the time at work', () => {
  /** A model that stands in the line for `line` milliseconds, and answers after `ms`. */
  const slow = (line: number, ms: number): ModelClient => ({
    highestCost: async () => ({ kind: 'cost', usd: '0.001' }),
    async call(_request: ModelRequest, signal?: AbortSignal, _watch?: ModelWatch, tells?: TellsOfLine) {
      tells?.(true)
      await Bun.sleep(line)
      tells?.(false)
      const cut = new Promise<ModelAnswer>((resolve) => signal?.addEventListener('abort', () => resolve(fails('canceled')), { once: true }))
      return Promise.race([cut, Bun.sleep(ms).then(() => says(GOOD))])
    },
  })

  test('does not go on in the line', async () => {
    const { result } = await play(slow(300, 20))
    expect(result.kind).toBe('done')
    expect(result.use.activeMs).toBeLessThan(200)
    // its limit is shorter than the line
    const limited = await play(slow(300, 20), stepRequest({ limits: { ...stepRequest().agent.limits, activeMs: 150 } } as never))
    expect(limited.result.kind).toBe('done')
  })

  test('goes on after it: a vendor that is too slow is not waited for', async () => {
    const { result } = await play(slow(100, 2_000), stepRequest({ limits: { ...stepRequest().agent.limits, activeMs: 150 } } as never))
    expect(failure(result)).toBe('too_slow')
  })
})
