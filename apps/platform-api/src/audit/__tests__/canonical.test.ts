/**
 * The canonical line of a sealed audit row (PLT-10 step 5). The jsonb round trip of 1,000 random details objects
 * against PostgreSQL is in test/audit-chain.integration.ts; here, without a database: field order, nulls, sorted keys
 * at every depth whatever order they arrive in, and the hash.
 */
import { describe, expect, test } from 'bun:test'
import { AUDIT_GENESIS_HASH, chainHash } from '@nexgile/shared/audit/chain'
import { canonicalAuditLine, PLATFORM_CHAIN_ID, rowHash, sortKeysDeep, type ChainRow } from '../canonical.ts'
import { mulberry32, randomDetails } from '../../../test/helpers/random-details.ts'

const row = (overrides: Partial<ChainRow> = {}): ChainRow => ({
  id: '01a2273d-97a2-7000-9e62-918f72541c7c',
  org_id: '00000000-0000-7000-8000-00000000000a',
  ts: '2026-11-29T12:00:00.123Z',
  actor_type: 'user',
  actor_id: 'u1',
  action: 'member.role_changed',
  target_type: 'user',
  target_id: 'u2',
  outcome: 'success',
  request_id: 'req-1',
  ip: '203.0.113.9',
  user_agent: 'curl/8',
  details: { to: 'editor', from: 'viewer' },
  ...overrides,
})

/** `value` with its object keys in a random order at every depth (as jsonb may return them). */
function shuffled(value: unknown, rand: () => number): unknown {
  if (Array.isArray(value)) return value.map((v) => shuffled(v, rand))
  if (value === null || typeof value !== 'object') return value
  const entries = Object.entries(value as Record<string, unknown>)
  for (let i = entries.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[entries[i], entries[j]] = [entries[j]!, entries[i]!]
  }
  return Object.fromEntries(entries.map(([k, v]) => [k, shuffled(v, rand)]))
}

describe('canonicalAuditLine', () => {
  test('fixed field order, platform_event type, nulls for missing values', () => {
    const line = canonicalAuditLine(row({ actor_id: null, target_type: null, target_id: null, request_id: null, ip: null, user_agent: null, org_id: null }), 7, 'p'.repeat(64))
    const parsed = JSON.parse(line)
    expect(Object.keys(parsed)).toEqual(['seq', 'prevHash', 'type', 'id', 'orgId', 'timestamp', 'actor', 'action', 'target', 'outcome', 'requestId', 'ip', 'userAgent', 'details'])
    expect(parsed).toMatchObject({ seq: 7, prevHash: 'p'.repeat(64), type: 'platform_event', orgId: null, target: null, requestId: null, ip: null, userAgent: null, actor: { type: 'user', id: null } })
  })

  test('details keys are sorted at every depth; arrays keep their order', () => {
    expect(sortKeysDeep({ b: 1, a: { d: [{ y: 1, x: 2 }, 3], c: 2 } })).toEqual({ a: { c: 2, d: [{ x: 2, y: 1 }, 3] }, b: 1 })
    expect(JSON.stringify(sortKeysDeep({ b: 1, a: 2 }))).toBe('{"a":2,"b":1}')
  })

  test('1,000 random details objects give the same line whatever order their keys come in', () => {
    const rand = mulberry32(20261129)
    for (let i = 0; i < 1000; i++) {
      const details = randomDetails(rand)
      const a = canonicalAuditLine(row({ details }), i + 1, AUDIT_GENESIS_HASH)
      const b = canonicalAuditLine(row({ details: shuffled(details, rand) }), i + 1, AUDIT_GENESIS_HASH)
      expect(b).toBe(a)
    }
  })

  test('rowHash is sha256(prevHash + line); any field change changes it', () => {
    const r = row()
    const prev = AUDIT_GENESIS_HASH
    expect(rowHash(r, 1, prev)).toBe(chainHash(prev, canonicalAuditLine(r, 1, prev)))
    for (const change of [{ action: 'member.left' }, { details: { from: 'viewer', to: 'admin' } }, { ts: '2026-11-29T12:00:00.124Z' }, { ip: '203.0.113.10' }, { org_id: null }]) {
      expect(rowHash(row(change as Partial<ChainRow>), 1, prev)).not.toBe(rowHash(r, 1, prev))
    }
    expect(rowHash(r, 2, prev)).not.toBe(rowHash(r, 1, prev))
    expect(rowHash(r, 1, 'f'.repeat(64))).not.toBe(rowHash(r, 1, prev))
  })

  test('the platform chain id is all zeros', () => {
    expect(PLATFORM_CHAIN_ID).toBe('00000000-0000-0000-0000-000000000000')
  })
})
