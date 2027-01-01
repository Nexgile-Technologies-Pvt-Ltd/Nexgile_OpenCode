/** A goal's number from a connected source (AUT-7): only what reads is asked, and only what the person who set the goal may use. */
import { afterEach, describe, expect, it } from 'bun:test'
import { setPersonRights } from '@nexgile/shared/agent/person-rights'
import { McpClientPool } from '@nexgile/shared/mcp'
import type { LoadedProject } from '@nexgile/shared/projects'
import { setRulesOfSessions } from '@nexgile/shared/rule-sets/in-force'
import { onRefusedWork, type RefusedWork } from '@nexgile/shared/rule-sets/refused-work'
import type { LoadedSource } from '@nexgile/shared/sources'
import { createApiServer } from '@nexgile/shared/sources/api-tools'
import { goalSources, type GoalSourcesDeps } from './goal-source'

const log = { debug() {}, info() {}, warn() {}, error() {} } as unknown as GoalSourcesDeps['log']
const sourceOf = (slug: string, type: 'mcp' | 'api', more: Record<string, unknown> = {}) => ({ config: { slug, name: slug[0]!.toUpperCase() + slug.slice(1), type, enabled: true, isAuthenticated: true, ...(type === 'mcp' ? { mcp: { transport: 'http', url: 'https://errors.example.test/mcp', authType: 'none' } } : { api: { baseUrl: 'http://127.0.0.1', authType: 'none' } }), ...more } }) as unknown as LoadedSource
const project = (tools?: LoadedProject['config']['tools']) => ({ workspaceRootPath: '/tmp/none', config: { id: 'p1', slug: 'shop', name: 'Shop', ...(tools ? { tools } : {}) } }) as unknown as LoadedProject
const measure = (over: Record<string, string> = {}) => ({ kind: 'source' as const, source: 'errors', tool: 'count_errors', input: '', path: '', ...over })
const signal = new AbortController().signal

function mcp(over: Partial<GoalSourcesDeps> = {}) {
  const called: Array<[string, unknown]> = []
  let isOpen = true
  const pool = {
    ensureConnected: async () => {},
    getTools: () => [{ name: 'count_errors', annotations: { readOnlyHint: true } }, { name: 'close_all', annotations: { readOnlyHint: false } }, { name: 'says_nothing' }],
    callTool: async (name: string, args: unknown) => {
      called.push([name, args])
      return { content: '{"count":12}', isError: false }
    },
    disconnectAll: async () => { isOpen = false },
  } as unknown as McpClientPool
  const ask = goalSources({ log, pool: () => pool, loadSources: () => [sourceOf('errors', 'mcp')], buildServers: (async () => ({ mcpServers: { errors: { type: 'http', url: 'https://errors.example.test/mcp' } }, apiServers: {}, errors: [], warnings: [] })) as never, ...over })
  return { ask, called, isOpen: () => isOpen }
}

afterEach(() => {
  setPersonRights(null)
  setRulesOfSessions(null)
  onRefusedWork(null)
})

describe('a tool of an MCP server', () => {
  it('that says that it only reads is asked with what the person typed, and the connection is closed', async () => {
    const { ask, called, isOpen } = mcp()
    expect(await ask(project(), 'mia')(measure({ input: '{"days": 7}' }), signal)).toBe('{"count":12}')
    expect(called).toEqual([['mcp__errors__count_errors', { days: 7 }]])
    expect(isOpen()).toBe(false)
  })

  it.each([
    ['changes something', 'close_all', 'does not say that it only reads'],
    ['says nothing of itself', 'says_nothing', 'does not say that it only reads'],
    ['is not there', 'other', 'Errors has no tool "other"'],
  ])('that %s is not called', async (_what, tool, why) => {
    const { ask, called } = mcp()
    await expect(ask(project(), 'mia')(measure({ tool }), signal)).rejects.toThrow(why)
    expect(called).toEqual([])
  })

  it('is not asked with something that is no object', async () => {
    const { ask, called } = mcp()
    for (const input of ['7', '[1]', '{"a"', 'null']) await expect(ask(project(), 'mia')(measure({ input }), signal)).rejects.toThrow('no JSON object')
    expect(called).toEqual([])
  })
})

describe('what the person may not use', () => {
  it('is not asked: no right to sources, off for the workstream, left out by the rules, or not there', async () => {
    const { ask, called } = mcp()
    const told: RefusedWork[] = []
    onRefusedWork(one => { told.push(one) })
    setPersonRights({ behind: () => [], refusal: ([person], act) => (act === 'sources' && person !== 'ada' ? 'no' : undefined), known: () => true })
    await expect(ask(project(), 'mia')(measure(), signal)).rejects.toThrow('may not use connected sources here')
    await expect(ask(project(), undefined)(measure(), signal)).rejects.toThrow('may not use connected sources here')
    await expect(ask(project({ sources: { onlySwitchedOn: true } }), 'ada')(measure(), signal)).rejects.toThrow('is off for this workstream')
    await expect(ask(project(), 'ada')(measure({ source: 'tickets' }), signal)).rejects.toThrow('There is no source "tickets"')
    setRulesOfSessions(() => null, from => (from[0] === 'person:ada' ? { rules: { sources: ['https://tickets.example.test/*'] }, saidBy: { sources: ['Strict'] } } : null))
    await expect(ask(project(), 'ada')(measure(), signal)).rejects.toThrow('The rules do not allow the source Errors (set of rules: Strict).')
    expect(called).toEqual([])
    setRulesOfSessions(null)
    expect(await ask(project(), 'ada')(measure(), signal)).toBe('{"count":12}')
    // What a rule kept from them, and not what is off or not there
    expect(told).toEqual([{ by: 'right', what: 'sources', from: ['person:mia'] }, { by: 'right', what: 'sources', from: [] }, { by: 'rules', what: 'sources', from: ['person:ada'] }])
  })

  it('waits while nobody knows whether they may, and nobody is told of it', async () => {
    const told: RefusedWork[] = []
    onRefusedWork(one => { told.push(one) })
    setPersonRights({ behind: () => [], refusal: () => 'not known', known: () => false })
    await expect(mcp().ask(project(), 'mia')(measure(), signal)).rejects.toThrow('may not use connected sources here')
    expect(told).toEqual([])
  })
})

describe('an API', () => {
  it('is only read, whatever the person types, and an error of it is said', async () => {
    const seen: string[] = []
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: request => {
      const { pathname, search } = new URL(request.url)
      seen.push(`${request.method} ${pathname}${search}`)
      return pathname === '/stats' ? Response.json({ data: { p95: 612 } }) : new Response('no such page', { status: 404 })
    } })
    try {
      const { ask } = mcp({
        pool: root => new McpClientPool({ workspaceRootPath: root }),
        loadSources: () => [sourceOf('shop-api', 'api')],
        buildServers: (async () => ({ mcpServers: {}, apiServers: { 'shop-api': createApiServer({ name: 'shop-api', baseUrl: server.url.origin, auth: { type: 'none' } } as never, '') }, errors: [], warnings: [] })) as never,
      })
      const api = ask(project(), 'mia')
      expect(await api(measure({ source: 'shop-api', tool: '/stats', input: '{"days": 7}' }), signal)).toBe('{"data":{"p95":612}}')
      await expect(api(measure({ source: 'shop-api', tool: '/nothing' }), signal)).rejects.toThrow('API Error 404')
      expect(seen).toEqual(['GET /stats?days=7', 'GET /nothing'])
    } finally {
      await server.stop(true)
    }
  })
})
