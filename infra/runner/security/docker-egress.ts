/**
 * The egress gateway of one workspace for PLT-07's local Docker provider (RUN-09 step 4, Proposed; README.md,
 * "Network"). PLT-07's Docker provider calls it through `registerDockerEgress` (PLT-07 step 4), which
 * platform-api's `wireDockerEgress` registers in development only.
 *
 * `startWorkspaceEgress` creates the `--internal` network `nexgile-egress-<workspaceId>`, shared only with
 * that workspace's runner, and starts the gateway container of the same name from the runner image
 * (`apps/cloud-runner/src/egress-gateway.ts`) on `externalNetwork` and on that network. The runner then
 * has no route out but the gateway: `dockerRunArgs({ network })` and `runnerEnv` (the proxy variables).
 * Its own calls to platform-api's internal listener go through the gateway too, which lets
 * `host.docker.internal:<port of platformUrl>` through in development only.
 *
 * Docker publishes no port of a container that is only on an `--internal` network (checked on Docker
 * Engine 29.9.3: `docker inspect` shows `"9100/tcp": null`), so the runner's RPC and health ports are
 * published on the gateway instead (`publish`) and relayed to the runner by name.
 *
 * The gateway resolves names through Docker's resolver, which asks the host's servers. When `externalNetwork`
 * carries the label `nexgile.egress.dns=<IPv4 address>`, Docker asks that server instead (`--dns`): the
 * break-out suite's resolver, which logs every query, when the suite runs against the local stack
 * (`BREAKOUT_TARGET=stack`, README "The break-out suite").
 *
 * The gateway's own variables (`gatewayEnv`) and the runner's proxy variables (`runnerProxyEnv`) are the same for
 * every host that runs the gateway: platform-api's Kubernetes binding (OPS-11 M2, `kubernetes-host.ts`) loads this
 * file from RUNNER_DOCKER_SECURITY_DIR for them and its command, port and folder, and starts the gateway as a pod.
 *
 * On a machine that a customer connected (MCH-9, `onMachine`; apps/own-machine) the same gateway runs in every environment. The runner's way
 * to the platform there is no address on the network: the gateway is `platform.machine.internal` too, and leads that port to a Unix socket
 * of the program on the machine, which passes it through its one connection.
 */
export interface WorkspaceEgress {
  /** The internal network to start the runner on: `dockerRunArgs({ seccompFile, network })` */
  network: string
  /** The gateway's container name (also its host name on `network`) */
  gateway: string
  /**
   * For the runner's environment (`runnerProxyEnv`). `NO_PROXY` is empty: even platform-api goes through the
   * gateway. The lower-case forms are there because curl reads only `http_proxy` for plain HTTP.
   */
  runnerEnv: RunnerProxyEnv
  /** The host ports published on the gateway and the runner ports they reach */
  published: Array<{ hostPort: number; runnerPort: number }>
}

export interface StartWorkspaceEgressOptions {
  workspaceId: string
  /** The runner image, which has the gateway's entry point */
  image: string
  /** PLT-07's `RUNNER_DOCKER_NETWORK`: the gateway's way out */
  externalNetwork: string
  /** The runner's environment: `NEXGILE_ENV` (must be development), `NEXGILE_EGRESS_ALLOWED_DOMAINS`, `NEXGILE_EGRESS_PRIVATE_ALLOW` */
  env: Record<string, string | undefined>
  /** platform-api's internal listener as the runner reaches it (`http://host.docker.internal:4101` in OPS-01's stack) */
  platformUrl: string
  /**
   * The ports PLT-07 would have published on the runner (its RPC and health ports), published on the gateway
   * and relayed to `runnerHost` (the runner container's name on the internal network). A `hostPort` of 0 lets
   * Docker pick a free host port (platform-api's wiring does that); `workspaceEgressPorts` reads which one.
   */
  publish?: { runnerHost: string; ports: Array<{ hostPort: number; runnerPort: number }>; bindAddress?: string }
  /** How long to wait for the gateway to listen (default 30 s) */
  readyTimeoutMs?: number
  /** MCH-9: on a machine that a customer connected; every environment then, and `platformUrl` is the name that leads to `door` */
  onMachine?: EgressOnMachine
}

