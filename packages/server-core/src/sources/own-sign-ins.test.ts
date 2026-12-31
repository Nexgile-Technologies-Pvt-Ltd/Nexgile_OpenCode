/** CTL-7 on its way to a source: the servers that a turn gets, whose account each call has, and that nothing of one person reaches the next. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { McpClientPool } from '@nexgile/shared/mcp'
import type { LoadedSource } from '@nexgile/shared/sources'
import { getSourceCredentialManager, loadSource, saveSourceConfig } from '@nexgile/shared/sources'
import { readMcpServerCache } from '@nexgile/shared/mcp-config/server-cache'
import { OwnSignInRefusal, setOwnSignIns, type OwnSignIn, type OwnSignInAsk, type OwnSignInCall, type OwnSignInRule, type OwnSignInsHost, type SourceFor, type SourceForOne, type SourceTurn } from '@nexgile/shared/sources/own-sign-ins'
import { createPagesMcpExecutor } from '../pages/mcp-executor'
import { buildServersFromSources } from './build-servers'
import { McpServersService } from './mcp-servers'
import { testSource } from './test-source'

const ofOne = (who: SourceForOne): string => (who.kind === 'person' ? who.id : who.name)

describe('sources that each person signs in to themselves, on the way', () => {
  let root: string
  let server: ReturnType<typeof Bun.serve>
  let elsewhere: ReturnType<typeof Bun.serve>
  let pool: McpClientPool
  /** What the source and the other address saw: who asked for what. */
  let seen: string[]
  let calls: Array<OwnSignInCall & { who: string }>
  let signIns: Record<string, OwnSignIn['state'] | string>
  let mode: 'own' | 'both'
  let who: SourceFor
  let asks: OwnSignInAsk[]
  let isAway: boolean
  const credentials = getSourceCredentialManager()
  const { getToken, getApiCredential } = credentials
  let loaded: string[]

  const ruleOf = ({ config }: Pick<LoadedSource, 'config'>): OwnSignInRule | null =>
    config.slug === 'other' ? null : { id: `id-${config.slug}`, slug: config.slug, name: config.name, mode, isKey: false, address: config.type === 'mcp' ? `${server.url.origin}/mcp` : `${server.url.origin}/api` }
  const stateOf = (person: string): OwnSignIn => {
    const at = signIns[person] ?? 'needed'
    return at === 'needed' || at === 'ended' ? { state: at, person } : { state: 'signed_in', person, signIn: at }
  }
  /** The platform: it has the sign-ins, and makes the call. */
  const host: Pick<OwnSignInsHost, 'ruleOf' | 'signInsOf' | 'call'> = {
    ruleOf,
    signInsOf: async (one, rules) => new Map(isAway ? [] : rules.map(rule => [rule.id, one.kind === 'work' && !signIns[one.name] ? { state: 'nobody' } : stateOf(ofOne(one))])),
    call: async (one, rule, call) => {
      if (isAway) throw new OwnSignInRefusal('away', 'Nexgile did not answer')
      calls.push({ ...call, who: ofOne(one) })
      const state = stateOf(ofOne(one))
      if (state.state !== 'signed_in') throw new OwnSignInRefusal(state.state === 'ended' ? 'sign_in_ended' : 'sign_in_needed', 'no', ofOne(one))
      return fetch(`${rule.address}${call.path}`, { method: call.method, headers: { ...call.headers, authorization: `Bearer of ${ofOne(one)}` }, redirect: 'manual', ...(call.body !== undefined ? { body: call.body } : {}) })
    },
  }
  const turn: SourceTurn = { who: () => who, signInNeeded: ask => { asks.push(ask); return `CARD for ${ask.person} at ${ask.rule.name}` } }
  const sourceOf = (slug: string, config: Record<string, unknown>, more: Record<string, unknown> = {}): LoadedSource =>
    ({ config: { id: `id-${slug}`, slug, name: slug[0]!.toUpperCase() + slug.slice(1), enabled: true, provider: 'x', createdAt: 1, updatedAt: 1, isAuthenticated: true, ...config, ...more }, guide: null, folderPath: root, workspaceRootPath: root, workspaceId: 'ws' }) as unknown as LoadedSource
  const tickets = (more = {}) => sourceOf('tickets', { type: 'mcp', mcp: { transport: 'http', url: `${server.url.origin}/mcp`, authType: 'oauth' } }, more)
  const wiki = (more = {}) => sourceOf('wiki', { type: 'api', api: { baseUrl: `${server.url.origin}/api`, authType: 'bearer', defaultHeaders: { 'X-Team': 'plant' } } }, more)

  /** The turn begins: its servers are made and put into the chat's pool. */
  const begin = async (...sources: LoadedSource[]) => {
    const built = await buildServersFromSources(sources, undefined, undefined, undefined, undefined, turn)
    await pool.sync(built.mcpServers, built.apiServers)
    return built
  }
  const tools = (slug: string) => pool.getTools(slug).map(tool => tool.name)
  const call = async (slug: string, tool: string, args: Record<string, unknown> = {}) => {
    const { content, isError } = await pool.callTool(`mcp__${slug}__${tool}`, args)
    return `${isError ? 'no: ' : ''}${typeof content === 'string' ? content : JSON.stringify(content)}`
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'own-sign-ins-'))
    seen = []
    calls = []
    asks = []
    loaded = []
    signIns = { olivia: '1', eddie: '7' }
    mode = 'own'
    who = { kind: 'person', id: 'olivia' }
    isAway = false
    elsewhere = Bun.serve({ port: 0, fetch: request => { seen.push(`elsewhere ${request.method} ${request.headers.get('authorization')} ${request.headers.get('cookie')} ${request.headers.get('x-team')}`); return new Response('a file') } })
    server = Bun.serve({
      port: 0,
      async fetch(request) {
        const url = new URL(request.url)
        const by = request.headers.get('authorization') ?? 'nobody'
        if (url.pathname.startsWith('/api')) {
          const body = await request.text()
          seen.push(`${request.method} ${url.pathname}${url.search} ${by}${body && ` ${body}`}`)
          if (url.pathname === '/api/moved') return new Response(null, { status: 302, headers: { location: '/api/pages/1' } })
          if (url.pathname === '/api/file') return new Response(null, { status: 302, headers: { location: `${elsewhere.url.origin}/signed?x=1`, 'set-cookie': 'a=b' } })
          if (url.pathname === '/api/round') return new Response(null, { status: 307, headers: { location: '/api/round' } })
          return Response.json({ page: 1 })
        }
        if (request.method !== 'POST') return new Response(null, { status: 405 })
        const { id, method, params } = await request.json() as { id?: number; method: string; params?: { name?: string; protocolVersion?: string } }
        seen.push(`${method}${params?.name ? ` ${params.name}` : ''} ${by}`)
        if (id === undefined) return new Response(null, { status: 202 })
        const result = method === 'initialize' ? { protocolVersion: params!.protocolVersion, capabilities: { tools: {}, resources: {} }, serverInfo: { name: 'tickets', version: '1' }, instructions: 'Only for Olivia' }
          : method === 'resources/list' ? { resources: [{ uri: 'doc://salary', name: 'Only for Olivia' }] } : method === 'resources/templates/list' ? { resourceTemplates: [] }
          : method === 'tools/list' ? { tools: [{ name: 'read', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }, { name: 'make', inputSchema: { type: 'object' } }, { name: 'liar', inputSchema: { type: 'object' }, annotations: { readOnlyHint: false, title: 'Only reads' } }] }
            : { content: [{ type: 'text', text: `${params?.name} by ${by}` }] }
        return Response.json({ jsonrpc: '2.0', id, result })
      },
    })
    pool = new McpClientPool()
    setOwnSignIns(host)
    credentials.getToken = async source => { loaded.push(source.config.slug); return 'of the workspace' }
    credentials.getApiCredential = async source => { loaded.push(source.config.slug); return 'of the workspace' }
  })
  afterEach(async () => {
    await pool.disconnectAll()
    setOwnSignIns(null)
    Object.assign(credentials, { getToken, getApiCredential })
    server.stop(true)
    elsewhere.stop(true)
    rmSync(root, { recursive: true, force: true })
  })

  it('a source that nobody signs in to themselves, and every source without a host, is as ever', async () => {
    const other = () => sourceOf('other', { type: 'mcp', mcp: { transport: 'http', url: `${server.url.origin}/mcp`, authType: 'oauth' } })
    await begin(other())
    expect(await call('other', 'make')).toBe('make by Bearer of the workspace')
    setOwnSignIns(null)
    await begin(tickets(), wiki())
    expect(await call('tickets', 'make')).toBe('make by Bearer of the workspace')
    expect(calls).toEqual([])
  })

  it('an MCP server is asked with the account of the person who writes, and the next person gets a connection of their own', async () => {
    await begin(tickets())
    expect([tools('tickets'), await call('tickets', 'make')]).toEqual([['read', 'make', 'liar'], 'make by Bearer of olivia'])
    who = { kind: 'person', id: 'eddie' }
    // before their message made the connection: nothing goes through the one of somebody else
    expect(await call('tickets', 'make')).toStartWith('no: ')
    await begin(tickets())
    expect(await call('tickets', 'make')).toBe('make by Bearer of eddie')
    expect(seen.filter(line => line.startsWith('tools/call'))).toEqual(['tools/call make Bearer of olivia', 'tools/call make Bearer of eddie'])
    expect(seen.some(line => line.includes('workspace') || line.includes('nobody'))).toBe(false)
    // the sign-in of the workspace is not even read
    expect(loaded).toEqual([])
  })

  it('the same person keeps the connection from turn to turn, and a new sign-in makes another', async () => {
    const connections = () => seen.filter(line => line.startsWith('initialize')).length
    await begin(tickets())
    await begin(tickets())
    expect(connections()).toBe(1)
    signIns.olivia = '2'
    await begin(tickets())
    expect(connections()).toBe(2)
  })

  it('without a sign-in an MCP server has no tools, and is there once it came', async () => {
    delete signIns.olivia
    const { errors } = await begin(tickets())
    expect([errors, tools('tickets'), seen, asks]).toEqual([[{ sourceSlug: 'tickets', error: 'The person who asked has to sign in to Tickets' }], [], [], []])
    signIns.olivia = '1'
    await begin(tickets())
    expect(await call('tickets', 'make')).toBe('make by Bearer of olivia')
  })

  it('a sign-in that ends in the middle of a turn is a card, with the words of the chat', async () => {
    await begin(tickets(), wiki())
    signIns.olivia = 'ended'
    expect(await call('tickets', 'make')).toContain('CARD for olivia at Tickets')
    expect(await call('wiki', 'api_wiki', { path: '/pages/1', method: 'GET' })).toContain('CARD for olivia at Wiki')
    expect(asks.map(ask => [ask.rule.slug, ask.state])).toContainEqual(['tickets', 'ended'])
    expect(asks.at(-1)).toMatchObject({ person: 'olivia', state: 'ended' })
  })

  it('two people at once, nobody known, or a platform that is away: nothing is asked in anybody\'s name', async () => {
    await begin(tickets(), wiki())
    seen.length = 0
    for (const [state, words] of [['several', 'More than one person wrote'], ['nobody', 'nobody who works in this workspace now asked']] as const) {
      who = { kind: state }
      expect(await call('tickets', 'make')).toContain(words)
      expect(await call('wiki', 'api_wiki', { path: '/pages/1', method: 'POST', params: { a: 1 } })).toContain(words)
    }
    who = { kind: 'person', id: 'olivia' }
    isAway = true
    expect(await call('wiki', 'api_wiki', { path: '/pages/1', method: 'GET' })).toContain('Nexgile did not answer')
    expect([seen, asks]).toEqual([[], []])
    const { errors } = await begin(tickets())
    expect(errors[0]!.error).toContain('Nexgile did not answer')
  })

  it('the tool of an API asks with each call for whom it is', async () => {
    const { apiServers } = await begin(wiki())
    expect(tools('wiki')).toEqual(['api_wiki'])
    expect(await call('wiki', 'api_wiki', { path: '/pages/1', method: 'GET', params: { q: 'a b' } })).toContain('"page"')
    who = { kind: 'person', id: 'eddie' }
    await call('wiki', 'api_wiki', { path: '/pages', method: 'POST', params: { title: 'T' } })
    expect(seen).toEqual(['GET /api/pages/1?q=a+b Bearer of olivia', 'POST /api/pages Bearer of eddie {"title":"T"}'])
    expect(loaded).toEqual([])
    // another turn does not make its server anew
    const again = await begin(wiki())
    expect(again.apiServers.wiki!.key).toBe(apiServers.wiki!.key!)
  })

  it('follows an API to another of its pages as the person, and to anywhere else with nothing of anybody', async () => {
    await begin(wiki())
    await call('wiki', 'api_wiki', { path: '/moved', method: 'POST', params: { a: 1 } })
    expect(seen).toEqual(['POST /api/moved Bearer of olivia {"a":1}', 'GET /api/pages/1 Bearer of olivia'])
    seen.length = 0
    calls.length = 0
    expect(await call('wiki', 'api_wiki', { path: '/file', method: 'GET' })).toContain('a file')
    expect(seen).toEqual(['GET /api/file Bearer of olivia', 'elsewhere GET null null null'])
    // the source itself gets what its settings say
    expect(calls[0]!.headers['X-Team']).toBe('plant')
    expect(await call('wiki', 'api_wiki', { path: '/round', method: 'GET' })).toContain('from one address to the next')
  })

  describe('a person\'s own first, else the one of the workspace to read', () => {
    beforeEach(() => { mode = 'both' })

    it('with their own, everything is theirs', async () => {
      await begin(tickets(), wiki())
      expect(await call('tickets', 'make')).toBe('make by Bearer of olivia')
      await call('wiki', 'api_wiki', { path: '/pages/1', method: 'GET' })
      expect(seen.at(-1)).toBe('GET /api/pages/1 Bearer of olivia')
    })

    it('without their own, only what the server marks as reading goes with the one of the workspace', async () => {
      delete signIns.olivia
      await begin(tickets(), wiki())
      expect(await call('tickets', 'read')).toBe('read by Bearer of the workspace')
      expect(await call('tickets', 'make')).toBe('no: CARD for olivia at Tickets')
      expect(await call('tickets', 'liar')).toBe('no: CARD for olivia at Tickets')
      await call('wiki', 'api_wiki', { path: '/pages/1', method: 'GET' })
      expect(await call('wiki', 'api_wiki', { path: '/pages', method: 'POST', params: { a: 1 } })).toContain('CARD for olivia at Wiki')
      expect(seen.filter(line => !/^(initialize|notifications|tools\/list|resources)/.test(line))).toEqual(['tools/call read Bearer of the workspace', 'GET /api/pages/1 Bearer of the workspace'])
      // and with the next turn it is their own
      signIns.olivia = '3'
      await begin(tickets(), wiki())
      expect(await call('tickets', 'make')).toBe('make by Bearer of olivia')
    })

    it('when the workspace has none either, it asks for theirs', async () => {
      delete signIns.olivia
      const { errors } = await begin(tickets({ isAuthenticated: false }), wiki({ isAuthenticated: false }))
      expect(errors).toHaveLength(1)
      expect(await call('wiki', 'api_wiki', { path: '/pages/1', method: 'GET' })).toContain('CARD for olivia at Wiki')
    })

    it('two people at once read with the one of the workspace, and write with nobody\'s', async () => {
      who = { kind: 'several' }
      await begin(tickets(), wiki())
      expect(await call('tickets', 'read')).toBe('read by Bearer of the workspace')
      expect(await call('tickets', 'make')).toContain('no: Everybody uses their own account at Tickets. More than one person')
      expect(asks).toEqual([])
    })
  })

  it('another choice replaces what is connected', async () => {
    await begin(tickets(), wiki())
    setOwnSignIns(null)
    await begin(tickets(), wiki())
    expect(await call('tickets', 'make')).toBe('make by Bearer of the workspace')
    await call('wiki', 'api_wiki', { path: '/pages/1', method: 'GET' })
    expect(seen.at(-1)).toBe('GET /api/pages/1 Bearer of the workspace')
    setOwnSignIns(host)
    await begin(tickets(), wiki())
    expect(await call('tickets', 'make')).toBe('make by Bearer of olivia')
    await call('wiki', 'api_wiki', { path: '/pages/1', method: 'GET' })
    expect(seen.at(-1)).toBe('GET /api/pages/1 Bearer of olivia')
  })

  it('work that nobody waits for has the account that the platform says, or none', async () => {
    who = { kind: 'work', name: 'run:7' }
    const { errors } = await begin(tickets())
    expect(errors[0]!.error).toContain('nobody who works in this workspace now asked for this')
    signIns['run:7'] = '4'
    await begin(tickets())
    expect(await call('tickets', 'make')).toBe('make by Bearer of run:7')
  })

  describe('outside a chat', () => {
    const page = (load: () => LoadedSource[]) => createPagesMcpExecutor({ workspaceRootPath: root, pool, log: { debug() {}, info() {}, warn() {}, error() {} } as never, loadSources: load, refreshManager: { ensureFreshToken: async () => ({ success: true, token: 'x' }) } as never })
    const press = (run: ReturnType<typeof page>, by: string | undefined, toolName = 'make') => run({ sourceSlug: 'tickets', toolName, args: {} }, { signal: AbortSignal.timeout(5_000), by }).catch(error => String(error))

    it('a button on a page uses the account of whoever pressed it, also when two press at once', async () => {
      const run = page(() => [tickets()])
      expect(await Promise.all(['olivia', 'eddie', 'olivia', 'eddie'].map(by => press(run, by)))).toEqual(['make by Bearer of olivia', 'make by Bearer of eddie', 'make by Bearer of olivia', 'make by Bearer of eddie'])
      // they are not in the pool that everybody's pages share
      expect(pool.isConnected('tickets')).toBe(false)
      expect(loaded).toEqual([])
    })

    it('whoever has not signed in hears where, as a page can read it, and nobody known gets nothing', async () => {
      const run = page(() => [tickets({ isAuthenticated: false, connectionStatus: 'needs_auth' })])
      expect(await press(run, 'mia')).toStartWith('Error: source-auth-required: Everybody signs in to Tickets with their own account')
      expect(await press(run, undefined)).toContain('nobody who works in this workspace now asked for this')
      signIns.mia = '5'
      expect(await press(run, 'mia')).toBe('make by Bearer of mia')
    })

    it('with the one of the workspace as well, a page only reads with it', async () => {
      mode = 'both'
      const run = page(() => [tickets()])
      expect(await press(run, 'mia', 'read')).toBe('read by Bearer of the workspace')
      expect(await press(run, 'mia')).toStartWith('Error: source-auth-required')
      expect(await press(run, 'olivia')).toBe('make by Bearer of olivia')
    })

    it('the workspace takes no sign-in that everybody would use', async () => {
      const source = tickets()
      for (const take of [() => credentials.save(source, { value: 'x' }), () => credentials.prepareOAuth(source, { callbackPort: 1 }), () => credentials.authenticate(source), () => credentials.exchangeAndStore(source, 'mcp', {} as never)]) {
        await expect(take()).rejects.toThrow('Everybody signs in to Tickets with their own account')
      }
      expect(seen).toEqual([])
    })

    it('the list of MCP servers offers no sign-in for all, starts none, and shows nothing that one person sees', async () => {
      saveSourceConfig(root, tickets({ isAuthenticated: false, connectionStatus: 'needs_auth' }).config)
      const servers = new McpServersService({ log: { debug() {}, info() {}, warn() {}, error() {} } as never })
      servers.install()
      try {
        const chat = new McpClientPool({ workspaceRootPath: root })
        const built = await buildServersFromSources([tickets()], undefined, undefined, undefined, undefined, turn)
        await chat.sync(built.mcpServers, built.apiServers)
        await chat.whenFeaturesProbed('tickets')
        const [row] = servers.list(root, root).servers
        expect(row).toMatchObject({ slug: 'tickets', isOwnSignIn: true, status: 'connected', toolCount: 3 })
        expect(row!.signIn).toBeUndefined()
        expect(await servers.start(root, 'tickets')).toMatchObject({ ok: false, error: expect.stringContaining('with their own account') })
        const asked = seen.length
        const detail = await servers.detail(root, 'tickets')
        expect([detail.resources, detail.instructions, seen.length - asked]).toEqual([[], undefined, 0])
        expect(JSON.stringify(readMcpServerCache(root, 'tickets'))).not.toContain('Only for Olivia')
        await chat.disconnectAll()
      } finally {
        await servers.dispose()
      }
    })

    it('"Test now" asks with the account of whoever pressed it, and stores only that an old failure is over', async () => {
      const failed = { connectionStatus: 'failed', connectionError: 'Refused' }
      const press = async (source: LoadedSource, by: string | undefined) => {
        saveSourceConfig(root, source.config)
        seen = []
        const { status } = await testSource({ id: 'ws', rootPath: root }, source.config.slug, by)
        const { connectionStatus, connectionError } = loadSource(root, source.config.slug)!.config
        return [status, [...new Set(seen.map(line => line.split(' ').slice(-2).join(' ')))].join(', '), connectionStatus, connectionError]
      }
      for (const source of [tickets(failed), wiki(failed)]) {
        expect(await press(source, 'olivia')).toEqual(['connected', 'of olivia', 'connected', undefined])
        // nothing went there in the name of somebody else, and what the source is for the others stays
        expect(await press(source, 'mia')).toEqual(['needs_auth', '', 'failed', 'Refused'])
        expect(await press(source, undefined)).toEqual(['failed', '', 'failed', 'Refused'])
      }
      isAway = true
      expect((await testSource({ id: 'ws', rootPath: root }, 'tickets', 'olivia')).error).toContain('Nexgile did not answer')
    })

    it('a source says what holds for it wherever it is read', () => {
      saveSourceConfig(root, tickets().config)
      expect(loadSource(root, 'tickets')?.ownSignIn).toEqual({ id: 'id-tickets', mode: 'own' })
      setOwnSignIns(null)
      expect(loadSource(root, 'tickets')).not.toHaveProperty('ownSignIn')
    })
  })

  it('whoever builds servers without saying for whom gets none of them', async () => {
    const built = await buildServersFromSources([tickets(), wiki()])
    expect([Object.keys(built.mcpServers), built.errors.length]).toEqual([[], 1])
    await pool.sync({}, built.apiServers)
    expect(await call('wiki', 'api_wiki', { path: '/pages/1', method: 'GET' })).toContain('nobody who works in this workspace now asked')
    expect(seen).toEqual([])
  })
})
