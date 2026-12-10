/**
 * The local stand-in for OPS-04's "backend unreachable for 10 minutes" check (step 2, acceptance criteria): with the
 * telemetry backend gone, platform-api's p95 latency stays within 10 percent of its value before, and the collector's
 * dropped-records counters show the loss. Staging's own run waits for the staging collector (#580, section A).
 *
 *   NEXGILE_OTEL_ENABLED=1 OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:14318 PLATFORM_LOG_FORMAT=json bun run cloud:dev
 *   bun run infra/observability/collector/outage-check.ts [--outage-minutes 10] [--baseline-minutes 3] [--report <file>]
 *
 * It runs staging's collector configuration (staging.yaml) with only what ties it to a cluster swapped for the local
 * stack (`outageCollectorConfig`): OTLP on 127.0.0.1:14318, which platform-api sends its spans to; a scrape of
 * platform-api's internal listener with the stack's PLATFORM_METRICS_TOKEN (infra/.env.local, written to a temporary
 * file and never printed) instead of the pods on its node; platform-api's log file instead of /var/log/pods; and a fake
 * Grafana Cloud on loopback instead of the real one. The processors, the bounded queue, the retries and the pipelines
 * are staging's, unchanged. Then: a baseline with the backend up, the backend stopped for the outage while the same
 * load runs, and the backend back for two minutes. It exits 0 when every check passes, 1 when one fails, 2 when the
 * stack or Docker is not there.
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export const COLLECTOR_IMAGE = 'grafana/otel-lgtm:0.41.2'
export const OTELCOL = '/otel-lgtm/otelcol-contrib/otelcol-contrib'
export const OUTAGE_PORTS = { otlp: 14318, backend: 14319, telemetry: 18888, health: 13134 } as const

type Yaml = Record<string, any>

export interface OutagePaths {
  /** Where the collector container finds platform-api's log file. */
  logFile: string
  /** Where the collector container finds the metrics token file. */
  tokenFile: string
  /** The checkpoint folder inside the container. */
  checkpoints: string
}

/**
 * staging.yaml with only its cluster ties swapped for the local stack: every processor, the exporter's queue and
 * retries, and every pipeline stay as they are.
 */
export function outageCollectorConfig(staging: string, internalTarget: string, paths: OutagePaths, ports = OUTAGE_PORTS): Yaml {
  const config = Bun.YAML.parse(staging) as Yaml
  config.receivers.otlp.protocols.http.endpoint = `127.0.0.1:${ports.otlp}`
  config.receivers['prometheus/services'] = {
    config: {
      scrape_configs: [{
        job_name: 'nexgile-platform-api',
        scrape_interval: '15s',
        scrape_timeout: '10s',
        metrics_path: '/metrics',
        authorization: { type: 'Bearer', credentials_file: paths.tokenFile },
        static_configs: [{ targets: [internalTarget] }],
      }],
    },
  }
  config.receivers['prometheus/collector'].config.scrape_configs[0].static_configs = [{ targets: [`127.0.0.1:${ports.telemetry}`] }]
  config.receivers['prometheus/collector'].config.scrape_configs[0].relabel_configs = [{ target_label: 'instance', replacement: 'outage-check' }]
  // platform-api's log file holds the bare JSON lines, not CRI lines
  config.receivers.filelog.include = [paths.logFile]
  config.receivers.filelog.operators = config.receivers.filelog.operators.filter((op: Yaml) => op.type !== 'container')
  config.receivers.filelog.operators = config.receivers.filelog.operators.map((op: Yaml) =>
    op.id === 'text' ? { ...op, value: 'cloud-dev/platform-api.log' } : op)
  config.extensions.health_check.endpoint = `127.0.0.1:${ports.health}`
  config.extensions['basicauth/grafana_cloud'].client_auth = { username: 'outage-check', password: 'outage-check' }
  config.extensions['file_storage/checkpoints'].directory = paths.checkpoints
  config.exporters['otlp_http/grafana_cloud'].endpoint = `http://127.0.0.1:${ports.backend}`
  config.service.telemetry.metrics.readers[0].pull.exporter.prometheus = { host: '127.0.0.1', port: ports.telemetry }
  return config
}

