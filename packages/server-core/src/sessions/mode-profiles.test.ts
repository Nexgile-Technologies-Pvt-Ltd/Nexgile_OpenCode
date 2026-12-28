/**
 * MSH-04: each mode remembers the profile it last ran on (per workspace), switching mode switches
 * to it, and "Lock profile across modes" keeps the profile.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { CONFIG_DIR, type LlmConnection } from '@nexgile/shared/config'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { applyDelegatedModeSettings } from './session-manager/mode-profiles.ts'
import type { ModeConfig } from '@nexgile/shared/modes'

const configPath = join(CONFIG_DIR, 'config.json')

function profile(slug: string, providerType: LlmConnection['providerType'], reasoningEffort?: 'low' | 'high'): LlmConnection {
  return {
    slug,
    name: slug.toUpperCase(),
    providerType,
    authType: 'api_key',
    models: ['m'],
    defaultModel: 'm',
    ...(providerType === 'pi' ? { piAuthProvider: 'openai' } : {}),
    ...(reasoningEffort ? { modelSettings: { reasoningEffort } } : {}),
    createdAt: 1,
  } as LlmConnection
}

describe('profile per mode (MSH-04)', () => {
  let previousConfig: string | null = null
  let workspaceRoot: string
  const workspaceConfigPath = () => join(workspaceRoot, 'config.json')
  const workspaceConfig = () => JSON.parse(readFileSync(workspaceConfigPath(), 'utf-8'))

  beforeAll(() => {
    previousConfig = existsSync(configPath) ? readFileSync(configPath, 'utf-8') : null
    workspaceRoot = mkdtempSync(join(tmpdir(), 'msh04-ws-'))
    mkdirSync(CONFIG_DIR, { recursive: true })
    writeFileSync(configPath, JSON.stringify({
      workspaces: [{ id: 'ws-msh04', name: 'MSH-04', rootPath: workspaceRoot, createdAt: 1 }],
      activeWorkspaceId: 'ws-msh04',
      activeSessionId: null,
      defaultLlmConnection: 'opus',
      llmConnections: [profile('opus', 'anthropic'), profile('fast', 'anthropic', 'low'), profile('gpt', 'pi')],
    }, null, 2))
  })

  beforeEach(() => {
    writeFileSync(workspaceConfigPath(), JSON.stringify({ id: 'ws-msh04', name: 'MSH-04', slug: 'msh04', createdAt: 1, updatedAt: 1 }))
  })

  afterAll(() => {
    if (previousConfig === null) rmSync(configPath, { force: true })
    else writeFileSync(configPath, previousConfig)
    rmSync(workspaceRoot, { recursive: true, force: true })
  })

  function setUp(session: Parameters<typeof createManagedSession>[0]) {
    const sm = new SessionManager()
    const events: Array<{ type: string; [key: string]: unknown }> = []
    sm.setEventSink((_channel: string, _target: unknown, ...payload: unknown[]) => { events.push(payload[0] as never) })
    const workspace = { id: 'ws-msh04', name: 'MSH-04', rootPath: workspaceRoot, createdAt: 1 }
    const managed = createManagedSession(session, workspace as never, { messagesLoaded: true })
    ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set(managed.id, managed)
    ;(sm as unknown as { persistSession: () => void }).persistSession = () => {}
    ;(sm as unknown as { flushSession: () => Promise<void> }).flushSession = async () => {}
    const refreshes: string[] = []
    ;(sm as unknown as { tryRefreshAgentRuntime: (m: unknown, reason: string) => Promise<void> }).tryRefreshAgentRuntime = async (_m, reason) => { refreshes.push(reason) }
    return { sm, managed, events, refreshes }
  }

  it('Code → Plan → Code restores each mode\'s last profile', async () => {
    const { sm, managed, events } = setUp({ id: 's1', llmConnection: 'opus' })
    // Picking a profile binds it to the session's mode (Code)
    await sm.setSessionConnection('s1', 'opus')
    expect(workspaceConfig().modeProfiles).toEqual({ code: 'opus' })

    // Plan has no profile yet: it takes the session's
    expect(await sm.setSessionMode('s1', 'plan')).toMatchObject({ kind: 'bind', connection: 'opus' })
    expect(workspaceConfig().modeProfiles).toEqual({ code: 'opus', plan: 'opus' })
    // Picking a model of another profile in Plan binds that profile to Plan
    await sm.updateSessionModel('s1', 'ws-msh04', 'm', 'fast')
    expect(managed.llmConnection).toBe('fast')
    expect(workspaceConfig().modeProfiles).toEqual({ code: 'opus', plan: 'fast' })

    // Back to Code: Code's profile, the model resets to the profile's own
    expect(await sm.setSessionMode('s1', 'code')).toMatchObject({ kind: 'switch', connection: 'opus', from: 'fast', connectionName: 'OPUS' })
    expect(managed.llmConnection).toBe('opus')
    expect(managed.model).toBeUndefined()
    // …and Plan again: Plan's profile, with its reasoning effort (PRV-03)
    expect(await sm.setSessionMode('s1', 'plan')).toMatchObject({ kind: 'switch', connection: 'fast' })
    expect(managed.llmConnection).toBe('fast')
    expect(managed.thinkingLevel).toBe('low')
    const changes = events.filter(e => e.type === 'connection_changed').map(e => e.connectionSlug)
    // Picking another profile's model also notifies the renderer of its connection.
    expect(changes).toEqual(['opus', 'fast', 'opus', 'fast'])
  })

  it('a model that the app chose for one chat is not remembered for its mode (CWK-7)', async () => {
    const { sm, managed } = setUp({ id: 's1', llmConnection: 'opus' })
    await sm.updateSessionModel('s1', 'ws-msh04', 'm', 'fast', { remember: false })
    expect(managed.llmConnection).toBe('fast')
    expect(workspaceConfig().modeProfiles).toBeUndefined()
  })

  it('the mode being left remembers the profile it ran on', async () => {
    const { sm } = setUp({ id: 's5', llmConnection: 'fast' })
    expect(await sm.setSessionMode('s5', 'debug')).toMatchObject({ kind: 'bind', connection: 'fast' })
    expect(workspaceConfig().modeProfiles).toEqual({ code: 'fast', debug: 'fast' })
  })

  it('with the lock on, the profile does not change with the mode', async () => {
    writeFileSync(workspaceConfigPath(), JSON.stringify({
      id: 'ws-msh04', name: 'MSH-04', slug: 'msh04', createdAt: 1, updatedAt: 1,
      modeProfiles: { code: 'opus', plan: 'fast' }, lockProfileAcrossModes: true,
    }))
    const { sm, managed, events } = setUp({ id: 's2', llmConnection: 'opus' })
    expect(await sm.setSessionMode('s2', 'plan')).toEqual({ kind: 'locked', currentName: 'OPUS' })
    expect(managed.llmConnection).toBe('opus')
    expect(events.some(e => e.type === 'connection_changed')).toBe(false)
    // Nothing is bound while locked either
    expect(await sm.setSessionMode('s2', 'debug')).toMatchObject({ kind: 'locked' })
    expect(workspaceConfig().modeProfiles).toEqual({ code: 'opus', plan: 'fast' })
  })

  it('a started conversation moves within its provider and is rebuilt; another provider is refused', async () => {
    writeFileSync(workspaceConfigPath(), JSON.stringify({
      id: 'ws-msh04', name: 'MSH-04', slug: 'msh04', createdAt: 1, updatedAt: 1,
      modeProfiles: { code: 'opus', plan: 'fast', debug: 'gpt' },
    }))
    const { sm, managed, refreshes } = setUp({ id: 's3', llmConnection: 'opus', sdkSessionId: 'sdk-1' })
    managed.agent = { setModeSlug: () => {}, setThinkingLevel: () => {} } as never

    expect(await sm.setSessionMode('s3', 'plan')).toMatchObject({ kind: 'switch', connection: 'fast' })
    expect(managed.llmConnection).toBe('fast')
    expect(refreshes).toEqual(['mode profile switch'])

    expect(await sm.setSessionMode('s3', 'debug')).toMatchObject({ kind: 'incompatible', connection: 'gpt', current: 'fast', connectionName: 'GPT', currentName: 'FAST' })
    expect(managed.llmConnection).toBe('fast')
    expect(managed.modeSlug).toBe('debug')
  })

  it('a deleted profile is kept as the binding and the session stays where it is', async () => {
    writeFileSync(workspaceConfigPath(), JSON.stringify({
      id: 'ws-msh04', name: 'MSH-04', slug: 'msh04', createdAt: 1, updatedAt: 1,
      modeProfiles: { plan: 'gone' },
    }))
    const { sm, managed } = setUp({ id: 's4', llmConnection: 'opus' })
    expect(await sm.setSessionMode('s4', 'plan')).toMatchObject({ kind: 'missing', connection: 'gone' })
    expect(managed.llmConnection).toBe('opus')
  })
  // Coding Agent G6 / #363: a sub-task's mode decides its profile (model:, else the mode's own) and effort
  describe('a delegated sub-task (model:, effort:)', () => {
    const tester = (extra: Partial<ModeConfig>): ModeConfig => ({ slug: 'tester', name: 'Tester', roleDefinition: 'r', groups: ['read'], ...extra }) as ModeConfig

    it('a sub-task that has a model named for it keeps that, and takes the mode\'s effort (CWK-7)', async () => {
      const { sm, managed } = setUp({ id: 's1', llmConnection: 'opus', model: 'm' })
      await applyDelegatedModeSettings.call(sm, managed as never, tester({ model: 'FAST', effort: 'high' }), { keepsModel: true })
      expect([managed.llmConnection, managed.model, managed.thinkingLevel]).toEqual(['opus', 'm', 'high'])
    })
    const setWorkspace = (extra: Record<string, unknown>) => writeFileSync(workspaceConfigPath(), JSON.stringify({ id: 'ws-msh04', name: 'MSH-04', slug: 'msh04', createdAt: 1, updatedAt: 1, ...extra }))
    const child = (id: string) => setUp({ id, llmConnection: 'opus', thinkingLevel: 'medium', parentSessionId: 'p', modeSlug: 'tester' } as never)

    it('model: names a profile by its name: the sub-task runs on it, with its effort', async () => {
      setWorkspace({ modeProfiles: { tester: 'gpt' } })
      const { sm, managed } = child('d1')
      await applyDelegatedModeSettings.call(sm, managed as never, tester({ model: 'FAST' }))
      expect(managed.llmConnection).toBe('fast')
      expect(managed.thinkingLevel).toBe('low')
      // Front matter never rewrites what the mode remembers
      expect(workspaceConfig().modeProfiles).toEqual({ tester: 'gpt' })
    })

    it('model: inherit keeps the delegating chat\'s profile over the mode\'s own', async () => {
      setWorkspace({ modeProfiles: { tester: 'fast' } })
      const { sm, managed } = child('d2')
      await applyDelegatedModeSettings.call(sm, managed as never, tester({ model: 'inherit' }))
      expect(managed.llmConnection).toBe('opus')
      expect(managed.thinkingLevel).toBe('medium')
    })

    it('without model: (or with a name no profile has) the mode\'s remembered profile applies', async () => {
      setWorkspace({ modeProfiles: { tester: 'fast' } })
      const a = child('d3')
      await applyDelegatedModeSettings.call(a.sm, a.managed as never, tester({}))
      expect(a.managed.llmConnection).toBe('fast')
      const b = child('d4')
      await applyDelegatedModeSettings.call(b.sm, b.managed as never, tester({ model: 'sonnet' }))
      expect(b.managed.llmConnection).toBe('fast')
      // A mode with nothing remembered is bound to the profile the sub-task starts on
      setWorkspace({})
      const c = child('d5')
      await applyDelegatedModeSettings.call(c.sm, c.managed as never, tester({}))
      expect(c.managed.llmConnection).toBe('opus')
      expect(workspaceConfig().modeProfiles).toEqual({ tester: 'opus' })
    })

    it('the workspace lock keeps the delegating chat\'s profile, model: included; effort: still applies', async () => {
      setWorkspace({ lockProfileAcrossModes: true, modeProfiles: { tester: 'fast' } })
      const { sm, managed } = child('d6')
      await applyDelegatedModeSettings.call(sm, managed as never, tester({ model: 'FAST', effort: 'high' }))
      expect(managed.llmConnection).toBe('opus')
      expect(managed.thinkingLevel).toBe('high')
    })

    it('effort: wins over the profile\'s reasoning effort', async () => {
      setWorkspace({})
      const { sm, managed } = child('d7')
      await applyDelegatedModeSettings.call(sm, managed as never, tester({ model: 'FAST', effort: 'xhigh' }))
      expect(managed.llmConnection).toBe('fast')
      expect(managed.thinkingLevel).toBe('xhigh')
    })
  })
})
