/**
 * One part of a scenario in a process of its own (OPS-08's GA). GA's parts are separate load generators, as staging's
 * are separate machines: the co-editing editors' work (each edit reaches 49 others) must not hold up the timers that
 * pace L1's requests and time their answers, or the run measures the driver instead of the servers. A local GA run
 * at `--scale 0.01` in one process lagged its own event loop by 1.1 s (p95) and measured 1.2 s for API requests the
 * server answered in 89 ms.
 *
 * The parent runs `runPart(name, spec, ctx)`; the child (`bun infra/load/driver/part.ts <spec> <out>`) reads OPS-04's
 * store itself, writes its run as JSON to `<out>` with what it read from the store already in its metrics, and prints
 * its log lines, which the parent logs. The child exits when its parent is gone.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { L1 } from '../scenarios/L1-api.ts'
import { gatewayLoad, type planL2 } from '../scenarios/L2-gateway.ts'
import { L3 } from '../scenarios/L3-runners.ts'
import { coediting, type CoeditShare } from '../scenarios/L6-coediting.ts'
import type { ScenarioContext, ScenarioRun } from '../scenarios/types.ts'
import { ServerMetrics } from './store.ts'

export type PartSpec =
  | { kind: 'L1' | 'L3'; scale: number; durationMs: number }
  | { kind: 'L2'; scale: number; durationMs: number; plan: ReturnType<typeof planL2> }
  | { kind: 'coediting'; durationMs: number; perDoc: number[]; plan: Record<string, number>; share: CoeditShare }

export const PART_ENTRY = fileURLToPath(import.meta.url)

/** The part's run in this process. */
export function runSpec(spec: PartSpec, ctx: ScenarioContext): Promise<ScenarioRun> {
  switch (spec.kind) {
    case 'L1':
      return L1.run(ctx)
    case 'L3':
      return L3.run(ctx)
    case 'L2':
      return gatewayLoad(ctx, spec.plan)
    case 'coediting':
      return coediting(ctx, spec.perDoc, spec.plan, spec.share)
  }
}

/** A run with what the part read from the store merged in, as `run.ts` merges a whole scenario's. */
export function withServerMetrics(run: ScenarioRun, server: ServerMetrics): ScenarioRun {
  const notCollected: Record<string, string> = { ...(run.notCollected ?? {}) }
  for (const name of Object.keys(server.metrics)) delete notCollected[name]
  Object.assign(notCollected, server.notCollected)
  return { ...run, metrics: { ...run.metrics, ...server.metrics }, ...(Object.keys(notCollected).length ? { notCollected } : {}) }
}

/** Calls `onLine` for each line of a stream as it arrives. */
async function eachLine(stream: ReadableStream<Uint8Array>, onLine: (line: string) => void): Promise<void> {
  const decoder = new TextDecoder()
  let rest = ''
  for await (const chunk of stream) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n')
    rest = lines.pop() ?? ''
    for (const line of lines) if (line) onLine(line)
  }
  if (rest) onLine(rest)
}

/** Runs `spec` in a child process and answers its run; its log lines go to `ctx.log`. */
export async function runPart(name: string, spec: PartSpec, ctx: ScenarioContext): Promise<ScenarioRun> {
  if (ctx.env !== 'local') throw new Error(`${name} in a process of its own runs locally; staging's parts run on the load generators (#580 A)`)
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-load-part-'))
  const out = join(dir, 'run.json')
  const child = Bun.spawn(['bun', PART_ENTRY, JSON.stringify({ ...spec, parent: process.pid }), out], { stdout: 'pipe', stderr: 'pipe', env: { ...process.env } })
  const kill = () => child.kill()
  process.once('exit', kill)
  try {
    const errors: string[] = []
    const [code] = await Promise.all([child.exited, eachLine(child.stdout, ctx.log), eachLine(child.stderr, (line) => errors.push(line))])
    if (code !== 0) throw new Error(`${name}'s process exited ${code}${errors.length ? `: ${errors.slice(-3).join(' / ')}` : ''}`)
    return JSON.parse(readFileSync(out, 'utf8')) as ScenarioRun
  } finally {
    process.off('exit', kill)
    rmSync(dir, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const [specJson, out] = process.argv.slice(2)
  if (!specJson || !out) {
    console.error('Usage: bun infra/load/driver/part.ts <spec as JSON> <out.json> (GA starts it)')
    process.exit(64)
  }
  const spec = JSON.parse(specJson) as PartSpec & { parent: number }
  // a part outlives no parent: a GA run stopped by a timeout stops its parts
  setInterval(() => {
    try {
      process.kill(spec.parent, 0)
    } catch {
      process.exit(1)
    }
  }, 5_000).unref()
  try {
    const { defaultStore, settleSeconds } = await import('../run.ts')
    const choice = await defaultStore('local')
    const server = new ServerMetrics(choice.store, choice.why)
    const ctx: ScenarioContext = {
      env: 'local',
      scale: 'scale' in spec ? spec.scale : 1,
      durationMs: spec.durationMs,
      log: (line) => console.log(line),
      server,
      settle: () => Bun.sleep(settleSeconds('local', process.env) * 1000),
    }
    writeFileSync(out, JSON.stringify(withServerMetrics(await runSpec(spec, ctx), server)))
    process.exit(0)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
