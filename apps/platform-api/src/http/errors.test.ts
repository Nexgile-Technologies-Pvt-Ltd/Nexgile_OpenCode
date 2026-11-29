import { describe, expect, test } from 'bun:test'
import { ApiErrorBodySchema, ERROR_CODES, isErrorCode } from '@nexgile/platform-client'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ApiError, DEFAULT_MESSAGES, errorBody, toErrorResponse } from './errors.ts'

const SRC = join(import.meta.dir, '..')

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) sourceFiles(path, out)
    else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) out.push(path)
  }
  return out
}

describe('error codes', () => {
  test('every code thrown in apps/platform-api/src is in ERROR_CODES', () => {
    const thrown = new Map<string, string>()
    for (const file of sourceFiles(SRC)) {
      const text = readFileSync(file, 'utf8')
      for (const match of text.matchAll(/new ApiError\(\s*['"`]([^'"`]+)['"`]/g)) thrown.set(match[1] as string, file)
    }
    expect(thrown.size).toBeGreaterThan(5)
    const unknown = [...thrown].filter(([code]) => !isErrorCode(code)).map(([code, file]) => `${code} (${file})`)
    expect(unknown).toEqual([])
  })

  test('the registry has the statuses of the error model', () => {
    const expected: Record<string, number> = {
      bad_request: 400,
      validation_failed: 400,
      unauthenticated: 401,
      csrf_invalid: 403,
      forbidden: 403,
      not_found: 404,
      method_not_allowed: 405,
      gone: 410,
      conflict: 409,
      payload_too_large: 413,
      unsupported_media_type: 415,
      rate_limited: 429,
      quota_exceeded: 402,
      internal: 500,
      unavailable: 503,
    }
    for (const [code, status] of Object.entries(expected)) expect([code, ERROR_CODES[code as keyof typeof ERROR_CODES]?.status as number]).toEqual([code, status])
    for (const code of Object.keys(ERROR_CODES)) expect(DEFAULT_MESSAGES[code as keyof typeof DEFAULT_MESSAGES]).toBeTruthy()
  })

  test('every i18n key of the registry exists in en.json', () => {
    const en = JSON.parse(readFileSync(join(SRC, '../../../packages/shared/src/i18n/locales/en.json'), 'utf8')) as Record<string, string>
    for (const info of Object.values(ERROR_CODES)) expect([info.i18nKey, typeof en[info.i18nKey]]).toEqual([info.i18nKey, 'string'])
  })

  test('a code outside the registry is answered as internal and remembered for the log', () => {
    const err = new ApiError('made_up' as never)
    expect(err.code).toBe('internal')
    expect(err.status).toBe(500)
    expect(err.unknownCode).toBe('made_up')
  })

  test('the error body matches the shared schema; 500 bodies never carry the message or details', async () => {
    const body = errorBody(new ApiError('conflict', 'x', { details: { a: 1 } }), 'req-12345678')
    expect(ApiErrorBodySchema.safeParse(body).success).toBe(true)
    const internal = errorBody(new ApiError('internal', 'secret stack info', { details: { stack: 'x' } }), 'req-12345678')
    expect(internal.error.message).toBe(DEFAULT_MESSAGES.internal)
    expect(internal.error.details).toBeUndefined()
    const res = toErrorResponse(new Error('boom'), 'req-12345678')
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('boom')
  })
})
