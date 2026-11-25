/**
 * A chat that started moves to another provider's model in place (connection-switch.ts): between
 * Pi connections it keeps its conversation (the Pi engine reloads it from the chat's folder), across
 * engines, while a reply runs, or into a smaller context window it is refused and nothing changes.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { CONFIG_DIR, type LlmConnection } from '@nexgile/shared/config'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { connectionModelWindow, connectionSwitchRefusal, sameEngine } from './session-manager/connection-switch.ts'

const configPath = join(CONFIG_DIR, 'config.json')

function connection(slug: string, name: string, providerType: LlmConnection['providerType'], models: LlmConnection['models'], defaultModel: string): LlmConnection {
  return {
    slug,
    name,
    providerType,
    authType: 'api_key',
    models,
    defaultModel,
    ...(providerType === 'pi' ? { piAuthProvider: 'openai' } : {}),
    createdAt: 1,
  } as LlmConnection
}

const DEEPSEEK = connection('deepseek', 'DeepSeek', 'pi_compat', [
  { id: 'deepseek-v4-pro', name: 'deepseek-v4-pro', shortName: 'v4-pro', description: '', contextWindow: 984_000 },
  { id: 'deepseek-flash', name: 'deepseek-flash', shortName: 'flash', description: '', contextWindow: 984_000 },
] as LlmConnection['models'], 'deepseek-v4-pro')
const CHATGPT = connection('chatgpt', 'ChatGPT', 'pi', [
  { id: 'gpt-6-astra', name: 'GPT-6 Astra', shortName: 'Astra', description: '', contextWindow: 400_000 },
] as LlmConnection['models'], 'gpt-6-astra')
const CLAUDE = connection('claude', 'Claude', 'anthropic', ['claude-opus-5-5'], 'claude-opus-5-5')

describe('when a chat can move to another connection', () => {
  it('only between Pi connections', () => {
    expect(sameEngine('pi_compat', 'pi')).toBe(true)
    expect(sameEngine('pi', 'pi')).toBe(true)
    expect(sameEngine('pi', 'anthropic')).toBe(false)
    expect(sameEngine('anthropic', 'anthropic')).toBe(false)
  })

  it('says why it cannot: another engine, a reply running, a conversation larger than the new window', () => {
    expect(connectionSwitchRefusal({ current: DEEPSEEK, target: CHATGPT, processing: false })).toBeNull()
    expect(connectionSwitchRefusal({ current: DEEPSEEK, target: CLAUDE, processing: false })).toContain('runs on another engine')
    expect(connectionSwitchRefusal({ current: null, target: CHATGPT, processing: false })).toContain('runs on another engine')
    expect(connectionSwitchRefusal({ current: DEEPSEEK, target: CHATGPT, processing: true })).toBe('Stop the reply, then switch the model.')
    expect(connectionSwitchRefusal({ current: DEEPSEEK, target: CHATGPT, processing: false, usedTokens: 450_000, targetWindow: 400_000 }))
      .toBe("This conversation (450k tokens) is larger than the new model's context window (400k). Run /compact first, then switch.")
    // Fits, or not known: it moves
    expect(connectionSwitchRefusal({ current: DEEPSEEK, target: CHATGPT, processing: false, usedTokens: 300_000, targetWindow: 400_000 })).toBeNull()
    expect(connectionSwitchRefusal({ current: DEEPSEEK, target: CHATGPT, processing: false, usedTokens: 450_000 })).toBeNull()
  })

  it("reads a model's window from its connection", () => {
    expect(connectionModelWindow(CHATGPT, 'gpt-6-astra')).toBe(400_000)
    expect(connectionModelWindow(CHATGPT, 'unknown')).toBeUndefined()
    expect(connectionModelWindow(CLAUDE, 'claude-opus-5-5')).toBeUndefined()
  })
})

describe('updateSessionModel on a chat that started', () => {
  let previousConfig: string | null = null
  let workspaceRoot: string

  beforeAll(() => {
    previousConfig = existsSync(configPath) ? readFileSync(configPath, 'utf-8') : null
    workspaceRoot = mkdtempSync(join(tmpdir(), 'conn-switch-ws-'))
    mkdirSync(CONFIG_DIR, { recursive: true })
    writeFileSync(configPath, JSON.stringify({
      workspaces: [{ id: 'ws-switch', name: 'Switch', rootPath: workspaceRoot, createdAt: 1 }],
      activeWorkspaceId: 'ws-switch',
      activeSessionId: null,
      defaultLlmConnection: 'deepseek',
      llmConnections: [DEEPSEEK, CHATGPT, CLAUDE],
    }, null, 2))
    writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify({ id: 'ws-switch', name: 'Switch', slug: 'switch', createdAt: 1, updatedAt: 1 }))
  })

  afterAll(() => {
    if (previousConfig === null) rmSync(configPath, { force: true })
    else writeFileSync(configPath, previousConfig)
    rmSync(workspaceRoot, { recursive: true, force: true })
  })

  /** A chat locked to DeepSeek after its first exchange, without agents, disk writes or watchers. */
  function setUp() {
    const sm = new SessionManager()
    const events: Array<{ type: string; [key: string]: unknown }> = []
    sm.setEventSink((_channel: string, _target: unknown, ...payload: unknown[]) => { events.push(payload[0] as never) })
    const workspace = { id: 'ws-switch', name: 'Switch', rootPath: workspaceRoot, createdAt: 1 }
    const managed = createManagedSession({ id: 'chat-1', llmConnection: 'deepseek', model: 'deepseek-v4-pro' }, workspace as never, { messagesLoaded: true })
    managed.connectionLocked = true
    managed.sdkSessionId = 'pi-conversation-1'
    managed.messages.push(
      { id: 'u1', role: 'user', content: 'Hello', timestamp: 1 },
      { id: 'a1', role: 'assistant', content: 'Hi there', timestamp: 2 },
    )
    ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set(managed.id, managed)
    ;(sm as unknown as { persistSession: () => void }).persistSession = () => {}
    ;(sm as unknown as { flushSession: () => Promise<void> }).flushSession = async () => {}
    const disposed: string[] = []
    ;(sm as unknown as { disposeManagedAgentRuntime: (m: unknown, reason: string) => Promise<void> }).disposeManagedAgentRuntime = async (_m, reason) => { disposed.push(reason) }
    return { sm, managed, events, disposed }
  }

  it('DeepSeek → ChatGPT: the same chat, its conversation kept, the agent restarted on ChatGPT, a notice', async () => {
    const { sm, managed, events, disposed } = setUp()
    await sm.updateSessionModel('chat-1', 'ws-switch', 'gpt-6-astra', 'chatgpt')

    expect(managed.llmConnection).toBe('chatgpt')
    expect(managed.model).toBe('gpt-6-astra')
    expect(managed.connectionLocked).toBe(true)
    // The conversation stays: no reset of the backend conversation, no summary in its place
    expect(managed.sdkSessionId).toBe('pi-conversation-1')
    expect(managed.transferredSessionSummary).toBeUndefined()
    expect(managed.messages.slice(0, 2).map(m => m.content)).toEqual(['Hello', 'Hi there'])
    // The next message starts its process on ChatGPT
    expect(disposed).toEqual(['switching to another connection'])
    // A notice says which model answers from here
    expect(managed.messages.at(-1)).toMatchObject({ role: 'info', infoLevel: 'info', content: 'Switched to GPT-6 Astra (ChatGPT).' })
    expect(events.filter(e => e.type === 'connection_changed').map(e => e.connectionSlug)).toEqual(['chatgpt'])
    expect(events.filter(e => e.type === 'session_model_changed').map(e => e.model)).toEqual(['gpt-6-astra'])
    expect(events.filter(e => e.type === 'info').map(e => e.message)).toEqual(['Switched to GPT-6 Astra (ChatGPT).'])
  })

  it('refuses while a reply runs, to another engine, or into a smaller window, and changes nothing', async () => {
    const running = setUp()
    running.managed.isProcessing = true
    await expect(running.sm.updateSessionModel('chat-1', 'ws-switch', 'gpt-6-astra', 'chatgpt')).rejects.toThrow('Stop the reply, then switch the model.')

    const claude = setUp()
    await expect(claude.sm.updateSessionModel('chat-1', 'ws-switch', 'claude-opus-5-5', 'claude')).rejects.toThrow('runs on another engine')

    const full = setUp()
    full.managed.tokenUsage = {
      inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, costUsd: 0,
      contextUsage: { usedTokens: 450_000, limitKind: 'context', isEstimate: false, isStale: false, canCompact: true },
    }
    await expect(full.sm.updateSessionModel('chat-1', 'ws-switch', 'gpt-6-astra', 'chatgpt')).rejects.toThrow('Run /compact first')

    for (const { managed, events, disposed } of [running, claude, full]) {
      expect(managed.llmConnection).toBe('deepseek')
      expect(managed.model).toBe('deepseek-v4-pro')
      expect(managed.messages).toHaveLength(2)
      expect(disposed).toEqual([])
      expect(events.some(e => e.type === 'connection_changed' || e.type === 'info')).toBe(false)
    }
  })

  it('a stale count does not block the move', async () => {
    const { sm, managed } = setUp()
    managed.tokenUsage = {
      inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, costUsd: 0,
      contextUsage: { usedTokens: 450_000, limitKind: 'context', isEstimate: false, isStale: true, canCompact: true },
    }
    await sm.updateSessionModel('chat-1', 'ws-switch', 'gpt-6-astra', 'chatgpt')
    expect(managed.llmConnection).toBe('chatgpt')
  })

  it('another model of its own connection changes as before: no restart, no notice', async () => {
    const { sm, managed, events, disposed } = setUp()
    await sm.updateSessionModel('chat-1', 'ws-switch', 'deepseek-flash', 'deepseek')
    expect(managed.llmConnection).toBe('deepseek')
    expect(managed.model).toBe('deepseek-flash')
    expect(disposed).toEqual([])
    expect(managed.messages).toHaveLength(2)
    expect(events.some(e => e.type === 'info' || e.type === 'connection_changed')).toBe(false)
  })
})
