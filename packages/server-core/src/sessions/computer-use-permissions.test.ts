/**
 * Computer use per-app prompts (issue #73, CW-49): the session layer shows them as permission
 * requests and routes the user's Allow / Always Allow / Deny back to the waiting tool call.
 */
import { describe, expect, it } from 'bun:test'
import {
  denyPendingComputerUsePrompts,
  requestComputerUsePermission,
  resolveComputerUsePermission,
  type PendingComputerUsePrompt,
} from './session-manager/computer-use'
import type { SessionManager } from './SessionManager'
import type { ManagedSession } from './session-manager/managed-session'

function fakeManager() {
  const events: Array<{ event: any; workspaceId?: string }> = []
  const self = {
    pendingComputerUsePrompts: new Map<string, PendingComputerUsePrompt>(),
    sendEvent: (event: unknown, workspaceId?: string) => { events.push({ event, workspaceId }) },
  }
  return { self: self as unknown as SessionManager, events, pending: self.pendingComputerUsePrompts }
}

const managed = { id: 's1', workspace: { id: 'w1' } } as unknown as ManagedSession

describe('computer use permission prompts', () => {
  it('emits a computer_use permission request and resolves with the answer', async () => {
    const { self, events } = fakeManager()
    const answer = requestComputerUsePermission.call(self, managed, { app: 'TextEdit', action: 'take a screenshot', windowTitle: 'Notes' })
    expect(events).toHaveLength(1)
    const { event, workspaceId } = events[0]!
    expect(workspaceId).toBe('w1')
    expect(event.type).toBe('permission_request')
    expect(event.request).toMatchObject({ toolName: 'computer_use', type: 'computer_use', appName: 'TextEdit', canRemember: true, sessionId: 's1' })
    expect(event.request.description).toContain('TextEdit')
    expect(event.request.requestId.startsWith('cu-perm-')).toBe(true)

    expect(resolveComputerUsePermission.call(self, event.request.requestId, true, true)).toBe(true)
    expect(await answer).toBe('always')
  })

  it('maps Allow to once and Deny to deny', async () => {
    const { self, events } = fakeManager()
    const once = requestComputerUsePermission.call(self, managed, { app: 'A', action: 'click' })
    const deny = requestComputerUsePermission.call(self, managed, { app: 'B', action: 'click' })
    resolveComputerUsePermission.call(self, events[0]!.event.request.requestId, true, false)
    resolveComputerUsePermission.call(self, events[1]!.event.request.requestId, false, false)
    expect(await once).toBe('once')
    expect(await deny).toBe('deny')
  })

  it('leaves other permission requests to the agent', () => {
    const { self } = fakeManager()
    expect(resolveComputerUsePermission.call(self, 'pi-perm-123', true, false)).toBe(false)
  })

  it('denies open prompts when the session stops', async () => {
    const { self, pending } = fakeManager()
    const answer = requestComputerUsePermission.call(self, managed, { app: 'A', action: 'click' })
    const other = { id: 's2', workspace: { id: 'w1' } } as unknown as ManagedSession
    requestComputerUsePermission.call(self, other, { app: 'A', action: 'click' })
    denyPendingComputerUsePrompts.call(self, 's1')
    expect(await answer).toBe('deny')
    expect(pending.size).toBe(1)
  })
})
