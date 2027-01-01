import { afterEach, describe, expect, test } from 'bun:test'
import { getEventListeners } from 'node:events'
import { frameOf } from '../frames.ts'
import { BenchKeeper } from '../benches.ts'
import { BoxKeeper, type KeeperOptions } from '../keeper.ts'
import type { BoxCall, BoxEnd } from '../../contracts/boxes.ts'
import { type Behave, callOf, LIMITS, MadeUpMaker, prints, until } from '../testing/index.ts'

const keepers: BoxKeeper[] = []
afterEach(() => Promise.all(keepers.splice(0).map((keeper) => keeper.stop())))

const log: string[] = []
async function keeperOf(maker: MadeUpMaker, more: Partial<KeeperOptions> = {}, works = true): Promise<BoxKeeper> {
  log.length = 0
  const keeper = new BoxKeeper({ maker, clock: { now: () => new Date() }, limits: LIMITS, most: 2, warm: 0, waitMs: 1000, againMs: 20, log: { info: (event) => log.push(event), warn: (event, details) => log.push(`${event}: ${details.why ?? ''}`) }, ...more })
  keepers.push(keeper)
  keeper.start()
  if (works) await until(() => keeper.state.way !== null)
  return keeper
}
/** What one box did that behaves so. */
const endWith = async (behave: Behave, call: Partial<BoxCall> = {}): Promise<BoxEnd> => (await keeperOf(new MadeUpMaker(behave))).run(callOf('x', call))
const textOf = (end: BoxEnd) => ('output' in end ? end.output : `${end.kind}: ${end.message}`)

describe('one call', () => {
  test('a new box for each, and none is left', async () => {
    const maker = new MadeUpMaker(({ program, files, language }, box) => prints({ program: `${language} ${program} ${[...files].map(([name, bytes]) => `${name}=${bytes}`)}`, files, language, limits: LIMITS, authorities: null }, box))
    const keeper = await keeperOf(maker)
    const [first, second] = [await keeper.run(callOf('one', { files: [{ name: 'a.txt', bytes: Buffer.from('1') }, { name: 'empty', bytes: new Uint8Array(0) }] })), await keeper.run(callOf('two', { language: 'javascript' }))]
    expect([first, second].map(textOf)).toEqual(['python one a.txt=1,empty=', 'javascript two '])
    expect(first).toMatchObject({ kind: 'ended', code: 0, signal: null, errors: '', files: [] })
    // the first one was the trial
    expect(maker.made).toEqual(['box-1', 'box-2', 'box-3'])
    expect(maker.open.size).toBe(0)
  })

  test('files come out, in pieces and empty ones too', async () => {
    const end = await endWith((_, { say }) => {
      say({ is: 'begun' })
      say({ is: 'file', name: 'large' }, 'ab')
      say({ is: 'file', name: 'large' }, 'cd')
      say({ is: 'file', name: 'empty' })
      say({ is: 'ended', code: 0, signal: null, broke: null })
    })
    expect(end.kind === 'ended' && end.files.map(({ name, bytes }) => [name, Buffer.from(bytes).toString()])).toEqual([['large', 'abcd'], ['empty', '']])
  })

  test('its own error is no error of the box', async () => {
    const end = await endWith((_, { say }) => {
      say({ is: 'begun' })
      say({ is: 'output', of: 'err' }, 'line 3: no')
      say({ is: 'ended', code: 1, signal: null, broke: null })
    })
    expect(end).toMatchObject({ kind: 'ended', code: 1, errors: 'line 3: no' })
  })

  test('who asked goes away: the box ends at once, and its place is free', async () => {
    const maker = new MadeUpMaker((_, { say }) => say({ is: 'begun' }))
    const keeper = await keeperOf(maker, { most: 1 })
    const gone = new AbortController()
    const running = keeper.run(callOf('x'), gone.signal)
    await until(() => keeper.state.atWork === 1 && maker.open.size === 1)
    gone.abort(new Error('stopped'))
    await expect(running).rejects.toThrow('stopped')
    await until(() => maker.open.size === 0)
    maker.behave = prints
    expect(textOf(await keeper.run(callOf('next')))).toBe('next')
    await expect(keeper.run(callOf('x'), gone.signal)).rejects.toThrow('stopped')
  })
})

