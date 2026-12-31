/** Boxes in the machines of an E2B account, against a made-up one that takes and refuses what the real one does (infra/dev/fake-places/e2b.ts). */
import { afterEach, describe, expect, test } from 'bun:test'
import { type FakePlaces, PLACE_KEYS, startFakePlaces, TEMPLATES } from '../../../../../infra/dev/fake-places.ts'
import { CLOSED } from '../../../../../infra/dev/fake-places/machines.ts'
import { BoxKeeper } from '../../box/index.ts'
import type { KeeperOptions } from '../../box/keeper.ts'
import { callOf, until } from '../../box/testing/index.ts'
import type { BoxLimits } from '../../contracts/index.ts'
import { PlaceProblem } from '../ask.ts'
import { E2bApi, machinesAt } from '../e2b/api.ts'
import { E2bBoxes } from '../e2b/maker.ts'
import { MadeUpSessions } from '../testing/index.ts'

const LIMITS: BoxLimits = { seconds: 5, memory: 1e8, processes: 8, disk: 3_000_000, output: 100_000, files: 3 }
const [KEY, OTHER_KEY] = PLACE_KEYS.e2b

const over: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const end of over.splice(0).reverse()) await end()
})

interface World {
  places: FakePlaces
  api: E2bApi
  sessions: MadeUpSessions
  keeper: BoxKeeper
  said: Array<[string, Record<string, unknown>]>
}
function world({ template = TEMPLATES.box, key = KEY, seconds = LIMITS.seconds, address, begin = () => {}, ...options }: { template?: string; seconds?: number; key?: string; address?: (places: FakePlaces) => string; begin?: (places: FakePlaces) => void } & Partial<KeeperOptions> = {}): World {
  const places = startFakePlaces()
  begin(places)
  const api = new E2bApi({ fetch, address: address?.(places) ?? places.e2bUrl, key: async () => key })
  const sessions = new MadeUpSessions(api)
  const said: World['said'] = []
  const keeper = new BoxKeeper({
    maker: new E2bBoxes({ api, template, limits: { ...LIMITS, seconds }, sessions }), clock: { now: () => new Date('2026-12-31T10:00:00Z') }, limits: LIMITS, most: 4, warm: 0, waitMs: 2_000, againMs: 60_000,
    log: { info: (event, details) => void said.push([event, details]), warn: (event, details) => void said.push([event, details]) }, ...options,
  })
  over.push(() => places.close(), () => keeper.stop())
  keeper.start()
  return { places, api, sessions, keeper, said }
}
const ready = async (options?: Parameters<typeof world>[0]): Promise<World> => {
  const w = world(options)
  await w.keeper.tried
  expect(w.keeper.state).toMatchObject({ way: 'e2b', why: null })
  return w
}

