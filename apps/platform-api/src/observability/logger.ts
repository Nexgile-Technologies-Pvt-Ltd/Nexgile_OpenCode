/**
 * The one logger of platform-api. It writes OPS-04's JSON log schema: one JSON object per line on stdout with the
 * snake_case fields below. OPS-04 owns the conventions and does not add a second logger.
 *
 * Nothing secret reaches a line:
 * - headers pass `redactSensitiveHeaders` (the shared list in packages/shared/src/utils/redaction.ts; no local list);
 * - free text (the message, error messages and stacks, every string field) passes `redactSecretsInText` plus the token
 *   prefixes of this epic (`nrb_`, `nrs_`, `ngp_`, `ngs_`, HND-06's `ngat_`, `ngrt_`, `ngac_`, CLI-1's `ngdc_`, BTN-1's `nfs_`, BTN-4's `nfa_`, AUT-1's `nxs_`) and the signature of a
 *   signed object storage URL;
 * - objects pass `redactSensitiveValues` (keys that look like credentials are replaced);
 * - request and response bodies and query strings are never logged (the access line has the route id).
 *
 * Ids only: log `org_id`, `workspace_id`, `user_id`, never email addresses or names. An email address that reaches a
 * line anyway (in a message, a field or an error) is written as `[REDACTED_EMAIL]` (OPS-04's PII rule, the shared
 * `EMAIL_ADDRESS` of `@nexgile/shared/telemetry/log-schema`, which `infra/observability/scan-logs.ts` also looks for).
 */
import { appendFileSync, writeSync } from 'node:fs'
import {
  REDACTED_VALUE,
  redactSecretsInText,
  redactSensitiveHeaders,
  redactSensitiveValues,
} from '@nexgile/shared/utils/redaction'
import { redactEmailAddresses, SERVICE_NAMES } from '@nexgile/shared/telemetry/log-schema'
import type { LogLevel, NexgileEnv } from '../config.ts'

export const LEVEL_ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40, fatal: 50 }

/** Fields every line may carry, in the order they are written. */
export const STANDARD_FIELDS = [
  'ts',
  'level',
  'service',
  'env',
  'version',
  'msg',
  'event',
  'trace_id',
  'span_id',
  'request_id',
  'route',
  'method',
  'status',
  'duration_ms',
  'org_id',
  'workspace_id',
  'user_id',
] as const

/** Fields whose values are ids, codes or numbers written by this service; they skip the key-name heuristic. */
const TRUSTED_FIELDS = new Set<string>([
  ...STANDARD_FIELDS,
  'client_ip',
  'kind',
  'reason',
  'code',
  'listener',
  'auth',
  'audit',
  'rate_limit',
  'authz',
  'path',
  // PLT-09: ids and versions of keys and secrets (never a key or a value)
  'secret_id',
  'key_version',
  'kek_id',
  'kek_ids',
  'master_key_id',
  'key_provider',
])

export type LogFields = Record<string, unknown> & {
  event?: string
  err?: unknown
  headers?: Record<string, unknown>
}

export interface Logger {
  debug(msg: string, fields?: LogFields): void
  info(msg: string, fields?: LogFields): void
  warn(msg: string, fields?: LogFields): void
  error(msg: string, fields?: LogFields): void
  fatal(msg: string, fields?: LogFields): void
  /** A logger that adds these fields to every line. */
  child(bindings: LogFields): Logger
  isLevelEnabled(level: LogLevel): boolean
}

export interface LoggerOptions {
  service?: string
  env: NexgileEnv
  version: string
  level: LogLevel
  format: 'json' | 'pretty'
  /** Where lines go; stdout by default. Tests capture them. */
  write?: (line: string, level: LogLevel) => void
  now?: () => Date
}

/**
 * Token prefixes of this epic (runner, runner session, personal and service tokens), HND-06's OAuth access and refresh
 * tokens, authorization codes and device codes (`ngat_`, `ngrt_`, `ngac_`, `ngdc_`), GitLab's (PLT-06: project, group and personal access
 * tokens `glpat-`, deploy tokens `gldt-`) and Atlassian's (RPO-4: Bitbucket's access tokens `ATCTT`, a person's API
 * tokens `ATATT`), the secrets of webhooks (`whsec_`, Standard Webhooks); and the signature of a signed object storage URL (S3's `X-Amz-Signature`,
 * Cloud Storage's `X-Goog-Signature`, an Azure SAS's `sig`: PLT-17, PLT-19), so a link that reaches a line anyway
 * no longer opens anything.
 */
