/**
 * A call that the network of the company holds back: by the list of the only hosts, by a proxy that says no, takes the login no more or is away, and by
 * a certificate that nobody here knows. Whoever asked says which of them it was, since each is repaired at another place, and nobody takes it for a
 * word of the system behind it.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { createServer, type Server, type Socket } from 'node:net'
import { ChannelProblem } from '../../chat/channel.ts'
import { askFor } from '../../chat/calls.ts'
import { systemClock } from '../../clock/index.ts'
import { networkFailure } from '../../connectors/failure.ts'
import { Gates } from '../../knowledge-sources/gates.ts'
import { Site } from '../../knowledge-sources/site.ts'
import { createModelClient, localSecrets, readModelSettings } from '../../models/index.ts'
import { googleAccess } from '../../models/google-access.ts'
import { askMaker } from '../../models/maker-list.ts'
import { quickClock, request } from '../../models/__tests__/setup.ts'
import { sendOutside } from '../../programs/send.ts'
import { createVectorModels } from '../../search/index.ts'
import { vaultService } from '../../secrets/vault.ts'
import { codeOf } from '../../telemetry/post.ts'
import { hasOpenssl, openCompany, type Company } from '../../testing/index.ts'
import { fetchPage } from '../../web-pages/index.ts'
import { type Fetch, networkSettings, openNetwork } from '../index.ts'

const HOST = 'away.example.test'
const never = new AbortController().signal
const secrets = localSecrets({ KEY: 'made-up-key' })
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })

const textOf = async (work: Promise<unknown>): Promise<string> => {
  try {
    return JSON.stringify(await work)
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}
function modelAt(address: string) {
  const model = { connection: 'its', model: 'made-up', prices: { input: '1', output: '1' } }
  const reading = readModelSettings({ connections: { its: { kind: 'openai-compatible', address, key: { env: 'KEY' } } }, areas: { finance: { main: model, embedding: { connection: 'its', model: 'made-up', dimensions: 64, prices: { input: '1', output: '0' } } } } })
  if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
  return reading.settings
}

/** Each of them as a person, an agent or the log reads it. */
const ASKERS: Record<string, (fetch: Fetch, at: string) => Promise<string>> = {
  'a model': (fetch, at) => textOf(createModelClient({ settings: () => modelAt(at), secrets, network: { fetch, secrets: [] }, reserveTested: async () => false, stops: { covering: async () => null }, tell: async () => {}, clock: quickClock(), random: () => 0.5 }).call(request())),
  'a model that makes vectors': (fetch, at) => {
    const settings = modelAt(at)
    const models = createVectorModels({ connectionsOf: () => settings.connections, choiceOf: (area) => settings.areas[area]?.embedding, secrets, network: { fetch } as never, clock: systemClock })
    return textOf(models.of('finance')!.model.question('a text', never))
  },
  'the list of the models of a maker': (fetch, at) => textOf(askMaker({ name: 'its', connection: modelAt(at).connections.its!, secrets, fetch, signal: never, today: '2027-01-01' })),
  "Google's sign-in": (fetch, at) => textOf(googleAccess({ clock: systemClock, env: {}, fetch }).token(JSON.stringify({ client_email: 'runtime@example.test', private_key: privateKey, private_key_id: 'k', token_uri: at }), never)),
  'a system of the company': (fetch, at) => textOf(fetch(at, { method: 'POST', body: '{}' }).catch((error: unknown) => networkFailure(error, 'the system "ledger"').message)),
  'a vault of keys': (fetch, at) => textOf(vaultService({ address: at, access: { token: { env: 'KEY' } } } as never, { fetch, own: secrets, now: () => new Date() }).read('kv/ledger#key')),
  'a page of the web': (fetch, at) => textOf(fetchPage(at, { fetch, isAllowed: () => true, reach: { hosts: [HOST], isOpen: true }, ask: async () => ['93.184.216.34'] }, never)),
}

