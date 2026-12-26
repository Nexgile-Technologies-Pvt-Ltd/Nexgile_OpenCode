/** What a route answers when it cannot do what was asked: `{ "error": { "code", "message" } }`, or a page for whoever has opened the address in a browser (error-page.ts). */
import { StoreError } from '@nexgile/agent-runtime/store'

/** The status of each code. A program reads the code; the message is for a person. */
export const HTTP_ERRORS = {
  bad_request: 400,
  not_signed_in: 401,
  forbidden: 403,
  not_found: 404,
  method_not_allowed: 405,
  conflict: 409,
  too_large: 413,
  wrong_type: 415,
  too_many: 429,
  internal: 500,
  unavailable: 503,
} as const
export type HttpErrorCode = keyof typeof HTTP_ERRORS

export class HttpError extends Error {
  override readonly name = 'HttpError'
  constructor(
    readonly code: HttpErrorCode,
    message: string,
    /** `fields`: what is wrong with a request, by the name of its field, for some routes with a word for programs. `reason`: a word for programs that says more than the code, such as `unknown_key`. */
    readonly more: { fields?: Array<{ field: string; message: string; code?: string }>; headers?: Record<string, string>; reason?: string } = {},
  ) {
    super(message)
  }
}

/** The answer to an error that a route threw. What is not ours is `internal`, without a word of its text. */
export function httpError(err: unknown): HttpError {
  if (err instanceof HttpError) return err
  if (err instanceof StoreError) {
    if (err.code === 'busy' || err.code === 'unreachable' || err.code === 'too_slow' || err.code === 'closed') return new HttpError('unavailable', `The Runtime cannot reach its ${err.objectStore === undefined ? 'database' : 'object store'} now. Try again in a moment.`, { headers: { 'retry-after': '5' } })
    if (err.code === 'full') return new HttpError('unavailable', 'The disk of the database or of the object store is full. Nothing was changed.')
  }
  return new HttpError('internal', 'Something went wrong in the Runtime. The log has the details under this number.')
}