describe('a box at E2B', () => {
  test('is tried from the inside first, and then a program runs in it with its files, as in an own one', async () => {
    const w = await ready()
    expect(w.places.machines.trials).toBe(1)
    expect(w.keeper.state.trials.length).toBeGreaterThan(10)
    const end = await w.keeper.run(callOf('print(open("in.txt").read() * 2)\nopen("out/ü.txt", "w").write("done")', { files: [{ name: 'in.txt', bytes: new TextEncoder().encode('ab') }, { name: 'out/there.txt', bytes: new Uint8Array(0) }], limits: LIMITS }))
    expect(end).toMatchObject({ kind: 'ended', code: 0, output: 'abab\n', errors: '', files: [{ name: 'out/ü.txt' }] })
    expect(end.kind === 'ended' && new TextDecoder().decode(end.files[0]!.bytes)).toBe('done')
    // each program has a machine of its own, and none is left
    await until(() => w.places.e2b.machines.size === 0)
    expect([w.places.e2b.made, w.places.e2b.ended, w.places.e2b.timedOut, w.sessions.open.size]).toEqual([2, 2, 0, 0])
  })

  test('is asked for without a way out, for its time alone, and by a name of its own', async () => {
    const w = await ready()
    const [made] = w.places.e2b.seen.filter(({ method, path }) => method === 'POST' && path === '/v2/sandboxes')
    const asked = JSON.parse(made!.body)
    expect(asked).toEqual({
      templateID: 'nexgile-box', timeout: LIMITS.seconds + 180, autoPause: false, allow_internet_access: false,
      network: { denyOut: ['0.0.0.0/0'], allowPublicTraffic: false, exposeLocalhostPorts: false }, metadata: { nexgile: expect.stringMatching(/^[0-9a-f-]{36}$/) },
    })
    expect(w.sessions.seconds).toEqual([LIMITS.seconds + 180])
    expect(JSON.stringify([w.places.e2b.seen, w.said])).not.toContain(KEY)
  })

  test('gets a large file in and gives a large one back, whole', async () => {
    const w = await ready()
    const bytes = new Uint8Array(2_500_000).map((_, at) => (at * 31) % 251)
    const end = await w.keeper.run(callOf('data = open("in.bin", "rb").read()\nopen("out.bin", "wb").write(data[::-1])', { files: [{ name: 'in.bin', bytes }], limits: LIMITS }))
    expect(end).toMatchObject({ kind: 'ended', code: 0 })
    expect(end.kind === 'ended' && Buffer.from(end.files[0]!.bytes).equals(Buffer.from(bytes).reverse())).toBe(true)
    // the pieces of a file came one after the other
    expect(w.places.e2b.inputs.every(({ byteLength }) => byteLength <= 1_100_000)).toBe(true)
  })

  test('that gives more than it may is broken off, and its machine is gone', async () => {
    const w = await ready()
    const end = await w.keeper.run(callOf('open("large.bin", "wb").write(b"x" * 4_000_000)', { limits: LIMITS }))
    expect(end).toMatchObject({ kind: 'broke_off', limit: 'disk' })
    await until(() => w.places.e2b.machines.size === 0)
  })

  test('that never ends is taken away with its machine', async () => {
    const w = await ready()
    const end = await w.keeper.run(callOf('import time\ntime.sleep(60)', { limits: { ...LIMITS, seconds: 1 } }))
    expect(end).toMatchObject({ kind: 'broke_off', limit: 'time' })
    await until(() => w.places.e2b.machines.size === 0)
    expect(w.sessions.open.size).toBe(0)
  }, 10_000)

  test('whose caller goes away is ended at once, also while the machine is only being made', async () => {
    const w = await ready()
    const stop = new AbortController()
    const running = w.keeper.run(callOf('import time\ntime.sleep(60)', { limits: LIMITS }), stop.signal)
    await until(() => w.places.machines.boxes.seen.length === 1)
    stop.abort(new Error('stopped by a person'))
    await expect(running).rejects.toThrow('stopped by a person')
    await until(() => w.places.e2b.machines.size === 0)

    const early = new AbortController()
    w.places.e2b.fail('slow')
    const making = w.keeper.run(callOf('print(1)', { limits: LIMITS }), early.signal)
    setTimeout(() => early.abort(new Error('stopped early')), 100)
    await expect(making).rejects.toThrow('stopped early')
    await until(() => w.places.e2b.machines.size === 0 && w.sessions.open.size === 0, 8_000)
    expect(w.places.e2b.made).toBe(w.places.e2b.ended)
  }, 15_000)

  test('that breaks in the middle is lost, and the next try has another machine', async () => {
    const w = await ready()
    const running = w.keeper.run(callOf('import time\ntime.sleep(3)', { limits: LIMITS }))
    await until(() => w.places.machines.boxes.seen.length === 1)
    for (const machine of w.places.e2b.machines.values()) machine.end()
    expect(await running).toMatchObject({ kind: 'lost' })
    expect(await w.keeper.run(callOf('print("again")', { limits: LIMITS }))).toMatchObject({ kind: 'ended', output: 'again\n' })
  }, 10_000)

  test('that takes no input any more does not wait for the end of its time', async () => {
    const w = await ready()
    const from = performance.now()
    // once for the first box and once for the one in its place
    w.places.e2b.fail('no_input', 2)
    expect(await w.keeper.run(callOf('print(1)', { limits: LIMITS }))).toMatchObject({ kind: 'refused', code: 'no_box' })
    expect(performance.now() - from).toBeLessThan(3_000)
    await until(() => w.places.e2b.machines.size === 0)
  })

  test('whose answer was lost on the way is found by its name and ended', async () => {
    const w = await ready()
    w.places.e2b.fail('cut')
    expect(await w.keeper.run(callOf('print(1)', { limits: LIMITS }))).toMatchObject({ kind: 'refused', code: 'no_box' })
    expect([w.places.e2b.made, w.places.e2b.ended, w.places.e2b.machines.size]).toEqual([2, 2, 0])
  })
})

