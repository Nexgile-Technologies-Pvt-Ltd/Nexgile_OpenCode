/**
 * The gRPC interface over its port (BLD-11), with a client that knows nothing of the Runtime: runs, streams, files, errors, and who may call.
 * What the messages look like as bytes is tested in `codec.test.ts`, and that every call answers what its route does in `beside-rest.integration.ts`.
 */
import { sha256 } from '@nexgile/agent-runtime/store'
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { connect } from 'node:http2'
import { status } from '@grpc/grpc-js'
import type { Program } from '../../program.ts'
import { addKey, addPerson, call, type TestCaller } from '../../__tests__/callers.ts'
import { activate } from '../../__tests__/orders.ts'
import { WORKFLOWS } from '../../__tests__/programs-world.ts'
import { recordedRun } from '../../__tests__/recorded-run.ts'
import { createInstallation, type TestInstallation, withFeatures } from '../../__tests__/test-program.ts'
import { until } from '../../__tests__/test-runs.ts'
import { decode, encode, namesOf } from '../codec.ts'
import { type Came, type Company, company, freePorts, grpcPart, type Json, TestClient } from './grpc-world.ts'

setDefaultTimeout(60_000)

let c: Company
let t: TestInstallation
let program: Program
let shop: TestCaller
let lead: TestCaller
let client: TestClient
let port: number
const clients: TestClient[] = []
const opened = (one: TestClient): TestClient => (clients.push(one), one)

beforeAll(async () => {
  c = await company()
  const ports = await freePorts()
  port = ports.port
  t = await createInstallation((sound) => `${withFeatures('programs', 'files', 'budgets')(sound).replace('  sales:\n', '  sales:\n    budgets: { all: { for: area, per: month, runs: 1, atEnd: refuse } }\n')}${grpcPart(ports, c)}`)
  program = await t.start({ fetch: undefined })
  await activate(program, { ...WORKFLOWS, ...workflow({ id: 'claims', more: '    paper: { type: string, format: file }\n' }) })
  await activate(program, workflow(), 'sales')
  shop = await addKey(program, 'finance', 'operator')
  lead = await addPerson(program, 'Lena', { finance: ['finance-lead', 'operator'] })
  client = opened(new TestClient(port, { ca: c.ca, who: shop }))
})
afterAll(async () => {
  for (const one of clients) one.close()
  // whatever nobody expected stands in the log
  await until('nothing stays open', () => program.runtime.streams.count === 0)
  const wrong = t?.lines.filter(({ event }) => event === 'grpc_failed')
  await t?.drop()
  await c?.remove()
  expect(wrong).toEqual([])
})

let orders = 0
const start = async (workflow = 'returns', more: Json = {}): Promise<string> => (await client.good('Runs.Start', { area: 'finance', workflow, input: { order: `A-${++orders}` }, ...more })).runId as string
const answer = async (run: string): Promise<void> => {
  let question = ''
  await until('somebody is asked', async () => (question = (await call(program, lead, 'GET', '/api/v1/areas/finance/inbox')).body.entries.find((one: Json) => one.run === run)?.id ?? '') !== '')
  expect((await call(program, lead, 'POST', `/api/v1/areas/finance/questions/${question}/answer`, { answer: { note: 'It is broken.' } })).status).toBe(200)
}
const told = ({ code, trailers }: Came) => [status[code], trailers['nexgile-code'], trailers['nexgile-reason']].filter((one) => one !== undefined).join(' ')
const typesOf = ({ all }: Came): string[] => all.map(({ type }) => type as string)
const restEvents = async (run: string): Promise<Json[]> => (await call(program, shop, 'GET', `/api/v1/areas/finance/runs/${run}/events`)).body.events

