import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { saveSession } from '../../../shared/src/sessions/storage.ts'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { addTurnUsage, branchStartTotals, type CumulativeUsage } from './turn-usage.ts'

const turn = (costUsd: number, outputTokens: number) => ({
  inputTokens: 1000,
  outputTokens: 7, // main loop only; ignored when running totals are present
  costUsd,
  runningTotals: { costUsd, outputTokens },
})

describe('addTurnUsage', () => {
  it('sums per-turn usage from backends without running totals (Pi)', () => {
    const usage: CumulativeUsage = { outputTokens: 0, costUsd: 0 }
    addTurnUsage(usage, { inputTokens: 1000, outputTokens: 300, costUsd: 0.25 })
    addTurnUsage(usage, { inputTokens: 1200, outputTokens: 200, costUsd: 0.5 })
    expect(usage).toEqual({ outputTokens: 500, costUsd: 0.75 })
  })

  it('adds only the change in running totals, so earlier turns are not counted again', () => {
    const usage: CumulativeUsage = { outputTokens: 0, costUsd: 0 }
    addTurnUsage(usage, turn(1, 100))
    addTurnUsage(usage, turn(3, 250))
    addTurnUsage(usage, turn(6, 400))
    expect(usage.costUsd).toBe(6)
    expect(usage.outputTokens).toBe(400)
    expect(usage.lastRunningTotals).toEqual({ costUsd: 6, outputTokens: 400 })
  })

  it('an engine that counts too little for the place where its requests go is put right, running totals too', () => {
    const usage: CumulativeUsage = { outputTokens: 0, costUsd: 0 }
    addTurnUsage(usage, turn(1, 100), undefined, 1.1)
    addTurnUsage(usage, turn(3, 250), undefined, 1.1)
    expect(usage.costUsd).toBeCloseTo(3.3, 9)
    addTurnUsage(usage, { inputTokens: 1, outputTokens: 1, costUsd: 1 }, undefined, 1.1)
    expect(usage.costUsd).toBeCloseTo(4.4, 9)
  })

  it('a contract asks for the long requests of a turn what it asks for long ones', () => {
    const usage: CumulativeUsage = { outputTokens: 0, costUsd: 0 }
    const prices = { input: 1, output: 2, cacheReads: 0.1, cacheWrites: 1, long: [{ inputTokensAbove: 100_000, input: 5, output: 10, cacheRead: 0.5, cacheWrite: 5 }] }
    const billedTokens = { input: 250_000, output: 1_000, cacheRead: 0, cacheWrite: 0 }
    addTurnUsage(usage, { inputTokens: 1, outputTokens: 1_000, costUsd: 9, billedTokens, billedLong: [{ inputTokensAbove: 100_000, input: 200_000, output: 500, cacheRead: 0, cacheWrite: 0 }] }, prices)
    expect(usage.costUsd).toBeCloseTo((50_000 * 1 + 500 * 2 + 200_000 * 5 + 500 * 10) / 1_000_000, 9)
  })

  it('counts totals in full after the backend restarts counting (/clear, new SDK session)', () => {
    const usage: CumulativeUsage = { outputTokens: 400, costUsd: 6, lastRunningTotals: { costUsd: 6, outputTokens: 400 } }
    addTurnUsage(usage, turn(0.5, 50))
    expect(usage.costUsd).toBe(6.5)
    expect(usage.outputTokens).toBe(450)
  })

  it('continues from persisted totals when a resumed session reports its saved total', () => {
    const usage: CumulativeUsage = { outputTokens: 400, costUsd: 6, lastRunningTotals: { costUsd: 6, outputTokens: 400 } }
    addTurnUsage(usage, turn(7, 480))
    expect(usage.costUsd).toBe(7)
    expect(usage.outputTokens).toBe(480)
  })

  it('a stopped turn of such a backend is counted by its estimate, and the next totals put the difference right (#2352)', () => {
    const estimate = (costUsd: number, outputTokens: number) => ({ inputTokens: 1000, outputTokens, costUsd, isEstimate: true })
    // the estimate was too low: the totals of the next turn hold the rest of it
    const low: CumulativeUsage = { outputTokens: 0, costUsd: 0 }
    addTurnUsage(low, turn(1, 100))
    addTurnUsage(low, estimate(2, 200))
    expect(low).toMatchObject({ costUsd: 3, outputTokens: 300 })
    addTurnUsage(low, turn(3.5, 340))
    expect(low).toEqual({ costUsd: 3.5, outputTokens: 340, lastRunningTotals: { costUsd: 3.5, outputTokens: 340 } })
    // it was too high: nothing is taken back, and what comes next counts from the higher one
    const high: CumulativeUsage = { outputTokens: 0, costUsd: 0 }
    addTurnUsage(high, estimate(2, 200))
    addTurnUsage(high, estimate(1, 100))
    addTurnUsage(high, turn(2.5, 260))
    expect(high).toMatchObject({ costUsd: 3, outputTokens: 300 })
    addTurnUsage(high, turn(4, 500))
    expect(high).toEqual({ costUsd: 4, outputTokens: 500, lastRunningTotals: { costUsd: 4, outputTokens: 500 } })
    // the backend began again: its totals count in full
    const again: CumulativeUsage = { outputTokens: 0, costUsd: 0 }
    addTurnUsage(again, turn(5, 500))
    addTurnUsage(again, estimate(1, 100))
    addTurnUsage(again, turn(0.5, 50))
    expect(again).toMatchObject({ costUsd: 6.5, outputTokens: 650 })
  })

  it('skips zeroed crash/startup results without losing the baseline', () => {
    const usage: CumulativeUsage = { outputTokens: 400, costUsd: 6, lastRunningTotals: { costUsd: 6, outputTokens: 400 } }
    addTurnUsage(usage, turn(0, 0))
    addTurnUsage(usage, turn(7, 480))
    expect(usage.costUsd).toBe(7)
    expect(usage.outputTokens).toBe(480)
  })
})

