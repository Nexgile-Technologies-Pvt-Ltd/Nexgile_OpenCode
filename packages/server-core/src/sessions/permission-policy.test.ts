/**
 * The managed setting `allowBypassPermissions: false` in the session manager: a stored chat, a level someone chooses,
 * a custom agent's level and a policy that arrives while chats are open all end in Auto, and the windows are told.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { EMPTY_MANAGED_SETTINGS_STATE, type ManagedSettings } from '@nexgile/shared/managed-settings/types'
import { setManagedSettingsStateForTests } from '@nexgile/shared/managed-settings'
import { getPermissionModeDiagnostics } from '@nexgile/shared/agent'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { applyPermissionPolicy } from './session-manager/permissions.ts'

const workspace = { id: 'ws_policy', name: 'Policy', rootPath: '/tmp/test-workspace-policy', createdAt: Date.now() }

function policy(settings: ManagedSettings): void {
  setManagedSettingsStateForTests({ ...EMPTY_MANAGED_SETTINGS_STATE, active: true, settings })
}

afterEach(() => setManagedSettingsStateForTests(null))

function manager() {
  const sm = new SessionManager()
  const events: Array<Record<string, unknown>> = []
  const persisted: string[] = []
  const internals = sm as unknown as {
    sessions: Map<string, ReturnType<typeof createManagedSession>>
    persistSession: (m: { id: string }) => void
    sendEvent: (e: Record<string, unknown>) => void
  }
  internals.persistSession = (m) => { persisted.push(m.id) }
  internals.sendEvent = (e) => { events.push(e) }
  const add = (session: Parameters<typeof createManagedSession>[0]) => {
    const managed = createManagedSession(session, workspace as never)
    internals.sessions.set(managed.id, managed)
    return managed
  }
  return { sm, add, events, persisted }
}

describe('Bypass permissions forbidden by the organization', () => {
  it('a chat that was saved with it opens in Auto, the others as they were', () => {
    setManagedSettingsStateForTests({ ...EMPTY_MANAGED_SETTINGS_STATE })
    expect(createManagedSession({ id: 'p_free', permissionMode: 'allow-all' }, workspace as never).permissionMode).toBe('allow-all')
    policy({ allowBypassPermissions: false })
    expect(createManagedSession({ id: 'p_saved', permissionMode: 'allow-all' }, workspace as never).permissionMode).toBe('guarded')
    expect(createManagedSession({ id: 'p_override' }, workspace as never, { permissionMode: 'allow-all' }).permissionMode).toBe('guarded')
    for (const mode of ['safe', 'ask', 'accept-edits', 'guarded'] as const) {
      expect(createManagedSession({ id: `p_${mode}`, permissionMode: mode }, workspace as never).permissionMode).toBe(mode)
    }
    expect(createManagedSession({ id: 'p_none' }, workspace as never).permissionMode).toBeUndefined()
  })

  it('choosing it gives Auto, and the window and the agent hear Auto', () => {
    policy({ allowBypassPermissions: false })
    const { sm, add, events, persisted } = manager()
    const managed = add({ id: 'p_choose', permissionMode: 'ask' })
    const agent: string[] = []
    managed.agent = { setPermissionMode: (mode: string) => { agent.push(mode) } } as never
    sm.setSessionPermissionMode('p_choose', 'allow-all')
    expect(managed.permissionMode).toBe('guarded')
    expect(agent).toEqual(['guarded'])
    expect(events).toMatchObject([{ type: 'permission_mode_changed', sessionId: 'p_choose', permissionMode: 'guarded' }])
    expect(persisted).toEqual(['p_choose'])
    expect(sm.getSessionPermissionModeState('p_choose')).toMatchObject({ permissionMode: 'guarded' })
  })

  it('a policy that arrives moves the open chats that run with it, and only them', () => {
    setManagedSettingsStateForTests({ ...EMPTY_MANAGED_SETTINGS_STATE })
    const { sm, add, events } = manager()
    const bypass = add({ id: 'p_open_bypass', permissionMode: 'ask' })
    const manual = add({ id: 'p_open_manual', permissionMode: 'ask' })
    sm.setSessionPermissionMode('p_open_bypass', 'allow-all')
    events.length = 0
    policy({ allowBypassPermissions: false })
    applyPermissionPolicy.call(sm)
    expect(bypass.permissionMode).toBe('guarded')
    expect(manual.permissionMode).toBe('ask')
    expect(events).toMatchObject([{ type: 'permission_mode_changed', sessionId: 'p_open_bypass', permissionMode: 'guarded' }])
    // By the organization, not by the person: the agent is not told that they switched
    expect(getPermissionModeDiagnostics('p_open_bypass')).toMatchObject({ permissionMode: 'guarded', previousPermissionMode: 'allow-all', lastChangedBy: 'system' })
    // Reading the policy again changes nothing more
    applyPermissionPolicy.call(sm)
    expect(events).toHaveLength(1)
  })
})
