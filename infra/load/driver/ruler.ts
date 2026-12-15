/**
 * A ruler for a local soak (OPS-08's L5): OPS-04's own alert rules evaluated on the local stack's metrics, so "no SLO
 * alert fired" is checked locally the way staging's ruler checks it (#580 holds Grafana Cloud's).
 *
 * It is Prometheus (the alert drill's pinned image, `infra/observability/drill/drill.ts`) on the host network,
 * listening on 127.0.0.1 only, with every PromQL rule the deploy loads (`deployableRuleFiles`, the real `for`
 * durations and intervals), scraping platform-api's internal `/metrics` as the stack's collector does (job
 * `nexgile-platform-api`, the bearer token of `PLATFORM_METRICS_TOKEN` from a file of mode 0600 in a folder of mode
 * 0700, read by the container running as this user). The runners' own series reach the stack through OTLP and are not
 * in it: the rules on them stay without data.
 *
 * An SLO alert is an alerting rule with the label `slo`; one "fired" when `ALERTS{alertstate="firing"}` held it at any
 * point of the window.
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IMAGES } from '../../observability/drill/drill.ts'
import { deployableRuleFiles, ruleFileYaml } from '../../observability/rules.ts'
import { REPO_ROOT } from './control.ts'
import type { Window } from './store.ts'

export const RULER_PORT = 19190
export const RULER_CONTAINER = 'nexgile-load-ruler'

const docker = (args: string[]) => spawnSync('docker', args, { encoding: 'utf8', timeout: 300_000 })

/** The alerting rules with an `slo` label, by name. */
export function sloAlertNames(repoRoot = REPO_ROOT): string[] {
  return deployableRuleFiles(repoRoot)
    .filter((f) => f.kind === 'prometheus')
    .flatMap((f) => f.groups.flatMap((g) => g.rules))
    .filter((r) => typeof r.alert === 'string' && typeof (r.labels as Record<string, unknown> | undefined)?.slo === 'string')
    .map((r) => r.alert as string)
}

export function rulerConfig(scrapeTarget: string): string {
  return `global:
  scrape_interval: 5s
  evaluation_interval: 30s
rule_files: ['/etc/ruler/rules/*.yaml']
scrape_configs:
  - job_name: nexgile-platform-api
    scrape_interval: 5s
    scrape_timeout: 4s
    metrics_path: /metrics
    authorization:
      type: Bearer
      credentials_file: /etc/ruler/token
    static_configs:
      - targets: ['${scrapeTarget}']
        labels:
          service_name: nexgile-platform-api
          deployment_environment: development
`
}

export interface LocalRuler {
  url: string
  close(): Promise<void>
}

/** Starts the ruler (replacing one left from an earlier run). */
export async function startLocalRuler(env: Record<string, string>, repoRoot = REPO_ROOT): Promise<LocalRuler> {
  if (docker(['version', '--format', '{{.Server.Version}}']).status !== 0) throw new Error('Docker is not running: the soak\'s ruler needs it')
  const token = env.PLATFORM_METRICS_TOKEN
  if (!token) throw new Error('infra/.env.local has no PLATFORM_METRICS_TOKEN: the ruler cannot scrape platform-api')
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-load-ruler-'))
  mkdirSync(join(dir, 'rules'))
  for (const f of deployableRuleFiles(repoRoot).filter((x) => x.kind === 'prometheus')) writeFileSync(join(dir, 'rules', f.name), ruleFileYaml(f))
  writeFileSync(join(dir, 'prometheus.yml'), rulerConfig(`127.0.0.1:${env.NEXGILE_DEV_PLATFORM_INTERNAL_PORT || '4101'}`))
  writeFileSync(join(dir, 'token'), token, { mode: 0o600 })
  chmodSync(dir, 0o700)
  docker(['rm', '-f', RULER_CONTAINER])
  const run = docker([
    'run', '-d', '--name', RULER_CONTAINER, '--network', 'host', '--user', `${process.getuid?.() ?? 65534}`,
    '-v', `${dir}:/etc/ruler:ro`, IMAGES.prometheus,
    '--config.file=/etc/ruler/prometheus.yml', `--web.listen-address=127.0.0.1:${RULER_PORT}`, '--storage.tsdb.path=/tmp/prometheus', '--storage.tsdb.retention.time=3d',
  ])
  if (run.status !== 0) {
    rmSync(dir, { recursive: true, force: true })
    throw new Error(`the ruler did not start: ${run.stderr.slice(0, 300)}`)
  }
  const url = `http://127.0.0.1:${RULER_PORT}`
  const deadline = Date.now() + 120_000
  for (;;) {
    try {
      // Plain HTTP to the loopback address: the ruler listens on 127.0.0.1 only, so the request never leaves this
      // host. The registry rule already allows http://localhost but not 127.0.0.1, which the ruler binds (OPS-05).
      // nosemgrep: typescript.react.security.react-insecure-request.react-insecure-request
      if ((await fetch(`${url}/-/ready`)).ok) break
    } catch {
      /* starting */
    }
    if (Date.now() > deadline) throw new Error(`the ruler did not answer ${url}/-/ready within 120 s`)
    await Bun.sleep(1_000)
  }
  return {
    url,
    close: async () => {
      docker(['rm', '-f', RULER_CONTAINER])
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

/** The SLO alerts that were firing at any point of `w` (from `ALERTS`), by name. */
export async function firedSloAlerts(url: string, w: Window, fetchImpl: typeof fetch = fetch): Promise<string[]> {
  const q = new URLSearchParams({ query: 'max by (alertname) (ALERTS{alertstate="firing", slo!=""})', start: String(w.start.getTime() / 1000), end: String(w.end.getTime() / 1000), step: '30' })
  const r = await fetchImpl(`${url}/api/v1/query_range?${q}`)
  if (!r.ok) throw new Error(`the ruler answered ${r.status} to the ALERTS query`)
  const body = (await r.json()) as { data: { result: Array<{ metric: { alertname?: string } }> } }
  return body.data.result.map((s) => s.metric.alertname ?? '?').sort()
}

/** Rules the ruler evaluates: how many, and the ones whose last evaluation failed. */
export async function rulerHealth(url: string, fetchImpl: typeof fetch = fetch): Promise<{ rules: number; errors: string[] }> {
  const r = await fetchImpl(`${url}/api/v1/rules`)
  if (!r.ok) throw new Error(`the ruler answered ${r.status} to /api/v1/rules`)
  const body = (await r.json()) as { data: { groups: Array<{ rules: Array<{ name: string; health: string; lastError?: string; type: string; alerts?: unknown[] }> }> } }
  const rules = body.data.groups.flatMap((g) => g.rules)
  return { rules: rules.length, errors: rules.filter((x) => x.health === 'err').map((x) => `${x.name}: ${x.lastError ?? ''}`.slice(0, 200)) }
}
