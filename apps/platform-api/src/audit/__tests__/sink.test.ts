/**
 * AuditSink without PostgreSQL (PLT-10 step 1): the catalogue check, cleaned text, the production rule for invalid
 * details, metrics, and the transaction passed through. Rows in a real database: test/audit-sink.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { AuditEventInput as WriterInput, AuditWriter, Tx } from '@nexgile/db'
import { createCapturingLogger } from '../../observability/logger.ts'
import { MetricsRegistry } from '../../observability/metrics.ts'
import { fakeDb } from '../../../test/helpers/fake-db.ts'
import { auditMetricsFor, AuditDetailsInvalidError, cleanText, cleanValue, createAuditSink, type AuditEventInput } from '../sink.ts'

const ORG = '00000000-0000-7000-8000-00000000000a'
const USER = '01a2273d-97a2-7000-9e62-918f72541c7c'

function capture() {
  const rows: Array<{ row: WriterInput; tx?: Tx }> = []
  const writer: AuditWriter = { record: async (row, tx) => (rows.push({ row, tx }), 'id') }
  return { rows, writer }
}

const base: AuditEventInput<'member.role_changed'> = {
  action: 'member.role_changed',
  orgId: ORG,
  actor: { type: 'user', id: USER },
  target: { type: 'user', id: USER },
  outcome: 'success',
  details: { from: 'viewer', to: 'editor' },
  requestId: 'req-1',
  ip: '203.0.113.9',
  userAgent: 'curl/8',
}

describe('AuditSink.record', () => {
  test('maps the event to one AuditWriter row, in the given transaction', async () => {
    const { rows, writer } = capture()
    const tx = { sql: (() => {}) as never, named: (() => {}) as never } as Tx
    await createAuditSink({ db: fakeDb(), env: 'test', writer }).record(base, tx)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.tx).toBe(tx)
    expect(rows[0]!.row).toEqual({
      orgId: ORG,
      actorType: 'user',
      actorId: USER,
      action: 'member.role_changed',
      targetType: 'user',
      targetId: USER,
      outcome: 'success',
      requestId: 'req-1',
      ip: '203.0.113.9',
      userAgent: 'curl/8',
      details: { from: 'viewer', to: 'editor' },
    })
  })

  test('an action outside the catalogue, an unknown actor type or outcome throws in every environment', async () => {
    const { rows, writer } = capture()
    for (const env of ['test', 'production'] as const) {
      const sink = createAuditSink({ db: fakeDb(), env, writer })
      await expect(sink.record({ ...base, action: 'org.nope' } as never)).rejects.toThrow('not in the catalogue')
      await expect(sink.record({ ...base, actor: { type: 'robot' as never, id: null } })).rejects.toThrow('actor type')
      await expect(sink.record({ ...base, outcome: 'maybe' as never })).rejects.toThrow('outcome')
    }
    expect(rows).toHaveLength(0)
  })

  test('details that do not match the schema throw in development and test, naming the action and the path', async () => {
    for (const env of ['development', 'test'] as const) {
      const { rows, writer } = capture()
      const sink = createAuditSink({ db: fakeDb(), env, writer })
      const err = await sink.record({ ...base, details: { from: 'viewer', to: 'emperor' } as never }).catch((e) => e)
      expect(err).toBeInstanceOf(AuditDetailsInvalidError)
      expect(err.message).toContain('member.role_changed')
      expect(err.message).toContain('to:')
      expect(rows).toHaveLength(0)
    }
  })

  test('in production (and staging) the row is stored with { invalidDetails: true } and audit_details_invalid_total{action} counts it', async () => {
    for (const env of ['production', 'staging'] as const) {
      const { rows, writer } = capture()
      const registry = new MetricsRegistry()
      const { logger, entries } = createCapturingLogger()
      const sink = createAuditSink({ db: fakeDb(), env, writer, registry, logger })
      await sink.record({ ...base, details: { from: 'viewer', to: 'editor', extra: 'nope' } as never })
      expect(rows.map((r) => r.row.details)).toEqual([{ invalidDetails: true }])
      expect(auditMetricsFor(registry).detailsInvalid.get({ action: 'member.role_changed' })).toBe(1)
      expect(registry.render()).toContain('audit_details_invalid_total{action="member.role_changed"} 1')
      const line = entries().find((e) => e.event === 'audit_details_invalid')
      expect(line).toMatchObject({ action: 'member.role_changed' })
      expect(JSON.stringify(line)).not.toContain('nope')
    }
  })

  test('a target of the wrong type is a schema problem', async () => {
    const { writer } = capture()
    await expect(createAuditSink({ db: fakeDb(), env: 'test', writer }).record({ ...base, target: { type: 'workspace', id: 'w1' } })).rejects.toThrow('target.type')
  })

  test('NUL and unpaired surrogates become U+FFFD in details keys and values and in every text field; pairs stay', async () => {
    const { rows, writer } = capture()
    const sink = createAuditSink({ db: fakeDb(), env: 'test', writer })
    await sink.record({
      action: 'user.disabled',
      orgId: null,
      actor: { type: 'operator', id: 'ops\u0000' },
      target: { type: 'user', id: 'u\ud800' },
      outcome: 'success',
      details: { reason: 'Evil\u0000Corp \udc00 👋🏽 مرحبا' },
      requestId: 'r\u0000',
      userAgent: 'agent\ud83d',
    })
    const row = rows[0]!.row
    expect(row.details).toEqual({ reason: 'Evil�Corp � 👋🏽 مرحبا' })
    expect([row.actorId, row.targetId, row.requestId, row.userAgent]).toEqual(['ops�', 'u�', 'r�', 'agent�'])
  })

  test('audit_events_written_total counts each outcome; the metrics are made once per registry', async () => {
    const { writer } = capture()
    const registry = new MetricsRegistry()
    const sink = createAuditSink({ db: fakeDb(), env: 'test', writer, registry })
    await sink.record(base)
    await sink.record({ ...base, outcome: 'denied' })
    expect(auditMetricsFor(registry).written.get({ outcome: 'success' })).toBe(1)
    expect(auditMetricsFor(registry).written.get({ outcome: 'denied' })).toBe(1)
    createAuditSink({ db: fakeDb(), env: 'test', writer, registry })
    expect(auditMetricsFor(registry)).toBe(auditMetricsFor(registry))
  })

  test('a writer error reaches the caller (so the change rolls back)', async () => {
    const writer: AuditWriter = { record: async () => Promise.reject(new Error('insert failed')) }
    await expect(createAuditSink({ db: fakeDb(), env: 'production', writer }).record(base)).rejects.toThrow('insert failed')
  })
})

describe('cleanText and cleanValue', () => {
  test('leave ordinary text alone and replace only what PostgreSQL refuses', () => {
    expect(cleanText('plain')).toBe('plain')
    expect(cleanText('\u0000')).toBe('�')
    expect(cleanText('a😀b')).toBe('a😀b')
    expect(cleanText('\ude00\ud83d')).toBe('��')
    expect(cleanText('x\ud83d')).toBe('x�')
    expect(cleanValue({ 'k\u0000': ['a\u0000', 1, true, null, { deep: '\ud800' }] })).toEqual({ 'k�': ['a�', 1, true, null, { deep: '�' }] })
  })
})
