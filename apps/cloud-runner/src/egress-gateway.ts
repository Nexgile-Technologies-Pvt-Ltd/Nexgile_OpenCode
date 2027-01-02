#!/usr/bin/env bun
/**
 * The egress gateway (RUN-09 step 4): a mode of the runner image, `bun run apps/cloud-runner/src/egress-gateway.ts`.
 *
 * A runner's only way out (infra/runner/security/README.md, "Network"). It takes HTTP and CONNECT for the
 * hosts on the workspace's allow-list (egress-allow-list.ts), checks the allow-list before it resolves a
 * name (a refused name causes no DNS query), resolves an allowed name itself, refuses when any address is
 * private, link-local or a metadata service, and connects to an address it checked. Limits per workspace:
 * 256 connections open, 100 new ones a second (503, reason `limit`), 10 minutes idle. One `egress.decision`
 * line per connection (host, port, allowed, reason, workspace id), never a path, a query or a body.
 *
 * With the local Docker provider the runner sits on an `--internal` network, where Docker publishes no port,
 * so the gateway can also relay ports the provider publishes on it to the runner (`NEXGILE_EGRESS_RELAYS`).
 *
 * The `browse` listener (RUN-06, `NEXGILE_EGRESS_BROWSE_SECRET` set): for the agent's browser in `public`
 * mode only, which needs decision D12. It takes any host on ports 80 and 443 from a client that sends the
 * runner's secret (`Proxy-Authorization: Basic browse:<secret>`; anything else gets 407 and resolves
 * nothing), applies the same address check after DNS with no exception, and logs its decisions with
 * `listener: "browse"`. Without the secret it does not listen at all.
 *
 * A list that changes while it runs (RDY-6, `NEXGILE_EGRESS_LIST_URL`): the gateway of a hosted Runtime asks the platform
 * every ten seconds what the customer allows now (egress-list.ts). Its own variables hold until the first answer, and the
 * last answer while the platform is away. What is not allowed any more is closed, open connections too.
 *
 * On a developer's machine alone, `NEXGILE_EGRESS_HERE` names hosts below `.test` that lead to this machine: a program there
 * calls `localhost` itself and never through a proxy, so what shall be seen to pass the gateway needs another name.
 *
 * On a machine that a customer connected (MCH-9, docs/cloud/own-machines.md) its administrator says more, through the program there and never through the
 * platform: a list that takes hosts away (`NEXGILE_EGRESS_MACHINE_ONLY`), the parts of the company's network that a listed name may lead to
 * (`NEXGILE_EGRESS_MACHINE_NETWORKS`), and the company's proxy (`NEXGILE_EGRESS_UPSTREAM`). A relay to a Unix socket there is the runner's way to the platform.
 * Without a container (MCH-11) no name can lead to this gateway, so the platform's own is asked for through it: `NEXGILE_EGRESS_PLATFORM` says at which port of this
 * computer it is. As with a relay, no list and no limit is for it, and it is not logged.
 *
 * A configuration it refuses stops it with exit 78, one line per problem.
 */
import { timingSafeEqual } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import type { IncomingMessage } from 'node:http'
import net from 'node:net'
import { networkInterfaces } from 'node:os'
import { startEgressProxy, type EgressLimits, type EgressProxy } from '@nexgile/shared/sandbox/egress-proxy'
import { addressRefusal, allowListAnswer, gatewayAddressRefusal, gatewayAnswer, isNear, parseNetwork, readEgressRules, type EgressRules, type Network } from './egress-allow-list.ts'
import { followList, LIST_EVERY_MS, type ListAddress, readListAddress } from './egress-list.ts'
import { logEvent, runnerLogger } from './log.ts'
import { captureConsole } from './telemetry/logger.ts'
import { MetricsRegistry, setMetricsRegistry } from './telemetry/metrics.ts'
import { readOperatorOtelConfig, startOperatorTelemetry, type OperatorTelemetry } from './telemetry/operator-otel.ts'

export const EXIT_CONFIG = 78
export const GATEWAY_PORT = 3128
/** RUN-06: the `browse` listener's default port, on the gateway's host (the runner derives it from HTTPS_PROXY). */
export const BROWSE_PORT = 3129
/** The user name the `browse` listener expects with the secret. */
export const BROWSE_USER = 'browse'
export const BROWSE_SECRET_MIN_LENGTH = 32
/** The only ports the `browse` listener connects to. */
export const BROWSE_PORTS: readonly number[] = [80, 443]
/** RUN-09 step 3 (Proposed): OPS-13 may lower them per plan, never raise them. */
export const GATEWAY_LIMITS = { maxOpen: 256, maxNewPerSecond: 100, idleSeconds: 600 } as const

