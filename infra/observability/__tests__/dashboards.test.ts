/**
 * OPS-04 step 5: the dashboards of infra/observability/dashboards/. The JSON files are what build.ts writes; there are
 * the six step 5 names and that of the agent runtime; every dashboard shows the deploy markers and uses the data source variables; the SLO overview
 * has every SLI of docs/cloud/slo.md with its beta target; every series a panel reads is one platform-api, the runner,
 * the agent runtime or the collector registers (or a recording rule of the alert files, or a synthetic check of M3), with labels that
 * series has. With Docker and the otel profile's image present, promtool parses every PromQL expression.
 */
import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { METRICS } from '../../../apps/cloud-runner/src/telemetry/metrics.ts'
import { ATTRIBUTES_OF, inPrometheus } from '../../../packages/agent-runtime/src/telemetry/names.ts'
import { nameRegexRangeProblem } from '../check-alerts.ts'
import { AVAILABILITY_SLOS, DASHBOARDS, DASHBOARDS_DIR, dashboardJson, expressions, fileOf, LATENCY_SLOS, render, SYNTHETIC_SLOS } from '../dashboards/build.ts'

const ROOT = resolve(import.meta.dir, '..', '..', '..')

/** Every metric platform-api registers, with its label names when they are written out. */
function platformMetrics(): Map<string, string[] | null> {
  const names = new Map<string, string[] | null>()
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, e.name)
      if (e.isDirectory()) {
        if (e.name !== '__tests__') walk(path)
      } else if (path.endsWith('.ts') && !path.endsWith('.test.ts')) {
        const source = readFileSync(path, 'utf8')
        for (const m of source.matchAll(/registry\.(?:counter|gauge|histogram)\(\s*'([a-z_0-9]+)'\s*,\s*(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")\s*(?:,\s*\[([^\]]*)\])?/g)) {
          names.set(m[1]!, m[2] === undefined ? [] : [...m[2].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]!))
        }
      }
    }
  }
  walk(join(ROOT, 'apps', 'platform-api', 'src'))
  return names
}

const platform = platformMetrics()
const runner = new Map(Object.entries(METRICS).map(([name, def]) => [name, Object.keys((def as { labels?: Record<string, unknown> }).labels ?? {})]))
const agents = new Map(Object.entries(ATTRIBUTES_OF).map(([name, attributes]) => [inPrometheus(name), attributes.map(inPrometheus)]))
const recorded = new Set(
  readdirSync(join(ROOT, 'infra', 'observability', 'alerts'))
    .filter((f) => f.endsWith('.yaml'))
    .flatMap((f) => [...readFileSync(join(ROOT, 'infra', 'observability', 'alerts', f), 'utf8').matchAll(/record:\s*([a-z_:0-9]+)/g)].map((m) => m[1]!)),
)
const synthetic = new Set<string>(SYNTHETIC_SLOS.map((s) => s.metric))
/** Labels every series has: the scrape's or OTLP's job and instance, and a runner's workspace (transform/runner_ids). */
const COMMON = new Set(['job', 'instance', 'le', '__name__', 'nexgile_workspace_id'])

const baseName = (name: string) => name.replace(/_(bucket|count|sum)$/, '')

function labelsOf(name: string): string[] | null | undefined {
  const base = baseName(name)
  if (platform.has(base)) return platform.get(base)
  if (runner.has(base)) return runner.get(base)!
  if (agents.has(base)) return agents.get(base)!
  if (recorded.has(name) || synthetic.has(name)) return null
  return undefined
}

