/**
 * The local alert drill (OPS-04 M2, the stand-in for the paging check while Grafana Cloud and Grafana IRM wait on
 * #580): every page rule fires once and arrives at a webhook, through the same rules and the same Alertmanager routing
 * the deploy loads.
 *
 *   bun run infra/observability/drill/drill.ts [--timeout-minutes 12] [--report <file.md>] [--keep]
 *
 * It needs Docker and pulls the pinned images below. With `--network host` on 127.0.0.1 only, it starts:
 * - a fake exporter (scenario.ts) whose series make every page rule true, and a webhook receiver for both receivers;
 * - Prometheus with every enabled PromQL rule (rules.ts; `for` capped at 30 s and groups evaluated every 10 s, so the
 *   drill takes minutes, not the rules' 15 minutes; the expressions are the real ones);
 * - Loki with its ruler and every enabled LogQL rule, fed the log lines of scenario.ts;
 * - Alertmanager with alertmanager.yaml, its receivers pointed at the webhook.
 *
 * It waits until every page rule's alert arrived at the page receiver (a `hours: business` rule outside 09:00 to 21:00
 * IST must instead be held, active in Alertmanager and not delivered), checks that no ticket reached the page receiver
 * and no page the ticket receiver, that every rule evaluates without an error in both rulers, then prints the table
 * (and writes it with `--report`) and stops what it started (unless `--keep`). Exit 0 when all of that holds.
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { renderAlertmanagerConfig } from '../alertmanager/config.ts'
import { deployableRuleFiles, ruleFileYaml } from '../rules.ts'
import { DRILL_LOG_LINES, exposition } from './scenario.ts'

export const IMAGES = {
  prometheus: 'prom/prometheus:v3.5.0@sha256:63805ebb8d2b3920190daf1cb14a60871b16fd38bed42b857a3182bc621f4996',
  alertmanager: 'prom/alertmanager:v0.28.1@sha256:27c475db5fb156cab31d5c18a4251ac7ed567746a2483ff264516437a39b15ba',
  loki: 'grafana/loki:3.5.3@sha256:3165cecce301ce5b9b6e3530284b080934a05cd5cafac3d3d82edcb887b45ecd',
} as const

export const PORTS = { prometheus: 19090, exporter: 19091, webhook: 19092, alertmanager: 19093, loki: 19100, lokiGrpc: 19195 } as const

/** Whether `at` falls in D10's on-call hours, 09:00 to 21:00 IST (UTC+5:30, no daylight saving). */
export function inBusinessHoursIst(at: Date): boolean {
  const minutes = (at.getUTCHours() * 60 + at.getUTCMinutes() + 330) % 1440
  return minutes >= 9 * 60 && minutes < 21 * 60
}

interface Received {
  receiver: 'page' | 'ticket'
  alertname: string
  severity: string
  status: string
  at: number
}

interface Args {
  timeoutMinutes: number
  report?: string
  keep: boolean
}

function parseArgs(argv: string[]): Args {
  const args: Args = { timeoutMinutes: 12, keep: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--keep') args.keep = true
    else if (a === '--timeout-minutes') args.timeoutMinutes = Number(argv[++i])
    else if (a === '--report') args.report = argv[++i]
    else throw new Error(`unknown argument ${a} (bun run infra/observability/drill/drill.ts [--timeout-minutes 12] [--report <file>] [--keep])`)
  }
  if (!Number.isFinite(args.timeoutMinutes) || args.timeoutMinutes <= 0) throw new Error('--timeout-minutes must be a positive number')
  return args
}

const docker = (args: string[]) => spawnSync('docker', args, { encoding: 'utf8' })