describe('a box that lies, hangs or dies', () => {
  const begun = frameOf({ is: 'begun' })
  test.each<[string, Behave]>([
    ['says something that is no frame', (_, { sayRaw }) => sayRaw(Buffer.concat([begun, Buffer.from('\xff\xff\xff\xffhello', 'latin1')]))],
    ['says what no box says', (_, { sayRaw, say }) => (sayRaw(begun), say({ is: 'approved', by: 'ida' }))],
    ['says that it ended with a word', (_, { sayRaw, say }) => (sayRaw(begun), say({ is: 'ended', code: 'fine', signal: null, broke: null }))],
    ['gives a file that leads out of the folder', (_, { sayRaw, say }) => (sayRaw(begun), say({ is: 'file', name: '../../etc/cron.d/x' }, 'x'), say({ is: 'ended', code: 0, signal: null, broke: null }))],
    ['dies in the middle', (_, { sayRaw, die }) => (sayRaw(begun), die())],
  ])('%s: the call is lost, and nothing of it is believed', async (_, behave) => {
    expect(await endWith(behave)).toMatchObject({ kind: 'lost', message: 'The box ended before the program was done.' })
  })

  test.each<[string, string, Behave]>([
    ['output', 'more output than it may', (_, { say }) => (say({ is: 'begun' }), say({ is: 'output', of: 'out' }, 'x'.repeat(600)), say({ is: 'output', of: 'err' }, 'x'.repeat(600)))],
    ['files', 'more files than it may', (_, { say }) => (say({ is: 'begun' }), [1, 2, 3, 4].forEach((name) => say({ is: 'file', name: `${name}` }, 'x')))],
    ['disk', 'larger files than it may', (_, { say }) => (say({ is: 'begun' }), [1, 2, 3].forEach(() => say({ is: 'file', name: 'a' }, 'x'.repeat(400_000))))],
  ])('%s: %s, and does not say so itself', async (limit, _, behave) => {
    expect(await endWith(behave)).toMatchObject({ kind: 'broke_off', limit })
  })

  test('hangs: it is ended from outside', async () => {
    const maker = new MadeUpMaker((_, { say }) => say({ is: 'begun' }))
    const keeper = await keeperOf(maker)
    expect(await keeper.run(callOf('x', { limits: { ...LIMITS, seconds: 0.05 } }))).toMatchObject({ kind: 'broke_off', limit: 'time' })
    expect(maker.open.size).toBe(0)
  }, 10_000)

  test('was ended by the machine for its memory', async () => {
    const maker = new MadeUpMaker((_, { say, die }) => (say({ is: 'begun' }), die()))
    const keeper = await keeperOf(maker)
    maker.outOfMemory = true
    expect(await keeper.run(callOf('x'))).toMatchObject({ kind: 'broke_off', limit: 'memory' })
  })

  test('died before the program began: another box takes the call, once', async () => {
    let deaths = 1
    const maker = new MadeUpMaker((call, box) => (deaths-- > 0 ? box.die() : prints(call, box)))
    const keeper = await keeperOf(maker)
    expect(textOf(await keeper.run(callOf('again')))).toBe('again')
    deaths = 5
    expect((await keeper.run(callOf('never'))).kind).toBe('lost')
    expect(deaths).toBe(3)
  })
})