/** To a port of a host, or to a Unix socket (`socketPath`). */
export type GatewayRelay = { listenPort: number } & ({ targetHost: string; targetPort: number } | { socketPath: string })

export interface GatewayConfig {
  rules: EgressRules
  workspaceId: string
  host: string
  port: number
  limits: { maxOpen: number; maxNewPerSecond: number; idleSeconds: number }
  relays: GatewayRelay[]
  /** RUN-06: the `browse` listener, only when `NEXGILE_EGRESS_BROWSE_SECRET` is set. */
  browse?: { port: number; secret: string }
  /** RDY-6: where the list of now stands, only when `NEXGILE_EGRESS_LIST_URL` is set. */
  list?: ListAddress
  /** Names that lead to this machine, in development only (`NEXGILE_EGRESS_HERE`). */
  here?: ReadonlySet<string>
  /** MCH-9: the proxy of the company in whose network this machine stands (`NEXGILE_EGRESS_UPSTREAM`, `_DIRECT`). */
  upstream?: { url: string; noProxy: string | null }
  /** MCH-11: where the platform is on this computer (`NEXGILE_EGRESS_PLATFORM`). */
  platform?: { host: string; port: number; here: number }
}

type Env = Record<string, string | undefined>

function wholeNumber(env: Env, name: string, fallback: number, min: number, max: number, problems: string[]): number {
  const raw = env[name]?.trim()
  if (!raw) return fallback
  const value = /^\d+$/.test(raw) ? Number(raw) : NaN
  if (!(value >= min && value <= max)) {
    problems.push(`${name} must be a whole number from ${min} to ${max}`)
    return fallback
  }
  return value
}

/** The gateway's configuration from its environment, or the problems that stop it (exit 78). */
export function readGatewayConfig(env: Env): { config?: GatewayConfig; problems: string[] } {
  const { rules, problems } = readEgressRules(env, 'gateway')
  const port = wholeNumber(env, 'NEXGILE_EGRESS_PORT', GATEWAY_PORT, 0, 65535, problems)
  const host = env.NEXGILE_EGRESS_HOST?.trim() || '0.0.0.0'
  if (!net.isIP(host)) problems.push('NEXGILE_EGRESS_HOST must be an IP address to listen on')
  const limits = {
    maxOpen: wholeNumber(env, 'NEXGILE_EGRESS_MAX_OPEN', GATEWAY_LIMITS.maxOpen, 1, GATEWAY_LIMITS.maxOpen, problems),
    maxNewPerSecond: wholeNumber(env, 'NEXGILE_EGRESS_MAX_NEW_PER_SECOND', GATEWAY_LIMITS.maxNewPerSecond, 1, GATEWAY_LIMITS.maxNewPerSecond, problems),
    idleSeconds: wholeNumber(env, 'NEXGILE_EGRESS_IDLE_SECONDS', GATEWAY_LIMITS.idleSeconds, 1, GATEWAY_LIMITS.idleSeconds, problems),
  }
  const relays: GatewayRelay[] = []
  for (const text of (env.NEXGILE_EGRESS_RELAYS ?? '').split(',').map(entry => entry.trim()).filter(Boolean)) {
    const socket = /^(\d{1,5})=unix:(\/[A-Za-z0-9_./-]{1,100})$/.exec(text)
    if (socket && Number(socket[1]) >= 1 && Number(socket[1]) <= 65535 && Number(socket[1]) !== port) {
      relays.push({ listenPort: Number(socket[1]), socketPath: socket[2]! })
      continue
    }
    const match = /^(\d{1,5})=([A-Za-z0-9][A-Za-z0-9_.-]*):(\d{1,5})$/.exec(text)
    const listenPort = match ? Number(match[1]) : 0
    const targetPort = match ? Number(match[3]) : 0
    if (!match || listenPort < 1 || listenPort > 65535 || targetPort < 1 || targetPort > 65535 || listenPort === port) {
      problems.push(`NEXGILE_EGRESS_RELAYS: entry ${JSON.stringify(text)} is not <port>=<host>:<port> or <port>=unix:<path> (and not the gateway's own port)`)
      continue
    }
    relays.push({ listenPort, targetHost: match[2]!, targetPort })
  }
  const workspaceId = env.NEXGILE_EGRESS_WORKSPACE_ID?.trim() || env.NEXGILE_WORKSPACE_ID?.trim() || 'unknown'
  // RUN-06: the browse listener (public mode of the agent's browser). The secret is never printed.
  let browse: GatewayConfig['browse']
  const browseSecret = env.NEXGILE_EGRESS_BROWSE_SECRET?.trim()
  if (browseSecret) {
    const browsePort = wholeNumber(env, 'NEXGILE_EGRESS_BROWSE_PORT', BROWSE_PORT, 0, 65535, problems)
    if (browseSecret.length < BROWSE_SECRET_MIN_LENGTH || /\s/.test(browseSecret) || new Set(browseSecret).size < 8) {
      problems.push(`NEXGILE_EGRESS_BROWSE_SECRET must be one random value of at least ${BROWSE_SECRET_MIN_LENGTH} characters (openssl rand -hex 24)`)
    }
    if (browsePort !== 0 && browsePort === port) problems.push('NEXGILE_EGRESS_BROWSE_PORT must not be the gateway\'s own port')
    if (browsePort !== 0 && relays.some(relay => relay.listenPort === browsePort)) problems.push('NEXGILE_EGRESS_BROWSE_PORT must not be a relay\'s port')
    browse = { port: browsePort, secret: browseSecret }
  } else if (env.NEXGILE_EGRESS_BROWSE_PORT?.trim()) {
    problems.push('NEXGILE_EGRESS_BROWSE_PORT is set without NEXGILE_EGRESS_BROWSE_SECRET')
  }
  const list = readListAddress(env, problems)
  const here = new Set((env.NEXGILE_EGRESS_HERE ?? '').split(',').map(entry => entry.trim().toLowerCase()).filter(Boolean))
  if (here.size > 0 && env.NEXGILE_ENV?.trim() !== 'development') problems.push('NEXGILE_EGRESS_HERE is only for development')
  for (const name of here) if (!/^(?:[a-z0-9-]{1,63}\.){1,4}test$/.test(name)) problems.push(`NEXGILE_EGRESS_HERE: ${JSON.stringify(name)} is not a name below .test`)
  const upstreamUrl = env.NEXGILE_EGRESS_UPSTREAM?.trim()
  // its value may hold a password, so it is never printed
  if (upstreamUrl && !(URL.canParse(upstreamUrl) && new URL(upstreamUrl).protocol === 'http:')) problems.push('NEXGILE_EGRESS_UPSTREAM must be a proxy as http://host:port')
  const upstream = upstreamUrl ? { url: upstreamUrl, noProxy: env.NEXGILE_EGRESS_UPSTREAM_DIRECT?.trim() || null } : undefined
  const platform = readPlatform(env.NEXGILE_EGRESS_PLATFORM?.trim(), problems)
  if (problems.length || !rules) return { problems }
  return { config: { rules, workspaceId, host, port, limits, relays, ...(browse ? { browse } : {}), ...(list ? { list } : {}), ...(here.size > 0 ? { here } : {}), ...(upstream ? { upstream } : {}), ...(platform ? { platform } : {}) }, problems }
}

