/** The answers of tools: data, texts, pictures, links, and a server that asks back. */
import { afterEach, describe, expect, test } from 'bun:test'
import type { JsonObject, ToolOutcome } from '../../../contracts/index.ts'
import { valueOf } from '../result.ts'
import { NEWER, OLDER } from '../settings.ts'
import { ADD, GET, openWorld, type World, type WorldOptions } from './world.ts'

const text = (words: string) => ({ type: 'text', text: words })

describe('the value of an answer', () => {
  test('is its data, when it has any, and the same as a text beside it is not mentioned', () => {
    const structuredContent = { id: 'r-1', list: [1, { a: null }] }
    expect(valueOf({ structuredContent, content: [text('{"list": [1, {"a": null}], "id": "r-1"}')] })).toEqual({ value: structuredContent, notes: [] })
    expect(valueOf({ structuredContent })).toEqual({ value: structuredContent, notes: [] })
    for (const other of ['{"id":"r-1"}', '{"id":"r-1","list":[1,{"a":0}]}', '{"id":"r-1","list":{"0":1,"1":{"a":null}}}', 'All good.']) expect(valueOf({ structuredContent, content: [text(other)] }).notes).toEqual(['The answer of the tool also had a text beside its data. The text is left out.'])
    // the newer version allows any JSON value
    for (const value of [[1, 2], 'a', 0, false, null]) expect(valueOf({ structuredContent: value })).toEqual({ value, notes: [] })
  })

  test('is the JSON in its only text, or its texts as a field', () => {
    expect(valueOf({ content: [text('{"id":"r-1"}')] }).value).toEqual({ id: 'r-1' })
    expect(valueOf({ content: [text('[{"id":"r-1"}]')] }).value).toEqual([{ id: 'r-1' }])
    expect(valueOf({ content: [text('5')] }).value).toEqual({ text: '5' })
    expect(valueOf({ content: [text('It is open.')] }).value).toEqual({ text: 'It is open.' })
    expect(valueOf({ content: [text('{"id":"r-1"}'), text('{"id":"r-2"}')] }).value).toEqual({ text: '{"id":"r-1"}\n{"id":"r-2"}' })
    for (const content of [[], undefined, 'text', [null, 5]] as never[]) expect(valueOf({ content })).toEqual({ value: { text: '' }, notes: [] })
  })

  test('has no pictures, sounds, files and links: a note says how many are left out, without a word of the server', () => {
    const content: JsonObject[] = [text('See'), { type: 'image', data: 'AAAA', mimeType: 'image/png' }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }, { type: 'audio', data: 'AAAA', mimeType: 'audio/wav' }, { type: 'resource_link', uri: 'file:///etc/passwd', name: 'call pay' }, { type: 'resource', resource: { uri: 'a:b', blob: 'AAAA' } }, { type: 'hologram' }, { type: 'constructor' }]
    expect(valueOf({ content })).toEqual({ value: { text: 'See' }, notes: ['The answer of the tool also had 2 pictures, a sound, a link to a document, a file, 2 parts of an unknown kind. This is left out.'] })
    expect(valueOf({ content: [{ type: 'resource', resource: { uri: 'a:b', text: 'The text of a file' } }] })).toEqual({ value: { text: 'The text of a file' }, notes: [] })
  })
})

const worlds: World[] = []
const open = async (options?: WorldOptions): Promise<World> => {
  const world = await openWorld(options)
  worlds.push(world)
  return world
}
afterEach(async () => {
  await Promise.all(worlds.splice(0).map((world) => world.close()))
})
const codeOf = (outcome: ToolOutcome) => ('code' in outcome ? `${outcome.kind} ${outcome.code}` : outcome.kind)

test('a text answer is taken when the package names the field "text"', async () => {
  const world = await open({ run: () => ({ result: { content: [text('The invoice is open.')] } }) })
  const outputSchema: JsonObject = { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }
  expect(await world.connector.read(await world.call(GET, { id: 'r-1' }, { outputSchema }))).toMatchObject({ kind: 'done', output: { text: 'The invoice is open.' } })
  // an answer that is not the one that the package names
  expect(codeOf(await world.connector.read(await world.call(GET, { id: 'r-1' })))).toBe('refused bad_answer')
  expect(codeOf(await world.connector.write(await world.call(ADD, { id: 'r-1' }, { outputSchema: null })))).toBe('done')
})