describe('calls that are none', () => {
  test.each<[string, string, Partial<BoxCall>]>([
    ['too_large', 'a limit above that of the server', { limits: { ...LIMITS, memory: 2e8 } }],
    ['bad_call', 'a limit of nothing', { limits: { ...LIMITS, seconds: 0 } }],
    ['bad_call', 'no limit', { limits: { ...LIMITS, seconds: Number.NaN } }],
    ['too_large', 'a long program', { program: 'x'.repeat(300_000) }],
    ['too_large', 'files that do not fit', { files: [{ name: 'a', bytes: new Uint8Array(1_000_001) }] }],
    ['bad_call', 'a file out of the folder', { files: [{ name: '../a', bytes: new Uint8Array(1) }] }],
    ['bad_call', 'a file twice', { files: [{ name: 'a', bytes: new Uint8Array(1) }, { name: 'a', bytes: new Uint8Array(1) }] }],
    ['bad_call', 'another language', { language: 'bash' as 'python' }],
    ['bad_call', 'a site with a way in it', { sites: ['https://example.com/'] }],
  ])('%s: %s', async (code, _, call) => {
    const maker = new MadeUpMaker()
    const keeper = await keeperOf(maker)
    expect(await keeper.run(callOf('x', call))).toMatchObject({ kind: 'refused', code })
    expect(maker.made.length).toBe(1)
  })
})

describe('the walls', () => {
  test('code of an agent runs in gVisor alone', async () => {
    const maker = new MadeUpMaker(prints, 'container')
    const keeper = await keeperOf(maker)
    expect(await keeper.run(callOf('x', { writtenBy: 'agent' }))).toMatchObject({ kind: 'refused', code: 'too_weak' })
    expect(textOf(await keeper.run(callOf('x')))).toBe('x')
    expect(textOf(await (await keeperOf(new MadeUpMaker())).run(callOf('x', { writtenBy: 'agent' })))).toBe('x')
  })

  test('a hole that the trial finds: no code runs, and it says which one it is', async () => {
    const maker = new MadeUpMaker()
    maker.hole = '/var/run/docker.sock'
    const keeper = await keeperOf(maker, {}, false)
    await until(() => maker.trials > 0 && keeper.state.trials.length > 0 && keeper.state.why!.includes('hole'))
    expect(keeper.state).toMatchObject({ way: null, why: 'The walls of the box have a hole. From the inside it could reach or do: /var/run/docker.sock.' })
    expect(await keeper.run(callOf('x'))).toMatchObject({ kind: 'refused', code: 'no_box' })
    // the log says it too, although no box has ever worked here. Each reason stands there once, however often it looks again
    const tried = maker.trials
    await until(() => maker.trials > tried + 2)
    expect(log).toEqual(['boxes_do_not_work: The walls of the box have a hole. From the inside it could reach or do: /var/run/docker.sock.'])
    maker.hole = 'example.com'
    await until(() => keeper.state.why!.includes('example.com'))
    expect(log).toEqual([expect.any(String), 'boxes_do_not_work: The walls of the box have a hole. From the inside it could reach or do: example.com.'])
    maker.hole = null
    await until(() => keeper.state.way === 'gvisor')
    expect(textOf(await keeper.run(callOf('x')))).toBe('x')
  })

  test('something that is called gVisor and is not: no code runs', async () => {
    const maker = new MadeUpMaker()
    maker.kernel = 'Linux version 6.8.0'
    const keeper = await keeperOf(maker, {}, false)
    await until(() => keeper.state.why !== 'The boxes are tried out just now.')
    expect(keeper.state).toMatchObject({ way: null, why: 'The boxes are said to run in gVisor, and they do not.' })
  })

  test('the trial is made again each day', async () => {
    const maker = new MadeUpMaker()
    let now = Date.parse('2026-12-28T10:00:00Z')
    const keeper = await keeperOf(maker, { clock: { now: () => new Date(now) } })
    await Bun.sleep(80)
    expect(maker.trials).toBe(1)
    now += 86_400_000
    maker.hole = 'example.com'
    await until(() => keeper.state.way === null)
    expect(log.at(-1)).toContain('example.com')
  })

  test('without Docker, code is refused with the reason, and goes on when it is there again', async () => {
    const maker = new MadeUpMaker()
    maker.broken = 'Docker does not answer.'
    const keeper = await keeperOf(maker, {}, false)
    await until(() => keeper.state.why === 'Docker does not answer.')
    expect(await keeper.run(callOf('x'))).toEqual({ kind: 'refused', code: 'no_box', message: 'Docker does not answer.' })
    maker.broken = null
    await until(() => keeper.state.way !== null)
    // it goes away while it works
    maker.broken = 'Docker does not answer.'
    expect(await keeper.run(callOf('x'))).toMatchObject({ kind: 'refused', code: 'no_box' })
    expect(keeper.state.way).toBeNull()
  })

  test('looks for weeks and leaves nothing in the memory, and a stop ends the wait', async () => {
    const keeper = await keeperOf(new MadeUpMaker(), { againMs: 1 })
    await Bun.sleep(100)
    expect(getEventListeners(keeper['over'].signal, 'abort').length).toBeLessThan(3)
    const long = await keeperOf(new MadeUpMaker(), { againMs: 60_000 })
    await Bun.sleep(20)
    const from = performance.now()
    await long.stop()
    expect(performance.now() - from).toBeLessThan(1_000)
  })
})

