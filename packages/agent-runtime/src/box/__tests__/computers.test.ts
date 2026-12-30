/** Computers that stay open (SBX-4): what the service of the boxes promises about an act, over a real port and with a box that is none. */
import { afterEach, describe, expect, test } from 'bun:test'
import { type ComputerAsk, type ComputerCall, type Computers } from '../../contracts/index.ts'
import { ComputerKeeper, Lines, MOST_ANSWER, saidOf } from '../computers.ts'
import { BoxKeeper } from '../keeper.ts'
import { RemoteBoxes } from '../remote.ts'
import { serveBoxes } from '../service.ts'
import { type Behave, LIMITS, MadeUpMaker, until } from '../testing/index.ts'

const KEY = 'made-up-key-of-a-test-0123456789abcdef'
const open: Array<() => unknown> = []
afterEach(() => Promise.all(open.splice(0).map((close) => close())))

const PAGE = { address: 'https://shop.example.com/', title: 'Shop', text: 'Prices', controls: [{ kind: 'link', name: 'Next page' }], tabs: [{ title: 'Shop', address: 'https://shop.example.com/' }], here: 1 }
const answerTo = (key: string, more: object = {}) => ({ key, end: 'done', why: null, asks: null, page: PAGE, sight: null, focus: null, file: null, refused: [], notes: [], hadUnseen: false, saved: null, ...more })
const CALL: ComputerCall = { id: 'finance/run-1/step/1', sites: ['shop.example.com'], never: [], forms: [], free: [], language: null, saved: null, keepSeconds: 60 }
const PRESS: ComputerAsk = { do: 'press', on: 'Next page', by: 'agent' }

/** A program that counts how often each thing was pressed. */
interface Counting { pressed: string[]; begun: Array<{ task: unknown; saved: unknown }>; hold: Promise<void> | null; behave: Behave }
function counting(more: (line: { key: string; do: string; on?: string }) => object = () => ({})): Counting {
  const seen: Counting = {
    pressed: [], begun: [], hold: null,
    behave: ({ program }, box) => {
      box.say({ is: 'begun' })
      let isFirst = true
      box.onLine((text) => {
        const line = JSON.parse(text) as { key: string; do: string; on?: string; saved?: unknown }
        if (isFirst) {
          isFirst = false
          seen.begun.push({ task: JSON.parse(program), saved: line.saved })
          return box.say({ is: 'output', of: 'out' }, '{"key":"begin"}\n')
        }
        if (line.on === 'Break') return box.die()
        seen.pressed.push(line.on ?? line.do)
        const say = () => {
          // in pieces, as a line comes
          const said = `${JSON.stringify(answerTo(line.key, more(line)))}\n`
          box.say({ is: 'output', of: 'out' }, said.slice(0, 20))
          box.say({ is: 'output', of: 'out' }, said.slice(20))
        }
        if (seen.hold) void seen.hold.then(say)
        else say()
      })
    },
  }
  return seen
}

async function serviceOf(behave: Behave, { most = 2, waitMs = 200, way = 'gvisor' as 'gvisor' | 'container', seconds = 100 } = {}) {
  const maker = new MadeUpMaker(behave, way)
  const own = new MadeUpMaker()
  const limits = { ...LIMITS, seconds }
  const lines: object[] = []
  const log = { info: (event: string, details: object) => void lines.push({ event, ...details }), warn: () => {} }
  const keeperOf = (of: MadeUpMaker, runs: 'programs' | 'computer') => new BoxKeeper({ maker: of, runs, clock: { now: () => new Date('2026-12-28T10:00:00Z') }, limits: runs === 'computer' ? limits : LIMITS, most, warm: 0, waitMs, againMs: 20, log })
  const [keeper, boxes] = [keeperOf(own, 'programs'), keeperOf(maker, 'computer')]
  const service = serveBoxes({ keeper, computers: { boxes, keeper: new ComputerKeeper({ boxes, limits, log }) }, key: KEY, listen: { host: '127.0.0.1', port: 0 }, onError: (error) => console.error(error) })
  open.push(service.stop)
  for (const one of [keeper, boxes]) {
    one.start()
    await until(() => one.state.way !== null)
  }
  const remote = new RemoteBoxes({ address: service.url, key: KEY })
  return { maker, remote, computers: remote.computers, service, lines }
}
const pageOf = async (computers: Computers, key: string, ask: ComputerAsk = PRESS, id = CALL.id) => {
  const said = await computers.act(id, key, ask)
  return said.kind === 'said' ? said.page.title : said.kind
}

