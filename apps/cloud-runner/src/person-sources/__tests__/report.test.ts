/** CTL-7: what the platform hears of the workspace's sources, and that nothing secret is in it. */
import { describe, expect, test } from 'bun:test'
import { setProductMcpServer } from '@nexgile/shared/managed-settings/own-servers'
import type { FolderSourceConfig } from '@nexgile/shared/sources'
import { placeOf, reportOf, reportOn } from '../report.ts'

const made = (more: object): FolderSourceConfig => ({ id: 'x', slug: 'tickets', name: 'Tickets', enabled: true, provider: 'tickets', ...more }) as FolderSourceConfig
const mcp = (more: object = {}) => made({ type: 'mcp', mcp: { transport: 'http', url: 'https://Tickets.test:443/mcp/', authType: 'oauth', ...more } })
const api = (more: object = {}, provider = 'tickets') => made({ type: 'api', provider, api: { baseUrl: 'https://tickets.test/api/', authType: 'bearer', ...more } })
const isDevelopment = (url: URL) => url.hostname === 'localhost'
const wayOf = (config: FolderSourceConfig) => reportOf(config, isDevelopment)?.way ?? null

describe('what is told of a source', () => {
  test('its address as one word, whoever wrote it', () => {
    expect(reportOf(mcp(), isDevelopment)).toEqual({ slug: 'tickets', name: 'Tickets', kind: 'mcp', address: 'https://tickets.test/mcp', way: { by: 'oauth' } })
    expect(placeOf(api(), isDevelopment)).toEqual({ kind: 'api', address: 'https://tickets.test/api' })
    expect(placeOf(mcp({ transport: undefined }), isDevelopment)?.address).toBe('https://tickets.test/mcp')
    expect(placeOf(mcp({ url: 'http://localhost:4130/tickets/mcp' }), isDevelopment)?.address).toBe('http://localhost:4130/tickets/mcp')
  })

  test('nothing of what nobody can sign in to, or whose address may hold a secret', () => {
    for (const config of [
      mcp({ authType: 'none' }), mcp({ authType: undefined }), mcp({ transport: 'stdio', url: undefined, command: 'npx' }), mcp({ transport: 'sse' }), mcp({ url: undefined }),
      mcp({ url: 'https://${HOST}/mcp' }), mcp({ url: 'https://tickets.test/mcp?api_key=1' }), mcp({ url: 'https://me:pass@tickets.test/mcp' }), mcp({ url: 'http://tickets.test/mcp' }), mcp({ url: 'not an address' }),
      api({ authType: 'none' }), api({ baseUrl: '' }), made({ type: 'local', local: { path: '/x' } }), made({ type: 'mcp' }),
      api({ authType: 'oauth', microsoftService: 'nobody-knows-it' }, 'microsoft'), api({ baseUrl: 'https://graph.microsoft.com/v1.0' }, 'microsoft'), api({ baseUrl: 'https://www.googleapis.com/other/' }, 'google'),
    ]) expect([config.api ?? config.mcp ?? null, reportOf(config, isDevelopment)]).toEqual([config.api ?? config.mcp ?? null, null])
  })

  test('the name as somebody typed it, without what turns it around, and never too long', () => {
    expect(reportOf({ ...mcp(), name: ' Tickets \u202egnp.exe ' }, isDevelopment)?.name).toBe('Tickets gnp.exe')
    expect(reportOf({ ...mcp(), name: '<b>Größe</b> 🎟️ تذاكر' }, isDevelopment)?.name).toBe('<b>Größe</b> 🎟️ تذاكر')
    expect(reportOf({ ...mcp(), name: '🎟'.repeat(300) }, isDevelopment)?.name.length).toBeLessThanOrEqual(200)
    expect(reportOf({ ...mcp(), name: '\u202e' }, isDevelopment)?.name).toBe('tickets')
  })

  test('how one signs in, where the source says it', () => {
    expect(wayOf(mcp({ scopes: ['read', 'write'], oauthClientId: 'the-desktop', clientId: 'registered-by-the-workspace' }))).toEqual({ by: 'oauth', scopes: ['read', 'write'] })
    expect(wayOf(mcp({ authType: 'bearer' }))).toEqual({ by: 'bearer', scheme: 'Bearer' })
    expect(wayOf(mcp({ authType: 'none', headerNames: ['X-Api-Key'] }))).toEqual({ by: 'headers', names: ['X-Api-Key'] })
    expect(wayOf(api({ authScheme: 'Token' }))).toEqual({ by: 'bearer', scheme: 'Token' })
    expect(wayOf(api({ authScheme: '' }))).toEqual({ by: 'bearer', scheme: '' })
    expect(wayOf(api({ authType: 'header' }))).toEqual({ by: 'headers', names: ['x-api-key'] })
    expect(wayOf(api({ authType: 'header', headerNames: ['DD-API-KEY', 'DD-APPLICATION-KEY'], headerName: 'other' }))).toEqual({ by: 'headers', names: ['DD-API-KEY', 'DD-APPLICATION-KEY'] })
    expect(wayOf(api({ authType: 'query' }))).toEqual({ by: 'query', name: 'api_key' })
    expect(wayOf(api({ authType: 'basic' }))).toEqual({ by: 'basic' })
    expect(wayOf(api({ authType: 'oauth' }))).toEqual({ by: 'oauth' })
  })

  test('the services that the platform knows, with what the source signs in for', () => {
    expect(wayOf(api({ baseUrl: 'https://gmail.googleapis.com/gmail/v1' }, 'google'))).toMatchObject({ by: 'oauth', service: 'google', scopes: expect.arrayContaining(['https://www.googleapis.com/auth/userinfo.email']) })
    expect(wayOf(api({ googleScopes: ['https://www.googleapis.com/auth/tasks'] }, 'google'))).toEqual({ by: 'oauth', service: 'google', scopes: ['https://www.googleapis.com/auth/tasks', 'https://www.googleapis.com/auth/userinfo.email'] })
    expect(wayOf(api({ slackUserScopes: ['chat:write'] }, 'slack'))).toEqual({ by: 'oauth', service: 'slack', scopes: ['chat:write'] })
    expect(wayOf(api({ microsoftService: 'teams', microsoftTenantId: 'example.test' }, 'microsoft'))).toMatchObject({ by: 'oauth', service: 'microsoft', tenant: 'example.test', scopes: expect.arrayContaining(['offline_access']) })
  })

  test('the pages that a source names, and never the secret of its client', () => {
    const oauth = { authorizationUrl: 'https://login.test/a', tokenUrl: 'https://login.test/t', clientId: 'app', scopes: ['read'], audience: 'https://api.test', extraParams: { prompt: 'consent' }, resource: 'https://api.test/', revocationUrl: 'https://login.test/r' }
    const way = { by: 'oauth', pages: { authorize: 'https://login.test/a', token: 'https://login.test/t', revoke: 'https://login.test/r' }, scopes: ['read'], asks: { prompt: 'consent', audience: 'https://api.test' }, resource: 'https://api.test/' }
    expect(wayOf(api({ authType: 'oauth', oauth }))).toEqual({ ...way, clientId: 'app' } as never)
    const told = reportOf(api({ authType: 'oauth', oauth: { ...oauth, clientSecret: 'hush-hush' }, defaultHeaders: { authorization: 'Bearer hush-hush' }, googleOAuthClientSecret: 'hush-hush' }), isDevelopment)
    expect(told?.way).toEqual(way as never)
    expect(JSON.stringify([told, reportOf(mcp({ headers: { 'x-key': 'hush-hush' }, env: { A: 'hush-hush' } }), isDevelopment)])).not.toContain('hush-hush')
  })

  test('for a key, what answers whoever has a good one: only a question, and only there', () => {
    const testOf = (method: string, path: string) => reportOf(api({ testEndpoint: { method, path } }), isDevelopment)?.test
    expect([testOf('GET', 'me'), testOf('GET', '/me?x=1'), testOf('GET', '//me'), testOf('POST', '/me'), testOf('GET', 'https://other.test/me')]).toEqual(['/me', '/me?x=1', '/me', undefined, undefined])
  })

  test('the same sources are the same words, in any order, and at most 200 are told', () => {
    const many = Array.from({ length: 250 }, (_, i) => ({ config: { ...mcp({ url: `https://tickets.test/${i}` }), slug: `s-${String(i).padStart(3, '0')}` }, workspaceRootPath: '/w' }))
    const told = reportOn(many, isDevelopment)
    expect([told.length, told[0]!.slug, told.at(-1)!.slug]).toEqual([200, 's-000', 's-199'])
    expect(reportOn([...many].reverse(), isDevelopment)).toEqual(told)
  })

  test("not the product's own servers, which it signs in to by itself", () => {
    const own = { config: mcp(), workspaceRootPath: '/w' }
    setProductMcpServer('/w', 'tickets', own.config.mcp!.url!)
    expect(reportOn([own], isDevelopment)).toEqual([])
    setProductMcpServer('/w', 'tickets', null)
    expect(reportOn([own], isDevelopment)).toHaveLength(1)
  })
})
