/** Answers that stay open (#1984), with a server and connections of their own. What the program sends in them is tested in conversations-live.integration.ts. */
import { connect, type Socket } from 'node:net'
import { afterEach, describe, expect, test } from 'bun:test'
import type { Store } from '@nexgile/agent-runtime/store'
import { StoreError } from '@nexgile/agent-runtime/store'
import type { KeyCaller, PersonCaller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { EventStreams, type EventStreamTimes, type StreamOut, wantsStream } from '../http/event-streams.ts'
import { until } from './test-runs.ts'

const personOf = (id: string, signInId = id): PersonCaller => ({ kind: 'person', id, name: id, email: null, groups: [], signInId, signedInAt: new Date(), areas: new Map() })
const keyOf = (id: string): KeyCaller => ({ kind: 'access_key', id, name: id, area: 'finance', role: 'operator', worker: null, agent: null, memory: null, guard: null, program: null, madeBy: 'ada' })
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
    async fetch(request) {
      const { pathname } = new URL(request.url)
      try {
        return (await streams.answer(request, pathname.startsWith('/key') ? keyOf(pathname) : personOf(pathname), async (out) => {
          const index = outs.push(out) - 1
          return { close: () => void closed.push(index) }
        }))!
      } catch (error) {
        return new Response((error as Error).message, { status: error instanceof HttpError ? 429 : 500 })
      }
    },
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

test('a part of the area is turned off: those that belong to it end, and what writes to them hears it', async () => {
  const { streams } = setUp()
  const on = new Set(['chat', 'programs'])
  const closed: string[] = []
  const open = (id: string, isOn?: () => boolean) => streams.answer(new Request('http://a.test/'), personOf(id), async () => ({ close: () => void closed.push(id) }), isOn ? { isOn } : {})
  const [chat, , run] = await Promise.all([open('chat', () => on.has('chat')), open('programs', () => on.has('programs')), open('run')])
  streams.endWhereOff()
  expect([streams.count, closed]).toEqual([3, []])
  on.delete('chat')
  streams.endWhereOff()
  streams.endWhereOff()
  expect([streams.count, closed]).toEqual([2, ['chat']])
  // the page gets a whole end, no error, and comes back by itself
  expect(await chat!.text()).toStartWith('retry: 1000')
  await run!.body!.cancel()
  on.clear()
  streams.endWhereOff()
  expect(streams.count).toBe(0)
})

describe('a program that follows', () => {
  test('and reads slowly is waited for: it gets all of it, and little of that lies in the memory', async () => {
    const { streams, server, outs, warnings } = setUp()
    const response = await fetch(new URL('/key', server.url))
    const reader = response.body!.getReader()
    const events = Array.from({ length: 4_000 }, (_, n) => ({ id: n + 1, type: 'text', data: { n, text: 'x'.repeat(10_000) } }))
    let isWritten = false
    const before = process.memoryUsage().rss
    const work = outs[0]!.write(events).then(() => (isWritten = true))
    await Bun.sleep(500)
    // 40 MB would lie there now
    expect([isWritten, streams.count, warnings]).toEqual([false, 1, []])
    expect(process.memoryUsage().rss - before).toBeLessThan(30 * 1_048_576)
    const decoder = new TextDecoder()
    let [text, ids] = ['', 0]
    const take = async () => {
      const { value } = await reader.read()
      const parts = (text + decoder.decode(value, { stream: true })).split('\n\n')
      text = parts.pop()!
      for (const part of parts) if (part.startsWith('id: ')) expect(part.startsWith(`id: ${++ids}\n`)).toBe(true)
    }
    while (ids < 4_000) await take()
    await work
    expect([ids, warnings]).toEqual([4_000, []])
    await reader.cancel()
    // whoever has gone holds nobody up
    await until('it is noticed', async () => streams.count === 0)
    await outs[0]!.write(events)
  }, 30_000)

  test('has its place in each sign of life, and never one before what it has got', async () => {
    const { server, outs } = setUp({ signEveryMs: 20, longestMs: 300 }, () => ['/key'])
    const response = await fetch(new URL('/key', server.url))
    outs[0]!.at('a.7')
    await Bun.sleep(50)
    await outs[0]!.write([{ id: 'a.9', type: 'text', data: {} }])
    const parts = (await response.text()).split('\n\n')
    expect(parts.slice(0, 3)).toEqual(['retry: 1000', 'event: alive\ndata: {}', 'id: a.7\nevent: alive\ndata: {}'])
    const at = parts.indexOf('id: a.9\nevent: text\ndata: {}')
    expect(new Set(parts.slice(at + 1).filter(Boolean))).toEqual(new Set(['id: a.9\nevent: alive\ndata: {}']))
  })

  test('with a key that holds no more hears nothing more, whoever else has the same id', async () => {
    const { streams, server } = setUp({ signEveryMs: 20, lookEveryMs: 40 }, () => ['/key-1', '/mia'])
    const [one, two, mia] = await Promise.all(['/key-1', '/key-2', '/mia'].map((path) => fetch(new URL(path, server.url))))
    await two!.text()
    expect(streams.count).toBe(2)
    await Promise.all([one!.body!.cancel(), mia!.body!.cancel()])
  })

  test('has 500 of them at most, and takes none away from people', async () => {
    const { server, streams } = setUp()
    const sockets: Socket[] = []
    // `fetch` opens 256 at most
    const call = () => new Promise<string>((done) => {
      const socket = connect(server.port!, '127.0.0.1', () => socket.write('GET /key HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n'))
      sockets.push(socket)
      socket.once('data', (bytes) => done(String(bytes)))
    })
    // Windows lets some 200 wait at the door, so they come one group after the other
    const answers: string[] = []
    while (answers.length < 501) answers.push(...(await Promise.all(Array.from({ length: Math.min(100, 501 - answers.length) }, call))))
    const refused = answers.filter((answer) => !answer.startsWith('HTTP/1.1 200'))
    expect([refused.length, refused[0]!.startsWith('HTTP/1.1 429'), refused[0]!.includes('Follow all its runs with one')]).toEqual([1, true, true])
    expect((await fetch(new URL('/mia', server.url))).status).toBe(200)
    expect(streams.count).toBe(501)
    for (const socket of sockets) socket.destroy()
  })
})

test('an answer stays open for whoever asks for it by its type, in any letters and beside others', () => {
  const wants = (accept?: string) => wantsStream(new Request('http://127.0.0.1/', accept === undefined ? {} : { headers: { accept } }))
  expect([undefined, '', '*/*', 'application/json', 'text/event-stream', 'Text/Event-Stream; q=1', 'application/json, text/event-stream'].map(wants)).toEqual([false, false, false, false, true, true, true])
})
