/**
 * An organisation or a project that has more than one statement can delete goes in parts (#1717): nothing of another one is touched, a stop in
 * the middle goes on where it was, and what the database does not let go by itself goes with the last statement.
 * Run by `bun run test:platform privacy/__tests__/in-parts`.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DbStatementTimeoutError, type Tx } from '@nexgile/db'
import { platformTestDb, type PlatformTestDb } from '../../../test/helpers/platform-db.ts'
import { purgeSpecs } from '../../specs/jobs.ts'
import { stepsFor, type DeletionStepContext } from '../deletion-job.ts'
import { deleteInParts, ROWS_IN_A_PART, tablesOf, type InTx } from '../in-parts.ts'

setDefaultTimeout(60_000)
const DAY = 86_400_000

let t: PlatformTestDb
let people: string[] = []
beforeAll(async () => {
  t = await platformTestDb({ statementTimeoutMs: 500 })
  people = ((await t.admin`insert into users (id) select gen_random_uuid() from generate_series(1, 8) i returning id`) as Array<{ id: string }>).map((row) => row.id)
}, 120_000)
afterAll(() => t?.drop(), 60_000)

let undo: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const back of undo.reverse()) await back()
  undo = []
})

let made = 0
async function organisation(): Promise<string> {
  const id = Bun.randomUUIDv7()
  await t.admin`insert into organizations (id, slug, name) values (${id}, ${`parts-${++made}`}, 'Parts')`
  return id
}

/** A project with `n` feedback items (each a duplicate of the one before), work items with a link and an event, and documents with a version. */
async function project(org: string, n: number, archivedDaysAgo: number | null = null): Promise<string> {
  const s = t.admin
  const id = Bun.randomUUIDv7()
  const archived = archivedDaysAgo === null ? null : new Date(Date.now() - archivedDaysAgo * DAY)
  await s.begin(async (tx) => {
    await tx`insert into spec_projects (id, org_id, key, name, visibility, archived_at) values (${id}, ${org}, ${`P${++made}`}, 'Parts', 'private', ${archived})`
    for (const [i, person] of people.entries()) await tx`insert into spec_project_members (org_id, project_id, user_id, role) values (${org}, ${id}, ${person}, ${i === 0 ? 'owner' : 'editor'})`
  })
  await s`insert into feedback_items (id, org_id, project_id, number, title, body, source, submitter) select gen_random_uuid(), ${org}, ${id}, i, 'Slow', 'It is slow.', 'web_form', '{"kind":"external"}' from generate_series(1, ${n}::int) i`
  await s`update feedback_items f set duplicate_of = b.id, status = 'duplicate' from feedback_items b where f.project_id = ${id} and b.project_id = ${id} and b.number = f.number - 1`
  await s`insert into work_items (id, org_id, project_id, number, title) select gen_random_uuid(), ${org}, ${id}, i, 'Item' from generate_series(1, ${n}::int) i`
  await s`insert into work_item_links (id, org_id, project_id, item_id, kind, ref, origin) select gen_random_uuid(), org_id, project_id, id, 'external', '{"url":"https://example.test/1"}', 'manual' from work_items where project_id = ${id}`
  await s`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes) select gen_random_uuid(), ${org}, ${id}, 'steering', 'doc-' || i, 'Doc', 'x', ${'a'.repeat(64)}, 1 from generate_series(1, ${n}::int) i`
  return id
}
const TABLES = ['feedback_items', 'work_items', 'work_item_links', 'spec_documents'] as const
const rowsOf = async (column: 'org_id' | 'project_id', id: string): Promise<number[]> =>
  Promise.all(TABLES.map(async (table) => (await t.admin`select count(*)::int as n from ${t.admin(table)} where ${t.admin(column)} = ${id}`)[0].n as number))
const isThere = async (table: 'organizations' | 'spec_projects', id: string) => (await t.admin`select 1 from ${t.admin(table)} where id = ${id}`).length === 1

