/**
 * An address that the network rules in front of Nexgile refuse (a cloud workspace's egress gateway, a company's
 * proxy). Each place that downloads something for the person names the address and who can allow it, and not the
 * proxy's words ("Proxy refused to open a tunnel: 403 Forbidden").
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { fetchRegistryDocument } from '../../catalog/registry.ts'
import { fetchLiveEntry } from '../../catalog/live.ts'
import { gitErrorText } from '../../plugins/git.ts'
import { fetchRawFile } from '../../skills/marketplace/github.ts'
import { networkRefusalText, refusedByNetworkRules } from '../network-refusal.ts'

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})
const refusing = () => {
  globalThis.fetch = (async () => {
    throw new Error('Proxy refused to open a tunnel: 403 Forbidden')
  }) as unknown as typeof fetch
}
const words = (host: string) => `The network rules do not let Nexgile reach ${host}. Ask an admin to allow this address.`

describe('an address the network rules refuse', () => {
  it('names the host, with its port, and whatever is not an address as it is', () => {
    expect(networkRefusalText('https://registry.alpine.test:8443/a/b?c=d')).toBe(words('registry.alpine.test:8443'))
    expect(networkRefusalText('nonsense')).toBe(words('nonsense'))
  })

  it("a registry's file", async () => {
    refusing()
    await expect(fetchRegistryDocument('https://registry.alpine.test/registry.json')).rejects.toThrow(words('registry.alpine.test'))
  })

  it('a live registry of MCP servers', async () => {
    refusing()
    await expect(fetchLiveEntry('mcp-registry', 'io.github.alpine/stock')).rejects.toThrow(words('registry.modelcontextprotocol.io'))
  })

  it('a Git repository of a plugin or a marketplace', () => {
    const git = "fatal: unable to access 'https://git.alpine.test/x.git/': CONNECT tunnel failed, response 403\n"
    expect(refusedByNetworkRules(git)).toBe(true)
    expect(gitErrorText(git)).toBe(words('git.alpine.test'))
    // A server's own 403 is about the account, not about the network
    const own = "fatal: unable to access 'https://git.alpine.test/x.git/': The requested URL returned error: 403"
    expect(gitErrorText(own)).toBe(own)
  })

  it('a file of a skill on GitHub', async () => {
    refusing()
    await expect(fetchRawFile('alpine', 'skills', 'abc', 'SKILL.md')).rejects.toThrow(words('raw.githubusercontent.com'))
  })
})

describe('refusedByNetworkRules', () => {
  it('the answers of the rules in front of a request, whatever client words them', () => {
    expect(refusedByNetworkRules('logs: Proxy refused to open a tunnel: 403 Forbidden')).toBe(true)
    expect(refusedByNetworkRules('Proxy response (403) !== 200 when HTTP Tunneling')).toBe(true)
    expect(refusedByNetworkRules('403 x-nexgile-egress-reason: not_allowed')).toBe(true)
  })

  it("not the server's own answer, nor a proxy that is down", () => {
    expect(refusedByNetworkRules('HTTP 403 Forbidden')).toBe(false)
    expect(refusedByNetworkRules('Proxy refused to open a tunnel: 502 Bad Gateway')).toBe(false)
    expect(refusedByNetworkRules('')).toBe(false)
  })
})
