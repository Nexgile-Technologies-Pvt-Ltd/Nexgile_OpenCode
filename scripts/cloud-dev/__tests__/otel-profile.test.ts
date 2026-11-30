/**
 * OPS-04's local `otel` profile: how cloud:dev reaches platform-api's internal listener from the collector's container,
 * the compose service (pinned, local only, read-only mounts, the token by name), the collector configuration (every
 * pipeline limited, scrubbed and batched; the PII keys deleted) and the ready table's row. With Docker and the pinned
 * image present, `docker compose config` and the image's own `otelcol-contrib validate` check the files too.
 */
import { describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { applyOtelProfile, grafanaUrl, otelProfileOn, otlpUrl, platformApiOtelEnv, runnerOtelEnv } from '../otel-profile.ts'
import { composeRows } from '../stack.ts'

const ROOT = resolve(import.meta.dir, '..', '..', '..')
const COMPOSE = join(ROOT, 'infra', 'compose.yaml')
const COLLECTOR = join(ROOT, 'infra', 'observability', 'collector', 'local.yaml')
const engine = { desktop: false, bridgeGateway: '172.17.0.1' }

describe('applyOtelProfile', () => {
  it('changes nothing without the profile', () => {
    expect(applyOtelProfile({ A: '1' }, [], engine, undefined, 'linux')).toEqual({ env: { A: '1' }, notes: [], problems: [] })
    expect(otelProfileOn(['other'])).toBe(false)
    expect(otelProfileOn(['other', 'otel'])).toBe(true)
  })

  it('Docker Engine for Linux: container-gateway listens on the bridge gateway, or on the configured address', () => {
    const r = applyOtelProfile({}, ['otel'], engine, undefined, 'linux')
    expect(r.env.NEXGILE_DEV_CONTAINER_HOST).toBe('172.17.0.1')
    expect(r.notes[0]).toContain('172.17.0.1:4101')
    expect(applyOtelProfile({}, ['otel'], engine, '172.18.0.1', 'linux').env.NEXGILE_DEV_CONTAINER_HOST).toBe('172.18.0.1')
  })

  it('Docker Desktop, macOS and Windows: no relay', () => {
    for (const [docker, platform] of [[{ desktop: true, bridgeGateway: '172.17.0.1' }, 'linux'], [engine, 'darwin'], [engine, 'win32']] as const) {
      const r = applyOtelProfile({}, ['otel'], docker, undefined, platform)
      expect(r.env.NEXGILE_DEV_CONTAINER_HOST).toBeUndefined()
      expect(r.problems).toEqual([])
    }
  })

  it('provider mode already relays the internal port: kept as it is', () => {
    const r = applyOtelProfile({ NEXGILE_DEV_CONTAINER_HOST: '172.17.0.1', NEXGILE_DEV_RUNNERS: 'provider' }, ['otel'], engine, undefined, 'linux')
    expect(r.env.NEXGILE_DEV_CONTAINER_HOST).toBe('172.17.0.1')
    expect(r.problems).toEqual([])
  })

  it('refuses a wildcard or loopback address, and says what to set when no gateway is found', () => {
    for (const bad of ['0.0.0.0', '127.0.0.1', 'localhost']) {
      expect(applyOtelProfile({}, ['otel'], engine, bad, 'linux').problems[0]).toContain('not an address to listen on')
    }
    expect(applyOtelProfile({}, ['otel'], { desktop: false, bridgeGateway: null }, undefined, 'linux').problems[0]).toContain('NEXGILE_DEV_CONTAINER_HOST')
    expect(applyOtelProfile({}, ['otel'], null, undefined, 'linux')).toMatchObject({ problems: [], notes: [expect.stringContaining('Docker does not answer')] })
  })

  it('the services: platform-api sends spans and writes JSON, the runner sends operator telemetry, on the stack ports', () => {
    expect(platformApiOtelEnv({})).toEqual({ NEXGILE_OTEL_ENABLED: '1', OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4318', PLATFORM_LOG_FORMAT: 'json' })
    expect(runnerOtelEnv({ NEXGILE_DEV_OTLP_PORT: '14318' })).toEqual({ NEXGILE_RUNNER_OTLP_ENDPOINT: 'http://127.0.0.1:14318' })
    expect(grafanaUrl({ NEXGILE_DEV_GRAFANA_PORT: '13300' })).toBe('http://127.0.0.1:13300')
    expect(otlpUrl({})).toBe('http://127.0.0.1:4318')
  })
})

describe('the ready table', () => {
  it('lists otel (Grafana and OTLP) while the profile is on or its container runs, never otherwise', () => {
    const env = {}
    const running = [{ service: 'otel', state: 'running', health: 'healthy', publishedPorts: [4318, 3300] }]
    const on = composeRows([], env, ['otel']).find(r => r.service === 'otel')!
    expect(on).toMatchObject({ url: 'http://127.0.0.1:3300, OTLP http://127.0.0.1:4318', status: 'not running', started: false })
    expect(composeRows(running, env).find(r => r.service === 'otel')).toMatchObject({ status: 'healthy', healthy: true, started: true })
    expect(composeRows([], env).map(r => r.service)).toEqual(['postgres', 'mail', 's3'])
  })
})

describe('infra/compose.yaml: the otel service', () => {
  const compose = Bun.YAML.parse(readFileSync(COMPOSE, 'utf8')) as { services: Record<string, any>; volumes: Record<string, unknown> }
  const otel = compose.services.otel

  it('runs only with the profile, from an image pinned by digest', () => {
    expect(otel.profiles).toEqual(['otel'])
    expect(otel.image).toMatch(/^grafana\/otel-lgtm:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/)
    for (const [name, service] of Object.entries(compose.services)) if (name !== 'otel') expect([name, service.profiles]).toEqual([name, undefined])
  })

  it('publishes OTLP over HTTP and Grafana on 127.0.0.1 only, on the stack ports', () => {
    expect(otel.ports).toEqual(['127.0.0.1:${NEXGILE_DEV_OTLP_PORT:-4318}:4318', '127.0.0.1:${NEXGILE_DEV_GRAFANA_PORT:-3300}:3000'])
  })

  it('mounts the collector configuration and the logs read-only, keeps its data in a volume that cloud:reset deletes', () => {
    expect(otel.volumes).toContain('./observability/collector/local.yaml:/otel-lgtm/otelcol-config.yaml:ro')
    expect(otel.volumes).toContain('./.data/logs:/var/log/nexgile:ro')
    expect(otel.volumes).toContain('oteldata:/data')
    expect(Object.keys(compose.volumes)).toContain('oteldata')
  })

  it('takes the metrics token by name, never a value, and reaches the host as host.docker.internal', () => {
    expect(otel.environment.PLATFORM_METRICS_TOKEN).toBe('${PLATFORM_METRICS_TOKEN:-}')
    expect(otel.environment.PLATFORM_SCRAPE_TARGET).toBe('host.docker.internal:${NEXGILE_DEV_PLATFORM_INTERNAL_PORT:-4101}')
    expect(otel.extra_hosts).toEqual(['host.docker.internal:host-gateway'])
    expect(otel.healthcheck.test).toEqual(['CMD-SHELL', 'test -f /tmp/ready'])
  })
})

describe('infra/observability/collector/local.yaml', () => {
  const text = readFileSync(COLLECTOR, 'utf8')
  const config = Bun.YAML.parse(text) as { receivers: Record<string, any>; processors: Record<string, any>; exporters: Record<string, any>; extensions: Record<string, unknown>; service: { extensions: string[]; pipelines: Record<string, { receivers: string[]; processors: string[]; exporters: string[] }> } }

  it('every pipeline: a memory limit first, the PII keys deleted, batching last; logs and spans also masked', () => {
    expect(Object.keys(config.service.pipelines).sort()).toEqual(['logs', 'metrics', 'traces'])
    for (const [name, p] of Object.entries(config.service.pipelines)) {
      expect([name, p.processors[0], p.processors.at(-1), p.processors.includes('attributes/pii')]).toEqual([name, 'memory_limiter', 'batch', true])
    }
    expect(config.service.pipelines.logs!.processors).toContain('transform/mask')
    expect(config.service.pipelines.traces!.processors).toContain('transform/mask')
  })

  it('every component a pipeline names is defined, and every one defined is used', () => {
    const used = { receivers: new Set<string>(), processors: new Set<string>(), exporters: new Set<string>() }
    for (const p of Object.values(config.service.pipelines)) {
      for (const kind of ['receivers', 'processors', 'exporters'] as const) for (const c of p[kind]) used[kind].add(c)
    }
    for (const kind of ['receivers', 'processors', 'exporters'] as const) expect([kind, [...used[kind]].sort()]).toEqual([kind, Object.keys(config[kind]).sort()])
    expect(config.service.extensions).toEqual(Object.keys(config.extensions))
  })

  it('deletes the PII attributes: emails, names, cookies, credentials, client addresses, query strings, bodies', () => {
    const deleted = (config.processors['attributes/pii'].actions as Array<{ key: string; action: string }>).filter(a => a.action === 'delete').map(a => a.key)
    for (const key of ['user.email', 'enduser.email', 'email', 'user.name', 'client.address', 'url.query', 'http.request.body', 'http.request.header.cookie', 'http.request.header.authorization']) {
      expect([key, deleted.includes(key)]).toEqual([key, true])
    }
  })

  it('receives OTLP over HTTP only; scrapes platform-api with the token from the environment; reads the log folder', () => {
    expect(Object.keys(config.receivers.otlp.protocols)).toEqual(['http'])
    const scrape = config.receivers['prometheus/platform-api'].config.scrape_configs[0]
    expect(scrape).toMatchObject({ job_name: 'nexgile-platform-api', metrics_path: '/metrics', authorization: { type: 'Bearer', credentials: '${env:PLATFORM_METRICS_TOKEN}' } })
    expect(scrape.static_configs[0].targets).toEqual(['${env:PLATFORM_SCRAPE_TARGET}'])
    expect(config.receivers.filelog.include).toEqual(['/var/log/nexgile/*.log'])
    expect(config.receivers.filelog.start_at).toBe('end')
  })

  it('sends only to the stores inside the container', () => {
    for (const [name, exporter] of Object.entries(config.exporters)) expect([name, String(exporter.endpoint)]).toEqual([name, expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+/)])
  })
})

const dockerUp = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], { encoding: 'utf8' }).status === 0
const imageOf = () => (Bun.YAML.parse(readFileSync(COMPOSE, 'utf8')) as { services: { otel: { image: string } } }).services.otel.image
const imagePresent = dockerUp && spawnSync('docker', ['image', 'inspect', imageOf()], { encoding: 'utf8' }).status === 0
if (!imagePresent) console.log(`[otel-profile] Docker or ${imageOf()} is not here: skipping the docker compose config and otelcol validate checks`)

