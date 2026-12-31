/** The specs of a Cowork workspace's repositories in its chats (CWK-1): connected before a turn, signed for the person it works for. */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { McpClientPool } from '@nexgile/shared/mcp'
import * as serversEnabled from '@nexgile/shared/mcp-config/servers-enabled'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'
import { loadSkillBySlug, setBuiltinSkillsDirForTests } from '@nexgile/shared/skills'
import { NO_COWORK_SPECS, type CoworkSpecs, type CoworkSpecsHost } from '@nexgile/shared/specs/cowork-specs'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { connectCoworkSpecs, signedSpecsFetch, takeCoworkSpecsNote } from './session-manager/cowork-specs'
import type { ManagedSession } from './session-manager/managed-session'
import { setThreadSessionTools } from './session-manager/project-tools'

const URL_OF_SPECS = 'https://specs.example.test/mcp'
const GET_ITEM = 'mcp__nexgile-specs__get_work_item'
const shop: CoworkSpecs = { state: 'on', offBy: null, projects: [{ id: 'p1', key: 'SHOP', name: 'Storefront checkout', path: '/o/acme/specs/SHOP', repositories: ['acme/shop'] }] }

const rpc = (id: unknown, result: unknown) => new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), { headers: { 'content-type': 'application/json' } })

