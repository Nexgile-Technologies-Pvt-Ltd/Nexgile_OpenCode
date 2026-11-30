/**
 * W3C Trace Context `traceparent` (https://www.w3.org/TR/trace-context/#traceparent-header) as the gateway (PLT-08)
 * sends it on a WebSocket upgrade, so the cloud runner's RPC spans join the trace of the request that opened the
 * connection (RUN-12 step 6).
 *
 * Only version `00` is read: lower-case hex, a trace id and parent id that are not all zeros, and nothing after the
 * flags. Anything else gives `null` (the runner starts a new trace), never an error.
 */
export interface TraceParent {
  traceId: string
  parentSpanId: string
  flags: string
}

const TRACEPARENT = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/

export function parseTraceparent(value: string | string[] | undefined | null): TraceParent | null {
  const raw = Array.isArray(value) ? (value.length === 1 ? value[0] : undefined) : value
  if (typeof raw !== 'string' || raw.length !== 55) return null
  const match = TRACEPARENT.exec(raw.trim())
  if (!match) return null
  const [, traceId, parentSpanId, flags] = match
  if (/^0+$/.test(traceId!) || /^0+$/.test(parentSpanId!)) return null
  return { traceId: traceId!, parentSpanId: parentSpanId!, flags: flags! }
}
