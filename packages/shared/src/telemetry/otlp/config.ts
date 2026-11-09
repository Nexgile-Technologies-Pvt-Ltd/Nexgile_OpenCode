/**
 * OpenTelemetry export settings: what the user saves in Settings, what the environment
 * (an admin's launch environment or managed deployment) sets, and how the two resolve.
 *
 * Environment variables (they win over saved settings when NEXGILE_OTEL_ENABLED is set):
 * - NEXGILE_OTEL_ENABLED=1|0            turn export on or off
 * - OTEL_EXPORTER_OTLP_ENDPOINT         base URL, e.g. http://collector:4318 (/v1/logs etc. are appended)
 * - OTEL_EXPORTER_OTLP_{LOGS,TRACES,METRICS}_ENDPOINT  full per-signal URLs (optional)
 * - OTEL_EXPORTER_OTLP_PROTOCOL         http/protobuf (default) or http/json
 * - OTEL_EXPORTER_OTLP_HEADERS          k1=v1,k2=v2 (values may be URL-encoded)
 * - OTEL_SERVICE_NAME, OTEL_RESOURCE_ATTRIBUTES (k1=v1,k2=v2)
 * - NEXGILE_OTEL_LOG_CONTENT=1          also export prompt, response and tool content (off by default)
 * - NEXGILE_OTEL_EXPORT_INTERVAL_MS     batch interval (default 5000)
 */

export type OtlpProtocol = 'http/json' | 'http/protobuf'

export const OTLP_PROTOCOLS: readonly OtlpProtocol[] = ['http/protobuf', 'http/json']

/** Saved in config.json under `openTelemetry`. */
export interface OpenTelemetrySettings {
  enabled: boolean
  /** Base OTLP/HTTP endpoint, e.g. http://localhost:4318 */
  endpoint?: string
  protocol?: OtlpProtocol
  /** Extra request headers, e.g. an Authorization header for the collector */
  headers?: Record<string, string>
  /**
   * Export the text of prompts and responses and the input and output of tool calls.
   * Off by default: without it only metadata (names, sizes, durations, token counts) is sent.
   */
  includeContent?: boolean
  /** Extra resource attributes, e.g. { "department": "eng" } */
  resourceAttributes?: Record<string, string>
}

export const DEFAULT_EXPORT_INTERVAL_MS = 5000

/** Everything the exporter needs, after settings and environment are resolved. */
export interface ResolvedOtelConfig {
  enabled: boolean
  /** Where the config came from: the environment overrides saved settings. */
  source: 'environment' | 'settings' | 'default'
  endpoints: { logs: string; traces: string; metrics: string } | null
  protocol: OtlpProtocol
  headers: Record<string, string>
  includeContent: boolean
  serviceName: string
  resourceAttributes: Record<string, string>
  exportIntervalMs: number
}

function parseBool(value: string | undefined): boolean | undefined {
  if (value === undefined) return undefined
  const v = value.trim().toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(v)) return true
  if (['0', 'false', 'no', 'off', ''].includes(v)) return false
  return undefined
}

/** Parse the W3C-baggage-like `k1=v1,k2=v2` list used by OTEL_EXPORTER_OTLP_HEADERS and OTEL_RESOURCE_ATTRIBUTES. */
export function parseKeyValueList(value: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (!value) return out
  for (const part of value.split(',')) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    const key = part.slice(0, eq).trim()
    const raw = part.slice(eq + 1).trim()
    if (!key) continue
    try {
      out[key] = decodeURIComponent(raw)
    } catch {
      out[key] = raw
    }
  }
  return out
}

export function normalizeProtocol(value: string | undefined, fallback: OtlpProtocol): OtlpProtocol {
  const v = value?.trim().toLowerCase()
  if (v === 'http/json' || v === 'json') return 'http/json'
  if (v === 'http/protobuf' || v === 'protobuf') return 'http/protobuf'
  return fallback
}

