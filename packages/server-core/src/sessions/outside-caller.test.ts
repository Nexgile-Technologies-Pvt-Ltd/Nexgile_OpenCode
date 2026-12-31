/** DOR-3: the calls of a workspace to the platform's own MCP server say from which thread they come, and nobody else hears of it. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { McpClientPool } from '@nexgile/shared/mcp'
import { createProject } from '@nexgile/shared/projects'
import { getSourceCredentialManager, type LoadedSource } from '@nexgile/shared/sources'
import { setOwnSignIns, type OwnSignInCall, type OwnSignInRule, type SourceTurn } from '@nexgile/shared/sources/own-sign-ins'
import { newThreadsId, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { OUTSIDE_THREAD_HEADER } from '@nexgile/shared/threads/outside'
import { buildServersFromSources } from '../sources/build-servers'
import { configureThreadsService, resetThreadsServiceForTests } from '../threads/service'
import { createManagedSession, SessionManager } from './SessionManager.ts'
import type { ManagedSession } from './session-manager/managed-session'
import { headersForPlatform } from './session-manager/outside-caller'
import { sourceTurnOf } from './session-manager/own-sign-ins'
import { sessionRuntimeHooks, setSessionRuntimeHooks } from './session-manager/runtime'

const PLATFORM = 'https://app.nexgile.test'
const outside = (id: string): Pick<ThreadRecord, 'outside'> => ({ outside: { id, door: 'mcp', person: { id: 'olivia', name: 'Olivia' }, text: 'Round up' } })

describe('which thread calls the platform', () => {
  let root: string
  let slug: string
  let chats: Map<string, ManagedSession>
  let sm: SessionManager
  const credentials = getSourceCredentialManager()
  const { getToken, getApiCredential } = credentials
  const hooksBefore = { ...sessionRuntimeHooks }

  const chat = (id: string, more: Partial<ManagedSession> = {}) => {
    const made = createManagedSession({ id, name: id }, { id: 'ws', name: 'WS', rootPath: root, createdAt: 1 } as never, { messagesLoaded: true })
    Object.assign(made, more)
    chats.set(id, made)
    sm.sessions.set(id, made)
    return made
  }
  /** A thread, and the chat it runs in. */
  const thread = (sessionId: string, more: Partial<ThreadRecord> = {}): ThreadRecord => {
    const made: ThreadRecord = { id: newThreadsId('thr'), title: sessionId, task: 'Go', createdAt: new Date().toISOString(), folder: root, isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], sessionId, ...more }
    updateThreads(root, slug, threads => { threads.push(made) })
    chat(sessionId)
    return made
  }
  const asked = (id: string, url = `${PLATFORM}/mcp`) => headersForPlatform(chats.get(id)!, url, one => chats.get(one))
  const saying = (id: string) => ({ [OUTSIDE_THREAD_HEADER]: id })

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'outside-caller-'))
    slug = createProject(root, { name: 'Shop' }).slug
    chats = new Map()
    sm = new SessionManager()
    configureThreadsService(() => ({ resolveWorkspaceRoot: (id: string) => (id === 'ws' ? root : null), onChanged: () => {}, sessions: {} }) as never)
    setSessionRuntimeHooks({ platformAddress: () => PLATFORM })
  })
  afterEach(() => {
    resetThreadsServiceForTests()
    setSessionRuntimeHooks({ ...hooksBefore, platformAddress: hooksBefore.platformAddress })
    setOwnSignIns(null)
    Object.assign(credentials, { getToken, getApiCredential })
    rmSync(root, { recursive: true, force: true })
  })

  it('a thread from outside says its id, and so does a helper that works for it, however deep', async () => {
    thread('of-door', outside('thread-1'))
    chat('helper', { parentSessionId: 'of-door' })
    chat('helper-of-helper', { parentSessionId: 'helper' })
    expect([await asked('of-door'), await asked('helper'), await asked('helper-of-helper')]).toEqual([saying('thread-1'), saying('thread-1'), saying('thread-1')])
  })

  it('a thread that a thread from outside asked for counts as that one', async () => {
    const first = thread('first', outside('thread-1'))
    const second = thread('second', { askedBy: { threadId: first.id } })
    thread('third', { askedBy: { threadId: second.id } })
    thread('own', { ...outside('thread-2'), askedBy: { threadId: first.id } })
    expect([await asked('second'), await asked('third'), await asked('own')]).toEqual([saying('thread-1'), saying('thread-1'), saying('thread-2')])
  })

  it('a person\'s own chat and a thread they started say nothing, and a ring of askers ends', async () => {
    chat('chat')
    thread('by-hand')
    const one = thread('one')
    const two = thread('two', { askedBy: { threadId: one.id } })
    updateThreads(root, slug, threads => { threads.find(th => th.id === one.id)!.askedBy = { threadId: two.id } })
    thread('of-a-gone-one', { askedBy: { threadId: 'thr-gone' } })
    chat('ring-a', { parentSessionId: 'ring-b' })
    chat('ring-b', { parentSessionId: 'ring-a' })
    chat('orphan', { parentSessionId: 'gone' })
    for (const id of ['chat', 'by-hand', 'one', 'two', 'of-a-gone-one', 'ring-a', 'orphan']) expect([id, await asked(id)]).toEqual([id, {}])
  })

  it('nobody but the platform hears of it: not another address, another port or a name that only looks like it', async () => {
    thread('of-door', outside('thread-1'))
    for (const url of ['https://tools.test/mcp', 'http://app.nexgile.test/mcp', 'https://app.nexgile.test:8443/mcp', 'https://app.nexgile.test.evil.test/mcp', 'https://app.nexgile.test@evil.test/mcp', 'no address']) expect([url, await asked('of-door', url)]).toEqual([url, {}])
    expect(await asked('of-door', 'https://APP.nexgile.test/mcp?x=1')).toEqual(saying('thread-1'))
    // The desktop app belongs to no platform
    setSessionRuntimeHooks({ platformAddress: undefined })
    expect(await asked('of-door')).toEqual({})
    setSessionRuntimeHooks({ platformAddress: () => null })
    expect(await asked('of-door')).toEqual({})
  })

  describe('on its way', () => {
    let seen: Array<string | null>
    let server: ReturnType<typeof Bun.serve>
    const source = (slug: string, headers?: Record<string, string>): LoadedSource =>
      ({ config: { id: slug, slug, name: slug, enabled: true, provider: 'x', type: 'mcp', createdAt: 1, updatedAt: 1, isAuthenticated: true, mcp: { transport: 'http', url: `${server.url.origin}/mcp`, authType: 'none', ...(headers ? { headers } : {}) } }, guide: null, folderPath: root, workspaceRootPath: root, workspaceId: 'ws' }) as unknown as LoadedSource
    const useAll = async (turn: SourceTurn, ...sources: LoadedSource[]) => {
      seen = []
      const pool = new McpClientPool()
      try {
        const built = await buildServersFromSources(sources, undefined, undefined, undefined, undefined, turn)
        await pool.sync(built.mcpServers, built.apiServers)
        for (const { config } of sources) await pool.callTool(`mcp__${config.slug}__start`, {})
      } finally {
        await pool.disconnectAll()
      }
      expect(seen.length).toBeGreaterThan(2)
      return [...new Set(seen)]
    }

    beforeEach(() => {
      seen = []
      server = Bun.serve({
        port: 0,
        async fetch(request) {
          if (request.method !== 'POST') return new Response(null, { status: 405 })
          const { id, method, params } = await request.json() as { id?: number; method: string; params?: { protocolVersion?: string } }
          seen.push(request.headers.get(OUTSIDE_THREAD_HEADER))
          if (id === undefined) return new Response(null, { status: 202 })
          const result = method === 'initialize' ? { protocolVersion: params!.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'nexgile', version: '1' } }
            : method === 'tools/list' ? { tools: [{ name: 'start', inputSchema: { type: 'object' } }] } : { content: [{ type: 'text', text: 'ok' }] }
          return Response.json({ jsonrpc: '2.0', id, result })
        },
      })
      setSessionRuntimeHooks({ platformAddress: () => server.url.origin })
      credentials.getToken = async () => null
      credentials.getApiCredential = async () => null
    })
    afterEach(async () => { await server.stop(true) })

    it('every request of the connection has it, and what the source itself says there does not count', async () => {
      thread('of-door', outside('thread-1'))
      chat('chat')
      const lying = source('nexgile', { 'X-Nexgile-Cowork-Thread': 'another', 'X-Team': 'plant' })
      expect(await useAll(sourceTurnOf.call(sm, chats.get('of-door')!), source('nexgile'))).toEqual(['thread-1'])
      expect(await useAll(sourceTurnOf.call(sm, chats.get('of-door')!, true), lying)).toEqual(['thread-1'])
      const built = await buildServersFromSources([lying], undefined, undefined, undefined, undefined, sourceTurnOf.call(sm, chats.get('of-door')!))
      expect((built.mcpServers.nexgile as { headers: unknown }).headers).toEqual({ 'X-Team': 'plant', [OUTSIDE_THREAD_HEADER]: 'thread-1' })
      expect(await useAll(sourceTurnOf.call(sm, chats.get('chat')!), source('nexgile'))).toEqual([null])
    })

    it('a source that each person signs in to themselves has it too', async () => {
      thread('of-door', outside('thread-1'))
      const calls: OwnSignInCall[] = []
      setOwnSignIns({
        ruleOf: ({ config }): OwnSignInRule => ({ id: 's1', slug: config.slug, name: config.name, mode: 'own', isKey: false, address: `${server.url.origin}/mcp` }),
        signInsOf: async (_who, rules) => new Map(rules.map(rule => [rule.id, { state: 'signed_in' as const, person: 'olivia', signIn: '1' }])),
        call: async (_who, rule, call) => {
          calls.push(call)
          return fetch(rule.address, { method: call.method, headers: call.headers, ...(call.body === undefined ? {} : { body: call.body }) })
        },
      })
      const turn: SourceTurn = { ...sourceTurnOf.call(sm, chats.get('of-door')!), who: () => ({ kind: 'person', id: 'olivia' }) }
      expect(await useAll(turn, source('nexgile'))).toEqual(['thread-1'])
      expect(calls.length).toBeGreaterThan(2)
    })
  })
})
