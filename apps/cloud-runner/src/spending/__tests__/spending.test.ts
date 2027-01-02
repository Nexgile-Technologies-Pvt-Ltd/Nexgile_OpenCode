/** The budgets of a workspace put together (CTL-1): what the key proxy hears before a request, what a chat says at the end, and what a report counts. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BudgetEndNotice } from '@nexgile/core/types'
import type { RunnerSpendRequest } from '@nexgile/platform-client/internal'
import type { LlmConnection } from '@nexgile/shared/config'
import { typingAgent } from '@nexgile/server-core/services/code-completion/agent-name'
import type { PlatformApi } from '../../platform-api.ts'
import { UsageMeter, type SideUsageInput } from '../../telemetry/usage.ts'
import type { RunnerEventEntry } from '../../events-outbox.ts'
import { NO_TOKENS } from '../book.ts'
import { createSpending, SPENDING_FILE, type Spending } from '../spending.ts'
import { END, FakePlatform } from './fake-platform.ts'

const MIA = '0b5a8a56-0b45-4d7a-9b6a-111111111111'
const ADAM = '0b5a8a56-0b45-4d7a-9b6a-222222222222'
const free = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
const connection = (fields: Partial<LlmConnection>): LlmConnection => ({ slug: 'org-models', name: 'Models', providerType: 'pi_compat', authType: 'none', createdAt: 1, ...fields }) as LlmConnection
const OURS = connection({ models: ['m', 'small'], modelPrices: { m: { input: 1, output: 10, cacheRead: 0.1, cacheWrite: 0 }, small: free } })
const MINE = connection({ slug: 'mine', providerType: 'pi_compat', models: ['m'], modelSettings: { useCustomPrices: true, inputPrice: 0, outputPrice: 0 } as never })

let dir: string
let platform: FakePlatform
let payer: string | null
let working: Set<string>
/** Chats that have used what they themselves may cost. */
let full: Set<string>
/** Chats that may cost only so much, and what they heard of their requests. */
let limited: Set<string>
let costs: Array<number | null | undefined>
let stopped: Array<[string, BudgetEndNotice]>
let changes: number
let events: RunnerEventEntry[]
let meter: UsageMeter
let spending: Spending

function open(): Spending {
  const made = createSpending({
    configDir: dir, token: () => 'token', hostedConnection: 'org-platform-default', stopMs: 30, lookMs: 60_000,
    api: { call: ({ body }: { body: RunnerSpendRequest }) => platform.ask(body) } as unknown as PlatformApi,
    connection: (slug) => [OURS, MINE].find((one) => one.slug === slug) ?? null, connections: () => [OURS, MINE],
    report: (side: SideUsageInput) => meter.onSideUsage(side), waiting: () => [],
  })
  meter = new UsageMeter({ configDir: dir, enqueue: (more) => events.push(...more), spending: made.metered })
  made.setEngine({
    sessionIds: () => ['chat-1', 'chat-2'], has: (id) => id.startsWith('chat-'), connectionOf: () => 'org-models', modelOf: () => 'm', newChatConnection: () => 'org-models',
    spendingOf: () => ({ payer, work: 'chat' }), isWorking: (id) => working.has(id),
    hasRoom: async (id) => !full.has(id) && (!limited.has(id) || { ended: (usd) => costs.push(usd) }), stopAtBudget: (id, end) => stopped.push([id, end]), budgetsChanged: () => changes++, look: () => {},
  })
  return made
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'spending-'))
  platform = new FakePlatform(25_000_000)
  payer = MIA; working = new Set(); full = new Set(); limited = new Set(); costs = []; stopped = []; changes = 0; events = []
  spending = open()
})
afterEach(async () => {
  await spending.stop()
  rmSync(dir, { recursive: true, force: true })
})

