/** The check before each tool knows whether the workspace's owner alone wrote what the agent answers (#1116). */
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mayChangeOwnerSettings } from '@nexgile/shared/agent/owner-settings-guard'
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import { withAuthor } from '../handlers/message-author'
import type { Principal } from '../transport/types'
import { SessionManager, createManagedSession } from './SessionManager.ts'

const cloud = { NEXGILE_SANDBOX_REQUIRED: '1' }
const ana: Principal = { sub: 'turn-ana', orgId: 'org', workspaceId: 'ws', role: 'owner', name: 'Ana', kind: 'person', tokenId: 't1' }
const ben: Principal = { ...ana, sub: 'turn-ben', role: 'editor', name: 'Ben' }

describe('whose request the agent works on', () => {
  let root: string
  let sm: SessionManager
  /** What the check says while the agent answers, per turn. */
  let turns: boolean[]
  let during: (() => Promise<void> | void) | undefined

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sm-turn-authors-'))
    sm = new SessionManager()
    sm.setEventSink(() => {})
    turns = []
    during = undefined
  })
  afterEach(() => {
    mock.restore()
    rmSync(root, { recursive: true, force: true })
  })

  function chat(id: string, steers = false) {
    const managed = createManagedSession({ id, name: 'Night shift' }, { id: 'ws-test', name: 'Test', rootPath: root, createdAt: 1 } as never, { messagesLoaded: true })
    ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set(id, managed)
    ;(managed as { agent: unknown }).agent = {
      getModel: () => 'claude-sonnet-4-6', setAllSources: () => {}, getSessionId: () => 'sdk', redirect: () => steers, canSteerNow: () => steers,
      chat: async function* () {
        await during?.()
        turns.push(mayChangeOwnerSettings(id, cloud))
        yield { type: 'text_complete', text: 'Done.' }
        yield { type: 'complete' }
      },
    }
    ;(sm as unknown as { getOrCreateAgent: () => Promise<unknown> }).getOrCreateAgent = async () => managed.agent
    return managed
  }
  const send = (id: string, options?: SendMessageOptions) => sm.sendMessage(id, 'Add the source.', undefined, undefined, options)

  it('is the person who sent the message, and stays theirs when the app goes on with it', async () => {
    chat('one')
    await send('one', withAuthor(undefined, ana))
    await send('one', { hidden: true })
    await send('one', withAuthor(undefined, ben))
    await send('one', { hidden: true })
    expect(turns).toEqual([true, true, false, false])
  })

  it('is nobody known for a message of the app, of another chat, or of a person who made no call yet', async () => {
    chat('two')
    await send('two')
    await send('two', { ...withAuthor(undefined, ana), sender: 'thread' })
    await send('two', { author: { id: 'turn-stranger', name: 'Eve' } })
    expect(turns).toEqual([false, false, false])
  })

  it('goes by the role the person has now', async () => {
    chat('three')
    await send('three', withAuthor(undefined, { ...ana, sub: 'turn-cho' }))
    await send('three', withAuthor(undefined, { ...ana, sub: 'turn-cho', role: 'editor' }))
    expect(turns).toEqual([true, false])
  })

  it('is no longer the owner alone once somebody else writes into the running turn', async () => {
    const managed = chat('four', true)
    during = async () => {
      during = undefined
      expect(mayChangeOwnerSettings('four', cloud)).toBe(true)
      await send('four', withAuthor(undefined, ben))
    }
    await send('four', withAuthor(undefined, ana))
    expect(managed.messages.filter(m => m.role === 'user').map(m => m.steered ?? false)).toEqual([false, true])
    expect(turns).toEqual([false])
  })
})
