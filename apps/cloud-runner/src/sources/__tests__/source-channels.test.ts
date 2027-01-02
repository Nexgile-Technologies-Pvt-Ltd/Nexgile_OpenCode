/**
 * WEB-16 steps 3, 7, 8 and 9 without a runner: the hosted callback's environment, `cloud-workspace:check-egress`
 * (the gateway's own allow-list and matcher), `cloud-workspace:list-sources` (never a URL, header or credential) and
 * the local folder check of `sources:create`.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { domainToASCII } from 'node:url'
import type { HandlerFn, RequestContext } from '@nexgile/server-core/transport'
import type { FolderSourceConfig } from '@nexgile/shared/sources'
import { SOURCE_NAME_MAX, WORKSPACE_SOURCES_MAX } from '@nexgile/platform-client'
import { CHECK_EGRESS_MAX_HOSTS, CloudWorkspaceSources } from '@nexgile/platform-client/internal'
import { GATEWAY_START_ALLOW_LIST, parseAllowEntry, readEgressRules, type AllowEntry } from '../../egress-allow-list.ts'
import { setLogWriters } from '../../log.ts'
import { gatewayAllowList } from '../../providers/endpoint-check.ts'
import { CHECK_EGRESS_BAD_ARGS, checkEgress, parseCheckedHost } from '../check-egress.ts'
import { defaultDirectCallback, DIRECT_CALLBACK_ENV, hostedCallbackUrl, SOURCE_OAUTH_CALLBACK_ENV } from '../hosted-callback.ts'
import { listedSources, listSourcesHandler } from '../list-sources.ts'
import { cloudSourcePlace } from '../cloud-place.ts'
import { insideCloudWorkspace, localFolderSourceOverride, ONLY_WORKSPACE_FOLDERS } from '../local-folder-guard.ts'

const HOSTED = 'https://app.nexgile.example/api/v1/oauth/source-callback'
const made: string[] = []
const restoreLog = setLogWriters({ info: () => {}, warn: () => {}, error: () => {} })
afterAll(() => {
  restoreLog()
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

describe('the hosted callback\'s environment', () => {
  it('takes an absolute http(s) address without a query, fragment or user', () => {
    expect(hostedCallbackUrl({ [SOURCE_OAUTH_CALLBACK_ENV]: HOSTED })).toBe(HOSTED)
    expect(hostedCallbackUrl({ [SOURCE_OAUTH_CALLBACK_ENV]: 'http://localhost:5180/api/v1/oauth/source-callback' })).toBe('http://localhost:5180/api/v1/oauth/source-callback')
    for (const value of [undefined, '', '  ', '/api/v1/oauth/source-callback', `${HOSTED}?a=1`, `${HOSTED}#x`, 'https://u:p@app.example/cb', 'javascript:alert(1)', 'ftp://app.example/cb']) {
      expect({ value, url: hostedCallbackUrl({ [SOURCE_OAUTH_CALLBACK_ENV]: value }) }).toEqual({ value, url: null })
    }
  })

  it('sets the direct callback to it only when the variable is not defined at all', () => {
    const env: Record<string, string | undefined> = { [SOURCE_OAUTH_CALLBACK_ENV]: HOSTED }
    expect(defaultDirectCallback(env)).toBe('direct')
    expect(env[DIRECT_CALLBACK_ENV]).toBe(HOSTED)
    // The operator's relay fallback: an empty value stays empty
    const relay: Record<string, string | undefined> = { [SOURCE_OAUTH_CALLBACK_ENV]: HOSTED, [DIRECT_CALLBACK_ENV]: '' }
    expect(defaultDirectCallback(relay)).toBe('relay')
    expect(relay[DIRECT_CALLBACK_ENV]).toBe('')
    const none: Record<string, string | undefined> = {}
    expect(defaultDirectCallback(none)).toBe('none')
    expect(DIRECT_CALLBACK_ENV in none).toBe(false)
  })
})

describe('cloud-workspace:check-egress', () => {
  const allow = (...entries: string[]): AllowEntry[] => entries.map(e => parseAllowEntry(e) as AllowEntry)

  it('answers each host with the gateway\'s matcher: exact hosts, *. entries, ports', () => {
    const list = allow('api.github.com', '*.slack.com', 'mcp.example.com:8443', 'host.docker.internal:4130')
    expect(checkEgress(list, { hosts: ['api.github.com', 'files.slack.com', 'slack.com', 'mcp.example.com:8443', 'mcp.example.com', 'host.docker.internal:4130', 'host.docker.internal', 'API.GitHub.com.'] })).toEqual({
      allowed: ['api.github.com', 'files.slack.com', 'mcp.example.com:8443', 'host.docker.internal:4130', 'API.GitHub.com.'],
      refused: ['slack.com', 'mcp.example.com', 'host.docker.internal'],
      never: [],
    })
  })

  it('says of a refused host that no organisation can allow it: another port than 80 and 443, or an IP address (#1113)', () => {
    const list = allow('mcp.example.com')
    expect(checkEgress(list, { hosts: ['mcp.example.com:80', 'mcp.example.com:8443', 'new.example.com:443', 'new.example.com:9000', '10.0.0.1', '93.184.216.34:443', '[2001:db8::1]:443', 'host.docker.internal:4130', 'host.docker.internal:22'] })).toEqual({
      allowed: ['mcp.example.com:80'],
      refused: ['mcp.example.com:8443', 'new.example.com:443', 'new.example.com:9000', '10.0.0.1', '93.184.216.34:443', '[2001:db8::1]:443', 'host.docker.internal:4130', 'host.docker.internal:22'],
      never: [
        { host: 'mcp.example.com:8443', why: 'port' },
        { host: 'new.example.com:9000', why: 'port' },
        { host: '10.0.0.1', why: 'address' },
        { host: '93.184.216.34:443', why: 'address' },
        { host: '[2001:db8::1]:443', why: 'address' },
        { host: 'host.docker.internal:22', why: 'port' },
      ],
    })
  })

  it('says of the workspace itself that it is, whatever its port: Settings > Network access does not take the name', () => {
    const own = ['localhost', 'localhost:4791', 'LOCALHOST:80', 'mcp.localhost:3000', '127.0.0.1:4791', '[::1]:4791', '0.0.0.0:8080']
    expect(checkEgress(allow('mcp.example.com'), { hosts: own })).toEqual({ allowed: [], refused: own, never: own.map((host) => ({ host, why: 'workspace' })) })
    // a name that only looks like it is another machine's
    expect(checkEgress(allow('mcp.example.com'), { hosts: ['localhost.example.com', 'mylocalhost'] })).toMatchObject({ never: [] })
  })

  it('refuses an IP address, a scheme or path, a bad port and anything that is not a host, as the gateway does', () => {
    const list = allow('api.github.com')
    const odd = ['10.0.0.1', '[::1]:443', 'https://api.github.com', 'api.github.com/x', 'api.github.com:0', 'api.github.com:70000', 'user@api.github.com', '2130706433', 'not a host']
    expect(checkEgress(list, { hosts: odd })).toMatchObject({ allowed: [], refused: odd })
    expect(parseCheckedHost('api.github.com')).toEqual({ host: 'api.github.com', port: 443 })
    expect(parseCheckedHost('Ünïcode.example:80')).toEqual({ host: domainToASCII('ünïcode.example'), port: 80 })
  })

  it('answers each entry once, as given (trimmed), and takes 1 to 20 strings', () => {
    expect(checkEgress(allow('a.example'), { hosts: [' a.example ', 'a.example', 'b.example', 'b.example'] })).toEqual({ allowed: ['a.example'], refused: ['b.example'], never: [] })
    for (const args of [undefined, null, {}, { hosts: [] }, { hosts: 'a.example' }, { hosts: [1] }, { hosts: Array(CHECK_EGRESS_MAX_HOSTS + 1).fill('a.example') }, { hosts: ['x'.repeat(301)] }]) {
      expect(() => checkEgress([], args)).toThrow(CHECK_EGRESS_BAD_ARGS)
    }
    expect(() => checkEgress([], { hosts: Array(CHECK_EGRESS_MAX_HOSTS).fill('a.example') })).not.toThrow()
  })

  it('reads the same list the gateway applies: its start list, the provider hosts and the organisation\'s extra hosts', () => {
    const env = { NEXGILE_ENV: 'production', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'mcp.acme.example,*.acme-api.example' }
    const list = gatewayAllowList(env)
    expect(list).toEqual(readEgressRules(env, 'gateway').rules!.allow)
    const start = GATEWAY_START_ALLOW_LIST.find(h => !h.startsWith('*.') && !h.includes(':'))!
    expect(checkEgress(list, { hosts: [start, 'api.deepseek.com', 'mcp.acme.example', 'x.acme-api.example', 'mcp.other.example'] })).toMatchObject({
      allowed: [start, 'api.deepseek.com', 'mcp.acme.example', 'x.acme-api.example'],
      refused: ['mcp.other.example'],
    })
    // host.docker.internal is never on a production list, even when named
    expect(checkEgress(gatewayAllowList({ NEXGILE_ENV: 'production', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'host.docker.internal:4130' }), { hosts: ['host.docker.internal:4130'] }).refused).toEqual(['host.docker.internal:4130'])
    expect(checkEgress(gatewayAllowList({ NEXGILE_ENV: 'development', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'host.docker.internal:4130' }), { hosts: ['host.docker.internal:4130'] }).allowed).toEqual(['host.docker.internal:4130'])
  })

  it('knows that the local stack lets its fake OAuth MCP server and its made-up clouds through once an organisation allows the stack\'s host', () => {
    const hosts = ['host.docker.internal:4130', 'host.docker.internal:4146', 'host.docker.internal:4101']
    const answer = (environment: string, list: string) => checkEgress(gatewayAllowList({ NEXGILE_ENV: environment, NEXGILE_EGRESS_ALLOWED_DOMAINS: list }), { hosts }).allowed
    expect(answer('development', 'mcp.acme.example,host.docker.internal')).toEqual(['host.docker.internal:4130', 'host.docker.internal:4146'])
    expect(answer('development', 'mcp.acme.example')).toEqual([])
    expect(answer('production', 'mcp.acme.example')).toEqual([])
  })
})

describe('cloud-workspace:list-sources', () => {
  const config = (over: Partial<FolderSourceConfig>): { config: FolderSourceConfig } => ({
    config: { id: 'id', slug: 'docs', name: 'Docs', enabled: true, provider: 'docs', type: 'mcp', ...over } as FolderSourceConfig,
  })

  it('answers slug, name, type, enabled and connection state only: never a URL, header, command or credential', () => {
    const loaded = [
      config({ slug: 'docs', mcp: { transport: 'http', url: 'https://mcp.example.com/mcp?token=abc', headers: { Authorization: 'Bearer secret-1' } } as never, connectionStatus: 'needs_auth', connectionError: 'boom', isAuthenticated: false }),
      config({ slug: 'gmail', name: 'Gmail', type: 'api', api: { baseUrl: 'https://gmail.googleapis.com/', authType: 'bearer', googleOAuthClientSecret: 'secret-2' } as never, connectionStatus: 'connected' }),
      config({ slug: 'notes', name: 'Notes', type: 'local', enabled: false, local: { path: '/data/ws/notes' } }),
      config({ slug: 'tool', name: 'Tool', mcp: { transport: 'stdio', command: 'npx', args: ['-y', 'secret-3'] } as never }),
    ]
    const answer = listedSources(loaded)
    expect(CloudWorkspaceSources.parse(answer)).toEqual(answer)
    expect(answer).toEqual({
      sources: [
        { slug: 'docs', name: 'Docs', type: 'mcp', enabled: true, connectionStatus: 'needs_auth' },
        { slug: 'gmail', name: 'Gmail', type: 'api', enabled: true, connectionStatus: 'connected' },
        { slug: 'notes', name: 'Notes', type: 'local', enabled: false },
        { slug: 'tool', name: 'Tool', type: 'mcp', enabled: true },
      ],
    })
    const text = JSON.stringify(answer)
    for (const hidden of ['https://', 'secret-1', 'secret-2', 'secret-3', '/data/ws', 'npx', 'boom']) expect(text).not.toContain(hidden)
  })

  it('leaves out a source whose slug or type does not fit, and answers an empty list without a workspace', async () => {
    expect(listedSources([config({ slug: 'Bad Slug' }), config({ slug: 'ok', type: 'weird' as never }), config({ slug: 'fine' })]).sources.map(s => s.slug)).toEqual(['fine'])
    expect(await listSourcesHandler({ workspaceRoot: () => null, load: () => { throw new Error('not read') } })()).toEqual({ sources: [] })
    const roots: string[] = []
    expect(await listSourcesHandler({ workspaceRoot: () => '/data/ws', load: root => { roots.push(root); return [config({})] } })()).toEqual({ sources: [{ slug: 'docs', name: 'Docs', type: 'mcp', enabled: true }] })
    expect(roots).toEqual(['/data/ws'])
  })

  it('cuts a long name to 200 characters, names a source without a name by its slug and lists at most 500 sources', () => {
    const long = listedSources([config({ name: 'n'.repeat(250) }), config({ slug: 'unnamed', name: '' })]).sources
    expect(long.map(s => s.name)).toEqual(['n'.repeat(SOURCE_NAME_MAX), 'unnamed'])
    const many = listedSources(Array.from({ length: WORKSPACE_SOURCES_MAX + 20 }, (_, i) => config({ slug: `s-${i}` })))
    expect(many.sources).toHaveLength(WORKSPACE_SOURCES_MAX)
    expect(CloudWorkspaceSources.safeParse(many).success).toBe(true)
  })
})

describe('sources:create: a local folder only inside the workspace', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'web16-ws-')))
  const outside = realpathSync(mkdtempSync(join(tmpdir(), 'web16-out-')))
  made.push(root, outside)
  mkdirSync(join(root, 'notes'))
  symlinkSync(outside, join(root, 'escape'))
  const ctx: RequestContext = { clientId: 'c', workspaceId: 'ws', webContentsId: null, principal: { sub: 'u', orgId: 'o', workspaceId: 'w', role: 'owner', name: 'O', kind: 'person', tokenId: 't' } }

  it('accepts the workspace\'s folders (existing or not) and refuses the rest by real path', async () => {
    expect(await insideCloudWorkspace(join(root, 'notes'), root)).toBe(true)
    expect(await insideCloudWorkspace(join(root, 'new', 'folder'), root)).toBe(true)
    expect(await insideCloudWorkspace(root, root)).toBe(true)
    for (const path of [outside, join(root, 'escape'), join(root, 'escape', 'x'), join(root, '..'), homedir(), '~/notes', 'notes', '', 42, undefined]) {
      expect({ path, inside: await insideCloudWorkspace(path, root) }).toEqual({ path, inside: false })
    }
    expect(await insideCloudWorkspace(join(root, 'notes'), null)).toBe(false)
  })

  it('refuses before core writes anything, and passes MCP and API sources unchanged', async () => {
    const calls: unknown[][] = []
    const core: HandlerFn = (_c, ...args) => { calls.push(args); return { slug: 'created' } }
    const handler = localFolderSourceOverride(() => root)(core)
    for (const config of [
      { name: 'Home', type: 'local', local: { path: homedir() } },
      { name: 'Escape', type: 'local', local: { path: join(root, 'escape') } },
      { name: 'No path', type: 'local' },
      { name: 'Sneaky', type: 'mcp', local: { path: '/etc' } },
    ]) {
      await expect(Promise.resolve(handler(ctx, 'ws', config))).rejects.toMatchObject({ code: 'HANDLER_ERROR', message: ONLY_WORKSPACE_FOLDERS })
    }
    expect(calls).toEqual([])
    const inside = { name: 'Notes', type: 'local', local: { path: join(root, 'notes') } }
    const mcp = { name: 'Docs', type: 'mcp', mcp: { transport: 'http', url: 'https://mcp.example.com/mcp' } }
    expect(await handler(ctx, 'ws', inside)).toEqual({ slug: 'created' })
    expect(await handler(ctx, 'ws', mcp)).toEqual({ slug: 'created' })
    expect(calls).toEqual([['ws', inside], ['ws', mcp]])
    expect(ONLY_WORKSPACE_FOLDERS).toBe('Only folders in this cloud workspace can be used')
  })
})

describe('a source that the agent adds by its files (#1184)', () => {
  it('may be a folder of the workspace, and a host that the gateway lets through', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'oss-place-')))
    made.push(root)
    mkdirSync(join(root, 'repo'))
    symlinkSync('/etc', join(root, 'link'))
    // what a link leads to may come later
    symlinkSync(join(root, '..', 'not-there-yet'), join(root, 'link-to-nothing'))
    symlinkSync('repo/not-there-yet', join(root, 'link-inside'))
    symlinkSync('link-in-circles', join(root, 'link-in-circles'))
    const place = cloudSourcePlace(() => root, () => [parseAllowEntry('api.github.com') as AllowEntry])
    for (const path of ['repo', 'repo/new', 'link-inside', 'link-inside/below']) expect([path, await place.refusesFolder!(join(root, path))]).toEqual([path, null])
    for (const path of ['/etc', homedir(), join(root, 'link'), join(root, 'link-to-nothing'), join(root, 'link-to-nothing', 'below'), join(root, 'link-in-circles'), join(root, '..'), 'repo', '']) expect([path, await place.refusesFolder!(path)]).toEqual([path, ONLY_WORKSPACE_FOLDERS])
    expect(['api.github.com', 'API.github.com:443', 'api.harbour-bank.example', 'api.github.com:8443', '10.0.0.1', '[::1]:443'].map(host => place.refusesHost!(host))).toEqual([null, null, 'host', 'port', 'address', 'workspace'])
  })
})