describe('many calls', () => {
  test('so many at the same time, the others in their order, and whoever waits too long hears it', async () => {
    const go: Array<() => void> = []
    const began: string[] = []
    const maker = new MadeUpMaker(async (call, box) => {
      began.push(call.program)
      await new Promise<void>((resolve) => go.push(resolve))
      prints(call, box)
    })
    const keeper = await keeperOf(maker, { waitMs: 300 })
    const calls = ['1', '2', '3', '4'].map((name) => keeper.run(callOf(name, { limits: { ...LIMITS, seconds: 1 } })))
    await until(() => began.length === 2)
    expect(keeper.state).toMatchObject({ atWork: 2, most: 2, waiting: 2 })
    go.shift()!()
    await until(() => began.length === 3)
    expect(began).toEqual(['1', '2', '3'])
    // nobody ends, so the fourth gives up
    expect(await calls[3]).toMatchObject({ kind: 'refused', code: 'busy' })
    go.splice(0).forEach((next) => next())
    expect((await Promise.all(calls.slice(0, 3))).map(textOf)).toEqual(['1', '2', '3'])
    expect(keeper.state).toMatchObject({ atWork: 0, waiting: 0, startMs: expect.any(Number) })
    expect(maker.open.size).toBe(0)
  })

  test('who waits and goes away leaves the line', async () => {
    const maker = new MadeUpMaker((_, { say }) => say({ is: 'begun' }))
    const keeper = await keeperOf(maker, { most: 1 })
    const [first, second] = [new AbortController(), new AbortController()]
    const calls = [keeper.run(callOf('1'), first.signal), keeper.run(callOf('2'), second.signal)]
    await until(() => keeper.state.waiting === 1)
    second.abort(new Error('gone'))
    await expect(calls[1]).rejects.toThrow('gone')
    expect(keeper.state).toMatchObject({ atWork: 1, waiting: 0 })
    first.abort(new Error('gone'))
    await expect(calls[0]).rejects.toThrow('gone')
    expect(keeper.state.atWork).toBe(0)
  })

  test('warm boxes wait, each is used once, and one that died while it waited costs nobody a call', async () => {
    const maker = new MadeUpMaker()
    const keeper = await keeperOf(maker, { warm: 2 })
    await until(() => maker.open.size === 2)
    maker.startMs = 100
    const from = performance.now()
    expect(textOf(await keeper.run(callOf('fast')))).toBe('fast')
    expect(performance.now() - from).toBeLessThan(80)
    await until(() => maker.open.size === 2)
    expect(new Set(maker.made).size).toBe(maker.made.length)
    await keeper.stop()
    expect(maker.open.size).toBe(0)
  })

  test('at the end of the service nothing is left, and whoever still waits hears it', async () => {
    const maker = new MadeUpMaker((_, { say }) => say({ is: 'begun' }))
    maker.left = 3
    const keeper = await keeperOf(maker, { most: 1, warm: 1 })
    expect(log[0]).toBe('boxes_of_before_taken_away')
    const running = keeper.run(callOf('1'))
    await until(() => keeper.state.atWork === 1)
    await Bun.sleep(20)
    await keeper.stop()
    expect((await running).kind).toBe('lost')
    expect(await keeper.run(callOf('2'))).toMatchObject({ kind: 'refused', code: 'no_box' })
    expect(maker.open.size).toBe(0)
  })

  test('a box that is being made when the service ends, or when who asked goes away, is taken away too', async () => {
    const maker = new MadeUpMaker()
    const keeper = await keeperOf(maker)
    await until(() => maker.open.size === 0)
    maker.startMs = 60
    const before = maker.made.length
    const gone = new AbortController()
    const canceled = keeper.run(callOf('1'), gone.signal).catch((error: Error) => error.name)
    const running = keeper.run(callOf('2'))
    await until(() => keeper.state.atWork === 2)
    gone.abort()
    await keeper.stop()
    // both were made after that, and the end of the service waited for them
    expect(maker.made.length - before).toBe(2)
    expect(maker.open.size).toBe(0)
    expect(await canceled).toBe('AbortError')
    expect((await running).kind).toBe('refused')
  })
})

