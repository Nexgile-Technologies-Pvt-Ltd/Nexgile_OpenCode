/**
 * Configuration of platform-api, read once from the environment at startup.
 *
 * - Every value is validated; a bad value stops startup with a message naming the variable.
 * - An unknown `PLATFORM_*` variable stops startup too (typo guard).
 * - Each secret may also be given as `<NAME>_FILE`, a path read at startup (one trailing newline removed).
 * - `staging` and `production` refuse settings that are only safe on a developer machine.
 *
 * Later issues add their own sections here and document them in docs/cloud/platform-api.md:
 * `DATABASE_URL` (PLT-02), `PLATFORM_OIDC_*` (PLT-03), `GITHUB_*` (PLT-05), `RUNNER_*` (PLT-07), `OBJECT_STORAGE_*` (PLT-17).
 */
import { readFileSync } from 'node:fs'
import { z } from 'zod'

export const NEXGILE_ENVS = ['development', 'test', 'staging', 'production'] as const
export type NexgileEnv = (typeof NEXGILE_ENVS)[number]

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error', 'fatal'] as const
export type LogLevel = (typeof LOG_LEVELS)[number]

export const PLATFORM_ROLES = ['api', 'worker'] as const
export type PlatformRole = (typeof PLATFORM_ROLES)[number]

export interface PlatformConfig {
  env: NexgileEnv
  /** Git SHA from NEXGILE_VERSION, `dev` when unset. */
  version: string
  roles: ReadonlySet<PlatformRole>
  host: string
  port: number
  internalHost: string
  internalPort: number
  /** Bearer token of GET /metrics; null means no token (development and test only). */
  metricsToken: string | null
  /** Bearer token of operator routes; null means every operator route answers 404. */
  operatorToken: string | null
  publicUrl: string
  publicOrigin: string
  /** Exact origins allowed for cookie requests and CORS; always holds `publicOrigin`. */
  allowedOrigins: readonly string[]
  trustProxyHops: number
  maxBodyBytes: number
  logLevel: LogLevel
  logFormat: 'json' | 'pretty'
  shutdownGraceMs: number
  requestTimeoutMs: number
  /** Check every JSON response against its schema (development and test, or PLATFORM_VALIDATE_RESPONSES=1). */
  validateResponses: boolean
  otelServiceName: string
}

/** Secrets that may be given as `<NAME>_FILE`. */
export const SECRET_VARIABLES = ['PLATFORM_METRICS_TOKEN', 'PLATFORM_OPERATOR_TOKEN'] as const

/** Every `PLATFORM_*` variable this service reads. Anything else starting with `PLATFORM_` stops startup. */
export const KNOWN_PLATFORM_VARIABLES: readonly string[] = [
  'PLATFORM_ROLE',
  'PLATFORM_HOST',
  'PLATFORM_PORT',
  'PLATFORM_INTERNAL_HOST',
  'PLATFORM_INTERNAL_PORT',
  'PLATFORM_METRICS_TOKEN',
  'PLATFORM_OPERATOR_TOKEN',
  'PLATFORM_PUBLIC_URL',
  'PLATFORM_ALLOWED_ORIGINS',
  'PLATFORM_TRUST_PROXY_HOPS',
  'PLATFORM_MAX_BODY_BYTES',
  'PLATFORM_LOG_LEVEL',
  'PLATFORM_LOG_FORMAT',
  'PLATFORM_SHUTDOWN_GRACE_MS',
  'PLATFORM_REQUEST_TIMEOUT_MS',
  'PLATFORM_VALIDATE_RESPONSES',
  ...SECRET_VARIABLES.map((name) => `${name}_FILE`),
]

/** Minimum length of a bearer token in staging and production. */
export const MIN_PRODUCTION_TOKEN_LENGTH = 16

export class ConfigError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`Invalid platform-api configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`)
    this.name = 'ConfigError'
  }
}

type Env = Record<string, string | undefined>

const int = (min: number, max: number) =>
  z
    .string()
    .regex(/^\d+$/, 'must be a whole number')
    .transform((v) => Number(v))
    .pipe(z.number().int().min(min).max(max))

const bool = z
  .enum(['1', '0', 'true', 'false', 'yes', 'no', 'on', 'off'])
  .transform((v) => v === '1' || v === 'true' || v === 'yes' || v === 'on')

const host = z.string().min(1).max(255).regex(/^[A-Za-z0-9.:[\]-]+$/, 'must be a host name or IP address')

