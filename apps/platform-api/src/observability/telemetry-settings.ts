/**
 * What is wrong in the settings of OpenTelemetry. The exporter itself stays quiet about it, because the program of a person uses it too: with a wrong
 * word it would simply send nothing, and whoever runs the service would notice on the day on which they need the numbers.
 */
const ON = ['1', 'true', 'yes', 'on']
const OFF = ['0', 'false', 'no', 'off']
const ADDRESSES = ['OTEL_EXPORTER_OTLP_ENDPOINT', 'OTEL_EXPORTER_OTLP_LOGS_ENDPOINT', 'OTEL_EXPORTER_OTLP_METRICS_ENDPOINT', 'OTEL_EXPORTER_OTLP_TRACES_ENDPOINT'] as const

export const TELEMETRY_VARIABLES: readonly string[] = [
  'NEXGILE_OTEL_ENABLED', 'NEXGILE_OTEL_EXPORT_INTERVAL_MS', 'NEXGILE_OTEL_LOG_CONTENT', ...ADDRESSES, 'OTEL_EXPORTER_OTLP_PROTOCOL', 'OTEL_EXPORTER_OTLP_HEADERS', 'OTEL_RESOURCE_ATTRIBUTES', 'OTEL_SERVICE_NAME',
]

const isAddress = (value: string): boolean => /^https?:$/.test(URL.parse(value)?.protocol ?? '')

export function telemetryProblems(env: Record<string, string | undefined>): string[] {
  const said = env.NEXGILE_OTEL_ENABLED?.trim().toLowerCase()
  if (!said) return []
  if (OFF.includes(said)) return []
  if (!ON.includes(said)) return ['NEXGILE_OTEL_ENABLED: must be 1 or 0']
  const problems = ADDRESSES.filter((name) => env[name]?.trim() && !isAddress(env[name].trim())).map((name) => `${name}: must be an http or https address`)
  const [all, ...each] = ADDRESSES
  if (!env[all]?.trim() && each.some((name) => !env[name]?.trim())) problems.push(`${all}: required with NEXGILE_OTEL_ENABLED=1 (the address of the collector, such as http://collector:4318)`)
  const protocol = env.OTEL_EXPORTER_OTLP_PROTOCOL?.trim().toLowerCase()
  if (protocol && !['http/protobuf', 'http/json', 'protobuf', 'json'].includes(protocol)) problems.push('OTEL_EXPORTER_OTLP_PROTOCOL: must be http/protobuf or http/json (a collector takes both on port 4318)')
  return problems
}