const LOCAL_TEXT_PATTERNS: Array<[RegExp, string]> = [
  [/\b(nrb_|nrs_|ngp_|ngs_|ngat_|ngrt_|ngac_|ngdc_|nfs_|nfa_|nxs_|nxkp_|whsec_|glpat-|gldt-)[A-Za-z0-9_.~+/=-]{4,}/g, `$1${REDACTED_VALUE}`],
  [/\b(AT[AC]TT)[A-Za-z0-9_=-]{8,}/g, `$1${REDACTED_VALUE}`],
  [/([?&](?:X-Amz-Signature|X-Goog-Signature|sig)=)[^&#\s"'<>]+/gi, `$1${REDACTED_VALUE}`],
]

/** What replaces an email address in a line (OPS-04). */
export const EMAIL_MARKER = '[REDACTED_EMAIL]'

/** Redact credentials and email addresses in free text: the shared patterns, this epic's token prefixes, emails. */
export function redactText(text: string): string {
  let out = redactSecretsInText(text)
  for (const [pattern, replacement] of LOCAL_TEXT_PATTERNS) out = out.replace(pattern, replacement)
  return redactEmailAddresses(out, EMAIL_MARKER)
}

function deepRedactStrings(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return redactText(value)
  if (value === null || typeof value !== 'object' || depth > 8) return value
  if (Array.isArray(value)) return value.map((v) => deepRedactStrings(v, depth + 1))
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = deepRedactStrings(v, depth + 1)
  return out
}

/** The masked copy of an object with the booleans and numbers it had under a name that looks secret. */
function withFlagsAndNumbers(value: unknown, masked: unknown): unknown {
  if (typeof value === 'boolean' || typeof value === 'number') return value
  if (typeof masked !== 'object' || masked === null || typeof value !== 'object' || value === null) return masked
  if (Array.isArray(masked)) return Array.isArray(value) ? masked.map((v, i) => withFlagsAndNumbers(value[i], v)) : masked
  return Object.fromEntries(Object.entries(masked).map(([k, v]) => [k, withFlagsAndNumbers((value as Record<string, unknown>)[k], v)]))
}

/** An error as log fields: name, message and stack, each redacted. */
export function serializeError(err: unknown): Record<string, unknown> {
  if (err instanceof Error) {
    const out: Record<string, unknown> = {
      name: err.name,
      message: redactText(err.message),
      stack: err.stack ? redactText(err.stack) : undefined,
    }
    const code = (err as { code?: unknown }).code
    if (typeof code === 'string' || typeof code === 'number') out.code = code
    if (err.cause !== undefined && err.cause !== err) out.cause = serializeError(err.cause)
    return out
  }
  return { message: redactText(String(err)) }
}

/** Make one field value safe to write. */
function scrubField(key: string, value: unknown): unknown {
  if (value === undefined) return undefined
  if (key === 'err' || key === 'error') return serializeError(value)
  if (key === 'headers' && value && typeof value === 'object') {
    return deepRedactStrings(redactSensitiveHeaders(value as Record<string, unknown>))
  }
  if (TRUSTED_FIELDS.has(key)) {
    if (typeof value === 'string') return redactText(value)
    if (typeof value === 'object' && value !== null) return deepRedactStrings(redactSensitiveValues(value))
    return value
  }
  // yes or no, and a number (`edge_secret_rotation`, `oauth_refresh_idle_days`), are no secret whatever their name is
  if (typeof value === 'boolean' || typeof value === 'number') return value
  if (/token|key|secret|password|credential|auth|cookie/i.test(key)) return REDACTED_VALUE
  if (typeof value === 'object' && value !== null) return deepRedactStrings(withFlagsAndNumbers(value, redactSensitiveValues(value)))
  if (typeof value === 'string') return redactText(value)
  if (typeof value === 'bigint') return value.toString()
  return value
}

function formatPretty(entry: Record<string, unknown>): string {
  const { ts, level, msg, ...rest } = entry
  delete rest.service
  delete rest.env
  delete rest.version
  const time = typeof ts === 'string' ? ts.slice(11, 23) : ''
  const extras = Object.entries(rest)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join(' ')
  return `${time} ${String(level).toUpperCase().padEnd(5)} ${msg}${extras ? ` ${extras}` : ''}`
}

/** Default sink: one line on stdout. `writeSync` so a `fatal` line is never lost when the process exits right after. */
function writeStdout(line: string): void {
  const data = `${line}\n`
  let offset = 0
  const buffer = Buffer.from(data)
  for (let attempt = 0; offset < buffer.length && attempt < 1000; attempt++) {
    try {
      offset += writeSync(1, buffer, offset)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EAGAIN') return
    }
  }
}

/**
 * The variable naming the file every JSON line of a `test` logger is also appended to. `bun run test:platform` sets it
 * for the integration suite, then checks every line with OPS-04's schema
 * (apps/platform-api/src/observability/__tests__/logging.test.ts). Ignored outside NEXGILE_ENV=test.
 */
export const LOG_CAPTURE_FILE_VAR = 'NEXGILE_LOG_CAPTURE_FILE'

function captureSink(options: LoggerOptions): ((line: string) => void) | null {
  const file = options.env === 'test' && options.format === 'json' ? process.env[LOG_CAPTURE_FILE_VAR] : undefined
  if (!file) return null
  return (line) => {
    try {
      appendFileSync(file, `${line}\n`)
    } catch {
      // The check reads what it can; a capture that cannot be written never fails a test by itself.
    }
  }
}

export function createLogger(options: LoggerOptions, bindings: LogFields = {}): Logger {
  const minLevel = LEVEL_ORDER[options.level]
  const write = options.write ?? writeStdout
  const capture = captureSink(options)
  const now = options.now ?? (() => new Date())
  const service = options.service ?? SERVICE_NAMES.platformApi

  const emit = (level: LogLevel, msg: string, fields?: LogFields) => {
    if (LEVEL_ORDER[level] < minLevel) return
    const merged: Record<string, unknown> = { ...bindings, ...fields }
    const entry: Record<string, unknown> = {
      ts: now().toISOString(),
      level,
      service,
      env: options.env,
      version: options.version,
      msg: redactText(msg),
    }
    for (const key of STANDARD_FIELDS) {
      if (key in entry) continue
      const value = scrubField(key, merged[key])
      if (value !== undefined) entry[key] = value
    }
    for (const [key, raw] of Object.entries(merged)) {
      if (key in entry || (STANDARD_FIELDS as readonly string[]).includes(key)) continue
      const value = scrubField(key, raw)
      if (value !== undefined) entry[key] = value
    }
    let line: string
    try {
      line = options.format === 'pretty' ? formatPretty(entry) : JSON.stringify(entry)
    } catch {
      line = JSON.stringify({ ts: entry.ts, level, service, env: options.env, version: options.version, msg: entry.msg, event: 'log_unserializable' })
    }
    write(line, level)
    capture?.(line)
  }

  return {
    debug: (msg, fields) => emit('debug', msg, fields),
    info: (msg, fields) => emit('info', msg, fields),
    warn: (msg, fields) => emit('warn', msg, fields),
    error: (msg, fields) => emit('error', msg, fields),
    fatal: (msg, fields) => emit('fatal', msg, fields),
    child: (more) => createLogger(options, { ...bindings, ...more }),
    isLevelEnabled: (level) => LEVEL_ORDER[level] >= minLevel,
  }
}

/** A logger that keeps lines in memory, for tests. */
export function createCapturingLogger(options: Partial<LoggerOptions> = {}): { logger: Logger; lines: string[]; entries: () => Record<string, unknown>[] } {
  const lines: string[] = []
  const logger = createLogger({
    env: 'test',
    version: 'dev',
    level: 'debug',
    format: 'json',
    ...options,
    write: (line) => lines.push(line),
  })
  return { logger, lines, entries: () => lines.map((l) => JSON.parse(l) as Record<string, unknown>) }
}
