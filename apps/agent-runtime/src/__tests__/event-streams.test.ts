/** Answers that stay open (#1984), with a server and connections of their own. What the program sends in them is tested in conversations-live.integration.ts. */
import { connect } from 'node:net'
import { afterEach, describe, expect, test } from 'bun:test'
import type { Store } from '@nexgile/agent-runtime/store'
import { StoreError } from '@nexgile/agent-runtime/store'
import type { PersonCaller } from '../http/caller.ts'
import { EventStreams, type EventStreamTimes, type StreamOut } from '../http/event-streams.ts'
import { until } from './test-runs.ts'

const personOf = (id: string, signInId = id): PersonCaller => ({ kind: 'person', id, name: id, email: null, signInId, signedInAt: new Date(), areas: new Map() })
const servers: Array<ReturnType<typeof Bun.serve>> = []
afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop(true)
})

function setUp(times: Partial<EventStreamTimes> = {}, sessions: () => string[] | Promise<string[]> = () => []) {
  const warnings: string[] = []
  const outs: StreamOut[] = []
  const closed: number[] = []
  const store = { asAdministrator: async () => sessions() } as unknown as Store
  const streams = new EventStreams({ store, clock: { now: () => new Date(), waitUntil: () => Promise.resolve() }, log: { info: () => {}, warn: (event: string) => void warnings.push(event), error: () => {} } }, times)
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1', idleTimeout: 120,
    fetch: async (request) => (await streams.answer(request, personOf(new URL(request.url).pathname), async (out) => {
      const index = outs.push(out) - 1
      return { close: () => void closed.push(index) }
    }))!,
  })
  servers.push(server)
  return { streams, server, outs, closed, warnings }
}

test('an event stands there with its number, its name and its data, whatever its words are', async () => {
  const { server, outs } = setUp()
  const response = await fetch(new URL('/mia', server.url))
  outs[0]!.send([{ id: 7, type: 'text', data: { text: 'One\n\nevent: evil\ndata: "x"\r\n\u2028 Zażółć 😀' } }, { type: 'state', data: { state: 'works' } }])
  outs[0]!.end()
  // what is sent behind the end goes nowhere
  outs[0]!.send([{ type: 'late', data: {} }])
  outs[0]!.end()
  const text = await response.text()
  expect(text).toBe(`retry: 1000\n\nevent: alive\ndata: {}\n\nid: 7\nevent: text\ndata: ${JSON.stringify({ text: 'One\n\nevent: evil\ndata: "x"\r\n\u2028 Zażółć 😀' })}\n\nevent: state\ndata: {"state":"works"}\n\n`)
  expect(text.split('\n').filter((line) => line.startsWith('event: '))).toEqual(['event: alive', 'event: text', 'event: state'])
})

test('a browser that goes away is noticed, and what writes to it ends', async () => {
  const { streams, server, closed, outs } = setUp()
  const away = new AbortController()
  await fetch(new URL('/mia', server.url), { signal: away.signal })
  expect(streams.count).toBe(1)
  away.abort()
  await until('it is noticed', async () => streams.count === 0)
  expect(closed).toEqual([0])
  outs[0]!.send([{ type: 'late', data: {} }])
})

test('one that is open and reads nothing is cut off after a megabyte, and the others go on', async () => {
  const { streams, server, outs, closed, warnings } = setUp()
  const socket = connect(server.port!, '127.0.0.1')
  socket.pause()
  socket.write(`GET /sleeps HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n`)
  await until('it is open', async () => streams.count === 1)
  const reads = await fetch(new URL('/reads', server.url))
  const reader = reads.body!.getReader()
  let got = 0
  void (async () => {
    for (let one = await reader.read(); !one.done; one = await reader.read()) got += one.value.length
  })()
  const piece = 'x'.repeat(10_000)
  let sent = 0
  while (streams.count === 2 && sent < 10_000) {
    for (const out of outs) out.send([{ type: 'text', data: piece }])
    sent++
    if (sent % 10 === 0) await Bun.sleep(1)
  }
  expect([closed, warnings, streams.count]).toEqual([[0], ['stream_not_read'], 1])
  await until('the other one has all of it', async () => got > sent * piece.length)
  socket.destroy()
  await reader.cancel()
})

describe('from time to time', () => {
  test('there is a sign of life, and after its time each one ends', async () => {
    const { streams, server } = setUp({ signEveryMs: 20, longestMs: 200 }, () => ['/mia'])
    const began = performance.now()
    const text = await (await fetch(new URL('/mia', server.url))).text()
    expect(performance.now() - began).toBeWithin(150, 1_000)
    expect(text.split('event: alive').length).toBeGreaterThan(4)
    expect(streams.count).toBe(0)
  })

  test('whoever is signed in no longer hears nothing more, and while the database cannot say it, all go on', async () => {
    let there: () => string[] = () => { throw new StoreError('unreachable', 'Away.') }
    const { streams, server, warnings } = setUp({ signEveryMs: 20, lookEveryMs: 40 }, () => there())
    const [mia, tom] = await Promise.all(['/mia', '/tom'].map((path) => fetch(new URL(path, server.url))))
    await until('it was asked', async () => warnings.length > 1)
    expect([streams.count, warnings[0]]).toEqual([2, 'stream_sessions_not_asked'])
    there = () => ['/mia']
    await tom!.text()
    expect(streams.count).toBe(1)
    await mia!.body!.cancel()
    await until('nobody is there', async () => streams.count === 0)
  })
})
