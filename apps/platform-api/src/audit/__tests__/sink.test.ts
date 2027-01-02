/**
 * AuditSink without PostgreSQL (PLT-10 step 1): the catalogue check, cleaned text, the production rule for invalid
 * details, metrics, and the transaction passed through. Rows in a real database: test/audit-sink.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { AuditEventInput as WriterInput, AuditWriter, Tx } from '@nexgile/db'
import { createCapturingLogger } from '../../observability/logger.ts'
import { MetricsRegistry } from '../../observability/metrics.ts'
import { txDb } from '../../../test/helpers/fake-db.ts'
import type { ActivityInput } from '../activity.ts'
import { auditMetricsFor, AuditDetailsInvalidError, cleanText, cleanValue, createAuditSink, type AuditEventInput } from '../sink.ts'

const ORG = '00000000-0000-7000-8000-00000000000a'
const USER = '01a2273d-97a2-7000-9e62-918f72541c7c'

function capture() {
  const rows: Array<{ row: WriterInput; tx?: Tx }> = []
  const writer: AuditWriter = { record: async (row, tx) => (rows.push({ row, tx }), 'id'), recordAll: async (all, tx) => all.map((row) => (rows.push({ row, tx }), 'id')) }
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

describe('AuditSink.record: activity (M4)', () => {
  const someTx = () => ({ sql: (() => {}) as never, named: (() => {}) as never, fragment: (() => {}) as never }) as Tx

  test('a successful event with an activity entry writes its activity row in the same transaction: the given one, or one the sink opens for both', async () => {
    const { rows, writer } = capture()
    const activities: Array<{ tx: Tx; input: ActivityInput }> = []
    const db = txDb()
    const sink = createAuditSink({ db, env: 'test', writer, activity: async (tx, input) => void activities.push({ tx, input }) })
    const tx = someTx()
    await sink.record(base, tx)
    expect(activities).toHaveLength(1)
    expect(activities[0]!.tx).toBe(tx)
    expect(activities[0]!.input).toEqual({ orgId: ORG, actor: { type: 'user', id: USER }, verb: 'member.role_changed', object: { type: 'user', id: USER }, visibility: 'org', summary: { from: 'viewer', to: 'editor' } })
    expect(db.opened).toEqual([])
    // Without a transaction: one withOrg for the audit row and the activity row.
    await sink.record(base)
    expect(db.opened).toEqual([ORG])
    expect(rows[1]!.tx).toBe(activities[1]!.tx)
    // Refusals and failures add no activity; neither does an action without an activity entry (and no transaction is opened for it).
    await sink.record({ ...base, outcome: 'denied' }, tx)
    await sink.record({ ...base, outcome: 'failure' })
    await sink.record({ action: 'invitation.revoked', orgId: ORG, actor: { type: 'user', id: USER }, target: { type: 'invitation', id: 'i1' }, outcome: 'success', details: {} })
    expect(activities).toHaveLength(2)
    expect(db.opened).toEqual([ORG])
    expect(rows).toHaveLength(5)
    // A platform event (no organisation) has no feed.
    await sink.record({ action: 'org.created', orgId: null, actor: { type: 'user', id: USER }, outcome: 'success', details: { slug: 'acme' } } as never)
    expect(activities).toHaveLength(2)
  })

  test('in production a details mismatch keeps the audit row (invalidDetails) and leaves the activity row out; in test it throws', async () => {
    for (const env of ['production', 'test'] as const) {
      const { rows, writer } = capture()
      const activities: ActivityInput[] = []
      const { logger, entries } = createCapturingLogger({ env: 'test', version: 'test' })
      const sink = createAuditSink({ db: txDb(), env, writer, logger, activity: async (_tx, input) => void activities.push(input) })
      const bad = { ...base, details: { from: 'viewer' } as never }
      if (env === 'test') {
        await expect(sink.record(bad, someTx())).rejects.toBeInstanceOf(AuditDetailsInvalidError)
        expect(rows).toHaveLength(0)
        continue
      }
      await sink.record(bad, someTx())
      expect(rows[0]!.row.details).toEqual({ invalidDetails: true })
      expect(activities).toEqual([])
      expect(entries().some((e) => e.event === 'audit_details_invalid')).toBe(true)
    }
  })
})

describe('AuditSink.record', () => {
  test('maps the event to one AuditWriter row, in the given transaction', async () => {
    const { rows, writer } = capture()
    const tx = { sql: (() => {}) as never, named: (() => {}) as never, fragment: (() => {}) as never } as Tx
    await createAuditSink({ db: txDb(), activity: async () => {}, env: 'test', writer }).record(base, tx)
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
      const sink = createAuditSink({ db: txDb(), activity: async () => {}, env, writer })
      await expect(sink.record({ ...base, action: 'org.nope' } as never)).rejects.toThrow('not in the catalogue')
      await expect(sink.record({ ...base, actor: { type: 'robot' as never, id: null } })).rejects.toThrow('actor type')
      await expect(sink.record({ ...base, outcome: 'maybe' as never })).rejects.toThrow('outcome')
    }
    expect(rows).toHaveLength(0)
  })

  test('details that do not match the schema throw in development and test, naming the action and the path', async () => {
    for (const env of ['development', 'test'] as const) {
      const { rows, writer } = capture()
      const sink = createAuditSink({ db: txDb(), activity: async () => {}, env, writer })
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
      const sink = createAuditSink({ db: txDb(), activity: async () => {}, env, writer, registry, logger })
      await sink.record({ ...base, details: { from: 'viewer', to: 'editor', extra: 'nope' } as never })
      expect(rows.map((r) => r.row.details)).toEqual([{ invalidDetails: true }])
      expect(auditMetricsFor(registry).detailsInvalid.get({ action: 'member.role_changed' })).toBe(1)
      expect(registry.render()).toContain('audit_details_invalid_total{action="member.role_changed"} 1')
      const line = entries().find((e) => e.event === 'audit_details_invalid')
      expect(line).toMatchObject({ action: 'member.role_changed' })
      expect(JSON.stringify(line)).not.toContain('nope')
    }
  })

  test('an attempt that was refused or failed is recorded without the details that only its success has; a wrong or unknown one is a problem all the same', async () => {
    const { rows, writer } = capture()
    const sink = createAuditSink({ db: txDb(), env: 'test', writer })
    for (const outcome of ['denied', 'failure'] as const) await sink.record({ ...base, outcome, details: {} as never })
    expect(rows.map(({ row }) => [row.outcome, row.details])).toEqual([['denied', {}], ['failure', {}]])
    for (const details of [{ from: 7 }, { from: 'viewer', why: 'x' }]) await expect(sink.record({ ...base, outcome: 'failure', details: details as never })).rejects.toThrow(AuditDetailsInvalidError)
    await expect(sink.record({ ...base, details: {} as never })).rejects.toThrow(AuditDetailsInvalidError)
  })

  test('a target of the wrong type is a schema problem', async () => {
    const { writer } = capture()
    await expect(createAuditSink({ db: txDb(), activity: async () => {}, env: 'test', writer }).record({ ...base, target: { type: 'workspace', id: 'w1' } })).rejects.toThrow('target.type')
  })

  test('NUL and unpaired surrogates become U+FFFD in details keys and values and in every text field; pairs stay', async () => {
    const { rows, writer } = capture()
    const sink = createAuditSink({ db: txDb(), activity: async () => {}, env: 'test', writer })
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
    const sink = createAuditSink({ db: txDb(), activity: async () => {}, env: 'test', writer, registry })
    await sink.record(base)
    await sink.record({ ...base, outcome: 'denied' })
    expect(auditMetricsFor(registry).written.get({ outcome: 'success' })).toBe(1)
    expect(auditMetricsFor(registry).written.get({ outcome: 'denied' })).toBe(1)
    createAuditSink({ db: txDb(), activity: async () => {}, env: 'test', writer, registry })
    expect(auditMetricsFor(registry)).toBe(auditMetricsFor(registry))
  })

  test('many at once write what each of them would by itself, with its activity and its count; one that is wrong and none is written', async () => {
    const wrong = { ...base, details: { from: 'nobody', to: 'editor' } as never }
    const events = [base, { ...base, outcome: 'denied' as const, details: { from: 'vi\0ewer', to: 'editor' } as never }, { ...base, outcome: 'failure' as const }, { ...base, target: { type: 'user', id: 'b\ud800' } }]
    const done = async (env: 'test' | 'production', work: (sink: ReturnType<typeof createAuditSink>, tx: Tx) => Promise<unknown>) => {
      const { rows, writer } = capture()
      const registry = new MetricsRegistry()
      const activities: ActivityInput[] = []
      const tx = { sql: (() => {}) as never, named: (() => {}) as never, fragment: (() => {}) as never } as Tx
      const error = await work(createAuditSink({ db: txDb(), env, writer, registry, activity: async (at, input) => (expect(at).toBe(tx), void activities.push(input)) }), tx).then(() => null, (e: unknown) => String(e))
      const { written, detailsInvalid } = auditMetricsFor(registry)
      return { rows: rows.map((r) => (expect(r.tx).toBe(tx), r.row)), activities, error, counts: [...(['success', 'denied', 'failure'] as const).map((outcome) => written.get({ outcome })), detailsInvalid.get({ action: base.action })] }
    }
    for (const env of ['test', 'production'] as const) {
      const all = env === 'test' ? [events[0]!, events[2]!, events[3]!] : [...events, wrong]
      const many = await done(env, (sink, tx) => sink.recordAll(all, tx))
      expect(many).toEqual(await done(env, async (sink, tx) => { for (const one of all) await sink.record(one, tx) }))
      expect([many.rows.length, many.error]).toEqual([all.length, null])
    }
    expect(await done('test', (sink, tx) => sink.recordAll([base, wrong], tx))).toMatchObject({ rows: [], activities: [], error: expect.stringContaining('details do not match') })
  })

  test('a writer error reaches the caller (so the change rolls back)', async () => {
    const fails = async () => Promise.reject(new Error('insert failed'))
    const writer: AuditWriter = { record: fails, recordAll: fails }
    await expect(createAuditSink({ db: txDb(), activity: async () => {}, env: 'production', writer }).record(base)).rejects.toThrow('insert failed')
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
