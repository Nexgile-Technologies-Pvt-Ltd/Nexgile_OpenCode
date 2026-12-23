/**
 * D7 (ADR 0007): row-level security does not depend on BYPASSRLS, which managed PostgreSQL services restrict.
 * nexgile_migrator and nexgile_system see and write every row through the permissive `platform_roles` policy of
 * 0049_platform_roles_policy.sql, nexgile_app stays isolated, and without the policy the platform roles see nothing.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { createDb } from '../src/connect.ts'
import { isPlatformRolesPolicy, PLATFORM_ROLES, PLATFORM_ROLES_POLICY } from '../src/migrate.ts'
import { ORG_A, ORG_B, twoOrgFixture } from '../src/testing.ts'
import { testDb } from './helpers.ts'

let t: Awaited<ReturnType<typeof testDb>>
const BOTH = [ORG_A.id, ORG_B.id]

beforeAll(async () => {
  t = await testDb()
  await twoOrgFixture(t.db)
})
afterAll(async () => {
  await t?.drop()
})

/** Run `fn` as `role` (SET LOCAL ROLE from the admin connection) in a transaction that is always rolled back. */
async function asRole<T>(role: string, fn: (tx: SQL) => Promise<T>, before = ''): Promise<T> {
  let out: T | undefined
  const rollback = new Error('rollback')
  await t.admin
    .begin(async (tx) => {
      if (before) await tx.unsafe(before)
      await tx.unsafe(`set local role ${role}`)
      out = await fn(tx as unknown as SQL)
      throw rollback
    })
    .catch((err) => {
      if (err !== rollback) throw err
    })
  return out as T
}

const countBoth = async (tx: SQL) => Number((await tx`select count(*)::int as n from organizations where id in ${tx(BOTH)}`)[0].n)

describe('platform roles without BYPASSRLS', () => {
  test('after the migrations neither platform role has BYPASSRLS or is a superuser', async () => {
    const rows = await t.admin`select rolname, rolsuper, rolbypassrls from pg_roles where rolname in ${t.admin([...PLATFORM_ROLES, 'nexgile_app'])} order by rolname`
    expect(rows.map((r: { rolname: string; rolsuper: boolean; rolbypassrls: boolean }) => ({ ...r }))).toEqual([
      { rolname: 'nexgile_app', rolsuper: false, rolbypassrls: false },
      { rolname: 'nexgile_migrator', rolsuper: false, rolbypassrls: false },
      { rolname: 'nexgile_system', rolsuper: false, rolbypassrls: false },
    ])
  })

  test('every table with row-level security has exactly the platform_roles policy', async () => {
    const tables = (await t.admin`select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity order by 1`).map((r: { name: string }) => r.name)
    const policies = await t.admin`select tablename, policyname, permissive, cmd, roles::text[] as roles, qual, with_check
      from pg_policies where schemaname = 'public' and policyname = ${PLATFORM_ROLES_POLICY}`
    expect(tables.length).toBeGreaterThan(50)
    expect(policies.map((p: { tablename: string }) => p.tablename).sort()).toEqual(tables)
    for (const p of policies) expect({ table: p.tablename, ok: isPlatformRolesPolicy(p) }).toEqual({ table: p.tablename, ok: true })
  })

  test('nexgile_system sees and writes rows of every organisation', async () => {
    expect(await asRole('nexgile_system', countBoth)).toBe(2)
    const written = await asRole('nexgile_system', async (tx) => {
      const id = Bun.randomUUIDv7()
      await tx`insert into jobs (id, org_id, kind, payload) values (${id}, ${ORG_A.id}, 'x.a', '{}'), (${Bun.randomUUIDv7()}, ${ORG_B.id}, 'x.b', '{}')`
      await tx`update jobs set kind = 'x.updated' where kind in ('x.a', 'x.b')`
      return Number((await tx`select count(*)::int as n from jobs where kind = 'x.updated'`)[0].n)
    })
    expect(written).toBe(2)
  })

  test('nexgile_migrator sees every organisation (a data migration as the table owner)', async () => {
    // In development the tables belong to the superuser; the grant stands in for the owner's rights in staging.
    expect(await asRole('nexgile_migrator', countBoth, 'grant select on organizations to nexgile_migrator')).toBe(2)
  })

  test('a role that is a member of nexgile_system gets the policy too', async () => {
    const role = `plt02_member_${Date.now().toString(36)}`
    expect(await asRole(role, countBoth, `create role ${role} nologin nobypassrls in role nexgile_system`)).toBe(2)
  })

  test('nexgile_app still sees only its own organisation', async () => {
    const seen = await t.db.withOrg(ORG_A.id, (tx) => tx.sql<{ id: string }>`select id from organizations where id in ${tx.sql(BOTH)}`)
    expect(seen.map((r) => r.id)).toEqual([ORG_A.id])
    expect(await asRole('nexgile_app', countBoth)).toBe(0)
  })

  test('without the policy nexgile_system sees nothing: no role attribute is doing the work', async () => {
    // The other policies ask functions that only nexgile_app may call; the grant lets them answer instead of refusing the query.
    const before = `drop policy ${PLATFORM_ROLES_POLICY} on organizations; grant execute on all functions in schema public to nexgile_system`
    expect(await asRole('nexgile_system', countBoth, before)).toBe(0)
    // The rollback kept the policy.
    expect(await asRole('nexgile_system', countBoth)).toBe(2)
  })

  test('Db.system() connected as a login role in nexgile_system (as in staging) sees every organisation', async () => {
    const role = `plt02_sys_${Date.now().toString(36)}`
    const password = crypto.randomUUID()
    await t.admin.unsafe(`create role ${role} login nobypassrls password '${password}' in role nexgile_system`)
    await t.admin.unsafe(`grant connect on database ${t.name} to ${role}`)
    const u = new URL(t.url)
    u.username = role
    u.password = password
    const db = await createDb({ url: t.url, systemUrl: u.toString(), env: 'test', poolMax: 1 })
    try {
      const rows = await db.system('jobs.claim', (tx) => tx.sql<{ who: string; n: number }>`select current_user as who, count(*)::int as n from organizations where id in ${tx.sql(BOTH)} group by 1`)
      expect(rows.map((r) => ({ ...r }))).toEqual([{ who: role, n: 2 }])
    } finally {
      await db.close()
      await t.admin.unsafe(`revoke connect on database ${t.name} from ${role}`)
      await t.admin.unsafe(`drop owned by ${role}`)
      await t.admin.unsafe(`drop role ${role}`)
    }
  })
})
