/**
 * `NEXGILE_DEV_RUNNERS` (OPS-01 steps 3 and 9): where cloud workspaces created through
 * platform-api (PLT-07) run.
 * - `host` (default): `RUNNER_PROVIDER` stays unset, so a cloud workspace starts nothing useful;
 *   the host runner `runner-1` is the development runner.
 * - `provider`: platform-api gets PLT-07's `RUNNER_PROVIDER=docker`,
 *   `RUNNER_IMAGE=nexgile/cloud-runner:dev`, `RUNNER_DOCKER_PLATFORM_URL` (platform-api's
 *   internal listener at `host.docker.internal`), `RUNNER_DOCKER_NETWORK=nexgile-runners` and
 *   SAG-09's `SPECS_AGENT_MCP_URL`; a value set in infra/.env.local wins. On Docker Engine for
 *   Linux, where `host.docker.internal` (`host-gateway`) is the host's address on the bridge
 *   network, the `container-gateway` service relays the runner ports from that address
 *   (`NEXGILE_DEV_CONTAINER_HOST`, or the bridge network's gateway) to `127.0.0.1`. Docker
 *   Desktop forwards `host.docker.internal` to `127.0.0.1` itself.
 */
import { spawnSync } from 'node:child_process'
import { RUNNER_IMAGE } from './doctor.ts'

export const RUNNER_DOCKER_NETWORK = 'nexgile-runners'
/** The network that the break-out suite asks for in `infra/.env.local` (infra/runner/breakout/run.sh, `BREAKOUT_STACK_NETWORK`) */
export const BREAKOUT_STACK_NETWORK = 'nexgile-breakout-stack'

export interface DockerHost {
  /** Docker Desktop (macOS, Windows, WSL 2 with Docker Desktop): `host.docker.internal` reaches the host's 127.0.0.1. */
  desktop: boolean
  /** The gateway of Docker's `bridge` network (what `host-gateway` resolves to on Docker Engine). */
  bridgeGateway: string | null
}

/** Reads what the runner containers will see, or null when Docker does not answer. */
export function inspectDockerHost(run: (args: string[]) => { code: number; stdout: string } = dockerSync): DockerHost | null {
  const info = run(['info', '--format', '{{.OperatingSystem}}'])
  if (info.code !== 0) return null
  const desktop = /docker desktop/i.test(info.stdout)
  const bridge = run(['network', 'inspect', 'bridge', '--format', '{{range .IPAM.Config}}{{.Gateway}} {{end}}'])
  const bridgeGateway = bridge.code === 0 ? bridge.stdout.trim().split(/\s+/).find(a => /^\d+\.\d+\.\d+\.\d+$/.test(a)) ?? null : null
  return { desktop, bridgeGateway }
}

function dockerSync(args: string[]): { code: number; stdout: string } {
  const r = spawnSync('docker', args, { encoding: 'utf8', timeout: 10_000 })
  return { code: r.error ? 127 : (r.status ?? 1), stdout: r.stdout ?? '' }
}

/** The ports a runner container reaches on the host (OPS-01 step 3; RUN-09's gateway allows the same list). */
export function containerPorts(env: Record<string, string>): number[] {
  const keys = ['NEXGILE_DEV_PLATFORM_PORT', 'NEXGILE_DEV_PLATFORM_INTERNAL_PORT', 'NEXGILE_DEV_GITHUB_PORT', 'NEXGILE_DEV_GITLAB_PORT', 'NEXGILE_DEV_GITHUB_TLS_PORT', 'NEXGILE_DEV_LLM_PORT', 'NEXGILE_DEV_OAUTH_MCP_PORT', 'NEXGILE_DEV_CLOUDS_PORT']
  const defaults: Record<string, number> = { NEXGILE_DEV_PLATFORM_PORT: 4100, NEXGILE_DEV_PLATFORM_INTERNAL_PORT: 4101, NEXGILE_DEV_GITHUB_PORT: 4110, NEXGILE_DEV_GITLAB_PORT: 4111, NEXGILE_DEV_GITHUB_TLS_PORT: 4112, NEXGILE_DEV_LLM_PORT: 4120, NEXGILE_DEV_OAUTH_MCP_PORT: 4130, NEXGILE_DEV_CLOUDS_PORT: 4146 }
  return [...new Set(keys.map(k => Number(env[k]) || defaults[k]!))]
}

export interface RunnersModeResult {
  env: Record<string, string>
  notes: string[]
  problems: string[]
}

/**
 * The environment for `NEXGILE_DEV_RUNNERS`. In provider mode on Docker Engine for Linux,
 * `NEXGILE_DEV_CONTAINER_HOST` holds the address the `container-gateway` service listens on (for
 * this run only; infra/.env.local is not changed).
 */