const on = (version = 1) => spending.onHeartbeat({ budgets: true, version: (platform.version = version) })
const request = (more: Partial<Parameters<Spending['pass']>[0]> = {}, model = 'm') => ({ sessionId: 'chat-1', connectionSlug: 'org-models', method: 'POST', path: '/v1/messages', body: new TextEncoder().encode(JSON.stringify({ model, max_tokens: 1_000, messages: [] })).buffer, encoding: null, ...more })
const pass = (more = {}, model = 'm', signal = new AbortController().signal) => spending.pass(request(more, model), signal)
async function use(output: number, more = {}, model = 'm'): Promise<void> {
  const answer = await pass(more, model)
  if (answer?.state !== 'go') throw new Error(JSON.stringify(answer))
  answer.done({ ...NO_TOKENS, output })
}
const turn = (output: number, costUsd: number, sessionId = 'chat-1') => meter.onTurnUsage({ sessionId, model: 'm', usage: { inputTokens: 0, outputTokens: output }, outputTokens: output, costUsd, totals: { outputTokens: output, costUsd } })()
const counted = () => events.filter(({ type }) => type === 'usage.ai_tokens').map(({ data }) => data as Record<string, unknown>)

describe('a request to a model', () => {
  it('is not looked at while the organisation keeps no budgets', async () => {
    spending.onHeartbeat(undefined)
    expect(await pass()).toBeNull()
    expect(await pass({ path: '/v1/messages/batches' })).toBeNull()
    expect([spending.isOn(), platform.asked.length, existsSync(join(dir, SPENDING_FILE))]).toEqual([false, 0, false])
  })

  it('goes, and is counted for the person of the chat', async () => {
    on()
    await use(1_000)
    turn(1_000, 0.01)
    expect(platform.asked[0]!.purses[0]).toMatchObject({ payer: MIA, work: 'chat' })
    expect(counted()).toEqual([expect.objectContaining({ payer: MIA, work: 'chat', priced: true, costUsd: 0.01, purse: platform.asked[0]!.purses[0]!.id })])
    expect(counted()[0]).not.toHaveProperty('budgetUsd')
  })

  it('for a suggestion while somebody types counts for whoever types, as work of its own', async () => {
    on()
    const agent = typingAgent(ADAM)
    await use(200, { sessionId: agent })
    meter.onSideUsage({ agent, userId: ADAM, connectionSlug: 'org-models', model: 'm', connectionKind: 'byok', tokens: { input: 0, output: 200, cacheRead: 0, cacheWrite: 0 }, costUsd: 0.002 })
    expect(platform.asked[0]!.purses[0]).toMatchObject({ payer: ADAM, work: 'typing' })
    expect(counted()).toEqual([expect.objectContaining({ payer: ADAM, work: 'typing', priced: true, costUsd: 0.002 })])
    expect(events[0]).toMatchObject({ userId: ADAM })
    platform.amount = 0
    on(2)
    // Its end stops no chat
    working.add('chat-1')
    expect(await pass({ sessionId: agent })).toMatchObject({ state: 'refused', message: expect.stringContaining('used up') })
    expect(stopped).toEqual([])
  })

  it('of a chat that may cost only so much: the chat hears what it cost, whether the organisation keeps budgets or not', async () => {
    working.add('chat-1').add('chat-2')
    limited.add('chat-1')
    spending.onHeartbeat(undefined)
    for (const hasBudgets of [false, true]) {
      if (hasBudgets) on()
      costs.length = 0
      await use(50_000)
      // one that failed, and one of a model whose price nobody knows
      const failed = await pass()
      if (failed?.state === 'go') failed.done(null)
      await use(50_000, {}, 'unheard-of')
      expect(costs).toEqual([0.5, null, undefined])
      expect((await pass({ sessionId: 'chat-2' }))?.state).toBe(hasBudgets ? 'go' : undefined)
      expect(costs).toHaveLength(3)
    }
  })

  it('of a chat that has used what it may cost does not leave, whether the organisation keeps budgets or not', async () => {
    working.add('chat-1').add('chat-2')
    full.add('chat-1')
    spending.onHeartbeat(undefined)
    for (const hasBudgets of [false, true]) {
      if (hasBudgets) on()
      const ended = new AbortController()
      const asked = pass({}, 'm', ended.signal)
      // the engine ends the turn, and with it the request, which is not answered before
      expect(await Promise.race([asked, Bun.sleep(10).then(() => 'waits')])).toBe('waits')
      ended.abort()
      expect(await asked).toEqual({ state: 'refused', status: 403, message: 'This work has used what it may cost. Do not try again.' })
      // an engine that does not end it gets the same answer a moment later
      expect(await pass()).toMatchObject({ state: 'refused', status: 403 })
      // what asks no model goes, and so do another chat and one that does not work
      expect(await pass({ method: 'GET', path: '/v1/models', body: undefined })).toBeNull()
      if (hasBudgets) await use(1, { sessionId: 'chat-2' })
      else expect(await pass({ sessionId: 'chat-2' })).toBeNull()
    }
    // the agent's own next step, sent in the moment in which its turn was stopped, does not leave either; what somebody asks for beside the turn does
    working.delete('chat-1')
    expect(await pass({ body: new TextEncoder().encode(JSON.stringify({ model: 'm', messages: [], tools: [{ name: 'Bash' }] })) })).toMatchObject({ state: 'refused', status: 403 })
    await use(1)
    expect(stopped).toEqual([])
  })

  it('of a connection without a key comes this way while money is counted, or one of its models has a price', async () => {
    spending.onHeartbeat(undefined)
    expect(spending.isForAll()).toBe(true)
    const free = createSpending({
      configDir: dir, token: () => 'token', hostedConnection: 'org-platform-default', api: { call: () => Promise.reject(new Error('away')) } as unknown as PlatformApi, connection: () => null,
      connections: () => [connection({ models: ['small', 'unknown-model'], modelPrices: { small: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } } }), connection({ slug: 'org-keyed', authType: 'api_key', models: ['m'], modelPrices: { m: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } } })],
      report: () => {}, waiting: () => [],
    })
    expect(free.isForAll()).toBe(false)
    free.onHeartbeat({ budgets: true, version: 1 })
    expect(free.isForAll()).toBe(true)
    await free.stop()
  })

  it('that lists models or counts tokens is no use of one', async () => {
    on()
    expect([await pass({ method: 'GET', path: '/v1/models', body: undefined }), await pass({ path: '/v1/messages/count_tokens' })]).toEqual([null, null])
  })

  it('whose answer comes later is refused while money is counted, and says why', async () => {
    on()
    expect(await pass({ path: '/v1/messages/batches' })).toEqual({ state: 'refused', status: 403, message: expect.stringContaining('batch') })
  })

  it('at the end of a budget stops the turn, which says whose end it is and what is free', async () => {
    platform.amount = 0
    on()
    working.add('chat-1')
    expect(await pass()).toEqual({ state: 'refused', status: 403, message: expect.stringMatching(/budget of the person .* used up.*2027-01-05.*Do not try again/) })
    const { limitKey: _, ...end } = END
    expect(stopped).toEqual([['chat-1', { ...end, person: MIA, freeModel: { connection: 'org-models', model: 'small', name: 'Small' } } as BudgetEndNotice]])
    // One that no chat shows is only refused, also the title of that chat
    expect(await pass({ sessionId: 'title-chat-1' })).toMatchObject({ state: 'refused', status: 403 })
    expect(stopped).toHaveLength(1)
    expect((await pass({}, 'small'))?.state).toBe('go')
  })

  it('is answered at once when the engine stopped the turn', async () => {
    platform.amount = 0
    on()
    working.add('chat-1')
    const stop = new AbortController()
    const since = performance.now()
    const answer = pass({}, 'm', stop.signal)
    stop.abort()
    await answer
    expect(performance.now() - since).toBeLessThan(25)
  })

  it('of somebody whom the platform cannot know counts for the owner', async () => {
    on()
    payer = 'somebody else'
    await use(10)
    expect(platform.asked[0]!.purses[0]!.payer).toBeNull()
  })
})

