/**
 * The agent's emoji reaction to the person's message sends their words to a model, so it waits
 * until the message has passed the hooks that may refuse it (#561): a prompt a UserPromptSubmit or
 * Prompt Submit hook refused reaches no model. The agent says so through `onPromptAccepted`. A
 * message steered into the running turn goes to the model as it is, so it gets its reaction at
 * once; a queued one gets it when its own turn's prompt passes.
 */
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Message } from '@nexgile/core/types'
import { saveSession } from '../../../shared/src/sessions/storage.ts'
import * as backendFactory from '../../../shared/src/agent/backend/factory.ts'
import { SessionManager, createManagedSession } from './SessionManager.ts'

describe('the agent\'s reaction waits for the prompt hooks', () => {
  let tmpRoot: string
  let sm: SessionManager
  let order: string[]
  let reactedTo: string[]

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'sm-reaction-hooks-'))
    sm = new SessionManager()
    order = []
    reactedTo = []
    const internals = sm as any
    internals.reactToPersonMessage = async (_managed: unknown, message: Message) => {
      order.push(`reaction: ${message.content}`)
      reactedTo.push(message.content)
    }
    // Hermetic: the real pre-turn and mid-turn checks read the developer's decision-layer settings
    internals.startPreTurnDecisions = async () => ({ thinkingOverride: null, suggestionHint: null })
    internals.decisionFeatureActive = () => false
    sm.setEventSink(() => {})
  })

  afterEach(() => {
    mock.restore()
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  async function session(id: string) {
    const workspace = { id: 'ws-test', name: 'Test Workspace', rootPath: tmpRoot, createdAt: Date.now() }
    const managed = createManagedSession({ id, name: 'reaction after hooks' }, workspace as never, { messagesLoaded: true })
    ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set(id, managed)
    await saveSession({ id, workspaceRootPath: tmpRoot, createdAt: 1, lastUsedAt: 1, messages: [], tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, costUsd: 0 } } as any)
    return managed
  }

  it('asks for it only once the agent says the turn\'s prompt passed the hooks, and never for a refused one', async () => {
    const managed = await session('idle')
    const agent = {
      getModel: () => 'fake-model',
      setAllSources: () => {},
      getSessionId: () => 'sdk-session',
      // Like BaseAgent.chat: a Prompt Submit hook refuses FORBIDDEN, anything else passes
      chat: async function* (message: string, _attachments?: unknown, options?: { onPromptAccepted?: () => void }) {
        order.push(`hooks: ${message}`)
        if (message.includes('FORBIDDEN')) {
          yield { type: 'info', message: 'Prompts may not contain FORBIDDEN', hookLevel: 'warning' }
        } else {
          options?.onPromptAccepted?.()
          order.push(`model: ${message}`)
        }
        yield { type: 'complete' }
      },
    }
    ;(sm as any).getOrCreateAgent = async () => agent

    await sm.sendMessage(managed.id, 'FORBIDDEN request')
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(reactedTo).toEqual([])

    await sm.sendMessage(managed.id, 'please tidy the notes')
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(reactedTo).toEqual(['please tidy the notes'])
    expect(order).toEqual([
      'hooks: FORBIDDEN request',
      'hooks: please tidy the notes',
      'reaction: please tidy the notes',
      'model: please tidy the notes',
    ])
  })

  it('reacts to a message steered into the running turn at once, and to a queued one not before its turn', async () => {
    const managed = await session('mid-turn')
    ;(sm as any).persistSession = () => {}
    ;(sm as any).flushSession = async () => {}
    managed.isProcessing = true

    spyOn(backendFactory, 'resolveSessionConnection').mockReturnValue({ providerType: 'pi', midStreamBehavior: 'steer' } as any)
    managed.agent = { redirect: () => true } as any
    await sm.sendMessage(managed.id, 'also check the footer')
    expect(managed.messages.find(m => m.content === 'also check the footer')?.steered).toBe(true)
    expect(reactedTo).toEqual(['also check the footer'])

    mock.restore()
    spyOn(backendFactory, 'resolveSessionConnection').mockReturnValue({ providerType: 'pi', midStreamBehavior: 'queue' } as any)
    await sm.sendMessage(managed.id, 'and then the header')
    expect(managed.messages.find(m => m.content === 'and then the header')?.isQueued).toBe(true)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(reactedTo).toEqual(['also check the footer'])
    managed.isProcessing = false
  })
})
