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

  it('refuses the hidden modes from the picker, and lets the app start them', () => {
    const { sm, managed } = managerWith({ id: 's_hidden' })
    for (const slug of ['explore', 'coordinator', 'greenfield']) {
      expect(() => sm.setSessionMode('s_hidden', slug)).toThrow('cannot be switched to')
    }
    expect(managed.modeSlug).toBe('code')
    sm.setSessionMode('s_hidden', 'coordinator', { allowHidden: true })
    expect(managed.modeSlug).toBe('coordinator')
  })
})

describe('switch_mode and plan_exit (MSH-02)', () => {
  it('switch_mode refuses hidden and unknown modes', () => {
    const { sm, managed } = managerWith({ id: 's_sw', sdkSessionId: 'sdk-1' })
    const greenfield = sm.switchSessionModeFromAgent('s_sw', 'greenfield')
    expect(greenfield.ok).toBe(false)
    expect(!greenfield.ok && greenfield.error).toContain('hidden and cannot be switched to')
    // MSH-07: the Explore helper is delegated to with new_task, never switched to
    const explore = sm.switchSessionModeFromAgent('s_sw', 'explore')
    expect(!explore.ok && explore.error).toContain('delegate the question with new_task')
    expect(sm.switchSessionModeFromAgent('s_sw', 'nope').ok).toBe(false)
    expect(managed.modeSlug).toBe('code')
  })

  it('switch_mode switches, and continues the task in the new mode after a running turn', () => {
    const { sm, managed, events } = managerWith({ id: 's_sw2', sdkSessionId: 'sdk-1' })
    managed.agent = { setModeSlug: () => {} } as never
    managed.isProcessing = true
    expect(sm.switchSessionModeFromAgent('s_sw2', 'debug')).toEqual({ ok: true, slug: 'debug', name: 'Debug' })
    expect(managed.modeSlug).toBe('debug')
    expect(managed.pendingModeSwitch).toBe(true)
    expect(managed.pendingModeContinuation).toEqual({ slug: 'debug', name: 'Debug' })
    expect(events).toContainEqual({ type: 'mode_changed', sessionId: 's_sw2', modeSlug: 'debug' })
    expect(sm.switchSessionModeFromAgent('s_sw2', 'debug')).toEqual({ ok: true, slug: 'debug', name: 'Debug', unchanged: true })
  })

  it('records the plan_exit answer and switches to Code on Implement here', () => {
    const { sm, managed, events } = managerWith({ id: 's_plan', modeSlug: 'plan', sdkSessionId: 'sdk-1' })
    managed.agent = { setModeSlug: () => {} } as never
    managed.messages.push({ id: 'plan-1', role: 'plan', content: '# Plan', timestamp: 1, planPath: '/p/plan.md', planExit: true } as never)
    sm.choosePlanExit('s_plan', 'plan-1', 'implement')
    expect(managed.modeSlug).toBe('code')
    expect(managed.messages.find(m => m.id === 'plan-1')?.planDecision).toBe('implement')
    expect(events.some(e => (e as { type: string }).type === 'plan_submitted')).toBe(true)
    expect(() => sm.choosePlanExit('s_plan', 'plan-1', 'refine')).toThrow('already has an answer')
  })

  it('keeps Plan on Keep refining, and refuses a plan that did not come from plan_exit', () => {
    const { sm, managed } = managerWith({ id: 's_plan2', modeSlug: 'plan' })
    managed.messages.push({ id: 'plan-2', role: 'plan', content: '# Plan', timestamp: 1, planExit: true } as never)
    managed.messages.push({ id: 'plan-3', role: 'plan', content: '# Plan', timestamp: 2 } as never)
    sm.choosePlanExit('s_plan2', 'plan-2', 'refine')
    expect(managed.modeSlug).toBe('plan')
    expect(() => sm.choosePlanExit('s_plan2', 'plan-3', 'implement')).toThrow('not a plan waiting for a choice')
  })
})


describe("a project's thread keeps its mode (modeLocked)", () => {
  it('keeps the lock when the session is opened again', () => {
    expect(createManagedSession({ id: 's_keep', modeSlug: 'chat', modeLocked: true }, workspace as never).modeLocked).toBe(true)
  })

  it('refuses the picker and command files, but not the same mode or the app’s own steps', () => {
    const { sm, managed } = managerWith({ id: 's_lock', modeSlug: 'chat', modeLocked: true })
    managed.agent = { setModeSlug: () => {} } as never
    expect(() => sm.setSessionMode('s_lock', 'code')).toThrow("This is a project's thread")
    expect(managed.modeSlug).toBe('chat')
    // Same mode: nothing to refuse
    expect(() => sm.setSessionMode('s_lock', 'chat')).not.toThrow()
    // A Plan thread's approved plan moves it to Code
    sm.setSessionMode('s_lock', 'code', { allowLocked: true })
    expect(managed.modeSlug).toBe('code')
  })

  it('refuses switch_mode with what to do instead', () => {
    const { sm, managed } = managerWith({ id: 's_lock2', modeSlug: 'chat', modeLocked: true, sdkSessionId: 'sdk-1' })
    const result = sm.switchSessionModeFromAgent('s_lock2', 'code')
    expect(result.ok).toBe(false)
    expect(!result.ok && result.error).toContain('report_to_project')
    expect(managed.modeSlug).toBe('chat')
  })

  it('lockSessionMode stores the lock once and tells the windows', () => {
    const { sm, managed, events, persisted } = managerWith({ id: 's_lock3', modeSlug: 'plan' })
    sm.lockSessionMode('s_lock3')
    sm.lockSessionMode('s_lock3')
    expect(managed.modeLocked).toBe(true)
    expect(persisted).toEqual(['s_lock3'])
    expect(events).toEqual([{ type: 'session_metadata_changed', sessionId: 's_lock3', changes: { modeLocked: true } }])
    expect(() => sm.setSessionMode('s_lock3', 'code')).toThrow("This is a project's thread")
  })

  it('a locked session cannot continue in a new session (Coding mode switch)', async () => {
    const { sm } = managerWith({ id: 's_lock4', modeLocked: true })
    await expect(sm.continueSessionInNewSession('s_lock4', true)).rejects.toThrow('cannot continue in another session')
  })
})
