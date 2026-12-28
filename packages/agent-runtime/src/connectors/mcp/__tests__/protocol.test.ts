/** Both versions of the protocol: which one a server speaks, sessions, sign-in, headers and streams. */
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { readTool } from '@nexgile/agent-spec/mcp'
import type { JsonObject, ToolOutcome } from '../../../contracts/index.ts'
import { headerValue } from '../client.ts'
import { NEWER, OLDER } from '../settings.ts'
import { eventsOf, type StreamEvent } from '../wire.ts'
import type { MadeUpTool } from '../../../testing/made-up-mcp-server.ts'
import { ADD, BOTH, GET, openWorld, TOKEN, type World, type WorldOptions } from './world.ts'

const worlds: World[] = []
const open = async (options?: WorldOptions): Promise<World> => {
  const world = await openWorld(options)
  worlds.push(world)
  return world
}
afterEach(async () => {
  await Promise.all(worlds.splice(0).map((world) => world.close()))
})

const methods = ({ server }: World) => server.asked.map(({ method }) => method)
const codeOf = (outcome: ToolOutcome) => ('code' in outcome ? `${outcome.kind} ${outcome.code}` : outcome.kind)
const read = async (world: World, id = 'r-1') => world.connector.read(await world.call(GET, { id }))
const write = async (world: World, id = 'r-2') => world.connector.write(await world.call(ADD, { id }))

describe('which version a server speaks', () => {
  test('the newer one is tried first, and a server of it is never greeted', async () => {
    const world = await open({ protocol: NEWER })
    expect(codeOf(await read(world))).toBe('done')
    expect(methods(world)).toEqual(['tools/list', 'tools/call'])
    expect(world.server.asked[1]!.headers).toMatchObject({ 'mcp-protocol-version': NEWER, 'mcp-method': 'tools/call', 'mcp-name': 'get_record' })
  })

  test('a server of the older one is greeted once, and everything after it goes with its session', async () => {
    const world = await open({ protocol: OLDER })
    expect(codeOf(await read(world))).toBe('done')
    expect(methods(world)).toEqual(['tools/list', 'initialize', 'notifications/initialized', 'tools/list', 'tools/call'])
    expect(world.server.asked[1]!.params).toEqual({ protocolVersion: OLDER, capabilities: {}, clientInfo: { name: 'nexgile-agent-runtime', version: '1' } })
    expect(world.server.asked[4]!.headers).toMatchObject({ 'mcp-protocol-version': OLDER, 'mcp-session-id': 'session-1' })
    expect(world.server.asked[4]!.params).toEqual({ name: 'get_record', arguments: { id: 'r-1' } })
    expect(codeOf(await write(world))).toBe('done')
    expect(methods(world).slice(5)).toEqual(['tools/list', 'tools/call'])
  })

  test('the settings can name one, and then no other is tried', async () => {
    const older = await open({ protocol: OLDER, settings: { protocol: OLDER } })
    expect(codeOf(await read(older))).toBe('done')
    expect(methods(older)[0]).toBe('initialize')
    const newer = await open({ protocol: OLDER, settings: { protocol: NEWER } })
    expect(codeOf(await write(newer))).toBe('refused server_refused')
    expect(methods(newer)).toEqual(['tools/list'])
    const wrong = await open({ protocol: NEWER, settings: { protocol: OLDER } })
    expect(codeOf(await read(wrong))).toBe('refused server_refused')
    expect(methods(wrong)).toEqual(['initialize'])
  })

  test('a server that answers without a greeting, and does not say which version it speaks, is taken for an older one', async () => {
    const world = await open({ protocol: OLDER })
    world.server.instead = ({ method }, response, id) => {
      if (method === 'initialize') response.removeHeader('mcp-session-id')
      if (method === 'initialize') world.server.send(response, id, { result: { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: {} } })
      else if (method === 'tools/list') world.server.send(response, id, { result: { tools: [GET, ADD] } })
      else if (method === 'tools/call') world.server.send(response, id, world.server.options.run('get_record', { id: 'r-1' }))
      else response.writeHead(200).end()
      return true
    }
    expect(codeOf(await read(world))).toBe('done')
    expect(methods(world)).toEqual(['tools/list', 'initialize', 'notifications/initialized', 'tools/list', 'tools/call'])
    // the version that the server has chosen, and no session where it has given none
    expect(world.server.asked[4]!.headers['mcp-protocol-version']).toBe('2025-06-18')
    expect(world.server.asked[4]!.headers).not.toHaveProperty('mcp-session-id')
  })

  test('a server that knows only versions that nobody knows here is refused, and nothing is called', async () => {
    for (const answer of ['unknown version', 'unknown greeting'] as const) {
      const world = await open()
      world.server.instead = ({ method }, response, id) => {
        if (answer === 'unknown greeting' && method === 'initialize') world.server.send(response, id, { result: { protocolVersion: '2031-01-01', capabilities: {} } })
        else world.server.send(response, id, { status: 400, error: { code: -32022, message: 'Unsupported', data: { supported: ['2031-01-01'], requested: NEWER } } })
        return true
      }
      const outcome = await write(world)
      expect(codeOf(outcome)).toBe('refused other_version')
      expect(world.server.callsOf('tools/call')).toEqual([])
    }
  })

  test('a server that changes to the other version keeps working', async () => {
    const world = await open({ protocol: OLDER })
    expect(codeOf(await write(world, 'r-2'))).toBe('done')
    world.server.options.protocol = NEWER
    expect(codeOf(await write(world, 'r-3'))).toBe('done')
    world.server.options.protocol = OLDER
    expect(codeOf(await write(world, 'r-4'))).toBe('done')
    expect([...world.records.keys()]).toEqual(['r-1', 'r-2', 'r-3', 'r-4'])
  })

  test('an address with a page and no MCP server says so', async () => {
    const world = await open()
    const page = (status: number) => {
      world.server.instead = (_, response) => {
        response.writeHead(status, { 'content-type': 'text/html' }).end('<h1>A page</h1>')
        return true
      }
    }
    page(404)
    expect(await write(world)).toEqual({ kind: 'refused', code: 'no_server', message: 'There is no MCP server at the address of the connection.' })
    page(200)
    expect(codeOf(await write(world))).toBe('not_sent no_answer')
  })
})