describe('runs', () => {
  test('one is started, waited for and followed, and the record names the same starter as over REST', async () => {
    const run = await start()
    const over = await client.good('Runs.Wait', { area: 'finance', run })
    expect(over).toMatchObject({ id: run, state: 'done', workflow: 'returns' })
    const { code, all } = await client.call('Runs.Follow', { area: 'finance', run })
    expect(code).toBe(status.OK)
    expect(all.map(({ number }) => number)).toEqual(all.map((_, at) => at + 1))
    expect(typesOf({ all } as Came).at(-1)).toBe('run.done')
    const overRest = (await call(program, shop, 'POST', '/api/v1/areas/finance/workflows/returns/runs', { input: { order: 'A-rest' } })).body.runId as string
    const other = await client.good('Runs.Wait', { area: 'finance', run: overRest })
    expect(other.startedBy).toEqual(over.startedBy)
  })

  test('the same key twice is one run, also at the same moment, and with other work it is refused', async () => {
    const asked = { area: 'finance', workflow: 'returns', input: { order: 'K-1' }, key: 'letter-104' }
    const [first, second] = await Promise.all([client.good('Runs.Start', asked), client.good('Runs.Start', asked)])
    expect(second.runId).toBe(first.runId)
    expect((await client.good('Runs.Start', asked)).runId).toBe(first.runId)
    expect(told(await client.call('Runs.Start', { ...asked, input: { order: 'K-2' } }))).toStartWith('FAILED_PRECONDITION conflict')
    for (const key of [' ', 'a ', 'x'.repeat(256), 'a\nb']) expect({ key, told: told(await client.call('Runs.Start', { ...asked, key })) }).toEqual({ key, told: 'INVALID_ARGUMENT bad_request' })
  })

  test('two follow one run at the same time, one of them goes on behind an event, and both hear its end', async () => {
    const run = await start('asks')
    const seen: number[][] = [[], []]
    const both = [0, 2].map((after, at) => client.call('Runs.Follow', { area: 'finance', run, after }, { onEach: ({ type, number }) => void (type !== 'alive' && seen[at]!.push(number as number)) }))
    await until('both have the first events', () => seen.every((one) => one.length > 0))
    await answer(run)
    const [all, rest] = await Promise.all(both)
    expect([all!.code, rest!.code]).toEqual([status.OK, status.OK])
    const there = await restEvents(run)
    expect(seen).toEqual([there.map(({ number }) => number), there.map(({ number }) => number).filter((n) => n > 2)])
    expect(all!.all.filter(({ type }) => type !== 'alive')).toMatchObject(there)
  })

  test('a deadline that is over while a run waits ends the call and not the run', async () => {
    const run = await start('asks')
    const waited = await client.call('Runs.Wait', { area: 'finance', run }, { ms: 700 })
    expect([status[waited.code], waited.ms < 5_000]).toEqual(['DEADLINE_EXCEEDED', true])
    const canceled = await client.call('Runs.Follow', { area: 'finance', run }, { onEach: () => false })
    expect(status[canceled.code]).toBe('CANCELLED')
    await Bun.sleep(500)
    expect((await client.good('Runs.Get', { area: 'finance', run })).state).toBe('waiting')
    await answer(run)
    expect((await client.good('Runs.Wait', { area: 'finance', run })).state).toBe('done')
  })

  test('whoever says so stops the run with the call, by its end or by its deadline, and the record says who and why', async () => {
    for (const how of ['cancel', 'deadline'] as const) for (const name of ['Runs.Wait', 'Runs.Follow']) {
      const run = await start('asks')
      const gone = new AbortController()
      const waits = client.call(name, { area: 'finance', run, stopWithCall: true }, { signal: gone.signal, ms: how === 'deadline' ? 1_000 : 20_000 })
      await Bun.sleep(400)
      if (how === 'cancel') gone.abort()
      expect(status[(await waits).code]).toBe(how === 'cancel' ? 'CANCELLED' : 'DEADLINE_EXCEEDED')
      await until('the run is stopped', async () => (await client.good('Runs.Get', { area: 'finance', run })).state === 'canceled')
      expect((await restEvents(run)).at(-1)).toMatchObject({ event: { result: 'canceled', problem: { code: 'canceled', message: expect.stringContaining('has canceled its call') } } })
    }
  })

  test('a line that breaks, or a program that is killed, stops nothing', async () => {
    const run = await start('asks')
    const other = new TestClient(port, { ca: c.ca, who: shop, options: { 'grpc.use_local_subchannel_pool': 1 } })
    let isThere = false
    const call = other.call('Runs.Follow', { area: 'finance', run, stopWithCall: true }, { onEach: () => void (isThere = true) })
    await until('it hears something', () => isThere)
    // as when a program ends in the middle: its line is gone, and nobody has canceled anything
    ;(other.line.getChannel() as unknown as { internalChannel: { currentPicker: { subchannel?: unknown } } })
    other.line.close()
    const killed = Bun.spawn([process.execPath, new URL('killed-client.ts', import.meta.url).pathname], { env: { ...process.env, PORT: String(port), CA: `${c.folder}/ca.pem`, KEY: shop.headers.authorization!, RUN: run }, stdout: 'pipe' })
    for await (const piece of killed.stdout as unknown as AsyncIterable<Uint8Array>) if (new TextDecoder().decode(piece).includes('hears')) break
    killed.kill('SIGKILL')
    await killed.exited
    await Bun.sleep(1_000)
    expect((await client.good('Runs.Get', { area: 'finance', run })).state).toBe('waiting')
    await answer(run)
    await call
  })

  test('all runs that a key has started come in one stream, and it goes on at its last place', async () => {
    const heard: Json[] = []
    const first = client.call('Runs.FollowArea', { area: 'finance' }, { ms: 30_000, onEach: (message) => {
      heard.push(message)
      return !(message.type === 'run.done')
    } })
    await Bun.sleep(700)
    const one = await start()
    await first
    expect(heard.filter(({ type }) => type !== 'alive').every(({ run }) => run === one)).toBe(true)
    const place = heard.findLast((message) => message.place)!.place as string
    const missed = await start()
    const next = await client.call('Runs.FollowArea', { area: 'finance', after: place }, { onEach: ({ type }) => type !== 'run.done' })
    expect(new Set(next.all.filter(({ run }) => run).map(({ run }) => run))).toEqual(new Set([missed]))
  })
})

