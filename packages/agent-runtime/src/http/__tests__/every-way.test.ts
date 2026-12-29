/** Each way out of the Runtime that takes an address from somebody else, with the same list (FIN-5, #2091). Those of the app: every-address.test.ts there. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createServer, type Server } from 'node:net'
import { SiteLines } from '../../box/sites.ts'
import { systemClock } from '../../clock/index.ts'
import { Gates } from '../../knowledge-sources/gates.ts'
import { Site } from '../../knowledge-sources/site.ts'
import { sendOutside } from '../../programs/send.ts'
import { fetchPage } from '../../web-pages/index.ts'
import { type Fetch, plainHost, whereItLeads } from '../index.ts'
import { againstTheRule, NOT_ENCRYPTED, type TriedAddress, type TriedWay } from '../testing/index.ts'

const never = new AbortController().signal
const listOf = ({ url }: TriedAddress, named: boolean): string[] => (named ? [plainHost(new URL(url).host)] : [])
/** Whether anything was called at all. */
async function called(work: (fetch: Fetch) => Promise<unknown>): Promise<boolean> {
  let calls = 0
  await work(async () => (calls++, new Response('User-agent: *', { headers: { 'content-type': 'text/plain' } }))).catch(() => undefined)
  return calls > 0
}
const insideOf = (address: TriedAddress, named: boolean) => ({ insideHosts: listOf(address, named), lookup: async () => [...address.numbers], isOverProxy: () => false })

const WAYS: Record<string, TriedWay> = {
  // the box itself opens only names, never a number
  'a site of a sealed box': { goes: (address, named) => throughBox(address, named), without: ({ url }) => /^[[\d]/.test(new URL(url).hostname) },
  'a call to another program': { goes: (address, named) => called((fetch) => sendOutside({ fetch, inside: insideOf(address, named) }, { url: new URL(address.url), body: '{}' })) },
  'a website of a knowledge base': {
    goes: (address, named) => called((fetch) => {
      const site = new Site({ fetch, clock: systemClock, gates: new Gates(systemClock, 0), onceMoreAfterMs: 0 }, { hosts: new Set([new URL(address.url).host]), inside: insideOf(address, named), files: false, signIn: null })
      return site.get(address.url, null, never)
    }),
  },
  'a page of the web': { goes: (address, named) => called((fetch) => fetchPage(address.url, { fetch, isAllowed: () => true, reach: { hosts: listOf(address, named), isOpen: false }, ask: async () => [...address.numbers] }, never)) },
  'an address that somebody saves': { goes: async (address, named) => (await whereItLeads(address.url, { hosts: listOf(address, named), isOpen: false }, async () => [...address.numbers])) === null },
}

let proxy: Server
let heard = 0
beforeAll(async () => {
  proxy = createServer((line) => void line.on('error', () => {}).once('data', () => (heard++, line.end('HTTP/1.1 200 OK\r\n\r\n'))))
  await new Promise<void>((done) => proxy.listen(0, '127.0.0.1', done))
})
afterAll(() => void proxy.close())

/** Its line goes through a proxy of this test, so that nothing leads to a machine outside. */
async function throughBox(address: TriedAddress, named: boolean): Promise<boolean> {
  const [host, before] = [plainHost(new URL(address.url).host), heard]
  const { port } = proxy.address() as { port: number }
  const lines = new SiteLines([host], { inside: listOf(address, named), proxyOf: () => `http://127.0.0.1:${port}`, resolve: async () => [...address.numbers] }, async () => {})
  await lines.open(1, new URL(address.url).hostname, 443)
  lines.close()
  return heard > before
}

test.each(Object.keys(WAYS))('%s: only outside, or where the settings name the host', async (name) => {
  expect(await againstTheRule(WAYS[name]!)).toEqual([])
}, 30_000)

test('whoever reads or keeps texts of strangers takes no address without encryption', async () => {
  expect([await WAYS['a page of the web']!.goes(NOT_ENCRYPTED, false), await WAYS['an address that somebody saves']!.goes(NOT_ENCRYPTED, false)]).toEqual([false, false])
})
