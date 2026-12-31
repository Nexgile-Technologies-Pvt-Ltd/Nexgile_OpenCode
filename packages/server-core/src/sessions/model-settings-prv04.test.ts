/**
 * PRV-04: the host applies a profile's error limit and custom prices. The error
 * limit stops the turn after that many failed main-agent tool calls in a row and
 * asks the user; a success or a new message starts the count again. Custom prices
 * replace the provider's cost of a turn's billed tokens.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setSessionForSpecsAgent, SPECS_AGENT_MISTAKE_LIMIT } from '@nexgile/shared/agent'
import { addLlmConnection } from '@nexgile/shared/config'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { SessionManager, createManagedSession } from './SessionManager'
import { addTurnUsage, type CumulativeUsage } from './turn-usage'
import { mistakeLimitMessage } from './session-manager/model-settings'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any

// Put config.json back: the connections added here would be a later test file's defaults (DSK-13)
const configFile = join(CONFIG_DIR, 'config.json')
const savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
afterAll(() => {
  if (savedConfig === null) rmSync(configFile, { force: true })
  else writeFileSync(configFile, savedConfig)
})

beforeAll(() => {
  if (!process.env.NEXGILE_CONFIG_DIR) throw new Error('Run from the repository root so the test preload sets NEXGILE_CONFIG_DIR')
  if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  const base = { providerType: 'pi', piAuthProvider: 'openai', authType: 'api_key', createdAt: Date.now() }
  addLlmConnection({ ...base, slug: 'prv04-limit-3', name: 'Limit 3', modelSettings: { consecutiveMistakeLimit: 3 } } as never)
  addLlmConnection({ ...base, slug: 'prv04-no-limit', name: 'No limit', modelSettings: { consecutiveMistakeLimit: 0 } } as never)
  addLlmConnection({ ...base, slug: 'prv04-prices', name: 'Prices', modelSettings: { customModelInfo: { inputPrice: 2, outputPrice: 10 } } } as never)
})

describe('error limit (PRV-04)', () => {
  let tmpRoot: string
  let sm: SessionManager

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'prv04-'))
    sm = new SessionManager()
  })
  afterEach(() => rmSync(tmpRoot, { recursive: true, force: true }))

  function build(id: string, connection: string) {
    const workspace = { id: 'ws_test', name: 'T', rootPath: tmpRoot, createdAt: Date.now() }
    const managed: Any = createManagedSession({ id, name: 't', llmConnection: connection } as Any, workspace as never, { messagesLoaded: true })
    managed.isProcessing = true
    const stops: string[] = []
    managed.agent = { stopTurn: () => { stops.push('stop'); return true }, forceAbort: () => stops.push('abort') }
    ;(sm as Any).sessions.set(id, managed)
    const sent: Any[] = []
    ;(sm as Any).sendEvent = (event: Any) => { sent.push(event) }
    return { managed, stops, sent }
  }
  let n = 0
  const result = (id: string, isError: boolean, parentToolUseId?: string) =>
    (sm as Any).processEvent((sm as Any).sessions.get(id), { type: 'tool_result', toolUseId: `tu${++n}`, toolName: 'Read', result: isError ? 'Error: no such file' : 'ok', isError, ...(parentToolUseId ? { parentToolUseId } : {}) })

  it('stops after three failed tool calls in a row and asks the user', async () => {
    const { managed, stops, sent } = build('s1', 'prv04-limit-3')
    await result('s1', true)
    await result('s1', true)
    expect(stops).toEqual([])
    await result('s1', true)
    expect(stops).toEqual(['stop'])
    expect(managed.stopRequested).toBe(true)
    const notice = managed.messages.at(-1)
    expect(notice).toMatchObject({ role: 'info', infoLevel: 'warning', content: mistakeLimitMessage(3) })
    expect(sent.some(e => e.type === 'info' && e.level === 'warning' && e.message === mistakeLimitMessage(3))).toBe(true)
    // Silent stop: no "Response interrupted" line next to the notice
    expect(managed.messages.some((m: Any) => m.content === 'Response interrupted')).toBe(false)
  })

  it('a successful call starts the count again; subagent calls do not count', async () => {
    const { stops } = build('s2', 'prv04-limit-3')
    await result('s2', true)
    await result('s2', true)
    await result('s2', false)
    await result('s2', true)
    await result('s2', true)
    await result('s2', true, 'parent-task')
    expect(stops).toEqual([])
  })

  it('0 means no limit', async () => {
    const { stops } = build('s3', 'prv04-no-limit')
    for (let i = 0; i < 6; i++) await result('s3', true)
    expect(stops).toEqual([])
  })
})

describe('the error limit of a Specs agent (#2417)', () => {
  let tmpRoot: string
  let sm: SessionManager
  const ends: Any[] = []
  const marked: string[] = []

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'mistakes-'))
    sm = new SessionManager()
    sm.onSessionComplete((e) => { ends.push(e) })
  })
  afterEach(() => {
    for (const id of marked.splice(0)) setSessionForSpecsAgent(id, false)
    ends.length = 0
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  function build(id: string, connection: string | undefined, forSpecs = true) {
    const workspace = { id: 'ws_test', name: 'T', rootPath: tmpRoot, createdAt: Date.now() }
    const managed: Any = createManagedSession({ id, name: 't', ...(connection ? { llmConnection: connection } : {}) } as Any, workspace as never, { messagesLoaded: true })
    managed.isProcessing = true
    const stops: string[] = []
    managed.agent = { stopTurn: () => { stops.push('stop'); return true }, forceAbort: () => stops.push('abort') }
    ;(sm as Any).sessions.set(id, managed)
    ;(sm as Any).sendEvent = () => {}
    if (forSpecs) {
      setSessionForSpecsAgent(id, true)
      marked.push(id)
    }
    return { managed, stops }
  }
  let n = 0
  const result = (id: string, isError: boolean) =>
    (sm as Any).processEvent((sm as Any).sessions.get(id), { type: 'tool_result', toolUseId: `ma${++n}`, toolName: 'propose_document', result: isError ? 'Invalid arguments' : 'ok', isError })

  it('stops after 20 failed calls in a row, also when the connection says nothing, and its end says so once', async () => {
    const { managed, stops } = build('m1', 'prv04-prices')
    for (let i = 0; i < SPECS_AGENT_MISTAKE_LIMIT - 1; i++) await result('m1', true)
    expect(stops).toEqual([])
    await result('m1', true)
    expect(SPECS_AGENT_MISTAKE_LIMIT).toBe(20)
    expect(stops).toEqual(['stop'])
    await (sm as Any).onProcessingStopped('m1', 'interrupted')
    expect(ends).toHaveLength(1)
    expect(ends[0]).toMatchObject({ sessionId: 'm1', reason: 'interrupted', mistakes: 20 })
    expect(managed.turnMistakes).toBeUndefined()
  })

  it('calls that are refused between ones that work are no reason to stop', async () => {
    const { stops } = build('m2', 'prv04-prices')
    for (let i = 0; i < 60; i++) await result('m2', i % 10 !== 9)
    expect(stops).toEqual([])
  })

  it('what the connection says wins: three, or no limit; and a session of a person has none by itself', async () => {
    const three = build('m3', 'prv04-limit-3')
    for (let i = 0; i < 3; i++) await result('m3', true)
    expect(three.stops).toEqual(['stop'])
    const none = build('m4', 'prv04-no-limit')
    const person = build('m5', 'prv04-prices', false)
    for (let i = 0; i < 40; i++) await Promise.all([result('m4', true), result('m5', true)])
    expect([none.stops, person.stops]).toEqual([[], []])
  })
})

describe('custom prices (PRV-04)', () => {
  it('replace the provider cost of the turn', () => {
    const usage: CumulativeUsage = { outputTokens: 0, costUsd: 0 }
    const prices = { input: 2, output: 10, cacheReads: 0, cacheWrites: 0 }
    addTurnUsage(usage, { inputTokens: 900, outputTokens: 100, costUsd: 99, billedTokens: { input: 500_000, output: 100_000, cacheRead: 0, cacheWrite: 0 } }, prices)
    expect(usage.costUsd).toBeCloseTo(1 + 1, 10)
    expect(usage.outputTokens).toBe(100)
  })

  it('keep tracking running totals so removing the prices later counts nothing twice', () => {
    const usage: CumulativeUsage = { outputTokens: 0, costUsd: 0 }
    const prices = { input: 1, output: 1, cacheReads: 0, cacheWrites: 0 }
    addTurnUsage(usage, { inputTokens: 0, outputTokens: 0, runningTotals: { costUsd: 5, outputTokens: 50 }, billedTokens: { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 } }, prices)
    expect(usage.costUsd).toBeCloseTo(1, 10)
    // Prices removed: only the change since the last totals is added
    addTurnUsage(usage, { inputTokens: 0, outputTokens: 0, runningTotals: { costUsd: 6, outputTokens: 60 } })
    expect(usage.costUsd).toBeCloseTo(2, 10)
  })

  it('a session on a priced profile shows the priced cost; others keep the provider cost', async () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'prv04-cost-'))
    try {
      const sm = new SessionManager()
      ;(sm as Any).sendEvent = () => {}
      const workspace = { id: 'ws_test', name: 'T', rootPath: tmpRoot, createdAt: Date.now() }
      const usage = { inputTokens: 1000, outputTokens: 1_000_000, costUsd: 3, billedTokens: { input: 1_000_000, output: 1_000_000, cacheRead: 0, cacheWrite: 0 } }
      const costOf = async (id: string, connection: string) => {
        const managed: Any = createManagedSession({ id, name: 't', llmConnection: connection } as Any, workspace as never, { messagesLoaded: true })
        ;(sm as Any).sessions.set(id, managed)
        await (sm as Any).processEvent(managed, { type: 'complete', usage })
        return managed.tokenUsage.costUsd
      }
      // 1M input at $2 + 1M output at $10
      expect(await costOf('c1', 'prv04-prices')).toBeCloseTo(12, 10)
      expect(await costOf('c2', 'prv04-limit-3')).toBeCloseTo(3, 10)
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true })
    }
  })
})
