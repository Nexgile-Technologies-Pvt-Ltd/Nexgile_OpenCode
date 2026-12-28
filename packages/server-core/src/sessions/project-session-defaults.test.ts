/**
 * PRJ-09 (issue #211): per-project model defaults. "New session in {project}" starts with the
 * project's AI connection (profile), model, thinking level and permission mode; a change to the
 * project's defaults leaves the sessions that exist alone; a session can still change its own.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { CONFIG_DIR, ensureConfigDir, type LlmConnection } from '@nexgile/shared/config'
import { createProject, loadProject, updateProject } from '@nexgile/shared/projects'
import { normalizeProjectSessionDefaults } from '@nexgile/shared/projects/session-defaults'
import { setManagedSettingsStateForTests } from '@nexgile/shared/managed-settings'
import { EMPTY_MANAGED_SETTINGS_STATE } from '@nexgile/shared/managed-settings/types'
import { SessionManager } from './SessionManager.ts'

const configPath = join(CONFIG_DIR, 'config.json')
const WS = 'ws-prj09'

function profile(slug: string, name: string, models: string[]): LlmConnection {
  return { slug, name, providerType: 'anthropic', authType: 'api_key', models, defaultModel: models[0], createdAt: 1 }
}

describe('PRJ-09 per-project model defaults', () => {
  let previousConfig: string | null = null
  let workspaceRoot: string
  let sm: SessionManager

  beforeAll(() => {
    previousConfig = existsSync(configPath) ? readFileSync(configPath, 'utf-8') : null
    workspaceRoot = mkdtempSync(join(tmpdir(), 'prj09-ws-'))
    writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify({
      id: WS, name: 'PRJ-09', slug: 'prj09', createdAt: 1, updatedAt: 1,
      defaults: { permissionMode: 'ask', thinkingLevel: 'medium' },
    }))
    mkdirSync(CONFIG_DIR, { recursive: true })
    ensureConfigDir()
    writeFileSync(configPath, JSON.stringify({
      workspaces: [{ id: WS, name: 'PRJ-09', rootPath: workspaceRoot, createdAt: 1 }],
      activeWorkspaceId: WS,
      activeSessionId: null,
      defaultLlmConnection: 'everyday',
      llmConnections: [
        profile('everyday', 'Everyday', ['claude-sonnet-5-5']),
        profile('deep', 'Deep', ['claude-opus-5-5', 'claude-haiku-5-5']),
      ],
    }, null, 2))
    sm = new SessionManager()
    sm.setEventSink(() => {})
  })

  afterAll(() => {
    if (previousConfig === null) rmSync(configPath, { force: true })
    else writeFileSync(configPath, previousConfig)
    rmSync(workspaceRoot, { recursive: true, force: true })
  })

  it('keeps known values only, and nothing left removes the defaults', () => {
    expect(normalizeProjectSessionDefaults({ llmConnection: ' deep ', model: '', thinkingLevel: 'loud', permissionMode: 'guarded' }))
      .toEqual({ llmConnection: 'deep', permissionMode: 'guarded' })
    expect(normalizeProjectSessionDefaults({ thinkingLevel: 'nope' })).toBeUndefined()
    expect(normalizeProjectSessionDefaults(null)).toBeUndefined()

    const project = createProject(workspaceRoot, { name: 'Normalize' })
    updateProject(workspaceRoot, project.slug, { sessionDefaults: { llmConnection: 'deep', thinkingLevel: 'bogus' as never } })
    expect(loadProject(workspaceRoot, project.slug)!.config.sessionDefaults).toEqual({ llmConnection: 'deep' })
    updateProject(workspaceRoot, project.slug, { sessionDefaults: null })
    expect('sessionDefaults' in loadProject(workspaceRoot, project.slug)!.config).toBe(false)
  })

  it('"New session in {project}" starts with the project\'s defaults; changing them leaves existing sessions alone', async () => {
    const project = createProject(workspaceRoot, { name: 'Research' })
    updateProject(workspaceRoot, project.slug, {
      sessionDefaults: { llmConnection: 'deep', model: 'claude-haiku-5-5', thinkingLevel: 'high', permissionMode: 'guarded' },
    })

    const first = await sm.createSession(WS, { projectId: project.id })
    expect(first.llmConnection).toBe('deep')
    expect(first.model).toBe('claude-haiku-5-5')
    expect(first.thinkingLevel).toBe('high')
    expect(first.permissionMode).toBe('guarded')

    // A session outside the project keeps the workspace's defaults.
    const outside = await sm.createSession(WS, {})
    expect(outside.llmConnection).toBeUndefined()
    expect(outside.thinkingLevel).toBe('medium')
    expect(outside.permissionMode).toBe('ask')

    // The caller's own choices still win (the new-session menu, a thread's profile).
    const chosen = await sm.createSession(WS, { projectId: project.id, permissionMode: 'safe', llmConnection: 'everyday' })
    expect(chosen.permissionMode).toBe('safe')
    expect(chosen.llmConnection).toBe('everyday')
    // The project's model and level were for its own connection, so they are not carried over.
    expect(chosen.model).toBe('claude-sonnet-5-5')
    expect(chosen.thinkingLevel).toBe('medium')

    // Change the project's defaults: the next new session follows, the first one does not.
    updateProject(workspaceRoot, project.slug, { sessionDefaults: { thinkingLevel: 'low', permissionMode: 'allow-all' } })
    const second = await sm.createSession(WS, { projectId: project.id })
    expect(second.llmConnection).toBeUndefined()
    expect(second.thinkingLevel).toBe('low')
    expect(second.permissionMode).toBe('allow-all')

    const stored = (await sm.getSession(first.id))!
    expect(stored.llmConnection).toBe('deep')
    expect(stored.model).toBe('claude-haiku-5-5')
    expect(stored.thinkingLevel).toBe('high')
    expect(stored.permissionMode).toBe('guarded')
  })

  it('starts a chat in Auto where the organization forbids Bypass permissions, whoever asked for it', async () => {
    const project = createProject(workspaceRoot, { name: 'Bypass' })
    updateProject(workspaceRoot, project.slug, { sessionDefaults: { permissionMode: 'allow-all' } })
    const modes = async (options: Parameters<SessionManager['createSession']>[1]) => (await sm.createSession(WS, options)).permissionMode
    try {
      setManagedSettingsStateForTests({ ...EMPTY_MANAGED_SETTINGS_STATE, active: true, settings: { allowBypassPermissions: false } })
      // The caller, the project, and a level that is allowed
      expect(await modes({ permissionMode: 'allow-all' })).toBe('guarded')
      expect(await modes({ projectId: project.id })).toBe('guarded')
      expect(await modes({ projectId: project.id, permissionMode: 'accept-edits' })).toBe('accept-edits')
      // Two keys that contradict each other: the one that forbids wins
      setManagedSettingsStateForTests({ ...EMPTY_MANAGED_SETTINGS_STATE, active: true, settings: { allowBypassPermissions: false, defaultPermissionMode: 'allow-all' } })
      expect(await modes({})).toBe('guarded')
    } finally {
      setManagedSettingsStateForTests(null)
    }
    expect(await modes({ projectId: project.id })).toBe('allow-all')
  })

  it('leaves out a connection that no longer exists, with its model, and hidden sessions take none', async () => {
    const project = createProject(workspaceRoot, { name: 'Gone' })
    updateProject(workspaceRoot, project.slug, {
      sessionDefaults: { llmConnection: 'removed', model: 'claude-opus-5-5', permissionMode: 'guarded' },
    })
    const session = await sm.createSession(WS, { projectId: project.id })
    expect(session.llmConnection).toBeUndefined()
    expect(session.model).toBe('claude-sonnet-5-5')
    expect(session.permissionMode).toBe('guarded')

    const hidden = await sm.createSession(WS, { projectId: project.id, hidden: true })
    expect(hidden.permissionMode).toBe('ask')
  })
})
