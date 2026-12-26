import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as backendFactory from '../../../shared/src/agent/backend/factory.ts'
import { SessionManager, createManagedSession } from './SessionManager.ts'

// An answer is unread when no window shows its chat. Several windows, and in a cloud workspace several people, show
// different chats at once: what one of them does says nothing about the others.
describe('an answer is unread when nobody looks at its chat', () => {
  let folder: string
  let sm: SessionManager
  let completes: Array<{ sessionId: string; hasUnread?: boolean }>

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'sm-unread-'))
    sm = new SessionManager()
    completes = []
    sm.setEventSink((_channel, _target, event) => {
      const e = event as { type: string; sessionId: string; hasUnread?: boolean }
      if (e.type === 'complete') completes.push(e)
    })
    ;(sm as any).decisionFeatureActive = () => false
    ;(sm as any).startPreTurnDecisions = async () => ({ thinkingOverride: null, suggestionHint: null })
    spyOn(backendFactory, 'resolveSessionConnection').mockReturnValue({ providerType: 'anthropic', midStreamBehavior: 'queue' } as any)
    const workspace = { id: 'ws', name: 'Workspace', rootPath: folder, createdAt: Date.now() }
    for (const id of ['asked', 'another']) {
      ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set(id, createManagedSession({ id, name: id }, workspace as never, { messagesLoaded: true }))
    }
    ;(sm as any).getOrCreateAgent = async () => ({
      getModel: () => 'claude-sonnet-4-6',
      setAllSources: () => {},
      getSessionId: () => 'sdk-session',
      chat: async function* () {
        yield { type: 'text_complete', text: 'The answer.', isIntermediate: false }
        yield { type: 'complete' }
      },
    })
  })

  afterEach(() => {
    mock.restore()
    rmSync(folder, { recursive: true, force: true })
  })

  /** Whether the chat is unread after a question in it was answered. */
  async function unreadAfterAnswer(): Promise<boolean | undefined> {
    const before = completes.length
    await sm.admitMessage('asked', 'A question')
    for (let i = 0; i < 400 && completes.length === before; i++) await new Promise(resolve => setTimeout(resolve, 5))
    expect(completes).toHaveLength(before + 1)
    return completes.at(-1)!.hasUnread
  }

  it('is read where a window shows the chat, although another window went to another chat after that', async () => {
    sm.setActiveViewingSession('asked', 'adam')
    sm.setActiveViewingSession('another', 'eddie')
    expect(await unreadAfterAnswer()).toBeFalsy()
  })

  it('is unread once the window left the chat for a page without one', async () => {
    sm.setActiveViewingSession('asked', 'adam')
    sm.endActiveViewing('adam', 'asked')
    expect(await unreadAfterAnswer()).toBe(true)
    // and read again when somebody opens it
    sm.setActiveViewingSession('asked', 'adam')
    expect(await unreadAfterAnswer()).toBeFalsy()
  })

  it('is unread once the only window that showed it is gone', async () => {
    sm.setActiveViewingSession('asked', 'adam')
    sm.onClientDisconnected('adam')
    expect(await unreadAfterAnswer()).toBe(true)
  })

  it('a late word that a window left another chat changes nothing for the one it shows', async () => {
    sm.setActiveViewingSession('another', 'adam')
    sm.setActiveViewingSession('asked', 'adam')
    sm.endActiveViewing('adam', 'another')
    expect(await unreadAfterAnswer()).toBeFalsy()
  })
})
