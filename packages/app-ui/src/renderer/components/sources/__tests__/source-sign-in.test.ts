/**
 * WEB-16's shared Sources helpers: which sources sign in with OAuth, which hosts a source reaches from the runner
 * (checked against the workspace's network allow-list), the "Continue sign-in" link (http(s) only) and the runner's
 * egress check, which only a cloud runner offers.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { CHECK_EGRESS_CHANNEL, hostOf, isOAuthSource, refusedHosts, signInLinkHref, sourceHosts, sourcesNotAllowed, watchRefusedHosts, type RefusedHost } from '../source-hosts'
import { PROVIDER_SIGN_IN_HOSTS } from '../provider-hosts'

type Config = Parameters<typeof sourceHosts>[0]
const mcp = (url: string, extra: Partial<NonNullable<Config['mcp']>> = {}): Config => ({ type: 'mcp', provider: 'custom', mcp: { transport: 'http', url, authType: 'oauth', ...extra } as Config['mcp'] })
const api = (baseUrl: string, provider = 'custom', authType = 'bearer'): Config => ({ type: 'api', provider, api: { baseUrl, authType } as Config['api'] })

describe('isOAuthSource', () => {
  it('an MCP server with OAuth, the built-in Google, Microsoft and Slack sources, and an API with OAuth', () => {
    expect(isOAuthSource(mcp('https://mcp.example.com/mcp'))).toBe(true)
    expect(isOAuthSource(mcp('https://mcp.example.com/mcp', { authType: 'bearer' }))).toBe(false)
    for (const provider of ['google', 'microsoft', 'slack']) expect(isOAuthSource(api('https://www.googleapis.com', provider)), provider).toBe(true)
    expect(isOAuthSource(api('https://api.example.com', undefined, 'oauth'))).toBe(true)
    expect(isOAuthSource(api('https://api.example.com'))).toBe(false)
    expect(isOAuthSource({ type: 'local', provider: 'custom' } as Config)).toBe(false)
  })
})

describe('sourceHosts', () => {
  it('a remote MCP server\'s host; none for a stdio server', () => {
    expect(sourceHosts(mcp('https://MCP.Example.com:8443/mcp'))).toEqual(['mcp.example.com:8443'])
    expect(sourceHosts(mcp('', { transport: 'stdio', command: 'npx' } as never))).toEqual([])
  })

  it('an API\'s host, and the provider\'s sign-in and API hosts for the built-in sources', () => {
    expect(sourceHosts(api('https://api.example.com/v1'))).toEqual(['api.example.com'])
    expect(sourceHosts(api('https://gmail.googleapis.com/gmail/v1', 'google'))).toEqual(['gmail.googleapis.com', ...PROVIDER_SIGN_IN_HOSTS.google])
    expect(sourceHosts(api('https://slack.com/api', 'slack'))).toEqual(['slack.com'])
    expect(sourceHosts(api('https://graph.microsoft.com/v1.0', 'microsoft'))).toEqual(['graph.microsoft.com', 'login.microsoftonline.com'])
  })

  it('nothing for an address that is not http(s)', () => {
    expect(sourceHosts(mcp('file:///etc/passwd'))).toEqual([])
    expect(sourceHosts(api('not a url'))).toEqual([])
  })
})

describe('the Continue sign-in link', () => {
  it('only an http(s) address becomes a link', () => {
    expect(signInLinkHref('https://accounts.example.com/authorize?x=1')).toBe('https://accounts.example.com/authorize?x=1')
    expect(signInLinkHref('http://127.0.0.1:4130/authorize')).toBe('http://127.0.0.1:4130/authorize')
    expect(signInLinkHref('javascript:alert(1)')).toBeNull()
    expect(signInLinkHref('data:text/html,x')).toBeNull()
    expect(signInLinkHref('')).toBeNull()
    expect(signInLinkHref(null)).toBeNull()
    expect(hostOf('javascript:alert(1)')).toBeNull()
    expect(hostOf('https://Host.Example.com/x')).toBe('host.example.com')
  })
})

describe('refusedHosts (cloud-workspace:check-egress)', () => {
  const original = (globalThis as { window?: unknown }).window
  afterEach(() => { (globalThis as { window?: unknown }).window = original })

  function runner(answer: (hosts: string[]) => Promise<{ allowed: string[]; refused: string[]; never?: { host: string; why: 'port' | 'address' | 'workspace' }[] }>, offered = true): string[][] {
    const asked: string[][] = []
    ;(globalThis as { window?: unknown }).window = {
      electronAPI: {
        isChannelAvailable: (channel: string) => offered && channel === CHECK_EGRESS_CHANNEL,
        checkEgress: ({ hosts }: { hosts: string[] }) => { asked.push(hosts); return answer(hosts) },
      },
    }
    return asked
  }

  it('asks once for the distinct hosts, in lower case, and answers the refused ones', async () => {
    const asked = runner(async hosts => ({ allowed: hosts.filter(h => h !== 'blocked.example.com'), refused: ['blocked.example.com'] }))
    expect(await refusedHosts(['Blocked.Example.com', 'ok.example.com', null, 'blocked.example.com', undefined])).toEqual([{ name: 'blocked.example.com', why: 'host' }])
    expect(asked).toEqual([['blocked.example.com', 'ok.example.com']])
  })

  it('names a host without its port where an admin can allow it, and says where nobody can (#1113)', async () => {
    runner(async hosts => ({ allowed: [], refused: hosts, never: [{ host: 'a.example.com:8443', why: 'port' }, { host: '93.184.216.34', why: 'address' }, { host: 'localhost:4791', why: 'workspace' }] }))
    expect(await refusedHosts(['a.example.com:8443', '93.184.216.34', 'localhost:4791', 'b.example.com:4130', 'b.example.com'])).toEqual([
      { name: 'a.example.com:8443', why: 'port' },
      { name: '93.184.216.34', why: 'address' },
      { name: 'localhost:4791', why: 'workspace' },
      { name: 'b.example.com', why: 'host' },
    ])
  })

  it('never more than 20 hosts a call', async () => {
    const asked = runner(async () => ({ allowed: [], refused: [] }))
    await refusedHosts(Array.from({ length: 30 }, (_, i) => `h${i}.example.com`))
    expect(asked[0]).toHaveLength(20)
  })

  it('nothing where the channel is not offered (the desktop), for no host, or when the check fails', async () => {
    const asked = runner(async () => ({ allowed: [], refused: ['x.example.com'] }), false)
    expect(await refusedHosts(['x.example.com'])).toEqual([])
    expect(asked).toEqual([])
    runner(async () => ({ allowed: [], refused: ['x.example.com'] }))
    expect(await refusedHosts([])).toEqual([])
    runner(async () => { throw new Error('runner gone') })
    expect(await refusedHosts(['x.example.com'])).toEqual([])
  })

  it('asks again when the window came back to its runner: the workspace started with the list an admin changed', async () => {
    let allowed = false
    const asked = runner(async hosts => ({ allowed: allowed ? hosts : [], refused: allowed ? [] : hosts }))
    let reconnected: (() => void) | undefined
    ;(globalThis as unknown as { window: { electronAPI: Record<string, unknown> } }).window.electronAPI.onReconnected = (callback: () => void) => {
      reconnected = callback
      return () => { reconnected = undefined }
    }
    const answers: RefusedHost[][] = []
    const stop = watchRefusedHosts(['search.example.com'], refused => answers.push(refused))
    await Bun.sleep(0)
    expect(answers).toEqual([[{ name: 'search.example.com', why: 'host' }]])
    allowed = true
    reconnected!()
    await Bun.sleep(0)
    expect(answers).toEqual([[{ name: 'search.example.com', why: 'host' }], []])
    stop()
    expect(reconnected).toBeUndefined()
    expect(asked).toHaveLength(2)
  })
})

describe('sourcesNotAllowed (a marketplace whose registries did not answer)', () => {
  it('names the registries the workspace’s network rules refuse, and none that only failed or has no host', () => {
    const failed = [
      { name: 'MCP Registry', host: 'registry.modelcontextprotocol.io' },
      { name: 'Smithery', host: 'Registry.Smithery.ai' },
      { name: 'Down', host: 'down.example.com' },
      { name: 'No host' },
    ]
    expect(sourcesNotAllowed(failed, [{ name: 'registry.modelcontextprotocol.io', why: 'host' }, { name: 'registry.smithery.ai', why: 'host' }]).map(s => s.name)).toEqual(['MCP Registry', 'Smithery'])
    expect(sourcesNotAllowed(failed, [])).toEqual([])
  })
})
