/**
 * The PostgreSQL part of docs/privacy/data-inventory.md against the migrations (OPS-07 step 1).
 *
 * `schemaFromMigrations` reads the `CREATE TABLE` and `ALTER TABLE … ADD COLUMN` statements of
 * `packages/db/migrations/*.sql` into table → columns; `inventoryFromMarkdown` reads the rows between
 * `<!-- postgres:start -->` and `<!-- postgres:end -->` (first cell the table, second cell its column group, every name
 * in backticks); `inventoryProblems` names each column the inventory leaves out, and each row that names a table or
 * column the migrations do not have. `withoutReason` names each table of which something that people wrote, or that is about
 * somebody, is in no export and the row does not say why (QAL-4). `scripts/__tests__/data-inventory.test.ts` runs them.
 *
 * `bun scripts/data-inventory.ts` prints the problems (exit 1 when there are any); `--schema` prints the schema.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const ROOT = resolve(import.meta.dir, '..')
export const MIGRATIONS_DIR = join(ROOT, 'packages', 'db', 'migrations')
export const INVENTORY = join(ROOT, 'docs', 'privacy', 'data-inventory.md')

export interface MigrationSource {
  name: string
  sql: string
}

/** Table name → its columns in the order they were added. */
export type Schema = Map<string, string[]>

/** Inventory table → columns it lists (with the line of each row, for messages). */
export type Inventory = Map<string, Map<string, number>>

const CONSTRAINT_WORDS = new Set(['constraint', 'primary', 'unique', 'foreign', 'check', 'exclude', 'like'])
const IDENT = String.raw`(?:"[^"]+"|[a-z_][a-z0-9_]*)`

export function readMigrations(dir = MIGRATIONS_DIR): MigrationSource[] {
  return readdirSync(dir)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort()
    .map((name) => ({ name, sql: readFileSync(join(dir, name), 'utf8') }))
}

/**
 * The SQL without comments, and with string literals and dollar-quoted bodies (which may hold `;`, `,` and `--`)
 * emptied, read left to right so a quote inside a comment or a comment marker inside a string is no problem.
 */
export function stripped(sql: string): string {
  let out = ''
  let i = 0
  while (i < sql.length) {
    const c = sql[i] as string
    const next = sql[i + 1]
    if (c === '-' && next === '-') {
      const end = sql.indexOf('\n', i)
      i = end < 0 ? sql.length : end
    } else if (c === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2)
      i = end < 0 ? sql.length : end + 2
      out += ' '
    } else if (c === "'") {
      let j = i + 1
      while (j < sql.length) {
        if (sql[j] === "'" && sql[j + 1] === "'") j += 2
        else if (sql[j] === "'") break
        else j++
      }
      out += "''"
      i = j + 1
    } else if (c === '$') {
      const tag = /^\$[a-z_]*\$/i.exec(sql.slice(i))
      if (!tag) {
        out += c
        i++
        continue
      }
      const end = sql.indexOf(tag[0], i + tag[0].length)
      out += "''"
      i = end < 0 ? sql.length : end + tag[0].length
    } else {
      out += c
      i++
    }
  }
  return out
}

/** Splits at the commas that are not inside parentheses. */
function topLevel(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '(') depth++
    else if (c === ')') depth--
    else if (c === ',' && depth === 0) {
      parts.push(text.slice(start, i))
      start = i + 1
    }
  }
  parts.push(text.slice(start))
  return parts.map((p) => p.trim()).filter(Boolean)
}

const unquote = (name: string) => (name.startsWith('"') ? name.slice(1, -1) : name).toLowerCase()
/** `public.users` → `users`. */
const tableName = (name: string) => unquote(name.split('.').pop() as string)

export function schemaFromMigrations(files: MigrationSource[]): Schema {
  const schema: Schema = new Map()
  for (const file of files) {
    for (const raw of stripped(file.sql).split(';')) {
      const statement = raw.trim().replace(/\s+/g, ' ')
      const create = new RegExp(String.raw`^create (?:unlogged )?table (?:if not exists )?(${IDENT}(?:\.${IDENT})?) ?\((.*)\)`, 'i').exec(statement)
      if (create) {
        const table = tableName(create[1] as string)
        const columns = schema.get(table) ?? []
        for (const element of topLevel(create[2] as string)) {
          const first = element.split(' ')[0] as string
          if (CONSTRAINT_WORDS.has(first.toLowerCase())) continue
          const column = unquote(first)
          if (!columns.includes(column)) columns.push(column)
        }
        schema.set(table, columns)
        continue
      }
      const alter = new RegExp(String.raw`^alter table (?:if exists )?(?:only )?(${IDENT}(?:\.${IDENT})?) (.*)$`, 'i').exec(statement)
      if (!alter) continue
      const table = tableName(alter[1] as string)
      for (const action of topLevel(alter[2] as string)) {
        const add = new RegExp(String.raw`^add column (?:if not exists )?(${IDENT})`, 'i').exec(action)
        if (!add) continue
        const columns = schema.get(table)
        if (!columns) throw new Error(`${file.name}: ADD COLUMN on ${table}, which no earlier migration creates`)
        const column = unquote(add[1] as string)
        if (!columns.includes(column)) columns.push(column)
      }
    }
  }
  return schema
}

