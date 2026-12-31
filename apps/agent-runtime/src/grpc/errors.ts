/** How an error of REST is said over gRPC: with the status that clients know, and with our code, our sentence and the time to wait beside it. */
import { Metadata, status } from '@grpc/grpc-js'
import type { HttpErrorCode } from '../http/errors.ts'
import { encode } from './codec.ts'

/**
 * A client tries again by itself after UNAVAILABLE, and after RESOURCE_EXHAUSTED when it is told how long to wait. So only what can go well the
 * next time has one of these two.
 */
export const STATUS: Readonly<Record<HttpErrorCode, status>> = {
  bad_request: status.INVALID_ARGUMENT,
  not_signed_in: status.UNAUTHENTICATED,
  forbidden: status.PERMISSION_DENIED,
  not_found: status.NOT_FOUND,
  method_not_allowed: status.UNIMPLEMENTED,
  conflict: status.FAILED_PRECONDITION,
  gone: status.OUT_OF_RANGE,
  too_large: status.INVALID_ARGUMENT,
  wrong_type: status.INVALID_ARGUMENT,
  unprocessable: status.INVALID_ARGUMENT,
  too_many: status.RESOURCE_EXHAUSTED,
  internal: status.INTERNAL,
  unavailable: status.UNAVAILABLE,
}

/** What REST has in `error`. */
export interface ToldError {
  code: string
  message: string
  reason?: string
  say?: string
  fields?: Array<{ field: string; message: string; code?: string }>
  budget?: Record<string, unknown>
  requestId?: string
}

/** The names beside an answer, which every client can read without knowing the messages of Google. */
export const TRAILERS = { code: 'nexgile-code', reason: 'nexgile-reason', request: 'nexgile-request', wait: 'retry-after', details: 'grpc-status-details-bin', file: 'nexgile-file' } as const

/** The seconds of a header `Retry-After`: a number, or a day and a time. */
function secondsOf(header: string | null, now: number): number | null {
  if (header === null) return null
  const seconds = /^\d+$/.test(header) ? Number(header) : Math.ceil((Date.parse(header) - now) / 1000)
  return Number.isFinite(seconds) ? Math.max(0, seconds) : null
}

/** What a header of HTTP/2 can hold: https://github.com/grpc/grpc/blob/master/doc/PROTOCOL-HTTP2.md ("ASCII-Value"). */
const plain = (text: string): string => text.replace(/[^\x20-\x7e]/g, '?')

export class CallError extends Error {
  override readonly name = 'CallError'
  constructor(readonly code: status, readonly details: string, readonly metadata: Metadata = new Metadata()) {
    super(details)
  }
}

export function toldAs(error: ToldError, retryAfter: string | null, now = Date.now()): CallError {
  const { code, message, reason, say, fields, budget, requestId } = error
  const grpcCode = Object.hasOwn(STATUS, code) ? STATUS[code as HttpErrorCode] : status.UNKNOWN
  const wait = secondsOf(retryAfter, now)
  const metadata = new Metadata()
  metadata.set(TRAILERS.code, plain(code))
  if (reason !== undefined) metadata.set(TRAILERS.reason, plain(reason))
  if (requestId !== undefined) metadata.set(TRAILERS.request, plain(requestId))
  if (wait !== null) {
    metadata.set(TRAILERS.wait, String(wait))
    // whoever has told their client to try again hears from it when: https://github.com/grpc/proposal/blob/master/A6-client-retries.md
    metadata.set('grpc-retry-pushback-ms', String(wait * 1000))
  }
  const more = Object.fromEntries(Object.entries(budget ?? {}).filter(([, value]) => value !== null && typeof value !== 'object').map(([name, value]) => [`budget.${name}`, String(value)]))
  const details = [
    detail('google.rpc.ErrorInfo', { reason: (reason ?? code).toUpperCase(), domain: 'nexgile.com', metadata: { code, ...(reason !== undefined && { reason }), ...(say !== undefined && { say }), ...more } }),
    ...(wait === null ? [] : [detail('google.rpc.RetryInfo', { retryDelay: { seconds: wait } })]),
    ...(fields ? [detail('google.rpc.BadRequest', { fieldViolations: fields.map((one) => ({ field: one.field, description: one.message, ...(one.code !== undefined && { reason: one.code }) })) })] : []),
    ...(requestId === undefined ? [] : [detail('google.rpc.RequestInfo', { requestId })]),
  ]
  metadata.set(TRAILERS.details, encode('google.rpc.Status', { code: grpcCode, message, details }))
  return new CallError(grpcCode, message, metadata)
}
const detail = (name: string, json: object): { typeUrl: string; value: Buffer } => ({ typeUrl: `type.googleapis.com/${name}`, value: encode(name, json) })
