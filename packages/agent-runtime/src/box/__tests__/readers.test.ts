/** Browsers that read pages (KNW-3): what the service of the boxes promises about them, over a real port and with a box that is none. */
import { afterEach, describe, expect, test } from 'bun:test'
import type { BoxCall, PageBegin, PageReaders, ReaderCall } from '../../contracts/index.ts'
import { BoxKeeper } from '../keeper.ts'
import { ReaderKeeper, readerSaid } from '../readers.ts'
import { RemoteBoxes } from '../remote.ts'
import { serveBoxes } from '../service.ts'
import { type Behave, LIMITS, MadeUpMaker, until } from '../testing/index.ts'

const KEY = 'made-up-key-of-a-test-0123456789abcdef'
const open: Array<() => unknown> = []
afterEach(() => Promise.all(open.splice(0).map((close) => close())))

const CALL: ReaderCall = { id: 'finance/help/source/1', language: 'de-DE', agent: 'nexgile-agent-runtime/1.0', keepSeconds: 60 }
const BEGIN: PageBegin = { do: 'begin', address: 'https://help.example.com/', document: { status: 200, headers: { 'content-type': 'text/html' }, bytes: 'PGh0bWw+' }, waitsFor: null, most: 100, withPicture: false, pauseMs: 200 }
const END = { how: 'read', html: '<p>Hello</p>', address: 'https://help.example.com/', tookMs: 12, words: 1, isWhole: true, asksToSignIn: false, picture: null }

interface Asked { key: string; page: string; do: string; [name: string]: unknown }
/** A program that answers as `answer` says. Null: it says nothing. */
function program(answer: (ask: Asked, die: () => void) => object | string | null): { behave: Behave; asked: Asked[]; begun: unknown[] } {
  const seen = {
    asked: [] as Asked[], begun: [] as unknown[],
    behave: ((call, box) => {
      seen.begun.push(JSON.parse(call.program))
      box.say({ is: 'begun' })
      box.say({ is: 'output', of: 'out' }, '{"key":"begin"}\n')
      box.onLine((text) => {
        const ask = JSON.parse(text) as Asked
        seen.asked.push(ask)
        const said = answer(ask, () => box.die())
        if (said === null) return
        const line = typeof said === 'string' ? said : `${JSON.stringify({ key: ask.key, wants: [], end: null, ...said })}\n`
        box.say({ is: 'output', of: 'out' }, line.slice(0, 15))
        box.say({ is: 'output', of: 'out' }, line.slice(15))
      })
    }) as Behave,
  }
  return seen
}

async function serviceOf(behave: Behave, { most = 2, hasReaders = true } = {}) {
  const maker = new MadeUpMaker(behave, 'gvisor')
  const held: BoxCall[] = []
  const log = { info: () => {}, warn: () => {} }
  const keeperOf = (of: MadeUpMaker, runs: 'programs' | 'reader') => new BoxKeeper({ maker: of, runs, clock: { now: () => new Date('2026-12-30T10:00:00Z') }, limits: LIMITS, most, warm: 0, waitMs: 200, againMs: 20, log })
  const [keeper, boxes] = [keeperOf(new MadeUpMaker(), 'programs'), keeperOf(maker, 'reader')]
  const service = serveBoxes({ keeper, ...(hasReaders && { readers: { boxes, keeper: new ReaderKeeper({ boxes: { state: boxes.state, hold: (call, options) => (held.push(call), boxes.hold(call, options)) }, limits: LIMITS, log }) } }), key: KEY, listen: { host: '127.0.0.1', port: 0 }, onError: (error) => console.error(error) })
  open.push(service.stop)
  for (const one of [keeper, boxes]) {
    one.start()
    await until(() => one.state.way !== null)
  }
  const remote = new RemoteBoxes({ address: service.url, key: KEY })
  return { maker, remote, readers: remote.readers as PageReaders, service, held }
}

