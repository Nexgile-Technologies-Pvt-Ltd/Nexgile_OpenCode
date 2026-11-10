import { describe, expect, it } from 'bun:test'
import { SessionManager, createManagedSession } from './SessionManager.ts'

// MSH-01: every session has a mode, stored on the session, separate from its permission level.
const workspace = { id: 'ws_test', name: 'Test Workspace', rootPath: '/tmp/test-workspace-modes', createdAt: Date.now() }

function managerWith(session: Parameters<typeof createManagedSession>[0]) {
  const sm = new SessionManager()
  const events: unknown[] = []
  const persisted: string[] = []
  const internals = sm as unknown as {
    sessions: Map<string, ReturnType<typeof createManagedSession>>
    persistSession: (m: { id: string }) => void
    sendEvent: (e: unknown) => void
  }
  internals.persistSession = (m) => { persisted.push(m.id) }
  internals.sendEvent = (e) => { events.push(e) }
  const managed = createManagedSession(session, workspace as never)
  internals.sessions.set(managed.id, managed)
  return { sm, managed, events, persisted }
}

describe('session mode (MSH-01)', () => {
  it('opens sessions saved before modes existed in Code', () => {
    expect(createManagedSession({ id: 's_old' }, workspace as never).modeSlug).toBe('code')
  })

  it('opens a session saved with the legacy slug ask as chat', () => {
    expect(createManagedSession({ id: 's_ask', modeSlug: 'ask' }, workspace as never).modeSlug).toBe('chat')
    expect(createManagedSession({ id: 's_arch', modeSlug: 'architect' }, workspace as never).modeSlug).toBe('plan')
  })

  it('lists the mode with the session', () => {
    const { sm } = managerWith({ id: 's_list', modeSlug: 'ask' })
    expect(sm.getSessions('ws_test').find(s => s.id === 's_list')?.modeSlug).toBe('chat')
  })

  it('changes the mode, tells the agent, persists and emits mode_changed', () => {
    const { sm, managed, events, persisted } = managerWith({ id: 's_set' })
    const agentModes: Array<string | undefined> = []
    managed.agent = { setModeSlug: (slug: string | undefined) => { agentModes.push(slug) } } as never
    sm.setSessionMode('s_set', 'plan')
    expect(managed.modeSlug).toBe('plan')
    expect(agentModes).toEqual(['plan'])
    expect(persisted).toEqual(['s_set'])
    expect(events).toEqual([{ type: 'mode_changed', sessionId: 's_set', modeSlug: 'plan' }])
    // An empty session needs no switch notice: its first prompt is built in the new mode
    expect(managed.pendingModeSwitch).toBeUndefined()
    // Same mode again: nothing happens
    sm.setSessionMode('s_set', 'plan')
    expect(events).toHaveLength(1)
  })

  it('sends a one-time switch notice once the conversation started', () => {
    const { sm, managed } = managerWith({ id: 's_started', sdkSessionId: 'sdk-1' })
    sm.setSessionMode('s_started', 'ask')
    expect(managed.modeSlug).toBe('chat')
    expect(managed.pendingModeSwitch).toBe(true)
  })

  it('keeps the permission level when the mode changes, and the mode when the permission level changes', () => {
    const { sm, managed } = managerWith({ id: 's_indep', permissionMode: 'safe' })
    sm.setSessionMode('s_indep', 'chat')
    expect(managed.permissionMode).toBe('safe')
    sm.setSessionPermissionMode('s_indep', 'allow-all')
    expect(managed.permissionMode).toBe('allow-all')
    expect(managed.modeSlug).toBe('chat')
  })

  it('refuses a slug no mode has', () => {
    const { sm, managed } = managerWith({ id: 's_bad' })
    expect(() => sm.setSessionMode('s_bad', 'no-such-mode')).toThrow('Unknown mode')
    expect(managed.modeSlug).toBe('code')
  })
})