describe('files', () => {
  const pdf = (size: number): Buffer => {
    const bytes = Buffer.alloc(size, 'x')
    bytes.write('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n')
    bytes.write('\n%%EOF\n', size - 7)
    return bytes
  }
  const pieces = (bytes: Buffer, count: number): Json[] => Array.from({ length: count }, (_, at) => ({ data: bytes.subarray(Math.floor((at * bytes.length) / count), Math.floor(((at + 1) * bytes.length) / count)) }))

  test('one in 1,000 pieces is whole, begins a run, and is taken again in pieces', async () => {
    const bytes = pdf(9_000_001)
    const file = await client.good('Runs.GiveFile', { area: 'finance', name: 'Rechnung „Müller“.pdf', size: bytes.length, digest: sha256(bytes) }, {}, pieces(bytes, 1_000))
    expect(file).toMatchObject({ name: 'Rechnung „Müller“.pdf', type: 'application/pdf', size: bytes.length, received: bytes.length, state: 'ready', digest: sha256(bytes) })
    const run = await start('claims', { input: { order: 'F-1', paper: file.id } })
    expect((await client.good('Runs.Wait', { area: 'finance', run })).state).toBe('done')
    expect((await client.good('Runs.Files', { area: 'finance', run })).files).toMatchObject([{ id: file.id }])
    const taken = await client.call('Runs.TakeFile', { area: 'finance', file: file.id })
    expect([taken.code, Buffer.concat(taken.all.map(({ data }) => data as Buffer)).equals(bytes), taken.all.length > 1]).toEqual([status.OK, true, true])
  })

  test('a break in the middle loses nothing: the file is named before its bytes come, and goes on where it was', async () => {
    const bytes = pdf(6_000_000)
    const gone = new AbortController()
    const half = async function* () {
      yield* pieces(bytes.subarray(0, 3_000_000), 10)
      await Bun.sleep(700)
      gone.abort()
    }
    const broken = await client.call('Runs.GiveFile', { area: 'finance', name: 'long.pdf', size: bytes.length }, { signal: gone.signal }, half())
    const file = broken.headers['nexgile-file']!
    expect([status[broken.code], file]).toEqual(['CANCELLED', expect.stringMatching(/^file-/)])
    let there: Json = {}
    await until('the bytes that came are kept', async () => (there = await client.good('Runs.GetFile', { area: 'finance', file })).received === 3_000_000)
    expect(there.state).toBe('coming')
    // whoever thinks that less is here would put the bytes at a wrong place
    expect(told(await client.call('Runs.GiveFile', { area: 'finance', file, received: 2_000_000 }, {}, pieces(bytes.subarray(2_000_000), 7)))).toStartWith('FAILED_PRECONDITION conflict')
    expect(told(await client.call('Runs.GiveFile', { area: 'finance', file }, {}, pieces(bytes.subarray(2_000_000), 7)))).toBe('INVALID_ARGUMENT bad_request')
    const whole = await client.good('Runs.GiveFile', { area: 'finance', file, received: there.received }, {}, pieces(bytes.subarray(there.received), 7))
    expect(whole).toMatchObject({ id: file, state: 'ready', received: bytes.length })
    const taken = await client.call('Runs.TakeFile', { area: 'finance', file })
    expect(Buffer.concat(taken.all.map(({ data }) => data as Buffer)).equals(bytes)).toBe(true)
  })

  test('what is wrong with one is said, and nothing of it begins a run', async () => {
    const give = async (first: Json, more: Json[] = []) => told(await client.call('Runs.GiveFile', { area: 'finance', ...first }, {}, more))
    expect(await give({ name: 'a.pdf' }, [{ data: Buffer.from('x') }])).toBe('INVALID_ARGUMENT bad_request')
    expect(await give({ name: 'a.pdf', size: 3 }, [{ data: Buffer.from('12345') }])).toStartWith('INVALID_ARGUMENT')
    expect(await give({ name: 'a.pdf', size: 3 }, [{ data: Buffer.from('1'), name: 'b.pdf' }])).toBe('INVALID_ARGUMENT bad_request')
    expect(await give({ file: 'file-01a2ca0a-a0eb-7310-82d2-d3ca60752453', received: 0 }, [{ data: Buffer.from('1') }])).toStartWith('NOT_FOUND')
    expect(await give({ name: 'a.pdf', size: 10 ** 12 }, [])).toStartWith('INVALID_ARGUMENT too_large')
  })
})

