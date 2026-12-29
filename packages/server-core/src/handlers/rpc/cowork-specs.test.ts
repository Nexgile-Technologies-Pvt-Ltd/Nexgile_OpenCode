/** What a chat knows of Specs, for the line over the message box and for "@" (CWK-1): always for whoever asks. */
import { beforeEach, describe, expect, test } from 'bun:test'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { NO_COWORK_SPECS, type CoworkSpecs, type CoworkSpecsFound, type CoworkSpecsHost } from '@nexgile/shared/specs/cowork-specs'
import { FOUND_KEPT_MS, FOUND_MAX, SpecsFinder, matching } from '../../cloud/find-in-specs'
import type { Principal, RpcServer } from '../../transport'
import type { HandlerDeps } from '../handler-deps'
import { registerCoworkSpecsHandlers } from './cowork-specs'

const SHOP = { id: '01a2ba43-0000-7000-8000-000000000001', key: 'SHOP', name: 'Storefront checkout', path: '/o/acme/specs/SHOP', repositories: ['acme/shop'] }
const shop: CoworkSpecs = { state: 'on', offBy: null, projects: [SHOP] }
const { GET_STATUS, SET_ENABLED, FIND } = RPC_CHANNELS.coworkSpecs

const person = (sub: string, role: Principal['role'] = 'editor'): Principal => ({ sub, orgId: 'o', workspaceId: 'ws', role, name: sub, kind: 'person', tokenId: 't' })

describe('coworkSpecs:*', () => {
  let asked: Array<[string, unknown]>
  let known: Record<string, CoworkSpecs>
  let switched: Array<[string, boolean]>
  let host: CoworkSpecsHost | null
  let mayHave: boolean
  let handlers: Map<string, (...args: unknown[]) => Promise<unknown>>

  beforeEach(() => {
    asked = []
    switched = []
    known = { ana: shop }
    mayHave = true
    host = {
      isOffered: () => true,
      setOn: (workspaceId, on) => { switched.push([workspaceId, on]) },
      onChanged: () => () => {},
      specsOf: async (id, place) => { asked.push([id, place]); return known[id] ?? NO_COWORK_SPECS },
      accessOf: async () => { throw new Error('none') },
      refused: () => {},
    }
    handlers = new Map()
    const server = { handle: (channel: string, handler: (...args: unknown[]) => Promise<unknown>) => { handlers.set(channel, handler) } } as unknown as RpcServer
    const sessionManager = {
      get coworkSpecsHost() { return host },
      mayHaveCoworkSpecs: () => mayHave,
      getSessionWorkingDirectory: (id: string) => (id === 'chat' ? '/work/shop' : undefined),
    }
    registerCoworkSpecsHandlers(server, { sessionManager } as unknown as HandlerDeps)
  })
  const call = (channel: string, principal: Principal | undefined, ...args: unknown[]) => handlers.get(channel)!({ clientId: 'c', workspaceId: 'ws', webContentsId: null, principal }, ...args)

  test('each person hears of the projects that they can open, and nobody of the others', async () => {
    expect(await call(GET_STATUS, person('ana'), 'ws', 'chat')).toEqual(shop)
    expect(asked).toEqual([['ana', { workspaceId: 'ws', folder: '/work/shop' }]])
    expect(await call(GET_STATUS, person('ben'), 'ws', 'chat')).toEqual(NO_COWORK_SPECS)
    // A connection of the platform's own that names nobody, and a computer without a person of its own
    expect(await call(GET_STATUS, { ...person('service'), kind: 'platform', role: 'platform' }, 'ws', 'chat')).toEqual(NO_COWORK_SPECS)
    expect(await call(GET_STATUS, undefined, 'ws', 'chat')).toEqual(NO_COWORK_SPECS)
  })

  test('on a computer they are those of the person who uses it', async () => {
    host = { ...host!, self: 'ana' }
    expect(await call(GET_STATUS, undefined, 'ws', null)).toEqual(shop)
    expect(asked).toEqual([['ana', { workspaceId: 'ws', folder: undefined }]])
  })

  test('there is nothing where nothing gives the access, nor in a workstream whose tools leave the specs out', async () => {
    mayHave = false
    expect(await call(GET_STATUS, person('ana'), 'ws', 'chat')).toEqual(NO_COWORK_SPECS)
    expect(await call(FIND, person('ana'), 'ws', 'chat', 'old')).toEqual([])
    host = null
    expect(await call(GET_STATUS, person('ana'), 'ws', 'chat')).toEqual(NO_COWORK_SPECS)
    expect(await call(FIND, person('ana'), 'ws', 'chat', 'old')).toEqual([])
    expect(asked).toEqual([])
  })

  test('the switch is the workspace\'s, and answers what is there now', async () => {
    known.ana = { state: 'off', offBy: 'workspace', projects: [] }
    expect(await call(SET_ENABLED, person('ana', 'owner'), 'ws', false, 'chat')).toEqual(known.ana)
    expect(switched).toEqual([['ws', false]])
    for (const bad of [undefined, 'false', 1]) await expect(call(SET_ENABLED, person('ana', 'owner'), 'ws', bad, 'chat')).rejects.toThrow('on or off')
    expect(switched).toHaveLength(1)
  })

  test('nothing is looked for while the specs are not there, or without words that are a text', async () => {
    for (const state of ['none', 'off', 'offer', 'unreachable'] as const) {
      known.ana = { ...shop, state }
      expect(await call(FIND, person('ana'), 'ws', 'chat', 'old')).toEqual([])
    }
    known.ana = shop
    expect(await call(FIND, person('ana'), 'ws', 'chat', { words: 'old' })).toEqual([])
    // The access was refused: the menu has its files all the same
    expect(await call(FIND, person('ana'), 'ws', 'chat', 'old')).toEqual([])
  })

  test('the roles of the cloud: a viewer sees the line, an editor finds, the owner switches', async () => {
    const { cloudChannel } = await import('@nexgile/shared/protocol/cloud-availability')
    expect([GET_STATUS, FIND, SET_ENABLED].map(channel => cloudChannel(channel)?.minRole)).toEqual(['viewer', 'editor', 'owner'])
    expect(cloudChannel(RPC_CHANNELS.coworkSpecs.CHANGED)).toMatchObject({ kind: 'push', status: 'available' })
  })
})

