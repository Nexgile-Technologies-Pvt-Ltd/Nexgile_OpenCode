/** The service and the Runtime's side of it, over a real port. */
import { afterEach, describe, expect, test } from 'bun:test'
import { frameOf } from '../frames.ts'
import { BoxKeeper } from '../keeper.ts'
import { RemoteBoxes } from '../remote.ts'
import { FRAMES, serveBoxes } from '../service.ts'
import { callOf, LIMITS, MadeUpMaker, prints, until } from '../testing/index.ts'

const KEY = 'made-up-key-of-a-test-0123456789abcdef'
const open: Array<() => unknown> = []
afterEach(() => Promise.all(open.splice(0).map((close) => close())))

async function serviceOf(maker: MadeUpMaker, withBrowser?: MadeUpMaker) {
  const errors: unknown[] = []
  const keeperOf = (of: MadeUpMaker, runs: 'programs' | 'browser') => new BoxKeeper({ maker: of, runs, clock: { now: () => new Date('2026-12-28T10:00:00Z') }, limits: LIMITS, most: runs === 'browser' ? 1 : 2, warm: 0, waitMs: 1000, againMs: 20, log: { info: () => {}, warn: () => {} } })
  const keeper = keeperOf(maker, 'programs')
  const browser = withBrowser && keeperOf(withBrowser, 'browser')
  const service = serveBoxes({ keeper, ...(browser && { browser }), key: KEY, listen: { host: '127.0.0.1', port: 0 }, onError: (error) => errors.push(error) })
  open.push(service.stop)
  for (const one of [keeper, ...(browser ? [browser] : [])]) {
    one.start()
    await until(() => one.state.way !== null)
  }
  return { ...service, keeper, errors }
}
/** Something that answers in the place of the service. */
function madeUp(answer: (request: Request) => Response | Promise<Response>): RemoteBoxes {
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: answer })
  open.push(() => server.stop(true))
  return new RemoteBoxes({ address: `http://127.0.0.1:${server.port}`, key: KEY })
}

