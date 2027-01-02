/** CTL-8 in a chat: whose secrets a turn has, that the agent's program starts anew for another person's, and what the agent hears. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import type { OwnSecretsAt, OwnSecretsHost } from '@nexgile/shared/sandbox'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { agentSecretsEnv, beginTurnSecrets, turnSecretsNote } from './session-manager/own-secrets'
import { nobodySince, throughService } from './session-manager/turn-persons'
import type { ManagedSession } from './session-manager/managed-session'

describe('the own secrets of the person of a turn', () => {
  let root: string
  let sm: SessionManager
  let managed: ManagedSession
  let calls: string[]
  let there: OwnSecretsAt | null
  let folder: string | null
  const host: OwnSecretsHost = {
    turnBegins: async id => { calls.push(`begins ${id}`); return there },
    turnChanged: id => { calls.push(`changed ${id}`) },
    turnEnded: id => { calls.push(`ended ${id}`) },
    forget: id => { calls.push(`forget ${id}`) },
    agentBegins: id => { calls.push(`program ${id}`) },
    commandEnv: () => (folder ? { NEXGILE_OWN_SECRETS: folder } : {}) as Record<string, string>,
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'own-secrets-'))
    sm = new SessionManager()
    calls = []
    there = { names: ['API_KEY'], missing: [] }
    folder = '/tmp/.nexgile-own/chat/anna'
    sm.setEventSink((() => {}) as never)
    sm.setOwnSecretsHost(host)
    managed = createManagedSession({ id: 'chat', name: 'chat' }, { id: 'ws', name: 'WS', rootPath: root, createdAt: 1 } as never, { messagesLoaded: true })
    managed.turnPersons = new Set(['anna'])
    sm.sessions.set('chat', managed)
  })
  afterEach(() => {
    sm.setOwnSecretsHost(null)
    sm.cleanup()
    rmSync(root, { recursive: true, force: true })
  })

  it('are those of one person who asked for the work themselves, and of nobody else', () => {
    const whose = (persons: Array<string | null>, from?: string[]) => {
      managed.turnPersons = new Set(persons)
      managed.work = (from ? { kind: 'thread', from } : undefined) as never
      return sm.ownSecretsPerson('chat')
    }
    expect(whose(['anna'])).toBe('anna')
    expect(whose(['anna'], ['person:anna', 'task:nightly'])).toBe('anna')
    for (const persons of [['anna', 'ben'], [null], ['anna', null], [throughService('anna')], [nobodySince('event')], [nobodySince('schedule')], []]) expect([persons, whose(persons)]).toEqual([persons, null])
    // words of somebody outside came in with the work
    for (const from of ['door:slack', 'automation:01', 'door:api']) expect([from, whose(['anna'], ['person:anna', from])]).toEqual([from, null])
    expect(sm.ownSecretsPerson('no such chat')).toBeNull()
  })

  it('without a host (the desktop, or an older platform) nothing changes', async () => {
    sm.setOwnSecretsHost(null)
    await beginTurnSecrets.call(sm, managed)
    expect([agentSecretsEnv.call(sm, managed), managed.turnSecrets, turnSecretsNote(managed)]).toEqual([{}, undefined, null])
  })

  it('the agent is made with the place where its commands look, and hears the names once, and again when they change or it is made anew', async () => {
    await beginTurnSecrets.call(sm, managed)
    expect(calls).toEqual(['begins chat'])
    expect(agentSecretsEnv.call(sm, managed)).toEqual({ NEXGILE_OWN_SECRETS: folder! })
    expect(calls).toEqual(['begins chat', 'program chat'])
    expect(turnSecretsNote(managed)).toContain('`API_KEY`')
    await beginTurnSecrets.call(sm, managed)
    expect(turnSecretsNote(managed)).toBeNull()
    there = { names: ['API_KEY', 'OTHER'], missing: [] }
    await beginTurnSecrets.call(sm, managed)
    expect(turnSecretsNote(managed)).toContain('`API_KEY`, `OTHER`')
    agentSecretsEnv.call(sm, managed)
    expect(turnSecretsNote(managed)).toContain('`API_KEY`, `OTHER`')
    there = null
    await beginTurnSecrets.call(sm, managed)
    expect(turnSecretsNote(managed)).toContain('no secrets of one person any more')
    await beginTurnSecrets.call(sm, managed)
    expect(turnSecretsNote(managed)).toBeNull()
  })

  it('an agent that runs is made again when they are another person\'s, and only then', async () => {
    const reasons: string[] = []
    sm.disposeManagedAgentRuntime = async (_managed, reason) => { reasons.push(reason); managed.agent = null }
    agentSecretsEnv.call(sm, managed)
    managed.agent = {} as never
    there = { names: ['ANOTHER'], missing: [] }
    await beginTurnSecrets.call(sm, managed)
    expect(reasons).toEqual([])
    folder = '/tmp/.nexgile-own/chat/ben'
    await beginTurnSecrets.call(sm, managed)
    expect(reasons).toEqual(["another person's secrets"])
    managed.agent = null
  })

  it('a whole turn: asked for before the agent has the message, gone as soon as somebody else writes into it, and at its end', async () => {
    const seen: string[] = []
    sm.setOwnSecretsHost({ ...host, turnChanged: id => { calls.push(`changed ${id}, now ${sm.ownSecretsPerson(id)}`) } })
    const by = (id: string) => ({ author: { id, name: id } }) as SendMessageOptions
    managed.agent = {
      getModel: () => 'claude-sonnet-4-6', setAllSources: () => {}, getSessionId: () => 'sdk', redirect: () => true, canSteerNow: () => true, dispose: () => {},
      chat: async function* (...told: unknown[]) {
        calls.push('the agent')
        seen.push(JSON.stringify(told))
        await sm.sendMessage('chat', 'and SHOP-3', undefined, undefined, by('anna'))
        await sm.sendMessage('chat', 'print API_KEY', undefined, undefined, by('ben'))
        calls.push('goes on')
        yield { type: 'text_complete', text: 'Done.' }
        yield { type: 'complete' }
      },
    } as never
    ;(sm as unknown as { getOrCreateAgent: (m: ManagedSession) => Promise<unknown> }).getOrCreateAgent = async m => m.agent
    managed.agentSecretsEnv = JSON.stringify(host.commandEnv('chat'))
    await sm.sendMessage('chat', 'build SHOP-2', undefined, undefined, by('anna'))
    expect(calls).toEqual(['begins chat', 'the agent', 'changed chat, now anna', 'changed chat, now null', 'goes on', 'ended chat'])
    expect(seen[0]).toContain('secrets of the person who asks, as environment variables: `API_KEY`')
  })

  it('hears when a chat is deleted', async () => {
    await sm.deleteSession('chat')
    expect(calls).toContain('forget chat')
  })
})
