/**
 * The runner's named log events (RUN-01, "Observability"): one line each, `<time> <LEVEL> <event> <json>`,
 * the same layout as the headless platform's console logger. RUN-12 turns them into JSON lines and metrics.
 *
 * Never a token: any string that looks like a JWT (`eyJ...`) or a runner credential (`nrb_`, `nrs_`)
 * is replaced before the line is written, so a mistake in a caller cannot leak one.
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
  | 'rpc.refused'
  | 'rpc.path_refused'
  | 'runner.process_limits'
  | 'runner.disk'
  // The egress gateway (egress-gateway.ts, RUN-09): one decision line per connection, never a path or a body
  | 'egress.listening'
  | 'egress.decision'
  | 'egress.closed'
  | 'egress.relay'
  | 'egress.stopping'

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

const SECRET_LIKE = /\b(eyJ[A-Za-z0-9_-]{4,}|nr[bs]_[A-Za-z0-9_-]{4,})/g

export function redact(value: string): string {
  return value.replace(SECRET_LIKE, '[redacted]')
}

export function logEvent(event: RunnerLogEvent, fields: Record<string, unknown> = {}, level: LogLevel = 'info'): void {
  const body = redact(JSON.stringify(fields, (_key, v) => (typeof v === 'string' ? redact(v) : v)))
  writers[level](`${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${event} ${body}`)
}
