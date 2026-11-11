import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AUTO_MODEL_ID } from '@nexgile/shared/agent/model-router'
import { saveSession } from '../../../shared/src/sessions/storage.ts'
import { SessionManager, createManagedSession } from './SessionManager.ts'

// KR-127: a session on the "Auto" model runs each turn on a model picked for it from the
// connection's models, and the pick is recorded on the turn's user message.
describe('sendMessage on an Auto session', () => {
  let tmpRoot: string
  let sm: SessionManager

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'sm-auto-model-'))
    sm = new SessionManager()
  })

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  async function autoSession(id: string, models: string[], model: string | undefined = AUTO_MODEL_ID) {
    const workspace = { id: 'ws-test', name: 'Test Workspace', rootPath: tmpRoot, createdAt: Date.now() }
    const managed = createManagedSession({ id, name: 'auto model test' }, workspace as never, { messagesLoaded: true })
    managed.model = model
    ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set(id, managed)
    await saveSession({ id, workspaceRootPath: tmpRoot, createdAt: 1, lastUsedAt: 1, messages: [], tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, costUsd: 0 } } as any)
    let agentModel = 'start-model'
    const turns: string[] = []
    const agent = {
      getModel: () => agentModel,
      setModel: (next: string) => { agentModel = next },
      setAllSources: () => {},
      getSessionId: () => 'sdk-session',
      chat: async function* () {
        turns.push(agentModel)
        yield { type: 'complete' }
      },
    }
    ;(sm as any).getOrCreateAgent = async () => agent
    // Hermetic: no decision-layer settings, no connection config on disk.
    ;(sm as any).startPreTurnDecisions = () => null
    ;(sm as any).decisionFeatureActive = () => false
    ;(sm as any).resolveAutoModelConnection = () => ({ slug: 'e2e', name: 'Fake', providerType: 'pi_compat', authType: 'api_key', models, defaultModel: models[0], customEndpoint: { api: 'openai-completions' }, createdAt: 1 })
    const events: any[] = []
    sm.setEventSink((_channel: string, _target: unknown, event: any) => { events.push(event) })
    return { managed, turns, events }
  }

  it('runs simple requests on the fast model and coding work on the strongest, and records each pick', async () => {
    const { managed, turns, events } = await autoSession('auto', ['fake-pro', 'fake-mini'])
    await sm.sendMessage(managed.id, 'Hi there!')
    await sm.sendMessage(managed.id, 'Refactor src/parser.ts and add unit tests for the tokenizer')
    expect(turns).toEqual(['fake-mini', 'fake-pro'])

    const users = managed.messages.filter(m => m.role === 'user')
    expect(users[0]!.modelRoute).toMatchObject({ model: 'fake-mini', tier: 'fast', source: 'heuristic' })
    expect(users[1]!.modelRoute).toMatchObject({ model: 'fake-pro', tier: 'strong', source: 'heuristic' })
    const routed = events.filter(e => e?.type === 'turn_model_routed')
    expect(routed.map(e => [e.messageId, e.route.model])).toEqual([[users[0]!.id, 'fake-mini'], [users[1]!.id, 'fake-pro']])
    // The session stays on Auto.
    expect(managed.model).toBe(AUTO_MODEL_ID)
  })

  it('uses the only model of a single-model connection', async () => {
    const { managed, turns } = await autoSession('single', ['only-model'])
    await sm.sendMessage(managed.id, 'Hi there!')
    expect(turns).toEqual(['only-model'])
    expect(managed.messages.find(m => m.role === 'user')?.modelRoute).toEqual({ model: 'only-model', tier: 'strong', source: 'single' })
  })

  it('leaves a session with a fixed model alone', async () => {
    const { managed, turns, events } = await autoSession('fixed', ['fake-pro', 'fake-mini'], 'fake-pro')
    await sm.sendMessage(managed.id, 'Hi there!')
    expect(turns).toEqual(['start-model'])
    expect(managed.messages.find(m => m.role === 'user')?.modelRoute).toBeUndefined()
    expect(events.some(e => e?.type === 'turn_model_routed')).toBe(false)
  })
})
