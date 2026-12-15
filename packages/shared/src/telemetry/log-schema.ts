/**
 * OPS-04's log conventions, shared by every cloud service (docs/cloud/observability.md): the fields every JSON log line
 * carries, the service names, the email rule and the shapes no line may hold. platform-api's logger
 * (apps/platform-api/src/observability/logger.ts) and the runner's (apps/cloud-runner/src/telemetry/logger.ts) write
 * these lines; `infra/observability/scan-logs.ts` and the logging tests check them with `checkLogLine` and `findLeaks`.
 *
 * No Node-only imports: the web app may use the leak rules too.
 */

/** `service` of each cloud service's lines and `service.name` of its telemetry (ADR 0010). */
export const SERVICE_NAMES = {
  platformApi: 'nexgile-platform-api',
  runner: 'nexgile-runner',
  coediting: 'nexgile-coediting',
  backup: 'nexgile-backup',
} as const

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error', 'fatal'] as const
export type LogLevelName = (typeof LOG_LEVELS)[number]

/** Every line of every service carries these. */
export const REQUIRED_LOG_FIELDS = ['ts', 'level', 'service', 'env', 'version', 'msg'] as const

/** platform-api's access line (`event: "request"`) carries these as well. */
export const ACCESS_LOG_FIELDS = ['request_id', 'route', 'method', 'status', 'duration_ms'] as const

/** `NEXGILE_ENV` values (`env` of a line). */
export const LOG_ENVS = ['development', 'test', 'staging', 'production'] as const

// ---------------------------------------------------------------------------
// Email addresses

/**
 * An email address in free text. Not matched: `git@host:owner/repo` (an SSH remote, not a person), package versions
 * (`react@18.3.1`: the last label must be letters), image digests (`image@sha256:…`) and scoped package names.
 */
export const EMAIL_ADDRESS = /(?<![A-Za-z0-9._%+-])(?!git@)[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}(?![A-Za-z0-9-])/g

/** `text` with every email address replaced by `replacement`. */
export function redactEmailAddresses(text: string, replacement: string): string {
  if (!text.includes('@')) return text
  EMAIL_ADDRESS.lastIndex = 0
  return text.replace(EMAIL_ADDRESS, replacement)
}

// ---------------------------------------------------------------------------
// Leaks

export interface LeakRule {
  id: string
  pattern: RegExp
  /** Lower-case texts one of which every match holds (a rule is skipped when a line has none). */
  hints: readonly string[]
}

/**
 * Shapes no log line may hold (OPS-04's acceptance list): email addresses, GitHub tokens, `sk-` and `sk-ant-` keys,
 * a value after `Bearer ` and JWTs. The services' redaction markers (`[REDACTED]`, `[REDACTED_EMAIL]`,
 * `[redacted:<rule>]`) match none of them.
 */
export const LOG_LEAK_RULES: readonly LeakRule[] = [
  { id: 'email', pattern: EMAIL_ADDRESS, hints: ['@'] },
  { id: 'github-token', pattern: /\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{8,}/g, hints: ['ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_', 'github_pat_'] },
  { id: 'anthropic-key', pattern: /\bsk-ant-[A-Za-z0-9_-]{8,}/g, hints: ['sk-ant-'] },
  // 16 characters or more holding a digit: `sk-` in `task-`, `disk-` or a CSS class is not a key
  { id: 'api-key', pattern: /\bsk-(?!ant-)(?:proj-)?(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{16,}/g, hints: ['sk-'] },
  // A value after "Bearer", unless it is a redaction marker or a word of prose ("a Bearer token", "Bearer authentication")
  { id: 'bearer', pattern: /\bBearer\s+(?!\[(?:REDACTED|redacted))(?!(?:tokens?|auth|authentication|authorization|scheme|headers?|credentials?)\b)[A-Za-z0-9._~+/-]{4,}=*/gi, hints: ['bearer'] },
  // header.payload(.signature): a base64url JSON header, then a second part
  { id: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/g, hints: ['eyj'] },
]

export interface Leak {
  rule: string
  /** Where the match starts in the text. */
  index: number
  length: number
  /** The first characters of the match and its length, never the whole value (safe to print). */
  masked: string
}

/** What a printed finding shows of a match: its first 4 characters, then the length. */
export function maskMatch(match: string): string {
  return `${match.slice(0, 4)}… (${match.length} characters)`
}

/** Every leak in `text`, in order of position. */
export function findLeaks(text: string, rules: readonly LeakRule[] = LOG_LEAK_RULES): Leak[] {
  const found: Leak[] = []
  let lower: string | undefined
  for (const rule of rules) {
    lower ??= text.toLowerCase()
    if (!rule.hints.some((hint) => lower!.includes(hint))) continue
    rule.pattern.lastIndex = 0
    for (const m of text.matchAll(rule.pattern)) {
      found.push({ rule: rule.id, index: m.index ?? 0, length: m[0].length, masked: maskMatch(m[0]) })
    }
  }
  return found.sort((a, b) => a.index - b.index)
}

// ---------------------------------------------------------------------------
// Lines

export interface CheckLineOptions {
  /** Expect this `service` (any of SERVICE_NAMES otherwise). */
  service?: string
}

/** What is wrong with one log line: not JSON, a required field missing or malformed, a leak. Empty when it is fine. */
export function checkLogLine(line: string, options: CheckLineOptions = {}): string[] {
  let entry: unknown
  try {
    entry = JSON.parse(line)
  } catch {
    return ['not JSON']
  }
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return ['not a JSON object']
  const record = entry as Record<string, unknown>
  const problems: string[] = []
  for (const field of REQUIRED_LOG_FIELDS) {
    if (record[field] === undefined || record[field] === null || record[field] === '') problems.push(`missing ${field}`)
  }
  if (typeof record.ts === 'string' && Number.isNaN(Date.parse(record.ts))) problems.push('ts is not a date')
  if (record.level !== undefined && !(LOG_LEVELS as readonly unknown[]).includes(record.level)) problems.push(`unknown level ${JSON.stringify(record.level)}`)
  if (record.env !== undefined && !(LOG_ENVS as readonly unknown[]).includes(record.env)) problems.push(`unknown env ${JSON.stringify(record.env)}`)
  const services: readonly unknown[] = options.service ? [options.service] : Object.values(SERVICE_NAMES)
  if (record.service !== undefined && !services.includes(record.service)) problems.push(`unknown service ${JSON.stringify(record.service)}`)
  if (record.event === 'request') {
    for (const field of ACCESS_LOG_FIELDS) if (record[field] === undefined) problems.push(`access line without ${field}`)
    if (typeof record.status !== 'number') problems.push('access line status is not a number')
    if (typeof record.duration_ms !== 'number') problems.push('access line duration_ms is not a number')
  }
  for (const leak of findLeaks(line)) problems.push(`${leak.rule}: ${leak.masked}`)
  return problems
}
