import { describe, expect, it } from 'bun:test'
import type { AgentEvent } from '@nexgile/core/types'
import type { SessionEvent } from '@nexgile/shared/protocol'
import { SessionManager, createManagedSession } from './SessionManager.ts'

// hooks.json messages in the chat (hooks findings 13 and 15): a broken hook's warning and a
// hook's refusal of a message are warnings saved with the chat, so a reload still shows them;
// other info lines keep their old handling.

type ManagedSession = ReturnType<typeof createManagedSession>
type EventHarness = {
  processEvent(managed: ManagedSession, event: AgentEvent): Promise<void>
  pendingDeltas: Map<string, { delta: string; turnId?: string }>
  deltaFlushTimers: Map<string, ReturnType<typeof setTimeout>>
  sessionActivityListeners: Map<string, Set<() => void>>
  sendEvent(event: SessionEvent, workspaceId?: string): void
  persistSession(managed: ManagedSession): void
  monotonic(): number
}

function harness() {
  const manager = Object.create(SessionManager.prototype) as EventHarness
  const events: SessionEvent[] = []
  let clock = 0
  manager.pendingDeltas = new Map()
  manager.deltaFlushTimers = new Map()
  manager.sessionActivityListeners = new Map()
  manager.sendEvent = event => { events.push(event) }
  manager.persistSession = () => {}
  manager.monotonic = () => ++clock
  const managed = createManagedSession({ id: 'hook-notices-test' }, {
    id: 'workspace', slug: 'workspace', name: 'Test', rootPath: '/unused-hook-notices-test', createdAt: Date.now(),
  })
  return { managed, events, fire: (event: AgentEvent) => manager.processEvent(managed, event) }
}

describe('hook notices in the session', () => {
  it('saves a hook warning and a hook refusal with the chat, at warning level', async () => {
    const { managed, events, fire } = harness()
    await fire({ type: 'info', message: 'Hook "too-slow" (global, PreToolUse) failed: timed out after 1000 ms', hookLevel: 'warning' })
    await fire({ type: 'info', message: 'A UserPromptSubmit hook ("no-secrets") blocked this message: contains a password', hookLevel: 'warning' })
    expect(managed.messages.map(m => [m.role, m.content, m.infoLevel])).toEqual([
      ['info', 'Hook "too-slow" (global, PreToolUse) failed: timed out after 1000 ms', 'warning'],
      ['info', 'A UserPromptSubmit hook ("no-secrets") blocked this message: contains a password', 'warning'],
    ])
    expect(events.filter(e => e.type === 'info')).toEqual([
      { type: 'info', sessionId: managed.id, message: 'Hook "too-slow" (global, PreToolUse) failed: timed out after 1000 ms', level: 'warning', timestamp: 1, statusType: undefined },
      { type: 'info', sessionId: managed.id, message: 'A UserPromptSubmit hook ("no-secrets") blocked this message: contains a password', level: 'warning', timestamp: 2, statusType: undefined },
    ])
  })

  it('leaves other info lines as they were: shown, not saved', async () => {
    const { managed, events, fire } = harness()
    await fire({ type: 'info', message: 'Something transient' })
    expect(managed.messages).toEqual([])
    expect(events.filter(e => e.type === 'info')).toEqual([{ type: 'info', sessionId: managed.id, message: 'Something transient', timestamp: 1, statusType: undefined }])
  })
})