/** Transactions as the deletion job opens them; `each` runs at the beginning of each one, with its number. */
const asSystem = (each: (n: number) => void = () => {}): InTx<Tx> => {
  let n = 0
  return (fn) => t.db.system('privacy.deletion', (tx) => (each(++n), fn(tx)))
}
const deleteOrg = (org: string) => async (tx: Tx) => (await tx.named('test.delete_org')`delete from organizations where id = ${org} returning id`).length

/** From now on a row of `table` goes only if `body` lets it. */
async function onDelete(table: string, body: string): Promise<void> {
  const name = `test_${table}_${++made}`
  await t.admin.unsafe(`create function ${name}() returns trigger language plpgsql as $$ begin ${body} return old; end $$; create trigger ${name} before delete on ${table} for each row execute function ${name}()`)
  undo.push(() => t.admin.unsafe(`drop function ${name}() cascade`))
}

/** They have an org_id that no foreign key holds, so they go along with their workspace. */
const WITH_THEIR_WORKSPACE = ['cowork_task_queues', 'cowork_tasks', 'person_source_places', 'runner_instances', 'workspace_access', 'workspace_repositories']
/** Stays when its organisation goes: nobody else may ever get the name in the rules of a customer's cloud (docs/adr/0053). */
const STAYS = ['identity_names']

describe('the tables', () => {
  test('all with an org_id are there for an organisation, each once and after those that go with it', async () => {
    const { org, inProject } = await t.db.system('privacy.deletion', async (tx) => ({ org: await tablesOf(tx, {}), inProject: await tablesOf(tx, { projectId: 'any' }) }))
    const withOrg = (await t.admin`
      select c.relname::text as name from pg_class c join pg_attribute a on a.attrelid = c.oid
      where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attname = 'org_id' and not a.attisdropped`) as Array<{ name: string }>
    expect([...org].sort()).toEqual(withOrg.map((row) => row.name).filter((name) => ![...WITH_THEIR_WORKSPACE, ...STAYS].includes(name)).sort())
    expect(new Set(inProject).size).toBe(inProject.length)
    expect(inProject.length).toBeGreaterThan(150)
    const going = (await t.admin`
      select c.conrelid::regclass::text as child, c.confrelid::regclass::text as parent from pg_constraint c where c.contype = 'f' and c.confdeltype = 'c' and c.conrelid <> c.confrelid`) as Array<{ child: string; parent: string }>
    for (const order of [org, inProject]) {
      const at = new Map(order.map((table, i) => [table, i]))
      expect(going.filter((r) => at.has(r.child) && at.has(r.parent) && at.get(r.child)! > at.get(r.parent)!)).toEqual([])
    }
  })

  test('the two roles of the service may run the functions, and nobody else', async () => {
    const may = (await t.admin`
      select p.proname as name, r.rolname as role from pg_proc p cross join pg_roles r
      where p.proname in ('tables_with_more_rows', 'delete_rows_in_part') and r.rolname like 'nexgile%' and not r.rolsuper and has_function_privilege(r.oid, p.oid, 'execute') order by 1, 2`) as Array<{ name: string; role: string }>
    expect([...new Set(may.map((r) => r.role))].filter((role) => role !== 'nexgile_migrator')).toEqual(expect.arrayContaining(['nexgile_app', 'nexgile_system']))
    // they have the rights of whoever calls them: one organisation cannot empty another
    const [mine, other] = [await organisation(), await organisation()]
    await project(other, 3)
    const gone = await t.db.withOrg(mine, async (tx) => (await tx.named('test.other')<{ gone: number }>`select delete_rows_in_part('work_items', ${other}, null, 10) as gone`)[0]!.gone)
    expect(gone).toBe(0)
    expect(await rowsOf('org_id', other)).toEqual([3, 3, 3, 3])
  })
})

