/**
 * OPS-06 step 8: `restore-object.ts` reads PLT-17's `objects` row before it copies anything: rows of the real table
 * (migration 0016) in a copy of the test template, and a copy without the table, where every restore is refused.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createTestDatabase, ORG_A, ORG_B, twoOrgFixture, type TestDatabase } from '../../../packages/db/src/testing.ts'
import { databasePassword, withCredentials } from '../../../packages/db/src/url.ts'
import { DrError } from '../provider.ts'
import { objectState, refusal } from '../restore-object.ts'

const ids = { ready: '0190f5d2-0000-7000-8000-000000000001', deleting: '0190f5d2-0000-7000-8000-000000000002', rejected: '0190f5d2-0000-7000-8000-000000000003' }
let t: TestDatabase

beforeAll(async () => {
  t = await createTestDatabase({ report: false, poolMax: 2 })
  await twoOrgFixture(t.db)
  const sql = new SQL(t.url, { max: 1 })
  try {
    for (const [state, id] of Object.entries(ids)) {
      await sql`insert into objects (id, org_id, class, bucket, key, file_name, content_type, size_bytes, state)
        values (${id}, ${ORG_A.id}, 'knowledge', 'objects', ${`orgs/${ORG_A.id}/knowledge/${id}`}, 'notes.md', 'text/markdown', 12, ${state})`
    }
  } finally {
    await sql.close()
  }
})

afterAll(async () => {
  await t?.drop()
})

test('the row decides: ready is restored; deleting, gone, another organisation\'s and rejected are not', async () => {
  const decide = async (org: string, id: string) => refusal(await objectState(t.url, org, id)) ?? 'restore'
  expect(await decide(ORG_A.id, ids.ready)).toBe('restore')
  expect(await decide(ORG_A.id, ids.deleting)).toBe('deleted on request; not restored')
  expect(await decide(ORG_A.id, '0190f5d2-0000-7000-8000-0000000000ff')).toBe('deleted on request; not restored')
  expect(await decide(ORG_B.id, ids.ready)).toBe('deleted on request; not restored')
  expect(await decide(ORG_A.id, ids.rejected)).toBe('the object is rejected, not ready; not restored')
})

test('without the objects table (a database older than PLT-17) every restore is refused as a possible deletion on request', async () => {
  const old = await createTestDatabase({ report: false, poolMax: 1 })
  try {
    const sql = new SQL(old.url, { max: 1 })
    try {
      await sql`drop table objects cascade`
    } finally {
      await sql.close()
    }
    const state = await objectState(old.url, ORG_A.id, ids.ready)
    expect(state).toBe('no-table')
    expect(refusal(state)).toStartWith('deleted on request; not restored')
  } finally {
    await old.drop()
  }
})

test('a database it cannot reach is an error without the password', async () => {
  const password = databasePassword(t.url) ?? ''
  const err = await objectState(withCredentials(t.url, { database: 'nexgile_dr_missing' }), ORG_A.id, ids.ready).catch((e: unknown) => e)
  expect(err).toBeInstanceOf(DrError)
  expect((err as DrError).message).toStartWith('cannot read the objects row at postgres://')
  expect((err as DrError).message).not.toContain(password)
})