describe('before a turn', () => {
  it('the end is known, with the words that the chat needs', async () => {
    platform.amount = 0
    on()
    expect(await spending.before('chat-1')).toMatchObject({ scope: 'person', person: MIA, freeModel: { model: 'small' }, resetsAt: END.resetsAt })
    payer = 'automation:nightly'
    expect(await spending.before('chat-1')).not.toHaveProperty('person')
  })

  it('of a run of an automation is asked before it has a chat, for whoever the automation works for, and with the model that it takes', async () => {
    const run = { automationId: 'nightly_1' }
    platform.amount = 0
    spending.onHeartbeat(undefined)
    expect(await spending.beforeRun(run)).toBeNull()
    expect(platform.asked).toEqual([])
    on()
    expect(await spending.beforeRun(run)).toMatchObject({ scope: 'person', resetsAt: END.resetsAt })
    expect(platform.asked.at(-1)!.purses[0]).toMatchObject({ payer: 'automation:nightly_1', work: 'automation' })
    // whose budget it is knows the platform alone
    expect(await spending.beforeRun({ ...run, connection: 'org-models', model: 'm' })).not.toHaveProperty('person')
    expect(await spending.beforeRun({ ...run, model: 'small' })).toBeNull()
    platform.amount = 1_000_000
    on(2)
    expect(await spending.beforeRun(run)).toBeNull()
  })

  it('what the turn before it used and no report took counts for whoever that one was for', async () => {
    on()
    await use(1_000)
    payer = ADAM
    expect(await spending.before('chat-1')).toBeNull()
    await use(100)
    turn(100, 0.001)
    expect(counted().map((data) => [data.payer, data.costUsd])).toEqual([[MIA, 0.01], [ADAM, 0.001]])
  })

  it('a budget that changed lets the chats that wait ask again, once', () => {
    on(1)
    on(1)
    expect(changes).toBe(1)
    on(2)
    expect(changes).toBe(2)
    spending.onHeartbeat(undefined)
    expect(changes).toBe(3)
  })

  it('after a start what waits asks once, also when a report brought the version of the change before the first heartbeat', async () => {
    on(1)
    await use(1_000)
    const killed = spending
    // Raised while no runner was there; the report of what the last one left is answered with the new version
    platform.version = 2
    changes = 0
    spending = open()
    spending.settled()
    await spending.before('chat-1')
    expect(changes).toBe(0)
    on(2)
    expect(changes).toBe(1)
    on(2)
    expect(changes).toBe(1)
    await killed.stop()
  })
})