describe('an organisation', () => {
  test('goes in parts, goes on after a stop where it was, and nothing of another one is touched', async () => {
    const [org, other] = [await organisation(), await organisation()]
    await project(org, 35)
    await project(org, 4)
    await project(other, 35)

    // the process stops in the sixth transaction: the first one looks, and each of the others takes ten rows at most
    const stop = asSystem((n) => {
      if (n === 6) throw new Error('stopped')
    })
    expect(await deleteInParts(stop, { orgId: org }, deleteOrg(org), 10).catch((err: Error) => err.message)).toBe('stopped')
    const left = (await rowsOf('org_id', org)).reduce((a, b) => a + b)
    expect(left).toBeLessThan(39 * 4)
    expect(left).toBeGreaterThanOrEqual(39 * 4 - 40)
    expect(await isThere('organizations', org)).toBe(true)

    let transactions = 0
    expect(await deleteInParts(asSystem((n) => (transactions = n)), { orgId: org }, deleteOrg(org), 10)).toBe(1)
    expect(transactions).toBeGreaterThan(10)
    expect(await rowsOf('org_id', org)).toEqual([0, 0, 0, 0])
    expect(await isThere('organizations', org)).toBe(false)
    expect(await rowsOf('org_id', other)).toEqual([35, 35, 35, 35])
    // once more, as after a stop right before the result was written down
    expect(await deleteInParts(asSystem(), { orgId: org }, deleteOrg(org), 10)).toBe(0)
  })

  test('one with little goes in a single statement, as before', async () => {
    const org = await organisation()
    await project(org, 10)
    let transactions = 0
    expect(await deleteInParts(asSystem((n) => (transactions = n)), { orgId: org }, deleteOrg(org), 10)).toBe(1)
    expect(transactions).toBe(2)
  })

  test('rows that take long go in smaller parts, also when they are few', async () => {
    // 60 rows take 1.2 seconds, and a statement has half a second here
    await onDelete('work_items', 'perform pg_sleep(0.02);')
    const org = await organisation()
    await project(org, 60)
    // 60 are fewer than a part has, so the last statement is tried first
    expect(await t.db.system('privacy.deletion', deleteOrg(org)).catch((err: unknown) => err)).toBeInstanceOf(DbStatementTimeoutError)
    expect(await deleteInParts(asSystem(), { orgId: org }, deleteOrg(org), 1_000)).toBe(1)
    expect(await rowsOf('org_id', org)).toEqual([0, 0, 0, 0])
  })

  test('a row that takes too long by itself ends with the error, and the rest is gone already', async () => {
    await onDelete('work_items', "if old.number = 7 then perform pg_sleep(2); end if;")
    const org = await organisation()
    await project(org, 12)
    expect(await deleteInParts(asSystem(), { orgId: org }, deleteOrg(org), 5).catch((err: unknown) => err)).toBeInstanceOf(DbStatementTimeoutError)
    const [feedback, items] = await rowsOf('org_id', org)
    expect(feedback).toBe(0)
    expect(items).toBeLessThan(12)
    expect(await isThere('organizations', org)).toBe(true)
  })

  test('what the database keeps while the organisation is there goes with the last statement', async () => {
    await onDelete('feedback_items', "if exists (select 1 from organizations where id = old.org_id) then raise exception 'kept' using errcode = 'check_violation'; end if;")
    const org = await organisation()
    await project(org, 25)
    expect(await deleteInParts(asSystem(), { orgId: org }, deleteOrg(org), 10)).toBe(1)
    expect(await rowsOf('org_id', org)).toEqual([0, 0, 0, 0])
  })

  test('the step of the deletion job: not once somebody restored it, and the audit log goes whole at the end', async () => {
    const run = (org: string) => stepsFor('org').find((step) => step.name === 'rows')!.run({ request: { subjectType: 'org', subjectId: org, subjectOrgId: org }, deps: { db: t.db } } as unknown as DeletionStepContext)
    const [org, other] = [await organisation(), await organisation()]
    const n = ROWS_IN_A_PART + 200
    await project(org, n)
    await project(other, 5)
    for (const id of [org, other]) await t.admin`insert into audit_events (id, org_id, actor_type, action, outcome, chain_id) select gen_random_uuid(), ${id}, 'system', 'org.updated', 'success', ${id} from generate_series(1, ${n}::int)`
    expect(await run(org).then(() => null, (err: Error) => err.message)).toContain('the organisation is not deleted')
    expect(await rowsOf('org_id', org)).toEqual([n, n, n, n])

    await t.admin`update organizations set deleted_at = now() where id = ${org}`
    // the audit log is there until the last statement: its chain is checked meanwhile
    await onDelete('audit_events', 'if exists (select 1 from work_items where org_id = old.org_id limit 1) then raise exception $x$ too early $x$; end if;')
    expect(await run(org)).toEqual({ organizations: 1, audit_rows: n, chain_heads: 0, anchors: 0 })
    expect(await rowsOf('org_id', org)).toEqual([0, 0, 0, 0])
    expect((await t.admin`select count(*)::int as n from audit_events where org_id = ${org}`)[0].n).toBe(0)
    expect(await rowsOf('org_id', other)).toEqual([5, 5, 5, 5])
    expect((await t.admin`select count(*)::int as n from audit_events where org_id = ${other}`)[0].n).toBe(n)
  })
})