/** `<host>:<port>=<port of this computer>`. */
function readPlatform(text: string | undefined, problems: string[]): GatewayConfig['platform'] | null {
  if (!text) return null
  const match = /^((?:[a-z0-9-]{1,63}\.){1,4}internal):(\d{1,5})=(\d{1,5})$/.exec(text)
  const [port, here] = [Number(match?.[2]), Number(match?.[3])]
  if (match && port >= 1 && port <= 65535 && here >= 1 && here <= 65535) return { host: match[1]!, port, here }
  problems.push('NEXGILE_EGRESS_PLATFORM must be <host>.internal:<port>=<port of this computer>')
  return null
}

export interface EgressGateway {
  readonly port: number
  readonly proxy: EgressProxy
  readonly relayPorts: number[]
  /** The `browse` listener's port (RUN-06), when it listens. */
  readonly browsePort: number | null
  close(): Promise<void>
}

/** Whether the request carries `Proxy-Authorization: Basic browse:<secret>` (compared in constant time). */
export function browseAuthorized(req: IncomingMessage, secret: string): boolean {
  const header = req.headers['proxy-authorization']
  if (typeof header !== 'string') return false
  const expected = Buffer.from(`Basic ${Buffer.from(`${BROWSE_USER}:${secret}`).toString('base64')}`)
  const given = Buffer.from(header.trim())
  return given.length === expected.length && timingSafeEqual(given, expected)
}

export interface GatewayDeps {
  lookup?(host: string): Promise<Array<{ address: string; family: number }>>
  now?(): number
  /** How often the list is asked for (tests). */
  listEveryMs?: number
  /** The networks that this computer has an address in (tests). */
  ownNetworks?(): Network[]
}