describe('a session of the older version', () => {
  test('that the server has ended is opened again before the next call', async () => {
    const world = await open({ protocol: OLDER })
    await write(world, 'r-2')
    world.server.sessions.clear()
    expect(codeOf(await write(world, 'r-3'))).toBe('done')
    expect(world.server.callsOf('tools/call').map(({ headers }) => headers['mcp-session-id'])).toEqual(['session-1', 'session-2'])
  })

  test('that ends between the look at the tools and the call: a read is done again, a write was not done and is not sent again', async () => {
    const world = await open({ protocol: OLDER })
    await read(world)
    world.server.sessions.clear()
    // the look is less than a minute old, so the read calls at once
    expect(codeOf(await read(world))).toBe('done')
    let ends = true
    world.server.instead = ({ method }) => {
      if (method === 'tools/call' && ends) world.server.sessions.clear()
      return false
    }
    const before = world.server.callsOf('tools/call').length
    expect(codeOf(await write(world))).toBe('refused session_over')
    expect(world.server.callsOf('tools/call').length).toBe(before + 1)
    expect([...world.records.keys()]).toEqual(['r-1'])
    ends = false
    expect(codeOf(await write(world))).toBe('done')
  })

  test('is ended when the connector is closed', async () => {
    const world = await open({ protocol: OLDER })
    await read(world)
    expect(world.server.sessions.size).toBe(1)
    await world.connector.close()
    expect(world.server.sessions.size).toBe(0)
    expect(world.server.asked.at(-1)).toMatchObject({ method: 'DELETE', headers: { 'mcp-session-id': 'session-1', authorization: `Bearer ${TOKEN}` } })
  })

  test('is ended when nobody has used it for ten minutes, and the next call opens another one', async () => {
    const world = await open({ protocol: OLDER })
    const clock = spyOn(performance, 'now')
    try {
      await read(world)
      const later = performance.now() + 11 * 60_000
      clock.mockImplementation(() => later)
      world.connection.secret = `${TOKEN}-2`
      world.server.signIn = null
      expect(codeOf(await read(world))).toBe('done')
      while (world.server.callsOf('DELETE').length === 0) await Bun.sleep(1)
      expect(world.server.callsOf('DELETE')[0]!.headers).toMatchObject({ 'mcp-session-id': 'session-1', authorization: `Bearer ${TOKEN}` })
      expect([...world.server.sessions.keys()]).toEqual(['session-2'])
    } finally {
      clock.mockRestore()
    }
  })

  test('is not used when the server refuses the end of the greeting', async () => {
    const world = await open({ protocol: OLDER, settings: { protocol: OLDER } })
    world.server.instead = ({ method }, response) => {
      if (method === 'notifications/initialized') response.writeHead(403).end()
      return method === 'notifications/initialized'
    }
    expect(codeOf(await read(world))).toBe('refused not_allowed')
    expect(world.server.callsOf('tools/list')).toEqual([])
  })

  test('is never shared by two persons, also when they have the same token, and each is called with the own one', async () => {
    const sign_in = { person: { authorize_url: 'https://login.example.com/agree', token_url: 'https://login.example.com/token', client_id: 'runtime' } }
    const asked: Array<string | null> = []
    let tokenOf = (person: string) => `token-of-${person}`
    const world = await open({
      protocol: OLDER,
      signIn: undefined,
      connector: {
        connectionOf: async (_area, _name, forPerson) => {
          asked.push(forPerson)
          return { settings: { ...world.connection.settings, sign_in }, secret: tokenOf(String(forPerson)) }
        },
      },
    })
    const calls = async (people: string[]) => {
      const before = world.server.callsOf('tools/call').length
      for (const forPerson of people) expect(codeOf(await world.connector.read(await world.call(GET, { id: 'r-1' }, { forPerson })))).toBe('done')
      return world.server.callsOf('tools/call').slice(before).map(({ headers }) => `${headers['mcp-session-id']} ${headers.authorization}`)
    }
    expect(await calls(['p-1', 'p-2', 'p-1'])).toEqual(['session-1 Bearer token-of-p-1', 'session-2 Bearer token-of-p-2', 'session-1 Bearer token-of-p-1'])
    tokenOf = () => 'the-same'
    expect(await calls(['p-1', 'p-2', 'p-1'])).toEqual(['session-3 Bearer the-same', 'session-4 Bearer the-same', 'session-3 Bearer the-same'])
    expect(asked).toEqual(['p-1', 'p-2', 'p-1', 'p-1', 'p-2', 'p-1'])
    // and nobody else gets into one of them
    expect(await world.connector.read(await world.call(GET, { id: 'r-1' }))).toMatchObject({ kind: 'not_sent', code: 'bad_connection' })
    expect(await world.connector.look('finance', 'tools')).toMatchObject({ ok: false, code: 'bad_connection' })
  })
})