/** What the network of the company does with a call, and how each of them has to name it. */
const NO: Record<'only' | 403 | 407 | 'away' | 'certificate', { says: RegExp; code: string; word: string }> = {
  only: { says: /away\.example\.test is no host that this Runtime may call\. .*"network\.only\"?/, code: 'host_refused', word: 'host_refused' },
  403: { says: /The proxy opens no way to .+ \(HTTP 403\)\. Its address has to stand on the list/, code: 'proxy', word: 'proxy_refused' },
  407: { says: /The proxy on the way to .+ does not accept the login of the Runtime/, code: 'proxy', word: 'proxy_refused' },
  away: { says: /The proxy on the way to .+ cannot be reached, so nothing was sent/, code: 'proxy', word: 'proxy_refused' },
  certificate: { says: /The certificate of .+ is not trusted/, code: 'certificate', word: 'not_trusted' },
}
type No = keyof typeof NO
const ALL: No[] = ['only', 403, 407, 'away', 'certificate']

let proxy: Server
let behind: ReturnType<typeof Bun.serve> | null = null
let company: Company | null
let now: No | 'through' = 403
let heard = 0
const lines = new Set<Socket>()
beforeAll(async () => {
  company = await openCompany({ names: [HOST], login: 'a:b' })
  behind = company && Bun.serve({ port: 0, hostname: '127.0.0.1', tls: { key: company.server.key, cert: company.server.cert }, fetch: () => new Response('behind') })
  // one that opens a way, or says no: for `http:` in the place of the system
  proxy = createServer((line) => {
    lines.add(line)
    line.on('error', () => {}).on('close', () => lines.delete(line)).once('data', () => {
      heard++
      if (now === 403) return void line.end('HTTP/1.1 403 Forbidden\r\nX-Squid-Error: ERR_ACCESS_DENIED 0\r\nContent-Length: 2\r\n\r\nno')
      if (now === 407) return void line.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="company"\r\nContent-Length: 0\r\n\r\n')
      if (now === 'through') return void line.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 2\r\n\r\nno')
      void Bun.connect({ hostname: '127.0.0.1', port: behind!.port!, socket: { open: (to) => void (line.write('HTTP/1.1 200 Connection established\r\n\r\n'), line.on('data', (bytes) => void to.write(bytes)), line.on('close', () => to.end())), data: (_to, bytes) => void line.write(bytes), close: () => void line.end(), error: () => void line.destroy() } })
    })
  })
  await new Promise<void>((done) => proxy.listen(0, '127.0.0.1', done))
})
afterAll(async () => {
  for (const line of lines) line.destroy()
  proxy.close()
  await behind?.stop(true)
  company?.close()
})

async function fetchWhen(no: No | 'through'): Promise<Fetch> {
  now = no
  const { port } = proxy.address() as { port: number }
  const settings = no === 'only' ? { only: ['near.example.test'] } : { otherProxies: [{ hosts: [HOST], proxy: `http://127.0.0.1:${no === 'away' ? 1 : port}` }] }
  return (await openNetwork({ settings: networkSettings.parse(settings), secret: async () => '', readFile: async () => '', env: {} })).fetch
}
const askedBy = (who: string) => Object.entries(ASKERS).filter(([name]) => name === who)[0]![1]

test.each(Object.keys(ASKERS).flatMap((who) => ALL.map((no) => [who, no] as const)))('%p hears why: %p', async (who, no) => {
  if (no === 'certificate' && !hasOpenssl) return
  const said = await askedBy(who)(await fetchWhen(no), `https://${HOST}/v1`)
  expect(said.replaceAll('\\"', '"')).toMatch(NO[no].says)
  // no place where a person would look first
  expect(said).not.toMatch(/fetch failed|Connection error|\(no connection\)|The The|to The |does not take the key/)
})

// without encryption the proxy answers in the place of the system
test.each(['a model', 'a model that makes vectors', 'a system of the company', 'a vault of keys'].flatMap((who) => ([403, 407, 'away'] as const).map((no) => [who, no] as const)))('%p without encryption hears why: %p', async (who, no) => {
  const said = await askedBy(who)(await fetchWhen(no), `http://${HOST}/v1`)
  expect(said.replaceAll('\\"', '"')).toMatch(NO[no].says)
})

test('a 403 of the system itself stays one, also through a proxy', async () => {
  const before = heard
  const answer = await (await fetchWhen('through'))(`http://${HOST}/v1`)
  expect([answer.status, await answer.text(), heard - before]).toEqual([403, 'no', 1])
})

const inside = { insideHosts: [HOST], lookup: async () => ['93.184.216.34'], isOverProxy: () => true }
const siteOver = (fetch: Fetch) => new Site({ fetch, clock: systemClock, gates: new Gates(systemClock, 0), onceMoreAfterMs: 0 }, { hosts: new Set([HOST]), inside, files: false } as never)

test.each(ALL)('a message to another program, a chat program and a website have one word each for it: %p', async (no) => {
  if (no === 'certificate' && !hasOpenssl) return
  const fetch = await fetchWhen(no)
  const { code, word } = NO[no]
  expect((await sendOutside({ fetch, inside }, { url: new URL(`https://${HOST}/in`), body: '{}' })).code).toBe(code)
  expect(await askFor(fetch, `https://${HOST}/api`, {}).catch((error: unknown) => error)).toMatchObject({ code: 'away', word } satisfies Partial<ChannelProblem>)
  expect(codeOf(await fetch(`https://${HOST}/v1/traces`).catch((error: unknown) => error))).toBe(code)
  // none of them is a word of the site: the text of before stays in the knowledge base
  expect(await siteOver(fetch).get(`https://${HOST}/help`, null, never)).toMatchObject({ kind: 'no', how: 'broken', why: code })
})

test('a proxy that takes the login no more does not look like a website that asks for one', async () => {
  for (const no of [403, 407, 'away'] as const) expect(await siteOver(await fetchWhen(no)).get(`http://${HOST}/help`, null, never)).toMatchObject({ kind: 'no', how: 'broken', why: 'proxy' })
})

test('a line that stays open takes the proxy that the settings name for its host, as every call', async () => {
  const before = heard
  now = 403
  const { port } = proxy.address() as { port: number }
  const { socket } = await openNetwork({ settings: networkSettings.parse({ otherProxies: [{ hosts: ['.example.test'], proxy: `http://127.0.0.1:${port}` }] }), secret: async () => '', readFile: async () => '', env: {} })
  await new Promise((ended) => { socket(`wss://${HOST}/line`).onclose = ended })
  expect(heard - before).toBe(1)
})