describe.if(imagePresent)('with Docker and the pinned image', () => {
  it('docker compose declares the profile and renders the service', () => {
    const env = { ...process.env, PLATFORM_METRICS_TOKEN: 'test-token' }
    const profiles = spawnSync('docker', ['compose', '-f', COMPOSE, '-p', 'nexgile-dev', 'config', '--profiles'], { encoding: 'utf8', env })
    expect(profiles.stdout.trim().split('\n')).toEqual(['otel'])
    const rendered = spawnSync('docker', ['compose', '-f', COMPOSE, '-p', 'nexgile-dev', '--profile', 'otel', 'config', '--format', 'json'], { encoding: 'utf8', env })
    expect(rendered.status).toBe(0)
    const otel = JSON.parse(rendered.stdout).services.otel
    expect(otel.ports.map((p: { host_ip: string }) => p.host_ip)).toEqual(['127.0.0.1', '127.0.0.1'])
  })

  it("the image's own collector accepts the configuration", () => {
    const r = spawnSync('docker', ['run', '--rm', '-e', 'PLATFORM_METRICS_TOKEN=x', '-e', 'PLATFORM_SCRAPE_TARGET=host.docker.internal:4101', '-v', `${COLLECTOR}:/cfg.yaml:ro`, '--entrypoint', '/otel-lgtm/otelcol-contrib/otelcol-contrib', imageOf(), 'validate', '--config=file:/cfg.yaml'], { encoding: 'utf8', timeout: 120_000 })
    expect([r.status, r.stderr.trim()]).toEqual([0, ''])
  }, 130_000)
})
