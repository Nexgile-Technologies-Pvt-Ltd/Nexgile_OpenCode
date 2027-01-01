/**
 * OPS-04 step 2: the collector configurations. staging.yaml and production.yaml differ only in the environment's name;
 * every pipeline starts with the memory limit and ends with the batch; the PII keys and the masking are the same in
 * every environment, local included; the exporter's queue is bounded and its retries end; nothing secret is written in
 * them. The backend outage check (collector/outage-check.ts) runs staging's processors, queue and pipelines unchanged.
 * With Docker and the otel profile's image present, the image's collector validates each file; with the image the
 * DaemonSet runs (collector/kubernetes.ts) present, that image validates staging's and production's.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { CHECKPOINTS_DIR, COLLECTOR, SECRET_FILES, SECRETS_DIR } from '../collector/kubernetes.ts'
import { COLLECTOR_IMAGE, counterSum, LOST, OTELCOL, outageCollectorConfig, percentile, SENT } from '../collector/outage-check.ts'

const DIR = resolve(import.meta.dir, '..', 'collector')
const ENVS = ['staging', 'production'] as const
const text = (name: string) => readFileSync(join(DIR, `${name}.yaml`), 'utf8')
const parse = (name: string): Record<string, any> => Bun.YAML.parse(text(name)) as Record<string, any>

describe('collector configurations', () => {
  test('production.yaml is staging.yaml with production\'s names', () => {
    const asProduction = text('staging')
      .replace('# OpenTelemetry Collector of staging (OPS-04', '# OpenTelemetry Collector of production (OPS-04')
      .replace("production.yaml is this file with production's names", "This is staging.yaml with production's names")
      .replace('{ key: deployment.environment, value: staging, action: insert }', '{ key: deployment.environment, value: production, action: insert }')
    expect(text('production')).toBe(asProduction)
  })

  for (const env of [...ENVS, 'local']) {
    test(`${env}: every pipeline starts with the memory limit, ends with the batch, and drops the PII keys`, () => {
      const config = parse(env)
      for (const [name, pipeline] of Object.entries(config.service.pipelines) as Array<[string, { processors: string[]; exporters: string[] }]>) {
        expect([name, pipeline.processors[0]]).toEqual([name, 'memory_limiter'])
        expect([name, pipeline.processors.at(-1)]).toEqual([name, 'batch'])
        expect([name, pipeline.processors.includes('attributes/pii')]).toEqual([name, true])
        if (name !== 'metrics') expect([name, pipeline.processors.includes('transform/mask')]).toEqual([name, true])
        for (const p of pipeline.processors) expect([name, p, p in config.processors]).toEqual([name, p, true])
      }
      expect(config.service.pipelines.metrics.processors).toContain('transform/runner_ids')
    })
  }

  test('the PII keys, the masking and the runner ids are the same in every environment', () => {
    const local = parse('local')
    for (const env of ENVS) {
      const config = parse(env)
      expect(config.processors['attributes/pii']).toEqual(local.processors['attributes/pii'])
      expect(config.processors['transform/mask']).toEqual(local.processors['transform/mask'])
      expect(config.processors['transform/runner_ids']).toEqual(local.processors['transform/runner_ids'])
    }
  })

  for (const env of ENVS) {
    test(`${env}: a bounded queue, retries that end, a memory limit from the pod's, the environment named`, () => {
      const config = parse(env)
      const exporters = Object.entries(config.exporters) as Array<[string, Record<string, any>]>
      expect(exporters.length).toBeGreaterThan(0)
      for (const [, exporter] of exporters) {
        expect(exporter.sending_queue.enabled).toBe(true)
        expect(exporter.sending_queue.queue_size).toBeLessThanOrEqual(5000)
        expect(exporter.sending_queue.block_on_overflow ?? false).toBe(false)
        expect(exporter.retry_on_failure.max_elapsed_time).toMatch(/^\d+s$/)
        expect(exporter.timeout).toBe('10s')
      }
      expect(config.processors.memory_limiter.limit_percentage).toBe(80)
      expect(config.processors['resource/environment'].attributes).toEqual([{ key: 'deployment.environment', value: env, action: 'insert' }])
      // Runners reach the collector on 4318 only (runner-hosts' NetworkPolicy)
      expect(config.receivers.otlp.protocols.http.endpoint).toBe('0.0.0.0:4318')
      expect(Object.keys(config.receivers.otlp.protocols)).toEqual(['http'])
      // platform-api's job name is what the rules select
      expect(config.receivers['prometheus/services'].config.scrape_configs.map((c: { job_name: string }) => c.job_name)).toEqual(['nexgile-platform-api', 'nexgile-knowledge-extract'])
    })

    test(`${env}: nothing secret is written in it`, () => {
      const raw = text(env)
      const config = parse(env)
      expect(config.extensions['basicauth/grafana_cloud'].client_auth.password).toMatch(/^\$\{file:\/etc\/nexgile-otelcol\/secrets\/[a-z-]+\}$/)
      for (const job of config.receivers['prometheus/services'].config.scrape_configs) {
        expect(job.authorization.credentials).toBeUndefined()
        expect(job.authorization.credentials_file).toBe('/etc/nexgile-otelcol/secrets/platform-metrics-token')
        expect(job.scheme).toBe('https')
        expect(job.tls_config.insecure_skip_verify).toBeUndefined()
      }
      expect(raw).not.toMatch(/https?:\/\/[^\s$]+grafana\.net/)
      expect(raw).not.toMatch(/glc_[A-Za-z0-9]/)
    })

    test(`${env}: reads exactly the files the DaemonSet mounts`, () => {
      const raw = text(env)
      const files = [...raw.matchAll(/\/etc\/nexgile-otelcol\/[\w./-]+/g)].map((m) => m[0])
      expect([...new Set(files)].sort()).toEqual(Object.values(SECRET_FILES).map((f) => `${SECRETS_DIR}/${f}`).sort())
      for (const job of parse(env).receivers['prometheus/services'].config.scrape_configs) expect(job.tls_config.ca_file).toBe(`${SECRETS_DIR}/${SECRET_FILES.internalTlsCert}`)
      expect(parse(env).extensions['file_storage/checkpoints'].directory).toBe(CHECKPOINTS_DIR)
      expect(parse(env).receivers.otlp.protocols.http.endpoint).toBe(`0.0.0.0:${COLLECTOR.otlpPort}`)
      expect(parse(env).extensions.health_check.endpoint).toBe(`0.0.0.0:${COLLECTOR.healthPort}`)
    })
  }
})

describe('the masking', () => {
  /** The statements for a log line's text, with the patterns as JavaScript reads them. */
  const masked = (line: string) =>
    (parse('staging').processors['transform/mask'].log_statements[0].statements as string[])
      .filter((statement) => statement.startsWith('replace_pattern(body, '))
      .reduce((left, statement) => {
        const [pattern, instead] = JSON.parse(`[${statement.slice('replace_pattern(body, '.length, -1)}]`) as [string, string]
        return left.replaceAll(new RegExp(pattern.replace(/^\(\?i\)/, ''), pattern.startsWith('(?i)') ? 'gi' : 'g'), instead.replace('$$', '$'))
      }, line)

  test('takes a link out that lets somebody in, wherever it stands: also the one of a first owner (CTL-10)', () => {
    expect(masked('https://app.nexgile.shop.example/invite#token=Abc_def-123456789 for olivia@shop.example')).toBe('https://app.nexgile.shop.example/invite#token=[REDACTED] for [REDACTED_EMAIL]') // gitleaks:allow: a test value, not a secret (OPS-05)
    expect(masked('GET /x?a=1&token=abcdefghij&b=2')).toBe('GET /x?a=1&token=[REDACTED]&b=2')
    expect(masked('the next page_token is there, token=short')).toBe('the next page_token is there, token=short')
  })
})