describe('boxes with a browser', () => {
  const call = (more: Partial<BoxCall> = {}) => callOf('{}', { language: 'browser', writtenBy: 'agent', sites: ['shop.example.com'], ...more })

  test('they run no program, and the others have no browser', async () => {
    const browser = await keeperOf(new MadeUpMaker(), { runs: 'browser' })
    expect(await browser.run(call())).toMatchObject({ kind: 'ended', output: '{}' })
    expect(await browser.run(callOf('print(1)'))).toEqual({ kind: 'refused', code: 'bad_call', message: 'This box has a browser, and runs no program.' })
    expect(await (await keeperOf(new MadeUpMaker())).run(call())).toEqual({ kind: 'refused', code: 'bad_call', message: 'There are boxes for Python and for JavaScript.' })
  })

  test('the lists of an area fit in, and a site without a name does not', async () => {
    const [browser, programs] = [await keeperOf(new MadeUpMaker(), { runs: 'browser' }), await keeperOf(new MadeUpMaker())]
    const many = (count: number) => Array.from({ length: count }, (_, at) => `s${at}.example.com`)
    expect(await browser.run(call({ sites: many(500), never: many(500) }))).toMatchObject({ kind: 'ended' })
    for (const wrong of [{ sites: many(500), never: many(501) }, { sites: ['*'] }, { never: ['https://shop.example.com'] }]) expect(await browser.run(call(wrong))).toMatchObject({ kind: 'refused', code: 'bad_call' })
    expect(await programs.run(callOf('x', { sites: many(500) }))).toMatchObject({ kind: 'refused', code: 'bad_call' })
  })

  test('without gVisor no page of the web is opened', async () => {
    expect(await (await keeperOf(new MadeUpMaker(prints, 'container'), { runs: 'browser' })).run(call())).toEqual({ kind: 'refused', code: 'too_weak', message: 'The walls of the boxes on this server are not strong enough for what a page of the web brings along. That needs gVisor.' })
  })

  test('only a call that may reach a site gets the authorities of the company', async () => {
    const keeper = await keeperOf(new MadeUpMaker(({ authorities, ...more }, box) => prints({ ...more, authorities, program: String(authorities) }, box)), { sites: { inside: [], authorities: 'PEM' } })
    expect(textOf(await keeper.run(callOf('x', { sites: ['shop.example.com'] })))).toBe('PEM')
    expect(textOf(await keeper.run(callOf('x')))).toBe('null')
  })
})

