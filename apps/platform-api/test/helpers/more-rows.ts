/**
 * Makes an organisation of a test larger: every table that has rows of it gets more of them, as copies with ids of their own. So a list, a tree or a page that was tried with one or two things
 * can be tried with many, in every table there is and without knowing any.
 *
 * Every second copy hangs on the same parent as its original: a project gets many documents, and a document many comments. The others hang on copies of their parents. A table whose rules take
 * no copy stays as it is, so this is for how much work something makes, and not for what it says.
 */
import type { SQL } from 'bun'

interface Column {
  name: string
  n: number
  type: string
}

/** Written by the service itself, and for all organisations. */
const NOT = /^(_|schema_|feature_flags$|legal_|migrations|platform_|jobs$|outbox)/

const isText = (c: Column) => c.type === 'text' || c.type === 'citext'
const isParent = (c: Column) => c.type === 'uuid' && c.name !== 'org_id'

/** What has to differ for a copy to have a place in every unique index, when its parents stay. */
function differs(uniques: readonly Column[][], keepsParents: boolean): Set<string> {
  const out = new Set<string>()
  for (const columns of uniques) {
    if (columns.some((c) => out.has(c.name))) continue
    if (!keepsParents && columns.some(isParent)) continue
    const pick = columns.find((c) => c.name === 'id') ?? columns.find(isText) ?? columns.find((c) => /^int|numeric/.test(c.type)) ?? columns.find((c) => c.type === 'bytea') ?? columns.findLast(isParent) ??
      columns.find((c) => /^date|^timestamp/.test(c.type))
    if (pick) out.add(pick.name)
  }
  return out
}

function copied(c: Column, table: string, changed: ReadonlySet<string>, keepsParents: boolean): string {
  const own = `t."${c.name}"`
  if (isParent(c)) return keepsParents && !changed.has(c.name) ? own : `test_rows.other(${own}, k)`
  if (!changed.has(c.name)) return own
  if (isText(c)) return `(case when ${own}::text ~ '^[0-9a-f]{64}$' then encode(sha256(convert_to(${own}::text || k, 'UTF8')), 'hex') when ${own}::text ~ '@' then k || '-' || ${own}::text else ${own}::text || '-' || k end)::${c.type}`
  if (c.type === 'bytea') return `sha256(${own} || k::text::bytea)`
  if (c.type === 'date') return `${own} - k`
  if (c.type.startsWith('timestamp')) return `${own} - k * interval '1 minute'`
  return `${own} + k * (select max("${c.name}") + 1 from "${table}")`
}

/** Every table of the organisation has about `rows` rows after it, if it had one. How many tables grew, and which took no copy. */
export async function moreRows(admin: SQL, orgId: string, rows: number): Promise<{ grown: number; refused: string[] }> {
  await admin.unsafe(`create schema if not exists test_rows;
    create or replace function test_rows.other(v uuid, k int) returns uuid language sql immutable parallel safe
      as $$ select case when v is null then null else (left(v::text, 24) || left(md5(v::text || k), 12))::uuid end $$`)
  const tables = (await admin`
    select c.oid::int as oid, c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
      and (c.relname = 'users' or exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'org_id' and not a.attisdropped)) order by 2`) as Array<{ oid: number; name: string }>
  const refused: string[] = []
  let grown = 0
  for (const { oid, name } of tables) {
    if (NOT.test(name)) continue
    const where = name === 'users' ? `t.id in (select user_id from memberships where org_id = '${orgId}')` : `t.org_id = '${orgId}'`
    const [{ count }] = (await admin.unsafe(`select count(*)::int as count from "${name}" t where ${where}`)) as [{ count: number }]
    const times = count === 0 ? 0 : Math.ceil(rows / count) - 1
    if (times < 1) continue
    const columns = (await admin`
      select a.attname as name, a.attnum::int as n, t.typname as type from pg_attribute a join pg_type t on t.oid = a.atttypid
      where a.attrelid = ${oid} and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''`) as Column[]
    const indexes = (await admin`select array_to_json(i.indkey::int[])::text as keys from pg_index i where i.indrelid = ${oid} and i.indisunique order by i.indisprimary desc`) as Array<{ keys: string }>
    const uniques = indexes.map(({ keys }) => (JSON.parse(keys) as number[]).flatMap((k) => columns.find((c) => c.n === k) ?? []))
    const copy = async (keepsParents: boolean, which: string): Promise<boolean> => {
      const changed = differs(uniques, keepsParents)
      const to = columns.map((c) => `"${c.name}"`).join(', ')
      const from = columns.map((c) => copied(c, name, changed, keepsParents)).join(', ')
      return admin
        .begin(async (tx) => {
          await tx.unsafe('set local session_replication_role = replica')
          await tx.unsafe(`insert into "${name}" (${to}) overriding system value select ${from} from "${name}" t cross join generate_series(1, ${times}) k where ${where} and ${which} on conflict do nothing`)
          return true
        })
        .catch(() => false)
    }
    // the users have the ids that the other tables name, so every copy of them is there
    const took = name === 'users' ? [await copy(false, 'true')] : [await copy(true, 'k % 2 = 0'), await copy(false, 'k % 2 = 1')]
    if (took.includes(true)) grown++
    else refused.push(name)
  }
  await admin.unsafe('analyze')
  return { grown, refused }
}