describe('outage-check.ts', () => {
  const paths = { logFile: '/var/log/nexgile/platform-api.log', tokenFile: '/etc/outage/token', checkpoints: '/var/lib/nexgile-otelcol' }

  test("runs staging's processors, queue, retries and pipelines unchanged, with only the cluster ties swapped", () => {
    const staging = parse('staging')
    const local = outageCollectorConfig(text('staging'), '127.0.0.1:4101', paths)
    expect(local.processors).toEqual(staging.processors)
    expect(local.service.pipelines).toEqual(staging.service.pipelines)
    const { endpoint: _a, ...exporter } = local.exporters['otlp_http/grafana_cloud']
    const { endpoint: _b, ...stagingExporter } = staging.exporters['otlp_http/grafana_cloud']
    expect(exporter).toEqual(stagingExporter)
    expect(local.exporters['otlp_http/grafana_cloud'].endpoint).toBe('http://127.0.0.1:14319')
    expect(local.receivers.otlp.protocols.http.endpoint).toBe('127.0.0.1:14318')
    expect(local.receivers['prometheus/services'].config.scrape_configs[0].static_configs).toEqual([{ targets: ['127.0.0.1:4101'] }])
    expect(local.receivers['prometheus/services'].config.scrape_configs[0].authorization.credentials_file).toBe('/etc/outage/token')
    expect(local.receivers.filelog.include).toEqual(['/var/log/nexgile/platform-api.log'])
    expect(local.receivers.filelog.operators.some((op: { type: string }) => op.type === 'container')).toBe(false)
  })

  test('percentiles and counters', () => {
    expect(percentile([5, 1, 4, 2, 3], 50)).toBe(3)
    expect(percentile(Array.from({ length: 100 }, (_, i) => i + 1), 95)).toBe(95)
    expect(percentile([], 95)).toBeNaN()
    const exposition = [
      '# HELP otelcol_exporter_send_failed_spans_total x',
      'otelcol_exporter_send_failed_spans_total{exporter="otlp_http/grafana_cloud"} 12',
      'otelcol_exporter_enqueue_failed_log_records_total{exporter="otlp_http/grafana_cloud"} 3',
      'otelcol_exporter_sent_metric_points_total{exporter="otlp_http/grafana_cloud"} 40',
      'otelcol_exporter_sent_spans_total 2',
      'otelcol_receiver_refused_spans_total 9',
    ].join('\n')
    expect(counterSum(exposition, LOST)).toBe(15)
    expect(counterSum(exposition, SENT)).toBe(42)
  })
})

