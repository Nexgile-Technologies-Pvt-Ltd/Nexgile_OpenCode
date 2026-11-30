/**
 * The runner's named log events (RUN-01, "Observability"): one line each, `<time> <LEVEL> <event> <json>`,
 * the same layout as the headless platform's console logger. RUN-12 turns them into JSON lines and metrics.
 *
 * Never a token: any string that looks like a JWT (`eyJ...`), a runner credential (`nrb_`, `nrs_`) or a
 * GitHub token (`ghs_`, `ghp_`, ... including the stateless `ghs_<app id>_<JWT>`) is replaced before the line is written, so a mistake in a caller cannot leak one. The same goes for
 * every workspace secret value (RUN-04, `registerSecretValue`), until RUN-12's redaction takes this over.
 */

export type RunnerLogEvent =
  | 'runner.start'
  | 'runner.config_warning'
  | 'runner.handshake'
  | 'runner.ready_changed'
  | 'runner.jwks_fetch'
  | 'runner.shutdown_step'
  | 'runner.platform_call'
  | 'runner.platform_request'
  | 'runner.platform_skipped'
  | 'runner.credential'
  | 'runner.tool_env'
  | 'runner.uv_cache'
  | 'runner.events_outbox'
  | 'runner.upgrade_refused'
  | 'runner.override_unused'
  | 'runner.trash'
  | 'runner.engine_workspace'
  | 'runner.register'
  | 'runner.heartbeat'
  | 'volume.claim'
  | 'volume.lease_wait'
  | 'data_key.fetch'
  | 'credentials.reencrypted'
  | 'credentials.locked'
  | 'credentials.protector'
  | 'secrets.fetch'
  | 'secrets.name_skipped'
  | 'secrets.env_too_large'
  | 'rpc.refused'
  | 'rpc.path_refused'
  | 'rpc.url_refused'
  | 'runner.process_limits'
  | 'runner.disk'
  | 'runner.session_reaped'
  // The egress gateway (egress-gateway.ts, RUN-09): one decision line per connection, never a path or a body
  | 'egress.listening'
  | 'egress.decision'
  | 'egress.closed'
  | 'egress.relay'
  | 'egress.stopping'
  | 'github.token_refresh'
  | 'git.credential_request'
  | 'git.credential_socket'
  | 'github.checkout'
  | 'github.git_home_config'
  | 'github.workspace'
  // Repository trust (trust/service.ts, RUN-05): never a file's content, only names and counts
  | 'trust.changed'
  | 'trust.files_changed'
  | 'trust.record_mismatch'
  | 'trust.reconcile'
  | 'trust.threads'
  // The agent's browser (browser.ts, RUN-06): never a URL path, a page's content or a secret
  | 'runner.browser'
  | 'runner.browser_no_gateway'
  | 'runner.browser_refused'
  | 'runner.browser_counters'
  | 'runner.browser_proxy_refused'
  | 'runner.browser_shutdown'
  // Idle, wake and durable work (RUN-08): states, counts and ids, never a message or a title
  | 'activity.changed'
  | 'heartbeat.sent'
  | 'drain.started'
  | 'thread.auto_resumed'
  | 'schedule.missed'
  | 'runner.features'
  | 'runner.time_zone'
  | 'runner.background_start'
  | 'runner.idle_settings'

export type LogLevel = 'info' | 'warn' | 'error'

type Writer = (line: string) => void

let writers: Record<LogLevel, Writer> = {
  info: line => console.log(line),
  warn: line => console.warn(line),
  error: line => console.error(line),
}

/** Tests capture the lines. */
export function setLogWriters(next: Partial<Record<LogLevel, Writer>>): () => void {
  const previous = writers
  writers = { ...writers, ...next }
  return () => { writers = previous }
}

const SECRET_LIKE = /\b(eyJ[A-Za-z0-9_-]{4,}|nr[bs]_[A-Za-z0-9_-]{4,}|gh[pousr]_[A-Za-z0-9_.-]{8,})/g

/** Secret values to keep out of every line; shorter values are not registered (they would hide ordinary words). */
const secretValues = new Set<string>()
export const MIN_REDACTED_SECRET_LENGTH = 4
const MAX_REDACTED_SECRETS = 2_000

/** RUN-12's `registerSecretValue`: the value never appears in a log line from now on (RUN-04). */
export function registerSecretValue(value: string): void {
  if (value.length < MIN_REDACTED_SECRET_LENGTH || secretValues.has(value)) return
  if (secretValues.size >= MAX_REDACTED_SECRETS) secretValues.delete(secretValues.values().next().value!)
  secretValues.add(value)
}

/** Tests only. */
export function clearSecretValues(): void {
  secretValues.clear()
}

export function redact(value: string): string {
  let out = value.replace(SECRET_LIKE, '[redacted]')
  for (const secret of secretValues) if (out.includes(secret)) out = out.split(secret).join('[redacted]')
  return out
}

export function logEvent(event: RunnerLogEvent, fields: Record<string, unknown> = {}, level: LogLevel = 'info'): void {
  const body = redact(JSON.stringify(fields, (_key, v) => (typeof v === 'string' ? redact(v) : v)))
  writers[level](`${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${event} ${body}`)
}
