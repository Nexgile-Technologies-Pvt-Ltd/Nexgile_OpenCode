/** What one chat may cost: no turn starts once it is spent, a running one stops there, and a chat it starts gets the rest. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDelegatedTurnCapReached, noteDelegatedModelTurn, setDelegatedTurnCap } from '@nexgile/shared/agent'
import { SessionManager, createManagedSession } from './SessionManager'
import { chatCostRefusal, stopTurnAtCostLimit, validCostLimit } from './session-manager/chat-cost-limit'
import { spawnedSessionOptions } from './spawn-options'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any

const tokens = (costUsd: number) => ({ inputTokens: 1, outputTokens: 1, totalTokens: 2, contextTokens: 1, costUsd })

describe('what a chat may cost', () => {
  let root: string
  let sm: SessionManager
  let events: Any[]

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'chat-cost-'))
    sm = new SessionManager()
    events = []
    ;(sm as Any).sendEvent = (event: Any) => events.push(event)
    ;(sm as Any).persistSession = () => {}
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  function build(id: string, fields: Record<string, unknown> = {}) {
    const managed: Any = createManagedSession({ id, name: 't' }, { id: 'ws', name: 'T', rootPath: root, createdAt: 1 } as never, { messagesLoaded: true })
    const aborts: string[] = []
    managed.agent = { forceAbort: (reason: string) => aborts.push(reason), stopTurn: () => false, getModel: () => 'claude-sonnet-5-5' }
    Object.assign(managed, fields)
    ;(sm as Any).sessions.set(id, managed)
    return { managed, aborts }
  }

  it('refuses the next turn once the amount is spent, and says both amounts', () => {
    expect(chatCostRefusal(build('a', { costLimitUsd: 5, tokenUsage: tokens(4.99) }).managed)).toBeNull()
    expect(chatCostRefusal(build('b', { costLimitUsd: 5, tokenUsage: tokens(5.02) }).managed)).toBe("This chat has spent $5.02 of the $5.00 it may cost. Raise the limit in the chat's details to go on.")
    expect(chatCostRefusal(build('c', { tokenUsage: tokens(900) }).managed)).toBeNull()
  })

  it('stops a running turn at the request that reaches the amount, once, with the reason before the stop', async () => {
    const { managed, aborts } = build('a', { costLimitUsd: 1, tokenUsage: tokens(0.7), isProcessing: true })
    managed.openTurnUsage = { inputTokens: 10, outputTokens: 10, costUsd: 0.2 }
    await stopTurnAtCostLimit.call(sm, managed)
    expect(aborts).toEqual([])
    managed.openTurnUsage = { inputTokens: 10, outputTokens: 10, costUsd: 0.4 }
    await stopTurnAtCostLimit.call(sm, managed)
    await stopTurnAtCostLimit.call(sm, managed)
    expect(aborts).toHaveLength(1)
    const said = managed.messages.map((m: Any) => m.content)
    expect(said[0]).toContain('$1.10 of the $1.00')
    expect(said).toContain('Response interrupted')
    expect(managed.messages.filter((m: Any) => m.infoLevel === 'warning')).toHaveLength(1)
    expect(events.find(e => e.type === 'info')).toMatchObject({ sessionId: 'a', level: 'warning', limit: 'cost' })
    managed.isProcessing = false
    managed.stopRequested = false
  })

  it('can be raised, lowered and taken away; what is no amount is refused', () => {
    const { managed } = build('a')
    sm.setSessionCostLimit('a', 5)
    sm.setSessionCostLimit('a', 5)
    expect(managed.costLimitUsd).toBe(5)
    sm.setSessionCostLimit('a', null)
    expect(managed.costLimitUsd).toBeUndefined()
    expect(events.map(e => e.changes)).toEqual([{ costLimitUsd: 5 }, { costLimitUsd: null }])
    for (const wrong of [0, -1, Number.NaN, '5']) expect(() => sm.setSessionCostLimit('a', wrong as never)).toThrow('amount of dollars')
    expect(validCostLimit(undefined)).toBeUndefined()
  })

  it('stops a turn that asks the model more often than its steps, once, and lets no tool run any more (CLI-1)', async () => {
    const { managed, aborts } = build('steps', { isProcessing: true })
    expect(sm.setStepLimit('steps', 2)).toBe(true)
    noteDelegatedModelTurn('steps')
    noteDelegatedModelTurn('steps')
    expect(isDelegatedTurnCapReached('steps')).toBe(false)
    expect(aborts).toEqual([])
    noteDelegatedModelTurn('steps')
    noteDelegatedModelTurn('steps')
    expect(isDelegatedTurnCapReached('steps')).toBe(true)
    await Promise.resolve()
    expect(aborts).toHaveLength(1)
    expect(events.filter(e => e.type === 'info')).toEqual([expect.objectContaining({ sessionId: 'steps', limit: 'steps', message: 'The agent stopped after 2 steps: it may take no more.' })])
    sm.setStepLimit('steps', null)
    expect(isDelegatedTurnCapReached('steps')).toBe(false)
    expect(sm.setStepLimit('nobody', 2)).toBe(false)
    managed.isProcessing = false
    managed.stopRequested = false
  })

  it('leaves the limit of a part of a larger task alone', () => {
    build('part')
    let reached = 0
    setDelegatedTurnCap('part', { maxTurns: 1, onReached: () => { reached++ } })
    sm.setStepLimit('part', null)
    noteDelegatedModelTurn('part')
    noteDelegatedModelTurn('part')
    expect(reached).toBe(1)
    setDelegatedTurnCap('part', undefined)
  })

  it('gives a chat it starts what is left, a cent at least', () => {
    const parent = { id: 'p', costLimitUsd: 5 }
    expect(spawnedSessionOptions({}, { ...parent, tokenUsage: { costUsd: 1.5 } }).costLimitUsd).toBe(3.5)
    expect(spawnedSessionOptions({}, { ...parent, tokenUsage: { costUsd: 9 } }).costLimitUsd).toBe(0.01)
    expect(spawnedSessionOptions({}, { id: 'p' })).not.toHaveProperty('costLimitUsd')
  })
})
