/**
 * RUN-09's egress gateway for PLT-07's local Docker provider (RUN-09 step 4, "Wiring").
 *
 * `wireDockerEgress(config, logger)` runs once at platform-api's start (`main`, after `loadConfig` and before
 * `startPlatform`, so before the reconciler's first pass). When `RUNNER_PROVIDER` is `docker` and `NEXGILE_ENV` is
 * `development`, it imports RUN-09's `docker-egress.ts` at run time from RUNNER_DOCKER_SECURITY_DIR (default this
 * checkout's `infra/runner/security`, the folder whose profile every runner already gets), so no other provider and no
 * other environment loads it. The platform-api image carries the file next to the profile (`infra/Dockerfile.api`), as
 * it starts in development with this provider (`infra/api/smoke-test.sh`). It registers the gateway with
 * `registerDockerEgress` and logs `runner_docker_egress_registered` once. In every other case it does nothing: in
 * `test`, runners join RUNNER_DOCKER_NETWORK directly (PLT-07 step 4).
 *
 * What the registered gateway does for a workspace:
 * - `start`: creates RUNNER_DOCKER_NETWORK when it is missing (as the provider does for a runner without a gateway;
 *   it is the gateway's way out), then `startWorkspaceEgress` with the runner's RPC and health ports published on
 *   127.0.0.1 at host ports Docker picks, relayed to the runner's alias `runner`. The gateway's allow-list is the
 *   runner's plus the local stack's model address the runner calls by name (`host.docker.internal:4120`, the
 *   development entries of DEV_ENDPOINT_HOSTS: the runner's default model address in development, and the one an
 *   organisation's AI connection may use there). Without it every agent turn on the stack's fake model is refused
 *   (`port`). When the runner's list names the bare `host.docker.internal`, it also gets WEB-16's fake OAuth MCP
 *   server and MCH-13's made-up clouds (`developmentSourceHosts`). The runner's own list, which commands in its sandbox use, gets neither;
 * - `ports`: the host ports the running gateway publishes (`workspaceEgressPorts`), read on every call, so a gateway
 *   that outlived a restart of platform-api, or that Docker started again on other ports, is still found;
 * - `stop`: `stopWorkspaceEgress` (the gateway and its network; never the volume).
 *
 * A module that cannot be loaded stops platform-api at start (`DockerEgressWiringError`): a development runner
 * without its gateway would start with no proxy, and its browser with no network.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { NexgileEnv, PlatformConfig } from '../../../config.ts'
import type { Logger } from '../../../observability/logger.ts'
import { endpointHostsFor } from '../../ai-settings/validate.ts'
import { createDockerExec, HEALTH_PORT, registerDockerEgress, RPC_PORT, type DockerExec } from './docker.ts'

/** RUN-09's module, in the folder of RUNNER_DOCKER_SECURITY_DIR. */
export const DOCKER_EGRESS_FILE = 'docker-egress.ts'

/** What platform-api uses of `infra/runner/security/docker-egress.ts` (it does not import `infra/` at build time). */
export interface DockerEgressModule {
  startWorkspaceEgress(opts: {
    workspaceId: string
    image: string
    externalNetwork: string
    env: Record<string, string | undefined>
    platformUrl: string
    publish?: { runnerHost: string; ports: Array<{ hostPort: number; runnerPort: number }> }
  }): Promise<{ network: string; runnerEnv: Record<string, string> }>
  stopWorkspaceEgress(workspaceId: string): Promise<void>
  workspaceEgressPorts(workspaceId: string, runnerPorts: { rpc: number; health: number }): Promise<{ rpc: number; health: number } | null>
}

const FUNCTIONS = ['startWorkspaceEgress', 'stopWorkspaceEgress', 'workspaceEgressPorts'] as const

export class DockerEgressWiringError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'DockerEgressWiringError'
  }
}

export interface WireDockerEgressOptions {
  /** Loads the module from a file (tests pass a fake); default a dynamic `import()`. */
  load?: (file: string) => Promise<unknown>
  /** Runs `docker` for the external network; default the Docker CLI on PATH. */
  exec?: DockerExec
}

let wired: { unregister: () => void } | null = null

/** Whether this process runs runners behind RUN-09's gateway: the Docker provider in development. */
export function usesDockerEgress(config: Pick<PlatformConfig, 'env' | 'runners'>): boolean {
  return config.env === 'development' && config.runners.provider === 'docker'
}

/**
 * Registers RUN-09's gateway with the Docker provider when `usesDockerEgress(config)`; returns the function that
 * removes the registration, or null when there is nothing to wire. A second call returns the first registration.
 */