/** The `p`th percentile (0 to 100) of `values`, nearest rank. */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return Number.NaN
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]!
}

/** The sum of every sample of the families named in a Prometheus text exposition. */
export function counterSum(exposition: string, name: RegExp): number {
  let total = 0
  for (const line of exposition.split('\n')) {
    if (line.startsWith('#') || line.trim() === '') continue
    const metric = line.slice(0, line.search(/[{\s]/))
    if (name.test(metric)) total += Number(line.slice(line.lastIndexOf(' ') + 1)) || 0
  }
  return total
}

export const LOST = /^otelcol_exporter_(send|enqueue)_failed_(spans|metric_points|log_records)(_total)?$/
export const SENT = /^otelcol_exporter_sent_(spans|metric_points|log_records)(_total)?$/

interface Args {
  outageMinutes: number
  baselineMinutes: number
  recoveryMinutes: number
  rps: number
  report?: string
}

function parseArgs(argv: string[]): Args {
  const args: Args = { outageMinutes: 10, baselineMinutes: 3, recoveryMinutes: 2, rps: 20 }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const next = () => {
      const v = argv[++i]
      if (v === undefined) throw new Error(`${a} needs a value`)
      return v
    }
    if (a === '--outage-minutes') args.outageMinutes = Number(next())
    else if (a === '--baseline-minutes') args.baselineMinutes = Number(next())
    else if (a === '--recovery-minutes') args.recoveryMinutes = Number(next())
    else if (a === '--rps') args.rps = Number(next())
    else if (a === '--report') args.report = next()
    else throw new Error(`unknown argument ${a}`)
  }
  for (const [k, v] of Object.entries(args)) if (k !== 'report' && !(Number(v) > 0)) throw new Error(`--${k} must be a positive number`)
  return args
}

function envFile(path: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (m) out[m[1]!] = m[2]!.replace(/^"(.*)"$/, '$1')
  }
  return out
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const log = (msg: string) => console.error(`[outage-check] ${msg}`)

/** A fake OTLP backend: answers 200 to every export and counts them by signal. */
function startBackend(port: number, counts: Record<string, number>) {
  return Bun.serve({
    hostname: '127.0.0.1',
    port,
    async fetch(req) {
      await req.arrayBuffer()
      const signal = new URL(req.url).pathname.split('/').pop() ?? 'other'
      counts[signal] = (counts[signal] ?? 0) + 1
      return new Response(null, { status: 200 })
    },
  })
}

