/**
 * The gateway's metrics (PLT-08 step 11); labels are bounded sets, never ids. HND-05: upgrades and closes carry
 * `kind` (`cookie`: the web app's session; `token`: the desktop app's OAuth token), `gateway_connections_open` stays
 * the total (dashboards and the web e2e read it without labels) beside `gateway_token_connections_open`, and
 * `gateway_token_handshake_failures_total{reason}` counts refused token handshakes.
 */
import type { Counter, Gauge, Histogram, MetricsRegistry } from '../../observability/metrics.ts'

export const CONNECTION_KINDS = ['cookie', 'token'] as const
export type ConnectionKind = (typeof CONNECTION_KINDS)[number]

/** Why a token handshake was refused (HND-05): the label values of `gateway_token_handshake_failures_total`. */
export const TOKEN_HANDSHAKE_FAILURES = ['timeout', 'invalid_token', 'wrong_resource', 'missing_scope', 'disabled'] as const
export type TokenHandshakeFailure = (typeof TOKEN_HANDSHAKE_FAILURES)[number]

export interface GatewayMetrics {
  connectionsOpen: Gauge
  tokenConnectionsOpen: Gauge
  tokenHandshakeFailures: Counter
  upgrades: Counter
  /** OPS-04's gateway connect SLI: handshakes taken to the runner, by result (`opened` or `failed`). */
  connects: Counter
  messages: Counter
  bytes: Counter
  refusedChannels: Counter
  closes: Counter
  upstreamConnect: Histogram
  wake: Histogram
  relayLatency: Histogram
  /** OPS-04: "Start task" (`sessions:sendMessage` forwarded) to the session's first event relayed back, by runner state. */
  taskStart: Histogram
  /** OPS-04: age of the oldest task start this instance still waits on (0: none); index.ts collects it. */
  taskStartPendingOldest: Gauge
}

const CONNECT_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5] as const
const WAKE_BUCKETS = [0.5, 1, 2.5, 5, 10, 20, 30, 45, 60, 90, 120, 300] as const
const RELAY_BUCKETS = [0.00005, 0.0001, 0.00025, 0.0005, 0.001, 0.0025, 0.005, 0.01, 0.025, 0.1] as const
/** OPS-04: around the task start SLOs (5 s with the runner running, 40 s with it stopped). */
const TASK_START_BUCKETS = [0.25, 0.5, 1, 2, 3, 5, 10, 20, 30, 40, 60, 90, 120] as const
/** OPS-04: `runner_was` of `gateway_task_start_seconds`. */
export const TASK_START_RUNNER_STATES = ['running', 'stopped'] as const

export function createGatewayMetrics(registry: MetricsRegistry): GatewayMetrics {
  const m: GatewayMetrics = {
    connectionsOpen: registry.gauge('gateway_connections_open', 'Browser connections this gateway instance holds now.'),
    tokenConnectionsOpen: registry.gauge('gateway_token_connections_open', 'Token connections (the desktop app) this gateway instance holds now, also counted in gateway_connections_open.'),
    tokenHandshakeFailures: registry.counter('gateway_token_handshake_failures_total', 'Token handshakes the gateway refused, by reason.', ['reason']),
    upgrades: registry.counter('gateway_upgrades_total', 'Gateway upgrade requests, by connection kind and outcome (accepted, a refusal reason, or error).', ['kind', 'outcome']),
    connects: registry.counter(
      'gateway_connects_total',
      'Browser handshakes the gateway took to the runner, by result: opened (the runner answered) or failed (the runner could not be reached, refused or lost before answering, or an internal error).',
      ['result'],
    ),
    messages: registry.counter('gateway_messages_total', 'Messages the gateway relayed or answered, by direction and envelope type.', ['direction', 'type']),
    bytes: registry.counter('gateway_bytes_total', 'Bytes of the messages the gateway relayed, by direction.', ['direction']),
    refusedChannels: registry.counter('gateway_refused_channels_total', 'Browser requests the channel policy or a feature flag refused (not forwarded), by error code (FEATURE_DISABLED for a flag).', ['code']),
    closes: registry.counter('gateway_closes_total', 'Browser connections closed, by connection kind and close code.', ['kind', 'code']),
    upstreamConnect: registry.histogram('gateway_upstream_connect_seconds', 'Time to open the runner connection and get its handshake answer.', [], CONNECT_BUCKETS),
    wake: registry.histogram('gateway_wake_seconds', 'Time from the first wake a connection asked for to the workspace running.', [], WAKE_BUCKETS),
    relayLatency: registry.histogram('gateway_relay_latency_seconds', 'Time between receiving a message and forwarding it (1 in 100 sampled).', ['direction'], RELAY_BUCKETS),
    taskStart: registry.histogram(
      'gateway_task_start_seconds',
      'Time from a sessions:sendMessage the gateway forwarded to the session\'s first session:event relayed back, by whether the connection had to wake the runner (stopped: counted from the upgrade).',
      ['runner_was'],
      TASK_START_BUCKETS,
    ),
    taskStartPendingOldest: registry.gauge('gateway_task_start_pending_oldest_seconds', 'Age of the oldest task start this instance still waits on for its first session event (0 when none).'),
  }
  // Exported at 0 from the start, so the alert's `increase()` sees an instance's first failure (gateway-token.yaml)
  for (const reason of TOKEN_HANDSHAKE_FAILURES) m.tokenHandshakeFailures.inc({ reason }, 0)
  // OPS-04: both results from the start, so the connect SLI's ratio has a denominator before the first failure
  for (const result of ['opened', 'failed']) m.connects.inc({ result }, 0)
  return m
}
