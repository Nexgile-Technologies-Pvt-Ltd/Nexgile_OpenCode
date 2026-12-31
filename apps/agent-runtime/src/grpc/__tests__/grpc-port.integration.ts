/** The port of the gRPC interface (BLD-11): when it is there, what it says without a sign-in, what stands between it and a program, and how it goes when the Runtime stops. */
import { existsSync, readFileSync, readlinkSync } from 'node:fs'
import { createServer, request as httpRequest } from 'node:http'
import { connect } from 'node:net'
import * as grpc from '@grpc/grpc-js'
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../../program.ts'
import { addKey, addPerson, call, type TestCaller } from '../../__tests__/callers.ts'
import { activate } from '../../__tests__/orders.ts'
import { WORKFLOWS } from '../../__tests__/programs-world.ts'
import { recordedRun } from '../../__tests__/recorded-run.ts'
import { createInstallation, type TestInstallation, withFeatures } from '../../__tests__/test-program.ts'
import { until } from '../../__tests__/test-runs.ts'
import { decode, encode } from '../codec.ts'
import { type Came, type Company, company, freePorts, grpcPart, type Json, type Port, TestClient } from './grpc-world.ts'

setDefaultTimeout(60_000)
const { status } = grpc

let c: Company
let t: TestInstallation
/** It works, and has the port. */
let works: Program
/** The same installation once more, as beside an update. Its port asks for no certificate and lets tools look. */
let beside: Program
let [ports, others]: Port[] = []
let shop: TestCaller
const clients: TestClient[] = []
const clientOf = (port: number, more: ConstructorParameters<typeof TestClient>[1] = {}): TestClient => {
  const one = new TestClient(port, { ca: c.ca, who: shop, ...more })
  clients.push(one)
  return one
}
const told = ({ code, trailers }: Came) => [status[code], trailers['nexgile-code'], trailers['nexgile-reason']].filter((one) => one !== undefined).join(' ')
const text = (port: Port, more: Parameters<typeof grpcPart>[2] = {}) => (sound: string): string => `${withFeatures('programs')(sound)}${grpcPart(port, c, more)}`
let orders = 0
const start = async (client: TestClient, workflow = 'returns'): Promise<string> => (await client.good('Runs.Start', { area: 'finance', workflow, input: { order: `P-${++orders}` } })).runId as string

beforeAll(async () => {
  ;[c, ports, others] = await Promise.all([company(), freePorts(), freePorts()])
  t = await createInstallation()
  works = await t.start({ fetch: undefined }, t.settings(text(ports!)))
  beside = await t.start({ fetch: undefined, parts: ({ programs }) => [programs] }, t.settings(text(others!, { isPlain: true, more: '  reflection: true\n' })))
  await activate(works, WORKFLOWS)
  shop = await addKey(works, 'finance', 'operator')
})
afterEach(() => {
  for (const one of clients.splice(0)) one.close()
})
afterAll(async () => {
  await t?.drop()
  await c?.remove()
})

const linkOf = (name: string): string => {
  try {
    return readlinkSync(`/proc/self/fd/${name}`)
  } catch {
    return ''
  }
}
/** The ports at which this process waits for somebody. */
function listening(): number[] {
  const own = new Set<string>()
  for (const name of new Bun.Glob('*').scanSync({ cwd: '/proc/self/fd', onlyFiles: false })) {
    const [, inode] = /^socket:\[(\d+)\]$/.exec(linkOf(name)) ?? []
    if (inode) own.add(inode)
  }
  return ['tcp', 'tcp6'].filter((kind) => existsSync(`/proc/self/net/${kind}`)).flatMap((kind) => readFileSync(`/proc/self/net/${kind}`, 'utf8').split('\n').slice(1).map((line) => line.trim().split(/\s+/)))
    .filter((parts) => parts[3] === '0A' && own.has(parts[9]!)).map((parts) => Number.parseInt(parts[1]!.split(':')[1]!, 16)).sort((a, b) => a - b)
}

