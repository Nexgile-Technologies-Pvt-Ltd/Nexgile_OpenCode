/** The audit writer: rows follow the transaction of the change, details are redacted, fields are checked. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createAuditWriter } from '../src/audit-writer.ts'
import { ORG_A, ORG_B, twoOrgFixture } from '../src/testing.ts'
import { testDb } from './helpers.ts'

let t: Awaited<ReturnType<typeof testDb>>
beforeAll(async () => {
  t = await testDb()
  await twoOrgFixture(t.db)
})
afterAll(async () => {
  await t?.drop()
})

async function row(id: string) {
  const [r] = await t.admin`select * from audit_events where id = ${id}`
  return r as Record<string, unknown> | undefined
}

describe('AuditWriter.record', () => {
  test('a record inside a transaction that is rolled back leaves no row', async () => {
    const audit = createAuditWriter(t.db)
    let id = ''
    await t.db
      .withOrg(ORG_A.id, async (tx) => {
        await tx.sql`update organizations set name = 'Renamed' where id = ${ORG_A.id}`
        id = await audit.record({ actorType: 'user', actorId: 'u1', action: 'org.rename', outcome: 'success' }, tx)
        throw new Error('the change failed after the audit row')
      })
      .catch(() => {})
    expect(id).not.toBe('')
    expect(await row(id)).toBeUndefined()
    const [org] = await t.admin`select name from organizations where id = ${ORG_A.id}`
    expect(org.name).toBe('Test A')
  })

  test('a record inside a committed transaction is stored with the organisation of the transaction', async () => {
    const audit = createAuditWriter(t.db)
    const id = await t.db.withOrg(ORG_B.id, (tx) =>
      audit.record({ actorType: 'api_token', actorId: 'tok_1', action: 'org.rename', targetType: 'organization', targetId: ORG_B.id, outcome: 'success', requestId: 'req-1', ip: '::ffff:203.0.113.9', userAgent: 'curl/8' }, tx),
    )
    expect(await row(id)).toMatchObject({ org_id: ORG_B.id, actor_type: 'api_token', action: 'org.rename', target_id: ORG_B.id, outcome: 'success', request_id: 'req-1', ip: '::ffff:203.0.113.9', user_agent: 'curl/8' })
  })

  test('details pass redactSensitiveValues', async () => {
    const audit = createAuditWriter(t.db)
    const id = await audit.record({ orgId: ORG_A.id, actorType: 'user', action: 'connection.create', outcome: 'success', details: { name: 'GitHub', apiKey: 'sk-live-1234567890abcdef', nested: { password: 'hunter2', keep: 'yes' } } }) // gitleaks:allow: a test value, not a secret (OPS-05)
    const r = await row(id)
    expect(r!.details).toEqual({ name: 'GitHub', apiKey: '[REDACTED]', nested: { password: '[REDACTED]', keep: 'yes' } })
  })

  test('a platform event has no organisation', async () => {
    const audit = createAuditWriter(t.db)
    const id = await audit.record({ actorType: 'system', action: 'platform.start', outcome: 'success' })
    expect(await row(id)).toMatchObject({ org_id: null, actor_type: 'system' })
  })

  test('a denied refusal is recorded', async () => {
    const audit = createAuditWriter(t.db)
    const id = await audit.record({ orgId: ORG_A.id, actorType: 'user', actorId: 'u2', action: 'member.remove', targetType: 'member', targetId: 'm1', outcome: 'denied' })
    expect((await row(id))!.outcome).toBe('denied')
  })

  test('a malformed address is not stored; long fields are cut', async () => {
    const audit = createAuditWriter(t.db)
    const id = await audit.record({ actorType: 'anonymous', action: 'auth.sign_in', outcome: 'failure', ip: 'unknown', userAgent: 'u'.repeat(2000), actorId: 'a'.repeat(500) })
    const r = await row(id)
    expect(r!.ip).toBeNull()
    expect((r!.user_agent as string).length).toBe(512)
    expect((r!.actor_id as string).length).toBe(200)
  })

  test('bad events are refused before any insert', async () => {
    const audit = createAuditWriter(t.db)
    await expect(audit.record({ actorType: 'user', action: 'Bad Action', outcome: 'success' })).rejects.toThrow('audit action must look like "area.verb"')
    await expect(audit.record({ actorType: 'robot' as never, action: 'org.create', outcome: 'success' })).rejects.toThrow('unknown audit actor type')
    await expect(audit.record({ actorType: 'user', action: 'org.create', outcome: 'maybe' as never })).rejects.toThrow('unknown audit outcome')
    await expect(t.db.withOrg(ORG_A.id, (tx) => audit.record({ orgId: ORG_B.id, actorType: 'user', action: 'org.create', outcome: 'success' }, tx))).rejects.toThrow("orgId must be the transaction's organisation")
  })
})
