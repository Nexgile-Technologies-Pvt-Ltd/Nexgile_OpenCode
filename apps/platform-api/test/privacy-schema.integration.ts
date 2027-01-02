/**
 * OPS-07: the schema keeps the deletion job's promises, walked from the catalogue of a freshly migrated database, so a
 * table or column a later migration adds is checked without anyone remembering to:
 * - every table with an `org_id` goes when its organisation's row does (a cascading foreign key to `organizations`, or
 *   to a table that goes with it such as `workspaces`, on its org_id or on columns that are never null);
 * - every foreign key to `users`, `organizations` and `workspaces` cascades or sets null (a set-null column can be
 *   null), except `workspaces.owner_user_id`, which the job empties itself first (a person's workspaces are deleted
 *   or handed over, never left without an owner);
 * - what goes with an organisation is found by an index: a statement has 15 seconds, and without an index the time grows with the square of
 *   the rows (#1717);
 * - the audit log's guard lets a recent row be deleted only by the transaction erasing that row's organisation.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { platformTestDb, type PlatformTestDb } from './helpers/platform-db.ts'

let t: PlatformTestDb

beforeAll(async () => {
  t = await platformTestDb()
})
afterAll(async () => {
  await t?.drop()
})

interface ForeignKey {
  table: string
  name: string
  columns: string[]
  ref_table: string
  on_delete: 'a' | 'r' | 'c' | 'n' | 'd'
  nullable: boolean[]
}

async function foreignKeys(): Promise<ForeignKey[]> {
  const rows = (await t.admin`
    select c.conrelid::regclass::text as table, c.conname as name, c.confrelid::regclass::text as ref_table, c.confdeltype as on_delete,
      array(select a.attname::text from unnest(c.conkey) with ordinality k(n, i) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n order by k.i) as columns,
      array(select not a.attnotnull from unnest(c.conkey) with ordinality k(n, i) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n order by k.i) as nullable
    from pg_constraint c join pg_class r on r.oid = c.conrelid join pg_namespace s on s.oid = r.relnamespace
    where c.contype = 'f' and s.nspname = 'public' and not r.relispartition
    order by 1, 2`) as ForeignKey[]
  return rows
}

async function tablesWithOrgId(): Promise<string[]> {
  const rows = (await t.admin`
    select c.relname::text as table from pg_class c join pg_namespace s on s.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid
    where s.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition and a.attname = 'org_id' and not a.attisdropped
    order by 1`) as Array<{ table: string }>
  return rows.map((r) => r.table)
}

/**
 * References without an index of their own, each with why the deletion can afford to read all rows of the organisation in `table` for each
 * row of the table it names: that one has few.
 */
const FEW: Readonly<Record<string, string>> = {
  spec_projects: 'an organisation has some hundred projects',
  spec_project_repositories: 'a project has a few repositories',
  repositories: 'an organisation has some hundred repositories',
  design_standard_rules: 'an organisation has a few hundred rules',
  knowledge_connections: 'an organisation has a few connections',
  knowledge_labels: 'an organisation has a few labels',
  relays: 'an organisation has a few relays',
  feature_retirements: 'a project retires some features once',
  parity_plans: 'a project has a plan or two',
  publish_targets: 'a project publishes to a few places',
  question_sets: 'a project asks some hundred times',
  tracker_projects: 'a project copies a few projects of trackers',
  studio_runtimes: 'an organisation has 200 Runtimes at most',
  studio_signing_keys: 'an organisation has a new key once in a while',
}
/** The same where the table with the reference has few rows, whatever it names. */
const SHORT_LIVED: Readonly<Record<string, string>> = {
  automation_debounce: 'a row waits for minutes',
  company_map_gates: 'an organisation has one row',
  source_sign_ins: 'a sign-in is open for minutes',
}

