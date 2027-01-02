import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { messageToStored, storedToMessage, type Message } from '@nexgile/core/types'
import { createAgentError } from '@nexgile/shared/agent'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { showError, showWarning } from './session-manager/turn-errors.ts'

// Found on 2027-01-02, with each page opened anew beside itself: a chat lost the buttons of its errors ("Update API key",
// "Retry") when it was loaded again, and some errors stood only on the page that was open when they happened.
describe('what went wrong in a turn stands in the chat that is opened anew as on the page that saw it', () => {
  let root: string
  let sm: SessionManager
  let events: Array<Record<string, unknown>>

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sm-turn-errors-'))
    sm = new SessionManager()
    events = []
    Object.assign(sm, {
      decisionFeatureActive: () => false, persistSession: () => {}, flushSession: async () => {}, keepBackgroundTasksAlive: true,
      applyTurnOutcome: async () => {}, refreshTitleIfDrifted: async () => {}, sendEvent: (event: Record<string, unknown>) => events.push(event),
    })
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  function chat(turn: () => AsyncGenerator<unknown>) {
    const managed = createManagedSession({ id: 'chat', name: 'chat' }, { id: 'ws-test', name: 'Test', rootPath: root, createdAt: Date.now() } as never, { messagesLoaded: true })
    ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set('chat', managed)
    Object.assign(sm, { getOrCreateAgent: async () => ({ getModel: () => 'deepseek-chat', setAllSources: () => {}, getSessionId: () => 'sdk-session', forceAbort: () => {}, chat: turn }) })
    return managed
  }
  /** The error rows as a page reads them that is loaded again. */
  const kept = (messages: Message[]) => messages.map((one) => storedToMessage(JSON.parse(JSON.stringify(messageToStored(one))))).filter(({ role }) => role === 'error')

  it('an error of a known kind, with what a person can do about it', async () => {
    const error = createAgentError('billing_error')
    const managed = chat(async function* () { yield { type: 'typed_error', error }; yield { type: 'complete' } })
    await sm.sendMessage('chat', 'Draw it')
    const [row, ...more] = kept(managed.messages)
    const sent = events.find(({ type }) => type === 'typed_error')!
    expect(more).toEqual([])
    expect(error.actions.length).toBeGreaterThan(0)
    expect(row).toMatchObject({ errorCode: error.code, errorTitle: error.title, errorActions: error.actions.map(({ key, label, action }) => ({ key, label, ...(action && { action }) })), timestamp: sent.timestamp })
    expect(sent.error).toMatchObject({ code: error.code, actions: error.actions })
  })

  it('an error without a kind, and one that broke the turn itself', async () => {
    const said = chat(async function* () { yield { type: 'error', message: 'The model is away.' }; yield { type: 'complete' } })
    await sm.sendMessage('chat', 'Draw it')
    expect(kept(said.messages).map(({ content }) => content)).toEqual(['The model is away.'])

    events = []
    const broke = chat(async function* () { throw new Error('The line to the agent broke.') })
    await sm.sendMessage('chat', 'Draw it')
    const sent = events.filter(({ type }) => type === 'error')
    expect(sent).toHaveLength(1)
    expect(kept(broke.messages)).toMatchObject([{ content: 'The line to the agent broke.', timestamp: sent[0]!.timestamp }])
    expect(broke.messages.at(-1)!.role).toBe('error')
  })

  it('a picture that the model did not get, and nothing of a chat that was deleted is written', () => {
    const written: string[] = []
    const managed = chat(async function* () {})
    Object.assign(sm, { persistSession: ({ id }: { id: string }) => written.push(id) })
    showWarning.call(sm, managed, 'Image attachment not sent.')
    expect(managed.messages.at(-1)).toMatchObject({ role: 'info', infoLevel: 'warning', content: 'Image attachment not sent.', timestamp: events[0]!.timestamp })
    ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.delete('chat')
    showError.call(sm, managed, 'Too late.')
    expect(written).toEqual(['chat'])
  })
})