describe('why there is no box at E2B, in words for an administrator', () => {
  const cases: Array<[string, Parameters<typeof world>[0], RegExp]> = [
    ['the key is wrong', { key: 'e2b_wrong' }, /^E2B does not take the key \(401\)\.$/],
    ['the account has no money', { begin: ({ e2b }) => (e2b.accounts[0]!.isBlocked = true) }, /^The account at E2B is blocked\. It has no money left, or a bill is open \(403\)\.$/],
    ['there is no such template', { template: 'gone' }, /^E2B has no template "gone" that this key may use \(404\)\.$/],
    ['the template has no sealed box in it', { template: TEMPLATES.base }, /^The template at E2B has no sealed box in it, .*boxes template"\.$/],
    ['the walls cannot be made', { begin: ({ machines }) => (machines.noWalls = 'the machines of this template have 512 MB of memory, and a box needs 804 MB. Make the template with more') }, /^A box cannot be made in a machine of E2B: the machines of this template have 512 MB/],
    ['the walls have a hole', { begin: ({ machines }) => (machines.trial = CLOSED.replace('"what":"vsock","refused":true', '"what":"vsock","refused":false')) }, /^The walls of the box have a hole\. From the inside it could reach or do: vsock\.$/],
    ['E2B has no capacity', { begin: ({ e2b }) => e2b.fail('away', 5) }, /^E2B answers that something is wrong there \(503\)\.$/],
    ['a program may take longer than the account allows', { seconds: 3600 }, /^E2B keeps no machine of this account for as long as a program may take here/],
    ['nobody answers', { address: () => 'http://127.0.0.1:9' }, /^E2B cannot be reached\.$/],
  ]
  for (const [what, options, why] of cases) test(what, async () => {
    const w = world(options)
    await w.keeper.tried
    expect(w.keeper.state).toMatchObject({ way: null, why: expect.stringMatching(why) })
    expect(await w.keeper.run(callOf('print(1)', { limits: LIMITS }))).toMatchObject({ kind: 'refused', code: 'no_box' })
    await until(() => w.places.e2b.machines.size === 0 && w.sessions.open.size === 0)
  })

  test('all machines of the account are at work: later, and the place is as good as before', async () => {
    const w = await ready()
    w.places.e2b.fail('busy')
    expect(await w.keeper.run(callOf('print(1)', { limits: LIMITS }))).toEqual({ kind: 'refused', code: 'busy', message: 'E2B has no free place for this account now (429).' })
    expect(w.keeper.state.why).toBeNull()
    expect(await w.keeper.run(callOf('print(1)', { limits: LIMITS }))).toMatchObject({ kind: 'ended' })
  })
})

describe('the interface', () => {
  test('the machines stand at their own address, and a made-up service is both', () => {
    expect([machinesAt('https://api.e2b.app'), machinesAt('https://api.eu.e2b.example.com'), machinesAt('http://127.0.0.1:4176/e2b')]).toEqual(['https://sandbox.e2b.app', 'https://sandbox.eu.e2b.example.com', 'http://127.0.0.1:4176/e2b'])
  })

  test('asking twice under one name makes one machine, and another account sees and ends none of it', async () => {
    const places = startFakePlaces()
    over.push(() => places.close())
    const [mine, other] = [KEY, OTHER_KEY].map((key) => new E2bApi({ fetch, address: places.e2bUrl, key: async () => key }))
    const asked = { template: TEMPLATES.box, seconds: 60, mine: 'one-name' }
    const [first, second] = await Promise.all([mine!.make(asked), mine!.make(asked)])
    expect(second.id).toBe(first.id)
    expect([await mine!.find('one-name'), await mine!.find('one'), await other!.find('one-name')]).toEqual([[first.id], [], []])
    await other!.end(first.id)
    expect(places.e2b.machines.size).toBe(1)
    await mine!.end(first.id)
    await mine!.end(first.id)
    expect(places.e2b.machines.size).toBe(0)
  })

  test('machines that stand elsewhere than the address says are named, and no call goes to them', async () => {
    const seen: string[] = []
    const api = new E2bApi({ address: 'https://api.e2b.app', key: async () => KEY, fetch: async (input) => (seen.push(String(input)), Response.json({ sandboxID: 'i1', envdAccessToken: 't', domain: 'eu.e2b.example.com' }, { status: 201 })) })
    const refused = await api.make({ template: 'x', seconds: 1, mine: 'x' }).catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(PlaceProblem)
    expect((refused as Error).message).toBe('The machines of this account stand at eu.e2b.example.com. Write https://api.eu.e2b.example.com as the address of E2B.')
    expect(seen).toEqual(['https://api.e2b.app/v2/sandboxes'])
  })

  test('an answer that is none, or a page of a proxy, is no machine', async () => {
    for (const body of ['<html>', '{}', '{"sandboxID":1}', '[]']) {
      const api = new E2bApi({ address: 'https://api.e2b.app', key: async () => KEY, fetch: async () => new Response(body, { status: 201 }) })
      await expect(api.make({ template: 'x', seconds: 1, mine: 'x' })).rejects.toThrow('The answer of E2B is not as its interface describes it.')
    }
  })

  test('each refusal is heard, whatever was asked, and so is an answer that says nothing', async () => {
    const [machine, build, never] = [{ id: 'x', token: 'x' }, { template: 'x', build: 'y' }, new AbortController().signal]
    const all = (api: E2bApi): Record<string, () => Promise<unknown>> => ({
      check: () => api.check(), find: () => api.find('x'), nameTemplate: () => api.nameTemplate({ name: 'x', processors: 1, memoryMb: 512 }), buildTemplate: () => api.buildTemplate(build, { base: 'x', steps: [] }),
      templateState: () => api.templateState(build, 0), start: () => api.start(machine, { command: 'x', args: [] }, never), make: () => api.make({ template: 'x', seconds: 1, mine: 'x' }), end: () => api.end('x'),
    })
    const saying = (status: number, body: string) => all(new E2bApi({ address: 'https://api.e2b.app', key: async () => KEY, fetch: async () => new Response(body, { status }) }))
    for (const [status, code] of [[401, 'key'], [429, 'busy'], [500, 'away']] as const) {
      for (const [name, work] of Object.entries(saying(status, '{"message":"Their sentence"}'))) expect([name, await work().catch((error: PlaceProblem) => [error.code, error.status, error.message.includes('Their')])]).toEqual([name, [code, status, false]])
    }
    // the status of each answer that is right, with nothing in it that helps
    for (const [status, names] of [[200, ['check', 'find', 'templateState']], [202, ['nameTemplate']]] as const) {
      for (const body of ['<html>', '{}', '{"status":7,"templateID":7}']) for (const name of names) expect([name, body, await saying(status, body)[name]!().catch((error: PlaceProblem) => error.message)]).toEqual([name, body, 'The answer of E2B is not as its interface describes it.'])
    }
  })
})