const EnvSchema = z.object({
  NEXGILE_ENV: z.enum(NEXGILE_ENVS).default('development'),
  NEXGILE_VERSION: z
    .string()
    .regex(/^[A-Za-z0-9._+-]{1,100}$/, 'must be 1 to 100 letters, digits or . _ + -')
    .default('dev'),
  PLATFORM_ROLE: z.string().max(100).default('api,worker'),
  PLATFORM_HOST: host.default('127.0.0.1'),
  PLATFORM_PORT: int(0, 65535).default(8080),
  PLATFORM_INTERNAL_HOST: host.default('127.0.0.1'),
  PLATFORM_INTERNAL_PORT: int(0, 65535).default(8081),
  PLATFORM_METRICS_TOKEN: z.string().max(4096).optional(),
  PLATFORM_OPERATOR_TOKEN: z.string().max(4096).optional(),
  PLATFORM_PUBLIC_URL: z.string().max(2048).default('http://localhost:8080'),
  PLATFORM_ALLOWED_ORIGINS: z.string().max(8192).optional(),
  PLATFORM_TRUST_PROXY_HOPS: int(0, 10).default(0),
  PLATFORM_MAX_BODY_BYTES: int(1, 1024 * 1024 * 1024).default(1048576),
  PLATFORM_LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  PLATFORM_LOG_FORMAT: z.enum(['json', 'pretty']).default('json'),
  PLATFORM_SHUTDOWN_GRACE_MS: int(0, 600_000).default(25000),
  PLATFORM_REQUEST_TIMEOUT_MS: int(1, 600_000).default(30000),
  PLATFORM_VALIDATE_RESPONSES: bool.optional(),
  OTEL_SERVICE_NAME: z.string().min(1).max(255).default('nexgile-platform-api'),
})

/** Read `<NAME>_FILE` secrets into `<NAME>`. Problems name the variable, never the file content. */
function resolveSecretFiles(env: Env, problems: string[]): Env {
  const out: Env = { ...env }
  for (const name of SECRET_VARIABLES) {
    const fileVar = `${name}_FILE`
    const path = env[fileVar]
    if (path === undefined) continue
    if (env[name] !== undefined) {
      problems.push(`${name} and ${fileVar} are both set; set only one of them`)
      continue
    }
    try {
      const content = readFileSync(path, 'utf8').replace(/\r?\n$/, '')
      if (content.length === 0) problems.push(`${fileVar}: the file is empty`)
      else out[name] = content
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? 'unreadable'
      problems.push(`${fileVar}: cannot read the file (${code})`)
    }
    delete out[fileVar]
  }
  return out
}

function parseRoles(value: string, problems: string[]): Set<PlatformRole> {
  const roles = new Set<PlatformRole>()
  for (const raw of value.split(',')) {
    const role = raw.trim()
    if (role === '') continue
    if ((PLATFORM_ROLES as readonly string[]).includes(role)) roles.add(role as PlatformRole)
    else problems.push(`PLATFORM_ROLE: unknown role "${role.slice(0, 40)}" (allowed: ${PLATFORM_ROLES.join(', ')})`)
  }
  if (roles.size === 0) problems.push('PLATFORM_ROLE: name at least one role (api, worker)')
  return roles
}

/** Parse an exact origin such as `https://app.example.com` or `http://localhost:5180` (no path, query or user). */
function parseOrigin(value: string): string | null {
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.username || url.password) return null
    if (url.pathname !== '/' || url.search || url.hash || value.endsWith('/')) return null
    return url.origin
  } catch {
    return null
  }
}