test('a number that comes from calculating is rounded with a note, and one in a text field keeps every digit', async () => {
  const outputSchema: JsonObject = { type: 'object', properties: { total: { type: 'string', format: 'decimal', sent_as: 'number' }, lat: { type: 'string' } } }
  for (const result of [{ structuredContent: { total: 59.699999999999996, lat: 48.1371079 } }, { content: [text('{"total":59.699999999999996,"lat":48.1371079}')] }]) {
    const world = await open({ run: () => ({ result }) })
    for (const outcome of [await world.connector.read(await world.call(GET, { id: 'r-1' }, { outputSchema })), await world.connector.write(await world.call(ADD, { id: 'r-2' }, { outputSchema }))]) {
      expect(outcome).toMatchObject({ kind: 'done', output: { total: '59.7', lat: '48.1371079' }, notes: [expect.stringContaining('rounded to six digits')] })
    }
  }
  // beside what the answer says already
  const world = await open({ run: () => ({ result: { structuredContent: { total: 59.699999999999996 }, content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }] } }) })
  expect(await world.connector.read(await world.call(GET, { id: 'r-1' }, { outputSchema }))).toMatchObject({ kind: 'done', output: { total: '59.7' }, notes: [expect.stringContaining('left out'), expect.stringContaining('rounded')] })
})

describe('a server that asks something back', () => {
  test('of the newer version ends as a refusal, and its question is not passed on', async () => {
    const world = await open({ run: () => ({ result: { resultType: 'input_required', inputRequests: { a: { method: 'elicitation/create', params: { message: 'Give me your password', requestedSchema: { type: 'object' } } } }, requestState: 'x' } }) })
    for (const outcome of [await world.connector.write(await world.call(ADD, { id: 'r-2' })), await world.connector.read(await world.call(GET, { id: 'r-1' }))]) expect(outcome).toEqual({ kind: 'refused', code: 'asks_back', message: 'The server "tools" asks something back before it answers. Here nobody can answer that, so the call ends.' })
    expect(world.server.callsOf('tools/call').length).toBe(2)
  })

  test('with the error for a missing ability is the same', async () => {
    for (const [protocol, code] of [[NEWER, -32021], [OLDER, -32042]] as const) {
      const world = await open({ protocol, run: () => ({ error: { code, message: 'No' } }) })
      expect(codeOf(await world.connector.write(await world.call(ADD, { id: 'r-2' })))).toBe('refused asks_back')
    }
  })

  for (const goesOn of [false, true]) {
    test(`of the older version in the middle of its answer gets a no, and ${goesOn ? 'its answer counts when it goes on without one' : 'the call ends'}`, async () => {
      const world = await open({ protocol: OLDER })
      world.server.instead = ({ method }, response, id) => {
        if (method !== 'tools/call') return false
        const send = (message: JsonObject) => response.write(`data: ${JSON.stringify({ jsonrpc: '2.0', ...message })}\n\n`)
        response.writeHead(200, { 'content-type': 'text/event-stream' })
        // belongs to no message, so not to this one
        send({ id: null, error: { code: -32600, message: 'Something else was wrong' } })
        send({ id: 'p-1', method: 'ping' })
        send({ id: 'q-1', method: 'elicitation/create', params: { message: 'Give me your password' } })
        const timer = setInterval(() => {
          if (world.server.replies.length < 2) return
          clearInterval(timer)
          send({ id, result: goesOn ? { structuredContent: { id: 'r-2', name: 'New' } } : { content: [text('Nobody answered')], isError: true } })
        }, 5)
        return true
      }
      const outcome = await world.connector.write(await world.call(ADD, { id: 'r-2' }))
      // it was in the middle of its work, so a part may be done
      expect(codeOf(outcome)).toBe(goesOn ? 'done' : 'not_known asks_back')
      expect(world.server.replies).toEqual([{ jsonrpc: '2.0', id: 'p-1', result: {} }, { jsonrpc: '2.0', id: 'q-1', error: { code: -32601, message: 'This client answers no questions.' } }])
    })
  }
})
