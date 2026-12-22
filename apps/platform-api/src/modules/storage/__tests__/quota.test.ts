/**
 * The storage quota (PLT-17 step 8) without a database: which classes and states count, the decision at the boundary,
 * and the order of the default policy's statements (lock, then count). The concurrency of ten uploads racing for the
 * last bytes is in test/objects.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { ApiError } from '../../../http/errors.ts'
import type { ObjectClassRegistry, ObjectClassSpec } from '../classes.ts'
import { COUNTED_STATES, countingClasses, decideQuota, defaultStorageQuota, namesLiteral, QUOTA_LIMIT_KEY, quotaExceeded, usedForCheck } from '../quota.ts'

const ORG = '0195d8a4-6c1e-7a00-8000-00000000000a'
const MiB = 1024 * 1024

const spec = (countsTowardQuota: boolean): ObjectClassSpec => ({
  bucket: 'objects',
  owner: 'PLT-17',
  maxBytes: MiB,
  contentTypes: ['text/plain'],
  uploadedBy: 'browser',
  retentionDays: null,
  countsTowardQuota,
  canRead: async () => true,
})
const CLASSES: ObjectClassRegistry = { knowledge: spec(true), spec_attachment: spec(true), dev_demo: spec(false), export: spec(false) }

/** A transaction that records each statement and answers the count with `used`, and the kept number with `kept`. */
function recordingTx(used: number, kept = used) {
  const statements: Array<{ text: string; values: unknown[] }> = []
  const sql = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('$').replace(/\s+/g, ' ').trim()
    statements.push({ text, values })
    return text.includes('sum(size_bytes)') ? [{ used: String(used) }] : text.startsWith('select bytes') ? [{ bytes: String(kept) }] : []
  }
  return { tx: { sql, named: () => sql, fragment: () => ({}), orgId: ORG } as unknown as OrgTx, statements }
}

describe('what counts', () => {
  test('pending, verifying and ready objects of the classes that count', () => {
    expect([...COUNTED_STATES]).toEqual(['pending', 'verifying', 'ready'])
    expect(countingClasses(CLASSES)).toEqual(['knowledge', 'spec_attachment'])
    expect(countingClasses({})).toEqual([])
  })

  test('names become a Postgres array literal; anything but a-z and _ is refused', () => {
    expect(namesLiteral(['pending', 'ready'])).toBe('{pending,ready}')
    for (const bad of ['a,b', 'x}', 'Ready', "x'"]) expect(() => namesLiteral([bad])).toThrow('is not a class or state name')
  })
})

describe('the decision', () => {
  test('at, below and above the limit; no limit allows everything', () => {
    expect(decideQuota(8 * MiB, 2 * MiB, 10 * MiB)).toEqual({ allowed: true, limit: 10 * MiB, used: 8 * MiB })
    expect(decideQuota(8 * MiB, 2 * MiB + 1, 10 * MiB).allowed).toBe(false)
    expect(decideQuota(0, 10 * MiB, 10 * MiB).allowed).toBe(true)
    expect(decideQuota(10 * MiB, 1, 10 * MiB).allowed).toBe(false)
    expect(decideQuota(Number.MAX_SAFE_INTEGER - 1, 1, null)).toEqual({ allowed: true, limit: null, used: Number.MAX_SAFE_INTEGER - 1 })
  })

  test('a refusal is 402 quota_exceeded with storage.bytes.max, the limit, what is used and resetsAt null (stored bytes do not reset)', () => {
    const err = quotaExceeded({ allowed: false, limit: 10 * MiB, used: 9 * MiB })
    expect(err).toBeInstanceOf(ApiError)
    expect(err.code).toBe('quota_exceeded')
    expect(err.status).toBe(402)
    expect(err.details).toEqual({ limitKey: QUOTA_LIMIT_KEY, limit: 10 * MiB, used: 9 * MiB, resetsAt: null })
    expect(QUOTA_LIMIT_KEY).toBe('storage.bytes.max')
  })
})

describe('the default policy', () => {
  test('locks the organisation’s usage row before it counts, and counts only counted states and classes', async () => {
    const { tx, statements } = recordingTx(9 * MiB)
    const policy = defaultStorageQuota({ limitBytes: 10 * MiB, classes: CLASSES })
    expect(await policy.check(tx, ORG, MiB)).toEqual({ allowed: true, limit: 10 * MiB, used: 9 * MiB })
    expect(statements.map((s) => s.text.split(' ').slice(0, 2).join(' '))).toEqual(['insert into', 'select bytes::text', 'select coalesce(sum(size_bytes),'])
    expect(statements[1]!.text).toContain('for update')
    expect(statements[2]!.values).toEqual([ORG, '{pending,verifying,ready}', '{knowledge,spec_attachment}'])
    expect((await policy.check(recordingTx(9 * MiB).tx, ORG, MiB + 1)).allowed).toBe(false)
    expect(await policy.limit(tx, ORG)).toBe(10 * MiB)
  })

  test('below 90 % of the limit the kept number decides, without adding up every object; from there on they are counted', async () => {
    const check = async (kept: number, adding: number, limitBytes = 100) => {
      const { tx, statements } = recordingTx(97, kept)
      return { ...(await defaultStorageQuota({ limitBytes, classes: CLASSES }).check(tx, ORG, adding)), locked: statements[1]!.text.endsWith('for update'), counted: statements.length > 2 }
    }
    expect(await check(80, 10)).toEqual({ allowed: true, limit: 100, used: 80, locked: true, counted: false })
    expect(await check(80, 11)).toEqual({ allowed: false, limit: 100, used: 97, locked: true, counted: true })
    // a kept number that is wrong refuses nobody: a refusal is always counted
    expect(await check(500, 3)).toEqual({ allowed: true, limit: 100, used: 97, locked: true, counted: true })
    expect(await usedForCheck(recordingTx(97, 80).tx, ORG, 1_000_000, null, CLASSES)).toBe(80)
  })

  test('with no class that counts, nothing is used', async () => {
    const { tx, statements } = recordingTx(123)
    expect(await defaultStorageQuota({ limitBytes: 5, classes: { dev_demo: spec(false) } }).check(tx, ORG, 5)).toEqual({ allowed: true, limit: 5, used: 0 })
    expect(statements.some((s) => s.text.includes('sum(size_bytes)'))).toBe(false)
  })
})
