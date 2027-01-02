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
import { addressRuledOut } from '../../rule-sets/in-force.ts'
import { networkProblemText, networkRefusalText, onClosedCloudPort, refusedByNetworkRules } from '../network-refusal.ts'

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
    expect(networkRefusalText('https://registry.alpine.test/a/b?c=d')).toBe(words('registry.alpine.test'))
    expect(networkRefusalText('nonsense')).toBe(words('nonsense'))
  })

  it('says that the port is the reason where the cloud opens it for no host (#1792)', () => {
    expect(networkRefusalText('https://registry.alpine.test:8443/a/b?c=d')).toBe('The network rules do not let Nexgile reach registry.alpine.test:8443. A cloud workspace reaches ports 80 and 443 only. Elsewhere, ask an admin to allow this address.')
    expect(['http://a.test:4318', 'https://a.test:80', 'https://a.test:443', 'http://a.test', 'nonsense'].map(onClosedCloudPort)).toEqual([true, false, false, false, false])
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

/** dev172, #1120: a mistyped name was told as "Proxy refused to open a tunnel: 502 Bad Gateway". */
describe('an address where nobody answers', () => {
  const nobody = (host: string) => `Nexgile could not reach ${host}. Check the address, or try again later.`
  const answering = (error: string) => {
    globalThis.fetch = (async () => {
      throw new Error(error)
    }) as unknown as typeof fetch
  }

  it('a registry, a live registry and a file of a skill name the host, not the proxy', async () => {
    answering('Proxy refused to open a tunnel: 502 Bad Gateway')
    await expect(fetchRegistryDocument('https://registry.alpine.test/registry.json')).rejects.toThrow(nobody('registry.alpine.test'))
    await expect(fetchLiveEntry('mcp-registry', 'io.github.alpine/stock')).rejects.toThrow(nobody('registry.modelcontextprotocol.io'))
    await expect(fetchRawFile('alpine', 'skills', 'abc', 'SKILL.md')).rejects.toThrow(nobody('raw.githubusercontent.com'))
  })

  it("a Git repository; a server's own 502 stays the server's", () => {
    expect(gitErrorText("fatal: unable to access 'https://git.alpine.test/x.git/': CONNECT tunnel failed, response 504\n")).toBe(nobody('git.alpine.test'))
    const own = "fatal: unable to access 'https://git.alpine.test/x.git/': The requested URL returned error: 502"
    expect(gitErrorText(own)).toBe(own)
    expect(networkProblemText('502 Bad Gateway', 'https://git.alpine.test')).toBeNull()
  })
})

describe('refusedByNetworkRules', () => {
  it('the answers of the rules in front of a request, whatever client words them', () => {
    expect(refusedByNetworkRules('logs: Proxy refused to open a tunnel: 403 Forbidden')).toBe(true)
    expect(refusedByNetworkRules('Proxy response (403) !== 200 when HTTP Tunneling')).toBe(true)
    expect(refusedByNetworkRules('403 x-nexgile-egress-reason: not_allowed')).toBe(true)
    expect(refusedByNetworkRules(addressRuledOut('x.test', 443, { rules: { network: [] }, saidBy: { network: ['Careful'] } }))).toBe(true)
  })

  it("not the server's own answer, nor a proxy that is down", () => {
    expect(refusedByNetworkRules('HTTP 403 Forbidden')).toBe(false)
    expect(refusedByNetworkRules('Blocked by the Nexgile network policy: x.test resolves to an address that may not be reached (private_address).')).toBe(true)
    expect(refusedByNetworkRules('Proxy refused to open a tunnel: 502 Bad Gateway')).toBe(false)
    expect(refusedByNetworkRules('')).toBe(false)
  })
})