async function main(): Promise<number> {
  let args: Args
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(`[outage-check] ${(error as Error).message}`)
    return 2
  }
  const root = resolve(import.meta.dir, '..', '..', '..')
  const envPath = join(root, 'infra', '.env.local')
  const logPath = join(root, 'infra', '.data', 'logs', 'platform-api.log')
  if (!existsSync(envPath) || !existsSync(logPath)) {
    log('the local stack is not there: start it with `bun run cloud:dev` (see this file\'s header)')
    return 2
  }
  const env = envFile(envPath)
  const publicPort = env.NEXGILE_DEV_PLATFORM_PORT ?? '4100'
  const internalPort = env.NEXGILE_DEV_PLATFORM_INTERNAL_PORT ?? '4101'
  const token = env.PLATFORM_METRICS_TOKEN
  const target = `http://127.0.0.1:${publicPort}/api/v1/does-not-exist`
  if (!token) {
    log('infra/.env.local has no PLATFORM_METRICS_TOKEN')
    return 2
  }
  if (!(await fetch(target).then((r) => r.status === 404, () => false))) {
    log(`platform-api does not answer at 127.0.0.1:${publicPort}`)
    return 2
  }
  if (spawnSync('docker', ['image', 'inspect', COLLECTOR_IMAGE]).status !== 0) {
    log(`Docker or ${COLLECTOR_IMAGE} is not here`)
    return 2
  }

  const dir = mkdtempSync(join(tmpdir(), 'ops04-outage-'))
  const name = `ops04-outage-collector-${process.pid}`
  const counts: Record<string, number> = {}
  let backend: ReturnType<typeof startBackend> | null = startBackend(OUTAGE_PORTS.backend, counts)
  try {
    mkdirSync(join(dir, 'checkpoints'))
    writeFileSync(join(dir, 'token'), token, { mode: 0o644 })
    const config = outageCollectorConfig(readFileSync(join(import.meta.dir, 'staging.yaml'), 'utf8'), `127.0.0.1:${internalPort}`, {
      logFile: '/var/log/nexgile/platform-api.log',
      tokenFile: '/etc/outage/token',
      checkpoints: '/var/lib/nexgile-otelcol',
    })
    writeFileSync(join(dir, 'config.yaml'), Bun.YAML.stringify(config, null, 2))
    chmodSync(dir, 0o755)
    chmodSync(join(dir, 'checkpoints'), 0o777)
    chmodSync(join(dir, 'config.yaml'), 0o644)
    const run = spawnSync('docker', ['run', '-d', '--rm', '--name', name, '--network', 'host',
      '-v', `${join(dir, 'config.yaml')}:/etc/outage/config.yaml:ro`, '-v', `${join(dir, 'token')}:/etc/outage/token:ro`,
      '-v', `${logPath}:/var/log/nexgile/platform-api.log:ro`, '-v', `${join(dir, 'checkpoints')}:/var/lib/nexgile-otelcol`,
      '--memory', '512m', '--entrypoint', OTELCOL, COLLECTOR_IMAGE, '--config=/etc/outage/config.yaml'], { encoding: 'utf8' })
    if (run.status !== 0) {
      log(`the collector did not start: ${run.stderr.trim()}`)
      return 2
    }
    const healthy = async () => fetch(`http://127.0.0.1:${OUTAGE_PORTS.health}/ready`).then((r) => r.ok, () => false)
    for (let i = 0; i < 60 && !(await healthy()); i++) await sleep(1000)
    if (!(await healthy())) {
      log(`the collector is not ready: ${spawnSync('docker', ['logs', '--tail', '20', name], { encoding: 'utf8' }).stderr}`)
      return 2
    }
    log('collector ready (staging.yaml, local ties); load starts')

    const telemetry = async () => fetch(`http://127.0.0.1:${OUTAGE_PORTS.telemetry}/metrics`).then((r) => r.text(), () => '')
    const memoryMiB = () => {
      const out = spawnSync('docker', ['stats', '--no-stream', '--format', '{{.MemUsage}}', name], { encoding: 'utf8' }).stdout.trim()
      const m = /^([\d.]+)(KiB|MiB|GiB)/.exec(out)
      return m ? Number(m[1]) * (m[2] === 'GiB' ? 1024 : m[2] === 'KiB' ? 1 / 1024 : 1) : Number.NaN
    }

    type Phase = 'baseline' | 'outage' | 'recovery'
    let phase = 'baseline' as Phase
    const latencies: Record<Phase, number[]> = { baseline: [], outage: [], recovery: [] }
    const errors: Record<Phase, number> = { baseline: 0, outage: 0, recovery: 0 }
    let stop = false
    const inFlight = new Set<Promise<void>>()
    const loader = (async () => {
      const gap = 1000 / args.rps
      let next = performance.now()
      while (!stop) {
        const at = phase
        const started = performance.now()
        const p = fetch(target).then(
          async (r) => {
            await r.arrayBuffer()
            if (r.status !== 404) errors[at]++
            latencies[at].push(performance.now() - started)
          },
          () => {
            errors[at]++
          },
        )
        inFlight.add(p)
        void p.finally(() => inFlight.delete(p))
        next += gap
        await sleep(Math.max(0, next - performance.now()))
      }
    })()

    const memory: number[] = []
    const watch = setInterval(() => memory.push(memoryMiB()), 15_000)
    await sleep(args.baselineMinutes * 60_000)
    const beforeOutage = await telemetry()
    const sentAtOutage = { ...counts }
    phase = 'outage'
    backend.stop(true)
    backend = null
    log(`backend stopped for ${args.outageMinutes} minutes`)
    await sleep(args.outageMinutes * 60_000)
    const afterOutage = await telemetry()
    phase = 'recovery'
    const sentBeforeRecovery = Object.values(counts).reduce((a, b) => a + b, 0)
    backend = startBackend(OUTAGE_PORTS.backend, counts)
    log(`backend back for ${args.recoveryMinutes} minutes`)
    await sleep(args.recoveryMinutes * 60_000)
    stop = true
    await loader
    await Promise.all([...inFlight])
    clearInterval(watch)
    const afterRecovery = await telemetry()
    const sentAfterRecovery = Object.values(counts).reduce((a, b) => a + b, 0)

    const p95 = { baseline: percentile(latencies.baseline, 95), outage: percentile(latencies.outage, 95), recovery: percentile(latencies.recovery, 95) }
    const p50 = { baseline: percentile(latencies.baseline, 50), outage: percentile(latencies.outage, 50), recovery: percentile(latencies.recovery, 50) }
    const lostDuringOutage = counterSum(afterOutage, LOST) - counterSum(beforeOutage, LOST)
    const maxMemory = Math.max(...memory.filter(Number.isFinite))
    const checks: Array<[string, boolean, string]> = [
      ['platform-api p95 during the outage within 10% of before', p95.outage <= p95.baseline * 1.1, `${p95.outage.toFixed(2)} ms against ${p95.baseline.toFixed(2)} ms (${((p95.outage / p95.baseline - 1) * 100).toFixed(1)}%)`],
      ['no request failed', errors.baseline + errors.outage + errors.recovery === 0, `${errors.baseline} / ${errors.outage} / ${errors.recovery} failed of ${latencies.baseline.length} / ${latencies.outage.length} / ${latencies.recovery.length}`],
      ['the backend received exports before the outage', Object.values(sentAtOutage).reduce((a, b) => a + b, 0) > 0, JSON.stringify(sentAtOutage)],
      ["the collector's dropped-records counters show the loss", lostDuringOutage > 0, `otelcol_exporter_send_failed_* + enqueue_failed_* grew by ${lostDuringOutage} during the outage`],
      ['exports resume when the backend is back', sentAfterRecovery > sentBeforeRecovery, `${sentAfterRecovery - sentBeforeRecovery} export requests after it came back`],
      ['collector memory bounded (container limit 512 MiB)', maxMemory < 512 * 0.9, `at most ${maxMemory.toFixed(0)} MiB`],
    ]
    const lines = [
      `# Backend outage check, ${new Date().toISOString()}`,
      '',
      `staging.yaml's collector with local ties, ${args.rps} requests a second to \`GET /api/v1/does-not-exist\`: ${args.baselineMinutes} min with the backend up, ${args.outageMinutes} min with it stopped, ${args.recoveryMinutes} min with it back.`,
      '',
      '| Phase | Requests | p50 (ms) | p95 (ms) |',
      '|---|---|---|---|',
      ...(['baseline', 'outage', 'recovery'] as const).map((ph) => `| ${ph} | ${latencies[ph].length} | ${p50[ph].toFixed(2)} | ${p95[ph].toFixed(2)} |`),
      '',
      `Collector counters at the end: sent ${counterSum(afterRecovery, SENT)}, lost ${counterSum(afterRecovery, LOST)} (spans, metric points and log records).`,
      '',
      '| Check | Result | Detail |',
      '|---|---|---|',
      ...checks.map(([what, ok, detail]) => `| ${what} | ${ok ? 'pass' : 'FAIL'} | ${detail} |`),
      '',
    ]
    const report = lines.join('\n')
    console.log(report)
    if (args.report) writeFileSync(args.report, report)
    return checks.every(([, ok]) => ok) ? 0 : 1
  } finally {
    backend?.stop(true)
    spawnSync('docker', ['rm', '-f', name])
    rmSync(dir, { recursive: true, force: true })
  }
}

if (import.meta.main) process.exit(await main())
