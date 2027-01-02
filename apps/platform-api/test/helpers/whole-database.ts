/** Every row of an organisation, table by table, for the tests which say that something was taken back and nothing of it is left. */
import type { SQL } from 'bun'

/** Each table with an `org_id` and its rows as text, without the tables of `except` (the name, and why it may differ). */
export async function everyRowOf(admin: SQL, orgId: string, except: Readonly<Record<string, string>>): Promise<Map<string, string[]>> {
  const tables = (await admin`select c.table_name as name from information_schema.columns c join information_schema.tables t using (table_schema, table_name) where c.table_schema = 'public' and c.column_name = 'org_id' and t.table_type = 'BASE TABLE' order by 1`) as Array<{ name: string }>
  const out = new Map<string, string[]>()
  for (const { name } of tables) {
    if (name in except) continue
    const rows = (await admin.unsafe(`select to_jsonb(t)::text as row from "${name}" t where org_id = '${orgId}' order by 1`)) as Array<{ row: string }>
    out.set(name, rows.map((r) => r.row))
  }
  return out
}

/** The rows that are only in `after` (`+`) and only in `before` (`-`). */
export function rowsThatDiffer(before: Map<string, string[]>, after: Map<string, string[]>): string[] {
  return [...after].flatMap(([table, rows]) => {
    const was = new Set(before.get(table))
    const is = new Set(rows)
    return [...rows.filter((r) => !was.has(r)).map((r) => `+ ${table} ${r.slice(0, 700)}`), ...(before.get(table) ?? []).filter((r) => !is.has(r)).map((r) => `- ${table} ${r.slice(0, 700)}`)]
  })
}