describe('dashboards', () => {
  test('the JSON files are what build.ts writes (run `bun run infra/observability/dashboards/build.ts`)', () => {
    const files = readdirSync(DASHBOARDS_DIR).filter((f) => f.endsWith('.json')).sort()
    expect(files).toEqual(DASHBOARDS.map(fileOf).sort())
    for (const def of DASHBOARDS) expect(readFileSync(join(DASHBOARDS_DIR, fileOf(def)), 'utf8')).toBe(render(def))
  })

  test('the six dashboards of step 5, and that of the agent runtime', () => {
    expect(DASHBOARDS.map((d) => d.uid)).toEqual(['nexgile-service-overview', 'nexgile-slo-overview', 'nexgile-runners', 'nexgile-gateway', 'nexgile-database', 'nexgile-specs', 'nexgile-agents'])
    expect(new Set(DASHBOARDS.map((d) => d.title)).size).toBe(DASHBOARDS.length)
  })

  test('every dashboard shows the deploy markers and reads its data sources through the variables', () => {
    for (const def of DASHBOARDS) {
      const json = dashboardJson(def) as { annotations: { list: Array<{ name: string; target?: { tags: string[] } }> }; templating: { list: Array<{ name: string; type: string }> }; panels: Array<{ type: string; datasource?: { uid: string }; gridPos: { x: number; w: number } }> }
      expect(json.annotations.list.find((a) => a.name === 'Deploys')?.target?.tags).toEqual(['deploy'])
      expect(json.annotations.list.find((a) => a.name === 'Load tests')?.target?.tags).toEqual(['load'])
      expect(json.templating.list.slice(0, 2).map((v) => [v.name, v.type])).toEqual([['prometheus', 'datasource'], ['loki', 'datasource']])
      for (const panel of json.panels.filter((p) => p.type !== 'row')) {
        expect(['${prometheus}', '${loki}', '${tempo}']).toContain(panel.datasource!.uid)
        expect(panel.gridPos.x + panel.gridPos.w).toBeLessThanOrEqual(24)
      }
      // ids are unique within a dashboard
      const ids = (json.panels as unknown as Array<{ id: number }>).map((p) => p.id)
      expect(new Set(ids).size).toBe(ids.length)
    }
  })

  test('the SLO overview has every SLI of docs/cloud/slo.md with its beta target', () => {
    const doc = readFileSync(join(ROOT, 'docs', 'cloud', 'slo.md'), 'utf8')
    const rows = doc.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| SLI') && !l.startsWith('| Alert') && /\| \d+ (days) \|/.test(l))
    const slis = rows.map((l) => l.split('|')[1]!.trim())
    expect(slis.length).toBe(13)
    const slo = DASHBOARDS.find((d) => d.uid === 'nexgile-slo-overview')!
    const titles = slo.rows.flatMap((r) => r.panels.map((p) => p.title)).join('\n')
    for (const sli of slis) expect([sli, titles.includes(sli)]).toEqual([sli, true])
    const beta = (sli: string) => doc.split('\n').find((l) => l.startsWith(`| ${sli} |`))!.split('|')[3]!.trim()
    for (const a of AVAILABILITY_SLOS) expect(beta(a.title)).toBe(`${+(a.target * 100).toFixed(2)}%`)
    for (const s of SYNTHETIC_SLOS) expect(beta(s.title)).toBe(`${+(s.target * 100).toFixed(2)}%`)
    // Latency targets: the beta cell names each one (p95 ≤ 300 ms, ≤ 45 s, …)
    const asText = (seconds: number) => (seconds < 1 ? `${Math.round(seconds * 1000)} ms` : `${seconds} s`)
    expect(LATENCY_SLOS.map((l) => [l.title, asText(l.target)])).toEqual([
      ['API latency: p95', '300 ms'],
      ['API latency: p99', '1 s'],
      ['Gateway added latency: p95', '50 ms'],
      ['Task start, runner running: p95', '5 s'],
      ['Task start, runner stopped: p95', '40 s'],
      ['Runner wake time: p50', '20 s'],
      ['Runner wake time: p95', '45 s'],
      ['Runner create time: p95', '90 s'],
      ['Specs edit propagation: p95', '500 ms'],
    ])
    for (const [sli, target] of [['API latency', '300 ms'], ['API latency', '1 s'], ['Gateway added latency', '50 ms'], ['Task start, runner running', '5 s'], ['Task start, runner stopped', '40 s'], ['Runner wake time', '20 s'], ['Runner wake time', '45 s'], ['Runner create time', '90 s'], ['Specs edit propagation', '500 ms']] as const) {
      expect([sli, beta(sli).includes(target)]).toEqual([sli, true])
    }
  })

  test('no panel takes a range of a __name__ regex (it fails once two of the metrics share labels, as the collector\'s do)', () => {
    const problems: string[] = []
    for (const def of DASHBOARDS) {
      for (const { panel, expr, logs } of expressions(def)) {
        const problem = logs ? undefined : nameRegexRangeProblem(expr)
        if (problem) problems.push(`${def.uid} / ${panel}: ${problem}`)
      }
    }
    expect(problems).toEqual([])
  })

  test('every series a panel reads is registered, with labels it has', () => {
    const problems: string[] = []
    for (const def of DASHBOARDS) {
      for (const { panel, expr, logs } of expressions(def)) {
        if (logs) {
          expect(expr).toMatch(/^sum by \([a-z_]+\) \(count_over_time\(\{service_name="nexgile-[a-z-]+"\} \| event="[a-z_.]+" \[\$__auto\]\)\)$/)
          continue
        }
        const used = new Set<string>()
        for (const m of expr.matchAll(/\b([a-z_][a-z0-9_:]*)\{([^}]*)\}/g)) {
          const name = m[1]!
          used.add(name)
          const labels = labelsOf(name)
          if (labels === undefined) {
            problems.push(`${def.uid} / ${panel}: ${name} is not registered`)
            continue
          }
          if (labels === null) continue
          for (const key of [...m[2]!.matchAll(/([a-z_]+)\s*(?:=~|!~|!=|=)/g)].map((k) => k[1]!)) {
            if (!COMMON.has(key) && !labels.includes(key)) problems.push(`${def.uid} / ${panel}: ${name} has no label ${key}`)
          }
        }
        // a bare recording rule or synthetic name (no selector)
        for (const m of expr.matchAll(/\b(nexgile(?::[a-z_0-9]+)+|nexgile_synthetic_[a-z_]+)\b/g)) used.add(m[1]!)
        for (const name of used) if (labelsOf(name) === undefined && !name.startsWith('otelcol_')) problems.push(`${def.uid} / ${panel}: ${name} is not registered`)
        const byLabels = [...expr.matchAll(/by \(([^)]*)\)/g)].flatMap((m) => m[1]!.split(',').map((s) => s.trim()))
        const allowed = new Set([...COMMON, ...[...used].flatMap((n) => labelsOf(n) ?? [])])
        for (const key of byLabels) if (!allowed.has(key)) problems.push(`${def.uid} / ${panel}: grouped by ${key}, which none of its series has`)
      }
    }
    expect(problems).toEqual([])
  })
})