/** `endpoint` must be an http(s) URL. Returns an error message key, or undefined when valid. */
export function validateOtlpEndpoint(endpoint: string | undefined): string | undefined {
  if (!endpoint?.trim()) return 'missing'
  try {
    const url = new URL(endpoint.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'protocol'
    return undefined
  } catch {
    return 'format'
  }
}

/** Per-signal URLs from a base endpoint: <base>/v1/logs, /v1/traces, /v1/metrics. */
export function signalEndpoints(base: string): { logs: string; traces: string; metrics: string } {
  const trimmed = base.trim().replace(/\/+$/, '')
  return {
    logs: `${trimmed}/v1/logs`,
    traces: `${trimmed}/v1/traces`,
    metrics: `${trimmed}/v1/metrics`,
  }
}

/** Clean user input before saving: trims, drops empty headers, defaults the protocol. */
export function normalizeOpenTelemetrySettings(settings: OpenTelemetrySettings): OpenTelemetrySettings {
  const headers: Record<string, string> = {}
  for (const [k, v] of Object.entries(settings.headers ?? {})) {
    if (k.trim() && v !== undefined) headers[k.trim()] = String(v).trim()
  }
  const resourceAttributes: Record<string, string> = {}
  for (const [k, v] of Object.entries(settings.resourceAttributes ?? {})) {
    if (k.trim()) resourceAttributes[k.trim()] = String(v ?? '').trim()
  }
  return {
    enabled: Boolean(settings.enabled),
    endpoint: settings.endpoint?.trim() || undefined,
    protocol: normalizeProtocol(settings.protocol, 'http/protobuf'),
    headers: Object.keys(headers).length > 0 ? headers : undefined,
    includeContent: Boolean(settings.includeContent),
    resourceAttributes: Object.keys(resourceAttributes).length > 0 ? resourceAttributes : undefined,
  }
}

/**
 * Resolve the effective export configuration. The environment wins when NEXGILE_OTEL_ENABLED is
 * set, so an administrator can turn export on (or off) for a machine regardless of saved settings.
 */
export function resolveOtelConfig(
  settings: OpenTelemetrySettings | undefined,
  env: Record<string, string | undefined> = process.env,
): ResolvedOtelConfig {
  const envEnabled = parseBool(env.NEXGILE_OTEL_ENABLED)
  const intervalFromEnv = Number(env.NEXGILE_OTEL_EXPORT_INTERVAL_MS)
  const exportIntervalMs = Number.isFinite(intervalFromEnv) && intervalFromEnv >= 100 ? intervalFromEnv : DEFAULT_EXPORT_INTERVAL_MS
  const serviceName = env.OTEL_SERVICE_NAME?.trim() || 'nexgile-code'
  const envResourceAttributes = parseKeyValueList(env.OTEL_RESOURCE_ATTRIBUTES)

  if (envEnabled !== undefined) {
    const base = env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim()
    const fromBase = base && !validateOtlpEndpoint(base) ? signalEndpoints(base) : null
    const logs = env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT?.trim() || fromBase?.logs
    const traces = env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT?.trim() || fromBase?.traces
    const metrics = env.OTEL_EXPORTER_OTLP_METRICS_ENDPOINT?.trim() || fromBase?.metrics
    const endpoints = logs && traces && metrics ? { logs, traces, metrics } : null
    return {
      enabled: envEnabled && endpoints !== null,
      source: 'environment',
      endpoints,
      protocol: normalizeProtocol(env.OTEL_EXPORTER_OTLP_PROTOCOL, 'http/protobuf'),
      headers: parseKeyValueList(env.OTEL_EXPORTER_OTLP_HEADERS),
      includeContent: parseBool(env.NEXGILE_OTEL_LOG_CONTENT) ?? false,
      serviceName,
      resourceAttributes: envResourceAttributes,
      exportIntervalMs,
    }
  }

  if (!settings) {
    return {
      enabled: false,
      source: 'default',
      endpoints: null,
      protocol: 'http/protobuf',
      headers: {},
      includeContent: false,
      serviceName,
      resourceAttributes: envResourceAttributes,
      exportIntervalMs,
    }
  }

  const normalized = normalizeOpenTelemetrySettings(settings)
  const endpoints = normalized.endpoint && !validateOtlpEndpoint(normalized.endpoint) ? signalEndpoints(normalized.endpoint) : null
  return {
    enabled: normalized.enabled && endpoints !== null,
    source: 'settings',
    endpoints,
    protocol: normalized.protocol ?? 'http/protobuf',
    headers: normalized.headers ?? {},
    includeContent: normalized.includeContent ?? false,
    serviceName,
    resourceAttributes: { ...envResourceAttributes, ...(normalized.resourceAttributes ?? {}) },
    exportIntervalMs,
  }
}

/** What Settings shows: saved settings plus what is in effect. */
export interface OpenTelemetryState {
  settings: OpenTelemetrySettings
  /** NEXGILE_OTEL_ENABLED is set: the environment decides and saved settings are ignored. */
  managedByEnvironment: boolean
  effective: {
    enabled: boolean
    logsEndpoint?: string
    protocol: OtlpProtocol
    includeContent: boolean
  }
}

/** Export counters and the last result, for Settings. */
export interface OpenTelemetryStatus {
  enabled: boolean
  lastSuccessAt?: number
  lastErrorAt?: number
  lastError?: string
  exported: { logs: number; spans: number; metricPoints: number }
  dropped: number
}

export interface OpenTelemetryTestResult {
  ok: boolean
  /** Why nothing was sent, or the collector's error */
  error?: string
  results: { signal: string; ok: boolean; status?: number; error?: string }[]
}
