/** The memory services of three clouds, Mem0, Supermemory, the own one of a company and an MCP server with tools behind a proxy and with TLS, as the Runtime reaches them (REM-1, #2165; REM-2, #2166). */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MEMORY_SERVICES, type MemoryServiceKind, memoryServiceSchema, offeredTools, ServiceIdentities, tryService, tryTalks } from '../../../packages/agent-runtime/src/agent-memory/index.ts'
import { systemClock } from '../../../packages/agent-runtime/src/clock/index.ts'
import { startDocumentCompany } from '../fake-document-company.ts'
import { KINDS, type Memories, parseArgs, startMemories } from '../fake-memories.ts'
import { MEMORY_HOSTS, MEMORY_SIGN_IN_HOSTS } from '../fake-memories/hosts.ts'

const root = mkdtempSync(join(tmpdir(), 'made-up-memories-'))
const folder = join(root, 'memories')
let memories: Memories
beforeAll(async () => void (memories = await startMemories({ folder })))
afterAll(async () => {
  await memories.close()
  rmSync(root, { recursive: true, force: true })
})
type Kind = (typeof KINDS)[number]

const own = async (method: string, path: string, body?: unknown, type = 'application/json') => {
  const answer = await fetch(`${memories.url}${path}`, { method, ...(body !== undefined && { headers: { 'content-type': type }, body: JSON.stringify(body) }) })
  return { status: answer.status, body: (await answer.json()) as any }
}
/** As the network of the Runtime does it: the proxy by the name of the host, and the authorities that it trusts. */
const through = (proxyOf: (host: string) => string, authorities: string[]) => (url: string | URL | Request, init?: RequestInit) => fetch(url as string, { ...init, proxy: proxyOf(new URL(String(url)).hostname), tls: { ca: authorities } } as RequestInit)
const authority = (at: string): string => readFileSync(join(at, 'authority.pem'), 'utf8')

/** The service as an administrator connects it with what stands on the page. */
async function connected(kind: Kind, fetch = through(() => memories.url, [authority(folder)]), joined?: object) {
  const { services } = (await own('GET', '/_dev')).body
  const { title: _, key: shown, address, ...place } = services[kind]
  const key = kind === 'agentcore' ? Object.values(shown).join(':') : kind === 'vertex' ? await (await globalThis.fetch(`${memories.url}/_dev/google.json`)).text() : shown
  const made: MemoryServiceKind = MEMORY_SERVICES[kind]
  const identities = new ServiceIdentities({ fetch, clock: systemClock, env: {} })
  // an administrator takes what is proposed
  const join = kind === 'mcp' ? joined ?? (await offeredTools(identities.servers, { address, key }, never)).proposal : undefined
  const settings = memoryServiceSchema(made).parse({ ...(join && { join }), ...(address !== undefined && { address }), ...(Object.keys(place).length > 0 && { place, signIn: 'key' }), textsLeaveTheNetwork: true })
  const options = { settings, key: async () => key, fetch, identities }
  const service = made.open(options)
  // as the page tries it
  const trial = () => (made.trial ? made.trial(options, { waitMs: 2_000, clock: systemClock, signal: never, mayLearn: true }) : tryService(service, systemClock, never))
  return { service, talks: made.talks?.open(options), trial }
}
const never = AbortSignal.timeout(60_000)
const entry = (text: string) => ({ key: 'memory-1/1', version: 1, text, about: 'customer:C-1042', memory: 'memory-1', package: 'refund', agent: 'letter-reader', at: new Date(), until: new Date(Date.now() + 40 * 86_400_000) })

test('each one takes what its page says, keeps, finds and deletes an entry, and Vertex AI Sessions a conversation', async () => {
  for (const kind of KINDS) {
    const { talks, trial } = await connected(kind)
    expect([kind, await trial()]).toMatchObject([kind, { ok: true }])
    if (talks) expect(await tryTalks(talks, systemClock, never)).toMatchObject({ ok: true })
    expect([kind, talks !== undefined]).toEqual([kind, kind === 'vertex'])
  }
  expect(memories.refused).toEqual([])
  expect((await own('GET', '/_dev/requests')).body.asked).toEqual(Object.fromEntries(KINDS.map((kind) => [kind, expect.any(Number)])))
})

test('somebody changes and deletes over there, a service behaves otherwise, and all of it is there after a new start', async () => {
  const { service } = await connected('agentcore')
  const id = await service.write('finance', entry('Wants letters in German.'), never)
  expect((await own('GET', '/_dev/kept')).body.entries.agentcore).toEqual([{ id, text: 'Wants letters in German.', place: expect.stringContaining('finance') }])
  expect((await own('POST', '/_dev/change', { service: 'agentcore', id, text: 'Wants letters in English.' })).status).toBe(200)
  await memories.close()
  memories = await startMemories({ folder })
  // the same authority, and the same key at Google
  const again = (await connected('agentcore')).service
  expect((await again.read('finance', id, never))!.text).toBe('Wants letters in English.')
  await own('POST', '/_dev/does', { service: 'agentcore', isAway: true })
  await expect(again.read('finance', id, never)).rejects.toMatchObject({ code: 'away' })
  await own('POST', '/_dev/does', { service: 'agentcore' })
  expect((await own('POST', '/_dev/delete', { service: 'agentcore', id })).status).toBe(200)
  expect(await again.read('finance', id, never)).toBeNull()
})