export async function wireDockerEgress(config: Pick<PlatformConfig, 'env' | 'runners'>, logger: Logger, options: WireDockerEgressOptions = {}): Promise<(() => void) | null> {
  if (!usesDockerEgress(config)) return null
  if (wired) return wired.unregister
  const file = join(config.runners.docker.securityDir, DOCKER_EGRESS_FILE)
  const module = await loadModule(file, options.load)
  const exec = options.exec ?? createDockerExec()
  const remove = registerDockerEgress({
    start: async (opts) => {
      await ensureNetwork(exec, opts.externalNetwork)
      const egress = await module.startWorkspaceEgress({
        workspaceId: opts.workspaceId,
        image: opts.image,
        externalNetwork: opts.externalNetwork,
        env: { ...opts.env, NEXGILE_EGRESS_ALLOWED_DOMAINS: workspaceGatewayAllowList(config.env, opts.env.NEXGILE_EGRESS_ALLOWED_DOMAINS) },
        platformUrl: opts.platformUrl,
        // Host port 0: Docker picks free ports on 127.0.0.1; `ports` reads which.
        publish: { runnerHost: opts.runnerHost, ports: [{ hostPort: 0, runnerPort: opts.runnerPorts.rpc }, { hostPort: 0, runnerPort: opts.runnerPorts.health }] },
      })
      return { network: egress.network, runnerEnv: { ...egress.runnerEnv } }
    },
    stop: workspaceId => module.stopWorkspaceEgress(workspaceId),
    ports: workspaceId => module.workspaceEgressPorts(workspaceId, { rpc: RPC_PORT, health: HEALTH_PORT }),
  })
  const registration = {
    unregister: () => {
      remove()
      if (wired === registration) wired = null
    },
  }
  wired = registration
  logger.info('Runner containers start behind their workspace egress gateway (RUN-09)', {
    event: 'runner_docker_egress_registered',
    external_network: config.runners.docker.network,
  })
  return registration.unregister
}

/** The `host:port` entries of DEV_ENDPOINT_HOSTS that name a host (an address is never an allow-list entry). */
export function developmentModelHosts(hosts: readonly string[]): string[] {
  return hosts.filter(entry => /^[a-z][a-z0-9.-]*:\d{1,5}$/i.test(entry) && !/^[\d.]+:/.test(entry)).map(entry => entry.toLowerCase())
}

/**
 * WEB-16's fake OAuth MCP server (`infra/dev/fake-oauth-mcp.ts`) and MCH-13's made-up clouds (`infra/dev/fake-clouds.ts`) as a development runner reaches
 * them; both ports are on RUN-09's DEV_HOST_PORTS, constants there too.
 */
export const DEV_SERVICE_HOSTS: readonly string[] = ['host.docker.internal:4130', 'host.docker.internal:4146']

/**
 * The `host:port` of the two when the runner's list names the bare `host.docker.internal`, otherwise
 * none. An organisation's list holds host names without ports (PLT-04), and a bare name lets only 80 and 443 through
 * the gateway, which passes a development port only when its list names that `host:port`. So an organisation that
 * allowed the stack's host on Settings > Network access (as the Sources e2e and docs/cloud/sources.md do) reaches the
 * fakes, and one that did not is refused, as the Sources page says.
 */
export function developmentSourceHosts(runnerList: string | undefined): string[] {
  const entries = (runnerList ?? '').split(',').map(entry => entry.trim().toLowerCase())
  return entries.includes('host.docker.internal') ? [...DEV_SERVICE_HOSTS] : []
}

/**
 * The gateway's allow-list for a runner's list (comma-separated), for every host that runs RUN-09's gateway (this
 * wiring, and the Kubernetes binding's gateway pods, `kubernetes-host.ts`): the runner's list, and in development the
 * local stack's model hosts (`developmentModelHosts`), the fake OAuth MCP server and the made-up clouds (`developmentSourceHosts`). In
 * every other environment the runner's list alone.
 */
export function workspaceGatewayAllowList(env: NexgileEnv, runnerList: string | undefined): string {
  const extra = env === 'development' ? [...developmentModelHosts(endpointHostsFor(env) ?? []), ...developmentSourceHosts(runnerList)] : []
  return gatewayAllowList(runnerList, extra)
}

/** The runner's allow-list (comma-separated) with `extra` added once each, in order. */
export function gatewayAllowList(runnerList: string | undefined, extra: readonly string[]): string {
  const entries = (runnerList ?? '').split(',').map(entry => entry.trim()).filter(Boolean)
  for (const entry of extra) if (!entries.includes(entry)) entries.push(entry)
  return entries.join(',')
}

async function loadModule(file: string, load?: (file: string) => Promise<unknown>): Promise<DockerEgressModule> {
  if (!load && !existsSync(file)) {
    throw new DockerEgressWiringError(`RUNNER_DOCKER_SECURITY_DIR has no ${DOCKER_EGRESS_FILE} (${file}): point it at RUN-09's infra/runner/security folder`)
  }
  let loaded: unknown
  try {
    loaded = await (load ?? (path => import(pathToFileURL(path).href)))(file)
  } catch (err) {
    throw new DockerEgressWiringError(`Could not load RUN-09's egress gateway from ${file}: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
  }
  const missing = FUNCTIONS.filter(name => typeof (loaded as Record<string, unknown> | null)?.[name] !== 'function')
  if (missing.length) throw new DockerEgressWiringError(`${file} does not export ${missing.join(', ')}: it is not RUN-09's ${DOCKER_EGRESS_FILE}, or an older copy of it`)
  return loaded as DockerEgressModule
}

/** RUNNER_DOCKER_NETWORK, created when missing (label `nexgile.managed=1`, as the provider creates it). */
async function ensureNetwork(exec: DockerExec, name: string): Promise<void> {
  const inspected = await exec(['network', 'inspect', '--format', '{{.Name}}', name], { timeoutMs: 30_000 })
  if (inspected.code === 0) return
  const created = await exec(['network', 'create', '--label', 'nexgile.managed=1', name], { timeoutMs: 30_000 })
  if (created.code !== 0 && !/already exists/i.test(created.stderr)) {
    throw new DockerEgressWiringError(`creating the network ${name}: ${created.stderr.trim() || `docker exited with ${created.code}`}`)
  }
}