describe('without the part "grpc" of the settings', () => {
  test.skipIf(process.platform !== 'linux')('no port is open but the one of before, and everything else is as it was', async () => {
    const before = listening()
    const program = await t.start({ fetch: undefined, parts: () => [] }, t.settings(withFeatures('programs')))
    expect(listening().filter((port) => !before.includes(port))).toEqual([Number(new URL(program.url).port)])
    expect([program.runtime.grpc, (await call(program, shop, 'GET', '/api/v1/areas/finance/runs')).status]).toEqual([null, 200])
    expect((await call(program, shop, 'GET', '/api/v1/areas/finance/grpc')).body).toMatchObject({ on: null, file: 'nexgile/runtime/v1/runtime.proto' })
    await program.stop()
  })

  test('a port that another program has is said with the name of the setting, and nothing is left open', async () => {
    const taken = t.settings(text({ port: ports!.port, health: (await freePorts()).health }))
    const free = await freePorts()
    const healthTaken = t.settings(text({ port: free.port, health: ports!.health }))
    for (const [settings, field] of [[taken, 'grpc.listen'], [healthTaken, 'grpc.health']] as const) {
      const words = await t.start({ fetch: undefined, parts: () => [] }, settings).then(() => 'it started', (err: Error) => err.message)
      expect(words).toContain(field)
      expect(words).toContain('is taken by another program')
    }
    // the port of a start that failed is free again
    const program = await t.start({ fetch: undefined, parts: () => [] }, t.settings(text(free)))
    await program.stop()
  })
})

describe('without a sign-in', () => {
  test('only the health is said, on its own port without encryption and on the port itself', async () => {
    const probe = clientOf(ports!.health, { isPlain: true, who: undefined })
    expect([await probe.health(), await probe.health('nexgile.runtime.v1.Runs'), await probe.health('nexgile.runtime.v1.Nothing')]).toEqual(['1', '1', 'NOT_FOUND'].map((one) => (one === '1' ? expect.stringMatching(/^(1|SERVING)$/) : one)))
    expect(await clientOf(ports!.port).health()).toMatch(/^(1|SERVING)$/)
    // the calls themselves are not on the port of the probes
    expect(status[(await probe.call('Runs.List', { area: 'finance' })).code]).toBe('UNIMPLEMENTED')
  })

  test('nobody hears what there is; with an access key and only where the settings allow it, a tool does', async () => {
    const look = async (port: number, isPlain: boolean, who: TestCaller | null, version = 'v1'): Promise<unknown> => {
      const client = clientOf(port, { isPlain })
      const metadata = new grpc.Metadata()
      if (who) metadata.set('authorization', who.headers.authorization!)
      const same = (value: Buffer): Buffer => value
      const open = client.line.makeBidiStreamRequest(`/grpc.reflection.${version}.ServerReflection/ServerReflectionInfo`, same, same, metadata, { deadline: Date.now() + 5_000 })
      const { promise, resolve } = Promise.withResolvers<unknown>()
      let services: unknown = null
      open.on('data', (bytes: Buffer) => {
        services = ((decode('grpc.reflection.v1.ServerReflectionResponse', bytes, { isRequest: false }) as Json).listServicesResponse.service as Json[]).map(({ name }) => name).sort()
        open.end()
      })
      open.on('error', () => {})
      open.on('status', ({ code }) => resolve(code === status.OK ? services : status[code]))
      open.write(encode('grpc.reflection.v1.ServerReflectionRequest', { listServices: '*' }))
      return await promise
    }
    expect(await look(ports!.port, false, shop)).toBe('UNIMPLEMENTED')
    expect(await look(others!.port, true, null)).toBe('UNAUTHENTICATED')
    expect(await look(others!.port, true, { id: '', headers: { authorization: 'Bearer nxr_wrong' } })).toBe('UNAUTHENTICATED')
    const all = ['Conversations', 'Decisions', 'Knowledge', 'Runs'].map((name) => `nexgile.runtime.v1.${name}`)
    for (const version of ['v1', 'v1alpha']) expect(await look(others!.port, true, shop, version)).toEqual(expect.arrayContaining(all))
  })
})