export interface EgressOnMachine {
  /** On the gateway and its network, beside the workspace's label */
  labels: Readonly<Record<string, string>>
  /** The folder on this machine with `platform.sock`, the workspace's door to the platform */
  door: string
  /** What the machine's administrator says (`NEXGILE_EGRESS_MACHINE_ONLY`, `_NETWORKS`, `NEXGILE_EGRESS_UPSTREAM`, `_DIRECT`) */
  env: ReadonlyArray<[string, string]>
}

/** Where the gateway finds the folder of `EgressOnMachine.door`, and the socket in it */
export const DOOR_FOLDER = '/run/nexgile-platform'
export const DOOR_SOCKET = 'platform.sock'

export const GATEWAY_PREFIX = 'nexgile-egress-'
export const GATEWAY_PORT = 3128
/**
 * The gateway's `browse` listener (RUN-06, `apps/cloud-runner/src/egress-gateway.ts`), which it opens only with
 * `NEXGILE_EGRESS_BROWSE_SECRET`: AGT-8's web reader of a Specs agent workspace reaches public pages through it.
 */
export const BROWSE_PORT = 3129
/**
 * The gateway's own entry point in the runner image (RUN-02 lays the repository out under /app).
 *
 * `--no-install`: the gateway never installs a package. Without it, Bun auto-installs a package it cannot
 * resolve wherever no node_modules folder is found (a bundle of the gateway, as in the security job's probe
 * image), and an optional `require()` (js-yaml's `esprima`, through gray-matter) then makes it create its cache
 * under HOME. On the read-only root that stops the gateway at start: "bun is unable to write files:
 * ReadOnlyFileSystem".
 */
export const GATEWAY_COMMAND = ['run', '--no-install', '/app/apps/cloud-runner/src/egress-gateway.ts'] as const
export const GATEWAY_WORKDIR = '/app/apps/cloud-runner'
/** The gateway container's own limits and hardening (it runs only the proxy) */
export const GATEWAY_RUN_ARGS: readonly string[] = [
  '--init',
  '--user', '10001:10001',
  '--read-only',
  '--cap-drop', 'ALL',
  '--security-opt', 'no-new-privileges',
  '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=16m',
  '--memory', '256m', '--memory-swap', '256m',
  '--pids-limit', '128',
  '--cpus', '1',
]

const LABEL = 'nexgile.egress.workspace'
const WORKSPACE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/
/** The label of `externalNetwork` that names the DNS server the gateway asks (an IPv4 address) */
export const DNS_LABEL = 'nexgile.egress.dns'

export class DockerEgressError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DockerEgressError'
  }
}

interface Run { code: number; out: string; err: string }

async function docker(args: string[], { timeoutMs = 60_000, env = {} }: { timeoutMs?: number; env?: Record<string, string> } = {}): Promise<Run> {
  const child = Bun.spawn(['docker', ...args], { stdout: 'pipe', stderr: 'pipe', stdin: 'ignore', env: { ...process.env, ...env } })
  const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  clearTimeout(timer)
  return { code, out: out.trim(), err: err.trim() }
}

async function mustDocker(args: string[], what: string, env: Record<string, string> = {}): Promise<string> {
  const result = await docker(args, { env })
  if (result.code !== 0) throw new DockerEgressError(`${what}: ${result.err || result.out || `docker exited with ${result.code}`}`)
  return result.out
}

export function gatewayName(workspaceId: string): string {
  if (!WORKSPACE_ID.test(workspaceId)) throw new DockerEgressError(`workspace id ${JSON.stringify(workspaceId)} cannot name a Docker network`)
  return `${GATEWAY_PREFIX}${workspaceId}`
}

/**
 * The DNS server `externalNetwork`'s `nexgile.egress.dns` label names (`docker network inspect`'s `.Labels` value),
 * or null without one. Anything but a dotted IPv4 address stops the start: Docker would refuse it, or a name would
 * need a resolver to find the resolver.
 */