describe('boxes of workbenches', () => {
  const call = (more: Partial<BoxCall> = {}) => callOf('{}', { language: 'workbench', writtenBy: 'agent', ...more })
  const over = { output: () => {}, ended: () => {} }

  test('whatever asks for a workbench, a container without a kernel of its own is refused', async () => {
    const weak = await keeperOf(new MadeUpMaker(prints, 'container'), { runs: 'workbench' })
    const benches = new BenchKeeper({ boxes: weak, images: { general: 'general' }, limits: LIMITS, processors: 4, fetch: async () => new Response(null, { status: 404 }), log: { info: () => {} } })
    const asked = { id: 'one', image: 'general', sites: [], never: [], packages: [], repositories: [], author: null, limits: { memory: LIMITS.memory, disk: LIMITS.disk, processes: 5, processors: 1 }, keepSeconds: 60 } as const
    expect(await benches.open(asked)).toMatchObject({ kind: 'refused', code: 'too_weak' })
  })

  test('they need the kernel of gVisor, and run no single program', async () => {
    const weak = await keeperOf(new MadeUpMaker(prints, 'container'), { runs: 'workbench' })
    expect(await weak.hold(call(), over)).toEqual({ kind: 'refused', code: 'too_weak', message: 'The walls of the boxes on this server are not strong enough for the commands of an agent. That needs gVisor.' })
    const strong = await keeperOf(new MadeUpMaker(), { runs: 'workbench' })
    expect(await strong.hold(callOf('print(1)'), over)).toEqual({ kind: 'refused', code: 'bad_call', message: 'This box is a workbench, and runs no single program.' })
    expect(await strong.hold(call({ limits: { ...LIMITS, memory: LIMITS.memory + 1 } }), over)).toMatchObject({ kind: 'refused' })
    expect(await (await keeperOf(new MadeUpMaker())).run(call())).toMatchObject({ kind: 'refused', code: 'bad_call' })
  })

  test('each is made for its call: the image, the limits and the part of a processor go to the maker', async () => {
    const maker = new MadeUpMaker()
    const seen: unknown[] = []
    const make = maker.make.bind(maker)
    maker.make = (...given: unknown[]) => (seen.push(given[1]), make())
    const keeper = await keeperOf(maker, { runs: 'workbench' })
    seen.length = 0
    const limits = { ...LIMITS, memory: LIMITS.memory / 2 }
    const held = await keeper.hold(call({ limits, made: { image: 'registry.acme.test/node:1', processors: 0.5 } }), over)
    expect('kind' in held).toBe(false)
    expect(seen).toEqual([{ image: 'registry.acme.test/node:1', processors: 0.5, limits }])
  })

  test('what one wrote as errors comes into the log as its kind and its place, and never in its words', async () => {
    const lines: unknown[] = []
    const wrote = 'Gtk-Message: salaries-2027.xlsx is open\nTraceback (most recent call last):\n  File "/opt/nexgile/inside.py", line 412, in main\n    act(ask)\nKeyError: \'Jane Doe, 84,000\'\n'
    const keeper = await keeperOf(new MadeUpMaker((_, { say }) => {
      say({ is: 'begun' })
      say({ is: 'output', of: 'err' }, wrote)
      say({ is: 'ended', code: 1, signal: null, limit: null, files: [] })
    }), { runs: 'workbench', log: { info: () => {}, warn: (event, details) => lines.push({ event, ...details }) } })
    await keeper.hold(call(), over)
    await until(() => lines.length > 0)
    expect(lines).toEqual([{ event: 'workbench_said', box: expect.stringMatching(/^box-\d+$/), error: 'KeyError', at: 'inside.py:412', characters: wrote.length }])
  })
})
