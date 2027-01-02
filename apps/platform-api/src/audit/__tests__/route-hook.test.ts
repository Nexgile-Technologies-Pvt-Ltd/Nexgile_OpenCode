/**
 * The binder's audit hook over AuditSink (PLT-10; it replaces PLT-02's dbAuditHook and takes over its tests): one
 * row and one log line per event, the organisation from the transaction, the caller or the target, the actor of each
 * principal kind.
 */
import { describe, expect, test } from 'bun:test'
import type { AuditEventInput as WriterInput, AuditWriter, OrgTx, Tx } from '@nexgile/db'
import type { AuditEvent } from '../../audit.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { fakeFileReader, txDb } from '../../../test/helpers/fake-db.ts'
import { auditActor, auditSinkHook, routeEventScope } from '../route-hook.ts'
import { createAuditSink } from '../sink.ts'

const ORG = '0192f1a0-0000-7000-8000-000000000001'

const event = (overrides: Partial<AuditEvent> = {}): AuditEvent => ({
  action: 'org.updated',
  outcome: 'success',
  status: 200,
  routeId: 'orgs.update',
  requestId: 'req-1',
  principal: { kind: 'anonymous' },
  clientIp: '203.0.113.5',
  userAgent: 'curl/8',
  details: { fields: ['name'] },
  ...overrides,
})

function hook() {
  const rows: Array<{ row: WriterInput; tx?: Tx }> = []
  const writer: AuditWriter = { record: async (row, tx) => (rows.push({ row, tx }), 'id'), recordAll: async (all, tx) => all.map((row) => (rows.push({ row, tx }), 'id')) }
  const { logger, entries } = createCapturingLogger()
  return { rows, entries, hook: auditSinkHook(createAuditSink({ db: txDb(), activity: async () => {}, env: 'test', writer }), logger) }
}

describe('auditSinkHook', () => {
  test('an event becomes one audit_events row and one audit log line; route and status stay in the log, not the row', async () => {
    const { rows, entries, hook: h } = hook()
    await h.record(event({ target: { org_id: ORG } }))
    expect(rows.map((r) => r.row)).toEqual([
      {
        orgId: ORG,
        actorType: 'anonymous',
        actorId: null,
        action: 'org.updated',
        targetType: 'organization',
        targetId: ORG,
        outcome: 'success',
        requestId: 'req-1',
        ip: '203.0.113.5',
        userAgent: 'curl/8',
        details: { fields: ['name'] },
      },
    ])
    const lines = entries().filter((e) => e.event === 'audit')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ route: 'orgs.update', status: 200 })
  })

  test('the first id other than org_id is the target; without a valid org_id the row is a platform row', async () => {
    const { rows, hook: h } = hook()
    await h.record(event({ action: 'authz.denied', outcome: 'denied', status: 404, target: { organization_id: ORG }, details: { action: 'org.read', reason: 'not_member' } }))
    await h.record(event({ action: 'authz.denied', outcome: 'denied', status: 403, target: { org_id: 'not-a-uuid' }, details: { action: 'org.read', reason: 'role' } }))
    await h.record(event({ action: 'authz.denied', outcome: 'denied', status: 403, details: { action: 'org.read', reason: 'role' } }))
    expect(rows.map((r) => [r.row.orgId, r.row.targetType, r.row.targetId])).toEqual([
      [null, 'organization', ORG],
      [null, null, null],
      [null, null, null],
    ])
  })

  test("inside an organisation transaction the row is that organisation's and is written in the transaction", async () => {
    const { rows, hook: h } = hook()
    const tx = { orgId: ORG, sql: (() => {}) as never, named: (() => {}) as never, fragment: (() => {}) as never, ...fakeFileReader } as OrgTx
    await h.record(event({ target: undefined }), tx)
    expect(rows[0]!.row.orgId).toBe(ORG)
    expect(rows[0]!.tx).toBe(tx)
  })

  test('routeEventScope prefers the transaction, then the caller, then target.org_id', () => {
    const tx = { orgId: ORG } as OrgTx
    const other = '0192f1a0-0000-7000-8000-000000000002'
    expect(routeEventScope({ principal: { kind: 'anonymous' }, target: { org_id: other } }, tx).orgId).toBe(ORG)
    expect(routeEventScope({ principal: { kind: 'api_token', tokenId: 't', orgId: other } as never, target: { org_id: ORG } }).orgId).toBe(other)
    expect(routeEventScope({ principal: { kind: 'user', userId: 'u' } as never, target: { org_id: ORG, workspace_id: 'ws_1' } })).toEqual({ orgId: ORG, target: { type: 'workspace', id: 'ws_1' } })
  })

  test('a sink failure reaches the caller', async () => {
    const fails = async () => Promise.reject(new Error('boom'))
    const writer: AuditWriter = { record: fails, recordAll: fails }
    const h = auditSinkHook(createAuditSink({ db: txDb(), activity: async () => {}, env: 'test', writer }), createCapturingLogger().logger)
    await expect(Promise.resolve(h.record(event({ target: { org_id: ORG } })))).rejects.toThrow('boom')
  })
})

describe('auditActor', () => {
  test('the actor of each principal kind', () => {
    expect(auditActor({ kind: 'anonymous' })).toEqual({ actorType: 'anonymous', actorId: null, orgId: null })
    expect(auditActor({ kind: 'operator', name: 'ops' })).toEqual({ actorType: 'operator', actorId: 'ops', orgId: null })
    expect(auditActor({ kind: 'user', userId: 'u1' } as never)).toEqual({ actorType: 'user', actorId: 'u1', orgId: null })
    expect(auditActor({ kind: 'api_token', tokenId: 't1', orgId: 'o1' } as never)).toEqual({ actorType: 'api_token', actorId: 't1', orgId: 'o1' })
    expect(auditActor({ kind: 'runner', runnerInstanceId: 'r1', orgId: 'o2' } as never)).toEqual({ actorType: 'runner', actorId: 'r1', orgId: 'o2' })
  })
})