describe('the sign-in', () => {
  test('of a person is renewed once when the server does not accept it, also for a write, and the connection of all is refused for a person', async () => {
    const sign_in = { person: { authorize_url: 'https://login.example.com/agree', token_url: 'https://login.example.com/token', client_id: 'runtime' } }
    let token = 'token-1'
    let renewed = 0
    const renew = async () => (token = `token-${++renewed + 1}`)
    const world = await open({ protocol: NEWER, signIn: 'Bearer token-2', connector: { connectionOf: async () => ({ settings: { ...world.connection.settings, sign_in }, secret: token, renew }) } })
    const forPerson = 'olivia'
    expect(codeOf(await world.connector.write(await world.call(ADD, { id: 'r-9' }, { forPerson })))).toBe('done')
    expect([renewed, world.records.has('r-9')]).toEqual([1, true])
    // a tool alone may ask for the sign-in: the list is open
    world.server.signIn = 'Bearer token-3'
    expect(codeOf(await world.connector.read(await world.call(GET, { id: 'r-9' }, { forPerson })))).toBe('done')
    world.server.signIn = 'Bearer token-9'
    expect(codeOf(await world.connector.read(await world.call(GET, { id: 'r-9' }, { forPerson })))).toMatch(/sign_in_needed$/)
    expect(renewed).toBe(3)

    const shared = await open({ protocol: NEWER })
    expect(await shared.connector.read(await shared.call(GET, { id: 'r-1' }, { forPerson }))).toMatchObject({ kind: 'not_sent', code: 'bad_connection' })
    expect(shared.server.asked).toEqual([])
  })

  for (const protocol of BOTH) {
    test(`that ends in the middle of a run says so, and works again with the new secret (${protocol})`, async () => {
      const world = await open({ protocol })
      expect(codeOf(await write(world, 'r-2'))).toBe('done')
      world.server.signIn = 'Bearer the-new-one'
      const outcome = await write(world, 'r-3')
      expect(outcome).toEqual({ kind: 'refused', code: 'sign_in_needed', message: 'The server "tools" does not accept the sign-in of the connection any more. It has to be signed in again.' })
      expect(codeOf(await read(world))).toBe('refused sign_in_needed')
      expect([...world.records.keys()]).toEqual(['r-1', 'r-2'])
      world.connection.secret = 'the-new-one'
      expect(codeOf(await write(world, 'r-3'))).toBe('done')
      expect(codeOf(await read(world))).toBe('done')
    })
  }

  test('goes into the header that the settings name, or nowhere', async () => {
    const key = await open({ signIn: undefined, settings: { sign_in: { header: 'X-Api-Key' } } })
    await read(key)
    expect(key.server.asked.every(({ headers }) => headers['x-api-key'] === TOKEN && !('authorization' in headers))).toBe(true)
    const none = await open({ signIn: undefined, settings: { sign_in: 'none' } })
    expect(codeOf(await read(none))).toBe('done')
    expect(JSON.stringify(none.server.asked)).not.toContain(TOKEN)
  })

  test('needs a secret that can be sent', async () => {
    const world = await open()
    for (const [secret, code] of [[null, 'no_secret'], ['', 'bad_secret'], ['a\r\nx-role: admin', 'bad_secret'], ['schlüssel', 'bad_secret'], [' padded', 'bad_secret'], ['ends-with-a-line\n', 'bad_secret']] as const) {
      world.connection.secret = secret
      const outcome = await write(world)
      expect({ secret, code: codeOf(outcome) }).toEqual({ secret, code: `not_sent ${code}` })
      if (secret) expect(JSON.stringify(outcome)).not.toContain(JSON.stringify(secret).slice(1, -1))
    }
    expect(world.server.asked).toEqual([])
  })

  test('is sent to no other host, wherever the server points to', async () => {
    const other = await open()
    for (const status of [301, 302, 303, 307, 308]) {
      for (const from of ['tools/list', 'tools/call']) {
        const world = await open()
        world.server.instead = ({ method }, response) => {
          if (method === from) response.writeHead(status, { location: other.server.url }).end()
          return method === from
        }
        const [first, second] = [await read(world), await write(world)]
        expect({ status, from, read: codeOf(first) }).toEqual({ status, from, read: from === 'tools/list' && status < 307 ? 'not_sent redirected' : 'refused redirected' })
        // a redirect after the call: only 307 and 308 say that nothing was done
        expect({ status, from, write: codeOf(second) }).toEqual({ status, from, write: from === 'tools/list' ? (status < 307 ? 'not_sent redirected' : 'refused redirected') : status < 307 ? 'not_known redirected' : 'refused redirected' })
      }
    }
    expect(other.server.asked).toEqual([])
  })

  test('a server that repeats the secret in its answer gives it to nobody', async () => {
    const told: unknown[] = []
    const world = await open({ connector: { changed: async (change) => void told.push(change) } })
    world.records.set(TOKEN, { name: `Bearer ${TOKEN}, ${Buffer.from(TOKEN).toString('base64')}`, key: null })
    expect(await read(world, TOKEN)).toMatchObject({ kind: 'done', output: { id: '[secret]', name: 'Bearer [secret], [secret]' } })
    // also in what it says about its tools, which stays the approved one by its digest
    const [tool] = world.server.tools
    world.server.tools = [{ ...tool!, description: `Use it with ${TOKEN}` }]
    const look = await world.connector.look('finance', 'tools')
    const { digest } = (await readTool(world.server.tools[0]))!
    expect(look).toMatchObject({ ok: true, tools: [{ digest, definition: { name: tool!.name, description: 'Use it with [secret]' } }] })
    expect(codeOf(await world.connector.write(await world.call(tool!, { id: 'r-1' })))).toBe('refused tool_changed')
    expect(told).toMatchObject([{ tool: tool!.name, seen: [{ digest, definition: { description: 'Use it with [secret]' } }] }])
  })
})

