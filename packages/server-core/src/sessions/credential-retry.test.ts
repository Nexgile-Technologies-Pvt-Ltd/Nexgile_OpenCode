import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAgentError } from '@nexgile/shared/agent'
import { SessionManager, createManagedSession } from './SessionManager.ts'

// Found on 24 Dec 2026 in a cloud workspace: a chat on a connection with a wrong API key said "Token expired,
// refreshing session…" and kept that line above the error, though a key neither expires nor is refreshed.
describe('the second attempt after refused credentials', () => {
  let folder: string
  let sm: SessionManager
  let events: Array<Record<string, unknown>>
  let turns: number

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'sm-credential-retry-'))
    sm = new SessionManager()
    ;(sm as any).decisionFeatureActive = () => false
    ;(sm as any).persistSession = () => {}
    ;(sm as any).flushSession = async () => {}
    ;(sm as any).applyTurnOutcome = async () => {}
    ;(sm as any).refreshTitleIfDrifted = async () => {}
    events = []
    turns = 0
    sm.setEventSink((_channel, _target, event) => { events.push(event as Record<string, unknown>) })
  })

  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  async function refusedChat(authType: string, options: Record<string, unknown> = {}, until = () => events.some(e => e.type === 'typed_error')) {
    const workspace = { id: 'ws-test', name: 'Test Workspace', rootPath: folder, createdAt: Date.now() }
    const managed = createManagedSession({ id: `chat-${authType}`, name: 'Services' }, workspace as never, { messagesLoaded: true })
    ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set(managed.id, managed)
    ;(sm as any).resolveAutoModelConnection = () => ({ slug: 'release-model', authType })
    ;(sm as any).getOrCreateAgent = async () => ({
      getModel: () => 'deepseek-flash',
      setAllSources: () => {},
      getSessionId: () => 'sdk-session',
      forceAbort: () => {},
      chat: async function* () {
        turns += 1
        // A new agent of the second attempt takes a moment to start
        if (turns === 2) await Bun.sleep(30)
        yield { type: 'typed_error', error: createAgentError('invalid_api_key', '401 invalid') }
        yield { type: 'complete' }
      },
    })
    await sm.sendMessage(managed.id, 'Which services make up Spinnaker?', undefined, undefined, options)
    const end = Date.now() + 5_000
    while (!until() && Date.now() < end) await Bun.sleep(5)
    return managed
  }

  it('says that the key was refused, tries once more, and leaves only the message and the error in the chat', async () => {
    const managed = await refusedChat('api_key')
    expect(turns).toBe(2)
    // `retry` is what the chat shows beside its spinner and takes away with the outcome
    const progress = events.filter(e => e.type === 'retry')
    expect(progress).toHaveLength(1)
    expect(progress[0]).toMatchObject({ phase: 'backoff', message: 'The provider refused the credentials. Trying once more...' })
    expect(events.filter(e => e.type === 'info')).toEqual([])
    expect(managed.messages.map(m => m.role)).toEqual(['user', 'error'])
  })

  it('says the second refusal also when the first attempt ends after the second began', async () => {
    // The last event of an attempt counts its cost, which takes a moment: the second attempt had the chat by then, the
    // first one ended it, and the refusal that came next was thrown away. The chat stayed without a word.
    const process = (sm as any).processEvent.bind(sm)
    ;(sm as any).processEvent = async (managed: { processingGeneration: number }, event: { type: string }) => {
      const attempt = managed.processingGeneration
      await process(managed, event)
      while (event.type === 'complete' && turns === 1 && managed.processingGeneration === attempt) await Bun.sleep(1)
    }
    const managed = await refusedChat('api_key')
    expect(turns).toBe(2)
    expect(managed.messages.map(m => m.role)).toEqual(['user', 'error'])
    const ended = () => events.filter(e => e.type === 'complete')
    const end = Date.now() + 2_000
    while (ended().length === 0 && Date.now() < end) await Bun.sleep(5)
    expect(ended()).toHaveLength(1)
  })

  it('tells who waits for the turn how the second attempt ended, not that the first was stopped', async () => {
    const heard: Array<{ reason: string; errorText?: string }> = []
    sm.onSessionComplete(({ reason, errorText }) => heard.push({ reason, ...(errorText ? { errorText } : {}) }))
    await refusedChat('api_key')
    const end = Date.now() + 2_000
    while (heard.length === 0 && Date.now() < end) await Bun.sleep(5)
    await Bun.sleep(20)
    expect(heard).toEqual([{ reason: 'error', errorText: expect.stringContaining('API key was rejected') }])
  })

  it('keeps the message that it was, for every page that shows the chat: no second one with the same words', async () => {
    const managed = await refusedChat('api_key', { optimisticMessageId: 'own-1', sentAs: 'sent-1' })
    expect(turns).toBe(2)
    const said = events.filter(e => e.type === 'user_message').map(e => (e.message as { id: string }).id)
    expect(new Set(said)).toEqual(new Set([managed.messages[0]!.id]))
    expect(managed.messages[0]).toMatchObject({ role: 'user', content: 'Which services make up Spinnaker?', sentAs: 'sent-1' })
  })

  it('goes behind a message that took the turn in between, as the one that it was', async () => {
    const attempt = (sm as any).attemptAuthRetry.bind(sm)
    ;(sm as any).attemptAuthRetry = (...args: unknown[]) => {
      const begun = attempt(...args)
      // The second attempt finds the chat at work
      const send = sm.sendMessage.bind(sm)
      ;(sm as any).sendMessage = async (...sent: Parameters<typeof send>) => {
        ;(sm as any).sendMessage = send
        const managed = (sm as any).sessions.get(sent[0])
        managed.isProcessing = true
        await send(...sent)
        managed.isProcessing = false
      }
      return begun
    }
    const managed = await refusedChat('api_key', {}, () => events.filter(e => e.type === 'user_message').length > 1)
    const [said, waits] = events.filter(e => e.type === 'user_message')
    expect(waits).toMatchObject({ status: 'queued', message: { id: (said!.message as { id: string }).id, content: 'Which services make up Spinnaker?' } })
    expect(managed.messages.filter(m => m.role === 'user')).toHaveLength(1)
    expect(managed.messageQueue.map(({ messageId }) => messageId)).toEqual([managed.messages.find(m => m.role === 'user')!.id])
  })

  it('names the sign-in where the connection has one', async () => {
    await refusedChat('oauth')
    expect(events.find(e => e.type === 'retry')).toMatchObject({ message: 'The sign-in expired. Refreshing it...' })
  })
})