test('the own service of a company mixes two people and takes any key when it is told to, and a trial says so; an entry after a new start takes the place of none', async () => {
  const { service } = await connected('own')
  const id = await service.write('nexgile-finance', entry('Wants letters in German.'), never)
  await memories.close()
  memories = await startMemories({ folder })
  const { service: again, trial } = await connected('own')
  expect(await again.write('nexgile-finance', { ...entry('Wants a call.'), key: 'memory-1/2' }, never)).not.toBe(id)
  expect((await again.read('nexgile-finance', id, never))!.text).toBe('Wants letters in German.')
  await own('POST', '/_dev/does', { service: 'own', mixesOwners: true, takesAnyKey: true })
  const { checked, ...tried } = (await trial()) as { checked: Array<{ id: string; is: string }>; problem: string }
  expect([tried.problem, checked.filter(({ is }) => is === 'wrong').map(({ id: what }) => what)]).toEqual(['wrong', ['owners', 'wrong_key', 'no_key']])
  await own('POST', '/_dev/does', { service: 'own' })
  expect(await trial()).toMatchObject({ ok: true })
  expect((await own('POST', '/_dev/does', { service: 'mem0', mixesOwners: true })).body.error).toContain('"mixesOwners" is not something')
})

test('an MCP server that forgets everybody when it is asked for one, and takes any key: a trial says so, and what somebody corrects there keeps its last line', async () => {
  const { trial } = await connected('mcp')
  const well = (await trial()) as { ok: boolean; join: Record<string, unknown> }
  expect([well.ok, Object.keys(well.join).length]).toEqual([true, 7])
  await own('POST', '/_dev/does', { service: 'mcp', forgetsEverybody: true, takesAnyKey: true })
  const { checked } = (await trial()) as { checked: Array<{ id: string; is: string }> }
  expect(checked.filter(({ is }) => is === 'wrong').map(({ id }) => id)).toEqual(['forget', 'areas', 'wrong_key', 'no_key'])
  await own('POST', '/_dev/does', { service: 'mcp' })
  const { service } = await connected('mcp', undefined, well.join)
  const id = await service.write('nexgile-finance', entry('Wants letters in German.'), never)
  const [there] = (await own('GET', '/_dev/kept')).body.entries.mcp
  expect(there.text).toBe('Wants letters in German.')
  expect((await own('POST', '/_dev/change', { service: 'mcp', id: there.id, text: 'Wants letters in English.' })).status).toBe(200)
  expect((await service.read('nexgile-finance', id, never))!.text).toBe('Wants letters in English.')
}, 30_000)

test('a command that it does not know is refused with the reason, and one from another page is not taken', async () => {
  expect((await own('POST', '/_dev/does', { service: 'mem0', isFull: true })).body.error).toContain('"isFull" is not something that this service can do')
  expect((await own('POST', '/_dev/does', { service: 'nowhere' })).body.error).toContain('"service" is one of agentcore, azurefoundry, vertex, mem0, supermemory, own, mcp')
  expect((await own('POST', '/_dev/say', { conversation: 'talk-1', author: 'bot', text: 'Hello' })).body.error).toContain('no such conversation')
  expect((await own('POST', '/_dev/nothing', {})).status).toBe(400)
  expect((await own('POST', '/_dev/does', { service: 'vertex' }, 'text/plain')).status).toBe(415)
  expect([(await own('GET', '/healthz')).body.name, (await own('GET', '/nothing')).status]).toEqual(['fake-memories', 404])
})

test('it leads to nobody else: another host and another region are refused', async () => {
  for (const host of ['example.com', 'bedrock-agentcore.us-east-1.amazonaws.com']) await expect(through(() => memories.url, [authority(folder)])(`https://${host}/`)).rejects.toThrow()
  expect(memories.refused).toEqual(['example.com:443', 'bedrock-agentcore.us-east-1.amazonaws.com:443'])
})

test('beside the made-up document systems, which have the addresses of the sign-in too, both work', async () => {
  const at = join(root, 'documents')
  const company = await startDocumentCompany({ folder: at, memories: memories.url })
  try {
    const both = through((host) => ((MEMORY_HOSTS as readonly string[]).includes(host) ? memories.url : company.url), [authority(folder), authority(at)])
    for (const kind of ['azurefoundry', 'vertex'] as const) expect((await tryService((await connected(kind, both)).service, systemClock, never)).ok).toBe(true)
    // whoever belongs to the document systems signs in there as before
    const wrong = await both(`https://${MEMORY_SIGN_IN_HOSTS[0]}/5dc8a8f7-5e45-4c47-ab76-5d4b01ea3e2e/oauth2/v2.0/token`, { method: 'POST', body: new URLSearchParams({ client_id: 'nobody' }) })
    expect([wrong.status, await wrong.text()]).toEqual([expect.any(Number), expect.stringContaining('AADSTS')])
  } finally {
    await company.close()
  }
})

test('says what is wrong with its options', () => {
  expect(parseArgs(['--keep', '/tmp/x'], {})).toEqual({ port: 4173, keep: '/tmp/x', pages: null })
  expect(parseArgs(['--keep', '/tmp/x', '--port', '4999'], { NEXGILE_DEV_MEMORIES_PORT: '4273' }).port).toBe(4999)
  expect(() => parseArgs(['--port', '1'], {})).toThrow('--keep names the folder')
  expect(() => parseArgs(['--port', 'x', '--keep', 'y'], {})).toThrow('--port takes a number')
  expect(() => parseArgs(['--other', 'x'], {})).toThrow('"--other" is not an option')
})
