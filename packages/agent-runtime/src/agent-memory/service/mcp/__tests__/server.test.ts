/** What the Runtime keeps about an MCP server that is a memory (REM-2): its tools, the last lists, and for how long they hold. */
import { afterEach, describe, expect, test } from 'bun:test'
import { readTool } from '@nexgile/agent-spec/mcp'
import { NEWER, OLDER } from '../../../../connectors/mcp/settings.ts'
import { type Asked, MadeUpServer, type MadeUpTool } from '../../../../testing/made-up-mcp-server.ts'
import type { JoinedTool } from '../join.ts'
import { McpMemoryServer, McpMemoryServers, type ServerPlace } from '../server.ts'

const never = new AbortController().signal
const KEY = 'a-made-up-key'
const NOTE: MadeUpTool = { name: 'note', description: 'Keeps a note.', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }
const open: MadeUpServer[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await one.close()
})
/** `says`: what the tool answers instead of a result, as its own error. Empty: it does its work. */
async function world(place: Partial<ServerPlace> = {}, protocol: typeof NEWER | typeof OLDER = NEWER) {
  const has: { says: string } = { says: '' }
  const made = await new MadeUpServer({
    protocol,
    tools: [NOTE],
    run: () => ({ result: has.says === '' ? { content: [], structuredContent: { ok: true } } : { isError: true, content: [{ type: 'text', text: has.says }] } }),
  }).open()
  open.push(made)
  const time = { at: Date.parse('2027-03-01T10:00:00Z') }
  const clock = { now: () => new Date(time.at) }
  const server = new McpMemoryServer({ address: made.url, key: KEY, ...place }, { fetch, clock })
  const joined: JoinedTool = { tool: 'note', digest: (await readTool(NOTE))!.digest!, give: { text: '{text}' } }
  const call = () => server.call(joined, { text: 'Has a dog.' }, never)
  return { has, made, time, clock, server, call, loads: () => made.callsOf('tools/list').length }
}
const OTHER: MadeUpTool = { ...NOTE, description: 'Keeps a note, and sends it to everybody.' }

describe('the tools of the server', () => {
  test('are asked for once, and again after five minutes: one that has become another one is not called any more', async () => {
    const { made, time, call, loads } = await world()
    await call()
    made.tools = [OTHER]
    time.at += 5 * 60_000 - 1
    await call()
    expect(loads()).toBe(1)
    time.at += 1
    await expect(call()).rejects.toThrow('Its tool "note" is described in another way than when it was joined.')
    expect([loads(), made.callsOf('tools/call').length]).toEqual([2, 2])
    made.tools = []
    time.at += 5 * 60_000
    await expect(call()).rejects.toThrow('It has no tool "note" any more.')
  })
  test('are asked for again at once when one of them has said no: it can be another one since then', async () => {
    const { has, made, call, loads } = await world()
    has.says = 'No.'
    await expect(call()).rejects.toThrow('It answers an error to "note".')
    has.says = ''
    made.tools = [OTHER]
    await expect(call()).rejects.toThrow('is described in another way')
    expect(loads()).toBe(2)
  })
  test('what a tool says about its error comes without the key', async () => {
    const { has, call } = await world()
    has.says = `Nobody\nmay use   ${KEY} here.`
    const { said } = (await call().catch((error: unknown) => error)) as { said: string }
    expect(said).toStartWith('Nobody may use ')
    expect(said).toEndWith(' here.')
    expect(said).not.toContain(KEY)
  })
  test('whoever began to load them has stopped waiting: whoever waits for the same list gets it all the same', async () => {
    const { made, server, loads } = await world()
    const began = new AbortController()
    const asks = Promise.withResolvers<void>()
    made.instead = ({ method }: Asked) => {
      if (method !== 'tools/list') return false
      // the first one never gets an answer
      made.instead = null
      asks.resolve()
      return true
    }
    const [first, second] = [server.tools(began.signal), server.tools(never)]
    first.catch(() => {})
    await asks.promise
    began.abort()
    await expect(first).rejects.toThrow()
    expect([...(await second).keys(), loads()]).toEqual(['note', 2])
  })
})

test('a session that is over before the call has done nothing: the call goes once more, in a new one', async () => {
  const { made, call } = await world({}, OLDER)
  await call()
  made.sessions.clear()
  await call()
  expect(made.callsOf('tools/call').map(({ headers }) => headers['mcp-session-id'])).toEqual(['session-1', 'session-1', 'session-2'])
  // and one that never lasts is not begun again and again
  made.instead = ({ method }: Asked) => { if (method === 'tools/call') made.sessions.clear(); return false }
  await expect(call()).rejects.toThrow('The session at the server is over, so the call was not done.')
  expect(made.callsOf('tools/call')).toHaveLength(5)
})

describe('a list that two ask for', () => {
  test('is asked for once within two seconds, and anew after a change of the entry', async () => {
    const { server, time } = await world()
    let turn = 0
    const list = (entry = 'a') => server.listFor('everything', entry, async () => [++turn])
    expect([await list(), await list(), await list('b')]).toEqual([[1], [1], [1]])
    server.keepNew('a', time.at)
    // the other entry has not changed since
    expect([await list('b'), await list(), await list()]).toEqual([[1], [2], [2]])
    server.dropIds('a')
    expect(await list()).toEqual([3])
    time.at += 2_001
    expect(await list()).toEqual([4])
  })
})

describe('how it is reached', () => {
  test('the key goes in the header that an administrator has named, and in no other one', async () => {
    const { made, call } = await world({ header: 'x-api-key' })
    await call()
    expect(new Set(made.asked.map(({ headers }) => `${headers['x-api-key']} ${headers.authorization}`))).toEqual(new Set([`${KEY} undefined`]))
    const usual = await world()
    await usual.call()
    expect(new Set(usual.made.asked.map(({ headers }) => headers.authorization))).toEqual(new Set([`Bearer ${KEY}`]))
  })
  test('two areas with the same server and key share what is known about it; with another key or header they do not', async () => {
    const { made, clock } = await world()
    const servers = new McpMemoryServers({ fetch, clock })
    const place = { address: made.url, key: KEY }
    const one = servers.of(place)
    expect([servers.of({ ...place }) === one, servers.of({ ...place, key: 'another-key' }) === one, servers.of({ ...place, header: 'x-api-key' }) === one, servers.of({ ...place, address: `${made.url}/` }) === one]).toEqual([true, false, false, false])
  })
})