describe('a computer that stays open', () => {
  test('is begun once, gets one act after the other, and is ended', async () => {
    const seen = counting()
    const { computers, maker, remote } = await serviceOf(seen.behave)
    expect(await computers.open(CALL)).toMatchObject({ kind: 'open', isNew: true })
    expect(await computers.open(CALL)).toEqual({ kind: 'open', isNew: false, startMs: 0 })
    expect(await computers.act(CALL.id, 'a', PRESS)).toEqual({ kind: 'said', ...answerTo('a') } as never)
    expect(await pageOf(computers, 'b', { do: 'look', by: 'agent' })).toBe('Shop')
    expect(seen.pressed).toEqual(['Next page', 'look'])
    expect(seen.begun).toEqual([{ task: { sites: ['shop.example.com'], never: [], forms: [], free: [], language: null }, saved: null }])
    expect(await remote.state()).toMatchObject({ browser: null, computers: { way: 'gvisor', atWork: 1, most: 2, limits: { seconds: 100 } } })
    await computers.close(CALL.id)
    await computers.close(CALL.id)
    await until(() => maker.open.size === 0)
    expect(await computers.act(CALL.id, 'c', PRESS)).toEqual({ kind: 'gone', why: 'There is no such computer any more.' })
    expect(await remote.state()).toMatchObject({ computers: { atWork: 0 } })
  })

  test('an act with the same key is done once, also when somebody asks again while it is done, or went away in the middle', async () => {
    const seen = counting()
    const { computers } = await serviceOf(seen.behave)
    await computers.open(CALL)
    const { promise, resolve } = Promise.withResolvers<void>()
    seen.hold = promise
    const gone = new AbortController()
    const first = computers.act(CALL.id, 'order', { ...PRESS, on: 'Order' } as ComputerAsk, gone.signal)
    await until(() => seen.pressed.length === 1)
    gone.abort(new Error('killed'))
    expect(await first.catch((error: Error) => error.message)).toBe('killed')
    const [again, other] = [pageOf(computers, 'order', { ...PRESS, on: 'Order' } as ComputerAsk), pageOf(computers, 'order', { ...PRESS, on: 'Order' } as ComputerAsk)]
    await Bun.sleep(30)
    resolve()
    expect(await Promise.all([again, other])).toEqual(['Shop', 'Shop'])
    expect(await pageOf(computers, 'order')).toBe('Shop')
    expect(seen.pressed).toEqual(['Order'])
  })

  test('acts that come together are done one after the other', async () => {
    let atOnce = 0
    let most = 0
    const { computers } = await serviceOf((call, box) => {
      box.say({ is: 'begun' })
      let isFirst = true
      box.onLine((text) => {
        const { key } = JSON.parse(text) as { key: string }
        if (isFirst) {
          isFirst = false
          return box.say({ is: 'output', of: 'out' }, '{"key":"begin"}\n')
        }
        most = Math.max(most, ++atOnce)
        setTimeout(() => {
          atOnce--
          box.say({ is: 'output', of: 'out' }, `${JSON.stringify(answerTo(key))}\n`)
        }, 5)
      })
    })
    await computers.open(CALL)
    expect(await Promise.all(['a', 'b', 'c', 'd'].map((key) => pageOf(computers, key)))).toEqual(['Shop', 'Shop', 'Shop', 'Shop'])
    expect(most).toBe(1)
  })

  test('one that ends in the middle is gone, and another one begins with what was saved', async () => {
    const seen = counting(() => ({ saved: { v: 1, here: 0 } }))
    const { computers, maker } = await serviceOf(seen.behave)
    await computers.open(CALL)
    const said = await computers.act(CALL.id, 'a', PRESS)
    expect(await computers.act(CALL.id, 'b', { ...PRESS, on: 'Break' } as ComputerAsk)).toEqual({ kind: 'gone', why: 'The browser of the computer ended.' })
    expect(await computers.act(CALL.id, 'c', PRESS)).toMatchObject({ kind: 'gone' })
    const saved = said.kind === 'said' ? said.saved : null
    expect(saved).toBe('{"v":1,"here":0}')
    expect(await computers.open({ ...CALL, id: 'finance/run-1/step/2', saved })).toMatchObject({ kind: 'open', isNew: true })
    expect(seen.begun[1]!.saved).toEqual({ v: 1, here: 0 })
    await until(() => maker.open.size === 1)
  })

  test('nobody comes for so long: it is ended. Each act begins the time again', async () => {
    const seen = counting()
    const { computers, maker } = await serviceOf(seen.behave)
    await computers.open({ ...CALL, keepSeconds: 0.25 })
    for (let i = 0; i < 4; i++) {
      await Bun.sleep(100)
      expect(await pageOf(computers, `a${i}`)).toBe('Shop')
    }
    await until(() => maker.open.size === 0)
    expect(await pageOf(computers, 'z')).toBe('gone')
  })

  test('its own time is over, whoever comes', async () => {
    const seen = counting()
    // the grace of a box is three seconds
    const { computers, maker } = await serviceOf(seen.behave, { seconds: 0.01 })
    await computers.open(CALL)
    expect(maker.open.size).toBe(1)
    await until(() => maker.open.size === 0, 5000)
    expect(await pageOf(computers, 'z')).toBe('gone')
  }, 10_000)

  test('there are only so many: one more is told so, and gets its place when one ends', async () => {
    const seen = counting()
    const { computers } = await serviceOf(seen.behave, { most: 1 })
    await computers.open(CALL)
    expect(await computers.open({ ...CALL, id: 'other' })).toEqual({ kind: 'refused', code: 'busy', message: 'All boxes are at work, and none became free in time.' })
    const waits = computers.open({ ...CALL, id: 'other' })
    await computers.close(CALL.id)
    expect(await waits).toMatchObject({ kind: 'open', isNew: true })
  })

  test('what is no answer ends it, and the log says where it was wrong and nothing that stood there: another key, no JSON, a word that is missing', async () => {
    const SECRET = 'MARKER-from-the-page'
    const wrong = { ...answerTo('a'), page: { address: 'https://shop.example.test/', title: { is: SECRET }, text: SECRET, controls: [], tabs: [], here: 0 } }
    for (const [line, why] of [[JSON.stringify(answerTo('other')), 'the answer to another act'], [SECRET, 'no JSON'], [JSON.stringify({ ...answerTo('a'), page: undefined }), 'page: invalid_type'], [JSON.stringify(wrong), 'page.title: invalid_type']] as const) {
      const { computers, lines } = await serviceOf((_, box) => {
        box.say({ is: 'begun' })
        let isFirst = true
        box.onLine(() => {
          box.say({ is: 'output', of: 'out' }, isFirst ? '{"key":"begin"}\n' : `${line}\n`)
          isFirst = false
        })
      })
      await computers.open(CALL)
      expect(await computers.act(CALL.id, 'a', PRESS)).toEqual({ kind: 'gone', why: 'The program in the box gave an answer that nobody here can read.', isUnclear: true })
      expect(lines.filter((said) => 'event' in said && said.event === 'computer_unclear')).toEqual([{ event: 'computer_unclear', computer: CALL.id, why }])
      expect(JSON.stringify(lines)).not.toContain(SECRET)
    }
  })

  test('walls that are too weak, a site that is none, a browser that does not begin, and a service without computers', async () => {
    const seen = counting()
    expect(await (await serviceOf(seen.behave, { way: 'container' })).computers.open(CALL)).toMatchObject({ kind: 'refused', code: 'too_weak', message: expect.stringContaining('what a page of the web brings along') })
    const { computers, service } = await serviceOf((_, box) => (box.say({ is: 'begun' }), box.die()))
    expect(await computers.open({ ...CALL, sites: ['https://shop'] })).toMatchObject({ kind: 'refused', code: 'bad_call' })
    expect(await computers.open(CALL)).toEqual({ kind: 'refused', code: 'no_box', message: 'The browser of the computer did not begin.' })
    expect(await computers.act(CALL.id, 'a', PRESS)).toMatchObject({ kind: 'gone' })
    expect(await new RemoteBoxes({ address: service.url, key: 'another-key' }).computers.open(CALL)).toMatchObject({ kind: 'refused', code: 'no_box', message: expect.stringContaining('key') })
    expect((await fetch(`${service.url}/v1/computers/act`, { method: 'POST', headers: { authorization: `Bearer ${KEY}` }, body: '{"id":"a","key":"b","ask":{"do":"everything","by":"agent"}}' })).status).toBe(400)
    await service.stop()
    expect(await computers.open(CALL)).toMatchObject({ kind: 'refused', code: 'no_box', message: 'The service of the sealed boxes does not answer.' })
    // it may be back in a moment, and then the same key gives the answer
    expect(await computers.act(CALL.id, 'a', PRESS)).toMatchObject({ kind: 'away' })
  })

  test('the end of the service ends every computer', async () => {
    const seen = counting()
    const { computers, maker, service } = await serviceOf(seen.behave)
    await computers.open(CALL)
    await computers.open({ ...CALL, id: 'other' })
    await service.stop()
    expect(maker.open.size).toBe(0)
  })
})