export function gatewayDns(label: string | undefined): string | null {
  const value = (label ?? '').trim()
  if (!value) return null
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value)
  if (!m || m.slice(1).some(part => Number(part) > 255 || (part.length > 1 && part.startsWith('0')))) {
    throw new DockerEgressError(`the network's ${DNS_LABEL} label must be an IPv4 address, not ${JSON.stringify(value.slice(0, 80))}`)
  }
  return value
}

/** `host:port` of platformUrl, for the gateway's allow-list */
export function platformEntry(platformUrl: string): string {
  let url: URL
  try {
    url = new URL(platformUrl)
  } catch {
    throw new DockerEgressError('platformUrl must be an http or https URL')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new DockerEgressError('platformUrl must be an http or https URL')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (/^[\d.]+$/.test(host) || host.includes(':')) throw new DockerEgressError('platformUrl must name its host (host.docker.internal in development), not an address: the allow-list takes no address')
  return `${host}:${url.port || (url.protocol === 'https:' ? '443' : '80')}`
}

/** The proxy variables of a runner behind its gateway; the lower-case forms because curl reads only `http_proxy` for plain HTTP. */
export type RunnerProxyEnv = { HTTPS_PROXY: string; HTTP_PROXY: string; NO_PROXY: string; https_proxy: string; http_proxy: string; no_proxy: string }

/** A container or DNS name: nothing that would change the proxy URL or split `NO_PROXY` */
const HOST_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,252}$/
const ENVIRONMENTS = ['development', 'test', 'staging', 'production'] as const

/**
 * The runner's proxy variables for the gateway at `host` (its name: the container's on Docker, its Service's on
 * Kubernetes). `direct` are the host names the runner reaches without the gateway (`NO_PROXY`): none on Docker, where
 * even platform-api goes through the gateway; platform-api's internal listener and the collector on Kubernetes, which
 * the runners' NetworkPolicy lets the runner reach and the gateway would refuse (they have private addresses).
 */
export function runnerProxyEnv(host: string, direct: readonly string[] = []): RunnerProxyEnv {
  if (!HOST_NAME.test(host)) throw new DockerEgressError('the gateway host must be a container or DNS name')
  for (const entry of direct) if (!HOST_NAME.test(entry)) throw new DockerEgressError('a NO_PROXY entry must be a host name')
  const proxy = `http://${host}:${GATEWAY_PORT}`
  const noProxy = [...new Set(direct)].join(',')
  return { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, NO_PROXY: noProxy, https_proxy: proxy, http_proxy: proxy, no_proxy: noProxy }
}

export interface GatewayEnvOptions {
  /** The workspace in the gateway's decision lines (`NEXGILE_EGRESS_WORKSPACE_ID`) */
  workspaceId: string
  /**
   * The runner's environment: `NEXGILE_ENV`, `NEXGILE_EGRESS_ALLOWED_DOMAINS`, `NEXGILE_EGRESS_ONLY_LISTED`,
   * `NEXGILE_EGRESS_PRIVATE_ALLOW` and `NEXGILE_EGRESS_BROWSE_SECRET` (AGT-8: a Specs agent workspace's)
   */
  env: Record<string, string | undefined>
  /** Entries the gateway allows besides the runner's list (Docker: platform-api's `host:port`) */
  extraAllowed?: readonly string[]
}

/** Whether the runner's environment opens its gateway's `browse` listener (AGT-8: a Specs agent workspace's). */
export function gatewayBrowses(env: Record<string, string | undefined>): boolean {
  return !!env.NEXGILE_EGRESS_BROWSE_SECRET?.trim()
}

/**
 * The gateway's own variables for a workspace, in order: `NEXGILE_ENV` (the runner's; never missing, which the
 * gateway would read as development), its allow-list (the runner's list and `extraAllowed`), the workspace, its port,
 * `NEXGILE_EGRESS_ONLY_LISTED` when set (HST-1, a trial's: nothing is allowed but that list), `NEXGILE_EGRESS_LIST_URL` with its key when set (RDY-6, a hosted Runtime's: where the list of now stands), the runner's `NEXGILE_EGRESS_PRIVATE_ALLOW` when set (the gateway accepts it in development and staging only), and
 * `NEXGILE_EGRESS_UPSTREAM` with `_DIRECT` when set (CTL-10: the proxy of the company whose installation it is), and
 * the runner's `NEXGILE_EGRESS_BROWSE_SECRET` with `NEXGILE_EGRESS_BROWSE_PORT` when set (AGT-8: the `browse` listener of
 * a Specs agent workspace's gateway; any other gateway never listens there).
 */