describe('the schema walk', () => {
  test('every table with an org_id goes with its organisation', async () => {
    const fks = await foreignKeys()
    const covered = new Set(['organizations'])
    // A table is covered when a cascading key points at a covered table and is never null: repeated to a fixed point. Only its org_id may be null (a row without one is a platform row, such as
    // a platform job). A key with another column that is empty holds nothing in PostgreSQL, also when its org_id is there: a page over the company map has no connection that takes it along.
    const carries = (fk: ForeignKey) => fk.columns.every((column, at) => column === 'org_id' || !fk.nullable[at])
    for (let changed = true; changed; ) {
      changed = false
      for (const fk of fks) {
        if (covered.has(fk.table) || fk.on_delete !== 'c' || !carries(fk) || !covered.has(fk.ref_table)) continue
        covered.add(fk.table)
        changed = true
      }
    }
    const tables = await tablesWithOrgId()
    expect(tables.length).toBeGreaterThan(40)
    // identity_names stays on purpose (MCH-13, ADR 0053): the name of an organisation in the rules of its cloud is never given to another one, also after it is gone
    expect(tables.filter((table) => !covered.has(table))).toEqual(['identity_names'])
    // The audit log too: its guard (below) lets the cascade through only while the organisation is being erased.
    expect(covered.has('audit_events')).toBe(true)
  })

  test('what names a row that goes with an organisation is found by an index, or the reason why not stands here', async () => {
    const fks = await foreignKeys()
    const goes = new Set(['organizations'])
    for (let before = 0; before !== goes.size; ) {
      before = goes.size
      for (const fk of fks) if (fk.on_delete === 'c' && goes.has(fk.ref_table)) goes.add(fk.table)
    }
    // An index helps when it holds every row with a value, and begins with a column of the reference that says more than the organisation
    const indexes = (await t.admin`
      select i.indrelid::regclass::text as table, coalesce(pg_get_expr(i.indpred, i.indrelid), '') as only,
        array(select coalesce(a.attname::text, '') from unnest(i.indkey::int2[]) with ordinality k(n, at) left join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.n order by k.at) as columns
      from pg_index i join pg_class c on c.oid = i.indrelid join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and i.indisvalid`) as Array<{ table: string; only: string; columns: string[] }>
    const helps = (fk: ForeignKey) => indexes.some((index) => {
      const [first, second] = index.columns
      return index.table === fk.table && (index.only === '' || fk.columns.some((column) => index.only === `(${column} IS NOT NULL)`))
        // what hangs on the one row that an organisation has there (the company map) is found by the organisation alone
        && (fk.columns.join() === 'org_id' ? first === 'org_id' : fk.columns.includes((first === 'org_id' ? second : first) ?? ''))
    })
    const inside = fks.filter((fk) => goes.has(fk.ref_table) && fk.ref_table !== 'organizations')
    expect(inside.length).toBeGreaterThan(300)
    const without = inside.filter((fk) => !helps(fk))
    expect(without.filter((fk) => !(fk.ref_table in FEW) && !(fk.table in SHORT_LIVED)).map((fk) => `${fk.table}(${fk.columns.join(', ')}) -> ${fk.ref_table}`)).toEqual([])
    // A reason that nothing needs any more goes
    expect(Object.keys(FEW).filter((table) => !without.some((fk) => fk.ref_table === table))).toEqual([])
    expect(Object.keys(SHORT_LIVED).filter((table) => !without.some((fk) => fk.table === table))).toEqual([])
  })

  test('every foreign key to users, organizations and workspaces cascades or sets a nullable column to null', async () => {
    const fks = (await foreignKeys()).filter((fk) => ['users', 'organizations', 'workspaces'].includes(fk.ref_table))
    expect(fks.length).toBeGreaterThan(50)
    const wrong = fks
      .filter((fk) => !(fk.table === 'workspaces' && fk.columns.join() === 'owner_user_id'))
      .filter((fk) => !(fk.on_delete === 'c' || (fk.on_delete === 'n' && fk.nullable.every(Boolean))))
      .map((fk) => `${fk.table}(${fk.columns.join(', ')}) -> ${fk.ref_table}: ${fk.on_delete}`)
    expect(wrong).toEqual([])
    // The one exception is still what the job expects: no action, so a person with workspaces cannot be deleted by accident.
    expect(fks.filter((fk) => fk.table === 'workspaces' && fk.columns.join() === 'owner_user_id').map((fk) => fk.on_delete)).toEqual(['a'])
  })

  test("the audit log's guard deletes a recent row only in the transaction erasing that row's organisation", async () => {
    const [a, b] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    for (const id of [a, b]) await t.admin`insert into organizations (id, slug, name) values (${id}, ${`schema-${id}`}, 'Schema walk')`
    const row = Bun.randomUUIDv7()
    await t.admin`insert into audit_events (id, org_id, actor_type, action, outcome) values (${row}, ${a}, 'system', 'org.created', 'success')`
    const refused = async (setting: string | null) =>
      t.admin
        .begin(async (sql) => {
          if (setting !== null) await sql`select set_config('app.erase_org_id', ${setting}, true)`
          await sql`delete from audit_events where id = ${row}`
        })
        .then(
          () => null,
          (e: Error) => e.message,
        )
    const refusedOutside = async (id: string) =>
      Promise.resolve(t.admin`delete from audit_events where id = ${id}`).then(
        () => null,
        (e: Error) => e.message,
      )
    expect(await refused(null)).toContain('rows younger than 90 days cannot be deleted')
    expect(await refused(b)).toContain('rows younger than 90 days cannot be deleted')
    expect(await refused('')).toContain('rows younger than 90 days cannot be deleted')
    expect(await refused(a)).toBeNull()
    expect((await t.admin`select count(*)::int as n from audit_events where id = ${row}`)[0].n).toBe(0)
    // The setting ends with its transaction.
    const next = Bun.randomUUIDv7()
    await t.admin`insert into audit_events (id, org_id, actor_type, action, outcome) values (${next}, ${a}, 'system', 'org.created', 'success')`
    expect(await t.admin.begin(async (sql) => (await sql`select current_setting('app.erase_org_id', true) as v`)[0].v)).toBeOneOf([null, ''])
    expect(await refusedOutside(next)).toContain('rows younger than 90 days cannot be deleted')
  })
})