describe('what goes wrong', () => {
  test('is told with the status that clients know, our code and sentence, the fields and the time to wait', async () => {
    const wrong = await client.call('Runs.Start', { area: 'finance', workflow: 'returns', input: {} })
    expect([told(wrong), wrong.words]).toEqual(['INVALID_ARGUMENT bad_request input_wrong', 'The input does not fit the workflow "returns".'])
    const details = decode('google.rpc.Status', Buffer.from(wrong.trailers['grpc-status-details-bin']!, 'base64'), { isRequest: false }) as Json
    expect(details).toMatchObject({ code: status.INVALID_ARGUMENT, message: wrong.words })
    const violations = decode('google.rpc.BadRequest', details.details.find(({ typeUrl }: Json) => typeUrl.endsWith('BadRequest')).value, { isRequest: false }) as Json
    expect(violations.fieldViolations[0].field).toContain('order')
    expect(wrong.trailers['nexgile-request']).toMatch(/^\S+$/)

    const seller = await addKey(program, 'sales', 'operator')
    const sold = (order: string) => client.call('Runs.Start', { area: 'sales', workflow: 'returns', input: { order } }, { who: seller })
    expect((await sold('S-1')).code).toBe(status.OK)
    const over = await sold('S-2')
    const rest = await call(program, seller, 'POST', '/api/v1/areas/sales/workflows/returns/runs', { input: { order: 'S-3' } })
    expect([told(over), over.words]).toEqual([`RESOURCE_EXHAUSTED ${rest.body.error.code} ${rest.body.error.reason}`, rest.body.error.message])
    // the same moment, as the seconds until then
    expect(Math.abs(Date.now() + Number(over.trailers['retry-after']) * 1000 - Date.parse(rest.headers.get('retry-after')!))).toBeLessThan(5_000)
  })

  test('nobody finds out whether something is there that they may not see', async () => {
    const run = await start()
    const seller = await addKey(program, 'sales', 'operator')
    const none = '01a2ca0a-a0eb-7310-82d2-d3ca60752453'
    for (const name of ['Runs.Get', 'Runs.Wait', 'Runs.Follow', 'Runs.Files']) {
      const [ofOthers, ofNobody, inOther] = [await client.call(name, { area: 'finance', run }, { who: seller }), await client.call(name, { area: 'finance', run: none }), await client.call(name, { area: 'sales', run }, { who: seller })]
      expect([name, status[ofOthers.code], status[ofNobody.code], status[inOther.code]]).toEqual([name, 'NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND'])
    }
    const nobody = await client.call('Runs.Get', { area: 'finance', run }, { who: { id: '', headers: {} } })
    expect(told(nobody)).toBe('UNAUTHENTICATED not_signed_in')
    const viewer = await addKey(program, 'finance', 'auditor')
    expect(told(await client.call('Runs.Start', { area: 'finance', workflow: 'returns', input: { order: 'x' } }, { who: viewer }))).toStartWith('PERMISSION_DENIED forbidden')
    expect(told(await client.call('Decisions.Decide', { area: 'finance', approval: none, answer: 'yes' }))).toStartWith('PERMISSION_DENIED forbidden')
  })

  test('a message of 200 MB is refused before it is read, and the program works on', async () => {
    const before = process.memoryUsage().rss
    const large = await client.call('Runs.Start', { area: 'finance', workflow: 'returns', input: { order: 'x'.repeat(200 * 1024 * 1024) } }, { ms: 50_000 })
    expect([status[large.code], large.words]).toEqual(['RESOURCE_EXHAUSTED', expect.stringContaining('larger than max')])
    expect(process.memoryUsage().rss - before).toBeLessThan(1_500_000_000)
    await start()
  })

  test('a deadline in the past does nothing, and neither does a wrong clock', async () => {
    const runs = async () => (await client.good('Runs.List', { area: 'finance', limit: 200 })).runs.length as number
    const before = await runs()
    expect(status[(await client.call('Runs.Start', { area: 'finance', workflow: 'returns', input: { order: 'late' } }, { ms: -60_000 })).code]).toBe('DEADLINE_EXCEEDED')
    // a client that sends such a call all the same, as the one of another language may
    const line = connect(`https://localhost:${port}`, { ca: c.ca })
    const request = encode('StartRequest', { area: 'finance', workflow: 'returns', input: { order: 'late' } })
    const stream = line.request({ ':method': 'POST', ':path': '/nexgile.runtime.v1.Runs/Start', 'content-type': 'application/grpc', te: 'trailers', 'grpc-timeout': '1n', ...shop.headers })
    const length = Buffer.alloc(5)
    length.writeUInt32BE(request.length, 1)
    stream.end(Buffer.concat([length, request]))
    const said = await new Promise<Record<string, unknown>>((done, failed) => {
      stream.on('error', failed).on('response', (headers) => 'grpc-status' in headers && done(headers)).on('trailers', done).resume()
    })
    line.close()
    expect(said['grpc-status']).toBe(String(status.DEADLINE_EXCEEDED))
    await Bun.sleep(300)
    expect(await runs()).toBe(before)
  })

  test('a field of a newer client is named and not left out in silence, and a message that is no message is refused with words', async () => {
    const asks = encode(namesOf('Runs.Start')[0], { area: 'finance', workflow: 'returns', input: { order: 'new-1' } })
    // field 1999, a text: a client that was made from a newer file sends it
    const newer = Buffer.concat([asks, Buffer.from([0xfa, 0x7c, 3, 0x61, 0x62, 0x63])])
    const refused = await client.call('Runs.Start', newer)
    expect([told(refused), refused.words]).toEqual(['INVALID_ARGUMENT bad_request', expect.stringContaining('was made with a newer .proto file')])
    const broken = await client.call('Runs.Start', Buffer.from([0x0a, 0xff, 0xff, 0x01, 0x61]))
    expect(told(broken)).toBe('INVALID_ARGUMENT bad_request')
  })
})
