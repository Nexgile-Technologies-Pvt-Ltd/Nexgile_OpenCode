import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { saveSession } from '../../../shared/src/sessions/storage.ts'
import { SessionManager, createManagedSession } from './SessionManager.ts'

// Transient per-turn guidance (the interruption notice, decision-model suggestions) reaches the
// agent as `ChatOptions.turnContext`, never inside the message: the message is what gets stored
// and what is resent after a source activation.
describe('sendMessage turn context', () => {
  let tmpRoot: string
  let sm: SessionManager

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'sm-turn-context-'))
    sm = new SessionManager()
  })

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  async function sessionWithAgent(id: string) {
    const workspace = { id: 'ws-test', name: 'Test Workspace', rootPath: tmpRoot, createdAt: Date.now() }
    const managed = createManagedSession({ id, name: 'turn context test' }, workspace as never, { messagesLoaded: true })
    ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set(id, managed)
    await saveSession({ id, workspaceRootPath: tmpRoot, createdAt: 1, lastUsedAt: 1, messages: [], tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, costUsd: 0 } } as any)
    const calls: Array<{ message: string; options?: { turnContext?: string } }> = []
    const agent = {
      getModel: () => 'claude-sonnet-4-6',
      setAllSources: () => {},
      getSessionId: () => 'sdk-session',
      chat: async function* (message: string, _attachments?: unknown, options?: { turnContext?: string; onPromptAccepted?: () => void; onPromptHeard?: () => void }) {
        // The host's callbacks (the agent's reaction, #561; that the agent has the message) are not turn context: the rest is checked
        const { onPromptAccepted: _accepted, onPromptHeard: _heard, ...rest } = options ?? {}
        calls.push({ message, options: Object.keys(rest).length > 0 ? rest : undefined })
        yield { type: 'complete' }
      },
    }
    ;(sm as any).getOrCreateAgent = async () => agent
    // Hermetic: the real pre-turn checks read the developer's decision-layer settings.
    let suggestionHint: string | null = null
    ;(sm as any).startPreTurnDecisions = async () => ({ thinkingOverride: null, suggestionHint })
    sm.setEventSink(() => {})
    return { managed, calls, setSuggestionHint: (hint: string | null) => { suggestionHint = hint } }
  }

  it('sends the interruption notice as turn context, not as part of the message', async () => {
    const { managed, calls } = await sessionWithAgent('interrupted')
    managed.wasInterrupted = true
    await sm.sendMessage(managed.id, 'try again, but shorter')
    expect(calls[0]!.message).toBe('try again, but shorter')
    expect(calls[0]!.options?.turnContext).toContain('interrupted by the user')
    expect(managed.messages.find(m => m.role === 'user')?.content).toBe('try again, but shorter')
    expect(managed.wasInterrupted).toBe(false)

    await sm.sendMessage(managed.id, 'thanks')
    expect(calls[1]!.options).toBeUndefined()
  })

  it('gives the notice after a stop, and none after a turn the host ended by itself', async () => {
    for (const [id, options, told] of [['stop', undefined, true], ['own-end', { ownEnd: true }, false]] as const) {
      const { managed, calls } = await sessionWithAgent(id)
      managed.isProcessing = true
      managed.agent = { forceAbort: () => {} } as never
      await sm.cancelProcessing(managed.id, true, options)
      expect(managed.stopRequested).toBe(true)
      managed.isProcessing = false
      managed.stopRequested = false
      await sm.sendMessage(managed.id, 'My answers to your questions: Yes, go on')
      expect(calls[0]!.message).toBe('My answers to your questions: Yes, go on')
      expect(calls[0]!.options?.turnContext?.includes('interrupted by the user') ?? false).toBe(told)
    }
  })

  it('adds a suggestion hint after the interruption notice', async () => {
    const { managed, calls, setSuggestionHint } = await sessionWithAgent('suggested')
    managed.wasInterrupted = true
    setSuggestionHint('<system-reminder>hint</system-reminder>')
    await sm.sendMessage(managed.id, 'file the bug in Linear')
    expect(calls[0]!.message).toBe('file the bug in Linear')
    expect(calls[0]!.options?.turnContext).toMatch(/interrupted by the user[\s\S]*<system-reminder>hint<\/system-reminder>$/)
  })

  it('gives a /compact turn no turn context', async () => {
    const { managed, calls } = await sessionWithAgent('interrupted-compact')
    managed.wasInterrupted = true
    await sm.sendMessage(managed.id, '/compact')
    expect(calls[0]).toEqual({ message: '/compact', options: undefined })
  })

  it('tells the model which message a reply answers, and keeps the reply with the stored message', async () => {
    const { managed, calls } = await sessionWithAgent('reply')
    managed.messages.push({ id: 'msg-a1', role: 'assistant', content: 'Option A: a cron job. Option B: a queue', timestamp: 1 })
    const replyTo = { messageId: 'msg-a1', role: 'assistant' as const, text: 'Option B: a queue', partial: true }
    await sm.sendMessage(managed.id, 'why this one?', [], [], { replyTo })
    // The person's words reach the model unchanged; the quote is turn context
    expect(calls[0]!.message).toBe('why this one?')
    expect(calls[0]!.options?.turnContext).toContain('<quoted_message from="assistant" part="selected">\nOption B: a queue\n</quoted_message>')
    const stored = managed.messages.find(m => m.role === 'user')!
    expect(stored.content).toBe('why this one?')
    expect(stored.replyTo).toEqual(replyTo)

    // The next message without a reply carries none
    await sm.sendMessage(managed.id, 'thanks')
    expect(calls[1]!.options).toBeUndefined()
  })

  it('sends a reply to a message the conversation no longer has as a plain message', async () => {
    // Reply was chosen, then a Restore took the answer away: the model never wrote it here now
    const { managed, calls } = await sessionWithAgent('reply-gone')
    await sm.sendMessage(managed.id, 'and this?', [], [], { replyTo: { messageId: 'msg-gone', role: 'assistant', text: 'Option B' } })
    expect(calls[0]!.message).toBe('and this?')
    expect(calls[0]!.options).toBeUndefined()
    expect(managed.messages.find(m => m.content === 'and this?')?.replyTo).toBeUndefined()
  })

  it('drops a malformed reply, and gives none to hidden or app messages', async () => {
    const { managed, calls } = await sessionWithAgent('reply-bad')
    await sm.sendMessage(managed.id, 'one', [], [], { replyTo: { messageId: 'has space', role: 'assistant', text: 'x' } })
    expect(calls[0]!.options).toBeUndefined()
    expect(managed.messages.find(m => m.content === 'one')?.replyTo).toBeUndefined()
    await sm.sendMessage(managed.id, 'two', [], [], { hidden: true, replyTo: { messageId: 'm1', role: 'assistant', text: 'x' } })
    expect(calls[1]!.options).toBeUndefined()
  })
})
