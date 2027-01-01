/** What the platform asks this machine to do, with made-up runners: the order of work, what is refused, and the ways to a runner. */
import { afterEach, describe, expect, test } from 'bun:test'
import { WS_OPENED, type CallAnswer, type MachineCall, type MachineSpec } from '../../platform-api/src/modules/own-machines/wire/messages.ts'
import { CLOSED, Mux, type Header, type MuxStream } from '../../platform-api/src/modules/own-machines/wire/mux.ts'
import { runnerLabels, volumeSpec } from '../../platform-api/src/modules/runners/provider.ts'
import { FakeRunnerProvider, type FakeRunnerProviderOptions } from '../../platform-api/src/modules/runners/providers/fake.ts'
import { SnapshotError, type VolumeSnapshots } from '../../platform-api/src/modules/runners/volume-snapshots.ts'
import { Refusal } from '../src/refusal.ts'
import { Work } from '../src/work.ts'

const IMAGE = `sha256:${'a'.repeat(64)}`
const cleanups: Array<() => void> = []
afterEach(() => cleanups.splice(0).forEach((c) => c()))

const spec = (workspaceId = Bun.randomUUIDv7(), over: Partial<MachineSpec> = {}): MachineSpec => ({ orgId: Bun.randomUUIDv7(), workspaceId, runnerInstanceId: Bun.randomUUIDv7(), image: IMAGE, resourceClass: 'small', sizeGiB: 10, env: {}, bootstrapToken: 'secret-token', ...over })

function machine(options: FakeRunnerProviderOptions = {}, snapshots: Partial<VolumeSnapshots> = {}) {
  const runners = new FakeRunnerProvider(options)
  const logs: Array<Record<string, unknown>> = []
  const say = (event: string, fields: Record<string, unknown> = {}) => void logs.push({ event, ...fields })
  const work = new Work({ runners, snapshots: snapshots as VolumeSnapshots, mayUse: (image) => image === IMAGE, ca: null, specOf: ({ sizeGiB, ...rest }) => ({ ...rest, volume: { ...volumeSpec(rest.resourceClass), sizeGiB }, security: { profile: 'none' }, labels: runnerLabels(rest) }) }, { info: say, warn: say })
  const wire = (to: () => Mux) => ({ send: (frame: Uint8Array) => void queueMicrotask(() => to().receive(frame)), bufferedAmount: 0, close: () => {} })
  const platform: Mux = new Mux(wire(() => here), { isOpener: true, onOpen: (s) => s.close(CLOSED.unknown), onDown: () => {} })
  const here: Mux = new Mux(wire(() => platform), { isOpener: false, onOpen: (stream, header) => work.asked(stream, header as never), onDown: () => {} })
  const begin = (header: Header): MuxStream => platform.begin(header)
  const ask = (call: MachineCall | string) =>
    new Promise<CallAnswer>((resolve, reject) => {
      const stream = begin({ k: 'call' })
      stream.handle({ onMessage: (m) => resolve(JSON.parse(m as string)), onClose: (code, reason) => reject(new Error(`${code} ${reason}`)) })
      stream.send(typeof call === 'string' ? call : JSON.stringify(call))
      stream.end()
    })
  cleanups.push(() => void runners.close?.())
  return { runners, work, logs, ask, begin }
}
const refOf = (answer: CallAnswer): string => {
  if (!answer.ok) throw new Error(answer.message)
  return (answer.result as { ref: string }).ref
}

describe('the order of work', () => {
  test('a delete that comes while its start still works waits, and finds what that made', async () => {
    const { runners, ask, work } = machine()
    const mine = spec()
    await ask({ do: 'ensureVolume', spec: mine })
    const old = refOf(await ask({ do: 'create', spec: mine }))
    runners.hang('wake')
    const waking = ask({ do: 'wake', ref: old, spec: { ...mine, runnerInstanceId: Bun.randomUUIDv7() } })
    await Bun.sleep(20)
    const deleting = ask({ do: 'delete', ref: old })
    const other = await ask({ do: 'ensureVolume', spec: spec() })
    expect(other.ok).toBe(true)
    // looking is never in anybody's way
    expect((await ask({ do: 'status', ref: old })).ok).toBe(true)
    expect([runners.calls.delete, work.busy]).toEqual([0, 1])
    runners.release('wake')
    await Promise.all([waking, deleting])
    expect(runners.calls.delete).toBe(1)
    expect(work.busy).toBe(0)
  })

  test('what fails does not stop what comes after it', async () => {
    const { runners, ask, work } = machine()
    const mine = spec()
    runners.failNext('create', 1)
    const [first, second] = await Promise.all([ask({ do: 'create', spec: mine }), ask({ do: 'create', spec: mine })])
    expect([first.ok, second.ok, work.busy]).toEqual([false, true, 0])
  })
})