export function gatewayEnv(opts: GatewayEnvOptions): Array<[string, string]> {
  const environment = opts.env.NEXGILE_ENV
  if (!environment || !(ENVIRONMENTS as readonly string[]).includes(environment)) {
    throw new DockerEgressError(`NEXGILE_ENV must be one of ${ENVIRONMENTS.join(', ')}: a gateway without it would run as development`)
  }
  if (!WORKSPACE_ID.test(opts.workspaceId)) throw new DockerEgressError('the workspace id must be an id')
  const allowed = [opts.env.NEXGILE_EGRESS_ALLOWED_DOMAINS ?? '', ...(opts.extraAllowed ?? [])].map(text => text.trim()).filter(Boolean).join(',')
  const env: Array<[string, string]> = [
    ['NEXGILE_ENV', environment],
    ['NEXGILE_EGRESS_ALLOWED_DOMAINS', allowed],
    ['NEXGILE_EGRESS_WORKSPACE_ID', opts.workspaceId],
    ['NEXGILE_EGRESS_PORT', String(GATEWAY_PORT)],
  ]
  if (opts.env.NEXGILE_EGRESS_ONLY_LISTED) env.push(['NEXGILE_EGRESS_ONLY_LISTED', opts.env.NEXGILE_EGRESS_ONLY_LISTED])
  // RDY-6: the list of a hosted Runtime changes while it works
  if (opts.env.NEXGILE_EGRESS_LIST_URL) env.push(['NEXGILE_EGRESS_LIST_URL', opts.env.NEXGILE_EGRESS_LIST_URL], ['NEXGILE_EGRESS_LIST_KEY', opts.env.NEXGILE_EGRESS_LIST_KEY ?? ''])
  if (opts.env.NEXGILE_EGRESS_PRIVATE_ALLOW) env.push(['NEXGILE_EGRESS_PRIVATE_ALLOW', opts.env.NEXGILE_EGRESS_PRIVATE_ALLOW])
  // CTL-10: in the cluster of a company whose proxy is the only way out
  if (opts.env.NEXGILE_EGRESS_UPSTREAM) env.push(['NEXGILE_EGRESS_UPSTREAM', opts.env.NEXGILE_EGRESS_UPSTREAM], ['NEXGILE_EGRESS_UPSTREAM_DIRECT', opts.env.NEXGILE_EGRESS_UPSTREAM_DIRECT ?? ''])
  if (gatewayBrowses(opts.env)) {
    env.push(['NEXGILE_EGRESS_BROWSE_SECRET', opts.env.NEXGILE_EGRESS_BROWSE_SECRET!.trim()])
    env.push(['NEXGILE_EGRESS_BROWSE_PORT', String(BROWSE_PORT)])
  }
  return env
}

async function containerState(name: string): Promise<{ running: boolean; id: string } | null> {
  const result = await docker(['container', 'inspect', '--format', '{{.State.Running}} {{.Id}}', name])
  if (result.code !== 0) return null
  const [running, id] = result.out.split(' ')
  return { running: running === 'true', id: id ?? '' }
}

/** Whether the gateway's log holds its `egress.listening` event (RUN-12's logger writes JSON lines) */
export function gatewayListening(log: string): boolean {
  return log.split('\n').some((line) => {
    if (!line.includes('egress.listening')) return false
    try {
      return (JSON.parse(line) as { event?: unknown }).event === 'egress.listening'
    } catch {
      return false
    }
  })
}

async function waitListening(name: string, since: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const logs = await docker(['logs', '--since', since, name])
    if (gatewayListening(`${logs.out}\n${logs.err}`)) return
    const state = await containerState(name)
    if (!state?.running || Date.now() > deadline) {
      const tail = `${logs.out}\n${logs.err}`.trim().split('\n').slice(-12).join('\n')
      throw new DockerEgressError(`the egress gateway ${name} ${state?.running ? 'did not listen in time' : 'stopped'}:\n${tail}`)
    }
    await Bun.sleep(200)
  }
}

