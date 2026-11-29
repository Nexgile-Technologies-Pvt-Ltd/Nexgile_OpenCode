/**
 * The one error shape and the registry of error codes of apps/platform-api.
 *
 * Every error body is `{ "error": { "code", "message", "requestId", "details"? } }`. `message` is English text for
 * developers and logs; clients show the text of `i18nKey` (packages/shared/src/i18n/locales/en.json) instead.
 *
 * An issue that needs a new code adds it here with its status and i18n key, for example `reauth_required` 401 (PLT-03).
 * The server refuses to send a code that is not listed (apps/platform-api/src/http/errors.test.ts).
 */
import { z } from 'zod'

export interface ErrorCodeInfo {
  /** HTTP status the code is always answered with. */
  status: number
  /** Key of the words a client shows for this code. */
  i18nKey: string
}

export const ERROR_CODES = {
  bad_request: { status: 400, i18nKey: 'cloud.errors.badRequest' },
  validation_failed: { status: 400, i18nKey: 'cloud.errors.validationFailed' },
  unauthenticated: { status: 401, i18nKey: 'cloud.errors.unauthenticated' },
  quota_exceeded: { status: 402, i18nKey: 'cloud.errors.quotaExceeded' },
  csrf_invalid: { status: 403, i18nKey: 'cloud.errors.csrfInvalid' },
  forbidden: { status: 403, i18nKey: 'cloud.errors.forbidden' },
  not_found: { status: 404, i18nKey: 'cloud.errors.notFound' },
  method_not_allowed: { status: 405, i18nKey: 'cloud.errors.methodNotAllowed' },
  conflict: { status: 409, i18nKey: 'cloud.errors.conflict' },
  gone: { status: 410, i18nKey: 'cloud.errors.gone' },
  payload_too_large: { status: 413, i18nKey: 'cloud.errors.payloadTooLarge' },
  unsupported_media_type: { status: 415, i18nKey: 'cloud.errors.unsupportedMediaType' },
  rate_limited: { status: 429, i18nKey: 'cloud.errors.rateLimited' },
  internal: { status: 500, i18nKey: 'cloud.errors.internal' },
  unavailable: { status: 503, i18nKey: 'cloud.errors.unavailable' },
} as const satisfies Record<string, ErrorCodeInfo>

export type ErrorCode = keyof typeof ERROR_CODES

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ERROR_CODES, value)
}

/** One entry of `details` for `validation_failed`. */
export interface ValidationIssue {
  /** Where the problem is: `body.name`, `query.limit`, `params.orgId`, `body.items.0.title`. */
  path: string
  message: string
}

export interface ApiErrorBody {
  error: {
    code: string
    message: string
    requestId: string
    details?: unknown
  }
}

/** Schema of the error body, for clients and contract tests. */
export const ApiErrorBodySchema = z.strictObject({
  error: z.strictObject({
    code: z.string().max(64),
    message: z.string().max(2000),
    requestId: z.string().max(64),
    details: z.unknown().optional(),
  }),
})