describe('a turn that is ended before its engine says what it used (#1178)', () => {
  const requests = { inputTokens: 48_000, outputTokens: 900, cacheReadTokens: 40_000, costUsd: 0.12, billedTokens: { input: 60_000, output: 900, cacheRead: 200_000, cacheWrite: 0 } }

  async function managerWithTurn() {
    const root = mkdtempSync(join(tmpdir(), 'open-turn-'))
    const manager = new SessionManager()
    const managed = createManagedSession({ id: 'open-turn' }, { id: 'ws', name: 'ws', rootPath: root, slug: 'ws' } as never)
    managed.tokenUsage = { inputTokens: 10, outputTokens: 100, totalTokens: 110, contextTokens: 0, costUsd: 0.5 }
    manager.sessions.set(managed.id, managed)
    const counted: Array<{ costUsd: number; outputTokens: number }> = []
    manager.onTurnUsage(({ costUsd, outputTokens }) => { counted.push({ costUsd: Number(costUsd.toFixed(6)), outputTokens }) })
    await manager.processEvent(managed, { type: 'usage_update', usage: { inputTokens: 48_000 }, turn: requests })
    return { manager, managed, counted, root }
  }

  it('shows its cost while it runs, so that a cost limit can stop it, and counts it once when it is ended', async () => {
    const { manager, managed, counted, root } = await managerWithTurn()
    expect(manager.getSessionSnapshot(managed.id)?.tokenUsage).toMatchObject({ costUsd: 0.62, outputTokens: 1_000 })
    expect(managed.tokenUsage?.costUsd).toBe(0.5)
    // a forced stop: the engine's last event says nothing
    await manager.processEvent(managed, { type: 'complete' })
    await manager.onProcessingStopped(managed.id, 'interrupted')
    expect(managed.tokenUsage).toMatchObject({ costUsd: 0.62, outputTokens: 1_000, inputTokens: 48_000, cacheReadTokens: 40_000 })
    expect(manager.getSessionSnapshot(managed.id)?.tokenUsage?.costUsd).toBe(0.62)
    expect(counted).toEqual([{ costUsd: 0.12, outputTokens: 900 }])
    rmSync(root, { recursive: true, force: true })
  })

  it('counts it when the turn stops without any last event', async () => {
    const { manager, managed, counted, root } = await managerWithTurn()
    await manager.onProcessingStopped(managed.id, 'error')
    await Bun.sleep(50)
    expect(managed.tokenUsage?.costUsd).toBe(0.62)
    expect(counted).toEqual([{ costUsd: 0.12, outputTokens: 900 }])
    rmSync(root, { recursive: true, force: true })
  })

  it('is told before the session is saved with it, and what the listener returns is called after that (#1518)', async () => {
    const { manager, managed, root } = await managerWithTurn()
    const flush = manager.flushSession.bind(manager)
    const steps: string[] = []
    manager.flushSession = async (id) => { await flush(id); steps.push('saved') }
    manager.onTurnUsage(() => { throw new Error('a listener that fails') })
    manager.onTurnUsage(({ totals }) => {
      steps.push(`told ${totals.outputTokens} ${totals.costUsd.toFixed(2)}`)
      return () => { steps.push('counted'); throw new Error('a count that fails') }
    })
    manager.onTurnUsage(() => () => { steps.push('counted too') })
    await manager.processEvent(managed, { type: 'complete', usage: { ...requests, outputTokens: 1_200, costUsd: 0.15 } })
    expect(steps.slice(0, 4)).toEqual(['told 1300 0.65', 'saved', 'counted', 'counted too'])
    rmSync(root, { recursive: true, force: true })
  })

  it('what the engine says at the end of a turn counts instead of it', async () => {
    const { manager, managed, counted, root } = await managerWithTurn()
    await manager.processEvent(managed, { type: 'complete', usage: { ...requests, outputTokens: 1_200, costUsd: 0.15 } })
    await manager.onProcessingStopped(managed.id, 'complete')
    expect(managed.tokenUsage).toMatchObject({ costUsd: 0.65, outputTokens: 1_300 })
    expect(counted).toEqual([{ costUsd: 0.15, outputTokens: 1_200 }])
    rmSync(root, { recursive: true, force: true })
  })
})