/** The gateway's own variables: a gateway is reused only when each has the value it would be created with */
const GATEWAY_ENV_KEYS = ['NEXGILE_ENV', 'NEXGILE_EGRESS_ALLOWED_DOMAINS', 'NEXGILE_EGRESS_WORKSPACE_ID', 'NEXGILE_EGRESS_PORT', 'NEXGILE_EGRESS_PRIVATE_ALLOW', 'NEXGILE_EGRESS_RELAYS', 'NEXGILE_EGRESS_MACHINE_ONLY', 'NEXGILE_EGRESS_MACHINE_NETWORKS', 'NEXGILE_EGRESS_UPSTREAM', 'NEXGILE_EGRESS_UPSTREAM_DIRECT'] as const

/**
 * Whether the existing gateway `name` was made from `image` (the image it runs is the one the name points at now),
 * with these variables, these published ports and this door; false when it cannot be read.
 */
async function gatewayMatches(name: string, image: string, env: Array<[string, string]>, published: Array<{ hostPort: number; runnerPort: number }>, bind: string, dns: string | null, door: string | null): Promise<boolean> {
  const inspected = await docker(['container', 'inspect', '--format', '{{.Image}}\t{{json .Config.Env}}\t{{json .HostConfig.PortBindings}}\t{{json .HostConfig.Dns}}\t{{json (index .HostConfig "Mounts")}}', name])
  const wanted = await docker(['image', 'inspect', '--format', '{{.Id}}', image])
  if (inspected.code !== 0 || wanted.code !== 0) return false
  const [imageId, envJson, bindingsJson, dnsJson, mountsJson] = inspected.out.split('\t')
  if (imageId !== wanted.out) return false
  let actualEnv: string[]
  let bindings: Record<string, Array<{ HostIp?: string; HostPort?: string }> | null> | null
  let actualDns: string[]
  let doors: string[]
  try {
    actualEnv = (JSON.parse(envJson ?? '[]') as string[] | null) ?? []
    bindings = JSON.parse(bindingsJson ?? 'null') as typeof bindings
    actualDns = (JSON.parse(dnsJson ?? 'null') as string[] | null) ?? []
    doors = ((JSON.parse(mountsJson ?? 'null') as Array<{ Source?: string }> | null) ?? []).map(mount => mount.Source ?? '')
  } catch {
    return false
  }
  if (JSON.stringify(actualDns) !== JSON.stringify(dns ? [dns] : [])) return false
  if (JSON.stringify(doors) !== JSON.stringify(door ? [door] : [])) return false
  const valueOf = (entries: string[], key: string) => entries.find(e => e.startsWith(`${key}=`))?.slice(key.length + 1)
  const own = env.map(([key, value]) => `${key}=${value}`)
  if (GATEWAY_ENV_KEYS.some(key => valueOf(actualEnv, key) !== valueOf(own, key))) return false
  const actualPorts = Object.entries(bindings ?? {}).flatMap(([port, list]) => (list ?? []).map(b => `${port}=${b.HostIp ?? ''}:${b.HostPort ?? ''}`)).sort()
  const wantedPorts = published.map(port => `${port.runnerPort}/tcp=${bind}:${port.hostPort || ''}`).sort()
  return JSON.stringify(actualPorts) === JSON.stringify(wantedPorts)
}

/** Networks a container is on */
async function networksOf(name: string): Promise<string[]> {
  const out = await mustDocker(['container', 'inspect', '--format', '{{json .NetworkSettings.Networks}}', name], `inspecting ${name}`)
  return Object.keys(JSON.parse(out || '{}') as Record<string, unknown>)
}

/** Whether the gateway `name` is on the workspace's own network and on the one that leads out. */
async function isBetween(name: string, externalNetwork: string): Promise<boolean> {
  const networks = await networksOf(name)
  return networks.includes(name) && networks.includes(externalNetwork)
}