describe('the service of the boxes', () => {
  test('a call goes there and its end comes back, with files that are no text', async () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, at) => at)
    const { url } = await serviceOf(
      new MadeUpMaker(({ files, program }, { say }) => {
        say({ is: 'begun' })
        say({ is: 'output', of: 'out' }, `${program} ä€`)
        say({ is: 'output', of: 'err' }, 'careful')
        say({ is: 'file', name: 'back/same' }, files.get('there'))
        say({ is: 'file', name: 'empty' })
        say({ is: 'ended', code: 3, signal: null, broke: null })
      }),
    )
    const boxes = new RemoteBoxes({ address: url, key: KEY })
    const end = await boxes.run(callOf('print', { files: [{ name: 'there', bytes }] }))
    expect(end).toEqual({ kind: 'ended', code: 3, signal: null, output: 'print ä€', errors: 'careful', files: [{ name: 'back/same', bytes }, { name: 'empty', bytes: new Uint8Array(0) }], times: { waitedMs: expect.any(Number), startMs: expect.any(Number), tookMs: expect.any(Number) } })
    expect(await boxes.run(callOf('x', { limits: { ...LIMITS, files: 1 }, files: [{ name: 'there', bytes }] }))).toMatchObject({ kind: 'broke_off', limit: 'files', output: 'x ä€', errors: 'careful' })
    expect(await boxes.run(callOf('x', { files: [{ name: '../there', bytes }] }))).toMatchObject({ kind: 'refused', code: 'bad_call' })
  })

  test('says how it is', async () => {
    const maker = new MadeUpMaker()
    const { url, keeper } = await serviceOf(maker)
    const boxes = new RemoteBoxes({ address: url, key: KEY })
    expect(await boxes.state()).toEqual({ ...keeper.state, browser: null, computers: null, benches: null, readers: null })
    expect(await boxes.state()).toMatchObject({ way: 'gvisor', why: null, atWork: 0, most: 2, triedAt: '2026-12-28T10:00:00.000Z' })
    maker.broken = 'Docker does not answer.'
    expect(await boxes.run(callOf('x'))).toEqual({ kind: 'refused', code: 'no_box', message: 'Docker does not answer.' })
    expect(await boxes.state()).toMatchObject({ way: null, why: 'Docker does not answer.' })
  })

  test('a browser has boxes of its own, and where there are none, it says so', async () => {
    const [maker, withBrowser] = [new MadeUpMaker(), new MadeUpMaker(({ program, ...more }, box) => prints({ ...more, program: `seen ${program}` }, box))]
    const boxes = new RemoteBoxes({ address: (await serviceOf(maker, withBrowser)).url, key: KEY })
    const call = callOf('{"address":"https://shop.example.com/"}', { language: 'browser', writtenBy: 'agent', sites: ['*.example.com'], never: ['old.example.com'] })
    expect(await boxes.run(call)).toMatchObject({ kind: 'ended', output: 'seen {"address":"https://shop.example.com/"}' })
    expect([maker.made.length, withBrowser.made.length]).toEqual([1, 2])
    expect(await boxes.run(callOf('print'))).toMatchObject({ kind: 'ended', output: 'print' })
    expect([maker.made.length, withBrowser.made.length]).toEqual([2, 2])
    expect(await boxes.state()).toMatchObject({ way: 'gvisor', most: 2, browser: { way: 'gvisor', why: null, most: 1, limits: LIMITS } })
    const without = new RemoteBoxes({ address: (await serviceOf(maker)).url, key: KEY })
    expect(await without.run(call)).toEqual({ kind: 'refused', code: 'no_box', message: 'The service of the sealed boxes has no box with a browser here.' })
  })

  test('while the key is changed, the one before counts as well, and no other', async () => {
    const { keeper, url } = await serviceOf(new MadeUpMaker())
    const both = serveBoxes({ keeper, key: 'new-key-of-a-test', oldKey: KEY, listen: { host: '127.0.0.1', port: 0 }, onError: () => {} })
    open.push(both.stop)
    const comesIn = async (address: string, key: string) => (await new RemoteBoxes({ address, key }).state()) !== null
    expect(await Promise.all(['new-key-of-a-test', KEY, 'null', '', 'another-key'].map((key) => comesIn(both.url, key)))).toEqual([true, true, false, false, false])
    // without one before, nothing else counts: also not the word for nothing
    expect(await Promise.all([KEY, 'null', 'undefined', ''].map((key) => comesIn(url, key)))).toEqual([true, false, false, false])
  })

  test('nobody comes in without its key', async () => {
    const { url } = await serviceOf(new MadeUpMaker())
    for (const [path, method] of [['/v1/state', 'GET'], ['/v1/run', 'POST'], ['/nothing', 'GET']] as const) {
      for (const authorization of [undefined, 'Bearer ', `Bearer ${KEY}x`, KEY, `Basic ${btoa(KEY)}`]) expect([path, (await fetch(url + path, { method, headers: authorization === undefined ? {} : { authorization } })).status]).toEqual([path, 401])
    }
    expect(await (await fetch(`${url}/health/live`)).text()).toBe('ok')
    const wrong = new RemoteBoxes({ address: url, key: 'another-key' })
    expect([await wrong.state(), await wrong.look()]).toEqual([null, { state: null, why: 'The service of the sealed boxes does not take the key of this Runtime.' }])
    expect(await wrong.run(callOf('x'))).toMatchObject({ kind: 'refused', code: 'no_box', message: 'The service of the sealed boxes does not take the key of this Runtime.' })
  })

  test('refuses what is no call, and says nothing of what it was', async () => {
    const { url, errors } = await serviceOf(new MadeUpMaker())
    const headers = { authorization: `Bearer ${KEY}`, 'content-type': FRAMES }
    const post = async (body: Uint8Array | string) => {
      const response = await fetch(`${url}/v1/run`, { method: 'POST', headers, body: body as string })
      return [response.status, await response.text()]
    }
    const refused = [400, '{"error":"This is no call for a box."}']
    const head = { do: 'call', language: 'python', sites: [], limits: LIMITS, writtenBy: 'people' }
    for (const body of ['', 'secret words', frameOf({ do: 'file', name: 'a' }), frameOf({ ...head, writtenBy: 'nobody' }), frameOf({ ...head, limits: { ...LIMITS, seconds: -1 } }), Buffer.concat([frameOf(head), frameOf({ do: 'run' })])]) expect(await post(body)).toEqual(refused)
    // it says no before it has read all of it. A computer with Windows then drops the answer when the rest still comes, so there the line may just be cut
    const tooLong = await post(new Uint8Array(20_000_000)).catch((err: unknown) => [(err as NodeJS.ErrnoException).code])
    expect(process.platform === 'win32' ? [413, 'ECONNRESET'] : [413]).toContain(tooLong[0] as never)
    expect((await fetch(`${url}/v1/run`, { headers })).status).toBe(404)
    expect(errors).toEqual([])
  })

  test('who asked goes away: the box ends', async () => {
    const maker = new MadeUpMaker((_, { say }) => say({ is: 'begun' }))
    const { url, keeper } = await serviceOf(maker)
    const gone = new AbortController()
    const running = new RemoteBoxes({ address: url, key: KEY }).run(callOf('x'), gone.signal)
    await until(() => keeper.state.atWork === 1 && maker.open.size === 1)
    gone.abort(new Error('stopped'))
    await expect(running).rejects.toThrow('stopped')
    await until(() => maker.open.size === 0 && keeper.state.atWork === 0)
    maker.behave = prints
    expect(await new RemoteBoxes({ address: url, key: KEY }).run(callOf('x'))).toMatchObject({ kind: 'ended' })
  })

  test('its end in the middle of a call is a lost call, and a service that is not there has begun nothing', async () => {
    const maker = new MadeUpMaker((_, { say }) => say({ is: 'begun' }))
    const { url, keeper, stop } = await serviceOf(maker)
    const boxes = new RemoteBoxes({ address: url, key: KEY })
    const running = boxes.run(callOf('x'))
    await until(() => keeper.state.atWork === 1 && maker.open.size === 1)
    await stop()
    expect((await running).kind).toBe('lost')
    expect(await boxes.run(callOf('x'))).toMatchObject({ kind: 'refused', code: 'no_box', message: 'The service of the sealed boxes does not answer.' })
    expect([await boxes.state(), await boxes.look()]).toEqual([null, { state: null, why: null }])
  })
})