/** Load and validate the configuration. Throws `ConfigError` listing every problem. */
export function loadConfig(rawEnv: Env = process.env): PlatformConfig {
  const problems: string[] = []

  // Empty values count as unset, so `PLATFORM_METRICS_TOKEN=` does not become an empty token.
  const env: Env = {}
  for (const [key, value] of Object.entries(rawEnv)) {
    if (value !== undefined && value !== '') env[key] = value
  }

  const unknown = Object.keys(env)
    .filter((key) => key.startsWith('PLATFORM_') && !KNOWN_PLATFORM_VARIABLES.includes(key))
    .sort()
  for (const key of unknown) problems.push(`${key} is not a platform-api setting (check the name)`)

  const resolved = resolveSecretFiles(env, problems)
  const parsed = EnvSchema.safeParse(resolved)
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      problems.push(`${issue.path.join('.') || 'environment'}: ${issue.message}`)
    }
    throw new ConfigError(problems)
  }
  const e = parsed.data

  const roles = parseRoles(e.PLATFORM_ROLE, problems)

  let publicUrl = e.PLATFORM_PUBLIC_URL
  let publicOrigin = ''
  try {
    const url = new URL(e.PLATFORM_PUBLIC_URL)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') problems.push('PLATFORM_PUBLIC_URL: must be an http or https URL')
    if (url.username || url.password) problems.push('PLATFORM_PUBLIC_URL: must not contain a user name or password')
    if (url.search || url.hash) problems.push('PLATFORM_PUBLIC_URL: must not contain a query or fragment')
    publicOrigin = url.origin
    publicUrl = url.href.replace(/\/$/, '')
  } catch {
    problems.push('PLATFORM_PUBLIC_URL: not a valid URL')
  }

  const allowedOrigins: string[] = []
  if (e.PLATFORM_ALLOWED_ORIGINS !== undefined) {
    for (const raw of e.PLATFORM_ALLOWED_ORIGINS.split(',')) {
      const value = raw.trim()
      if (value === '') continue
      if (value === '*') {
        problems.push('PLATFORM_ALLOWED_ORIGINS: "*" is not allowed; list exact origins')
        continue
      }
      const origin = parseOrigin(value)
      if (!origin) problems.push(`PLATFORM_ALLOWED_ORIGINS: "${value.slice(0, 100)}" is not an origin like https://app.example.com`)
      else if (!allowedOrigins.includes(origin)) allowedOrigins.push(origin)
    }
  }
  if (publicOrigin && !allowedOrigins.includes(publicOrigin)) allowedOrigins.unshift(publicOrigin)

  const metricsToken = e.PLATFORM_METRICS_TOKEN ?? null
  const operatorToken = e.PLATFORM_OPERATOR_TOKEN ?? null
  const strict = e.NEXGILE_ENV === 'staging' || e.NEXGILE_ENV === 'production'

  if (e.NEXGILE_ENV === 'production') {
    if (publicOrigin && !publicOrigin.startsWith('https:')) problems.push('PLATFORM_PUBLIC_URL: must be https in production')
    for (const origin of allowedOrigins) {
      if (!origin.startsWith('https:')) problems.push(`PLATFORM_ALLOWED_ORIGINS: "${origin}" must be https in production`)
    }
    if (e.PLATFORM_LOG_FORMAT === 'pretty') problems.push('PLATFORM_LOG_FORMAT: "pretty" is not allowed in production; use json')
  }
  if (strict) {
    if (!metricsToken) problems.push(`PLATFORM_METRICS_TOKEN: required in ${e.NEXGILE_ENV} (runners can reach the internal listener)`)
    for (const [name, value] of [
      ['PLATFORM_METRICS_TOKEN', metricsToken],
      ['PLATFORM_OPERATOR_TOKEN', operatorToken],
    ] as const) {
      if (value && value.length < MIN_PRODUCTION_TOKEN_LENGTH) {
        problems.push(`${name}: must be at least ${MIN_PRODUCTION_TOKEN_LENGTH} characters in ${e.NEXGILE_ENV}`)
      }
    }
  }

  if (problems.length > 0) throw new ConfigError(problems)

  return {
    env: e.NEXGILE_ENV,
    version: e.NEXGILE_VERSION,
    roles,
    host: e.PLATFORM_HOST,
    port: e.PLATFORM_PORT,
    internalHost: e.PLATFORM_INTERNAL_HOST,
    internalPort: e.PLATFORM_INTERNAL_PORT,
    metricsToken,
    operatorToken,
    publicUrl,
    publicOrigin,
    allowedOrigins,
    trustProxyHops: e.PLATFORM_TRUST_PROXY_HOPS,
    maxBodyBytes: e.PLATFORM_MAX_BODY_BYTES,
    logLevel: e.PLATFORM_LOG_LEVEL,
    logFormat: e.PLATFORM_LOG_FORMAT,
    shutdownGraceMs: e.PLATFORM_SHUTDOWN_GRACE_MS,
    requestTimeoutMs: e.PLATFORM_REQUEST_TIMEOUT_MS,
    validateResponses: e.PLATFORM_VALIDATE_RESPONSES ?? (e.NEXGILE_ENV === 'development' || e.NEXGILE_ENV === 'test'),
    otelServiceName: e.OTEL_SERVICE_NAME,
  }
}

/** The configuration as it may appear in the `startup` log line: secrets are replaced, never printed. */
export function redactedConfig(config: PlatformConfig): Record<string, unknown> {
  return {
    env: config.env,
    version: config.version,
    roles: [...config.roles],
    host: config.host,
    port: config.port,
    internal_host: config.internalHost,
    internal_port: config.internalPort,
    metrics_protected: config.metricsToken !== null,
    operator_routes_enabled: config.operatorToken !== null,
    public_url: config.publicUrl,
    allowed_origins: config.allowedOrigins,
    trust_proxy_hops: config.trustProxyHops,
    max_body_bytes: config.maxBodyBytes,
    log_level: config.logLevel,
    log_format: config.logFormat,
    shutdown_grace_ms: config.shutdownGraceMs,
    request_timeout_ms: config.requestTimeoutMs,
    validate_responses: config.validateResponses,
    otel_service_name: config.otelServiceName,
  }
}

/** A configuration for tests: defaults of `test` with overrides. */
export function testConfig(overrides: Partial<PlatformConfig> = {}): PlatformConfig {
  return { ...loadConfig({ NEXGILE_ENV: 'test' }), ...overrides }
}
