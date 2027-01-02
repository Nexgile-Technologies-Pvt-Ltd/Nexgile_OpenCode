import { describe, expect, test } from 'bun:test'
import { backoffMs, checkEnqueue, createJobQueue, errorText, JOB_KIND, MAX_ERROR_LENGTH, MAX_PAYLOAD_BYTES, scheduleKey } from '../jobs.ts'
import type { Db } from '../db.ts'

describe('backoffMs', () => {
  test('doubles from 20 s after the first failure', () => {
    expect(backoffMs(0)).toBe(10_000)
    expect(backoffMs(1)).toBe(20_000)
    expect(backoffMs(2)).toBe(40_000)
    expect(backoffMs(3)).toBe(80_000)
    expect(backoffMs(8)).toBe(2_560_000)
  })

  test('is capped at one hour', () => {
    expect(backoffMs(9)).toBe(3_600_000)
    expect(backoffMs(50)).toBe(3_600_000)
  })

  test('grows with every attempt until the cap', () => {
    for (let a = 0; a < 8; a++) expect(backoffMs(a + 1)).toBeGreaterThan(backoffMs(a))
  })

  test('a negative attempt count is treated as zero', () => {
    expect(backoffMs(-3)).toBe(10_000)
  })
})

describe('scheduleKey', () => {
  test('is the same within one period and changes at the next', () => {
    const start = Date.UTC(2026, 10, 29, 12, 0, 0)
    expect(scheduleKey('retention.sweep', 60, start)).toBe(scheduleKey('retention.sweep', 60, start + 59_999))
    expect(scheduleKey('retention.sweep', 60, start)).not.toBe(scheduleKey('retention.sweep', 60, start + 60_000))
    expect(scheduleKey('retention.sweep', 60, start)).toBe(`schedule:retention.sweep:${start / 60_000}`)
  })

  test('names the kind, so two kinds with one period never share a key', () => {
    const now = Date.now()
    expect(scheduleKey('a.one', 300, now)).not.toBe(scheduleKey('a.two', 300, now))
  })
})

describe('errorText', () => {
  test('keeps the error name and message', () => {
    expect(errorText(new TypeError('bad payload'))).toBe('TypeError: bad payload')
    expect(errorText('plain')).toBe('plain')
  })

  test('redacts secrets in the message', () => {
    const text = errorText(new Error('connect postgres://app:hunter22@db.internal/x failed, token=abcdef123456')) // gitleaks:allow: a test value, not a secret (OPS-05)
    expect(text).not.toContain('hunter22')
    expect(text).not.toContain('abcdef123456')
    expect(text).toContain('[REDACTED]')
  })

  test('is cut to 2,000 characters', () => {
    expect(errorText(new Error('x'.repeat(10_000))).length).toBe(MAX_ERROR_LENGTH)
  })
})

describe('checkEnqueue', () => {
  const ok = { kind: 'test.echo', payload: { id: '1' } }

  test('accepts a valid job', () => {
    expect(() => checkEnqueue(ok)).not.toThrow()
    expect(() => checkEnqueue({ ...ok, maxAttempts: 1, dedupeKey: 'k' })).not.toThrow()
    expect(() => checkEnqueue({ ...ok, dedupeKey: 'k', seesThis: true })).not.toThrow()
  })

  test('a job without a key needs no word for what it sees', () => {
    expect(() => checkEnqueue({ ...ok, seesThis: true })).toThrow('job "test.echo" has no key')
  })

  test.each([['echo'], ['Test.echo'], ['test.'], ['.echo'], ['test echo'], ['']])('kind %p is refused', (kind) => {
    expect(() => checkEnqueue({ ...ok, kind })).toThrow('job kind must look like "area.action"')
  })

  test('a kind may have more than two parts', () => {
    expect(JOB_KIND.test('audit.seal.daily')).toBe(true)
  })

  test('a payload over 64 KiB is refused naming the kind', () => {
    const payload = { blob: 'x'.repeat(MAX_PAYLOAD_BYTES) }
    expect(() => checkEnqueue({ kind: 'big.payload', payload })).toThrow('job payload for "big.payload" is over 64 KiB')
  })

  test('a payload of exactly 64 KiB is accepted', () => {
    const payload = { b: 'x'.repeat(MAX_PAYLOAD_BYTES - '{"b":""}'.length) }
    expect(Buffer.byteLength(JSON.stringify(payload))).toBe(MAX_PAYLOAD_BYTES)
    expect(() => checkEnqueue({ kind: 'big.payload', payload })).not.toThrow()
  })

  test('multi-byte characters count as bytes', () => {
    const payload = { b: 'é'.repeat(MAX_PAYLOAD_BYTES / 2) }
    expect(() => checkEnqueue({ kind: 'big.payload', payload })).toThrow('over 64 KiB')
  })

  test.each([[null], [[1, 2]], ['text']])('payload %p is refused', (payload) => {
    expect(() => checkEnqueue({ kind: 'test.echo', payload: payload as never })).toThrow('must be an object')
  })

  test.each([[0], [101], [1.5]])('maxAttempts %p is refused', (maxAttempts) => {
    expect(() => checkEnqueue({ ...ok, maxAttempts })).toThrow('maxAttempts')
  })

  test('an empty or very long dedupe key is refused', () => {
    expect(() => checkEnqueue({ ...ok, dedupeKey: '' })).toThrow('dedupeKey')
    expect(() => checkEnqueue({ ...ok, dedupeKey: 'k'.repeat(301) })).toThrow('dedupeKey')
  })

  test('enqueue refuses before any database call', async () => {
    const db = new Proxy({}, { get: () => () => Promise.reject(new Error('database touched')) }) as unknown as Db
    const queue = createJobQueue(db)
    await expect(queue.enqueue({ kind: 'big.payload', payload: { b: 'x'.repeat(70_000) } })).rejects.toThrow('job payload for "big.payload" is over 64 KiB')
  })
})

describe('schedule', () => {
  const db = {} as Db

  test('registers each kind once', () => {
    const queue = createJobQueue(db)
    queue.schedule({ kind: 'retention.sweep', everySeconds: 86_400 })
    expect(queue.schedules).toHaveLength(1)
    expect(() => queue.schedule({ kind: 'retention.sweep', everySeconds: 60 })).toThrow('scheduled twice')
  })

  test('refuses a bad period or kind', () => {
    const queue = createJobQueue(db)
    expect(() => queue.schedule({ kind: 'x.y', everySeconds: 0 })).toThrow('everySeconds')
    expect(() => queue.schedule({ kind: 'x.y', everySeconds: 1.5 })).toThrow('everySeconds')
    expect(() => queue.schedule({ kind: 'nodot', everySeconds: 60 })).toThrow('area.action')
  })
})
