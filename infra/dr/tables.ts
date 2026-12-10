/**
 * `infra/dr/tables.json`: every table of the platform database, whether a restored copy may hold none of its rows
 * (`optional`), and whether its row count is compared with the source's (`counts`, default true). `"counts": false`
 * marks a queue, cache or heartbeat table whose rows come and go on their own within minutes (`jobs` gains about 30 a
 * minute on an idle local stack), so a copy from another moment differs from the source without anything being lost. `verify-db.ts` checks a restore against it; `__tests__/tables-list.test.ts` checks it against
 * `packages/db/migrations/`, so a migration that adds a table fails until the table has a row here.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const TABLES_FILE = resolve(import.meta.dir, 'tables.json')
export const MIGRATIONS_DIR = resolve(import.meta.dir, '../../packages/db/migrations')

export type TablesList = Record<string, { optional: boolean; counts?: boolean }>

export function readTablesList(file = TABLES_FILE): TablesList {
  const data = JSON.parse(readFileSync(file, 'utf8')) as unknown
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${file} must hold an object`)
  for (const [name, entry] of Object.entries(data as Record<string, unknown>)) {
    if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`${file}: ${JSON.stringify(name)} is not a table name`)
    if (!entry || typeof entry !== 'object' || typeof (entry as { optional?: unknown }).optional !== 'boolean') {
      throw new Error(`${file}: ${name} needs { "optional": true | false }`)
    }
    const extra = Object.keys(entry).filter((k) => k !== 'optional' && k !== 'counts')
    if (extra.length > 0) throw new Error(`${file}: ${name} has unknown keys ${extra.join(', ')} (only "optional" and "counts")`)
    if ('counts' in entry && typeof (entry as { counts?: unknown }).counts !== 'boolean') throw new Error(`${file}: ${name}.counts must be true or false`)
  }
  return data as TablesList
}

/** SQL without comments and string literals, which may hold the words `create table`. */
function stripSql(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/\$([a-z_]*)\$[\s\S]*?\$\1\$/gi, ' ')
    .replace(/'(?:[^']|'')*'/g, "''")
}

const NAME = String.raw`(?:"?public"?\.)?"?([A-Za-z_][A-Za-z0-9_]*)"?`

/** Tables the migrations leave in the database: created (also unlogged or `if not exists`), and not dropped later. */
export function migrationTables(sqls: string[]): Set<string> {
  const tables = new Set<string>()
  const create = new RegExp(String.raw`\bcreate\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?${NAME}`, 'gi')
  const drop = new RegExp(String.raw`\bdrop\s+table\s+(?:if\s+exists\s+)?${NAME}`, 'gi')
  const rename = new RegExp(String.raw`\balter\s+table\s+(?:if\s+exists\s+)?${NAME}\s+rename\s+to\s+"?([A-Za-z_][A-Za-z0-9_]*)"?`, 'gi')
  for (const raw of sqls) {
    // In file order, statement by statement: a later file may drop or rename what an earlier one created
    for (const statement of stripSql(raw).split(';')) {
      for (const m of statement.matchAll(create)) tables.add(m[1]!.toLowerCase())
      for (const m of statement.matchAll(drop)) tables.delete(m[1]!.toLowerCase())
      for (const m of statement.matchAll(rename)) {
        if (tables.delete(m[1]!.toLowerCase())) tables.add(m[2]!.toLowerCase())
      }
    }
  }
  return tables
}

/** The migration files' text, in order. */
export function readMigrations(dir = MIGRATIONS_DIR): string[] {
  return readdirSync(dir)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort()
    .map((f) => readFileSync(join(dir, f), 'utf8'))
}

/** What is wrong with the list: tables the migrations make that it lacks, and rows for tables that no longer exist. */
export function tablesListProblems(list: TablesList, tables: Set<string>): string[] {
  const problems: string[] = []
  for (const t of [...tables].sort()) if (!(t in list)) problems.push(`${t} is created by a migration but is not in infra/dr/tables.json`)
  for (const t of Object.keys(list).sort()) if (!tables.has(t)) problems.push(`${t} is in infra/dr/tables.json but no migration creates it (or one drops it)`)
  return problems
}