describe('branchStartTotals', () => {
  const parent = { sdkSessionId: 'parent-sdk', tokenUsage: { lastRunningTotals: { costUsd: 6, outputTokens: 400 } } }

  it("starts a branch from the parent's counted totals when it forked the parent's current SDK session", () => {
    expect(branchStartTotals(parent, 'parent-sdk')).toEqual({ costUsd: 6, outputTokens: 400 })
    expect(branchStartTotals({ ...parent, sdkSessionId: 'newer-sdk' }, 'parent-sdk')).toBeUndefined()
    expect(branchStartTotals({ sdkSessionId: 'parent-sdk', tokenUsage: {} }, 'parent-sdk')).toBeUndefined()
    expect(branchStartTotals(null, 'parent-sdk')).toBeUndefined()
  })

  it("counts only the branch's own spend whether or not the fork carried the parent's total", () => {
    // Parent process had exited: the fork's first result continues from the parent's saved total.
    const afterExit: CumulativeUsage = { outputTokens: 0, costUsd: 0, lastRunningTotals: branchStartTotals(parent, 'parent-sdk') }
    addTurnUsage(afterExit, turn(6.5, 450))
    expect(afterExit).toMatchObject({ costUsd: 0.5, outputTokens: 50 })

    // Parent process still running: nothing was saved yet, so the fork starts counting from zero.
    const whileRunning: CumulativeUsage = { outputTokens: 0, costUsd: 0, lastRunningTotals: branchStartTotals(parent, 'parent-sdk') }
    addTurnUsage(whileRunning, turn(0.5, 50))
    expect(whileRunning).toMatchObject({ costUsd: 0.5, outputTokens: 50 })
  })
})

describe('SessionManager turn usage', () => {
  let tmpRoot: string
  let sm: SessionManager

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'sm-turn-usage-'))
    sm = new SessionManager()
  })

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('keeps a Claude session cost at the SDK running total instead of the sum of totals', async () => {
    const id = 'running-totals'
    const workspace = { id: 'ws-test', name: 'Test Workspace', rootPath: tmpRoot, createdAt: Date.now() }
    const managed = createManagedSession({ id, name: 'turn usage test' }, workspace as never, { messagesLoaded: true })
    ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set(id, managed)
    await saveSession({ id, workspaceRootPath: tmpRoot, createdAt: 1, lastUsedAt: 1, messages: [], tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, costUsd: 0 } } as any)
    const totals = [turn(1, 100), turn(3, 250), turn(6, 400)]
    const agent = {
      getModel: () => 'claude-opus-5-5',
      setAllSources: () => {},
      getSessionId: () => 'sdk-session',
      chat: async function* () {
        yield { type: 'complete', usage: totals.shift() }
      },
    }
    ;(sm as any).getOrCreateAgent = async () => agent
    ;(sm as any).startPreTurnDecisions = async () => ({ thinkingOverride: null, suggestionHint: null })
    sm.setEventSink(() => {})

    await sm.sendMessage(id, 'one')
    await sm.sendMessage(id, 'two')
    await sm.sendMessage(id, 'three')

    expect(managed.tokenUsage?.costUsd).toBe(6) // the sum of the totals would be 10
    expect(managed.tokenUsage?.outputTokens).toBe(400)
  })

  it("reads a branch's parent from memory, else from its header on disk", async () => {
    const workspace = { id: 'ws-test', name: 'Test Workspace', rootPath: tmpRoot, createdAt: Date.now() }
    const tokenUsage = { inputTokens: 0, outputTokens: 400, totalTokens: 400, contextTokens: 0, costUsd: 6, lastRunningTotals: { costUsd: 6, outputTokens: 400 } }
    await saveSession({ id: 'parent', workspaceRootPath: tmpRoot, sdkSessionId: 'parent-sdk', createdAt: 1, lastUsedAt: 1, messages: [], tokenUsage } as any)
    const branch = createManagedSession({ id: 'branch', name: 'branch' }, workspace as never, { branchFromSessionPath: join(tmpRoot, 'sessions', 'parent') })
    const branchParent = (managed: unknown) => (sm as any).branchParent(managed)

    expect(branchParent(branch)).toMatchObject({ sdkSessionId: 'parent-sdk', tokenUsage: { lastRunningTotals: { costUsd: 6, outputTokens: 400 } } })

    const live = createManagedSession({ id: 'parent', name: 'parent' }, workspace as never, { messagesLoaded: true })
    live.sdkSessionId = 'parent-sdk'
    live.tokenUsage = { ...tokenUsage, costUsd: 9, lastRunningTotals: { costUsd: 9, outputTokens: 600 } }
    ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set('parent', live)
    expect(branchParent(branch)?.tokenUsage?.lastRunningTotals).toEqual({ costUsd: 9, outputTokens: 600 })

    expect(branchParent(createManagedSession({ id: 'plain', name: 'plain' }, workspace as never, {}))).toBeNull()
  })
})
