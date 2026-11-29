/**
 * Row-level security at the database level: what one organisation can see and change of another's rows through
 * withOrg, withUser and the package's own transactions, with a sample tenant table created by the test.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createAuditWriter } from '../src/audit-writer.ts'
import { createDb } from '../src/connect.ts'
import { internals } from '../src/internal.ts'
import { createJobQueue } from '../src/jobs.ts'
import { ORG_A, ORG_B, twoOrgFixture } from '../src/testing.ts'
import { sqlStateOf, testDb } from './helpers.ts'

let t: Awaited<ReturnType<typeof testDb>>
const USER = '00000000-0000-7000-8000-0000000000c1'
const A_NOTE = '00000000-0000-7000-8000-00000000a001'
const B_NOTE = '00000000-0000-7000-8000-00000000b001'

beforeAll(async () => {
  t = await testDb()
  await twoOrgFixture(t.db)
  // The sample tenant table, created by the admin user like a migration (default privileges give nexgile_app its grants).
  await t.admin.unsafe(`
    create table notes (id uuid primary key, org_id uuid not null references organizations(id), body text not null);
    create index notes_org_id_idx on notes (org_id);
    alter table notes enable row level security;
    alter table notes force row level security;
    create policy org_isolation on notes
      using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);`)
  await t.db.withOrg(ORG_A.id, (tx) => tx.sql`insert into notes (id, org_id, body) values (${A_NOTE}, ${ORG_A.id}, 'a secret')`)
  await t.db.withOrg(ORG_B.id, (tx) => tx.sql`insert into notes (id, org_id, body) values (${B_NOTE}, ${ORG_B.id}, 'b note')`)
})
afterAll(async () => {
  await t?.drop()
})

describe('guard: the harness never runs tenant queries as a superuser', () => {
  test('inside withOrg the role is nexgile_app, not a superuser and without BYPASSRLS', async () => {
    const [row] = await t.db.withOrg(ORG_A.id, (tx) => tx.sql`select current_user as name, rolsuper, rolbypassrls from pg_roles where rolname = current_user`)
    expect(row).toEqual({ name: 'nexgile_app', rolsuper: false, rolbypassrls: false })
  })

  test('the admin user of TEST_DATABASE_URL is a superuser (which is why the harness switches)', async () => {
    const [row] = await t.admin`select rolsuper from pg_roles where rolname = current_user`
    expect(row.rolsuper).toBe(true)
  })

  test('withUser and the package transactions run as nexgile_app too', async () => {
    const [u] = await t.db.withUser(USER, (tx) => tx.sql`select current_user as name`)
    const [i] = await internals(t.db).appTx('test.internal', (tx) => tx.sql`select current_user as name`)
    expect([u.name, i.name]).toEqual(['nexgile_app', 'nexgile_app'])
  })
})

describe('tenant table', () => {
  test('org B cannot select org A rows', async () => {
    const rows = await t.db.withOrg(ORG_B.id, (tx) => tx.sql`select id, org_id from notes`)
    expect(rows).toEqual([{ id: B_NOTE, org_id: ORG_B.id }])
    const byId = await t.db.withOrg(ORG_B.id, (tx) => tx.sql`select * from notes where id = ${A_NOTE}`)
    expect(byId).toEqual([])
  })

  test('org B cannot update or delete org A rows (they are invisible: 0 rows)', async () => {
    const updated = await t.db.withOrg(ORG_B.id, (tx) => tx.sql`update notes set body = 'stolen' where id = ${A_NOTE}`)
    expect(updated.count).toBe(0)
    const deleted = await t.db.withOrg(ORG_B.id, (tx) => tx.sql`delete from notes where org_id = ${ORG_A.id}`)
    expect(deleted.count).toBe(0)
    const [a] = await t.admin`select body from notes where id = ${A_NOTE}`
    expect(a.body).toBe('a secret')
  })

  test('org B cannot insert a row with org A id: RLS violation', async () => {
    const state = await sqlStateOf(t.db.withOrg(ORG_B.id, (tx) => tx.sql`insert into notes (id, org_id, body) values (${Bun.randomUUIDv7()}, ${ORG_A.id}, 'planted')`))
    expect(state).toBe('42501')
    const err = await t.db.withOrg(ORG_B.id, (tx) => tx.sql`insert into notes (id, org_id, body) values (${Bun.randomUUIDv7()}, ${ORG_A.id}, 'x')`).catch((e: Error) => e)
    expect((err as Error).message).toContain('new row violates row-level security policy for table "notes"')
  })

  test('org B cannot move its own row to org A: RLS violation', async () => {
    expect(await sqlStateOf(t.db.withOrg(ORG_B.id, (tx) => tx.sql`update notes set org_id = ${ORG_A.id} where id = ${B_NOTE}`))).toBe('42501')
    const [b] = await t.admin`select org_id from notes where id = ${B_NOTE}`
    expect(b.org_id).toBe(ORG_B.id)
  })

  test('without app.org_id no tenant rows are visible', async () => {
    expect(await internals(t.db).appTx('test.no_org', (tx) => tx.sql`select * from notes`)).toEqual([])
    expect(await t.db.withUser(USER, (tx) => tx.sql`select * from notes`)).toEqual([])
  })

  test('withUser cannot insert tenant rows', async () => {
    expect(await sqlStateOf(t.db.withUser(USER, (tx) => tx.sql`insert into notes (id, org_id, body) values (${Bun.randomUUIDv7()}, ${ORG_A.id}, 'x')`))).toBe('42501')
  })

  test('app.org_id does not outlive its transaction on a pooled connection', async () => {
    const one = await createDb({ url: t.url, env: 'test', poolMax: 1 })
    try {
      expect(await one.withOrg(ORG_A.id, (tx) => tx.sql`select count(*)::int as n from notes`)).toEqual([{ n: 1 }])
      const [after] = await internals(one).appTx('test.after', (tx) => tx.sql`select current_setting('app.org_id', true) as org, count(*)::int as n from notes group by 1`.then((r) => (r.length ? r : [{ org: '', n: 0 }])))
      expect(after.n).toBe(0)
      expect(after.org ?? '').toBe('')
      expect(await one.withOrg(ORG_B.id, (tx) => tx.sql`select org_id from notes`)).toEqual([{ org_id: ORG_B.id }])
    } finally {
      await one.close()
    }
  })

  test('a failed transaction is rolled back whole', async () => {
    const id = Bun.randomUUIDv7()
    await t.db
      .withOrg(ORG_A.id, async (tx) => {
        await tx.sql`insert into notes (id, org_id, body) values (${id}, ${ORG_A.id}, 'half')`
        throw new Error('handler failed')
      })
      .catch(() => {})
    expect((await t.admin`select * from notes where id = ${id}`) as unknown).toEqual([])
  })

  test('orgId and userId must be UUIDs (a value is never used as SQL)', async () => {
    expect(() => t.db.withOrg("' or 1=1 --", async () => 1)).toThrow('orgId must be a UUID')
    expect(() => t.db.withOrg(ORG_A.id, async () => 1, { userId: 'nope' })).toThrow('userId must be a UUID')
    expect(() => t.db.withUser('', async () => 1)).toThrow('userId must be a UUID')
  })

  test('withOrg can pass the user id for later policies', async () => {
    const [row] = await t.db.withOrg(ORG_A.id, (tx) => tx.sql`select current_setting('app.org_id', true) as org, current_setting('app.user_id', true) as usr`, { userId: USER })
    expect(row).toEqual({ org: ORG_A.id, usr: USER })
  })
})

describe('base tables', () => {
  beforeAll(async () => {
    const audit = createAuditWriter(t.db)
    const jobs = createJobQueue(t.db)
    for (const org of [ORG_A.id, ORG_B.id]) {
      await audit.record({ orgId: org, actorType: 'user', actorId: 'u1', action: 'note.create', outcome: 'success' })
      await jobs.enqueue({ kind: 'test.echo', payload: { n: 1 }, orgId: org })
    }
    await audit.record({ actorType: 'system', action: 'platform.start', outcome: 'success' })
    await jobs.enqueue({ kind: 'test.platform', payload: {} })
  })

  test('inside withOrg(B) organizations shows only B', async () => {
    expect(await t.db.withOrg(ORG_B.id, (tx) => tx.sql`select id, slug from organizations`)).toEqual([{ id: ORG_B.id, slug: 'test-b' }])
  })

  test('withOrg(B) cannot rename A or create another organisation', async () => {
    expect((await t.db.withOrg(ORG_B.id, (tx) => tx.sql`update organizations set name = 'x' where id = ${ORG_A.id}`)).count).toBe(0)
    expect(await sqlStateOf(t.db.withOrg(ORG_B.id, (tx) => tx.sql`insert into organizations (id, slug, name) values (${Bun.randomUUIDv7()}, 'evil', 'Evil')`))).toBe('42501')
  })

  test('inside withOrg(B) audit_events and jobs show only rows with B org_id (never platform rows)', async () => {
    const audit = await t.db.withOrg(ORG_B.id, (tx) => tx.sql`select org_id from audit_events`)
    expect(audit.length).toBeGreaterThan(0)
    expect(audit.every((r) => r.org_id === ORG_B.id)).toBe(true)
    const jobs = await t.db.withOrg(ORG_B.id, (tx) => tx.sql`select org_id from jobs`)
    expect(jobs).toEqual([{ org_id: ORG_B.id }])
    // the platform rows exist (seen by the system connection)
    const [platform] = await t.admin`select (select count(*)::int from audit_events where org_id is null) as audit, (select count(*)::int from jobs where org_id is null) as jobs`
    expect(platform.audit).toBeGreaterThan(0)
    expect(platform.jobs).toBe(1)
  })

  test('platform rows are invisible to the app without an organisation too', async () => {
    expect(await internals(t.db).appTx('test.platform_rows', (tx) => tx.sql`select * from audit_events`)).toEqual([])
    expect(await t.db.withUser(USER, (tx) => tx.sql`select * from jobs`)).toEqual([])
  })

  test('an audit_events insert with A org_id inside withOrg(B) fails with an RLS violation', async () => {
    const state = await sqlStateOf(
      t.db.withOrg(ORG_B.id, (tx) => tx.sql`insert into audit_events (id, org_id, actor_type, action, outcome) values (${Bun.randomUUIDv7()}, ${ORG_A.id}, 'user', 'note.create', 'success')`),
    )
    expect(state).toBe('42501')
  })

  test('a platform row (null org_id) cannot be inserted inside withOrg', async () => {
    const state = await sqlStateOf(
      t.db.withOrg(ORG_B.id, (tx) => tx.sql`insert into audit_events (id, org_id, actor_type, action, outcome) values (${Bun.randomUUIDv7()}, ${null}, 'system', 'platform.fake', 'success')`),
    )
    expect(state).toBe('42501')
    expect(await sqlStateOf(t.db.withOrg(ORG_B.id, (tx) => tx.sql`insert into jobs (id, org_id, kind, payload) values (${Bun.randomUUIDv7()}, ${null}, 'x.y', '{}')`))).toBe('42501')
  })

  test('audit_events is insert-only for the app, even for its own rows', async () => {
    expect(await sqlStateOf(t.db.withOrg(ORG_B.id, (tx) => tx.sql`update audit_events set action = 'note.forged'`))).toBe('42501')
    expect(await sqlStateOf(t.db.withOrg(ORG_B.id, (tx) => tx.sql`delete from audit_events`))).toBe('42501')
  })

  test('system() sees every organisation (BYPASSRLS) and is limited to named tasks', async () => {
    const rows = await t.db.system('jobs.claim', (tx) => tx.sql`select count(distinct coalesce(org_id::text, 'platform'))::int as n from jobs`)
    expect(rows[0].n).toBe(3)
    expect(() => t.db.system('anything' as never, async () => 1)).toThrow('unknown system task')
  })
})