describe('what a report counts', () => {
  it('requests that broke off are counted beside the engine\'s sum', async () => {
    on()
    await use(1_000)
    await use(4_000) // the engine never heard the end of this one
    turn(1_000, 0.01)
    expect(counted()).toEqual([expect.objectContaining({ costUsd: 0.01, budgetUsd: 0.05 })])
  })

  it('a turn of an engine that counts the whole chat does not count a broken turn before it again', async () => {
    on()
    await use(2_000)
    await spending.before('chat-1') // its turn never said anything
    await use(1_000)
    turn(3_000, 0.03)
    expect(counted().map((data) => [data.outputTokens, Number((data.costUsd as number).toFixed(6)), data.budgetUsd])).toEqual([[2_000, 0.02, undefined], [1_000, 0.01, undefined]])
  })

  it('a request of the next turn before the last one is saved belongs to the next', async () => {
    on()
    await use(1_000)
    const count = meter.onTurnUsage({ sessionId: 'chat-1', model: 'm', usage: { inputTokens: 0, outputTokens: 1_000 }, outputTokens: 1_000, costUsd: 0.01, totals: { outputTokens: 1_000, costUsd: 0.01 } })
    payer = ADAM
    await spending.before('chat-1')
    await use(500)
    count()
    turn(500, 0.005)
    expect(counted().map((data) => [data.payer, data.costUsd])).toEqual([[MIA, 0.01], [ADAM, 0.005]])
  })

  it('a price that a person entered for a connection of their own is not believed, and one that nobody knows is said', async () => {
    on()
    await use(1_000, { connectionSlug: 'mine' })
    meter.onSideUsage({ sessionId: 'chat-1', agent: 'chat-1', connectionSlug: 'mine', model: 'm', connectionKind: 'byok', tokens: { input: 0, output: 1_000, cacheRead: 0, cacheWrite: 0 }, costUsd: 0 })
    expect(counted()).toEqual([expect.objectContaining({ priced: false, costUsd: 0 })])
  })

  it('a request that the agent of the chat makes beside its turn counts what it costs itself, and the turn counts once', async () => {
    on()
    const beside = (model: string, output: number, costUsd: number) =>
      meter.onSideUsage({ sessionId: 'chat-1', agent: 'chat-1', connectionSlug: 'org-models', model, connectionKind: 'byok', tokens: { input: 0, output, cacheRead: 0, cacheWrite: 0 }, costUsd })
    await use(50_000)
    await use(20, {}, 'small')
    beside('small', 20, 0)
    await use(300)
    beside('m', 300, 0.003)
    turn(50_000, 0.5)
    expect(counted().map(({ model, costUsd, budgetUsd, priced }) => [model, costUsd, budgetUsd, priced])).toEqual([['small', 0, undefined, true], ['m', 0.003, undefined, true], ['m', 0.5, undefined, true]])
    await spending.stop()
    expect(platform.asked.at(-1)!.purses[0]).toMatchObject({ usedMicrousd: 503_000, measuredMicrousd: 0 })
  })

  it('a title counts as a request of its own, for the person of its chat', async () => {
    on()
    await use(300, { sessionId: 'title-chat-2' })
    meter.onSideUsage({ sessionId: 'chat-2', agent: 'title-chat-2', connectionSlug: 'org-models', model: 'm', connectionKind: 'byok', tokens: { input: 0, output: 300, cacheRead: 0, cacheWrite: 0 }, costUsd: 0.003 })
    expect(counted()).toEqual([expect.objectContaining({ payer: MIA, work: 'chat', costUsd: 0.003, purse: platform.asked[0]!.purses[0]!.id })])
    await spending.stop()
    expect(counted()).toHaveLength(1)
    expect(platform.asked.at(-1)!.purses[0]).toMatchObject({ usedMicrousd: 3_000, measuredMicrousd: 0 })
  })

  it('nothing is added to the reports while no budgets are kept', async () => {
    spending.onHeartbeat(undefined)
    turn(1_000, 0.01)
    expect(Object.keys(counted()[0]!).sort()).toEqual(['cacheCreationTokens', 'cacheReadTokens', 'connectionKind', 'costUsd', 'inputTokens', 'model', 'outputTokens'])
  })
})

describe('a runner that stops', () => {
  it('reports what is left and gives everything back; the next one finds nothing', async () => {
    platform.reserve = 1_000_000
    on()
    await use(1_000)
    await spending.stop()
    expect(counted()).toEqual([expect.objectContaining({ payer: MIA, costUsd: 0.01, outputTokens: 1_000 })])
    expect(platform.taken().granted).toBe(0)
    spending = open()
    on()
    spending.settled()
    expect(counted()).toHaveLength(1)
  })

  it('one that was killed: the next one waits for the turns that were saved, which count what they used, before it reports the rest', async () => {
    on()
    await use(1_000)
    const killed = spending
    spending = open()
    on()
    expect(counted()).toEqual([])
    turn(1_000, 0.01)
    spending.settled()
    expect(counted().map(({ costUsd }) => costUsd)).toEqual([0.01])
    await killed.stop()
  })
})