const IMAGE = 'grafana/otel-lgtm:0.41.2'
const promtool = spawnSync('docker', ['image', 'inspect', IMAGE], { encoding: 'utf8' }).status === 0
if (!promtool) console.log(`[dashboards] Docker or ${IMAGE} is not here: skipping promtool's parse of the panels`)

describe.if(promtool)('promtool (from the otel profile image)', () => {
  test('every PromQL expression parses', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ops04-dashboards-'))
    try {
      // Grafana's variables become what Prometheus would see
      const rules = DASHBOARDS.flatMap(expressions)
        .filter((e) => !e.logs)
        .map((e, i) => ({ record: `dashboard:expr_${i}`, expr: e.expr.replaceAll('$__rate_interval', '5m').replaceAll('$__auto', '5m') }))
      writeFileSync(join(dir, 'rules.yaml'), Bun.YAML.stringify({ groups: [{ name: 'dashboards', rules }] }, null, 2))
      chmodSync(dir, 0o755)
      chmodSync(join(dir, 'rules.yaml'), 0o644)
      const out = spawnSync('docker', ['run', '--rm', '-v', `${dir}:/d:ro`, '--entrypoint', '/otel-lgtm/prometheus/promtool', IMAGE, 'check', 'rules', '/d/rules.yaml'], { encoding: 'utf8', timeout: 60_000 })
      expect(`${out.stdout}${out.stderr}`).toContain(`SUCCESS: ${rules.length} rules found`)
      expect(out.status).toBe(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
