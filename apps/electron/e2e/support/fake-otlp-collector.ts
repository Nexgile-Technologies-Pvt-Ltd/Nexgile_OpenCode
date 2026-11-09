/**
 * A tiny OpenTelemetry collector for end-to-end tests: it accepts OTLP/HTTP
 * (`POST /v1/logs`, `/v1/traces`, `/v1/metrics`) in protobuf or JSON, decodes
 * every request and keeps what it received.
 */
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { decodeOtlp } from '../../../../packages/shared/src/telemetry/otlp/__tests__/otlp-proto'

export interface OtlpRequest {
  signal: 'logs' | 'traces' | 'metrics'
  contentType: string
  headers: IncomingHttpHeaders
  /** Decoded body in OTLP/JSON shape (protobuf bodies decoded with the opentelemetry-proto schema) */
  body: any
}

export interface FakeOtlpCollector {
  /** Base endpoint to enter in the app, e.g. http://127.0.0.1:12345 */
  endpoint: string
  requests: OtlpRequest[]
  /** All log records received, flattened */
  logRecords(): any[]
  /** All spans received, flattened */
  spans(): any[]
  /** All metrics received, flattened */
  metrics(): any[]
  close(): Promise<void>
}

/** Value of an OTLP attribute (from a decoded attribute list), as a plain value. */
export function otlpAttr(record: { attributes?: Array<{ key: string; value: any }> }, key: string): unknown {
  const v = record.attributes?.find(kv => kv.key === key)?.value
  if (!v) return undefined
  return v.stringValue ?? v.boolValue ?? (v.intValue !== undefined ? Number(v.intValue) : undefined) ?? v.doubleValue
}

export async function startFakeOtlpCollector(): Promise<FakeOtlpCollector> {
  const requests: OtlpRequest[] = []

  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      const path = (req.url ?? '').split('?')[0] ?? ''
      const signal = path === '/v1/logs' ? 'logs' : path === '/v1/traces' ? 'traces' : path === '/v1/metrics' ? 'metrics' : null
      if (req.method !== 'POST' || !signal) {
        res.writeHead(404)
        res.end()
        return
      }
      const contentType = String(req.headers['content-type'] ?? '')
      const raw = Buffer.concat(chunks)
      let body: any
      try {
        body = contentType.includes('json') ? JSON.parse(raw.toString('utf8')) : decodeOtlp(signal, new Uint8Array(raw))
      } catch (error) {
        res.writeHead(400, { 'content-type': 'text/plain' })
        res.end(`bad body: ${String(error)}`)
        return
      }
      requests.push({ signal, contentType, headers: req.headers, body })
      res.writeHead(200, { 'content-type': contentType.includes('json') ? 'application/json' : 'application/x-protobuf' })
      res.end(contentType.includes('json') ? '{}' : undefined)
    })
  })

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo

  return {
    endpoint: `http://127.0.0.1:${port}`,
    requests,
    logRecords: () => requests.filter(r => r.signal === 'logs')
      .flatMap(r => r.body.resourceLogs ?? []).flatMap((rl: any) => rl.scopeLogs ?? []).flatMap((sl: any) => sl.logRecords ?? []),
    spans: () => requests.filter(r => r.signal === 'traces')
      .flatMap(r => r.body.resourceSpans ?? []).flatMap((rs: any) => rs.scopeSpans ?? []).flatMap((ss: any) => ss.spans ?? []),
    metrics: () => requests.filter(r => r.signal === 'metrics')
      .flatMap(r => r.body.resourceMetrics ?? []).flatMap((rm: any) => rm.scopeMetrics ?? []).flatMap((sm: any) => sm.metrics ?? []),
    close: () => new Promise<void>(resolve => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}