const ownNetworks = (): Network[] => Object.values(networkInterfaces()).flatMap(all => (all ?? []).map(({ cidr }) => parseNetwork(cidr ?? ''))).filter(network => network !== null)

const lookupAll = (host: string) => lookup(host, { all: true, verbatim: true })

/** A connection to a port of this computer. */
const connectHere = (port: number) => new Promise<net.Socket>((resolve, reject) => {
  const socket = net.connect(port, '127.0.0.1')
  socket.once('error', reject)
  socket.once('connect', () => {
    socket.off('error', reject)
    resolve(socket)
  })
})

function startRelay(relay: GatewayRelay, workspaceId: string): Promise<net.Server> {
  const server = net.createServer((inbound) => {
    const outbound = 'socketPath' in relay ? net.connect(relay.socketPath) : net.connect(relay.targetPort, relay.targetHost)
    const done = () => { inbound.destroy(); outbound.destroy() }
    inbound.on('error', done)
    outbound.on('error', (error) => {
      logEvent('egress.relay', { workspaceId, listenPort: relay.listenPort, target: 'socketPath' in relay ? relay.socketPath : `${relay.targetHost}:${relay.targetPort}`, error: (error as NodeJS.ErrnoException).code ?? error.message }, 'warn')
      done()
    })
    inbound.on('close', done)
    outbound.on('close', done)
    inbound.pipe(outbound)
    outbound.pipe(inbound)
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(relay.listenPort, '0.0.0.0', () => resolve(server))
  })
}

export async function startEgressGateway(config: GatewayConfig, given: GatewayDeps = {}): Promise<EgressGateway> {
  const { workspaceId, here, platform } = config
  const isPlatform = (host: string, port: number) => host === platform?.host && port === platform.port
  const deps: GatewayDeps = here ? { ...given, lookup: async host => (here.has(host) || host.endsWith('.localhost') ? [{ address: '127.0.0.1', family: 4 }] : (given.lookup ?? lookupAll)(host)) } : given
  // the list can change; who asks for it reads it anew each time
  const rules: EgressRules = { ...config.rules, ...(config.rules.machine ? { machine: { ...config.rules.machine, own: (deps.ownNetworks ?? ownNetworks)() } } : {}) }
  const limits: EgressLimits = {
    maxOpen: config.limits.maxOpen,
    maxNewPerSecond: config.limits.maxNewPerSecond,
    idleTimeoutMs: config.limits.idleSeconds * 1000,
    ...(deps.now ? { now: deps.now } : {}),
  }
  const proxy = await startEgressProxy({ port: config.port, host: config.host }, {
    isAllowed: (host, port) => {
      const answer = gatewayAnswer(rules, host, port)
      return answer === 'machine_list' ? answer : answer === 'allowed'
    },
    checkAddress: (address, host, port) => gatewayAddressRefusal(rules, address, host, port),
    ...(config.upstream ? { checkedUpstream: { ...config.upstream, isNear: address => isNear(rules, address) } } : {}),
    onUpstreamRefused: refused => logEvent('egress.company_proxy_refused', { host: refused.host, port: refused.port, kind: refused.kind, status: refused.status, workspaceId }, 'warn'),
    ...(deps.lookup ? { lookup: deps.lookup } : {}),
    ...(platform ? { route: { matches: isPlatform, isUncounted: true, open: () => connectHere(platform.here) } } : {}),
    limits,
    onDecision: (decision) => {
      if (isPlatform(decision.host, decision.port)) return
      // The proxy says `not_allowed` for both; the log tells a listed host on another port apart
      const reason = decision.reason === 'not_allowed' ? allowListAnswer(rules.allow, decision.host, decision.port) : decision.reason
      logEvent('egress.decision', {
        host: decision.host,
        port: decision.port,
        allowed: decision.allowed,
        ...(decision.allowed ? {} : { reason }),
        kind: decision.kind,
        ...(decision.address ? { address: decision.address } : {}),
        workspaceId,
      }, decision.allowed ? 'info' : 'warn')
    },
    onClosed: (closed) => {
      if (isPlatform(closed.host, closed.port)) return
      logEvent('egress.closed', { host: closed.host, port: closed.port, kind: closed.kind, bytesUp: closed.bytesUp, bytesDown: closed.bytesDown, ms: closed.ms, idle: closed.idle, workspaceId })
    },
  })
  const relays: net.Server[] = []
  let browse: EgressProxy | null = null
  try {
    for (const relay of config.relays) relays.push(await startRelay(relay, workspaceId))
    if (config.browse) {
      const secret = config.browse.secret
      browse = await startEgressProxy({ port: config.browse.port, host: config.host }, {
        authorize: req => browseAuthorized(req, secret),
        // Any host, on the web ports only; the address check after DNS has no exception here
        isAllowed: (_host, port) => BROWSE_PORTS.includes(port),
        checkAddress: address => addressRefusal(address),
        ...(deps.lookup ? { lookup: deps.lookup } : {}),
        limits,
        onDecision: (decision) => {
          const reason = decision.reason === 'not_allowed' ? 'port' : decision.reason
          logEvent('egress.decision', {
            listener: 'browse',
            host: decision.host,
            port: decision.port,
            allowed: decision.allowed,
            ...(decision.allowed ? {} : { reason }),
            kind: decision.kind,
            ...(decision.address ? { address: decision.address } : {}),
            workspaceId,
          }, decision.allowed ? 'info' : 'warn')
        },
        onClosed: (closed) => {
          logEvent('egress.closed', { listener: 'browse', host: closed.host, port: closed.port, kind: closed.kind, bytesUp: closed.bytesUp, bytesDown: closed.bytesDown, ms: closed.ms, idle: closed.idle, workspaceId })
        },
      })
    }
  } catch (error) {
    await proxy.close()
    for (const server of relays) server.close()
    throw error
  }
  const following = config.list && followList(config.list, deps.listEveryMs ?? LIST_EVERY_MS, (allow) => {
    rules.allow = allow
    const closed = proxy.closeTunnels((host, port) => allowListAnswer(allow, host, port) === 'allowed')
    logEvent('egress.list', { workspaceId, allowListEntries: allow.length, closed })
  }, (reason) => logEvent('egress.list_away', { workspaceId, reason }, 'warn'))
  return {
    port: proxy.port!,
    proxy,
    relayPorts: relays.map(server => (server.address() as net.AddressInfo).port),
    browsePort: browse?.port ?? null,
    close: async () => {
      following?.stop()
      for (const server of relays) server.close()
      await browse?.close()
      await proxy.close()
    },
  }
}