export async function startWorkspaceEgress(opts: StartWorkspaceEgressOptions): Promise<WorkspaceEgress> {
  const { onMachine } = opts
  if (opts.env.NEXGILE_ENV !== 'development' && !onMachine) {
    throw new DockerEgressError(`startWorkspaceEgress runs only with NEXGILE_ENV=development (the only environment whose gateway accepts host.docker.internal), not ${opts.env.NEXGILE_ENV ?? 'unset'}`)
  }
  const name = gatewayName(opts.workspaceId)
  const entry = platformEntry(opts.platformUrl)
  const platform = new URL(opts.platformUrl)
  if (onMachine && !/^\/[^,\s]+$/.test(onMachine.door)) throw new DockerEgressError('the folder of the door must be an absolute path without a comma or a space')
  const labels = Object.entries({ [LABEL]: opts.workspaceId, ...onMachine?.labels }).flatMap(([key, value]) => ['--label', `${key}=${value}`])
  const published = opts.publish?.ports.map(port => ({ ...port })) ?? []
  for (const port of published) {
    const valid = (p: number, min: number) => Number.isInteger(p) && p >= min && p <= 65535
    if (!valid(port.hostPort, 0) || !valid(port.runnerPort, 1)) throw new DockerEgressError('publish ports must be from 1 to 65535 (a host port of 0 lets Docker pick one)')
  }
  if (published.length && !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(opts.publish!.runnerHost)) throw new DockerEgressError('publish.runnerHost must be the runner container\'s name')
  const result: WorkspaceEgress = { network: name, gateway: name, runnerEnv: runnerProxyEnv(name, onMachine ? [platform.hostname] : []), published }

  const external = await docker(['network', 'inspect', '--format', `{{index .Labels "${DNS_LABEL}"}}`, opts.externalNetwork])
  if (external.code !== 0) throw new DockerEgressError(`the network ${opts.externalNetwork} does not exist`)
  const dns = gatewayDns(external.out === '<no value>' ? '' : external.out)
  if ((await docker(['network', 'inspect', name])).code !== 0) {
    // a network without a way out still holds the computer itself, on its first address, and with it every service there that listens on all addresses
    const withoutHost = onMachine ? ['--ipv6=false', '--opt', 'com.docker.network.bridge.inhibit_ipv4=true'] : []
    await mustDocker(['network', 'create', '--internal', ...withoutHost, ...labels, name], `creating the network ${name}`)
  }

  // Without a machine NEXGILE_ENV is development (checked above); platform-api's own calls go through the gateway here
  // A machine's administrator says alone which proxy its gateways use
  const given = onMachine ? { ...opts.env, NEXGILE_EGRESS_UPSTREAM: undefined } : opts.env
  const env = gatewayEnv({ workspaceId: opts.workspaceId, env: given, extraAllowed: onMachine ? [] : [entry] })
  env.push(...onMachine?.env ?? [])
  const relays = published.map(port => `${port.runnerPort}=${opts.publish!.runnerHost}:${port.runnerPort}`)
  if (onMachine) relays.push(`${platform.port || 80}=unix:${DOOR_FOLDER}/${DOOR_SOCKET}`)
  if (relays.length) env.push(['NEXGILE_EGRESS_RELAYS', relays.join(',')])
  const bind = opts.publish?.bindAddress ?? '127.0.0.1'

  const existing = await containerState(name)
  if (existing && !((await gatewayMatches(name, opts.image, env, published, bind, dns, onMachine?.door ?? null)) && (await isBetween(name, opts.externalNetwork)))) {
    // Made with another allow-list, relays, DNS server or image (an organisation's egress hosts changed, a new runner
    // image): the gateway reads them only at start, so it is replaced while no runner uses it (PLT-07 starts it before
    // the runner). Or whoever made it was killed before it was on both networks: no runner would find it
    await mustDocker(['rm', '-f', name], `replacing the egress gateway ${name}`)
  } else if (existing?.running) {
    return result
  } else if (existing) {
    // Stopped (a host restart, or someone stopped it): start the same container again
    const since = new Date(Date.now() - 1000).toISOString()
    await mustDocker(['start', name], `starting the egress gateway ${name}`)
    await waitListening(name, since, opts.readyTimeoutMs ?? 30_000)
    return result
  }

  const since = new Date(Date.now() - 1000).toISOString()
  // On the external network first: Docker publishes ports only there, and it gives the gateway its route out
  await mustDocker([
    'create', '--name', name, ...labels,
    '--network', opts.externalNetwork,
    ...(opts.env.NEXGILE_ENV === 'development' ? ['--add-host=host.docker.internal:host-gateway'] : []),
    ...(onMachine ? ['--pull', 'never', '--mount', `type=bind,source=${onMachine.door},target=${DOOR_FOLDER},readonly`] : []),
    ...(dns ? ['--dns', dns] : []),
    ...GATEWAY_RUN_ARGS,
    // without the values: everybody on the computer may read the arguments of a program, and a company's proxy has a password
    ...env.flatMap(([key]) => ['-e', key]),
    ...published.flatMap(port => ['-p', `${bind}:${port.hostPort || ''}:${port.runnerPort}`]),
    '-w', GATEWAY_WORKDIR,
    '--entrypoint', 'bun',
    opts.image, ...GATEWAY_COMMAND,
  ], `creating the egress gateway ${name}`, Object.fromEntries(env))
  try {
    await mustDocker(['network', 'connect', ...(onMachine ? ['--alias', platform.hostname] : []), name, name], `connecting ${name} to its network`)
    await mustDocker(['start', name], `starting the egress gateway ${name}`)
    await waitListening(name, since, opts.readyTimeoutMs ?? 30_000)
  } catch (error) {
    await docker(['rm', '-f', name])
    throw error
  }
  if (!(await isBetween(name, opts.externalNetwork))) {
    const networks = await networksOf(name)
    await docker(['rm', '-f', name])
    throw new DockerEgressError(`the egress gateway ${name} is on ${networks.join(', ')}, not on ${opts.externalNetwork} and ${name}`)
  }
  return result
}