describe('what is refused', () => {
  test('an image that this machine does not know, for a new runner and for one that wakes', async () => {
    const { runners, ask } = machine()
    const mine = spec(undefined, { image: 'evil.test/runner:latest' })
    expect(await ask({ do: 'create', spec: mine })).toMatchObject({ ok: false, code: 'image_missing' })
    expect(await ask({ do: 'wake', ref: 'x', spec: mine })).toMatchObject({ ok: false, code: 'image_missing' })
    expect([runners.calls.create, runners.calls.wake]).toEqual([0, 0])
  })

  test('work that this program does not know, and what is no work at all', async () => {
    const { ask } = machine()
    for (const text of ['{"do":"exec","command":"id"}', '{}', 'no json', '[]', JSON.stringify({ do: 'start', ref: '--privileged' }), JSON.stringify({ do: 'start', ref: 'a b' })]) expect([text, await ask(text)]).toEqual([text, expect.objectContaining({ ok: false, code: 'invalid' })])
  })

  test('the platform hears what went wrong, with the code for it, and no secret', async () => {
    const said: Array<[Error, string]> = [
      [new Refusal('image_missing', 'x'), 'image_missing'],
      [new SnapshotError('not_found', 'x'), 'not_found'],
      [new Error('write /var/lib/docker: no space left on device'), 'no_space'],
      [new Error('No such image: abc'), 'image_missing'],
      [new TypeError('a wrong name'), 'invalid'],
      [new Error('docker: Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789'), 'failed'],
    ]
    for (const [err, code] of said) {
      const { ask, logs } = machine({}, { listSnapshots: () => Promise.reject(err) })
      const answer = await ask({ do: 'listSnapshots', volumeRef: 'v' })
      expect(answer).toMatchObject({ ok: false, code } as object)
      expect(JSON.stringify([answer, logs])).not.toContain('abcdefghijklmnopqrstuvwxyz')
    }
  })

  test('a log names the workspace and never a token or a variable', async () => {
    const { ask, logs } = machine()
    const mine = spec(undefined, { env: { NEXGILE_X: 'value-of-x' } })
    await ask({ do: 'create', spec: mine })
    expect(logs[0]).toMatchObject({ event: 'work.done', work: 'create', workspace: mine.workspaceId, instance: mine.runnerInstanceId })
    expect(JSON.stringify(logs)).not.toMatch(/secret-token|value-of-x/)
  })
})

describe('the ways to a runner', () => {
  /** A runner that says which headers it got, sends everything back, and closes with 4001 when it is told to. */
  async function withRunner() {
    const seen: Array<Record<string, string>> = []
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(req, s) {
        if (new URL(req.url).pathname === '/health') return new Response('{"status":"ok"}', { status: 200 })
        seen.push(Object.fromEntries(req.headers))
        return s.upgrade(req, { headers: { 'sec-websocket-protocol': 'nexgile.v1' } }) ? undefined : new Response('no', { status: 400 })
      },
      websocket: {
        message(ws, message) {
          if (message === 'close') ws.close(4001, 'told to')
          else ws.send(message)
        },
      },
    })
    cleanups.push(() => void server.stop(true))
    const made = machine({ endpoint: () => ({ rpcUrl: `ws://127.0.0.1:${server.port}/rpc`, healthUrl: `http://127.0.0.1:${server.port}/health` }) as never })
    const ref = refOf(await made.ask({ do: 'create', spec: spec() }))
    await made.ask({ do: 'start', ref })
    return { ...made, ref, seen }
  }
  const health = (begin: (header: Header) => MuxStream, ref: string) => new Promise((resolve) => begin({ k: 'health', ref }).handle({ onMessage: (m) => resolve(JSON.parse(m as string)) }))

  test('its health; of one that is not there: nothing, and no error', async () => {
    const { begin, ref, ask } = await withRunner()
    expect(await health(begin, ref)).toEqual({ status: 200, body: '{"status":"ok"}' })
    await ask({ do: 'stop', ref, graceSeconds: 0 })
    expect(await health(begin, ref)).toEqual({ status: null, body: '' })
    expect(await health(begin, 'nobody')).toEqual({ status: null, body: '' })
  })

  test('a connection with the token that the platform signed, in both kinds of messages, and its end with the code', async () => {
    const { begin, ref, seen } = await withRunner()
    const stream = begin({ k: 'ws', ref, headers: { authorization: 'Bearer signed', 'sec-websocket-protocol': 'nexgile.v1', cookie: 'no', host: 'elsewhere.test' } })
    const got: unknown[] = []
    const over = new Promise((resolve) => stream.handle({ onMessage: (m) => void got.push(m), onClose: (code, reason) => resolve([code, reason]) }))
    // before the runner answered: kept until it does
    stream.send('text')
    stream.send(new Uint8Array([0, 255, 7]))
    stream.send(new Uint8Array(3 * 1024 * 1024).fill(9))
    stream.send('close')
    expect(await over).toEqual([4001, 'told to'])
    expect(got.length).toBe(4)
    expect(got.slice(0, 3)).toEqual([WS_OPENED, 'text', new Uint8Array([0, 255, 7])])
    expect((got[3] as Uint8Array).byteLength).toBe(3 * 1024 * 1024)
    expect(seen[0]).toMatchObject({ authorization: 'Bearer signed', 'sec-websocket-protocol': 'nexgile.v1' })
    expect(seen[0]!.cookie).toBeUndefined()
    expect(seen[0]!.host).toStartWith('127.0.0.1')
  })

  test('to a runner that is not there: closed, and said so', async () => {
    const { begin } = await withRunner()
    const code = await new Promise<number>((resolve) => begin({ k: 'ws', ref: 'nobody', headers: {} }).handle({ onMessage: () => {}, onClose: (c) => resolve(c) }))
    expect(code).toBe(CLOSED.gone)
  })

  test('to a runner that does not listen yet: closed, and never said to be open', async () => {
    const made = machine({ endpoint: () => ({ rpcUrl: 'ws://127.0.0.1:9/rpc', healthUrl: 'http://127.0.0.1:9/health' }) as never })
    const ref = refOf(await made.ask({ do: 'create', spec: spec() }))
    await made.ask({ do: 'start', ref })
    const got: unknown[] = []
    const code = await new Promise<number>((resolve) => made.begin({ k: 'ws', ref, headers: {} }).handle({ onMessage: (m) => void got.push(m), onClose: (c) => resolve(c) }))
    expect([code, got]).toEqual([CLOSED.gone, []])
  })
})