const backticked = (cell: string) => [...cell.matchAll(/`([a-z_][a-z0-9_]*)`/g)].map((m) => m[1] as string)

export function inventoryFromMarkdown(markdown: string): Inventory {
  const lines = markdown.split('\n')
  const start = lines.findIndex((l) => l.trim() === '<!-- postgres:start -->')
  const end = lines.findIndex((l) => l.trim() === '<!-- postgres:end -->')
  if (start < 0 || end < start) throw new Error('data-inventory.md has no <!-- postgres:start --> … <!-- postgres:end --> section')
  const inventory: Inventory = new Map()
  let header = true
  for (let i = start + 1; i < end; i++) {
    const line = lines[i] as string
    if (!line.startsWith('|')) {
      header = true
      continue
    }
    const cells = line.slice(1, -1).split('|').map((c) => c.trim())
    // The header row and its rule.
    if (header) {
      if (/^-+$/.test((cells[0] ?? '').replace(/:/g, ''))) header = false
      continue
    }
    const [table] = backticked(cells[0] ?? '')
    if (!table) throw new Error(`data-inventory.md:${i + 1}: the first cell names no table in backticks`)
    const columns = inventory.get(table) ?? new Map<string, number>()
    for (const column of backticked(cells[1] ?? '')) columns.set(column, i + 1)
    inventory.set(table, columns)
  }
  return inventory
}

/** Every column the inventory leaves out, and every table or column it names that the migrations do not have. */
export function inventoryProblems(schema: Schema, inventory: Inventory): string[] {
  const problems: string[] = []
  for (const [table, columns] of schema) {
    const listed = inventory.get(table)
    if (!listed) {
      problems.push(`table ${table} is not in docs/privacy/data-inventory.md (columns ${columns.join(', ')})`)
      continue
    }
    for (const column of columns) if (!listed.has(column)) problems.push(`column ${table}.${column} is not in docs/privacy/data-inventory.md`)
  }
  for (const [table, columns] of inventory) {
    const real = schema.get(table)
    if (!real) {
      problems.push(`docs/privacy/data-inventory.md names table ${table}, which no migration creates`)
      continue
    }
    for (const [column, line] of columns) if (!real.includes(column)) problems.push(`docs/privacy/data-inventory.md:${line} names column ${table}.${column}, which no migration adds`)
  }
  return problems
}

/** "no: …" or "no (…)" with words in it; a dash or one word says nothing to whoever asks for their data. */
const REASON = /^no(?:: | \()\S+ \S.*/

/** The cells of each line of the PostgreSQL table. */
function postgresRows(markdown: string): string[][] {
  const section = markdown.slice(markdown.indexOf('<!-- postgres:start -->'), markdown.indexOf('<!-- postgres:end -->'))
  return section.split('\n').filter((line) => line.startsWith('| `')).map((line) => line.slice(1, -1).split('|').map((c) => c.trim()))
}

/** `table.column` of each column of which a line says that it is in this kind of export. A column can have a line for each kind of row. */
export function inExport(markdown: string, kind: 'org' | 'personal'): Set<string> {
  const rows = postgresRows(markdown).filter((cells) => new RegExp(`\\b${kind} export\\b`).test(cells[7] ?? ''))
  return new Set(rows.flatMap((cells) => backticked(cells[1] ?? '').map((column) => `${backticked(cells[0]!)[0]}.${column}`)))
}

/**
 * The tables with a row that has personal data or an organisation's content, is in no export, and does not say why; by name. A credential, and
 * what the service needs to run and is about no one, needs no reason: the page says so once for all of them.
 */
export function withoutReason(markdown: string): string[] {
  const tables = new Set<string>()
  for (const cells of postgresRows(markdown)) {
    const [category, exported] = [cells[3] ?? '', cells[7] ?? '']
    if (/^no\b/.test(exported) && !REASON.test(exported) && /\b(personal|customer[- ]content)\b/.test(category)) tables.add(backticked(cells[0]!)[0]!)
  }
  return [...tables].sort()
}

if (import.meta.main) {
  const schema = schemaFromMigrations(readMigrations())
  if (process.argv.includes('--schema')) {
    for (const [table, columns] of [...schema].sort(([a], [b]) => a.localeCompare(b))) console.log(`${table}: ${columns.join(', ')}`)
    process.exit(0)
  }
  const problems = inventoryProblems(schema, inventoryFromMarkdown(readFileSync(INVENTORY, 'utf8')))
  for (const p of problems) console.error(p)
  process.exit(problems.length > 0 ? 1 : 0)
}