describe('the daily purge of projects, specs and documents', () => {
  test('a project with a lot goes in parts; a live one beside it and one that was archived lately keep all they have', async () => {
    const org = await organisation()
    const [large, small, lately, live] = [await project(org, 35, 31), await project(org, 2, 40), await project(org, 35, 29), await project(org, 35)]
    expect(await purgeSpecs(t.db, Date.now(), { rows: 10 })).toEqual({ specs: 0, projects: 2, documents: 0, kept: 0, failed: [] })
    for (const id of [large, small]) expect([await isThere('spec_projects', id), await rowsOf('project_id', id)]).toEqual([false, [0, 0, 0, 0]])
    for (const id of [lately, live]) expect([await isThere('spec_projects', id), await rowsOf('project_id', id)]).toEqual([true, [35, 35, 35, 35]])
  })

  test('one that comes back in the middle keeps what it still has', async () => {
    const org = await organisation()
    const id = await project(org, 35, 31)
    // the operator sets it back by hand: nobody else can after its date
    await t.admin.unsafe(`create function test_back() returns trigger language plpgsql as $$ begin update spec_projects set archived_at = null where id = old.project_id; return null; end $$; create trigger test_back after delete on feedback_items for each row execute function test_back()`)
    undo.push(() => t.admin.unsafe('drop function test_back() cascade'))
    expect(await purgeSpecs(t.db, Date.now(), { rows: 10 })).toMatchObject({ projects: 0, failed: [] })
    expect(await isThere('spec_projects', id)).toBe(true)
    expect((await rowsOf('project_id', id))[0]).toBe(25)
  })

  test('one that cannot be deleted keeps no other from it, and the next run tries it again', async () => {
    const [first, second] = [await organisation(), await organisation()]
    const bad = await project(first, 3, 60)
    const good = [await project(first, 3, 50), await project(second, 3, 45)]
    const live = await project(second, 0)
    const document = async (name: string) => {
      const id = Bun.randomUUIDv7()
      await t.admin`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, deleted_at) values (${id}, ${second}, ${live}, 'steering', ${name}, 'Doc', 'x', ${'a'.repeat(64)}, 1, ${new Date(Date.now() - 31 * DAY)})`
      return id
    }
    const documents = [await document('one'), await document('two'), await document('held'), await document('four'), await document('five')]
    const kept = `test_kept_${++made}`
    await t.admin.unsafe(`create function ${kept}() returns trigger language plpgsql as $$ begin if old.id::text = tg_argv[0] then raise exception 'not now'; end if; return old; end $$;
      create trigger ${kept} before delete on spec_projects for each row execute function ${kept}('${bad}'); create trigger ${kept} before delete on spec_documents for each row execute function ${kept}('${documents[2]}')`)
    const now = Date.now()
    const purged = await purgeSpecs(t.db, now)
    expect(purged).toMatchObject({ projects: 2, documents: 4 })
    expect(purged.failed.map(({ orgId, kind, id }) => ({ orgId, kind, id }))).toEqual([{ orgId: first, kind: 'project', id: bad }, { orgId: second, kind: 'document', id: documents[2]! }])
    for (const id of good) expect(await isThere('spec_projects', id)).toBe(false)

    await t.admin.unsafe(`drop function ${kept}() cascade`)
    expect(await purgeSpecs(t.db, now)).toEqual({ specs: 0, projects: 1, documents: 1, kept: 0, failed: [] })
  })
})
