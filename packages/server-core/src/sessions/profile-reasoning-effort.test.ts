/**
 * PRV-03: two profiles on the same provider with different reasoning effort
 * behave differently. A session started on (or switched to) a profile runs at
 * that profile's reasoning effort, which reaches the agent and therefore the
 * provider request (adaptive-thinking effort for Claude).
 */
import { afterAll, beforeAll, describe, expect, it, jest } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { CONFIG_DIR, resolveNewSessionThinkingLevel, type LlmConnection } from '@nexgile/shared/config'
import { resolveClaudeThinkingOptions } from '@nexgile/shared/agent/claude-agent/thinking-options'
import { SessionManager, createManagedSession } from './SessionManager.ts'

const configPath = join(CONFIG_DIR, 'config.json')

function anthropicProfile(slug: string, name: string, reasoningEffort?: 'low' | 'high'): LlmConnection {
  return {
    slug,
    name,
    providerType: 'anthropic',
    authType: 'api_key',
    models: ['claude-opus-5-5'],
    defaultModel: 'claude-opus-5-5',
    ...(reasoningEffort ? { modelSettings: { reasoningEffort } } : {}),
    createdAt: 1,
  }
}

const QUICK = anthropicProfile('quick', 'Quick', 'low')
const DEEP = anthropicProfile('deep', 'Deep', 'high')
const PLAIN = anthropicProfile('plain', 'Plain')

describe('PRV-03 profile reasoning effort', () => {
  let previousConfig: string | null = null
  let workspaceRoot: string

  beforeAll(() => {
    previousConfig = existsSync(configPath) ? readFileSync(configPath, 'utf-8') : null
    workspaceRoot = mkdtempSync(join(tmpdir(), 'prv03-ws-'))
    mkdirSync(workspaceRoot, { recursive: true })
    writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify({ id: 'ws-prv03', name: 'PRV-03', slug: 'prv03', createdAt: 1, updatedAt: 1 }))
    mkdirSync(CONFIG_DIR, { recursive: true })
    writeFileSync(configPath, JSON.stringify({
      workspaces: [{ id: 'ws-prv03', name: 'PRV-03', rootPath: workspaceRoot, createdAt: 1 }],
      activeWorkspaceId: 'ws-prv03',
      activeSessionId: null,
      defaultLlmConnection: 'plain',
      llmConnections: [QUICK, DEEP, PLAIN],
    }, null, 2))
  })

  afterAll(() => {
    if (previousConfig === null) rmSync(configPath, { force: true })
    else writeFileSync(configPath, previousConfig)
    rmSync(workspaceRoot, { recursive: true, force: true })
  })

  it('starts new sessions at the profile reasoning effort, after an explicit choice only', () => {
    const start = (profile: LlmConnection, requested?: string) => resolveNewSessionThinkingLevel({
      requested, profile, workspaceDefault: 'medium', appDefault: 'medium',
    })
    expect(start(QUICK)).toBe('low')
    expect(start(DEEP)).toBe('high')
    // A profile without a setting keeps the old behaviour (workspace default)
    expect(start(PLAIN)).toBe('medium')
    // The per-session thinking picker still wins
    expect(start(DEEP, 'off')).toBe('off')
  })

  it('switching a session between profiles on the same provider changes what is sent', async () => {
    const sm = new SessionManager()
    const events: unknown[] = []
    sm.setEventSink((_channel: string, _target: unknown, ...payload: unknown[]) => { events.push(payload[0]) })
    const workspace = { id: 'ws-prv03', name: 'PRV-03', rootPath: workspaceRoot, createdAt: 1 }
    const managed = createManagedSession({ id: 's1', name: 's1', llmConnection: 'plain' }, workspace as never, { messagesLoaded: true }) as unknown as {
      agent: { setThinkingLevel: jest.Mock } | null
      thinkingLevel?: string
    }
    const agent = { setThinkingLevel: jest.fn() }
    managed.agent = agent
    managed.thinkingLevel = 'medium'
    ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set('s1', managed)
    // Persisting is not under test here
    ;(sm as unknown as { persistSession: () => void }).persistSession = () => {}
    ;(sm as unknown as { flushSession: () => Promise<void> }).flushSession = async () => {}

    await sm.setSessionConnection('s1', 'quick')
    const quickLevel = managed.thinkingLevel
    await sm.setSessionConnection('s1', 'deep')
    const deepLevel = managed.thinkingLevel

    expect(quickLevel).toBe('low')
    expect(deepLevel).toBe('high')
    expect(agent.setThinkingLevel.mock.calls.map(c => c[0])).toEqual(['low', 'high'])
    // The renderer's thinking picker follows the profile
    const changes = events.filter((e): e is { type: string; thinkingLevel?: string } => (e as { type?: string }).type === 'connection_changed')
    expect(changes.map(e => e.thinkingLevel)).toEqual(['low', 'high'])

    // Same provider and model, different request: the effort the API receives differs
    const model = 'claude-opus-5-5'
    const quickRequest = resolveClaudeThinkingOptions({ thinkingLevel: quickLevel as 'low', model, providerType: 'anthropic', minimizeThinking: false })
    const deepRequest = resolveClaudeThinkingOptions({ thinkingLevel: deepLevel as 'high', model, providerType: 'anthropic', minimizeThinking: false })
    expect(quickRequest.effort).toBe('low')
    expect(deepRequest.effort).toBe('high')

    // A profile without a reasoning effort leaves the session's level alone
    await sm.setSessionConnection('s1', 'plain')
    expect(managed.thinkingLevel).toBe('high')
    expect(agent.setThinkingLevel).toHaveBeenCalledTimes(2)
  })
})
