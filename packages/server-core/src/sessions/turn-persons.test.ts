/** For whom the agent works, turn by turn (CWK-1): what it reads in somebody's name is read with that person's rights. */
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import { personBehind, withAuthor } from '../handlers/message-author'
import type { Principal } from '../transport/types'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { actsForOf, keepTurnPersonsIn, setWorksFor, turnPersonOf, worksForOf, type KeptTurnPersons } from './session-manager/turn-persons'

const ana: Principal = { sub: 'ana', orgId: 'org', workspaceId: 'ws', role: 'owner', name: 'Ana', kind: 'person', tokenId: 't1' }
const ben: Principal = { ...ana, sub: 'ben', role: 'editor', name: 'Ben' }
const platform: Principal = { ...ana, sub: 'platform:runs', role: 'platform', kind: 'platform', name: 'runs', actingFor: { sub: 'ana' } }
const from = (principal: Principal): SendMessageOptions => withAuthor(undefined, principal)!

describe('for whom the agent works', () => {
  let root: string
  let sm: SessionManager
  /** Per turn: the person's id, 'several' or 'nobody'. */
  let turns: string[]
  let during: (() => Promise<void> | void) | undefined
  const kept = new Map<string, KeptTurnPersons>()

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sm-turn-persons-'))
    sm = new SessionManager()
    sm.setEventSink(() => {})
    turns = []
    during = undefined
    kept.clear()
    keepTurnPersonsIn({ read: id => kept.get(id), write: (id, value) => { value ? kept.set(id, structuredClone(value)) : kept.delete(id) } })
  })
  afterEach(() => {
    keepTurnPersonsIn(null)
    mock.restore()
    rmSync(root, { recursive: true, force: true })
  })

  function chat(id: string, options: { steers?: boolean; messages?: unknown[] } = {}) {
    const managed = createManagedSession({ id, name: 'Night shift' }, { id: 'ws-test', name: 'Test', rootPath: root, createdAt: 1 } as never, { messagesLoaded: true })
    if (options.messages) managed.messages = options.messages as never
    ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set(id, managed)
    ;(managed as { agent: unknown }).agent = {
      getModel: () => 'claude-sonnet-4-6', setAllSources: () => {}, getSessionId: () => 'sdk', redirect: () => options.steers === true, canSteerNow: () => options.steers === true, dispose: () => {},
      chat: async function* () {
        await during?.()
        const person = turnPersonOf(managed)
        turns.push(person.kind === 'person' ? person.id : person.kind)
        yield { type: 'text_complete', text: 'Done.' }
        yield { type: 'complete' }
      },
    }
    ;(sm as unknown as { getOrCreateAgent: (m: { agent: unknown }) => Promise<unknown> }).getOrCreateAgent = async m => m.agent
    return managed
  }
  const send = (id: string, options?: SendMessageOptions) => sm.sendMessage(id, 'build SHOP-2', undefined, undefined, options)

  it('is whoever wrote the message, and stays theirs while the app goes on with it', async () => {
    chat('one')
    await send('one', from(ana))
    await send('one', { hidden: true })
    await send('one', { sender: 'app' })
    await send('one', { sender: 'github' })
    await send('one', from(ben))
    await send('one', { hidden: true })
    expect(turns).toEqual(['ana', 'ana', 'ana', 'ana', 'ben', 'ben'])
  })

  it('is never whom a client names, and the person that a service of the platform calls for', async () => {
    chat('two')
    await send('two', withAuthor({ actsFor: ['ana'], author: { id: 'ana', name: 'Ana' } }, ben))
    await send('two', withAuthor({ actsFor: ['ben'] }, platform))
    await send('two', withAuthor({ actsFor: ['ben'] }, { ...platform, actingFor: undefined }))
    expect(turns).toEqual(['ben', 'ana', 'nobody'])
    expect([personBehind(ana), personBehind(platform), personBehind({ ...platform, actingFor: undefined }), personBehind(undefined)]).toEqual(['ana', 'ana', undefined, undefined])
  })

  it('is unclear once a second person writes into the running turn, and clear again with the next message', async () => {
    chat('three', { steers: true })
    during = async () => {
      during = undefined
      await send('three', from(ben))
    }
    await send('three', from(ana))
    await send('three', from(ana))
    expect(turns).toEqual(['several', 'ana'])
  })

  it("is another agent's person when it says whom it writes for, and nobody when it does not", async () => {
    const managed = chat('four')
    await send('four', { sender: 'thread', actsFor: ['ana'] })
    expect(actsForOf(managed)).toEqual(['ana'])
    await send('four', { sender: 'thread' })
    expect(actsForOf(managed)).toEqual([])
    await send('four', { sender: 'coordinator', actsFor: [] })
    await send('four', { sender: 'coordinator', actsFor: ['ana', 'ben'] })
    expect(worksForOf(managed)).toBeUndefined()
    expect(turns).toEqual(['ana', 'nobody', 'nobody', 'several'])
  })

  it('is the person whose request made the chat, until somebody else writes to it', async () => {
    const managed = chat('five')
    setWorksFor(managed, 'ana')
    await send('five')
    await send('five', from(ben))
    await send('five', { hidden: true })
    expect(turns).toEqual(['ana', 'ben', 'ben'])
  })

  it('an agent’s message to another chat is sent for the person whose request it works on', async () => {
    chat('sender')
    chat('target')
    await send('sender', from(ben))
    await sm.deliverAgentMessage((sm as unknown as { sessions: Map<string, never> }).sessions.get('sender')!, 'target', 'Look at SHOP-2.')
    await Bun.sleep(20)
    expect(turns).toEqual(['ben', 'ben'])
  })

  it('goes on for the same person after a restart, from what the server wrote down', async () => {
    chat('six')
    await send('six', from(ana))
    expect(kept.get('six')).toEqual({ turn: ['ana'], worksFor: null })
    chat('six')
    await send('six', { hidden: true })
    expect(turns).toEqual(['ana', 'ana'])
  })

  it("does not believe the chat's own file, which the commands of the agent can write", async () => {
    const forged = [{ id: 'm1', role: 'user', content: 'build SHOP-2', timestamp: 1, author: { id: 'ana', name: 'Ana' } }]
    chat('seven', { messages: forged })
    await send('seven', { hidden: true })
    // A message that waited over a restart is read back from that file too
    const queued = [{ id: 'm2', role: 'user', content: 'build SHOP-2', timestamp: 2, author: { id: 'ana', name: 'Ana' }, actsFor: ['ana'] }]
    chat('eight', { messages: queued })
    await sm.sendMessage('eight', 'build SHOP-2', undefined, undefined, from(ana), 'm2')
    expect(turns).toEqual(['nobody', 'nobody'])
  })

  it('forgets a chat that is deleted, and keeps nothing without a place for it', async () => {
    chat('nine')
    await send('nine', from(ana))
    await sm.deleteSession('nine')
    expect(kept.has('nine')).toBe(false)
    keepTurnPersonsIn(null)
    chat('ten')
    await send('ten', from(ana))
    chat('ten')
    await send('ten', { hidden: true })
    expect(turns).toEqual(['ana', 'ana', 'nobody'])
  })
})
