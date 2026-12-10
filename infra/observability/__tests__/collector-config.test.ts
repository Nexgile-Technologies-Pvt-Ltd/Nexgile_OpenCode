/**
 * OPS-04 step 2: the collector configurations. staging.yaml and production.yaml differ only in the environment's name;
 * every pipeline starts with the memory limit and ends with the batch; the PII keys and the masking are the same in
 * every environment, local included; the exporter's queue is bounded and its retries end; nothing secret is written in
 * them. The backend outage check (collector/outage-check.ts) runs staging's processors, queue and pipelines unchanged.
 * With Docker and the otel profile's image present, the image's collector validates each file.
 */
import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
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
  }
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

describe.if(image)('otelcol validate (from the otel profile image)', () => {
  // The files the pods mount (kubernetes.yaml), with stand-in content: validate checks that they are there
  const dir = mkdtempSync(join(tmpdir(), 'ops04-otelcol-'))
  mkdirSync(join(dir, 'secrets'))
  mkdirSync(join(dir, 'internal-ca'))
  writeFileSync(join(dir, 'secrets', 'platform-metrics-token'), 'stand-in')
  writeFileSync(join(dir, 'secrets', 'grafana-cloud-otlp-token'), 'stand-in')
  writeFileSync(join(dir, 'internal-ca', 'ca.crt'), 'stand-in')
  writeFileSync(join(dir, 'outage.yaml'), Bun.YAML.stringify(outageCollectorConfig(text('staging'), '127.0.0.1:4101', { logFile: '/tmp/x.log', tokenFile: '/etc/nexgile-otelcol/secrets/platform-metrics-token', checkpoints: '/tmp' }), null, 2))
  for (const p of [dir, join(dir, 'secrets'), join(dir, 'internal-ca')]) chmodSync(p, 0o755)
  for (const f of ['secrets/platform-metrics-token', 'secrets/grafana-cloud-otlp-token', 'internal-ca/ca.crt', 'outage.yaml']) chmodSync(join(dir, f), 0o644)
  const validate = (file: string, mount: string) =>
    spawnSync('docker', ['run', '--rm', '-v', `${mount}:/cfg:ro`, '-v', `${join(dir, 'secrets')}:/etc/nexgile-otelcol/secrets:ro`,
      '-v', `${join(dir, 'internal-ca')}:/etc/nexgile-otelcol/internal-ca:ro`, '-e', 'K8S_NODE_NAME=node-1', '-e', 'PLATFORM_INTERNAL_TLS_NAME=internal.example.test',
      '-e', 'GRAFANA_CLOUD_OTLP_ENDPOINT=https://otlp.example.test/otlp', '-e', 'GRAFANA_CLOUD_OTLP_INSTANCE_ID=1', '-e', 'PLATFORM_METRICS_TOKEN=stand-in',
      '-e', 'PLATFORM_SCRAPE_TARGET=127.0.0.1:4101', '--entrypoint', OTELCOL, COLLECTOR_IMAGE, 'validate', `--config=/cfg/${file}`], { encoding: 'utf8', timeout: 60_000 })

  for (const env of [...ENVS, 'local']) {
    test(`${env}.yaml`, () => {
      const out = validate(`${env}.yaml`, DIR)
      expect([out.status, out.stderr.trim()]).toEqual([0, ''])
    })
  }

  test("the outage check's configuration", () => {
    const out = validate('outage.yaml', dir)
    expect([out.status, out.stderr.trim()]).toEqual([0, ''])
    rmSync(dir, { recursive: true, force: true })
  })
})