const image = spawnSync('docker', ['image', 'inspect', COLLECTOR_IMAGE], { encoding: 'utf8' }).status === 0
if (!image) console.log(`[collector-config] Docker or ${COLLECTOR_IMAGE} is not here: skipping otelcol validate`)

// The files the pods mount (collector/kubernetes.ts), with stand-in content: validate checks that they are there
function standInMounts(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ops04-otelcol-'))
  mkdirSync(join(dir, 'secrets'))
  for (const file of Object.values(SECRET_FILES)) writeFileSync(join(dir, 'secrets', file), 'stand-in')
  writeFileSync(join(dir, 'outage.yaml'), Bun.YAML.stringify(outageCollectorConfig(text('staging'), '127.0.0.1:4101', { logFile: '/tmp/x.log', tokenFile: `${SECRETS_DIR}/${SECRET_FILES.metricsToken}`, checkpoints: '/tmp' }), null, 2))
  spawnSync('chmod', ['-R', 'a+rX', dir])
  return dir
}
const validateArgs = (dir: string, mount: string) => ['run', '--rm', '-v', `${mount}:/cfg:ro`, '-v', `${join(dir, 'secrets')}:${SECRETS_DIR}:ro`,
  '-e', 'K8S_NODE_NAME=node-1', '-e', 'PLATFORM_INTERNAL_TLS_NAME=internal.example.test',
  '-e', 'GRAFANA_CLOUD_OTLP_ENDPOINT=https://otlp.example.test/otlp', '-e', 'GRAFANA_CLOUD_OTLP_INSTANCE_ID=1', '-e', 'PLATFORM_METRICS_TOKEN=stand-in',
  '-e', 'PLATFORM_SCRAPE_TARGET=127.0.0.1:4101']

describe.if(image)('otelcol validate (from the otel profile image)', () => {
  const dir = standInMounts()
  const validate = (file: string, mount: string) =>
    spawnSync('docker', [...validateArgs(dir, mount), '--entrypoint', OTELCOL, COLLECTOR_IMAGE, 'validate', `--config=/cfg/${file}`], { encoding: 'utf8', timeout: 60_000 })

  for (const env of [...ENVS, 'local']) {
    test(`${env}.yaml`, () => {
      const out = validate(`${env}.yaml`, DIR)
      expect([out.status, out.stderr.trim()]).toEqual([0, ''])
    }, 70_000)
  }

  test("the outage check's configuration", () => {
    const out = validate('outage.yaml', dir)
    expect([out.status, out.stderr.trim()]).toEqual([0, ''])
    rmSync(dir, { recursive: true, force: true })
  }, 70_000)
})

const deployed = spawnSync('docker', ['image', 'inspect', COLLECTOR.image], { encoding: 'utf8' }).status === 0
if (!deployed) console.log(`[collector-config] ${COLLECTOR.image} is not here (docker pull it): skipping its validate`)

describe.if(deployed)('otelcol validate (the image the DaemonSet runs)', () => {
  const dir = standInMounts()
  for (const env of ENVS) {
    test(`${env}.yaml`, () => {
      const out = spawnSync('docker', [...validateArgs(dir, DIR), COLLECTOR.image, 'validate', `--config=/cfg/${env}.yaml`], { encoding: 'utf8', timeout: 60_000 })
      expect([out.status, out.stderr.trim()]).toEqual([0, ''])
    }, 70_000)
  }
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
})
