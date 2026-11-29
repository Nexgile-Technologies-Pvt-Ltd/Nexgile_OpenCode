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
 * A configuration it refuses stops it with exit 78, one line per problem.
 */
import net from 'node:net'
import { startEgressProxy, type EgressLimits, type EgressProxy } from '@nexgile/shared/sandbox/egress-proxy'
import { allowListAnswer, gatewayAddressRefusal, readEgressRules, type EgressRules } from './egress-allow-list.ts'
import { logEvent } from './log.ts'

export const EXIT_CONFIG = 78
export const GATEWAY_PORT = 3128
/** RUN-09 step 3 (Proposed): OPS-13 may lower them per plan, never raise them. */
export const GATEWAY_LIMITS = { maxOpen: 256, maxNewPerSecond: 100, idleSeconds: 600 } as const

export interface GatewayRelay {
  listenPort: number
  targetHost: string
  targetPort: number
}

export interface GatewayConfig {
  rules: EgressRules
  workspaceId: string
  host: string
  port: number
  limits: { maxOpen: number; maxNewPerSecond: number; idleSeconds: number }
  relays: GatewayRelay[]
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
    const match = /^(\d{1,5})=([A-Za-z0-9][A-Za-z0-9_.-]*):(\d{1,5})$/.exec(text)
    const listenPort = match ? Number(match[1]) : 0
    const targetPort = match ? Number(match[3]) : 0
    if (!match || listenPort < 1 || listenPort > 65535 || targetPort < 1 || targetPort > 65535 || listenPort === port) {
      problems.push(`NEXGILE_EGRESS_RELAYS: entry ${JSON.stringify(text)} is not <port>=<host>:<port> (and not the gateway's own port)`)
      continue
    }
    relays.push({ listenPort, targetHost: match[2]!, targetPort })
  }
  const workspaceId = env.NEXGILE_EGRESS_WORKSPACE_ID?.trim() || env.NEXGILE_WORKSPACE_ID?.trim() || 'unknown'
  if (problems.length || !rules) return { problems }
  return { config: { rules, workspaceId, host, port, limits, relays }, problems }
}

export interface EgressGateway {
  readonly port: number
  readonly proxy: EgressProxy
  readonly relayPorts: number[]
  close(): Promise<void>
}

export interface GatewayDeps {
  lookup?(host: string): Promise<Array<{ address: string; family: number }>>
  now?(): number
}

function startRelay(relay: GatewayRelay, workspaceId: string): Promise<net.Server> {
  const server = net.createServer((inbound) => {
    const outbound = net.connect(relay.targetPort, relay.targetHost)
    const done = () => { inbound.destroy(); outbound.destroy() }
    inbound.on('error', done)
    outbound.on('error', (error) => {
      logEvent('egress.relay', { workspaceId, listenPort: relay.listenPort, target: `${relay.targetHost}:${relay.targetPort}`, error: (error as NodeJS.ErrnoException).code ?? error.message }, 'warn')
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

export async function startEgressGateway(config: GatewayConfig, deps: GatewayDeps = {}): Promise<EgressGateway> {
  const { rules, workspaceId } = config
  const limits: EgressLimits = {
    maxOpen: config.limits.maxOpen,
    maxNewPerSecond: config.limits.maxNewPerSecond,
    idleTimeoutMs: config.limits.idleSeconds * 1000,
    ...(deps.now ? { now: deps.now } : {}),
  }
  const proxy = await startEgressProxy({ port: config.port, host: config.host }, {
    isAllowed: (host, port) => allowListAnswer(rules.allow, host, port) === 'allowed',
    checkAddress: (address, host, port) => gatewayAddressRefusal(rules, address, host, port),
    ...(deps.lookup ? { lookup: deps.lookup } : {}),
    limits,
    onDecision: (decision) => {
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
      logEvent('egress.closed', { host: closed.host, port: closed.port, kind: closed.kind, bytesUp: closed.bytesUp, bytesDown: closed.bytesDown, ms: closed.ms, idle: closed.idle, workspaceId })
    },
  })
  const relays: net.Server[] = []
  try {
    for (const relay of config.relays) relays.push(await startRelay(relay, workspaceId))
  } catch (error) {
    await proxy.close()
    for (const server of relays) server.close()
    throw error
  }
  return {
    port: proxy.port!,
    proxy,
    relayPorts: relays.map(server => (server.address() as net.AddressInfo).port),
    close: async () => {
      for (const server of relays) server.close()
      await proxy.close()
    },
  }
}

if (import.meta.main) {
  const { config, problems } = readGatewayConfig(process.env)
  if (!config) {
    console.error('egress gateway configuration refused (exit 78):')
    for (const problem of problems) console.error(problem)
    process.exit(EXIT_CONFIG)
  }
  const gateway = await startEgressGateway(config)
  logEvent('egress.listening', {
    host: config.host,
    port: gateway.port,
    environment: config.rules.environment,
    workspaceId: config.workspaceId,
    allowListEntries: config.rules.allow.length,
    privateAllowEntries: config.rules.privateAllow.length,
    relays: config.relays.map(relay => relay.listenPort),
    limits: config.limits,
  })
  const stop = (signal: string) => {
    logEvent('egress.stopping', { signal, workspaceId: config.workspaceId, ...gateway.proxy.stats() })
    void gateway.close().finally(() => process.exit(0))
  }
  process.on('SIGTERM', () => stop('SIGTERM'))
  process.on('SIGINT', () => stop('SIGINT'))
}