describe('what stands between', () => {
  test('a program that speaks HTTP/1.1 is told at once that this does not work, and hangs nowhere', async () => {
    const began = performance.now()
    const old = await new Promise<string>((done) => {
      const asks = httpRequest({ host: '127.0.0.1', port: others!.port, path: '/nexgile.runtime.v1.Runs/Get', method: 'POST', headers: { 'content-type': 'application/grpc' } }, (answer) => done(`answered ${answer.statusCode}`))
      asks.on('error', () => done('closed'))
      asks.end('x')
    })
    expect(old).toMatch(/^(closed|answered [45]\d\d)$/)
    // a proxy that turns every request into HTTP/1.1, as an old one does
    const proxy = createServer((_, answer) => answer.writeHead(502).end())
    await new Promise<void>((done) => proxy.listen(0, '127.0.0.1', done))
    const through = clientOf((proxy.address() as { port: number }).port, { isPlain: true })
    expect(status[(await through.call('Runs.List', { area: 'finance' }, { ms: 5_000 })).code]).toBe('UNAVAILABLE')
    expect(performance.now() - began).toBeLessThan(10_000)
    proxy.close()
  })

  test('a proxy that only gives a line through (CONNECT) is no hindrance, and sees nothing', async () => {
    const seen: string[] = []
    const proxy = createServer((_, answer) => answer.writeHead(405).end())
    proxy.on('connect', ({ url }, near, head) => {
      seen.push(url!)
      const far = connect(ports!.port, '127.0.0.1', () => {
        near.write('HTTP/1.1 200 Connection established\r\n\r\n')
        far.write(head)
        far.pipe(near).pipe(far)
      })
      for (const one of [near, far]) one.on('error', () => {})
    })
    await new Promise<void>((done) => proxy.listen(0, '127.0.0.1', done))
    const kept = Object.fromEntries(['grpc_proxy', 'no_grpc_proxy', 'no_proxy', 'NO_PROXY'].map((name) => [name, process.env[name]]))
    for (const name of Object.keys(kept)) delete process.env[name]
    process.env.grpc_proxy = `http://127.0.0.1:${(proxy.address() as { port: number }).port}`
    try {
      const client = clientOf(ports!.port)
      const run = await start(client)
      expect((await client.good('Runs.Wait', { area: 'finance', run })).state).toBe('done')
      expect(seen).toEqual([`localhost:${ports!.port}`])
    } finally {
      for (const [name, value] of Object.entries(kept)) if (value === undefined) delete process.env[name]
      else process.env[name] = value
      proxy.close()
    }
  })
})

