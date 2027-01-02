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

  test('many at once are the same rows as one after the other, in the same order; one bad event and none is there', async () => {
    const audit = createAuditWriter(t.db)
    const many = Array.from({ length: 2_001 }, (_, i) => ({
      actorType: 'user' as const, actorId: i % 2 ? 'a'.repeat(300) : null, action: 'member.remove', targetType: 'member', targetId: `m${i}`, outcome: i % 3 ? ('success' as const) : ('denied' as const),
      requestId: null, ip: i % 2 ? '203.0.113.9' : 'unknown', userAgent: 'curl/8 "quoted" \\ ü 🙂', details: { n: i, password: 'hunter2', nested: { words: ['a', null, 1.5, true] } }, // gitleaks:allow: a test value, not a secret (OPS-05)
    }))
    const rowsOf = async (ids: readonly string[]) =>
      (await t.admin`select org_id, actor_type, actor_id, action, target_type, target_id, outcome, request_id, ip::text, user_agent, details, chain_id from audit_events where id = any(${`{${ids.join(',')}}`}::uuid[]) order by id`) as Array<Record<string, unknown>>
    const all = await t.db.withOrg(ORG_A.id, (tx) => audit.recordAll(many, tx))
    const some = many.slice(0, 20)
    const each = await t.db.withOrg(ORG_A.id, async (tx) => {
      const ids: string[] = []
      for (const one of some) ids.push(await audit.record(one, tx))
      return ids
    })
    const rows = await rowsOf(all)
    expect(rows.map((r) => r.target_id)).toEqual(many.map((e) => e.targetId))
    expect(rows.slice(0, 20)).toEqual(await rowsOf(each))
    expect(rows[1]!.details).toEqual({ n: 1, password: '[REDACTED]', nested: { words: ['a', null, 1.5, true] } })

    const before = (await t.admin`select count(*)::int as n from audit_events`) as unknown[]
    await expect(t.db.withOrg(ORG_A.id, (tx) => audit.recordAll([...some, { ...some[0]!, orgId: ORG_B.id }], tx))).rejects.toThrow("orgId must be the transaction's organisation")
    await expect(t.db.withOrg(ORG_A.id, (tx) => audit.recordAll([...some, { ...some[0]!, action: 'Nothing' }], tx))).rejects.toThrow('audit action must look like')
    expect(await t.db.withOrg(ORG_A.id, (tx) => audit.recordAll([], tx))).toEqual([])
    expect((await t.admin`select count(*)::int as n from audit_events`) as unknown[]).toEqual(before)
  })

  test('bad events are refused before any insert', async () => {
    const audit = createAuditWriter(t.db)
    await expect(audit.record({ actorType: 'user', action: 'Bad Action', outcome: 'success' })).rejects.toThrow('audit action must look like "area.verb"')
    await expect(audit.record({ actorType: 'robot' as never, action: 'org.create', outcome: 'success' })).rejects.toThrow('unknown audit actor type')
    await expect(audit.record({ actorType: 'user', action: 'org.create', outcome: 'maybe' as never })).rejects.toThrow('unknown audit outcome')
    await expect(t.db.withOrg(ORG_A.id, (tx) => audit.record({ orgId: ORG_B.id, actorType: 'user', action: 'org.create', outcome: 'success' }, tx))).rejects.toThrow("orgId must be the transaction's organisation")
  })
})