if (import.meta.main) {
  // RUN-12: JSON lines, as the runner writes them; the decisions and bytes are metrics when the runner's collector is set
  captureConsole(runnerLogger())
  const { config, problems } = readGatewayConfig(process.env)
  const otel = readOperatorOtelConfig(process.env)
  if (!config || otel.problems.length > 0) {
    console.error('egress gateway configuration refused (exit 78):')
    for (const problem of [...problems, ...otel.problems]) console.error(problem)
    process.exit(EXIT_CONFIG)
  }
  const version = process.env.NEXGILE_VERSION?.trim() || '0.0.0-dev'
  const runnerId = process.env.NEXGILE_RUNNER_ID?.trim().toLowerCase() || null
  runnerLogger().setContext({ env: config.rules.environment, version, workspace_id: config.workspaceId, runner_id: runnerId })
  let operator: OperatorTelemetry | null = null
  const metrics = otel.config ? new MetricsRegistry() : null
  setMetricsRegistry(metrics)
  if (otel.config && metrics) {
    operator = startOperatorTelemetry({
      config: otel.config,
      resource: { version, workspaceId: config.workspaceId, runnerId: runnerId ?? 'unknown', environment: config.rules.environment, component: 'egress-gateway' },
      registry: metrics,
      onExportFailed: (signal, host, error) => console.warn(`telemetry export to ${host} failed (${signal}): ${error}`),
    })
  }
  const gateway = await startEgressGateway(config)
  metrics?.gauge('runner_egress_open_tunnels', () => gateway.proxy.stats().open)
  logEvent('egress.listening', {
    host: config.host,
    port: gateway.port,
    environment: config.rules.environment,
    workspaceId: config.workspaceId,
    allowListEntries: config.rules.allow.length,
    privateAllowEntries: config.rules.privateAllow.length,
    relays: config.relays.map(relay => relay.listenPort),
    ...(gateway.browsePort !== null ? { browsePort: gateway.browsePort } : {}),
    limits: config.limits,
  })
  const stop = (signal: string) => {
    logEvent('egress.stopping', { signal, workspaceId: config.workspaceId, ...gateway.proxy.stats() })
    void gateway.close().then(() => operator?.shutdown()).finally(() => process.exit(0))
  }
  // RDY-6: started as a program of this computer, it ends with whoever started it, however that ended
  if (process.env.NEXGILE_EGRESS_ENDS_WITH_INPUT === '1') {
    process.stdin.once('close', () => stop('input'))
    process.stdin.resume()
  }
  process.on('SIGTERM', () => stop('SIGTERM'))
  process.on('SIGINT', () => stop('SIGINT'))
}
