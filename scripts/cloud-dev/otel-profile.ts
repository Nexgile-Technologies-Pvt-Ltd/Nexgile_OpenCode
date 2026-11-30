/**
 * OPS-04's `otel` Compose profile (`bun run cloud:dev --profile=otel`, docs/cloud/local-stack.md "Local telemetry"):
 * the `otel` container of infra/compose.yaml (grafana/otel-lgtm with infra/observability/collector/local.yaml), and
 * what the host services need to use it:
 * - platform-api sends its request spans there (`NEXGILE_OTEL_ENABLED=1`, `OTEL_EXPORTER_OTLP_ENDPOINT`) and writes
 *   JSON lines (`PLATFORM_LOG_FORMAT=json`), which the collector reads from infra/.data/logs/;
 * - the host runner sends its operator metrics and spans there (`NEXGILE_RUNNER_OTLP_ENDPOINT`, RUN-12);
 * - the collector scrapes platform-api's internal listener at `host.docker.internal`. On Docker Engine for Linux that
 *   name is the host's address on Docker's bridge network, where a listener bound to 127.0.0.1 cannot be reached, so
 *   `container-gateway` (OPS-01's relay) relays the internal port from that address, as in provider mode. Docker
 *   Desktop forwards `host.docker.internal` to 127.0.0.1 itself.
 */
import { port } from './ports.ts'
import { isGatewayAddress, type DockerHost } from './runners-mode.ts'

export const OTEL_PROFILE = 'otel'

export function otelProfileOn(profiles: readonly string[]): boolean {
  return profiles.includes(OTEL_PROFILE)
}

/** Where the host services send OTLP over HTTP. */
export function otlpUrl(env: Record<string, string>): string {
  return `http://127.0.0.1:${port(env, 'NEXGILE_DEV_OTLP_PORT')}`
}

/** The local Grafana. */
export function grafanaUrl(env: Record<string, string>): string {
  return `http://127.0.0.1:${port(env, 'NEXGILE_DEV_GRAFANA_PORT')}`
}

/** platform-api's variables while the profile is on. */
export function platformApiOtelEnv(env: Record<string, string>): Record<string, string> {
  return { NEXGILE_OTEL_ENABLED: '1', OTEL_EXPORTER_OTLP_ENDPOINT: otlpUrl(env), PLATFORM_LOG_FORMAT: 'json' }
}

/** The host runner's variables while the profile is on. */
export function runnerOtelEnv(env: Record<string, string>): Record<string, string> {
  return { NEXGILE_RUNNER_OTLP_ENDPOINT: otlpUrl(env) }
}

export interface OtelProfileResult {
  env: Record<string, string>
  notes: string[]
  problems: string[]
}

/**
 * The stack's environment with the profile on: on Docker Engine for Linux, `NEXGILE_DEV_CONTAINER_HOST` (the address
 * container-gateway listens on) when provider mode has not set it already. `configured` is the value of
 * NEXGILE_DEV_CONTAINER_HOST in infra/.env.local (provider mode's handling removes it in host mode).
 */
export function applyOtelProfile(input: Record<string, string>, profiles: readonly string[], docker: DockerHost | null, configured?: string, platform: NodeJS.Platform = process.platform): OtelProfileResult {
  const env = { ...input }
  const notes: string[] = []
  const problems: string[] = []
  if (!otelProfileOn(profiles)) return { env, notes, problems }
  const internal = port(env, 'NEXGILE_DEV_PLATFORM_INTERNAL_PORT')
  if (env.NEXGILE_DEV_CONTAINER_HOST) {
    notes.push(`otel profile: the collector scrapes platform-api through container-gateway (${env.NEXGILE_DEV_CONTAINER_HOST}:${internal})`)
    return { env, notes, problems }
  }
  if (docker === null) {
    notes.push('otel profile: Docker does not answer, so container-gateway is not started')
    return { env, notes, problems }
  }
  if (docker.desktop || platform !== 'linux') {
    notes.push('otel profile: Docker Desktop forwards host.docker.internal to 127.0.0.1')
    return { env, notes, problems }
  }
  const address = configured || docker.bridgeGateway || ''
  if (!address) {
    problems.push("otel profile: cannot find the gateway of Docker's bridge network (docker network inspect bridge); set NEXGILE_DEV_CONTAINER_HOST to the address host.docker.internal resolves to in a container")
    return { env, notes, problems }
  }
  if (!isGatewayAddress(address)) {
    problems.push(`otel profile: NEXGILE_DEV_CONTAINER_HOST=${address} is not an address to listen on (give the bridge gateway, for example 172.17.0.1; never 0.0.0.0 or 127.x)`)
    return { env, notes, problems }
  }
  env.NEXGILE_DEV_CONTAINER_HOST = address
  notes.push(`otel profile: the collector scrapes platform-api's internal listener through container-gateway (${address}:${internal})`)
  return { env, notes, problems }
}
