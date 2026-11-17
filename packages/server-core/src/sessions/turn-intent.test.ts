import { afterEach, describe, expect, it } from 'bun:test'
import type { Message } from '@nexgile/core/types'
import { cleanupModeState, getTurnPermissionCeiling, initializeModeState, resolveSessionPermissionMode } from '@nexgile/shared/agent'
import { QUESTION_TURN_REMINDER } from '@nexgile/shared/agent/intent'
import type { ManagedSession } from './session-manager/managed-session'
import { applyTurnIntent, detectTurnIntent, endTurnIntent, onSteerIntoTurn } from './session-manager/turn-intent'

const SESSION = 'turn-intent-test'

function managedSession(overrides: Partial<ManagedSession> = {}): ManagedSession {
  return { id: SESSION, workspace: { id: 'ws', rootPath: '/tmp/ws' }, messages: [], ...overrides } as unknown as ManagedSession
}

function host() {
  const events: unknown[] = []
  let persisted = 0
  return {
    events,
    get persisted() { return persisted },
    sendEvent: (event: unknown) => { events.push(event) },
    persistSession: () => { persisted++ },
  }
}

const on = { enabled: () => true }

afterEach(() => {
  endTurnIntent(SESSION)
  cleanupModeState(SESSION)
})

describe('smart intent detection for a turn', () => {
  it('answers a question without changes: Ask ceiling, reminder, message marked once', () => {
    initializeModeState(SESSION, 'allow-all')
    const managed = managedSession()
    const user: Message = { id: 'm1', role: 'user', content: 'Why does the build fail?', timestamp: 1 }
    const h = host()

    const detection = detectTurnIntent(managed, user.content, undefined, on)
    expect(detection?.intent).toBe('question')
    const reminder = applyTurnIntent(h as never, managed, user, detection, 'optimistic-1')

    expect(reminder).toBe(QUESTION_TURN_REMINDER)
    expect(getTurnPermissionCeiling(SESSION)).toBe('ask')
    expect(resolveSessionPermissionMode(SESSION)).toBe('ask')
    expect(user.intent).toBe('question')
    expect(h.persisted).toBe(1)
    expect(h.events).toEqual([{ type: 'user_message_intent', sessionId: SESSION, messageId: 'm1', optimisticMessageId: 'optimistic-1', intent: 'question' }])

    endTurnIntent(SESSION)
    expect(resolveSessionPermissionMode(SESSION)).toBe('allow-all')
  })

  it('leaves an action request alone', () => {
    initializeModeState(SESSION, 'allow-all')
    const managed = managedSession()
    const user: Message = { id: 'm2', role: 'user', content: 'Fix the failing test', timestamp: 1 }
    const h = host()
    const detection = detectTurnIntent(managed, user.content, undefined, on)
    expect(detection?.intent).toBe('action')
    expect(applyTurnIntent(h as never, managed, user, detection)).toBeNull()
    expect(getTurnPermissionCeiling(SESSION)).toBeNull()
    expect(user.intent).toBeUndefined()
    expect(h.events).toEqual([])
  })

  it('does nothing when the setting is off, for slash commands, hidden messages or unattended sessions', () => {
    expect(detectTurnIntent(managedSession(), 'Why?', undefined, { enabled: () => false })).toBeNull()
    expect(detectTurnIntent(managedSession(), '/compact what is this', undefined, on)).toBeNull()
    expect(detectTurnIntent(managedSession(), 'What changed?', { hidden: true }, on)).toBeNull()
    expect(detectTurnIntent(managedSession({ triggeredBy: { automationName: 'nightly' } }), 'What changed?', undefined, on)).toBeNull()
    expect(detectTurnIntent(managedSession({ hidden: true }), 'What changed?', undefined, on)).toBeNull()
    expect(detectTurnIntent(managedSession({ taskRunId: 'run-1' }), 'What changed?', undefined, on)).toBeNull()
  })

  it('leaves a project\'s thread or coordinator to judge the person\'s words itself', () => {
    const thread = managedSession({ modeLocked: true })
    expect(detectTurnIntent(thread, 'Show amounts in euros instead of dollars.', undefined, on)).toBeNull()
    expect(thread.turnIntent).toBeNull()
    expect(applyTurnIntent(host(), thread, undefined, null)).toBeNull()
    expect(getTurnPermissionCeiling(SESSION)).toBeFalsy()
  })

  it('takes the app\'s hint instead of reading the message (Markdown Review edit requests)', () => {
    const managed = managedSession()
    const detection = detectTurnIntent(managed, 'Review comments on `a.md`: is this needed?', { intent: 'action' }, on)
    expect(detection).toEqual({ intent: 'action', confidence: 1, signal: 'app_hint' })
    expect(managed.turnIntent).toEqual(detection)
    // The setting still wins
    expect(detectTurnIntent(managedSession(), 'Is this needed?', { intent: 'action' }, { enabled: () => false })).toBeNull()
  })

  it('keeps the request\'s answer on a retry', () => {
    const managed = managedSession()
    const first = detectTurnIntent(managed, 'What does this do?', undefined, on)
    expect(detectTurnIntent(managed, '[source activated] What does this do?', { hidden: true }, { ...on, retry: true })).toBe(first)
    // A new request asks again.
    expect(detectTurnIntent(managed, 'Delete it', undefined, on)?.intent).toBe('action')
  })

  it('lifts the ceiling when the user steers in a request to act', () => {
    initializeModeState(SESSION, 'allow-all')
    const managed = managedSession()
    applyTurnIntent(host() as never, managed, undefined, detectTurnIntent(managed, 'How does caching work?', undefined, on))
    onSteerIntoTurn(managed, 'also, what about eviction?')
    expect(getTurnPermissionCeiling(SESSION)).toBe('ask')
    onSteerIntoTurn(managed, 'ok go ahead and add a cache')
    expect(getTurnPermissionCeiling(SESSION)).toBeNull()
  })

  it('does not mark hidden messages', () => {
    initializeModeState(SESSION, 'allow-all')
    const managed = managedSession()
    const hidden: Message = { id: 'm3', role: 'user', content: 'What is this?', timestamp: 1, hidden: true }
    const h = host()
    applyTurnIntent(h as never, managed, hidden, detectTurnIntent(managed, 'What is this?', undefined, on))
    expect(hidden.intent).toBeUndefined()
    expect(h.events).toEqual([])
    expect(getTurnPermissionCeiling(SESSION)).toBe('ask')
  })
})