describe('a browser that reads pages', () => {
  test('is begun once without a way to anywhere, answers several pages at the same time by their keys, and is ended', async () => {
    const { behave, asked, begun } = program((ask) => (ask.do === 'next' ? { wants: [{ number: 1, kind: 'script', address: `https://help.example.com/${ask.page}.js`, method: 'GET', headers: {}, body: null }] } : ask.do === 'begin' ? { end: END } : {}))
    const { readers, remote, maker, held } = await serviceOf(behave)
    expect(await Promise.all([readers.open(CALL), readers.open(CALL)])).toMatchObject([{ kind: 'open', seconds: LIMITS.seconds }, { kind: 'open' }])
    expect(begun).toEqual([{ language: 'de-DE', agent: 'nexgile-agent-runtime/1.0', lanes: 2, memory: 640 * 1024 * 1024 }])
    expect(held).toMatchObject([{ language: 'reader', sites: [], files: [] }])
    const said = await Promise.all([readers.ask(CALL.id, 'a', BEGIN), ...['b', 'c'].map((page) => readers.ask(CALL.id, page, { do: 'next', ms: 10 }))])
    expect(said[0]).toEqual({ kind: 'said', wants: [], end: END } as never)
    expect(said.slice(1).map((one) => one.kind === 'said' && one.wants[0]!.address)).toEqual(['https://help.example.com/b.js', 'https://help.example.com/c.js'])
    expect(asked.find((one) => one.page === 'a')).toMatchObject({ do: 'begin', page: 'a', address: BEGIN.address })
    expect(new Set(asked.map(({ key }) => key)).size).toBe(3)
    expect(await remote.state()).toMatchObject({ readers: { way: 'gvisor', atWork: 1, most: 2 }, computers: null })
    await readers.close(CALL.id)
    await readers.close(CALL.id)
    await until(() => maker.open.size === 0)
    expect(await readers.ask(CALL.id, 'a', { do: 'next', ms: 10 })).toMatchObject({ kind: 'gone' })
  })

  test('what dies answers "gone" to everybody who waits, and the next one has a number of its own', async () => {
    const { behave, begun } = program((ask, die) => (ask.page === 'bad' ? (die(), null) : ask.page === 'slow' ? null : {}))
    const { readers } = await serviceOf(behave)
    await readers.open(CALL)
    const slow = readers.ask(CALL.id, 'slow', { do: 'next', ms: 10 })
    expect(await readers.ask(CALL.id, 'bad', { do: 'next', ms: 10 })).toMatchObject({ kind: 'gone' })
    expect(await slow).toMatchObject({ kind: 'gone' })
    expect(await readers.open({ ...CALL, id: 'finance/help/source/2' })).toMatchObject({ kind: 'open' })
    expect(begun).toHaveLength(2)
  })

  test('says when there is no place, and when there is no such service', async () => {
    const { behave } = program(() => ({}))
    const { readers } = await serviceOf(behave, { most: 1 })
    await readers.open(CALL)
    expect(await readers.open({ ...CALL, id: 'other' })).toMatchObject({ kind: 'refused', code: 'busy' })
    const without = await serviceOf(behave, { hasReaders: false })
    expect(await without.readers.open(CALL)).toMatchObject({ kind: 'refused', code: 'no_box' })
    expect(await without.remote.state()).toMatchObject({ readers: null })
    await without.service.stop()
    expect(await without.readers.open(CALL)).toMatchObject({ kind: 'refused', code: 'no_box' })
    expect(await without.readers.ask(CALL.id, 'a', { do: 'next', ms: 10 })).toMatchObject({ kind: 'away' })
  })

  test('ends by itself when nobody asks for anything any more, and not while a page is read', async () => {
    const { behave } = program((ask) => (ask.page === 'slow' ? null : {}))
    const { readers, maker } = await serviceOf(behave)
    await readers.open({ ...CALL, keepSeconds: 0.05 })
    const over = new AbortController()
    const slow = readers.ask(CALL.id, 'slow', { do: 'next', ms: 10 }, over.signal).catch(() => 'stopped')
    await Bun.sleep(150)
    expect(maker.open.size).toBe(1)
    over.abort()
    expect(await slow).toBe('stopped')
    await until(() => maker.open.size === 0)
  })

  test('believes nothing that has another form: whatever stands in the box may have been written by a page', async () => {
    for (const line of ['', 'hello', '{}', '{"key":"1"}', '{"key":"1","wants":[{"number":1,"kind":"door","address":"","method":"GET","headers":{},"body":null}],"end":null}', '{"key":"1","wants":[],"end":{"how":"read"}}', JSON.stringify({ key: '1', wants: [], end: { ...END, picture: 'no picture' } })]) expect(readerSaid(line)).toBeNull()
    const { behave } = program((ask) => `{"key":"${ask.key}","wants":"all of it"}\n`)
    const { readers } = await serviceOf(behave)
    await readers.open(CALL)
    expect(await readers.ask(CALL.id, 'a', { do: 'next', ms: 10 })).toEqual({ kind: 'gone', why: 'The browser gave an answer that nobody here can read.' })
  })

  test('nobody without the key gets one', async () => {
    const { service } = await serviceOf(program(() => ({})).behave)
    for (const path of ['/v1/readers', '/v1/readers/ask', '/v1/readers/close']) expect((await fetch(`${service.url}${path}`, { method: 'POST', body: '{}' })).status).toBe(401)
    expect((await fetch(`${service.url}/v1/readers`, { method: 'POST', headers: { authorization: `Bearer ${KEY}` }, body: '{"id":1}' })).status).toBe(400)
  })
})