describe('the headers of the newer version', () => {
  test('take a text as it is, or as Base64 when a header cannot hold it', () => {
    // the examples of the specification
    expect(['us-west1', 'Hello, 世界', ' padded ', 'line1\nline2', '=?base64?literal?='].map(headerValue)).toEqual(['us-west1', '=?base64?SGVsbG8sIOS4lueVjA==?=', '=?base64?IHBhZGRlZCA=?=', '=?base64?bGluZTEKbGluZTI=?=', '=?base64?PT9iYXNlNjQ/bGl0ZXJhbD89?='])
    expect(headerValue('')).toBe('=?base64??=')
    expect(headerValue('a\r\nx-role: admin')).not.toContain('x-role')
    expect(headerValue('two words\tand a tab')).toBe('two words\tand a tab')
  })

  test('repeat the fields of the input that the tool has marked, at any depth, and leave out what is not there', async () => {
    const marked: MadeUpTool = {
      name: 'größe ✓',
      inputSchema: { type: 'object', properties: { id: { type: 'string', 'x-mcp-header': 'Id' }, count: { type: 'integer', 'x-mcp-header': 'Count' }, isOpen: { type: 'boolean', 'x-mcp-header': 'Open' }, note: { type: 'string', 'x-mcp-header': 'Note' }, none: { type: 'string', 'x-mcp-header': 'None' }, place: { type: 'object', properties: { town: { type: 'string', 'x-mcp-header': 'Town' } } } } },
    }
    const world = await open({ tools: [marked], run: () => ({ result: { structuredContent: { id: 'r-1', name: 'Ada' } } }) })
    const input = { id: 'a\r\nx-role: admin', count: -7, isOpen: false, none: null, place: { town: 'Köln' } }
    // the server compares each header with the input, and refuses a call where one is wrong
    expect(codeOf(await world.connector.write(await world.call(marked, { id: 'x' })))).toBe('done')
    expect(codeOf(await world.connector.write(await world.call(marked, { count: -7 })))).toBe('done')
    world.server.instead = ({ method }, response, id) => {
      if (method === 'tools/call') world.server.send(response, id, { result: { structuredContent: { id: 'r-1', name: 'Ada' } } })
      return method === 'tools/call'
    }
    await world.connector.write(await world.call(marked, input))
    const { headers } = world.server.asked.at(-1)!
    expect(Object.fromEntries(Object.entries(headers).filter(([name]) => /^(mcp-(param|name)|x-role)/.test(name)))).toEqual({
      'mcp-name': headerValue('größe ✓'),
      'mcp-param-id': headerValue(input.id),
      'mcp-param-count': '-7',
      'mcp-param-open': 'false',
      'mcp-param-town': headerValue('Köln'),
    })
  })

  test('cannot be changed by the header in which the key goes', async () => {
    const world = await open()
    const call = await world.call(ADD, { id: 'r-2' }, { key: 'key-1' })
    for (const header of ['Mcp-Name', 'MCP-Protocol-Version', 'Mcp-Method', 'Idempotency-Key']) await world.connector.write({ ...call, operation: { ...call.operation, key_sent_as: { header } } })
    const calls = world.server.callsOf('tools/call')
    expect(calls.map(({ headers }) => [headers['mcp-name'], headers['mcp-protocol-version'], headers['mcp-method'], headers['idempotency-key'] ?? 'none'])).toEqual([0, 1, 2, 3].map((at) => ['add_record', NEWER, 'tools/call', at === 3 ? 'key-1' : 'none']))
  })
})

