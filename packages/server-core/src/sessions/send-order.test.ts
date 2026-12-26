/**
 * Messages to one session are taken in the order they were sent: a message sent while the one
 * before it is still being taken in (its connection recovered, its plan state cleared, its
 * messages loaded: awaits that can end in either order) waits for it. So the first starts the turn
 * and the second finds the session processing and is queued (or steered), never the other way
 * round, and never two turns at once. A project thread's quick follow-ups rely on it.
 */
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as backendFactory from '../../../shared/src/agent/backend/factory.ts'
import * as threadsService from '../threads/service.ts'
import { SessionManager, createManagedSession } from './SessionManager.ts'

describe('messages to one session, sent one after the other', () => {
  let tmpRoot: string
  let sm: SessionManager

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'sm-send-order-'))
    sm = new SessionManager()
  })

  afterEach(() => {
    mock.restore()
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  function idleSession(id: string) {
    const workspace = { id: 'ws-test', name: 'Test Workspace', rootPath: tmpRoot, createdAt: Date.now() }
    const managed = createManagedSession({ id, name: 'send order' }, workspace as never, { messagesLoaded: true })
    ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set(id, managed)
    const internals = sm as any
    internals.persistSession = () => {}
    internals.flushSession = async () => {}
    internals.sendEvent = () => {}
    internals.reactToPersonMessage = async () => {}
    internals.applySemanticAutoLabels = async () => {}
    // The turn the first message starts keeps running (it never gets past its checkpoint here)
    internals.beginTurnCheckpoint = () => new Promise(() => {})
    spyOn(backendFactory, 'resolveSessionConnection').mockReturnValue({ providerType: 'pi', midStreamBehavior: 'queue' } as any)
    return managed
  }

  it('takes them in that order even when the first one\'s awaits end last', async () => {
    const managed = idleSession('order')
    // The first message's connection check is slow, the second's quick
    let calls = 0
    ;(sm as any).recoverMissingSessionConnection = async () => {
      calls++
      if (calls === 1) await new Promise(r => setTimeout(r, 60))
    }
    void sm.sendMessage('order', 'First words.')
    void sm.sendMessage('order', 'Second words.')
    const end = Date.now() + 3000
    while (managed.messages.length < 2 && Date.now() < end) await new Promise(r => setTimeout(r, 5))

    expect(managed.messages.map(m => m.content)).toEqual(['First words.', 'Second words.'])
    expect(managed.isProcessing).toBe(true)
    // The second waits for the first's turn, queued: one turn, not two
    expect(managed.messages[0]!.isQueued).toBeFalsy()
    expect(managed.messages[1]!.isQueued).toBe(true)
    expect(managed.messageQueue.map(q => q.message)).toEqual(['Second words.'])
  })

  it('a message refused before its turn lets the next one through', async () => {
    const managed = idleSession('refused')
    let calls = 0
    ;(sm as any).recoverMissingSessionConnection = async () => {
      calls++
      if (calls === 1) throw new Error('No connection')
    }
    await expect(sm.sendMessage('refused', 'First words.')).rejects.toThrow('No connection')
    void sm.sendMessage('refused', 'Second words.')
    const end = Date.now() + 3000
    while (managed.messages.length < 1 && Date.now() < end) await new Promise(r => setTimeout(r, 5))
    expect(managed.messages.map(m => m.content)).toEqual(['Second words.'])
    expect(managed.isProcessing).toBe(true)
  })

  it('a chat whose folder is gone asks for it before its agent starts: a thread\'s worktree comes back', async () => {
    const managed = idleSession('folder')
    const folder = join(tmpRoot, 'worktree')
    managed.workingDirectory = folder
    const steps: string[] = []
    spyOn(threadsService, 'threadsServiceConfigured').mockReturnValue(true)
    spyOn(threadsService, 'getThreadsService').mockReturnValue({
      chatFolderBack: async (workspaceId: string, sessionId: string) => {
        steps.push(`back ${workspaceId} ${sessionId}`)
        mkdirSync(folder)
      },
    } as never)
    const internals = sm as any
    internals.beginTurnCheckpoint = async () => {}
    internals.setUpTurnAgent = async () => {
      steps.push(`agent, folder ${existsSync(folder) ? 'there' : 'gone'}`)
      throw new Error('The test ends here')
    }
    await sm.sendMessage('folder', 'Is this still right?')
    await sm.sendMessage('folder', 'And now?')
    expect(steps).toEqual(['back ws-test folder', 'agent, folder there', 'agent, folder there'])
  })
})
