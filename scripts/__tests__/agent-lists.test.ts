/**
 * The lists of the Agent Runtime: every table and every route of it stands where people look before they decide something (END-3, #2213). Whoever adds a table
 * says in docs/agents/database.md what it holds, who writes it and how long its rows stay, because a security team and the people for data protection
 * read it there. Whoever adds a route finds it in docs/agents/runtime-openapi.json with the role it needs.
 *
 * What a table means after a restore is asked by packages/agent-runtime/src/recovery/__tests__/tables.integration.ts, what is deleted with a case by
 * packages/agent-runtime/src/record/__tests__/deletion.integration.ts, and each route is called as everybody by
 * apps/agent-runtime/src/__tests__/every-route.integration.ts. For the tables of Studio, infra/dr/tables.json and docs/privacy/data-inventory.md have their own tests.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..', '..')
const MIGRATIONS = join(ROOT, 'packages/agent-runtime/migrations')
const PAGE = readFileSync(join(ROOT, 'docs/agents/database.md'), 'utf8')

/** The tables that these migrations leave in the database, in the order of their names. */
export function tablesOf(migrations: readonly string[]): string[] {
  const tables = new Set<string>()
  for (const text of migrations) {
    const sql = text.replace(/--[^\n]*/g, '')
    for (const [, made, gone, from, to] of sql.matchAll(/\bcreate\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?"?([a-z_][a-z0-9_.]*)"?|\bdrop\s+table\s+(?:if\s+exists\s+)?"?([a-z_][a-z0-9_.]*)"?|\balter\s+table\s+(?:if\s+exists\s+)?"?([a-z_][a-z0-9_.]*)"?\s+rename\s+to\s+"?([a-z_][a-z0-9_]*)"?/gi)) {
      if (made) tables.add(made)
      if (gone) tables.delete(gone)
      if (from && tables.delete(from)) tables.add(to!)
    }
  }
  return [...tables].sort()
}

export interface Row { tables: string[]; parts: string[] }
/** The rows of the table under "## Tables". One row can stand for several tables. */
export function rowsOf(page: string): Row[] {
  const part = page.split('\n## Tables\n')[1]?.split('\n## ')[0] ?? ''
  return part.split('\n').filter((line) => line.startsWith('| `')).map((line) => {
    const [first = '', ...parts] = line.replace(/^\| /, '').replace(/\|$/, '').split(/(?<!\\) \|(?: |$)/)
    return { tables: [...first.matchAll(/`([a-z_][a-z0-9_]*)`/g)].map(([, name]) => name!), parts: parts.map((part) => part.trim()) }
  })
}

const files = readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort()

describe('the tables of the Runtime', () => {
  // the program that brings the database up to date makes this one itself, before the first migration
  const all = ['schema_migrations', ...tablesOf(files.map((name) => readFileSync(join(MIGRATIONS, name), 'utf8')))]
  // those of the engine have a schema of their own, and the page describes it as a whole
  const tables = all.filter((name) => !name.startsWith('agent_engine.'))
  const rows = rowsOf(PAGE)
  const listed = rows.flatMap((row) => row.tables)

  test('every table has its row in docs/agents/database.md, and no row is left over', () => {
    expect(tables.length).toBeGreaterThan(250)
    expect({ withoutARow: tables.filter((name) => !listed.includes(name)), gone: listed.filter((name) => !tables.includes(name)), twice: listed.filter((name, at) => listed.indexOf(name) !== at) })
      .toEqual({ withoutARow: [], gone: [], twice: [] })
  })

  test('each row says what is in it, who writes it and how long its rows stay', () => {
    expect(rows.filter(({ parts }) => parts.length !== 3 || parts.includes('')).map((row) => row.tables.join(' '))).toEqual([])
  })

  test('a schema beside the tables is described as well', () => {
    const schemas = new Set(all.filter((name) => name.includes('.')).map((name) => name.split('.')[0]!))
    expect([...schemas].filter((name) => !PAGE.includes(`The schemas \`${name}\``))).toEqual([])
  })

  test('no two migrations have the same number', () => {
    const numbers = files.map((name) => name.slice(0, 4))
    expect(numbers.filter((one, at) => numbers.indexOf(one) !== at)).toEqual([])
  })
})

describe('the routes of the Runtime', () => {
  const { paths } = JSON.parse(readFileSync(join(ROOT, 'docs/agents/runtime-openapi.json'), 'utf8')) as { paths: Record<string, Record<string, { operationId?: string; summary?: string; description?: string }>> }
  const routes = Object.entries(paths).flatMap(([path, methods]) => Object.entries(methods).filter(([method]) => ['get', 'post', 'put', 'patch', 'delete'].includes(method)).map(([method, route]) => ({ at: `${method} ${path}`, ...route })))

  test('each one says what it does and who may call it', () => {
    expect(routes.length).toBeGreaterThan(600)
    expect(routes.filter(({ operationId, summary, description }) => !operationId || !summary || !description).map(({ at }) => at)).toEqual([])
  })
})

describe('the check itself', () => {
  test('a table that is made, one that is dropped and one that gets another name', () => {
    expect(tablesOf(['create table one (id uuid);\n-- create table told (id uuid);\ncreate table if not exists two (id uuid);', 'drop table one;\nalter table two rename to three;\nalter table three rename column id to key;'])).toEqual(['three'])
  })

  test('a row for two tables, and a row with a part that is missing', () => {
    expect(rowsOf('# A\n\n## Tables\n\n| Table | Holds | Written by | How long |\n| --- | --- | --- | --- |\n| `one`, `two` | Words | People | Always |\n| `three` | Words | |\n\n## Next\n\n| `four` | x | y | z |\n'))
      .toEqual([{ tables: ['one', 'two'], parts: ['Words', 'People', 'Always'] }, { tables: ['three'], parts: ['Words', ''] }])
  })
})