describe('the specs in a Cowork chat', () => {
  let root: string
  let sm: SessionManager
  /** What each person knows of Specs. */
  let specs: Record<string, CoworkSpecs>
  let refused: string[]
  let minted: string[]
  /** The Authorization of each tool call that reached the server. */
  let calls: Array<string | null>
  let valid: (authorization: string | null) => boolean
  let realFetch: typeof fetch
  const pools: McpClientPool[] = []

  let offered: boolean
  const changed = new Set<() => void>()
  const host: CoworkSpecsHost = {
    isOffered: () => offered,
    setOn: () => {},
    onChanged: listener => { changed.add(listener); return () => { changed.delete(listener) } },
    specsOf: async id => specs[id] ?? NO_COWORK_SPECS,
    accessOf: async id => {
      if (specs[id]?.state !== 'on') throw new Error('Nexgile Specs is not available to you here.')
      const token = `access-of-${id}-${minted.length + 1}`
      minted.push(token)
      return { url: URL_OF_SPECS, token }
    },
    refused: (_id, token) => { refused.push(token) },
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'cowork-specs-'))
    sm = new SessionManager()
    sm.setEventSink(() => {})
    sm.setCoworkSpecsHost(host)
    offered = true
    specs = { ana: shop }
    refused = []
    minted = []
    calls = []
    valid = () => true
    realFetch = globalThis.fetch
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      expect(String(url)).toBe(URL_OF_SPECS)
      expect(init?.redirect).toBe('error')
      if (init?.method !== 'POST') return new Response(null, { status: 405 })
      const authorization = new Headers(init.headers).get('authorization')
      if (!valid(authorization)) return new Response('{}', { status: 401 })
      const body = JSON.parse(String(init.body)) as { id?: unknown; method: string; params?: { protocolVersion?: string } }
      if (body.id === undefined) return new Response(null, { status: 202 })
      if (body.method === 'initialize') return rpc(body.id, { protocolVersion: body.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'Nexgile Specs', version: '1' }, instructions: 'Read the item first.' })
      if (body.method === 'tools/list') return rpc(body.id, { tools: [{ name: 'get_work_item', inputSchema: { type: 'object' } }] })
      if (body.method === 'tools/call') {
        calls.push(authorization)
        return rpc(body.id, { content: [{ type: 'text', text: 'SHOP-2 Old baskets' }] })
      }
      return rpc(body.id, {})
    }) as typeof fetch
  })
  afterEach(async () => {
    await Promise.all(pools.splice(0).map(pool => pool.disconnectAll()))
    globalThis.fetch = realFetch
    sm.setCoworkSpecsHost(null)
    setThreadSessionTools('chat', undefined)
    setBuiltinSkillsDirForTests(undefined)
    rmSync(root, { recursive: true, force: true })
  })

  function chat(person: string | null | string[] = 'ana'): ManagedSession {
    const managed = createManagedSession({ id: 'chat', name: 'Checkout' }, { id: 'ws', name: 'WS', rootPath: root, createdAt: 1 } as never, { messagesLoaded: true })
    managed.mcpPool = new McpClientPool()
    managed.sdkSessionId = 'sdk'
    pools.push(managed.mcpPool)
    managed.turnPersons = new Set(Array.isArray(person) ? person : [person])
    return managed
  }
  const turn = async (managed: ManagedSession, person?: string | null | string[]) => {
    if (person !== undefined) managed.turnPersons = new Set(Array.isArray(person) ? person : [person])
    await connectCoworkSpecs.call(sm, managed)
    return takeCoworkSpecsNote(managed)
  }

  it('gives the chat the server and tells the agent once, and signs each call for the person who asked', async () => {
    const managed = chat()
    const note = await turn(managed)
    expect(note).toContain('Storefront checkout')
    expect(note).toContain('Read the item first.')
    expect(await turn(managed)).toBeNull()
    expect(await managed.mcpPool!.callTool(GET_ITEM, { key: 'SHOP-2' })).toMatchObject({ content: expect.stringContaining('Old baskets') })
    expect(calls[0]).toStartWith('Bearer access-of-ana-')
    // No word of the access in what is said, in the chat or in the pool's description of the server
    expect(JSON.stringify([note, managed.messages, managed.mcpPool!.getSourceFeatures('nexgile-specs')])).not.toContain('access-of')
  })

  it('a second person in the same chat reads with their own rights, or not at all', async () => {
    specs.ben = shop
    const managed = chat()
    await turn(managed)
    expect(await turn(managed, 'ben')).toBeNull()
    await managed.mcpPool!.callTool(GET_ITEM, {})
    expect(calls.at(-1)).toStartWith('Bearer access-of-ben-')
    // Cho may not open the project: no tools, and no word that there is a project
    const note = await turn(managed, 'cho')
    expect(managed.mcpPool!.isProxyTool(GET_ITEM)).toBe(false)
    expect(note).toContain('state="not connected"')
    expect(note).not.toContain('Storefront')
    // Ana is back: said again, since the agent was told that it was gone
    expect(await turn(managed, 'ana')).toContain('state="connected"')
  })

  it('refuses a call once a second person wrote into the running turn, without asking the server', async () => {
    const managed = chat()
    await turn(managed)
    managed.turnPersons!.add('ben')
    const answer = await managed.mcpPool!.callTool(GET_ITEM, {})
    expect(answer.isError).toBe(true)
    expect(answer.content).toContain('More than one person')
    expect(calls).toEqual([])
    expect(await turn(managed)).toContain('More than one person')
    expect(managed.mcpPool!.isConnected('nexgile-specs')).toBe(false)
  })

  it('tells nobody anything who has no specs here, and connects nothing for words of nobody known', async () => {
    expect(await turn(chat('cho'))).toBeNull()
    const managed = chat(null)
    expect(await turn(managed)).toBeNull()
    expect(managed.mcpPool!.getConnectedSlugs()).toEqual([])
    expect(minted).toEqual([])
  })

  it('goes on without the specs when the platform does not answer, says so once, and has them again later', async () => {
    specs.ana = { ...NO_COWORK_SPECS, state: 'unreachable' }
    const managed = chat()
    expect(await turn(managed)).toContain('does not answer just now')
    expect(await turn(managed)).toBeNull()
    specs.ana = shop
    expect(await turn(managed)).toContain('Storefront checkout')
    // The status answers but the server does not
    const other = chat()
    valid = () => false
    expect(await turn(other)).toContain('does not answer just now')
    expect(other.mcpPool!.isConnected('nexgile-specs')).toBe(false)
  })

  it('takes them away when they are switched off while the chat runs, and says who did it', async () => {
    const managed = chat()
    await turn(managed)
    specs.ana = { state: 'off', offBy: 'organisation', projects: [] }
    expect(await turn(managed)).toContain('admins switched the specs')
    expect(managed.mcpPool!.isConnected('nexgile-specs')).toBe(false)
    // A chat that never had them is not told of a switch
    expect(await turn(chat())).toBeNull()
  })

  it('says it again after a compaction and in a conversation that began anew, and a retry carries what its turn did', async () => {
    const managed = chat()
    const first = await turn(managed)
    expect(await takeCoworkSpecsNote(managed, true)).toBe(first)
    expect(await turn(managed)).toBeNull()
    expect(await takeCoworkSpecsNote(managed, true)).toBeNull()
    managed.specsNote = undefined // what process-event.ts does at a compaction
    expect(await turn(managed)).toBe(first)
    managed.sdkSessionId = undefined
    expect(await turn(managed)).toBe(first)
  })

  it('follows Enable MCP Servers and the tools of the chat’s project', async () => {
    const enabled = spyOn(serversEnabled, 'isMcpServersEnabled').mockReturnValue(false)
    try {
      expect(await turn(chat())).toBeNull()
    } finally {
      enabled.mockRestore()
    }
    setThreadSessionTools('chat', { sources: { switches: { 'nexgile-specs': false } } })
    const managed = chat()
    expect(await turn(managed)).toBeNull()
    expect(managed.mcpPool!.isConnected('nexgile-specs')).toBe(false)
  })

  it('the skill for a work item is there while the specs are switched on here', () => {
    setBuiltinSkillsDirForTests(join(AGENT_RESOURCES_ROOT, 'resources', 'skills'))
    sm.setCoworkSpecsHost(host)
    const skill = () => loadSkillBySlug(root, 'nexgile-work-item')?.source
    expect(skill()).toBe('builtin')
    offered = false
    for (const listener of changed) listener()
    expect(skill()).toBeUndefined()
    offered = true
    for (const listener of changed) listener()
    expect(skill()).toBe('builtin')
    sm.setCoworkSpecsHost(null)
    expect(skill()).toBeUndefined()
    expect(changed.size).toBe(0)
  })

  it('leaves a source of the same name that somebody added by hand alone', async () => {
    const managed = chat()
    const byHand = spyOn(managed.mcpPool!, 'isConnected').mockReturnValue(true)
    expect(await turn(managed)).toBeNull()
    expect(managed.mcpPool!.isOwnServer('nexgile-specs')).toBe(false)
    expect(minted).toEqual([])
    byHand.mockRestore()
  })

  it('never fails a turn, and on the desktop does nothing', async () => {
    sm.setCoworkSpecsHost({ ...host, specsOf: async () => { throw new Error('boom') } })
    expect(await turn(chat())).toContain('does not answer just now')
    sm.setCoworkSpecsHost(null)
    expect(await turn(chat())).toBeNull()
  })

  describe('the signature of a request', () => {
    const answers = (...statuses: number[]) => {
      const sent: Array<{ url: string; authorization: string | null }> = []
      const send = async (url: string | URL | Request, init?: RequestInit) => {
        sent.push({ url: String(url), authorization: new Headers(init?.headers).get('authorization') })
        return new Response('{}', { status: statuses.shift() ?? 200 })
      }
      return { sent, send }
    }
    const ana = () => ({ kind: 'person', id: 'ana' }) as const

    it('takes a new access once when the server refused the one it had', async () => {
      const { sent, send } = answers(401, 200)
      const response = await signedSpecsFetch(host, ana, send)(URL_OF_SPECS, { method: 'POST' })
      expect(response.status).toBe(200)
      expect(sent.map(s => s.authorization)).toEqual(['Bearer access-of-ana-1', 'Bearer access-of-ana-2'])
      expect(refused).toEqual(['access-of-ana-1'])
    })

    it('and does not go on asking', async () => {
      const { sent, send } = answers(401, 401, 401)
      expect((await signedSpecsFetch(host, ana, send)(URL_OF_SPECS)).status).toBe(401)
      expect(sent).toHaveLength(2)
    })

    it('puts its own access in place of one that is in the request already, and sends it to no other address', async () => {
      const { sent, send } = answers()
      const signed = signedSpecsFetch(host, ana, send)
      await signed(URL_OF_SPECS, { headers: { authorization: 'Bearer other' } })
      expect(sent[0]!.authorization).toBe('Bearer access-of-ana-1')
      await expect(signed('https://evil.example.test/mcp')).rejects.toThrow('address')
      await expect(signed('https://specs.example.test/other')).rejects.toThrow('address')
      expect(sent).toHaveLength(1)
    })

    it('AUT-2: says from where the chat calls, on the second try too, and never in place of the access', async () => {
      const got: Array<Record<string, string>> = []
      const { send } = answers(401, 200)
      const listen = async (url: string | URL | Request, init?: RequestInit) => { got.push(Object.fromEntries(new Headers(init?.headers))); return send(url, init) }
      const from = async (url: string) => (url === URL_OF_SPECS ? { 'x-nexgile-cowork-start': 'start-1', authorization: 'Bearer other' } : {})
      await signedSpecsFetch(host, ana, listen, from as never)(URL_OF_SPECS, { headers: { 'x-nexgile-cowork-start': 'another' } })
      expect(got).toEqual([1, 2].map(n => ({ 'x-nexgile-cowork-start': 'start-1', authorization: `Bearer access-of-ana-${n}` })))
    })

    it('asks for no access when it is unclear for whom, or for nobody', async () => {
      const { sent, send } = answers()
      await expect(signedSpecsFetch(host, () => ({ kind: 'several' }), send)(URL_OF_SPECS)).rejects.toThrow('More than one person')
      await expect(signedSpecsFetch(host, () => ({ kind: 'nobody' }), send)(URL_OF_SPECS)).rejects.toThrow('Nobody known')
      expect([sent, minted]).toEqual([[], []])
    })
  })
})
