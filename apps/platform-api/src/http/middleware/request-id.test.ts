import { describe, expect, test } from 'bun:test'
import { buildTestApp } from '../../../test/helpers/test-app.ts'
import { REQUEST_ID_PATTERN, resolveRequestId } from './request-id.ts'

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe('request id', () => {
  test('a valid client value comes back unchanged in the response header and the log line', async () => {
    const t = buildTestApp()
    const res = await t.request('/healthz', { headers: { 'X-Request-Id': 'abc12345-x' } })
    expect(res.headers.get('x-request-id')).toBe('abc12345-x')
    const line = t.logs().find((l) => l.event === 'request')
    expect(line?.request_id).toBe('abc12345-x')
  })

  test('<script>, a 65-character value, a 7-character value and an empty value are replaced by a new UUIDv7', async () => {
    const t = buildTestApp()
    for (const value of ['<script>', 'a'.repeat(65), 'abc1234', ' ', 'abc12345\u00e9', 'abc 12345', 'abc12345_x']) {
      const res = await t.request('/healthz', { headers: { 'X-Request-Id': value } })
      const id = res.headers.get('x-request-id') as string
      expect(id).not.toBe(value)
      expect(id).toMatch(UUID_V7)
    }
  })

  test('64 characters is the longest accepted value', () => {
    expect(resolveRequestId('a'.repeat(64))).toBe('a'.repeat(64))
    expect(REQUEST_ID_PATTERN.test('a'.repeat(8))).toBe(true)
  })

  test('generated ids are unique and sortable by time', () => {
    const ids = Array.from({ length: 1000 }, () => resolveRequestId(null))
    expect(new Set(ids).size).toBe(1000)
    expect([...ids].sort()).toEqual(ids)
  })

  test('error bodies carry the same id as the header', async () => {
    const res = await buildTestApp().request('/api/v1/missing', { headers: { 'X-Request-Id': 'trace-me-1234' } })
    expect(((await res.json()) as { error: { requestId: string } }).error.requestId).toBe('trace-me-1234')
  })
})