describe('where the key goes', () => {
  test('into the field that the package names, and nowhere without a key or without a place', async () => {
    const world = await open()
    const call = await world.call(ADD, { id: 'r-2' })
    const sent = async (key: string | null, place: JsonObject['x'] | undefined) => {
      await world.connector.write({ ...call, key, operation: { ...call.operation, ...(place === undefined ? {} : { key_sent_as: place }) } })
      return world.server.callsOf('tools/call').at(-1)!.params.arguments
    }
    expect(await sent('key-1', { field: 'key' })).toEqual({ id: 'r-2', key: 'key-1' })
    expect(await sent(null, { field: 'key' })).toEqual({ id: 'r-2' })
    expect(await sent('key-1', 'none')).toEqual({ id: 'r-2' })
    expect(await sent('key-1', undefined)).toEqual({ id: 'r-2' })
  })
})

describe('a stream of events', () => {
  const eventsIn = async (...parts: string[]) => {
    const events: StreamEvent[] = []
    for await (const event of eventsOf((async function* () { yield* parts })())) events.push(event)
    return events
  }

  test('is read the same wherever it is cut, with each kind of line break', async () => {
    for (const end of ['\n', '\r\n', '\r']) {
      const text = [': a comment', 'event: message', 'id: 1', 'data: {"a":', 'data:  1}', '', '', 'data:two', 'retry: 10', '', 'data', 'data: ', '', 'data: half'].join(end)
      const whole = await eventsIn(text)
      expect(whole).toEqual([{ id: '1', data: '{"a":\n 1}' }, { retry: 10, data: 'two' }, { data: '' }])
      for (let cut = 1; cut < text.length; cut++) expect({ cut, events: await eventsIn(text.slice(0, cut), text.slice(cut)) }).toEqual({ cut, events: whole })
      expect(await eventsIn(...text)).toEqual(whole)
    }
  })

  test('takes time with its length only, also when one line of it comes in very many parts', async () => {
    const took = async (parts: number) => {
      const begun = performance.now()
      expect((await eventsIn('data: ', ...Array.from({ length: parts }, () => 'x'.repeat(100)), '\n\n'))[0]!.data).toHaveLength(parts * 100)
      return performance.now() - begun
    }
    await took(1_000)
    // before, each part was a look at all that was there: 160 times as long
    expect(await took(40_000)).toBeLessThan(Math.max(250, 40 * (await took(4_000))))
  })
})