describe('a service that lies', () => {
  const end = (more: object = {}) => frameOf({ is: 'end', end: { kind: 'ended', code: 0, signal: null, files: [], times: { waitedMs: 0, startMs: 1, tookMs: 1 }, ...more } })
  const NO_SENSE = { kind: 'lost', message: 'The service of the sealed boxes gave no answer that makes sense.' }
  test.each<[string, () => Uint8Array | string]>([
    ['no frame', () => '<html>'],
    ['no end', () => frameOf({ is: 'output', of: 'output' }, Buffer.from('x'))],
    ['an end that nobody knows', () => end({ kind: 'approved' })],
    ['a file out of the folder', () => Buffer.concat([frameOf({ is: 'file', name: '../../x' }, Buffer.from('x')), end()])],
    ['more files than it may', () => Buffer.concat([...[1, 2, 3, 4].map((name) => frameOf({ is: 'file', name: `${name}` })), end()])],
    ['times that are none', () => end({ times: { waitedMs: 'long', startMs: 1, tookMs: 1 } })],
    ['more than fits', () => new Uint8Array(6_000_000)],
  ])('%s', async (_, body) => {
    expect(await madeUp(() => new Response(body() as string)).run(callOf('x'))).toMatchObject(NO_SENSE)
  })

  test('a mistake of it, another version, and a page of a proxy', async () => {
    expect(await madeUp(() => new Response('', { status: 500 })).run(callOf('x'))).toMatchObject({ kind: 'refused', code: 'no_box' })
    expect(await madeUp(() => new Response('', { status: 400 })).run(callOf('x'))).toMatchObject({ kind: 'refused', code: 'bad_call' })
    // one of before the browser says nothing about it
    const { browser: _, ...older } = (await new RemoteBoxes({ address: (await serviceOf(new MadeUpMaker())).url, key: KEY }).state())!
    expect(await madeUp(() => Response.json(older)).state()).toEqual({ ...older, browser: null })
    expect(await madeUp(() => Response.json({ ...older, browser: { way: 'gvisor' } })).state()).toBeNull()
    for (const answer of [new Response('<html>'), Response.json({ way: 'gvisor' }), Response.json({ way: 'none' })]) {
      const odd = madeUp(() => answer.clone() as Response)
      expect([await odd.state(), await odd.look()]).toEqual([null, { state: null, why: 'The service of the sealed boxes gave no answer that makes sense. Is it of the same version as this Runtime?' }])
    }
    expect(await madeUp(() => new Response('', { status: 502 })).look()).toEqual({ state: null, why: 'The service of the sealed boxes has a mistake (502).' })
  })
})
