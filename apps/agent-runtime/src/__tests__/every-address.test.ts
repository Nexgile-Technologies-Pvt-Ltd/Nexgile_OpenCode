/** What the app lets somebody save or call, with the list of addresses that every way out passes (FIN-5, #2091). The other ways: http/__tests__/every-way.test.ts. */
import { expect, test } from 'bun:test'
import { plainHost } from '@nexgile/agent-runtime/http'
import { againstTheRule, NOT_ENCRYPTED, type TriedAddress, type TriedWay } from '@nexgile/agent-runtime/http/testing'
import { closedPlace } from '../alert-problems.ts'
import { serverRules } from '../area-settings/connections.ts'

const listOf = ({ url }: TriedAddress, named: boolean): string[] => (named ? [plainHost(new URL(url).host)] : [])
/** What a page of an area may name: for the servers with tools there is a list of their own beside. */
const saved = (kind: string, field: 'connectionHosts' | 'mcpServers', servers?: string): TriedWay => ({
  async goes(address, named) {
    const hosts = listOf(address, named)
    const areas = [{ id: 'sales', connectionHosts: field === 'connectionHosts' ? hosts : [], mcpServers: { offered: null, others: true, hosts: field === 'mcpServers' ? hosts : [] } }] as unknown as Parameters<typeof serverRules>[0]['areas']
    return (await serverRules({ areas, development: null }, async () => [...address.numbers], () => false, async (name) => [`one.${name}`]).look('sales', address.url, kind, servers)) === null
  },
})

const WAYS: Record<string, TriedWay> = {
  'a service over HTTP': saved('http', 'connectionHosts'),
  'an agent of another platform': saved('a2a', 'connectionHosts'),
  'a database': saved('sql', 'connectionHosts'),
  'a model': saved('model', 'connectionHosts'),
  'a server with tools': saved('mcp', 'connectionHosts'),
  'a server with tools, of its own list': saved('mcp', 'mcpServers'),
  'an address for alerts': {
    goes: async (address, named) => (await closedPlace(address.url, { development: null, network: { insideHosts: listOf(address, named) } } as unknown as Parameters<typeof closedPlace>[1], { lookup: async () => [...address.numbers] })) === null,
  },
}

test.each(Object.keys(WAYS))('%s: only outside, or where the settings name the host', async (name) => {
  expect(await againstTheRule(WAYS[name]!)).toEqual([])
})

test('machines that stand in the DNS under another name are looked at one by one', async () => {
  const at = (numbers: string[]) => saved('sql', 'connectionHosts', '_db._tcp.shop.example.com').goes({ url: 'https://shop.example.com/', numbers, is: 'outside' }, false)
  expect([await at(['8.8.8.8']), await at(['8.8.8.8', '10.0.0.7']), await at(['169.254.169.254'])]).toEqual([true, false, false])
})

test('nothing without encryption, and on the machine of a developer everything but the keys of a cloud', async () => {
  expect(await saved('http', 'connectionHosts').goes(NOT_ENCRYPTED, false)).toBe(false)
  const own = serverRules({ areas: [], development: {} as never }, async () => [], () => false)
  expect(await Promise.all(['http://localhost:4155/mcp', 'http://10.1.2.3/', 'http://169.254.169.254/', 'https://metadata.google.internal/'].map((address) => own.look('sales', address)))).toEqual([null, null, ...Array(2).fill('leads to a place that the Runtime never calls')])
})
