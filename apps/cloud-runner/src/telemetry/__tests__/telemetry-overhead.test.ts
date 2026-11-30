/**
 * RUN-12's non-functional criteria on the real runner (dev mode): logging and metrics add under 1 ms p95 per RPC
 * (10,000 `LLM_Connection:list` calls over one WebSocket, operator telemetry on and off) and under 2% CPU on an idle
 * runner exporting every 15 s (the process's utime + stime from `/proc/<pid>/stat`, on and off, over the same idle
 * window: 30 s, or 5 minutes with `RUN12_LONG=1`). Linux only (reads `/proc`); prints both numbers.
 *
 * A measurement, so it runs only with `RUN12_OVERHEAD=1` on an otherwise idle machine: inside a full `bun test`, other
 * files' load swings the numbers by more than the budget. Without it the file skips and says so.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { connectRpc } from '../../__tests__/helpers/rpc-client.ts'
import { spawnRunner, type RunnerProcess } from '../../__tests__/helpers/runner-process.ts'

const LONG = process.env.RUN12_LONG === '1'
const onLinux = existsSync('/proc/self/stat')
const asked = process.env.RUN12_OVERHEAD === '1'
if (!asked) console.log('[telemetry-overhead] skipped: set RUN12_OVERHEAD=1 to measure (needs an otherwise idle Linux machine)')
else if (!onLinux) console.log('[telemetry-overhead] skipped: needs Linux (reads /proc/<pid>/stat)')
const CALLS = 10_000

const runners: RunnerProcess[] = []
let receiver: ReturnType<typeof Bun.serve> | null = null

afterAll(async () => {
  for (const r of runners) if (r.proc.exitCode === null) await r.stop()
  receiver?.stop(true)
})

async function start(telemetry: boolean): Promise<RunnerProcess> {
  receiver ??= Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: async req => { await req.arrayBuffer(); return Response.json({}) } })
  const r = await spawnRunner({
    mode: 'dev',
    env: telemetry ? { NEXGILE_RUNNER_OTLP_ENDPOINT: `http://127.0.0.1:${receiver.port}`, NEXGILE_RUNNER_OTLP_INTERVAL_MS: '15000' } : {},
  })
  runners.push(r)
  await r.waitReady(40_000)
  return r
}

/** Milliseconds of p50 and p95 for `CALLS` calls, one after another over one connection (after 500 to warm up). */
async function rpcTimes(r: RunnerProcess): Promise<{ p50: number; p95: number }> {
  const conn = await connectRpc(r.rpcUrl, r.dirs.devToken)
  for (let i = 0; i < 500; i++) await conn.invoke('LLM_Connection:list')
  const times: number[] = []
  for (let i = 0; i < CALLS; i++) {
    const t = performance.now()
    await conn.invoke('LLM_Connection:list')
    times.push(performance.now() - t)
  }
  await conn.close()
  times.sort((a, b) => a - b)
  return { p50: times[Math.floor(CALLS * 0.5)]!, p95: times[Math.floor(CALLS * 0.95)]! }
}

/** CPU seconds (user + system) the process used so far. */
function cpuSeconds(pid: number): number {
  const fields = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]!.split(' ')
  const ticks = Number(fields[11]) + Number(fields[12])
  return ticks / 100
}

describe.skipIf(!onLinux || !asked)('telemetry overhead (RUN-12)', () => {
  it('adds under 1 ms p95 per RPC', async () => {
    const off = await start(false)
    const without = await rpcTimes(off)
    await off.stop()
    const on = await start(true)
    const withTelemetry = await rpcTimes(on)
    await on.stop()
    console.log(`[telemetry-overhead] ${CALLS} LLM_Connection:list: off p50 ${without.p50.toFixed(3)} ms p95 ${without.p95.toFixed(3)} ms; on p50 ${withTelemetry.p50.toFixed(3)} ms p95 ${withTelemetry.p95.toFixed(3)} ms; p95 difference ${(withTelemetry.p95 - without.p95).toFixed(3)} ms`)
    expect(withTelemetry.p95 - without.p95).toBeLessThan(1)
  }, 240_000)

  it('adds under 2% CPU on an idle runner exporting every 15 s', async () => {
    const windowMs = (LONG ? 5 : 0.5) * 60_000
    const measure = async (telemetry: boolean) => {
      const r = await start(telemetry)
      await Bun.sleep(5_000) // past the start-up work
      const before = cpuSeconds(r.proc.pid)
      await Bun.sleep(windowMs)
      const used = cpuSeconds(r.proc.pid) - before
      await r.stop()
      return used / (windowMs / 1000)
    }
    const off = await measure(false)
    const on = await measure(true)
    console.log(`[telemetry-overhead] idle ${windowMs / 60_000} min: CPU off ${(off * 100).toFixed(2)}%, on ${(on * 100).toFixed(2)}%, difference ${((on - off) * 100).toFixed(2)} points`)
    expect(on - off).toBeLessThan(0.02)
  }, (LONG ? 12 : 3) * 60_000)
})
