/**
 * How long a call takes over gRPC, and the same call over REST (BLD-11):
 *
 *   TEST_DATABASE_URL=postgres://… bun run scripts/measure-grpc.ts [seconds of a round] [rounds]
 *
 * It starts the program as a process of its own, and does the same over both interfaces in turns, so that what else happens on the machine falls on both.
 * It prints the calls in a second, and how long the middle one and the slowest of a hundred took, for one caller and for sixteen at once.
 *
 * The callers are JavaScript, and what their gRPC library needs is a part of these times. To measure with a client in another language, set `HOLD=100`:
 * for so many seconds the program waits for it, at the addresses and with the access key that are printed first.
 */
import { Agent, request } from 'node:http'
import { addKey, type TestCaller } from '../src/__tests__/callers.ts'
import { activate } from '../src/__tests__/orders.ts'
import { killProcess, startProcess } from '../src/__tests__/own-process.ts'
import { callingWorld, STARTS, WORKFLOWS } from '../src/__tests__/programs-world.ts'
import { until } from '../src/__tests__/test-runs.ts'
import { company, freePorts, grpcPart, TestClient } from '../src/grpc/__tests__/grpc-world.ts'

const [seconds = 2, rounds = 4] = process.argv.slice(2).map(Number)
const quantile = (times: readonly number[], share: number): number => times.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(times.length * share) - 1)] ?? 0
const AREA = '/api/v1/areas/finance'

const [w, c, ports] = await Promise.all([callingWorld(), company(), freePorts()])
try {
  const first = await w.t.start({ fetch: undefined })
  await activate(first, WORKFLOWS)
  const key: TestCaller = await addKey(first, 'finance', 'operator')
  await first.stop()
  const program = await startProcess(w.t, `${w.text}${grpcPart(ports, c, { isPlain: true })}`)
  const agent = new Agent({ keepAlive: true, maxSockets: 32 })
  const { hostname, port } = new URL(program.url)
  /** As a library for programs does it: one line that stays open for each call at a time. */
  const rest = (method: string, path: string, body?: unknown): Promise<any> => new Promise((done, fail) => {
    const text = body === undefined ? undefined : JSON.stringify(body)
    const asked = request({ agent, hostname, port, method, path, headers: { ...key.headers, ...(text && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) }) } }, (answer) => {
      const pieces: Buffer[] = []
      answer.on('data', (piece: Buffer) => pieces.push(piece)).on('error', fail).on('end', () => {
        const said = Buffer.concat(pieces).toString('utf8')
        if (answer.statusCode! >= 300) fail(new Error(`${method} ${path}: ${answer.statusCode} ${said}`))
        else done(JSON.parse(said))
      })
    })
    asked.on('error', fail).end(text)
  })
  const client = new TestClient(ports.port, { isPlain: true, who: key, address: `127.0.0.1:${ports.port}` })
  await client.good('Runs.List', { area: 'finance' })
  const run: string = (await client.good('Runs.Start', { area: 'finance', workflow: 'returns', input: { order: 'the one that is read' } })).runId
  await until('it is over', async () => (await rest('GET', `${AREA}/runs/${run}`)).state === 'done', 60_000)

  if (process.env.HOLD) {
    console.log(JSON.stringify({ url: program.url, grpc: ports.port, run, authorization: key.headers.authorization, pid: program.child.pid }))
    await Bun.sleep(Number(process.env.HOLD) * 1_000)
  }
  let orders = 0
  const WAYS: Record<string, { rest(): Promise<unknown>; grpc(): Promise<unknown> }> = {
    'read a run': { rest: () => rest('GET', `${AREA}/runs/${run}`), grpc: () => client.good('Runs.Get', { area: 'finance', run }) },
    'list 50 runs': { rest: () => rest('GET', `${AREA}/runs`), grpc: () => client.good('Runs.List', { area: 'finance' }) },
    'start a run': {
      rest: () => rest('POST', STARTS('returns'), { input: { order: `R-${++orders}` } }), grpc: () => client.good('Runs.Start', { area: 'finance', workflow: 'returns', input: { order: `G-${++orders}` } }),
    },
  }
  const round = async (atOnce: number, one: () => Promise<unknown>, forMs: number): Promise<{ times: number[]; ms: number }> => {
    const times: number[] = []
    const began = performance.now()
    await Promise.all(Array.from({ length: atOnce }, async () => {
      while (performance.now() - began < forMs) {
        const at = performance.now()
        await one()
        times.push(performance.now() - at)
      }
    }))
    return { times, ms: performance.now() - began }
  }
  for (const [what, ways] of Object.entries(WAYS)) for (const atOnce of [1, 16]) {
    const all = { rest: { times: [] as number[], ms: 0 }, grpc: { times: [] as number[], ms: 0 } }
    for (const way of ['rest', 'grpc'] as const) await round(atOnce, ways[way], 300)
    for (let n = 0; n < rounds; n++) for (const way of n % 2 === 0 ? ['rest', 'grpc'] as const : ['grpc', 'rest'] as const) {
      const { times, ms } = await round(atOnce, ways[way], seconds * 1_000)
      all[way].times.push(...times)
      all[way].ms += ms
    }
    const told = ({ times, ms }: { times: number[]; ms: number }): string => `${(times.length / ms * 1_000).toFixed(0).padStart(5)} a second, middle ${quantile(times, 0.5).toFixed(1).padStart(5)} ms, 99 of 100 below ${quantile(times, 0.99).toFixed(1).padStart(6)} ms`
    console.log(`${what}, ${atOnce} at once\n  REST ${told(all.rest)}\n  gRPC ${told(all.grpc)}`)
  }
  client.close()
  agent.destroy()
  await killProcess(program, 'SIGTERM')
} finally {
  await w.t.drop()
  await w.receiver.stop()
  await c.remove()
}
process.exit(0)