function lokiConfig(rulesDir: string): string {
  return `auth_enabled: false
server:
  http_listen_address: 127.0.0.1
  http_listen_port: ${PORTS.loki}
  grpc_listen_address: 127.0.0.1
  grpc_listen_port: ${PORTS.lokiGrpc}
  log_level: warn
common:
  path_prefix: /tmp/loki
  instance_addr: 127.0.0.1
  replication_factor: 1
  ring:
    kvstore:
      store: inmemory
  storage:
    filesystem:
      chunks_directory: /tmp/loki/chunks
      rules_directory: /tmp/loki/rules
schema_config:
  configs:
    - from: 2024-01-01
      store: tsdb
      object_store: filesystem
      schema: v13
      index:
        prefix: index_
        period: 24h
limits_config:
  allow_structured_metadata: true
ruler:
  storage:
    type: local
    local:
      directory: ${rulesDir}
  rule_path: /tmp/loki/rules-temp
  alertmanager_url: http://127.0.0.1:${PORTS.alertmanager}
  evaluation_interval: 10s
  enable_api: true
analytics:
  reporting_enabled: false
`
}

function prometheusConfig(): string {
  return `global:
  scrape_interval: 5s
  evaluation_interval: 10s
rule_files: ['/etc/drill/rules/*.yaml']
alerting:
  alertmanagers:
    - static_configs:
        - targets: ['127.0.0.1:${PORTS.alertmanager}']
scrape_configs:
  - job_name: drill
    honor_labels: true
    static_configs:
      - targets: ['127.0.0.1:${PORTS.exporter}']
`
}

async function waitFor(what: string, url: string, timeoutMs: number): Promise<void> {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    try {
      const r = await fetch(url)
      if (r.ok) return
    } catch {
      // not up yet
    }
    await Bun.sleep(1000)
  }
  throw new Error(`${what} did not answer ${url} within ${Math.round(timeoutMs / 1000)} s`)
}

async function pushLogLines(): Promise<void> {
  const nowNs = BigInt(Date.now()) * 1_000_000n
  let offset = 0n
  const values: Array<[string, string, Record<string, string>]> = []
  for (const set of DRILL_LOG_LINES) {
    for (let i = 0; i < set.count; i++) {
      offset += 1000n
      values.push([String(nowNs - 60_000_000_000n + offset), JSON.stringify({ level: 'warn', msg: 'drill', ...set.fields }), set.fields])
    }
  }
  const r = await fetch(`http://127.0.0.1:${PORTS.loki}/loki/api/v1/push`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ streams: [{ stream: { service_name: 'nexgile-platform-api' }, values }] }),
  })
  if (!r.ok) throw new Error(`Loki refused the drill's log lines: ${r.status} ${await r.text()}`)
}

interface RuleHealth {
  name: string
  health: string
  lastError?: string
}

