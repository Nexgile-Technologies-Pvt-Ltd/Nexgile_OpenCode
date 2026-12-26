/**
 * Settings → Telemetry: OpenTelemetry export of agent activity (#80).
 */

import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { isValidHeaderName, unsendableHeaderCharacter } from '@nexgile/shared/config/provider-options'
import type { RpcServer } from '@nexgile/server-core/transport'
import type {
  OpenTelemetrySettings,
  OpenTelemetryState,
  OpenTelemetryStatus,
  OpenTelemetryTestResult,
} from '@nexgile/shared/telemetry/otlp'
import { normalizeOpenTelemetrySettings, resolveOtelConfig, validateOtlpEndpoint } from '@nexgile/shared/telemetry/otlp'
import type { HandlerDeps } from '../handler-deps'
import { agentTelemetry, reloadAgentTelemetry } from '../../telemetry'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.telemetry.GET_OTEL_SETTINGS,
  RPC_CHANNELS.telemetry.SET_OTEL_SETTINGS,
  RPC_CHANNELS.telemetry.GET_OTEL_STATUS,
  RPC_CHANNELS.telemetry.SEND_OTEL_TEST,
] as const

async function readState(): Promise<OpenTelemetryState> {
  const { getOpenTelemetrySettings } = await import('@nexgile/shared/config/storage')
  const saved = getOpenTelemetrySettings()
  const resolved = resolveOtelConfig(saved)
  return {
    settings: saved ? normalizeOpenTelemetrySettings(saved) : { enabled: false, protocol: 'http/protobuf', includeContent: false },
    managedByEnvironment: resolved.source === 'environment',
    effective: {
      enabled: resolved.enabled,
      logsEndpoint: resolved.endpoints?.logs,
      protocol: resolved.protocol,
      includeContent: resolved.includeContent,
    },
  }
}

export function registerTelemetryHandlers(server: RpcServer, _deps: HandlerDeps): void {
  server.handle(RPC_CHANNELS.telemetry.GET_OTEL_SETTINGS, async () => readState())

  server.handle(RPC_CHANNELS.telemetry.SET_OTEL_SETTINGS, async (_ctx, settings: OpenTelemetrySettings) => {
    const normalized = normalizeOpenTelemetrySettings(settings)
    if (normalized.enabled) {
      const problem = validateOtlpEndpoint(normalized.endpoint)
      if (problem) throw new Error(problem === 'missing' ? 'An OTLP endpoint is required' : 'The endpoint must be an http:// or https:// URL')
      const header = Object.entries(normalized.headers ?? {}).find(([name, value]) => !isValidHeaderName(name) || unsendableHeaderCharacter(value) !== null)
      if (header) throw new Error(`The header "${header[0]}" cannot be sent: a header has no line breaks, curly quotes, emoji or letters of other alphabets.`)
    }
    const { setOpenTelemetrySettings } = await import('@nexgile/shared/config/storage')
    setOpenTelemetrySettings(normalized)
    await reloadAgentTelemetry()
    return readState()
  })

  server.handle(RPC_CHANNELS.telemetry.GET_OTEL_STATUS, async (): Promise<OpenTelemetryStatus> => {
    const telemetry = agentTelemetry()
    const status = telemetry.status
    return {
      enabled: telemetry.enabled,
      lastSuccessAt: status?.lastSuccessAt,
      lastErrorAt: status?.lastErrorAt,
      lastError: status?.lastError,
      exported: status?.exported ?? { logs: 0, spans: 0, metricPoints: 0 },
      dropped: status?.dropped ?? 0,
    }
  })

  server.handle(RPC_CHANNELS.telemetry.SEND_OTEL_TEST, async (): Promise<OpenTelemetryTestResult> => {
    const telemetry = agentTelemetry()
    if (!telemetry.enabled) return { ok: false, error: 'OpenTelemetry export is off', results: [] }
    const results = await telemetry.sendTestEvent()
    const failed = results.find(r => !r.ok)
    return {
      ok: results.length > 0 && !failed,
      error: failed?.error,
      results: results.map(r => ({ signal: r.signal, ok: r.ok, status: r.status, error: r.error })),
    }
  })
}