describe('the lines of a computer', () => {
  test('come in pieces, and none is longer than an answer', () => {
    const lines = new Lines()
    expect(lines.push(Buffer.from('ab'))).toEqual([])
    expect(lines.push(Buffer.from('c\nd\n\ne'))).toEqual(['abc', 'd', ''])
    expect(lines.push(Buffer.from('f\n'))).toEqual(['ef'])
    expect(lines.push(new Uint8Array(MOST_ANSWER))).toEqual([])
    expect(lines.push(Buffer.from('x'))).toBeNull()
  })

  test('a picture and a file come as bytes', () => {
    const said = saidOf(JSON.stringify(answerTo('a', { file: { name: 'a.csv', bytes: 'YTti' }, sight: { png: 'AAEC', width: 1280, height: 800, mark: { x: 1, y: 2, w: 3, h: 4 }, words: [{ text: 'Prices', x: 1, y: 1, w: 9, h: 9 }], isCut: false } })))!
    expect(said.file).toEqual({ name: 'a.csv', bytes: new Uint8Array(Buffer.from('a;b')) })
    expect(said.sight).toEqual({ picture: Uint8Array.from([0, 1, 2]), width: 1280, height: 800, mark: { x: 1, y: 2, w: 3, h: 4 }, words: [{ text: 'Prices', x: 1, y: 1, w: 9, h: 9 }], isCut: false })
    expect(saidOf('{"key":"begin"}')).toBeNull()
  })
})