async function ruleErrors(url: string): Promise<RuleHealth[]> {
  const r = await fetch(url)
  if (!r.ok) return [{ name: url, health: 'unknown', lastError: `${r.status}` }]
  const body = (await r.json()) as { data: { groups: Array<{ rules: RuleHealth[] }> } }
  return body.data.groups.flatMap((g) => g.rules).filter((rule) => rule.health === 'err')
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2))
  const root = resolve(import.meta.dir, '..', '..', '..')
  if (docker(['version', '--format', '{{.Server.Version}}']).status !== 0) {
    console.error('Docker is not running: the drill needs it.')
    return 1
  }

  const files = deployableRuleFiles(root, { forCapSeconds: 30, groupInterval: '10s' })
  const pageRules = files.flatMap((f) => f.groups.flatMap((g) => g.rules))
    .filter((r) => typeof r.alert === 'string' && (r.labels as Record<string, string> | undefined)?.severity === 'page')
    .map((r) => ({ alert: r.alert as string, business: (r.labels as Record<string, string>).hours === 'business' }))
  const startedAt = new Date()
  const businessNow = inBusinessHoursIst(startedAt)

  const dir = mkdtempSync(join(tmpdir(), 'nexgile-alert-drill-'))
  mkdirSync(join(dir, 'rules'))
  mkdirSync(join(dir, 'loki-rules', 'fake'), { recursive: true })
  for (const f of files) {
    const target = f.kind === 'loki' ? join(dir, 'loki-rules', 'fake', f.name.replace('logs/', '')) : join(dir, 'rules', f.name)
    writeFileSync(target, ruleFileYaml(f))
  }
  writeFileSync(join(dir, 'prometheus.yml'), prometheusConfig())
  writeFileSync(join(dir, 'loki.yaml'), lokiConfig('/etc/drill/loki-rules'))
  writeFileSync(join(dir, 'alertmanager.yml'), renderAlertmanagerConfig({
    pageUrl: `http://127.0.0.1:${PORTS.webhook}/page`,
    ticketUrl: `http://127.0.0.1:${PORTS.webhook}/ticket`,
  }))
  // The containers' users are not this one: they only need to read
  spawnSync('chmod', ['-R', 'a+rX', dir])
  chmodSync(dir, 0o755)

  const startMs = Date.now()
  const received: Received[] = []
  const exporter = Bun.serve({
    hostname: '127.0.0.1',
    port: PORTS.exporter,
    fetch: () => new Response(exposition((Date.now() - startMs) / 1000), { headers: { 'content-type': 'text/plain; version=0.0.4' } }),
  })
  const webhook = Bun.serve({
    hostname: '127.0.0.1',
    port: PORTS.webhook,
    async fetch(req) {
      const receiver = new URL(req.url).pathname === '/page' ? 'page' : 'ticket'
      const body = (await req.json()) as { alerts: Array<{ status: string; labels: Record<string, string> }> }
      for (const a of body.alerts) received.push({ receiver, alertname: a.labels.alertname ?? '', severity: a.labels.severity ?? '', status: a.status, at: Date.now() })
      return new Response('ok')
    },
  })

  const names = { prometheus: `nexgile-drill-prometheus-${process.pid}`, alertmanager: `nexgile-drill-alertmanager-${process.pid}`, loki: `nexgile-drill-loki-${process.pid}` }
  const started: string[] = []
  const run = (name: string, argv: string[]) => {
    const r = docker(['run', '-d', '--rm', '--name', name, '--network', 'host', ...argv])
    if (r.status !== 0) throw new Error(`docker run ${name}: ${r.stderr.trim()}`)
    started.push(name)
  }
  const lines: string[] = []
  const say = (line: string) => {
    lines.push(line)
    console.log(line)
  }
  let ok = true
  try {
    run(names.alertmanager, ['-v', `${dir}/alertmanager.yml:/etc/drill/alertmanager.yml:ro`, IMAGES.alertmanager,
      '--config.file=/etc/drill/alertmanager.yml', `--web.listen-address=127.0.0.1:${PORTS.alertmanager}`, '--cluster.listen-address=', '--storage.path=/alertmanager'])
    run(names.loki, ['-v', `${dir}/loki.yaml:/etc/drill/loki.yaml:ro`, '-v', `${dir}/loki-rules:/etc/drill/loki-rules:ro`, IMAGES.loki, '-config.file=/etc/drill/loki.yaml'])
    run(names.prometheus, ['-v', `${dir}/prometheus.yml:/etc/drill/prometheus.yml:ro`, '-v', `${dir}/rules:/etc/drill/rules:ro`, IMAGES.prometheus,
      '--config.file=/etc/drill/prometheus.yml', `--web.listen-address=127.0.0.1:${PORTS.prometheus}`, '--storage.tsdb.path=/prometheus'])
    await waitFor('Alertmanager', `http://127.0.0.1:${PORTS.alertmanager}/-/ready`, 60_000)
    await waitFor('Prometheus', `http://127.0.0.1:${PORTS.prometheus}/-/ready`, 60_000)
    await waitFor('Loki', `http://127.0.0.1:${PORTS.loki}/ready`, 120_000)
    await pushLogLines()

    const deadline = Date.now() + args.timeoutMinutes * 60_000
    const expected = pageRules.filter((r) => !r.business || businessNow).map((r) => r.alert)
    const held = pageRules.filter((r) => r.business && !businessNow).map((r) => r.alert)
    const arrived = () => new Set(received.filter((r) => r.receiver === 'page' && r.status === 'firing').map((r) => r.alertname))
    let lastCount = -1
    while (Date.now() < deadline) {
      const got = arrived()
      if (got.size !== lastCount) {
        lastCount = got.size
        console.log(`[drill] ${Math.round((Date.now() - startMs) / 1000)} s: ${expected.filter((a) => got.has(a)).length} of ${expected.length} page rules arrived`)
      }
      if (expected.every((a) => got.has(a))) break
      await Bun.sleep(5000)
    }
    // Let the ticket receiver's groups (30 s) and a held alert's state settle before reading them
    await Bun.sleep(35_000)

    const got = arrived()
    const firstAt = (alert: string) => received.find((r) => r.receiver === 'page' && r.alertname === alert)?.at
    const activeAlerts = (await (await fetch(`http://127.0.0.1:${PORTS.alertmanager}/api/v2/alerts`)).json()) as Array<{ labels: Record<string, string>; status: { state: string; mutedBy?: string[] } }>
    const promErrors = await ruleErrors(`http://127.0.0.1:${PORTS.prometheus}/api/v1/rules`)
    const lokiErrors = await ruleErrors(`http://127.0.0.1:${PORTS.loki}/prometheus/api/v1/rules`)
    const wrongPage = received.filter((r) => r.receiver === 'page' && r.severity !== 'page')
    const wrongTicket = received.filter((r) => r.receiver === 'ticket' && r.severity !== 'ticket')
    const tickets = new Set(received.filter((r) => r.receiver === 'ticket').map((r) => r.alertname))

    say(`# Alert drill, ${startedAt.toISOString()}`)
    say('')
    say(`Rules loaded: ${files.reduce((n, f) => n + f.groups.reduce((m, g) => m + g.rules.filter((r) => typeof r.alert === 'string').length, 0), 0)} alerting rules in ${files.length} files (${files.flatMap((f) => f.skipped).length} off and left out: ${files.flatMap((f) => f.skipped).join(', ')}). ${businessNow ? 'Inside' : 'Outside'} 09:00 to 21:00 IST.`)
    say('')
    say('| Page rule | Arrived at the page receiver | Seconds after the drill began |')
    say('|---|---|---|')
    for (const rule of pageRules) {
      const at = firstAt(rule.alert)
      if (held.includes(rule.alert)) {
        const state = activeAlerts.find((a) => a.labels.alertname === rule.alert)
        const isHeld = !got.has(rule.alert) && state !== undefined
        if (!isHeld) ok = false
        say(`| ${rule.alert} | ${isHeld ? `held until 09:00 IST (active in Alertmanager, state ${state?.status.state}${state?.status.mutedBy?.length ? `, muted by ${state.status.mutedBy.join(', ')}` : ''})` : 'NOT HELD'} | |`)
      } else {
        if (at === undefined) ok = false
        say(`| ${rule.alert} | ${at === undefined ? 'NO' : 'yes'} | ${at === undefined ? '' : Math.round((at - startMs) / 1000)} |`)
      }
    }
    say('')
    say(`Tickets that arrived at the ticket receiver meanwhile (the same outage trips them): ${tickets.size}.`)
    say(`Alerts at the wrong receiver: ${wrongPage.length + wrongTicket.length}${wrongPage.length + wrongTicket.length ? ` (${[...wrongPage, ...wrongTicket].map((r) => `${r.alertname} at ${r.receiver}`).join(', ')})` : ''}.`)
    say(`Rules that failed to evaluate: Prometheus ${promErrors.length}, Loki ${lokiErrors.length}${[...promErrors, ...lokiErrors].map((e) => `; ${e.name}: ${e.lastError}`).join('')}.`)
    if (wrongPage.length + wrongTicket.length + promErrors.length + lokiErrors.length > 0) ok = false
    say('')
    say(ok ? 'Result: every page rule fired and arrived (or was held for business hours as its route says).' : 'Result: FAILED (see the rows above).')
  } catch (err) {
    ok = false
    console.error(err instanceof Error ? err.message : String(err))
  } finally {
    exporter.stop(true)
    webhook.stop(true)
    if (args.keep) console.log(`[drill] --keep: left running ${started.join(', ')}; config in ${dir}`)
    else {
      for (const name of started) docker(['rm', '-f', name])
      rmSync(dir, { recursive: true, force: true })
    }
  }
  if (args.report) writeFileSync(args.report, `${lines.join('\n')}\n`)
  return ok ? 0 : 1
}

if (import.meta.main) process.exit(await main())