/**
 * The host ports a gateway's `docker container inspect` shows for the runner's RPC and health ports
 * (`{{json .NetworkSettings.Ports}}`: `{"9100/tcp": [{"HostIp": "127.0.0.1", "HostPort": "49153"}], ...}`), or
 * null unless both are published.
 */
export function publishedRunnerPorts(portsJson: string, runnerPorts: { rpc: number; health: number }): { rpc: number; health: number } | null {
  let ports: Record<string, Array<{ HostPort?: string }> | null> | null
  try {
    ports = JSON.parse(portsJson || 'null') as typeof ports
  } catch {
    return null
  }
  const hostPort = (runnerPort: number): number | null => {
    const value = Number(ports?.[`${runnerPort}/tcp`]?.[0]?.HostPort)
    return Number.isInteger(value) && value >= 1 && value <= 65535 ? value : null
  }
  const rpc = hostPort(runnerPorts.rpc)
  const health = hostPort(runnerPorts.health)
  return rpc !== null && health !== null ? { rpc, health } : null
}

/**
 * The host ports (on the bind address, 127.0.0.1 by default) the workspace's running gateway publishes for the
 * runner's RPC and health ports; null while it has none (no gateway, or it is not running). PLT-07's `status`
 * builds the runner's endpoint from them (the seam's `ports`), so a reused gateway's ports are read, not remembered.
 */
export async function workspaceEgressPorts(workspaceId: string, runnerPorts: { rpc: number; health: number }): Promise<{ rpc: number; health: number } | null> {
  const result = await docker(['container', 'inspect', '--format', '{{.State.Running}}\t{{json .NetworkSettings.Ports}}', gatewayName(workspaceId)])
  if (result.code !== 0) return null
  const [running, portsJson] = result.out.split('\t')
  return running === 'true' ? publishedRunnerPorts(portsJson ?? '', runnerPorts) : null
}

/** Removes the gateway container and its network (PLT-07's `delete` and orphan clean-up; not `stop`). */
export async function stopWorkspaceEgress(workspaceId: string): Promise<void> {
  const name = gatewayName(workspaceId)
  const removed = await docker(['rm', '-f', name])
  if (removed.code !== 0 && !/No such container/i.test(removed.err)) throw new DockerEgressError(`removing the egress gateway ${name}: ${removed.err}`)
  const network = await docker(['network', 'rm', name])
  if (network.code !== 0 && !/not found|No such network/i.test(network.err)) throw new DockerEgressError(`removing the network ${name}: ${network.err}`)
}
