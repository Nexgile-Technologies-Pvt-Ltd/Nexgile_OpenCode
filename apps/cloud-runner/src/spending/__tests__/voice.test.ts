/** Dictation in the budgets (CTL-1): the runner sends a recording to a provider itself, so it asks and counts here. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunnerSpendRequest } from '@nexgile/platform-client/internal'
import { UsageAiTokensData } from '@nexgile/platform-client/internal'
import type { LlmConnection } from '@nexgile/shared/config'
import type { RunnerEventEntry } from '../../events-outbox.ts'
import type { PlatformApi } from '../../platform-api.ts'
import { UsageMeter, type SideUsageInput } from '../../telemetry/usage.ts'
import { createSpending, type Spending } from '../spending.ts'
import { speakerOf, voiceCostOf } from '../voice.ts'
import { END, FakePlatform } from './fake-platform.ts'

const MIA = '0b5a8a56-0b45-4d7a-9b6a-111111111111'
const connection = (fields: Partial<LlmConnection>): LlmConnection => ({ slug: 'speech', name: 'Speech', providerType: 'pi', authType: 'api_key', createdAt: 1, ...fields }) as LlmConnection
const OPENAI = connection({ piAuthProvider: 'openai' })
const GEMINI = connection({ slug: 'g', piAuthProvider: 'google', models: ['pi/gemini-3.5-flash'] })
const free = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
const OWN = connection({ slug: 'org-own', providerType: 'pi_compat', models: ['m'], modelPrices: { m: free } })
const GATEWAY = connection({ slug: 'org-gateway', providerType: 'pi_compat', models: ['m'], modelPrices: { m: { ...free, input: 1, output: 1 } } })

let dir: string
let platform: FakePlatform
let events: RunnerEventEntry[]
let meter: UsageMeter
let spending: Spending

const open = (): Spending => {
  const made = createSpending({
    configDir: dir, token: () => 'token', hostedConnection: 'org-platform-default', lookMs: 60_000,
    api: { call: ({ body }: { body: RunnerSpendRequest }) => platform.ask(body) } as unknown as PlatformApi,
    connection: (slug) => [OPENAI, GEMINI, OWN, GATEWAY].find((one) => one.slug === slug) ?? null, connections: () => [OPENAI, OWN],
    report: (side: SideUsageInput) => meter.onSideUsage(side), waiting: () => [],
  })
  meter = new UsageMeter({ configDir: dir, enqueue: (more) => events.push(...more), spending: made.metered })
  made.setEngine({ sessionIds: () => ['chat-1'], has: (id) => id === 'chat-1', connectionOf: () => 'speech', modelOf: () => 'm', newChatConnection: () => undefined, spendingOf: () => ({ payer: null, work: 'chat' }), isWorking: () => false, hasRoom: async () => true, stopAtBudget: () => { throw new Error('no chat stops at a dictation') }, budgetsChanged: () => {}, look: () => {} })
  return made
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'voice-'))
  platform = new FakePlatform(25_000_000)
  events = []
  spending = open()
})
afterEach(async () => {
  await spending.stop()
  rmSync(dir, { recursive: true, force: true })
})
const on = () => spending.onHeartbeat({ budgets: true, version: (platform.version = 1) })
const speak = async (more: Partial<Parameters<Spending['voice']['begin']>[0]> = {}) => {
  const answer = await spending.voice.begin({ person: MIA, connection: OPENAI, model: 'gpt-transcribe', seconds: 60, ...more })
  if (answer.state !== 'go') throw new Error(JSON.stringify(answer))
  return answer
}
const data = () => events.map((event) => event.data as Record<string, unknown>)

describe('a dictation', () => {
  it('counts for who speaks, as work of its own, by the length that the answer names', async () => {
    on()
    ;(await speak()).done({ seconds: 120 })
    expect(platform.asked[0]!.purses[0]).toMatchObject({ payer: MIA, work: 'transcription', needMicrousd: 4_500 })
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ type: 'usage.ai_tokens', userId: MIA })
    expect(data()[0]).toMatchObject({ model: 'gpt-transcribe', connectionKind: 'byok', payer: MIA, work: 'transcription', priced: true, costUsd: 0.009, inputTokens: 0, outputTokens: 0, purse: platform.asked[0]!.purses[0]!.id })
    expect(UsageAiTokensData.safeParse(data()[0]).success).toBe(true)
  })

  it('a second one of the same length is a use of its own', async () => {
    on()
    for (let i = 0; i < 3; i++) (await speak()).done({ seconds: 60 })
    expect(new Set(events.map(({ id }) => id)).size).toBe(3)
    expect(data().reduce((sum, { costUsd }) => sum + (costUsd as number), 0)).toBeCloseTo(0.0135, 9)
  })

  it('leaves nothing in the book, and is told once', async () => {
    on()
    ;(await speak()).done({ seconds: 60 })
    await spending.stop()
    spending = open()
    meter.start()
    spending.settled()
    on()
    expect(events).toHaveLength(1)
  })

  it('that was never taken counts nothing', async () => {
    on()
    ;(await speak()).done(null)
    expect(events).toEqual([])
  })

  it('that the runner was killed in counts with what was sent', async () => {
    on()
    await speak()
    // No end of the call: the process is gone
    spending = open()
    meter.start()
    spending.settled()
    on()
    expect(data()).toEqual([expect.objectContaining({ payer: MIA, work: 'transcription', costUsd: 0.0045, inputTokens: 0, model: 'gpt-transcribe' })])
    expect(events[0]!.userId).toBe(MIA)
  })

  it('is not asked for and not counted while the organisation keeps no budgets', async () => {
    spending.onHeartbeat(undefined)
    ;(await speak()).done({ seconds: 60 })
    expect(await spending.voice.endFor({ person: MIA, connection: OPENAI, model: 'gpt-transcribe' })).toBeNull()
    expect([platform.asked.length, events.length, existsSync(join(dir, 'cloud-spending.json'))]).toEqual([0, 0, false])
  })

  it('of nobody that the platform knows is told without a person', async () => {
    on()
    for (const person of [null, 'no-uuid']) (await speak({ person })).done({ seconds: 60 })
    expect(platform.asked[0]!.purses[0]!.payer).toBeNull()
    expect(data().map(({ payer }) => payer)).toEqual([null, null])
  })
})

describe('at the end of a budget', () => {
  beforeEach(() => {
    platform = new FakePlatform(0)
    on()
  })

  it('no recording leaves, and the notice names the person and no other model', async () => {
    const answer = await spending.voice.begin({ person: MIA, connection: OPENAI, model: 'gpt-transcribe', seconds: 60 })
    const { limitKey: _, group: __, ...end } = END as typeof END & { limitKey?: string }
    expect(answer).toEqual({ state: 'ended', end: { ...end, person: MIA } })
    expect(await spending.voice.endFor({ person: MIA, connection: OPENAI, model: 'gpt-transcribe' })).toMatchObject({ scope: 'person', person: MIA })
    expect(events).toEqual([])
  })

  it('a server of the organisation that costs nothing goes on, also with a model that is in no list', async () => {
    ;(await speak({ connection: OWN, model: 'whisper-1' })).done({ seconds: 60 })
    expect(await spending.voice.endFor({ person: MIA, connection: OWN, model: 'whisper-1' })).toBeNull()
    expect(data()).toEqual([expect.objectContaining({ costUsd: 0, priced: true, work: 'transcription' })])
  })

  it('one without a known price does not', async () => {
    expect((await spending.voice.begin({ person: MIA, connection: GATEWAY, model: 'whisper-1', seconds: 60 })).state).toBe('ended')
  })
})

describe('what it costs', () => {
  const cost = (one: LlmConnection, model: string, use: Parameters<typeof voiceCostOf>[1]) => voiceCostOf({ connection: one, model }, use)
  it('goes by the answer’s own price, then by the length, then by the tokens', () => {
    expect(cost(OPENAI, 'gpt-transcribe', { seconds: 60, costUsd: 0.001 })).toBe(1_000)
    expect(cost(OPENAI, 'gpt-transcribe', { seconds: 60, tokens: { input: 1, output: 1 } })).toBe(4_500)
    const heard = cost(GEMINI, 'gemini-3.5-flash', { seconds: 60, tokens: { input: 1_000, output: 100 } })!
    expect(heard).toBeGreaterThan(0)
    expect(cost(GEMINI, 'gemini-3.5-flash', { seconds: 60 })!).toBeGreaterThan(heard)
    expect(cost(GATEWAY, 'whisper-1', { seconds: 60 })).toBeNull()
  })
  it('without a known price is told as such', async () => {
    on()
    ;(await speak({ connection: GATEWAY, model: 'whisper-1' })).done({ seconds: 60 })
    expect(data()).toEqual([expect.objectContaining({ model: 'whisper-1', priced: false, costUsd: 0 })])
  })
  it('the name of a dictation says who speaks', () => {
    expect([speakerOf('chat-1'), speakerOf(`voice:${MIA}:x`), speakerOf('voice::x')]).toEqual([undefined, MIA, null])
  })
})