describe('streams', () => {
  test('10,000 events come whole and in their order to a reader who is slow and whose line breaks, and the memory stays small', async () => {
    const run = await recordedRun(works, { isOver: false, events: [{ type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'person', id: 'person-1' }, input: {} }, { type: 'step.started', v: 1, step: 'one', kind: 'rule' }] })
    await t.owner`insert into run_events select (jsonb_populate_record(e, jsonb_build_object('number', n, 'key', 'many/' || n))).* from run_events e, generate_series(3, 10000) n where e.run_id = ${run} and e.number = 2`
    await t.owner`update runs set state = 'canceled', ended_at = now() where id = ${run}`
    const before = process.memoryUsage().rss
    const seen: number[] = []
    let breaks = 0
    for (let isOver = false; !isOver; ) {
      const client = clientOf(ports!.port, { options: { 'grpc.use_local_subchannel_pool': 1 } })
      const most = 1_500 + Math.floor(Math.random() * 2_000)
      const { code } = await client.call('Runs.Follow', { area: 'finance', run, after: seen.at(-1) ?? 0 }, { ms: 50_000, onEach: async ({ number }, nth) => {
        if (nth > most) return false
        seen.push(number as number)
        if (nth % 50 === 0) await Bun.sleep(5)
        return true
      } })
      isOver = code === status.OK
      if (!isOver) breaks++
      client.close()
    }
    expect([breaks > 1, seen.length, seen.every((number, at) => number === at + 1)]).toEqual([true, 10_000, true])
    expect(process.memoryUsage().rss - before).toBeLessThan(300 * 1_048_576)
  })

  test('whoever takes nothing more gets nothing more: 150 MB of events do not pile up here', async () => {
    const large = { type: 'run.started' as const, v: 1 as const, workflow: 'refund', startedBy: { kind: 'person' as const, id: 'person-1' }, input: { text: 'x'.repeat(100_000) } }
    const run = await recordedRun(works, { isOver: false, events: Array.from({ length: 1_500 }, () => large) })
    const client = clientOf(ports!.port, { options: { 'grpc.use_local_subchannel_pool': 1 } })
    Bun.gc(true)
    const before = process.memoryUsage().rss
    let grew = 0
    const { all } = await client.call('Runs.Follow', { area: 'finance', run }, { ms: 50_000, onEach: async () => {
      for (let look = 0; look < 30; look++) {
        await Bun.sleep(100)
        grew = Math.max(grew, process.memoryUsage().rss - before)
      }
      return false
    } })
    client.close()
    expect([all.length > 0, all.length < 200]).toEqual([true, true])
    // with nobody who waits for the reader it was 350 here, and 43 with it
    expect(Math.round(grew / 1_048_576)).toBeLessThan(150)
  })

  test('when the Runtime stops for an update, each open call hears "come back", and at the other program nothing is missing', async () => {
    const own = await freePorts()
    const program = await t.start({ fetch: undefined, parts: ({ programs }) => [programs] }, t.settings(text(own)))
    const [client, other] = [clientOf(own.port), clientOf(others!.port, { isPlain: true })]
    const run = await start(client, 'asks')
    const heard: number[] = []
    const probe = clientOf(own.health, { isPlain: true })
    const health = probe.healthFollowed()
    const open = [
      client.call('Runs.Follow', { area: 'finance', run }, { onEach: ({ type, number }) => void (type !== 'alive' && heard.push(number as number)) }),
      client.call('Runs.Wait', { area: 'finance', run }), client.call('Runs.FollowArea', { area: 'finance' }),
    ]
    await until('somebody is asked', async () => (await call(works, await lena(), 'GET', '/api/v1/areas/finance/inbox')).body.entries.some((one: Json) => one.run === run))
    await until('it was heard', () => heard.length >= 3)
    const began = performance.now()
    const stopped = program.stop()
    for (const came of await Promise.all(open)) expect([told(came), came.trailers['retry-after']]).toEqual(['UNAVAILABLE unavailable stopping', '1'])
    await stopped
    expect(performance.now() - began).toBeLessThan(6_000)
    expect(await probe.health()).toBe('UNAVAILABLE')
    // whoever watches it hears that it takes nothing new, before its port is shut
    expect((await health).join()).toMatch(/^(1,2|SERVING,NOT_SERVING)$/)
    const { entries } = (await call(works, await lena(), 'GET', '/api/v1/areas/finance/inbox')).body
    await call(works, await lena(), 'POST', `/api/v1/areas/finance/questions/${entries.find((one: Json) => one.run === run).id}/answer`, { answer: { note: 'yes' } })
    const rest = await other.call('Runs.Follow', { area: 'finance', run, after: heard.at(-1) })
    const all = [...heard, ...rest.all.filter(({ type }) => type !== 'alive').map(({ number }) => number as number)]
    expect([rest.code, all]).toEqual([status.OK, all.map((_, at) => at + 1)])
    expect(rest.all.at(-1)!.type).toBe('run.done')
  })
})

let person: Promise<TestCaller> | null = null
const lena = (): Promise<TestCaller> => (person ??= addPerson(works, 'Lena', { finance: ['finance-lead', 'operator'] }))