const item = (text: string, title: string): CoworkSpecsFound => ({ kind: 'item', title, project: text.split('-')[0]!, text })
const requirements: CoworkSpecsFound = { kind: 'requirements', title: 'Old baskets', project: 'SHOP', text: 'SHOP/old-baskets/requirements' }

describe('what "@" finds', () => {
  const everything = [item('SHOP-1', 'Count the baskets'), item('SHOP-12', 'Say what a basket costs'), item('SHOP-2', 'Empty old baskets'), requirements]

  test('every word fits, a key goes first, then a title that begins so', () => {
    const texts = (words: string) => matching(everything, words).map(one => one.text)
    expect(texts('')).toEqual(['SHOP-1', 'SHOP-12', 'SHOP-2', 'SHOP/old-baskets/requirements'])
    expect(texts('shop-1')).toEqual(['SHOP-1', 'SHOP-12'])
    expect(texts('OLD BASK')).toEqual(['SHOP/old-baskets/requirements', 'SHOP-2'])
    expect(texts('basket old')).toEqual(['SHOP-2', 'SHOP/old-baskets/requirements'])
    expect(texts('requirements')).toEqual(['SHOP/old-baskets/requirements'])
    expect(texts('checkout')).toEqual([])
    expect(matching(Array.from({ length: 40 }, (_, i) => item(`SHOP-${i}`, 'Basket')), 'basket')).toHaveLength(FOUND_MAX)
  })

  /** The Specs MCP server, as far as a search needs it. */
  function specsServer(options: { items?: Array<[string, string]>; found?: unknown[]; specs?: number } = {}) {
    const calls: Array<{ tool: string; input: Record<string, unknown>; authorization: string | null }> = []
    const summary = ([key, title]: [string, string]) => ({ organisation: 'acme', key, title, status: 'ready', statusName: 'Ready', priority: 'none', type: 'feature', assignee: null, spec: null, url: `https://specs.example.test/o/acme/specs/SHOP/items/${key}`, updatedAt: '2026-12-28T01:00:00.000Z' })
    // as the server gives them: 100 specs in one answer
    const page = (cursor: unknown) => {
      const from = Number(cursor ?? 0), all = options.specs ?? 0, last = Math.min(from + 100, all)
      return {
        specs: Array.from({ length: last - from }, (_, i) => ({ spec: { slug: `spec-${from + i + 1}`, title: `Spec ${from + i + 1}`, type: 'feature' }, documents: [{ id: SHOP.id, kind: 'requirements', revision: 1, approved: false, updatedAt: '2026-12-28T01:00:00.000Z' }] })),
        total: { specs: all, documents: 30 }, nextCursor: String(last),
      }
    }
    const tools: Record<string, (input: Record<string, unknown>) => unknown> = {
      list_work_items: () => ({ items: (options.items ?? [['SHOP-2', 'Empty old baskets']]).map(summary), nextCursor: null }),
      list_spec_documents: (input) => options.specs ? page(input.cursor) : ({ specs: [{ spec: { slug: 'old-baskets', title: 'Old baskets', type: 'feature' }, documents: ['requirements', 'design', 'tasks'].map(kind => ({ id: SHOP.id, kind, revision: 1, approved: false, updatedAt: '2026-12-28T01:00:00.000Z' })) }] }),
      search_specs: () => ({ results: options.found ?? [] }),
    }
    const send = async (_url: unknown, init?: RequestInit): Promise<Response> => {
      if (init?.method !== 'POST') return new Response(null, { status: 405 })
      const body = JSON.parse(String(init.body)) as { id?: unknown; method: string; params: { protocolVersion?: string; name: string; arguments: Record<string, unknown> } }
      if (body.id === undefined) return new Response(null, { status: 202 })
      const answer = (result: unknown) => new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }), { headers: { 'content-type': 'application/json' } })
      if (body.method === 'initialize') return answer({ protocolVersion: body.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'Nexgile Specs', version: '1' } })
      if (body.method === 'tools/list') return answer({ tools: [] })
      if (body.method !== 'tools/call') return answer({})
      calls.push({ tool: body.params.name, input: body.params.arguments, authorization: new Headers(init.headers).get('authorization') })
      return answer({ content: [], structuredContent: tools[body.params.name]!(body.params.arguments) })
    }
    return { calls, send }
  }
  const access = { accessOf: async (id: string) => ({ url: 'https://specs.example.test/mcp', token: `access-of-${id}` }), refused: () => {} }

  test('open items, requirements and designs, asked for once a minute with the access of whoever types', async () => {
    let now = 0
    const { calls, send } = specsServer({ items: [['SHOP-1', 'Count the baskets'], ['SHOP-2', 'Empty old baskets']] })
    const finder = new SpecsFinder(access, () => now, send)
    expect(await finder.find('ana', [SHOP], '')).toEqual([
      item('SHOP-1', 'Count the baskets'), item('SHOP-2', 'Empty old baskets'),
      { ...requirements }, { ...requirements, kind: 'design', text: 'SHOP/old-baskets/design' },
    ])
    expect(calls.map(one => one.tool).sort()).toEqual(['list_spec_documents', 'list_work_items'])
    expect(calls.find(one => one.tool === 'list_work_items')!.input).toMatchObject({ project: SHOP.id, assignee: 'anyone' })
    expect(new Set(calls.map(one => one.authorization))).toEqual(new Set(['Bearer access-of-ana']))
    await finder.find('ana', [SHOP], 'ol')
    expect(calls).toHaveLength(2)
    // Ben's are his own, and after a minute they are asked for again
    await finder.find('ben', [SHOP], 'ol')
    expect(calls.slice(2).map(one => one.authorization)).toEqual(['Bearer access-of-ben', 'Bearer access-of-ben'])
    now = FOUND_KEPT_MS
    await finder.find('ana', [SHOP], 'ol')
    expect(calls).toHaveLength(6)
    finder.forget()
    await finder.find('ana', [SHOP], 'ol')
    expect(calls).toHaveLength(8)
  })

  test('a project with more specs than one answer holds: the one that was changed first is found too (#1865)', async () => {
    const { calls, send } = specsServer({ items: [], specs: 240 })
    const finder = new SpecsFinder(access, () => 0, send)
    expect((await finder.find('ana', [SHOP], 'spec-240')).map(one => one.text)).toEqual(['SHOP/spec-240/requirements'])
    expect(calls.filter(one => one.tool === 'list_spec_documents').map(one => one.input.cursor)).toEqual([undefined, '100', '200'])
  })

  test('words that fit little are searched for too: an item that is done, a word inside a document', async () => {
    const result = { objectId: SHOP.id, projectId: SHOP.id, projectKey: 'SHOP', snippet: { text: 'the sweeper runs', marks: [] }, anchor: {}, updatedAt: '2026-12-28T01:00:00.000Z', organisation: 'acme' }
    const { calls, send } = specsServer({ found: [
      { ...result, objectType: 'work_item', title: 'Sweep every night', url: '/o/acme/specs/SHOP/items/SHOP-7', anchor: { key: 'SHOP-7' } },
      { ...result, objectType: 'document', title: 'Old baskets: Design', documentKind: 'design', specSlug: 'old-baskets', url: '/o/acme/specs/SHOP/s/old-baskets/design' },
      { ...result, objectType: 'document', title: 'Product', documentKind: 'product', url: '/o/acme/specs/SHOP/product' },
    ] })
    const finder = new SpecsFinder(access, () => 0, send)
    expect((await finder.find('ana', [SHOP], 'sweeper: "night"')).map(one => one.text)).toEqual(['SHOP-7', 'SHOP/old-baskets/design'])
    expect(calls.at(-1)).toMatchObject({ tool: 'search_specs', input: { project: SHOP.id, query: 'sweeper   night' } })
    // Two letters are no word to search for
    const before = calls.length
    await finder.find('ana', [SHOP], 'zz')
    expect(calls).toHaveLength(before)
  })

  test('without an answer it finds nothing, and asks again the next time', async () => {
    let isDown = true
    const { calls, send } = specsServer()
    const finder = new SpecsFinder(access, () => 0, async (url, init) => (isDown ? new Response('', { status: 503 }) : send(url, init)))
    expect(await finder.find('ana', [SHOP], 'old')).toEqual([])
    isDown = false
    expect((await finder.find('ana', [SHOP], 'old')).map(one => one.text)).toContain('SHOP-2')
    expect(calls.length).toBeGreaterThan(0)
    expect(await finder.find('ana', [], 'old')).toEqual([])
  })
})