export function applyRunnersMode(input: Record<string, string>, docker: DockerHost | null, platform: NodeJS.Platform = process.platform): RunnersModeResult {
  const env = { ...input }
  const notes: string[] = []
  const problems: string[] = []
  const mode = env.NEXGILE_DEV_RUNNERS || 'host'
  // ACC-5: Nexgile's own model is the fake model, at the address the runner reaches it from (a value set wins)
  if (!env.PLATFORM_HOSTED_MODEL_FAKE_URL) {
    env.PLATFORM_HOSTED_MODEL_FAKE_URL = `http://${mode === 'provider' ? 'host.docker.internal' : '127.0.0.1'}:${env.NEXGILE_DEV_LLM_PORT || '4120'}/v1`
  }
  if (mode !== 'provider') {
    delete env.NEXGILE_DEV_CONTAINER_HOST
    return { env, notes, problems }
  }
  const platformPort = env.NEXGILE_DEV_PLATFORM_PORT || '4100'
  const internalPort = env.NEXGILE_DEV_PLATFORM_INTERNAL_PORT || '4101'
  const defaults: Record<string, string> = {
    RUNNER_PROVIDER: 'docker',
    RUNNER_IMAGE,
    RUNNER_DOCKER_PLATFORM_URL: `http://host.docker.internal:${internalPort}`,
    RUNNER_DOCKER_NETWORK,
    SPECS_AGENT_MCP_URL: `http://host.docker.internal:${platformPort}/mcp`,
    // SHW-6: the editor in the browser from this machine's copy of it, its extensions from a made-up store (infra/dev/{layer-files,fake-editor-store}.ts)
    RUNNER_LAYERS_URL: `http://host.docker.internal:${env.NEXGILE_DEV_LLM_PORT || '4120'}/_dev/layers`,
    RUNNER_EXTENSION_STORE_URL: `http://host.docker.internal:${env.NEXGILE_DEV_OAUTH_MCP_PORT || '4130'}/editor-store`,
    // MCH-8: this machine seldom has virtualisation, so the phones are made up (infra/dev/fake-android); `without-kvm` starts real ones, in minutes
    RUNNER_PHONES_ON_TRIAL: 'made-up',
    // A deleted workspace's volume goes at once: each holds about 0.4 GB, so the browser tests would fill the disk in an hour
    WORKSPACE_VOLUME_RETENTION_DAYS: '0',
    // The runners of one machine share a user id, and the kernel counts the processes of all of them against the cap of each.
    // The break-out suite's fork bomb has to meet the cap that a deployed runner has (check 12), so its stack keeps that one
    RUNNERS_ON_ONE_HOST: env.RUNNER_DOCKER_NETWORK === BREAKOUT_STACK_NETWORK ? '1' : '12',
  }
  for (const [key, value] of Object.entries(defaults)) if (!env[key]) env[key] = value

  const engineOnLinux = platform === 'linux' && docker !== null && !docker.desktop
  if (!engineOnLinux) {
    delete env.NEXGILE_DEV_CONTAINER_HOST
    notes.push(
      docker === null ? 'provider mode: Docker does not answer, so container-gateway is not started'
      : docker.desktop ? 'provider mode: Docker Desktop forwards host.docker.internal to 127.0.0.1'
      : `provider mode: host.docker.internal is forwarded by Docker on ${platform}`,
    )
    return { env, notes, problems }
  }
  const address = env.NEXGILE_DEV_CONTAINER_HOST || docker.bridgeGateway || ''
  if (!address) {
    problems.push('provider mode: cannot find the gateway of Docker\'s bridge network (docker network inspect bridge); set NEXGILE_DEV_CONTAINER_HOST to the address host.docker.internal resolves to in a container')
    return { env, notes, problems }
  }
  if (!isGatewayAddress(address)) {
    problems.push(`provider mode: NEXGILE_DEV_CONTAINER_HOST=${address} is not an address to listen on (give the bridge gateway, for example 172.17.0.1; never 0.0.0.0 or 127.x)`)
    return { env, notes, problems }
  }
  env.NEXGILE_DEV_CONTAINER_HOST = address
  notes.push(`provider mode: runner containers reach host.docker.internal (${address}) through container-gateway`)
  return { env, notes, problems }
}

/** An IPv4 address that is neither a wildcard nor loopback (the same rule as infra/dev/relay.ts). */
export function isGatewayAddress(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!m) return false
  const parts = m.slice(1).map(Number)
  return parts.every(p => p <= 255) && parts[0] !== 0 && parts[0] !== 127
}
